import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emptyState, lessons, pick, points, record } from '../src/learn.js';
import { countryAt, loadShapes, toMap } from '../src/countries.js';

const data = JSON.parse(readFileSync(new URL('../dist/data/countries.json', import.meta.url)));
const spot = (c) => data[c].spots[0];
const miss = (s, code, guess, missed) => record(s, { code, guess, pano: spot(code)[0], missed }, 0);

test('a missed country comes back after three rounds, at another spot with the same kind of clue', () => {
  const first = data.BG.spots.find((s) => data.BG.clues[s[3][0][0]].f === 'pole');
  const id = first[3][0][0];
  let s = record(emptyState(), { code: 'BG', guess: 'RO', pano: first[0], missed: [{ id, family: data.BG.clues[id].f }] }, 0);
  for (const c of ['FR', 'JP']) {
    assert.notEqual(pick(s, data, Math.random, 0).code, 'BG');
    s = miss(s, c, c);
  }
  s = miss(s, 'PE', 'PE');
  const back = pick(s, data, Math.random, 0);
  assert.equal(back.code, 'BG');
  assert.notEqual(back.spot[0], first[0]);
  assert.ok(back.spot[3].some(([k]) => data.BG.clues[k].f === data.BG.clues[id].f));
});

test('never the same country twice in a row, over 3000 rounds of mixed answers', () => {
  let s = emptyState();
  const codes = Object.keys(data);
  const seen = new Set();
  for (let i = 0; i < 3000; i++) {
    const p = pick(s, data, Math.random, i * 60_000);
    assert.ok(p.spot, p.code);
    assert.notEqual(p.code, s.last);
    seen.add(p.code);
    const guess = Math.random() < 0.7 ? p.code : codes[i % codes.length];
    s = record(s, { code: p.code, guess, pano: p.spot[0] }, i * 60_000);
  }
  console.log('countries met in 3000 rounds:', seen.size);
  assert.ok(seen.size > 100);
});

test('new countries keep appearing even for a player who misses a lot', () => {
  let s = emptyState();
  let fresh = 0;
  for (let i = 0; i < 100; i++) {
    const p = pick(s, data, Math.random, 0);
    fresh += p.why === 'new';
    s = record(s, { code: p.code, guess: Math.random() < 0.4 ? p.code : 'FR', pano: p.spot[0] }, 0);
  }
  console.log('new countries in 100 rounds at 40% right:', fresh);
  assert.ok(fresh >= 15);
});

test('every spot can teach something', () => {
  let empty = 0;
  for (const code of Object.keys(data))
    for (const s of data[code].spots) {
      const l = lessons(emptyState(), data, { code, guess: 'FR', spot: s });
      if (!l.here.length && !l.about.length) empty++;
    }
  assert.equal(empty, 0);
});

test('the guess map puts real spots in their own country', () => {
  const shapes = loadShapes(JSON.parse(readFileSync(new URL('../dist/data/map.json', import.meta.url))));
  const wrong = {};
  let n = 0;
  for (const [code, c] of Object.entries(data))
    for (const s of c.spots.filter((_, i) => i % 8 === 0)) {
      n++;
      const got = countryAt(shapes, ...toMap([s[1], s[2]])).code;
      if (got !== code) (wrong[`${code}>${got}`] ??= []).push(s.slice(1, 3).join());
    }
  const bad = Object.values(wrong).flat().length;
  console.log(n, 'spots, mismatched', bad, Object.fromEntries(Object.entries(wrong).map(([k, v]) => [k, v.length])));
  assert.ok(bad / n < 0.02);
});

test('scoring', () => { assert.equal(points(0), 5000); assert.equal(points(2000), 1839); });

test('missing the country weighs three times a missed region, and weak countries come back', async () => {
  const { strain, weakness, pick, emptyState } = await import('../src/learn.js');
  let s = strain(strain(emptyState(), 'SN', 'country'), 'KE', 'region');
  assert.equal(weakness(s, 'SN'), 3);
  assert.equal(weakness(s, 'KE'), 1);
  assert.equal(weakness(strain(s, 'KE', 'right'), 'KE'), 0);
  let hits = 0;
  for (let i = 0; i < 400; i++) if (pick(s, data).code === 'SN') hits += 1;
  assert.ok(hits > 60, `${hits} of 400`);
});
