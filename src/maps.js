// Everything that depends on how Google Maps' own page is built lives here.
const root = document.documentElement;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GOOGLE = /©\s*\d{4}\s*Google/;

const needle = () => document.querySelector('[role="slider"][jsaction*="compass.needle"]');
let canvas = null;

function markCanvas() {
  const biggest = [...document.querySelectorAll('body canvas')]
    .filter((c) => c.clientWidth)
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  if (biggest === canvas) return;
  canvas?.removeAttribute('data-sc-view');
  biggest?.setAttribute('data-sc-view', '');
  canvas = biggest ?? null;
}

/** Lets the Street View canvas show through, for the home screen as well as a round. */
export const show = () => markCanvas();

export const isSession = () => 'scSession' in root.dataset;

// Maps rewrites the rest of the address after loading; this flag is what marks a panorama
const inStreetView = () => /!1e1!/.test(root.dataset.scUrl || location.href);

export async function streetViewReady() {
  for (let i = 0; i < 150 && !(needle() && root.querySelector('canvas')); i++) await sleep(100);
}

export function start() {
  root.dataset.scUrl = location.href;
  root.dataset.sc = 'on';
  document.title = 'Street Coach';
  history.replaceState(history.state, '', '/maps');
}

/** A fresh load brings back everything that was hidden or not drawn. */
export const stop = () => location.assign('https://www.google.com/maps');

/** The road or place name Google gives this panorama, e.g. "Tompe - Pantoloan". */
export const roadName = () => (root.dataset.scTitle ?? '').replace(/ - Google Maps$/, '').replace(/^Google Maps$/, '');

/** Degrees clockwise from north, read off Google's hidden compass needle. */
export function heading() {
  const turned = Number(needle()?.getAttribute('aria-valuenow'));
  return Number.isFinite(turned) ? (360 - turned) % 360 : null;
}

/** "Aug 2022" and "© 2026 Google", from the line Google prints under the photo. */
function credit() {
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let owner = '';
  let date = '';
  while (walk.nextNode()) {
    const text = walk.currentNode.data.trim();
    if (text.length > 80) continue;
    owner ||= text.match(GOOGLE)?.[0] ?? '';
    date ||= text.match(/^[^:]{3,30}:\s*(\D{3,12}\s?\d{4})$/)?.[1] ?? '';
  }
  return owner && { owner, date };
}

const metresApart = (a, b) =>
  111_000 * Math.hypot(a[0] - b[0], (a[1] - b[1]) * Math.cos((b[0] * Math.PI) / 180));

/**
 * Moves Street View without reloading. Resolves to the credit line once this exact panorama is
 * on screen and Google owns it, or null when Google has removed it or the photo is a user's.
 */
export async function go([pano, lat, lng], look) {
  const heading = ((Math.round(look.heading) % 360) + 360) % 360;
  const fov = Math.min(90, Math.max(15, Math.round(look.fov)));
  const url = `/maps/@${lat},${lng},3a,${fov}y,${heading}h,${90 + Math.round(look.pitch)}t` +
    `/data=!3m6!1e1!3m4!1s${pano}!2e0!7i16384!8i8192`;
  root.dataset.scUrl = '';
  history.replaceState(null, '', url);
  dispatchEvent(new PopStateEvent('popstate', { state: null }));
  history.replaceState(null, '', '/maps');
  root.dataset.scTitle = '';
  const started = performance.now();
  while (performance.now() - started < 6000) {
    await sleep(80);
    const shown = decodeURIComponent(root.dataset.scUrl);
    const at = shown.match(/@(-?[\d.]+),(-?[\d.]+)/);
    const arrived = shown.includes(`!1s${pano}!2e0`) && at && metresApart([+at[1], +at[2]], [lat, lng]) < 300;
    // Maps drops to its bare title when it cannot find the panorama
    if (!arrived && root.dataset.scTitle === 'Google Maps' && performance.now() - started > 1500) return null;
    if (!arrived) continue;
    markCanvas();
    const line = credit();
    if (line && canvas) return line;
  }
  return null;
}

/** Where Street View is now, from the address Maps keeps writing. */
function here() {
  const shown = decodeURIComponent(root.dataset.scUrl ?? '');
  const at = shown.match(/@(-?[\d.]+),(-?[\d.]+)/);
  const id = shown.match(/!1s([^!]+)!2e(\d+)/);
  return at && id ? { lat: +at[1], lng: +at[2], pano: id[1], official: id[2] === '0' } : null;
}

/** Clicks the road ahead, as a player would to move, and waits for the next panorama. */
async function hop() {
  const from = here();
  if (!from || !canvas) return null;
  const box = canvas.getBoundingClientRect();
  const point = { clientX: box.left + box.width / 2, clientY: box.top + box.height * 0.56 };
  for (const type of ['mousemove', 'mousedown', 'mouseup', 'click'])
    canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1, buttons: type === 'mousedown' ? 1 : 0, ...point }));
  for (let waited = 0; waited < 2600; waited += 80) {
    await sleep(80);
    const now = here();
    if (now && now.pano !== from.pano) return now;
  }
  return null;
}

const bearing = (a, b) =>
  (Math.atan2((b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * 180) / Math.PI;

/**
 * From the panorama on screen, moves `hops` steps down the road to one a little further on:
 * a new image of the same place. Resolves to it, or null when the road gives nowhere to go.
 */
export async function walk(hops, heading) {
  const start = here();
  let last = null;
  let along = heading;
  if (along === undefined) {
    last = await hop();
    if (!last) return null;
    along = Math.round((bearing(start, last) + 360) % 360);
    if (!(await go([last.pano, last.lat, last.lng], { heading: along, pitch: 0, fov: 90 }))) return null;
  }
  for (let i = last ? 1 : 0; i < hops; i++) {
    const next = await hop();
    if (!next) break;
    last = next;
  }
  if (!last || !last.official || metresApart([last.lat, last.lng], [start.lat, start.lng]) > 1500) return null;
  const line = credit();
  return line ? { ...last, heading: along, credit: line } : null;
}

// Scrolling out at the widest view leaves Street View for the satellite map. So zoom-out goes
// through one step at a time, each after the last has finished, and stops at the widest view.
const WIDEST = 88;
const STEP = 100;
const STEP_MS = 250;
let owed = 0;
let steppedAt = 0;

/** How much of this scroll to pass on; 0 for none. */
function allowed(deltaY) {
  if (deltaY <= 0) {
    owed = 0;
    return deltaY;
  }
  owed = Math.min(STEP, owed + deltaY);
  const canStep = Number(root.dataset.scFov || WIDEST) < WIDEST && performance.now() - steppedAt >= STEP_MS;
  if (owed < STEP || !canStep) return 0;
  owed = 0;
  steppedAt = performance.now();
  return STEP;
}

/** Calls `lost` if Street View is left some other way. */
export function watch(lost) {
  new MutationObserver(() => {
    if (root.dataset.sc === 'on' && root.dataset.scUrl && !inStreetView()) lost();
  }).observe(root, { attributeFilter: ['data-sc-url'] });
}

/** Passes drags and zoom from our shield to Street View. A plain click is dropped: no moving. */
// While the app holds a drag of its own on the view, the player's real mouse must not reach Maps:
// Maps would take every move of it as part of that drag and the picture would jump after the pointer.
// (the page's own script does the stopping, since it is on the page before Maps is; this only raises the flag)
const holding = (on) => { if (on) root.dataset.scHeld = '1'; else delete root.dataset.scHeld; };

/** A drag of the app's own along the middle of the view: `by(pixels)` moves it, `end()` lets go. */
let current = null;
function hold() {
  current?.end(); // one hand on the view at a time
  const target = canvas;
  if (!target) return null;
  const box = target.getBoundingClientRect();
  const y = box.top + box.height * 0.5;
  let x = box.left + box.width * 0.5;
  const send = (type, buttons) =>
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0, detail: 1, clientX: x, clientY: y, screenX: x, screenY: y, buttons }));
  send('mousedown', 1);
  holding(true);
  const drag = {
    live: true,
    by(pixels) { if (!drag.live) return; x += pixels; send('mousemove', 1); },
    end() {
      if (!drag.live) return;
      drag.live = false;
      current = null;
      holding(false);
      send('mouseup', 0);
    },
  };
  return (current = drag);
}

/**
 * Turns the view slowly until the returned function is called. It eases into its speed, and the
 * picture itself stays where it is: only the direction changes.
 */
export function sweep(pixelsPerSecond = 80) {
  const drag = hold();
  if (!drag) return () => {};
  const began = performance.now();
  let last = began;
  let frame = requestAnimationFrame(function step(now) {
    const ease = Math.min(1, (now - began) / 1500);
    drag.by(-((now - last) / 1000) * pixelsPerSecond * ease * ease);
    last = now;
    frame = requestAnimationFrame(step);
  });
  return () => {
    cancelAnimationFrame(frame);
    drag.end();
  };
}

/**
 * Turns the view to a heading the way a hand would, fast when far and slowing as it arrives,
 * steering by the compass. Resolves false when it could not get there, or when `live()` says stop.
 */
export function turnTo(wanted, live = () => true) {
  return new Promise((done) => {
    const off = () => { const now = heading(); return now === null ? null : ((wanted - now + 540) % 360) - 180; };
    const first = off();
    if (first === null) return done(false);
    if (Math.abs(first) < 1) return done(true);
    const drag = hold();
    if (!drag) return done(false);
    const began = performance.now();
    let last = began;
    requestAnimationFrame(function step(now) {
      const left = off();
      const finish = (ok) => { drag.end(); done(ok); };
      if (!drag.live) return done(false);
      if (!live() || left === null || now - began > 4000) return finish(false);
      if (Math.abs(left) < 1) return finish(true);
      const speed = Math.min(1400, Math.max(30, Math.abs(left) * 26)) * Math.min(1, (now - began) / 400 + 0.2);
      drag.by(-Math.sign(left) * speed * ((now - last) / 1000));
      last = now;
      requestAnimationFrame(step);
    });
  });
}

/** Zooms the view in or out to about a field of view, a wheel notch at a time, never past the widest. */
export async function zoomTo(fov, live = () => true) {
  const box = canvas?.getBoundingClientRect();
  if (!box) return;
  const shown = () => Number(root.dataset.scFov || WIDEST);
  for (let notch = 0; notch < 6 && live(); notch++) {
    const now = shown();
    const out = now < fov - 6 && now < WIDEST;
    const closer = now > fov + 10;
    if (!out && !closer) return;
    canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, deltaY: out ? STEP : -STEP }));
    await sleep(380);
  }
}

export function control(shield) {
  const send = (type, e, extra) =>
    canvas?.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true, cancelable: true, composed: true, button: 0, detail: 1,
        clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY, ...extra,
      }),
    );
  shield.addEventListener('pointerdown', (down) => {
    if (down.button !== 0) return;
    let dragging = false;
    shield.setPointerCapture(down.pointerId);
    const move = (e) => {
      if (!dragging) {
        if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 4) return;
        dragging = true;
        send('mousedown', down, { buttons: 1 });
      }
      send('mousemove', e, { buttons: 1 });
    };
    const end = (e) => {
      shield.removeEventListener('pointermove', move);
      shield.removeEventListener('pointerup', end);
      shield.removeEventListener('pointercancel', end);
      if (dragging) send('mouseup', e, { buttons: 0 });
    };
    shield.addEventListener('pointermove', move);
    shield.addEventListener('pointerup', end);
    shield.addEventListener('pointercancel', end);
  });
  shield.addEventListener('wheel', (e) => {
    e.preventDefault();
    const deltaY = allowed(e.deltaY);
    if (!deltaY) return;
    canvas?.dispatchEvent(
      new WheelEvent('wheel', {
        bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY,
        deltaY,
      }),
    );
  }, { passive: false });
}
