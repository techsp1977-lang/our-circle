// Picking and uploading photos and videos for the album.
// Originals are uploaded untouched (for "Download original"). For photos, the phone also makes a
// screen-sized copy and a small preview, so the album loads quickly without downloading every original.
import * as S from './store.js';
import { toast } from './ui.js';

export const MAX_PICK = 200;
const DISPLAY_PX = 1600, THUMB_PX = 480;

// Open the phone's photo library (must be called straight from a tap). Resolves with the chosen files, or [].
// kind: 'photos' (the default: only photos, the fastest for the iPhone to hand over) or 'videos'. Asking for both
// at once makes an iPhone prepare videos and Live Photo motion for everything picked, which can stall a Home
// Screen app. The file field stays on the page (invisible, not hidden): iPhones can lose the result of a hidden,
// throwaway one. A card shows while the iPhone hands the files over, with a running count and Cancel.
const ACCEPT = {
  photos: 'image/*,image/heic,image/heif,.heic,.heif',
  videos: 'video/*,video/quicktime,.mov,video/mp4,.mp4',
  camera: 'image/*',
  files: 'image/*,video/*,.heic,.heif,.mov,.mp4',
};
const fields = {};
function field(kind) {
  if (fields[kind]?.isConnected) return fields[kind];
  const input = document.createElement('input');
  input.type = 'file'; input.multiple = kind !== 'camera'; input.accept = ACCEPT[kind] || ACCEPT.photos;
  if (kind === 'camera') input.setAttribute('capture', 'environment');
  input.setAttribute('aria-hidden', 'true'); input.tabIndex = -1;
  input.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0;pointer-events:none;';
  document.body.appendChild(input);
  return (fields[kind] = input);
}
export function pickMedia(kind = 'photos') {
  return new Promise((resolve) => {
    const input = field(kind);
    input.value = ''; // so picking the same photos again still counts
    const noun = kind === 'videos' ? 'videos' : 'photos';
    const wait = document.createElement('div');
    wait.className = 'pick-wait';
    wait.setAttribute('role', 'status');
    wait.innerHTML = `<div class="pick-wait-card"><span class="spinner" aria-hidden="true"></span><b>Getting your ${noun} from your library… <span data-sec></span></b><small data-tip>Your iPhone copies each one first. Ones stored in iCloud download first.</small><button type="button" class="btn sm ghost" data-cancel>Cancel</button></div>`;
    let settled = false, timer = 0, shown = 0;
    const done = (files) => {
      if (settled) return; settled = true;
      clearInterval(timer); wait.remove(); window.removeEventListener('focus', back);
      input.onchange = input.oncancel = null;
      resolve(files);
    };
    wait.querySelector('[data-cancel]').onclick = () => done([]);
    input.onchange = () => done([...(input.files || [])]);
    input.oncancel = () => done([]);
    input.click();
    // Nothing shows while the phone's own menu (Photo Library / Take Photo / Choose File) is open. The "getting your
    // photos" card only appears once the picker has closed (the page gets focus back) and the files are still coming.
    const show = () => {
      if (settled || shown) return;
      document.body.appendChild(wait); shown = Date.now();
      timer = setInterval(() => {
        const sec = Math.round((Date.now() - shown) / 1000);
        wait.querySelector('[data-sec]').textContent = sec >= 3 ? `${sec}s` : '';
        if (sec >= 20) wait.querySelector('[data-tip]').textContent = `Taking a while? Tap Cancel and pick fewer ${noun} at a time, or turn on Wi-Fi. ${noun === 'photos' ? 'Photos' : 'Videos'} kept in iCloud have to download first.`;
      }, 1000);
    };
    const back = () => { window.removeEventListener('focus', back); setTimeout(show, 1200); };
    setTimeout(() => window.addEventListener('focus', back), 300);
  });
}

// Read a photo already shrunk to about `max` pixels wide while it's decoded (keeping its rotation), so a phone
// never holds dozens of full-size 12-megapixel photos in memory at once. Falls back to a full read where a browser
// can't shrink while reading.
async function decode(file, max) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image', resizeWidth: max, resizeQuality: 'high' }); } catch (e) { /* below */ }
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { /* below */ }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } catch (e) { return null; } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
function shrink(src, w, h, max, quality) {
  const k = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob((b) => { c.width = c.height = 0; res(b); }, 'image/jpeg', quality));
}
export async function variants(file) {
  if (!String(file.type).startsWith('image/') || file.type === 'image/gif' || file.type === 'image/svg+xml') return null;
  const src = await decode(file, DISPLAY_PX);
  if (!src) return null;
  const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight;
  if (!w || !h) { src.close?.(); return null; }
  const display = await shrink(src, w, h, DISPLAY_PX, 0.84), thumb = await shrink(src, w, h, THUMB_PX, 0.78);
  src.close?.();
  return display && thumb ? { display, thumb, w, h } : null;
}

// When a photo was taken, read from the camera's notes inside the file (its EXIF "taken" date, which phones and
// cameras write into JPEG and HEIC photos). Only the start of the file is read. Returns "2026-07-04T15:22:10"
// (the camera's own local time) or '' when the photo doesn't say (screenshots, some edited or messaged photos).
// When the file holds more than one date (taken, and later edited), the earliest is the moment it was taken.
export async function takenAt(blob) {
  try {
    if (!blob || (blob.type && !String(blob.type).startsWith('image/'))) return '';
    const bytes = new Uint8Array(await blob.slice(0, 256 * 1024).arrayBuffer());
    let str = ''; for (let i = 0; i < bytes.length; i += 8192) str += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    const now = new Date().getFullYear() + 1;
    let best = '';
    for (const m of str.matchAll(/(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/g)) {
      const [, y, mo, d, h, mi, se] = m;
      if (+y < 1900 || +y > now || +mo < 1 || +mo > 12 || +d < 1 || +d > 31 || +h > 23 || +mi > 59 || +se > 59) continue;
      const iso = `${y}-${mo}-${d}T${h}:${mi}:${se}`;
      if (!best || iso < best) best = iso;
    }
    return best;
  } catch (e) { return ''; }
}

const LIMIT = 2 * 1024 * 1024 * 1024;
const TYPES = { mov: 'video/quicktime', mp4: 'video/mp4', m4v: 'video/x-m4v', webm: 'video/webm', '3gp': 'video/3gpp', avi: 'video/x-msvideo', heic: 'image/heic', heif: 'image/heif', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
function withType(f) {
  if (f.type) return f;
  const t = TYPES[String(f.name || '').split('.').pop().toLowerCase()];
  return t ? new File([f], f.name, { type: t, lastModified: f.lastModified }) : f;
}

// Start uploading right away, three at a time, while you're still adding a title. Each item reports its
// own progress. Items can be added or removed, or the whole batch cancelled: anything already uploaded is
// deleted again (you're allowed to delete files you uploaded). onChange() is called whenever anything moves.
// folder: where the files go, fixed at the start so switching circles part way can't send the rest somewhere else.
export function startBatch(app, files, onChange, folder = app.path('media')) {
  const uid = app.state.uid;
  const jobs = [];
  let running = 0, cancelled = false, lock = null;
  const doneHooks = new Set();
  const changed = () => { onChange?.(); awake(); };
  // Keep the screen on while uploading (a locked iPhone pauses uploads); let it sleep again when done.
  const awake = async () => {
    const busy = jobs.some((j) => j.status === 'waiting' || j.status === 'uploading');
    try {
      if (busy && !lock && navigator.wakeLock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener?.('release', () => { lock = null; }); }
      else if (!busy && lock) { const l = lock; lock = null; await l.release(); }
    } catch (e) { lock = null; }
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') awake(); });
  const add = (picked) => {
    // Storage takes files up to 2 GB: anything bigger is left out with a clear reason (a long 4K video can be
    // trimmed in Photos first). A file whose kind the device didn't say (some computers, for .mov) gets it from its name.
    const more = [...picked].filter((f) => f.size < LIMIT).map(withType);
    const big = picked.length - more.length;
    if (big) toast(`${big === 1 ? 'One video is' : `${big} files are`} too big to upload (over 2 GB). Trim it in Photos, or pick a shorter one.`, 9000);
    for (const f of more) if (jobs.filter((j) => j.status !== 'removed').length < MAX_PICK) jobs.push({ file: f, status: 'waiting', progress: 0, tasks: [], paths: [], rec: null, prep: null, preview: null });
    prepare(); pump(); changed();
  };
  // Make each photo's small copies one at a time, in the order picked (they double as the previews you see).
  // Every photo gets its turn in this line; an upload waits for its own photo's copies.
  let line = Promise.resolve();
  const prepOf = (job) => {
    if (!job.prep) {
      job.prep = line = line.then(() => (job.status === 'removed' ? null : variants(job.file).catch(() => null))).then((v) => {
        if (v) job.preview = URL.createObjectURL(v.thumb);
        changed();
        return v;
      });
    }
    return job.prep;
  };
  const prepare = () => { jobs.forEach((j) => { if (!cancelled && j.status !== 'removed') prepOf(j); }); };
  const pump = () => {
    while (!cancelled && running < 3) {
      const job = jobs.find((j) => j.status === 'waiting');
      if (!job) return;
      running++; job.status = 'uploading';
      run(job).finally(() => { running--; pump(); changed(); });
    }
  };
  const run = async (job) => {
    const f = job.file;
    const id = S.newId();
    const safe = (f.name || 'file').replace(/[^\w.\-]+/g, '_').slice(-80);
    const base = `${folder}/${id}_${safe}`;
    job.tasks = []; job.paths = []; job.progress = 0;
    const up = (path, blob, from, to) => {
      job.paths.push(path);
      return S.upload(path, blob, (p) => { job.progress = from + p * (to - from); changed(); }, { by: uid, onTask: (t) => job.tasks.push(t) });
    };
    try {
      const v = await prepOf(job);
      if (job.status === 'removed') return;
      const rec = { type: f.type || 'application/octet-stream', name: f.name || safe, size: f.size || 0, added: Date.now() };
      const taken = await takenAt(f);
      if (taken) rec.taken = taken;
      // The small copies first (seconds), then the full-quality original.
      if (v) {
        const [display, thumb] = await Promise.all([up(`${base}.display.jpg`, v.display, 0, 0.06), up(`${base}.thumb.jpg`, v.thumb, 0.06, 0.08)]);
        Object.assign(rec, { display, thumb, w: v.w, h: v.h });
      }
      rec.url = await up(base, f, v ? 0.08 : 0, 1);
      if (job.status === 'removed') return forget(job);
      job.rec = rec; job.progress = 1; job.status = 'done';
      doneHooks.forEach((fn) => { try { fn(job); } catch (e) {} });
    } catch (e) {
      if (job.status === 'removed') return;
      console.warn('upload failed', f.name, e);
      job.status = 'failed';
    }
  };
  const forget = (job) => {
    job.tasks.forEach((t) => { try { t.cancel(); } catch (e) {} });
    job.paths.forEach((p) => S.removeFile(p).catch(() => {}));
  };
  const batch = {
    jobs,
    add,
    remove(job) { if (job.status === 'removed') return; job.status = 'removed'; forget(job); pump(); changed(); },
    cancel() { cancelled = true; jobs.forEach((j) => { if (j.status !== 'removed') { j.status = 'removed'; forget(j); } }); changed(); },
    // Try the ones that didn't make it again.
    retry() { jobs.forEach((j) => { if (j.status === 'failed') { forget(j); j.status = 'waiting'; j.progress = 0; } }); pump(); changed(); },
    // Called with each item the moment it finishes (so it can be saved to the album right away).
    onDone(fn) { doneHooks.add(fn); jobs.filter((j) => j.status === 'done').forEach((j) => fn(j)); },
    live: () => jobs.filter((j) => j.status !== 'removed'),
    progress() {
      const l = batch.live();
      return { done: l.filter((j) => j.status === 'done' || j.status === 'failed').length, ok: l.filter((j) => j.status === 'done').length, failed: l.filter((j) => j.status === 'failed').length, total: l.length, frac: l.length ? l.reduce((a, j) => a + (j.status === 'failed' ? 1 : j.progress), 0) / l.length : 1 };
    },
    // Resolves once everything still in the batch has finished: { media, failed } in the order picked.
    finished() {
      return new Promise((resolve) => {
        const check = () => {
          const l = batch.live();
          if (l.every((j) => j.status === 'done' || j.status === 'failed')) {
            resolve({ media: l.filter((j) => j.status === 'done').map((j) => j.rec), failed: l.filter((j) => j.status === 'failed').map((j) => j.file.name || 'a file') });
          } else setTimeout(check, 250);
        };
        check();
      });
    },
    release() { jobs.forEach((j) => { if (j.preview) URL.revokeObjectURL(j.preview); }); },
  };
  add(files);
  return batch;
}

// A progress card that stays on screen while uploading. Photos are saved to the album as each one finishes, so
// you can keep using Our Circle (just keep it open). At the end it says how it went, with Try again if needed.
export function progressCard(onRetry) {
  const el = document.createElement('div');
  el.className = 'upload-card';
  el.setAttribute('role', 'status');
  el.innerHTML = '<b>Getting your photos ready…</b><span class="progress"><i style="width:0%"></i></span><small>Each photo is saved to the album as soon as it finishes. Keep Our Circle open until this is done.</small><span class="upload-btns"></span>';
  document.body.appendChild(el);
  const btns = el.querySelector('.upload-btns');
  btns.addEventListener('click', (e) => { if (e.target.closest('[data-retry]')) onRetry?.(); if (e.target.closest('[data-close]')) el.remove(); });
  return {
    set({ frac, done, ok, failed, total }) {
      const left = total - done;
      el.querySelector('b').textContent = left > 0 ? `Uploading ${Math.min(done + 1, total)} of ${total}… ${ok ? `${ok} saved` : ''}` : failed ? `${ok} of ${total} saved. ${failed} didn't upload.` : `All ${total} saved to the album.`;
      el.querySelector('i').style.width = Math.round(frac * 100) + '%';
      el.querySelector('small').hidden = left <= 0;
      btns.innerHTML = left <= 0 && failed ? '<button class="btn sm" data-retry>Try again</button><button class="btn sm ghost" data-close>Close</button>' : '';
      el.classList.toggle('finished', left <= 0);
    },
    close() { el.remove(); },
  };
}
