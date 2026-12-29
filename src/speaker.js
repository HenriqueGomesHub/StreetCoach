// The neural voice. It lives in a page of the extension that nobody sees, because the model needs
// a page of the extension's own to load in; the lesson asks it for a line and plays what comes back.
import { KokoroTTS, env } from 'kokoro-js';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
// the engine's own files ship with the extension: nothing that runs is fetched from elsewhere
env.wasmPaths = chrome.runtime.getURL('/');

const status = { state: 'idle', progress: 0, device: '', error: '' };
let loading = null;
let tts = null;

/** True when the samples are speech: a broken graphics driver gives silence or noise that is not a number. */
function sound(samples) {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 16) sum += samples[i] * samples[i];
  const level = Math.sqrt(sum / Math.max(1, samples.length / 16));
  return Number.isFinite(level) && level > 0.005 && level < 0.9;
}

async function open(device, dtype) {
  const sizes = new Map();
  const model = await KokoroTTS.from_pretrained(MODEL, {
    device, dtype,
    progress_callback: (p) => {
      if (p.status !== 'progress' || !p.total) return;
      sizes.set(p.file, [p.loaded, p.total]);
      let loaded = 0, total = 0;
      for (const [l, t] of sizes.values()) { loaded += l; total += t; }
      status.progress = Math.min(99, Math.round((loaded / total) * 100));
    },
  });
  // one line is spoken to nobody first: it proves this device gives real speech, and warms it up
  const test = await model.generate('This is how I sound.', { voice: 'af_heart' });
  if (!sound(test.audio)) throw new Error(`no speech on ${device}`);
  return model;
}

/** Loads the voice once: full quality on the graphics card when there is one, else a lighter copy on the processor. */
function load() {
  return (loading ??= (async () => {
    status.state = 'loading';
    const card = await navigator.gpu?.requestAdapter().catch(() => null);
    const tries = [...(card ? [['webgpu', 'fp32']] : []), ['wasm', 'q8']];
    for (const [device, dtype] of tries) {
      try {
        status.progress = 0;
        tts = await open(device, dtype);
        Object.assign(status, { state: 'ready', device, progress: 100, error: '' });
        return tts;
      } catch (error) {
        status.error = String(error?.message ?? error);
      }
    }
    status.state = 'failed';
    loading = null;
    throw new Error(status.error);
  })());
}

// Lines are made one at a time, ahead of when they are needed, and kept until they have been said.
const made = new Map();
let line = Promise.resolve();
function make({ text, voice, rate = 1 }) {
  const key = `${voice}|${rate}|${text}`;
  if (!made.has(key)) {
    const job = (line = line.catch(() => {}).then(async () => (await load()).generate(text, { voice, speed: rate })));
    made.set(key, job);
    job.catch(() => made.delete(key));
    if (made.size > 60) made.delete(made.keys().next().value);
  }
  return made.get(key);
}

/** Speech as text a message can carry: 16-bit samples, base64. The lesson's own page plays it. */
function packed(speech) {
  const pcm = new Int16Array(speech.audio.length);
  for (let i = 0; i < pcm.length; i++) pcm[i] = Math.max(-1, Math.min(1, speech.audio[i])) * 32767;
  const bytes = new Uint8Array(pcm.buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { pcm: btoa(text), rate: speech.sampling_rate };
}

const does = {
  status: async () => ({ ...status }),
  warm: async () => { load().catch(() => {}); return { ...status }; },
  make: async (request) => packed(await make(request)),
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.to !== 'voice') return false;
  (does[message.op]?.(message) ?? Promise.reject(new Error('unknown'))).then(reply, (error) => reply({ error: String(error?.message ?? error) }));
  return true;
});
