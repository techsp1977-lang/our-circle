// Give a household its own circle: a new circle that starts with that household (and the households under it)
// already in it, with their photos and birthdays, plus an invite link for each person who already has an account.
// The person giving it starts the circle (the rules make the founder its first owner), and the links make the
// household's grown-ups circle owners when they join. They stay in this circle too.
import * as S from './store.js';
import { esc, icon, sheet, toast, why, descendantsOf, listJoin } from './ui.js';
import { THEMES, theme } from './themes.js';
import { DEFAULT_CHECKIN_DAYS } from './config.js';

const YEARLY = ['birthday', 'anniversary'];

export async function giftCircle(app, hid) {
  const st = app.state;
  const hh = app.household(hid);
  if (!hh) return;
  const branch = [hid, ...descendantsOf(st.households, hid)];
  const theirs = Object.values(st.members).filter((m) => branch.includes(m.householdId));
  if (!theirs.length) { toast(`Add the people in ${hh.name} first.`); return; }
  const meNow = st.members[st.me];
  const myHid = meNow?.householdId;
  const myHh = app.household(myHid);
  if (branch.includes(myHid)) { toast("That's your own household. Start a new circle from Switch family circle instead."); return; }

  const r = await sheet({
    title: `Give ${hh.name} their own circle`,
    intro: `A new circle with ${listJoin(theirs.map((m) => m.name))} already in it, with their photos and birthdays. You'll get a link to send each of them. Everyone stays in ${st.circle?.name || 'this circle'} too.`,
    submit: 'Create their circle',
    cancel: 'Cancel',
    fields: [
      { name: 'name', label: 'Family name', value: hh.name, required: true, hint: 'What they see at the top of the app. You or they can change it later.' },
      { name: 'theme', label: 'Circle color', type: 'swatches', value: theme(st.circle?.theme).key, options: THEMES.map((t) => ({ value: t.key, label: t.label, color: theme(t.key).swatch, color2: theme(t.key).swatch2 })) },
      { name: 'mine', label: `Put my household (${myHh?.name || 'me'}) in it too`, type: 'checkbox', value: true },
    ],
  });
  if (!r || !r.name) return;

  toast('Creating their circle…');
  const uid = st.uid, cid = S.newId(), now = Date.now();
  // New ids for everyone copied over.
  const mine = r.mine && myHh ? Object.values(st.members).filter((m) => m.householdId === myHid) : [meNow];
  const people = [...theirs, ...mine.filter((m) => !theirs.includes(m))];
  const mid = new Map(people.map((m) => [m.id, S.newId()]));
  const hids = new Map(branch.map((h) => [h, S.newId()]));
  const myNewHid = S.newId();
  const meNew = mid.get(st.me);
  const keep = (ids) => (ids || []).filter((x) => mid.has(x)).map((x) => mid.get(x));

  try {
    // 1) The circle, with me as its founder and owner (same as starting a new circle).
    await S.batch([
      { op: 'set', path: `circles/${cid}`, data: { name: r.name, createdBy: uid, createdAt: now, theme: r.theme || st.circle?.theme || THEMES[0].key } },
      { op: 'set', path: `circles/${cid}/access/${uid}`, data: { memberId: meNew, role: 'admin' } },
    ]);
    // 2) Households and people.
    const ops = [];
    branch.forEach((h0, i) => {
      const h = app.household(h0);
      const data = { name: h.name, order: h0 === hid ? 0 : (h.order ?? i), managers: keep(h.managers) };
      if (h.color) data.color = h.color;
      if (h0 !== hid && h.parentId && hids.has(h.parentId)) data.parentId = hids.get(h.parentId);
      ops.push({ op: 'set', path: `circles/${cid}/households/${hids.get(h0)}`, data });
    });
    ops.push({ op: 'set', path: `circles/${cid}/households/${myNewHid}`, data: { name: r.mine && myHh ? myHh.name : meNow.name, order: 1, managers: [] } });
    people.forEach((m, i) => {
      const isMe = m.id === st.me;
      ops.push({ op: 'set', path: `circles/${cid}/members/${mid.get(m.id)}`, data: {
        name: m.name, householdId: hids.get(m.householdId) || myNewHid, order: m.order ?? i, photo: m.photo || null,
        uid: isMe ? uid : null, claimed: isMe, managedBy: keep(m.managedBy), createdAt: now,
      } });
    });
    await S.batch(ops);
    // 3) Birthdays and anniversaries of the people copied over.
    const dates = st.events.filter((ev) => YEARLY.includes(ev.type) && (ev.memberIds || []).length && ev.memberIds.every((x) => mid.has(x)));
    if (dates.length) {
      await S.batch(dates.map((ev) => {
        const { id, ...rest } = ev;
        return { op: 'set', path: `circles/${cid}/events/${S.newId()}`, data: { ...rest, memberIds: keep(ev.memberIds), createdBy: meNew, createdAt: now } };
      }));
    }
    // 4) A link for each person who already has an account. Grown-ups (not a child someone manages) join as owners.
    const joined = people.filter((m) => m.uid && m.id !== st.me);
    const links = joined.map((m) => ({ m, code: S.newSecret(), owner: !(m.managedBy || []).length && theirs.includes(m) }));
    if (links.length) {
      await S.batch(links.map(({ m, code, owner }) => ({ op: 'set', path: `circles/${cid}/invites/${code}`, data: {
        memberId: mid.get(m.id), memberName: m.name, circleName: r.name, used: false, organizer: owner, createdBy: meNew, createdAt: now,
      } })));
    }
    // 5) It shows in my circle list (I stay in this one).
    const u = (await S.get(`users/${uid}`).catch(() => null)) || {};
    await S.set(`users/${uid}`, { circles: [...new Set([...(u.circles || []), cid])], prefs: u.prefs || { checkinDays: DEFAULT_CHECKIN_DAYS } }, true);
    // 6) The site owner gives it a free plan right away.
    let gift = false;
    try { if (localStorage.getItem('oc-owner')) { await S.callFn('admin', { action: 'gift', cid }); gift = true; } } catch (e) { console.warn('gift plan', e); }
    await showLinks(app, { cid, name: r.name, links, notJoined: theirs.filter((m) => !m.uid && !(m.managedBy || []).length), gift, dates });
  } catch (e) {
    console.error(e);
    toast(why('Their circle was not finished.', e), 9000);
  }
}

// The links to send, one per person, with the same message and setup guide as a normal invite.
async function showLinks(app, { cid, name, links, notJoined, gift, dates }) {
  const count = (list, one, many) => { const n = list.filter((ev) => ev.type === one).length; return n ? `${n} ${n === 1 ? one : many}` : ''; };
  document.getElementById('toast')?.classList.remove('show');
  const base = `${location.origin}${location.pathname}`;
  const guide = (who) => `${location.origin}${location.pathname.replace(/[^/]*$/, '')}welcome.html?${new URLSearchParams({ to: who, c: name })}`;
  const text = ({ m, code }) => `${m.name}, here's your own family circle on Our Circle: ${name}.\n\n1) Tap to open it: ${base}?join=${cid}.${code}\n\nYou'll still be in the rest of the family's circle too. Switch between them from the family name at the top.\n\n2) Quick setup guide: ${guide(m.name)}`;
  const rows = links.map((l, i) => `<div class="li"><span class="li-main"><span class="li-title">${esc(l.m.name)}</span><span class="li-sub">${l.owner ? 'Joins as a circle owner' : 'Joins as family'}</span></span>
    <button type="button" class="btn sm" data-link="${i}">${icon('link', 14)} ${navigator.share ? 'Send' : 'Copy'}</button></div>`).join('');
  const notes = [
    gift ? 'It has a free plan, with no end date.' : 'It starts with a 30-day trial. Give it a free plan from Me → Admin.',
    dates.length ? `${count(dates, 'birthday', 'birthdays')}${count(dates, 'anniversary', 'anniversaries') ? (count(dates, 'birthday', 'birthdays') ? ' and ' : '') + count(dates, 'anniversary', 'anniversaries') : ''} came along.` : '',
    notJoined.length ? `${listJoin(notJoined.map((m) => m.name))} ${notJoined.length === 1 ? "hasn't" : "haven't"} joined the app yet. Invite them from the new circle's Family screen.` : '',
    'Once they join, you can step down as circle owner there from its Family screen.',
  ].filter(Boolean);
  const pending = sheet({
    title: `${name} is ready`,
    intro: links.length ? 'Send each person their link. It works once and opens the new circle in the account they already have.' : 'Nobody in it has an account yet, so invite them from the new circle\'s Family screen.',
    body: `${rows ? `<div class="card list">${rows}</div>` : ''}${notes.map((n) => `<p class="hint">${esc(n)}</p>`).join('')}`,
    submit: 'Done',
  });
  const wrap = [...document.querySelectorAll('.sheet-wrap')].at(-1);
  wrap?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-link]');
    if (!b) return;
    e.preventDefault();
    const t = text(links[+b.dataset.link]);
    try {
      if (navigator.share) await navigator.share({ title: name, text: t });
      else { await navigator.clipboard.writeText(t); toast('Link copied. Paste it into a text message.'); }
    } catch (er) { if (er?.name !== 'AbortError') toast('Could not copy. Try again.'); }
  });
  await pending;
}
