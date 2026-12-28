// Tutor mode: what to teach, what to test, and when a meta comes back. No browser APIs in here.
const DAY = 86_400_000;
const WAIT_DAYS = [10 / 1440, 1, 3, 8, 21, 60, 120];
export const LESSON = 5;
const LESSONS_PER_CHECKPOINT = 3;
const REVIEW_MIN = 5;
const REVIEW_MAX = 10;

export const FAMILY = {
  bollard: 'Bollards', pole: 'Poles', sign: 'Signs', line: 'Road lines', guardrail: 'Guardrails',
  plate: 'Plates', car: 'Google car', coverage: 'Camera', language: 'Language', street: 'Streets',
  architecture: 'Buildings', landscape: 'Landscape', vegetation: 'Plants', other: 'Clues',
};
export const KINDS = { inside: 6, versus: 2, language: 1, family: 1 };

export const emptyTutor = () => ({ metas: {}, lesson: null, block: [], lessons: 0, vars: {} });

/** Every meta that can be taught: it has a text and at least one verified spot. */
export function catalogue(data, prefs = {}) {
  const metas = [];
  for (const [code, country] of Object.entries(data)) {
    if (prefs.continents?.length && !prefs.continents.includes(country.cont)) continue;
    const seeds = {};
    for (const spot of country.spots) for (const [id] of spot[3]) (seeds[id] ??= []).push(spot);
    for (const [id, clue] of Object.entries(country.clues)) {
      if (clue.g || !clue.s || !seeds[id] || (clue.ac && !prefs.areaCodes)) continue;
      metas.push({
        key: `${code}:${id}`, code, id, family: clue.f, regions: clue.rc, seeds: seeds[id],
        regional: Boolean(clue.r || clue.rc.length || clue.st === 1 || clue.st === 2),
        like: clue.like.filter((other) => data[other]),
      });
    }
  }
  return metas;
}

const shuffle = (list, rnd) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const weighted = (entries, rnd) => {
  let roll = rnd() * entries.reduce((sum, [, w]) => sum + w, 0);
  return (entries.find(([, w]) => (roll -= w) < 0) ?? entries.at(-1))[0];
};
const group = (list, by) => {
  const out = {};
  for (const item of list) (out[by(item)] ??= []).push(item);
  return out;
};
const title = (word) => word[0].toUpperCase() + word.slice(1);
const countries = (list) => new Set(list.map((m) => m.code)).size;

/** `n` items, taking different `by` values first so a lesson covers more ground. */
function spread(list, n, by, rnd) {
  const out = [];
  const taken = new Set();
  const pool = shuffle(list, rnd);
  for (const distinct of [true, false])
    for (const item of pool) {
      if (out.length === n) return out;
      if (out.includes(item) || (distinct && taken.has(by(item)))) continue;
      taken.add(by(item));
      out.push(item);
    }
  return out;
}

/**
 * How soon a clue is worth teaching, lowest first. The Google car and the camera split a country
 * at a glance; poles, bollards, plates, signs and road lines are the next things anyone can see;
 * buildings and terrain take more looking; telling one plant from another comes last. A clue that
 * covers several regions comes before one that marks a single place.
 */
const EASE = { car: 0, coverage: 0, pole: 1, bollard: 1, plate: 1, language: 1, sign: 1, line: 1, guardrail: 1, street: 2, architecture: 2, landscape: 2, vegetation: 3, other: 3 };
export const level = (meta, data) =>
  (EASE[meta.family] ?? 3) * 2 + (data[meta.code].clues[meta.id].st >= 2 ? 3 : 0) - Math.min(meta.regions.length, 3) * 0.5;

/** A country is taught from its easiest clues to its most specialised: each lesson takes the five easiest left. */
function countryLesson(code, list, spare, data, rnd) {
  const ordered = shuffle(list, rnd).sort((a, b) => level(a, data) - level(b, data));
  const metas = ordered.slice(0, LESSON);
  metas.push(...shuffle(spare, rnd).slice(0, LESSON - metas.length));
  return { title: `Inside ${data[code].name}`, code, metas };
}

const builders = {
  inside(pool, data, rnd, prefs = {}) {
    const by = group(pool.filter((m) => m.regional), (m) => m.code);
    const ready = Object.entries(by).filter(([, list]) => list.length >= LESSON);
    if (!ready.length) return null;
    // a country that goes wrong in play is taught sooner
    const code = weighted(ready.map(([c, list]) => [c, Math.sqrt(list.length) * (1 + (prefs.weak?.[c] ?? 0))]), rnd);
    return countryLesson(code, by[code], [], data, rnd);
  },
  versus(pool, data, rnd) {
    const anchors = pool.filter((m) => m.like.length);
    if (!anchors.length) return null;
    const anchor = anchors[Math.floor(rnd() * anchors.length)];
    const rivals = new Set([anchor.code, ...anchor.like]);
    const related = pool.filter((m) => m !== anchor && rivals.has(m.code) &&
      (m.family === anchor.family || m.like.some((other) => rivals.has(other))));
    const metas = [anchor, ...spread(related, LESSON - 1, (m) => m.code, rnd)];
    if (metas.length < LESSON || countries(metas) < 2) return null;
    return { title: [...new Set(metas.map((m) => data[m.code].name))].slice(0, 3).join(' or '), metas };
  },
  language(pool, data, rnd) {
    const by = group(pool.filter((m) => m.family === 'language'), (m) => data[m.code].cont);
    const ready = Object.entries(by).filter(([, list]) => list.length >= LESSON && countries(list) >= 2);
    if (!ready.length) return null;
    const [continent, list] = ready[Math.floor(rnd() * ready.length)];
    return { title: `Languages · ${title(continent)}`, metas: spread(list, LESSON, (m) => m.code, rnd) };
  },
  family(pool, data, rnd) {
    const by = group(pool.filter((m) => !m.regional), (m) => `${m.family}|${data[m.code].cont}`);
    const ready = Object.entries(by).filter(([, list]) => countries(list) >= LESSON);
    if (!ready.length) return null;
    const [name, list] = ready[Math.floor(rnd() * ready.length)];
    const [family, continent] = name.split('|');
    return { title: `${FAMILY[family]} · ${title(continent)}`, metas: spread(list, LESSON, (m) => m.code, rnd) };
  },
};

function newLesson(tutor, metas, data, prefs, rnd) {
  const gone = new Set(tutor.gone ?? []);
  const fresh = metas.filter((m) => !tutor.metas[m.key] && !gone.has(m.key));
  const lesson = (kind, built) => ({ kind, title: built.title, code: built.code, keys: built.metas.map((m) => m.key), phase: 'teach', at: 0, queue: [] });
  // one country at a time: its regional metas are all taught before another country starts
  const home = metas.filter((m) => m.code === tutor.focus && m.regional && !gone.has(m.key));
  const left = home.filter((m) => !tutor.metas[m.key]);
  // a country's last lesson is filled up to five with its country-wide clues
  if (left.length) return lesson('inside', countryLesson(tutor.focus, left, fresh.filter((m) => m.code === tutor.focus && !m.regional), data, rnd));
  const weights = Object.entries({ ...KINDS, ...prefs.kinds }).filter(([, w]) => w > 0);
  // once everything in a kind is learnt, the oldest metas are taught again
  for (const pool of [fresh, metas]) {
    const left = [...weights];
    while (left.length) {
      const kind = weighted(left, rnd);
      left.splice(left.findIndex(([k]) => k === kind), 1);
      const built = builders[kind](pool, data, rnd, prefs);
      if (built) return lesson(kind, built);
    }
  }
  return null;
}

/** Makes sure there is something to do: due reviews first, then a checkpoint, then a new lesson. */
export function plan(tutor, metas, data, prefs = {}, rnd = Math.random, now = Date.now()) {
  if (tutor.lesson) return tutor;
  const next = structuredClone(tutor);
  const known = new Set(metas.map((m) => m.key));
  const due = Object.entries(next.metas)
    .filter(([key, m]) => known.has(key) && m.due <= now && !next.block.includes(key))
    .sort(([, a], [, b]) => a.due - b.due)
    .map(([key]) => key);
  const test = (kind, title, keys) => ({ kind, title, keys, phase: 'test', at: 0, queue: shuffle(keys, rnd) });
  if (next.block.length >= LESSONS_PER_CHECKPOINT * LESSON) next.lesson = test('checkpoint', 'Checkpoint', [...next.block]);
  else if (due.length >= REVIEW_MIN) next.lesson = test('review', 'Review', due.slice(0, REVIEW_MAX));
  else next.lesson = newLesson(next, metas, data, prefs, rnd);
  if (next.lesson?.kind === 'inside') next.focus = next.lesson.code;
  return next;
}

/** After a teach card: the next card, or the test once all are taught. */
export function taught(tutor, rnd = Math.random) {
  const next = structuredClone(tutor);
  const lesson = next.lesson;
  lesson.at += 1;
  if (lesson.at >= lesson.keys.length) Object.assign(lesson, { phase: 'test', queue: shuffle(lesson.keys, rnd) });
  return next;
}

/**
 * A meta that cannot be shown (its spots are gone) leaves the lesson for good. While a country
 * lesson is still being taught, another meta of that country takes its place, so a lesson stays five.
 */
export function dropped(tutor, key, metas = [], rnd = Math.random) {
  const next = structuredClone(tutor);
  const lesson = next.lesson;
  next.gone = [...new Set([...(next.gone ?? []), key])].slice(-2000);
  const at = lesson.keys.indexOf(key);
  lesson.keys = lesson.keys.filter((k) => k !== key);
  lesson.queue = lesson.queue.filter((k) => k !== key);
  if (lesson.phase === 'teach' && at < lesson.at) lesson.at -= 1;
  if (lesson.kind === 'inside' && lesson.phase === 'teach') {
    const code = lesson.code ?? key.split(':')[0];
    const spare = metas.filter((m) => m.code === code && m.regional && !next.metas[m.key] && !next.gone.includes(m.key) && !lesson.keys.includes(m.key));
    if (spare.length) lesson.keys.push(spare[Math.floor(rnd() * spare.length)].key);
  }
  if (lesson.phase === 'teach' && lesson.at >= lesson.keys.length) Object.assign(lesson, { phase: 'test', queue: [...lesson.keys] });
  if (!lesson.keys.length || (lesson.phase === 'test' && !lesson.queue.length)) next.lesson = null;
  return next;
}

/** A test answer. A miss returns at the end of the queue, on a new image, until it is right. */
export function answered(tutor, key, correct, now = Date.now()) {
  const next = structuredClone(tutor);
  const lesson = next.lesson;
  const meta = (next.metas[key] ??= { box: 0, seen: 0, right: 0 });
  meta.seen += 1;
  meta.right += correct ? 1 : 0;
  lesson.queue.splice(lesson.queue.indexOf(key), 1);
  if (!correct) {
    meta.box = 0;
    lesson.queue.push(key);
  } else if (lesson.kind === 'review') meta.box = Math.min(meta.box + 1, WAIT_DAYS.length - 1);
  else meta.box = Math.max(meta.box, lesson.kind === 'checkpoint' ? 2 : 1);
  meta.due = now + WAIT_DAYS[meta.box] * DAY;
  if (lesson.queue.length) return next;
  if (lesson.kind === 'checkpoint') next.block = [];
  else if (lesson.kind !== 'review' && !lesson.redo) {
    if (lesson.kind === 'inside') next.focus = lesson.code ?? lesson.keys[0].split(':')[0];
    next.block.push(...lesson.keys);
    next.lessons += 1;
  }
  next.lesson = (lesson.redo && next.paused) || null;
  if (lesson.redo) delete next.paused;
  return next;
}

/** A learnt meta missed in free play: it goes back to the first box and is due at once. */
export function slipped(tutor, key, now = Date.now()) {
  const next = structuredClone(tutor);
  const meta = next.metas[key];
  if (!meta) return tutor;
  Object.assign(meta, { box: 0, seen: meta.seen + 1, due: now });
  return next;
}

/** After the country itself was missed: its shakiest learnt metas are due now, so a review brings it back. */
export function recall(tutor, code, now = Date.now(), n = 5) {
  const next = structuredClone(tutor);
  Object.entries(next.metas)
    .filter(([key, m]) => key.startsWith(`${code}:`) && m.due > now)
    .sort(([, a], [, b]) => a.box - b.box)
    .slice(0, n)
    .forEach(([, m]) => { m.due = now; });
  return next;
}

/** Learnt metas that can be shown again in free play, the shakiest and the due ones first. */
export function learnt(tutor, metas) {
  return metas.filter((m) => tutor.metas[m.key]).map((m) => ({ meta: m, box: tutor.metas[m.key].box, due: tutor.metas[m.key].due }));
}

/**
 * The player picks the country to study, or hands the choice back to the app with no code.
 * A lesson of another country is set aside without counting, and the first lesson of the chosen
 * country is ready at once, ahead of any review that is due.
 */
export function choose(tutor, code, metas, data, prefs = {}, rnd = Math.random) {
  const next = structuredClone(tutor);
  next.focus = code || null;
  if (!code) return next;
  delete next.paused;
  if (next.lesson?.code !== code || next.lesson.redo) next.lesson = null;
  next.lesson ??= newLesson(next, metas, data, prefs, rnd);
  return next;
}

/** Every country that can be studied, with how much of it is learnt. */
export function atlas(tutor, metas) {
  const by = {};
  for (const m of metas) {
    if (!m.regional) continue;
    const row = (by[m.code] ??= { code: m.code, done: 0, total: 0 });
    row.total += 1;
    if (tutor.metas[m.key]) row.done += 1;
  }
  return Object.values(by);
}

/** Per country: how many of its regional metas are learnt, for the mode screen. */
export function progress(tutor, metas) {
  const by = {};
  for (const m of metas) {
    if (!m.regional) continue;
    const row = (by[m.code] ??= { code: m.code, done: 0, total: 0 });
    row.total += 1;
    if (tutor.metas[m.key]) row.done += 1;
  }
  return Object.values(by).filter((row) => row.done);
}

/** Teaches a country again on request: its five shakiest learnt metas, taught and then tested. */
export function redo(tutor, code, title, metas, rnd = Math.random) {
  const next = structuredClone(tutor);
  const mine = shuffle(metas.filter((m) => m.code === code && next.metas[m.key]), rnd)
    .sort((a, b) => next.metas[a.key].box - next.metas[b.key].box || next.metas[a.key].right / next.metas[a.key].seen - next.metas[b.key].right / next.metas[b.key].seen)
    .slice(0, LESSON);
  if (!mine.length) return tutor;
  // the lesson in progress waits, and carries on when the repeat is done
  if (next.lesson && !next.lesson.redo) next.paused = next.lesson;
  next.lesson = { kind: 'inside', redo: true, title, code, keys: mine.map((m) => m.key), phase: 'teach', at: 0, queue: [] };
  return next;
}

/** Remembers a new image found for a meta, so the next one starts from there. */
export function found(tutor, key, variation) {
  const next = structuredClone(tutor);
  next.vars[key] = [...(next.vars[key] ?? []), variation].slice(-6);
  return next;
}

/**
 * A regional meta needs the pin inside the right region: the region of the spot itself, or another
 * region the clue covers (one the guide names, or one a verified example stands in). That is the
 * area shaded on the map, so a pin outside the shading is never counted right, however near.
 * Other metas need the right country.
 */
export function judge(meta, truth, guess) {
  if (guess.code !== truth.code) return false;
  if (!meta.regional || !truth.region) return true;
  return guess.region === truth.region || meta.regions.includes(guess.region) || meta.seeds.some((seed) => seed[4] === guess.region);
}

/** What the mode screen says comes next, without changing anything. */
export function upcoming(tutor, metas, data, prefs, now = Date.now()) {
  const lesson = plan(tutor, metas, data, prefs, Math.random, now).lesson;
  return tutor.lesson ? `Continue: ${tutor.lesson.title}` : lesson ? ({ review: 'Review what is due', checkpoint: 'Checkpoint: your last 15' })[lesson.kind] ?? 'New lesson' : '';
}
