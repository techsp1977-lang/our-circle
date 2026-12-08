// Family album: posts of photos and videos shared with everyone. Originals are kept untouched for
// "Download original"; the album itself shows quick-loading previews.
import * as S from './store.js';
import { esc, icon, sheet, toast, fmtSize, confirmBox, safeUrl, mediaKind, why } from './ui.js';
import { shortDate, longDate, toISO, today, parse } from './dates.js';

// When the photos were taken: an album can be dated to the day it happened (a party last summer), not the day it was
// shared. The date sets "at" (noon that day), so albums sort by when things happened and the year video finds them.
const atFor = (iso) => parse(iso).getTime() + 12 * 3600e3;
const dayOf = (p) => (/^\d{4}-\d{2}-\d{2}$/.test(p.date || '') ? p.date : toISO(new Date(p.at)));
const dayText = (p) => { const d = dayOf(p); return d.slice(0, 4) === today().slice(0, 4) ? shortDate(d) : longDate(d); };
import { pickMedia, startBatch, progressCard, MAX_PICK } from './photos.js';
import { pausedText, planState, fmtGB, PLANS } from './plans.js';
import { upgradeStorage } from './manage.js';

export function mount(root, app, key, args) {
  return args[0] ? post(root, app, args[0]) : grid(root, app);
}

const small = (m) => safeUrl(m.thumb || m.display || m.url);
const big = (m) => safeUrl(m.display || m.url);

function tile(m, cls = 'cover') {
  if (!m) return `<span class="${cls} empty">${icon('image', 28)}</span>`;
  if (mediaKind(m) === 'video') return `<span class="${cls}"><video src="${esc(safeUrl(m.url))}#t=0.5" muted playsinline preload="metadata"></video><i class="play" aria-hidden="true">▶</i></span>`;
  return `<span class="${cls}"><img src="${esc(small(m))}" alt="" loading="lazy" decoding="async"${m.w ? ` width="${+m.w}" height="${+m.h}"` : ''}></span>`;
}

// How much room the family has left for photos and videos, for everyone. On the basic plan (Family, or the free
// trial) at 95% full, organizers are offered Family Plus once a week; everyone else sees who can add more.
const NEAR = 0.95;
function storageBar(app) {
  const c = app.state.circle || {}, p = planState(c), pct = Math.min(100, (p.used / p.limit) * 100);
  const basic = p.plan === 'family' || p.plan === 'trial';
  const near = p.used >= p.limit * NEAR, full = p.used >= p.limit;
  const note = full ? 'Storage is full. New photos and videos are paused until there is more room.'
    : near && basic ? (app.isAdmin() ? 'Almost full. Family Plus has 4 times the room.' : 'Almost full. A circle owner can move the family to Family Plus for 4 times the room.')
    : near ? 'Almost full.' : '';
  return `<section class="block"><div class="card storage-card ${full ? 'full' : near ? 'near' : ''}">
    <div class="storage-line"><b>${fmtGB(Math.max(0, p.limit - p.used))} left</b><span class="muted small">${fmtGB(p.used)} of ${fmtGB(p.limit)} used</span></div>
    <span class="progress" role="progressbar" aria-label="Family storage used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><i style="width:${Math.max(pct, 1)}%"></i></span>
    ${note ? `<p class="storage-note">${esc(note)}</p>` : ''}
    ${(near || full) && basic && app.isAdmin() && app.state.billingOn ? `<button class="btn sm" data-act="upgrade">Get more storage</button>` : ''}
  </div></section>`;
}
// The one-time question for organizers (asked again a week after "Not now").
async function maybeAskUpgrade(app) {
  const c = app.state.circle || {}, p = planState(c);
  if (!app.state.billingOn || !app.isAdmin() || !(p.plan === 'family' || p.plan === 'trial') || p.used < p.limit * NEAR) return;
  const key = 'oc-upgrade-asked-' + app.state.cid;
  try { if (Date.now() - Number(localStorage.getItem(key) || 0) < 7 * 864e5) return; localStorage.setItem(key, String(Date.now())); } catch (e) { return; }
  const ok = await sheet({ title: 'Your family is almost out of room', submit: 'Upgrade to Family Plus', cancel: 'Not now', fields: [],
    intro: `You've used ${fmtGB(p.used)} of ${fmtGB(p.limit)}. Family Plus has 200 GB (about 60,000 photos, or lots of video) for ${PLANS.plus.price}. ${p.paid ? "You'll only pay the difference for the rest of your year." : ''} Want to upgrade?` });
  if (ok) upgradeStorage(app);
}

function grid(root, app) {
  const st = app.state;
  let posts = [];
  let render = () => {
    root.innerHTML = `
      <header class="top"><div><div class="eyebrow">${esc(st.circle?.name || '')}</div><h1 class="display">Family Album</h1></div>
      </header>
      <section class="block row-btns album-new">
        <button class="btn grow" data-act="share">${icon('plus', 16)} Create album</button>
        <button class="btn ghost grow" data-act="share-videos">${icon('video', 18)} Add video</button>
      </section>
      ${storageBar(app)}
      ${posts.length ? '' : '<p class="hint pad-x">Photos and videos shared here go to the whole family. Originals are kept at full quality.</p>'}
      <section class="block album-grid">
        ${posts.map((p) => `<a class="album-card" href="#/album/${encodeURIComponent(p.id)}" aria-label="${esc(p.title || 'Untitled')}, ${(p.media || []).length} item${(p.media || []).length === 1 ? '' : 's'}, by ${esc(app.member(p.by)?.name || 'family')}">
          ${tile(p.media?.[0])}
          <span class="album-meta"><b>${esc(p.title || 'Untitled')}</b><small>${(p.media || []).length} · ${dayText(p)}</small></span>
        </a>`).join('') || `<button class="card empty-card" data-act="share">Create the first album, like a birthday party or a trip.</button>`}
      </section>`;
  };
  const onClick = (e) => {
    if (e.target.closest('[data-act="upgrade"]')) upgradeStorage(app);
    if (e.target.closest('[data-act="share"]')) sharePhotos(app, null);
    if (e.target.closest('[data-act="share-videos"]')) sharePhotos(app, 'videos');
    if (e.target.closest('[data-act="year"]')) import('./yearvideo.js').then((m) => m.openYearVideo(app));
  };
  root.addEventListener('click', onClick);
  // The newest albums first; more load as you scroll to the bottom (quick to open even after years of albums).
  const PAGE = 24;
  let shown = PAGE, unsub = () => {}, more = null;
  const listen = () => { unsub(); unsub = S.watchColl(app.path('album'), { orderBy: ['at', 'desc'], limit: shown }, (rows) => { posts = rows; render(); }); };
  const watchEnd = () => {
    more?.disconnect();
    const last = root.querySelector('.album-card:last-of-type');
    if (!last || posts.length < shown || !('IntersectionObserver' in window)) return;
    more = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { more.disconnect(); shown += PAGE; listen(); } }, { rootMargin: '600px' });
    more.observe(last);
  };
  const paint = render;
  render = () => { paint(); watchEnd(); };
  listen();
  setTimeout(() => maybeAskUpgrade(app), 600);
  const off = app.on(render);
  render();
  return { destroy: () => { unsub(); off(); more?.disconnect(); root.removeEventListener('click', onClick); } };
}

// The upload sheet. No previews: just the buttons to pick from (Photos, Camera, Files, Video), how many are chosen,
// and one progress bar. Anything picked starts uploading straight away while the title is typed.
// Resolves with { title, caption } or null.
const PICKS = [['photos', 'image', 'Photos'], ['camera', 'camera', 'Camera'], ['files', 'file', 'Files'], ['videos', 'video', 'Video']];
function compose(batch, setListener, { title = '', withTitle = true, heading = '' } = {}) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-wrap compose-sheet';
    wrap.innerHTML = `<form class="sheet" role="dialog" aria-modal="true" aria-labelledby="ch">
      <div class="sheet-head"><h2 id="ch">${esc(heading || (withTitle ? 'Create album' : 'Add to album'))}</h2><button type="button" class="icon-btn" data-x aria-label="Cancel">${icon('x')}</button></div>
      <div class="pick-btns">${PICKS.map(([k, ic, label]) => `<button type="button" class="pick-btn" data-more="${k}">${icon(ic, 22)}<small>${label}</small></button>`).join('')}</div>
      <div class="pick-sum" aria-live="polite"><span id="cs" class="small"></span><span class="progress" id="cp" hidden><i style="width:0%"></i></span><button type="button" class="btn sm ghost" id="cu" hidden>Undo last pick</button></div>
      ${withTitle ? `<label class="field" for="ct"><span>Album name</span><input id="ct" required placeholder="Grace's birthday party" value="${esc(title)}"></label>
      <label class="field" for="cd"><span>Date it happened</span><input id="cd" type="date" required value="${today()}" max="${today()}"></label>
      <label class="field" for="cc"><span>Caption (optional)</span><textarea id="cc" rows="2"></textarea></label>` : ''}
      <div class="sheet-actions"><span></span><button class="btn" type="submit" id="go"></button></div>
    </form>`;
    const picks = []; // each pick's jobs, so the last one can be undone
    const count = (l) => {
      const v = l.filter((j) => String(j.file.type).startsWith('video')).length, ph = l.length - v;
      return [ph && `${ph} photo${ph === 1 ? '' : 's'}`, v && `${v} video${v === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
    };
    const update = () => {
      const l = batch.live(), p = batch.progress();
      wrap.querySelector('#cs').textContent = !p.total ? 'Tap a button above to choose photos or a video.'
        : `${count(l)} chosen. ` + (p.done >= p.total ? (p.failed ? `${p.failed} didn't upload; you can try again after.` : 'All uploaded.') : `Uploading (${p.done} of ${p.total} done). You don't have to wait.`);
      const bar = wrap.querySelector('#cp');
      bar.hidden = !p.total; bar.querySelector('i').style.width = Math.max(2, Math.round(p.frac * 100)) + '%';
      wrap.querySelector('#cu').hidden = !picks.some((g) => g.some((j) => j.status !== 'removed'));
      const go = wrap.querySelector('#go');
      go.textContent = withTitle ? 'Create album' : `Add ${p.total || ''}`.trim();
      go.disabled = !p.total;
    };
    const finish = (v) => { setListener(null); wrap.remove(); resolve(v); };
    const take = (files) => { if (!files.length) return; const before = new Set(batch.live()); batch.add(files); picks.push(batch.live().filter((j) => !before.has(j))); };
    const first = batch.live();
    if (first.length) picks.push(first);
    update();
    setListener(update);
    document.body.appendChild(wrap);
    wrap.addEventListener('click', async (e) => {
      if (e.target === wrap || e.target.closest('[data-x]')) { batch.cancel(); batch.release(); return finish(null); }
      if (e.target.closest('#cu')) { const g = picks.pop() || []; g.forEach((j) => { if (j.status !== 'removed') batch.remove(j); }); return update(); }
      const more = e.target.closest('[data-more]');
      if (more) take(await pickMedia(more.dataset.more || 'photos'));
    });
    wrap.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!batch.live().length) return;
      finish({ title: wrap.querySelector('#ct')?.value.trim() || title, caption: wrap.querySelector('#cc')?.value.trim() || '', date: wrap.querySelector('#cd')?.value || '' });
    });
  });
}

// Pick, and upload straight away while the person adds a title. Resolves with { title, caption, batch } once they
// tap Share (or Add), without waiting for the uploads; saveAsTheyFinish() takes it from there.
async function pickAndUpload(app, opts, kind = 'photos') {
  if (app.state.circle?.paused) { toast(pausedText(app.state.circle, app.isAdmin()), 9000); return null; }
  const picked = kind ? await pickMedia(kind) : [];
  if (kind && !picked.length) return null;
  const hub = { fn: null };
  const batch = startBatch(app, picked, () => hub.fn?.());
  const r = await compose(batch, (fn) => { hub.fn = fn; }, opts);
  if (!r) return null;
  return { ...r, batch, hub };
}
// Each photo is added to the album the moment it finishes (so nothing is lost if the phone stops part way), with a
// progress card until all are done. Added with "add to list", so photos others add at the same time are kept.
function saveAsTheyFinish(app, { batch, hub }, albumPath) {
  const card = progressCard(() => batch.retry());
  const pending = [];
  let queue = Promise.resolve(), warned = false;
  const flush = () => {
    queue = queue.then(async () => {
      if (!pending.length) return;
      const items = pending.splice(0);
      try { await S.addToList(albumPath, 'media', items.map((j) => j.rec)); }
      catch (e) { pending.unshift(...items); if (!warned) { warned = true; toast(why('Some photos uploaded but could not be added to the album yet. They will be added when the connection is back.', e), 9000); } setTimeout(flush, 5000); }
    });
  };
  batch.onDone((j) => { pending.push(j); flush(); });
  let closing = null;
  hub.fn = () => {
    const p = batch.progress();
    card.set(p);
    clearTimeout(closing);
    if (p.done >= p.total && !p.failed) closing = setTimeout(() => { card.close(); batch.release(); }, 3500);
  };
  hub.fn();
}

async function sharePhotos(app, kind = null) {
  const r = await pickAndUpload(app, kind === 'videos' ? { heading: 'Add video' } : {}, kind);
  if (!r) return;
  try {
    // The album is made right away and opens; photos appear in it as they finish uploading.
    const date = r.date || today();
    const id = await S.add(app.path('album'), { title: r.title, caption: r.caption, by: app.state.me, at: Date.now(), createdAt: Date.now(), date, media: [] });
    // Saved as "now" first (so the family's "new album" notification goes out), then moved to the day it happened.
    if (date !== today()) S.update(app.path('album/' + id), { at: atFor(date) }).catch(() => {});
    saveAsTheyFinish(app, r, app.path('album/' + id));
    app.go('#/album/' + encodeURIComponent(id));
  } catch (e) { console.error(e); r.batch.cancel(); toast('The album could not be saved. Check your connection and try again.'); }
}

function post(root, app, id) {
  const st = app.state;
  let p = null;
  const render = () => {
    if (!p) { root.innerHTML = '<p class="pad muted">Loading…</p>'; return; }
    const can = p.by === st.me || app.isAdmin();
    const items = p.media || [];
    root.innerHTML = `
      <header class="top"><a class="icon-btn" href="#/album" data-back="#/album" aria-label="Back">${icon('back')}</a>
        <div class="grow"><h1 class="h1">${esc(p.title)}</h1><div class="muted small">${esc(app.member(p.by)?.name || '')} · ${dayText(p)} · ${items.length} item${items.length === 1 ? '' : 's'}</div></div>
        ${can ? `<button class="icon-btn" data-act="edit" aria-label="Edit">${icon('edit')}</button>` : ''}</header>
      ${p.caption ? `<p class="pad-x">${esc(p.caption)}</p>` : ''}
      <section class="block row-btns album-new"><button class="btn grow" data-act="add">${icon('plus', 16)} Add photos</button><button class="btn ghost grow" data-act="add-videos">${icon('video', 18)} Add video</button></section>
      <section class="block photo-wall">
        ${items.map((m, i) => `<button class="wall-item" data-open="${i}" aria-label="Open ${mediaKind(m) === 'video' ? 'video' : 'photo'} ${i + 1} of ${items.length}">${tile(m, 'wall-img')}</button>`).join('') || '<p class="hint">Photos are on their way. They show up here as each one finishes uploading.</p>'}
      </section>`;
  };
  const onClick = async (e) => {
    const open = e.target.closest('[data-open]');
    if (open) {
      const can = p.by === st.me || app.isAdmin();
      return viewer(p.media || [], +open.dataset.open, can ? (m) => removeItem(app, id, m) : null);
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'edit') {
      const r = await sheet({ title: 'Edit album', danger: 'Delete album', fields: [
        { name: 'title', label: 'Title', value: p.title, required: true },
        { name: 'caption', label: 'Caption', type: 'textarea', rows: 2, value: p.caption || '' },
        { name: 'date', label: 'Date it happened', type: 'date', value: dayOf(p) },
      ] });
      if (!r) return;
      if (r.__danger) {
        if (await confirmBox('Delete this album?', 'It will be removed for everyone.', 'Delete')) { await S.del(app.path('album/' + id)); app.go('#/album'); }
        return;
      }
      const d = /^\d{4}-\d{2}-\d{2}$/.test(r.date) && r.date <= today() ? r.date : dayOf(p);
      await S.update(app.path('album/' + id), { title: r.title, caption: r.caption, ...(d !== dayOf(p) ? { date: d, at: atFor(d) } : {}) });
    }
    if (b.dataset.act === 'add' || b.dataset.act === 'add-videos') {
      const r = await pickAndUpload(app, { title: p.title, withTitle: false, heading: 'Add to ' + (p.title || 'album') }, b.dataset.act === 'add-videos' ? 'videos' : 'photos');
      if (!r) return;
      saveAsTheyFinish(app, r, app.path('album/' + id));
    }
  };
  root.addEventListener('click', onClick);
  const unsub = S.watchDoc(app.path('album/' + id), (d) => { p = d; render(); });
  render();
  return { destroy: () => { unsub(); root.removeEventListener('click', onClick); document.querySelector('.viewer')?.remove(); } };
}

// Take one photo or video out of an album for everyone, then delete its files (the original and the small copies).
// Files only go if this person is allowed to delete them (they uploaded them, or they're a circle owner).
async function removeItem(app, id, m) {
  const what = mediaKind(m) === 'video' ? 'video' : 'photo';
  if (!(await confirmBox(`Delete this ${what}?`, `It will be removed from the album for everyone. Download the original first if you want to keep a copy.`, 'Delete'))) return false;
  try { await S.removeFromList(app.path('album/' + id), 'media', [m]); }
  catch (e) { toast(why(`The ${what} could not be deleted.`, e), 9000); return false; }
  [m.url, m.display, m.thumb].filter(Boolean).forEach((u) => S.removeFile(u).catch(() => {}));
  toast(`${what[0].toUpperCase() + what.slice(1)} deleted.`);
  return true;
}

// Full-screen viewer: swipe or use arrows to move through the album; download the original.
// onDelete(item) (album creator and circle owners only) shows a Delete button; it resolves true once deleted.
function viewer(list, start, onDelete = null) {
  const items = [...list];
  let i = start;
  const el = document.createElement('div');
  el.className = 'viewer';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  const paint = () => {
    const m = items[i];
    el.innerHTML = `
      <div class="viewer-top"><span>${i + 1} of ${items.length}</span>
        <a class="viewer-dl" href="${esc(safeUrl(m.url))}" download="${esc(m.name || 'photo')}" target="_blank" rel="noopener">${icon('download', 16)} Original · ${fmtSize(m.size || 0)}</a>
        ${onDelete ? `<button class="viewer-btn" data-del aria-label="Delete this ${mediaKind(m) === 'video' ? 'video' : 'photo'}">${icon('trash', 20)}</button>` : ''}
        <button class="viewer-btn" data-close aria-label="Close">${icon('x', 22)}</button></div>
      <div class="viewer-stage">${mediaKind(m) === 'video'
        ? `<video src="${esc(safeUrl(m.url))}" controls playsinline autoplay></video>`
        : `<img src="${esc(big(m))}" alt="Photo ${i + 1} of ${items.length}">`}</div>
      ${i > 0 ? `<button class="viewer-btn prev" data-go="-1" aria-label="Previous">${icon('back', 24)}</button>` : ''}
      ${i < items.length - 1 ? `<button class="viewer-btn next" data-go="1" aria-label="Next">${icon('next', 24)}</button>` : ''}`;
    // Fetch the neighbours' screen-size copies so swiping feels instant.
    [items[i - 1], items[i + 1]].forEach((n) => { if (n && mediaKind(n) !== 'video') new Image().src = big(n); });
  };
  const go = (d) => { const n = i + d; if (n < 0 || n >= items.length) return; i = n; paint(); };
  const close = () => { el.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); };
  el.addEventListener('click', async (e) => {
    if (e.target.closest('[data-close]')) return close();
    const del = e.target.closest('[data-del]');
    if (del && onDelete) {
      del.disabled = true;
      el.querySelector('video')?.pause();
      if (await onDelete(items[i])) {
        items.splice(i, 1);
        if (!items.length) return close();
        i = Math.min(i, items.length - 1);
        paint();
      } else del.disabled = false;
      return;
    }
    const g = e.target.closest('[data-go]'); if (g) go(+g.dataset.go);
  });
  let x0 = null, y0 = 0;
  el.addEventListener('touchstart', (e) => { if (e.touches.length === 1) { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; } }, { passive: true });
  el.addEventListener('touchend', (e) => {
    if (x0 == null) return;
    const dx = e.changedTouches[0].clientX - x0, dy = e.changedTouches[0].clientY - y0; x0 = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
    else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) close(); // swipe down to close
  });
  document.addEventListener('keydown', onKey);
  paint();
  document.body.appendChild(el);
}
