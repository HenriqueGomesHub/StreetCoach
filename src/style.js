// The guess map's look: relief first, then borders, roads and places in English.
const TILES = 'https://tiles.openfreemap.org';
const osm = (id, type, layer, rest) => ({ id, type, source: 'osm', 'source-layer': layer, ...rest });
const is = (key, ...values) => ['in', ['get', key], ['literal', values]];
const byZoom = (...stops) => ['interpolate', ['linear'], ['zoom'], ...stops];
const name = ['coalesce', ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name']];
const onLand = ['!=', ['get', 'maritime'], 1];

const place = (id, filter, size, { font = 'Regular', color = '#3c4043', ...rest } = {}) =>
  osm(id, 'symbol', 'place', {
    filter,
    ...rest,
    layout: { 'text-field': name, 'text-font': [`Noto Sans ${font}`], 'text-size': size, 'text-max-width': 7, 'symbol-sort-key': ['get', 'rank'] },
    paint: { 'text-color': color, 'text-halo-color': 'rgba(255,255,255,0.9)', 'text-halo-width': 1.4 },
  });
const road = (id, classes, minzoom, casing, color, width) => [
  osm(`${id}-edge`, 'line', 'transportation', { minzoom, filter: is('class', ...classes), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': casing, 'line-width': byZoom(...width.map((v, i) => (i % 2 ? v + Math.min(1.4, v * 0.6) : v))) } }),
  osm(id, 'line', 'transportation', { minzoom, filter: is('class', ...classes), layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': color, 'line-width': byZoom(...width) } }),
];

export const style = {
  version: 8,
  glyphs: `${TILES}/fonts/{fontstack}/{range}.pbf`,
  sources: {
    osm: { type: 'vector', url: `${TILES}/planet` },
    ground: { type: 'raster', tiles: [`${TILES}/natural_earth/ne2sr/{z}/{x}/{y}.png`], tileSize: 256, maxzoom: 6 },
    height: { type: 'raster-dem', tiles: ['https://tiles.mapterhorn.com/{z}/{x}/{y}.webp'], encoding: 'terrarium', tileSize: 512, maxzoom: 12, attribution: '<a href="https://mapterhorn.com/attribution">Mapterhorn</a>' },
  },
  layers: [
    { id: 'land', type: 'background', paint: { 'background-color': '#eef0e6' } },
    { id: 'ground', type: 'raster', source: 'ground', paint: { 'raster-opacity': byZoom(0, 0.75, 5, 0.6, 9, 0.35), 'raster-saturation': 0.15, 'raster-brightness-min': 0.12 } },
    osm('wood', 'fill', 'landcover', { minzoom: 7, filter: is('class', 'wood', 'grass'), paint: { 'fill-color': '#b9dcae', 'fill-opacity': 0.4 } }),
    osm('ice', 'fill', 'landcover', { filter: is('class', 'ice'), paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.8 } }),
    { id: 'relief', type: 'hillshade', source: 'height', paint: { 'hillshade-exaggeration': byZoom(0, 0.55, 6, 0.45, 12, 0.35), 'hillshade-shadow-color': '#5f6b57', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#7a8570' } },
    osm('water', 'fill', 'water', { paint: { 'fill-color': '#9ecbf5' } }),
    osm('river', 'line', 'waterway', { minzoom: 6, filter: is('class', 'river'), paint: { 'line-color': '#9ecbf5', 'line-width': byZoom(6, 0.6, 12, 2.5) } }),
    ...road('minor', ['tertiary', 'minor'], 11, '#d5d8da', '#ffffff', [11, 0.6, 15, 5]),
    ...road('secondary', ['secondary'], 9, '#d5d8da', '#ffffff', [9, 0.6, 15, 7]),
    ...road('primary', ['trunk', 'primary'], 6, '#d9b45b', '#fde49b', [6, 0.3, 10, 1.8, 15, 9]),
    ...road('motorway', ['motorway'], 5, '#d79a3c', '#fbc56d', [5, 0.4, 7, 1, 10, 2.4, 15, 10]),
    osm('states', 'line', 'boundary', { minzoom: 4, filter: ['all', ['==', ['get', 'admin_level'], 4], onLand], paint: { 'line-color': '#80868b', 'line-dasharray': [3, 2], 'line-width': byZoom(4, 0.5, 9, 1.2) } }),
    osm('countries', 'line', 'boundary', { filter: ['all', ['==', ['get', 'admin_level'], 2], onLand], paint: { 'line-color': '#54585c', 'line-width': byZoom(0, 0.6, 5, 1.3, 10, 2.2) } }),
    osm('road-number', 'symbol', 'transportation_name', { minzoom: 8, filter: ['all', ['has', 'ref'], is('class', 'motorway', 'trunk', 'primary')], layout: { 'symbol-placement': 'line', 'symbol-spacing': 320, 'text-field': ['get', 'ref'], 'text-font': ['Noto Sans Bold'], 'text-size': 10, 'text-rotation-alignment': 'viewport' }, paint: { 'text-color': '#7a5a1c', 'text-halo-color': '#fff6da', 'text-halo-width': 2 } }),
    osm('sea', 'symbol', 'water_name', { minzoom: 2, filter: is('class', 'ocean', 'sea'), layout: { 'text-field': name, 'text-font': ['Noto Sans Italic'], 'text-size': 11, 'text-max-width': 6 }, paint: { 'text-color': '#3f74a8' } }),
    place('village', is('class', 'village'), byZoom(10, 10, 14, 13), { minzoom: 10 }),
    place('town', is('class', 'town'), byZoom(7, 10, 12, 14), { minzoom: 7 }),
    place('state', is('class', 'state', 'province'), byZoom(5, 10, 8, 13), { minzoom: 5, maxzoom: 9, color: '#80868b' }),
    place('city', is('class', 'city'), byZoom(4, 11, 10, 17), { minzoom: 4 }),
    place('country', is('class', 'country'), byZoom(1, 10, 6, 17), { font: 'Bold', color: '#202124', maxzoom: 9 }),
  ],
};
