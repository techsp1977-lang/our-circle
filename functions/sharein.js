// Add photos to the family album straight from the iPhone Photos app (an Apple Shortcut in the Share menu).
//
// shareKey (callable, signed in): turns "Share from Photos" on for this person and hands back their personal key
//   (a new one stops the old one working), tells whether it's on (with the key, to copy again), or turns it off.
//   The server looks keys up by fingerprint (shareKeys/{sha256}, closed to every app user by the security rules);
//   the key itself is kept only on the person's own users/{uid} record, which only they can read.
// shareIn (web address, for the Shortcut): every request is a form with the person's key.
//   - key only: answers with the albums they can add to, one per line, "New album" first.
//   - key + album (one of those lines) + file: saves the file into that album. Photos get the same screen-sized
//     copy and small preview the app makes, and their "taken" date; iPhone HEIC photos are read too. A run of
//     photos sent to "New album" all go into one new album (named from `name` if given, else the date).
// It acts only as that person, in circles they're in, and adds to albums the same way the app does (an album
// that's in several of their circles gets the photos in each). Uploads stop when a family's uploads are paused.
// Runs as its own service account, "sharein-fn": Cloud Datastore User, and Storage Object User on the photo bucket.
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import Busboy from 'busboy';

const EMULATOR = process.env.FUNCTIONS_EMULATOR === 'true';
const APP = ['https://ourcircle.spencerproctor.com', 'https://our-circle-3da6a.web.app'];
const BUCKET = EMULATOR ? 'demo-oc.appspot.com' : 'our-circle-3da6a.firebasestorage.app';
const SA = EMULATOR ? undefined : 'sharein-fn@our-circle-3da6a.iam.gserviceaccount.com';
const MAX_FILE = 30 * 1024 * 1024; // what one web request can carry; bigger videos go in from the app
const NEW = 'New album';
const DISPLAY_PX = 1600, THUMB_PX = 480;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const db = () => getFirestore();
const hash = (k) => createHash('sha256').update(String(k)).digest('hex');
const keys = () => db().collection('shareKeys');
const fail = (code, msg) => { throw new HttpsError(code, msg); };

// ───────── turning it on and off (from the app) ─────────
export const shareKey = onCall({ region: 'us-central1', cors: EMULATOR ? true : APP, maxInstances: 3, memory: '256MiB', serviceAccount: SA }, async (req) => {
  const uid = req.auth?.uid || fail('unauthenticated', 'Sign in first.');
  const mine = await keys().where('uid', '==', uid).get();
  const action = req.data?.action, me = db().doc(`users/${uid}`);
  // The key itself is also kept on the person's own settings (only they can read it), so they can copy it again.
  if (action === 'status') return { on: !mine.empty, key: mine.empty ? null : (await me.get()).data()?.shareKey || null };
  if (action === 'off' || action === 'make') {
    await Promise.all(mine.docs.map((d) => d.ref.delete()));
    if (action === 'off') { await me.set({ shareKey: FieldValue.delete() }, { merge: true }); return { on: false }; }
    const key = 'oc_' + randomBytes(24).toString('base64url');
    await keys().doc(hash(key)).set({ uid, at: Date.now() });
    await me.set({ shareKey: key }, { merge: true });
    return { on: true, key };
  }
  fail('invalid-argument', 'Unknown action.');
});

// ───────── the albums a person can add to ─────────
const day = (t) => { const d = new Date(t); return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}${d.getUTCFullYear() === new Date().getUTCFullYear() ? '' : ', ' + d.getUTCFullYear()}`; };
async function circlesOf(uid) {
  const u = (await db().doc(`users/${uid}`).get()).data() || {};
  const rows = await Promise.all([...new Set(u.circles || [])].filter((c) => typeof c === 'string' && /^[\w-]{1,64}$/.test(c)).map(async (cid) => {
    const [a, c] = await Promise.all([db().doc(`circles/${cid}/access/${uid}`).get(), db().doc(`circles/${cid}`).get()]);
    return a.exists && c.exists ? { cid, me: a.data().memberId, name: c.data().name || 'Family', paused: c.data().paused || '' } : null;
  }));
  return rows.filter(Boolean);
}
// Each choice as the line shown in the Shortcut's list, so the line it sends back says which album it means.
async function choices(uid) {
  const circles = await circlesOf(uid), many = circles.length > 1, out = [], seen = new Map(), ids = new Set();
  for (const c of circles) out.push({ line: many ? `${NEW} · ${c.name}` : NEW, cid: c.cid, circle: c, isNew: true });
  for (const c of circles) {
    const albums = await db().collection(`circles/${c.cid}/album`).orderBy('at', 'desc').limit(60).get();
    albums.docs.forEach((d) => {
      const a = d.data(); if (a.yearVideo || ids.has(d.id)) return; // an album in several circles is listed once
      ids.add(d.id);
      let line = `${String(a.title || 'Album').replace(/\s+/g, ' ').slice(0, 60)} · ${day(a.at || Date.now())}${many && !a.shared ? ` · ${c.name}` : ''}`;
      const n = (seen.get(line) || 0) + 1; seen.set(line, n); if (n > 1) line += ` (${n})`;
      out.push({ line, cid: c.cid, id: d.id, circle: c, at: a.at || 0 });
    });
  }
  return out;
}

// ───────── reading a request ─────────
function readForm(req) {
  return new Promise((resolve, reject) => {
    const fields = {}, files = [];
    let bb;
    try { bb = Busboy({ headers: req.headers, limits: { fileSize: MAX_FILE, files: 1, fields: 10, fieldSize: 4096 } }); } catch (e) { resolve({ fields: { ...(req.body || {}) }, files }); return; }
    bb.on('field', (k, v) => { fields[k] = v; });
    bb.on('file', (k, stream, info) => {
      const parts = []; let big = false;
      stream.on('data', (d) => parts.push(d));
      stream.on('limit', () => { big = true; });
      stream.on('end', () => files.push({ field: k, name: info.filename || 'photo', type: info.mimeType || '', data: Buffer.concat(parts), big }));
    });
    bb.on('close', () => resolve({ fields, files }));
    bb.on('error', reject);
    bb.end(req.rawBody);
  });
}

// ───────── photos ─────────
const TYPES = { mov: 'video/quicktime', mp4: 'video/mp4', m4v: 'video/x-m4v', heic: 'image/heic', heif: 'image/heif', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
function kindOf(f) {
  const brand = f.data.subarray(4, 12).toString('latin1');
  if (/^ftyp(heic|heix|hevc|mif1|msf1)/.test(brand)) return 'image/heic';
  if (/^ftypqt  /.test(brand)) return 'video/quicktime';
  if (f.data[0] === 0xff && f.data[1] === 0xd8) return 'image/jpeg';
  if (f.data.subarray(0, 4).toString('latin1') === '\x89PNG') return 'image/png';
  if (f.type && f.type !== 'application/octet-stream') return f.type;
  return TYPES[String(f.name).split('.').pop().toLowerCase()] || (/^ftyp/.test(brand) ? 'video/mp4' : 'application/octet-stream');
}
// The camera's "taken" date, from the start of the file (as the app reads it): "2026-07-04T15:22:10" or ''.
function takenAt(buf) {
  const str = buf.subarray(0, 256 * 1024).toString('latin1'), max = new Date().getFullYear() + 1;
  let best = '';
  for (const m of str.matchAll(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/g)) {
    const [, y, mo, d, h, mi, se] = m;
    if (+y < 1900 || +y > max || +mo < 1 || +mo > 12 || +d < 1 || +d > 31 || +h > 23 || +mi > 59 || +se > 59) continue;
    const iso = `${y}-${mo}-${d}T${h}:${mi}:${se}`;
    if (!best || iso < best) best = iso;
  }
  return best;
}
async function copies(buf, type) {
  const sharp = (await import('sharp')).default;
  let img;
  if (type === 'image/heic' || type === 'image/heif') {
    const decode = (await import('heic-decode')).default;
    const { width, height, data } = await decode({ buffer: buf });
    img = sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), { raw: { width, height, channels: 4 } });
  } else img = sharp(buf, { failOn: 'none' }).rotate();
  const { data: pixels, info } = await img.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const base = () => sharp(pixels, { raw: { width: info.width, height: info.height, channels: info.channels } });
  const fit = (px) => ({ width: px, height: px, fit: 'inside', withoutEnlargement: true });
  const [display, thumb] = await Promise.all([base().resize(fit(DISPLAY_PX)).jpeg({ quality: 84, mozjpeg: true }).toBuffer(), base().resize(fit(THUMB_PX)).jpeg({ quality: 78, mozjpeg: true }).toBuffer()]);
  return { display, thumb, w: info.width, h: info.height };
}
async function put(path, data, type, uid) {
  const token = randomUUID(), bucket = getStorage().bucket(BUCKET);
  await bucket.file(path).save(data, { resumable: false, contentType: type, metadata: { cacheControl: 'private, max-age=31536000, immutable', metadata: { by: uid, firebaseStorageDownloadTokens: token } } });
  const host = EMULATOR ? `http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST}` : 'https://firebasestorage.googleapis.com';
  return `${host}/v0/b/${BUCKET}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
}

// ───────── the Shortcut's web address ─────────
const say = (res, code, text) => res.status(code).type('text/plain; charset=utf-8').send(text);
export const shareIn = onRequest({ region: 'us-central1', maxInstances: 5, concurrency: 1, memory: '1GiB', timeoutSeconds: 120, serviceAccount: SA, invoker: 'public' }, async (req, res) => {
  try {
    if (req.method !== 'POST') return say(res, 405, 'Our Circle: this address is for the "Add to Our Circle" shortcut.');
    const { fields, files } = await readForm(req);
    const key = String(fields.key || '').trim();
    const k = /^oc_[\w-]{20,64}$/.test(key) ? await keys().doc(hash(key)).get() : null;
    if (!k?.exists) return say(res, 403, 'This shortcut isn\'t connected to Our Circle. In Our Circle, open My page → Settings → Photos app, tap Set up, and paste your key into the shortcut again.');
    const uid = k.data().uid, list = await choices(uid);
    if (!list.length) return say(res, 403, 'You\'re not in a family circle in Our Circle yet.');
    const file = files.find((f) => f.data.length);
    if (!fields.album) return say(res, 200, list.map((c) => c.line).join('\n'));
    if (!file) return say(res, 400, 'The photo didn\'t come through. In the shortcut, the "file" field in the second Get Contents of URL must be a File field (not Text), set to Repeat Item.');

    const pick = list.find((c) => c.line === String(fields.album).trim());
    if (!pick) return say(res, 404, 'That album isn\'t there any more. Run the shortcut again and pick another.');
    if (pick.circle.paused) return say(res, 409, 'New photos are paused for this family right now (the plan has ended or storage is full). An organizer can sort it out in Our Circle.');
    if (file.big) return say(res, 413, `"${file.name}" is too big to send this way (over 30 MB). Add it from inside Our Circle instead.`);

    // Which album: the one picked, or one new album for this run of photos (the same "New album" pick within
    // 15 minutes goes into the album the first photo made).
    const me = pick.circle.me, now = Date.now();
    let cid = pick.cid, id = pick.id;
    if (pick.isNew) {
      const title = String(fields.name || '').trim().slice(0, 80) || `Photos from ${day(now)}`;
      const recent = (k.data().recent || {})[cid];
      if (recent && now - recent.at < 15 * 60 * 1000 && recent.title === title && (await db().doc(`circles/${cid}/album/${recent.id}`).get()).exists) id = recent.id;
      else {
        id = now.toString(36) + randomBytes(6).toString('hex');
        const date = new Date(now).toISOString().slice(0, 10);
        await db().doc(`circles/${cid}/album/${id}`).set({ title, caption: '', by: me, at: now, createdAt: now, date, media: [] });
        await k.ref.set({ recent: { [cid]: { id, title, at: now } } }, { merge: true });
      }
    }

    const type = kindOf(file);
    if (!/^(image|video)\//.test(type)) return say(res, 415, `"${file.name}" isn't a photo or video.`);
    const safe = String(file.name).replace(/[^\w.\-]+/g, '_').slice(-80) || 'photo';
    const base = `circles/${cid}/media/${now.toString(36)}${randomBytes(4).toString('hex')}_${safe}`;
    const rec = { type, name: file.name, size: file.data.length };
    if (type.startsWith('image/')) {
      const taken = takenAt(file.data); if (taken) rec.taken = taken;
      try {
        const c = await copies(file.data, type);
        const [display, thumb] = await Promise.all([put(`${base}.display.jpg`, c.display, 'image/jpeg', uid), put(`${base}.thumb.jpg`, c.thumb, 'image/jpeg', uid)]);
        Object.assign(rec, { display, thumb, w: c.w, h: c.h });
      } catch (e) { console.warn('copies failed', file.name, e.message); }
    }
    rec.url = await put(base, file.data, type, uid);

    // Into the album, and into its copies in the person's other circles (as the app does).
    const targets = [cid];
    if (!pick.isNew) for (const c of await circlesOf(uid)) if (c.cid !== cid && !c.paused && (await db().doc(`circles/${c.cid}/album/${id}`).get()).exists) targets.push(c.cid);
    await Promise.all(targets.map((t) => db().doc(`circles/${t}/album/${id}`).update({ media: FieldValue.arrayUnion(rec) })));
    await k.ref.set({ used: now }, { merge: true });
    return say(res, 200, 'Added to Our Circle');
  } catch (e) {
    console.error('shareIn', e);
    return say(res, 500, 'Something went wrong adding that photo. Try again in a minute.');
  }
});
