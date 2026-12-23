// The family as deep space: one household sits in the middle (at first the head of the circle), the households that
// came from it gather close around it, and their own children's homes cling to those as small faint bubbles further
// back. Spread two fingers on a family to fly in: it becomes the middle and its children's homes come forward.
// Pinch to come back out. Past the youngest generation, flying in once more brings you home to the head.
import { esc, icon, face, names, hhVars, hhLight, familyTree } from './ui.js';
import { checkin } from './hub.js';

const focusBy = new Map(); // which household is in the middle, per circle
let last = null; // { app, root } from the latest draw, for the "fly in" button on a household's sheet
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Who sits where: the head in the middle; every household's "children" are the households under it.
// Households not under anyone (and other family trees) gather round the head, so everyone is somewhere.
function tree(app) {
  const hs = app.state.households;
  const rows = familyTree(hs);
  const byId = new Map(hs.map((h) => [h.id, h]));
  const kids = new Map(hs.map((h) => [h.id, []]));
  const parent = new Map();
  rows.forEach(({ h }) => { const p = h.parentId && byId.get(h.parentId); if (p && p.id !== h.id && kids.has(p.id)) { kids.get(p.id).push(h); parent.set(h.id, p.id); } });
  const roots = rows.filter(({ h }) => !parent.has(h.id)).map(({ h }) => h);
  // The head: the first family tree (a household with others under it); without one, the first household.
  const head = roots.find((h) => kids.get(h.id).length) || roots[0] || null;
  if (head) roots.forEach((h) => { if (h !== head) { kids.get(head.id).push(h); parent.set(h.id, head.id); } });
  return { head, byId, kids, parent };
}

function focusOf(app, t) {
  const id = focusBy.get(app.state.cid);
  return (id && t.byId.get(id)) || t.head;
}
function pathTo(t, h) {
  const out = [];
  for (let cur = h, guard = 0; cur && guard < 50; cur = t.byId.get(t.parent.get(cur.id)), guard++) out.unshift(cur);
  return out;
}

// Positions in "space" units, the middle at 0,0. Bubbles in one family touch; the next generation clings to its
// parents. Everything stays within xMax of the middle, so it fits the width of the phone at a readable size,
// and the view grows taller instead of shrinking everyone.
const MID = 150, RING = 104, FAR = 66;
function layout(app, t, f, xMax) {
  const ring = t.kids.get(f.id) || [];
  const n = ring.length;
  const out = [{ h: f, x: 0, y: 0, d: MID, kind: 'mid' }];
  const placed = [out[0]];
  const free = (x, y, d, gap = 3) => Math.abs(x) + d / 2 <= xMax + 0.5 && placed.every((q) => Math.hypot(x - q.x, y - q.y) >= (q.d + d) / 2 + gap - 0.5);
  // The ring: touching the middle where there's room; with many households it grows, taller rather than wider.
  const R0 = MID / 2 + RING / 2 + 4;
  const R = n ? Math.max(R0, (n * (RING + 6)) / (2 * Math.PI)) : 0;
  const rx = Math.min(R, xMax - RING / 2), ry = Math.max(R, (R * R) / rx);
  const ringBubs = ring.map((h, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    const depth = (Math.sin(a) + 1) / 2; // the top of the ring sits a touch further back
    const b = { h, x: Math.cos(a) * rx, y: Math.sin(a) * ry, d: Math.round(RING * (0.95 + depth * 0.07)), kind: 'ring', depth, a };
    placed.push(b); out.push(b); return b;
  });
  // The next generation: each takes the nearest open spot touching its parents, starting straight outward.
  ringBubs.forEach((p) => {
    (t.kids.get(p.h.id) || []).slice(0, 6).forEach((k) => {
      let spot = null;
      for (let extra = 0; !spot && extra <= 40; extra += 8) {
        const dist = (p.d + FAR) / 2 - 2 + extra;
        for (let deg = 0; deg <= 165 && !spot; deg += 5) {
          for (const sign of deg ? [1, -1] : [1]) {
            const t2 = p.a + (sign * deg * Math.PI) / 180, x = p.x + dist * Math.cos(t2), y = p.y + dist * Math.sin(t2);
            if (free(x, y, FAR)) { spot = { x, y }; break; }
          }
        }
      }
      if (!spot) spot = { x: Math.max(-xMax + FAR / 2, Math.min(xMax - FAR / 2, p.x)), y: p.y + Math.sign(p.y || 1) * ((p.d + FAR) / 2 + 50) };
      const b = { h: k, x: spot.x, y: spot.y, d: FAR, kind: 'far', depth: p.depth };
      placed.push(b); out.push(b);
    });
  });
  // draw order: the next generation at the back, then the ring from back (top) to front, the middle on top
  const rank = { far: 0, ring: 1, mid: 2 };
  out.sort((p, q) => rank[p.kind] - rank[q.kind] || (p.depth ?? 0) - (q.depth ?? 0));
  const box = { x0: Math.min(...out.map((b) => b.x - b.d / 2)), x1: Math.max(...out.map((b) => b.x + b.d / 2)), y0: Math.min(...out.map((b) => b.y - b.d / 2)), y1: Math.max(...out.map((b) => b.y + b.d / 2)) };
  return { bubs: out, box, empty: !n };
}

function bubble(app, b) {
  const h = b.h, people = app.membersOf(h.id);
  const mine = h.id === app.myMember()?.householdId;
  const due = b.kind !== 'far' && !mine && checkin(app, h.id)?.overdue;
  const style = `left:${Math.round(b.x - b.d / 2)}px;top:${Math.round(b.y - b.d / 2)}px;width:${b.d}px;height:${b.d}px;${hhVars(h)}`;
  const fill = '<span class="bub-fill" aria-hidden="true"><i class="bub-film"></i><i class="bub-swirl"></i><i class="bub-glint"></i></span>';
  const label = `${esc(h.name)}${mine ? ', your family' : ''}${due ? ', time to check in' : ''}`;
  if (b.kind === 'far') return `<button type="button" class="fam-bub sp-far ${hhLight(h) ? 'light' : ''}" data-act="hh-open" data-id="${esc(h.id)}" style="${style}" aria-label="${label}. Open">${fill}<span class="sp-in"><span class="sp-name">${names(h.name)}</span></span></button>`;
  const show = b.kind === 'mid' ? people.slice(0, 6) : people.slice(0, 4);
  const a = b.kind === 'mid' ? (show.length <= 2 ? 42 : show.length <= 4 ? 34 : 28) : 22;
  return `<button type="button" class="fam-bub sp-${b.kind} ${b.kind === 'mid' ? 'head' : ''} ${mine ? 'mine' : ''} ${hhLight(h) ? 'light' : ''}" data-act="hh-open" data-id="${esc(h.id)}" style="${style}" aria-label="${label}. Open">
      ${fill}
      <span class="sp-in">
        <span class="sp-name">${mine ? 'You · ' : ''}${names(h.name)}</span>
        ${show.length ? `<span class="sp-faces" style="--a:${a}px">${show.map((m) => face(m, 'bub-face')).join('')}${people.length > show.length ? `<span class="sp-more">+${people.length - show.length}</span>` : ''}</span>` : ''}
        ${b.kind === 'mid' && show.length > 1 && show.length <= 4 ? `<span class="sp-who">${show.map((m) => esc(m.name)).join(' · ')}</span>` : ''}
      </span>
      ${due ? `<span class="bub-due" aria-hidden="true">${icon('bell', 13)}</span>` : ''}
    </button>`;
}

export function spaceHTML(anyDue = false) {
  return `<div class="fam-view glass sp-view" id="sp-view">
      <div class="sp-stars" aria-hidden="true"></div>
      <nav class="sp-crumbs" aria-label="Where you are"></nav>
      <div class="sp-stage"></div>
      <div class="sp-tunnel" aria-hidden="true">${Array.from({ length: 7 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>
      <div class="fam-zoom" role="group" aria-label="Move around">
        <button type="button" class="icon-btn sm" data-sp="up" aria-label="Back out one generation">−</button>
        <button type="button" class="icon-btn sm" data-sp="home" aria-label="Back to the middle of the family">${icon('family', 16)}</button>
      </div>
      <p class="sp-end" hidden>No more circles past here</p>
    </div>
    <p class="hint center">Spread two fingers on a family to go deeper. Pinch to come back out. Tap a circle to message them.${anyDue ? ` <span class="due-key">${icon('bell', 13)} means it's time to check in.</span>` : ''}</p>`;
}

// Draw the level in the middle right now (no animation), sized to fit the view.
function paint(app, root) {
  const view = root.querySelector('#sp-view');
  if (!view) return null;
  const t = tree(app);
  const stage = view.querySelector('.sp-stage');
  if (!t.head) { stage.innerHTML = ''; view.querySelector('.sp-crumbs').innerHTML = ''; return null; }
  const f = focusOf(app, t);
  // Size: as big as the width allows (about 1 on a phone), then the view is just tall enough for the family.
  const w = view.clientWidth || 360, top = 52, bottom = 14;
  let s = Math.min(1.1, Math.max(0.72, (w - 12) / 450));
  const L = layout(app, t, f, (w - 12) / 2 / s);
  const bw = L.box.x1 - L.box.x0, bh = L.box.y1 - L.box.y0;
  const maxH = Math.max(380, innerHeight * 0.86);
  s = Math.min(s, (w - 12) / bw, (maxH - top - bottom) / bh);
  const h = Math.max(300, Math.round(top + bh * s + bottom + (L.empty && f !== t.head ? 26 : 0)));
  view.style.height = h + 'px';
  stage.innerHTML = L.bubs.map((b) => bubble(app, b)).join('');
  const path = pathTo(t, f);
  view.querySelector('.sp-crumbs').innerHTML = path.map((h2, i) => i === path.length - 1
    ? `<b>${names(h2.name)}</b>` : `<button type="button" data-sp-go="${esc(h2.id)}">${names(h2.name)}</button><span aria-hidden="true">›</span>`).join('');
  view.querySelector('[data-sp="up"]').disabled = f === t.head;
  view.querySelector('[data-sp="home"]').disabled = f === t.head;
  view.querySelector('.sp-end').hidden = !L.empty || f === t.head;
  // the stage's 0,0 is the middle bubble's center
  const cx = w / 2 - (L.box.x0 + bw / 2) * s, cy = top + (h - top - bottom - bh * s) / 2 - L.box.y0 * s;
  view._sp = { t, f, L, s, cx, cy };
  stage.style.setProperty('--s', s);
  stage.style.left = cx + 'px'; stage.style.top = cy + 'px';
  stage.style.transform = `scale(${s})`;
  return view._sp;
}

// Fly somewhere: 'in' (to a household in the ring), 'out' (to the parents), 'home' (the loop back to the head).
function go(app, root, kind, id, at) {
  const view = root.querySelector('#sp-view'), sp = view?._sp;
  if (!sp || view.classList.contains('flying')) return;
  const stage = view.querySelector('.sp-stage');
  const set = () => { if (id) focusBy.set(app.state.cid, id); else focusBy.delete(app.state.cid); };
  if (calm()) { set(); paint(app, root); return; }
  view.classList.add('flying');
  // leaving: fly toward the chosen family (or away, going out)
  let tx = 0, ty = 0, k = 0.45;
  if (kind === 'in' && at) { tx = -at.x * sp.s * 2.6; ty = -at.y * sp.s * 2.6; k = 2.6; }
  if (kind === 'home') { k = 3.2; view.classList.add('warp'); }
  stage.style.transition = 'transform .38s cubic-bezier(.5,0,.75,0), opacity .38s ease-in';
  stage.style.transform = `translate(${tx}px, ${ty}px) scale(${sp.s * k})`;
  stage.style.opacity = '0';
  setTimeout(() => {
    set();
    const n = paint(app, root);
    stage.style.transition = 'none';
    // arriving: the new level comes forward from deeper in space (going out, it settles back from in front)
    stage.style.transform = `scale(${(n?.s || 1) * (kind === 'out' ? 1.9 : 0.4)})`;
    stage.style.opacity = '0';
    void stage.offsetWidth;
    stage.style.transition = 'transform .5s cubic-bezier(.2,.8,.25,1), opacity .4s ease-out';
    stage.style.transform = `scale(${n?.s || 1})`;
    stage.style.opacity = '1';
    setTimeout(() => { view.classList.remove('flying', 'warp'); stage.style.transition = ''; }, kind === 'home' ? 700 : 520);
  }, kind === 'home' ? 520 : 380);
}

// The nearest family in the ring to a spot on the screen (or null when nothing is in the ring).
function nearestRing(view, px, py) {
  const sp = view._sp; if (!sp) return null;
  const wx = (px - sp.cx) / sp.s, wy = (py - sp.cy) / sp.s;
  let best = null, bd = Infinity;
  for (const b of sp.L.bubs) {
    if (b.kind === 'mid') continue;
    const d = Math.hypot(b.x - wx, b.y - wy) - b.d / 2;
    if (d < bd) { bd = d; best = b; }
  }
  if (best?.kind === 'far') { // a faint grandchild: fly to its parents in the ring first
    const pid = sp.t.parent.get(best.h.id);
    return sp.L.bubs.find((b) => b.kind === 'ring' && b.h.id === pid) || best;
  }
  return best;
}
function flyIn(app, root, b) {
  const sp = root.querySelector('#sp-view')?._sp;
  if (!sp) return;
  if (!b) { if (sp.L.empty) go(app, root, 'home', null); return; } // the youngest generation: back home
  go(app, root, 'in', b.h.id, b);
}
function flyOut(app, root) {
  const sp = root.querySelector('#sp-view')?._sp;
  if (!sp || sp.f === sp.t.head) return;
  const pid = sp.t.parent.get(sp.f.id);
  go(app, root, 'out', pid === sp.t.head.id ? null : pid);
}

// For a household's sheet: a button to fly in to them (when they aren't already in the middle).
export function diveOption(app, hid) {
  if (!last || last.app !== app) return null;
  const view = last.root.querySelector('#sp-view'), sp = view?._sp;
  if (!sp || sp.f.id === hid) return null;
  const b = sp.L.bubs.find((x) => x.h.id === hid);
  if (!b) return null;
  const target = b.kind === 'far' ? null : b;
  const root = last.root;
  return { label: 'Fly in to their family', run: () => {
    if (target) return flyIn(app, root, target);
    focusBy.set(app.state.cid, hid); go(app, root, 'in', hid, b); // a faint grandchild: straight there
  } };
}

export function drawSpace(app, root) {
  last = { app, root };
  const view = root.querySelector('#sp-view');
  if (!view) return;
  paint(app, root);
  if (view.dataset.wired) return;
  view.dataset.wired = '1';
  const stage = view.querySelector('.sp-stage');
  view.addEventListener('click', (e) => {
    const b = e.target.closest('[data-sp]'), c = e.target.closest('[data-sp-go]');
    if (!b && !c) return;
    e.stopPropagation();
    if (c) { const sp = view._sp; go(app, root, 'out', c.dataset.spGo === sp.t.head.id ? null : c.dataset.spGo); return; }
    if (b.dataset.sp === 'up') flyOut(app, root);
    if (b.dataset.sp === 'home') go(app, root, 'out', null);
  });
  // Two fingers: the level follows the pinch, then on letting go it flies in, flies out, or settles back.
  const rel = (x, y) => { const r = view.getBoundingClientRect(); return { x: x - r.left, y: y - r.top }; };
  let g = null, swallow = false;
  const pinch = (ts) => { const a = rel(ts[0].clientX, ts[0].clientY), b = rel(ts[1].clientX, ts[1].clientY); return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  view.addEventListener('touchstart', (e) => {
    if (e.touches.length < 2 || e.target.closest('.fam-zoom, .sp-crumbs') || view.classList.contains('flying')) return;
    e.preventDefault();
    const p = pinch(e.touches); g = { d0: p.d, x0: p.x, y0: p.y, r: 1, x: p.x, y: p.y };
    stage.style.transition = 'none';
  }, { passive: false });
  view.addEventListener('touchmove', (e) => {
    if (!g || e.touches.length < 2) return;
    e.preventDefault();
    const p = pinch(e.touches), sp = view._sp;
    g.r = Math.min(2.2, Math.max(0.55, p.d / g.d0)); g.x = p.x; g.y = p.y;
    // grow around the spot between the fingers
    const ox = (g.x0 - sp.cx) * (1 - g.r), oy = (g.y0 - sp.cy) * (1 - g.r);
    stage.style.transform = `translate(${ox}px, ${oy}px) scale(${sp.s * g.r})`;
  }, { passive: false });
  const end = () => {
    if (!g) return;
    const { r, x0, y0 } = g; g = null; swallow = true; setTimeout(() => { swallow = false; }, 350);
    if (r > 1.25) flyIn(app, root, nearestRing(view, x0, y0));
    else if (r < 0.8 && view._sp.f !== view._sp.t.head) flyOut(app, root);
    else { stage.style.transition = 'transform .3s ease-out'; stage.style.transform = `scale(${view._sp.s})`; }
  };
  view.addEventListener('touchend', (e) => { if (e.touches.length < 2) end(); });
  view.addEventListener('touchcancel', end);
  // a pinch that ends on a circle doesn't also open it
  view.addEventListener('click', (e) => { if (swallow && e.target.closest('.fam-bub')) { e.stopPropagation(); e.preventDefault(); } }, true);
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((t) => view.addEventListener(t, (e) => e.preventDefault()));
  // Trackpad pinch (Ctrl + wheel) on a computer does the same.
  let wheelAt = 0;
  view.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const now = Date.now(); if (now - wheelAt < 700 || Math.abs(e.deltaY) < 2) return; wheelAt = now;
    const p = rel(e.clientX, e.clientY);
    if (e.deltaY < 0) flyIn(app, root, nearestRing(view, p.x, p.y)); else flyOut(app, root);
  }, { passive: false });
  addEventListener('resize', () => { if (document.body.contains(view) && !view.classList.contains('flying')) paint(app, root); });
}
