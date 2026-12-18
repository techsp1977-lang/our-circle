// Plans and payments (Stripe), storage use, and the owner's Admin numbers.
//
//   One plan: $59.99/yr per family, 25 GB of photos and videos
//   New circles get a 30-day trial. The owner can give any circle a free plan (gift).
//
// circles/{cid}.billing  { plan: 'family'|'gift', status, until (ms, null = no end), customer, sub, by }
// circles/{cid}.usage    { bytes }   kept up to date by the storage triggers below
// payments/{invoice}     { cid, plan, amount (cents), currency, paidAt, refunded, customer, livemode }   server-only
//                        Sandbox (test-mode) payments made before going live are left out of Admin's numbers.
// _server/billing        { enforce: true|false }   nothing is limited until the owner turns this on
// circles/{cid}.paused   'plan' | 'storage' | absent. Set only here. The storage rules read just this one field
//                        (they can afford only a couple of lookups per upload), so new photo and video uploads
//                        pause when a plan ends or storage is full. Everything else keeps working.
//
// The same pattern as Yardage Book's api.py: Stripe's REST API with no SDK, Stripe Checkout for paying,
// Stripe's billing portal for changing cards or cancelling, and a signed webhook that updates the plan.
import { onCall, onRequest, HttpsError } from 'firebase-functions/v2/https';
import { onObjectFinalized, onObjectDeleted } from 'firebase-functions/v2/storage';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret, defineString } from 'firebase-functions/params';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { createHmac, timingSafeEqual } from 'node:crypto';

const EMULATOR = process.env.FUNCTIONS_EMULATOR === 'true';
const APP = EMULATOR ? 'http://localhost:5055' : 'https://ourcircle.spencerproctor.com';
const BUCKET = EMULATOR ? 'demo-oc.appspot.com' : 'our-circle-3da6a.firebasestorage.app';
const SA = EMULATOR ? undefined : 'billing-fn@our-circle-3da6a.iam.gserviceaccount.com';
// Storage-counting functions must run in the same region as the photo bucket (us-east1).
const STORAGE_REGION = 'us-east1';
const DAY = 864e5, GB = 1024 ** 3;
export const TRIAL_DAYS = 30;
export const PLANS = {
  family: { name: 'Family plan', price: 5999, limit: 25 * GB },
  gift: { name: 'Gift', price: 0, limit: 25 * GB },
};

const STRIPE_KEY = defineSecret('STRIPE_SECRET_KEY');
const STRIPE_WEBHOOK = defineSecret('STRIPE_WEBHOOK_SECRET');
const PRICE_FAMILY = defineString('STRIPE_PRICE_FAMILY', { description: 'Stripe price ID for the family plan ($59.99/yr), starts with price_' });
const OWNERS = defineString('OWNER_EMAILS', { description: 'Email(s) that can open Admin, comma-separated' });
const STRIPE_API = process.env.STRIPE_API_BASE || 'https://api.stripe.com/v1'; // a stand-in is used only in tests

const fail = (code, msg) => { throw new HttpsError(code, msg); };
const db = () => getFirestore();

// ───────── Stripe (no SDK) ─────────
function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out); else out.append(key, String(v));
  }
  return out;
}
async function stripe(path, params, method = 'POST') {
  const key = STRIPE_KEY.value();
  if (!key) fail('failed-precondition', 'Payments are not set up yet.');
  const res = await fetch(STRIPE_API + path, {
    method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: method === 'POST' ? form(params || {}) : undefined,
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.warn('stripe error', res.status, j?.error?.message);
    const e = new HttpsError('unavailable', "The payment service didn't answer. Try again.");
    e.stripeStatus = res.status; e.stripeCode = j?.error?.code;
    throw e;
  }
  return j;
}
// Our Circle's own setup for Stripe's billing page, so families can change their card,
// see invoices or cancel, under Our Circle's name (the account's default billing page belongs to Yardage Book). Made once, kept in
// _server/billing, and made again if CONFIG_V or the price ID changes.
const CONFIG_V = 2;
async function portalConfig() {
  const ref = db().doc('_server/billing');
  const fam = PRICE_FAMILY.value(); // a different price ID also means a move between Stripe's test and live modes
  const cur = (await ref.get()).data()?.portalConfig;
  if (cur?.id && cur.v === CONFIG_V && cur.family === fam) return cur.id;
  const c = await stripe('/billing_portal/configurations', {
    business_profile: { headline: 'Our Circle family plan' },
    features: {
      payment_method_update: { enabled: 'true' },
      invoice_history: { enabled: 'true' },
      customer_update: { enabled: 'true', allowed_updates: ['email'] },
      subscription_cancel: { enabled: 'true', mode: 'at_period_end' },
    },
  });
  await ref.set({ portalConfig: { id: c.id, v: CONFIG_V, family: fam, at: Date.now() } }, { merge: true });
  return c.id;
}

const planForPrice = (pid) => (pid && pid === PRICE_FAMILY.value() ? 'family' : null);
// Checkout only opens if the Stripe price is what the app shows: $59.99, in dollars, once a year.
let priceOk = '';
async function checkPrice(pid) {
  if (priceOk === pid) return;
  const p = await stripe(`/prices/${pid}`, null, 'GET');
  if (p.unit_amount !== PLANS.family.price || p.currency !== 'usd' || p.recurring?.interval !== 'year' || (p.recurring.interval_count ?? 1) !== 1) {
    console.error('STRIPE_PRICE_FAMILY is not $59.99 a year: checkout is closed');
    fail('failed-precondition', 'Payments are not set up yet.');
  }
  priceOk = pid;
}

// ───────── who may do what ─────────
async function circleAdmin(req, cid) {
  const uid = req.auth?.uid || fail('unauthenticated', 'Sign in first.');
  if (typeof cid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(cid)) fail('invalid-argument', 'Missing circle.');
  const a = (await db().doc(`circles/${cid}/access/${uid}`).get()).data();
  if (a?.role !== 'admin') fail('permission-denied', 'Only family organizers can change the plan.');
  return uid;
}
const isOwner = (req) => {
  const email = String(req.auth?.token?.email || '').toLowerCase();
  const list = OWNERS.value().toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  return !!(req.auth?.token?.email_verified && email && list.includes(email));
};

// ───────── what the app calls ─────────
export const billing = onCall({ region: 'us-central1', cors: EMULATOR ? true : [APP], maxInstances: 3, memory: '256MiB', timeoutSeconds: 300, serviceAccount: SA, secrets: [STRIPE_KEY] }, async (req) => {
  const d = req.data || {};
  switch (d.action) {
    case 'checkout': {
      const uid = await circleAdmin(req, d.cid);
      const price = PRICE_FAMILY.value();
      if (!price) fail('failed-precondition', 'Payments are not set up yet.');
      await checkPrice(price);
      const c = (await db().doc(`circles/${d.cid}`).get()).data() || {};
      const meta = { cid: d.cid, uid, plan: 'family' };
      const p = {
        mode: 'subscription', client_reference_id: d.cid, allow_promotion_codes: 'true',
        line_items: { 0: { price, quantity: 1 } }, metadata: meta, subscription_data: { metadata: meta },
        success_url: `${APP}/?paid=1#/manage`, cancel_url: `${APP}/?paid=0#/manage`,
        ...(c.billing?.customer ? { customer: c.billing.customer } : req.auth.token.email ? { customer_email: req.auth.token.email } : {}),
      };
      // Buyers tick "I agree to the Terms" when Stripe has a Terms link on file; without one Stripe refuses it, so try once more.
      const session = async (q) => {
        try { return await stripe('/checkout/sessions', { ...q, consent_collection: { terms_of_service: 'required' } }); }
        catch (e) { return stripe('/checkout/sessions', q); }
      };
      let s;
      try { s = await session(p); }
      catch (e) {
        // A saved customer from the other Stripe mode (sandbox vs live) or a deleted one: start a fresh customer.
        if (!p.customer) throw e;
        const { customer, ...q } = p;
        s = await session(req.auth.token.email ? { ...q, customer_email: req.auth.token.email } : q);
      }
      return { url: s.url };
    }
    case 'portal': {
      await circleAdmin(req, d.cid);
      const c = (await db().doc(`circles/${d.cid}`).get()).data() || {};
      if (!c.billing?.customer) fail('not-found', "There's no card on file for this family yet.");
      const s = await stripe('/billing_portal/sessions', { customer: c.billing.customer, configuration: await portalConfig(), return_url: `${APP}/#/manage` });
      return { url: s.url };
    }
    case 'deleteCircle': {
      // Moves the circle to the trash: hidden from everyone at once, erased for good after TRASH_DAYS.
      const uid = await circleAdmin(req, d.cid);
      const c = (await db().doc(`circles/${d.cid}`).get()).data();
      if (!c) fail('not-found', 'That circle is already gone.');
      const norm = (x) => String(x || '').trim().toLowerCase();
      if (!norm(d.name) || norm(d.name) !== norm(c.name)) fail('invalid-argument', 'Type the family name exactly to delete it.');
      const r = await trashCircle(d.cid, uid);
      console.log('circle trashed', d.cid, 'by', uid, r);
      return { ok: true, purgeAt: r.purgeAt };
    }
    case 'restoreCircle': {
      const uid = await trashAdmin(req, d.cid);
      const r = await restoreCircle(d.cid);
      console.log('circle restored', d.cid, 'by', uid, r);
      return { ok: true, name: r.name };
    }
    case 'purgeCircle': {
      // "Delete now" from the trash, without waiting out the 30 days.
      const uid = await trashAdmin(req, d.cid);
      const r = await purgeCircle(d.cid);
      console.log('circle erased', d.cid, 'by', uid, r);
      return { ok: true };
    }
    default: fail('invalid-argument', 'Unknown action.');
  }
});

// ───────── the trash ─────────
// circles/{cid}.deleted          { at, by, purgeAt }   set while the circle is in the trash
// circles/{cid}/trashedAccess/*  everyone's access, moved here so nobody can open it (rules and storage check access)
// circles/{cid}/trashedInvites/* unused invite links, moved here so nobody can join it meanwhile
// users/{uid}.trashed            [{ cid, name, purgeAt }] for each circle owner, so they can restore it
export const TRASH_DAYS = 30;
async function trashAdmin(req, cid) {
  const uid = req.auth?.uid || fail('unauthenticated', 'Sign in first.');
  if (typeof cid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(cid)) fail('invalid-argument', 'Missing circle.');
  const c = (await db().doc(`circles/${cid}`).get()).data();
  if (!c?.deleted) fail('not-found', 'That circle has already been erased.');
  const a = (await db().doc(`circles/${cid}/trashedAccess/${uid}`).get()).data();
  if (a?.role !== 'admin') fail('permission-denied', 'Only its circle owners can do that.');
  return uid;
}
// Move every document of one collection to another, in batches.
async function moveAll(from, to, keep = () => true) {
  const snap = await from.get();
  const docs = snap.docs.filter((x) => keep(x.data()));
  for (let i = 0; i < docs.length; i += 200) {
    const b = db().batch();
    for (const x of docs.slice(i, i + 200)) { b.set(to.doc(x.id), x.data()); b.delete(x.ref); }
    await b.commit();
  }
  return docs;
}
// Change each of these people's users/{uid} with fn(data) → the fields to merge.
async function eachUser(uids, fn) {
  await Promise.all([...new Set(uids)].map(async (id) => {
    const u = db().doc(`users/${id}`);
    const data = (await u.get()).data();
    if (data) await u.set(fn(data), { merge: true });
  }));
}
const subLive = (b = {}) => b.sub && ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'].includes(b.status);
// Change a circle's subscription in Stripe. A subscription Stripe doesn't have (one from the sandbox, made before going
// live, or already gone) has nothing to change, so the circle can still be deleted, restored or erased.
async function subCall(sub, params, method) {
  try { return await stripe(`/subscriptions/${sub}`, params, method); }
  catch (e) { if (e.stripeStatus === 404 || e.stripeCode === 'resource_missing') { console.log('no such subscription in Stripe', sub); return null; } throw e; }
}

export async function trashCircle(cid, by, now = Date.now()) {
  const ref = db().doc(`circles/${cid}`);
  const c = (await ref.get()).data();
  const purgeAt = now + TRASH_DAYS * DAY;
  // A paid plan is paused (any renewal in the meantime isn't charged), not cancelled, so restoring brings it back.
  if (subLive(c.billing)) await subCall(c.billing.sub, { pause_collection: { behavior: 'void' } });
  await ref.set({ deleted: { at: now, by, purgeAt } }, { merge: true });
  const people = await moveAll(ref.collection('access'), ref.collection('trashedAccess'));
  await moveAll(ref.collection('invites'), ref.collection('trashedInvites'), (x) => !x.used);
  const owners = new Set(people.filter((x) => x.data().role === 'admin').map((x) => x.id));
  await eachUser(people.map((x) => x.id), (u) => {
    const circles = (u.circles || []).filter((x) => x !== cid);
    return {
      circles,
      ...(u.current === cid ? { current: circles[0] || FieldValue.delete() } : {}),
    };
  });
  await eachUser([...owners], (u) => ({ trashed: [...(u.trashed || []).filter((t) => t.cid !== cid), { cid, name: c.name || 'Family', purgeAt }] }));
  return { purgeAt, people: people.length };
}

export async function restoreCircle(cid) {
  const ref = db().doc(`circles/${cid}`);
  const c = (await ref.get()).data();
  const people = await moveAll(ref.collection('trashedAccess'), ref.collection('access'));
  await moveAll(ref.collection('trashedInvites'), ref.collection('invites'));
  await eachUser(people.map((x) => x.id), (u) => ({
    circles: [...new Set([...(u.circles || []), cid])],
    trashed: (u.trashed || []).filter((t) => t.cid !== cid),
  }));
  await ref.set({ deleted: FieldValue.delete() }, { merge: true });
  if (subLive(c.billing)) await subCall(c.billing.sub, { pause_collection: '' }); // '' clears the pause
  return { name: c.name, people: people.length };
}

// Erase a trashed circle for good: its plan ends, then everything in it goes.
export async function purgeCircle(cid) {
  const c = (await db().doc(`circles/${cid}`).get()).data();
  if (!c?.deleted) return null;
  if (subLive(c.billing)) await subCall(c.billing.sub, null, 'DELETE');
  return wipeCircle(cid);
}

// Delete a circle and everything in it: its photos and videos (except any file another circle still shows, like a
// profile photo copied over, or a photo shared to both), then it comes off everyone's circle and trash lists, then
// every document in it. Files go first so that, if something fails part way, trying again finishes the job.
export async function wipeCircle(cid) {
  const ref = db().doc(`circles/${cid}`);
  const tag = new RegExp(`circles%2F${cid}%2F[^?"&\\s]+`, 'g');
  const keep = new Set();
  for (const group of ['members', 'album']) {
    (await db().collectionGroup(group).get()).forEach((doc) => {
      if (doc.ref.parent.parent?.id === cid) return;
      for (const m of JSON.stringify(doc.data()).matchAll(tag)) keep.add(decodeURIComponent(m[0]));
    });
  }
  const [files] = await getStorage().bucket(BUCKET).getFiles({ prefix: `circles/${cid}/` });
  const gone = files.filter((f) => !keep.has(f.name));
  let failed = 0;
  for (let i = 0; i < gone.length; i += 50) {
    await Promise.all(gone.slice(i, i + 50).map((f) => f.delete({ ignoreNotFound: true }).catch((e) => { failed++; console.warn('file delete', e.message); })));
  }
  if (failed) fail('unavailable', `${failed} photo${failed === 1 ? '' : 's'} could not be removed. Try again.`);
  const [access, trashed] = await Promise.all([ref.collection('access').get(), ref.collection('trashedAccess').get()]);
  await eachUser([...access.docs, ...trashed.docs].map((a) => a.id), (u) => {
    const circles = (u.circles || []).filter((x) => x !== cid);
    return {
      circles,
      trashed: (u.trashed || []).filter((t) => t.cid !== cid),
      ...(u.current === cid ? { current: circles[0] || FieldValue.delete() } : {}),
    };
  });
  await db().recursiveDelete(ref);
  return { files: gone.length, kept: files.length - gone.length, people: access.size + trashed.size };
}

// ───────── Stripe tells us about payments ─────────
function verified(raw, header, secret) {
  const parts = String(header || '').split(',').map((x) => x.split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!secret || !t || !sigs.length || Math.abs(Date.now() / 1000 - Number(t)) > 600) return false;
  const good = Buffer.from(createHmac('sha256', secret).update(`${t}.`).update(raw).digest('hex'));
  return sigs.some((s) => { const b = Buffer.from(s); return b.length === good.length && timingSafeEqual(b, good); });
}

async function applySubscription(sub, cidHint) {
  const md = sub.metadata || {};
  const cid = md.cid || cidHint;
  if (!cid) return;
  if (!(await db().doc(`circles/${cid}`).get()).exists) return; // deleted circle: nothing to update
  const item = sub.items?.data?.[0] || {};
  // Act only on Our Circle's own price (anything else, like an old test price, is ignored).
  const plan = planForPrice(item.price?.id);
  if (!plan) return;
  const end = (sub.current_period_end || item.current_period_end || 0) * 1000;
  const alive = ['active', 'trialing', 'past_due'].includes(sub.status);
  await db().doc(`circles/${cid}`).set({ billing: {
    plan, status: sub.status, until: alive ? (end || Date.now() + 365 * DAY) + 3 * DAY : Date.now() - 1,
    customer: sub.customer || null, sub: sub.id, by: md.uid || null, at: Date.now(),
    ...(typeof sub.livemode === 'boolean' ? { livemode: sub.livemode } : {}),
  } }, { merge: true });
  await recompute(cid);
}

// The payment a refunded charge belongs to. Newer Stripe API versions leave the invoice off the charge, so match on
// the customer and amount instead: the most recent payment of that amount, paid no later than the charge.
async function paymentForCharge(o) {
  if (o.invoice) { const ref = db().doc(`payments/${o.invoice}`); if ((await ref.get()).exists) return ref; }
  if (!o.customer) return null;
  const q = await db().collection('payments').where('customer', '==', o.customer).get();
  const latest = (o.created || Date.now() / 1000) * 1000 + DAY;
  const m = q.docs.filter((d) => d.data().amount === o.amount && (d.data().paidAt || 0) <= latest).sort((a, b) => b.data().paidAt - a.data().paidAt)[0];
  return m?.ref || null;
}

export const stripeWebhook = onRequest({ region: 'us-central1', maxInstances: 3, memory: '256MiB', serviceAccount: SA, secrets: [STRIPE_KEY, STRIPE_WEBHOOK] }, async (req, res) => {
  if (req.method !== 'POST' || !verified(req.rawBody, req.get('stripe-signature'), STRIPE_WEBHOOK.value())) { res.status(400).send('bad signature'); return; }
  const ev = JSON.parse(req.rawBody.toString());
  const o = ev.data?.object || {};
  // Only events from the same mode as the key (live with a live key, sandbox with a test key).
  const liveKey = /^(rk|sk)_live_/.test(STRIPE_KEY.value() || '');
  if (typeof ev.livemode === 'boolean' && ev.livemode !== liveKey) { res.json({ ok: true, skipped: 'other Stripe mode' }); return; }
  try {
    if (ev.type === 'checkout.session.completed' && o.subscription) {
      await applySubscription(await stripe(`/subscriptions/${o.subscription}`, null, 'GET'), o.client_reference_id);
    } else if (['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted'].includes(ev.type)) {
      await applySubscription(o);
    } else if (ev.type === 'invoice.paid') {
      const sid = o.subscription || o.parent?.subscription_details?.subscription;
      const sub = sid ? await stripe(`/subscriptions/${sid}`, null, 'GET') : null;
      const plan = planForPrice(o.lines?.data?.[0]?.price?.id || o.lines?.data?.[0]?.pricing?.price_details?.price || sub?.items?.data?.[0]?.price?.id);
      if (!plan) { res.json({ ok: true, skipped: 'not an Our Circle price' }); return; }
      if (sub) await applySubscription(sub);
      const md = sub?.metadata || o.subscription_details?.metadata || {};
      await db().doc(`payments/${o.id}`).set({
        cid: md.cid || null, plan,
        amount: o.amount_paid || 0, currency: o.currency || 'usd', paidAt: (o.status_transitions?.paid_at || o.created || Date.now() / 1000) * 1000,
        customer: o.customer || null, refunded: 0,
        ...(typeof ev.livemode === 'boolean' ? { livemode: ev.livemode } : {}),
      }, { merge: true });
    } else if (ev.type === 'charge.refunded') {
      const pay = await paymentForCharge(o);
      if (pay) await pay.set({ refunded: o.amount_refunded || 0 }, { merge: true });
    }
    res.json({ ok: true });
  } catch (e) { console.error('webhook failed', ev.type, e.message); res.status(500).send('try again'); }
});

// ───────── storage use per circle ─────────
const circleOf = (name) => (String(name).match(/^circles\/([A-Za-z0-9_-]{1,64})\//) || [])[1];
export const usageAdd = onObjectFinalized({ region: STORAGE_REGION, bucket: BUCKET, serviceAccount: SA, maxInstances: 5 }, async (e) => {
  const cid = circleOf(e.data.name);
  if (!cid) return;
  if (!(await db().doc(`circles/${cid}`).get()).exists) return; // a deleted circle's files going
  await db().doc(`circles/${cid}`).set({ usage: { bytes: FieldValue.increment(Number(e.data.size) || 0) } }, { merge: true });
  await recompute(cid);
});
export const usageRemove = onObjectDeleted({ region: STORAGE_REGION, bucket: BUCKET, serviceAccount: SA, maxInstances: 5 }, async (e) => {
  const cid = circleOf(e.data.name);
  if (!cid) return;
  if (!(await db().doc(`circles/${cid}`).get()).exists) return; // a deleted circle's files going
  await db().doc(`circles/${cid}`).set({ usage: { bytes: FieldValue.increment(-(Number(e.data.size) || 0)) } }, { merge: true });
  await recompute(cid);
});

// ───────── Admin (the owner only) ─────────
// Real (live) Stripe payments started on Dec 17, 2026. Payments and plans saved before then, without a livemode mark,
// came from the sandbox and aren't money.
export const LIVE_SINCE = Date.UTC(2026, 11, 17, 7); // Dec 17, 2026, midnight in Utah
export const isLive = (x = {}, at = 0) => (typeof x.livemode === 'boolean' ? x.livemode : at >= LIVE_SINCE);
export function planState(c, now = Date.now()) {
  const b = c.billing || {};
  if (b.plan && (b.until == null || b.until > now)) return { plan: b.plan, active: true, limit: PLANS[b.plan]?.limit ?? PLANS.family.limit, until: b.until ?? null };
  const trialEnd = (c.createdAt || now) + TRIAL_DAYS * DAY;
  if (!b.plan && trialEnd > now) return { plan: 'trial', active: true, limit: PLANS.family.limit, until: trialEnd };
  return { plan: b.plan ? 'lapsed' : 'trial-over', active: false, limit: PLANS[b.plan]?.limit ?? PLANS.family.limit, until: b.until ?? trialEnd };
}

async function enforcing() { return !!(await db().doc('_server/billing').get()).data()?.enforce; }
// Work out whether this circle's uploads should pause, and store it if it changed.
export async function recompute(cid, enforce) {
  const ref = db().doc(`circles/${cid}`);
  const s = await ref.get();
  if (!s.exists) return null;
  const c = s.data(); const st = planState(c);
  const on = enforce ?? (await enforcing());
  const paused = !on ? null : !st.active ? 'plan' : (c.usage?.bytes || 0) >= st.limit ? 'storage' : null;
  if ((c.paused || null) !== paused) await ref.set({ paused: paused || FieldValue.delete() }, { merge: true });
  return paused;
}
// Once a day: trials and plans that ended since yesterday.
export const billingDaily = onSchedule({ schedule: 'every day 03:17', timeZone: 'America/Denver', region: 'us-central1', serviceAccount: SA, timeoutSeconds: 540, secrets: [STRIPE_KEY] }, async () => {
  // Circles whose 30 days in the trash are up are erased for good.
  const due = await db().collection('circles').where('deleted.purgeAt', '<=', Date.now()).get();
  for (const s of due.docs) {
    try { console.log('circle erased after trash', s.id, await purgeCircle(s.id)); } catch (e) { console.error('trash purge', s.id, e.message); }
  }
  const on = await enforcing();
  const all = await db().collection('circles').get();
  for (const s of all.docs) await recompute(s.id, on);
});

export const admin = onCall({ region: 'us-central1', cors: EMULATOR ? true : [APP], maxInstances: 2, memory: '512MiB', serviceAccount: SA }, async (req) => {
  if (!isOwner(req)) fail('permission-denied', 'Only the app owner can see this.');
  const d = req.data || {};
  if (d.action === 'whoami') return { owner: true }; // lets My page show the Admin link
  if (d.action === 'gift' || d.action === 'ungift') {
    if (typeof d.cid !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(d.cid)) fail('invalid-argument', 'Missing circle.');
    const ref = db().doc(`circles/${d.cid}`);
    if (!(await ref.get()).exists) fail('not-found', 'No circle with that ID.');
    await ref.set({ billing: d.action === 'gift' ? { plan: 'gift', status: 'gift', until: null, at: Date.now() } : FieldValue.delete() }, { merge: true });
    await recompute(d.cid);
    return { ok: true };
  }
  if (d.action === 'recount') {
    // Add up every stored file per circle (storage use is counted as files come and go; this catches up the past).
    const [files] = await getStorage().bucket(BUCKET).getFiles({ prefix: 'circles/' });
    const sums = {};
    for (const f of files) { const cid = circleOf(f.name); if (cid) sums[cid] = (sums[cid] || 0) + Number(f.metadata?.size || 0); }
    const all = await db().collection('circles').get();
    for (const s of all.docs) { await s.ref.set({ usage: { bytes: sums[s.id] || 0, countedAt: Date.now() } }, { merge: true }); await recompute(s.id); }
    return { circles: all.size, files: files.length };
  }
  if (d.action === 'enforce') {
    await db().doc('_server/billing').set({ enforce: !!d.on, at: Date.now() }, { merge: true });
    await db().doc('config/billing').set({ on: !!d.on }, { merge: true });
    const all = await db().collection('circles').get();
    for (const s of all.docs) await recompute(s.id, !!d.on);
    return { enforce: !!d.on };
  }
  const now = Date.now();
  const year = new Date(new Date().getFullYear(), 0, 1).getTime();
  const [circles, pays, cfg] = await Promise.all([db().collection('circles').get(), db().collection('payments').get(), db().doc('_server/billing').get()]);
  const counts = { total: 0, family: 0, gift: 0, trial: 0, lapsed: 0 };
  const rows = [];
  const names = {};
  circles.forEach((s) => {
    const c = s.data(); const st = planState(c, now);
    names[s.id] = c.name || s.id;
    if (c.deleted) return; // in the trash: not counted
    // A family plan from the sandbox (before going live) isn't a paying circle.
    const plan = st.plan === 'family' && !isLive(c.billing, c.billing?.at || 0) ? 'test' : st.plan;
    counts.total++;
    const k = plan === 'trial-over' ? 'lapsed' : plan;
    counts[k] = (counts[k] || 0) + 1;
    rows.push({ cid: s.id, name: c.name || '', plan, until: st.until, bytes: c.usage?.bytes || 0, limit: st.limit, createdAt: c.createdAt || 0 });
  });
  const payments = pays.docs.map((p) => ({ id: p.id, ...p.data() })).filter((p) => isLive(p, p.paidAt || 0));
  const net = (p) => (p.amount || 0) - (p.refunded || 0);
  const ytd = payments.filter((p) => p.paidAt >= year).reduce((a, p) => a + net(p), 0);
  const last30 = payments.filter((p) => p.paidAt >= now - 30 * DAY).reduce((a, p) => a + net(p), 0);
  const paidCirclesYtd = new Set(payments.filter((p) => p.paidAt >= year && net(p) > 0).map((p) => p.cid)).size;
  rows.sort((a, b) => b.bytes - a.bytes);
  return {
    at: now, enforce: !!cfg.data()?.enforce, counts, ytdCents: ytd, last30Cents: last30, paidCirclesYtd,
    arrCents: counts.family * PLANS.family.price,
    storageBytes: rows.reduce((a, r) => a + r.bytes, 0),
    circles: rows,
    payments: payments.sort((a, b) => b.paidAt - a.paidAt).slice(0, 50).map((p) => ({ ...p, circle: names[p.cid] || p.cid })),
  };
});
