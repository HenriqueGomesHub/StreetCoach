import { chromium } from 'playwright-core';
import { readFileSync, rmSync } from 'node:fs';
import assert from 'node:assert/strict';
const dist = new URL('../dist', import.meta.url).pathname;
const exe = process.env.CHROME;
const run = async (size, fn) => {
  rmSync('/tmp/prof', { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext('/tmp/prof', { executablePath: exe, headless: false, viewport: size, args: ['--headless=new', '--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader', `--disable-extensions-except=${dist}`, `--load-extension=${dist}`] });
  await ctx.route('https://www.google.com/**', (r) => r.fulfill({ contentType: 'text/html',  body: readFileSync(new URL('maps.html', import.meta.url), 'utf8') }));
  await ctx.route(/openfreemap|mapterhorn/, (r) => r.abort());
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 10000 }));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/ERR_FAILED|Failed to fetch|AJAXError|chrome-extension/.test(m.text() + m.location().url) && errors.push(m.text()));
  page.on('load', () => page.loads = (page.loads ?? 0) + 1);
  await page.goto('https://www.google.com/maps');
  await fn({ ctx, sw, page, errors });
  await ctx.close();
};
const toggle = (sw) => sw.evaluate(async () => { const [t] = await chrome.tabs.query({ url: 'https://www.google.com/maps*' }).then((l) => l.length ? l : chrome.tabs.query({})); for (const x of await chrome.tabs.query({})) await chrome.tabs.sendMessage(x.id, { type: 'toggle' }).catch(() => {}); });
const cls = (page) => page.evaluate(() => document.querySelector('street-coach')?.shadowRoot.querySelector('main').className);
const ready = (page) => page.waitForFunction(() => document.querySelector('street-coach')?.shadowRoot.querySelector('main').className === '', null, { timeout: 30000 });
const pin = async (page, fx = 0.5, fy = 0.4) => {
  await page.locator('.guess').hover(); await page.waitForTimeout(350);
  const b = await page.locator('.map').boundingBox();
  await page.mouse.click(b.x + b.width * fx, b.y + b.height * fy);
  await page.waitForFunction(() => !document.querySelector('street-coach').shadowRoot.querySelector('.submit').disabled);
};


const at = (page) => page.evaluate(() => document.querySelector('street-coach')?.shadowRoot.querySelector('main').className);
const until = (page, name) => page.waitForFunction((n) => document.querySelector('street-coach')?.shadowRoot.querySelector('main').className.split(' ')[0] === n, name, { timeout: 30000 });
const S = (page) => page.evaluate(() => ({ ...window.S }));
const text = (page, sel) => page.locator(sel).innerText();

await run({ width: 1536, height: 760 }, async ({ sw, page, errors }) => {
  await toggle(sw); await until(page, 'home'); await page.waitForTimeout(2500);
  assert.equal(page.loads, 2, 'one load for Maps, one for Street View, and no loop');
  assert.match(page.url(), /\/maps$/); assert.equal(await page.title(), 'Street Coach');
  const hidden = await page.evaluate(() => ['#search', '#addr', '#mini', 'footer', '[role=slider]'].map((s) => getComputedStyle(document.querySelector(s)).visibility));
  assert.deepEqual([...new Set(hidden)], ['hidden']);
  assert.equal(await text(page, '.next-up'), 'New lesson');
  await page.screenshot({ path: '/tmp/h1.png' });

  // ---- tutor: five teach cards
  await page.keyboard.press('Digit1'); await until(page, 'teach');
  const titles = [];
  for (let i = 0; i < 5; i++) {
    await until(page, 'teach'); await page.waitForTimeout(300);
    titles.push(await text(page, 'h1'));
    assert.equal(await page.locator('.dots i.on').count(), i + 1);
    assert.ok((await page.locator('.card').count()) >= 1);
    assert.match(await text(page, '.eyebrow'), /\S/);
    if (i === 0) { await page.screenshot({ path: '/tmp/h2.png' }); console.log('lesson:', await text(page, '.mode'), '|', await text(page, '.eyebrow'), '|', titles[0]); }
    assert.equal(await text(page, '.next'), i < 4 ? 'Next' : 'Start the test');
    await page.keyboard.press('Space'); await page.waitForTimeout(200);
  }
  assert.equal(new Set(titles).size, 5, 'five different metas');

  // ---- tutor: tests are on new images, found by walking down the road
  await until(page, 'play');
  assert.equal(await at(page), 'play'); assert.equal(await page.locator('.say').isVisible(), false);
  const first = await S(page);
  assert.match(first.pano, /^walk/, 'a new image, not the taught one'); assert.ok(first.hops >= 2);
  assert.match(await text(page, '.credit'), /© 2026 Google/);
  const red = () => page.evaluate(() => { const c = document.querySelector('canvas'), g = c.getContext('webgl'), p = new Uint8Array(4); g.readPixels(c.width / 2, c.height * 0.2, 1, 1, g.RGBA, g.UNSIGNED_BYTE, p); return p[0] > 200 && p[1] < 50; });
  assert.equal(await red(), false, 'road label hidden');
  const before = (await S(page)).pano;
  await page.mouse.click(600, 300); await page.mouse.dblclick(620, 330); await page.keyboard.press('ArrowUp'); await page.waitForTimeout(500);
  assert.equal((await S(page)).pano, before, 'the player cannot move');
  await page.screenshot({ path: '/tmp/h3.png' });
  await pin(page); await page.keyboard.press('Space'); await until(page, 'done'); await page.waitForTimeout(300);
  assert.match(await at(page), /^done (right|wrong)$/);
  assert.match(await text(page, '.score'), /km$/);
  console.log('test result:', await at(page), '|', await text(page, '.eyebrow'), '|', await text(page, 'h1'), '|', await text(page, '.place'));
  await page.screenshot({ path: '/tmp/h4.png' });
  await page.evaluate(() => { window.NOROAD = true; });
  await page.keyboard.press('Space'); await until(page, 'play');
  assert.doesNotMatch((await S(page)).pano, /^walk/, 'no road to walk: the known spot is used');
  await page.evaluate(() => { window.NOROAD = false; });

  // ---- home, then free play
  await page.keyboard.press('Escape'); await until(page, 'home');
  assert.match(await text(page, '.next-up'), /^Continue: /);
  await page.keyboard.press('Digit2'); await until(page, 'play');
  assert.equal(await at(page), 'play free');
  const h0 = (await S(page)).h;
  await page.mouse.move(700, 300); await page.mouse.down(); await page.mouse.move(500, 300, { steps: 5 }); await page.mouse.up();
  const h1 = (await S(page)).h; assert.notEqual(h0, h1);
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.rose').evaluate((e) => e.style.transform), `rotate(${-Math.round(h1) || 0}deg)`);
  assert.equal(await text(page, '.read b'), `${Math.round(h1) % 360}°`);
  await page.mouse.wheel(0, -100); await page.mouse.wheel(0, -100); await page.waitForTimeout(300);
  assert.ok((await S(page)).fov < 60, 'zooms in');
  for (let i = 0; i < 60; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(30); }
  await page.waitForTimeout(300);
  assert.equal((await S(page)).exits, 0, 'scrolling out never leaves Street View'); assert.ok((await S(page)).fov > 75);
  await page.locator('.say textarea').fill('wooden poles and yellow lines, left side driving');
  await pin(page); await page.keyboard.press('Space'); await until(page, 'done'); await page.waitForTimeout(500);
  assert.ok((await page.locator('.card').count()) >= 1);
  console.log('free result:', await text(page, '.eyebrow'), '|', await text(page, 'h1'), '|', await text(page, '.place'), '|', await text(page, '.score'));
  await page.screenshot({ path: '/tmp/h5.png' });
  await page.keyboard.press('Space'); await until(page, 'play');
  assert.equal(await page.locator('.say textarea').inputValue(), '');
  // dead spots are skipped
  await page.evaluate(() => { let n = 0; window.DEAD = () => n++ < 2; });
  await pin(page, 0.8, 0.6); await page.keyboard.press('Space'); await until(page, 'done'); await page.keyboard.press('Space'); await until(page, 'play');
  const st = await sw.evaluate(async () => (await chrome.storage.local.get('state')).state);
  assert.equal(st.dead.length, 2); assert.ok(st.tutor.lesson && Object.keys(st.tutor.vars).length >= 1);
  await page.keyboard.press('Escape'); await until(page, 'home'); await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('street-coach'));
  assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#search')).visibility), 'visible');
  assert.deepEqual(errors, []); console.log('tutor and free flow ok');
});

await run({ width: 1536, height: 760 }, async ({ ctx, sw, page, errors }) => {
  let sent;
  await ctx.route('https://api.anthropic.com/**', async (r) => {
    sent = r.request().postDataJSON();
    const ids = [...sent.messages[0].content.matchAll(/- \[([^\]]+)\]/g)].map((m) => m[1]);
    await r.fulfill({ json: { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify({ thinking: 'Wooden poles fit, but they fit most of the region too, so they could not settle it.', missed: ids.slice(0, 2).map((id) => ({ id, why: 'This one only appears here. Check for it before anything on the poles.' })), noticed: [], remember: 'Read the bollard first, then the poles.' }) }] } });
  });
  await sw.evaluate(() => chrome.storage.local.set({ settings: { key: 'test-key', model: 'claude-haiku-5-5', lang: 'en-US' } }));
  await toggle(sw); await until(page, 'home'); await page.locator('.free').click(); await until(page, 'play');
  await page.locator('.say textarea').fill('wooden poles, looks dry'); await pin(page, 0.52, 0.3);
  await page.keyboard.press('Space'); await until(page, 'done'); await page.waitForTimeout(1200); await page.screenshot({ path: '/tmp/h6.png' });
  assert.ok(sent, 'coach called'); assert.match(sent.messages[0].content, /PHOTO TAKEN: Aug 2022/); assert.match(sent.messages[0].content, /PLAYER SAID: "wooden poles, looks dry"/);
  console.log(sent.messages[0].content.split('\n').filter((l) => !l.startsWith('- ')).join(' / ').slice(0, 400));
  assert.match(await text(page, '.cards'), /YOUR THINKING/i);
  assert.equal(await page.evaluate(() => typeof chrome?.storage), 'undefined');
  const id = sw.url().split('/')[2]; const o = await ctx.newPage(); await o.setViewportSize({ width: 1280, height: 800 }); await o.goto(`chrome-extension://${id}/options.html`); await o.waitForTimeout(500);
  await o.locator('input[name=inside]').fill('9'); await o.locator('.chips span', { hasText: 'Africa' }).click(); await o.waitForTimeout(300);
  const saved = await sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings);
  assert.equal(saved.kinds.inside, 9); assert.deepEqual(saved.continents, ['europe', 'asia', 'americas', 'oceania']); assert.equal(saved.key, 'test-key');
  await o.screenshot({ path: '/tmp/h7.png' });
  await page.evaluate(() => { window.USER = true; }); await page.bringToFront(); await page.keyboard.press('Space');
  await page.waitForTimeout(3000); assert.equal(await at(page), 'loading', 'a photo Google does not own is never shown');
  assert.deepEqual(errors, []); console.log('coach and settings ok');
});

await run({ width: 1536, height: 760 }, async ({ sw, page }) => {
  await toggle(sw); await until(page, 'home'); await page.locator('.free').click(); await until(page, 'play');
  await page.evaluate(() => history.replaceState(null, '', '/maps/@6.5,9.2,150a,35y,350h,45t/data=!3m1!1e3'));
  await page.waitForTimeout(3000);
  assert.equal(page.loads, 2, 'thrown out straight away: says so instead of looping');
  assert.ok(await page.locator('.retry').isVisible());
  await page.locator('.retry').click(); await page.waitForTimeout(500); await until(page, 'play');
  console.log('guard ok');
});
