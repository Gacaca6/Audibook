// Free word lookup for the reader. Definitions come from the Free Dictionary
// API (dictionaryapi.dev, no key) with Wikipedia's summary as a fallback for
// names and places. Every result is cached on the device, so a word looked up
// once works offline forever, and readers can keep words they want to learn.

export interface Definition {
  word: string;
  phonetic?: string;
  senses: Array<{ partOfSpeech: string; definition: string; example?: string }>;
  source: "dictionary" | "wikipedia";
  url?: string;
}

export interface SavedWord {
  word: string;
  definition: string;
  bookTitle: string;
  sentence: string;
  savedAt: string;
}

const CACHE_KEY = "aubi_dict_cache_v1";
const WORDS_KEY = "aubi_saved_words_v1";
const MAX_CACHE = 1500;

function readJSON<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full — the lookup still works, it just isn't cached
  }
}

/** The single word (or short name) worth looking up from a selection. */
export function lookupTerm(selection: string): string | null {
  const t = selection.replace(/[’']s\b/g, "").replace(/[^\p{L}\p{M}'\- ]/gu, " ").replace(/\s+/g, " ").trim();
  if (!t || t.length > 40 || t.split(" ").length > 3) return null;
  return t;
}

export async function define(term: string): Promise<Definition | null> {
  const key = term.toLowerCase();
  const cache = readJSON<Record<string, Definition | null>>(CACHE_KEY, {});
  if (key in cache) return cache[key];
  if (!navigator.onLine) throw new Error("You're offline, and this word hasn't been looked up before.");

  let result: Definition | null = null;
  if (!term.includes(" ")) {
    try {
      const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(key)}`);
      if (res.ok) {
        const data = await res.json();
        const entry = Array.isArray(data) ? data[0] : null;
        if (entry) {
          result = {
            word: entry.word,
            phonetic: entry.phonetic || entry.phonetics?.find((p: { text?: string }) => p.text)?.text,
            senses: (entry.meanings || []).flatMap((m: { partOfSpeech: string; definitions: Array<{ definition: string; example?: string }> }) =>
              (m.definitions || []).slice(0, 2).map((d) => ({ partOfSpeech: m.partOfSpeech, definition: d.definition, example: d.example }))
            ).slice(0, 5),
            source: "dictionary",
          };
        }
      }
    } catch {
      // fall through to Wikipedia
    }
  }
  if (!result) {
    try {
      const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(term)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.extract && data.type !== "disambiguation") {
          result = {
            word: data.title,
            senses: [{ partOfSpeech: data.description || "", definition: data.extract }],
            source: "wikipedia",
            url: data.content_urls?.mobile?.page,
          };
        }
      }
    } catch {
      // nothing found
    }
  }

  const keys = Object.keys(cache);
  if (keys.length >= MAX_CACHE) delete cache[keys[0]];
  cache[key] = result;
  writeJSON(CACHE_KEY, cache);
  return result;
}

export function getSavedWords(): SavedWord[] {
  return readJSON<SavedWord[]>(WORDS_KEY, []);
}

export function saveWord(w: SavedWord): void {
  const list = getSavedWords().filter((x) => x.word.toLowerCase() !== w.word.toLowerCase());
  writeJSON(WORDS_KEY, [w, ...list].slice(0, 2000));
}

export function isWordSaved(word: string): boolean {
  return getSavedWords().some((x) => x.word.toLowerCase() === word.toLowerCase());
}
