// Names for a point: the nearest town worth naming. No browser APIs in here.
import { distanceKm } from './learn.js';

const SMALLEST = 39; // log10(8,000 people) × 10, the smallest town in the list

/** "Palu", or "near Palu" from further out; bigger towns win over slightly closer villages. */
export function nearestCity(cities, [lat, lng]) {
  let best = null;
  let bestScore = Infinity;
  for (const [name, cityLat, cityLng, size] of cities) {
    if (Math.abs(cityLat - lat) > 1) continue;
    const km = distanceKm([lat, lng], [cityLat, cityLng]);
    const score = km / (1 + (size - SMALLEST) / 8);
    if (km < 90 && score < bestScore) [bestScore, best] = [score, { name, km }];
  }
  return best ? (best.km < 8 ? best.name : `near ${best.name}`) : '';
}
