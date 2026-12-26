// Which country a pin is in, from Natural Earth borders. No browser APIs in here.
const SIZE = 262144;

const decode = (deltas) => {
  const points = new Float64Array(deltas.length);
  for (let i = 0, x = 0, y = 0; i < deltas.length; i += 2) {
    points[i] = x += deltas[i];
    points[i + 1] = y += deltas[i + 1];
  }
  return points;
};

export const loadShapes = (raw) => raw.map(([code, name, rings]) => ({ code, name, rings: rings.map(decode) }));

export const toMap = ([lat, lng]) => [
  ((lng + 180) / 360) * SIZE,
  ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * SIZE,
];
/** The country at a map point, or the nearest one when the pin lands in the sea. */
export function countryAt(shapes, x, y) {
  let nearest = null;
  let best = Infinity;
  for (const c of shapes) {
    let inside = false;
    for (const r of c.rings) {
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const [xi, yi, xj, yj] = [r[i], r[i + 1], r[j], r[j + 1]];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
        const d = (xi - x) ** 2 + (yi - y) ** 2;
        if (d < best) [best, nearest] = [d, c];
      }
    }
    if (inside) return c;
  }
  return nearest;
}

/** Admin-1 regions (states, provinces), grouped by country code. */
export function loadRegions(raw) {
  const by = {};
  for (const [country, code, name, rings] of raw) (by[country] ??= []).push({ code, name, rings: rings.map(decode) });
  return by;
}

const inside = (rings, x, y) => {
  let hit = false;
  for (const r of rings)
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
      if (r[i + 1] > y !== r[j + 1] > y && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) hit = !hit;
  return hit;
};

/** The region of `country` holding a map point, or the nearest one within about 40 km. */
export function regionAt(regions, country, x, y) {
  const list = regions[country] ?? [];
  const exact = list.find((r) => inside(r.rings, x, y));
  if (exact) return exact;
  let best = null;
  let near = 260 ** 2;
  for (const r of list)
    for (const ring of r.rings)
      for (let i = 0; i < ring.length; i += 2) {
        const d = (ring[i] - x) ** 2 + (ring[i + 1] - y) ** 2;
        if (d < near) [near, best] = [d, r];
      }
  return best;
}

/** Map units back to [lat, lng] rings, for drawing a region. */
export const toLatLngRing = (ring) => {
  const out = [];
  for (let i = 0; i < ring.length; i += 2)
    out.push([(ring[i] / SIZE) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * ring[i + 1]) / SIZE))) * 180) / Math.PI]);
  return out;
};
