// The guess map: MapLibre drawn straight into the page, in Street Coach's own shadow root.
import { LngLatBounds, Map, Marker, setWorkerUrl } from 'maplibre-gl';
import { style } from './style.js';

const START = { center: [15, 25], zoom: 0.6 };
const EMPTY = { type: 'FeatureCollection', features: [] };

/** `onPin([lat, lng])` is called when the player clicks the map; `onTap()` when the map only shows an answer. */
export function guessMap(container, workerUrl, onPin, onTap) {
  setWorkerUrl(workerUrl);
  const map = new Map({
    container, style, ...START, minZoom: 0, maxZoom: 16, fadeDuration: 0,
    dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: { compact: true },
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disable();
  // one notch of the wheel is a full zoom level, as on a game map
  map.scrollZoom.setWheelZoomRate(1 / 120);
  map.scrollZoom.setZoomRate(1 / 40);

  let locked = false;
  const marker = (kind) => {
    const element = document.createElement('div');
    element.className = `pin ${kind}`;
    return new Marker({ element });
  };
  // the places a lesson talks about, written on the map so they can be found
  let named = [];
  const name = (labels) => {
    for (const label of named) label.remove();
    named = labels.map(({ name: text, latLng: [lat, lng] }) => {
      const element = document.createElement('div');
      element.className = 'place';
      element.textContent = text;
      return new Marker({ element, anchor: 'bottom', offset: [0, -6] }).setLngLat([lng, lat]).addTo(map);
    });
  };
  const guess = marker('mine');
  const truth = marker('real');
  const draw = (source, geometry) =>
    map.getSource(source)?.setData(geometry ? { type: 'Feature', properties: {}, geometry } : EMPTY);
  // what the map is framed on; the frame follows the map's size (hover, result panel) until the player moves the map
  let framed = null;
  const frame = (duration = 0) => framed && map.fitBounds(framed.bounds, { padding: 24, maxZoom: framed.maxZoom, duration });
  const fit = (bounds, maxZoom, duration = 0) => {
    framed = { bounds, maxZoom };
    map.resize();
    frame(duration);
  };
  new ResizeObserver(() => {
    map.resize();
    frame();
  }).observe(container);
  for (const moved of ['dragstart', 'zoomstart']) map.on(moved, (e) => { if (e.originalEvent && !locked) framed = null; });
  const boundsOf = (polygons) => {
    const bounds = new LngLatBounds();
    for (const rings of polygons) for (const point of rings[0]) bounds.extend(point);
    return bounds;
  };

  map.once('idle', () => container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
  const styled = new Promise((done) => map.once('style.load', done));
  map.on('style.load', () => {
    map.addSource('area', { type: 'geojson', data: EMPTY });
    map.addSource('line', { type: 'geojson', data: EMPTY });
    // places a lesson sets against the clue's own: red beside the blue
    map.addSource('other', { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'other', type: 'fill', source: 'other', paint: { 'fill-color': '#e5484d', 'fill-opacity': 0.3 } }, 'countries');
    map.addLayer({ id: 'other-edge', type: 'line', source: 'other', paint: { 'line-color': '#c62a2f', 'line-width': 1.5 } });
    map.addLayer({ id: 'area', type: 'fill', source: 'area', paint: { 'fill-color': '#2f6fed', 'fill-opacity': 0.25 } }, 'countries');
    map.addLayer({ id: 'area-edge', type: 'line', source: 'area', paint: { 'line-color': '#1f4fc4', 'line-width': 1.5 } });
    map.addLayer({ id: 'line', type: 'line', source: 'line', paint: { 'line-color': '#202124', 'line-width': 2, 'line-dasharray': [2, 2] } });
  });
  map.on('click', ({ lngLat }) => {
    if (locked) return onTap();
    guess.setLngLat(lngLat).addTo(map);
    const { lat, lng } = lngLat.wrap();
    onPin([lat, lng]);
  });

  const on = {
    reset({ box }) {
      locked = false;
      name([]);
      guess.remove();
      truth.remove();
      draw('line');
      draw('area');
      draw('other');
      // a lesson about one country opens on that whole country, never on the last answer
      if (box) fit(new LngLatBounds(box[0], box[1]), 6.5);
      else { framed = null; map.jumpTo(START); }
    },
    /** A lesson card: the whole country, with the region the meta belongs to filled in. */
    teach({ latLng: [lat, lng], area, box, labels = [], other = [], glide = 0 }) {
      locked = true;
      name(labels);
      guess.remove();
      draw('line');
      draw('area', area.length ? { type: 'MultiPolygon', coordinates: area } : null);
      draw('other', other.length ? { type: 'MultiPolygon', coordinates: other } : null);
      truth.setLngLat([lng, lat]).addTo(map);
      const bounds = boundsOf(area).extend([lng, lat]);
      if (other.length) bounds.extend(boundsOf(other));
      if (box) bounds.extend(box[0]).extend(box[1]);
      fit(bounds, 6.5, glide);
    },
    reveal({ guess: [guessLat, guessLng], latLng: [lat, lng], area = [] }) {
      locked = true;
      name([]);
      const from = guess.setLngLat([guessLng, guessLat]).addTo(map).getLngLat();
      // the shorter way round the world
      const near = lng + Math.round((from.lng - lng) / 360) * 360;
      truth.setLngLat([near, lat]).addTo(map);
      draw('line', { type: 'LineString', coordinates: [[from.lng, from.lat], [near, lat]] });
      draw('other');
      draw('area', area.length ? { type: 'MultiPolygon', coordinates: area } : null);
      fit(new LngLatBounds().extend(from).extend([near, lat]), 8);
    },
  };
  // messages can arrive before the style has; they wait for it, in order
  return (message) => styled.then(() => on[message.type](message));
}
