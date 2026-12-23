// Opens the app instantly from the copy saved on the phone. Each time the app is opened,
// it downloads the newest version of every file in the background and swaps the whole set
// in at once, so the next open has your latest update (never a mix of old and new files).
// Firebase traffic (messages, photos, sign-in) is never touched here; only Firebase's code files are saved.
const CACHE = 'our-circle-shell';
const SHELL = ['./index.html', './start.js', './apple-tokens.css', './app.css', './app.js', './config.js', './store.js', './ui.js', './themes.js', './dates.js',
  './events.js', './crop.js', './lock.js', './push.js', './photos.js', './jkey.js', './study.js', './plans.js', './admin.js', './calendar.js', './circles.js', './hub.js', './familymap.js', './spaceview.js', './yearvideo.js', './birthdays.js', './chats.js', './album.js', './journal.js', './me.js', './photoshare.js', './suno.js', './songsync.js', './giftcircle.js', './manage.js', './demo-seed.js',
  './manifest.webmanifest', './oc-icon-192.png'];

// Firebase's own code (about 700 KB) is kept here too. Its address includes its version number, so a saved copy
// never goes stale; when the app moves to a new version, the new files are fetched once and the old ones dropped.
const LIB = 'our-circle-firebase';
const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
const LIB_FILES = ['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js', 'firebase-storage.js', 'firebase-functions.js'].map((f) => FB + f);
async function keepLib() {
  try {
    const c = await caches.open(LIB);
    await Promise.all(LIB_FILES.map(async (u) => { if (!(await c.match(u))) { const r = await fetch(u, { mode: 'cors' }); if (r.ok) await c.put(u, r); } }));
    (await c.keys()).filter((q) => !q.url.startsWith(FB)).forEach((q) => c.delete(q));
  } catch (e) { /* offline: try again next time */ }
}

async function refreshAll() {
  const fresh = await Promise.all(SHELL.map((p) => fetch(p, { cache: 'no-cache' }).then((r) => (r.ok ? [p, r] : null)).catch(() => null)));
  if (fresh.some((x) => !x)) return; // offline or a file failed: keep the complete old set
  const cache = await caches.open(CACHE);
  const hadOld = !!(await cache.match('./index.html'));
  // Did anything change since the saved copy? (Compared by content, so it works with or without ETags.)
  const same = await Promise.all(fresh.map(async ([p, r]) => {
    const old = await cache.match(p);
    return !!old && (await old.text()) === (await r.clone().text());
  }));
  await Promise.all(fresh.map(([p, r]) => cache.put(p, r)));
  // Tell the open app a newer version is saved, so it can switch to it right away instead of next time.
  if (hadOld && same.includes(false)) {
    (await self.clients.matchAll({ type: 'window' })).forEach((c) => c.postMessage({ type: 'updated' }));
  }
}

self.addEventListener('install', (e) => { e.waitUntil(Promise.all([refreshAll(), keepLib()]).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => ![CACHE, LIB, 'oc-badge', 'oc-yr-music', 'oc-share-in'].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  // Photos shared in from another app (Android: Share → Our Circle). Kept here for the app to pick up, then the app
  // opens to choose an album (album.js, receiveShared).
  if (e.request.method === 'POST' && u.origin === location.origin && u.pathname.endsWith('/share-in')) {
    e.respondWith((async () => {
      try {
        const form = await e.request.formData(), c = await caches.open('oc-share-in');
        await Promise.all((await c.keys()).map((k) => c.delete(k)));
        const files = form.getAll('media').filter((f) => f && typeof f !== 'string' && f.size);
        await Promise.all(files.map((f, i) => c.put(`./__share/${i}`, new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name || 'photo'), 'x-modified': String(f.lastModified || '') } }))));
      } catch (err) { console.warn(err); }
      return Response.redirect(new URL('./#/album/~shared', self.registration.scope).href, 303);
    })());
    return;
  }
  if (e.request.method === 'GET' && e.request.url.startsWith(FB)) { // Firebase's code: the saved copy, else fetch and save it
    e.respondWith(caches.open(LIB).then(async (c) => (await c.match(e.request.url)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request.url, r.clone()); return r; })));
    return;
  }
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // Videos stream straight from the web (phones fetch them in pieces).
  if (e.request.headers.has('range') || /\.(mp4|webm|mov)$/i.test(u.pathname)) return;
  // Only opening the app itself (its folder or index.html) gets the saved app. Anything else opened directly,
  // like /about, an icon or a photo link, comes from the web as normal.
  const isPage = e.request.mode === 'navigate' && /\/(index\.html)?$/.test(u.pathname);
  if (e.request.mode === 'navigate' && !isPage) return;
  const key = isPage ? './index.html' : './' + u.pathname.split('/').pop();
  e.respondWith((async () => {
    const saved = await caches.match(key, { ignoreSearch: true });
    if (saved) {
      if (isPage) e.waitUntil(Promise.all([refreshAll(), keepLib()]));
      return saved;
    }
    return fetch(e.request);
  })());
});

// ───────── Phone notifications for new messages ─────────
// The server sends { title, body, tag, url, cid } (cid: which family circle it's from). iPhone requires every push to show a notification.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (er) { d = { body: e.data?.text?.() || '' }; }
  e.waitUntil((async () => {
    await self.registration.showNotification(d.title || 'Our Circle', {
      body: d.body || 'New message',
      tag: d.tag || 'our-circle',
      renotify: true,
      icon: './oc-icon-192.png',
      badge: './oc-icon-192.png',
      data: { url: d.url || '#/chats', cid: d.cid || '' },
    });
    // The red number on the Home Screen icon: the chats with unread messages (saved by the app), plus this one.
    try {
      const c = await caches.open('oc-badge'), r = await c.match('./__badge');
      const saved = r ? await r.json() : { chats: [] };
      const chats = [...new Set([...(saved.chats || []), String(d.tag || 'our-circle').replace(/^chat-/, '')])];
      await c.put('./__badge', new Response(JSON.stringify({ chats })));
      await self.navigator.setAppBadge?.(chats.length);
    } catch (er) { try { await self.navigator.setAppBadge?.(1); } catch (e2) {} }
    // An open app updates its own unread dot and banner from the database; tell it to refresh the badge.
    (await self.clients.matchAll({ type: 'window' })).forEach((c) => c.postMessage({ type: 'push', tag: d.tag || '', hash: d.url || '', cid: d.cid || '' }));
  })());
});

// Tapping a notification opens that chat, in the open app if there is one.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const hash = String(e.notification.data?.url || '#/chats');
  // The family circle the message is from, so it never opens the same-named chat in another family.
  const cid = /^[\w-]+$/.test(e.notification.data?.cid || '') ? e.notification.data.cid : '';
  const target = new URL('./' + (cid ? '?circle=' + cid : '') + (hash.startsWith('#') ? hash : '#/chats'), self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins.find((c) => c.url.startsWith(self.registration.scope));
    if (w) { await w.focus(); w.postMessage({ type: 'open', hash, cid }); return; }
    await self.clients.openWindow(target);
  })());
});
