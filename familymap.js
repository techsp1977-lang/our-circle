// The family as circles: every household is a round "liquid" bubble holding each person's round photo and name,
// laid out like a family tree (the head of the circle at the top, each generation below the one it came from).
// Pinch (or the − + buttons) to zoom, drag sideways to look around. A bubble celebrates on a birthday,
// an anniversary or another big day, and welcomes a new baby, with its own animation.
import { esc, icon, face, names, hhColor, hhVars, hhLight, familyTree, toast, why } from './ui.js';
import * as S from './store.js';
import { today, diffDays, addDays, nextOccurrence } from './dates.js';
import { checkin } from './hub.js';

const OVER = 12, SHELF = 560; // OVER: how far bubbles in the same family branch overlap in the automatic layout
const views = new Map(); // remembered zoom and position, per circle
let arr = null; // arranging by hand: { cid, draft } (draft: unsaved positions, kept if the page redraws meanwhile)

// How big a bubble is, and how big the photos inside it are: photos fill as much of the circle as they can
// (fewer people, bigger photos), with each name under its photo.
function spec(n) {
  n = Math.max(1, n);
  const cols = n === 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4;
  const a = n === 1 ? 96 : n === 2 ? 78 : n <= 4 ? 68 : n <= 6 ? 60 : n <= 9 ? 52 : 46;
  const rows = Math.ceil(n / cols), gw = cols * (a + 6), gh = rows * (a + 22) + (n > 1 ? 20 : 0);
  return { a, cols, d: Math.round(Math.max(130, Math.hypot(gw, gh) * 0.92 + 12)) };
}

// Today's reason to celebrate each household: { hid: { kind, text } }.
function celebrations(app) {
  const out = {};
  const t = today();
  const put = (hid, kind, text) => { if (hid && !out[hid]) out[hid] = { kind, text }; };
  // The event day and the 3 days after it, so a birthday keeps sparkling for a few days.
  const seen = new Set(), recent = [];
  for (let back = 0; back <= 3; back++) {
    const d = addDays(t, -back);
    for (const ev of app.state.events) {
      if (seen.has(ev.id)) continue;
      const o = nextOccurrence(ev, d);
      if (o && o.start <= d && o.end >= d) { seen.add(ev.id); recent.push([ev, back]); }
    }
  }
  const when = (back) => back === 0 ? '' : back === 1 ? ' · yesterday' : ` · ${back} days ago`;
  for (const [ev, back] of recent) {
    const kind = ev.type === 'birthday' ? 'bday' : ev.type === 'anniversary' ? 'anniv' : ['trip', 'event'].includes(ev.type) ? null : 'big';
    if (!kind) continue;
    const ppl = (ev.memberIds || []).map((id) => app.member(id)).filter(Boolean);
    const who = ppl.map((m) => m.name).join(' & ');
    const text = (kind === 'bday' ? `🎂 ${who}'s birthday` : kind === 'anniv' ? `💕 ${who}'s anniversary` : `🎉 ${ev.title}`) + when(back);
    ppl.forEach((m) => put(m.householdId, kind, text));
  }
  // A new baby: someone whose birthday was in the last 60 days.
  for (const ev of app.state.events) {
    if (ev.type !== 'birthday' || !ev.date || ev.date > t) continue;
    const age = diffDays(ev.date, t);
    if (age < 0 || age > 60) continue;
    (ev.memberIds || []).map((id) => app.member(id)).filter(Boolean).forEach((m) => put(m.householdId, 'new', `👶 Welcome, ${m.name}!`));
  }
  return out;
}

// Positions, like a family tree made of bubbles: every household touches the household it's under, its children
// fan out around it (pointing away from the head of the circle), and a short settling pass nudges bubbles apart
// wherever branches crowd, while each child stays attached to its parents. Households that aren't placed under
// anyone yet sit together below the tree.
// Where an owner placed each bubble by hand (Arrange): { householdId: [x, y] }, the bubble's center measured from the
// center household's center (or the first household's, without a family tree). Only positions are kept; who is in
// which household never changes here. Households without a saved spot keep their automatic one.
const placedBy = (app) => { const f = app.state.circle?.famLayout; return f && typeof f === 'object' ? f : null; };
function layout(app, draft = null) {
  const st = app.state;
  const rows = familyTree(st.households);
  const node = new Map(rows.map(({ h, depth }) => [h.id, { h, depth, ...spec(app.membersOf(h.id).length), kids: [], parent: null }]));
  const roots = [];
  rows.forEach(({ h }) => { const n = node.get(h.id); const p = h.parentId && node.get(h.parentId); if (p && p !== n && n.depth > p.depth) { p.kids.push(n); n.parent = p; } else roots.push(n); });
  const all = [...node.values()];
  all.forEach((n) => { n.r = n.d / 2; });
  const rest = (p, k) => p.r + k.r - OVER; // how far apart a parent and child sit: just touching

  // Each household takes the nearest open spot touching its parents, searching outward from the direction that
  // points away from the grandparents. If the parents are already surrounded, it takes the nearest open spot
  // touching a brother or sister. Every spot is checked against every bubble already placed, so nothing overlaps
  // more than OVER, and nobody ends up away from their family.
  // Spacing: inside one family branch, bubbles touch (overlapping OVER, like a Venn diagram). The head of the circle
  // keeps a little open space around it, and separate family branches keep a small gap between them.
  const HEAD_GAP = 30, BRANCH_GAP = 18;
  let placed = [];
  const need = (q, k) => q.isHead || k.isHead ? q.r + k.r + HEAD_GAP : q.branch === k.branch ? q.r + k.r - OVER : q.r + k.r + BRANCH_GAP;
  const fits = (x, cy, k) => placed.every((q) => Math.hypot(x - q.x, cy - q.cy) >= need(q, k) - 0.5);
  // The nearest open spot at distance R from an anchor, searching out from a preferred direction.
  const around = (k, anchor, dir, R) => {
    for (let deg = 0; deg <= 180; deg += 3) {
      for (const sign of deg ? [1, -1] : [1]) {
        const t = dir + (sign * deg * Math.PI) / 180, x = anchor.x + R * Math.cos(t), cy = anchor.cy + R * Math.sin(t);
        if (fits(x, cy, k)) return { x, cy };
      }
    }
    return null;
  };
  const sizeOf = (n) => 1 + n.kids.reduce((a, k) => a + sizeOf(k), 0);
  // One family: each household's children bunch around it, touching, facing away from the head.
  const growBranch = (top) => {
    const queue = [top];
    for (let i = 0; i < queue.length; i++) {
      const p = queue[i], n = p.kids.length, span = Math.min(Math.PI * 1.3, n * 0.95);
      p.kids.forEach((k, idx) => {
        k.branch = top.branch;
        const want = p.dir + span * ((idx + 0.5) / n - 0.5);
        let spot = around(k, p, want, p.r + k.r - OVER);
        if (!spot) { // parents surrounded: beside a brother or sister, as close to the parents as possible
          let best = null, bestD = Infinity;
          for (const sib of p.kids) {
            if (sib === k || !placed.includes(sib)) continue;
            const c = around(k, sib, Math.atan2(sib.cy - p.cy, sib.x - p.x), sib.r + k.r - OVER);
            if (c) { const d = Math.hypot(c.x - p.x, c.cy - p.cy); if (d < bestD) { best = c; bestD = d; } }
          }
          spot = best;
        }
        if (!spot) { let R = p.r + k.r; do { R += 12; } while (!fits(p.x + R * Math.cos(p.dir), p.cy + R * Math.sin(p.dir), k)); spot = { x: p.x + R * Math.cos(p.dir), cy: p.cy + R * Math.sin(p.dir) }; }
        k.x = spot.x; k.cy = spot.cy; k.dir = Math.atan2(k.cy - p.cy, k.x - p.x);
        placed.push(k); queue.push(k);
      });
    }
    return queue;
  };
  const growTree = (root) => {
    root.x = 0; root.cy = 0; root.isHead = true; root.branch = 'head'; placed = [root];
    // Each first-generation household gets a slice around the head sized by its family; position one starts at
    // the top and the rest follow clockwise. Each family is laid out in full before the next.
    const total = root.kids.reduce((a, k) => a + sizeOf(k), 0) || 1;
    let at = -Math.PI / 2 - (root.kids[0] ? (Math.PI * sizeOf(root.kids[0])) / total : 0); // position one centered at the top
    const out = [root];
    root.kids.forEach((k) => {
      const slice = (2 * Math.PI * sizeOf(k)) / total, mid = root.kids.length === 1 ? Math.PI / 2 : at + slice / 2;
      at += slice;
      k.branch = k.h.id;
      let R = root.r + k.r + HEAD_GAP, spot = null;
      while (!spot) { spot = around(k, root, mid, R); R += 16; }
      k.x = spot.x; k.cy = spot.cy; k.dir = Math.atan2(k.cy - root.cy, k.x - root.x);
      placed.push(k);
      out.push(...growBranch(k));
    });
    // Snug it up: each household, together with everyone under it, slides toward the center or rolls around its
    // parents' bubble, in small steps, while it stays touching its parents and bumps into no one else. Long
    // chains curl in around the head instead of trailing off to one side.
    const under = (k) => [k, ...k.kids.flatMap(under)];
    const pull = (g) => g.reduce((a, q) => a + q.r * q.r * Math.hypot(q.x - root.x, q.cy - root.cy), 0);
    for (let pass = 0; pass < 150; pass++) {
      let movedAny = false;
      for (const k of out) {
        if (k.isHead) continue;
        const g = under(k), set = new Set(g), others = placed.filter((q) => !set.has(q)), p = k.parent;
        const before = pull(g), x0 = g.map((q) => [q.x, q.cy]);
        const moveTo = (nx, ny, rot) => { const dx0 = nx - x0[0][0], dy0 = ny - x0[0][1]; g.forEach((q, i) => {
          if (!rot) { q.x = x0[i][0] + dx0; q.cy = x0[i][1] + dy0; return; }
          const dx = x0[i][0] - p.x, dy = x0[i][1] - p.cy, c = Math.cos(rot), s2 = Math.sin(rot);
          q.x = p.x + dx * c - dy * s2; q.cy = p.cy + dx * s2 + dy * c;
        }); };
        const okNow = () => g.every((q) => others.every((o) => Math.hypot(q.x - o.x, q.cy - o.cy) >= need(o, q) - 0.5))
          && (!p || Math.hypot(k.x - p.x, k.cy - p.cy) <= need(p, k) + 4);
        const tries = [0, 0.5, -0.5].map((turn) => { const t = Math.atan2(root.cy - k.cy, root.x - k.x) + turn; return [k.x + 6 * Math.cos(t), k.cy + 6 * Math.sin(t), 0]; });
        if (p && !p.isHead) { const st = 6 / Math.hypot(k.x - p.x, k.cy - p.cy); tries.push([0, 0, st], [0, 0, -st]); }
        let done = false;
        for (const [nx, ny, rot] of tries) {
          moveTo(nx, ny, rot);
          if (okNow() && pull(g) < before - 1) { done = true; break; }
          g.forEach((q, i) => { q.x = x0[i][0]; q.cy = x0[i][1]; });
        }
        if (done) movedAny = true;
      }
      if (!movedAny) break;
    }
    return out;
  };
  const box = (g) => ({ x0: Math.min(...g.map((n) => n.x - n.r)), x1: Math.max(...g.map((n) => n.x + n.r)), y0: Math.min(...g.map((n) => n.cy - n.r)), y1: Math.max(...g.map((n) => n.cy + n.r)) });

  // Trees (households with others under them) first, then everyone not placed yet, packed in rows.
  const trees = roots.filter((r) => r.kids.length), loose = roots.filter((r) => !r.kids.length);
  let top = 62, W = 0; const blocks = [];
  trees.forEach((r) => { placed = []; const g = growTree(r); blocks.push({ g, b: box(g) }); });
  if (loose.length) {
    let x = 0, row = [], rows2 = [];
    loose.forEach((n) => { if (row.length && x + n.d > SHELF) { rows2.push(row); row = []; x = 0; } n.x = x + n.r; n.cy = n.r; x += n.d + 8; row.push(n); });
    if (row.length) rows2.push(row);
    let y = 0; const g = [];
    rows2.forEach((rw) => { const h = Math.max(...rw.map((n) => n.d)); rw.forEach((n) => { n.cy += y + (h - n.d) / 2; g.push(n); }); y += h + 10; });
    blocks.push({ g, b: box(g) });
  }
  const maxW = Math.max(0, ...blocks.map(({ b }) => b.x1 - b.x0));
  blocks.forEach(({ g, b }) => {
    const ox = 16 + (maxW - (b.x1 - b.x0)) / 2 - b.x0, oy = top - b.y0;
    g.forEach((n) => { n.x += ox; n.y = n.cy + oy - n.r; });
    top += b.y1 - b.y0 + 30;
  });
  W = maxW + 32;
  let H = Math.max(top, 160);
  const ref = all.find((n) => n.isHead) || all[0];
  const saved = draft || placedBy(app);
  if (ref) {
    const rx = ref.x, ry = ref.y + ref.r;
    all.forEach((n) => { n.rel = [n.x - rx, n.y + n.r - ry]; }); // where each bubble sits now, measured from the center
    const own = saved && all.filter((n) => Array.isArray(saved[n.h.id]) && saved[n.h.id].length === 2 && saved[n.h.id].every(Number.isFinite));
    if (own?.length) {
      own.forEach((n) => { n.rel = saved[n.h.id].slice(); n.x = rx + n.rel[0]; n.y = ry + n.rel[1] - n.r; });
      // fit the map around wherever the bubbles now are
      const x0 = Math.min(...all.map((n) => n.x - n.r)), y0 = Math.min(...all.map((n) => n.y));
      const x1 = Math.max(...all.map((n) => n.x + n.r)), y1 = Math.max(...all.map((n) => n.y + n.d));
      all.forEach((n) => { n.x += 16 - x0; n.y += 62 - y0; });
      W = x1 - x0 + 32; H = Math.max(160, y1 - y0 + 62 + 16);
    }
  }
  return { nodes: all, W, H };
}

// Each bubble floats on its own beat. The start is tied to the clock, so when the page redraws (a new message, say)
// every bubble carries on from where it was instead of jumping.
const floatStart = (n) => `-${(performance.now() / 1000 + n % 40).toFixed(2)}s`;
function floatSeed(id) {
  let n = 0;
  for (const ch of String(id)) n = (n * 31 + ch.charCodeAt(0)) % 997;
  return n;
}
const floatVars = (id) => { const n = floatSeed(id); return `--t:${(3.6 + (n % 9) * 0.2).toFixed(1)}s;--dl:${floatStart(n)};`; };

function bubbleHTML(app, n, cel) {
  const h = n.h, people = app.membersOf(h.id);
  const mine = h.id === app.myMember()?.householdId;
  const due = !mine && checkin(app, h.id)?.overdue;
  const c = cel[h.id];
  const sparks = c ? (c.kind === 'bday' ? ['🎈', '🎂', '🎉', '🎈', '🎁'] : c.kind === 'anniv' ? ['💕', '💗', '💞', '💖', '💕'] : c.kind === 'new' ? ['✨', '👶', '🍼', '✨', '💫'] : ['🎉', '✨', '🎊', '🎓', '✨']) : [];
  return `<button type="button" class="fam-bub ${hhLight(h) ? 'light' : ''} ${mine ? 'mine' : ''} ${n.isHead ? 'head' : ''} ${c ? 'cel cel-' + c.kind : ''}" data-act="hh-open" data-id="${esc(h.id)}"
      style="left:${Math.round(n.x - n.d / 2)}px;top:${Math.round(n.y)}px;width:${n.d}px;height:${n.d}px;${floatVars(h.id)}${hhVars(h)}"
      aria-label="${esc(h.name)}${mine ? ', your family' : ''}${c ? ', ' + esc(c.text) : ''}${due ? ', time to check in' : ''}. Open">
      ${c ? '<span class="bub-halo" aria-hidden="true"></span>' : ''}
      <span class="bub-fill" aria-hidden="true"><i class="bub-film"></i><i class="bub-swirl"></i><i class="bub-glint"></i></span>
      ${c ? `<span class="bub-sparks" aria-hidden="true">${sparks.map((e, j) => `<i style="--j:${j}">${e}</i>`).join('')}</span>` : ''}
      <span class="bub-people" style="--a:${n.a}px;width:${n.cols * (n.a + 6)}px">
        ${people.length > 1 ? `<span class="bub-hh">${mine ? 'You · ' : ''}${names(h.name)}</span>` : ''}
        ${people.map((m) => `<span class="bub-p">${face(m, 'bub-face')}<span class="bub-name">${esc(m.name)}</span></span>`).join('') || `<span class="bub-hh">${names(h.name)}</span><span class="bub-empty">No one yet</span>`}
      </span>
      ${c ? `<span class="bub-badge" aria-hidden="true">${{ bday: '🎂', anniv: '💕', new: '👶', big: '🎉' }[c.kind]}</span>` : ''}
      ${due ? `<span class="bub-due" aria-hidden="true">${icon('bell', 15)}</span>` : ''}
    </button>`;
}

export function mapHTML(anyDue = false) {
  return `<div class="fam-view glass" id="fam-view">
      <div class="fam-map" id="fam-map"></div>
      <div class="fam-zoom" role="group" aria-label="Zoom">
        <button type="button" class="icon-btn sm" data-zoom="out" aria-label="Zoom out">−</button>
        <button type="button" class="icon-btn sm" data-zoom="fit" aria-label="Show the whole family">${icon('family', 16)}</button>
        <button type="button" class="icon-btn sm" data-zoom="in" aria-label="Zoom in">+</button>
        <button type="button" class="icon-btn sm" data-zoom="arrange" aria-label="Arrange the circles" hidden>${icon('edit', 16)}</button>
      </div>
    </div>
    <div class="fam-arrange" hidden>
      <span>Drag the circles to bunch families together. They can overlap a little.</span>
      <div><button type="button" data-arr="reset">Reset</button><button type="button" data-arr="cancel">Cancel</button><button type="button" data-arr="save" class="on">Save</button></div>
    </div>
    <p class="hint center">Tap a circle to message them. Pinch to zoom.${anyDue ? ` <span class="due-key">${icon('bell', 13)} means it's time to check in.</span>` : ''}</p>`;
}

// Fill in the map and hook up zooming. Call after mapHTML() is on the page.
export function drawMap(app, root) {
  const viewEl = root.querySelector('#fam-view'), map = root.querySelector('#fam-map');
  if (!viewEl || !map) return;
  const arranging = arr && arr.cid === app.state.cid ? arr : null;
  if (arr && !arranging) arr = null; // switched circles while arranging
  const { nodes, W, H } = layout(app, arranging?.draft);
  const cel = celebrations(app);
  viewEl._fam = { nodes, byId: new Map(nodes.map((n) => [n.h.id, n])), W, H }; // the handlers below read the latest
  viewEl.classList.toggle('arranging', !!arranging);
  const bar = viewEl.parentElement.querySelector('.fam-arrange'); // just under the map, so it never covers a circle
  if (bar) bar.hidden = !arranging;
  viewEl.querySelector('[data-zoom="arrange"]').hidden = !app.isAdmin() || !!arranging || nodes.length < 2;
  map.style.width = W + 'px'; map.style.height = H + 'px';
  // Bigger bubbles first, so smaller ones (children) sit on top where they overlap.
  map.innerHTML = nodes.slice().sort((a, b) => a.y - b.y).map((n) => bubbleHTML(app, n, cel)).join('');

  const key = app.state.cid;
  const vw = () => viewEl.clientWidth;
  // The whole family fits on open: across the screen, and no taller than most of it.
  const fitScale = () => { const { W, H } = viewEl._fam; return Math.min(1, (vw() - 8) / W, (window.innerHeight * 0.78 - 16) / H); };
  // One zoom object per circle, changed in place, so every handler always sees the current zoom.
  let v = views.get(key);
  if (!v) { v = {}; views.set(key, v); }
  if (v.W !== W || v.H !== H) {
    if (!arranging || v.s == null) { const s = fitScale(); Object.assign(v, { s, x: (vw() - W * s) / 2, y: 8 }); }
    Object.assign(v, { W, H });
  }
  viewEl.style.height = Math.round(Math.max(H * fitScale() + 16, 260)) + 'px';
  // Zoom stays between "the whole family fits" and about twice that, and the family can't be pushed off the
  // screen: when it's smaller than the view it stays centered, when bigger its edges stop at the view's edges.
  const PAD = 12;
  const limits = () => { const minS = fitScale(); return { minS, maxS: Math.max(minS * 1.01, Math.min(2.2, minS * 4, 2)) }; };
  const clampTo = (o) => {
    const { minS, maxS } = limits(), w = vw(), h = viewEl.clientHeight, { W, H } = viewEl._fam;
    o.s = Math.min(maxS, Math.max(minS, o.s));
    const cw = W * o.s, ch = H * o.s;
    o.x = cw <= w ? (w - cw) / 2 : Math.min(PAD, Math.max(w - cw - PAD, o.x));
    o.y = ch <= h ? (h - ch) / 2 : Math.min(PAD, Math.max(h - ch - PAD, o.y));
    return o;
  };
  const zoomed = () => v.s > limits().minS * 1.02;
  const apply = (smooth) => {
    clampTo(v);
    map.style.transition = smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'transform .25s ease-out' : '';
    map.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.s})`;
    // Zoomed in, one finger moves the family; zoomed all the way out, one finger scrolls the page as usual.
    viewEl.style.touchAction = zoomed() || viewEl.classList.contains('arranging') ? 'none' : 'pan-y';
    viewEl.classList.toggle('zoomed', zoomed());
    const { minS, maxS } = limits();
    viewEl.querySelector('[data-zoom="out"]')?.toggleAttribute('disabled', v.s <= minS * 1.001);
    viewEl.querySelector('[data-zoom="in"]')?.toggleAttribute('disabled', v.s >= maxS * 0.999);
    viewEl.querySelector('[data-zoom="fit"]')?.toggleAttribute('disabled', !zoomed());
  };
  apply();
  if (viewEl.dataset.wired) return;
  viewEl.dataset.wired = '1';
  // Scrolled out of sight: the bubbles hold still, to save battery.
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((es) => {
      const rest = !es[es.length - 1].isIntersecting;
      if (!rest) map.querySelectorAll('.fam-bub').forEach((b) => b.style.setProperty('--dl', floatStart(floatSeed(b.dataset.id))));
      viewEl.classList.toggle('resting', rest);
    }).observe(viewEl);
  }

  // ───────── arranging by hand (circle owners) ─────────
  const ARR_OVER = 26; // how far circles may overlap: enough to bunch a family together, without covering faces or names
  const centerOf = (n) => [n.x, n.y + n.r];
  const draftNow = () => { // every bubble's center, measured from the center household's center
    const ns = viewEl._fam.nodes, ref = ns.find((n) => n.isHead) || ns[0], [rx, ry] = centerOf(ref), d = {};
    ns.forEach((n) => { const [x, y] = centerOf(n); d[n.h.id] = [Math.round(x - rx), Math.round(y - ry)]; });
    return d;
  };
  const place = (n, el) => { el.style.left = Math.round(n.x - n.d / 2) + 'px'; el.style.top = Math.round(n.y) + 'px'; };
  // Bubbles may overlap a little. One dropped too far over another moves to the nearest open spot to where it was let go.
  const unoverlap = (n) => {
    const others = viewEl._fam.nodes.filter((o) => o !== n), [x0, y0] = centerOf(n);
    const { W, H } = viewEl._fam;
    const inside = (x, y) => x - n.r >= 4 && x + n.r <= W - 4 && y - n.r >= 4 && y + n.r <= H - 4;
    const free = (x, y) => others.every((o) => { const [bx, by] = centerOf(o); return Math.hypot(x - bx, y - by) >= n.r + o.r - ARR_OVER - 0.5; });
    // First an open spot inside the map; if the map is full, the nearest open spot anywhere (the map grows to fit).
    for (const keepIn of [true, false]) {
      for (let R = 0; R < 2000; R += 4) {
        const steps = R ? Math.max(12, Math.round((2 * Math.PI * R) / 6)) : 1;
        for (let i = 0; i < steps; i++) {
          const t = (i / steps) * 2 * Math.PI, x = x0 + R * Math.cos(t), y = y0 + R * Math.sin(t);
          if ((!keepIn || inside(x, y)) && free(x, y)) { n.x = x; n.y = y - n.r; return; }
        }
      }
    }
  };
  const redraw = () => drawMap(app, root);
  let drag = null;
  map.addEventListener('pointerdown', (e) => {
    if (!viewEl.classList.contains('arranging') || e.button) return;
    const b = e.target.closest('.fam-bub'), n = b && viewEl._fam.byId.get(b.dataset.id);
    if (!n) return;
    e.preventDefault(); e.stopPropagation();
    drag = { b, n, id: e.pointerId, sx: e.clientX, sy: e.clientY, x: n.x, y: n.y };
    try { b.setPointerCapture(e.pointerId); } catch (er) {}
    b.classList.add('dragging');
  });
  map.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const s = (views.get(key) || v).s;
    drag.n.x = drag.x + (e.clientX - drag.sx) / s; drag.n.y = drag.y + (e.clientY - drag.sy) / s;
    place(drag.n, drag.b);
  });
  const drop = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { n, b } = drag; drag = null;
    b.classList.remove('dragging');
    unoverlap(n); place(n, b);
    if (arr) arr.draft = draftNow();
  };
  map.addEventListener('pointerup', drop); map.addEventListener('pointercancel', drop);
  const onArrange = async (e) => {
    const a = e.target.closest('[data-arr]');
    if (e.target.closest('[data-zoom="arrange"]')) {
      e.stopPropagation();
      arr = { cid: app.state.cid, draft: draftNow() };
      toast('Drag the circles where you want them, then tap Save.', 3500);
      redraw(); return;
    }
    if (!a) return;
    e.stopPropagation();
    const cid = app.state.cid;
    if (a.dataset.arr === 'cancel') { arr = null; redraw(); return; }
    if (a.dataset.arr === 'save' || a.dataset.arr === 'reset') {
      const famLayout = a.dataset.arr === 'save' ? (arr?.draft || draftNow()) : null;
      a.disabled = true;
      try {
        await S.update(`circles/${cid}`, { famLayout });
        if (app.state.circle) app.state.circle.famLayout = famLayout;
        arr = null; const zv = views.get(cid); if (zv) zv.W = -1; // fit the whole family again
        toast(famLayout ? 'Saved. Everyone in the family sees the circles this way.' : 'Back to the automatic layout.', 3500);
        redraw();
      } catch (er) { a.disabled = false; toast(why("That didn't save.", er), 8000); }
    }
  };
  viewEl.addEventListener('click', onArrange);
  bar?.addEventListener('click', onArrange);
  // While arranging, tapping a circle doesn't open it.
  viewEl.addEventListener('click', (e) => { if (viewEl.classList.contains('arranging') && e.target.closest('.fam-bub')) { e.stopPropagation(); e.preventDefault(); } }, true);

  const zoomAt = (s, cx, cy, smooth) => { const k = s / v.s; v.x = cx - (cx - v.x) * k; v.y = cy - (cy - v.y) * k; v.s = s; apply(smooth); };
  const fit = () => { v.s = 0; apply(true); };
  viewEl.addEventListener('click', (e) => {
    const z = e.target.closest('[data-zoom]');
    if (!z || z.dataset.zoom === 'arrange') return;
    e.stopPropagation();
    if (z.dataset.zoom === 'fit') fit();
    else zoomAt(v.s * (z.dataset.zoom === 'in' ? 1.5 : 1 / 1.5), vw() / 2, viewEl.clientHeight / 2, true);
  });
  // Touch: two fingers zoom around the spot between them; once zoomed in, one finger moves the family in any
  // direction (the page holds still). A pinch that ends nearly all the way out settles back to the whole family.
  let moved = false, frame = 0;
  const draw = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; apply(); }); };
  const rel = (x, y) => { const r = viewEl.getBoundingClientRect(); return { x: x - r.left, y: y - r.top }; };
  let g = null; // the gesture in progress
  const startTwo = (t) => {
    const a = rel(t[0].clientX, t[0].clientY), b = rel(t[1].clientX, t[1].clientY);
    g = { two: true, d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, s: v.s, x: v.x, y: v.y };
  };
  const startOne = (t) => { const p = rel(t.clientX, t.clientY); g = { two: false, px: p.x, py: p.y, x: v.x, y: v.y, pan: zoomed() }; };
  viewEl.addEventListener('touchstart', (e) => {
    if (e.target.closest('.fam-zoom, .fam-arrange')) return;
    if (viewEl.classList.contains('arranging') && e.touches.length === 1 && e.target.closest('.fam-bub')) { g = null; return; } // dragging a circle
    map.style.transition = '';
    if (e.touches.length >= 2) { e.preventDefault(); startTwo(e.touches); moved = true; return; }
    startOne(e.touches[0]); moved = false;
  }, { passive: false });
  viewEl.addEventListener('touchmove', (e) => {
    if (!g) return;
    if (e.touches.length >= 2) {
      e.preventDefault();
      if (!g.two) startTwo(e.touches);
      const a = rel(e.touches[0].clientX, e.touches[0].clientY), b = rel(e.touches[1].clientX, e.touches[1].clientY);
      const d = Math.hypot(a.x - b.x, a.y - b.y), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const { minS, maxS } = limits(), s = Math.min(maxS, Math.max(minS, g.s * d / g.d)), k = s / g.s;
      v.s = s; v.x = mx - (g.mx - g.x) * k; v.y = my - (g.my - g.y) * k;
      draw(); return;
    }
    if (g.two) { startOne(e.touches[0]); g.pan = zoomed(); } // one finger left after a pinch: carry on moving from here
    if (!g.pan) return; // not zoomed in: the page scrolls
    e.preventDefault();
    const p = rel(e.touches[0].clientX, e.touches[0].clientY), dx = p.x - g.px, dy = p.y - g.py;
    if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
    v.x = g.x + dx; v.y = g.y + dy; draw();
  }, { passive: false });
  const settle = () => { if (v.s < limits().minS * 1.12) fit(); };
  viewEl.addEventListener('touchend', (e) => {
    if (!e.touches.length) { if (g?.two) settle(); g = null; }
    else if (g?.two && e.touches.length === 1) startOne(e.touches[0]);
  });
  viewEl.addEventListener('touchcancel', () => { g = null; });
  // Safari's own page zoom stays out of the family view.
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((t) => viewEl.addEventListener(t, (e) => e.preventDefault()));
  // A mouse drags in any direction.
  let m = null;
  viewEl.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse' || e.button || e.target.closest('.fam-zoom, .fam-arrange')) return; const p = rel(e.clientX, e.clientY); m = { px: p.x, py: p.y, x: v.x, y: v.y }; moved = false; });
  // (The view is redrawn with the page, so listeners stay on it, not on the window; it holds the mouse once a drag starts.)
  viewEl.addEventListener('pointermove', (e) => {
    if (!m || e.pointerType !== 'mouse') return;
    const p = rel(e.clientX, e.clientY), dx = p.x - m.px, dy = p.y - m.py;
    if (!moved && Math.abs(dx) + Math.abs(dy) > 5) { moved = true; try { viewEl.setPointerCapture(e.pointerId); } catch (er) {} }
    if (moved) { v.x = m.x + dx; v.y = m.y + dy; draw(); }
  });
  ['pointerup', 'pointercancel'].forEach((t) => viewEl.addEventListener(t, () => { m = null; }));
  viewEl.addEventListener('click', (e) => { if (moved && !e.target.closest('[data-zoom]')) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  // A trackpad or mouse wheel zooms only with Ctrl/pinch; plain scrolling scrolls the page.
  viewEl.addEventListener('wheel', (e) => { if (!e.ctrlKey && !zoomed()) return; e.preventDefault(); const r = rel(e.clientX, e.clientY); if (e.ctrlKey) zoomAt(v.s * Math.exp(-e.deltaY * 0.01), r.x, r.y); else { v.x -= e.deltaX; v.y -= e.deltaY; draw(); } }, { passive: false });
  // Turning the phone or resizing the window: keep the family in view.
  addEventListener('resize', () => { if (document.body.contains(viewEl)) apply(); });
}

// Tapping a circle: everyone in that household, with ways to reach them.
export function openHousehold(app, hid, act, extra = null) {
  const st = app.state, h = app.household(hid);
  if (!h) return;
  const people = app.membersOf(hid), mine = hid === app.myMember()?.householdId;
  const ci = !mine && checkin(app, hid);
  const cel = celebrations(app)[hid];
  document.querySelectorAll('.sheet-wrap.hh-sheet').forEach((w) => w.remove());
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap hh-sheet';
  wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(h.name)}" style="${hhVars(h)}">
    <div class="sheet-head"><h2>${names(h.name)}</h2><button type="button" class="icon-btn" data-x aria-label="Close">${icon('x')}</button></div>
    ${cel ? `<p class="hh-cel">${esc(cel.text)}</p>` : ''}
    ${ci ? `<p class="muted small">${ci.overdue ? (ci.last ? `Last messaged ${ci.days} days ago. Time to check in.` : 'Not messaged yet. Time to check in.') : `Checked in ${ci.days === 0 ? 'today' : ci.days + ' days ago'}.`}</p>` : ''}
    <div class="card list">${people.map((m) => `<div class="li">${face(m)}<span class="li-main"><span class="li-title">${esc(m.name)}${m.id === st.me ? ' (you)' : ''}</span></span>
      ${m.id === st.me ? `<button class="btn sm ghost" data-act="photo">${icon('camera', 14)} ${m.photo ? 'Change photo' : 'Add photo'}</button>` : `<button class="btn sm ghost" data-act="msg-member" data-id="${esc(m.id)}">${icon('chat', 14)} Message</button>`}</div>`).join('')}</div>
    ${people.length > 1 || (people.length === 1 && people[0].id !== st.me) ? `<button class="btn wide" data-act="${people.length > 1 ? 'msg-household' : 'msg-member'}" data-id="${esc(people.length > 1 ? hid : people[0].id)}">${icon('chat', 16)} Message ${people.length > 1 ? esc(h.name) : esc(people[0].name)}</button>` : ''}
    ${extra ? `<button class="btn wide ghost" data-extra>${icon('family', 16)} ${esc(extra.label)}</button>` : ''}
  </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => {
    if (e.target === wrap || e.target.closest('[data-x]')) return close();
    if (extra && e.target.closest('[data-extra]')) { close(); extra.run(); return; }
    const b = e.target.closest('[data-act]');
    if (b) { close(); act({ target: b }); }
  });
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  wrap.querySelector('[data-x]').focus();
}
