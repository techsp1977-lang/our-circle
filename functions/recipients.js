// Who a chat message goes to, and whether each of them wants a notification. No database here, so it can be tested
// on its own (tests/recipients.test.mjs).
import { createHash } from 'node:crypto';

// The whole-family chat: every member but the sender. Any other chat: exactly the people in it, but the sender.
export function chatRecipients(chat, members, by) {
  const ids = chat?.kind === 'everyone' ? Object.keys(members) : [...new Set(chat?.memberIds || [])];
  return ids.filter((id) => id !== by && members[id]);
}

// kind: 'chat', 'albums', 'events', 'birthdays'. Mutes are per family circle (cid_chatId); older ones had only the chat id.
export function wants(u, kind, cid = '', chatId = '') {
  const prefs = u?.prefs || {}, n = prefs.notify || {}, muted = prefs.muted || {};
  if (kind === 'chat') return !(muted[`${cid}_${chatId}`] ?? muted[chatId]);
  if (kind === 'events') return n.events === true; // off unless turned on
  return n[kind] !== false; // albums, birthdays: on unless turned off
}

// Push services replace an undelivered notification with a newer one of the same topic (32 characters at most),
// so each chat in each family needs its own.
export const topicFor = (tag) => (tag ? createHash('sha256').update(tag).digest('base64url').slice(0, 32) : undefined);
