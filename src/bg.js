import { emptyState } from './learn.js';
import { ENTRY } from './entry.js';

const DEFAULTS = { key: '', lang: 'en-US', kinds: {}, continents: [], areaCodes: false, walk: true, speech: { voice: '', volume: 1, rate: 1 } };

// the API key stays out of reach of anything running in a web page
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

const settings = async () => ({ ...DEFAULTS, ...(await chrome.storage.local.get('settings')).settings });

/** True when the files on disk are a newer build than the one Chrome has loaded. */
async function updated() {
  const disk = await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
  return Boolean(disk) && disk.version !== chrome.runtime.getManifest().version;
}

// Progress recorded while the app was being built and tested is not the player's: it is cleared once.
const FRESH_START = 'after-build-tests';
const WIPE = true;
const fresh = chrome.storage.local.get('fresh').then(async ({ fresh: done }) => {
  if (!WIPE || done === FRESH_START) return;
  await chrome.storage.local.remove('state');
  await chrome.storage.local.set({ fresh: FRESH_START });
});

// Updates happen inside a game tab (see `resume`), so nothing here ever opens a tab unasked.
chrome.storage.local.remove('reopen');

chrome.action.onClicked.addListener(async (tab) => {
  const answered = await chrome.tabs.sendMessage(tab.id, { type: 'toggle' }).catch(() => null);
  if (answered) return;
  chrome.tabs.create({ url: ENTRY });
});

const SYSTEM = `You coach a strong GeoGuessr player (Master rank, training for a tournament) after a no-move Street View round. They usually get the country; what they need is the region. You cannot see the image. You only have what the player said, the answer, and a list of verified facts.

Rules:
- Judge the player's reasoning against the facts. Say what was right, then where it went wrong, naming their own words.
- Facts under IN VIEW are confirmed to be visible in this spot. Facts under TRUE IN THIS REGION and ABOUT THE COUNTRY are true there but may not be visible in this spot: write "check for", never "you can see".
- Use only the facts given. Never invent a clue. If the player's claim is not covered by the facts, say you can't confirm it.
- PHOTO TAKEN is when this photo was shot. A fact about coverage or camera from other years does not apply to it: never use it.
- If they said nothing, leave "thinking" empty.
- If the guess was right, still name the strongest clue they did not mention.
- Write like a note on a card, not a sentence in a report. No praise, no filler, no emojis, no "this", "here", "your guess".
- "here" is the clue as it is in the answer's place: at most 10 words, starting with the thing itself ("White bollard, red reflector only"). For a fact that is not IN VIEW start with "Look for".
- "not" is what the guessed place has instead: at most 10 words, starting with its name and a colon ("Poland: red band all the way round"). Leave it empty when the facts do not say, or when the guess was right.
- "thinking" at most 25 words. "remember" at most 12 words, written as a rule ("Red reflector only on white = Netherlands").

Reply with JSON only:
{"thinking": string, "missed": [{"id": fact id, "here": string, "not": string}], "noticed": [fact ids the player did mention], "remember": string}
"missed" has 1 to 3 facts the player did not mention, most useful first: IN VIEW first, then facts that separate this region from the one they guessed. "remember" tells the answer apart from the guess, or from its closest lookalike.`;

async function coach({ round, lessons, region = [] }) {
  const { key } = await settings();
  // reading the player's own reasoning needs the sharper model; plain feedback does not
  const model = round.said ? 'claude-sonnet-5-6' : 'claude-haiku-5-5';
  if (!key) return { off: true };
  const facts = (list) => list.map((l) => `- [${l.id}] ${l.title}: ${l.text}`).join('\n') || '- none';
  const user = [
    `ANSWER: ${round.truth}`,
    `GUESS: ${round.guess} (${Math.round(round.km)} km away)`,
    `PHOTO TAKEN: ${round.date || 'unknown'}`,
    `PLAYER SAID: ${round.said ? JSON.stringify(round.said) : '(nothing)'}`,
    `IN VIEW:\n${facts(lessons.here)}`,
    region.length && `TRUE IN THIS REGION (not confirmed visible here):\n${facts(region)}`,
    `ABOUT THE COUNTRY:\n${facts(lessons.about)}`,
    lessons.contrast.length &&
      `ABOUT ${round.guess}, the wrong guess:\n${lessons.contrast.map((c) => `- ${c.family}: ${c.text}`).join('\n')}`,
  ].filter(Boolean).join('\n\n');
  return claude(key, model, SYSTEM, user);
}

/** One question to the model, answered as JSON. */
async function claude(key, model, system, content) {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    // `content` is one question, or a whole conversation as a list of turns
    body: JSON.stringify({ model, max_tokens: 4000, system, messages: Array.isArray(content) && content[0]?.role ? content : [{ role: 'user', content }] }),
  });
  const body = await response.json();
  if (!response.ok) return { error: response.status === 401 ? 'The API key was refused' : body.error?.message };
  const text = body.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return { reply: JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) };
}

const LOOK = `A strong GeoGuessr player marked one part of a Street View image after a round and wants to know what it is and whether it helps place the location. You see only that crop.
Say what it is. If there is text, read it, name the language or script, and translate it in a few words. Then judge it as a clue: does it point to a country, or to a region inside one, or is it generic? Name the exact feature that matters (a letter, a colour, a shape, a phone or road number format, a company, a place name).
Use the LOCATION and the GUIDE FACTS only to check yourself; a guide fact that matches what you see is worth citing. Never claim something you cannot see in the crop. If the crop is too blurry or small to tell, say so plainly.
Reply with JSON only: {"what": string (max 8 words), "use": "strong" | "some" | "none", "why": string (max 60 words, plain words, no markdown)}`;

async function look({ image, place, facts = [] }) {
  const { key } = await settings();
  if (!key) return { error: 'Add an API key in the settings to ask about what you see' };
  const [, type, data] = /^data:(image\/\w+);base64,(.+)$/.exec(image) ?? [];
  if (!data) return { error: 'That part of the view could not be read' };
  return claude(key, 'claude-sonnet-5-6', LOOK, [
    { type: 'image', source: { type: 'base64', media_type: type, data } },
    { type: 'text', text: [`LOCATION: ${place || 'unknown'}`, `GUIDE FACTS:\n${facts.map((f) => `- ${f}`).join('\n') || '- none'}`].join('\n\n') },
  ]);
}

const POINT = `A strong GeoGuessr player is studying a clue from a guide and clicked one point of it that they want explained. Explain what that point means and how to use it in a round: define any jargon (camera generations, "snorkel", "rift", bollard types, coverage, antenna and so on), say what to actually look for on screen, and why it helps place a location. Use the CLUE and LOCATION for context. Do not add facts about the place that the clue does not state; general knowledge about how Street View coverage and road furniture work is fine. If the point is ambiguous, say what it most likely means and what else it could mean.
Reply with JSON only: {"what": string (max 8 words, names the idea), "why": string (max 70 words, plain words, no markdown)}`;

async function point({ text, clue, place }) {
  const { key } = await settings();
  if (!key) return { error: 'Add an API key in the settings to ask the coach' };
  return claude(key, 'claude-sonnet-5-6', POINT, `LOCATION: ${place || 'unknown'}\nCLUE: ${clue}\n\nTHE POINT THEY CLICKED: ${text}`);
}

const NARRATE = `You are Atlas, the voice of a GeoGuessr tutor. The player pressed the speaker on one clue because the written guide is hard to follow. Write what you will SAY out loud while the app shows things.
It is read by a text-to-speech voice and shown one short line at a time, so write for the ear: everyday words, the way a patient friend explains. Every sentence is short: at most 12 words. No abbreviations, no symbols, no brackets, no lists, no "e.g.". Say numbers and road names the way they are spoken. The first time a piece of jargon comes up (bollard, camera generation, snorkel, coverage, and so on), say what it is in a few words.
The app has already said out loud which country and region this lesson is in: do not open by repeating that, start straight on the clue.
Use only the FACTS. Never add a fact about the place, the region or the country that the FACTS do not state. General knowledge of what a thing is (what a bollard is, what the Google car is) is fine.
Write in the LANGUAGE given. Keep place names exactly as the FACTS spell them.

Give 4 to 7 steps. Each step is one to three short sentences and names what the app shows while you say it:
- "clue": the view turns and zooms to the clue in the picture. Use it when the clue is one thing to point at (a pole, a sign, the car, a plant) and you say what to look at or how to recognise it.
- "around": the view slowly looks around the place. Use it when what you say is about the place in general (soil, hills, fields, the kind of road, the vegetation overall), and when you describe what OTHER places have that this one does not, so the player can check it is missing here.
- "region": the map opens, zoomed on the highlighted region or regions where the clue holds. Use it when you say where it holds, and name the region the picture is in.
- "country": the map shows the whole country, so the player sees where that region sits. At most once, right after "region".
Whenever a step names other regions as places it is NOT, or as places that look different, list them in "not", spelled exactly as in the FACTS: the map marks them in red. Leave "not" empty otherwise.
Order: what to look at, how to recognise it, where it holds, how it differs from the rest (only if the FACTS say), and last one short rule to remember.

Reply with JSON only: {"steps": [{"say": string, "show": "clue" | "around" | "region" | "country", "not": [region names]}]}`;

async function narrate({ facts, lang }) {
  const { key } = await settings();
  if (!key) return { error: 'no key' };
  return claude(key, 'claude-sonnet-5-6', NARRATE, `LANGUAGE: ${lang === 'pt-BR' ? 'Brazilian Portuguese' : 'English'}\n\nFACTS\n${facts}`);
}

const CHAT = `You are the coach inside a GeoGuessr practice app, talking with a strong player (Master rank) who trains region-guessing. Be direct and concrete, like a good teammate. Answer in at most 90 words, plain text, no markdown, no lists unless asked.
You cannot see the image. You know only the ROUND notes and the FACTS given with each question, plus general GeoGuessr knowledge. If the player asks about something visible that is not in the facts, say you cannot see it and tell them to mark it with the camera button so you can look.
If the ROUND says it is still being played, never name or hint at the country, region or place, and do not confirm guesses: help with how to reason instead.
FACTS marked [id] VIEW can be shown to the player. When your answer is about one of them, put its id in "look" so the app can turn the view to it. Only use ids given to you.
Reply with JSON only: {"text": string, "look": [ids]}`;

async function chat({ messages, round, facts = [] }) {
  const { key } = await settings();
  if (!key) return { error: 'Add an API key in the settings to talk to the coach' };
  const notes = `ROUND: ${round}\nFACTS:\n${facts.join('\n') || '- none'}`;
  const turns = messages.slice(-10).map((m, i, all) => ({ role: m.me ? 'user' : 'assistant', content: i === all.length - 1 ? `${notes}\n\nQUESTION: ${m.text}` : m.text }));
  return claude(key, 'claude-sonnet-5-6', CHAT, turns);
}

const safely = (run) => (message) => run(message).catch((error) => ({ error: String(error.message ?? error) }));
const handlers = {
  point: safely(point),
  narrate: safely(narrate),
  chat: safely(chat),
  look: (message) => look(message).catch((error) => ({ error: String(error.message ?? error) })),
  async resume() {
    // a session starting on an older build than the files on disk: load the new one first
    if (await updated()) {
      // after the reply is out; the tab then reloads itself onto the new build
      setTimeout(() => chrome.runtime.reload(), 200);
      return { update: true };
    }
    const { resume } = await chrome.storage.session.get('resume');
    await chrome.storage.session.remove('resume');
    return resume ?? null;
  },
  async restart({ resume }, sender) {
    await chrome.storage.session.set({ resume: resume ?? null });
    await chrome.tabs.update(sender.tab.id, { url: ENTRY });
    return {};
  },
  /** The voice the walkthrough speaks in, chosen from the lesson itself. */
  async speech({ speech }) {
    await chrome.storage.local.set({ settings: { ...(await settings()), speech } });
    return {};
  },
  async load() {
    await fresh;
    const { state } = await chrome.storage.local.get('state');
    const saved = await settings();
    // the neural voices arrived after a browser voice may have been picked: they become the choice once,
    // and whatever is picked from then on is kept
    if (!saved.speech?.neuralOffered) {
      saved.speech = { ...DEFAULTS.speech, ...saved.speech, voice: '', neuralOffered: true };
      await chrome.storage.local.set({ settings: saved });
    }
    const { key, lang, kinds, continents, areaCodes, walk, speech } = saved;
    return { state: state ?? emptyState(), lang, hasKey: Boolean(key), prefs: { kinds, continents, areaCodes, walk }, speech: { ...DEFAULTS.speech, ...speech } };
  },
  async save({ state }) {
    await chrome.storage.local.set({ state });
    return {};
  },
  async options() {
    await chrome.runtime.openOptionsPage();
    return {};
  },
  coach: (message) => coach(message).catch(() => ({ error: 'The coach did not answer' })),
};

// The neural voice runs in a hidden page of the extension; it is opened the first time it is asked for.
let opening = null;
async function voicePage() {
  if (await chrome.offscreen.hasDocument()) return;
  opening ??= chrome.offscreen
    .createDocument({ url: 'speaker.html', reasons: ['WORKERS'], justification: 'Runs the voice model that reads the lesson out loud.' })
    .finally(() => { opening = null; });
  await opening;
}
handlers.voice = async ({ type, ...request }) => {
  try {
    await voicePage();
    return await chrome.runtime.sendMessage({ ...request, to: 'voice' });
  } catch (error) {
    return { error: String(error?.message ?? error) };
  }
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.to) return false;
  handlers[message.type]?.(message, sender).then(reply);
  return true;
});
