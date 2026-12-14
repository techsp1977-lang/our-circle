// Match the year video to a song. Someone plays the song once and taps when each big day is sung about; the video
// then runs exactly as long as the song, with each big day's slide landing on its tap. The photos in between take
// up the slack: a few more or fewer in the months before a moment, each held a little longer or shorter.
// The taps are kept with the family's song (so everyone's video uses them) and on this phone.
import { esc, icon, toast } from './ui.js';

// A big day's name in the saved taps: its date and title (the same day every time the video is made).
export const markKey = (d) => `${d.date || ''}|${d.title || ''}`.replace(/[^\w|\- ']+/g, '').slice(0, 90);

const LOCAL = 'oc-yr-marks';
const localAll = () => { try { return JSON.parse(localStorage.getItem(LOCAL) || '{}'); } catch (e) { return {}; } };
// The taps for this song and year: { dur, at: { key: seconds }, saved } or null. The newer of the family's and this phone's.
export function marksFor(sg, songId, year) {
  if (!sg || !songId) return null;
  const local = localAll()[`${songId}:${year}`] || null, fam = sg.marks?.[year] || null;
  const m = local && fam ? ((local.saved || 0) >= (fam.saved || 0) ? local : fam) : local || fam;
  return m && m.at && Object.keys(m.at).length ? m : null;
}
export function keepMarks(songId, year, m) {
  const all = localAll(); all[`${songId}:${year}`] = m;
  try { localStorage.setItem(LOCAL, JSON.stringify(all)); } catch (e) {}
}

// Retime the running order so each tapped big day starts at its tap and the whole video ends with the song.
// Between two taps: the cards (month titles, other days) keep their length and the photos share what's left,
// dropping some evenly when there are too many, or holding each longer when there are too few.
const MIN_PHOTO = 1.2, MAX_PHOTO = 6;
// opts.rand / opts.avoid (a new mix): which photos stay when some must go is picked by the mix, skipping ones
// earlier mixes showed, so each remix of a matched video shows different photos around the same big days.
export function fitToSong(slides, at, total, { rand = null, avoid = null } = {}) {
  const anchors = []; let last = -1;
  slides.forEach((s, i) => {
    if (s.kind !== 'big' && s.kind !== 'day') return;
    const T = at[markKey(s)];
    if (typeof T === 'number' && T > last + 1) { anchors.push([i, T]); last = T; }
  });
  const sum = (l) => l.reduce((a, x) => a + x.dur, 0);
  const out = []; let s0 = 0, t0 = 0;
  for (const [ai, T] of [...anchors, [slides.length, total]]) {
    let seg = slides.slice(s0, ai);
    const avail = Math.max(0, T - t0), cards = seg.filter((x) => x.kind !== 'photo');
    let photos = seg.filter((x) => x.kind === 'photo');
    const room = avail - sum(cards);
    // Too many photos for the time: keep an even spread of them.
    if (photos.length && room < photos.length * MIN_PHOTO) {
      const n = Math.max(0, Math.floor(room / MIN_PHOTO));
      const seenIt = (x) => !!avoid && (avoid.has(x.url) || (x.url2 && avoid.has(x.url2)));
      const keep = new Set(rand
        ? photos.map((x) => [(seenIt(x) ? 1 : 0) + rand(), x]).sort((p, q) => p[0] - q[0]).slice(0, n).map(([, x]) => x)
        : Array.from({ length: n }, (_, k) => photos[Math.floor(((k + 0.5) * photos.length) / n)]));
      seg = seg.filter((x) => x.kind !== 'photo' || keep.has(x));
      photos = seg.filter((x) => x.kind === 'photo');
    }
    if (photos.length) {
      // Share the room by each photo's own weight (two side by side count for more), up to a few seconds each.
      const pd = sum(photos), k = Math.min(room / pd, MAX_PHOTO / (pd / photos.length));
      photos.forEach((x) => { x.dur *= k; });
    }
    let left = avail - sum(seg);
    if (left < -0.05) {
      // Not even room for the cards: shorten them (down to about half), and the moment comes a little late.
      const f = sum(cards); if (f > 0) { const k = Math.max(0.5, (f + left) / f); cards.forEach((x) => { x.dur *= k; }); }
    } else if (left > 0.05 && seg.length) {
      // Too few photos: everything in the stretch stays up a little longer, shared out by length, so no one
      // card sits alone on screen.
      const all = sum(seg); seg.forEach((x) => { x.dur += (left * x.dur) / all; });
    }
    out.push(...seg); t0 += sum(seg); s0 = ai;
  }
  // Months with too few photos for the song's time there (a slide stays up a long while): said in the status.
  let month = ''; const thin = new Set();
  out.forEach((x) => { if (x.kind === 'month') month = x.label; if (month && x.dur > 12 && x.kind !== 'outro') thin.add(month); });
  out.thin = [...thin];
  return out;
}

const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

// The tap-along screen, over the year video. moments: the year's days, in order. Resolves with the taps or null.
export function openSync(host, { title, data, type, moments, year }) {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'yr-sync';
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Match the video to the song');
    el.innerHTML = `
      <div class="yr-top"><button type="button" class="yr-back" data-cancel>${icon('back', 18)} Cancel</button><span class="grow"></span>
        <button type="button" class="yr-songbtn" data-save disabled>Save</button></div>
      <h2>Match the video to “${esc(title)}”</h2>
      <p class="yr-sync-help">Play the song. When you hear a moment sung about, tap <b>Now</b>. Tap <b>Not in the song</b> for any it doesn't mention.</p>
      <div class="yr-sync-card" aria-live="polite"><span class="yr-sync-eyebrow"></span><span class="yr-sync-moment"></span></div>
      <button type="button" class="yr-sync-now" data-now disabled>Now</button>
      <div class="yr-sync-row"><button type="button" class="yr-songbtn" data-notin>Not in the song</button><button type="button" class="yr-songbtn" data-undo disabled>Undo</button></div>
      <div class="yr-sync-row"><button type="button" class="yr-songbtn" data-play>${icon('next', 15)} <span>Play the song</span></button><span class="yr-sync-time">0:00</span>
        <button type="button" class="yr-songbtn" data-restart hidden>${icon('refresh', 15)} Start over</button></div>
      <ol class="yr-sync-list">${moments.map((m, i) => `<li data-i="${i}"><span>${esc(m.emoji || '✨')} ${esc(m.line || m.title || '')}</span><b></b></li>`).join('')}</ol>`;
    host.appendChild(el);
    const audio = new Audio(URL.createObjectURL(new Blob([data], { type: type || 'audio/mpeg' })));
    audio.preload = 'auto';
    const taps = []; // per moment, in order: seconds, or 'skip'
    const $ = (s) => el.querySelector(s);
    const nowBtn = $('[data-now]'), playBtn = $('[data-play]'), saveBtn = $('[data-save]'), undoBtn = $('[data-undo]'), skipBtn = $('[data-notin]');
    const show = () => {
      const i = taps.length, m = moments[i];
      $('.yr-sync-eyebrow').textContent = m ? `Next · ${i + 1} of ${moments.length}` : 'All set';
      $('.yr-sync-moment').textContent = m ? `${m.emoji || '✨'} ${m.line || m.title}` : 'Tap Save. The video will follow the song.';
      nowBtn.disabled = !m || audio.paused; skipBtn.disabled = !m; undoBtn.disabled = !taps.length;
      saveBtn.disabled = !taps.some((x) => typeof x === 'number');
      el.querySelectorAll('.yr-sync-list li').forEach((li, k) => {
        const x = taps[k]; li.classList.toggle('on', k === i);
        li.querySelector('b').textContent = typeof x === 'number' ? clock(x) : x === 'skip' ? 'not in it' : '';
      });
      el.querySelector('.yr-sync-list li.on')?.scrollIntoView({ block: 'nearest' });
    };
    const playing = () => { playBtn.innerHTML = audio.paused ? `${icon('next', 15)} <span>${audio.currentTime > 0 ? 'Keep playing' : 'Play the song'}</span>` : `${icon('pause', 15)} <span>Pause</span>`; $('[data-restart]').hidden = !(audio.currentTime > 0); show(); };
    audio.addEventListener('play', playing); audio.addEventListener('pause', playing); audio.addEventListener('ended', playing);
    audio.addEventListener('timeupdate', () => { $('.yr-sync-time').textContent = `${clock(audio.currentTime)} / ${clock(audio.duration || 0)}`; });
    // A tap comes a moment after the word is heard: take a quarter second off.
    const tap = () => { if (taps.length >= moments.length || audio.paused) return; taps.push(Math.max(0, audio.currentTime - 0.25)); navigator.vibrate?.(15); show(); };
    nowBtn.addEventListener('click', tap);
    skipBtn.addEventListener('click', () => { if (taps.length < moments.length) { taps.push('skip'); show(); } });
    undoBtn.addEventListener('click', () => { taps.pop(); show(); });
    playBtn.addEventListener('click', () => { if (audio.paused) audio.play().catch(() => toast("The song didn't play. Try again.", 4000)); else audio.pause(); });
    $('[data-restart]').addEventListener('click', () => { audio.currentTime = 0; taps.length = 0; show(); audio.play().catch(() => {}); });
    const key = (e) => { if (e.code === 'Space' && !e.repeat) { e.preventDefault(); tap(); } };
    document.addEventListener('keydown', key);
    const close = (v) => { audio.pause(); URL.revokeObjectURL(audio.src); document.removeEventListener('keydown', key); el.remove(); resolve(v); };
    $('[data-cancel]').addEventListener('click', () => close(null));
    saveBtn.addEventListener('click', () => {
      const at = {}; taps.forEach((x, i) => { if (typeof x === 'number') at[markKey(moments[i])] = Math.round(x * 100) / 100; });
      close({ dur: Math.round((audio.duration || 0) * 100) / 100, at, saved: Date.now(), year });
    });
    show();
  });
}
