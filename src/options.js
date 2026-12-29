import { KINDS } from './tutor.js';

const form = document.querySelector('form');
const { settings = {}, state } = await chrome.storage.local.get(['settings', 'state']);
const kinds = { ...KINDS, ...settings.kinds };
const continents = settings.continents ?? [];
for (const name of ['key', 'lang']) if (settings[name]) form.elements[name].value = settings[name];
for (const [name, weight] of Object.entries(kinds)) form.elements[name].value = weight;
// no continent ticked means all of them
for (const box of form.elements.continents) box.checked = !continents.length || continents.includes(box.value);
form.elements.walk.checked = settings.walk !== false;
form.elements.areaCodes.checked = Boolean(settings.areaCodes);

// the sliders fill up to their handle, and the language list is our own instead of the browser's
const fill = (range) => range.style.setProperty('--at', `${(((Number(range.value) || 0) - range.min) / (range.max - range.min)) * 100}%`);
for (const range of form.querySelectorAll('input[type=range]')) { fill(range); range.addEventListener('input', () => fill(range)); }
const chosen = form.querySelector('.chosen');
const list = form.querySelector('.list');
const shut = () => { list.hidden = true; chosen.setAttribute('aria-expanded', 'false'); };
const show = () => {
  chosen.firstElementChild.textContent = form.elements.lang.selectedOptions[0].textContent;
  list.replaceChildren(...[...form.elements.lang.options].map((option) => {
    const item = Object.assign(document.createElement('button'), { type: 'button', textContent: option.textContent });
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', option.selected);
    item.onclick = () => { form.elements.lang.value = option.value; shut(); show(); form.onchange(); };
    return item;
  }));
};
show();
chosen.onclick = () => { list.hidden = !list.hidden; chosen.setAttribute('aria-expanded', !list.hidden); };
addEventListener('click', (e) => { if (!e.target.closest('.drop')) shut(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') shut(); });

form.onsubmit = (e) => e.preventDefault();
form.onchange = async () => {
  const f = form.elements;
  const ticked = [...f.continents].filter((box) => box.checked).map((box) => box.value);
  await chrome.storage.local.set({
    settings: {
      // the voice is chosen in the lesson, not here: it is carried over untouched
      ...(await chrome.storage.local.get('settings')).settings,
      key: f.key.value.trim(), lang: f.lang.value,
      kinds: Object.fromEntries(Object.keys(KINDS).map((name) => [name, Number(f[name].value)])),
      continents: ticked.length === f.continents.length ? [] : ticked,
      walk: f.walk.checked, areaCodes: f.areaCodes.checked,
    },
  });
  document.querySelector('.saved').textContent = 'Saved';
};

const data = await (await fetch('data/countries.json')).json();
const name = (code) => data[code]?.name ?? code;
const row = (left, right) => {
  const div = document.createElement('div');
  div.className = 'row';
  for (const value of [left, right]) div.append(Object.assign(document.createElement('span'), { textContent: value }));
  return div;
};
const group = (title, rows) => {
  const div = document.createElement('div');
  div.append(Object.assign(document.createElement('h3'), { textContent: title }), ...rows);
  return div;
};
const missedMetas = Object.entries(state?.tutor?.metas ?? {})
  .filter(([key, m]) => m.right < m.seen && data[key.slice(0, 2)]?.clues[key.slice(3)])
  .sort(([, a], [, b]) => a.right / a.seen - b.right / b.seen || b.seen - a.seen)
  .slice(0, 8)
  .map(([key, m]) => row(`${name(key.slice(0, 2))} · ${data[key.slice(0, 2)].clues[key.slice(3)].t}`, `${m.right} of ${m.seen}`));
// the same score that decides how soon a country comes back
const weak = Object.entries(state?.weak ?? {})
  .filter(([code]) => data[code])
  .sort(([, a], [, b]) => b - a)
  .slice(0, 8)
  .map(([code, score]) => row(name(code), score >= 3 ? 'comes back often' : 'a little weak'));
const mixed = Object.entries(state?.mix ?? {})
  .filter(([pair]) => data[pair.split('>')[1]])
  .sort(([, a], [, b]) => b - a)
  .slice(0, 6)
  .map(([pair, times]) => row(pair.split('>').map(name).join(' → '), `${times}×`));
const box = document.querySelector('.weak');
if (missedMetas.length) box.append(group('Metas you miss', missedMetas));
if (weak.length) box.append(group('Countries', weak));
if (mixed.length) box.append(group('It was → you said', mixed));
if (!box.children.length) box.append(Object.assign(document.createElement('p'), { textContent: 'Your misses show up here.' }));

// two clicks, so progress is never wiped by a slip
const reset = document.querySelector('.reset');
reset.onclick = async () => {
  if (reset.dataset.sure !== 'yes') { reset.dataset.sure = 'yes'; reset.textContent = 'Click again to erase'; return; }
  await chrome.storage.local.remove('state');
  location.reload();
};
