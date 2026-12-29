// Chats list and a single conversation.
import * as S from './store.js';
import { esc, icon, face, toast, fmtSize, listJoin, names, safeUrl, mediaKind, hhColor, hhInk, hhEdge, sheet, why, confirmBox } from './ui.js';
import { ago } from './dates.js';
import { pausedText } from './plans.js';
import { pushCard, pushCardClick, clearNotice } from './push.js';
import { viewer } from './album.js';

// Reactions on a message: one per person (tap another to change it, the same one again to remove it).
// The security rules accept only these, so keep the two lists the same.
export const REACTIONS = ['❤️', '👍', '😂', '😮', '😢', '🙏'];

// Links in a message open in a new tab. Works on already-escaped text, so nothing else can sneak in.
export function linkify(escaped) {
  return escaped.replace(/\b(https?:\/\/[^\s<]+|www\.[^\s<]+\.[^\s<]+)/gi, (m) => {
    const tail = (m.match(/[.,!?;:)\]]+$/) || [''])[0], link = tail ? m.slice(0, -tail.length) : m;
    const href = /^https?:/i.test(link) ? link : 'https://' + link;
    return `<a href="${href}" target="_blank" rel="noopener noreferrer">${link}</a>${tail}`;
  });
}
// "Today 3:44 PM", "Yesterday 9:10 AM", "Mon 7:02 PM" (this week), else "Nov 28, 7:02 PM".
const clock = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
export function when(at) {
  const d = new Date(at), now = new Date(), t = clock.format(d);
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(now) - day(d)) / 864e5);
  if (days === 0) return 'Today ' + t;
  if (days === 1) return 'Yesterday ' + t;
  if (days > 1 && days < 7) return d.toLocaleDateString([], { weekday: 'short' }) + ' ' + t;
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) }) + ', ' + t;
}
// Muting is per family: every circle has an "everyone" chat. (Mutes saved before that had no family on them.)
const muteKey = (app, id) => `${app.state.cid}_${id}`;
const isMuted = (app, id) => { const m = app.state.prefs?.muted || {}; return !!(m[muteKey(app, id)] ?? m[id]); };

export function chatTitle(app, c) {
  if (c.kind === 'everyone') return 'Everyone';
  const others = (c.memberIds || []).filter((id) => id !== app.state.me).map((id) => app.member(id)?.name).filter(Boolean);
  if (c.kind === 'direct') return others[0] || 'Chat';
  // "Message household" is that household plus whoever started it: people in the household see that person's name.
  if (c.kind === 'household' && c.householdId && app.myMember()?.householdId === c.householdId) {
    const guests = (c.memberIds || []).map((id) => app.member(id)).filter((m) => m && m.householdId !== c.householdId).map((m) => m.name);
    if (guests.length) return `${listJoin(guests)} & ${c.name || 'us'}`;
  }
  return c.name || listJoin(others);
}

// Start a chat: pick one person for a private chat, or several for a group (a name is asked for only then).
async function newChat(app, picked = [], groupName = '') {
  const st = app.state;
  const people = Object.values(st.members).filter((m) => m.id !== st.me).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const r = await sheet({ title: 'New message', intro: 'Only the people you check will see it. To reach the whole family, use the Everyone chat.', submit: 'Start chat', fields: [
    { name: 'ids', label: 'Who do you want to message?', type: 'checks', value: picked, options: people.map((m) => ({ value: m.id, label: m.name + (m.uid ? '' : " (hasn't joined yet)") })) },
    { name: 'name', label: 'Group name (optional)', placeholder: 'Siblings', value: groupName, hidden: picked.length < 2 },
  ], onOpen: (form) => {
    // The group name only shows once two or more people are picked (and never pops the keyboard over the list).
    const nameField = form.elements.name.closest('.field');
    form.addEventListener('change', () => { nameField.style.display = form.querySelectorAll('input[name="ids"]:checked').length > 1 ? '' : 'none'; });
  } });
  if (!r || !r.ids.length) return;
  try { app.go('#/chat/' + encodeURIComponent(await app.chatFor(r.ids, r.ids.length > 1 ? { name: r.name || listJoin(r.ids.map((id) => app.member(id)?.name).filter(Boolean)), kind: 'group' } : {}))); }
  catch (er) { toast(why("That chat couldn't be started.", er), 8000); }
}

export function mount(root, app, key, args) {
  return key === 'chat' && args[0] ? conversation(root, app, args[0], args[1] || '') : list(root, app);
}

// ───────── pinned messages ─────────
// Anyone can pin a message (a link, a song, an address, photos) to find it again easily. Pins are your own: they're
// kept with your account (users/{uid}.pins), so they're on all your phones and nobody else sees them. Each pin keeps a
// copy of the message, so it's still there after the chat moves on.
const MAX_PINS = 300;
const pinsHere = (app, chatId = null) => (app.state.pins || []).filter((p) => p.cid === app.state.cid && (!chatId || p.chat === chatId));
const isPinned = (app, chatId, mid) => (app.state.pins || []).some((p) => p.cid === app.state.cid && p.chat === chatId && p.mid === mid);
async function savePins(app, pins) {
  app.state.pins = pins; app.emit();
  await S.set(`users/${app.state.uid}`, { pins }, true);
}
async function togglePin(app, chatId, m) {
  const st = app.state, all = st.pins || [];
  try {
    if (isPinned(app, chatId, m.id)) {
      await savePins(app, all.filter((p) => !(p.cid === st.cid && p.chat === chatId && p.mid === m.id)));
      toast('Unpinned.');
      return;
    }
    const pin = { cid: st.cid, chat: chatId, mid: m.id, by: m.by || '', at: m.at || Date.now(), pinnedAt: Date.now(), text: String(m.text || '').slice(0, 2000),
      media: (m.media || []).slice(0, 6).map((f) => ({ url: f.url || '', display: f.display || '', thumb: f.thumb || '', name: f.name || '', type: f.type || '', size: f.size || 0 })) };
    await savePins(app, [pin, ...all].slice(0, MAX_PINS));
    toast('Pinned. Find it under Pinned at the top of this chat, or in Chats.', 4500);
  } catch (e) { toast(why("That pin didn't save.", e), 6000); }
}
// The pinned list: every pin in this circle (or one chat), newest first, each with its links and photos and a way back
// to the message.
function showPins(app, chatId = null) {
  const st = app.state;
  const draw = () => {
    const list = pinsHere(app, chatId).sort((a, b) => (b.pinnedAt || 0) - (a.pinnedAt || 0));
    if (!list.length) return `<p class="muted">Nothing pinned${chatId ? ' in this chat' : ''} yet. Press and hold a message, then tap ${icon('pin', 14)} to pin it.</p>`;
    return `<div class="pin-list">${list.map((p) => {
      const c = st.chats[p.chat], who = p.by === st.me ? 'You' : app.member(p.by)?.name || 'Someone';
      const pics = (p.media || []).filter((f) => mediaKind(f) === 'image'), others = (p.media || []).filter((f) => mediaKind(f) !== 'image');
      return `<div class="card pin-item">
        <div class="pin-meta"><b>${esc(who)}</b>${!chatId && c ? ` · ${esc(chatTitle(app, c))}` : ''} · ${esc(when(p.at))}</div>
        ${p.text ? `<p class="pin-text">${linkify(esc(p.text))}</p>` : ''}
        ${pics.length ? `<div class="pin-pics">${pics.map((f) => `<a href="${esc(safeUrl(f.display || f.url))}" target="_blank" rel="noopener"><img src="${esc(safeUrl(f.thumb || f.display || f.url))}" alt="${esc(f.name)}" loading="lazy"></a>`).join('')}</div>` : ''}
        ${others.map((f) => `<a class="pin-file" href="${esc(safeUrl(f.url))}" target="_blank" rel="noopener">${icon(mediaKind(f) === 'video' ? 'video' : 'download', 15)} ${esc(f.name || 'File')}</a>`).join('')}
        <div class="pin-acts"><a class="btn sm ghost" href="#/chat/${encodeURIComponent(p.chat)}/${encodeURIComponent(p.mid)}" data-goto>Show in chat</a>
          <button type="button" class="btn sm ghost" data-unpin="${esc(p.chat)}|${esc(p.mid)}">${icon('pin', 14)} Unpin</button></div>
      </div>`; }).join('')}</div>`;
  };
  return sheet({ title: chatId ? 'Pinned in this chat' : 'Pinned', submit: 'Done', fields: [], body: `<div class="pins-body">${draw()}</div>`,
    onOpen: (form) => {
      form.addEventListener('click', async (e) => {
        if (e.target.closest('[data-goto]')) { form.closest('.sheet-wrap')?.remove(); return; }
        const u = e.target.closest('[data-unpin]');
        if (!u) return;
        e.preventDefault();
        const [chat, mid] = u.dataset.unpin.split('|');
        try { await savePins(app, (st.pins || []).filter((p) => !(p.cid === st.cid && p.chat === chat && p.mid === mid))); form.querySelector('.pins-body').innerHTML = draw(); toast('Unpinned.'); }
        catch (er) { toast(why("That didn't save.", er), 6000); }
      });
    } });
}

function list(root, app) {
  const st = app.state;
  let drawn = '';
  const render = () => {
    const rows = app.chatList();
    const unreadIds = rows.filter((c) => c.lastBy && c.lastBy !== st.me && (c.lastAt || 0) > (c.reads?.[st.me] || 0)).map((c) => c.id);
    const html = `
      <header class="top"><div><div class="eyebrow">${esc(st.circle?.name || '')}</div><h1 class="display">Chats</h1></div>
        <div class="top-btns">${unreadIds.length > 1 ? `<button class="btn sm ghost" data-act="read-all">${icon('check', 15)} Mark all read</button>` : ''}
        <button class="btn sm" data-act="new-chat">${icon('plus', 15)} New</button></div></header>
      ${pushCard()}
      ${(() => { const n = pinsHere(app).length; return n ? `<section class="block"><button type="button" class="card li pin-row" data-act="pins"><span class="sq soft">${icon('pin', 20)}</span><span class="li-main"><span class="li-title">Pinned</span><span class="li-sub">${n} saved message${n === 1 ? '' : 's'}: links, songs, photos and more</span></span>${icon('next', 18)}</button></section>` : ''; })()}
      ${app.otherUnread().map((o) => `<section class="block"><button class="card li other-circle" data-other="${esc(o.cid)}"><span class="sq soft">${icon('family', 20)}</span><span class="li-main"><span class="li-title">New messages in ${esc(o.name)}</span><span class="li-sub">Tap to go to that family circle</span></span><i class="unread" aria-hidden="true"></i></button></section>`).join('')}
      <section class="block"><div class="card list">
        ${rows.map((c) => {
          const unread = c.lastBy && c.lastBy !== st.me && (c.lastAt || 0) > (c.reads?.[st.me] || 0);
          const others = (c.memberIds || []).filter((id) => id !== st.me);
          const lead = c.kind === 'everyone' ? `<span class="face sq-ic">${icon('users', 20)}</span>` : face(app.member(others[0]) || { name: chatTitle(app, c) });
          const who = c.lastBy ? (c.lastBy === st.me ? 'You: ' : (app.member(c.lastBy)?.name || '') + ': ') : '';
          return `<a class="li chat-row" href="#/chat/${encodeURIComponent(c.id)}">
            ${lead}
            <span class="li-main"><span class="li-title">${names(chatTitle(app, c))}${c.kind === 'household' || c.kind === 'group' ? `<small class="muted"> · ${(c.memberIds || []).length} people</small>` : ''}</span>
            <span class="li-sub ${unread ? 'strong' : ''}">${c.lastText ? esc(who + c.lastText) : 'No messages yet'}</span></span>
            <span class="li-when">${isMuted(app, c.id) ? `<span class="muted-ic" aria-label="Muted">${icon('belloff', 14)}</span>` : ''}${c.lastText ? ago(c.lastAt) : ''}${unread ? '<i class="unread" aria-label="unread"></i>' : ''}</span>
          </a>`;
        }).join('')}
      </div></section>
      <p class="hint center">Tap New to message one person or start a group. You can also tap a circle on the Family tab. To keep a message handy, press and hold it, then tap ${icon('pin', 13)} Pin.</p>`;
    if (html === drawn) return;
    drawn = html;
    root.innerHTML = html;
  };
  const onClick = async (e) => {
    if (e.target.closest('[data-act="new-chat"]')) {
      await newChat(app);
      return;
    }
    if (e.target.closest('[data-act="pins"]')) { showPins(app); return; }
    if (e.target.closest('[data-act="read-all"]')) {
      // Clears every unread dot (and the number on the Home Screen icon) in one tap.
      const ids = app.chatList().filter((c) => c.lastBy && c.lastBy !== st.me && (c.lastAt || 0) > (c.reads?.[st.me] || 0)).map((c) => c.id);
      const upTo = Object.fromEntries(ids.map((id) => [id, st.chats[id].lastAt]));
      ids.forEach((id) => { st.chats[id].reads = { ...(st.chats[id].reads || {}), [st.me]: upTo[id] }; });
      render(); app.emit();
      await Promise.all(ids.map((id) => S.update(app.path('chats/' + id), { ['reads.' + st.me]: upTo[id] }).catch(() => {})));
      toast(`${ids.length} chats marked read.`);
      return;
    }
    const other = e.target.closest('[data-other]');
    if (other) { const o = st.others[other.dataset.other]; app.switchCircle(other.dataset.other, o?.name || '', '#/chats'); return; }
    pushCardClick(e, st.uid, render, toast);
  };
  root.addEventListener('click', onClick);
  const off = app.on(render);
  render();
  return { destroy: () => { off(); root.removeEventListener('click', onClick); } };
}

function conversation(root, app, chatId, jumpTo = '') {
  const st = app.state;
  let msgs = [];
  let files = [];
  let lastMarked = 0;

  root.innerHTML = `
    <div class="convo">
      <header class="convo-head">
        <a class="icon-btn" href="#/family" data-home aria-label="Back to Our Family">${icon('back')}</a>
        <div class="convo-title"><b id="ct"></b><small id="cs"></small></div>
        <button type="button" class="icon-btn pin-btn" id="pins" hidden></button>
        <button type="button" class="icon-btn" id="mute"></button>
      </header>
      <div class="chat-note" id="note" hidden></div>
      <div class="msgs" id="msgs" aria-live="polite"></div>
      <div class="pending" id="pending" hidden></div>
      <form class="composer" id="composer">
        <label class="icon-btn" for="att" aria-label="Add photos or videos">${icon('image')}</label>
        <input id="att" type="file" accept="image/*,video/*" multiple hidden>
        <label for="msg" class="sr">Message</label>
        <textarea id="msg" rows="1" placeholder="Message"></textarea>
        <button class="icon-btn send" type="submit" aria-label="Send">${icon('send')}</button>
      </form>
    </div>`;
  const box = root.querySelector('#msgs');
  const ta = root.querySelector('#msg');
  const pending = root.querySelector('#pending');
  try { const k = `oc-draft-${st.cid}-${chatId}`, d = sessionStorage.getItem(k); if (d) { ta.value = d; sessionStorage.removeItem(k); } } catch (e) {}
  clearNotice(`chat-${st.cid}-${chatId}`);

  const head = () => {
    const c = st.chats[chatId];
    if (!c) { root.querySelector('#ct').textContent = 'Chat'; return; }
    root.querySelector('#ct').textContent = chatTitle(app, c);
    // A household or one-on-one chat wears that household's shade of the circle color; the family-wide chat keeps the main color.
    const hids = [...new Set((c.memberIds || []).filter((id) => id !== st.me).map((id) => app.member(id)?.householdId).filter(Boolean))];
    const hh = c.kind === 'everyone' ? null : app.household(c.householdId) || (hids.length === 1 ? app.household(hids[0]) : null);
    const convo = root.querySelector('.convo');
    if (hh) { convo.style.setProperty('--chat', hhColor(hh)); convo.style.setProperty('--chat-ink', hhInk(hh)); convo.style.setProperty('--chat-edge', hhEdge(hh)); } else { convo.style.removeProperty('--chat'); convo.style.removeProperty('--chat-ink'); convo.style.removeProperty('--chat-edge'); }
    const everybody = Object.values(st.members);
    const names = c.kind === 'everyone' ? `All ${everybody.length} people in ${st.circle?.name || 'this circle'}` : listJoin((c.memberIds || []).map((id) => (id === st.me ? 'You' : app.member(id)?.name)).filter(Boolean));
    root.querySelector('#cs').textContent = names;
    const pb = root.querySelector('#pins'), np = pinsHere(app, chatId).length;
    pb.hidden = !np; pb.innerHTML = `${icon('pin', 18)}<b>${np}</b>`; pb.setAttribute('aria-label', `Pinned in this chat: ${np}`);
    const mb = root.querySelector('#mute'), m = isMuted(app, chatId);
    mb.innerHTML = icon(m ? 'belloff' : 'bell', 20);
    mb.setAttribute('aria-label', m ? 'Muted. Tap to get notifications for this chat again' : 'Mute notifications for this chat');
    mb.classList.toggle('on', m);
    // Say who gets the message, right where it's typed, and what could keep someone from seeing it.
    const title = chatTitle(app, c);
    ta.placeholder = c.kind === 'everyone' ? "Message everyone" : `Message ${title}`;
    const notes = [];
    if (m) notes.push(`<span>${icon('belloff', 14)} Notifications from this chat are off for you.</span> <button type="button" class="linkish" data-note="unmute">Turn on</button>`);
    if (c.kind !== 'everyone' && everybody.length) {
      const ids = (c.memberIds || []).filter((id) => id !== st.me);
      const waiting = ids.map((id) => app.member(id)).filter((x) => x && !x.uid).map((x) => x.name);
      const gone = ids.filter((id) => !app.member(id)).length;
      const missing = c.kind === 'household' && c.householdId ? app.membersOf(c.householdId).filter((x) => !(c.memberIds || []).includes(x.id)).map((x) => x.name) : [];
      if (waiting.length) notes.push(`<span>${esc(listJoin(waiting))} ${waiting.length > 1 ? "haven't" : "hasn't"} joined yet, so ${waiting.length > 1 ? "they won't" : "won't"} see messages here until then.</span>`);
      if (missing.length) notes.push(`<span>${esc(listJoin(missing))} ${missing.length > 1 ? "aren't" : "isn't"} in this chat.</span> <button type="button" class="linkish" data-note="household">Start one with the whole household</button>`);
      else if (gone) notes.push(`<span>${gone > 1 ? `${gone} people` : 'Someone'} in this chat ${gone > 1 ? 'are' : 'is'} no longer in the circle. If they rejoined, they won't see this chat.</span> <button type="button" class="linkish" data-note="new">Start a new one</button>`);
    }
    const note = root.querySelector('#note'), html = notes.map((n) => `<p>${n}</p>`).join('');
    if (note.dataset.html !== html) { note.dataset.html = html; note.innerHTML = html; note.hidden = !html; }
  };
  root.querySelector('#note').addEventListener('click', async (e) => {
    const what = e.target.closest('[data-note]')?.dataset.note, c = st.chats[chatId];
    if (!what || !c) return;
    if (what === 'unmute') setMuted(false);
    if (what === 'new') newChat(app, (c.memberIds || []).filter((id) => id !== st.me && app.member(id)), c.kind === 'group' ? c.name : '');
    if (what === 'household') {
      try {
        // The household plus everyone already in this chat who's still in the circle.
        const ids = [...new Set([...app.membersOf(c.householdId).map((x) => x.id), ...(c.memberIds || []).filter((id) => app.member(id))])];
        app.go('#/chat/' + encodeURIComponent(await app.chatFor(ids, { name: c.name, kind: 'household', householdId: c.householdId })));
      } catch (er) { toast(why("That chat couldn't be started.", er), 8000); }
    }
  });
  const setMuted = async (m) => {
    const old = chatId === 'everyone' ? {} : { [chatId]: m };
    st.prefs = { ...(st.prefs || {}), muted: { ...(st.prefs?.muted || {}), ...old, [muteKey(app, chatId)]: m } }; head();
    try { await S.set('users/' + st.uid, { prefs: st.prefs }, true); toast(m ? 'Muted. No notifications from this chat on your phones.' : 'Notifications for this chat are back on.'); }
    catch (e) { toast(why("That setting didn't save.", e), 6000); }
  };
  // Muting asks first: the bell is easy to tap by mistake, and it stops this chat's notifications on every device.
  root.querySelector('#pins').addEventListener('click', () => showPins(app, chatId));
  root.querySelector('#mute').addEventListener('click', async () => {
    if (isMuted(app, chatId)) { setMuted(false); return; }
    if (await confirmBox('Turn off notifications for this chat?', "You'll still get the messages, but your phone won't tell you about new ones.", 'Turn off')) setMuted(true);
  });

  const media = (m) => (m.media || []).map((f, n) => {
    const kind = mediaKind(f), isImg = kind === 'image', isVid = kind === 'video';
    const url = safeUrl(f.url), view = safeUrl(f.display || f.url), small = safeUrl(f.thumb || f.display || f.url);
    return `<div class="media">
      ${isImg ? `<a href="${esc(view)}" target="_blank" rel="noopener" data-view="${n}"><img src="${esc(small)}" alt="${esc(f.name)}" draggable="false" loading="lazy" decoding="async"${f.w ? ` width="${+f.w}" height="${+f.h}"` : ''}></a>` : ''}
      ${isVid ? `<video src="${esc(url)}" controls playsinline preload="metadata"></video>` : ''}
      ${!isImg && !isVid ? `<span class="file">${esc(f.name)}</span>` : ''}
      <a class="dl" href="${esc(url)}" download="${esc(f.name)}" target="_blank" rel="noopener">${icon('download', 14)} Original · ${fmtSize(f.size)}</a>
    </div>`;
  }).join('');

  // The little reaction badge under a message: each reaction with its count. Tap it to see who.
  const reacts = (m) => {
    const all = Object.values(m.reactions || {}).filter((v) => REACTIONS.includes(v));
    if (!all.length) return '';
    const counts = REACTIONS.map((e) => [e, all.filter((v) => v === e).length]).filter(([, n]) => n);
    const label = counts.map(([e, n]) => `${e} ${n}`).join(', ');
    return `<button type="button" class="reacts ${m.reactions?.[st.me] ? 'has-mine' : ''}" data-reacts="${esc(m.id)}" aria-label="Reactions: ${esc(label)}. Tap to see who.">${counts.map(([e, n]) => `<span>${e}${n > 1 ? `<b>${n}</b>` : ''}</span>`).join('')}</button>`;
  };

  const renderMsgs = () => {
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 120;
    // Keep your place when older messages are added above (or anything changes) while you're reading back.
    const top = box.getBoundingClientRect().top;
    const anchor = nearBottom ? null : [...box.querySelectorAll('.msg')].find((x) => x.getBoundingClientRect().bottom > top) || null;
    const anchorId = anchor ? anchor.dataset.mid : null, anchorOff = anchor ? anchor.getBoundingClientRect().top - top : 0;
    let prev = null;
    box.innerHTML = msgs.length ? msgs.map((m) => {
      const mine = m.by === st.me;
      const who = app.member(m.by);
      const showWho = !mine && (prev?.by !== m.by || m.at - prev.at > 600000);
      const gap = !prev || m.at - prev.at > 3600000;
      prev = m;
      return `${gap ? `<div class="stamp">${esc(when(m.at))}</div>` : ''}
      <div class="msg ${mine ? 'mine' : ''} ${isPinned(app, chatId, m.id) ? 'pinned' : ''}" data-mid="${esc(m.id)}">
        ${!mine ? (showWho ? face(who || { name: '?' }, 'sm') : '<span class="face-gap"></span>') : ''}
        <div class="bubble-wrap">${showWho ? `<small class="who">${esc(who?.name || '')}</small>` : ''}
          <div class="bubble">${isPinned(app, chatId, m.id) ? `<span class="pin-mark" aria-label="Pinned">${icon('pin', 12)}</span>` : ''}${m.text ? `<p>${linkify(esc(m.text))}</p>` : ''}${media(m)}</div>${reacts(m)}</div>
      </div>`;
    }).join('') + sendingHTML() : (sendingHTML() || '<p class="hint center pad">Say hello. Messages stay here for the family.</p>');
    const back = anchorId && box.querySelector(`.msg[data-mid="${CSS.escape(anchorId)}"]`);
    if (back) box.scrollTop += back.getBoundingClientRect().top - box.getBoundingClientRect().top - anchorOff;
    else if (nearBottom || !box.dataset.init) { box.scrollTop = box.scrollHeight; box.dataset.init = '1'; }
  };

  const markRead = () => {
    const c = st.chats[chatId];
    if (document.visibilityState !== 'visible') return; // open in a hidden tab isn't read
    if (!c || !c.lastAt || (c.reads?.[st.me] || 0) >= c.lastAt || lastMarked >= c.lastAt) return;
    lastMarked = c.lastAt;
    S.update(app.path('chats/' + chatId), { ['reads.' + st.me]: c.lastAt }).catch(() => {});
  };

  // Messages with photos show straight away as a "Sending" bubble with the pictures and progress, until they're saved.
  const sendingNow = [];
  const sendingHTML = () => sendingNow.map((x) => `<div class="msg mine sending"><div class="bubble-wrap"><div class="bubble">
      ${x.text ? `<p>${esc(x.text)}</p>` : ''}${x.pics.length ? `<div class="send-pics">${x.pics.map((u) => (u ? `<img src="${u}" alt="">` : `<span class="send-vid">${icon('image', 20)}</span>`)).join('')}</div>` : ''}
      <small class="send-state">${x.failed ? "Didn't send" : `Sending… ${Math.round(x.p * 100)}%`}</small></div></div></div>`).join('');

  const showPending = () => {
    pending.hidden = !files.length;
    pending.innerHTML = files.length ? `${files.length} file${files.length > 1 ? 's' : ''} ready to send · ${fmtSize(files.reduce((a, f) => a + f.size, 0))} <button type="button" class="linkish" id="clear">Remove</button>` : '';
    pending.querySelector('#clear')?.addEventListener('click', () => { files = []; showPending(); });
  };

  root.querySelector('#att').onchange = (e) => {
    if (st.circle?.paused) { e.target.value = ''; toast(pausedText(st.circle, app.isAdmin()), 9000); return; }
    files = [...e.target.files]; e.target.value = ''; showPending();
  };
  ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(pointer: fine)').matches) { e.preventDefault(); root.querySelector('#composer').requestSubmit(); } });
  root.querySelector('#composer').onsubmit = async (e) => {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text && !files.length) return;
    const sending = files;
    ta.value = ''; ta.style.height = 'auto'; files = []; showPending();
    const item = sending.length ? { text, p: 0, pics: sending.map((f) => (String(f.type).startsWith('image/') ? URL.createObjectURL(f) : '')) } : null;
    if (item) { sendingNow.push(item); renderMsgs(); box.scrollTop = box.scrollHeight; }
    const bar = () => { const el = box.querySelectorAll('.msg.sending .send-state')[sendingNow.indexOf(item)]; if (el) el.textContent = `Sending… ${Math.round(item.p * 100)}%`; };
    try {
      await app.send(chatId, text, sending, (p) => { item.p = p; bar(); });
    } catch (err) {
      console.error(err); if (!ta.value) ta.value = text; if (item) files = sending; showPending();
      toast('Message did not send. Check your connection and tap Send again.', 8000);
    }
    if (item) { sendingNow.splice(sendingNow.indexOf(item), 1); item.pics.forEach((u) => u && URL.revokeObjectURL(u)); renderMsgs(); }
  };

  // ───────── reactions: long-press (or right-click) a message for the bar; double-tap for a quick ❤️ ─────────
  const msgPath = (id) => app.path(`chats/${chatId}/messages/${id}`);
  const react = async (id, emoji) => {
    const m = msgs.find((x) => x.id === id);
    if (!m) return;
    const same = m.reactions?.[st.me] === emoji;
    // Show it right away; the database confirms a moment later.
    m.reactions = { ...(m.reactions || {}) }; if (same) delete m.reactions[st.me]; else m.reactions[st.me] = emoji; renderMsgs();
    try { same ? await S.removeField(msgPath(id), 'reactions.' + st.me) : await S.update(msgPath(id), { ['reactions.' + st.me]: emoji }); }
    catch (e) { toast(why("That reaction didn't save.", e), 6000); }
  };
  // Delete your own message for everyone (and its photos). If it was the last message, the chat list says so.
  const removeMsg = async (m) => {
    if (!(await confirmBox('Delete this message?', 'It will be removed for everyone in this chat.', 'Delete'))) return;
    try {
      await S.del(msgPath(m.id));
      (m.media || []).forEach((f) => [f.url, f.display, f.thumb].filter(Boolean).forEach((u) => S.removeFile(u).catch(() => {})));
      const c = st.chats[chatId];
      if (c && c.lastBy === st.me && (c.lastAt || 0) <= (m.at || 0) + 2000) await S.update(app.path('chats/' + chatId), { lastText: 'Deleted a message', lastBy: st.me }).catch(() => {});
      toast('Message deleted.');
    } catch (e) { toast(why("That message couldn't be deleted.", e), 8000); }
  };
  const closeBar = () => document.querySelectorAll('.react-wrap').forEach((w) => w.remove());
  const openBar = (id, bubble) => {
    closeBar();
    const m = msgs.find((x) => x.id === id);
    if (!m) return;
    try { navigator.vibrate?.(8); } catch (e) {}
    const wrap = document.createElement('div');
    wrap.className = 'react-wrap';
    wrap.innerHTML = `<div class="react-bar" role="menu" aria-label="React to this message">
      ${REACTIONS.map((e) => `<button type="button" role="menuitem" data-emo="${e}" class="${m.reactions?.[st.me] === e ? 'on' : ''}" aria-label="React ${e}">${e}</button>`).join('')}
      <button type="button" role="menuitem" class="copy ${isPinned(app, chatId, id) ? 'on' : ''}" data-pin aria-label="${isPinned(app, chatId, id) ? 'Unpin this message' : 'Pin this message'}">${icon('pin', 18)}</button>
      ${m.text ? `<button type="button" role="menuitem" class="copy" data-copy aria-label="Copy text">${icon('copy', 18)}</button>` : ''}
      ${m.by === st.me ? `<button type="button" role="menuitem" class="copy del" data-del aria-label="Delete this message">${icon('trash', 18)}</button>` : ''}
    </div>`;
    document.body.appendChild(wrap);
    const bar = wrap.firstElementChild, r = bubble.getBoundingClientRect(), bw = bar.offsetWidth, bh = bar.offsetHeight;
    const top = r.top - bh - 8 > 60 ? r.top - bh - 8 : Math.min(r.bottom + 8, innerHeight - bh - 90);
    const left = Math.max(8, Math.min(innerWidth - bw - 8, (bubble.closest('.msg.mine') ? r.right - bw : r.left)));
    bar.style.top = top + 'px'; bar.style.left = left + 'px';
    wrap.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (b?.dataset.emo) react(id, b.dataset.emo);
      if (b?.hasAttribute('data-copy')) { try { await navigator.clipboard.writeText(m.text); toast('Copied.'); } catch (er) { toast("Couldn't copy on this phone."); } }
      closeBar();
      if (b?.hasAttribute('data-pin')) { await togglePin(app, chatId, m); renderMsgs(); }
      if (b?.hasAttribute('data-del')) removeMsg(m);
    });
    bar.querySelector('button')?.focus({ preventScroll: true });
    wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBar(); });
  };
  let press = null, held = 0, lastTap = { id: null, at: 0 };
  const cancelPress = () => { if (press) { clearTimeout(press.timer); press = null; } };
  box.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.bubble');
    if (!b || e.button > 0 || e.target.closest('video, .dl')) return;
    const id = b.closest('[data-mid]')?.dataset.mid;
    press = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { press = null; held = Date.now(); openBar(id, b); }, 430) };
  });
  box.addEventListener('pointermove', (e) => { if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => box.addEventListener(t, cancelPress));
  box.addEventListener('scroll', cancelPress, { passive: true });
  box.addEventListener('contextmenu', (e) => {
    const b = e.target.closest('.bubble');
    if (!b) return;
    e.preventDefault(); cancelPress(); openBar(b.closest('[data-mid]')?.dataset.mid, b);
  });
  box.addEventListener('click', (e) => {
    const who = e.target.closest('[data-reacts]');
    if (who) { showWho(who.dataset.reacts); return; }
    // A photo opens full screen inside the app, fitted to the phone (pinch to zoom), not in a browser tab.
    const pic = e.target.closest('[data-view]');
    if (pic) {
      if (Date.now() - held < 800) { e.preventDefault(); return; } // that was a press-and-hold, not a tap
      const m = msgs.find((x) => x.id === pic.closest('[data-mid]')?.dataset.mid);
      const all = (m?.media || []).map((f, n) => [f, n]).filter(([f]) => mediaKind(f) === 'image');
      const at = all.findIndex(([, n]) => n === +pic.dataset.view);
      if (at >= 0) { e.preventDefault(); viewer(all.map(([f]) => f), at); }
      return;
    }
    const b = e.target.closest('.bubble');
    if (!b || e.target.closest('.media')) return;
    const id = b.closest('[data-mid]')?.dataset.mid, now = Date.now();
    if (lastTap.id === id && now - lastTap.at < 320) { lastTap = { id: null, at: 0 }; react(id, '❤️'); }
    else lastTap = { id, at: now };
  });
  const showWho = (id) => {
    const m = msgs.find((x) => x.id === id);
    const rows = REACTIONS.map((e) => [e, Object.entries(m?.reactions || {}).filter(([, v]) => v === e).map(([mid]) => (mid === st.me ? 'You' : app.member(mid)?.name || 'Someone'))]).filter(([, w]) => w.length);
    sheet({ title: 'Reactions', submit: 'Done', body: `<div class="card list">${rows.map(([e, w]) => `<div class="li"><span class="react-big" aria-hidden="true">${e}</span><span class="li-main"><span class="li-title">${esc(listJoin(w))}</span></span></div>`).join('')}</div>`, fields: [] });
  };

  // The newest messages first (quick to open even in a long chat); scrolling up to the top loads older ones,
  // keeping your place.
  const PAGE = 60;
  let shown = PAGE, unsub = () => {}, loadingOlder = false;
  const query = () => [app.path(`chats/${chatId}/messages`), { orderBy: ['at', 'desc'], limit: shown }];
  const listen = () => {
    unsub();
    unsub = S.watchColl(...query(), (rows) => {
      msgs = rows.reverse(); loadingOlder = false; renderMsgs(); markRead(); jump();
    });
  };
  // Opened from a pin: find that message (loading older ones if needed), scroll to it and light it up.
  let want = jumpTo;
  const jump = () => {
    if (!want) return;
    const el = box.querySelector(`.msg[data-mid="${CSS.escape(want)}"]`);
    if (el) { want = ''; el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2200); return; }
    if (msgs.length >= shown && shown < 1200) { loadingOlder = true; shown += PAGE * 3; listen(); }
    else { want = ''; toast('That message is no longer in the chat. Its copy is still in your pins.', 6000); }
  };
  const last = S.lastColl(...query());
  if (last?.length) { msgs = last.reverse(); renderMsgs(); } // opened before: show it at once
  listen();
  // Coming back to the app with this chat open: now it's been read.
  const onShow = () => { if (document.visibilityState === 'visible') { markRead(); clearNotice(`chat-${st.cid}-${chatId}`); } };
  document.addEventListener('visibilitychange', onShow);
  box.addEventListener('scroll', () => {
    if (loadingOlder || box.scrollTop > 150 || msgs.length < shown) return;
    loadingOlder = true; shown += PAGE; listen();
  }, { passive: true });
  let pinKey = pinsHere(app, chatId).map((x) => x.mid).join();
  const off = app.on(() => { head(); markRead(); const k = pinsHere(app, chatId).map((x) => x.mid).join(); if (k !== pinKey) { pinKey = k; renderMsgs(); } });
  head();
  return { destroy: () => { unsub(); off(); closeBar(); document.querySelector('.viewer')?.remove(); document.removeEventListener('visibilitychange', onShow); } };
}
