import { APP_NAME, APP_TAGLINE, DEFAULT_CHECKIN_DAYS } from './config.js';
import * as S from './store.js';
import { esc, icon, toast, $, sheet, face } from './ui.js';
import { setBadge, countOpen, pushState, keepPushFresh, clearNotice } from './push.js';
import { THEMES, theme, applyTheme, DEFAULT_THEME } from './themes.js';
import { lockGate, webauthnSupported, phoneHasPasskey, prepared, passkeySignIn, explain, faceLabel } from './lock.js';
import { today } from './dates.js';

// ───────────── shared app state ─────────────
const state = {
  uid: null, cid: null, circle: null, access: null, me: null,
  members: {}, households: [], events: [], chats: {}, prefs: {}, pins: [], ready: false,
  others: {}, // your other circles: { cid: { name, me, chats } }, so new messages there show here too
  billingOn: false, // plans switched on by the owner (config/billing)
};
const listeners = new Set();
let subs = [];
let view = null;

const app = {
  state,
  on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  emit: () => listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } }),
  go: (hash) => { if (location.hash === hash) route(); else location.hash = hash; },
  path: (sub) => `circles/${state.cid}/${sub}`,
  member: (id) => state.members[id],
  myMember: () => state.members[state.me],
  isAdmin: () => state.access?.role === 'admin',
  // Household organizers run their household and the ones directly under it (the security rules say the same).
  runs: (hid) => {
    const h = state.households.find((x) => x.id === hid);
    if (!h || !state.me) return false;
    const parent = h.parentId && state.households.find((x) => x.id === h.parentId);
    return (h.managers || []).includes(state.me) || !!(parent && (parent.managers || []).includes(state.me));
  },
  runsAny: () => state.households.some((h) => app.runs(h.id)),
  membersOf: (hid) => Object.values(state.members).filter((m) => m.householdId === hid).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
  household: (hid) => state.households.find((h) => h.id === hid),
  // 0 means check-in nudges are off; households in prefs.noCheckin never get one.
  // The journal can be turned off in My page > Settings: it leaves the menu and the Family tab (pages are kept).
  journalOn: () => state.prefs.journal !== false,
  checkinDays: () => (state.prefs.checkinDays === 0 ? 0 : Number(state.prefs.checkinDays) || DEFAULT_CHECKIN_DAYS),
  checkinMuted: (hid) => (state.prefs.noCheckin || []).includes(hid),
  async setCheckinMuted(hid, muted) {
    const list = new Set(state.prefs.noCheckin || []);
    muted ? list.add(hid) : list.delete(hid);
    await S.set(`users/${state.uid}`, { prefs: { ...state.prefs, noCheckin: [...list] } }, true);
  },
  // Nudges you've cleared: a check-in you've done some other way (a call, a visit) restarts that household's
  // clock, and a big day you've seen stops counting on the bell for the rest of the day.
  checkedIn: (hid) => Number(state.prefs.checkedIn?.[hid]) || 0,
  seenToday: (evId) => state.prefs.seenDay?.[evId] === today(),
  async clearNudges({ households = [], events = [] } = {}) {
    const checkedIn = { ...(state.prefs.checkedIn || {}) }, seenDay = {};
    for (const [id, d] of Object.entries(state.prefs.seenDay || {})) if (d === today()) seenDay[id] = d;
    households.forEach((hid) => { checkedIn[hid] = Date.now(); });
    events.forEach((id) => { seenDay[id] = today(); });
    state.prefs = { ...state.prefs, checkedIn, seenDay };
    await S.set(`users/${state.uid}`, { prefs: state.prefs }, true);
  },
  chatList: () => Object.values(state.chats).sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0)),

  // Find or create the conversation for exactly these people (always includes me).
  async chatFor(memberIds, { name = '', kind = 'group', householdId = null } = {}) {
    const ids = [...new Set([...memberIds, state.me])].sort(), path = (id) => `circles/${cid}/chats/${id}`, cid = state.cid;
    const id = 'p_' + ids.join('_');
    if (!state.chats[id]) {
      const existing = await S.get(path(id));
      // Never reuse a chat that doesn't match exactly these people (one set up ahead of time by someone else).
      if (existing && (existing.kind === 'everyone' || [...(existing.memberIds || [])].sort().join('_') !== ids.join('_'))) {
        throw new Error('This conversation looks wrong. Ask a circle owner to check it.');
      }
      if (!existing) {
        await S.set(path(id), {
          kind: ids.length === 2 ? 'direct' : kind, name, memberIds: ids, householdId,
          lastText: '', lastAt: Date.now(), lastBy: null, reads: {}, sent: {},
        });
      }
    }
    return id;
  },
  async chatForHousehold(hid) {
    const h = app.household(hid);
    const ids = app.membersOf(hid).map((m) => m.id);
    return app.chatFor(ids, { name: h?.name || '', kind: 'household', householdId: hid });
  },
  // Go to another of your circles; it's remembered as the one to open next time.
  async switchCircle(cid, name = '', hash = '#/family') {
    const was = location.hash;
    // Change the address without redrawing the circle we're leaving.
    history.replaceState(null, '', location.pathname + location.search + hash);
    if (await openCircle(cid, { smooth: true, name })) { S.set(`users/${state.uid}`, { current: cid }, true).catch(() => {}); return; }
    history.replaceState(null, '', location.pathname + location.search + was);
    toast('That circle is no longer available on this account.');
  },
  // Load another circle's family in the background (when the switcher opens), so switching to it is instant.
  prefetchCircle: (cid) => prefetch(cid),
  // Your photo is the same in every circle you belong to.
  async setMyPhoto(url) {
    await S.update(app.path('members/' + state.me), { photo: url });
    const here = state.cid, uid = state.uid;
    const u = (await S.get(`users/${uid}`).catch(() => null)) || {};
    await Promise.all((u.circles || []).filter((cid) => cid !== here).map(async (cid) => {
      const acc = await S.get(`circles/${cid}/access/${uid}`).catch(() => null);
      if (acc?.memberId) await S.update(`circles/${cid}/members/${acc.memberId}`, { photo: url }).catch(() => {});
    }));
  },
  // Joined or started a circle without a photo? Bring yours over from another circle.
  async fillMyPhoto() {
    const cid = state.cid, uid = state.uid;
    if (!state.me || app.myMember()?.photo) return;
    const u = (await S.get(`users/${uid}`).catch(() => null)) || {};
    for (const other of (u.circles || []).filter((c) => c !== cid)) {
      const acc = await S.get(`circles/${other}/access/${uid}`).catch(() => null);
      const m = acc?.memberId && await S.get(`circles/${other}/members/${acc.memberId}`).catch(() => null);
      if (m?.photo) {
        if (state.cid === cid && !app.myMember()?.photo) await S.update(app.path('members/' + state.me), { photo: m.photo }).catch(() => {});
        return;
      }
    }
  },
  newCircle() { renderOnboarding('', { back: state.cid, myName: app.myMember()?.name || '' }); },
  async openSwitcher() { (await import('./circles.js')).openSwitcher(app); },
  // The whole-family chat is made once per circle. The copy saved on this phone answers first, so opening the
  // app never waits on the network for this.
  async ensureEveryone() {
    const p = app.path('chats/everyone');
    if (state.chats?.everyone) return 'everyone';
    if (!(await S.getFast(p))) {
      await S.set(p, { kind: 'everyone', name: 'Everyone', memberIds: [], lastText: '', lastAt: Date.now(), lastBy: null, reads: {}, sent: {} });
    }
    return 'everyone';
  },

  // Upload originals (no shrinking) and return media records.
  async uploadFiles(files, onProgress) {
    const out = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const safe = (f.name || 'file').replace(/[^\w.\-]+/g, '_').slice(-80);
      // Marked as yours: the storage rules require it, and it lets you delete your own files later.
      const url = await S.upload(app.path(`media/${S.newId()}_${safe}`), f, (p) => onProgress && onProgress((i + p) / files.length), { by: state.uid });
      out.push({ url, type: f.type || 'application/octet-stream', name: f.name || safe, size: f.size || 0 });
    }
    return out;
  },

  // Chat photos and videos: up to three upload at once. Each photo also gets a screen-size copy and a small preview,
  // so chats load quickly on cellular; the untouched original stays for "Download original".
  async uploadChatFiles(files, onProgress, cid = state.cid) {
    const { variants } = await import('./photos.js');
    const sizes = files.map((f) => f.size || 1), total = sizes.reduce((a, b) => a + b, 0), done = files.map(() => 0);
    const tick = (i, p) => { done[i] = p * sizes[i]; onProgress?.(done.reduce((a, b) => a + b, 0) / total); };
    const one = async (f, i) => {
      const safe = (f.name || 'file').replace(/[^\w.\-]+/g, '_').slice(-80), id = S.newId();
      const put = (name, blob, prog) => S.upload(`circles/${cid}/media/${id}_${name}`, blob, prog, { by: state.uid });
      const v = await variants(f).catch(() => null);
      const [url, display, thumb] = await Promise.all([
        put(safe, f, (p) => tick(i, p)),
        v ? put('d_' + safe.replace(/\.\w+$/, '') + '.jpg', v.display) : null,
        v ? put('t_' + safe.replace(/\.\w+$/, '') + '.jpg', v.thumb) : null,
      ]);
      return { url, ...(display ? { display } : {}), ...(thumb ? { thumb } : {}), ...(v ? { w: v.w, h: v.h } : {}), type: f.type || 'application/octet-stream', name: f.name || safe, size: f.size || 0 };
    };
    const out = new Array(files.length);
    let next = 0;
    await Promise.all([0, 1, 2].map(async () => { while (next < files.length) { const i = next++; out[i] = await one(files[i], i); } }));
    return out;
  },

  // Remember which family and who I am at the start: switching circles during a photo upload must not send the
  // message to the other family. The message and the chat list's preview are saved together, or not at all.
  async send(chatId, text, files = [], onProgress) {
    const cid = state.cid, me = state.me, chat = `circles/${cid}/chats/${chatId}`;
    if (chatId === 'everyone') await app.ensureEveryone();
    const media = files.length ? await app.uploadChatFiles(files, onProgress, cid) : [];
    // Never earlier than the chat's last message (phone clocks differ a little), so it always counts as new.
    const last = (state.cid === cid && state.chats[chatId]?.lastAt) || 0;
    const now = last >= Date.now() && last - Date.now() < 10 * 60000 ? last + 1 : Date.now();
    const msgId = S.newId();
    const preview = text || (media.length ? (media[0].type.startsWith('video') ? 'Sent a video' : `Sent ${media.length > 1 ? media.length + ' photos' : 'a photo'}`) : '');
    await S.batch([
      { op: 'set', path: `${chat}/messages/${msgId}`, data: { by: me, text: text || '', media, at: now } },
      { op: 'update', path: chat, data: { lastText: preview.slice(0, 140), lastAt: now, lastBy: me, ['sent.' + me]: now, ['reads.' + me]: now } },
    ]);
    // Phone notifications for everyone else in the chat (the server checks it's really my new message).
    S.callFn('notify', { action: 'send', cid, chatId, msgId }).catch(() => {});
  },
};
window.__app = app; // handy for troubleshooting in the browser console

// ───────────── views ─────────────
const VIEWS = {
  family: () => import('./hub.js'),
  chats: () => import('./chats.js'),
  chat: () => import('./chats.js'),
  album: () => import('./album.js'),
  journal: () => import('./journal.js'),
  book: () => import('./journal.js'),
  me: () => import('./me.js'),
  manage: () => import('./manage.js'),
  calendar: () => import('./calendar.js'),
  admin: () => import('./admin.js'),
};
// The bottom tabs are what the family uses most; the rest live in the ☰ menu (and the computer's sidebar).
const TABS = [['family', 'Our Family', 'family'], ['chats', 'Chats', 'chat'], ['album', 'Album', 'album'], ['calendar', 'Calendar', 'cal']];
const MENU = [['me', 'My page', 'user'], ['journal', 'Journal', 'book']];

// Where you've been, so a Back arrow returns to the page you came from (scrolled where you left it).
// The list is saved on this phone too, so Back still works after the phone closed the app in the background
// (or the app updated itself) and you came back, for example from a notification.
const pagesBefore = [], scrollAt = {};
let hereHash = '', goingBack = false, navCid = null;
const NAV = 'oc-nav';
function saveNav() { try { localStorage.setItem(NAV, JSON.stringify({ cid: state.cid, stack: pagesBefore, here: hereHash, at: Date.now() })); } catch (e) {} }
function restoreNav() {
  if (navCid === state.cid) return;
  navCid = state.cid; pagesBefore.length = 0; hereHash = '';
  try {
    const n = JSON.parse(localStorage.getItem(NAV) || 'null');
    if (!n || n.cid !== state.cid || Date.now() - n.at > 2 * 864e5) return;
    pagesBefore.push(...(n.stack || []).slice(-30));
    if (n.here && n.here !== (location.hash || '#/family')) pagesBefore.push(n.here);
  } catch (e) {}
}
app.back = (fallback) => {
  let to = pagesBefore.pop();
  while (to && to === location.hash) to = pagesBefore.pop();
  goingBack = true;
  app.go(to || fallback);
};
// Back from a chat always goes home to the family circles, scrolled where you left them.
app.home = () => { pagesBefore.length = 0; goingBack = true; app.go('#/family'); };
// Any link marked data-back="#/somewhere" goes back the same way (its href is the fallback).
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-back], [data-home]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  if (a.hasAttribute('data-home')) app.home(); else app.back(a.dataset.back);
});

let routeNo = 0, stamp = 0;
// The phone's own Back (a swipe from the edge, or the browser's button) goes to an entry we stamped earlier.
function swipedBack() {
  const n = history.state?.oc;
  if (n) { const back = n < stamp; stamp = n; return back; }
  stamp = Math.max(Date.now(), stamp + 1);
  try { history.replaceState({ ...(history.state || {}), oc: stamp }, ''); } catch (e) {}
  return false;
}
// Put the page back where it was scrolled. It may still be filling in, so keep trying briefly (until you touch it).
function scrollBack(y, mine) {
  const until = performance.now() + 700;
  let touched = false;
  const stop = () => { touched = true; };
  const kinds = ['touchstart', 'wheel', 'keydown', 'pointerdown'];
  kinds.forEach((k) => window.addEventListener(k, stop, { passive: true, once: true }));
  const step = () => {
    if (!touched && mine === routeNo) {
      window.scrollTo(0, y);
      if (Math.abs(window.scrollY - y) > 2 && performance.now() < until) { requestAnimationFrame(step); return; }
    }
    kinds.forEach((k) => window.removeEventListener(k, stop));
  };
  step(); requestAnimationFrame(step);
}
let entering = null;

async function route() {
  if (!state.ready) return;
  const mine = ++routeNo;
  restoreNav();
  if (swipedBack() && !goingBack) {
    goingBack = true;
    if (pagesBefore[pagesBefore.length - 1] === (location.hash || '#/family')) pagesBefore.pop();
  }
  const leaving = hereHash, back = goingBack;
  goingBack = false;
  hereHash = location.hash || '#/family';
  if (leaving) scrollAt[leaving] = window.scrollY;
  if (!back && leaving && leaving !== hereHash) { pagesBefore.push(leaving); if (pagesBefore.length > 30) pagesBefore.shift(); }
  saveNav();
  const [name = 'family', ...args] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const key = VIEWS[name] ? name : 'family';
  const mod = await VIEWS[key]();
  if (mine !== routeNo || !state.ready) return; // tapped somewhere else meanwhile
  if (view?.destroy) view.destroy();
  document.querySelectorAll('.sheet-wrap').forEach((s) => s.remove());
  closeMenu();
  const main = $('#main');
  main.innerHTML = '';
  main.scrollTop = 0;
  window.scrollTo(0, 0);
  const tabKey = { chat: 'chats', book: 'journal', manage: 'me', admin: 'me' }[key] || key;
  document.querySelectorAll('.tabbar a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tabKey));
  document.body.dataset.view = key;
  // The new screen rises in once; later updates to it just appear.
  clearTimeout(entering);
  main.classList.add('entering');
  entering = setTimeout(() => main.classList.remove('entering'), 280);
  view = mod.mount(main, app, key, args) || null;
  if (back && scrollAt[hereHash]) scrollBack(scrollAt[hereHash], mine);
  updateBadges();
}

function shell() {
  // Already drawn (switching circles): keep the tab bar and menu, and only change the circle's name.
  if (document.querySelector('.tabbar') && document.getElementById('main')) {
    const n = document.querySelector('.side-brand span'); if (n) n.textContent = state.circle?.name || APP_NAME;
    renderDemoBar();
    return;
  }
  document.body.innerHTML = `
    <div id="demo-bar"></div>
    <main id="main" tabindex="-1"></main>
    <nav class="tabbar" aria-label="Main">
      <button class="side-brand" data-switch aria-label="Switch circles">${icon('family', 22)}<span>${esc(state.circle?.name || APP_NAME)}</span></button>
      ${TABS.map(([k, label, ic]) => `<a href="#/${k}" data-tab="${k}">${icon(ic, 22)}<span>${label}</span><i class="dot" hidden></i></a>`).join('')}
      ${MENU.map(([k, label, ic]) => `<a href="#/${k}" data-tab="${k}" class="tab-more">${icon(ic, 22)}<span>${label}</span></a>`).join('')}
    </nav>
    <button class="menu-btn" id="menu-btn" aria-label="Menu" aria-haspopup="menu" aria-expanded="false">${icon('menu', 22)}</button>`;
  document.body.classList.add('has-menu');
  renderDemoBar();
  document.querySelector('.tabbar [data-switch]').onclick = () => app.openSwitcher();
  document.getElementById('menu-btn').onclick = openMenu;
  // The floating ☰ sits over the page: step it aside while reading down the page, bring it back on any scroll up.
  let lastY = scrollY;
  addEventListener('scroll', () => {
    const y = scrollY;
    if (Math.abs(y - lastY) < 6) return;
    document.body.classList.toggle('menu-tucked', y > lastY && y > 60 && !document.querySelector('.menu-wrap'));
    lastY = y;
  }, { passive: true });
  addEventListener('hashchange', () => document.body.classList.remove('menu-tucked'));
}

// The ☰ menu: My page and Journal, plus family settings for organizers.
function openMenu() {
  const btn = document.getElementById('menu-btn');
  if (document.querySelector('.menu-wrap')) { closeMenu(); return; }
  const here = document.body.dataset.view;
  const items = [...MENU.filter(([k]) => k !== 'journal' || app.journalOn()), ...(app.isAdmin() ? [['manage', 'Family settings', 'gear']] : app.runsAny() ? [['manage', 'Household settings', 'gear']] : [])];
  const wrap = document.createElement('div');
  wrap.className = 'menu-wrap';
  wrap.innerHTML = `<nav class="menu-pop" role="menu" aria-label="More">
    ${items.map(([k, label, ic]) => `<a role="menuitem" href="#/${k}" class="${here === k || (k === 'journal' && here === 'book') ? 'on' : ''}">${icon(ic, 20)}<span>${label}</span></a>`).join('')}
    <button role="menuitem" type="button" data-year>${icon('star', 20)}<span>Year in review video</span></button>
    <button role="menuitem" type="button" data-switch>${icon('family', 20)}<span>Switch family circle</span></button>
    <a role="menuitem" href="tour.html">${icon('next', 20)}<span>Quick tour</span></a>
  </nav>`;
  document.body.appendChild(wrap);
  btn.setAttribute('aria-expanded', 'true');
  wrap.addEventListener('click', (e) => {
    if (e.target.closest('[data-switch]')) { closeMenu(); app.openSwitcher(); return; }
    if (e.target.closest('[data-year]')) { closeMenu(); import('./yearvideo.js').then((m) => m.openYearVideo(app)); return; }
    if (e.target === wrap || e.target.closest('a')) closeMenu();
  });
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeMenu(); btn.focus(); } });
  wrap.querySelector('a, button')?.focus({ preventScroll: true });
}
function closeMenu() {
  document.querySelectorAll('.menu-wrap').forEach((w) => w.remove());
  document.getElementById('menu-btn')?.setAttribute('aria-expanded', 'false');
}

const isUnread = (c, me = state.me) => c.lastBy && c.lastBy !== me && (c.lastAt || 0) > (c.reads?.[me] || 0);
// New messages in your other circles: [{ cid, name, ids }].
app.otherUnread = () => Object.entries(state.others).map(([cid, o]) => ({ cid, name: o.name, ids: Object.values(o.chats).filter((c) => isUnread(c, o.me)).map((c) => c.id) })).filter((o) => o.ids.length);
function updateBadges() {
  const here = app.chatList().filter((c) => isUnread(c)).map((c) => `${state.cid}-${c.id}`);
  const ids = [...here, ...app.otherUnread().flatMap((o) => o.ids.map((id) => `${o.cid}-${id}`))];
  const dot = document.querySelector('.tabbar a[data-tab="chats"] .dot');
  if (dot) dot.hidden = !ids.length;
  setBadge(ids.length, ids);
}

// In-app alert: a banner when a message arrives while you're somewhere other than that chat.
let lastSeen = {}, openedAt = 0;
function noticeNew(rows) {
  for (const c of rows) {
    const prev = lastSeen[c.id] ?? openedAt;
    lastSeen[c.id] = Math.max(prev, c.lastAt || 0);
    if (!state.ready || !isUnread(c) || (c.lastAt || 0) <= prev) continue;
    if (state.prefs.inAppAlerts === false || document.visibilityState !== 'visible') continue;
    if (decodeURIComponent(location.hash) === '#/chat/' + c.id) continue;
    banner(c);
  }
}
function banner(c) {
  document.querySelectorAll('.banner').forEach((b) => b.remove());
  const who = app.member(c.lastBy);
  const where = c.kind === 'everyone' ? 'Everyone' : c.kind === 'direct' ? '' : (c.name || '');
  const b = document.createElement('button');
  b.className = 'banner';
  b.setAttribute('role', 'status');
  b.innerHTML = `${face(who || { name: '?' }, 'sm')}<span class="banner-text"><b>${esc(who?.name || 'New message')}${where ? ' · ' + esc(where) : ''}</b><span>${esc(c.lastText || 'New message')}</span></span>`;
  b.onclick = () => { b.remove(); app.go('#/chat/' + encodeURIComponent(c.id)); };
  showBanner(b);
}
// A message in another of your circles: says which one, and tapping goes there.
function bannerOther(cid, o, c) {
  document.querySelectorAll('.banner').forEach((b) => b.remove());
  const b = document.createElement('button');
  b.className = 'banner';
  b.setAttribute('role', 'status');
  b.innerHTML = `<span class="sq soft">${icon('family', 20)}</span><span class="banner-text"><b>${esc(o.name)}</b><span>${esc(c.lastText || 'New message')}</span></span>`;
  b.onclick = () => { b.remove(); app.switchCircle(cid, o.name, '#/chat/' + encodeURIComponent(c.id)); };
  showBanner(b);
}
function showBanner(b) {
  document.body.appendChild(b);
  setTimeout(() => b.remove(), 6000);
}

function renderDemoBar() {
  const bar = $('#demo-bar');
  if (!bar || !S.isDemo) return;
  const d = S.demo();
  const people = d.people();
  bar.innerHTML = `<div class="demo-bar"><b>Demo</b> · sample data on this device. View as
    <select id="demo-who" aria-label="View the app as">${people.map((p) => `<option value="${p.uid}" ${p.uid === state.uid ? 'selected' : ''}>${esc(state.members[p.memberId]?.name || p.uid)}</option>`).join('')}</select>
    <button class="linkish" id="demo-reset">Reset</button></div>`;
  $('#demo-who').onchange = (e) => d.switchTo(e.target.value);
  $('#demo-reset').onclick = () => d.reset();
}

// ───────────── data subscriptions ─────────────
function stopSubs() { subs.forEach((u) => u && u()); subs = []; watching = new Set(); state.others = {}; }

// Your other circles' chats, watched so their new messages aren't missed while a different circle is open.
let watching = new Set();
function watchOthers(cids) {
  const mine = watching, here = state.cid, uid = state.uid;
  for (const cid of cids) {
    if (cid === here || mine.has(cid)) continue;
    mine.add(cid);
    (async () => {
      const access = await S.getFast(`circles/${cid}/access/${uid}`).catch(() => null);
      const circle = access && await S.getFast(`circles/${cid}`).catch(() => null);
      if (!circle || watching !== mine) return; // no longer in it, or we've moved on
      const o = { name: circle.name || 'Family', me: access.memberId, chats: {} }, seen = {}, since = Date.now();
      state.others[cid] = o;
      const got = (rows) => {
        for (const c of rows) {
          const prev = seen[c.id] ?? since;
          seen[c.id] = Math.max(prev, c.lastAt || 0);
          if (state.ready && isUnread(c, o.me) && (c.lastAt || 0) > prev && state.prefs.inAppAlerts !== false && document.visibilityState === 'visible') bannerOther(cid, o, c);
        }
        app.emit(); updateBadges();
      };
      subs.push(S.watchColl(`circles/${cid}/chats`, { where: [['memberIds', 'array-contains', o.me]] }, (rows) => {
        o.chats = { ...(o.chats.everyone ? { everyone: o.chats.everyone } : {}), ...Object.fromEntries(rows.map((r) => [r.id, r])) }; got(rows);
      }));
      subs.push(S.watchDoc(`circles/${cid}/chats/everyone`, (c) => { if (c) o.chats.everyone = c; else delete o.chats.everyone; got(c ? [c] : []); }));
    })();
  }
}

// What each circle looked like when last seen (or pre-loaded), so switching to it shows it straight away.
const snaps = new Map();
const snapOf = () => ({ circle: state.circle, members: state.members, households: state.households, events: state.events, chats: state.chats, access: state.access });
async function loadSnap(cid, access) {
  const p = `circles/${cid}`;
  const [circle, members, households, events, mine, everyone] = await Promise.all([
    S.getFast(p), S.getColl(`${p}/members`), S.getColl(`${p}/households`, { orderBy: ['order', 'asc'] }), S.getColl(`${p}/events`),
    S.getColl(`${p}/chats`, { where: [['memberIds', 'array-contains', access.memberId]] }).catch(() => []), S.getFast(`${p}/chats/everyone`).catch(() => null)]);
  const chats = Object.fromEntries(mine.map((c) => [c.id, c])); if (everyone) chats.everyone = everyone;
  return { circle, members: Object.fromEntries(members.map((m) => [m.id, m])), households, events, chats, access };
}
async function prefetch(cid) {
  if (!cid || cid === state.cid || snaps.has(cid)) return;
  try { const access = await S.getFast(`circles/${cid}/access/${state.uid}`); if (access) snaps.set(cid, await loadSnap(cid, access)); } catch (e) {}
}

async function openCircle(cid, { smooth = false, name = '' } = {}) {
  // Check access first, so a circle that's gone leaves you where you are.
  const access = await S.getFast(`circles/${cid}/access/${state.uid}`).catch(() => null);
  if (!access) return false;
  // Switching: the page we're on stays (dimmed, "Opening …") until the other circle is loaded, then cross-fades.
  let snap = null;
  if (smooth) {
    if (state.cid) snaps.set(state.cid, snapOf());
    snap = snaps.get(cid) || null;
    if (!snap) {
      document.body.classList.add('switching');
      const note = document.createElement('div'); note.className = 'switch-note'; note.setAttribute('role', 'status');
      note.innerHTML = `<span class="spinner" aria-hidden="true"></span> Opening ${esc(name || 'circle')}…`;
      document.body.appendChild(note);
      try { snap = await loadSnap(cid, access); } catch (e) { snap = null; }
      note.remove();
    }
  }
  const swap = () => new Promise((done) => {
    stopSubs();
    if (view?.destroy) view.destroy();
    view = null;
    Object.assign(state, { cid, circle: snap?.circle || null, members: snap?.members || {}, households: snap?.households || [], events: snap?.events || [], chats: snap?.chats || {}, ready: false });
    state.access = access;
    state.me = access.memberId;
    if (snap?.circle) applyTheme(snap.circle.theme);
    startCircle(cid, !!snap, done);
  });
  if (!smooth) { swap(); return true; } // first open: draw as soon as the family arrives, as before
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    try { await document.startViewTransition(swap).finished; } catch (e) { /* the swap still happened */ }
  } else await swap();
  document.body.classList.remove('switching');
  return true;
}

// Impressions sent from Daily Study: into the journal when the app opens or comes back (journal.js).
const collectStudy = () => { if (state.uid) VIEWS.journal().then((j) => j.collectStudy(app)).catch(() => {}); };
// Daily Study's "Connect Our Circle" opens #/journal/study/<code>. Keep the code (sign-in may come first) and go to
// the journal, which asks once to connect it.
{
  const m = location.hash.match(/^#\/journal\/study\/(ds_[\w-]{32})/);
  if (m) { try { localStorage.setItem('oc-study', m[1]); } catch (e) {} history.replaceState(null, '', location.pathname + location.search + '#/journal'); }
}

// Watch the circle's family live. ready(): called once the page for it is drawn.
function startCircle(cid, haveSnap, ready) {
  lastSeen = {}; openedAt = Date.now();
  let first = { circle: haveSnap, members: haveSnap, households: haveSnap };
  const maybeReady = async () => {
    if (state.ready || !first.circle || !first.members || !first.households) return;
    state.ready = true;
    shell();
    document.title = (state.circle?.name || APP_NAME);
    app.ensureEveryone().catch(() => {}); // in the background: never holds up the first screen
    await route();
    ready?.(); ready = null;
    app.fillMyPhoto().catch(() => {});
    // Notifications: count this visit, check this phone, and keep its notification address current.
    countOpen();
    pushState(state.uid).then(() => app.emit()).catch(() => {});
    keepPushFresh(state.uid);
    setTimeout(collectStudy, 1500);
    // Get the other screens' code ready, so the first tap on each is instant.
    setTimeout(async () => { for (const k of ['chats', 'album', 'calendar', 'me', 'journal', 'manage']) await VIEWS[k]().catch(() => {}); }, 1200);
    // Owners: quietly fix dates saved as plain events that are really birthdays (once the dates have loaded).
    setTimeout(() => { if (state.cid === cid) import('./birthdays.js').then((b) => b.fixBirthdays(app)).catch(() => {}); }, 4000);
  };
  // Several things often arrive together: redraw once for all of them.
  let soon = 0;
  const changed = () => {
    maybeReady();
    if (soon) return;
    soon = setTimeout(() => { soon = 0; if (state.cid === cid) { app.emit(); updateBadges(); } }, 40);
  };

  subs.push(S.watchDoc(`circles/${cid}`, (c) => { state.circle = c; applyTheme(c?.theme); first.circle = true; changed(); }));
  subs.push(S.watchColl(`circles/${cid}/members`, {}, (rows) => {
    state.members = Object.fromEntries(rows.map((r) => [r.id, r])); first.members = true; changed(); renderDemoBar();
  }));
  subs.push(S.watchColl(`circles/${cid}/households`, { orderBy: ['order', 'asc'] }, (rows) => { state.households = rows; first.households = true; changed(); }));
  subs.push(S.watchColl(`circles/${cid}/events`, {}, (rows) => { state.events = rows; changed(); }));
  subs.push(S.watchColl(`circles/${cid}/chats`, { where: [['memberIds', 'array-contains', state.me]] }, (rows) => {
    for (const k of Object.keys(state.chats)) if (k !== 'everyone') delete state.chats[k];
    rows.forEach((r) => (state.chats[r.id] = r)); changed(); noticeNew(rows);
  }));
  subs.push(S.watchDoc(`circles/${cid}/chats/everyone`, (c) => { if (c) { state.chats.everyone = c; noticeNew([c]); } changed(); }));
  // Role changes (made an organizer, or stepped down) show up without reopening the app.
  subs.push(S.watchDoc(`circles/${cid}/access/${state.uid}`, (a) => { if (a && a.role !== state.access?.role) { state.access = a; changed(); } }));
  subs.push(S.watchDoc(`users/${state.uid}`, (u) => { state.prefs = u?.prefs || {}; state.pins = Array.isArray(u?.pins) ? u.pins : []; document.body.classList.toggle('no-journal', state.prefs.journal === false); changed(); watchOthers(u?.circles || []); }));
  subs.push(S.watchDoc('config/billing', (b) => { state.billingOn = !!b?.on; changed(); }));
  if (haveSnap) maybeReady();
}

// ───────────── sign in & onboarding ─────────────
function pendingJoin() {
  const q = new URLSearchParams(location.search).get('join');
  if (q) { try { localStorage.setItem('oc-join', q); } catch (e) {} return q; }
  try { return localStorage.getItem('oc-join'); } catch (e) { return null; }
}
function clearJoin() {
  try { localStorage.removeItem('oc-join'); } catch (e) {}
  if (location.search) history.replaceState(null, '', location.pathname + location.hash);
}

let signInPrep = null;
const MIN_PW = 7; // matches Firebase → Authentication → Settings → Password policy
function renderSignIn(msg = '', email = '') {
  const joining = pendingJoin();
  // The big Face ID button only on a phone where it was set up; otherwise iPhone asks for a QR code or security key.
  const quickFace = webauthnSupported() && phoneHasPasskey();
  document.body.innerHTML = `<div class="auth">
    <div class="auth-card">
      <div class="brand">${icon('family', 30)}<span>${esc(APP_NAME)}</span></div>
      <h1>${joining ? 'You have been invited' : 'Welcome'}</h1>
      <p class="muted">${joining ? 'Create an account or sign in to join your family.' : esc(APP_TAGLINE)}</p>
      ${msg ? `<p class="error" role="alert">${esc(msg)}</p>` : ''}
      ${quickFace ? `<button class="btn wide ${joining ? 'ghost' : ''}" id="faceid">${icon('lock', 18)} Sign in with ${esc(faceLabel())}</button>` : ''}
      <button class="btn wide ${quickFace ? 'ghost' : ''}" id="google">Continue with Google</button>
      <div class="or"><span>or use email</span></div>
      <form id="auth-form" class="stack">
        <label class="field" for="email"><span>Email</span><input id="email" type="email" autocomplete="email" required value="${esc(email)}"></label>
        <label class="field" for="pw"><span>Password</span><input id="pw" type="password" autocomplete="${joining ? 'new-password' : 'current-password'}" required><small>New here? Pick a password of at least ${MIN_PW} characters, then tap Create account.</small></label>
        ${joining
          // Invited: they're almost always new, and the keyboard's Go key presses the first button.
          ? `<button class="btn wide" type="submit" name="mode" value="up">Create account</button>
        <button class="btn wide ghost" type="submit" name="mode" value="in">I already have an account: Sign in</button>`
          : `<button class="btn wide ghost" type="submit" name="mode" value="in">Sign in</button>
        <button class="btn wide ghost" type="submit" name="mode" value="up">Create account</button>`}
      </form>
      <button class="linkish" id="forgot">Forgot password?</button>
      ${webauthnSupported() && !quickFace ? `<p class="muted small center">Want ${esc(faceLabel())}? Sign in with your password once, then go to My page → Settings → Set up. After that, ${esc(faceLabel())} is all you need.</p>
      <button class="linkish" id="faceid">I already set up ${esc(faceLabel())} on this phone</button>` : ''}
      <p class="muted small center"><a href="tour.html">New here? Watch the 1½-minute tour</a> · <a href="about.html">Plans, terms and privacy</a></p>
    </div></div>`;
  const form = $('#auth-form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const mode = e.submitter?.value || 'in';
    const email = $('#email').value.trim(), pw = $('#pw').value;
    if (mode === 'up' && pw.length < MIN_PW) { renderSignIn(`Your password needs at least ${MIN_PW} characters. A short phrase works well, like "sunny porch 77".`, email); return; }
    markFreshSignIn();
    try { mode === 'up' ? await S.auth.signUp(email, pw) : await S.auth.signIn(email, pw); }
    catch (err) { renderSignIn(friendlyAuth(err), email); }
  };
  // Face ID: the server's half is fetched now, so the tap goes straight to Face ID (iPhone requires that).
  if (webauthnSupported()) {
    signInPrep ||= prepared('signInOptions');
    signInPrep.get();
    $('#faceid').onclick = async () => {
      markFreshSignIn();
      try { await S.auth.withToken(await passkeySignIn(signInPrep)); }
      catch (err) { console.warn(err); renderSignIn(err?.name === 'NotAllowedError' ? `${faceLabel()} sign-in was cancelled, or this phone has no Our Circle passkey yet. Sign in with your password once, then go to My page → Settings → Set up.` : explain(err)); }
    };
  }
  $('#google').onclick = async () => { markFreshSignIn(); try { await S.auth.google(); } catch (err) { renderSignIn(friendlyAuth(err)); } };
  $('#forgot').onclick = async () => {
    const email = $('#email').value.trim();
    if (!email) { renderSignIn('Type your email first, then tap Forgot password.'); return; }
    try { await S.auth.reset(email); toast('Password reset email sent.'); } catch (err) { renderSignIn(friendlyAuth(err)); }
  };
}
// A sign-in with the password counts as unlocking, so the Face ID lock doesn't ask again right after it.
function markFreshSignIn() { try { sessionStorage.setItem('oc-fresh-signin', '1'); } catch (e) {} }

function friendlyAuth(err) {
  const c = String(err?.code || err?.message || 'unknown');
  console.warn('Sign-in error:', err);
  const msg = (t) => `${t} (code: ${c.replace('auth/', '')})`;
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found') || c.includes('invalid-login')) return msg('That email and password do not match. New here? Tap Create account instead.');
  if (c.includes('email-already-in-use')) return msg('That email already has an account. Tap Sign in instead.');
  if (c.includes('weak-password') || c.includes('password-does-not-meet')) return msg(`Use a password with at least ${MIN_PW} characters. A short phrase works well, like "sunny porch 77".`);
  if (c.includes('invalid-email')) return msg('That email address does not look right.');
  if (c.includes('operation-not-allowed')) return msg('This sign-in method is turned off. In Firebase: Authentication → Sign-in method → turn on Email/Password (and Google).');
  if (c.includes('configuration-not-found')) return msg('Firebase sign-in is not set up yet. In Firebase: Authentication → click Get started, then turn on Email/Password.');
  if (c.includes('unauthorized-domain')) return msg('This web address is not approved. In Firebase: Authentication → Settings → Authorized domains → add ' + location.hostname);
  if (c.includes('api-key') || c.includes('invalid-api-key')) return msg('The Firebase settings in config.js look wrong. Re-copy the apiKey from Firebase project settings.');
  if (c.includes('popup-closed') || c.includes('cancelled-popup')) return msg('The Google window was closed before finishing.');
  if (c.includes('popup-blocked')) return msg('Your browser blocked the Google window. Allow pop-ups, or use email and password.');
  if (c.includes('network-request-failed')) return msg('Could not reach Firebase. Check your internet connection.');
  if (c.includes('too-many-requests')) return msg('Too many tries. Wait a few minutes and try again.');
  return msg('Sign-in did not work.');
}

// opts.back: the circle to go back to (when starting another circle); opts.myName: prefill your name.
async function renderOnboarding(msg = '', opts = {}) {
  const join = pendingJoin();
  let invite = null, cid = null, code = null;
  if (join) {
    [cid, code] = join.split('.');
    invite = await S.get(`circles/${cid}/invites/${code}`).catch(() => null);
  }
  applyTheme(DEFAULT_THEME);
  // Circles this person deleted lately: offered here too, in case it was their only one.
  const C = await import('./circles.js');
  const trashed = opts.back ? [] : await C.trashedCircles(state.uid).catch(() => []);
  document.body.innerHTML = `<div class="auth"><div class="auth-card">
    <div class="brand">${icon('family', 30)}<span>${esc(APP_NAME)}</span></div>
    ${msg ? `<p class="error" role="alert">${esc(msg)}</p>` : ''}
    ${invite ? '' : C.trashHTML(trashed)}
    ${invite && !invite.used ? `
      <h1>Join as ${esc(invite.memberName)}</h1>
      <p class="muted">${esc(invite.circleName || 'Your family')} invited you. Your profile, birthday and photo are already set up.</p>
      <button class="btn wide" id="join">Join ${esc(invite.circleName || 'the family')}</button>
    ` : `
      ${join ? '<p class="error">That invite link has already been used or is no longer valid. Ask for a new one.</p>' : ''}
      <h1>${opts.back ? 'Start a new circle' : 'Start your family circle'}</h1>
      <p class="muted">You'll be the circle owner. You can add everyone else next.${opts.back ? ' Your other circles stay as they are; switch between them from the family name at the top.' : ''}</p>
      <form id="start" class="stack">
        <label class="field" for="cn"><span>Family name</span><input id="cn" required placeholder="The Bennetts"></label>
        <label class="field" for="yn"><span>Your first name</span><input id="yn" required placeholder="Michael" value="${esc(opts.myName || '')}"></label>
        <label class="field" for="hn"><span>Your household</span><input id="hn" required placeholder="Michael & Sarah"><small>Everyone who lives with you, as you'd write it on a card.</small></label>
        <fieldset class="swatches"><legend>Circle color</legend>${THEMES.map((t, j) => `<label class="swatch" for="tc_${j}" style="--sw:${theme(t.key).swatch}${theme(t.key).swatch2 ? `;--sw2:${theme(t.key).swatch2}` : ''}"><input type="radio" id="tc_${j}" name="theme" value="${t.key}" ${j === 0 ? 'checked' : ''}><span class="sw-dot" aria-hidden="true"></span><span class="sw-name">${t.label}</span></label>`).join('')}</fieldset>
        <p class="muted small">Each household gets its own shade of this color. You can change it later in Family settings.</p>
        <button class="btn wide" type="submit">Create our circle</button>
      </form>
      <p class="muted small">Got an invite link from family? Open that link instead.</p>`}
    ${opts.back ? '<button class="btn ghost wide" id="back">Back</button>' : '<button class="linkish" id="out">Sign out</button>'}
  </div></div>`;
  document.querySelector('.auth-card').addEventListener('click', async (e) => {
    const t = e.target.closest('[data-trash]');
    if (!t) return;
    const ok = await C.trashAction(t.dataset.trash, t.dataset.name, async (cid) => { await S.set(`users/${state.uid}`, { current: cid }, true); location.reload(); });
    if (ok === 'erased') renderOnboarding('', opts); // erased: redraw without it
  });
  $('#out')?.addEventListener('click', () => S.auth.signOut());
  $('#back')?.addEventListener('click', () => openCircle(opts.back));
  $('#start')?.addEventListener('change', (e) => { if (e.target.name === 'theme') applyTheme(e.target.value); });
  $('#join')?.addEventListener('click', async () => {
    try {
      const uid = state.uid;
      await S.batch([
        { op: 'set', path: `circles/${cid}/access/${uid}`, data: { memberId: invite.memberId, role: invite.organizer === true ? 'admin' : 'member', invite: code } },
        { op: 'update', path: `circles/${cid}/invites/${code}`, data: { used: true, usedBy: uid } },
        { op: 'update', path: `circles/${cid}/members/${invite.memberId}`, data: { uid, claimed: true } },
      ]);
      const u = (await S.get(`users/${uid}`)) || {};
      await S.set(`users/${uid}`, { circles: [...new Set([...(u.circles || []), cid])], current: cid, prefs: u.prefs || { checkinDays: DEFAULT_CHECKIN_DAYS } }, true);
      clearJoin();
      location.hash = '#/family';
      await openCircle(cid);
    } catch (e) { console.error(e); renderOnboarding('Joining did not work. The link may have been used already.'); }
  });
  $('#start')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); btn.disabled = true; btn.textContent = 'Creating…';
    try {
      const uid = state.uid, cid2 = S.newId(), mid = S.newId(), hid = S.newId();
      await S.batch([
        { op: 'set', path: `circles/${cid2}`, data: { name: $('#cn').value.trim(), createdBy: uid, createdAt: Date.now(), theme: $('#start').elements.theme?.value || DEFAULT_THEME } },
        { op: 'set', path: `circles/${cid2}/access/${uid}`, data: { memberId: mid, role: 'admin' } },
      ]);
      await S.batch([
        { op: 'set', path: `circles/${cid2}/households/${hid}`, data: { name: $('#hn').value.trim(), order: 0 } },
        { op: 'set', path: `circles/${cid2}/members/${mid}`, data: { name: $('#yn').value.trim(), householdId: hid, order: 0, photo: null, uid, claimed: true, managedBy: [], createdAt: Date.now() } },
      ]);
      const u = (await S.get(`users/${uid}`).catch(() => null)) || {};
      await S.set(`users/${uid}`, { circles: [...new Set([...(u.circles || []), cid2])], current: cid2, prefs: u.prefs || { checkinDays: DEFAULT_CHECKIN_DAYS } }, true);
      clearJoin();
      await openCircle(cid2);
      location.hash = '#/manage';
    } catch (err) { console.error(err); btn.disabled = false; btn.textContent = 'Create our circle'; toast('Could not create the circle. Check your connection.'); }
  });
}

// A newer version of the app was just saved on this phone. Switch to it now if the app only just opened and
// nothing is being typed or chosen; otherwise the next time the app comes back to the screen.
const openedAppAt = Date.now();
let usedApp = false;
['pointerdown', 'keydown'].forEach((k) => window.addEventListener(k, () => { usedApp = true; }, { capture: true, once: true, passive: true }));
function useUpdate() {
  const busy = () => document.querySelector('.sheet-wrap') || ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)
    || [...document.querySelectorAll('textarea, input[type=text]')].some((x) => x.value);
  if (Date.now() - openedAppAt < 8000 && !usedApp && !busy()) { location.reload(); return; }
  const later = () => { if (document.visibilityState === 'visible' && !busy()) location.reload(); };
  document.addEventListener('visibilitychange', later);
}

// A tapped notification: go to that chat in the family it came from, changing circles first if needed.
let noticeCid = '';
function openFromNotice(hash, cid) {
  if (!cid || cid === state.cid) { location.hash = hash; return; }
  if (state.cid) { app.switchCircle(cid, state.others[cid]?.name || '', hash); return; }
  noticeCid = cid; history.replaceState(null, '', location.pathname + location.search + hash); // still starting up
}

// ───────────── start ─────────────
export async function start() {
  try { await S.initStore(); }
  catch (e) {
    document.body.innerHTML = `<div class="auth"><div class="auth-card"><h1>Can't connect</h1><p class="muted">The app could not reach its database. Check your internet connection, then reload.</p></div></div>`;
    return;
  }
  window.addEventListener('hashchange', route);
  // Opened from a notification: which family circle it's from.
  noticeCid = new URLSearchParams(location.search).get('circle') || '';
  if (noticeCid) history.replaceState(null, '', location.pathname + location.hash);
  // Back from Stripe's checkout page.
  const paid = new URLSearchParams(location.search).get('paid');
  if (paid) {
    history.replaceState(null, '', location.pathname + location.hash);
    setTimeout(() => toast(paid === '1' ? 'Thank you! Your family plan is starting. It can take a minute to show here.' : 'Checkout was cancelled. Nothing was charged.', 7000), 1500);
  }
  // Messages from the service worker: a notification was tapped (open that chat), or a push arrived.
  navigator.serviceWorker?.addEventListener('message', (e) => {
    const { type, hash = '', cid = '', tag = '' } = e.data || {};
    if (type === 'open' && /^#\/((chat|album)\/[\w%-]+|chats|calendar|family|me)$/.test(hash)) openFromNotice(hash, cid);
    if (type === 'push') {
      updateBadges();
      // Already reading that chat on this screen: take the notification back off it.
      if (tag && cid === state.cid && document.visibilityState === 'visible' && location.hash === hash) clearNotice(tag);
    }
    if (e.data?.type === 'updated') useUpdate();
  });
  // Coming back to the app: put the right number back on the Home Screen icon.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.ready) { updateBadges(); collectStudy(); } });
  S.auth.onChange(async (user) => {
    stopSubs();
    if (view?.destroy) view.destroy();
    view = null;
    Object.assign(state, { uid: user?.uid || null, ready: false, cid: null });
    if (!user) {
      if (S.isDemo) { S.demo().switchTo('u_michael'); return; }
      renderSignIn();
      // Back from Google without being signed in: say why.
      S.auth.googleError().then((err) => { if (err && !S.auth.uid()) renderSignIn(friendlyAuth(err)); });
      return;
    }
    // Face ID lock for this phone, when it's turned on (My page → This phone).
    if (!(await lockGate(user.uid, () => S.auth.signOut()))) return;
    // If the database can't be reached (not created yet, or rules not published), say so instead of waiting forever.
    let u = null;
    try {
      u = await Promise.race([
        S.getFast(`users/${user.uid}`),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000)),
      ]);
    } catch (err) {
      console.warn('Database check failed:', err);
      const why = String(err?.code || err?.message || '');
      document.body.innerHTML = `<div class="auth"><div class="auth-card">
        <h1>Signed in, but the database isn't answering</h1>
        <p class="muted">You are signed in as ${esc(user.email || 'your account')}. The app could not reach its database${why.includes('permission') ? ' because the security rules are blocking it' : ''}.</p>
        <p class="error">In Firebase, open <b>Firestore Database</b>. If you see <b>Create database</b>, create it (nam5, production mode). Then open its <b>Rules</b> tab, paste in the contents of firestore.rules, and click <b>Publish</b>. (code: ${esc(why || 'unknown')})</p>
        <button class="btn wide" id="retry">Try again</button>
        <button class="linkish" id="out2">Sign out</button></div></div>`;
      document.getElementById('retry').onclick = () => location.reload();
      document.getElementById('out2').onclick = () => S.auth.signOut();
      return;
    }
    const join = pendingJoin();
    if (join && !(u?.circles || []).includes(join.split('.')[0])) { renderOnboarding(); return; }
    if (join) clearJoin();
    const tapped = noticeCid, asked = (u?.circles || []).includes(tapped) ? tapped : null; noticeCid = '';
    const order = [...new Set([asked, u?.current, ...(u?.circles || [])].filter(Boolean))];
    // From a notification, but for a circle that won't open here: don't land in another family's chat.
    for (const cid of order) {
      if (tapped && cid !== tapped) history.replaceState(null, '', location.pathname + '#/family');
      if (await openCircle(cid)) { if (cid !== u?.current) S.set(`users/${user.uid}`, { current: cid }, true).catch(() => {}); return; }
    }
    renderOnboarding(order.length ? 'That family circle is not available on this account.' : '');
  });
  if ('serviceWorker' in navigator && !S.isDemo) navigator.serviceWorker.register('./sw.js').catch(() => {});
}
