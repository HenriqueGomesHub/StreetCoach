// Drops mislabelled spots and tags every spot with the admin-1 region it sits in.
import { readFileSync, writeFileSync } from 'node:fs';
import { countryAt, loadShapes, regionAt, loadRegions, toMap } from '../src/countries.js';
const read = (f) => JSON.parse(readFileSync(f));
const countries = loadShapes(read('dist/data/map.json'));
const regions = loadRegions(read('dist/data/regions.json'));
const data = read('dist/data/countries.json');
let dropped = 0, tagged = 0, total = 0;
for (const [code, c] of Object.entries(data)) {
  const own = countries.find((k) => k.code === code);
  c.spots = c.spots.filter((s) => {
    const [x, y] = toMap([s[1], s[2]]);
    if (countryAt(countries, x, y).code !== code) {
      let near = Infinity;
      for (const r of own.rings) for (let i = 0; i < r.length; i += 2) near = Math.min(near, (r[i] - x) ** 2 + (r[i + 1] - y) ** 2);
      const km = (Math.sqrt(near) / 262144) * 40075 * Math.cos((s[1] * Math.PI) / 180);
      if (km > 60) { dropped++; return false; }
    }
    s[4] = regionAt(regions, code, x, y)?.code ?? '';
    total++; if (s[4]) tagged++;
    return true;
  });
  const used = new Set(c.spots.flatMap((s) => s[3].map(([id]) => id)));
  for (const [id, k] of Object.entries(c.clues)) if (k.g && !used.has(id)) delete c.clues[id];
}
writeFileSync('dist/data/countries.json', JSON.stringify(data));
console.log('dropped', dropped, 'spots', total, 'with region', tagged);
