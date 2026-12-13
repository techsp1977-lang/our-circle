// Write a song with Suno: full lyrics for the year video, in the video's own order.
// Suno has no way for other apps to make a song, so the family copies the lyrics and style into Suno's Custom mode
// themselves, and brings the finished song back with "Add a song for the family".
// The lyrics follow the 5-minute video: a verse, a chorus that comes back, a bridge with everyone's names, and each
// big day (Gideon turned one) placed on the line that's sung about when its slide plays. Suno sets the tempo, so
// a line lands near its moment, not on the exact second.
import { sheet, toast, esc, confirmBox } from './ui.js';

export const SUNO_URL = 'https://suno.com/create';
const MOODS = [['upbeat pop', 'Upbeat pop'], ['warm acoustic folk', 'Warm acoustic'], ['country', 'Country'], ['feel-good rock', 'Rock anthem'],
  ['gentle piano ballad', 'Gentle piano ballad'], ['folk singalong', 'Folk singalong']];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const LINE = 4.6; // seconds a sung line takes at a steady mid tempo (two bars at about 100 beats a minute)
const VERSE = 8, CHORUS = 4, BRIDGE = 4, INTRO = 10;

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

// Plain words for a big day, with a second line to go with it. pick chooses among the ways to say it (the first
// way for the first version, then others for "New lyrics"). The name and the moment always lead the line, so it's
// sung when the slide shows.
const BIRTHDAY_TAGS = ['candles burning bright', 'and we sang it loud', 'how fast the years fly by', 'cake and frosting everywhere', 'another year of you',
  'make a wish and blow', 'growing up too fast', 'the whole house singing'];
function dayLines(d, first, i, pick) {
  const b = d.big, e = b?.eyebrow || '';
  const t = (s) => first(String(s || ''));
  if (!b) return [t(d.title).replace(/\s*·\s*/g, ', ')];
  const turned = /^(.*) turned (\d+)$/.exec(b.head || '');
  if (turned) {
    const n = Number(turned[2]), who = t(turned[1]);
    return [pick([`${who} turned ${say(n)}`, `${who} turned ${say(n)} this year`, `${say(n)} years old, our ${who}`, `Happy ${say(n)}, ${who}`]),
      n === 1 ? pick(['our little one, one whole year', 'first steps and a first cake', 'one whole year of you']) : pick(BIRTHDAY_TAGS, i)];
  }
  const h = t(b.head);
  if (e === 'Welcome to the family') return [pick([`Welcome to the world, little ${h}`, `Then came ${h}, brand new`, `Little ${h} came home`]), pick(['our hearts grew twice the size', 'tiny hands and sleepy eyes', 'one more chair around the table'])];
  if (e === 'Graduated') return [pick([`${h} walked across the stage`, `${h} graduated`, `Hats off to ${h}`]), pick(['caps up in the sky', 'so proud we could cry', 'the whole world up ahead'])];
  if (e === 'Just married') return [pick([`${h} said "I do"`, `${h} got married`, `Wedding bells for ${h}`]), pick(['a brand new start for two', 'dancing all night long', 'forever starts today'])];
  if (e === 'Called to serve') return [pick([`${h} answered the call to serve`, `${h} left to serve`]), pick(["we'll be praying while you're gone", 'a missionary heart'])];
  if (e === 'Baptized') return [pick([`${h} was baptized, dressed in white`, `${h} was baptized`]), pick(['a promise made that day', 'a brand new start in white'])];
  const yrs = /^(\d+) years? married$/.exec(b.head || '');
  if (yrs) { const n = say(Number(yrs[1])), who = t(b.sub); return [pick([`${who}, ${n} years strong`, `${n} years for ${who}`, `${who}, ${n} years of love`]), pick(['still dancing in the kitchen light', 'still holding hands', 'and still the best of friends'])]; }
  return [h];
}

const SEASON = ['January', 'February', 'December'].reduce((o, m) => ({ ...o, [m]: 'winter' }), {});
['March', 'April', 'May'].forEach((m) => { SEASON[m] = 'spring'; });
['June', 'July', 'August'].forEach((m) => { SEASON[m] = 'summer'; });
['September', 'October', 'November'].forEach((m) => { SEASON[m] = 'fall'; });
const FILL = {
  winter: ['cold nights wrapped up by the fire', 'snowflakes on the window glass', 'hot cocoa and the family near'],
  spring: ['spring came in with open doors', 'rain boots and the green returning', 'blossoms on the old front yard'],
  summer: ['long days and the summer sun', 'staying out till the porch lights came on', 'sunburned noses, freckled smiles'],
  fall: ['leaves turning gold along the road', 'sweaters on and football Fridays', 'pumpkins lined along the porch'],
};
const MONTH_LINES = {
  January: ['January, a brand new start', 'new plans written on the fridge', 'snow boots lined up by the door'], February: ['February, hearts on every door', 'snow days and a movie night', 'Valentines on the kitchen table'],
  March: ['March winds blowing through the yard', 'the first warm day in March', 'puddles in the March rain'], April: ['April showers, muddy shoes', 'Easter mornings, baskets full', 'April blooms along the fence'],
  May: ['May and the last day of school', 'flowers for our mothers in May', 'May and the windows open wide'], June: ['June and the summer just begun', 'sprinklers in the June heat', 'June nights and fireflies'],
  July: ['fireworks on the Fourth of July', 'July and the popsicle stains', 'July heat and sticky hands'], August: ['August nights out on the lawn', 'back to school in late August', 'the last of August sun'],
  September: ['September and the bus stop line', 'cool September evenings', 'new shoes in September'], October: ['October and the costumes on', 'trick or treat down every street', 'October leaves on every lawn'],
  November: ['November and a thankful table', 'the turkey and the pie', 'November and the football games'], December: ['December lights on every tree', 'home for Christmas, all of us', 'snow and carols in December'],
};
const EXTRA = ['every laugh around the table', 'every hug at the front door', 'every story told again', 'all the little in-between',
  'photos on the kitchen wall', 'every "drive safe, call when you get there"', 'Sunday dinners, full and loud', 'every goodnight and good morning',
  'road trips singing every word', 'the porch swing and the evening breeze', 'birthday candles, one by one', 'the house too loud, the way we like it',
  'scraped knees and band-aids', 'game nights running way too late'];

// The lyrics and the style for the video's running order (plan() at the length the song is for).
// v: which version (0 the first; "New lyrics" counts up). The same version always writes the same words.
const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
export function writeSong(app, year, data, show, mood, v = 0) {
  const c = app.state.circle || {}, name = c.name || 'our family';
  const rand = v ? rng(v * 9973 + 17) : null;
  const pick = (list, i = 0) => (rand ? list[Math.floor(rand() * list.length)] : list[i % list.length]);
  const mixUp = (list) => (rand ? list.map((x) => [rand(), x]).sort((p, q) => p[0] - q[0]).map(([, x]) => x) : list);
  const people = data.people.filter((m) => m.name);
  const firstOf = (m) => String(m.name).split(' ')[0];
  const first = (s) => people.reduce((out, m) => (m.name.includes(' ') ? out.split(m.name).join(firstOf(m)) : out), s).replace(/ & /g, ' and ');
  const slides = show.slides, total = show.total;

  // Which album each photo is from, so each month knows its trips and activities, weighted by photos shown.
  const albumOf = new Map(); data.albums.forEach((a) => a.photos.forEach((p) => albumOf.set(p.url, a)));
  const monthAt = (t) => { let m = null; slides.forEach((s) => { if (s.kind === 'month' && s.start <= t + 0.01) m = s.label; }); return m; };
  const perMonth = new Map(), acts = new Map(), places = new Map();
  slides.filter((s) => s.kind === 'photo').forEach((s) => {
    const a = albumOf.get(s.url); if (!a) return;
    const m = monthAt(s.start), text = `${a.title} ${a.caption || ''}`;
    if (!perMonth.has(m)) perMonth.set(m, { acts: new Map(), places: new Map(), albums: new Map() });
    const pm = perMonth.get(m);
    ACTIVITIES.forEach(([re, noun, line]) => { if (re.test(text)) { pm.acts.set(line, (pm.acts.get(line) || 0) + 1); acts.set(noun, (acts.get(noun) || 0) + 1); } });
    const pl = placeOf(text); if (pl) { pm.places.set(pl, (pm.places.get(pl) || 0) + 1); places.set(pl, (places.get(pl) || 0) + 1); }
    if (!ACTIVITIES.some(([re]) => re.test(text)) && !pl) pm.albums.set(a.title, (pm.albums.get(a.title) || 0) + 1);
  });
  const top = (m, n) => [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, n).map(([k]) => k);
  const topActs = top(acts, 3), topPlaces = top(places, 4);
  const actLines = ACTIVITIES.filter(([, noun]) => topActs.includes(noun)).map(([, , line]) => line);

  // The song's shape, sized to the video: intro, then verse and chorus in turn (a bridge in the middle), ending on
  // the chorus. Each verse and bridge line gets the time it should be sung at.
  const sections = []; let pos = INTRO, verses = 0;
  sections.push({ tag: 'Intro', at: 0, lines: [] });
  while (pos + VERSE * LINE + CHORUS * LINE <= total - 12) {
    verses++;
    if (verses === 4) { sections.push({ tag: 'Bridge', at: pos, slots: BRIDGE }); pos += BRIDGE * LINE; }
    sections.push({ tag: `Verse ${verses}`, at: pos, slots: VERSE }); pos += VERSE * LINE;
    sections.push({ tag: 'Chorus', at: pos, chorus: true }); pos += CHORUS * LINE;
  }
  if (!verses) { sections.push({ tag: 'Verse 1', at: pos, slots: VERSE }); pos += VERSE * LINE; sections.push({ tag: 'Chorus', at: pos, chorus: true }); pos += CHORUS * LINE; verses = 1; }
  // Room left before the video ends: a short last verse and the chorus once more, so the song runs to the end.
  if (pos + 4 * LINE + CHORUS * LINE <= total - 4) {
    sections.push({ tag: `Verse ${++verses}`, at: pos, slots: 4 }); pos += 4 * LINE;
    sections.push({ tag: 'Final Chorus', at: pos, chorus: true }); pos += CHORUS * LINE;
  }
  const slots = sections.filter((s) => s.slots && s.tag !== 'Bridge').flatMap((s) => { s.lines = Array(s.slots).fill(null); return s.lines.map((_, i) => ({ s, i, t: s.at + i * LINE })); });

  // Big days and other dates go on the free line nearest when their slide plays, in order (two lines for a big one).
  const dates = slides.filter((s) => s.kind === 'big' || s.kind === 'day');
  let from = 0;
  dates.forEach((d, n) => {
    const lines = dayLines(d, first, n, pick);
    let best = -1, gap = Infinity;
    for (let k = from; k < slots.length; k++) { if (slots[k].s.lines[slots[k].i]) continue; const g = Math.abs(slots[k].t - d.start); if (g < gap) { gap = g; best = k; } else if (slots[k].t > d.start) break; }
    if (best < 0) return;
    slots[best].s.lines[slots[best].i] = lines[0]; from = best + 1;
    const nxt = slots[best + 1];
    if (lines[1] && nxt && nxt.s === slots[best].s && !nxt.s.lines[nxt.i]) { nxt.s.lines[nxt.i] = lines[1]; from = best + 2; }
  });

  // The other lines: that month's trips and activities first, then the season, then the everyday.
  const used = new Set(), fresh = (list) => { const x = list.find((l) => l && !used.has(l)); if (x) used.add(x); return x; };
  let extra = 0; const extras = mixUp(EXTRA), sungAct = new Set(), actOf = new Map();
  slots.forEach(({ s, i, t }) => {
    if (s.lines[i]) return;
    const m = monthAt(t), pm = perMonth.get(m);
    const opts = [];
    if (pm) {
      top(pm.places, 2).forEach((pl) => opts.push(...mixUp([`${m} took us all the way to ${pl}`, `walking the streets of ${pl}`, `${pl}, we'll be back someday`, `passports stamped for ${pl}`])));
      top(pm.acts, 2).filter((a) => !sungAct.has(`${m}|${a}`)).forEach((a) => { const l = m ? pick([`${m} was ${a}`, `${a} in ${m}`]) : a; actOf.set(l, `${m}|${a}`); opts.push(l); });
      top(pm.albums, 2).filter((a) => !/^album$/i.test(a)).forEach((a) => opts.push(pick([`${first(a)}, ${m} days`, `${first(a)} in ${m}`])));
    }
    if (m) opts.push(...mixUp(MONTH_LINES[m] || []), ...mixUp(FILL[SEASON[m]] || []));
    // then the everyday, and only after that the year's trips and activities again (sung early, they'd come
    // before their photos)
    const got = fresh(opts); if (actOf.has(got)) sungAct.add(actOf.get(got)); // one line per activity per month
    s.lines[i] = got || fresh(extras) || fresh([...topPlaces.map((pl) => `all the way to ${pl}`), ...actLines]) || EXTRA[extra++ % EXTRA.length];
  });

  // The bridge: everyone by name, four lines.
  const firsts = [...new Set(people.map(firstOf))];
  const bridge = [];
  for (let k = 0; k < firsts.length && bridge.length < BRIDGE - 1; k += 4) bridge.push(join(firsts.slice(k, k + 4)));
  bridge.push(bridge.length ? pick(['every one of us is here', "this is who we are", 'all of us, right here']) : 'everyone we love is here');
  while (bridge.length < BRIDGE) bridge.unshift(pick(['Look around this crowded room', 'Pull up a chair, there\'s room for more', 'Every face around this room']));
  sections.filter((s) => s.tag === 'Bridge').forEach((s) => { s.lines = bridge.slice(0, BRIDGE); });

  const actLine = topActs.length ? `Every ${topActs[0] === 'hiking' ? 'trail' : 'adventure'} and every mile` : 'Every hug and every mile';
  const placeLine = topPlaces.length ? `From home to ${topPlaces[0]} and back again` : "We'd do it all again, side by side";
  const motto = c.motto ? first(c.motto) : '';
  const CHORUSES = [
    [`Oh, ${year}, look how far we've come`, motto || `${name}, together, every one`, actLine, placeLine],
    [`This was our ${year}`, motto || `this was ${name}`, 'Every road we took led home', 'And we did it all together'],
    [`Raise it up for ${year}`, `Here's to ${name}`, motto || 'Every laugh and every tear', "We'd live it all again"],
    [`Hey, ${year}, you were good to us`, motto || `${name}, side by side`, actLine, 'Home is where we are together'],
  ];
  const chorus = CHORUSES[v % CHORUSES.length];

  const cap = (l) => l.charAt(0).toUpperCase() + l.slice(1);
  sections.forEach((s) => { if (s.lines) s.lines = s.lines.map(cap); });
  const text = sections.map((s) => `[${s.tag}]${s.chorus ? '\n' + chorus.map(cap).join('\n') : s.lines?.length ? '\n' + s.lines.join('\n') : ''}`).join('\n\n')
    + `\n\n[Outro]\n${cap(chorus[0])}\n${cap(chorus[1])}\n\n[End]`;
  const mins = Math.max(1, Math.round(total / 60));
  const style = `${mood}, joyful family anthem, warm lead vocal, big group singalong chorus, steady mid-tempo, clear lyrics, about ${mins} minutes`;
  // For "Let Suno write the words": the same story as a short description, in the video's order.
  const told = dates.map((d) => `${monthAt(d.start + 0.01) || ''}: ${dayLines(d, first, 0, (l) => l[0])[0]}`.replace(/^: /, ''));
  const prompt = [`${/^[aeiou]/i.test(mood) ? 'An' : 'A'} ${mood} family song about ${name}${/s$/i.test(name) ? "'" : "'s"} ${year}, about ${mins} minutes, with a singalong chorus that repeats${motto ? ` built around "${motto}"` : ''}.`,
    told.length ? `Tell the year in order: ${told.slice(0, 10).join('; ')}.` : '',
    topPlaces.length ? `Trips: ${join(topPlaces)}.` : '', topActs.length ? `We love ${join(topActs)}.` : '',
    `Family: ${join(firsts.slice(0, 12))}.`].filter(Boolean).join(' ');
  return { lyrics: text.slice(0, 4800), style, prompt, title: `${name} ${year}`, places: topPlaces, acts: topActs, moments: dates.length };
}

// The panel: lyrics and style to copy into Suno's Custom mode, step by step. Every box can be edited, and what's in
// them is kept on this phone for this circle and year, so changes are still there next time. "New lyrics" writes
// another version (asking first if the words were changed by hand); "Previous version" goes back.
const keyFor = (app, year) => `oc-suno:${app.state.cid}:${year}`;
const load = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
export async function openSuno(app, year, data, show) {
  const k = keyFor(app, year), kept = load(k);
  let st = kept && kept.lyrics ? kept : null;
  let mood = st?.mood || MOODS[0][0], v = st?.v || 0;
  const fresh = writeSong(app, year, data, show, mood, v);
  st = st || { v, mood, lyrics: fresh.lyrics, style: fresh.style, prompt: fresh.prompt, edited: {} };
  st.edited = st.edited || {}; st.prompt = st.prompt || fresh.prompt;
  const history = [];
  const found = [fresh.moments ? `${fresh.moments} big ${fresh.moments === 1 ? 'day' : 'days'}` : '', fresh.places.length ? `trips to ${join(fresh.places)}` : '',
    fresh.acts.length ? join(fresh.acts) : ''].filter(Boolean);
  // The button itself says it worked (a message at the bottom would cover the next button).
  const copy = async (text, btn) => {
    const was = btn.textContent;
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied ✓'; setTimeout(() => { btn.textContent = was; }, 1800); }
    catch (e) { toast("Couldn't copy. Press and hold in the box, then Select All and Copy.", 6000); }
  };
  await sheet({ title: 'Write a song with Suno', submit: 'Done',
    intro: `Lyrics for your ${Math.round(show.total / 60)}-minute ${year} video${found.length ? `, with ${join(found)}` : ''}. Each big day is sung near when it shows in the video. Change any words you like, or tap New lyrics for a different version.`,
    body: `<ol class="steps">
      <li>Tap <b>Copy lyrics</b>, then <b>Open Suno</b>. In Suno, turn on <b>Custom</b> (or <b>Advanced</b>) and paste into <b>Lyrics</b>.</li>
      <li>Come back here, tap <b>Copy style</b>, and paste it into <b>Styles</b> in Suno. Name it <b>${esc(fresh.title)}</b>.</li>
      <li>Tap <b>Create</b>. When it's done, download the song, then tap <b>Add a song for the family</b> in the year video.</li>
    </ol>
    <p class="hint">Suno sets the speed, so each line lands close to its moment, not on the exact second. If the song comes out short, use Suno's <b>Extend</b>. Then tap <b>Match video to song</b> so every moment lands right on its line. Suno is a separate app with its own account: the names and moments here go to Suno when you paste them.</p>`,
    fields: [
      { name: 'mood', label: 'Kind of song', type: 'select', value: mood, options: MOODS.map(([value, label]) => ({ value, label })) },
      { name: 'lyrics', label: 'Lyrics', type: 'textarea', rows: 14, value: st.lyrics },
      { name: 'style', label: 'Style', type: 'textarea', rows: 3, value: st.style },
    ],
    onOpen: (form) => {
      const ly = form.elements.lyrics, stl = form.elements.style;
      const save = () => { st.lyrics = ly.value; st.style = stl.value; st.mood = mood; st.v = v; store(k, st); };
      // Under the lyrics: a new version, or back to the one before.
      const again = document.createElement('div');
      again.className = 'suno-btns';
      again.innerHTML = `<button type="button" class="btn ghost" data-new>✦ New lyrics</button><button type="button" class="btn ghost" data-prev hidden>Previous version</button>`;
      ly.closest('label').after(again);
      const prevBtn = again.querySelector('[data-prev]');
      const put = (x) => { ly.value = x.lyrics; st.edited.lyrics = x.edited; v = x.v; save(); prevBtn.hidden = !history.length; };
      again.querySelector('[data-new]').addEventListener('click', async () => {
        if (st.edited.lyrics && !(await confirmBox('Write new lyrics?', "Your changes to these lyrics will be replaced. You can still go back with Previous version.", 'Write new lyrics'))) return;
        history.push({ lyrics: ly.value, v, edited: !!st.edited.lyrics });
        let next = v + 1, song = writeSong(app, year, data, show, mood, next);
        while (song.lyrics === ly.value && next < v + 6) song = writeSong(app, year, data, show, mood, ++next); // always something different
        put({ lyrics: song.lyrics, v: next, edited: false });
        ly.scrollTop = 0;
      });
      prevBtn.addEventListener('click', () => { const x = history.pop(); if (x) put(x); });
      ly.addEventListener('input', () => { st.edited.lyrics = true; save(); });
      stl.addEventListener('input', () => { st.edited.style = true; save(); });
      form.elements.mood.addEventListener('change', (e) => {
        mood = e.target.value;
        const song = writeSong(app, year, data, show, mood, v);
        if (!st.edited.style) stl.value = song.style;
        if (!st.edited.prompt) { st.prompt = song.prompt; pr.value = song.prompt; }
        save();
      });
      const bar = document.createElement('div');
      bar.className = 'suno-btns';
      bar.innerHTML = `<button type="button" class="btn ghost" data-c="lyrics">Copy lyrics</button><button type="button" class="btn ghost" data-c="style">Copy style</button><button type="button" class="btn ghost" data-open>Open Suno</button>`;
      form.querySelector('.sheet-actions').before(bar);
      // Or let Suno write the words: a description of the year for Suno's own lyric writer (new words every try).
      const alt = document.createElement('details');
      alt.className = 'suno-alt';
      alt.innerHTML = `<summary>Or let Suno write the words</summary>
        <p class="hint">Paste this into <b>Song description</b> in Suno (or into its <b>Write lyrics</b> box in Custom). Suno writes new words every time you try. Its words won't follow the video as closely, so tap <b>Match video to song</b> afterward.</p>
        <label class="field"><span>Description for Suno</span><textarea rows="7"></textarea></label>
        <div class="suno-btns"><button type="button" class="btn ghost" data-c="prompt">Copy description</button><button type="button" class="btn ghost" data-open>Open Suno</button><button type="button" class="btn ghost" data-redo hidden>Start over</button></div>`;
      bar.after(alt);
      const pr = alt.querySelector('textarea'), redo = alt.querySelector('[data-redo]');
      pr.value = st.prompt; redo.hidden = !st.edited.prompt;
      pr.addEventListener('input', () => { st.edited.prompt = true; st.prompt = pr.value; redo.hidden = false; save(); });
      redo.addEventListener('click', () => { st.prompt = pr.value = writeSong(app, year, data, show, mood, v).prompt; st.edited.prompt = false; redo.hidden = true; save(); });
      form.addEventListener('click', (e) => {
        const b = e.target.closest('.suno-btns button'); if (!b || b.dataset.new !== undefined || b.dataset.prev !== undefined || b.dataset.redo !== undefined) return;
        if (b.dataset.open !== undefined) window.open(SUNO_URL, '_blank', 'noopener');
        else if (b.dataset.c) copy(({ lyrics: ly, style: stl, prompt: pr })[b.dataset.c].value.trim(), b);
      });
      save();
    } });
}
