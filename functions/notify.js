// Phone notifications (standard Web Push: iPhone home-screen app, Android, computers).
//
// New chat messages: the server notices each new message itself (chatMessageCreated), so a notification goes out
// even if the sender closes the app or loses signal right after sending. The sender's app also still calls
// notify({ action: 'send', ... }) as a backup; each message is announced only once (the "notified" mark).
// People who muted that chat are skipped.
//
// Also: new albums (albumCreated), new one-off family events (eventCreated, off unless turned on), and a
// morning note on birthdays and anniversaries (birthdayMorning). Each kind can be switched off on My page
// (users/{uid}.prefs.notify). Pushes go to each phone where the person turned notifications on
// (users/{uid}.pushSubs, which only they and these functions can read).
//
// The VAPID key pair (which proves to Apple/Google/Mozilla that pushes come from Our Circle) is made the
// first time it's needed and kept in _server/vapid, which the security rules close to every app user.
// Runs as its own service account, "notify-fn", whose only role is Cloud Datastore User.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import webpush from 'web-push';
import { chatRecipients, wants, topicFor } from './recipients.js';

const EMULATOR = process.env.FUNCTIONS_EMULATOR === 'true';
const ORIGIN = EMULATOR ? 'http://localhost:5055' : 'https://ourcircle.spencerproctor.com';
const OLD_ORIGIN = 'https://our-circle-3da6a.web.app'; // until everyone has moved over
const FRESH_MS = 5 * 60 * 1000;
// Who the pushes come from, as push services see it (must be an https: address).
const SUBJECT = 'https://ourcircle.spencerproctor.com';

// The background functions run as billing-fn, which already has the Eventarc and scheduler roles they need
// (see SETUP.md); like notify-fn, it can read and write the database.
const BG_SA = EMULATOR ? undefined : 'billing-fn@our-circle-3da6a.iam.gserviceaccount.com';

const fail = (code, msg) => { throw new HttpsError(code, msg); };
const okId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,1500}$/.test(v);

let vapid = null;
async function vapidKeys(db) {
  if (vapid) return vapid;
  const ref = db.doc('_server/vapid');
  vapid = await db.runTransaction(async (t) => {
    const s = await t.get(ref);
    if (s.exists) return s.data();
    const k = webpush.generateVAPIDKeys();
    const v = { publicKey: k.publicKey, privateKey: k.privateKey, createdAt: Date.now() };
    t.set(ref, v);
    return v;
  });
  return vapid;
}

function preview(msg) {
  const text = (msg.text || '').trim();
  if (text) return text.length > 140 ? text.slice(0, 137) + '…' : text;
  const m = msg.media || [];
  if (!m.length) return 'New message';
  if (String(m[0].type || '').startsWith('video')) return 'Sent a video';
  return m.length > 1 ? `Sent ${m.length} photos` : 'Sent a photo';
}

// "Send me a test notification" (My page): a push to every phone where the caller turned notifications on, so
// they can check the whole path (server, Apple/Google, the phone's settings) without waiting for a message.
// At most once every 20 seconds per person.
const lastTest = new Map();
async function sendTest(db, uid) {
  if (Date.now() - (lastTest.get(uid) || 0) < 20000) fail('resource-exhausted', 'Wait a few seconds before sending another test.');
  lastTest.set(uid, Date.now());
  const userRef = db.doc(`users/${uid}`);
  const subs = (await userRef.get()).data()?.pushSubs || {};
  const keys = await vapidKeys(db);
  webpush.setVapidDetails(SUBJECT, keys.publicKey, keys.privateKey);
  const payload = JSON.stringify({ title: 'Our Circle', body: 'Test notification: messages from your family will show up like this.', tag: 'oc-test', url: '#/me' });
  let sent = 0; const failed = [];
  await Promise.all(Object.entries(subs).map(async ([subId, sub]) => {
    if (!sub?.endpoint || !sub?.keys) return;
    try { await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, payload, { TTL: 600, urgency: 'high' }); sent++; }
    catch (e) {
      failed.push({ subId, device: sub.device || '', code: e.statusCode || 0, why: String(e.body || e.message || '').slice(0, 160) });
      if (e.statusCode === 404 || e.statusCode === 410) await userRef.update({ [`pushSubs.${subId}`]: FieldValue.delete() }).catch(() => {});
    }
  }));
  return { phones: Object.keys(subs).length, sent, failed };
}

export const notify = onCall({
  region: 'us-central1',
  cors: EMULATOR ? true : [ORIGIN, OLD_ORIGIN, 'https://our-circle-3da6a.firebaseapp.com'],
  maxInstances: 5,
  memory: '256MiB',
  timeoutSeconds: 60,
  serviceAccount: EMULATOR ? undefined : 'notify-fn@our-circle-3da6a.iam.gserviceaccount.com',
}, async (req) => {
  const db = getFirestore();
  const uid = req.auth?.uid || fail('unauthenticated', 'Sign in first.');
  const data = req.data || {};

  if (data.action === 'publicKey') return { publicKey: (await vapidKeys(db)).publicKey };
  if (data.action === 'test') return sendTest(db, uid);
  if (data.action !== 'send') fail('invalid-argument', 'Unknown action.');

  const { cid, chatId, msgId } = data;
  if (![cid, chatId, msgId].every(okId)) fail('invalid-argument', 'Missing message.');
  const access = (await db.doc(`circles/${cid}/access/${uid}`).get()).data();
  if (!access) fail('permission-denied', 'Not in this family.');
  return announceMessage(db, cid, chatId, msgId, access.memberId);
});

// Send one notification to every phone of each listed member (member ids), honoring their settings. People in more
// than one family circle also see which one it's from. A problem with one person's phone never stops the others.
async function deliver(db, cid, members, to, payload, kind, chatId = '') {
  const keys = await vapidKeys(db);
  webpush.setVapidDetails(SUBJECT, keys.publicKey, keys.privateKey);
  const circleName = (await db.doc(`circles/${cid}`).get()).data()?.name || '';
  const topic = topicFor(payload.tag);
  const push = async (sub, body, again = true) => {
    try { await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, body, { TTL: 24 * 3600, urgency: kind === 'chat' ? 'high' : 'normal', topic, timeout: 10000 }); }
    catch (e) {
      // Apple or Google busy, or the connection dropped: try once more.
      if (!again || (e.statusCode && e.statusCode !== 429 && e.statusCode < 500)) throw e;
      await new Promise((r) => setTimeout(r, 2000));
      await push(sub, body, false);
    }
  };
  let sent = 0;
  await Promise.all([...new Set(to)].map(async (mid) => {
    try {
      const uid = members[mid]?.uid;
      if (!uid) return;
      const userRef = db.doc(`users/${uid}`);
      const u = (await userRef.get()).data() || {};
      if (!wants(u, kind, cid, chatId)) return;
      const title = (u.circles || []).length > 1 && circleName ? `${payload.title} (${circleName})` : payload.title;
      const body = JSON.stringify({ ...payload, title, cid });
      await Promise.all(Object.entries(u.pushSubs || {}).map(async ([subId, sub]) => {
        if (!sub?.endpoint || !sub?.keys) return;
        try { await push(sub, body); sent++; }
        catch (e) {
          // The phone turned notifications off, or the app was deleted: forget that phone.
          if (e.statusCode === 404 || e.statusCode === 410) await userRef.update({ [`pushSubs.${subId}`]: FieldValue.delete() }).catch(() => {});
          else console.warn('push failed', e.statusCode || e.message);
        }
      }));
    } catch (e) { console.warn('could not notify one member', e.message); }
  }));
  return sent;
}

const membersOf = async (circle) => Object.fromEntries((await circle.collection('members').get()).docs.map((d) => [d.id, d.data()]));

// Announce a chat message once, while it's new. author: when given (the backup call), it must be the sender.
async function announceMessage(db, cid, chatId, msgId, author = null) {
  const circle = db.doc(`circles/${cid}`);
  const msgRef = circle.collection('chats').doc(chatId).collection('messages').doc(msgId);
  const msg = await db.runTransaction(async (t) => {
    const s = await t.get(msgRef);
    if (!s.exists) return null;
    const m = s.data();
    if ((author && m.by !== author) || m.notified || Date.now() - s.createTime.toMillis() > FRESH_MS) return null;
    t.update(msgRef, { notified: true });
    return m;
  });
  if (!msg) return { sent: 0 };
  const chat = (await circle.collection('chats').doc(chatId).get()).data();
  if (!chat) return { sent: 0 };
  const members = await membersOf(circle);
  const to = chatRecipients(chat, members, msg.by);
  if (!to.length) return { sent: 0 };
  const sender = members[msg.by]?.name || 'Someone';
  const where = chat.kind === 'everyone' ? 'Everyone' : chat.kind === 'direct' ? '' : (chat.name || '');
  const sent = await deliver(db, cid, members, to, {
    title: where ? `${sender} · ${where}` : sender,
    body: preview(msg),
    tag: `chat-${cid}-${chatId}`,
    url: `#/chat/${encodeURIComponent(chatId)}`,
  }, 'chat', chatId);
  return { sent };
}

export const chatMessageCreated = onDocumentCreated({
  document: 'circles/{cid}/chats/{chatId}/messages/{msgId}', region: 'us-central1', maxInstances: 5, memory: '256MiB', serviceAccount: BG_SA,
}, async (e) => { const { cid, chatId, msgId } = e.params; await announceMessage(getFirestore(), cid, chatId, msgId); });

// A new album: "Sarah shared a new album · Grace's birthday party".
export const albumCreated = onDocumentCreated({
  document: 'circles/{cid}/album/{pid}', region: 'us-central1', maxInstances: 3, memory: '256MiB', serviceAccount: BG_SA,
}, async (e) => {
  const a = e.data?.data(); if (!a || Date.now() - (a.createdAt || a.at || 0) > FRESH_MS) return;
  const db = getFirestore(), members = await membersOf(db.doc(`circles/${e.params.cid}`));
  const who = members[a.by]?.name || 'Someone';
  await deliver(db, e.params.cid, members, Object.keys(members).filter((id) => id !== a.by), {
    title: `${who} shared a new album`, body: a.title || 'Family Album', tag: `album-${e.params.pid}`, url: `#/album/${encodeURIComponent(e.params.pid)}`,
  }, 'albums');
});

// A new one-off family date (a trip, a gathering, a graduation). Birthdays and anniversaries get their own morning note.
const YEARLY = ['birthday', 'anniversary'];
export const eventCreated = onDocumentCreated({
  document: 'circles/{cid}/events/{eid}', region: 'us-central1', maxInstances: 3, memory: '256MiB', serviceAccount: BG_SA,
}, async (e) => {
  const ev = e.data?.data(); if (!ev || YEARLY.includes(ev.type) || Date.now() - (ev.createdAt || 0) > FRESH_MS) return;
  const db = getFirestore(), members = await membersOf(db.doc(`circles/${e.params.cid}`));
  const who = members[ev.createdBy]?.name || 'Someone';
  const when = ev.date ? new Date(ev.date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
  await deliver(db, e.params.cid, members, Object.keys(members).filter((id) => id !== ev.createdBy), {
    title: `${who} added a family date`, body: [ev.title || 'New event', when].filter(Boolean).join(' · '), tag: `event-${e.params.eid}`, url: '#/calendar',
  }, 'events');
});

// 8 in the morning (Mountain time): today's birthdays and anniversaries, to everyone but the people being celebrated.
export const birthdayMorning = onSchedule({ schedule: 'every day 08:00', timeZone: 'America/Denver', region: 'us-central1', serviceAccount: BG_SA }, async () => {
  const db = getFirestore();
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Denver' }));
  const y = now.getFullYear(), md = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const isToday = (date) => { const d = String(date || '').slice(5, 10); return d === md || (!leap && md === '02-28' && d === '02-29'); };
  for (const c of (await db.collection('circles').get()).docs) {
    const evs = (await c.ref.collection('events').where('type', 'in', YEARLY).get()).docs.map((d) => ({ id: d.id, ...d.data() })).filter((ev) => isToday(ev.date));
    if (!evs.length) continue;
    const members = await membersOf(c.ref);
    for (const ev of evs) {
      const names = (ev.memberIds || []).map((id) => members[id]?.name).filter(Boolean);
      const who = names.length > 1 ? names.slice(0, -1).join(', ') + ' & ' + names.at(-1) : names[0] || '';
      const born = Number(String(ev.date).slice(0, 4)), n = born > 1904 ? y - born : 0;
      const body = ev.type === 'birthday'
        ? `It's ${who ? who + "'s" : 'a'} birthday today${n ? ` (turns ${n})` : ''}. Send a wish.`
        : `It's ${who ? who + "'s" : 'an'} anniversary today${n ? ` (${n} years)` : ''}. Send congratulations.`;
      await deliver(db, c.id, members, Object.keys(members).filter((id) => !(ev.memberIds || []).includes(id)), {
        title: ev.type === 'birthday' ? 'Birthday today' : 'Anniversary today', body, tag: `day-${ev.id}`, url: '#/family',
      }, 'birthdays').catch((er) => console.warn('birthday push failed', er.message));
    }
  }
});
