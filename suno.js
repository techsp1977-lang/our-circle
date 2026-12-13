// Write a song with Suno: a description of the year (a prompt) and a style, for Suno to write and sing its own song.
// Suno has no way for other apps to make a song, so the family copies them into Suno themselves, and brings the
// finished song back with "Add a song for the family" (then "Match video to song" lines the video up with it).
// The family ticks which big days, trips and activities to highlight; "New prompt" tells the same year a different
// way each time (and changes the style a little), so every song Suno makes comes out different.
import { sheet, toast, esc } from './ui.js';

export const SUNO_URL = 'https://suno.com/create';
const MOODS = [['upbeat pop', 'Upbeat pop'], ['warm acoustic folk', 'Warm acoustic'], ['country', 'Country'], ['feel-good rock', 'Rock anthem'],
  ['gentle piano ballad', 'Gentle piano ballad'], ['folk singalong', 'Folk singalong']];

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen',
  'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const say = (n) => n < 20 ? WORDS[n] : n < 100 ? TENS[Math.floor(n / 10)] + (n % 10 ? '-' + WORDS[n % 10] : '') : n === 100 ? 'one hundred' : String(n);
const join = (a) => a.length <= 1 ? (a[0] || '') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`;

// What the albums are about, from their names and captions (the pictures themselves aren't looked at).
const ACTIVITIES = [
  [/\bhik(e|es|ed|ing)\b|\bsummit\b|national park|canyon/i, 'hiking', 'hiking up the trails'],
  [/\bbik(e|es|ed|ing)\b|\bcycl(e|ing)\b|\bmtb\b/i, 'biking', 'riding bikes down every road'],
  [/\bski(s|ed|ing)?\b|snowboard|\bslopes\b/i, 'skiing', 'skiing down the mountain snow'],
  [/\bbeach\b|\bocean\b|\bsurf|\bsnorkel|\bcoast\b/i, 'the beach', 'sand and waves along the beach'],
  [/\bcamp(ing|out|ed)?\b|\btent\b|\bcampfire\b/i, 'camping', 'camping out beneath the stars'],
  [/\bfish(ing|ed)?\b/i, 'fishing', 'casting lines out on the water'],
  [/\bswim(ming)?\b|\bpool\b/i, 'swimming', 'splashing in the swimming pool'],
  [/\bboat(ing)?\b|\bkayak|\bcanoe|\bpaddle|\blake\b/i, 'the lake', 'boats and paddles on the lake'],
  [/\bsoccer\b/i, 'soccer', 'cheering on the soccer field'],
  [/\bbaseball\b|\bsoftball\b/i, 'baseball', 'ball games under summer lights'],
  [/\bbasketball\b|\bhoops\b/i, 'basketball', 'shooting hoops till the sun went down'],
  [/\bfootball\b/i, 'football', 'Friday nights and football games'],
  [/\bgolf/i, 'golf', 'chasing golf balls down the green'],
  [/\bdanc(e|ing)\b|\brecital\b|\bballet\b/i, 'dancing', 'dancing at the big recital'],
  [/\bconcert\b|\bband\b|\bchoir\b/i, 'music', 'singing loud at every show'],
  [/disney|theme park|\bsix flags\b|amusement|roller ?coaster/i, 'theme parks', 'screaming on the roller coasters'],
  [/\bcruise\b/i, 'a cruise', 'sailing off on a cruise ship'],
  [/road ?trip/i, 'road trips', 'windows down on a long road trip'],
  [/\bsled(ding)?\b|\bsnow\b/i, 'the snow', 'sledding down the snowy hills'],
  [/\bgarden(ing)?\b/i, 'the garden', 'digging in the garden dirt'],
  [/\bbak(e|ing)\b|\bcook(ing)?\b/i, 'baking', 'flour on the kitchen floor'],
  [/\bhorse|\brodeo\b|\branch\b/i, 'horses', 'riding horses through the fields'],
  [/\bhunt(ing)?\b/i, 'hunting', 'early mornings out hunting'],
  [/\bclimb(ing)?\b/i, 'climbing', 'climbing higher on the rocks'],
];
const COUNTRIES = ['Argentina', 'Australia', 'Austria', 'Bahamas', 'Belgium', 'Belize', 'Brazil', 'Canada', 'Chile', 'China', 'Colombia', 'Costa Rica',
  'Croatia', 'Cuba', 'Czech Republic', 'Denmark', 'Dominican Republic', 'Ecuador', 'Egypt', 'England', 'Fiji', 'Finland', 'France', 'Germany', 'Ghana',
  'Greece', 'Guatemala', 'Honduras', 'Iceland', 'India', 'Indonesia', 'Ireland', 'Israel', 'Italy', 'Jamaica', 'Japan', 'Kenya', 'Korea', 'Mexico',
  'Morocco', 'Netherlands', 'New Zealand', 'Nicaragua', 'Norway', 'Panama', 'Peru', 'Philippines', 'Poland', 'Portugal', 'Puerto Rico', 'Scotland',
  'Singapore', 'South Africa', 'Spain', 'Sweden', 'Switzerland', 'Taiwan', 'Tanzania', 'Thailand', 'Tonga', 'Turkey', 'Samoa', 'Vietnam', 'Wales',
  'Hawaii', 'Alaska', 'Holland', 'the UK', 'Europe', 'the Caribbean'];
const CITIES = { paris: 'France', rome: 'Italy', venice: 'Italy', florence: 'Italy', london: 'England', tokyo: 'Japan', cancun: 'Mexico',
  'cabo': 'Mexico', 'puerto vallarta': 'Mexico', barcelona: 'Spain', madrid: 'Spain', lisbon: 'Portugal', amsterdam: 'the Netherlands',
  dublin: 'Ireland', edinburgh: 'Scotland', athens: 'Greece', santorini: 'Greece', bali: 'Indonesia', sydney: 'Australia', toronto: 'Canada',
  vancouver: 'Canada', banff: 'Canada', maui: 'Hawaii', honolulu: 'Hawaii', oahu: 'Hawaii', kauai: 'Hawaii', berlin: 'Germany', munich: 'Germany',
  zurich: 'Switzerland', vienna: 'Austria', prague: 'the Czech Republic', reykjavik: 'Iceland', seoul: 'Korea', 'costa rica': 'Costa Rica' };
const placeOf = (text) => {
  const t = ' ' + String(text || '').toLowerCase() + ' ';
  const c = COUNTRIES.find((x) => new RegExp(`[^a-z]${x.replace(/^the /i, '').toLowerCase()}[^a-z]`).test(t));
  if (c) return c;
  const k = Object.keys(CITIES).find((x) => new RegExp(`[^a-z]${x}[^a-z]`).test(t));
  return k ? CITIES[k] : '';
};

// A big day in a few words for the prompt ("Gideon turning one", "welcoming baby Henry"), and for its checkbox.
function promptWords(d, first) {
  const b = d.big, e = b?.eyebrow || '', t = (s) => first(String(s || ''));
  if (!b) return t(d.title).replace(/\s*·\s*/g, ', ');
  const turned = /^(.*) turned (\d+)$/.exec(b.head || '');
  if (turned) return `${t(turned[1])} turning ${say(Number(turned[2]))}`;
  const h = t(b.head);
  if (e === 'Welcome to the family') return `welcoming baby ${h}`;
  if (e === 'Graduated') return `${h} graduating`;
  if (e === 'Just married') return `${h} getting married`;
  if (e === 'Called to serve') return `${h} leaving on a mission`;
  if (e === 'Baptized') return `${h} being baptized`;
  const yrs = /^(\d+) years? married$/.exec(b.head || '');
  if (yrs) return `${t(b.sub)}'s ${say(Number(yrs[1]))}-year anniversary`;
  return h;
}

// v: which version (0 the first; "New prompt" counts up). The same version always says it the same way.
const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

// What there is to sing about in the year: the big days (in the video's order, with their month), the trips and
// the activities, from the video's running order and the albums' names and captions.
export function yearInfo(app, year, data, show) {
  const c = app.state.circle || {}, name = c.name || 'our family';
  const people = data.people.filter((m) => m.name);
  const firstOf = (m) => String(m.name).split(' ')[0];
  const first = (s) => people.reduce((out, m) => (m.name.includes(' ') ? out.split(m.name).join(firstOf(m)) : out), s).replace(/ & /g, ' and ');
  const slides = show.slides;
  const monthAt = (t) => { let m = null; slides.forEach((s) => { if (s.kind === 'month' && s.start <= t + 0.01) m = s.label; }); return m; };
  const albumOf = new Map(); data.albums.forEach((a) => a.photos.forEach((p) => albumOf.set(p.url, a)));
  const acts = new Map(), places = new Map(), placeMonth = new Map();
  slides.filter((s) => s.kind === 'photo').forEach((s) => {
    const a = albumOf.get(s.url); if (!a) return;
    const text = `${a.title} ${a.caption || ''}`;
    ACTIVITIES.forEach(([re, noun]) => { if (re.test(text)) acts.set(noun, (acts.get(noun) || 0) + 1); });
    const pl = placeOf(text); if (pl) { places.set(pl, (places.get(pl) || 0) + 1); if (!placeMonth.has(pl)) placeMonth.set(pl, monthAt(s.start)); }
  });
  const top = (m) => [...m.entries()].sort((x, y) => y[1] - x[1]).map(([k]) => k);
  const items = [];
  slides.filter((s) => s.kind === 'big' || s.kind === 'day').forEach((d, i) => {
    const said = promptWords(d, first), month = monthAt(d.start + 0.01) || '';
    items.push({ key: 'd:' + `${d.date}|${d.title}`, kind: 'day', big: !!d.big, label: `${d.emoji || '✨'} ${first(String(d.title || said)).replace(/\s*·\s*/g, ' ')}`, said, month });
  });
  top(places).slice(0, 6).forEach((pl) => items.push({ key: 'p:' + pl, kind: 'place', big: true, label: `✈️ Trip to ${pl}`, said: pl, month: placeMonth.get(pl) || '' }));
  top(acts).slice(0, 5).forEach((a) => items.push({ key: 'a:' + a, kind: 'act', big: true, label: `${ACT_ICON[a] || '⭐'} ${a.charAt(0).toUpperCase() + a.slice(1)}`, said: a }));
  items.push({ key: 'names', kind: 'names', big: false, label: '👪 Everyone\'s names', said: join([...new Set(people.map(firstOf))].slice(0, 14)) });
  return { name, year, motto: c.motto ? first(c.motto) : '', items, mins: Math.max(1, Math.round(show.total / 60)) };
}

const ACT_ICON = { hiking: '🥾', biking: '🚲', skiing: '⛷️', 'the beach': '🏖️', camping: '⛺', fishing: '🎣', swimming: '🏊', 'the lake': '🛶', soccer: '⚽',
  baseball: '⚾', basketball: '🏀', football: '🏈', golf: '⛳', dancing: '💃', music: '🎵', 'theme parks': '🎢', 'a cruise': '🚢', 'road trips': '🚗',
  'the snow': '❄️', 'the garden': '🌱', baking: '🧁', horses: '🐎', hunting: '🦌', climbing: '🧗' };

// The ways to tell it: a different angle, opening, chorus idea and ending for each new prompt.
const ANGLES = ['Tell it month by month, like flipping through the family photo album', 'Make it a toast at a family dinner, looking back on the year',
  'Tell it like a road trip through the year, one stop at a time', 'Make it a love letter to the family', 'Sing it like a story told around a campfire',
  'Make it a big singalong for everyone to belt out together', 'Tell it like a thank-you to the year', 'Tell it like the family scrapbook coming to life',
  'Sing it like the closing song at a family reunion', "Tell it like a letter to the family's future selves"];
const HOOKS = ['a chorus that keeps coming back to being together', 'a big, simple chorus everyone can sing by the second time', 'a chorus about coming home',
  'a hook built around the family name', 'a chorus that counts the blessings of the year', 'a chorus about how fast the years go'];
const ENDS = ['End on a hopeful look ahead to next year.', 'End with everyone singing the chorus together.', 'End soft and warm, like the last light of the day.',
  'End with a big, happy finish.', 'End by naming the new year to come.'];
const FLAVOR = {
  'upbeat pop': ['handclaps', 'bright synths', 'four-on-the-floor beat', 'catchy whistle hook', 'gang vocals', 'bouncy bass'],
  'warm acoustic folk': ['fingerpicked guitar', 'soft harmonies', 'stomp and clap', 'mandolin', 'cozy and intimate', 'upright bass'],
  country: ['pedal steel', 'twangy guitar', 'fiddle', 'front-porch feel', 'heartland storytelling', 'banjo'],
  'feel-good rock': ['driving drums', 'big electric guitars', 'arena chorus', 'anthemic', 'crunchy riffs', 'shout-along'],
  'gentle piano ballad': ['soft piano', 'strings swelling in the chorus', 'tender vocal', 'cinematic', 'slow build', 'warm cello'],
  'folk singalong': ['acoustic guitar', 'tambourine', 'big group vocals', 'foot stomps', 'accordion', 'campfire feel'],
};
const VOICES = ['warm male vocal', 'warm female vocal', 'male and female duet', 'family choir on the chorus', 'bright lead vocal with group harmonies'];

export function writePrompt(info, chosen, mood, v = 0) {
  const rand = v ? rng(v * 7919 + 3) : null;
  const pick = (list) => (rand ? list[Math.floor(rand() * list.length)] : list[0]);
  const on = info.items.filter((x) => chosen.has(x.key));
  const days = on.filter((x) => x.kind === 'day').map((x) => (x.month ? `${x.said} (${x.month})` : x.said));
  const trips = on.filter((x) => x.kind === 'place').map((x) => x.said), acts = on.filter((x) => x.kind === 'act').map((x) => x.said);
  const names = on.find((x) => x.kind === 'names');
  const who = `${info.name}${/s$/i.test(info.name) ? "'" : "'s"}`;
  const a = /^[aeiou]/i.test(mood) ? 'An' : 'A';
  const parts = [
    `${a} ${mood} song about ${who} ${info.year}. ${pick(ANGLES)}.`,
    days.length ? `${pick(['Sing about', 'Include', 'Celebrate', 'Mention'])} ${join(days)}.` : '',
    trips.length ? `Trips to ${join(trips)}.` : '',
    acts.length ? `A year full of ${join(acts)}.` : '',
    names ? `The family: ${names.said}.` : '',
    `Give it ${pick(HOOKS)}${info.motto ? `, with the family motto "${info.motto}"` : ''}. ${pick(ENDS)}`,
  ];
  const fl = FLAVOR[mood] || [], f1 = pick(fl), f2 = pick(fl.filter((x) => x !== f1));
  const style = [mood, f1, f2, pick(VOICES), 'joyful', `about ${info.mins} minutes`].filter(Boolean).join(', ');
  return { prompt: parts.filter(Boolean).join(' '), style };
}

// The panel. What's ticked, the prompt and the style are kept on this phone for this circle and year.
const keyFor = (app, year) => `oc-suno2:${app.state.cid}:${year}`;
const load = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const LONG = 500; // Suno's song description box may cut off a longer one
export async function openSuno(app, year, data, show) {
  const info = yearInfo(app, year, data, show), k = keyFor(app, year), kept = load(k) || {};
  let mood = kept.mood || MOODS[0][0], v = kept.v || 0;
  const known = new Set(info.items.map((x) => x.key));
  const chosen = new Set(kept.chosen ? kept.chosen.filter((x) => known.has(x)) : info.items.filter((x) => x.big).map((x) => x.key));
  let cur = kept.prompt ? { prompt: kept.prompt, style: kept.style } : writePrompt(info, chosen, mood, v);
  const history = [];
  const copy = async (text, btn) => {
    const was = btn.textContent;
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied ✓'; setTimeout(() => { btn.textContent = was; }, 1800); }
    catch (e) { toast("Couldn't copy. Press and hold in the box, then Select All and Copy.", 6000); }
  };
  const chips = info.items.map((x, i) => `<label class="suno-chip" for="sc${i}"><input type="checkbox" id="sc${i}" value="${esc(x.key)}" ${chosen.has(x.key) ? 'checked' : ''}><span>${esc(x.label)}${x.month ? ` <small>${esc(x.month)}</small>` : ''}</span></label>`).join('');
  await sheet({ title: 'Write a song with Suno', submit: 'Done',
    intro: `Pick what the song should highlight, then copy the prompt and style into Suno. Tap New prompt for a different take: each one makes a different song.`,
    body: `<fieldset class="suno-chips"><legend>Highlight in the song</legend>${chips || '<p class="hint">Nothing from this year yet.</p>'}</fieldset>`,
    fields: [
      { name: 'mood', label: 'Kind of song', type: 'select', value: mood, options: MOODS.map(([value, label]) => ({ value, label })) },
      { name: 'prompt', label: 'Prompt for Suno', type: 'textarea', rows: 7, value: cur.prompt },
      { name: 'style', label: 'Style', type: 'textarea', rows: 3, value: cur.style },
    ],
    onOpen: (form) => {
      const pr = form.elements.prompt, stl = form.elements.style;
      const count = document.createElement('small'); count.className = 'suno-count';
      pr.after(count);
      const counted = () => { const n = pr.value.trim().length; count.textContent = n > LONG ? `${n} characters. Suno may cut off a description this long: untick a few things or shorten it.` : `${n} characters`; count.classList.toggle('warn', n > LONG); };
      const save = () => { store(k, { mood, v, chosen: [...chosen], prompt: pr.value, style: stl.value }); counted(); };
      const write = (next) => {
        history.push({ prompt: pr.value, style: stl.value, v });
        v = next; cur = writePrompt(info, chosen, mood, v); pr.value = cur.prompt; stl.value = cur.style;
        prevBtn.hidden = false; save();
      };
      const again = document.createElement('div');
      again.className = 'suno-btns';
      again.innerHTML = `<button type="button" class="btn ghost" data-new>✦ New prompt</button><button type="button" class="btn ghost" data-prev hidden>Previous</button>`;
      pr.closest('label').after(again);
      const prevBtn = again.querySelector('[data-prev]');
      again.querySelector('[data-new]').addEventListener('click', () => { let n = v + 1; while (writePrompt(info, chosen, mood, n).prompt === pr.value && n < v + 8) n++; write(n); });
      prevBtn.addEventListener('click', () => { const x = history.pop(); if (!x) return; pr.value = x.prompt; stl.value = x.style; v = x.v; prevBtn.hidden = !history.length; save(); });
      form.querySelector('.suno-chips')?.addEventListener('change', (e) => {
        const box = e.target.closest('input[type=checkbox]'); if (!box) return;
        if (box.checked) chosen.add(box.value); else chosen.delete(box.value);
        write(v); // same take, with what's ticked now
      });
      form.elements.mood.addEventListener('change', (e) => { mood = e.target.value; write(v); });
      pr.addEventListener('input', save); stl.addEventListener('input', save);
      const bar = document.createElement('div');
      bar.className = 'suno-btns';
      bar.innerHTML = `<button type="button" class="btn ghost" data-c="prompt">Copy prompt</button><button type="button" class="btn ghost" data-c="style">Copy style</button><button type="button" class="btn ghost" data-open>Open Suno</button>`;
      form.querySelector('.sheet-actions').before(bar);
      const steps = document.createElement('div');
      steps.innerHTML = `<ol class="steps">
        <li>Tap <b>Copy prompt</b>, then <b>Open Suno</b>, and paste it into Suno's song description.</li>
        <li>Come back, tap <b>Copy style</b>, and paste it into <b>Styles</b>. Tap <b>Create</b>.</li>
        <li>Download the song you like, tap <b>Add a song for the family</b>, then <b>Match video to song</b>.</li>
      </ol>
      <p class="hint">Suno is a separate app with its own account: what's in the prompt goes to Suno when you paste it.</p>`;
      bar.after(steps);
      bar.addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.open !== undefined) window.open(SUNO_URL, '_blank', 'noopener');
        else copy((b.dataset.c === 'prompt' ? pr : stl).value.trim(), b);
      });
      save();
    } });
}
