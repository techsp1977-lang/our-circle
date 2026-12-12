// Security rules tests for Our Circle. From this folder: npm install, then npm test.
// Runs the real Firebase rules engine on this computer (needs Java); nothing touches your live project.
// "attack" tests pass only when the rules BLOCK the attack; "app" tests pass only when real app actions still work.
import { test, before, after, beforeEach } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, writeBatch, collection, addDoc, getDocs, query, where, deleteField } from 'firebase/firestore';
import { ref, uploadBytes, getBytes, deleteObject } from 'firebase/storage';

const DIR = process.env.RULES_DIR || path.join(path.dirname(new URL(import.meta.url).pathname), '..');
let env;
const C = 'circles/c1';

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-oc',
    firestore: { rules: fs.readFileSync(path.join(DIR, 'firestore.rules'), 'utf8'), host: '127.0.0.1', port: 8080 },
    storage: { rules: fs.readFileSync(path.join(DIR, 'storage.rules'), 'utf8'), host: '127.0.0.1', port: 9199 },
  });
});
after(async () => { await env?.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const s = (p, d) => setDoc(doc(db, p), d);
    await s(C, { name: 'Test family', createdBy: 'uA', createdAt: 1 });
    await s(`${C}/access/uA`, { memberId: 'mA', role: 'admin' });
    await s(`${C}/access/uB`, { memberId: 'mB', role: 'member', invite: 'old1' });
    await s(`${C}/access/uC`, { memberId: 'mC', role: 'member', invite: 'old2' });
    await s(`${C}/households/h1`, { name: 'A house', order: 0 });
    await s(`${C}/households/h2`, { name: 'B house', order: 1 });
    await s(`${C}/households/h3`, { name: 'C house', order: 2 });
    const mem = (id, d) => s(`${C}/members/${id}`, { photo: null, order: 0, createdAt: 1, managedBy: [], claimed: !!d.uid, uid: null, ...d });
    await mem('mA', { name: 'A', householdId: 'h1', uid: 'uA' });
    await mem('mB', { name: 'B', householdId: 'h2', uid: 'uB' });
    await mem('mC', { name: 'C', householdId: 'h3', uid: 'uC' });
    await mem('mD', { name: 'D', householdId: 'h2' });
    await mem('mK', { name: 'Kid', householdId: 'h1', managedBy: ['mA'] });
    await s(`${C}/invites/inv1`, { memberId: 'mD', memberName: 'D', circleName: 'Test family', used: false, createdBy: 'mA', createdAt: 1 });
    await s(`${C}/chats/everyone`, { kind: 'everyone', name: 'Everyone', memberIds: [], lastText: '', lastAt: 1, lastBy: null, reads: {}, sent: {} });
    await s(`${C}/chats/p_mA_mB_mC`, { kind: 'group', name: 'Trip', memberIds: ['mA', 'mB', 'mC'], householdId: null, lastText: '', lastAt: 1, lastBy: null, reads: {}, sent: {} });
    await s(`${C}/album/p1`, { title: 'Party', caption: '', by: 'mA', at: 1, media: [{ url: 'https://x/1', type: 'image/jpeg', name: '1.jpg', size: 1 }] });
    await s(`${C}/events/e1`, { type: 'birthday', title: "A's birthday", date: '2000-01-02', endDate: null, recurring: true, memberIds: ['mA'], note: '', shared: true, createdBy: 'mA', createdAt: 1 });
    await s('journals/uA/entries/2026-01-01', { date: '2026-01-01', sections: [] });
  });
  await env.withSecurityRulesDisabled(async (ctx) => {
    await uploadBytes(ref(ctx.storage(), 'circles/c1/media/existing.jpg'), new Uint8Array([1, 2, 3]), { contentType: 'image/jpeg' });
  });
});

const as = (uid) => env.authenticatedContext(uid).firestore();
const st = (uid) => env.authenticatedContext(uid).storage();
const chatBase = { lastText: '', lastAt: 1, lastBy: null, reads: {}, sent: {} };

// ───────── attacks (must be blocked) ─────────
test('attack: member plants an "everyone"-kind chat at a future DM id to read it', async () => {
  await assertFails(setDoc(doc(as('uC'), `${C}/chats/p_mA_mB`), { kind: 'everyone', name: '', memberIds: ['mA', 'mB'], householdId: null, ...chatBase }));
});
test('attack chain: a chat planted before the fix can\'t be used to read the DM', async () => {
  // Simulates a booby-trapped chat that already exists (planted earlier); A then messages B in it.
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), `${C}/chats/p_mA_mB`), { kind: 'everyone', name: '', memberIds: ['mA', 'mB'], householdId: null, ...chatBase }));
  await env.withSecurityRulesDisabled((ctx) => addDoc(collection(ctx.firestore(), `${C}/chats/p_mA_mB/messages`), { by: 'mA', text: 'private', media: [], at: 2 }));
  await assertFails(getDocs(collection(as('uC'), `${C}/chats/p_mA_mB/messages`)));
  await assertFails(getDoc(doc(as('uC'), `${C}/chats/p_mA_mB`)));
});
test('attack: member plants a future DM id with themself hidden inside', async () => {
  await assertFails(setDoc(doc(as('uC'), `${C}/chats/p_mA_mB`), { kind: 'group', name: 'B', memberIds: ['mA', 'mB', 'mC'], householdId: null, ...chatBase }));
});
test('attack: member creates a profile whose id carries HTML (stored XSS)', async () => {
  await assertFails(setDoc(doc(as('uC'), `${C}/members/x" autofocus onfocus="alert(1)`), { name: 'x', householdId: 'h3', order: 0, photo: null, uid: null, claimed: false, managedBy: ['mC'], createdAt: 1 }));
});
test('attack: member creates an album post whose id carries HTML', async () => {
  await assertFails(setDoc(doc(as('uC'), `${C}/album/a"><img src=x onerror=alert(1)>`), { title: 't', caption: '', by: 'mC', at: 1, media: [] }));
});
test('attack: one invite code lets several accounts join (never marked used)', async () => {
  await assertFails(setDoc(doc(as('uE'), `${C}/access/uE`), { memberId: 'mD', role: 'member', invite: 'inv1' }));
});
test('attack: organizer re-points their own login at another member (reads their DMs)', async () => {
  await assertFails(updateDoc(doc(as('uA'), `${C}/access/uA`), { memberId: 'mB' }));
});
test('attack: someone joins as an organizer with an ordinary invite', async () => {
  const db = as('uD');
  const b = writeBatch(db);
  b.set(doc(db, `${C}/access/uD`), { memberId: 'mD', role: 'admin', invite: 'inv1' });
  b.update(doc(db, `${C}/invites/inv1`), { used: true, usedBy: 'uD' });
  b.update(doc(db, `${C}/members/mD`), { uid: 'uD', claimed: true });
  await assertFails(b.commit());
  // The same invite still works for joining as an ordinary member.
  const b2 = writeBatch(db);
  b2.set(doc(db, `${C}/access/uD`), { memberId: 'mD', role: 'member', invite: 'inv1' });
  b2.update(doc(db, `${C}/invites/inv1`), { used: true, usedBy: 'uD' });
  b2.update(doc(db, `${C}/members/mD`), { uid: 'uD', claimed: true });
  await assertSucceeds(b2.commit());
});
test('attack: a parent (not an organizer) makes an organizer invite for their child', async () => {
  const db = as('uB');
  await assertSucceeds(setDoc(doc(db, `${C}/members/mKB`), { name: 'Kid B', householdId: 'h2', order: 9, photo: null, uid: null, claimed: false, managedBy: ['mB'], createdAt: 1 }));
  await assertSucceeds(setDoc(doc(db, `${C}/invites/kb1`), { memberId: 'mKB', memberName: 'Kid B', circleName: 'Test family', used: false, createdBy: 'mB', createdAt: 1 }));
  await assertFails(setDoc(doc(db, `${C}/invites/kb2`), { memberId: 'mKB', memberName: 'Kid B', circleName: 'Test family', used: false, organizer: true, createdBy: 'mB', createdAt: 1 }));
  await assertFails(updateDoc(doc(db, `${C}/invites/kb1`), { organizer: true }));
});
test('attack: organizer makes an invite for a member who already has a login', async () => {
  await assertFails(setDoc(doc(as('uA'), `${C}/invites/evil`), { memberId: 'mB', memberName: 'B', circleName: '', used: false, createdBy: 'mA', createdAt: 1 }));
});
test('attack: member moves themself into another household / sets managedBy', async () => {
  await assertFails(updateDoc(doc(as('uC'), `${C}/members/mC`), { householdId: 'h1' }));
  await assertFails(updateDoc(doc(as('uC'), `${C}/members/mC`), { managedBy: ['mC'] }));
});
test('attack: member renames another household', async () => {
  await assertFails(updateDoc(doc(as('uC'), `${C}/households/h1`), { name: 'hacked' }));
});
test('attack: member wipes the photos from someone else\'s album', async () => {
  await assertFails(updateDoc(doc(as('uC'), `${C}/album/p1`), { media: [] }));
});
test('attack: member fakes another person\'s read/sent times in a chat', async () => {
  await assertFails(updateDoc(doc(as('uC'), `${C}/chats/p_mA_mB_mC`), { 'reads.mA': 9e12 }));
  await assertFails(updateDoc(doc(as('uC'), `${C}/chats/p_mA_mB_mC`), { lastBy: 'mA', lastText: 'fake', lastAt: 5 }));
});
test('attack: member changes who created an event', async () => {
  await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), `${C}/events/e1`), { memberIds: ['mA', 'mC'] }));
  await assertFails(updateDoc(doc(as('uC'), `${C}/events/e1`), { createdBy: 'mC' }));
});
test('attack: member deletes family photo files in storage', async () => {
  await assertFails(deleteObject(ref(st('uC'), 'circles/c1/media/existing.jpg')));
});
test('attack: signed-out and outsider reads are refused', async () => {
  const anon = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(anon, C)));
  await assertFails(getDoc(doc(as('uX'), `${C}/members/mA`)));
  await assertFails(getDoc(doc(as('uB'), 'journals/uA/entries/2026-01-01')));
  await assertFails(getBytes(ref(env.unauthenticatedContext().storage(), 'circles/c1/media/existing.jpg')));
  await assertFails(getBytes(ref(st('uX'), 'circles/c1/media/existing.jpg')));
});

test('attack: app users can\'t read or plant Face ID passkeys or challenges', async () => {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'passkeys/cred1'), { uid: 'uA', publicKey: 'x', counter: 0 }));
  await assertFails(getDoc(doc(as('uA'), 'passkeys/cred1')));
  await assertFails(getDocs(collection(as('uB'), 'passkeys')));
  await assertFails(setDoc(doc(as('uC'), 'passkeys/evil'), { uid: 'uA', publicKey: 'attacker-key', counter: 0 }));
  await assertFails(setDoc(doc(as('uC'), 'passkeyChallenges/t1'), { kind: 'signin', challenge: 'x', expiresAt: 9e15 }));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'passkeys/cred1')));
});

test('attack: app users can\'t read the notification signing keys', async () => {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), '_server/vapid'), { publicKey: 'p', privateKey: 'secret' }));
  await assertFails(getDoc(doc(as('uA'), '_server/vapid')));
  await assertFails(setDoc(doc(as('uC'), '_server/vapid'), { publicKey: 'evil', privateKey: 'evil' }));
});
test('app: a person saves and removes this phone for notifications; others can\'t see it', async () => {
  await assertSucceeds(setDoc(doc(as('uB'), 'users/uB'), { pushSubs: { abc: { endpoint: 'https://push.example/x', keys: { p256dh: 'k', auth: 'a' } } } }, { merge: true }));
  await assertFails(getDoc(doc(as('uA'), 'users/uB')));
  await assertSucceeds(updateDoc(doc(as('uB'), 'users/uB'), { prefs: { inAppAlerts: false } }));
});

test('attack: member deletes someone else\'s upload, or labels an upload as someone else\'s', async () => {
  await env.withSecurityRulesDisabled((ctx) => uploadBytes(ref(ctx.storage(), 'circles/c1/media/bens.jpg'), new Uint8Array([1]), { contentType: 'image/jpeg', customMetadata: { by: 'uB' } }));
  await assertFails(deleteObject(ref(st('uC'), 'circles/c1/media/bens.jpg')));
  await assertFails(uploadBytes(ref(st('uC'), 'circles/c1/media/fake.jpg'), new Uint8Array([1]), { contentType: 'image/jpeg', customMetadata: { by: 'uB' } }));
});

test('attack: an organizer gives their family a plan, unpauses uploads or shrinks their storage use', async () => {
  await assertFails(updateDoc(doc(as('uA'), C), { billing: { plan: 'plus', until: null } }));
  await assertFails(updateDoc(doc(as('uA'), C), { paused: null }));
  await assertFails(updateDoc(doc(as('uA'), C), { usage: { bytes: 0 } }));
  await assertFails(updateDoc(doc(as('uA'), C), { createdAt: Date.now() + 9e10 }));
});
test('attack: a new circle starts with a plan, or backdated/forward-dated to stretch the trial', async () => {
  const mk = (data) => { const db = as('uN'); const b = writeBatch(db); b.set(doc(db, 'circles/c9'), { name: 'X', createdBy: 'uN', ...data }); b.set(doc(db, 'circles/c9/access/uN'), { memberId: 'm9', role: 'admin' }); return b.commit(); };
  await assertFails(mk({ createdAt: Date.now(), billing: { plan: 'gift' } }));
  await assertFails(mk({ createdAt: Date.now() + 365 * 864e5 }));
  await assertFails(mk({}));
});
test('attack: reading payment records', async () => {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'payments/in_1'), { cid: 'c1', amount: 4900 }));
  await assertFails(getDoc(doc(as('uA'), 'payments/in_1')));
  await assertFails(getDocs(collection(as('uA'), 'payments')));
});
test('app: uploads pause when the server marks the circle paused, and resume after', async () => {
  await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), C), { paused: 'plan' }));
  await assertFails(uploadBytes(ref(st('uC'), 'circles/c1/media/p1.jpg'), new Uint8Array([1]), { contentType: 'image/jpeg' }));
  await assertSucceeds(getBytes(ref(st('uB'), 'circles/c1/media/existing.jpg')));
  await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), C), { paused: deleteField() }));
  await assertSucceeds(uploadBytes(ref(st('uC'), 'circles/c1/media/p2.jpg'), new Uint8Array([1]), { contentType: 'image/jpeg' }));
});

test('attack: readable pages or goals saved into a locked journal, or the lock removed', async () => {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'journals/uB'), { lock: { v: 1, salt: 's' } }));
  await assertFails(setDoc(doc(as('uB'), 'journals/uB/entries/2026-11-21'), { date: '2026-11-21', sections: [{ title: 'Day', text: 'plain' }] }));
  await assertFails(setDoc(doc(as('uB'), 'journals/uB/goals/g1'), { title: 'Read', freq: 'daily', done: {} }));
  await assertFails(setDoc(doc(as('uB'), 'journals/uB'), { defaultTemplate: 'daily' }));
  await assertFails(updateDoc(doc(as('uB'), 'journals/uB'), { lock: null }));
  await assertFails(deleteDoc(doc(as('uB'), 'journals/uB')));
  await assertFails(getDoc(doc(as('uA'), 'journals/uB')));
});
test('app: a locked journal saves encrypted pages and goals, and keeps its settings', async () => {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'journals/uB'), { lock: { v: 1, salt: 's' } }));
  await assertSucceeds(setDoc(doc(as('uB'), 'journals/uB/entries/2026-11-21'), { date: '2026-11-21', template: 'daily', saved: true, enc: { v: 1, iv: 'x', ct: 'y' } }));
  await assertSucceeds(setDoc(doc(as('uB'), 'journals/uB/goals/g1'), { enc: { v: 1, iv: 'x', ct: 'y' }, freq: 'daily', done: {}, archived: false }));
  await assertSucceeds(updateDoc(doc(as('uB'), 'journals/uB/goals/g1'), { 'done.2026-11-21': true }));
  await assertSucceeds(setDoc(doc(as('uB'), 'journals/uB'), { defaultTemplate: 'gratitude' }, { merge: true }));
  await assertSucceeds(getDocs(collection(as('uB'), 'journals/uB/entries')));
});
test('app: locking a journal (and unlocked journals still save as before)', async () => {
  await assertSucceeds(setDoc(doc(as('uC'), 'journals/uC/entries/2026-11-20'), { date: '2026-11-20', sections: [] }));
  await assertSucceeds(setDoc(doc(as('uC'), 'journals/uC'), { lock: { v: 1, salt: 's' } }, { merge: true }));
  await assertSucceeds(setDoc(doc(as('uC'), 'journals/uC/entries/2026-11-20'), { date: '2026-11-20', enc: { v: 1, iv: 'x', ct: 'y' } }));
});

// ───────── real app actions (must still work) ─────────
test('app: start a new family circle (two batches, then users doc)', async () => {
  const db = as('uN');
  const b1 = writeBatch(db);
  b1.set(doc(db, 'circles/c2'), { name: 'New', createdBy: 'uN', createdAt: Date.now(), theme: 'evergreen' });
  b1.set(doc(db, 'circles/c2/access/uN'), { memberId: 'mN', role: 'admin' });
  await assertSucceeds(b1.commit());
  const b2 = writeBatch(db);
  b2.set(doc(db, 'circles/c2/households/hN'), { name: 'N house', order: 0 });
  b2.set(doc(db, 'circles/c2/members/mN'), { name: 'N', householdId: 'hN', order: 0, photo: null, uid: 'uN', claimed: true, managedBy: [], createdAt: 1 });
  await assertSucceeds(b2.commit());
  await assertSucceeds(setDoc(doc(db, 'users/uN'), { circles: ['c2'], current: 'c2', prefs: { checkinDays: 7 } }, { merge: true }));
});
test('app: join with an invite link (one batch), and the link then stops working', async () => {
  const db = as('uD');
  await assertSucceeds(getDoc(doc(db, `${C}/invites/inv1`)));
  const b = writeBatch(db);
  b.set(doc(db, `${C}/access/uD`), { memberId: 'mD', role: 'member', invite: 'inv1' });
  b.update(doc(db, `${C}/invites/inv1`), { used: true, usedBy: 'uD' });
  b.update(doc(db, `${C}/members/mD`), { uid: 'uD', claimed: true });
  await assertSucceeds(b.commit());
  const db2 = as('uZ');
  const b2 = writeBatch(db2);
  b2.set(doc(db2, `${C}/access/uZ`), { memberId: 'mD', role: 'member', invite: 'inv1' });
  b2.update(doc(db2, `${C}/invites/inv1`), { used: true, usedBy: 'uZ' });
  await assertFails(b2.commit());
});
test('app: direct, household and group chats; everyone chat', async () => {
  const db = as('uB');
  await assertSucceeds(setDoc(doc(db, `${C}/chats/p_mA_mB`), { kind: 'direct', name: '', memberIds: ['mA', 'mB'], householdId: null, ...chatBase }));
  await assertSucceeds(setDoc(doc(db, `${C}/chats/p_mB_mD`), { kind: 'household', name: 'B house', memberIds: ['mB', 'mD'], householdId: 'h2', ...chatBase }));
  await assertSucceeds(setDoc(doc(db, `${C}/chats/p_mA_mB_mK`), { kind: 'group', name: 'Kids', memberIds: ['mA', 'mB', 'mK'], householdId: null, ...chatBase }));
  await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), `${C}/chats/everyone`)));
  await assertSucceeds(setDoc(doc(db, `${C}/chats/everyone`), { kind: 'everyone', name: 'Everyone', memberIds: [], ...chatBase }));
  await assertSucceeds(getDoc(doc(as('uA'), `${C}/chats/p_mA_mB`)));
  await assertFails(getDoc(doc(as('uC'), `${C}/chats/p_mA_mB`)));
  await assertSucceeds(getDocs(query(collection(db, `${C}/chats`), where('memberIds', 'array-contains', 'mB'))));
});
test('app: send a message, update the chat preview, mark as read', async () => {
  const db = as('uB');
  await assertSucceeds(addDoc(collection(db, `${C}/chats/p_mA_mB_mC/messages`), { by: 'mB', text: 'hi', media: [], at: 2 }));
  await assertSucceeds(updateDoc(doc(db, `${C}/chats/p_mA_mB_mC`), { lastText: 'hi', lastAt: 2, lastBy: 'mB', 'sent.mB': 2, 'reads.mB': 2 }));
  await assertSucceeds(updateDoc(doc(as('uA'), `${C}/chats/p_mA_mB_mC`), { 'reads.mA': 3 }));
  await assertSucceeds(addDoc(collection(db, `${C}/chats/everyone/messages`), { by: 'mB', text: 'all', media: [], at: 2 }));
  await assertSucceeds(updateDoc(doc(db, `${C}/chats/everyone`), { lastText: 'all', lastAt: 2, lastBy: 'mB', 'sent.mB': 2, 'reads.mB': 2 }));
  await assertSucceeds(getDocs(collection(as('uC'), `${C}/chats/p_mA_mB_mC/messages`)));
});
test('app: edit my own name and photo', async () => {
  await assertSucceeds(updateDoc(doc(as('uC'), `${C}/members/mC`), { name: 'Cee' }));
  await assertSucceeds(updateDoc(doc(as('uC'), `${C}/members/mC`), { photo: 'https://x/p.jpg' }));
});
test('app: organizer invites someone to join as an organizer, and they do', async () => {
  await assertSucceeds(setDoc(doc(as('uA'), `${C}/invites/org1`), { memberId: 'mD', memberName: 'D', circleName: 'Test family', used: false, createdBy: 'mA', createdAt: 1 }));
  await assertSucceeds(updateDoc(doc(as('uA'), `${C}/invites/org1`), { organizer: true }));
  const db = as('uD');
  const b = writeBatch(db);
  b.set(doc(db, `${C}/access/uD`), { memberId: 'mD', role: 'admin', invite: 'org1' });
  b.update(doc(db, `${C}/invites/org1`), { used: true, usedBy: 'uD' });
  b.update(doc(db, `${C}/members/mD`), { uid: 'uD', claimed: true });
  await assertSucceeds(b.commit());
  await assertSucceeds(setDoc(doc(db, `${C}/households/h9`), { name: 'New house', order: 9 }));
});
test('app: reactions: people in the chat react, change and remove their own', async () => {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), `${C}/chats/everyone/messages/r1`), { by: 'mA', text: 'Dinner Sunday?', media: [], at: 5 }));
  await assertSucceeds(updateDoc(doc(as('uB'), `${C}/chats/everyone/messages/r1`), { 'reactions.mB': '❤️' }));
  await assertSucceeds(updateDoc(doc(as('uC'), `${C}/chats/everyone/messages/r1`), { 'reactions.mC': '👍' }));
  await assertSucceeds(updateDoc(doc(as('uB'), `${C}/chats/everyone/messages/r1`), { 'reactions.mB': '😂' }));
  await assertSucceeds(updateDoc(doc(as('uB'), `${C}/chats/everyone/messages/r1`), { 'reactions.mB': deleteField() }));
  await assertSucceeds(updateDoc(doc(as('uA'), `${C}/chats/everyone/messages/r1`), { 'reactions.mA': '🙏' }));
});
test('attack: reactions: fake someone else\'s, use a made-up value, edit the text, or react in a chat you\'re not in', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `${C}/chats/everyone/messages/r1`), { by: 'mA', text: 'Dinner Sunday?', media: [], at: 5, reactions: { mB: '❤️' } });
    await setDoc(doc(db, `${C}/chats/p_mA_mB`), { kind: 'direct', name: '', memberIds: ['mA', 'mB'], householdId: null, ...chatBase });
    await setDoc(doc(db, `${C}/chats/p_mA_mB/messages/d1`), { by: 'mA', text: 'private', media: [], at: 5 });
  });
  const m = `${C}/chats/everyone/messages/r1`;
  await assertFails(updateDoc(doc(as('uC'), m), { 'reactions.mB': deleteField() }));
  await assertFails(updateDoc(doc(as('uC'), m), { 'reactions.mB': '😢' }));
  await assertFails(updateDoc(doc(as('uC'), m), { 'reactions.mC': '<img src=x onerror=alert(1)>' }));
  await assertFails(updateDoc(doc(as('uC'), m), { text: 'Changed by C', 'reactions.mC': '👍' }));
  await assertFails(updateDoc(doc(as('uA'), m), { 'reactions.mB': '😂' }));
  await assertFails(updateDoc(doc(as('uC'), `${C}/chats/p_mA_mB/messages/d1`), { 'reactions.mC': '❤️' }));
  await assertFails(setDoc(doc(as('uB'), `${C}/chats/everyone/messages/r2`), { by: 'mB', text: 'hi', media: [], at: 6, reactions: { mA: '❤️' } }));
});
test('app: a household organizer runs their household and the households under it', async () => {
  await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), `${C}/households/h2`), { managers: ['mB'] }));
  const db = as('uB');
  await assertSucceeds(updateDoc(doc(db, `${C}/households/h2`), { name: 'B house renamed', color: 'teal', managers: ['mB', 'mD'] }));
  await assertSucceeds(setDoc(doc(db, `${C}/members/mN`), { name: 'New', householdId: 'h2', order: 5, photo: null, uid: null, claimed: false, managedBy: [], createdAt: 1 }));
  await assertSucceeds(updateDoc(doc(db, `${C}/members/mD`), { name: 'D renamed' }));
  await assertSucceeds(setDoc(doc(db, `${C}/invites/hhinv1`), { memberId: 'mD', memberName: 'D', circleName: 'Test family', used: false, createdBy: 'mB', createdAt: 1 }));
  await assertSucceeds(setDoc(doc(db, `${C}/households/h2a`), { name: 'Married kid', order: 0, parentId: 'h2' }));
  await assertSucceeds(setDoc(doc(db, `${C}/members/mK2a`), { name: 'Kid', householdId: 'h2a', order: 0, photo: null, uid: null, claimed: false, managedBy: [], createdAt: 1 }));
  await assertSucceeds(updateDoc(doc(db, `${C}/households/h2a`), { name: 'Married kid & spouse' }));
  await assertSucceeds(updateDoc(doc(db, `${C}/members/mN`), { householdId: 'h2a' }));
  await assertSucceeds(deleteDoc(doc(db, `${C}/members/mN`)));
});
test('attack: a household organizer reaches beyond their household', async () => {
  await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), `${C}/households/h2`), { managers: ['mB'] }));
  const db = as('uB');
  await assertFails(setDoc(doc(db, `${C}/members/mX`), { name: 'X', householdId: 'h3', order: 5, photo: null, uid: null, claimed: false, managedBy: [], createdAt: 1 }));
  await assertFails(updateDoc(doc(db, `${C}/households/h3`), { name: 'Not mine' }));
  await assertFails(updateDoc(doc(db, `${C}/households/h2`), { parentId: 'h3' }));
  await assertFails(setDoc(doc(db, `${C}/households/top`), { name: 'Top level', order: 0 }));
  await assertFails(setDoc(doc(db, `${C}/members/mY`), { name: 'Y', householdId: 'h2', order: 5, photo: null, uid: 'uZ', claimed: true, managedBy: [], createdAt: 1 }));
  await assertFails(updateDoc(doc(db, `${C}/members/mD`), { uid: 'uB2', claimed: true }));
  await assertFails(updateDoc(doc(db, `${C}/members/mD`), { householdId: 'h3' }));
  await assertFails(deleteDoc(doc(db, `${C}/members/mB`)));
  await assertFails(deleteDoc(doc(db, `${C}/households/h2`)));
  await assertFails(updateDoc(doc(db, `${C}/access/uB`), { role: 'admin' }));
  await assertFails(setDoc(doc(db, `${C}/invites/hhinv2`), { memberId: 'mD', memberName: 'D', circleName: 'Test family', used: false, organizer: true, createdBy: 'mB', createdAt: 1 }));
  await assertFails(updateDoc(doc(db, C), { name: 'Renamed family' }));
  // someone who isn't that household's organizer can't run it
  await assertFails(updateDoc(doc(as('uC'), `${C}/households/h2`), { name: 'C renames B' }));
  await assertFails(setDoc(doc(as('uC'), `${C}/members/mZ`), { name: 'Z', householdId: 'h2', order: 5, photo: null, uid: null, claimed: false, managedBy: [], createdAt: 1 }));
});
test('app: parent adds, edits, invites and removes a child profile', async () => {
  const db = as('uA');
  await env.withSecurityRulesDisabled((ctx) => updateDoc(doc(ctx.firestore(), `${C}/access/uA`), { role: 'member' }));
  await assertSucceeds(setDoc(doc(db, `${C}/members/mK2`), { name: 'Kid2', householdId: 'h1', order: 6, photo: null, uid: null, claimed: false, managedBy: ['mA'], createdAt: 1 }));
  await assertSucceeds(updateDoc(doc(db, `${C}/members/mK2`), { name: 'Kiddo', photo: 'https://x/k.jpg' }));
  await assertSucceeds(addDoc(collection(db, `${C}/events`), { type: 'birthday', title: "Kid2's birthday", date: '2020-05-05', endDate: null, recurring: true, memberIds: ['mK2'], note: '', shared: true, createdBy: 'mA', createdAt: 1 }));
  await assertSucceeds(setDoc(doc(db, `${C}/invites/kidinv`), { memberId: 'mK2', memberName: 'Kiddo', circleName: 'Test family', used: false, createdBy: 'mA', createdAt: 1 }));
  await assertSucceeds(deleteDoc(doc(db, `${C}/members/mK2`)));
});
test('app: organizer manages households, people, roles and removals', async () => {
  const db = as('uA');
  await assertSucceeds(addDoc(collection(db, `${C}/households`), { name: 'New house', order: 3 }));
  await assertSucceeds(updateDoc(doc(db, `${C}/households/h2`), { name: 'B home', order: 0, color: 'sage' }));
  await assertSucceeds(setDoc(doc(db, `${C}/members/mE`), { name: 'E', householdId: 'h3', order: 5, photo: null, uid: null, claimed: false, managedBy: [], createdAt: 1 }));
  await assertSucceeds(updateDoc(doc(db, `${C}/members/mB`), { name: 'Bee', householdId: 'h3' }));
  await assertSucceeds(updateDoc(doc(db, `${C}/members/mB`), { photo: 'https://x/b.jpg' }));
  await assertSucceeds(updateDoc(doc(db, `${C}/access/uB`), { role: 'admin' }));
  await assertSucceeds(setDoc(doc(db, `${C}/invites/ok1`), { memberId: 'mE', memberName: 'E', circleName: 'Test family', used: false, createdBy: 'mA', createdAt: 1 }));
  await assertSucceeds(getDocs(collection(db, `${C}/access`)));
  await assertSucceeds(updateDoc(doc(db, C), { name: 'Renamed' }));
  await assertSucceeds(deleteDoc(doc(db, `${C}/access/uC`)));
  await assertSucceeds(deleteDoc(doc(db, `${C}/members/mC`)));
  await assertSucceeds(deleteDoc(doc(db, `${C}/households/h3`)));
});
test('app: events: add, edit, delete my own', async () => {
  const db = as('uC');
  const r = await assertSucceeds(addDoc(collection(db, `${C}/events`), { type: 'trip', title: 'Trip', date: '2026-12-01', endDate: '2026-12-05', recurring: false, memberIds: [], note: '', shared: true, createdBy: 'mC', createdAt: 1 }));
  await assertSucceeds(updateDoc(r, { type: 'trip', title: 'Trip 2', date: '2026-12-01', endDate: null, recurring: false, memberIds: ['mC'], note: 'x', shared: true }));
  await assertSucceeds(deleteDoc(r));
  await assertSucceeds(updateDoc(doc(as('uA'), `${C}/events/e1`), { title: 'A bday', date: '2000-01-02' }));
});
test('app: album: share, others add photos, owner edits and deletes', async () => {
  const db = as('uC');
  const r = await assertSucceeds(addDoc(collection(db, `${C}/album`), { title: 'Trip', caption: '', by: 'mC', at: 1, media: [{ url: 'https://x/2', type: 'image/jpeg', name: '2.jpg', size: 2 }] }));
  await assertSucceeds(updateDoc(doc(as('uB'), `${C}/album/${r.id}`), { media: [{ url: 'https://x/2', type: 'image/jpeg', name: '2.jpg', size: 2 }, { url: 'https://x/3', type: 'video/mp4', name: '3.mp4', size: 3 }] }));
  await assertSucceeds(updateDoc(r, { title: 'Trip!', caption: 'fun' }));
  await assertSucceeds(deleteDoc(r));
  await assertSucceeds(updateDoc(doc(as('uA'), `${C}/album/p1`), { title: 'Admin edit', caption: '' }));
});
test('app: album: one album in two of my circles, as the right person in each', async () => {
  const X = 'circles/two';
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, X), { name: 'Other family', createdBy: 'uZ', createdAt: 1 });
    await setDoc(doc(db, `${X}/access/uC`), { memberId: 'zC', role: 'member' });
  });
  const db = as('uC'), rec = (by) => ({ title: 'Trip', caption: '', by, at: 1, createdAt: 1, date: '2026-01-01', media: [], shared: 2 });
  await assertSucceeds(setDoc(doc(db, `${C}/album/same1`), rec('mC')));
  await assertFails(setDoc(doc(db, `${X}/album/same1`), rec('mC'))); // that's their id in the other circle
  await assertSucceeds(setDoc(doc(db, `${X}/album/same1`), rec('zC')));
  await assertFails(setDoc(doc(as('uB'), `${X}/album/same2`), rec('mB'))); // not in that circle
  await assertFails(getDoc(doc(as('uB'), `${X}/album/same1`)));
  await assertSucceeds(updateDoc(doc(db, `${X}/album/same1`), { title: 'Trip!', shared: 3 }));
  await assertFails(updateDoc(doc(as('uB'), `${C}/album/same1`), { shared: 1 }));
});
test('app: journal, goals and personal settings stay private to me', async () => {
  const db = as('uB');
  await assertSucceeds(setDoc(doc(db, 'journals/uB'), { defaultTemplate: 'daily' }, { merge: true }));
  await assertSucceeds(setDoc(doc(db, 'journals/uB/entries/2026-11-17'), { date: '2026-11-17', sections: [], saved: true }));
  await assertSucceeds(addDoc(collection(db, 'journals/uB/goals'), { title: 'Read', freq: 'daily', done: {}, archived: false, createdAt: 1 }));
  await assertSucceeds(getDocs(collection(db, 'journals/uB/entries')));
  await assertSucceeds(setDoc(doc(db, 'users/uB'), { prefs: { checkinDays: 14 } }, { merge: true }));
  await assertFails(getDoc(doc(as('uA'), 'journals/uB/entries/2026-11-17')));
  await assertFails(getDoc(doc(as('uA'), 'users/uB')));
});
test('app: storage: members upload and view originals; organizer can delete', async () => {
  await assertSucceeds(uploadBytes(ref(st('uC'), 'circles/c1/media/abc_photo.jpg'), new Uint8Array([1]), { contentType: 'image/jpeg' }));
  await assertSucceeds(getBytes(ref(st('uB'), 'circles/c1/media/existing.jpg')));
  await assertSucceeds(deleteObject(ref(st('uA'), 'circles/c1/media/existing.jpg')));
});
test('app: a member uploads a photo marked as theirs and can delete it again', async () => {
  await assertSucceeds(uploadBytes(ref(st('uC'), 'circles/c1/media/mine.jpg'), new Uint8Array([1]), { contentType: 'image/jpeg', customMetadata: { by: 'uC' } }));
  await assertSucceeds(deleteObject(ref(st('uC'), 'circles/c1/media/mine.jpg')));
});
test('app: a member can leave (delete their own access)', async () => {
  await assertSucceeds(deleteDoc(doc(as('uC'), `${C}/access/uC`)));
});

test('app: a household manager fixes a birthday in their household; others still can\'t', async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `${C}/households/h2`), { name: 'B house', order: 1, managers: ['mC'] });
    await setDoc(doc(db, `${C}/events/eD`), { type: 'birthday', title: "D's birthday", date: '2010-05-05', endDate: null, recurring: true, memberIds: ['mD'], note: '', shared: true, createdBy: 'mA', createdAt: 1 });
    await setDoc(doc(db, `${C}/events/eK`), { type: 'birthday', title: "Kid's birthday", date: '2015-05-05', endDate: null, recurring: true, memberIds: ['mK'], note: '', shared: true, createdBy: 'mB', createdAt: 1 });
    await setDoc(doc(db, `${C}/events/eT`), { type: 'trip', title: 'Trip', date: '2027-05-05', endDate: null, recurring: false, memberIds: ['mD', 'mA'], note: '', shared: true, createdBy: 'mA', createdAt: 1 });
  });
  await assertSucceeds(updateDoc(doc(as('uC'), `${C}/events/eD`), { date: '2010-05-06' }));   // manager of h2
  await assertFails(updateDoc(doc(as('uB'), `${C}/events/e1`), { date: '2000-01-03' }));     // not theirs
  await assertFails(updateDoc(doc(as('uC'), `${C}/events/eT`), { date: '2027-05-06' }));     // two-person date
  await assertSucceeds(updateDoc(doc(as('uA'), `${C}/events/eK`), { date: '2015-05-06' }));   // parent (also owner)
  await assertFails(deleteDoc(doc(as('uB'), `${C}/events/e1`)));                            // someone else's birthday
  await assertSucceeds(deleteDoc(doc(as('uC'), `${C}/events/eD`)));
});

// ───────── who gets which messages ─────────
const sendTo = (uid, mid, chatId) => { // what the app's Send does: the message and the chat's preview, together
  const db = as(uid), b = writeBatch(db);
  b.set(doc(db, `${C}/chats/${chatId}/messages/x1`), { by: mid, text: 'hi', media: [], at: 9 });
  b.update(doc(db, `${C}/chats/${chatId}`), { lastText: 'hi', lastAt: 9, lastBy: mid, [`sent.${mid}`]: 9, [`reads.${mid}`]: 9 });
  return b.commit();
};
const canRead = async (uid, chatId) => (await getDocs(collection(as(uid), `${C}/chats/${chatId}/messages`)).catch(() => ({ size: 0 }))).size === 1;
const listed = async (uid, mid) => (await getDocs(query(collection(as(uid), `${C}/chats`), where('memberIds', 'array-contains', mid)))).docs.map((d) => d.id);
const { strict: eq } = await import('node:assert');

test('delivery: "Message everyone" reaches every person in the circle, and nobody outside it', async () => {
  await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'circles/c2/access/uX'), { memberId: 'mX', role: 'admin' }));
  await assertSucceeds(sendTo('uB', 'mB', 'everyone'));
  for (const u of ['uA', 'uB', 'uC']) { eq.equal(await canRead(u, 'everyone'), true, u); eq.equal((await getDoc(doc(as(u), `${C}/chats/everyone`))).data().lastText, 'hi'); }
  for (const u of ['uX', 'uNobody']) eq.equal(await canRead(u, 'everyone'), false, u);
});
test('delivery: a one-person message reaches only those two', async () => {
  await assertSucceeds(setDoc(doc(as('uA'), `${C}/chats/p_mA_mB`), { kind: 'direct', name: '', memberIds: ['mA', 'mB'], householdId: null, ...chatBase }));
  await assertSucceeds(sendTo('uA', 'mA', 'p_mA_mB'));
  eq.equal(await canRead('uA', 'p_mA_mB'), true); eq.equal(await canRead('uB', 'p_mA_mB'), true);
  eq.equal(await canRead('uC', 'p_mA_mB'), false);
  eq.ok((await listed('uB', 'mB')).includes('p_mA_mB')); eq.ok(!(await listed('uC', 'mC')).includes('p_mA_mB'));
  await assertFails(sendTo('uC', 'mC', 'p_mA_mB'));
});
test('delivery: a group message reaches only the group, not even a circle owner who is not in it', async () => {
  await assertSucceeds(setDoc(doc(as('uB'), `${C}/chats/p_mB_mC_mD`), { kind: 'group', name: 'Cousins', memberIds: ['mB', 'mC', 'mD'], householdId: null, ...chatBase }));
  await assertSucceeds(sendTo('uB', 'mB', 'p_mB_mC_mD'));
  eq.equal(await canRead('uB', 'p_mB_mC_mD'), true); eq.equal(await canRead('uC', 'p_mB_mC_mD'), true);
  eq.equal(await canRead('uA', 'p_mB_mC_mD'), false); // uA is the circle owner
  await assertFails(updateDoc(doc(as('uB'), `${C}/chats/p_mB_mC_mD`), { memberIds: ['mA', 'mB', 'mC', 'mD'] }));
});

test('app: year video songs: anyone adds one, everyone sees it, only the adder or an organizer removes it', async () => {
  const song = { title: 'Our song', url: 'https://x/s.mp3', path: 'circles/c1/media/s1_song.mp3', by: 'mB', at: 1, type: 'audio/mpeg', size: 9 };
  await assertSucceeds(setDoc(doc(as('uB'), `${C}/songs/s1`), song));
  await assertFails(setDoc(doc(as('uB'), `${C}/songs/s2`), { ...song, by: 'mC' })); // pretending to be someone else
  await assertFails(setDoc(doc(as('uB'), `${C}/songs/s3`), { ...song, path: 'circles/other/media/x.mp3' })); // a file from another family
  await assertFails(setDoc(doc(as('uB'), `${C}/songs/s"><b>`), song)); // a bad id
  await assertFails(setDoc(doc(as('uX'), `${C}/songs/s4`), { ...song, by: 'mX' })); // not in the family
  eq.equal((await assertSucceeds(getDoc(doc(as('uC'), `${C}/songs/s1`)))).exists(), true);
  await assertFails(getDoc(doc(as('uX'), `${C}/songs/s1`)));
  await assertFails(updateDoc(doc(as('uB'), `${C}/songs/s1`), { title: 'x' }));
  await assertFails(deleteDoc(doc(as('uC'), `${C}/songs/s1`)));
  await assertSucceeds(deleteDoc(doc(as('uB'), `${C}/songs/s1`)));
  await assertSucceeds(setDoc(doc(as('uC'), `${C}/songs/s5`), { ...song, by: 'mC' }));
  await assertSucceeds(deleteDoc(doc(as('uA'), `${C}/songs/s5`))); // an organizer
});

test('app: videos upload like photos (a member, as themselves; never as someone else or from outside the family)', async () => {
  const clip = new Uint8Array(3 * 1024 * 1024); // a 3 MB "video"
  await assertSucceeds(uploadBytes(ref(st('uB'), 'circles/c1/media/v1_IMG_0001.MOV'), clip, { contentType: 'video/quicktime', customMetadata: { by: 'uB' } }));
  await assertSucceeds(getBytes(ref(st('uC'), 'circles/c1/media/v1_IMG_0001.MOV')));
  await assertFails(uploadBytes(ref(st('uC'), 'circles/c1/media/v2.mp4'), clip, { contentType: 'video/mp4', customMetadata: { by: 'uB' } }));
  await assertFails(uploadBytes(ref(st('uX'), 'circles/c1/media/v3.mp4'), clip, { contentType: 'video/mp4', customMetadata: { by: 'uX' } }));
  await assertSucceeds(deleteObject(ref(st('uB'), 'circles/c1/media/v1_IMG_0001.MOV')));
});
