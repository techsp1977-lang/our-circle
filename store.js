// Data layer. One small API used by every screen, backed either by
// Firebase (real use) or by an in-browser store (demo mode).
import { FIREBASE, DEMO_MODE } from './config.js';

const FB = 'https://www.gstatic.com/firebasejs/10.12.2/';
let impl = null;

export const isDemo = DEMO_MODE;
// Every uploaded file has its own name and never changes, so phones may keep their copy for a year instead of
// downloading it again on every view (Firebase's default is to download it every time).
export const KEEP = 'private, max-age=31536000, immutable';
// Ids use the browser's secure random generator (invite codes are built from these, so they must be unguessable).
const randomChars = (n) => {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, (b) => abc[b % 36]).join('');
};
export const newId = () => Date.now().toString(36) + randomChars(8);
// About 124 bits of randomness: a one-time invite link that can't be guessed.
export const newSecret = () => randomChars(24);

export async function initStore() {
  impl = DEMO_MODE ? await demoImpl() : await firebaseImpl();
  return impl;
}

// ---- public API (thin wrappers so screens never touch Firebase directly) ----
export const auth = {
  onChange: (cb) => impl.onAuth(cb),
  uid: () => impl.uid(),
  email: () => impl.email(),
  signIn: (e, p) => impl.signIn(e, p),
  signUp: (e, p) => impl.signUp(e, p),
  google: () => impl.google(),
  googleError: () => impl.googleError?.() || Promise.resolve(null),
  reset: (e) => impl.reset(e),
  // Anything registered in beforeSignOut runs first, while still signed in (e.g. stop this phone's notifications).
  signOut: async () => {
    for (const fn of beforeSignOut) { try { await Promise.race([fn(), new Promise((r) => setTimeout(r, 4000))]); } catch (e) {} }
    return impl.signOut();
  },
  withToken: (t) => impl.withToken(t),
};
// Call a server function (Face ID sign-in). Resolves with what the function returned.
export const callFn = (name, data) => impl.callFn(name, data);
export const get = (path) => impl.get(path);
// Start-up reads: answer from the copy saved on this device when there is one, else ask the server.
export const getFast = (path) => (impl.getFast ? impl.getFast(path) : impl.get(path));
export const set = (path, data, merge = false) => impl.set(path, data, merge);
export const update = (path, data) => impl.update(path, data);
export const add = (path, data) => impl.add(path, data);
export const del = (path) => impl.del(path);
// Remove one field (dotted path, like "pushSubs.abc") from a document.
export const removeField = (path, field) => impl.removeField(path, field);
// Add items to a list in a document without dropping what others added at the same moment.
export const addToList = (path, field, items) => impl.addToList(path, field, items);
// Take items out of a list in a document (each must match exactly), keeping anything others added meanwhile.
export const removeFromList = (path, field, items) => impl.removeFromList(path, field, items);
export const beforeSignOut = new Set();
export const batch = (ops) => impl.batch(ops);
// Albums and messages are remembered while the app is open, so going back to one shows it at once (lastDoc, lastColl)
// while the live copy loads. Only in memory, and only the latest 40.
const kept = new Map();
const keeps = (path) => /\/(album|messages)(\/|$)/.test(path);
const keep = (path, key, v) => { if (!keeps(path)) return; kept.delete(key); kept.set(key, v); if (kept.size > 40) kept.delete(kept.keys().next().value); };
const collKey = (path, q) => path + '?' + JSON.stringify(q || {});
export const lastColl = (path, q) => kept.get(collKey(path, q))?.slice() || null;
export const lastDoc = (path) => {
  if (kept.has(path)) return kept.get(path);
  const cut = path.lastIndexOf('/'), id = path.slice(cut + 1);
  for (const [k, v] of kept) { const d = k.startsWith(path.slice(0, cut) + '?') && v.find((x) => x.id === id); if (d) return d; }
  return null;
};
export const watchDoc = (path, cb) => impl.watchDoc(path, (d) => { keep(path, path, d); cb(d); });
export const watchColl = (path, q, cb) => impl.watchColl(path, q || {}, (rows) => { keep(path, collKey(path, q), rows.slice()); cb(rows); });
export const getColl = (path, q) => impl.getColl(path, q || {});
// opts.by: marks the file as yours (so you can delete it if you change your mind); opts.onTask(task): lets
// the caller cancel an upload that's still going.
export const upload = (path, file, onProgress, opts = {}) => impl.upload(path, file, onProgress, opts);
export const removeFile = (path) => impl.removeFile(path);
export const demo = () => impl.demo || null;

// ───────────────────────── Firebase ─────────────────────────
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
async function firebaseImpl() {
  const [{ initializeApp }, A, F, S] = await Promise.all([
    import(FB + 'firebase-app.js'),
    import(FB + 'firebase-auth.js'),
    import(FB + 'firebase-firestore.js'),
    import(FB + 'firebase-storage.js'),
  ]);
  const app = initializeApp(FIREBASE);
  const a = A.getAuth(app);
  let db;
  try {
    db = F.initializeFirestore(app, {
      localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }),
      ignoreUndefinedProperties: true, // a blank field is left out instead of making the whole save fail
    });
  } catch (e) { db = F.getFirestore(app); }
  const st = S.getStorage(app);
  // Give up on a stuck upload after a minute (the default keeps retrying for 10 minutes), so one bad
  // photo on a weak connection doesn't freeze the progress bar; the rest still upload.
  st.maxUploadRetryTime = 10 * 60 * 1000; // keep retrying through a weak signal for up to 10 minutes

  const withId = (snap) => (snap.exists() ? { id: snap.id, ...snap.data() } : null);
  const buildQuery = (path, q) => {
    const parts = [F.collection(db, path)];
    (q.where || []).forEach(([f, op, v]) => parts.push(F.where(f, op, v)));
    if (q.orderBy) parts.push(F.orderBy(q.orderBy[0], q.orderBy[1] || 'asc'));
    if (q.limit) parts.push(F.limit(q.limit));
    return F.query(...parts);
  };

  // Firebase gives up on a live listener after any error. Start it again (waiting longer each time) so messages
  // keep arriving without reopening the app. What's already on screen stays, unless we're no longer allowed to see it.
  const keepWatching = (path, query, onData, onGone) => {
    let off = null, timer = null, stopped = false, tries = 0, got = false;
    const begin = () => {
      off = F.onSnapshot(query, (s) => { tries = 0; got = true; onData(s); }, (e) => {
        console.warn(path, e);
        if (stopped) return;
        const denied = e?.code === 'permission-denied';
        if (!got || denied) onGone();
        if (denied && tries >= 4) return;
        timer = setTimeout(begin, Math.min(60000, 2000 * 2 ** tries++));
      });
    };
    begin();
    return () => { stopped = true; clearTimeout(timer); off?.(); };
  };

  return {
    onAuth: (cb) => A.onAuthStateChanged(a, (u) => cb(u ? { uid: u.uid, email: u.email } : null)),
    uid: () => a.currentUser?.uid || null,
    email: () => a.currentUser?.email || '',
    signIn: (e, p) => A.signInWithEmailAndPassword(a, e, p),
    signUp: (e, p) => A.createUserWithEmailAndPassword(a, e, p),
    // Google: in a browser tab the page goes to Google and comes back (Safari cuts off a separate Google window from
    // the page, so a popup never reports back). The Home Screen app keeps the popup, so it doesn't leave the app.
    google: () => (FIREBASE.authDomain === location.hostname && !standalone()
      ? A.signInWithRedirect(a, new A.GoogleAuthProvider()) : A.signInWithPopup(a, new A.GoogleAuthProvider())),
    // A Google sign-in that came back with a problem (null if none, or no Google sign-in just happened).
    googleError: () => A.getRedirectResult(a).then(() => null, (e) => e),
    reset: (e) => A.sendPasswordResetEmail(a, e),
    // Sign out, then wipe the family data this browser saved for offline use (chats, journal pages),
    // so the next person on a shared phone or computer can't dig it out. Reloads to start clean.
    withToken: (t) => A.signInWithCustomToken(a, t),
    callFn: async (name, data) => {
      const Fn = await import(FB + 'firebase-functions.js');
      return (await Fn.httpsCallable(Fn.getFunctions(app, 'us-central1'), name)(data)).data;
    },
    signOut: async () => {
      await A.signOut(a);
      try { await F.terminate(db); await F.clearIndexedDbPersistence(db); } catch (e) { console.warn('Could not clear saved data', e); }
      try { localStorage.removeItem('oc-join'); sessionStorage.clear(); } catch (e) {}
      location.replace(location.pathname);
    },
    get: async (path) => withId(await F.getDoc(F.doc(db, path))),
    getFast: async (path) => {
      try { const c = await F.getDocFromCache(F.doc(db, path)); if (c.exists()) return withId(c); } catch (e) { /* not saved yet */ }
      return withId(await F.getDoc(F.doc(db, path)));
    },
    set: (path, data, merge) => F.setDoc(F.doc(db, path), data, { merge }),
    update: (path, data) => F.updateDoc(F.doc(db, path), data),
    add: async (path, data) => (await F.addDoc(F.collection(db, path), data)).id,
    del: (path) => F.deleteDoc(F.doc(db, path)),
    removeField: (path, field) => F.updateDoc(F.doc(db, path), { [field]: F.deleteField() }),
    addToList: (path, field, items) => F.updateDoc(F.doc(db, path), { [field]: F.arrayUnion(...items) }),
    removeFromList: (path, field, items) => F.updateDoc(F.doc(db, path), { [field]: F.arrayRemove(...items) }),
    batch: async (ops) => {
      const b = F.writeBatch(db);
      for (const o of ops) {
        const r = F.doc(db, o.path);
        if (o.op === 'set') b.set(r, o.data, { merge: !!o.merge });
        else if (o.op === 'update') b.update(r, o.data);
        else if (o.op === 'delete') b.delete(r);
      }
      await b.commit();
    },
    watchDoc: (path, cb) => keepWatching(path, F.doc(db, path), (s) => cb(withId(s)), () => cb(null)),
    watchColl: (path, q, cb) => keepWatching(path, buildQuery(path, q),
      (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }))), () => cb([])),
    getColl: async (path, q) => (await F.getDocs(buildQuery(path, q))).docs.map((d) => ({ id: d.id, ...d.data() })),
    upload: (path, file, onProgress, opts = {}) => new Promise((resolve, reject) => {
      // Uploads the original file untouched (no shrinking).
      const task = S.uploadBytesResumable(S.ref(st, path), file, { contentType: file.type || undefined, cacheControl: KEEP, ...(opts.by ? { customMetadata: { by: opts.by } } : {}) });
      opts.onTask?.(task);
      task.on('state_changed',
        (s) => onProgress && onProgress(s.bytesTransferred / Math.max(1, s.totalBytes)),
        reject,
        async () => resolve(await S.getDownloadURL(task.snapshot.ref)));
    }),
    removeFile: (path) => S.deleteObject(S.ref(st, path)),
  };
}

// ───────────────────────── Demo (in this browser only) ─────────────────────────
async function demoImpl() {
  const KEY = 'oc-demo-db-v3';
  let db = {};
  try { db = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { db = {}; }
  if (!Object.keys(db).length) {
    const { seed } = await import('./demo-seed.js');
    db = seed();
  }
  let uid = null;
  try { uid = localStorage.getItem('oc-demo-uid'); } catch (e) {}
  const authCbs = new Set();
  const watchers = new Set();

  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {} };
  const parent = (p) => p.split('/').slice(0, -1).join('/');
  const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
  const getPath = (o, k) => k.split('.').reduce((a, s) => (a == null ? a : a[s]), o);

  const match = (d, q) => (q.where || []).every(([f, op, v]) => {
    const x = getPath(d, f);
    if (op === '==') return x === v;
    if (op === '!=') return x !== v;
    if (op === 'array-contains') return Array.isArray(x) && x.includes(v);
    if (op === 'in') return v.includes(x);
    if (op === '>=') return x >= v;
    if (op === '<=') return x <= v;
    if (op === '>') return x > v;
    if (op === '<') return x < v;
    return true;
  });
  const collDocs = (path, q) => {
    const depth = path.split('/').length + 1;
    let rows = Object.keys(db)
      .filter((k) => k.startsWith(path + '/') && k.split('/').length === depth)
      .map((k) => ({ id: k.split('/').pop(), ...clone(db[k]) }))
      .filter((d) => match(d, q));
    if (q.orderBy) {
      const [f, dir] = q.orderBy;
      rows.sort((a, b) => ((getPath(a, f) ?? 0) > (getPath(b, f) ?? 0) ? 1 : -1) * (dir === 'desc' ? -1 : 1));
    }
    if (q.limit) rows = rows.slice(0, q.limit);
    return rows;
  };
  const notify = (path) => {
    save();
    for (const w of watchers) {
      if (w.kind === 'doc' && w.path === path) queueMicrotask(() => w.cb(api.getSync(path)));
      if (w.kind === 'coll' && w.path === parent(path)) queueMicrotask(() => w.cb(collDocs(w.path, w.q)));
    }
  };
  const applyUpdate = (cur, data) => {
    const out = clone(cur) || {};
    for (const [k, v] of Object.entries(data)) {
      const segs = k.split('.');
      let o = out;
      segs.slice(0, -1).forEach((s) => { o[s] = o[s] && typeof o[s] === 'object' ? o[s] : {}; o = o[s]; });
      o[segs[segs.length - 1]] = clone(v);
    }
    return out;
  };

  const api = {
    getSync: (path) => (db[path] ? { id: path.split('/').pop(), ...clone(db[path]) } : null),
    onAuth: (cb) => { authCbs.add(cb); queueMicrotask(() => cb(uid ? { uid, email: uid + '@demo' } : null)); return () => authCbs.delete(cb); },
    uid: () => uid,
    email: () => (uid ? uid + '@demo' : ''),
    signIn: async () => api.demo.switchTo('u_michael'),
    signUp: async () => api.demo.switchTo('u_michael'),
    google: async () => api.demo.switchTo('u_michael'),
    reset: async () => {},
    withToken: async () => { throw new Error('Not available in demo mode'); },
    callFn: async () => { throw new Error('Not available in demo mode'); },
    signOut: async () => { uid = null; try { localStorage.removeItem('oc-demo-uid'); } catch (e) {} authCbs.forEach((cb) => cb(null)); },
    get: async (path) => api.getSync(path),
    set: async (path, data, merge) => { db[path] = merge ? applyUpdate(db[path], data) : clone(data); notify(path); },
    update: async (path, data) => { if (!db[path]) throw new Error('Not found: ' + path); db[path] = applyUpdate(db[path], data); notify(path); },
    add: async (path, data) => { const id = newId(); db[path + '/' + id] = clone(data); notify(path + '/' + id); return id; },
    del: async (path) => { delete db[path]; notify(path); },
    addToList: async (path, field, items) => {
      if (!db[path]) throw new Error('Not found: ' + path);
      const have = db[path][field] || [], key = (x) => JSON.stringify(x);
      db[path][field] = [...have, ...items.filter((x) => !have.some((h) => key(h) === key(x))).map(clone)]; notify(path);
    },
    removeFromList: async (path, field, items) => {
      if (!db[path]) throw new Error('Not found: ' + path);
      const key = (x) => JSON.stringify(x), drop = new Set(items.map(key));
      db[path][field] = (db[path][field] || []).filter((h) => !drop.has(key(h))); notify(path);
    },
    removeField: async (path, field) => {
      const segs = field.split('.'); let o = db[path];
      for (const s of segs.slice(0, -1)) o = o?.[s];
      if (o) delete o[segs[segs.length - 1]];
      notify(path);
    },
    batch: async (ops) => { for (const o of ops) { if (o.op === 'delete') await api.del(o.path); else if (o.op === 'update') await api.update(o.path, o.data); else await api.set(o.path, o.data, o.merge); } },
    watchDoc: (path, cb) => { const w = { kind: 'doc', path, cb }; watchers.add(w); queueMicrotask(() => cb(api.getSync(path))); return () => watchers.delete(w); },
    watchColl: (path, q, cb) => { const w = { kind: 'coll', path, q, cb }; watchers.add(w); queueMicrotask(() => cb(collDocs(path, q))); return () => watchers.delete(w); },
    getColl: async (path, q) => collDocs(path, q),
    removeFile: async () => {},
    upload: (path, file, onProgress) => new Promise((resolve) => {
      onProgress && onProgress(1);
      // Small images are kept as data URLs so they survive a reload; videos and bigger files last for this visit.
      if (file.size < 1.5e6 && String(file.type).startsWith('image/')) { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(file); }
      else resolve(URL.createObjectURL(file));
    }),
    demo: {
      switchTo: (u) => { uid = u; try { localStorage.setItem('oc-demo-uid', u); } catch (e) {} authCbs.forEach((cb) => cb({ uid, email: uid + '@demo' })); },
      reset: () => { try { localStorage.removeItem(KEY); localStorage.removeItem('oc-demo-uid'); } catch (e) {} location.reload(); },
      people: () => Object.keys(db).filter((k) => /^circles\/[^/]+\/access\//.test(k)).map((k) => ({ uid: k.split('/').pop(), memberId: db[k].memberId })),
    },
  };
  return api;
}
