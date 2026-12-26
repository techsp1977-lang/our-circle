// Year in Review: a 1, 3 or 5 minute video of the family's year (wide for a TV, or tall for a phone), made on
// the phone from what's already in
// the circle: the year in numbers, then month by month its big days (graduations, weddings, trips, new babies,
// milestone anniversaries, each really big one in words) and its albums (every photo shown whole), then everyone's faces. It plays on screen;
// "Save video" records it into a real video file to keep or share. Optional soft music is generated here too.
import * as S from './store.js';
import { icon, toast, safeUrl, mediaKind, esc } from './ui.js';
import { theme } from './themes.js';
import { takenAt } from './photos.js';
import { fitToSong, marksFor, keepMarks, openSync } from './songsync.js';

let W = 1920, H = 1080, U = 1, WIDE = true; // the video's shape: wide for a TV (default) or tall for a phone
// The saved video is 1920×1080 or 1080×1920; full screen uses the screen's own shape (see openYearVideo).
const setShape = (wide, w, h) => { WIDE = wide; W = w || (wide ? 1920 : 1080); H = h || (wide ? 1080 : 1920); U = 1; };
const FADE = 0.5;
export const LENGTHS = [60, 180, 300]; // 1, 3 or 5 minutes
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const EMOJI = { graduation: '🎓', mission: '🌎', baptism: '🕊️', wedding: '💍', trip: '✈️', event: '🎉', other: '✨', baby: '👶', anniversary: '💕' };
const FONT = '-apple-system, "SF Pro Display", system-ui, "Segoe UI", Roboto, sans-serif';
// Milestones that get a worded slide.
const BIG_BIRTHDAYS = [1, 16, 18, 21, 30, 40, 50, 60, 70, 75, 80, 90, 100];
const ANNIV = { 1: 'First anniversary', 25: 'Silver anniversary', 30: 'Pearl anniversary', 40: 'Ruby anniversary', 50: 'Golden anniversary', 60: 'Diamond anniversary', 70: 'Platinum anniversary', 75: 'Diamond jubilee' };
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const join = (a) => a.length <= 1 ? (a[0] || '') : a.length === 2 ? `${a[0]} & ${a[1]}` : `${a.slice(0, -1).join(', ')} & ${a.at(-1)}`;

// ───────── what happened this year ─────────
async function gather(app, year) {
  const st = app.state;
  const inYear = (d) => String(d || '').startsWith(String(year));
  // Photos are placed in the year by when they were taken (or their album's date when the file doesn't say).
  // Only the albums kept in this year (the year picked in the album, or for older albums the year of their date).
  const yearOf = (p) => (Number.isInteger(p.year) ? p.year : Number((/^\d{4}-\d{2}-\d{2}$/.test(p.date || '') ? p.date : String(new Date(p.at).getFullYear())).slice(0, 4)));
  const near = (await S.getColl(app.path('album')).catch(() => []))
    .filter((p) => !p.yearVideo && yearOf(p) === year)
    .map((p) => ({ title: p.title || 'Album', caption: p.caption || '', at: p.at, photos: (p.media || []).filter((m) => mediaKind(m) === 'image')
      // a household's all-year album: a photo whose file doesn't say when it was taken goes on the day it was added
      .map((m) => ({ url: safeUrl(m.display || m.url), orig: safeUrl(m.url), taken: m.taken || (p.household && m.added ? new Date(m.added).toISOString() : '') })).filter((x) => x.url) }));
  await readTaken(near.flatMap((a) => a.photos.filter((x) => !x.taken && x.orig)));
  const albums = near.map((a) => {
    // Every photo in the year's albums is used; one taken outside the year sits at the year's start or end.
    const y0 = new Date(year, 0, 1, 12).getTime(), y1 = new Date(year, 11, 31, 12).getTime();
    const photos = a.photos.map((x) => ({ url: x.url, t: Math.min(y1, Math.max(y0, x.taken ? new Date(x.taken).getTime() || a.at : a.at)) }))
      .sort((x, y) => x.t - y.t);
    return { title: a.title, caption: a.caption, at: photos[0]?.t || a.at, photos };
  }).filter((a) => a.photos.length).sort((a, b) => a.at - b.at);
  const days = [];
  const md = (d) => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  const named = (who, ev) => who.length ? join(who.map((m) => m.name)) : String(ev.title || '').replace(/\s*·.*$/, '');
  const knownYr = (d) => Number(String(d).slice(0, 4)) > 1904;
  const couples = new Set(); // weddings already shown, so a wedding and a new anniversary date don't both appear
  for (const ev of st.events) {
    const who = (ev.memberIds || []).map((id) => app.member(id)).filter(Boolean);
    const key = who.map((m) => m.id).sort().join(',');
    if (!ev.recurring && ev.type !== 'birthday' && ev.type !== 'anniversary' && inYear(ev.date)) {
      // The really big ones get a worded slide of their own.
      const big = ev.type === 'wedding' ? { eyebrow: 'Just married', head: named(who, ev) }
        : ev.type === 'graduation' ? { eyebrow: 'Graduated', head: named(who, ev) }
        : ev.type === 'mission' ? { eyebrow: 'Called to serve', head: named(who, ev) }
        : ev.type === 'baptism' ? { eyebrow: 'Baptized', head: named(who, ev) } : null;
      if (ev.type === 'wedding' && key) couples.add(key);
      days.push({ date: ev.date, emoji: EMOJI[ev.type] || '✨', title: ev.title, who, big, line: big ? `${big.head} · ${big.eyebrow.toLowerCase()}` : ev.title });
    } else if (ev.type === 'anniversary' && ev.date && knownYr(ev.date)) {
      const yrs = year - Number(ev.date.slice(0, 4)), date = `${year}${ev.date.slice(4)}`, names = named(who, ev);
      if (yrs === 0 && !couples.has(key)) days.push({ date, emoji: '💍', title: `${names} were married`, who, big: { eyebrow: 'Just married', head: names }, line: `${names} · just married` });
      else if (yrs === 1 || (yrs > 0 && yrs % 5 === 0)) {
        const label = ANNIV[yrs] || `${ordinal(yrs)} anniversary`;
        days.push({ date, emoji: EMOJI.anniversary, title: `${names} · ${yrs} years`, who, gold: yrs >= 50, big: { eyebrow: label, head: `${yrs} ${yrs === 1 ? 'year' : 'years'} married`, sub: names }, line: `${names} · ${yrs} ${yrs === 1 ? 'year' : 'years'} married` });
      }
    } else if (ev.type === 'birthday' && ev.date) {
      if (inYear(ev.date)) who.forEach((m) => days.push({ date: ev.date, emoji: EMOJI.baby, title: `Welcome, ${m.name}!`, who: [m], big: { eyebrow: 'Welcome to the family', head: m.name, sub: `Born ${md(new Date(ev.date + 'T12:00:00'))}` }, line: `Welcome, ${m.name}` }));
      else if (knownYr(ev.date)) {
        const age = year - Number(ev.date.slice(0, 4));
        if (BIG_BIRTHDAYS.includes(age)) who.forEach((m) => days.push({ date: `${year}${ev.date.slice(4)}`, emoji: '🎂', title: `${m.name} turned ${age}`, who: [m], big: { eyebrow: 'A milestone birthday', head: `${m.name} turned ${age}` }, line: `${m.name} turned ${age}` }));
      }
    }
  }
  days.sort((a, b) => a.date.localeCompare(b.date));
  return { albums, days, people: Object.values(st.members) };
}

// Photos shared before Our Circle saved when each was taken: read the date from the start of the original file
// (a few at a time), and remember it on this phone so the next video doesn't read it again.
const TAKEN = 'oc-taken';
async function readTaken(list) {
  if (!list.length) return;
  let memo = {}; try { memo = JSON.parse(localStorage.getItem(TAKEN) || '{}'); } catch (e) {}
  const key = (u) => u.replace(/[?&]token=[^&]*/, '');
  const todo = list.filter((x) => { const k = memo[key(x.orig)]; if (k !== undefined) { x.taken = k; return false; } return true; });
  const head = async (url) => {
    const ctl = new AbortController(), stop = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(url, { signal: ctl.signal, cache: 'force-cache' });
      if (!r.ok || !r.body) return null;
      const rd = r.body.getReader(), parts = []; let n = 0;
      while (n < 256 * 1024) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; }
      rd.cancel().catch(() => {});
      return new Blob(parts, { type: 'image/jpeg' });
    } catch (e) { return null; } finally { clearTimeout(stop); ctl.abort(); }
  };
  let i = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (i < todo.length) {
      const x = todo[i++], b = await head(x.orig);
      if (!b) continue; // couldn't read it this time (offline): try again next video
      x.taken = await takenAt(b); memo[key(x.orig)] = x.taken;
    }
  }));
  try { const k = Object.keys(memo); if (k.length > 4000) k.slice(0, k.length - 4000).forEach((x) => delete memo[x]); localStorage.setItem(TAKEN, JSON.stringify(memo)); } catch (e) {}
}

// An album that goes with a big moment: one whose title names someone in it, or the kind of day ("wedding",
// "baby"…), shared within about six weeks of the day. Its photos play right after the announcement, and its
// first photo sits behind the words.
const KIND_WORDS = { '💍': /wedding|married|bride|reception/i, '👶': /\bbaby\b|\bborn\b|newborn|\bbirth\b/i, '🎓': /grad/i, '🌎': /mission/i, '🕊️': /baptism|baptized/i, '💕': /anniversary/i, '🎂': /birthday|bday/i };
function albumFor(day, albums, used) {
  const when = new Date(day.date + 'T12:00:00').getTime();
  const firsts = day.who.map((m) => String(m.name || '').trim().split(/\s+/)[0].toLowerCase()).filter((n) => n.length > 1);
  let best = null, bestScore = 0;
  for (const a of albums) {
    if (used.has(a)) continue;
    const t = String(a.title || '').toLowerCase(), days = Math.min(...a.photos.map((p) => Math.abs(p.t - when))) / 864e5;
    const nameHit = firsts.some((n) => new RegExp(`\\b${n.replace(/[^a-z0-9]/g, '')}`).test(t)), kindHit = KIND_WORDS[day.emoji]?.test(t);
    if (!(nameHit || kindHit) || days > 45) continue;
    if (day.emoji === '🎂' && !nameHit) continue; // someone's birthday party only goes with their birthday
    const score = (nameHit ? 2 : 0) + (kindHit ? 2 : 0) + (1 - days / 45);
    if (score > bestScore) { best = a; bestScore = score; }
  }
  return best;
}

// ───────── the running order, sized to the length picked (1, 3 or 5 minutes) ─────────
// Month by month: the big moments are announced in words where they happened in the year, each followed by
// its album when there is one, and the other albums and days fill in around them.
// "Make a new mix" gives each video a different number; 0 is the standard mix. The same number always picks
// the same photos, so what plays is exactly what gets saved. avoid: photos already shown in earlier mixes, which
// a new mix uses only when a month has run out of fresh ones, so each mix works through more of the album.
const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function plan(app, year, data, target, mix = 0, avoid = null, surplus = 1) {
  const rand = mix ? rng(mix * 7919) : null;
  const c = app.state.circle || {};
  const photosTotal = data.albums.reduce((a, x) => a + x.photos.length, 0);
  const used = new Set();
  const days = data.days.map((d) => { const album = d.big ? albumFor(d, data.albums, used) : null; if (album) used.add(album); return { kind: 'day', ...d, album, sortAt: new Date(d.date + 'T12:00:00').getTime() }; });
  const dayCount = data.days.length;
  const bigCount = data.days.filter((d) => d.big).length, smallCount = dayCount - bigCount;
  const monthsUsed = new Set([...days.map((d) => new Date(d.sortAt).getMonth()), ...data.albums.flatMap((a) => a.photos.map((p) => new Date(p.t).getMonth()))]);
  const monthCount = monthsUsed.size;
  // A busy year in a short video: big days and month titles go a little quicker so photos still get room.
  // A busy year in a short video: the title cards go quicker (twice over if needed) so photos still get room.
  const short = target <= 60, [introDur, statsDur, outroDur] = short ? [3, 3, 4.5] : [4, 4, 5.5], ends = introDur + statsDur + outroDur;
  let dayDur = 3.6, bigDur = 5.5, monthDur = 2;
  const cards = () => ends + smallCount * dayDur + bigCount * bigDur + monthCount * monthDur;
  if (cards() > target * 0.45) { dayDur = 2.8; bigDur = 4.2; monthDur = 1.5; }
  if (cards() > target * 0.45) { dayDur = 2.2; bigDur = 3.3; monthDur = 1.2; }
  const fixed = ends + smallCount * dayDur + bigCount * bigDur + monthCount * monthDur;
  // Photos fill the rest, quickly, like a trailer: about a second and a half each (a little longer in a longer
  // video), slower only when there aren't enough photos to fill the time.
  const budget = Math.max(0, target - fixed), pace = target >= 300 ? 1.9 : target >= 180 ? 1.7 : 1.5;
  const perPhoto = photosTotal * pace > budget ? pace : Math.min(3.2, Math.max(pace, budget / Math.max(1, photosTotal)));
  // surplus: more photos than the time needs, for a video matched to a song (fitToSong drops the extras).
  const room = Math.min(photosTotal, Math.max(Math.min(photosTotal, monthCount), Math.floor((budget * surplus) / perPhoto)));
  // Every month gets the same number of photos (whichever albums they're in), and each big day's own album a
  // little extra on top. A month with fewer photos than its share shows them all, and the rest goes to the others.
  const monthOf = (t) => new Date(t).getMonth();
  const buckets = [];
  days.forEach((d) => { if (d.album) buckets.push({ day: d, w: 0.6, list: d.album.photos.filter((p) => monthOf(p.t) === monthOf(d.sortAt)) }); });
  const taken = new Set(buckets.flatMap((x) => x.list));
  for (let m = 0; m < 12; m++) {
    const list = data.albums.flatMap((a) => a.photos.filter((p) => monthOf(p.t) === m && !taken.has(p)).map((p) => ({ ...p, album: a }))).sort((x, y) => x.t - y.t);
    if (list.length) buckets.push({ m, w: 1, list });
  }
  buckets.forEach((x) => { x.n = 0; });
  let left = room, open = buckets.filter((x) => x.list.length);
  while (left > 0 && open.length) {
    const wsum = open.reduce((a, x) => a + x.w, 0), before = left;
    open.forEach((x) => { const give = Math.min(x.list.length - x.n, Math.floor((before * x.w) / wsum)); x.n += give; left -= give; });
    if (left === before) [...open].sort((x, y) => x.n / x.w - y.n / y.w).slice(0, left).forEach((x) => { x.n++; left--; }); // the last few, one each
    open = open.filter((x) => x.n < x.list.length);
  }
  // Which ones: the standard mix spreads them evenly through the month; a new mix picks a different set. Either
  // way they play in the order they were taken.
  const choose = (list, n) => n >= list.length ? list : rand
    ? list.map((p, i) => [(avoid?.has(p.url) ? 1 : 0) + rand(), i]).sort((x, y) => x[0] - y[0]).slice(0, n).sort((x, y) => x[1] - y[1]).map(([, i]) => list[i])
    : Array.from({ length: n }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]);
  buckets.forEach((x) => { x.pick = choose(x.list, x.n); if (x.day) x.day.pics = x.pick; });
  // Month by month, everything in the order it happened: the photos by when each was taken, with the big days
  // (birthdays, anniversaries, weddings, babies…) mixed in on their dates, a big day's own photos right after it.
  // No album names on the photos: the month and the big days say what's happening.
  const months = new Map(), add = (m, item) => { if (!months.has(m)) months.set(m, []); months.get(m).push(item); };
  days.forEach((d) => { d.pics = d.pics || []; add(monthOf(d.sortAt), d); });
  buckets.filter((x) => !x.day).forEach((x) => x.pick.forEach((p) => add(x.m, { kind: 'pic', ...p, sortAt: p.t })));
  months.forEach((list) => list.sort((x, y) => x.sortAt - y.sortAt || (x.kind === 'pic' ? 1 : -1)));
  const photoSlide = (p) => ({ kind: 'photo', dur: perPhoto, url: p.url });
  const slides = [{ kind: 'intro', dur: introDur, name: c.name || 'Our family', year }];
  slides.push({ kind: 'stats', dur: statsDur, stats: [
    [data.albums.length, data.albums.length === 1 ? 'album' : 'albums'], [photosTotal, photosTotal === 1 ? 'photo' : 'photos'],
    [dayCount, dayCount === 1 ? 'big day' : 'big days'], [data.people.length, 'in the family']] });
  [...months.keys()].sort((a, b) => a - b).forEach((m) => {
    slides.push({ kind: 'month', dur: monthDur, label: MONTHS[m], year });
    months.get(m).forEach((it) => {
      if (it.kind === 'pic') { slides.push(photoSlide(it)); return; }
      slides.push({ ...it, kind: it.big ? 'big' : 'day', dur: it.big ? bigDur : dayDur });
      it.pics.forEach((p) => slides.push(photoSlide(p)));
    });
  });
  slides.push({ kind: 'outro', dur: outroDur, next: year + 1, motto: c.motto || '', people: data.people });
  let t = 0; slides.forEach((s) => { s.start = t; t += s.dur; });
  return { slides, total: t, all: buckets.flatMap((x) => x.list.map((p) => p.url)) };
}

// ───────── pictures (loaded so the video can be recorded) ─────────
// Firebase pictures need the storage bucket's CORS setting so a recording is allowed; without it the video
// still plays, but saving is turned off and the reason is shown.
function loadImg(url, state) {
  return new Promise((resolve) => {
    const tryLoad = (cors) => {
      const img = new Image();
      if (cors && !/^(data|blob):/.test(url)) img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => { if (cors && !/^(data|blob):/.test(url)) { state.tainted = true; tryLoad(false); } else resolve(null); };
      img.src = url;
    };
    tryLoad(true);
  });
}

// ───────── drawing ─────────
function wrap(ctx, text, maxW) {
  const words = String(text).split(/\s+/), lines = []; let line = '';
  for (const w of words) { const t = line ? line + ' ' + w : w; if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t; }
  if (line) lines.push(line);
  return lines;
}
function text(ctx, str, x, y, size, { weight = 700, color = '#fff', align = 'center', maxW = W - 160, lh = 1.15, shadow = true, font = FONT, spacing = '0px' } = {}) {
  ctx.font = `${weight} ${size}px ${font}`; if ('letterSpacing' in ctx) ctx.letterSpacing = spacing; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillStyle = color;
  ctx.shadowColor = shadow ? 'rgba(0,0,0,0.35)' : 'transparent'; ctx.shadowBlur = shadow ? 18 : 0;
  const lines = wrap(ctx, str, maxW);
  lines.forEach((l, i) => ctx.fillText(l, x, y + (i - (lines.length - 1) / 2) * size * lh));
  ctx.shadowBlur = 0; if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  return lines.length * size * lh;
}
function cover(ctx, img, zoom, panX, panY) {
  const s = Math.max(W / img.width, H / img.height) * zoom, w = img.width * s, h = img.height * s;
  ctx.drawImage(img, (W - w) / 2 + panX, (H - h) / 2 + panY, w, h);
}
function faceCircle(ctx, img, name, cx, cy, r, tint) {
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.closePath();
  ctx.fillStyle = '#fff'; ctx.fill(); ctx.clip();
  if (img) { const s = Math.max((r * 2) / img.width, (r * 2) / img.height); ctx.drawImage(img, cx - (img.width * s) / 2, cy - (img.height * s) / 2, img.width * s, img.height * s); }
  else { ctx.fillStyle = `rgb(${tint.join(',')})`; ctx.font = `700 ${r * 0.9}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText((name || '?').trim().charAt(0).toUpperCase(), cx, cy + 2); }
  ctx.restore();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke();
}
const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const backOut = (x) => { const p = Math.min(1, Math.max(0, x)) - 1, c = 1.5; return 1 + (c + 1) * p * p * p + c * p * p; }; // a little overshoot, then settles
const smooth = (x) => { const p = Math.min(1, Math.max(0, x)); return p * p * (3 - 2 * p); };

// ───────── the film look ─────────
// Titles in a book face (the journal's), small letter-spaced captions, slow camera moves on every photo, a soft
// vignette, a little warmth and fine moving grain, and a different transition between shots.
const SERIF = '"Cormorant Garamond", "Iowan Old Style", Palatino, Georgia, serif';
const MOVES = ['in', 'out', 'left', 'right', 'rise'];
let grainTile = null, vignette = null;
function grain() {
  if (grainTile) return grainTile;
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d'), d = x.createImageData(256, 256);
  for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
  x.putImageData(d, 0, 0);
  return (grainTile = c);
}
function finish(ctx, t, still) {
  const key = W + 'x' + H;
  if (vignette?.key !== key) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const x = c.getContext('2d'), g = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.38, W / 2, H / 2, Math.hypot(W, H) * 0.62);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.55)');
    x.fillStyle = g; x.fillRect(0, 0, W, H); vignette = c; c.key = key;
  }
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
  ctx.drawImage(vignette, 0, 0);
  ctx.globalCompositeOperation = 'soft-light'; ctx.fillStyle = 'rgba(255,184,112,0.22)'; ctx.fillRect(0, 0, W, H);
  // grain moves 24 times a second, like film
  const f = still ? 0 : Math.floor(t * 24), ox = (f * 97) % 256, oy = (f * 61) % 256;
  ctx.globalCompositeOperation = 'overlay'; ctx.globalAlpha = 0.08;
  ctx.translate(-ox, -oy); ctx.fillStyle = ctx.createPattern(grain(), 'repeat'); ctx.fillRect(0, 0, W + 256, H + 256);
  ctx.restore();
}
// Behind titles: near-black with the faintest warmth of the circle's color (gold for a golden anniversary) and a
// slow soft light drifting across, like a stage before the curtain. Never a blurred photo.
function filmBg(ctx, k, tint, gold) {
  const c = gold ? [170, 128, 40] : tint;
  ctx.fillStyle = '#080706'; ctx.fillRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, 0, W * 0.4, H);
  g.addColorStop(0, `rgba(${c.join(',')},${gold ? 0.2 : 0.1})`); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const x = W * (0.25 + 0.5 * Math.min(1, k)), r = ctx.createRadialGradient(x, H * 0.35, 0, x, H * 0.35, Math.max(W, H) * 0.7);
  r.addColorStop(0, gold ? 'rgba(255,226,160,0.12)' : 'rgba(255,244,230,0.07)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = r; ctx.fillRect(0, 0, W, H);
}
// A photo with a slow camera move. Photos close to the screen's shape fill it (a little cropped, like film);
// others are shown whole, framed on a dark matte like a print in a gallery.
const MATTE = '#0b0a09';
function moving(ctx, img, k, move) {
  const a = 0.07;
  let z = 1, dx = 0, dy = 0;
  if (move === 'in') z = 1 + a * k;
  else if (move === 'out') z = 1 + a * (1 - k);
  else if (move === 'left') { z = 1 + a * 0.6; dx = (0.5 - k) * W * 0.035; }
  else if (move === 'right') { z = 1 + a * 0.6; dx = (k - 0.5) * W * 0.035; }
  else { z = 1 + a * 0.5; dy = (0.5 - k) * H * 0.035; }
  ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  const ratio = (img.width / img.height) / (W / H);
  if (ratio > 0.8 && ratio < 1.25) {
    const s = Math.max(W / img.width, H / img.height) * z, w = img.width * s, h = img.height * s;
    ctx.drawImage(img, (W - w) / 2 + dx, (H - h) / 2 + dy, w, h);
  } else {
    ctx.fillStyle = MATTE; ctx.fillRect(0, 0, W, H);
    const zz = 1 + (z - 1) * 0.4, s = Math.min(W / img.width, H / img.height) * 0.9 * zz, w = img.width * s, h = img.height * s;
    ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 60; ctx.shadowOffsetY = 18;
    ctx.drawImage(img, (W - w) / 2 + dx * 0.3, (H - h) / 2 + dy * 0.3, w, h);
  }
  ctx.restore();
}
// Two photos that don't fit the screen's shape on their own (two tall photos on a TV, two wide ones on a phone)
// share it, side by side or one above the other, with a thin dark line between them, each drifting its own way.
function diptych(ctx, a, b, k, still) {
  ctx.fillStyle = MATTE; ctx.fillRect(0, 0, W, H);
  const g = Math.round(Math.min(W, H) * 0.014);
  const boxes = WIDE ? [[0, 0, (W - g) / 2, H], [(W + g) / 2, 0, (W - g) / 2, H]] : [[0, 0, W, (H - g) / 2], [0, (H + g) / 2, W, (H - g) / 2]];
  [a, b].forEach((img, i) => {
    if (!img) return;
    const [x, y, w, h] = boxes[i], z = 1.02 + (still ? 0.02 : 0.05 * (i ? 1 - k : k)), s = Math.max(w / img.width, h / img.height) * z;
    const iw = img.width * s, ih = img.height * s, drift = still ? 0 : (k - 0.5) * (i ? -1 : 1) * (WIDE ? h : w) * 0.02;
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, x + (w - iw) / 2 + (WIDE ? 0 : drift), y + (h - ih) / 2 + (WIDE ? drift : 0), iw, ih);
    ctx.restore();
  });
}
function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
// The people in a big day, as large photos (up to six) that fill the space they're given, each with their name.
// Each photo arrives its own way (the style changes from one big day to the next): it pops up, slides in from the
// side, drops in and settles, or is unveiled from the bottom up like a curtain rising.
function portraits(ctx, who, imgs, box, t, tint, still, enter = 'pop', dir = 1) {
  const ppl = who.slice(0, 6), n = ppl.length, gap = Math.round(Math.min(box.w, box.h) * 0.04);
  if (!n) return;
  let best = { size: 0, cols: 1 };
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols), size = Math.min((box.w - (cols - 1) * gap) / cols, (box.h - (rows - 1) * gap) / rows);
    if (size > best.size) best = { size, cols };
  }
  const { size, cols } = best, rows = Math.ceil(n / cols), r = size * 0.07;
  const top = box.y + (box.h - (rows * size + (rows - 1) * gap)) / 2;
  ppl.forEach((m, i) => {
    const row = Math.floor(i / cols), inRow = Math.min(cols, n - row * cols), col = i % cols;
    const x0 = box.x + (box.w - (inRow * size + (inRow - 1) * gap)) / 2 + col * (size + gap), y0 = top + row * (size + gap);
    const a = still ? 1 : Math.min(1, Math.max(0, (t - 0.2 - i * 0.2) / 0.95));
    let dx = 0, dy = 0, sc = 1, rot = 0, fade = still ? 1 : ease(a * 2.2), open = 1;
    if (!still) {
      if (enter === 'pop') sc = 0.5 + 0.5 * backOut(a);
      else if (enter === 'slide') { dx = dir * (1 - ease(a)) * W * 0.55; rot = dir * (1 - ease(a)) * 0.08; }
      else if (enter === 'drop') { dy = -(1 - backOut(a)) * H * 0.45; rot = (i % 2 ? 1 : -1) * (1 - ease(a)) * 0.05; }
      else { open = ease(a); sc = 1.06 - 0.06 * ease(a); fade = 1; } // 'open'
    }
    if (!fade || !open) return;
    ctx.save(); ctx.globalAlpha *= fade;
    ctx.translate(x0 + size / 2 + dx, y0 + size / 2 + dy); ctx.rotate(rot); ctx.scale(sc, sc); ctx.translate(-size / 2, -size / 2);
    if (open < 1) { ctx.beginPath(); ctx.rect(-20, size * (1 - open), size + 40, size * open + 40); ctx.clip(); }
    ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 14;
    roundRect(ctx, 0, 0, size, size, r); ctx.fillStyle = `rgb(${tint.map((v) => Math.round(v * 0.6)).join(',')})`; ctx.fill();
    ctx.shadowColor = 'rgba(0,0,0,0)'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    ctx.save(); roundRect(ctx, 0, 0, size, size, r); ctx.clip();
    const img = imgs.get(m.photo);
    if (img) {
      const z = 1 + (still ? 0 : 0.05 * Math.min(1, t / 6)), s = Math.max(size / img.width, size / img.height) * z;
      ctx.drawImage(img, (size - img.width * s) / 2, (size - img.height * s) / 2, img.width * s, img.height * s);
    } else {
      ctx.fillStyle = '#fff'; ctx.font = `600 ${size * 0.5}px ${SERIF}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText((m.name || '?').trim().charAt(0).toUpperCase(), size / 2, size / 2);
    }
    // the name, on a soft shade at the bottom of the photo
    const g = ctx.createLinearGradient(0, size * 0.62, 0, size); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.62)');
    ctx.fillStyle = g; ctx.fillRect(0, size * 0.6, size, size * 0.4);
    ctx.restore();
    text(ctx, m.name || '', size / 2, size - Math.max(34, size * 0.085), Math.max(30, Math.round(size * 0.075)), { weight: 600, maxW: size - 30, shadow: true });
    roundRect(ctx, 0, 0, size, size, r); ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.stroke();
    ctx.restore();
  });
}
// A title block: a small spaced caption, the words in the book face, then smaller lines. Returns nothing; draws
// from top y, aligned left (x is the left edge) or centered (x is the middle).
function titleBlock(ctx, { eyebrow, head, sub, date, gold }, x, yMid, maxW, align, t, still, scale = 1) {
  const eb = Math.round(36 * scale), hs = Math.round((WIDE ? 112 : 120) * scale), ss = Math.round(52 * scale), ds = Math.round(40 * scale), gap = 26 * scale;
  ctx.font = `600 ${hs}px ${SERIF}`;
  const hh = wrap(ctx, head, maxW).length * hs * 1.04;
  ctx.font = `500 ${ss}px ${FONT}`;
  const sh = sub ? wrap(ctx, sub, maxW).length * ss * 1.2 : 0;
  const h = (eyebrow ? eb + gap : 0) + hh + (sh ? gap * 0.6 + sh : 0) + (date ? gap * 0.8 + ds : 0);
  let y = yMid - h / 2;
  const at = (d, len = 0.8) => (still ? 1 : ease((t - d) / len));
  const line = (str, size, o) => { const lines = wrap((ctx.font = `${o.weight} ${size}px ${o.font || FONT}`, ctx), str, maxW); lines.forEach((l, i) => { text(ctx, l, x, y + size * o.lh * (i + 0.5), size, { ...o, align, maxW: 99999 }); }); return lines.length * size * o.lh; };
  if (eyebrow) { ctx.save(); ctx.globalAlpha *= at(0.1); line(eyebrow.toUpperCase(), eb, { weight: 600, color: gold ? '#FFE3A0' : 'rgba(255,255,255,0.82)', spacing: `${Math.round(eb * 0.22)}px`, lh: 1, shadow: false }); ctx.restore(); y += eb + gap; }
  ctx.save(); ctx.globalAlpha *= at(0.35, 1); ctx.translate(0, (1 - at(0.35, 1)) * 24);
  line(head, hs, { weight: 600, font: SERIF, lh: 1.04 }); ctx.restore(); y += hh;
  if (sh) { y += gap * 0.6; ctx.save(); ctx.globalAlpha *= at(0.8); line(sub, ss, { weight: 500, lh: 1.2, color: 'rgba(255,255,255,0.92)' }); ctx.restore(); y += sh; }
  if (date) { y += gap * 0.8; ctx.save(); ctx.globalAlpha *= at(1); line(date, ds, { weight: 500, color: 'rgba(255,255,255,0.72)', spacing: '2px', lh: 1, shadow: false }); ctx.restore(); }
}
const longDay = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric' });

function drawSlide(ctx, s, t, env) {
  const { tint, imgs, still } = env;
  const k = still ? 0.5 : Math.min(1.3, t / s.dur); // 0 → 1 through the shot (and a little past it during the next transition)
  if (s.kind === 'photo') {
    const img = imgs.get(s.url);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    if (s.url2) diptych(ctx, img, imgs.get(s.url2), k, still);
    else if (img) moving(ctx, img, k, s.move);
    return;
  }
  if (s.kind === 'intro') {
    filmBg(ctx, k, tint);
    const a = still ? 1 : ease((t - 0.3) / 1.4);
    ctx.save(); ctx.globalAlpha *= a;
    const sc = still ? 1 : 1.04 - 0.04 * a;
    ctx.translate(W / 2, H * 0.45); ctx.scale(sc, sc); ctx.translate(-W / 2, -H * 0.45);
    text(ctx, s.name, W / 2, H * 0.45, WIDE ? 150 : 132, { font: SERIF, weight: 600, maxW: W - 200 });
    ctx.restore();
    const b = still ? 1 : ease((t - 1.1) / 1);
    ctx.save(); ctx.globalAlpha *= b;
    const lw = W * (WIDE ? 0.12 : 0.22) * b; ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fillRect(W / 2 - lw / 2, H * (WIDE ? 0.56 : 0.535), lw, 2);
    text(ctx, `OUR ${s.year}`, W / 2, H * (WIDE ? 0.62 : 0.575), WIDE ? 42 : 46, { weight: 600, spacing: '12px', color: 'rgba(255,255,255,0.85)', shadow: false });
    ctx.restore();
  } else if (s.kind === 'stats') {
    filmBg(ctx, k, tint);
    text(ctx, 'OUR YEAR TOGETHER', W / 2, H * (WIDE ? 0.24 : 0.2), WIDE ? 38 : 42, { weight: 600, spacing: '10px', color: 'rgba(255,255,255,0.82)', shadow: false });
    s.stats.forEach(([n, label], i) => {
      const x = WIDE ? W * (i + 0.5) / 4 : W / 2, y = WIDE ? H * 0.5 : H * 0.34 + i * 300, a = still ? 1 : ease((t - 0.3 - i * 0.3) / 0.9);
      ctx.save(); ctx.globalAlpha *= a;
      text(ctx, String(Math.round(n * (still ? 1 : ease((t - 0.3 - i * 0.3) / 1.8)))), x, y, WIDE ? 190 : 180, { font: SERIF, weight: 600, maxW: W / 4 });
      text(ctx, label.toUpperCase(), x, y + (WIDE ? 120 : 115), WIDE ? 34 : 38, { weight: 600, spacing: '6px', color: 'rgba(255,255,255,0.8)', maxW: WIDE ? W / 4 - 20 : W - 160, shadow: false });
      ctx.restore();
    });
  } else if (s.kind === 'month') {
    filmBg(ctx, k, tint);
    // The month in the book face, letter-spacing opening as it appears, with a hairline drawing out beneath it
    // and the year, small and spaced.
    const a = still ? 1 : ease((t - 0.1) / 0.7), b = still ? 1 : ease((t - 0.35) / 0.7);
    ctx.save(); ctx.globalAlpha *= a;
    text(ctx, s.label, W / 2, H * 0.48, WIDE ? 180 : 160, { font: SERIF, weight: 500, spacing: `${Math.round((still ? 1 : a) * 8)}px`, shadow: false });
    ctx.restore();
    ctx.save(); ctx.globalAlpha *= b;
    const lw = W * (WIDE ? 0.08 : 0.16) * b; ctx.fillStyle = 'rgba(255,236,200,0.6)'; ctx.fillRect(W / 2 - lw / 2, H * 0.48 + (WIDE ? 120 : 110), lw, 2);
    if (s.year) text(ctx, String(s.year), W / 2, H * 0.48 + (WIDE ? 170 : 160), WIDE ? 30 : 34, { weight: 600, spacing: '14px', color: 'rgba(255,255,255,0.6)', shadow: false });
    ctx.restore();
  } else if (s.kind === 'day' || s.kind === 'big') {
    // A day worth remembering: the people in it, big, beside the words. The year's really big moments (a new baby,
    // a wedding, a milestone) are announced on their own card; their photos follow.
    const big = s.kind === 'big';
    filmBg(ctx, k, tint, s.gold);
    const words = big ? { eyebrow: `${s.emoji}  ${s.big.eyebrow}`, head: s.big.head, sub: s.big.sub || '', date: /^Born /.test(s.big.sub || '') ? '' : longDay(s.date), gold: s.gold }
      : { eyebrow: `${s.emoji}  ${longDay(s.date)}`, head: s.title, gold: false };
    const who = s.who || [];
    if (!who.length) titleBlock(ctx, words, W / 2, H / 2, W - 240, 'center', t, still, big ? 1.15 : 1);
    else if (WIDE) {
      portraits(ctx, who, imgs, { x: W * 0.05, y: H * 0.09, w: W * 0.5, h: H * 0.82 }, t - (s.trLen ?? 0) * 0.5, tint, still, s.enter, s.dir);
      titleBlock(ctx, words, W * 0.6, H / 2, W * 0.35, 'left', t - 0.3, still, big ? 1 : 0.85);
    } else {
      portraits(ctx, who, imgs, { x: W * 0.06, y: H * 0.07, w: W * 0.88, h: H * 0.5 }, t - (s.trLen ?? 0) * 0.5, tint, still, s.enter, s.dir);
      titleBlock(ctx, words, W / 2, H * 0.78, W - 140, 'center', t - 0.3, still, big ? 0.95 : 0.8);
    }
  } else if (s.kind === 'outro') {
    filmBg(ctx, k, tint);
    const ppl = s.people.slice(0, WIDE ? 36 : 30), n = ppl.length;
    const cols = WIDE ? (n <= 6 ? n : n <= 16 ? Math.ceil(n / 2) : Math.ceil(n / 3)) : (n <= 4 ? 2 : n <= 9 ? 3 : n <= 16 ? 4 : 5);
    const rows = Math.ceil(n / Math.max(1, cols)), area = WIDE ? H * 0.56 : H * 0.5;
    const r = Math.max(30, Math.min(WIDE ? 120 : 130, (W - 200) / Math.max(1, cols) / 2 - 14, area / rows / 2 - 14)), top = H * (WIDE ? 0.1 : 0.2);
    ppl.forEach((m, i) => {
      const a = still ? 1 : Math.min(1, Math.max(0, (t - 0.2 - i * 0.08) / 0.8)); // each face pops up in turn
      if (!a) return;
      ctx.save(); ctx.globalAlpha *= ease(a * 2.5);
      const row = Math.floor(i / cols), col = i % cols, inRow = Math.min(cols, n - row * cols);
      const x = W / 2 + (col - (inRow - 1) / 2) * (r * 2 + 28), y = top + row * (r * 2 + 28) + r;
      faceCircle(ctx, imgs.get(m.photo), m.name, x, y, r * (still ? 1 : 0.4 + 0.6 * backOut(a)), tint);
      ctx.restore();
    });
    const a = still ? 1 : ease((t - 1) / 1.2);
    ctx.globalAlpha *= a;
    text(ctx, `Here's to ${s.next}`, W / 2, H * (WIDE ? 0.78 : 0.74), WIDE ? 112 : 112, { font: SERIF, weight: 600 });
    if (s.motto) text(ctx, `“${s.motto}”`, W / 2, H * (WIDE ? 0.9 : 0.84), WIDE ? 46 : 50, { font: SERIF, weight: 500, color: 'rgba(255,255,255,0.88)', maxW: W - 240 });
  }
}

// ───────── between shots ─────────
// Each cut gets its own transition, picked from the mix number (so what plays is what's saved). Two shots are
// never laid over each other: one fades out before the next fades in (through black, or through warm light), or
// they move side by side (a push, a rise, a slide-over, a wipe), or the old one zooms out of the way first.
// Months open from black and the year's big moments through warm light. With Reduce Motion, every cut is a plain
// fade through black.
// Between photos it's mostly clean cuts on the beat, with a quick push, rise, slide, wipe or zoom now and then.
const TR_LEN = { dip: 1, push: 0.85, rise: 0.85, slide: 0.95, zoom: 0.9, leak: 1.1, wipe: 0.9, cut: 0 };
const QUICK = 0.42;
const PHOTO_TR = ['cut', 'cut', 'push', 'cut', 'rise', 'cut', 'slide', 'cut', 'wipe', 'zoom'];
const ENTER = ['pop', 'slide', 'drop', 'open'];
function direct(slides, mix, still) {
  const r = rng((mix + 1) * 104729);
  let last = '', lastMove = '', e = Math.floor(r() * ENTER.length);
  slides.forEach((s, i) => {
    if (s.kind === 'day' || s.kind === 'big') s.enter = ENTER[e++ % ENTER.length];
    if (s.kind === 'photo') { let mv; do { mv = MOVES[Math.floor(r() * MOVES.length)]; } while (mv === lastMove); s.move = lastMove = mv; }
    s.dir = r() < 0.5 ? 1 : -1;
    let tr;
    if (i === 0 || s.kind === 'month' || s.kind === 'outro' || slides[i - 1].kind === 'stats' || slides[i - 1].kind === 'month' || s.kind === 'day') tr = 'dip';
    else if (s.kind === 'big') tr = 'leak';
    else if (s.kind === 'photo' && slides[i - 1].kind === 'photo') { do { tr = PHOTO_TR[Math.floor(r() * PHOTO_TR.length)]; } while (tr === last && tr !== 'cut'); }
    else tr = 'dip';
    if (still) tr = s.kind === 'photo' && slides[i - 1].kind === 'photo' ? 'cut' : 'dip';
    const quick = s.kind === 'photo' && slides[i - 1].kind === 'photo';
    s.tr = tr; s.trLen = tr === 'cut' ? 0 : Math.min(quick ? QUICK : TR_LEN[tr], s.dur * 0.6); last = tr;
  });
}
function transition(ctx, prev, cur, p, draw) {
  const e = smooth(p), tr = cur.tr || 'dip', dir = cur.dir || 1;
  const layer = (fn) => { ctx.save(); fn(); ctx.restore(); };
  if (tr === 'push' || tr === 'rise') { // side by side (or one above the other), the new shot pushing the old one off
    const x = tr === 'push' ? W : 0, y = tr === 'rise' ? H : 0;
    layer(() => { ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip(); ctx.translate(-dir * e * x, -e * y); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); draw(prev); });
    layer(() => { ctx.translate(dir * (1 - e) * x, (1 - e) * y); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip(); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); draw(cur); });
  } else if (tr === 'slide') { // the new shot slides over the old one, which sinks back a little
    layer(() => { ctx.translate(W / 2, H / 2); ctx.scale(1 - 0.06 * e, 1 - 0.06 * e); ctx.translate(-W / 2, -H / 2); draw(prev); ctx.fillStyle = `rgba(0,0,0,${0.5 * e})`; ctx.fillRect(0, 0, W, H); });
    layer(() => { ctx.translate(dir * (1 - e) * W, 0); ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = 60; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.shadowColor = 'transparent'; draw(cur); });
  } else if (tr === 'zoom') { // the old shot rushes toward you and fades away, then the new one settles in from a little closer
    if (p < 0.5) { const q = smooth(p * 2); layer(() => { ctx.translate(W / 2, H / 2); ctx.scale(1 + 0.25 * q, 1 + 0.25 * q); ctx.translate(-W / 2, -H / 2); draw(prev); }); ctx.fillStyle = `rgba(0,0,0,${q})`; ctx.fillRect(0, 0, W, H); }
    else { const q = smooth((p - 0.5) * 2); layer(() => { ctx.translate(W / 2, H / 2); ctx.scale(1.12 - 0.12 * q, 1.12 - 0.12 * q); ctx.translate(-W / 2, -H / 2); draw(cur); }); ctx.fillStyle = `rgba(0,0,0,${1 - q})`; ctx.fillRect(0, 0, W, H); }
  } else if (tr === 'wipe') { // a soft line of light sweeps across
    draw(prev);
    const x = dir > 0 ? e * W : (1 - e) * W;
    layer(() => { ctx.beginPath(); if (dir > 0) ctx.rect(0, 0, x, H); else ctx.rect(x, 0, W - x, H); ctx.clip(); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); draw(cur); });
    const g = ctx.createLinearGradient(x - 90, 0, x + 90, 0); g.addColorStop(0, 'rgba(255,240,220,0)'); g.addColorStop(0.5, `rgba(255,240,220,${0.55 * Math.sin(Math.PI * p)})`); g.addColorStop(1, 'rgba(255,240,220,0)');
    ctx.fillStyle = g; ctx.fillRect(x - 90, 0, 180, H);
  } else if (tr === 'leak') { // the old shot washes out into warm light, and the new one comes out of it
    const half = p < 0.5, q = half ? smooth(p * 2) : 1 - smooth((p - 0.5) * 2);
    draw(half ? prev : cur);
    ctx.fillStyle = `rgba(255,236,214,${0.92 * q})`; ctx.fillRect(0, 0, W, H);
    const x = W * (dir > 0 ? 0.15 + 0.7 * p : 0.85 - 0.7 * p);
    layer(() => {
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(x, H * 0.4, 0, x, H * 0.4, W * 0.75);
      g.addColorStop(0, `rgba(255,170,90,${0.6 * q})`); g.addColorStop(1, 'rgba(255,90,40,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    });
  } else { // 'dip': fade to black, then up from black
    if (p < 0.5) { draw(prev); ctx.fillStyle = `rgba(0,0,0,${smooth(p * 2)})`; } else { draw(cur); ctx.fillStyle = `rgba(0,0,0,${1 - smooth((p - 0.5) * 2)})`; }
    ctx.fillRect(0, 0, W, H);
  }
}

// ───────── music (made here, so there's nothing to license) ─────────
// Celebration music: original, upbeat party tracks (116 to 128 beats a minute) built from synthesized drums, bass,
// chords and a lead melody. Each track opens with a short build that drops into the full beat as the video gets
// going, then keeps cycling: 8 bars of the full beat with the hook, a 4-bar breather, and a 4-bar build (snare
// roll, rising whoosh, the sound opening up) into the next drop with a crash. The chords "pump" with the kick, like
// dance music. Notes are scheduled a couple of seconds ahead while the video plays, everything stops when the
// video does, and pausing the video pauses the music. A compressor on the end keeps every track about as loud.
const N = (name) => { const i = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[name[0]] + (name[1] === '#' ? 1 : name[1] === 'b' ? -1 : 0); const oct = Number(name.slice(-1)); return 440 * Math.pow(2, (i + (oct - 4) * 12 - 9) / 12); };
const CH = { C: ['C3', 'E3', 'G3', 'C4'], G: ['G2', 'B2', 'D3', 'G3'], Am: ['A2', 'C3', 'E3', 'A3'], F: ['F2', 'A2', 'C3', 'F3'], Em: ['E2', 'G2', 'B2', 'E3'], Dm: ['D3', 'F3', 'A3', 'D4'], D: ['D3', 'F#3', 'A3', 'D4'] };
// A melody bar is a list of [note, beats]; '-' is a rest. Each tune is 8 bars (the chords go round twice).
const M = (s) => s.trim().split(/\s*\|\s*/).map((bar) => bar.split(/\s+/).map((x) => { const [n, b] = x.split(':'); return [n === '-' ? '' : n, Number(b)]; }));
export const STYLES = {
  anthem: { label: 'Party anthem', bpm: 128, prog: ['C', 'G', 'Am', 'F'], kit: 'house', keys: 'saw', bass: 'offbeat', lead: 'saw',
    tunes: [M('E5:.5 E5:.5 G5:.5 E5:.5 -:.5 C5:.5 D5:.5 E5:.5 | D5:.5 D5:.5 G5:.5 D5:.5 -:.5 B4:.5 C5:.5 D5:.5 | C5:.5 C5:.5 E5:.5 C5:.5 -:.5 A4:.5 B4:.5 C5:.5 | A4:.5 C5:.5 F5:1 E5:1 D5:1 | E5:.5 E5:.5 G5:.5 E5:.5 -:.5 G5:.5 A5:.5 G5:.5 | G5:.5 F5:.5 D5:.5 B4:.5 -:.5 D5:.5 E5:.5 F5:.5 | E5:.5 C5:.5 A4:.5 C5:.5 E5:1 A5:1 | G5:1.5 F5:.5 E5:1 -:1'),
      M('G5:1 C6:.5 B5:.5 G5:1 E5:1 | D6:1 B5:.5 A5:.5 G5:2 | C6:1 A5:.5 G5:.5 E5:1 A5:1 | F5:.5 G5:.5 A5:1 C6:2 | G5:1 C6:.5 B5:.5 G5:1 E5:1 | D6:.5 C6:.5 B5:.5 A5:.5 G5:2 | E5:.5 G5:.5 A5:1 C6:1 B5:1 | A5:1 G5:1 F5:.5 E5:.5 D5:1')] },
  disco: { label: 'Disco night', bpm: 120, prog: ['Am', 'Dm', 'G', 'C'], kit: 'disco', keys: 'strings', bass: 'octave', lead: 'bell',
    tunes: [M('A4:.5 C5:.5 E5:.5 A5:.5 G5:.5 E5:.5 -:.5 C5:.5 | D5:.5 F5:.5 A5:.5 D6:.5 C6:.5 A5:.5 -:.5 F5:.5 | G5:.5 B5:.5 D6:1 B5:.5 G5:.5 D5:1 | E5:.5 G5:.5 C6:1.5 -:.5 B5:.5 G5:.5 | A5:1 G5:.5 E5:.5 A5:1 C6:1 | D6:1 C6:.5 A5:.5 F5:2 | G5:.5 A5:.5 B5:.5 D6:.5 B5:1 G5:1 | C6:2 -:1 E5:.5 G5:.5'),
      M('E6:1.5 D6:.5 C6:1 A5:1 | F5:.5 A5:.5 D6:1.5 C6:.5 A5:1 | B5:1 D6:1 G6:1 F6:.5 D6:.5 | E6:2 C6:1 -:1 | E6:1.5 D6:.5 C6:1 E6:1 | F6:1 E6:.5 D6:.5 A5:2 | B5:.5 C6:.5 D6:1 G5:1 B5:1 | C6:3 -:1')] },
  pop: { label: 'Feel-good pop', bpm: 116, prog: ['G', 'D', 'Em', 'C'], kit: 'pop', keys: 'piano', bass: 'eighths', lead: 'pluck',
    tunes: [M('B4:.5 D5:.5 G5:1 F#5:.5 G5:.5 D5:1 | A4:.5 D5:.5 F#5:1 E5:.5 F#5:.5 D5:1 | G4:.5 B4:.5 E5:1 D5:.5 E5:.5 B4:1 | C5:.5 E5:.5 G5:1.5 F#5:.5 E5:.5 D5:.5 | B4:.5 D5:.5 G5:1 A5:.5 B5:.5 G5:1 | A5:1 F#5:.5 D5:.5 A5:1 F#5:1 | G5:.5 F#5:.5 E5:1 B4:1 E5:1 | E5:1 D5:1 -:2'),
      M('D6:1 B5:1 G5:.5 A5:.5 B5:1 | A5:1 F#5:1 D5:2 | E5:.5 G5:.5 B5:1 E6:1 D6:1 | C6:1.5 B5:.5 A5:1 G5:1 | D6:1 B5:1 G5:.5 A5:.5 B5:1 | C6:.5 B5:.5 A5:1 F#5:1 D5:1 | E5:.5 F#5:.5 G5:1 B5:1 E6:1 | D6:2 -:2')] },
  stadium: { label: 'Big finish', bpm: 124, prog: ['Am', 'F', 'C', 'G'], kit: 'stomp', keys: 'brass', bass: 'drive', lead: 'brass',
    tunes: [M('E5:1 E5:.5 E5:.5 A5:1 G5:1 | F5:1 F5:.5 F5:.5 C6:1 A5:1 | G5:1 G5:.5 G5:.5 E5:1 C5:1 | D5:1.5 E5:.5 G5:2 | E5:1 E5:.5 E5:.5 A5:1 B5:1 | C6:1 A5:.5 F5:.5 C6:1 A5:1 | G5:.5 A5:.5 G5:.5 E5:.5 G5:1 C6:1 | B5:2 D6:2'),
      M('A5:2 C6:1 B5:1 | A5:2 F5:2 | G5:1 C6:1 E6:1 D6:1 | B5:3 -:1 | A5:1 C6:1 E6:2 | F6:1 E6:1 C6:2 | E6:1 D6:1 C6:1 G5:1 | B5:2 D6:2')] },
};
// Names saved by earlier versions of the app (their gentler tunes were replaced by these).
const OLD_STYLES = { calm: 'pop', piano: 'pop', musicbox: 'pop', hopeful: 'stadium', celebrate: 'anthem', upbeat: 'anthem', fast: 'anthem', acoustic: 'pop', nostalgic: 'disco', hymn: 'stadium', spiritual: 'stadium' };
export const styleKey = (k) => (STYLES[k] ? k : OLD_STYLES[k] || null);
export const DEFAULT_STYLE = 'anthem';

// opts.from: start this many bars in (a preview starts at the first drop); opts.all: schedule everything now
// (for rendering offline).
export function music(ac, out, seconds, style, opts = {}) {
  const S_ = STYLES[styleKey(style)] || STYLES[DEFAULT_STYLE], beat = 60 / S_.bpm, bar = beat * 4, start = ac.currentTime + 0.08;
  const end = start + seconds;
  // master: compressor (glues it together, evens out the loudness) → volume with a fade at the end
  const master = ac.createGain(); master.gain.value = 0.0001; master.connect(out);
  master.gain.setTargetAtTime(0.8, start, 0.05);
  master.gain.setTargetAtTime(0.0001, start + Math.max(1, seconds - 2), 0.6);
  const comp = ac.createDynamicsCompressor(); comp.threshold.value = -16; comp.knee.value = 6; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.14; comp.connect(master);
  const drums = ac.createGain(); drums.gain.value = 0.9; drums.connect(comp);
  // the music bus: an opening filter (for the builds) and the pump (ducks a little on every kick)
  const sweep = ac.createBiquadFilter(); sweep.type = 'lowpass'; sweep.frequency.value = 18000; sweep.Q.value = 0.8; sweep.connect(comp);
  const pump = ac.createGain(); pump.gain.value = 1; pump.connect(sweep);
  const bus = ac.createGain(); bus.gain.value = 0.55; bus.connect(pump);
  const leadBus = ac.createGain(); leadBus.gain.value = 0.5; leadBus.connect(sweep);
  // a little room on the claps and the lead
  const len = Math.round(ac.sampleRate * 1.6), ir = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 4); }
  const room = ac.createConvolver(), wet = ac.createGain(); room.buffer = ir; wet.gain.value = 0.22; room.connect(wet); wet.connect(comp);
  const noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); { const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }

  // Filters are shared (one per sound and setting) rather than built for every note, to keep the work light on phones.
  const shared = new Map();
  const filt = (type, fq, q, dest) => {
    const key = `${type}${fq}|${q}|${dest === drums ? 'd' : dest === bus ? 'b' : dest === leadBus ? 'l' : dest === room ? 'r' : 'x'}`;
    if (!shared.has(key)) { const f = ac.createBiquadFilter(); f.type = type; f.frequency.value = fq; f.Q.value = q; f.connect(dest); shared.set(key, f); }
    return shared.get(key);
  };
  const env = (g, t, peak, attack, decay) => { g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay); };
  const tone = (f, t, dur, peak, wave, dest, { attack = 0.005, detune = 0, cutoff = 0, q = 1 } = {}) => {
    const o = ac.createOscillator(), g = ac.createGain(); o.type = wave; o.frequency.value = f; if (detune) o.detune.value = detune;
    o.connect(g); g.connect(cutoff ? filt('lowpass', cutoff, q, dest) : dest); env(g, t, peak, attack, dur); o.start(t); o.stop(t + attack + dur + 0.05);
  };
  const hit = (t, { hp = 0, bp = 0, lp = 0, dur = 0.05, peak = 0.3, dest = drums, rate = 1 } = {}) => {
    const s = ac.createBufferSource(), g = ac.createGain(); s.buffer = noise; s.playbackRate.value = rate;
    s.connect(g); g.connect(hp ? filt('highpass', hp, 0.7, dest) : bp ? filt('bandpass', bp, 1, dest) : lp ? filt('lowpass', lp, 0.7, dest) : dest); env(g, t, peak, 0.001, dur); s.start(t, Math.random() * 0.4); s.stop(t + dur + 0.05);
  };
  // drums
  const kick = (t, big = 1) => {
    const o = ac.createOscillator(), g = ac.createGain(); o.frequency.setValueAtTime(160, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.11);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(1.0 * big, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
    o.connect(g); g.connect(drums); o.start(t); o.stop(t + 0.4);
    hit(t, { hp: 2500, dur: 0.012, peak: 0.25 }); // the click
    pump.gain.setValueAtTime(0.35, t); pump.gain.linearRampToValueAtTime(1, t + beat * 0.75);
  };
  const clap = (t, peak = 0.55) => { [0, 0.011, 0.022].forEach((d, k) => hit(t + d, { bp: 1400, dur: k === 2 ? 0.16 : 0.012, peak })); hit(t + 0.022, { bp: 1400, dur: 0.18, peak: peak * 0.5, dest: room }); };
  const snare = (t, peak = 0.35) => { hit(t, { hp: 900, dur: 0.12, peak }); tone(200, t, 0.08, peak * 0.6, 'triangle', drums); };
  const hat = (t, open = false, peak = 0.14) => hit(t, { hp: 7500, dur: open ? 0.2 : 0.035, peak });
  const tom = (t, f) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.6, t + 0.25); env(g, t, 0.55, 0.002, 0.3); o.connect(g); g.connect(drums); o.start(t); o.stop(t + 0.35); };
  const crash = (t) => { hit(t, { hp: 4500, dur: 1.8, peak: 0.28 }); hit(t, { hp: 3000, dur: 1.2, peak: 0.12, dest: room }); };
  const riser = (t, len) => { // a rising whoosh into the drop
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = noise; s.loop = true;
    f.type = 'bandpass'; f.Q.value = 1.4; f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(7000, t + len);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + len); g.gain.linearRampToValueAtTime(0.0001, t + len + 0.05);
    s.connect(f); f.connect(g); g.connect(comp); s.start(t); s.stop(t + len + 0.1);
  };
  // instruments
  const saw = (f, t, dur, peak, dest = bus, cutoff = 2600) => [-12, 12].forEach((d) => tone(f, t, dur, peak / 1.7, 'sawtooth', dest, { detune: d, cutoff, attack: 0.008 }));
  const keys = (fs, t, dur, kind) => {
    if (kind === 'saw') fs.forEach((f) => saw(f * 2, t, dur, 0.2));
    else if (kind === 'strings') fs.forEach((f) => saw(f * 2, t, dur, 0.16, bus, 3800));
    else if (kind === 'brass') fs.forEach((f) => { saw(f * 2, t, dur, 0.22, bus, 1800); tone(f * 2, t, dur, 0.08, 'square', bus, { cutoff: 1400 }); });
    else fs.forEach((f) => [[2, 0.22], [4, 0.09]].forEach(([m, w]) => tone(f * m, t, dur + 0.2, w, m === 2 ? 'triangle' : 'sine', bus, { attack: 0.003 }))); // bright piano
  };
  const lead = (f, t, dur, kind) => {
    if (kind === 'saw') { saw(f, t, dur, 0.34, leadBus, 4200); tone(f * 2, t, dur * 0.6, 0.04, 'square', leadBus, { cutoff: 5000 }); }
    else if (kind === 'bell') { tone(f, t, Math.max(0.5, dur), 0.32, 'triangle', leadBus); tone(f * 2, t, 0.6, 0.1, 'sine', leadBus); tone(f * 3.01, t, 0.25, 0.05, 'sine', leadBus); }
    else if (kind === 'brass') { saw(f, t, dur, 0.38, leadBus, 2400); }
    else { tone(f, t, Math.min(0.45, dur + 0.15), 0.4, 'triangle', leadBus, { attack: 0.002 }); tone(f * 2, t, 0.18, 0.1, 'square', leadBus, { cutoff: 3500, attack: 0.002 }); } // pluck
    tone(f, t, Math.max(0.3, dur), 0.05, 'sine', room);
  };
  const bassNote = (f, t, dur, peak = 0.55) => { tone(f, t, dur, peak, 'sawtooth', bus, { cutoff: 520, q: 2, attack: 0.004 }); tone(f / 2, t, dur, peak * 0.6, 'sine', bus); };

  // One bar. b counts bars from the very start; the shape of the track repeats every 16 bars after a 2-bar opening.
  const playBar = (b, t0) => {
    const intro = b < 2, c = (b - 2) % 16, part = intro ? 'intro' : c < 8 ? 'drop' : c < 12 ? 'break' : 'build';
    const name = S_.prog[(intro ? b : b - 2) % S_.prog.length], ch = CH[name].map(N), at = (n) => t0 + n * beat;
    // the opening and the builds open the sound up as they go
    const f0 = part === 'intro' ? 350 + b * 1200 : part === 'build' ? 600 * Math.pow(2.2, c - 12) : 18000, f1 = part === 'intro' ? 1600 + b * 6000 : part === 'build' ? 600 * Math.pow(2.2, c - 11) : 18000;
    sweep.frequency.setValueAtTime(f0, t0); sweep.frequency.exponentialRampToValueAtTime(Math.min(18000, f1), t0 + bar - 0.01);
    if (b === 2 || (!intro && c === 0)) crash(t0);
    if ((b === 0) || (!intro && c === 12)) riser(t0, (b === 0 ? 2 : 4) * bar);
    // drums
    const kit = S_.kit;
    if (part === 'drop') {
      for (let n = 0; n < 4; n++) {
        if (kit === 'pop') { if (n === 0 || n === 2) kick(at(n)); if (n === 1) kick(at(1.5), 0.8); }
        else if (kit === 'stomp') { if (n === 0 || n === 2) kick(at(n), 1.1); if (n === 2) kick(at(2.5), 0.7); }
        else kick(at(n));
        if (n % 2) { clap(at(n)); if (kit === 'pop' || kit === 'stomp') snare(at(n), 0.25); }
        if (kit === 'house' || kit === 'disco') hat(at(n + 0.5), true, 0.12);
        if (kit === 'disco' || kit === 'pop') [0, 0.25, 0.5, 0.75].forEach((x) => hat(at(n + x), false, x ? 0.06 : 0.09));
        else hat(at(n), false, 0.07);
      }
      if (kit === 'stomp' && c % 4 === 3) [3, 3.25, 3.5, 3.75].forEach((x, k) => tom(at(x), 180 - k * 25));
    } else if (part === 'break') {
      clap(at(1), 0.3); clap(at(3), 0.3); [0, 1, 2, 3].forEach((n) => hat(at(n + 0.5), false, 0.06));
    } else { // intro and build: kick on the beat, then a snare roll that speeds up
      const k = part === 'intro' ? b : c - 12, last = part === 'intro' ? 1 : 3;
      if (part === 'build' || b === 1) for (let n = 0; n < 4; n++) kick(at(n), 0.7);
      const step = k >= last ? 0.25 : k >= last - 1 ? 0.5 : 1;
      for (let x = 0; x < 4; x += step) snare(at(x), 0.08 + 0.22 * ((k + x / 4) / (last + 1)));
    }
    // bass
    if (part === 'drop' || part === 'build') {
      const root = ch[0] / 2;
      if (S_.bass === 'offbeat') [0.5, 1.5, 2.5, 3.5].forEach((x) => bassNote(root, at(x), beat * 0.42));
      else if (S_.bass === 'octave') for (let x = 0; x < 4; x += 0.5) bassNote(x % 1 ? root * 2 : root, at(x), beat * 0.4);
      else if (S_.bass === 'eighths') for (let x = 0; x < 4; x += 0.5) bassNote(root, at(x), beat * 0.4, x % 1 ? 0.4 : 0.55);
      else [0, 0.75, 1.5, 2, 2.75, 3.5].forEach((x) => bassNote(root, at(x), beat * 0.5)); // drive
    } else if (part === 'break') bassNote(ch[0] / 2, at(0), bar * 0.9, 0.4);
    // chords
    const notes = ch.slice(0, 3);
    if (part === 'break' || part === 'intro') keys(notes, t0, bar * 0.95, S_.keys === 'piano' ? 'piano' : 'strings');
    else if (S_.keys === 'saw' || S_.keys === 'brass') [0.5, 1.5, 2.5, 3.5].forEach((x) => keys(notes, at(x), beat * 0.35, S_.keys));
    else if (S_.keys === 'strings') { keys(notes, t0, bar * 0.9, 'strings'); [1.5, 3.5].forEach((x) => keys(notes, at(x), beat * 0.2, 'piano')); }
    else [0, 0.75, 1.5, 2.5, 3.25].forEach((x) => keys(notes, at(x), beat * 0.3, 'piano'));
    // the hook, on the drops (the second time round, the higher one)
    if (part === 'drop') {
      const cycle = Math.floor((b - 2) / 16), tune = S_.tunes[cycle % S_.tunes.length], bars = tune[c % tune.length] || [];
      let x = 0; bars.forEach(([n, beats]) => { if (n) lead(N(n), at(x), beats * beat * 0.85, S_.lead); x += beats; });
    }
  };
  let b = opts.from || 0, next = start, stopped = false;
  const fill = (ahead) => { if (stopped) return; while (next < ac.currentTime + ahead && next < end) { playBar(b++, next); next += bar; } };
  if (opts.all) { fill(seconds + 1); return () => {}; }
  fill(2.5);
  const timer = setInterval(() => fill(2.5), 400);
  return () => { stopped = true; clearInterval(timer); master.gain.cancelScheduledValues(ac.currentTime); master.gain.setTargetAtTime(0.0001, ac.currentTime, 0.15); };
}

// ───────── the player ─────────
// ───────── songs ─────────
// Anyone in the family can add a song (an MP3 or M4A file, for example from the Files app). It's uploaded to the
// family, so everyone in the circle sees it in the music list for their own videos too. It plays under the video,
// repeats if it's shorter, and fades out at the end. Each song is downloaded once per phone and kept there.
// (Older versions kept one song on the phone only: that one still shows, as "on this phone".)
const SONG_MAX = 40 * 1024 * 1024;
async function famSongData(sg) {
  const key = `./__fam/${sg.id}`;
  try { const r = await (await caches.open(SONG_CACHE)).match(key); if (r) return await r.arrayBuffer(); } catch (e) {}
  const res = await fetch(sg.url);
  if (!res.ok) throw new Error('song ' + res.status);
  const data = await res.arrayBuffer();
  try { await (await caches.open(SONG_CACHE)).put(key, new Response(data.slice(0), { headers: { 'content-type': sg.type || 'audio/mpeg' } })); } catch (e) {}
  return data;
}
const SONG_CACHE = 'oc-yr-music', SONG_KEY = './__song';
async function savedSong() {
  try { const r = await (await caches.open(SONG_CACHE)).match(SONG_KEY); return r ? { name: decodeURIComponent(r.headers.get('x-name') || 'Your song'), data: await r.arrayBuffer() } : null; } catch (e) { return null; }
}
async function keepSong(file) {
  try { await (await caches.open(SONG_CACHE)).put(SONG_KEY, new Response(file, { headers: { 'x-name': encodeURIComponent(file.name), 'content-type': file.type || 'audio/mpeg' } })); } catch (e) {}
}
export function playSong(ac, out, seconds, buf, from = 0) {
  const start = ac.currentTime + 0.1, end = start + seconds, g = ac.createGain();
  g.connect(out);
  g.gain.setValueAtTime(0.0001, start); g.gain.linearRampToValueAtTime(0.9, start + 1.2);
  g.gain.setValueAtTime(0.9, Math.max(start + 1.3, end - 3)); g.gain.linearRampToValueAtTime(0.0001, end);
  const src = ac.createBufferSource(); src.buffer = buf; src.loop = buf.duration < seconds; src.connect(g);
  src.start(start, buf.duration ? from % buf.duration : 0); src.stop(end + 0.1);
  return () => { try { g.gain.cancelScheduledValues(ac.currentTime); g.gain.setTargetAtTime(0.0001, ac.currentTime, 0.15); src.stop(ac.currentTime + 0.6); } catch (e) {} };
}

export async function openYearVideo(app) {
  const st = app.state, now = new Date();
  const years = [now.getFullYear(), now.getFullYear() - 1];
  let year = now.getMonth() <= 1 ? years[1] : years[0]; // in January and February, last year is the one to look back on
  const tint = theme(st.circle?.theme).light.tint;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const saved = (k, d) => { try { return localStorage.getItem(k) || d; } catch (e) { return d; } };
  const keep = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };
  let length = Number(saved('oc-yr-length', '180')), wide = saved('oc-yr-shape', 'tv') === 'tv', style = saved('oc-yr-music', DEFAULT_STYLE);
  if (style !== 'off' && style !== 'own' && !/^fam:/.test(style)) style = styleKey(style) || DEFAULT_STYLE;
  let song = null; // { name, data, buf } the song kept on this phone (older versions)
  const fam = new Map(); // the family's songs: id → { id, title, url, path, by, at, type, data, buf }
  const isSong = () => style === 'own' || /^fam:/.test(style);
  const cur = () => (style === 'own' ? song : /^fam:/.test(style) ? fam.get(style.slice(4)) || null : null);
  let stopMusic = null;
  if (!LENGTHS.includes(length)) length = 180;
  const seg = (name, opts, on) => `<div class="seg yr-seg" role="radiogroup" aria-label="${name}" data-on="${on}" style="--n:${opts.length}">${opts.map(([v, l]) => `<button type="button" role="radio" aria-checked="${String(v) === String(on)}" data-${name.toLowerCase()}="${v}">${l}</button>`).join('')}</div>`;
  const wrap = document.createElement('div');
  wrap.className = 'yr-wrap';
  wrap.innerHTML = `<div class="yr" role="dialog" aria-modal="true" aria-label="Year in review">
    <div class="yr-top">
      <button class="yr-back" data-x aria-label="Back to Our Circle">${icon('back', 18)} Back</button>
      <label class="sr" for="yr-year">Year</label>
      <select id="yr-year" class="select-pill">${years.map((y) => `<option value="${y}" ${y === year ? 'selected' : ''}>${y}</option>`).join('')}</select>
      <span class="grow"></span>
      <label class="sr" for="yr-music">Music</label>
      <select id="yr-music" class="select-pill" aria-label="Music"></select>
    </div>
    <div class="yr-opts">
      ${seg('Length', LENGTHS.map((v) => [v, `${v / 60} min`]), length)}
      ${seg('Shape', [['tv', 'TV'], ['phone', 'Phone']], wide ? 'tv' : 'phone')}
      <button type="button" class="yr-songbtn" data-mix>${icon('refresh', 15)} <span>Make a new mix</span></button>
      <label class="yr-songbtn" for="yr-song">♪ <span>Add a song for the family</span><input type="file" accept="audio/*,.mp3,.m4a,.aac,.wav" id="yr-song" class="sr"></label>
      <button type="button" class="yr-songbtn" data-unsong hidden>Remove song</button>
      <button type="button" class="yr-songbtn" data-sync hidden>♪ <span>Match video to song</span></button>
      <button type="button" class="yr-songbtn" data-suno>✦ <span>Write a song with Suno</span></button>
    </div>
    <div class="yr-stage"><canvas aria-label="Year in review video"></canvas><p class="yr-status" aria-live="polite"></p></div>
    <div class="yr-actions">
      <button class="btn ghost" data-play>${icon('next', 16)} Play</button>
      <button class="btn ghost" data-over hidden aria-label="Start over">${icon('refresh', 16)}</button>
      <div class="yr-skip"><button class="btn ghost" data-skip="-1" hidden>${icon('back', 16)} Back a month</button><button class="btn ghost" data-skip="1" hidden>Next month ${icon('next', 16)}</button></div>
      <button class="btn ghost" data-full>${icon('expand', 16)} Full screen</button>
      <button class="btn" data-save>${icon('download', 16)} Save video</button>
    </div>
    <div class="yr-ready" hidden>
      <b>Your video is ready</b>
      <div class="yr-ready-btns">
        <button class="btn" data-out="share">${icon('download', 16)} <span>Save to Photos</span></button>
        <button class="btn ghost" data-out="download">${icon('download', 16)} Download</button>
        <button class="btn ghost" data-out="album">${icon('album', 16)} <span>Put in family album</span></button>
      </div>
      <p class="yr-ready-note"></p>
    </div>
    <details class="yr-help"><summary>Make your own song for the video</summary>
      <ol>
        <li>Tap <b>Write a song with Suno</b>. Tick the big days, trips and activities the song should highlight, and tap <b>New prompt</b> until you like it.</li>
        <li>Tap <b>Copy prompt</b>, then <b>Open Suno</b>, and paste it into the song description. Come back, tap <b>Copy style</b>, and paste it into <b>Styles</b>. Tap <b>Create</b>. Suno needs its own account, and its free plan makes a few songs a day.</li>
        <li>Download the song you like from Suno, then tap <b>Add a song for the family</b> here and pick it. Everyone in the family can use it.</li>
        <li>With the song picked in the music list, tap <b>Match video to song</b>. Tap <b>Play the song</b>, and tap <b>Now</b> as each big day is sung (or <b>Not in the song</b>), then <b>Save</b>. The video now runs as long as the song, each big day on its line. Once is enough: it works for the whole family.</li>
        <li>Tap <b>Make a new mix</b> for different photos around the same big days, then <b>Save video</b> for each one you want to keep.</li>
      </ol>
    </details>
    <details class="yr-help"><summary>Watch it on your TV</summary>
      <p><b>Best: save it first.</b> Tap Save video and wait for it to record, then tap <b>Save to Photos</b> and choose <b>Save Video</b>. Open it in Photos, tap the AirPlay icon and pick your Apple TV or AirPlay TV. It plays smoothly at full quality, and anyone in the room can watch it again later.</p>
      <p><b>Play it straight from here:</b> on iPhone, open Control Center, tap <b>Screen Mirroring</b> and pick your TV, then turn your phone sideways and tap Full screen or Play. On Android, use <b>Cast</b> or <b>Smart View</b> from the quick settings. On a computer, plug into the TV or use Chrome's <b>Cast</b>, then Full screen.</p>
      <p>Anyone in the family can make and play this video. Pick <b>TV</b> for a television and <b>Phone</b> for a video to text.</p>
    </details>
  </div>`;
  document.body.appendChild(wrap);
  const canvas = wrap.querySelector('canvas'), ctx = canvas.getContext('2d'), status = wrap.querySelector('.yr-status');
  const playBtn = wrap.querySelector('[data-play]'), saveBtn = wrap.querySelector('[data-save]'), fullBtn = wrap.querySelector('[data-full]');
  const overBtn = wrap.querySelector('[data-over]');
  let show = null, raf = 0, ac = null, recording = null, alive = true, nowT = 0;
  let playing = false, paused = false, t0 = 0, tick = () => {};
  // Photos shown in earlier mixes, per circle and year, remembered on this phone so the next mix (today or
  // another day) starts with ones not seen yet. avoid: the list as it was when this mix was made.
  const seenKey = () => `oc-yr-seen:${st.cid}:${year}`;
  const seenGet = () => { try { return new Set(JSON.parse(localStorage.getItem(seenKey()) || '[]')); } catch (e) { return new Set(); } };
  let avoid = null;
  let mix = 0, made = null; // made: the finished video file for the current settings, kept so it can be saved several ways // playing: started and not finished; paused: on hold
  const env = { tint, imgs: new Map(), still, clock: 0, tainted: false };
  const years_ = new Map(); // what happened, per year (fetched once)

  const prepare = async () => {
    cancelAnimationFrame(raf); stopMusic?.(); stopMusic = null; playing = paused = false; nowT = 0; ac?.resume?.(); buttons(); playBtn.disabled = saveBtn.disabled = true;
    setMade(null);
    setShape(wide); canvas.width = W; canvas.height = H; canvas.style.aspectRatio = `${W} / ${H}`;
    wrap.querySelector('.yr').classList.toggle('wide', wide);
    status.textContent = 'Gathering your year…';
    // the book face for the titles (loaded in the background when the app opened)
    await Promise.race([Promise.all(['600 100px "Cormorant Garamond"', '500 100px "Cormorant Garamond"'].map((x) => document.fonts?.load(x))), new Promise((r) => setTimeout(r, 2500))]).catch(() => {});
    if (!years_.has(year)) years_.set(year, await gather(app, year));
    const data = years_.get(year);
    // Matched to the song: the video runs as long as the song, with each big day on its tap.
    const mk = matched();
    let target = length;
    if (mk) target = (await decodeSong().catch(() => null))?.duration || mk.dur || length;
    syncLook(mk);
    show = plan(app, year, data, target, mix, avoid, mk ? 1.4 : 1);
    const urls = [...new Set([...show.slides.filter((s) => s.kind === 'photo').map((s) => s.url), ...show.slides.map((s) => s.bgUrl).filter(Boolean), ...Object.values(st.members).map((m) => m.photo && safeUrl(m.photo)).filter(Boolean)])].filter((u) => !env.imgs.has(u));
    let done = 0;
    await Promise.all(urls.map(async (u) => { const img = await loadImg(u, env); if (img) env.imgs.set(u, img); status.textContent = `Getting photos ready… ${++done} of ${urls.length}`; }));
    if (!alive) return;
    // Skip any photo that couldn't be loaded (deleted, or offline).
    show.slides = show.slides.filter((x) => x.kind !== 'photo' || env.imgs.has(x.url));
    // Two photos in a row that don't fit the screen's shape share it (see diptych).
    const odd = (u) => { const im = env.imgs.get(u); if (!im) return false; const r = (im.width / im.height) / (W / H); return WIDE ? r < 0.8 : r > 1.25; };
    show.slides = show.slides.reduce((out, x) => {
      const p = out[out.length - 1];
      if (x.kind === 'photo' && p?.kind === 'photo' && !p.url2 && odd(p.url) && odd(x.url)) { p.url2 = x.url; p.dur = x.dur * 1.6; }
      else out.push(x);
      return out;
    }, []);
    let thin = [];
    if (mk) { show.slides = fitToSong(show.slides, mk.at, target, mix ? { rand: rng(mix * 31337 + 7), avoid } : {}); thin = show.slides.thin; }
    direct(show.slides, mix, still);
    let at = 0; show.slides.forEach((x) => { x.start = at; at += x.dur; }); show.total = at;
    const whole = Math.round(show.total), mins = Math.floor(whole / 60), secs = whole % 60;
    const runs = `${mins ? mins + ' min ' : ''}${secs ? secs + ' sec' : ''}`.trim();
    status.textContent = !(data.albums.length || data.days.length) ? `Nothing from ${year} yet. Share albums and add big days, and they'll show up here.`
      : mk ? `${runs}, matched to the song.${thin.length ? ` Add photos from ${join(thin)} to fill the song there.` : ''}` : show.total < length - 20 ? `${runs}. That's everything from ${year} so far; add more albums for a longer video.` : runs;
    playBtn.disabled = false; saveBtn.disabled = env.tainted;
    buttons();
    frame(Math.min(2, show.total - 0.01)); // show the title, not a blank screen, until Play
    if (env.tainted) status.textContent += '. Saving needs a one-time setting (see the Our Circle setup guide).';
  };
  const frame = (t) => {
    env.clock = t;
    const ss = show.slides;
    let i = ss.findIndex((s) => t < s.start + s.dur); if (i < 0) i = ss.length - 1;
    const s = ss[i], local = t - s.start;
    const draw = (x) => { ctx.save(); ctx.globalAlpha = 1; drawSlide(ctx, x, x === s ? local : x.dur + local, env); ctx.restore(); };
    ctx.save(); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    if (i > 0 && local < (s.trLen ?? FADE)) transition(ctx, ss[i - 1], s, local / (s.trLen ?? FADE), draw); else draw(s);
    ctx.restore();
    finish(ctx, t, env.still);
  };
  wrap._peek = { frame: (t) => frame(t), show: () => show, now: () => nowT }; // for checking frames by hand in the browser console
  // The music for the rest of the video from a point in it (a skip starts it again from there).
  const startMusic = (from) => {
    stopMusic?.(); stopMusic = null;
    const rest = Math.max(1, show.total - from);
    if (isSong()) { if (cur()?.buf) { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); stopMusic = playSong(ac, recording?.audioOut || ac.destination, rest, cur().buf, from); } }
    else if (style !== 'off') { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); stopMusic = music(ac, recording?.audioOut || ac.destination, rest, style); }
  };
  let onEndNow = null, musicStale = false;
  const play = (onEnd, from = 0) => new Promise(async (resolve) => {
    if (isSong()) await decodeSong().catch(() => null);
    cancelAnimationFrame(raf);
    onEndNow = onEnd || null; musicStale = false;
    startMusic(from); ac?.resume?.();
    t0 = performance.now() - from * 1000; paused = false; playing = true;
    tick = () => {
      if (paused) return;
      const t = (performance.now() - t0) / 1000;
      if (t >= show.total) { nowT = show.total - 0.01; frame(nowT); playing = false; buttons(); onEnd?.(); resolve(); return; }
      nowT = t; frame(t); raf = requestAnimationFrame(tick);
    };
    buttons();
    tick();
  });
  // Pause stops the picture and the music together (the music clock is paused, so it picks up mid-note).
  const pause = () => { if (!playing || paused || recording) return; paused = true; cancelAnimationFrame(raf); ac?.suspend?.(); buttons(); };
  const resume = () => { if (!paused) return; paused = false; t0 = performance.now() - nowT * 1000; if (musicStale) { musicStale = false; startMusic(nowT); } ac?.resume?.(); buttons(); raf = requestAnimationFrame(tick); };
  // Next month / back a month: jumps to the next month's title (or the ending), or back to the start of this
  // month (a second tap goes to the month before). Works while playing or paused; not while saving the video.
  const marks = () => [0, ...show.slides.filter((x) => x.kind === 'month' || x.kind === 'outro').map((x) => x.start)];
  const seek = (d) => {
    if (!show || recording || playBtn.disabled) return;
    const m = marks();
    const to = d > 0 ? m.find((x) => x > nowT + 0.25) : (m.filter((x) => x < nowT - 1.2).at(-1) ?? 0);
    if (to === undefined) return;
    if (!playing && !paused) { play(inFull ? () => flashBar(true) : undefined, to); return; }
    nowT = to;
    if (paused) { stopMusic?.(); stopMusic = null; musicStale = true; frame(to); }
    else { t0 = performance.now() - to * 1000; startMusic(to); }
    buttons();
  };
  const togglePlay = () => (paused ? resume() : playing ? pause() : play());
  const buttons = () => {
    playBtn.innerHTML = paused ? `${icon('next', 16)} Resume` : playing ? `${icon('pause', 16)} Pause` : `${icon('next', 16)} ${nowT > 0 ? 'Play again' : 'Play'}`;
    overBtn.hidden = !(playing || paused) || !!recording;
    wrap.querySelectorAll('[data-skip]').forEach((b) => { b.hidden = !!recording || !show; });
    const fb = bar.querySelector('[data-again]');
    if (fb) fb.innerHTML = paused || !playing ? `${icon('next', 18)} ${paused ? 'Resume' : 'Play again'}` : `${icon('pause', 18)} Pause`;
  };
  playBtn.addEventListener('click', () => { if (recording) return; togglePlay(); });
  wrap.querySelector('.yr-skip').addEventListener('click', (e) => { const b = e.target.closest('[data-skip]'); if (b) seek(Number(b.dataset.skip)); });
  overBtn.addEventListener('click', () => { if (recording) return; if (paused) ac?.resume?.(); play(); });
  saveBtn.addEventListener('click', async () => {
    if (made) { showReady(); return; } // already made with these settings: no need to record again
    if (env.tainted || !canvas.captureStream || !window.MediaRecorder) { toast("This phone can't save the video. You can still play it.", 6000); return; }
    const types = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
    const mime = types.find((t) => MediaRecorder.isTypeSupported(t));
    const stream = canvas.captureStream(30);
    recording = {};
    if (style !== 'off') {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)();
      // The music goes both to the speaker and into the recording.
      const dest = ac.createMediaStreamDestination();
      dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
      const both = ac.createGain(); both.connect(dest); both.connect(ac.destination); recording.audioOut = both;
    }
    // 3 Mbps: still sharp for photos on a phone or TV, and about a third smaller than before (a 3-minute video is
    // about 70 MB), so it uploads to the album faster and costs less for the family to watch.
    const chunks = [], rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 3e6 });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    let lock = null; try { lock = await navigator.wakeLock?.request('screen'); } catch (e) {}
    saveBtn.disabled = playBtn.disabled = true; status.textContent = 'Recording your video… keep this screen open.';
    rec.start(1000);
    await play();
    await new Promise((r) => { rec.onstop = r; rec.stop(); });
    lock?.release?.(); recording = null; saveBtn.disabled = playBtn.disabled = false;
    const ext = mime.includes('mp4') ? 'mp4' : 'webm';
    const file = new File(chunks, `${(st.circle?.name || 'Our family').replace(/[^\w ]+/g, '').trim()} ${year}.${ext}`, { type: mime.split(';')[0] });
    if (!alive) return;
    setMade(file);
    madePoster = await posterOf().catch(() => null);
    showReady();
  });

  // ───────── the finished video: save to Photos, download, or put it in the family album ─────────
  // Each needs its own tap (iPhones only open the Share sheet straight from a tap), so the choices wait here.
  const ready = wrap.querySelector('.yr-ready'), readyNote = wrap.querySelector('.yr-ready-note');
  const canShareFile = (f) => { try { return !!navigator.canShare?.({ files: [f] }); } catch (e) { return false; } };
  const setMade = (f) => { made = f; madePoster = null; ready.hidden = true; readyNote.textContent = ''; };
  // A still picture of the video (its first photo) for the album to show, so the album doesn't have to open the
  // whole video file just to show its first frame.
  let madePoster = null;
  const posterOf = async () => {
    if (!show || env.tainted) return null;
    const ph = show.slides.find((x) => x.kind === 'photo'); // the first photo, halfway through its turn
    const at = nowT; frame(ph ? ph.start + ph.dur / 2 : Math.min(4, show.total / 2));
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
    frame(at);
    return blob;
  };
  const showReady = () => {
    if (!made) return;
    const mb = Math.max(1, Math.round(made.size / 1048576));
    status.textContent = `Your video is ready (${mb} MB).`;
    const share = ready.querySelector('[data-out="share"]');
    share.hidden = !canShareFile(made);
    share.querySelector('span').textContent = /iPhone|iPad/.test(navigator.userAgent) ? 'Save to Photos' : 'Share';
    ready.hidden = false;
    ready.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  ready.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-out]'); if (!b || !made) return;
    const out = b.dataset.out;
    if (out === 'share') {
      try { await navigator.share({ files: [made], title: `Our ${year}` }); readyNote.textContent = /iPhone|iPad/.test(navigator.userAgent) ? 'Tip: in that menu, "Save Video" puts it in your Photos.' : ''; }
      catch (er) { if (er.name !== 'AbortError') readyNote.textContent = "That didn't open. Try Download instead."; }
    } else if (out === 'download') {
      const a = document.createElement('a'); a.href = URL.createObjectURL(made); a.download = made.name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      readyNote.textContent = /iPhone|iPad/.test(navigator.userAgent) ? 'Saved to your Downloads in the Files app.' : 'Saved to your Downloads folder.';
    } else if (out === 'album') await toAlbum(b);
  });
  readyNote.addEventListener('click', (e) => {
    const a = e.target.closest('[data-open-album]'); if (!a) return;
    e.preventDefault(); teardown(); app.go(a.getAttribute('href'));
  });
  // One album per year holds the latest video: a new one replaces the old (when you made it, or you're an owner).
  const toAlbum = async (b) => {
    if (st.circle?.paused) { readyNote.textContent = 'New uploads are paused for this family right now, so the video can\'t be added. You can still save or download it.'; return; }
    const title = `Our ${year} video`;
    const old = (await S.getColl(app.path('album')).catch(() => [])).find((a) => a.yearVideo === year);
    const mine = old && (old.by === st.me || app.isAdmin());
    if (old && mine && !confirm(`Replace the video in the "${old.title || title}" album with this new one?`)) return;
    b.disabled = true;
    const label = b.querySelector('span') || b, was = label.textContent;
    const file = made, base = app.path(`media/${S.newId()}_`), path = base + file.name.replace(/[^\w.\-]+/g, '_').slice(-80);
    const mb = (n) => (n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0);
    let lock = null; try { lock = await navigator.wakeLock?.request('screen'); } catch (e) {}
    try {
      readyNote.textContent = 'Starting the upload… keep this screen open until it finishes.';
      // The still picture goes first (it's tiny), so the album can show the video right away.
      const posterPath = madePoster ? base + 'poster.jpg' : '';
      const thumb = posterPath ? await S.upload(posterPath, new File([madePoster], 'poster.jpg', { type: 'image/jpeg' }), null, { by: st.uid }).catch(() => '') : '';
      const url = await S.upload(path, file, (p) => {
        const pct = Math.round(p * 100);
        label.textContent = `Uploading… ${pct}%`;
        readyNote.textContent = `Uploading to the family album: ${mb(p * file.size)} of ${mb(file.size)} MB. Keep this screen open until it finishes.`;
      }, { by: st.uid });
      const media = [{ url, type: file.type, name: file.name, size: file.size, ...(thumb ? { thumb, w: W, h: H } : {}) }];
      const id = await S.add(app.path('album'), { title, caption: '', by: st.me, at: Date.now(), media, yearVideo: year, year, videoPath: path, ...(thumb ? { posterPath } : {}) });
      if (old && mine) { // take the old one away, file and all
        await S.del(app.path('album/' + old.id)).catch(() => {});
        if (old.videoPath) await S.removeFile(old.videoPath).catch(() => {});
        if (old.posterPath) await S.removeFile(old.posterPath).catch(() => {});
      }
      readyNote.innerHTML = `Added to the family album <b>${esc(title)}</b>${old && mine ? ', replacing the old video' : ''}. <a href="#/album/${encodeURIComponent(id)}" data-open-album>Open it</a>`;
    } catch (er) { console.warn(er); readyNote.textContent = "The upload didn't finish. Check your connection and try again."; }
    lock?.release?.(); label.textContent = was;
    b.disabled = false;
  };
  wrap.querySelector('[data-mix]').addEventListener('click', () => {
    if (recording) return;
    const before = (show?.slides || []).map((x) => x.url || x.bgUrl || '').join('|');
    // Count this mix's photos as seen. Once every photo of the year has had a turn, start the round again
    // (still skipping the ones just shown).
    // The photos this mix really showed (a matched video drops some of what was picked; two can share a slide).
    const seen = seenGet(), now = (show?.slides || []).filter((x) => x.kind === 'photo').flatMap((x) => [x.url, x.url2].filter(Boolean));
    now.forEach((u) => seen.add(u));
    const fresh = (show?.all || []).filter((u) => !seen.has(u)).length;
    const next = fresh ? seen : new Set(now);
    keep(seenKey(), JSON.stringify([...next].slice(-3000)));
    avoid = next;
    mix = (mix + 1) % 1000 || 1;
    prepare().then(() => {
      if (!alive) return;
      const same = show.slides.map((x) => x.url || x.bgUrl || '').join('|') === before;
      status.textContent = (same ? `Every photo from ${year} already fits in this video, so a new mix looks the same. Pick a longer video or share more albums for more variety. ` : 'New mix: photos you haven\'t seen in a mix yet come first. ') + status.textContent;
    });
  });
  // ───── matching the video to the song ─────
  const songId = () => (style === 'own' ? (song ? 'own:' + song.name : '') : /^fam:/.test(style) ? style.slice(4) : '');
  const matched = () => (isSong() ? marksFor(cur(), songId(), year) : null);
  // The button shows when a song is picked; while matched, the video's length comes from the song.
  const syncLook = (mk) => {
    const b = wrap.querySelector('[data-sync]'); if (!b) return;
    b.hidden = !isSong();
    b.querySelector('span').textContent = mk ? 'Matched to the song ✓ · Redo' : 'Match video to song';
    wrap.querySelector('.yr-seg[aria-label="Length"]')?.classList.toggle('off', !!mk);
  };
  wrap.querySelector('[data-sync]').addEventListener('click', async () => {
    if (recording) return;
    pause(); cancelAnimationFrame(raf); stopMusic?.(); stopMusic = null;
    const sg = cur(), id = songId(); if (!sg || !id) return;
    try { await decodeSong(); } catch (e) { toast("That song didn't load. Check your connection and try again.", 5000); return; }
    if (!years_.has(year)) years_.set(year, await gather(app, year));
    const moments = years_.get(year).days;
    if (!moments.length) { toast(`There are no big days in ${year} to match yet. Add birthdays, trips and other dates on the calendar first.`, 7000); return; }
    const m = await openSync(wrap.querySelector('.yr'), { title: sg.title || sg.name || 'your song', data: sg.data, type: sg.type, moments, year });
    if (!m) return;
    keepMarks(id, year, m);
    if (/^fam:/.test(style)) {
      sg.marks = { ...(sg.marks || {}), [year]: m };
      S.update(app.path(`songs/${id}`), { marks: sg.marks }).catch(() => toast('Matched on this phone. It will reach the rest of the family after the next update.', 6000));
    }
    setMade(null); await prepare();
    toast('The video now follows the song.');
  });
  // Lyrics follow the 5-minute video (the current mix), so each big day is sung near when it shows.
  wrap.querySelector('[data-suno]').addEventListener('click', async () => {
    if (recording) return;
    if (!years_.has(year)) years_.set(year, await gather(app, year));
    const data = years_.get(year), m = await import('./suno.js');
    m.openSuno(app, year, data, plan(app, year, data, 300, mix, avoid));
  });
  wrap.querySelector('#yr-year').addEventListener('change', (e) => { year = Number(e.target.value); avoid = mix ? seenGet() : null; prepare(); });
  // Picking a style plays a few seconds of it, so it can be heard before the video starts.
  const musicSel = wrap.querySelector('#yr-music'), songInput = wrap.querySelector('#yr-song');
  const songBtn = wrap.querySelector('label.yr-songbtn'), removeBtn = wrap.querySelector('[data-unsong]');
  const fillMusic = () => {
    const opts = [...Object.entries(STYLES).map(([k, v]) => [k, '♪ ' + v.label])];
    const songs = [...fam.values()].sort((x, y) => (y.at || 0) - (x.at || 0));
    songs.forEach((sg) => opts.push([`fam:${sg.id}`, `♪ ${sg.title.slice(0, 32)}${app.member(sg.by)?.name ? ` · ${app.member(sg.by).name.split(' ')[0]}` : ''}`]));
    if (song) opts.push(['own', `♪ ${song.name.replace(/\.[a-z0-9]+$/i, '').slice(0, 28)} (on this phone)`]);
    opts.push(['off', 'No music']);
    if (/^fam:/.test(style) && !fam.has(style.slice(4))) style = DEFAULT_STYLE;
    musicSel.innerHTML = opts.map(([k, l]) => `<option value="${k}" ${k === style ? 'selected' : ''}>${esc(l)}</option>`).join('');
    const sg = cur();
    removeBtn.hidden = !(/^fam:/.test(style) && sg && (sg.by === st.me || app.isAdmin()));
    syncLook(matched());
  };
  const audio = () => { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); return ac; };
  const decodeSong = async () => {
    const sg = cur(); if (!sg) return null;
    if (!sg.data && sg.url) sg.data = await famSongData(sg);
    if (!sg.buf) sg.buf = await audio().decodeAudioData(sg.data.slice(0));
    return sg.buf;
  };
  const preview = async () => {
    cancelAnimationFrame(raf); stopMusic?.(); stopMusic = null;
    if (playing || paused) { playing = paused = false; buttons(); }
    if (recording || style === 'off') return;
    if (isSong()) {
      const want = style;
      try { await decodeSong(); } catch (e) { toast("That song didn't load. Check your connection and try again.", 5000); return; }
      if (want !== style || playing) return;
      stopMusic = playSong(audio(), ac.destination, 8, cur().buf);
    } else stopMusic = music(audio(), ac.destination, 8, style, { from: 2 });
  };
  // Picking a style plays a few seconds of it, so it can be heard before the video starts.
  musicSel.addEventListener('change', () => {
    const was = !!matched();
    style = musicSel.value; keep('oc-yr-music', style); setMade(null); fillMusic();
    if (was || matched()) prepare().then(preview); else preview();
  });
  // The song picker opens from a real tap on the button (a label for the file input): iPhones only allow that.
  songInput.addEventListener('click', () => { audio(); songInput.value = ''; });
  songInput.addEventListener('change', async () => {
    const f = songInput.files?.[0]; if (!f) return;
    if (f.size > SONG_MAX) { toast('That song file is too big. Pick one under 40 MB.', 6000); return; }
    let data, buf;
    try { data = await f.arrayBuffer(); buf = await audio().decodeAudioData(data.slice(0)); }
    catch (e) { toast("That file can't be played here. Try an MP3 or M4A song file.", 6000); return; }
    const title = f.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_]+/g, ' ').trim().slice(0, 60) || 'Song';
    if (st.circle?.paused) { toast("New uploads are paused for this family right now, so the song can't be shared.", 6000); return; }
    const label = songBtn.querySelector('span'), was = label.textContent;
    const id = S.newId(), path = app.path(`media/${id}_${f.name.replace(/[^\w.\-]+/g, '_').slice(-60)}`);
    let url = null;
    try {
      url = await S.upload(path, f, (p) => { label.textContent = `Sharing… ${Math.round(p * 100)}%`; }, { by: st.uid });
      const rec = { title, url, path, by: st.me, at: Date.now(), type: f.type || 'audio/mpeg', size: f.size };
      await S.set(app.path(`songs/${id}`), rec);
      fam.set(id, { id, ...rec, data, buf });
      try { await (await caches.open(SONG_CACHE)).put(`./__fam/${id}`, new Response(data.slice(0), { headers: { 'content-type': rec.type } })); } catch (e) {}
      style = `fam:${id}`; keep('oc-yr-music', style); fillMusic(); setMade(null); preview();
      toast(`${title} is now in everyone's music list.`, 4000);
    } catch (e) { console.warn(e); if (url) S.removeFile(path).catch(() => {}); toast("The song didn't upload. Check your connection and try again.", 6000); }
    label.textContent = was;
  });
  // The person who added a song (or an organizer) can take it out of the family's list.
  removeBtn.addEventListener('click', async () => {
    const sg = cur(); if (!sg || !confirm(`Remove "${sg.title}" from the family's music?`)) return;
    try {
      await S.del(app.path(`songs/${sg.id}`));
      if (sg.path) S.removeFile(sg.path).catch(() => {});
      caches.open(SONG_CACHE).then((c) => c.delete(`./__fam/${sg.id}`)).catch(() => {});
      fam.delete(sg.id); style = DEFAULT_STYLE; keep('oc-yr-music', style); fillMusic(); setMade(null);
    } catch (e) { toast("That didn't work. Try again.", 4000); }
  });
  fillMusic();
  S.getColl(app.path('songs')).then((list) => {
    list.forEach((x) => { if (x.url && !fam.has(x.id)) fam.set(x.id, { ...x, title: String(x.title || 'Song') }); });
    fillMusic();
  }).catch(() => {});
  savedSong().then(async (sv) => {
    if (sv) { song = { name: sv.name, data: sv.data, buf: null }; fillMusic(); }
    else if (style === 'own') { style = DEFAULT_STYLE; fillMusic(); }
  });
  wrap.querySelector('.yr-opts').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || recording) return;
    if (b.dataset.length) { length = Number(b.dataset.length); keep('oc-yr-length', String(length)); }
    else if (b.dataset.shape) { wide = b.dataset.shape === 'tv'; keep('oc-yr-shape', b.dataset.shape); }
    else return;
    const g = b.closest('.seg'); g.dataset.on = b.dataset.length || b.dataset.shape;
    g.querySelectorAll('button').forEach((x) => x.setAttribute('aria-checked', String(x === b)));
    prepare();
  });
  // Full screen: the video fills the whole screen on iPhone too (where web pages can't use the browser's own
  // full screen). It lays itself out to the screen's exact shape as the phone is held: tall when upright, wide
  // when sideways, with no black bars, and keeps playing as the phone turns. With rotation lock on, "Sideways"
  // turns it to fill the screen sideways. Tap the screen for the buttons.
  const stage = wrap.querySelector('.yr-stage');
  const bar = document.createElement('div');
  bar.className = 'yr-fullbar';
  bar.innerHTML = `<button type="button" data-exit aria-label="Back">${icon('back', 18)} Back</button><button type="button" data-turn>${icon('refresh', 18)} <span>Sideways</span></button><button type="button" data-skip="-1" aria-label="Back a month">${icon('back', 18)}</button><button type="button" data-again>${icon('pause', 18)} Pause</button><button type="button" data-skip="1">Next month ${icon('next', 18)}</button>`;
  let inFull = false, hideBar = 0, lockFull = null, sideways = false;
  const fit = () => {
    if (!inFull) { canvas.style.width = canvas.style.height = canvas.style.transform = ''; return; }
    const vw = innerWidth, vh = innerHeight, upright = vh > vw, turned = sideways && upright;
    const sw = turned ? vh : vw, sh = turned ? vw : vh; // the screen as the viewer sees it
    const land = sw > sh, ratio = Math.min(2.4, Math.max(sw, sh) / Math.min(sw, sh));
    const w = land ? Math.round(1080 * ratio) : 1080, h = land ? 1080 : Math.round(1080 * ratio);
    if (w !== W || h !== H || land !== WIDE) {
      setShape(land, w, h); canvas.width = w; canvas.height = h;
      canvas.style.opacity = '0'; requestAnimationFrame(() => { canvas.style.opacity = '1'; });
      frame(nowT);
    }
    canvas.style.width = `${sw}px`; canvas.style.height = `${sh}px`;
    canvas.style.transform = turned ? 'rotate(90deg)' : '';
    bar.classList.toggle('turned', turned);
    const tb = bar.querySelector('[data-turn]'); tb.hidden = !upright; tb.querySelector('span').textContent = turned ? 'Upright' : 'Sideways';
  };
  const refit = () => { fit(); setTimeout(fit, 250); }; // phones report the new size a moment after turning
  const flashBar = (stay) => { bar.classList.add('on'); clearTimeout(hideBar); if (!stay) hideBar = setTimeout(() => bar.classList.remove('on'), 3500); };
  const enterFull = async () => {
    if (inFull || !show || playBtn.disabled) return;
    inFull = true; sideways = false; wrap.classList.add('yr-theater'); stage.appendChild(bar);
    const go = wrap.requestFullscreen || wrap.webkitRequestFullscreen; // computers, Android and iPad; not iPhone
    if (go) { try { await go.call(wrap); } catch (e) {} }
    try { lockFull = await navigator.wakeLock?.request('screen'); } catch (e) {}
    refit();
    flashBar();
    play(() => flashBar(true));
  };
  const exitFull = () => {
    if (!inFull) return;
    inFull = false; cancelAnimationFrame(raf); stopMusic?.(); stopMusic = null;
    if (paused) ac?.resume?.();
    playing = paused = false;
    wrap.classList.remove('yr-theater'); bar.remove(); lockFull?.release?.(); lockFull = null;
    setShape(wide); canvas.width = W; canvas.height = H; fit(); frame(nowT);
    if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen)?.call(document)?.catch?.(() => {});
    buttons();
  };
  fullBtn.addEventListener('click', enterFull);
  bar.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.target.closest('[data-exit]')) exitFull();
    else if (e.target.closest('[data-turn]')) { sideways = !sideways; fit(); flashBar(); }
    else if (e.target.closest('[data-skip]')) { seek(Number(e.target.closest('[data-skip]').dataset.skip)); flashBar(paused); }
    else if (e.target.closest('[data-again]')) { if (paused || playing) { togglePlay(); flashBar(paused); } else { flashBar(); play(() => flashBar(true)); } }
  });
  // Full screen: a tap shows the buttons; a tap while they're showing pauses or resumes.
  stage.addEventListener('click', () => { if (!inFull) return; if (bar.classList.contains('on')) { togglePlay(); flashBar(paused); } else flashBar(paused); });
  addEventListener('resize', refit);
  const onFs = () => { if (inFull && !(document.fullscreenElement || document.webkitFullscreenElement) && (wrap.requestFullscreen || wrap.webkitRequestFullscreen)) exitFull(); };
  document.addEventListener('fullscreenchange', onFs); document.addEventListener('webkitfullscreenchange', onFs);
  const teardown = () => { if (!alive) return false; alive = false; removeEventListener('popstate', onBack); exitFull(); cancelAnimationFrame(raf); stopMusic?.(); ac?.close?.(); removeEventListener('resize', refit); document.removeEventListener('fullscreenchange', onFs); document.removeEventListener('webkitfullscreenchange', onFs); wrap.remove(); return true; };
  // Back button / close: also take back the history step added on opening, so the app's Back history stays as it was.
  const close = () => { if (teardown() && history.state?.yr) history.back(); };
  // The phone's back gesture or the browser's Back: closes the video and stays in the app.
  const onBack = () => teardown();
  wrap.addEventListener('click', (e) => { if (inFull) return; if (e.target === wrap || e.target.closest('[data-x]')) close(); });
  document.addEventListener('keydown', function esc(e) {
    if (!alive) { document.removeEventListener('keydown', esc); return; }
    if (e.key === 'Escape') { if (inFull) exitFull(); else close(); }
    if (e.key === ' ' && !e.target.closest?.('select, input, textarea') && !playBtn.disabled) { e.preventDefault(); togglePlay(); if (inFull) flashBar(paused); }
  });
  // The phone's back gesture (or the browser's Back) closes the video and returns to the app, instead of leaving it.
  history.pushState({ ...(history.state || {}), yr: 1 }, '');
  addEventListener('popstate', onBack);
  wrap.yr = { frame: (t) => frame(t), slides: () => show?.slides || [] }; // for checking frames while testing
  prepare();
}
