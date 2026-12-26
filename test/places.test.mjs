import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nearestCity } from '../src/places.js';
import { loadRegions, regionAt, toMap } from '../src/countries.js';

const read = (f) => JSON.parse(readFileSync(new URL(`../dist/data/${f}`, import.meta.url)));
const cities = read('cities.json');
const regions = loadRegions(read('regions.json'));
const region = (code, lat, lng) => regionAt(regions, code, ...toMap([lat, lng]))?.name;

test('names the state and the town of a spot', () => {
  assert.equal(region('ID', -0.215, 119.81), 'Central Sulawesi');
  assert.equal(region('AU', -27.47, 153.02), 'Queensland');
  assert.equal(region('AU', -31.95, 115.86), 'Western Australia');
  assert.equal(region('FR', 50.63, 3.06), 'Nord');
  assert.equal(region('BR', -22.52, -44.1), 'Rio de Janeiro');
  assert.equal(nearestCity(cities, [-27.47, 153.02]), 'Brisbane');
  assert.match(nearestCity(cities, [-0.215, 119.81]), /Palu/);
  assert.equal(nearestCity(cities, [-25, 135]), '');
});
