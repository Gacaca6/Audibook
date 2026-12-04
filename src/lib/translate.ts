// Free sentence translation for the reader. Chrome's built-in on-device
// Translator is used when the browser has it (private, offline once the
// language pack is downloaded); otherwise the free MyMemory API (no key).
// Every result is cached on the device.

export const LANGUAGES: Array<[string, string]> = [
  ["en", "English"], ["fr", "French"], ["es", "Spanish"], ["pt", "Portuguese"], ["de", "German"], ["it", "Italian"],
  ["sw", "Swahili"], ["rw", "Kinyarwanda"], ["ar", "Arabic"], ["zh", "Chinese"], ["ja", "Japanese"], ["ko", "Korean"],
  ["ru", "Russian"], ["hi", "Hindi"], ["tr", "Turkish"], ["nl", "Dutch"], ["pl", "Polish"], ["uk", "Ukrainian"],
];

/** fetch that gives up after `ms`, so a weak signal never leaves the reader waiting forever. */
export async function fetchWithTimeout(url: string, ms = 12000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { signal: ctrl.signal });
  } catch (e) {
    throw new Error(ctrl.signal.aborted ? "The connection is too slow right now. Try again in a moment." : "Couldn't reach the internet.", { cause: e });
  } finally {
    clearTimeout(timer);
  }
}

const CACHE_KEY = "aubi_translate_cache_v1";
const TARGET_KEY = "aubi_translate_target";

export function getTarget(): string {
  try {
    const saved = localStorage.getItem(TARGET_KEY);
    if (saved) return saved;
  } catch {
    // fall through
  }
  const device = (navigator.language || "en").slice(0, 2);
  return device === "en" ? "fr" : device;
}

export function setTarget(code: string): void {
  try {
    localStorage.setItem(TARGET_KEY, code);
  } catch {
    // remembered for this session only
  }
}

type TranslatorCtor = {
  availability?: (o: { sourceLanguage: string; targetLanguage: string }) => Promise<string>;
  create: (o: { sourceLanguage: string; targetLanguage: string }) => Promise<{ translate: (t: string) => Promise<string> }>;
};

export async function translate(text: string, from: string, to: string): Promise<{ text: string; via: string }> {
  const src = (from || "en").slice(0, 2);
  if (src === to) return { text, via: "same language" };
  const key = `${src}|${to}|${text}`;
  let cache: Record<string, { text: string; via: string }> = {};
  try {
    cache = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
  } catch {
    cache = {};
  }
  if (cache[key]) return cache[key];

  let result: { text: string; via: string } | null = null;
  const T = (globalThis as unknown as { Translator?: TranslatorCtor }).Translator;
  if (T) {
    try {
      const ok = T.availability ? await T.availability({ sourceLanguage: src, targetLanguage: to }) : "available";
      if (ok !== "unavailable") {
        const tr = await T.create({ sourceLanguage: src, targetLanguage: to });
        result = { text: await tr.translate(text), via: "on-device" };
      }
    } catch {
      // fall back to the free web service
    }
  }
  if (!result) {
    if (!navigator.onLine) throw new Error("You're offline. Translations you've done before still work.");
    const q = text.length > 480 ? text.slice(0, 480) : text;
    const res = await fetchWithTimeout(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(q)}&langpair=${src}|${to}`);
    const data = await res.json().catch(() => null);
    const out = data?.responseData?.translatedText;
    if (!res.ok || !out || data?.responseStatus >= 400) throw new Error("Translation isn't available right now. Try again in a moment.");
    result = { text: String(out), via: "MyMemory" };
  }
  const keys = Object.keys(cache);
  if (keys.length > 400) delete cache[keys[0]];
  cache[key] = result;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // not cached
  }
  return result;
}
