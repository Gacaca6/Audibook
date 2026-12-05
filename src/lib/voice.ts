import { hasSpaceFor, STORAGE_FULL_MESSAGE } from "./storage";

// Audi's voice: Kokoro v1.0 (82M, Apache-2.0) running entirely on the phone.
// Text -> espeak-ng phonemes (piper-phonemize worker) -> Kokoro on the GPU
// (onnxruntime-web WebGPU worker) -> audio. Nothing here loads until the
// reader asks for it, and a crash guard switches the voice off if starting it
// ever takes the page down, so reading is never put at risk.

const HF = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/";
const CACHE = "audibook-voice-v1";
const MODEL_URL = HF + "onnx/model_fp16.onnx";
const MODEL_BYTES = 163234740;
const base = () => new URL("kokoro/", document.baseURI).href;
const ENGINE_FILES = [
  "kokoro-worker.js", "phonemize-worker.js", "vocab.json",
  "ort/ort.webgpu.min.mjs", "ort/ort-wasm-simd-threaded.asyncify.mjs", "ort/ort-wasm-simd-threaded.asyncify.wasm",
  "piper/piper-phonemize-wasm-main.js", "piper/piper-phonemize-wasm-main.wasm", "piper/piper-phonemize-wasm-main.data", "piper/piper-phonemize.js",
];
const ENGINE_BYTES = 47_400_000;

export interface VoiceOption {
  id: string;
  name: string;
  accent: "American" | "British";
  note: string;
}
export const VOICES: VoiceOption[] = [
  { id: "af_heart", name: "Heart", accent: "American", note: "Warm, the clearest storyteller" },
  { id: "af_bella", name: "Bella", accent: "American", note: "Bright and lively" },
  { id: "af_nicole", name: "Nicole", accent: "American", note: "Soft and close" },
  { id: "am_michael", name: "Michael", accent: "American", note: "Calm and steady" },
  { id: "am_fenrir", name: "Fenrir", accent: "American", note: "Deep and dramatic" },
  { id: "bf_emma", name: "Emma", accent: "British", note: "Gentle British reader" },
  { id: "bm_george", name: "George", accent: "British", note: "Classic British narrator" },
  { id: "bm_fable", name: "Fable", accent: "British", note: "Playful British voice" },
];
const voiceUrl = (id: string) => HF + `voices/${id}.bin`;

// ---- settings ----
const PREFS = "aubi_voice_prefs_v1";
export interface VoicePrefs { voice: string; rate: number }
export function getVoicePrefs(): VoicePrefs {
  try {
    return { voice: "af_heart", rate: 1, ...JSON.parse(localStorage.getItem(PREFS) || "{}") };
  } catch {
    return { voice: "af_heart", rate: 1 };
  }
}
export function setVoicePrefs(p: Partial<VoicePrefs>) {
  try {
    localStorage.setItem(PREFS, JSON.stringify({ ...getVoicePrefs(), ...p }));
  } catch {
    // this session only
  }
}

// ---- crash guard ----
// Set while the engine starts. If the page dies during start-up (the way
// iPhones end a tab that runs out of memory), the mark is still there next
// time and the voice stays off until the reader chooses to try again.
const GUARD = "aubi_voice_guard_v1";
export function crashedLastTime(): boolean {
  try {
    return !!localStorage.getItem(GUARD);
  } catch {
    return false;
  }
}
export function clearCrash() {
  try {
    localStorage.removeItem(GUARD);
  } catch {
    // ignore
  }
}

// ---- availability, setup, removal ----

export async function supportsVoice(): Promise<boolean> {
  if (!("caches" in window) || !("Worker" in window)) return false;
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

export async function isInstalled(voiceId = getVoicePrefs().voice): Promise<boolean> {
  try {
    const cache = await caches.open(CACHE);
    return !!(await cache.match(MODEL_URL)) && !!(await cache.match(voiceUrl(voiceId))) && !!(await cache.match(base() + "ort/ort-wasm-simd-threaded.asyncify.wasm"));
  } catch {
    return false;
  }
}

export const DOWNLOAD_MB = Math.round((MODEL_BYTES + ENGINE_BYTES) / 1048576);

/** Download the model, engine and the chosen voice into the voice cache. */
export async function installVoice(onProgress: (pct: number) => void, signal?: AbortSignal): Promise<void> {
  if (!navigator.onLine) throw new Error("Connect to the internet once to download Audi's voice.");
  if (!(await hasSpaceFor(DOWNLOAD_MB + 40))) throw new Error(STORAGE_FULL_MESSAGE);
  navigator.storage?.persist?.().catch(() => {});
  const cache = await caches.open(CACHE);
  const total = MODEL_BYTES + ENGINE_BYTES;
  let done = 0;
  const grab = async (url: string, expected: number) => {
    if (await cache.match(url)) {
      done += expected;
      onProgress(Math.round((done / total) * 100));
      return;
    }
    const res = await fetch(url, { signal });
    if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}). Try again on Wi-Fi.`);
    const reader = res.body.getReader();
    const parts: BlobPart[] = [];
    let got = 0;
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      parts.push(value);
      got += value.byteLength;
      onProgress(Math.min(99, Math.round(((done + Math.min(got, expected)) / total) * 100)));
    }
    done += expected;
    await cache.put(url, new Response(new Blob(parts), { headers: { "Content-Type": res.headers.get("Content-Type") || "application/octet-stream" } }));
  };
  for (const f of ENGINE_FILES) await grab(base() + f, f.endsWith(".wasm") || f.endsWith(".data") ? (f.includes("asyncify") ? 28_747_738 : f.endsWith(".data") ? 17_991_651 : 383_743) : 60_000);
  await grab(voiceUrl(getVoicePrefs().voice), 0);
  await grab(MODEL_URL, MODEL_BYTES);
  onProgress(100);
}

/** Make sure one more voice's style file is downloaded. */
export async function ensureVoice(id: string): Promise<void> {
  const cache = await caches.open(CACHE);
  if (await cache.match(voiceUrl(id))) return;
  const res = await fetch(voiceUrl(id));
  if (!res.ok) throw new Error("That voice couldn't be downloaded. Check your connection.");
  await cache.put(voiceUrl(id), res);
}

export async function removeVoice(): Promise<void> {
  engine?.dispose();
  engine = null;
  await caches.delete(CACHE);
  clearCrash();
}

// ---- text shaping ----

const ABBREV: Array<[RegExp, string]> = [
  [/\bMrs\./g, "Missus"], [/\bMr\./g, "Mister"], [/\bMs\./g, "Miz"], [/\bDr\./g, "Doctor"], [/\bSt\.(?= [A-Z])/g, "Saint"],
  [/\bMt\./g, "Mount"], [/\bJr\./g, "Junior"], [/\bSr\./g, "Senior"], [/\bvs\./g, "versus"], [/\betc\./g, "et cetera"],
  [/\be\.g\./g, "for example"], [/\bi\.e\./g, "that is"], [/\bNo\.(?= ?\d)/g, "number"],
];

/** Tidy text before phonemizing: titles spelled out, footnote marks and odd spacing removed. */
export function speakable(text: string): string {
  let t = text.replace(/\[\d+\]|\(\d+\)(?=\s|$)/g, "").replace(/[_*]+/g, "").replace(/\s+/g, " ").trim();
  for (const [re, out] of ABBREV) t = t.replace(re, out);
  return t;
}

/** The same espeak-to-Kokoro fix-ups kokoro-js applies. */
function kokoroIPA(ps: string, american: boolean): string {
  let out = ps
    .replace(/kəkˈoːɹoʊ/g, "kˈoʊkəɹoʊ")
    .replace(/kəkˈɔːɹəʊ/g, "kˈəʊkəɹəʊ")
    .replace(/ʲ/g, "j")
    .replace(/r/g, "ɹ")
    .replace(/x/g, "k")
    .replace(/ɬ/g, "l")
    .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, " ")
    .replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, "z");
  if (american) out = out.replace(/(?<=nˈaɪn)ti(?!ː)/g, "di");
  return out.trim();
}

function toWav(samples: Float32Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return new Blob([buf], { type: "audio/wav" });
}

// ---- the engine ----

class VoiceEngine {
  private phon: Worker;
  private tts: Worker;
  private nextId = 1;
  private pending = new Map<number, { ok: (v: unknown) => void; bad: (e: Error) => void }>();
  ready: Promise<void>;

  constructor() {
    try {
      localStorage.setItem(GUARD, String(Date.now()));
    } catch {
      // no guard available; carry on
    }
    this.phon = new Worker(base() + "phonemize-worker.js");
    this.tts = new Worker(base() + "kokoro-worker.js", { type: "module" });
    const route = (e: MessageEvent) => {
      const p = this.pending.get(e.data?.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      if (e.data.error) p.bad(new Error(e.data.error));
      else p.ok(e.data);
    };
    this.phon.onmessage = route;
    this.ready = new Promise<void>((resolve, reject) => {
      this.tts.onmessage = (e) => {
        if (e.data?.type === "ready") {
          clearCrash();
          this.tts.onmessage = route;
          resolve();
        } else if (e.data?.type === "fatal") {
          clearCrash();
          reject(new Error(e.data.error === "no-webgpu" ? "This device can't run Audi's voice (it needs WebGPU: iOS 26 or a recent browser)." : e.data.error));
        }
      };
      this.tts.onerror = (e) => {
        clearCrash();
        reject(new Error(e.message || "The voice engine couldn't start."));
      };
    });
    const voices = Object.fromEntries(VOICES.map((v) => [v.id, voiceUrl(v.id)]));
    this.tts.postMessage({ type: "load", files: { model: MODEL_URL, vocab: base() + "vocab.json" }, voices });
  }

  private ask<T>(worker: Worker, msg: Record<string, unknown>): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((ok, bad) => {
      this.pending.set(id, { ok: ok as (v: unknown) => void, bad });
      worker.postMessage({ ...msg, id });
    });
  }

  /** Speak one sentence (or a short passage): returns a WAV blob and its length. */
  async speak(text: string, voiceId: string): Promise<{ blob: Blob; seconds: number }> {
    await this.ready;
    const british = voiceId.startsWith("b");
    const { sentences } = await this.ask<{ sentences: string[] }>(this.phon, { text: speakable(text), voice: british ? "en-gb" : "en-us" });
    const ipa = sentences.map((s) => kokoroIPA(s, !british)).join(" ");
    if (!ipa) return { blob: toWav(new Float32Array(2400), 24000), seconds: 0.1 };
    await ensureVoice(voiceId);
    const { samples, sampleRate } = await this.ask<{ samples: Float32Array; sampleRate: number }>(this.tts, { type: "speak", ipa, voice: voiceId, speed: 1 });
    return { blob: toWav(samples, sampleRate), seconds: samples.length / sampleRate };
  }

  dispose() {
    this.phon.terminate();
    this.tts.terminate();
    for (const p of this.pending.values()) p.bad(new Error("stopped"));
    this.pending.clear();
  }
}

let engine: VoiceEngine | null = null;

/** Start (or reuse) the engine. Rejects with a readable message if this device can't run it. */
export async function getEngine(): Promise<VoiceEngine> {
  if (!engine) engine = new VoiceEngine();
  try {
    await engine.ready;
    return engine;
  } catch (e) {
    engine.dispose();
    engine = null;
    throw e;
  }
}

export function stopEngine() {
  engine?.dispose();
  engine = null;
}
