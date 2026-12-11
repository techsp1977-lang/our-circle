// Who gets a phone notification for a chat message. Run: node --test recipients.test.mjs (nothing to install).
import { test } from 'node:test';
import { strict as eq } from 'node:assert';
import { chatRecipients, wants, topicFor } from '../functions/recipients.js';

const members = { a: {}, b: {}, c: {}, d: {} };
test('everyone: all members but the sender, including ones added later', () => {
  eq.deepEqual(chatRecipients({ kind: 'everyone', memberIds: [] }, members, 'a'), ['b', 'c', 'd']);
  eq.deepEqual(chatRecipients({ kind: 'everyone', memberIds: [] }, { ...members, e: {} }, 'a'), ['b', 'c', 'd', 'e']);
});
test('one person: only them', () => eq.deepEqual(chatRecipients({ kind: 'direct', memberIds: ['a', 'b'] }, members, 'a'), ['b']));
test('group and household: only the people in it, never someone who left', () => {
  eq.deepEqual(chatRecipients({ kind: 'group', memberIds: ['a', 'b', 'c', 'gone'] }, members, 'b'), ['a', 'c']);
  eq.deepEqual(chatRecipients({ kind: 'household', memberIds: ['c', 'd'] }, members, 'd'), ['c']);
});
test('muting Everyone in one family does not mute it in another', () => {
  const u = { prefs: { muted: { f1_everyone: true } } };
  eq.equal(wants(u, 'chat', 'f1', 'everyone'), false);
  eq.equal(wants(u, 'chat', 'f2', 'everyone'), true);
});
test('older mutes still count until turned back on', () => {
  eq.equal(wants({ prefs: { muted: { p_a_b: true } } }, 'chat', 'f1', 'p_a_b'), false);
  eq.equal(wants({ prefs: { muted: { everyone: true, f1_everyone: false } } }, 'chat', 'f1', 'everyone'), true);
});
test('having the chat open on another device no longer silences the phone', () => eq.equal(wants({ viewing: { chatId: 'everyone', at: Date.now() } }, 'chat', 'f1', 'everyone'), true));
test('topics: different for long, similar chat ids, and 32 characters at most', () => {
  const x = 'chat-f1-p_' + 'm'.repeat(40);
  eq.notEqual(topicFor(x + '1'), topicFor(x + '2')); eq.ok(topicFor(x).length <= 32);
});
