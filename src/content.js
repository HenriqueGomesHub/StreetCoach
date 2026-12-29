import html from './ui.html';
import css from './ui.css';
import * as maps from './maps.js';
import { countryAt, loadRegions, loadShapes, regionAt, toLatLngRing, toMap } from './countries.js';
import { distanceKm, lessons, markDead, pick, record, strain, weakness } from './learn.js';
import { FAMILY, answered, catalogue, dropped, emptyTutor, found, judge, atlas, choose, learnt as learntMetas, plan, progress, recall, redo, slipped, taught } from './tutor.js';
import { nearestCity } from './places.js';
import { listen } from './voice.js';
import { guessMap } from './guessmap.js';
import { ENTRY, HOME, HOME_LOOK } from './entry.js';

/**
 * Asks the background page. When the extension has been updated under an open game, the page can no
 * longer reach it: the tab then loads itself again on the new build instead of hanging.
 */
const ask = (type, body) => {
  const renew = () => { location.replace(ENTRY); setTimeout(() => location.reload(), 500); return new Promise(() => {}); };
  if (!chrome.runtime?.id) return renew();
  return chrome.runtime.sendMessage({ type, ...body }).catch((error) => {
    if (/context invalidated|receiving end/i.test(String(error))) return renew();
    throw error;
  });
};
const within = (ms, promise, late) => Promise.race([promise, new Promise((done) => setTimeout(() => done(late), ms))]);
const file = (path) => fetch(chrome.runtime.getURL(path));
const json = (path) => file(path).then((r) => r.json());
const MAX_DEAD_IN_A_ROW = 10;
const INFO = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.5"/></svg>';
const svg = (paths) => `<svg viewBox="0 0 24 24">${paths}</svg>`;
const ROAD = '<path d="M8 21L10 3M16 21L14 3M12 6v2M12 11v2M12 16v2"/>';
const CAMERA = '<path d="M4 8h3l2-2h6l2 2h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>';
const CAR = '<path d="M5 15l1.6-5a2 2 0 0 1 1.9-1.4h7a2 2 0 0 1 1.9 1.4L19 15M3.5 15h17v3.5h-17zM6.5 18.500V20M17.500 18.500V20"/>';
const LETTER = '<path d="M5 19l5-13 5 13M6.8 14.5h6.4M19 9v10"/>';
const PIN = '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.5"/>';
const GLOBE = '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>';
const ICON = {
  architecture: '<path d="M4 11l8-6 8 6v8H4zM10 19v-5h4v5"/>', landscape: '<path d="M3 19l6-10 4 6 2-3 6 7z"/>',
  vegetation: '<circle cx="12" cy="9" r="5.5"/><path d="M12 21v-6.5"/>', sign: '<path d="M12 21V4M6 5h10l3 3-3 3H6z"/>',
  pole: '<path d="M12 3v18M7 7h10M8.5 11h7"/>', bollard: '<path d="M9 21V8a3 3 0 0 1 6 0v13M9 12h6"/>',
  line: ROAD, street: ROAD, guardrail: ROAD, coverage: CAMERA, car: CAR, language: LETTER, plate: LETTER,
  other: '<circle cx="12" cy="12" r="3"/>',
};
const EYE = svg('<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.5"/>');
const LANDS = [['europe', 'Europe'], ['asia', 'Asia'], ['americas', 'Americas'], ['africa', 'Africa'], ['oceania', 'Oceania']];
const WIND = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const anyHeading = () => Math.floor(Math.random() * 360);
const shuffled = (list) => [...list].sort(() => Math.random() - 0.5);

class Stuck extends Error {}
let app = null;

async function build() {
  const [data, shapes, regions, cities, saved, mapCss, mapWorker] = await Promise.all([
    json('data/countries.json'),
    json('data/map.json').then(loadShapes),
    json('data/regions.json').then(loadRegions),
    json('data/cities.json'),
    ask('load'),
    file('map.css').then((r) => r.text()),
    file('map-worker.js').then((r) => r.text()),
    ...[['Stack Sans Headline', 'Head'], ['Stack Sans Text', 'Text']].map(async ([family, name]) => {
      const face = new FontFace(family, await (await file(`fonts/${name}.woff2`)).arrayBuffer(), { weight: '200 700' });
      document.fonts.add(await face.load());
    }),
  ]);
  const page = document.createElement('style');
  // hidden, not removed: Maps keeps working underneath and comes back when you leave
  page.textContent = `
    html[data-sc="on"] body, html[data-sc="on"] body * { visibility: hidden !important; }
    html[data-sc="on"] canvas[data-sc-view] { visibility: visible !important; }`;
  const host = document.createElement('street-coach');
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `<style>${css}</style><main class="loading">${html}</main>`;
  document.documentElement.append(page, host);

  const $ = (s) => shadow.querySelector(s);
  const state = { ...saved.state, tutor: saved.state.tutor ?? emptyTutor() };
  const a = { data, shapes, regions, cities, $, main: $('main'), state, prefs: saved.prefs, round: null, on: false, mode: null, deadRun: 0 };
  a.metas = catalogue(data, saved.prefs);
  a.metaBy = new Map(a.metas.map((m) => [m.key, m]));

  // the map's worker has to be a same-origin script, so its code is handed over as a blob
  const worker = URL.createObjectURL(new Blob([mapWorker], { type: 'text/javascript' }));
  shadow.querySelector('style').append(mapCss);
  a.map = guessMap($('.map'), worker, (latLng) => {
    if (!a.round || a.round.over || a.round.kind === 'teach') return;
    a.round.pin = { latLng, country: countryAt(shapes, ...toMap(latLng)) };
    $('.submit').disabled = false;
    $('.submit').textContent = 'Guess';
  }, () => a.main.classList.toggle('big'));
  $('.shade').onclick = () => a.main.classList.remove('big');
  $('.grow').onclick = () => a.main.classList.toggle('big');
  new ResizeObserver(([slot]) => a.main.style.setProperty('--slot', `${slot.contentRect.height}px`)).observe($('.slot'));
  maps.watch(() => {
    if (!a.on) return;
    // thrown out right after a load: another reload would only loop
    if (performance.now() < 20_000) return stuck();
    a.on = false;
    screen('loading');
    ask('restart', { resume: { mode: a.mode } });
  });
  a.voice = listen(saved.lang, {
    text: (said) => { $('textarea').value = said; grow($('textarea')); },
    state: (active) => $('.mic').setAttribute('aria-pressed', active),
    blocked: () => { $('textarea').placeholder = 'Microphone is blocked. Type instead'; },
  });
  maps.control($('.look'));
  drawRose($('.rose'));
  $('.look').addEventListener('pointerdown', () => $('.mark').classList.remove('on'));
  $('.mic').onclick = () => a.voice.toggle($('textarea').value);
  $('textarea').oninput = (e) => { a.voice.edited(e.target.value); grow(e.target); };
  $('.submit').onclick = () => run(finish);
  $('.next').onclick = () => run(next);
  $('.retry').onclick = () => ask('restart', { resume: { mode: a.mode } });
  $('.settings').onclick = () => ask('options');
  $('.leave').onclick = leave;
  $('.home-button').onclick = home;
  $('.change').onclick = () => pickCountry(!a.main.classList.contains('picking'));
  $('.more').onclick = () => a.main.classList.toggle('showing');
  $('.snap').onclick = () => a.main.classList.add('asking');
  $('.shut').onclick = () => { $('.ask').hidden = true; };
  $('.viewing button').onclick = () => $('.cards .card.tap')?.click();
  frame($('.frame'));
  $('.tuck').onclick = () => a.main.classList.toggle('tucked');
  // any point of a clue can be clicked to have the coach explain it
  $('.cards').addEventListener('click', (e) => {
    const point = e.target.closest('.points li');
    if (point) run(() => explainPoint(point));
  });
  coachChat($, a);
  $('.tutor').onclick = () => run(() => start('tutor'));
  $('.free').onclick = () => run(() => start('free'));
  $('.review').onclick = () => run(() => start('review'));
  $('.explain').onclick = () => run(explainAloud);
  // a hand on the view takes it over from the look-around
  $('.look').addEventListener('pointerdown', () => { if (tour?.still) { tour.still(); tour.still = null; } });
  $('.voice-open').onclick = () => voicePanel($('.voices').hidden);
  // a click anywhere else puts the voice panel away
  shadow.addEventListener('pointerdown', (e) => { if (!$('.voices').hidden && !e.composedPath().includes($('.speak'))) voicePanel(false); });
  $('.drill').onclick = () => run(() => start('drill'));
  const spin = () => {
    const h = a.on && maps.heading();
    if (typeof h === 'number') {
      $('.rose').style.transform = `translateX(${160 - (h + 180) * 2}px)`;
    }
    requestAnimationFrame(spin);
  };
  spin();
  return a;
}

/** The compass as a tape of directions sliding under a fixed pointer: letters only, two pixels a degree. */
function drawRose(svg) {
  const add = (tag, attrs, text = '') => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    node.textContent = text;
    svg.append(node);
  };
  for (let d = -180; d < 540; d += 5) {
    const x = (d + 180) * 2;
    const at = ((d % 360) + 360) % 360;
    add('line', { x1: x, x2: x, y1: at % 45 ? (at % 15 ? 34 : 31) : 27, y2: 38, class: at % 45 ? (at % 15 ? 'minor' : '') : 'major' });
    if (at % 45 === 0) add('text', { x, y: 19, class: at % 90 ? 'small' : at ? '' : 'north' }, WIND[at / 45]);
  }
}

function grow(area) {
  area.style.height = '40px';
  area.style.height = `${Math.max(40, Math.min(area.scrollHeight, 136))}px`;
  area.scrollTop = area.scrollHeight;
}

const screen = (name) => {
  // leaving the lesson by any road ends its walkthrough
  if (!/^teach/.test(name)) stopTour();
  const kept = ['tucked', 'chatting'].filter((flag) => app.main.classList.contains(flag) && /^(play|teach|done)/.test(name));
  app.main.className = [name, ...kept].join(' ');
  // an answer about the last view does not belong to the next one
  if (!/^(teach|done)/.test(name)) app.$('.ask').hidden = true;
  app.$('.viewing').hidden = true;
};
const loading = (text) => {
  screen('loading');
  app.$('.veil p').textContent = text;
  app.$('.retry').hidden = true;
};
function stuck() {
  screen('loading');
  app.$('.veil p').textContent = 'Street View is not loading';
  app.$('.retry').hidden = false;
}
/** Runs one step of the game; a Street View that will not load ends in "Try again". */
const run = (step) => step().catch((error) => {
  if (!(error instanceof Stuck)) throw error;
  stuck();
});

function save(state) {
  app.state = state;
  return ask('save', { state });
}
const saveTutor = (tutor) => save({ ...app.state, tutor });

// ---------------------------------------------------------------- places and cards

function place(code, lat, lng) {
  const region = regionAt(app.regions, code, ...toMap([lat, lng]));
  return { code, country: app.data[code]?.name ?? code, region: region?.code ?? '', regionName: region?.name ?? '', city: nearestCity(app.cities, [lat, lng]) };
}
const placeLine = (p) => {
  const road = maps.roadName();
  const named = /\p{L}{3}/u.test(road) && ![p.regionName, p.city, p.country].some((part) => part.includes(road));
  // a road line that already names the city or region says it once
  const parts = [p.regionName, p.city].filter((part) => part && !(named && road.includes(part.replace(/^near /, ''))));
  return [...parts, named ? road : ''].filter(Boolean).join(' · ');
};
/** The outline of some regions of a country, for the map. */
const areaOf = (code, regionCodes) =>
  (app.regions[code] ?? []).filter((r) => regionCodes.includes(r.code)).flatMap((r) => r.rings.map((ring) => [toLatLngRing(ring)]));
/** The box around a country's mainland, in map units: [west, north, east, south]. */
function mainland(code) {
  let best = null;
  for (const ring of app.shapes.find((c) => c.code === code)?.rings ?? []) {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < ring.length; i += 2) {
      box[0] = Math.min(box[0], ring[i]); box[1] = Math.min(box[1], ring[i + 1]);
      box[2] = Math.max(box[2], ring[i]); box[3] = Math.max(box[3], ring[i + 1]);
    }
    if (!best || (box[2] - box[0]) * (box[3] - box[1]) > (best[2] - best[0]) * (best[3] - best[1])) best = box;
  }
  return best;
}
const boxOf = (code) => {
  const box = mainland(code);
  return box && toLatLngRing([box[0], box[3], box[2], box[1]]);
};
/** "North-west of the country": where a spot sits, for players who do not know the region names. */
function partOf(code, lat, lng) {
  const box = mainland(code);
  if (!box) return '';
  const [x, y] = toMap([lat, lng]);
  const third = (value, low, high) => (value - low) / (high - low || 1);
  const [fx, fy] = [third(x, box[0], box[2]), third(y, box[1], box[3])];
  const ns = fy < 0.34 ? 'north' : fy > 0.66 ? 'south' : '';
  const ew = fx < 0.34 ? 'west' : fx > 0.66 ? 'east' : '';
  const word = ns && ew ? `${ns}-${ew}` : ns || ew || 'centre';
  return `${word[0].toUpperCase()}${word.slice(1)}`;
}

function el(tag, className, ...children) {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...children.filter(Boolean));
  return node;
}
/** One piece of information, in its own box: what it is, then the fact. `look` turns the view to it. */
/** Makes a box or a row act as a button, for the mouse and the keyboard. */
function tap(node, run) {
  node.classList.add('tap');
  node.tabIndex = 0;
  node.setAttribute('role', 'button');
  node.onclick = (e) => { if (!e.target.closest('a, li')) run(node); };
  node.onkeydown = (e) => { if (e.key === 'Enter') run(node); };
  return node;
}
/** A clue's text as one point per sentence: each thing to check stands on its own line. */
function bullets(text, lines) {
  const parts = lines ?? text.split(/(?<=[.!?])\s+(?=[A-Z0-9"“(])/).map((part) => part.trim()).filter(Boolean);
  return el('ul', 'points', ...parts.map((part) => el('li', part.kind ?? '', (part.text ?? part).replace(/\.$/, ''))));
}
const FAMILIES = new Set(Object.values(FAMILY));
/**
 * One clue in one box: a single title with its icon, then short lines. `lines` are typed:
 * `here` is what this place has, `not` is what the wrong guess has instead.
 */
function card({ family, tag, title, text, lines, url, src, look, show, kind = '' }) {
  const info = url && el('a', 'info');
  if (info) {
    Object.assign(info, { href: url, target: '_blank', rel: 'noreferrer', innerHTML: INFO });
    info.dataset.tip = `Source: ${src}`;
    info.setAttribute('aria-label', `Source: ${src}`);
  }
  // the clue's own name is the title; the kind of clue is only the icon
  const label = el('div', 'tag', el('span', '', title ?? tag), info);
  if (family) label.insertAdjacentHTML('afterbegin', svg(ICON[family] ?? ICON.other));
  const sub = title && tag && !FAMILIES.has(tag) && el('small', 'sub', tag);
  const body = kind.includes('note') ? el('p', '', text) : bullets(text ?? '', lines);
  const box = el('div', `card ${kind}`, label, sub, body);
  // the whole box is the button: it turns the view to the clue
  if (look || show) {
    label.insertBefore(el('i', 'eye'), info || null).innerHTML = EYE;
    tap(box, show ?? (() => { maps.go(app.round.spot, look); mark(look.tight ? look : null); }));
  }
  return box;
}
/**
 * Shows another meta in the Street View and on the map, without leaving the lesson card.
 * Reading that a region looks different teaches little; seeing it is the point.
 */
async function peek(meta, row, seeds = alive(meta.seeds)) {
  const round = app.round;
  if (row.classList.contains('busy')) return;
  row.classList.add('busy');
  let shown = null;
  for (const seed of seeds) {
    if (await open(seed, viewOf(seed, meta.id)).catch(() => null)) { shown = seed; break; }
    if (app.round !== round) return;
  }
  row.classList.remove('busy');
  if (app.round !== round) return;
  if (!shown) {
    // no image of it loads right now: the row stays, marked, and the lesson's own view comes back
    row.classList.add('gone');
    row.querySelector('small').textContent = 'No image right now';
    return app.$('.cards .card.tap')?.click();
  }
  const look = viewOf(shown, meta.id);
  for (const other of app.$('.cards').querySelectorAll('.on')) other.classList.remove('on');
  row.classList.add('on');
  row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  app.map(onMap(meta, shown));
  mark(look.tight ? look : null);
  // said on the view itself, so it is never unclear which clue the image belongs to
  const at = place(meta.code, shown[1], shown[2]);
  // a place shown only for its region is named as that, never passed off as an image of the clue
  app.$('.viewing span').textContent = shows(shown, meta.id)
    ? `${app.data[meta.code].clues[meta.id].t.replace(/^[^:]{2,24}: /, '')} · ${at.regionName || at.country}`
    : `${at.regionName || at.country} · a view of the region`;
  app.$('.viewing').hidden = false;
}
/** A row that names a meta and where its example is; clicked, it shows the meta and says what it is. */
function metaRow(meta) {
  const clue = app.data[meta.code].clues[meta.id];
  const [, lat, lng] = meta.seeds[0];
  const at = place(meta.code, lat, lng);
  const where = [at.regionName, clue.st >= 2 && at.city].filter(Boolean).join(' · ');
  const row = el('div', '', el('small', '', where), el('span', '', clue.t.replace(/^[^:]{2,24}: /, '')), bullets(clue.s));
  return tap(row, () => { if (!row.classList.contains('gone') && !row.classList.contains('on')) peek(meta, row); });
}
const list = (title, metas) =>
  metas.length ? el('div', 'card', Object.assign(el('div', 'tag'), { innerHTML: svg(CAMERA) + `<span>${title}</span>` }), el('div', 'rows', ...metas.map(metaRow))) : null;
/** The same kind of clue in the rest of the country: what to tell this one apart from. */
function compare(meta, country) {
  const clues = app.data[meta.code].clues;
  const others = app.metas.filter((m) => m.code === meta.code && m.key !== meta.key && m.regional && m.family === meta.family)
    .sort((a, b) => clues[a.id].st - clues[b.id].st).slice(0, 5);
  return list('Compare', others);
}
/** What else is true of the region this meta is in. */
function moreIn(meta, region, regionName) {
  if (!region) return null;
  const others = app.metas.filter((m) => m.code === meta.code && m.key !== meta.key && m.family !== meta.family && m.regions.includes(region)).slice(0, 4);
  return list(`Also in ${regionName}`, others);
}
/** The named places of a clue that can be put on the map: towns of that country, found by name. */
function pins(code, names) {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const found = [];
  for (const [name, lat, lng] of app.cities) {
    if (!wanted.has(name.toLowerCase()) || found.some((f) => f.name === name)) continue;
    if (countryAt(app.shapes, ...toMap([lat, lng]))?.code === code) found.push({ name, latLng: [lat, lng] });
  }
  return found;
}
/**
 * Every region a clue covers, in one place for the card, the map and the verdict: the regions the
 * guide names, the region of each verified image of it, and the region of each town it names.
 */
const reached = new Map();
function reach(meta) {
  if (reached.has(meta.key)) return reached.get(meta.key);
  const clue = app.data[meta.code].clues[meta.id];
  const codes = new Set(meta.regions);
  for (const [, lat, lng] of meta.seeds) codes.add(place(meta.code, lat, lng).region);
  for (const { latLng } of pins(meta.code, clue.pl ?? [])) codes.add(place(meta.code, ...latLng).region);
  const list = (app.regions[meta.code] ?? []).filter((r) => codes.has(r.code)).map((r) => ({ code: r.code, name: r.name }));
  reached.set(meta.key, list);
  return list;
}
/** The meta as the judge needs it: right means a pin inside any region the clue covers. */
const judged = (meta) => ({ ...meta, regions: reach(meta).map((r) => r.code) });
/** What the lesson map shows for a meta on one of its spots: the area, the pin, and the named places. */
function onMap(meta, spot) {
  const [, lat, lng] = spot;
  const at = place(meta.code, lat, lng);
  const clue = app.data[meta.code].clues[meta.id];
  const near = at.city.replace(/^near /, '');
  const labels = pins(meta.code, [...(clue.pl ?? []), near].filter(Boolean));
  const regions = [...new Set([...reach(meta).map((r) => r.code), at.region])].filter(Boolean);
  return { type: 'teach', latLng: [lat, lng], box: boxOf(meta.code), area: areaOf(meta.code, regions), labels };
}
/**
 * Where the meta holds, said outright: one place, one part of the country, or all of it. When it
 * holds in several regions, the one on screen is marked, so it is never a guess which one this is.
 */
function scopeCard(meta, clue, at) {
  const regions = reach(meta);
  const names = regions.length ? regions.map((r) => r.name) : (clue.pl ?? []);
  const [kind, icon, title] = !meta.regional
    ? ['wide', GLOBE, `All over ${at.country}`]
    : names.length
      ? ['part', PIN, names.length > 1 ? 'Only in' : 'Only']
      : clue.st >= 2
        ? ['spot', PIN, `Only this one place in ${at.country}`]
        : ['part', PIN, `Only this part of ${at.country}`];
  const head = el('div', 'where', el('strong', '', title), ...(meta.regional ? names : []).map((name) => el('span', name === at.regionName && names.length > 1 ? 'here' : '', name)));
  head.insertAdjacentHTML('afterbegin', svg(icon));
  return el('div', `card scope ${kind}`, head);
}
/**
 * The other regions a clue covers, one row each, so they can be looked at and compared. A verified
 * image of the clue there comes first; without one, a verified place in that region is shown and
 * said to be just that: what the region looks like, not proof of the clue.
 */
function elsewhere(meta, at) {
  const family = app.data[meta.code].clues[meta.id].f;
  const rows = reach(meta).filter((r) => r.code !== at.region).map((r) => {
    const own = alive(meta.seeds).filter(([, lat, lng]) => place(meta.code, lat, lng).region === r.code);
    // of the region's other places, the ones about the same kind of clue are the nearest thing to compare
    const around = shuffled(alive(app.data[meta.code].spots).filter((spot) => spot[4] === r.code && spot[3]?.length))
      .sort((a, b) => b[3].some(([id]) => app.data[meta.code].clues[id]?.f === family) - a[3].some(([id]) => app.data[meta.code].clues[id]?.f === family))
      .slice(0, 5);
    const seeds = own.length ? own : around;
    if (!seeds.length) return null;
    const row = el('div', '', el('small', '', own.length ? 'This clue, verified there' : 'A view of the region'), el('span', '', r.name));
    return tap(row, () => { if (!row.classList.contains('gone') && !row.classList.contains('on')) peek(meta, row, seeds); });
  }).filter(Boolean);
  return rows.length ? el('div', 'card', Object.assign(el('div', 'tag'), { innerHTML: svg(CAMERA) + '<span>See the other regions</span>' }), el('div', 'rows', ...rows)) : null;
}
/** Rings the clue in the middle of the view when the view is zoomed on one thing. */
function mark(look) {
  const ring = app.$('.mark');
  ring.classList.toggle('on', Boolean(look));
  if (!look) return;
  const size = Math.round(innerHeight * 0.4);
  Object.assign(ring.style, { width: `${size}px`, height: `${size}px`, animation: 'none' });
  void ring.offsetWidth; // restarts the pulse
  ring.style.animation = '';
}
const clueCard = (code, id, look) => {
  const clue = app.data[code].clues[id];
  return card({ family: clue.f, tag: FAMILY[clue.f], title: clue.t, text: clue.s, url: clue.u, src: clue.src, look });
};
const versusCards = (code, id, only) =>
  app.data[code].clues[id].dif
    .filter(([other]) => app.data[other] && (!only || other === only))
    .map(([other, how]) => card({ kind: 'versus', tag: `Not ${app.data[other].name}`, lines: [{ kind: 'not', text: how }] }));

function head({ eyebrow = '', title, guessed = '', where = '' }) {
  app.$('.eyebrow').textContent = eyebrow;
  app.$('h1').textContent = title;
  app.$('.guessed').textContent = guessed;
  app.$('.spot').textContent = where;
}
const cards = (list) => app.$('.cards').replaceChildren(...list.filter(Boolean));
function bar(title, dots = []) {
  app.$('.mode').textContent = title;
  app.$('.dots').replaceChildren(...dots.map((kind) => el('i', kind)));
}
/** Whether a spot is a verified image of this clue. */
const shows = (spot, id) => spot[3].some(([clue]) => clue === id);
/** Where to look on a spot: at the clue when it is there, otherwise simply around, wide. */
const viewOf = (spot, id) => (shows(spot, id) ? lookAt(spot, id) : { heading: spot[3][0]?.[1] ?? 0, pitch: 0, fov: 90, tight: false });
const lookAt = (spot, id) => {
  const [, heading, pitch, fov] = spot[3].find(([clue]) => clue === id);
  return { heading, pitch, fov: Math.max(fov, 45), tight: fov <= 45 };
};

// ---------------------------------------------------------------- Street View

/** Opens a spot. A spot Google has removed is remembered and skipped from then on. */
async function open(spot, look) {
  const credit = await maps.go(spot, look);
  if (credit) {
    app.deadRun = 0;
    app.$('.credit').textContent = [credit.date, credit.owner].filter(Boolean).join(' · ');
    if (!app.state.used.includes(spot[0])) await save({ ...app.state, used: [...app.state.used, spot[0]].slice(-4000) });
    return credit;
  }
  if (spot[3]) await save(markDead(app.state, spot[0]));
  if (++app.deadRun < MAX_DEAD_IN_A_ROW) return null;
  // that many misses in a row is a broken page or no network, not removed coverage
  await save({ ...app.state, dead: app.state.dead.slice(0, -MAX_DEAD_IN_A_ROW) });
  app.deadRun = 0;
  throw new Stuck();
}
const alive = (spots) => spots.filter((s) => !app.state.dead.includes(s[0]));

function ready(box) {
  app.map({ type: 'reset', box });
  app.$('.submit').disabled = true;
  app.$('.submit').textContent = 'Place your pin';
  app.$('textarea').value = '';
  grow(app.$('textarea'));
  app.voice.edited('');
}

// ---------------------------------------------------------------- modes

async function enter(resume) {
  app = await build();
  app.on = true;
  maps.start();
  if (resume?.mode) await run(() => start(resume.mode));
  else home();
}

function leave() {
  app.on = false;
  app.voice.stop();
  maps.stop();
}

function home() {
  // the neural voice takes a moment to load, so it starts now and is ready by the first lesson
  ask('load').then(async (loaded) => { speech = loaded.speech ?? speech; if ((await voiceFor(loaded.lang))?.neural) neuralReady(); }).catch(() => {});
  // back over the valley the session opened on, never the last round's road
  if (app.round) maps.go(HOME, HOME_LOOK).catch(() => null);
  maps.show();
  setTimeout(maps.show, 1500);
  app.mode = null;
  app.round = null;
  app.voice.stop();
  const studying = app.state.tutor.focus;
  app.$('.now').textContent = studying ? app.data[studying].name : '';
  pickCountry(false);
  // countries already worked on, weakest first; clicking one teaches it again now
  const rows = progress(app.state.tutor, app.metas)
    .sort((a, b) => weakness(app.state, b.code) - weakness(app.state, a.code) || a.done / a.total - b.done / b.total);
  app.$('.done-list').replaceChildren(...rows.map((row) => {
    const name = app.data[row.code].name;
    const share = row.done / row.total;
    const item = el('button', `country ${share < 0.34 ? 'low' : share < 0.75 ? 'mid' : 'high'}`, el('strong', '', name), el('span', '', `${row.done}/${row.total}`));
    item.title = `Go over ${name} again`;
    item.onclick = () => run(async () => {
      await saveTutor(redo(app.state.tutor, row.code, `Again: ${name}`, app.metas));
      return start('tutor');
    });
    return item;
  }));
  app.$('.more').hidden = !rows.length;
  app.$('.review').hidden = !learntMetas(app.state.tutor, app.metas).length;
  app.$('.drill').hidden = !mixPairs().length;
  screen(rows.length && app.main.classList.contains('showing') ? 'home showing' : 'home');
}

/** Opens or closes the list of every country, to choose what the tutor teaches next. */
function pickCountry(open) {
  const { $ } = app;
  app.main.classList.toggle('picking', open);
  if (!open) return;
  const tutor = app.state.tutor;
  const all = atlas(tutor, app.metas).map((row) => ({ ...row, name: app.data[row.code].name })).sort((a, b) => a.name.localeCompare(b.name));
  const go = (code) => run(async () => {
    const row = all.find((r) => r.code === code);
    // a country learnt to the end is gone over again; any other starts its next lesson
    const chosen = code && row.done === row.total
      ? { ...redo(tutor, code, `Again: ${row.name}`, app.metas), focus: code }
      : choose(tutor, code, app.metas, app.data, { ...app.prefs, weak: app.state.weak });
    await saveTutor(chosen);
    return code ? start('tutor') : home();
  });
  const draw = (query) => {
    const wanted = query.trim().toLowerCase();
    const found = all.filter((row) => row.name.toLowerCase().includes(wanted));
    // by continent, A to Z inside each: a country is found where it is on the map
    const groups = LANDS.map(([cont, title]) => {
      const rows = found.filter((row) => app.data[row.code].cont === cont).map((row) => {
        const item = el('button', `country ${row.code === tutor.focus ? 'current' : ''}`, el('strong', '', row.name));
        item.onclick = () => go(row.code);
        return item;
      });
      return rows.length ? [el('h4', '', title), ...rows] : [];
    }).flat();
    const auto = el('button', `country auto ${tutor.focus ? '' : 'current'}`, el('strong', '', 'Let the app choose'));
    auto.onclick = () => go(null);
    $('.all-list').replaceChildren(...(wanted ? [] : [auto]), ...groups, ...(groups.length || !wanted ? [] : [el('p', 'none', 'No country by that name')]));
  };
  $('.search').value = '';
  $('.search').oninput = () => draw($('.search').value);
  draw('');
  // the list opens on the country in hand, wherever its continent sits
  const current = $('.all-list .country.current:not(.auto)');
  if (current) $('.all-list').scrollTop = Math.max(0, current.offsetTop - $('.all-list').offsetTop - 96);
  $('.search').focus({ preventScroll: true });
}

function start(mode) {
  app.mode = mode;
  return mode === 'tutor' ? tutorStep() : play();
}

const next = () => (app.mode === 'tutor' ? (app.round?.kind === 'teach' ? learnt() : tutorStep()) : play());

// ---------------------------------------------------------------- tutor

async function tutorStep() {
  await saveTutor(plan(app.state.tutor, app.metas, app.data, { ...app.prefs, weak: app.state.weak }));
  const lesson = app.state.tutor.lesson;
  if (!lesson) return home();
  return lesson.phase === 'teach' ? teach(lesson) : test(lesson);
}

async function learnt() {
  await saveTutor(taught(app.state.tutor));
  return tutorStep();
}

async function skip(meta) {
  await saveTutor(dropped(app.state.tutor, meta.key, app.metas));
  return tutorStep();
}

async function teach(lesson) {
  const meta = app.metaBy.get(lesson.keys[lesson.at]);
  loading('Loading the lesson');
  let spot = null;
  for (const seed of shuffled(alive(meta?.seeds ?? []))) {
    if (await open(seed, lookAt(seed, meta.id))) { spot = seed; break; }
    if (!app.on) return;
  }
  if (!spot) return skip(meta ?? { key: lesson.keys[lesson.at] });
  const [, lat, lng] = spot;
  const at = place(meta.code, lat, lng);
  stopTour();
  app.round = { kind: 'teach', meta, spot, at, look: lookAt(spot, meta.id) };
  bar(lesson.title, lesson.keys.map((_, i) => (i <= lesson.at ? 'on' : '')));
  const clue = app.data[meta.code].clues[meta.id];
  const look = lookAt(spot, meta.id);
  const part = partOf(meta.code, lat, lng);
  const here = async (box) => {
    // back from another clue's image: the lesson's own image is loaded again, not just turned to
    if (!(await open(spot, look).catch(() => null))) maps.go(spot, look);
    app.$('.viewing').hidden = true;
    app.map(onMap(meta, spot));
    mark(look.tight ? look : null);
    for (const other of app.$('.cards').querySelectorAll('.on')) other.classList.remove('on');
    box.classList.add('on');
  };
  // which place this is comes first: a clue for several regions is shown in one of them
  head({ eyebrow: at.regionName ? `This is ${at.regionName}, ${at.country}` : at.country, title: clue.t });
  const main = card({ family: clue.f, tag: 'What to look for', text: clue.s, url: clue.u, src: clue.src, show: here });
  main.classList.add('on');
  cards([
    scopeCard(meta, clue, at),
    main,
    meta.regional && elsewhere(meta, at),
    ...versusCards(meta.code, meta.id),
    meta.regional && compare(meta, at.country),
    moreIn(meta, at.region, at.regionName),
  ]);
  app.$('.next').textContent = lesson.at + 1 < lesson.keys.length ? 'Next' : 'Start the test';
  app.map(onMap(meta, spot));
  mark(look.tight ? look : null);
  screen('teach');
}

// ---------------------------------------------------------------- the clue, explained out loud

/** The walkthrough in hand, if one is playing; stopping it is replacing it. */
let tour = null;
/** The voice it speaks in: chosen from the lesson, kept with the settings. */
let speech = { voice: '', volume: 1, rate: 1 };
function stopTour() {
  if (!tour) return;
  tour.still?.();
  tour = null;
  speechSynthesis.cancel();
  sounding?.stop();
  app.$('.caption').hidden = true;
  app.$('.explain').setAttribute('aria-pressed', 'false');
  app.main.classList.remove('big');
}
// The neural voices that come with the app (English only): far more natural than the browser's own.
const NEURAL = [['af_heart', 'Heart'], ['af_bella', 'Bella'], ['af_nicole', 'Nicole'], ['af_sarah', 'Sarah'], ['am_michael', 'Michael'], ['am_fenrir', 'Fenrir'], ['am_puck', 'Puck'], ['bf_emma', 'Emma'], ['bm_george', 'George']]
  .map(([id, label]) => ({ name: `neural:${id}`, label, neural: id, lang: id[0] === 'b' ? 'en-GB' : 'en-US' }));
const neural = (op, body) => ask('voice', { op, ...body });
/** Every voice for a language, the most natural first: the app's neural ones, then the browser's own. */
async function voicesFor(lang) {
  let voices = speechSynthesis.getVoices();
  if (!voices.length) {
    await new Promise((done) => { speechSynthesis.addEventListener('voiceschanged', done, { once: true }); setTimeout(done, 1200); });
    voices = speechSynthesis.getVoices();
  }
  const base = lang.slice(0, 2);
  const rank = (v) => (v.lang === lang ? 4 : 0) + (/natural|neural|online/i.test(v.name) ? 8 : /google/i.test(v.name) ? 3 : 0);
  return [...(base === 'en' ? NEURAL : []), ...voices.filter((v) => v.lang.startsWith(base)).sort((a, b) => rank(b) - rank(a))];
}
/** The chosen voice when it is still there, otherwise the best one for the language. */
const voiceFor = async (lang) => {
  const voices = await voicesFor(lang);
  return voices.find((v) => v.name === speech.voice) ?? voices[0] ?? null;
};
/**
 * Gets the neural voice ready, saying how far the one-time download is. False when this computer
 * cannot run it, so the caller falls back to a browser voice.
 */
async function neuralReady(live = () => true, tell = () => {}) {
  const note = (status) => { document.documentElement.dataset.scVoice = `${status?.state ?? 'none'} ${status?.device ?? ''} ${status?.progress ?? ''} ${status?.error ?? ''}`.trim(); };
  // a status that does not come back is a voice that is not there
  const check = (op) => within(8000, neural(op), { error: 'no answer' });
  let status = await check('warm');
  while (live() && status && (status.state === 'loading' || status.state === 'idle')) {
    note(status);
    tell(status.progress);
    await new Promise((done) => setTimeout(done, 700));
    status = await check('status');
  }
  note(status);
  return status?.state === 'ready';
}
// Lines of the neural voice, asked for ahead of time and played from this page.
const spoken = new Map();
let player = null;
let sounding = null;
function neuralLine(text, voice) {
  const key = `${voice.neural}|${speech.rate}|${text}`;
  if (!spoken.has(key)) {
    const job = neural('make', { text, voice: voice.neural, rate: speech.rate }).then((made) => {
      if (!made?.pcm) throw new Error(made?.error ?? 'no speech');
      const bytes = Uint8Array.from(atob(made.pcm), (c) => c.charCodeAt(0));
      const pcm = new Int16Array(bytes.buffer);
      player ??= new AudioContext();
      const buffer = player.createBuffer(1, pcm.length, made.rate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768;
      return buffer;
    });
    spoken.set(key, job);
    job.catch(() => spoken.delete(key));
    if (spoken.size > 60) spoken.delete(spoken.keys().next().value);
  }
  return spoken.get(key);
}
async function sayNeural(text, voice, began) {
  const buffer = await neuralLine(text, voice);
  await player.resume();
  sounding?.stop();
  const source = player.createBufferSource();
  const gain = player.createGain();
  gain.gain.value = speech.volume;
  source.buffer = buffer;
  source.connect(gain).connect(player.destination);
  return new Promise((done) => {
    const mine = (sounding = { stop() { try { source.stop(); } catch {} } });
    source.onended = () => { if (sounding === mine) sounding = null; done(); };
    began();
    source.start();
  });
}
/** Says one line and resolves when it has been said, or when a silent browser would have finished it. */
function say(text, voice, lang, began = () => {}) {
  if (voice?.neural) return sayNeural(text, voice, began).catch(() => began());
  return new Promise((done) => {
    // the words go on screen when the voice starts on them, not before
    let shown = false;
    const show = () => { if (!shown) { shown = true; began(); } };
    const late = setTimeout(show, 700);
    const line = new SpeechSynthesisUtterance(text);
    Object.assign(line, { voice, lang: voice?.lang ?? lang, rate: speech.rate, pitch: 1, volume: speech.volume });
    const start = Date.now();
    const limit = setTimeout(done, 2500 + text.length * 90);
    // a line that "ends" at once was never spoken: it stays up for as long as reading it takes
    line.onstart = show;
    line.onend = line.onerror = () => { clearTimeout(limit); clearTimeout(late); show(); setTimeout(done, Date.now() - start < 400 ? 600 + text.length * 55 : 0); };
    say.keep = line; // Chrome drops a line that nothing holds on to
    speechSynthesis.speak(line);
  });
}
/**
 * What is said, cut into lines short enough to sit on one row of the screen: sentence by
 * sentence, and a long sentence at its commas, so each cut falls where the voice pauses anyway.
 */
function captionLines(text, most = 62) {
  const out = [];
  for (const sentence of text.split(/(?<=[.!?])\s+/).filter(Boolean)) {
    let line = '';
    for (const part of sentence.split(/(?<=[,;:])\s+/)) {
      if (line && (line + ' ' + part).length > most) { out.push(line); line = part; } else line = line ? `${line} ${part}` : part;
    }
    // no comma to cut at: the nearest space to the middle
    while (line.length > most + 14) {
      const cut = line.lastIndexOf(' ', Math.ceil(line.length / 2) + 6);
      if (cut < 12) break;
      out.push(line.slice(0, cut));
      line = line.slice(cut + 1);
    }
    out.push(line);
  }
  return out;
}
/** What the walkthrough may say: the clue, where it holds, and what the guide sets against it. */
function tourFacts(round) {
  const { meta, at } = round;
  const clues = app.data[meta.code].clues;
  const clue = clues[meta.id];
  const regions = reach(meta).map((r) => r.name);
  const others = app.metas.filter((m) => m.code === meta.code && m.key !== meta.key && m.regional && m.family === meta.family).slice(0, 4)
    .map((m) => `${reach(m).map((r) => r.name).join(', ') || 'elsewhere'}: ${clues[m.id].t}`);
  const alike = clue.dif.slice(0, 2).map(([other, how]) => `${app.data[other]?.name ?? other}: ${how}`);
  return [
    `COUNTRY: ${at.country}`,
    `THE PICTURE IS IN: ${at.regionName || 'unknown region'}`,
    `CLUE (${FAMILY[clue.f] ?? 'clue'}): ${clue.t}`,
    `IS THE CLUE ONE THING TO POINT AT: ${round.look.tight ? 'yes, the view can zoom on it' : 'no, it is about the place in general'}`,
    `WHAT THE GUIDE SAYS: ${clue.s}`,
    `WHERE IT HOLDS: ${!meta.regional ? `all over ${at.country}` : regions.length ? `only in ${regions.join(', ')}` : `only in this part of ${at.country}`}`,
    others.length ? `OTHER REGIONS, SAME KIND OF CLUE:\n${others.join('\n')}` : '',
    alike.length ? `LOOKALIKES:\n${alike.join('\n')}` : '',
  ].filter(Boolean).join('\n');
}
/** Without a coach, the guide's own sentences are read out in the same order. */
function plainTour(round) {
  const { meta, at } = round;
  const clue = app.data[meta.code].clues[meta.id];
  const regions = reach(meta).map((r) => r.name);
  const lines = clue.s.split(/(?<=[.!?])\s+/).filter(Boolean);
  const view = round.look.tight ? 'clue' : 'around';
  return [
    { say: `Look at this. ${clue.t.replace(':', ',')}.`, show: view },
    ...lines.slice(0, 3).map((line) => ({ say: line, show: view })),
    { say: !meta.regional ? `You can find it all over ${at.country}.` : regions.length ? `You only find it in ${regions.join(', ')}.` : `You only find it in this part of ${at.country}.`, show: 'region' },
    at.regionName ? { say: `This picture is in ${at.regionName}.`, show: 'country' } : null,
  ].filter(Boolean);
}
/** The regions a step names as other places, found by name among the country's own. */
function namedRegions(code, names = []) {
  const plain = (name) => name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\b(departamento?|department|province|provincia|region|oblast|state|county|prefecture)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const wanted = new Set(names.map(plain).filter(Boolean));
  return (app.regions[code] ?? []).filter((r) => wanted.has(plain(r.name))).map((r) => r.code);
}
/**
 * Each step shows what is being talked about: the clue in the picture, a slow look around the
 * place, its regions on the map, or the whole country, with any other places it names in red.
 * A step that shows what the last one showed changes nothing, so nothing flickers between lines.
 */
function showStep(round, step) {
  const { meta, spot, look } = round;
  const red = namedRegions(meta.code, step.not);
  // naming other places is a thing for the map, whatever the step asked to show
  const show = red.length && !['region', 'country'].includes(step.show) ? 'region' : step.show === 'clue' && !look.tight ? 'around' : step.show;
  const key = `${show}|${red.join(',')}`;
  if (tour.shown === key) return;
  const onMapBefore = /^(region|country)/.test(tour.shown ?? '');
  tour.shown = key;
  tour.still?.();
  tour.still = null;
  if (show === 'region' || show === 'country') {
    mark(null);
    app.main.classList.add('big');
    const whole = onMap(meta, spot);
    // already open: the map glides to the new frame instead of jumping
    app.map({ ...whole, box: show === 'country' || !meta.regional ? whole.box : null, other: areaOf(meta.code, red), glide: onMapBefore ? 700 : 0 });
    return;
  }
  app.main.classList.remove('big');
  app.$('.viewing').hidden = true;
  const mine = tour;
  const live = () => tour === mine && mine.shown === key;
  mark(null);
  // the view is turned and zoomed by hand, as a player would: loading the place again would blink
  if (show === 'around') {
    maps.zoomTo(78, live).then(() => { if (live()) mine.still = maps.sweep(); });
  } else {
    faceClue(spot, look, Math.min(look.fov, 50), live).then(() => { if (live()) mark(look.tight ? look : null); });
  }
}
/** Brings the view back onto the clue without a reload; only when that fails is the place loaded again. */
async function faceClue(spot, look, fov, live = () => true) {
  if (await maps.turnTo(look.heading, live)) return maps.zoomTo(fov, live);
  if (live()) await maps.go(spot, { ...look, fov });
}
/** The first words, said at once while the coach writes the rest: which lesson this is. */
function introLines(round, lang) {
  const { at } = round;
  return lang.startsWith('pt')
    ? [`Esta é uma aula sobre ${at.country}${at.regionName ? `, na região de ${at.regionName}` : ''}.`]
    : [`This is a ${at.country} lesson${at.regionName ? `, in ${at.regionName}` : ''}.`];
}
/** Plays the walkthrough of the lesson on screen; pressed again, it stops. Nothing here starts by itself. */
async function explainAloud() {
  const round = app.round;
  if (tour) return stopTour();
  if (round?.kind !== 'teach') return;
  const mine = (tour = { shown: null, still: null });
  app.$('.explain').setAttribute('aria-pressed', 'true');
  const caption = app.$('.caption');
  const line = caption.querySelector('p');
  const loaded = await ask('load');
  speech = loaded.speech ?? speech;
  // the coach starts writing at once; the intro is said meanwhile, so nothing waits in silence
  const writing = ask('narrate', { facts: tourFacts(round), lang: loaded.lang }).catch(() => null);
  let voice = await voiceFor(loaded.lang);
  if (voice?.neural) {
    // the first time ever, the voice itself has to be downloaded: say so instead of sitting silent
    const ok = await neuralReady(() => tour === mine, (done) => { line.textContent = `Getting the voice ready, ${done}%`; caption.hidden = false; });
    if (tour !== mine) return;
    if (!ok) voice = (await voicesFor(loaded.lang)).find((v) => !v.neural) ?? null;
    else caption.hidden = true;
  }
  const ahead = (texts) => { if (voice?.neural) for (const text of texts) neuralLine(text, voice).catch(() => {}); };
  ahead(introLines(round, loaded.lang));
  const speak = async (texts) => {
    for (const text of texts) {
      await say(text, voice, loaded.lang, () => { if (tour !== mine) return; line.textContent = text; caption.hidden = false; });
      if (tour !== mine) return false;
    }
    return true;
  };
  if (!(await speak(introLines(round, loaded.lang)))) return;
  const answer = await writing;
  if (tour !== mine) return;
  const written = answer?.reply?.steps?.filter((step) => step?.say);
  const steps = written?.length ? written : plainTour(round);
  ahead(steps.flatMap((step) => captionLines(step.say)));
  for (const step of steps) {
    showStep(round, step);
    if (!(await speak(captionLines(step.say)))) return;
    await new Promise((done) => setTimeout(done, 300));
    if (tour !== mine) return;
  }
  // back to the lesson as it was, to read at leisure
  stopTour();
  await faceClue(round.spot, round.look, round.look.fov);
  mark(round.look.tight ? round.look : null);
  app.map(onMap(round.meta, round.spot));
}
/** The voice panel on the speaker: every voice for the language, with volume and speed. A pick is heard at once. */
async function voicePanel(open) {
  const $ = app.$;
  $('.speak').classList.toggle('open', open);
  $('.voice-open').setAttribute('aria-expanded', open);
  $('.voices').hidden = !open;
  if (!open) return;
  const loaded = await ask('load');
  speech = loaded.speech ?? speech;
  const keep = () => ask('speech', { speech });
  let voices = [];
  const hear = async (voice) => {
    speechSynthesis.cancel();
    sounding?.stop();
    const now = $('.voice-now b');
    const name = now.textContent;
    if (voice?.neural && !(await neuralReady(() => !$('.voices').hidden, (done) => { now.textContent = `Downloading ${done}%`; }))) { now.textContent = name; return; }
    now.textContent = name;
    say(loaded.lang.startsWith('pt') ? 'É assim que eu falo.' : 'This is how I sound.', voice, loaded.lang); };
  for (const [name, input] of [['volume', $('.volume')], ['rate', $('.rate')]]) {
    input.value = speech[name];
    input.onchange = () => {
      speech = { ...speech, [name]: Number(input.value) };
      keep();
      hear(voices.find((v) => v.name === speech.voice) ?? voices[0]);
    };
  }
  voices = await voicesFor(loaded.lang);
  const chosen = voices.find((v) => v.name === speech.voice) ?? voices[0];
  const short = (voice) => voice.label ?? voice.name.replace(/^Microsoft |^Google /, '').replace(/ - .*$/, '');
  const list = $('.voice-list');
  const now = $('.voice-now');
  const fold = (shut) => { list.hidden = shut; now.setAttribute('aria-expanded', !shut); };
  fold(true);
  now.querySelector('b').textContent = chosen ? short(chosen) : 'None';
  now.onclick = () => fold(!list.hidden);
  list.replaceChildren(...(voices.length ? voices.map((voice) => {
    const item = el('button');
    item.append(el('span', '', short(voice)));
    item.title = voice.name;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', voice === chosen);
    item.onclick = () => {
      speech = { ...speech, voice: voice.name };
      for (const other of list.children) other.setAttribute('aria-selected', other === item);
      now.querySelector('b').textContent = short(voice);
      fold(true);
      keep();
      hear(voice);
    };
    return item;
  }) : [el('p', '', 'This browser has no voice for this language')]));
}

/**
 * An image of this meta that has not been shown: another verified spot, or a point further down
 * the road from the last one. Only when the road ends is the first spot shown again, turned.
 */
async function variation(meta) {
  const seeds = alive(meta.seeds);
  for (const spot of shuffled(seeds.filter((s) => !app.state.used.includes(s[0]))))
    if (await open(spot, { heading: anyHeading(), pitch: 0, fov: 90 })) return { spot, look: lookAt(spot, meta.id) };
  if (!seeds.length) return null;
  const [pano, lat, lng, heading] = app.state.tutor.vars[meta.key]?.at(-1) ?? seeds[0];
  const along = typeof heading === 'number' ? heading : undefined;
  if (app.prefs.walk !== false && (await open([pano, lat, lng], { heading: along ?? anyHeading(), pitch: 0, fov: 90 }))) {
    const end = await maps.walk(2 + Math.floor(Math.random() * 2), along);
    if (end && !app.state.used.includes(end.pano)) {
      app.$('.credit').textContent = [end.credit.date, end.credit.owner].filter(Boolean).join(' · ');
      await save({ ...app.state, used: [...app.state.used, end.pano].slice(-4000), tutor: found(app.state.tutor, meta.key, [end.pano, end.lat, end.lng, end.heading]) });
      return { spot: [end.pano, end.lat, end.lng] };
    }
  }
  const spot = seeds[Math.floor(Math.random() * seeds.length)];
  return (await open(spot, { heading: anyHeading(), pitch: 0, fov: 90 })) ? { spot, look: lookAt(spot, meta.id) } : null;
}

async function test(lesson) {
  const meta = app.metaBy.get(lesson.queue[0]);
  loading('Finding a new angle');
  const shown = meta && (await variation(meta));
  if (!app.on) return;
  if (!shown) return skip(meta ?? { key: lesson.queue[0] });
  app.round = { kind: 'test', meta, spot: shown.spot, look: shown.look, pin: null };
  const done = lesson.keys.length - new Set(lesson.queue).size;
  bar(lesson.title, lesson.keys.map((_, i) => (i < done ? 'ok' : '')));
  ready(lesson.kind === 'inside' ? boxOf(meta.code) : null);
  screen('play');
}

async function finishTest(round) {
  const { meta, spot, pin } = round;
  const truth = place(meta.code, spot[1], spot[2]);
  const away = distanceKm(pin.latLng, [spot[1], spot[2]]);
  const guessRegion = regionAt(app.regions, pin.country.code, ...toMap(pin.latLng));
  const correct = judge(judged(meta), truth, { code: pin.country.code, region: guessRegion?.code ?? '', km: away });
  const wrongCountry = pin.country.code !== meta.code;
  await save({ ...strain(app.state, meta.code, correct ? 'right' : wrongCountry ? 'country' : 'region'), tutor: answered(app.state.tutor, meta.key, correct) });
  head({
    eyebrow: correct ? 'Right region' : wrongCountry ? 'Wrong country' : 'Right country, wrong region',
    title: [truth.country, truth.regionName].filter(Boolean).join(' · '),
    guessed: correct ? '' : `You said ${wrongCountry ? pin.country.name : guessRegion?.name ?? 'another region'}`,
    where: placeLine(truth).replace(`${truth.regionName} · `, ''),
  });
  cards([
    scopeCard(meta, app.data[meta.code].clues[meta.id], truth),
    clueCard(meta.code, meta.id, round.look),
    ...versusCards(meta.code, meta.id, wrongCountry ? pin.country.code : null),
    !correct && card({ kind: 'note', tag: 'Again soon', text: 'It comes back at the end, on a new image.' }),
  ]);
  app.$('.next').textContent = 'Next';
  app.map({ type: 'reveal', guess: pin.latLng, latLng: [spot[1], spot[2]], area: areaOf(meta.code, [...new Set([...reach(meta).map((r) => r.code), truth.region].filter(Boolean))]) });
  screen(`done ${correct ? 'right' : wrongCountry ? 'wrong' : 'close'}`);
}

// ---------------------------------------------------------------- free play

/**
 * Four free rounds in ten are not random: they show a meta the tutor has taught, on one of its
 * verified spots. The shaky and the due ones come first, and weak countries more often.
 */
/**
 * What a review remembers, for this sitting only and never saved: how many rounds have been
 * played, and the round each clue may come back on.
 */
const sitting = { played: 0, back: new Map() };
/** A clue just reviewed rests: longest when it was answered right and fast, shortest when missed. */
function rest(key, right, seconds) {
  sitting.back.set(key, sitting.played + (right ? (seconds < 20 ? 14 : 9) : 5));
}
function recallRound(always = false) {
  if (!always && Math.random() >= 0.4) return null;
  const now = Date.now();
  const drawn = (skip) => learntMetas(app.state.tutor, app.metas)
    .map((row) => ({ ...row, spots: alive(row.meta.seeds).filter((s) => s[0] !== skip) }))
    .filter((row) => row.spots.length);
  // a new place each time; only a review with a single place left to show repeats it
  const fresh = drawn(app.round?.spot?.[0]);
  const rows = fresh.length || !always ? fresh : drawn(null);
  if (!rows.length) return null;
  let chosen;
  if (always) {
    // a review is drawn at random from the clues that have rested long enough; when every clue
    // is still resting (few are learnt yet), the one that has waited longest comes back
    const rested = rows.filter((row) => (sitting.back.get(row.meta.key) ?? 0) <= sitting.played);
    chosen = rested.length
      ? rested[Math.floor(Math.random() * rested.length)]
      : [...rows].sort((a, b) => sitting.back.get(a.meta.key) - sitting.back.get(b.meta.key))[0];
  } else {
    // not the same country twice in a row
    const pool = rows.filter((row) => row.meta.code !== app.state.last);
    if (!pool.length) return null;
    const weight = (row) => (row.due <= now ? 3 : 1) * (1 + weakness(app.state, row.meta.code)) / (1 + row.box);
    let roll = Math.random() * pool.reduce((sum, row) => sum + weight(row), 0);
    chosen = pool.find((row) => (roll -= weight(row)) < 0) ?? pool.at(-1);
  }
  const { meta, spots } = chosen;
  const unused = spots.filter((s) => !app.state.used.includes(s[0]));
  const from = unused.length ? unused : spots;
  return { code: meta.code, meta, spot: from[Math.floor(Math.random() * from.length)] };
}

async function play() {
  const talking = app.round?.talking;
  loading('Finding a spot');
  // a review only ever shows what the tutor has taught
  const review = app.mode === 'review';
  for (let tries = 0; ; tries++) {
    const round = app.mode === 'drill' ? drillRound() : review ? recallRound(true) : recallRound() ?? pick(app.state, app.data);
    if (!round || (app.mode !== 'free' && tries > 8)) return home();
    const [, , , [[, clueHeading]]] = round.spot;
    // start facing away from the clue, so it has to be found
    const credit = await open(round.spot, { heading: Math.round(clueHeading + 90 + Math.random() * 180) % 360, pitch: 0, fov: 90 });
    if (!app.on) return;
    if (!credit) continue;
    app.round = { kind: 'free', code: round.code, spot: round.spot, meta: round.meta, drill: round.drill, date: credit.date, pin: null, began: performance.now() };
    if (review) sitting.played += 1;
    break;
  }
  if (app.round.drill) drillBar();
  else bar(review ? 'Review' : 'Free play');
  ready(null);
  screen('play free');
  if (talking) app.voice.start();
}

/** Metas that hold in the region of the spot. */
/**
 * What the guides teach about the area of a spot: clues that name its region, then regional clues
 * whose own verified spot is in the same region or within 150 km, nearest first.
 */
function regionFacts(code, region, skip, at) {
  const clues = app.data[code].clues;
  const usable = (id) => clues[id] && !clues[id].g && clues[id].s && !skip.has(id);
  const named = region ? Object.keys(clues).filter((id) => usable(id) && clues[id].rc.includes(region)) : [];
  const near = new Map();
  for (const spot of app.data[code].spots) {
    const away = distanceKm(at, [spot[1], spot[2]]);
    if (away > 150 && !(region && spot[4] === region)) continue;
    for (const [id] of spot[3]) if (usable(id) && clues[id].st >= 1 && clues[id].src !== 'GeoHints' && away < (near.get(id) ?? Infinity)) near.set(id, away);
  }
  const ids = [...new Set([...named, ...[...near].sort((a, b) => a[1] - b[1]).map(([id]) => id)])];
  return ids.map((id) => ({ id, family: clues[id].f, title: clues[id].t, text: clues[id].s, url: clues[id].u, src: clues[id].src }));
}

/** What the guides of country `from` say about country `about`: each line is a fact about `about`. */
const apartFrom = (from, about) =>
  [...new Set(Object.values(app.data[from]?.clues ?? {}).flatMap((c) => c.dif.filter(([other]) => other === about).map(([, how]) => how)))]
    // a line that only compares ("Less common in…") says nothing once it stands alone
    .filter((how) => !/^(less|more|rarer|also|same|not)\b/i.test(how));

// ---------------------------------------------------------------- mix-up drill

/** The drill's place in this sitting: the pair in hand, rights in a row, and where its facts have got to. */
const drill = { pair: null, streak: 0, shown: 0, last: [] };
const DRILL_STREAK = 5;
/** Pairs of countries taken for each other in play, the most confused first. */
function mixPairs() {
  const sum = new Map();
  for (const [key, times] of Object.entries(app.state.mix ?? {})) {
    const pair = key.split('>');
    if (pair.every((code) => alive(app.data[code]?.spots ?? []).some((spot) => spot[3]?.length))) {
      const id = [...pair].sort().join('|');
      sum.set(id, (sum.get(id) ?? 0) + times);
    }
  }
  return [...sum].sort((a, b) => b[1] - a[1]).map(([id]) => id.split('|'));
}
/** One of the two countries, never the same one three times running, on a place not just shown. */
function drillRound() {
  drill.pair ??= mixPairs()[0] ?? null;
  if (!drill.pair) return null;
  const [a, b] = drill.pair;
  let code = Math.random() < 0.5 ? a : b;
  if (drill.last.length === 2 && drill.last.every((last) => last === code)) code = code === a ? b : a;
  const spots = alive(app.data[code].spots).filter((spot) => spot[3]?.length && spot[0] !== app.round?.spot?.[0]);
  if (!spots.length) return null;
  const unused = spots.filter((spot) => !app.state.used.includes(spot[0]));
  const from = unused.length ? unused : spots;
  drill.last = [...drill.last, code].slice(-2);
  return { code, spot: from[Math.floor(Math.random() * from.length)], drill: { other: code === a ? b : a } };
}
const drillBar = () => bar(drill.pair.map((code) => app.data[code].name).join(' or '), Array.from({ length: DRILL_STREAK }, (_, i) => (i < drill.streak ? 'ok' : '')));
/** Three facts a round, moving on each time, so the pair is taught a little further with every guess. */
function turnOf(lines, n = 3) {
  if (lines.length <= n) return lines;
  return Array.from({ length: n }, (_, i) => lines[(drill.shown + i) % lines.length]);
}
/**
 * Right or wrong, the answer is always explained from both sides: what makes it this country,
 * and what the other one of the pair would have shown instead.
 */
async function finishDrill(round) {
  const { data } = app;
  app.voice.stop();
  const truthAt = [round.spot[1], round.spot[2]];
  const other = round.drill.other;
  const right = [round.code, countryAt(app.shapes, ...toMap(truthAt)).code].includes(round.pin.country.code);
  const truth = place(round.code, ...truthAt);
  drill.streak = right ? drill.streak + 1 : 0;
  head({
    eyebrow: right ? 'Right country' : 'Wrong country',
    title: [truth.country, truth.regionName].filter(Boolean).join(' · '),
    guessed: right ? '' : `You said ${round.pin.country.name}`,
    where: placeLine(truth).replace(`${truth.regionName} · `, ''),
  });
  app.map({ type: 'reveal', guess: round.pin.latLng, latLng: truthAt, area: areaOf(round.code, [truth.region]) });
  // the guides' own words on telling the two apart; without any, each country's general clues
  const general = (code) => Object.values(data[code].clues).filter((c) => !c.g && c.st === 0 && c.t).map((c) => c.t);
  const why = apartFrom(other, round.code);
  const whyNot = apartFrom(round.code, other);
  const here = lessons(app.state, data, { code: round.code, guess: other, spot: round.spot }).here;
  const done = drill.streak >= DRILL_STREAK;
  cards([
    card({ kind: 'versus', tag: `Why ${truth.country}`, lines: turnOf(why.length ? why : general(round.code)).map((text) => ({ kind: 'here', text })) }),
    card({ kind: 'versus', tag: `Why not ${data[other].name}`, lines: turnOf(whyNot.length ? whyNot : general(other).map((text) => `${data[other].name}: ${text}`)).map((text) => ({ kind: 'not', text })) }),
    ...here.slice(0, 1).map((l) => card({ family: l.family, tag: 'In this view', title: l.title, text: l.text, url: l.url, src: l.src ?? 'Plonk It', look: l.look })),
    done && card({ kind: 'note keep', tag: 'Told apart', text: `${DRILL_STREAK} in a row. This pair leaves your mix-ups.` }),
  ]);
  drill.shown += 3;
  drillBar();
  app.$('.next').textContent = 'Next round';
  screen(`done ${right ? 'right' : 'wrong'}`);
  // a miss in the drill counts for this pair, whatever third country the pin fell on
  let state = record(strain(app.state, round.code, right ? 'right' : 'country'), { code: round.code, guess: right ? round.code : other, pano: round.spot[0] });
  if (done) {
    // told apart: the pair is no longer a mix-up, and the next most confused pair takes its place
    const [a, b] = drill.pair;
    state = { ...state, mix: Object.fromEntries(Object.entries(state.mix).filter(([key]) => key !== `${a}>${b}` && key !== `${b}>${a}`)) };
    Object.assign(drill, { pair: null, streak: 0, shown: 0, last: [] });
  }
  await save(state);
}

async function finishFree(round) {
  if (round.drill) return finishDrill(round);
  const { $, data } = app;
  round.talking = app.voice.active();
  app.voice.stop();
  const truthAt = [round.spot[1], round.spot[2]];
  // spots right on a border, or in a territory filed under another country, count for both
  const rightCountry = [round.code, countryAt(app.shapes, ...toMap(truthAt)).code].includes(round.pin.country.code);
  const guess = rightCountry ? round.code : round.pin.country.code;
  const away = distanceKm(round.pin.latLng, truthAt);
  const truth = place(round.code, ...truthAt);
  const guessRegion = regionAt(app.regions, round.pin.country.code, ...toMap(round.pin.latLng));
  // the pin has to be inside the region: near it is still a miss
  const rightRegion = rightCountry && (!truth.region || guessRegion?.code === truth.region);
  const miss = rightRegion ? 'right' : rightCountry ? 'region' : 'country';
  // a meta the tutor taught, missed here: back to the start of its reviews, and taught again below
  const meta = round.meta;
  const slip = meta && !judge(judged(meta), truth, { code: round.pin.country.code, region: guessRegion?.code ?? '', km: away });
  if (app.mode === 'review' && meta) rest(meta.key, !slip, (performance.now() - round.began) / 1000);
  const taught = lessons(app.state, data, { code: round.code, guess, spot: round.spot });
  const inRegion = regionFacts(round.code, truth.region, new Set(taught.here.map((l) => l.id)), truthAt).slice(0, 4);
  const said = $('textarea').value.trim();

  head({
    eyebrow: rightRegion ? 'Right region' : rightCountry ? 'Right country, wrong region' : 'Wrong country',
    title: [truth.country, truth.regionName].filter(Boolean).join(' · '),
    guessed: rightRegion ? '' : `You said ${rightCountry ? guessRegion?.name ?? 'another region' : round.pin.country.name}`,
    where: placeLine(truth).replace(`${truth.regionName} · `, ''),
  });
  cards([]);
  app.map({ type: 'reveal', guess: round.pin.latLng, latLng: truthAt, area: areaOf(round.code, [truth.region]) });
  screen(`done ${rightRegion ? 'right' : rightCountry ? 'close' : 'wrong'}`);
  app.$('.next').textContent = 'Next round';

  const base = { code: round.code, guess, pano: round.spot[0] };
  // without an answer from the coach, a wrong guess counts the clue in view as missed
  const main = taught.here[0] ?? taught.about[0];
  let tutor = app.state.tutor;
  if (slip) tutor = slipped(tutor, meta.key);
  if (miss === 'country') tutor = recall(tutor, round.code);
  const before = { ...strain(app.state, round.code, miss), tutor };
  await save(record(before, { ...base, missed: !rightCountry && main ? [main] : [] }));
  const fact = (l, lines, look) => card({ family: l.family, tag: FAMILY[l.family] ?? 'Clue', title: l.title, text: l.text, lines, url: l.url, src: l.src ?? 'Plonk It', look });
  const regionCards = (list) => list.map((l) => card({ family: l.family, tag: truth.regionName ? `Also around ${truth.regionName}` : 'Also near here', title: l.title, text: l.text, url: l.url, src: l.src }));
  // three boxes at most, so the panel never needs scrolling
  const guessName = round.pin.country.name;
  // told apart: what the guides say separates the two countries, from either side
  const apart = rightCountry ? [] : [
    ...apartFrom(guess, round.code).map((text) => ({ kind: 'here', text })),
    ...apartFrom(round.code, guess).map((text) => ({ kind: 'not', text })),
  ].slice(0, 3);
  const first = [
    slip && card({ family: meta.family, tag: 'You learnt this one', title: data[meta.code].clues[meta.id].t, text: data[meta.code].clues[meta.id].s, look: lookAt(round.spot, meta.id) }),
    slip && card({ kind: 'note', tag: 'Back in your reviews', text: 'It returns in the tutor sooner, on a new image.' }),
    apart.length && card({ kind: 'versus', tag: `${truth.country} or ${guessName}`, lines: apart }),
  ].filter(Boolean);
  const offline = (problem) => {
    const facts = [
      ...regionCards(inRegion.slice(0, 2)),
      ...[...taught.here.slice(0, 1), ...taught.about].slice(0, 2).map((l) => fact(l, null, l.look)),
      taught.contrast[0] && card({ kind: 'versus', tag: `${round.pin.country.name} would have`, lines: [{ kind: 'not', text: taught.contrast[0].text }] }),
    ].filter(Boolean).slice(0, Math.max(1, 3 - first.length));
    cards([
      ...first,
      problem && card({ kind: 'note', tag: 'Coach', text: problem }),
      ...facts,
      !facts.length && card({ kind: 'note', tag: truth.regionName || truth.country, text: 'The guides have no clue for this area yet.' }),
    ]);
  };

    // with a coach, only what is certain shows while it reads the round: nothing appears and then changes
  const { hasKey } = await ask('load');
  if (app.round !== round) return;
  if (!hasKey) return offline();
  cards([...first, el('div', 'wait', el('i', ''), el('i', ''), el('i', ''))]);
  const answer = await within(30_000, ask('coach', {
    lessons: taught, region: inRegion,
    round: { truth: [truth.country, truth.regionName].filter(Boolean).join(', '), guess: [round.pin.country.name, guessRegion?.name].filter(Boolean).join(', '), km: away, said, date: round.date },
  }).catch((error) => ({ error: String(error.message ?? error) })), { error: 'The coach took too long' });
  if (app.round !== round) return;
  const byId = new Map([...taught.here, ...taught.about, ...inRegion].map((l) => [l.id, l]));
  const missed = (answer.reply?.missed ?? []).filter((m) => byId.has(m.id)).slice(0, 3);
  if (!answer.reply || (!missed.length && !answer.reply.thinking)) return offline(answer.error ?? 'The coach did not answer');
  await save(record(before, {
    ...base,
    missed: missed.map((m) => byId.get(m.id)),
    seen: (answer.reply.noticed ?? []).filter((id) => byId.has(id)).map((id) => byId.get(id)),
  }));
  cards([
    said && answer.reply.thinking && card({ kind: 'note', tag: 'Your thinking', text: answer.reply.thinking }),
    ...first,
    ...missed.map((m) => fact(byId.get(m.id), [
      (m.here ?? m.why) && { kind: 'here', text: m.here ?? m.why },
      m.not && { kind: 'not', text: m.not },
    ].filter(Boolean), byId.get(m.id).look)),
    answer.reply.remember && card({ kind: 'note keep', tag: 'Remember', text: answer.reply.remember }),
    // what the guides say about this region stays, whatever the coach chose to talk about
    ...regionCards(inRegion.filter((l) => !missed.some((m) => m.id === l.id)).slice(0, 2)),
  ]);
}

async function finish() {
  const round = app.round;
  if (!round?.pin || round.over) return;
  round.over = true;
  return round.kind === 'test' ? finishTest(round) : finishFree(round);
}

// ---------------------------------------------------------------- ask about the view

/** The crop of the Street View under a box on screen, read back by the script inside Maps' page. */
function snapshot(rect) {
  return new Promise((done) => {
    addEventListener('sc-snapped', () => done(document.documentElement.dataset.scSnap ?? ''), { once: true });
    document.documentElement.dataset.scSnapRect = rect.join(',');
    dispatchEvent(new Event('sc-snap'));
  });
}

/** Drag a box over the view; the coach then says what is inside it and whether it is a clue. */
function frame(layer) {
  const box = layer.querySelector('i');
  let from = null;
  const rectOf = (e) => [Math.min(from[0], e.clientX), Math.min(from[1], e.clientY), Math.abs(e.clientX - from[0]), Math.abs(e.clientY - from[1])];
  const stop = () => { from = null; box.style.display = 'none'; app.main.classList.remove('asking'); };
  layer.onpointerdown = (e) => { from = [e.clientX, e.clientY]; layer.setPointerCapture(e.pointerId); };
  layer.onpointermove = (e) => {
    if (!from) return;
    const [x, y, w, h] = rectOf(e);
    Object.assign(box.style, { display: 'block', left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  };
  layer.onpointerup = (e) => {
    if (!from) return;
    const rect = rectOf(e);
    stop();
    if (rect[2] > 16 && rect[3] > 16) run(() => explain(rect));
  };
  layer.onpointercancel = stop;
}

async function explain(rect) {
  const { $ } = app;
  const image = await snapshot(rect);
  const ask$ = $('.ask');
  const set = (what, why, use = '') => {
    ask$.querySelector('strong').textContent = what;
    ask$.querySelector('p').textContent = why;
    const tag = ask$.querySelector('.use');
    tag.className = `use ${use}`;
    tag.textContent = ({ strong: 'Strong clue', some: 'Some help', none: 'Not a clue' })[use] ?? '';
  };
  ask$.hidden = false;
  if (!image) return set('Could not read that part', 'Try again with a slightly larger box.');
  ask$.querySelector('img').src = image;
  ask$.classList.add('busy');
  set('', '');
  // where the round is, and what the guides already say there, so the answer can be checked against them
  const round = app.round;
  const code = round?.meta?.code ?? round?.code;
  const known = round && (round.kind === 'teach' || round.over) && code && round.spot;
  const at = known ? place(code, round.spot[1], round.spot[2]) : null;
  const facts = known
    ? Object.values(app.data[code].clues).filter((c) => !c.g && c.s && ['sign', 'language', 'pole', 'bollard', 'plate', 'other', 'architecture'].includes(c.f)).slice(0, 30).map((c) => `${c.t}: ${c.s}`)
    : [];
  const answer = await within(35_000, ask('look', { image, place: at && [at.country, at.regionName, at.city].filter(Boolean).join(', '), facts }), { error: 'The coach took too long' });
  ask$.classList.remove('busy');
  if (!answer?.reply) return set('No answer', answer?.error ?? 'The coach did not answer.');
  set(answer.reply.what, answer.reply.why, answer.reply.use);
}

// ---------------------------------------------------------------- the coach, asked directly

/** The left box, used for an answer without a picture. */
function answerBox(what, why, busy = false) {
  const box = app.$('.ask');
  box.querySelector('img').removeAttribute('src');
  const tag = box.querySelector('.use');
  tag.className = 'use';
  tag.textContent = '';
  box.querySelector('strong').textContent = what;
  box.querySelector('p').textContent = why;
  box.classList.toggle('busy', busy);
  box.hidden = false;
}

/** What is known about the round, without giving a live round away. */
function roundNotes() {
  const round = app.round;
  const code = round?.meta?.code ?? round?.code;
  const known = round && (round.kind === 'teach' || round.over) && code && round.spot;
  if (!known) return { known: false, round: round ? 'A round is being played right now. The player has not guessed yet.' : 'No round is open.', facts: [], looks: new Map() };
  const at = place(code, round.spot[1], round.spot[2]);
  const clues = app.data[code].clues;
  const looks = new Map();
  for (const [id, heading, pitch, fov] of round.spot[3] ?? []) if (clues[id] && !clues[id].g) looks.set(id, { heading, pitch, fov: Math.max(fov, 45), tight: fov <= 45 });
  const facts = [
    ...[...looks.keys()].map((id) => `[${id}] VIEW ${clues[id].t}: ${clues[id].s}`),
    // the clues nearest the one on screen first: same kind, then regional, then the rest
    ...Object.entries(clues).filter(([id, c]) => !looks.has(id) && !c.g && c.s)
      .sort(([, a], [, b]) => (b.f === round.meta?.family) - (a.f === round.meta?.family) || (b.st > 0) - (a.st > 0))
      .slice(0, 40).map(([, c]) => `- ${c.t}: ${c.s}`),
  ];
  const lesson = round.kind === 'teach' ? ' The player is studying a lesson card about it.' : ' The round is over and the answer is shown.';
  return { known: true, round: `${[at.country, at.regionName, at.city].filter(Boolean).join(', ')}.${lesson}`, facts, looks, at };
}

async function explainPoint(node) {
  const text = node.textContent;
  const holder = node.closest('.card, .rows > div');
  const title = holder?.querySelector(':scope > span, :scope > strong')?.textContent || app.$('h1').textContent;
  const notes = roundNotes();
  answerBox('', '', true);
  const answer = await within(35_000, ask('point', { text, clue: `${title}. ${[...node.parentElement.children].map((li) => li.textContent).join('. ')}`, place: notes.known ? notes.round : '' }), { error: 'The coach took too long' });
  if (!answer?.reply) return answerBox('No answer', answer?.error ?? 'The coach did not answer.');
  answerBox(answer.reply.what, answer.reply.why);
}

/** The chat under the top bar: opened with the small arrow, folded with the one at its foot. */
function coachChat($, a) {
  const box = $('.chat');
  const log = $('.log');
  const input = $('.question');
  const messages = [];
  const open = (on) => {
    if (on === !box.hidden && !box.classList.contains('closing')) return;
    app.main.classList.toggle('chatting', on);
    if (on) { box.classList.remove('closing'); box.hidden = false; input.focus(); return; }
    box.classList.add('closing');
    box.addEventListener('animationend', () => { if (box.classList.contains('closing')) { box.hidden = true; box.classList.remove('closing'); } }, { once: true });
  };
  $('.chat-open').onclick = () => open(box.hidden || box.classList.contains('closing'));
  $('.fold').onclick = () => open(false);
  const say = (kind, ...children) => {
    log.querySelector('.empty')?.remove();
    const bubble = el('div', `said ${kind}`, ...children);
    log.append(bubble);
    log.scrollTop = log.scrollHeight;
    return bubble;
  };
  const send = async () => {
    const text = input.value.trim();
    if (!text || $('.send').disabled) return;
    input.value = '';
    input.style.height = '';
    messages.push({ me: true, text });
    say('me', text);
    $('.send').disabled = true;
    const waiting = say('coach wait', el('i'), el('i'), el('i'));
    const notes = roundNotes();
    const round = app.round;
    const answer = await within(40_000, ask('chat', { messages, round: notes.round, facts: notes.facts }), { error: 'The coach took too long' });
    waiting.remove();
    $('.send').disabled = false;
    const reply = answer?.reply?.text ?? answer?.error ?? 'The coach did not answer.';
    if (answer?.reply) messages.push({ me: false, text: reply });
    else messages.pop();
    // a clue the answer is about, when it is in this view, gets a button that turns the view to it
    const turns = (answer?.reply?.look ?? []).filter((id) => notes.looks.has(id)).slice(0, 3).map((id) => {
      const button = el('button', 'turn', app.data[round.meta?.code ?? round.code].clues[id].t.replace(/^[^:]{2,24}: /, ''));
      button.insertAdjacentHTML('afterbegin', EYE);
      button.onclick = () => { if (app.round === round) { const look = notes.looks.get(id); maps.go(round.spot, look); mark(look.tight ? look : null); } };
      return button;
    });
    say('coach', el('span', '', reply), ...turns);
  };
  $('.send').onclick = send;
  input.oninput = () => { input.style.height = ''; input.style.height = `${Math.min(96, input.scrollHeight)}px`; };
  a.sendChat = send;
  // the size is dragged from the corner
  const grip = $('.grip');
  grip.onpointerdown = (e) => {
    const from = { x: e.clientX, y: e.clientY, w: box.offsetWidth, h: box.offsetHeight };
    grip.setPointerCapture(e.pointerId);
    box.classList.add('sizing');
    grip.onpointermove = (move) => {
      box.style.width = `${Math.max(300, Math.min(640, from.w + move.clientX - from.x))}px`;
      box.style.height = `${Math.max(220, Math.min(innerHeight - 260, from.h + move.clientY - from.y))}px`;
    };
    grip.onpointerup = grip.onpointercancel = () => { grip.onpointermove = null; box.classList.remove('sizing'); };
  };
}

// ---------------------------------------------------------------- keys

function shortcut(code) {
  const at = app.main.className.split(' ')[0];
  if (code === 'Escape' && app.main.classList.contains('asking')) return app.main.classList.remove('asking');
  if (code === 'Escape' && !app.$('.ask').hidden) { app.$('.ask').hidden = true; return; }
  if (code === 'Escape' && app.main.classList.contains('big')) return app.main.classList.remove('big');
  if (code === 'Escape') return at === 'home' ? leave() : home();
  if (at === 'home') return code === 'Digit1' ? run(() => start('tutor')) : code === 'Digit2' ? run(() => start('free')) : null;
  if (code === 'Space') return run(at === 'play' ? finish : next);
  if (code === 'KeyM' && app.main.className === 'play free') app.$('.mic').click();
}

addEventListener('keydown', (e) => {
  if (!app?.on) return;
  // Maps moves with the arrow keys; keep every key away from it
  e.stopImmediatePropagation();
  const target = e.composedPath()[0];
  if (target.classList?.contains('question')) {
    if (e.key === 'Escape') target.blur();
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); app.sendChat(); }
    return;
  }
  if (target.classList?.contains('search')) {
    if (e.key === 'Escape') pickCountry(false);
    return;
  }
  if (target.tagName === 'TEXTAREA') {
    if (e.key === 'Escape') target.blur();
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); target.blur(); }
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || app.main.className === 'loading') return;
  if (e.code === 'Space') e.preventDefault();
  shortcut(e.code);
}, true);

const toggle = () => (app?.on ? leave() : ask('restart', {}));
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.type !== 'toggle') return;
  toggle();
  reply(true);
});
if (maps.isSession()) {
  ask('resume').then(async (resume) => {
    // the extension is restarting on a newer build: load this same tab again, on the new one
    if (resume?.update) return setTimeout(() => { location.replace(ENTRY); setTimeout(() => location.reload(), 500); }, 1500);
    await maps.streetViewReady();
    enter(resume);
  });
}
