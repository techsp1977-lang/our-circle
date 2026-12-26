// Daily Study (study.spencerproctor.com) → this person's journal.
// On iPhone the two Home Screen apps can't see each other's sign-in, so Daily Study leaves each impression in a
// mailbox on its own server, encrypted, and this app collects it. Both apps hold the same code, sent here once.
// The server knows a box only by a fingerprint of the code, so it can't read what's inside.
// Each copy of Daily Study (Home Screen app, Safari, a computer) has its own code, so this keeps a list of them:
// connecting one more never disconnects another. Kept in journals/{uid}.study, encrypted with the journal key
// when the journal is locked. Older versions kept one code ({ code } or sealed { code }); those still read.
import * as S from './store.js';
import * as J from './jkey.js';

const API = 'https://study.spencerproctor.com/api/journal/';
const enc = new TextEncoder();
const sha = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const cleanCode = (c) => (String(c || '').match(/ds_[\w-]{32}/) || [''])[0];
const boxOf = async (code) => [...await sha('box:' + code)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function call(action, code, data = {}) {
  const r = await fetch(API + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ box: await boxOf(code), ...data }), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw Object.assign(new Error('Daily Study ' + r.status), { status: r.status });
  return r.json();
}

// Waiting impressions, oldest first: [{ id, date, text, prev }]. One that can't be opened is left where it is.
export async function waiting(code) {
  const { notes } = await call('fetch', code);
  const key = await crypto.subtle.importKey('raw', await sha('key:' + code), 'AES-GCM', false, ['decrypt']);
  const out = [];
  for (const n of notes) {
    try {
      const v = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(n.iv) }, key, unb64(n.ct))));
      if (/^\d{4}-\d{2}-\d{2}$/.test(v.date) && typeof v.text === 'string' && v.text.trim()) out.push({ id: n.id, date: v.date, text: v.text.trim().slice(0, 5000), prev: String(v.prev || '').trim(), at: v.at || 0 });
    } catch (e) { console.warn('Could not open an impression from Daily Study', e); }
  }
  return out.sort((a, b) => a.at - b.at);
}
export const received = (code, ids) => call('ack', code, { ids });
export const stopped = (code) => call('disconnect', code);
export const hello = (code) => call('hello', code); // tells Daily Study it's connected

const PATH = (uid) => `journals/${uid}/study`;
// localStorage key for a code from Daily Study's "Connect Our Circle" link, kept until the person says yes.
export const PENDING = 'oc-study';
// Saves the list ([] = disconnected) and returns what was written, to keep in settings.study.
export async function saveCodes(uid, key, codes) {
  codes = [...new Set(codes.filter(Boolean))].slice(-10);
  const study = codes.length ? (key ? { code: null, codes: null, enc: await J.seal(key, PATH(uid), { codes }) } : { code: null, codes, enc: null }) : null;
  await S.set(`journals/${uid}`, { study }, true);
  return study;
}
// The connected codes ([] when not connected). Codes saved before the journal was locked get encrypted now.
export async function savedCodes(uid, key, settings) {
  const s = settings?.study;
  if (!s) return [];
  const plain = s.codes?.length ? s.codes : s.code ? [s.code] : [];
  if (plain.length) { if (key) settings.study = await saveCodes(uid, key, plain); return plain; }
  if (!s.enc || !key) return [];
  try { const v = await J.open(key, PATH(uid), s.enc); return v.codes || (v.code ? [v.code] : []); } catch (e) { return []; }
}
// Adds one copy of Daily Study. False when it was already connected.
export async function addCode(uid, key, settings, code) {
  const codes = await savedCodes(uid, key, settings);
  if (codes.includes(code)) return false;
  settings.study = await saveCodes(uid, key, [...codes, code]);
  return true;
}
