// Kokoro v1.0 (82M, Apache-2.0) speech synthesis in a module worker, with
// onnxruntime-web (MIT), on the GPU through WebGPU. Without WebGPU it refuses
// to start: on a phone's CPU Kokoro runs several times slower than speech.
// The model and voices are read from the "audibook-voice-v1" cache that the
// app fills when the reader sets the voice up, so this works offline.
//
// in:  { type: "load", files: { model, vocab }, voices: { [name]: url } }
//      { type: "speak", id, ipa, voice, speed }
// out: { type: "ready", ep } | { type: "fatal", error }
//      { id, samples: Float32Array, sampleRate } | { id, error }
import * as ort from "./ort/ort.webgpu.min.mjs";

const CACHE = "audibook-voice-v1";
const SAMPLE_RATE = 24000;
const MAX_TOKENS = 500;

ort.env.wasm.wasmPaths = new URL("./ort/", import.meta.url).href;
ort.env.wasm.numThreads = 1;

let session = null;
let vocab = null;
let ep = "webgpu";
const voices = new Map(); // name -> Float32Array [510 * 256]
let voiceUrls = {};
let queue = Promise.resolve();

async function cached(url) {
  const cache = await caches.open(CACHE);
  let res = await cache.match(url);
  if (!res) {
    res = await fetch(url);
    if (!res.ok) throw new Error(`Couldn't load ${url.split("/").pop()} (${res.status})`);
    await cache.put(url, res.clone());
  }
  return res;
}

async function voice(name) {
  if (!voices.has(name)) {
    const url = voiceUrls[name];
    if (!url) throw new Error(`Unknown voice ${name}`);
    voices.set(name, new Float32Array(await (await cached(url)).arrayBuffer()));
  }
  return voices.get(name);
}

async function load({ files, voices: v }) {
  voiceUrls = v;
  vocab = await (await cached(files.vocab)).json();
  const gpu = self.navigator && "gpu" in self.navigator && (await self.navigator.gpu.requestAdapter().catch(() => null));
  if (!gpu) throw new Error("no-webgpu");
  let model = await (await cached(files.model)).arrayBuffer();
  session = await ort.InferenceSession.create(model, { executionProviders: ["webgpu"] });
  model = null; // let the bytes go; the session holds what it needs
}

/** IPA -> token ids, split into chunks Kokoro can take in one pass. */
function tokenize(ipa) {
  const ids = [];
  for (const ch of ipa) {
    const id = vocab[ch];
    if (id !== undefined) ids.push(id);
  }
  const chunks = [];
  let i = 0;
  while (i < ids.length) {
    let end = Math.min(ids.length, i + MAX_TOKENS);
    if (end < ids.length) {
      // break at a word boundary when a sentence is too long for one pass
      const space = ids.lastIndexOf(vocab[" "], end);
      if (space > i + 50) end = space;
    }
    chunks.push(ids.slice(i, end));
    i = end;
  }
  return chunks;
}

async function speak({ ipa, voice: name, speed }) {
  const style = await voice(name);
  const parts = [];
  for (const ids of tokenize(ipa)) {
    const n = Math.min(ids.length, 509);
    const input = [0, ...ids, 0];
    const res = await session.run({
      input_ids: new ort.Tensor("int64", BigInt64Array.from(input, BigInt), [1, input.length]),
      style: new ort.Tensor("float32", style.slice(n * 256, (n + 1) * 256), [1, 256]),
      speed: new ort.Tensor("float32", new Float32Array([speed || 1]), [1]),
    });
    parts.push(res.waveform.data);
  }
  const total = parts.reduce((a, p) => a + p.length, 0);
  const samples = new Float32Array(total);
  let at = 0;
  for (const p of parts) {
    samples.set(p, at);
    at += p.length;
  }
  return samples;
}

self.onmessage = async ({ data }) => {
  if (data.type === "load") {
    try {
      await load(data);
      // a tiny first run warms the GPU pipelines so the first real sentence is quick
      await speak({ ipa: "hˈɛloʊ.", voice: Object.keys(voiceUrls)[0], speed: 1 }).catch(() => null);
      self.postMessage({ type: "ready", ep });
    } catch (e) {
      self.postMessage({ type: "fatal", error: String((e && e.message) || e) });
    }
    return;
  }
  if (data.type === "speak") {
    // One run at a time: a model session can't run twice at once on the GPU
    queue = queue.then(async () => {
      try {
        const samples = await speak(data);
        self.postMessage({ id: data.id, samples, sampleRate: SAMPLE_RATE }, [samples.buffer]);
      } catch (e) {
        self.postMessage({ id: data.id, error: String((e && e.message) || e) });
      }
    });
  }
};
