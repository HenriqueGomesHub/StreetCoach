import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answered, catalogue, choose, emptyTutor, judge, level, plan, taught, dropped } from '../src/tutor.js';

const data = JSON.parse(readFileSync(new URL('../data/countries.json', import.meta.url)));
const metas = catalogue(data);
const DAY = 86_400_000;

function runLesson(t, now, right = () => true) {
  const L = t.lesson;
  const seen = [];
  while (t.lesson?.phase === 'teach') { seen.push(t.lesson.keys[t.lesson.at]); t = taught(t); }
  let guard = 0;
  while (t.lesson && guard++ < 200) t = answered(t, t.lesson.queue[0], right(t.lesson.queue[0]), now);
  assert.ok(guard < 200);
  return { t, L, seen };
}

test('teach 5, test 5, three times, then a checkpoint of all 15', () => {
  let t = emptyTutor();
  const all = [];
  for (let i = 0; i < 3; i++) {
    t = plan(t, metas, data, {}, Math.random, 0);
    assert.equal(t.lesson.phase, 'teach');
    assert.equal(t.lesson.keys.length, 5);
    assert.equal(new Set(t.lesson.keys).size, 5);
    const r = runLesson(t, 0);
    assert.deepEqual(r.seen, r.L.keys);
    all.push(...r.L.keys);
    t = r.t;
  }
  assert.equal(new Set(all).size, 15, 'no meta is taught twice');
  t = plan(t, metas, data, {}, Math.random, 0);
  assert.equal(t.lesson.kind, 'checkpoint');
  assert.deepEqual([...t.lesson.keys].sort(), [...all].sort());
  assert.notDeepEqual(t.lesson.queue, all, 'order is shuffled');
  t = runLesson(t, 0).t;
  assert.equal(plan(t, metas, data, {}, Math.random, 0).lesson.phase, 'teach');
});

test('a missed meta keeps coming back until it is right', () => {
  let t = plan(emptyTutor(), metas, data, {}, Math.random, 0);
  while (t.lesson.phase === 'teach') t = taught(t);
  const miss = t.lesson.queue[0];
  t = answered(t, miss, false, 0);
  assert.equal(t.lesson.queue.at(-1), miss);
  assert.equal(t.lesson.queue.length, 5);
  t = answered(t, t.lesson.queue[0], true, 0);
  assert.equal(t.lesson.queue.length, 4);
});

test('learnt metas come back as reviews days later', () => {
  let t = emptyTutor();
  for (let i = 0; i < 4; i++) t = runLesson(plan(t, metas, data, {}, Math.random, 0), 0).t;
  t = plan(t, metas, data, {}, Math.random, 4 * DAY);
  assert.equal(t.lesson.kind, 'review');
  assert.ok(t.lesson.keys.length >= 5 && t.lesson.keys.length <= 10);
});

test('400 lessons never repeat a meta and cover every kind', () => {
  let t = emptyTutor();
  const kinds = {};
  const seen = new Set();
  const countries = new Set();
  let short = 0;
  for (let i = 0; i < 400; i++) {
    t = plan(t, metas, data, {}, Math.random, 0);
    if (t.lesson.phase === 'teach') {
      kinds[t.lesson.kind] = (kinds[t.lesson.kind] ?? 0) + 1;
      if (t.lesson.keys.length < 5) short += 1;
      for (const k of t.lesson.keys) { assert.ok(!seen.has(k), k); seen.add(k); countries.add(k.slice(0, 2)); }
    }
    t = runLesson(t, 0).t;
  }
  console.log('lesson kinds', kinds, 'short', short, 'metas taught', seen.size, 'of', metas.length, 'countries', countries.size);
  assert.ok(kinds.inside > kinds.versus && kinds.versus > 0 && kinds.family > 0);
  assert.ok(short < 20, `${short} lessons under five`);
});

test('a meta whose spots are gone leaves the lesson', () => {
  let t = plan(emptyTutor(), metas, data, {}, Math.random, 0);
  t = dropped(t, t.lesson.keys[0]);
  assert.equal(t.lesson.keys.length, 4);
  for (const k of [...t.lesson.keys]) t = dropped(t, k);
  assert.equal(t.lesson, null);
});

test('judging', () => {
  const regional = { regional: true, regions: ['JA', 'KS'], seeds: [['p', 0, 0, [], 'BA']] };
  const truth = { code: 'ID', region: 'JA' };
  assert.equal(judge(regional, truth, { code: 'MY', region: 'X', km: 20 }), false);
  assert.equal(judge(regional, truth, { code: 'ID', region: 'JA', km: 400 }), true);
  assert.equal(judge(regional, truth, { code: 'ID', region: 'KS', km: 900 }), true);
  assert.equal(judge(regional, truth, { code: 'ID', region: 'ST', km: 900 }), false);
  // near is not enough: the pin has to be inside a region the clue covers
  assert.equal(judge(regional, truth, { code: 'ID', region: 'SS', km: 20 }), false);
  assert.equal(judge(regional, truth, { code: 'ID', region: 'BA', km: 900 }), true);
  assert.equal(judge({ regional: false, regions: [], seeds: [] }, truth, { code: 'ID', region: 'ST', km: 2000 }), true);
});

test('a learnt meta missed in free play is due at once, and a missed country recalls its metas', async () => {
  const { slipped, recall, redo, progress } = await import('../src/tutor.js');
  let t = emptyTutor();
  const only = { kinds: { inside: 1, versus: 0, language: 0, family: 0 } };
  for (let i = 0; i < 2; i++) t = runLesson(plan(t, metas, data, only, Math.random, 0), 0).t;
  const [key] = Object.keys(t.metas);
  const code = key.split(':')[0];
  const later = 5 * 60_000;
  assert.ok(t.metas[key].due > later);
  const missed = slipped(t, key, later);
  assert.equal(missed.metas[key].box, 0);
  assert.equal(missed.metas[key].due, later);
  const back = recall(t, code, later);
  assert.ok(Object.entries(back.metas).filter(([k, m]) => k.startsWith(`${code}:`) && m.due === later).length >= 1);
  const rows = progress(t, metas);
  assert.ok(rows.some((row) => row.code === code && row.done >= 1 && row.total >= row.done));
  const again = redo(t, code, 'Again', metas);
  assert.ok(again.lesson.redo && again.lesson.keys.every((k) => k.startsWith(`${code}:`) && t.metas[k]));
  const blockBefore = again.block.length;
  assert.equal(runLesson(again, 0).t.block.length, blockBefore, 'a repeat does not count towards the checkpoint');
  const mid = plan(t, metas, data, only, Math.random, 0);
  let after = redo(mid, code, 'Again', metas);
  const count = after.lesson.keys.length;
  for (let i = 0; i < count; i++) after = taught(after);
  for (let i = 0; i < count; i++) after = answered(after, after.lesson.queue[0], true, 0);
  assert.deepEqual(after.lesson, mid.lesson, 'the lesson that was in progress carries on');
});

test('a chosen country is taught next, ahead of the app\'s own order, until the app is handed the choice back', async () => {
  const { choose, atlas } = await import('../src/tutor.js');
  const only = { kinds: { inside: 1, versus: 0, language: 0, family: 0 } };
  let t = plan(emptyTutor(), metas, data, only, Math.random, 0);
  const other = atlas(t, metas).find((row) => row.code !== t.lesson.code && row.total >= 10).code;
  t = choose(t, other, metas, data, only);
  assert.equal(t.focus, other);
  assert.ok(t.lesson.keys.length === 5 && t.lesson.keys.every((k) => k.startsWith(`${other}:`)));
  t = runLesson(t, 0).t;
  assert.equal(plan(t, metas, data, only, Math.random, 0).lesson.code, other, 'it stays in the chosen country');
  assert.equal(choose(t, null, metas, data, only).focus, null);
});

test('a country is taught from its easiest clues to its hardest', () => {
  for (const code of ['IN', 'MN', 'BR']) {
    const t = choose(emptyTutor(), code, metas, data);
    const first = t.lesson.keys.map((key) => metas.find((m) => m.key === key));
    const rest = metas.filter((m) => m.code === code && m.regional && !t.lesson.keys.includes(m.key));
    const hardest = Math.max(...first.map((m) => level(m, data)));
    assert.ok(rest.every((m) => level(m, data) >= hardest), `${code} starts with its easiest clues`);
    console.log('#', code, 'first lesson:', first.map((m) => `${m.family}: ${data[code].clues[m.id].t}`).join(' | ').slice(0, 300));
  }
});
