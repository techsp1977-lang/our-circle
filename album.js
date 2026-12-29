// Family album: posts of photos and videos shared with everyone. Originals are kept untouched for
// "Download original"; the album itself shows quick-loading previews.
import * as S from './store.js';
import { esc, icon, sheet, toast, fmtSize, safeUrl, mediaKind, why } from './ui.js';
import { shortDate, longDate, toISO, today, parse } from './dates.js';

// When the photos were taken: an album can be dated to the day it happened (a party last summer), not the day it was
// shared. The date sets "at" (noon that day), so albums sort by when things happened and the year video finds them.
const atFor = (iso) => parse(iso).getTime() + 12 * 3600e3;
const dayOf = (p) => (/^\d{4}-\d{2}-\d{2}$/.test(p.date || '') ? p.date : toISO(new Date(p.at)));
// Which year an album belongs to: the year it was made for (picked at the top of the album), or for albums from
// before years could be picked, the year of its date. The year video uses only that year's albums.
export const albumYear = (p) => (Number.isInteger(p?.year) ? p.year : Number(dayOf(p).slice(0, 4)));
const thisYear = () => Number(today().slice(0, 4));
const dayText = (p) => { const d = dayOf(p); return d.slice(0, 4) === today().slice(0, 4) ? shortDate(d) : longDate(d); };
import { pickMedia, startBatch, progressCard, MAX_PICK } from './photos.js';
import { pausedText, planState, fmtGB } from './plans.js';

// ───────── one album in more than one circle ─────────
// Each circle gets its own album with the same id, pointing at the same photo files (uploaded once, to the circle
// it was made in). Nobody is told about a circle they aren't in: copies are only looked for in your own circles.
// "shared" on an album is how many circles it's in, so a photo's files are only deleted once no circle uses them.

// Your circles other than the open one: [{ cid, name, me, paused }].
async function otherCircles(app) {
  const { uid, cid: here } = app.state;
  const u = await S.get(`users/${uid}`).catch(() => null);
  const rows = await Promise.all([...new Set(u?.circles || [])].filter((c) => c && c !== here).map(async (cid) => {
    const access = await S.get(`circles/${cid}/access/${uid}`).catch(() => null);
    const c = access && await S.get(`circles/${cid}`).catch(() => null);
    return c ? { cid, name: c.name || 'Family', me: access.memberId, admin: access.role === 'admin', paused: !!c.paused } : null;
  }));
  return rows.filter(Boolean);
}
const albumIn = (c, id) => `circles/${c.cid}/album/${id}`;
// Each of those circles with its copy of this album in "doc" (null if it isn't there).
async function withCopies(circles, id) {
  return Promise.all(circles.map(async (c) => ({ ...c, doc: await S.get(albumIn(c, id)).catch(() => null) })));
}
const nameList = (l) => l.map((c) => c.name).join(', ');
const checksField = (name, label, circles, on) => ({ type: 'checks', name, label, options: circles.map((c) => ({ value: c.cid, label: c.name })), value: on ? circles.map((c) => c.cid) : [] });

export function mount(root, app, key, args) {
  if (args[0] === '~shared') { history.replaceState(null, '', '#/album'); const v = grid(root, app); receiveShared(app); return v; }
  return args[0] ? post(root, app, args[0]) : grid(root, app);
}

// ───────── photos shared in from another app (Android: Share → Our Circle) ─────────
// The service worker keeps what was shared (sw.js, "share-in"); here the person picks an album for them, or makes a
// new one, and they upload the same way as photos picked in the app.
const SHARED = 'oc-share-in';
async function takeShared() {
  const out = [];
  try {
    const c = await caches.open(SHARED);
    for (const k of await c.keys()) {
      const r = await c.match(k), b = await r.blob();
      out.push(new File([b], decodeURIComponent(r.headers.get('x-name') || 'photo'), { type: b.type, lastModified: +r.headers.get('x-modified') || Date.now() }));
    }
    await caches.delete(SHARED);
  } catch (e) { console.warn(e); }
  return out;
}
async function receiveShared(app) {
  const files = await takeShared();
  if (!files.length) return toast('Nothing came through. Try sharing again.');
  if (app.state.circle?.paused) return toast(pausedText(app.state.circle, app.isAdmin()), 9000);
  const albums = (await S.getColl(app.path('album'), { orderBy: ['at', 'desc'], limit: 40 }).catch(() => [])).filter((p) => !p.yearVideo);
  const vids = files.filter((f) => mediaKind(f) === 'video').length, pics = files.length - vids;
  const what = [pics && `${pics} photo${pics > 1 ? 's' : ''}`, vids && `${vids} video${vids > 1 ? 's' : ''}`].filter(Boolean).join(' and ');
  const r = await sheet({ title: `Add ${what}`, submit: 'Next', cancel: 'Cancel',
    fields: [{ type: 'select', name: 'to', label: 'Album', value: 'new', options: [{ value: 'new', label: 'New album' }, ...albums.map((p) => ({ value: p.id, label: `${p.title || 'Untitled'} · ${dayText(p)}` }))] }] });
  if (!r) return;
  if (r.to === 'new') return sharePhotos(app, null, files);
  handoff = { id: r.to, files }; // the album page picks these up once it's open (opening a page closes sheets)
  app.go('#/album/' + encodeURIComponent(r.to));
}
let handoff = null;
// Add files already in hand to an album (and its copies in your other circles, if you choose).
async function addToAlbum(app, id, files) {
  const here = app.path('album/' + id), p = await S.get(here).catch(() => null);
  if (!p) return toast('That album isn\'t there any more.');
  const r = await pickAndUpload(app, { title: p.title, withTitle: false, heading: 'Add to ' + (p.title || 'album'), circles: withCopies(await otherCircles(app), id).then((l) => l.filter((c) => c.doc)) }, null, files);
  if (r) saveAsTheyFinish(r, id, [here, ...r.also.map((c) => albumIn(c, id))]);
}

const small = (m) => safeUrl(m.thumb || m.display || m.url);
const big = (m) => safeUrl(m.display || m.url);

function tile(m, cls = 'cover') {
  if (!m) return `<span class="${cls} empty">${icon('image', 28)}</span>`;
  // A video with a still picture (the year video saves one) shows the picture, so the album doesn't open the video file.
  if (mediaKind(m) === 'video' && m.thumb) return `<span class="${cls}"><img src="${esc(safeUrl(m.thumb))}" alt="" loading="lazy" decoding="async"><i class="play" aria-hidden="true">▶</i></span>`;
  if (mediaKind(m) === 'video') return `<span class="${cls}"><video src="${esc(safeUrl(m.url))}#t=0.5" muted playsinline preload="metadata"></video><i class="play" aria-hidden="true">▶</i></span>`;
  return `<span class="${cls}"><img src="${esc(small(m))}" alt="" loading="lazy" decoding="async"${m.w ? ` width="${+m.w}" height="${+m.h}"` : ''}></span>`;
}

// How much room the family has left for photos and videos, for everyone.
const NEAR = 0.95;
function storageBar(app) {
  const c = app.state.circle || {}, p = planState(c), pct = Math.min(100, (p.used / p.limit) * 100);
  const near = p.used >= p.limit * NEAR, full = p.used >= p.limit;
  const note = full ? 'Storage is full. Delete photos or videos you don\'t need to make room for new ones.'
    : near ? 'Almost full. Deleting photos or videos you don\'t need makes room.' : '';
  return `<section class="block"><div class="card storage-card ${full ? 'full' : near ? 'near' : ''}">
    <div class="storage-line"><b>${fmtGB(Math.max(0, p.limit - p.used))} left</b><span class="muted small">${fmtGB(p.used)} of ${fmtGB(p.limit)} used</span></div>
    <span class="progress" role="progressbar" aria-label="Family storage used" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><i style="width:${Math.max(pct, 1)}%"></i></span>
    ${note ? `<p class="storage-note">${esc(note)}</p>` : ''}
  </div></section>`;
}
// The albums are kept by year: a row of years at the top (every year with albums, this year, and in December next
// year too, so the family can start next year's albums), and only the chosen year's albums below it.
const yearShown = {}; // the year picked, per circle
// Every household gets its own album each year ("Michael & Sarah · 2027"), there all year to add photos to.
// Made by a circle organizer when they open that year (this year or later), so only organizers can change or remove
// them; anyone in the family can add photos. Each has a fixed id, so it's only ever made once.
const hhAlbumId = (hid, yr) => `hh_${yr}_${hid}`.slice(0, 64);
const hhChecked = new Set(); // circle + year already checked this session
// They start with 2027 (the family made its own 2026 albums). The 2026 ones made briefly on Dec 26, 2026 are removed
// when an organizer opens the album, unless someone already added photos to one.
const HH_FROM = 2027;
async function dropEarlyHouseholdAlbums(app) {
  const st = app.state, key = st.cid + ':early';
  if (!app.isAdmin() || hhChecked.has(key)) return;
  hhChecked.add(key);
  await Promise.all(st.households.map(async (h) => {
    const path = app.path('album/' + hhAlbumId(h.id, 2026));
    try { const d = await S.get(path); if (d && d.household === h.id && !(d.media || []).length) await S.del(path); }
    catch (e) { console.warn('early household album', h.id, e); }
  }));
}
async function ensureHouseholdAlbums(app, yr) {
  const st = app.state, key = st.cid + ':' + yr;
  dropEarlyHouseholdAlbums(app).catch(() => {});
  if (!app.isAdmin() || yr < HH_FROM || yr < thisYear() || st.circle?.paused || hhChecked.has(key) || !st.households.length) return;
  hhChecked.add(key);
  await Promise.all(st.households.map(async (h) => {
    const path = app.path('album/' + hhAlbumId(h.id, yr));
    try {
      const d = await S.get(path);
      const title = `${h.name || 'Family'} · ${yr}`;
      if (!d) {
        await S.set(path, { title, caption: '', by: st.me, at: new Date(yr, 0, 1, 12).getTime(), date: `${yr}-01-01`, year: yr,
          household: h.id, hhName: h.name || '', media: [],
          // An old "made" time, so the family isn't sent a "new album" note for each one at once.
          createdAt: 1 });
      } else if (d.household === h.id && (d.hhName || '') !== (h.name || '')) {
        await S.update(path, { title, hhName: h.name || '' }); // the household's name changed
      }
    } catch (e) { console.warn('household album', h.id, e); hhChecked.delete(key); }
  }));
}
function grid(root, app) {
  const st = app.state;
  const cid = st.cid, path = `circles/${cid}/album`;
  const keyY = 'oc-album-yr-' + cid;
  let first = thisYear();
  const years = () => { const y = thisYear(), out = []; for (let k = Math.min(first, y); k <= y; k++) out.push(k); if (new Date().getMonth() === 11) out.push(y + 1); return out; };
  let yr = yearShown[cid] ?? (() => { try { return Number(localStorage.getItem(keyY)) || 0; } catch (e) { return 0; } })();
  if (!years().includes(yr)) yr = thisYear();
  // Two lists make up a year: albums made for it, and older albums (from before years could be picked) dated in it.
  const qMade = () => [path, { where: [['year', '==', yr]] }];
  const qDated = () => [path, { where: [['at', '>=', new Date(yr, 0, 1).getTime()], ['at', '<', new Date(yr + 1, 0, 1).getTime()]], orderBy: ['at', 'desc'] }];
  let made = S.lastColl(...qMade()), dated = S.lastColl(...qDated()), drawn = '';
  const posts = () => {
    const seen = new Map();
    [...(made || []), ...(dated || [])].forEach((p) => { if (albumYear(p) === yr) seen.set(p.id, p); });
    return [...seen.values()].sort((a, b) => (b.at || 0) - (a.at || 0));
  };
  const render = () => {
    const loaded = made != null && dated != null, list = posts(), ys = years(), future = yr > thisYear();
    const order = new Map(st.households.map((h, i) => [h.id, h.order ?? i]));
    const hhList = list.filter((p) => p.household).sort((a, b) => (order.get(a.household) ?? 99) - (order.get(b.household) ?? 99) || String(a.title).localeCompare(String(b.title)));
    const rest = list.filter((p) => !p.household);
    const card = (p) => `<a class="album-card hh-album" href="#/album/${encodeURIComponent(p.id)}" aria-label="${esc(p.title || 'Untitled')}, ${(p.media || []).length} item${(p.media || []).length === 1 ? '' : 's'}">
          ${p.media?.length ? tile(p.media[p.media.length - 1]) : `<span class="cover hh-cover" aria-hidden="true">${icon('plus', 26)}</span>`}
          <span class="album-meta"><b>${esc(p.title || 'Untitled')}</b><small>${(p.media || []).length} · all year</small></span>
        </a>`;
    const html = `
      <header class="top"><div><div class="eyebrow">${esc(st.circle?.name || '')}</div><h1 class="display">Family Album</h1></div>
      </header>
      ${ys.length > 1 ? `<nav class="yr-tabs" role="tablist" aria-label="Year">${ys.slice().reverse().map((y) => `<button type="button" role="tab" data-yr="${y}" aria-selected="${y === yr}">${y}</button>`).join('')}</nav>` : ''}
      <section class="block act-row">
        <button class="btn" data-act="share">${icon('plus', 20)}<span>Create album</span></button>
        <button class="btn ghost" data-act="share-videos">${icon('video', 20)}<span>Add video</span></button>
      </section>
      ${storageBar(app)}
      ${future ? `<p class="hint pad-x">Albums made here go in ${yr}, and only ${yr}'s albums go in the ${yr} year video.</p>` : list.length || !loaded ? '' : '<p class="hint pad-x">Photos and videos shared here go to the whole family. Originals are kept at full quality.</p>'}
      <section class="block album-grid">
        ${hhList.length ? `<h2 class="album-sec">Each household's ${yr} album</h2>` : ''}
        ${hhList.map(card).join('')}
        ${hhList.length && rest.length ? '<h2 class="album-sec">Albums</h2>' : ''}
        ${rest.map((p) => `<a class="album-card" href="#/album/${encodeURIComponent(p.id)}" aria-label="${esc(p.title || 'Untitled')}, ${(p.media || []).length} item${(p.media || []).length === 1 ? '' : 's'}, by ${esc(app.member(p.by)?.name || 'family')}">
          ${tile(p.media?.[0])}
          <span class="album-meta"><b>${esc(p.title || 'Untitled')}</b><small>${(p.media || []).length} · ${dayText(p)}</small></span>
        </a>`).join('') || (hhList.length ? '' : !loaded ? '<span class="album-card wait" aria-hidden="true"><span class="cover"></span><span class="album-meta">&nbsp;</span></span>'.repeat(4) : `<button class="card empty-card" data-act="share">${yr === thisYear() ? 'Create the first album, like a birthday party or a trip.' : `No ${yr} albums yet. Create the first one.`}</button>`)}
      </section>`;
    if (html === drawn) return;
    drawn = html;
    root.innerHTML = html;
  };
  let offA = () => {}, offB = () => {};
  const listen = () => {
    ensureHouseholdAlbums(app, yr).catch(() => {});
    offA(); offB();
    made = S.lastColl(...qMade()); dated = S.lastColl(...qDated());
    offA = S.watchColl(...qMade(), (rows) => { made = rows; render(); });
    offB = S.watchColl(...qDated(), (rows) => { dated = rows; render(); });
  };
  const onClick = (e) => {
    const y = e.target.closest('[data-yr]');
    if (y) {
      yr = Number(y.dataset.yr); yearShown[cid] = yr;
      try { localStorage.setItem(keyY, String(yr)); } catch (er) {}
      listen(); render(); return;
    }
    if (e.target.closest('[data-act="share"]')) sharePhotos(app, null, null, yr);
    if (e.target.closest('[data-act="share-videos"]')) sharePhotos(app, 'videos', null, yr);
  };
  root.addEventListener('click', onClick);
  // The oldest album says how far back the years go.
  S.getColl(path, { orderBy: ['at', 'asc'], limit: 1 }).then(([p]) => { if (p) { first = Math.min(albumYear(p), new Date(p.at).getFullYear()); render(); } }).catch(() => {});
  listen();
  const off = app.on(render);
  render();
  return { destroy: () => { offA(); offB(); off(); root.removeEventListener('click', onClick); } };
}

// The upload sheet. No previews: just the buttons to pick from (Photos, Camera, Files, Video), how many are chosen,
// and one progress bar. Anything picked starts uploading straight away while the title is typed.
// Resolves with { title, caption } or null.
const PICKS = [['photos', 'image', 'Photos'], ['camera', 'camera', 'Camera'], ['files', 'file', 'Files'], ['videos', 'video', 'Video']];
function compose(batch, setListener, { title = '', withTitle = true, heading = '', circles = null, year = thisYear() } = {}) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'sheet-wrap compose-sheet';
    wrap.innerHTML = `<form class="sheet" role="dialog" aria-modal="true" aria-labelledby="ch">
      <div class="sheet-head"><h2 id="ch">${esc(heading || (withTitle ? 'Create album' : 'Add to album'))}</h2><button type="button" class="icon-btn" data-x aria-label="Cancel">${icon('x')}</button></div>
      <div class="pick-btns">${PICKS.map(([k, ic, label]) => `<button type="button" class="pick-btn" data-more="${k}">${icon(ic, 22)}<small>${label}</small></button>`).join('')}</div>
      <div class="pick-sum" aria-live="polite"><span id="cs" class="small"></span><span class="progress" id="cp" hidden><i style="width:0%"></i></span><button type="button" class="btn sm ghost" id="cu" hidden>Undo last pick</button></div>
      ${withTitle ? `<label class="field" for="ct"><span>Album name</span><input id="ct" required placeholder="Grace's birthday party" value="${esc(title)}"></label>
      ${year > thisYear() ? '' : `<label class="field" for="cd"><span>Date it happened</span><input id="cd" type="date" required min="${year}-01-01" max="${year === thisYear() ? today() : `${year}-12-31`}" value="${year === thisYear() ? today() : `${year}-12-31`}"></label>`}
      <label class="field" for="cc"><span>Caption (optional)</span><textarea id="cc" rows="2"></textarea></label>` : ''}
      <div id="cx"></div>
      <div class="sheet-actions"><span></span><button class="btn" type="submit" id="go"></button></div>
    </form>`;
    // Your other circles (if any) to put it in too. A new album starts with none ticked; photos for an album that's
    // already in several start with all of them ticked.
    let also = [];
    circles?.then((l) => {
      also = l;
      if (!l.length) return;
      wrap.querySelector('#cx').innerHTML = `<fieldset class="checks one"><legend>Also add to</legend>${l.map((c, i) => `<label class="check" for="cx${i}"><input type="checkbox" id="cx${i}" value="${esc(c.cid)}" ${c.paused ? 'disabled' : withTitle ? '' : 'checked'}> <span>${esc(c.name)}${c.paused ? ' (uploads paused)' : ''}</span></label>`).join('')}${withTitle ? '<small>Everyone in the circles you choose will see it.</small>' : ''}</fieldset>`;
    }).catch(() => {});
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
      finish({ title: wrap.querySelector('#ct')?.value.trim() || title, caption: wrap.querySelector('#cc')?.value.trim() || '', date: wrap.querySelector('#cd')?.value || '', also: also.filter((c) => [...wrap.querySelectorAll('#cx input:checked')].some((x) => x.value === c.cid)) });
    });
  });
}

// Pick, and upload straight away while the person adds a title. Resolves with { title, caption, also, batch } once they
// tap Share (or Add), without waiting for the uploads; saveAsTheyFinish() takes it from there.
async function pickAndUpload(app, opts, kind = 'photos', files = null) {
  if (app.state.circle?.paused) { toast(pausedText(app.state.circle, app.isAdmin()), 9000); return null; }
  const folder = app.path('media');
  const picked = files || (kind ? await pickMedia(kind) : []);
  if ((kind || files) && !picked.length) return null;
  const hub = { fn: null };
  const batch = startBatch(app, picked, () => hub.fn?.(), folder);
  const r = await compose(batch, (fn) => { hub.fn = fn; }, opts);
  if (!r) return null;
  return { ...r, batch, hub };
}
// Each photo is added to the album the moment it finishes (so nothing is lost if the phone stops part way), with a
// progress card until all are done. Added with "add to list", so photos others add at the same time are kept.
// paths: the album in each circle it's going to, each saved on its own so one that fails doesn't hold up the rest.
const uploading = new Set(); // { id, to(path) } for each upload still going, so an album shared part way gets the rest too
function saveAsTheyFinish({ batch, hub }, id, paths) {
  const card = progressCard(() => batch.retry());
  const done = [], writers = new Map();
  let warned = false;
  const to = (path) => {
    if (writers.has(path)) return;
    const pending = [...done];
    let queue = Promise.resolve();
    const flush = () => {
      queue = queue.then(async () => {
        if (!pending.length) return;
        const items = pending.splice(0);
        try { await S.addToList(path, 'media', items.map((j) => j.rec)); }
        catch (e) { pending.unshift(...items); if (!warned) { warned = true; toast(why('Some photos uploaded but could not be added to the album yet. They will be added when the connection is back.', e), 9000); } setTimeout(flush, 5000); }
      });
    };
    writers.set(path, (j) => { pending.push(j); flush(); });
    flush();
  };
  paths.forEach(to);
  const going = { id, to };
  uploading.add(going);
  batch.onDone((j) => { done.push(j); writers.forEach((w) => w(j)); });
  let closing = null;
  hub.fn = () => {
    const p = batch.progress();
    card.set(p);
    clearTimeout(closing);
    if (p.done >= p.total && !p.failed) closing = setTimeout(() => { card.close(); batch.release(); uploading.delete(going); }, 3500);
  };
  hub.fn();
}

async function sharePhotos(app, kind = null, files = null, year = thisYear()) {
  const { cid, me } = app.state;
  const r = await pickAndUpload(app, { heading: kind === 'videos' ? (year === thisYear() ? 'Add video' : `Add a ${year} video`) : (year === thisYear() ? '' : `Create a ${year} album`), circles: otherCircles(app), year }, kind, files);
  if (!r) return;
  try {
    // The album is made right away and opens; photos appear in it as they finish uploading.
    const date = r.date || today();
    const id = S.newId(), here = albumIn({ cid }, id), shared = 1 + r.also.length;
    const rec = (by) => ({ title: r.title, caption: r.caption, by, at: Date.now(), createdAt: Date.now(), date, year, media: [], ...(shared > 1 ? { shared } : {}) });
    await S.set(here, rec(me));
    // Saved as "now" first (so the family's "new album" notification goes out), then moved to the day it happened.
    const dated = (path) => { if (date !== today()) S.update(path, { at: atFor(date) }).catch(() => {}); };
    dated(here);
    const missed = [], made = [];
    await Promise.all(r.also.map(async (c) => {
      try { await S.set(albumIn(c, id), rec(c.me)); dated(albumIn(c, id)); made.push(albumIn(c, id)); } catch (e) { console.warn(e); missed.push(c); }
    }));
    saveAsTheyFinish(r, id, [here, ...made]);
    if (missed.length) toast(`The album could not be added to ${nameList(missed)}. Open it and tap "Add to another circle" to try again.`, 9000);
    if (app.state.cid === cid) app.go('#/album/' + encodeURIComponent(id));
  } catch (e) { console.error(e); r.batch.cancel(); toast('The album could not be saved. Check your connection and try again.'); }
}

function post(root, app, id) {
  const st = app.state;
  if (handoff?.id === id) { const { files } = handoff; setTimeout(() => addToAlbum(app, id, files), 0); }
  handoff = null;
  const here = app.path('album/' + id);
  let drawn = '', p = S.lastDoc(here), circles = [], gone = false; // circles: your other circles, each with its copy of this album (or none)
  const copies = () => circles.filter((c) => c.doc);
  const mine = () => copies().filter((c) => c.doc.by === c.me || c.admin);
  const refresh = async () => { const l = await withCopies(await otherCircles(app), id); if (!gone) { const was = JSON.stringify(circles.map((c) => [c.cid, !!c.doc])); circles = l; if (p && was !== JSON.stringify(l.map((c) => [c.cid, !!c.doc]))) render(); } return l; };
  const picked = (list) => circles.filter((c) => (list || []).includes(c.cid));
  let arr = null; // while arranging: the photos in their new order (not saved yet)
  const render = () => {
    if (!p) { root.innerHTML = '<p class="pad muted">Loading…</p>'; return; }
    const can = p.by === st.me || app.isAdmin();
    const items = arr || p.media || [];
    const html = arr ? arrangeHTML(items) : `
      <header class="top"><a class="icon-btn" href="#/album" data-back="#/album" aria-label="Back">${icon('back')}</a>
        <div class="grow"><h1 class="h1">${esc(p.title)}</h1><div class="muted small">${p.household ? `Household album · ${albumYear(p)}` : `${esc(app.member(p.by)?.name || '')} · ${dayText(p)}`} · ${items.length} item${items.length === 1 ? '' : 's'}</div>${copies().length ? `<div class="muted small">Also in ${esc(nameList(copies()))}</div>` : ''}</div>
        ${can ? `<button class="icon-btn" data-act="edit" aria-label="Edit">${icon('edit')}</button>` : ''}</header>
      ${p.caption ? `<p class="pad-x">${esc(p.caption)}</p>` : ''}
      ${(() => { // the album's buttons: all the same size, side by side; with three or more they stack icon over word on a phone
        const acts = [['add', 'plus', 'Add photos', ''], ['add-videos', 'video', 'Add video', 'ghost'],
          ...(can && items.length > 1 ? [['arrange', 'grid', 'Arrange', 'ghost']] : []),
          ...(p.by === st.me && !p.yearVideo && circles.some((c) => !c.doc) ? [['circle', 'family', 'Other circle', 'ghost', 'Add to another circle']] : [])];
        return `<section class="block act-row${acts.length > 2 ? ' many' : ''}">${acts.map(([k, ic, label, cls, full]) => `<button class="btn ${cls}" data-act="${k}"${full ? ` aria-label="${full}"` : ''}>${icon(ic, 20)}<span>${label}</span></button>`).join('')}</section>`;
      })()}
      <section class="block photo-wall">
        ${items.map((m, i) => `<button class="wall-item" data-open="${i}" aria-label="Open ${mediaKind(m) === 'video' ? 'video' : 'photo'} ${i + 1} of ${items.length}">${tile(m, 'wall-img')}</button>`).join('') || '<p class="hint">Photos are on their way. They show up here as each one finishes uploading.</p>'}
      </section>`;
    if (html === drawn) return;
    drawn = html;
    root.innerHTML = html;
  };
  // ───────── arranging: drag photos into a new order (the album's creator and circle owners) ─────────
  const arrangeHTML = (items) => `
      <header class="top"><div class="grow"><h1 class="h1">Arrange photos</h1><div class="muted small">${esc(p.title)} · the first one is the album's cover</div></div></header>
      <p class="hint pad-x arr-hint">${matchMedia('(pointer: coarse)').matches ? 'Touch and hold a photo, then drag it.' : 'Drag a photo to move it.'} Or tap one photo, then tap where it should go.</p>
      <section class="block photo-wall arranging" aria-label="Photos in order">
        ${items.map((m, i) => `<button class="wall-item" data-k="${i}" aria-label="${mediaKind(m) === 'video' ? 'Video' : 'Photo'} ${i + 1} of ${items.length}. Tap to pick it up">${tile(m, 'wall-img')}<b class="arr-num" aria-hidden="true">${i + 1}</b></button>`).join('')}
      </section>
      <div class="arrange-bar" role="group" aria-label="Arranging">
        <button type="button" class="btn ghost" data-arr="cancel">Cancel</button>
        <span class="muted small" id="arr-sum" aria-live="polite"></span>
        <button type="button" class="btn" data-arr="save">Save order</button>
      </div>`;
  const wallEl = () => root.querySelector('.photo-wall.arranging');
  // The photos in the order they're showing now, and their numbers.
  const order = () => [...wallEl().children].map((el) => arr[+el.dataset.k]);
  const renumber = () => {
    const els = [...wallEl().children];
    els.forEach((el, i) => { el.querySelector('.arr-num').textContent = i + 1; });
    const moved = els.some((el, i) => +el.dataset.k !== i);
    root.querySelector('#arr-sum').textContent = moved ? 'Not saved yet' : '';
  };
  // Move a photo to a new spot; the others slide over to make room.
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const moveTo = (el, target) => {
    const wall = wallEl(), els = [...wall.children], from = els.indexOf(el), to = els.indexOf(target);
    if (from < 0 || to < 0 || from === to) return;
    const before = new Map(els.map((x) => [x, x.getBoundingClientRect()]));
    wall.insertBefore(el, from < to ? target.nextSibling : target);
    if (!still()) els.forEach((x) => {
      if (x === drag?.el) return;
      const a = before.get(x), b = x.getBoundingClientRect(), dx = a.left - b.left, dy = a.top - b.top;
      if (dx || dy) x.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
    renumber();
  };
  let drag = null, picked1 = null, hold = 0, edge = 0;
  const lift = () => {
    if (!drag) return;
    drag.on = true; drag.el.classList.add('lifted');
    try { navigator.vibrate?.(8); } catch (e) {}
    if (picked1) { picked1.classList.remove('picked'); picked1 = null; }
  };
  const follow = () => {
    const r = drag.el.getBoundingClientRect(), t = (drag.el.style.translate || '0px 0px').split(' ').map(parseFloat);
    // where the photo would sit with no offset, so it stays under the finger after the others move
    const baseX = r.left - (t[0] || 0), baseY = r.top - (t[1] || 0);
    drag.el.style.translate = `${drag.x - drag.ox - baseX}px ${drag.y - drag.oy - baseY}px`;
  };
  const autoscroll = () => {
    cancelAnimationFrame(edge);
    if (!drag?.on) return;
    const v = drag.y < 90 ? -10 : drag.y > innerHeight - 140 ? 10 : 0;
    if (v) { window.scrollBy(0, v); follow(); spot(); }
    edge = requestAnimationFrame(autoscroll);
  };
  const spot = () => {
    drag.el.style.pointerEvents = 'none';
    const under = document.elementFromPoint(drag.x, drag.y)?.closest('.photo-wall.arranging .wall-item');
    drag.el.style.pointerEvents = '';
    if (under && under !== drag.el) { moveTo(drag.el, under); follow(); }
  };
  const onDown = (e) => {
    const el = arr && e.target.closest('.photo-wall.arranging .wall-item');
    if (!el || e.button > 0) return;
    const r = el.getBoundingClientRect();
    drag = { el, id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, ox: e.clientX - r.left, oy: e.clientY - r.top, on: false, touch: e.pointerType !== 'mouse' };
    if (!drag.touch) { e.preventDefault(); return; } // a mouse drags straight away
    hold = setTimeout(() => { lift(); try { el.setPointerCapture(drag.id); } catch (er) {} autoscroll(); }, 260);
  };
  const onMove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.x = e.clientX; drag.y = e.clientY;
    const far = Math.hypot(drag.x - drag.sx, drag.y - drag.sy) > 8;
    if (!drag.on) {
      if (!far) return;
      if (drag.touch) { clearTimeout(hold); drag = null; return; } // moved before holding: that's a scroll
      lift(); try { drag.el.setPointerCapture(drag.id); } catch (er) {} autoscroll();
    }
    follow(); spot();
  };
  const onUp = (e) => {
    clearTimeout(hold);
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null; cancelAnimationFrame(edge);
    if (!d.on) return tapPick(d.el);
    const r = d.el.getBoundingClientRect();
    d.el.classList.remove('lifted'); d.el.style.translate = '';
    const b = d.el.getBoundingClientRect();
    if (!still()) d.el.animate([{ transform: `translate(${r.left - b.left}px, ${r.top - b.top}px) scale(1.06)` }, { transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.2,.8,.2,1)' });
    d.el.dataset.dragged = '1';
  };
  // Tap one photo to pick it up, then tap another to put it in that spot.
  const tapPick = (el) => {
    if (!picked1) { picked1 = el; el.classList.add('picked'); el.setAttribute('aria-pressed', 'true'); root.querySelector('#arr-sum').textContent = 'Now tap where it goes'; return; }
    const a = picked1; picked1 = null; a.classList.remove('picked'); a.removeAttribute('aria-pressed');
    if (a !== el) moveTo(a, el); else renumber();
  };
  // While a photo is lifted, the page doesn't scroll under the finger (only near the top and bottom edges).
  const noScroll = (e) => { if (drag?.on) e.preventDefault(); };
  root.addEventListener('pointerdown', onDown);
  root.addEventListener('pointermove', onMove);
  root.addEventListener('pointerup', onUp);
  root.addEventListener('pointercancel', (e) => { if (drag?.on) onUp(e); else { clearTimeout(hold); drag = null; } });
  root.addEventListener('touchmove', noScroll, { passive: false });
  root.addEventListener('contextmenu', (e) => { if (arr && e.target.closest('.photo-wall.arranging')) e.preventDefault(); });
  const stopArranging = () => { arr = null; picked1 = null; drag = null; document.body.classList.remove('arranging-photos'); render(); };
  // Saved over the latest copy of the album: anything added meanwhile goes at the end, anything taken out stays out.
  const reorder = (now, want) => {
    const have = new Map((now || []).map((m) => [m.url, m]));
    const first = want.map((m) => have.get(m.url)).filter(Boolean), used = new Set(first.map((m) => m.url));
    return [...first, ...(now || []).filter((m) => !used.has(m.url))];
  };
  const saveOrder = async (btn) => {
    const want = order();
    btn.disabled = true;
    try {
      const fresh = (await S.get(here)) || p;
      await S.update(here, { media: reorder(fresh.media, want) });
    } catch (e) { btn.disabled = false; return toast(why("The new order didn't save.", e), 9000); }
    // The same order in your copies of this album in other circles.
    const l = mine(), missed = [];
    await Promise.all(l.map(async (c) => {
      try { const d = await S.get(albumIn(c, id)); if (d) await S.update(albumIn(c, id), { media: reorder(d.media, want) }); }
      catch (e) { missed.push(c); }
    }));
    stopArranging();
    toast(missed.length ? `Saved here, but not in ${nameList(missed)}.` : `Saved.${l.length ? ` The order changed in ${nameList(l)} too.` : ''}`, missed.length ? 9000 : 3000);
  };

  const onClick = async (e) => {
    if (arr) {
      const a = e.target.closest('[data-arr]');
      if (a?.dataset.arr === 'cancel') stopArranging();
      if (a?.dataset.arr === 'save') saveOrder(a);
      return;
    }
    const open = e.target.closest('[data-open]');
    if (open) {
      const can = p.by === st.me || app.isAdmin();
      return viewer(p.media || [], +open.dataset.open, can ? (m) => removeItem(here, p, m, () => refresh().then(() => mine())) : null);
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'edit') {
      const r = await sheet({ title: 'Edit album', ...(p.household ? {} : { danger: 'Delete album' }), fields: [
        { name: 'title', label: 'Title', value: p.title, required: true },
        { name: 'caption', label: 'Caption', type: 'textarea', rows: 2, value: p.caption || '' },
        ...(albumYear(p) <= thisYear() && !p.household ? [{ name: 'date', label: 'Date it happened', type: 'date', value: dayOf(p) }] : []),
        ...(mine().length ? [checksField('also', 'Make the same changes in', mine(), true)] : []),
      ] });
      if (!r) return;
      if (r.__danger) {
        const l = mine();
        const x = await sheet({ title: 'Delete this album?', intro: `It will be removed for everyone in ${st.circle?.name || 'this circle'}.${l.length ? ' It stays in your other circles unless you choose them.' : ''}`, submit: 'Delete', fields: l.length ? [checksField('also', 'Also delete it from', l, false)] : [] });
        if (!x) return;
        const also = l.filter((c) => (x.also || []).includes(c.cid)), missed = [];
        await S.del(here);
        await Promise.all(also.map((c) => S.del(albumIn(c, id)).catch(() => missed.push(c))));
        if (missed.length) toast(`It could not be deleted from ${nameList(missed)}.`, 9000);
        app.go('#/album');
        return;
      }
      const d = /^\d{4}-\d{2}-\d{2}$/.test(r.date || '') && r.date <= today() ? r.date : dayOf(p);
      const change = { title: r.title, caption: r.caption, ...(d !== dayOf(p) ? { date: d, at: atFor(d), year: Number(d.slice(0, 4)) } : {}) }, missed = [];
      const also = picked(r.also);
      await S.update(here, change);
      await Promise.all(also.map((c) => S.update(albumIn(c, id), change).catch(() => missed.push(c))));
      if (missed.length) toast(`It could not be changed in ${nameList(missed)}.`, 9000);
    }
    if (b.dataset.act === 'circle') await addToCircle();
    if (b.dataset.act === 'arrange') { arr = [...(p.media || [])]; document.body.classList.add('arranging-photos'); render(); window.scrollTo(0, 0); }
    if (b.dataset.act === 'add' || b.dataset.act === 'add-videos') {
      const r = await pickAndUpload(app, { title: p.title, withTitle: false, heading: 'Add to ' + (p.title || 'album'), circles: refresh().then((l) => l.filter((c) => c.doc)) }, b.dataset.act === 'add-videos' ? 'videos' : 'photos');
      if (!r) return;
      saveAsTheyFinish(r, id, [here, ...r.also.map((c) => albumIn(c, id))]);
    }
  };
  // Put this album in another of your circles as well. No uploading again: it uses the same photos.
  const addToCircle = async () => {
    const l = circles.filter((c) => !c.doc), open = l.filter((c) => !c.paused);
    if (!open.length) return toast(`Uploads are paused in ${nameList(l)}, so albums can't be added there right now.`, 7000);
    const r = await sheet({ title: 'Add to another circle', submit: 'Add album', intro: 'Everyone in the circles you choose will see this album, including photos other people added to it.',
      fields: [checksField('to', 'Add it to', open, open.length === 1)] });
    const chosen = picked(r?.to);
    if (!chosen.length) return;
    const missed = [], now = (await S.get(here).catch(() => null)) || p;
    const shared = 1 + copies().length + chosen.length;
    // Counted first, so nobody can delete the photo files in between.
    try { await S.update(here, { shared }); } catch (e) { return toast(why('The album could not be added.', e), 9000); }
    await Promise.all(copies().filter((c) => c.doc.by === c.me || c.admin).map((c) => S.update(albumIn(c, id), { shared }).catch(() => {})));
    await Promise.all(chosen.map(async (c) => {
      try {
        await S.set(albumIn(c, id), { title: now.title || '', caption: now.caption || '', by: c.me, at: now.at, createdAt: Date.now(), date: dayOf(now), year: albumYear(now), media: now.media || [], shared });
        uploading.forEach((u) => { if (u.id === id) u.to(albumIn(c, id)); });
      } catch (e) { console.warn(e); missed.push(c); }
    }));
    const ok = chosen.filter((c) => !missed.includes(c));
    toast([ok.length && `Added to ${nameList(ok)}.`, missed.length && `It could not be added to ${nameList(missed)}. Check your connection and try again.`].filter(Boolean).join(' '), missed.length ? 9000 : 3500);
    refresh();
  };
  root.addEventListener('click', onClick);
  refresh().catch(() => {});
  const unsub = S.watchDoc(here, (d) => { p = d; if (!d) arr = null; render(); });
  render();
  return { destroy: () => { gone = true; unsub(); document.body.classList.remove('arranging-photos'); root.removeEventListener('click', onClick); root.removeEventListener('pointerdown', onDown); root.removeEventListener('pointermove', onMove); root.removeEventListener('pointerup', onUp); root.removeEventListener('touchmove', noScroll); document.querySelector('.viewer')?.remove(); } };
}

// Take one photo or video out of an album for everyone, then delete its files (the original and the small copies).
// Files only go if this person is allowed to delete them (they uploaded them, or they're a circle owner).
// getMine: your copies of this album in other circles; the files stay as long as any circle still shows them.
async function removeItem(here, p, m, getMine) {
  const what = mediaKind(m) === 'video' ? 'video' : 'photo';
  const copies = (p.shared > 1 ? await getMine().catch(() => []) : []).map((c) => ({ ...c, item: (c.doc.media || []).find((x) => x.url === m.url) })).filter((c) => c.item);
  const r = await sheet({ title: `Delete this ${what}?`, intro: 'It will be removed from the album for everyone. Download the original first if you want to keep a copy.', submit: 'Delete', fields: copies.length ? [checksField('also', 'Also delete it from', copies, true)] : [] });
  if (!r) return false;
  let removed = 1;
  const missed = [];
  try { await S.removeFromList(here, 'media', [m]); }
  catch (e) { toast(why(`The ${what} could not be deleted.`, e), 9000); return false; }
  await Promise.all(copies.filter((c) => (r.also || []).includes(c.cid)).map((c) => S.removeFromList(albumIn(c, p.id), 'media', [c.item]).then(() => { removed++; }, () => missed.push(c))));
  if (missed.length) { toast(`Deleted here, but not from ${nameList(missed)}. Check your connection and try there.`, 9000); return true; }
  if (removed >= (p.shared || 1)) [m.url, m.display, m.thumb].filter(Boolean).forEach((u) => S.removeFile(u).catch(() => {}));
  toast(`${what[0].toUpperCase() + what.slice(1)} deleted.`);
  return true;
}

// Full-screen viewer: swipe or use arrows to move through the album; download the original.
// onDelete(item) (album creator and circle owners only) shows a Delete button; it resolves true once deleted.
export function viewer(list, start, onDelete = null) {
  const items = [...list];
  let i = start;
  const el = document.createElement('div');
  el.className = 'viewer';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  const paint = () => {
    const m = items[i];
    reset(); el.classList.remove('zoomed'); // each photo opens whole
    el.innerHTML = `
      <div class="viewer-top"><span>${i + 1} of ${items.length}</span>
        <a class="viewer-dl" href="${esc(safeUrl(m.url))}" download="${esc(m.name || 'photo')}" target="_blank" rel="noopener">${icon('download', 16)}<span>Original · ${fmtSize(m.size || 0)}</span></a>
        ${onDelete ? `<button class="viewer-btn" data-del aria-label="Delete this ${mediaKind(m) === 'video' ? 'video' : 'photo'}">${icon('trash', 20)}</button>` : ''}
        <button class="viewer-btn" data-close aria-label="Close">${icon('x', 22)}</button></div>
      <div class="viewer-stage">${mediaKind(m) === 'video'
        ? `<video src="${esc(safeUrl(m.url))}"${m.thumb ? ` poster="${esc(safeUrl(m.thumb))}"` : ''} controls playsinline autoplay></video>`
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
  // Zoom: pinch (or double-tap) a photo to zoom in, drag to look around it, pinch back out to see it whole.
  // Swiping to the next photo (and down to close) only happens when the photo isn't zoomed in and only one finger
  // was used, so zooming never jumps to another photo.
  let z = { s: 1, x: 0, y: 0 }, g = null, multi = false, lastTap = 0;
  const img = () => el.querySelector('.viewer-stage img');
  const box = () => { const st = el.querySelector('.viewer-stage'), im = img(); const W = st.clientWidth, H = st.clientHeight;
    const nw = im?.naturalWidth || W, nh = im?.naturalHeight || H, fit = Math.min(W / nw, H / nh); return { W, H, cw: nw * fit, ch: nh * fit, r: st.getBoundingClientRect() }; };
  const show = (smooth) => {
    const im = img(); if (!im) return;
    const b = box(), mx = Math.max(0, (b.cw * z.s - b.W) / 2), my = Math.max(0, (b.ch * z.s - b.H) / 2);
    z.x = Math.min(mx, Math.max(-mx, z.x)); z.y = Math.min(my, Math.max(-my, z.y));
    im.style.transition = smooth ? 'transform .25s ease-out' : 'none';
    im.style.transform = z.s > 1 ? `translate(${z.x}px, ${z.y}px) scale(${z.s})` : '';
    el.classList.toggle('zoomed', z.s > 1);
  };
  const zoomTo = (s2, cx, cy, smooth) => { // keep the spot under (cx, cy) in place
    const b = box(), px = cx - b.r.left - b.W / 2, py = cy - b.r.top - b.H / 2, k = s2 / z.s;
    z = { s: s2, x: px - (px - z.x) * k, y: py - (py - z.y) * k };
    if (s2 <= 1) z = { s: 1, x: 0, y: 0 };
    show(smooth);
  };
  const reset = () => { z = { s: 1, x: 0, y: 0 }; multi = false; g = null; };
  const two = (t) => { const a = t[0], b = t[1]; return { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1, x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }; };
  el.addEventListener('touchstart', (e) => {
    if (e.target.closest('.viewer-top, .viewer-btn, video')) { g = null; return; }
    if (e.touches.length >= 2) {
      multi = true;
      if (!img()) { g = null; return; }
      const p2 = two(e.touches); g = { pinch: true, d0: p2.d, s0: z.s, x: p2.x, y: p2.y };
      return;
    }
    const t = e.touches[0];
    g = { pinch: false, x0: t.clientX, y0: t.clientY, zx: z.x, zy: z.y, at: Date.now() };
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (!g) return;
    if (g.pinch && e.touches.length >= 2) {
      e.preventDefault();
      const p2 = two(e.touches);
      const s2 = Math.min(5, Math.max(0.8, g.s0 * p2.d / g.d0));
      // move with the fingers, and grow around the spot between them
      z.x += p2.x - g.x; z.y += p2.y - g.y; g.x = p2.x; g.y = p2.y;
      zoomTo(Math.max(1.0001, s2), p2.x, p2.y, false);
      if (s2 < 1) { const im = img(); if (im) im.style.transform = `scale(${s2})`; }
      return;
    }
    if (!g.pinch && z.s > 1 && e.touches.length === 1) { // zoomed in: one finger looks around the photo
      e.preventDefault();
      const t = e.touches[0];
      z.x = g.zx + (t.clientX - g.x0); z.y = g.zy + (t.clientY - g.y0); show(false);
    }
  }, { passive: false });
  el.addEventListener('touchend', (e) => {
    if (!g) return;
    if (e.touches.length === 1 && g.pinch) { // one finger lifted: carry on looking around with the other
      const t = e.touches[0]; g = { pinch: false, x0: t.clientX, y0: t.clientY, zx: z.x, zy: z.y, at: 0 }; return;
    }
    if (e.touches.length) return;
    const was = g; g = null;
    if (z.s < 1.05) { z = { s: 1, x: 0, y: 0 }; show(true); }
    if (multi) { multi = false; return; } // a pinch never changes the photo
    const t = e.changedTouches[0], dx = t.clientX - was.x0, dy = t.clientY - was.y0;
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && img()) { // a tap: two quick taps zoom in (or back out)
      if (Date.now() - lastTap < 300) { lastTap = 0; zoomTo(z.s > 1 ? 1 : 2.5, t.clientX, t.clientY, true); e.preventDefault(); return; }
      lastTap = Date.now(); return;
    }
    if (z.s > 1) return; // zoomed in: the drag looked around the photo
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
    else if (dy > 90 && Math.abs(dy) > Math.abs(dx)) close(); // swipe down to close
  });
  el.addEventListener('touchcancel', () => { g = null; multi = false; });
  ['gesturestart', 'gesturechange'].forEach((t) => el.addEventListener(t, (e) => e.preventDefault()));
  // A computer: double-click zooms, and Ctrl + scroll (a trackpad pinch) zooms around the pointer.
  el.addEventListener('dblclick', (e) => { if (e.target.closest('.viewer-stage img')) zoomTo(z.s > 1 ? 1 : 2.5, e.clientX, e.clientY, true); });
  el.addEventListener('wheel', (e) => { if (!e.ctrlKey || !img()) return; e.preventDefault(); zoomTo(Math.min(5, Math.max(1, z.s * Math.exp(-e.deltaY * 0.01))), e.clientX, e.clientY, false); }, { passive: false });
  document.addEventListener('keydown', onKey);
  paint();
  document.body.appendChild(el);
}
