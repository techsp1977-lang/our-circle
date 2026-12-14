// Your circles: switch between the families you belong to (your own, your parents', your in-laws'…),
// start a new one, or join one with an invite link.
import * as S from './store.js';
import { esc, icon, toast, sheet } from './ui.js';

// [{ id, name, current }] for every circle on this account that's still open to you.
export async function listCircles(app) {
  const u = (await S.get(`users/${app.state.uid}`).catch(() => null)) || {};
  const ids = [...new Set([...(u.circles || []), app.state.cid].filter(Boolean))];
  const rows = await Promise.all(ids.map(async (id) => {
    const c = id === app.state.cid ? app.state.circle : await S.get(`circles/${id}`).catch(() => null);
    return c ? { id, name: c.name || 'Family', current: id === app.state.cid } : null;
  }));
  return rows.filter(Boolean);
}

// Circles you deleted in the last 30 days, which you can still restore: [{ cid, name, purgeAt }].
export async function trashedCircles(uid) {
  const u = (await S.get(`users/${uid}`).catch(() => null)) || {};
  return (u.trashed || []).filter((t) => t?.cid && t.purgeAt > Date.now()).sort((a, b) => a.purgeAt - b.purgeAt);
}
const untilText = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// The "Recently deleted" list: one row per circle, tapping it offers Restore (or erasing it now).
export function trashHTML(list) {
  if (!list?.length) return '';
  return `<p class="eyebrow trash-label">Recently deleted</p>
    <div class="card list trash-list">${list.map((t) => `<button class="li" data-trash="${esc(t.cid)}" data-name="${esc(t.name)}">
      <span class="sq soft">${icon('trash', 18)}</span>
      <span class="li-main"><span class="li-title">${esc(t.name)}</span><span class="li-sub">You can restore it until ${untilText(t.purgeAt)}</span></span>
      <span class="li-when trash-go">Restore</span>
    </button>`).join('')}</div>`;
}

// Tapped a deleted circle: restore it (then done(cid, name) opens it), or erase it for good now.
export async function trashAction(cid, name, done) {
  const r = await sheet({
    title: `Restore ${name}?`,
    intro: 'It comes back for everyone who was in it, with all its photos, chats and dates, just as it was.',
    submit: 'Restore circle', danger: 'Erase now',
  });
  if (r?.__danger) {
    const sure = sheet({
      title: `Erase ${name} for good?`,
      intro: "Its photos and videos, albums, chats, dates and family tree are erased for everyone. This can't be undone.",
      submit: 'Erase forever', cancel: 'Keep it in the trash',
    });
    [...document.querySelectorAll('.sheet-wrap')].at(-1)?.querySelector('button[type=submit]')?.classList.add('destroy');
    if (!(await sure)) return false;
    toast('Erasing the circle…', 120000);
    try { await S.callFn('billing', { action: 'purgeCircle', cid }); toast(`${name} was erased.`); return 'erased'; }
    catch (e) { toast(e?.message || 'It was not erased. Try again.', 9000); return false; }
  }
  if (!r) return false;
  toast(`Restoring ${name}…`, 60000);
  try { await S.callFn('billing', { action: 'restoreCircle', cid }); toast(`${name} is back.`); await done(cid, name); return 'restored'; }
  catch (e) { toast(e?.message || 'It was not restored. Try again.', 9000); return false; }
}

// A bottom sheet listing your circles. Tap one to switch.
export async function openSwitcher(app) {
  document.querySelectorAll('.sheet-wrap.circles-sheet').forEach((w) => w.remove());
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap circles-sheet';
  const unread = (cid) => app.otherUnread().some((o) => o.cid === cid);
  let trashed = [];
  const paint = (rows) => {
    wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="Your circles">
      <div class="sheet-head"><h2>Your circles</h2><button type="button" class="icon-btn" data-x aria-label="Close">${icon('x')}</button></div>
      <div class="card list circle-list">
        ${rows ? rows.map((c) => `<button class="li" data-cid="${esc(c.id)}" ${c.current ? 'aria-current="true"' : ''}>
          <span class="sq soft">${icon('family', 20)}</span>
          <span class="li-main"><span class="li-title">${esc(c.name)}</span>${c.current ? '<span class="li-sub">You\'re here</span>' : unread(c.id) ? '<span class="li-sub strong">New messages</span>' : ''}</span>
          ${c.current ? icon('check', 18) : icon('next', 18)}
        </button>`).join('') : '<p class="pad muted">Loading…</p>'}
      </div>
      ${trashHTML(trashed)}
      <button class="btn ghost wide" data-new>${icon('plus', 16)} Start a new circle</button>
      <p class="hint">To join another family's circle, open the invite link they send you while signed in. It's added here.</p>
    </div>`;
  };
  paint(null);
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener('click', async (e) => {
    if (e.target === wrap || e.target.closest('[data-x]')) return close();
    if (e.target.closest('[data-new]')) { close(); return app.newCircle(); }
    const t = e.target.closest('[data-trash]');
    if (t) {
      close();
      await trashAction(t.dataset.trash, t.dataset.name, (cid, name) => app.switchCircle(cid, name));
      return;
    }
    const b = e.target.closest('[data-cid]');
    if (!b) return;
    close();
    if (b.dataset.cid !== app.state.cid) await app.switchCircle(b.dataset.cid, b.querySelector('.li-title')?.textContent || '');
  });
  try { const [rows, tr] = await Promise.all([listCircles(app), trashedCircles(app.state.uid)]); trashed = tr; paint(rows); rows.filter((c) => !c.current).forEach((c) => app.prefetchCircle(c.id)); }
  catch (e) { toast('Could not load your circles. Check your connection.'); }
}
