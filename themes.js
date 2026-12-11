// Circle colors. Each circle picks one of twelve colors, or a two-tone pair (circles/{cid}.theme). The app's accent follows it,
// and every household gets its own shade of that color, so the Family tab and each chat read as one family.
// All colors are worked out here so white text on a household shade, and the accent as text, always stay
// easy to read (at least 4.5:1, the accessibility bar).

export const THEMES = [
  { key: 'evergreen', label: 'Green', h: 155, s: 33 },
  { key: 'teal', label: 'Teal', h: 178, s: 60 },
  { key: 'ocean', label: 'Blue', h: 210, s: 70 },
  { key: 'navy', label: 'Navy', h: 226, s: 50 },
  { key: 'plum', label: 'Purple', h: 270, s: 40 },
  { key: 'berry', label: 'Berry', h: 318, s: 50 },
  { key: 'rose', label: 'Pink', h: 342, s: 62 },
  { key: 'crimson', label: 'Red', h: 356, s: 66 },
  { key: 'orange', label: 'Orange', h: 22, s: 88 },
  { key: 'amber', label: 'Gold', h: 40, s: 85 },
  { key: 'cocoa', label: 'Brown', h: 25, s: 32 },
  { key: 'slate', label: 'Gray', h: 215, s: 14 },
];
// Two-tone circle colors (school and team style colors, named by color only). The app's accent is the first color;
// households alternate between shades of both. Light shades (white, cream, gold, orange) get dark text: `ink`.
const TWO_TONE = [
  { key: 'scarlet', label: 'Scarlet & Gray', tint: '#BB0000', dark: '#FF6B6B', darkText: '#FF9090', ink: '#2B0000',
    shades: [['#BB0000', 'Scarlet'], ['#666666', 'Gray'], ['#8E0A0A', 'Deep scarlet'], ['#45494E', 'Charcoal'], ['#CC1F26', 'Bright scarlet'], ['#6A6F75', 'Silver gray'], ['#A3241D', 'Brick'], ['#565C64', 'Slate']] },
  { key: 'royal', label: 'Royal & Light blue', tint: '#0047BA', dark: '#6E9BFF', darkText: '#9CBBFF', ink: '#0B2A5C',
    shades: [['#0047BA', 'Royal'], ['#BFD5F5', 'Ice blue'], ['#002E5D', 'Navy'], ['#A9C6F0', 'Powder blue'], ['#1B5FD1', 'Bright royal'], ['#D2E3FB', 'Frost blue'], ['#003A8C', 'Deep royal'], ['#8FB4EA', 'Sky blue']] },
  { key: 'crimsoncream', label: 'Crimson & Cream', tint: '#9E1B32', dark: '#FF7A8E', darkText: '#FF9DAC', ink: '#4A0D18',
    shades: [['#9E1B32', 'Crimson'], ['#F3E9D2', 'Cream'], ['#7A1426', 'Deep crimson'], ['#E6D6B0', 'Sand'], ['#B8233D', 'Bright crimson'], ['#F8F1E2', 'Ivory'], ['#5E1020', 'Wine'], ['#DCC9A0', 'Wheat']] },
  { key: 'greengold', label: 'Green & Gold', tint: '#1E5631', dark: '#6FCF8C', darkText: '#8FDBA6', ink: '#3A2A00',
    shades: [['#1E5631', 'Forest'], ['#FFC72C', 'Gold'], ['#2E7D45', 'Green'], ['#F2B300', 'Deep gold'], ['#154025', 'Pine'], ['#FFD866', 'Bright gold'], ['#3B6E4A', 'Sage'], ['#E0A800', 'Old gold']] },
  { key: 'navyorange', label: 'Navy & Orange', tint: '#0C2340', dark: '#7FA6E0', darkText: '#A3C0EA', ink: '#3A1800',
    shades: [['#0C2340', 'Navy'], ['#E8650E', 'Orange'], ['#1D3A63', 'Blue navy'], ['#F28C38', 'Light orange'], ['#05162B', 'Midnight'], ['#C4520A', 'Burnt orange'], ['#2E4E7E', 'Steel navy'], ['#F9A65A', 'Peach']] },
];
TWO_TONE.forEach((t) => THEMES.push({ key: t.key, label: t.label, two: t }));
export const DEFAULT_THEME = 'evergreen';

// Household shade keys are the same in every color, so a household keeps its place when the circle's color changes.
const SHADES = [
  ['forest', 'Classic', 0, 0, 0], ['emerald', 'Bright', 5, 14, 4], ['sage', 'Soft', 0, -24, 4], ['moss', 'Warm', -11, 0, -3],
  ['teal', 'Cool', 11, 0, -2], ['pine', 'Deep', 0, 0, -12], ['fern', 'Fresh', -6, 8, 7], ['olive', 'Dusky', 14, -18, -7],
];
// The original greens, kept exactly so circles made before colors look the same.
const EVERGREEN_SHADES = ['#2F5D4A', '#0B7A55', '#4F6F58', '#5B6B1F', '#17675F', '#1F4F3F', '#3E7A2E', '#6A6A2A'];

// ───────── color math ─────────
// No household is white: a near-white shade (light and almost colorless) is mixed with the circle's color until it
// clearly has some color, and if two shades come out the same, the second gets a little more.
const chroma = (c) => (Math.max(...c) - Math.min(...c)) / 255;
const whiteish = (c) => lum(c) > 0.6 && chroma(c) < 0.15;
function noWhite(list, tint) {
  const seen = new Set();
  return list.map((x) => {
    const c0 = [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
    let c = c0, t = 0;
    while ((whiteish(c) || seen.has(hex(c))) && t < 0.9) { t += 0.04; c = c0.map((v, i) => Math.round(v + (tint[i] - v) * t)); }
    seen.add(hex(c));
    return hex(c);
  });
}
function hsl(h, s, l) {
  h = ((h % 360) + 360) % 360; s = Math.max(0, Math.min(100, s)) / 100; l = Math.max(0, Math.min(100, l)) / 100;
  const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n) => Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))));
  return [f(0), f(8), f(4)];
}
const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const WHITE = [255, 255, 255], DARK_BG = [28, 28, 30];
const rgba = (c, a) => `rgba(${c.join(', ')}, ${a})`;
const rgb = (c) => `rgb(${c.join(' ')})`;
// Darken (or lighten) until the color meets the contrast goal against `other`.
function until(h, s, l, other, goal, step) { let c = hsl(h, s, l); while (contrast(c, other) < goal && l > 2 && l < 98) { l += step; c = hsl(h, s, l); } return c; }

const cache = new Map();
export function theme(key) {
  const t = THEMES.find((x) => x.key === key) || THEMES[0];
  if (cache.has(t.key)) return cache.get(t.key);
  let out;
  const unhex = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
  if (t.two) {
    const T = t.two, dt = unhex(T.dark);
    // dark-mode text on the accent: the darkest of the theme's own colors that reads well on it
    out = { light: { tint: unhex(T.tint), text: unhex(T.tint), on: WHITE }, dark: { tint: dt, text: unhex(T.darkText), on: contrast(dt, [12, 12, 14]) >= 4.5 ? [12, 12, 14] : WHITE },
      shades: noWhite(T.shades.map(([c]) => c), unhex(T.tint)), labels: T.shades.map(([, l]) => l), ink: T.ink, swatch2: T.shades[1][0] };
  } else if (t.key === 'evergreen') {
    out = { light: { tint: [47, 93, 74], text: [47, 93, 74], on: WHITE }, dark: { tint: [98, 180, 141], text: [122, 201, 162], on: [8, 28, 20] }, shades: EVERGREEN_SHADES };
  } else {
    const lt = until(t.h, t.s, 46, WHITE, 5, -1);                        // white text on it, and it as text on white
    const dt = until(t.h, Math.min(t.s, 62), 56, DARK_BG, 6, 1);          // a light accent for dark mode
    const dx = until(t.h, Math.min(t.s, 70), 66, DARK_BG, 8, 1);          // accent-colored words in dark mode
    const shades = SHADES.map(([, , dh, ds, dl]) => hex(until(t.h + dh, t.s + ds, 40 + dl, WHITE, 4.6, -1)));
    out = { light: { tint: lt, text: lt, on: WHITE }, dark: { tint: dt, text: dx, on: hsl(t.h, 45, 9) }, shades };
  }
  out.key = t.key; out.label = t.label; out.swatch = hex(out.light.tint); out.swatch2 = out.swatch2 || null;
  cache.set(t.key, out);
  return out;
}

// The shades for households in the current circle (same keys as before colors existed).
// Each shade also says what color text reads on it (white, or the theme's dark ink on light shades), and gives
// light shades an edge so a white bubble still shows on a white page.
export function shades(key) {
  const t = theme(key), sh = t.shades;
  return SHADES.map(([k, label], i) => {
    const value = sh[i], light = contrast(unhexColor(value), WHITE) < 4.5;
    return { key: k, label: t.labels?.[i] || label, value, light, ink: light ? (t.ink || '#111') : '#fff', edge: light ? hex(t.light.tint) : 'transparent' };
  });
}
const unhexColor = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));

// The family circles' night-sky glass (Family tab), in this circle's color: the same sky, glass, rim and glow in
// every circle, only the color changes. Worked out from the theme's main color; Navy gives the original design.
// Returns CSS variables holding "r g b" so the stylesheet can add its own see-through amounts.
function rgbToHs([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
  if (!d) return { h: 220, s: 0, l: l * 100 };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: (h * 60 + 360) % 360, s: s * 100, l: l * 100 };
}
export function glassVars(key) {
  const t = theme(key), { h, s } = rgbToHs(t.light.tint);
  const k = Math.min(1.3, Math.max(0.22, s / 50)); // how colorful: Gray stays gray, Navy is the design, bright colors a bit more
  const sat = (x) => Math.min(100, x * k), c = (hh, ss, ll) => hsl(hh, sat(ss), ll).join(' ');
  const m = (hh, ll) => hsl(hh, Math.min(17, s * 0.6), ll).join(' ');
  // The bubbles themselves stay vivid in every color (Gray stays gray).
  const v = (hh, ss, ll) => hsl(hh, ss * (s < 18 ? k : Math.min(1.1, Math.max(0.9, s / 50))), ll).join(' ');
  let midL = 45; while (contrast(v(h - 1, 82, midL).split(' ').map(Number), WHITE) < 3.4 && midL > 24) midL--; // white names stay readable
  const mid = v(h - 1, 82, midL);
  const vars = {
    // The background, middle to edge: the same slightly muted amount in every color, so the bubbles stand out from it.
    'sky-1': m(h - 2, 35), 'sky-2': m(h, 28), 'sky-3': m(h + 2, 21), 'sky-4': m(h + 4, 16),
    // Each bubble, solid so the background never dulls it: bright where the light hits, rich through the middle, deep
    // toward the far side, and a lit edge all the way round.
    'bub-hi': v(h - 5, 92, midL + 17), 'bub-mid': mid, 'bub-deep': v(h + 3, 84, Math.round(midL * 0.6)), 'bub-edge': v(h - 6, 92, midL + 10),
    'glass-mid': c(h - 1, 60, 43), 'glass-deep': c(h + 1, 65, 33), 'glass-edge': c(h - 6, 100, 69), 'glass-rim': c(h - 11, 100, 83), // the glass
    'glass-glow': c(h - 27, 100, 67), // the glow and the center household's ring
    'glass-ink': c(h - 3, 64, 29), // initials on the white circles
  };
  // Two-tone colors: the first color is the sky and the glass; the second lights the rim, the edge, the glow and
  // the center ring. The second color never fills a bubble, so a pale one (light blue, cream, silver) can't wash the
  // bubbles out to white behind the photos.
  const def = THEMES.find((x) => x.key === t.key);
  if (def?.two) {
    // The second color as itself: a pale one stays pale (icy blue, cream, silver), a strong one stays strong.
    const two = rgbToHs(unhexColor(def.two.shades[1][0])), c2 = (l) => hsl(two.h, two.s, l).join(' ');
    const glowL = Math.min(86, Math.max(two.s < 10 ? 74 : 64, two.l));
    Object.assign(vars, { 'glass-edge': c2(Math.max(58, glowL - 10)), 'glass-rim': c2(Math.min(92, glowL + 8)), 'glass-glow': c2(glowL) });
  }
  // Words on the glow (the + button, Save): white, or the deep sky color when the glow is too pale for white.
  const glow = vars['glass-glow'].split(' ').map(Number);
  vars['glass-on'] = contrast(glow, WHITE) >= 2.2 ? '255 255 255' : vars['sky-4'];
  return Object.entries(vars).map(([n, v]) => `--${n}: ${v};`).join(' ');
}

let current = DEFAULT_THEME;
export const currentTheme = () => current;

// Paint the app in this circle's color (light and dark). Called whenever the circle loads or its color changes.
export function applyTheme(key) {
  const t = theme(key);
  current = t.key;
  const vars = (m) => `--tint: ${rgb(m.tint)}; --tint-text: ${rgb(m.text)}; --on-tint: ${rgb(m.on)}; --tint-soft: ${rgba(m.tint, 0.13)};`;
  let el = document.getElementById('oc-theme');
  if (!el) { el = document.createElement('style'); el.id = 'oc-theme'; document.head.appendChild(el); }
  el.textContent = `:root { ${vars(t.light)} ${glassVars(t.key)} }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${vars(t.dark)} } }
:root[data-theme="dark"] { ${vars(t.dark)} }`;
}
