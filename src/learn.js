// What to show next, and what to remember about each answer. No browser APIs in here.
const DAY = 86_400_000;
const WAIT_DAYS = [0, 0, 1, 3, 8, 21];
const RETRY_ROUNDS = [3, 8];
const FIRST_TRY_BOX = 3;

export const emptyState = () => ({ n: 0, countries: {}, missed: [], mix: {}, used: [], dead: [] });

const sample = (list, weight, rnd) => {
  const weights = list.map(weight);
  let roll = rnd() * weights.reduce((a, b) => a + b, 0);
  return list.find((_, i) => (roll -= weights[i]) < 0) ?? list.at(-1);
};

const missRate = (c) => (c.seen - c.right + 0.5) / (c.seen + 1);

/** How much a kind of answer adds to a country's weakness: not knowing the country weighs most. */
const STRAIN = { country: 3, region: 1, right: -1 };
const HOT = 3;
/** Records an answer against the country. The score steers what free play and the tutor bring back. */
export function strain(state, code, miss) {
  const weak = { ...state.weak };
  weak[code] = Math.max(0, Math.min(12, (weak[code] ?? 0) + STRAIN[miss]));
  if (!weak[code]) delete weak[code];
  return { ...state, weak };
}
export const weakness = (state, code) => state.weak?.[code] ?? 0;

export function pick(state, data, rnd = Math.random, now = Date.now()) {
  const known = Object.keys(state.countries).filter((c) => data[c] && c !== state.last);
  const waiting = known.filter((c) => state.countries[c].dueRound !== undefined);
  const retry = waiting
    .filter((c) => state.countries[c].dueRound <= state.n)
    .sort((a, b) => state.countries[a].dueRound - state.countries[b].dueRound)[0];
  const review = known.filter((c) => !waiting.includes(c) && state.countries[c].due <= now);
  const fresh = Object.keys(data).filter((c) => !state.countries[c]);

  let code;
  let why;
  // countries that keep going wrong come round again without waiting for their turn
  const hot = Object.keys(state.weak ?? {}).filter((c) => data[c] && c !== state.last && state.weak[c] >= HOT);
  if (retry) [code, why] = [retry, 'retry'];
  else if (hot.length && rnd() < 0.3) [code, why] = [sample(hot, (c) => state.weak[c], rnd), 'weak'];
  else {
    const roll = rnd();
    if (review.length && roll < 0.6)
      [code, why] = [sample(review, (c) => missRate(state.countries[c]) * (1 + weakness(state, c)), rnd), 'review'];
    else if (fresh.length)
      // countries with more coverage come up first, as they do in the game
      [code, why] = [sample(fresh, (c) => data[c].spots.length, rnd), 'new'];
    else {
      const rest = review.length ? review : known;
      [code, why] = [sample(rest, (c) => missRate(state.countries[c]), rnd), 'review'];
    }
  }
  return { code, why, spot: pickSpot(state, data[code], code, rnd) };
}

function pickSpot(state, country, code, rnd) {
  const dead = new Set(state.dead);
  const used = new Set(state.used);
  const alive = country.spots.filter((s) => !dead.has(s[0]));
  const unused = alive.filter((s) => !used.has(s[0]));
  const spots = unused.length ? unused : alive.length ? alive : country.spots;
  const missed = state.missed.filter((m) => m.code === code);
  const has = (test) => spots.filter((s) => s[3].some(([id]) => test(id)));
  const sameClue = has((id) => missed.some((m) => m.id === id));
  const sameFamily = has((id) => missed.some((m) => m.family === country.clues[id].f));
  const taught = has((id) => !country.clues[id].g);
  const from = [sameClue, sameFamily, rnd() < 0.7 ? taught : [], spots].find((l) => l.length);
  return from[Math.floor(rnd() * from.length)];
}

/** `missed` and `seen`: [{ id, family }] clues of the true country. */
export function record(state, { code, guess, pano, missed = [], seen = [] }, now = Date.now()) {
  const next = structuredClone(state);
  const correct = guess === code;
  next.n += 1;
  next.last = code;
  next.used = [...next.used, pano].slice(-2000);

  const first = !next.countries[code];
  const c = (next.countries[code] ??= { seen: 0, right: 0, box: 0 });
  c.seen += 1;
  c.right += correct ? 1 : 0;
  c.box = !correct ? 0 : first ? FIRST_TRY_BOX : Math.min(c.box + 1, WAIT_DAYS.length - 1);
  schedule(c, next.n, now);

  if (!correct && guess) {
    const pair = `${code}>${guess}`;
    next.mix[pair] = (next.mix[pair] ?? 0) + 1;
    // show the country it was mistaken for too, so the two get compared
    const other = next.countries[guess];
    if (other) other.dueRound = Math.min(other.dueRound ?? Infinity, next.n + 5);
  }
  const same = (a) => (b) => b.id === a.id;
  next.missed = next.missed.filter((m) => m.code !== code || ![...seen, ...missed].some(same(m)));
  next.missed.push(...missed.map((m) => ({ code, ...m })));
  next.missed = next.missed.slice(-400);
  return next;
}

function schedule(c, round, now) {
  delete c.due;
  delete c.dueRound;
  if (c.box < RETRY_ROUNDS.length) c.dueRound = round + RETRY_ROUNDS[c.box];
  else c.due = now + WAIT_DAYS[c.box] * DAY;
}

export const markDead = (state, pano) => ({ ...state, dead: [...state.dead, pano] });

const FAMILY = {
  bollard: 'Bollard', pole: 'Utility pole', sign: 'Sign', line: 'Road lines', guardrail: 'Guardrail',
  plate: 'Licence plate', car: 'Google car', coverage: 'Coverage', language: 'Language', street: 'Street',
  architecture: 'Buildings', landscape: 'Landscape', vegetation: 'Plants', other: 'Clue',
};

/** The facts a round can teach. The first ones are in the view and carry `look`. */
export function lessons(state, data, { code, guess, spot }) {
  const country = data[code];
  const known = new Set(state.missed.filter((m) => m.code === code).map((m) => m.id));
  const notes = [...country.notes].sort((a, b) => known.has(b.id) - known.has(a.id) || b.d - a.d);
  const here = spot[3].flatMap(([id, heading, pitch, fov]) => {
    const clue = country.clues[id];
    const note = clue.g ? notes.find((n) => n.f === clue.f) : null;
    if (clue.g && !note) return [];
    return [{
      id: note?.id ?? id, family: clue.f, title: clue.g ? FAMILY[clue.f] : clue.t,
      text: note?.s ?? clue.s, url: note?.u ?? clue.u, src: note ? 'Metabook notes' : clue.src, look: { heading, pitch, fov },
    }];
  });
  const about = notes
    .filter((n) => !here.some((h) => h.id === n.id))
    .map((n) => ({ id: n.id, family: n.f, title: FAMILY[n.f] ?? 'Clue', text: n.s, url: n.u }));
  if (!about.length)
    for (const [id, k] of Object.entries(country.clues))
      if (!k.g && k.s && !here.some((h) => h.id === id))
        about.push({ id, family: k.f, title: k.t, text: k.s, url: k.u });
  const guessed = guess && guess !== code ? data[guess] : null;
  const contrast = guessed
    ? [...guessed.notes].sort((a, b) => b.d - a.d).slice(0, 8).map((n) => ({ family: n.f, text: n.s }))
    : [];
  return { here: dedupe(here), about: about.slice(0, 10), contrast };
}

const dedupe = (list) => list.filter((a, i) => list.findIndex((b) => b.id === a.id) === i);

export function distanceKm([lat1, lng1], [lat2, lng2]) {
  const r = Math.PI / 180;
  const h = Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

/** GeoGuessr's world-map curve: 5000 on the spot, falling off with distance. */
export const points = (km) => (km < 0.05 ? 5000 : Math.round(5000 * Math.exp(-km / 2000)));
