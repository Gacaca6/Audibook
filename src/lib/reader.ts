import { useSyncExternalStore } from "react";

// Reading engine for books people bring themselves (and the read-along text
// of narrated books). Text is split into paragraphs of sentences so every
// sentence can be tapped, highlighted, annotated or used as a jump target.
// Everything — position, highlights, notes, bookmarks, typography — lives in
// localStorage on the device.

export type HighlightColor = "yellow" | "green" | "blue" | "pink";
/** Solid inks for highlights drawn inside the book viewer (blended at 30%). */
export const HIGHLIGHT_INK: Record<HighlightColor, string> = {
  yellow: "#FFC400",
  green: "#2FB868",
  blue: "#3B8BEB",
  pink: "#EC5A9A",
};

export const HIGHLIGHT_BG: Record<HighlightColor, string> = {
  yellow: "var(--hl-yellow)",
  green: "var(--hl-green)",
  blue: "var(--hl-blue)",
  pink: "var(--hl-pink)",
};

export interface Highlight {
  id: string;
  chapter: number; // chapter index
  sentence: number; // sentence index within the chapter
  color: HighlightColor;
  note: string;
  text: string;
  createdAt: string;
}

export interface Bookmark {
  id: string;
  chapter: number;
  sentence: number;
  label: string;
  createdAt: string;
}

/** A highlight in the full book viewer, anchored by an EPUB CFI. */
export interface CfiHighlight {
  id: string;
  cfi: string;
  color: HighlightColor;
  note: string;
  text: string;
  label: string; // chapter name from the table of contents
  createdAt: string;
}

export interface CfiBookmark {
  id: string;
  cfi: string;
  label: string;
  fraction: number;
  createdAt: string;
}

export interface BookNotes {
  position: { chapter: number; sentence: number };
  highlights: Highlight[];
  bookmarks: Bookmark[];
  finished?: boolean;
  // Full book viewer (EPUB, MOBI, PDF…): exact location and annotations
  cfi?: string;
  fraction?: number;
  cfiLabel?: string; // chapter name at the saved position
  lastReadAt?: number; // ms timestamp, for the "Previously…" recap
  cfiHighlights?: CfiHighlight[];
  cfiBookmarks?: CfiBookmark[];
}

export interface ReaderSettings {
  size: number; // px
  spacing: number; // line-height
  font: "original" | "serif" | "sans" | "dyslexic";
  tint: "auto" | "paper" | "sepia" | "night";
  justify: boolean;
  flow: "paginated" | "scrolled";
  margin: number; // side margin in %, full book viewer
  ruler: boolean; // focus ruler: a clear reading band, the rest dimmed
  bionic: boolean; // bold word-starts to guide the eye
}

const SETTINGS_KEY = "aubi_reader_settings";
const notesKey = (bookId: string) => `aubi_notes_${bookId}`;
const DEFAULT_SETTINGS: ReaderSettings = { size: 19, spacing: 1.6, font: "serif", tint: "auto", justify: true, flow: "paginated", margin: 6, ruler: false, bionic: false };

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const cache = new Map<string, BookNotes>();
let settings: ReaderSettings = (() => {
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") };
  } catch {
    return DEFAULT_SETTINGS;
  }
})();

function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or private mode — keep it in memory
  }
}

export function getNotes(bookId: string): BookNotes {
  let n = cache.get(bookId);
  if (!n) {
    try {
      n = JSON.parse(localStorage.getItem(notesKey(bookId)) || "null") || undefined;
    } catch {
      n = undefined;
    }
    n = { position: { chapter: 0, sentence: 0 }, highlights: [], bookmarks: [], ...n };
    cache.set(bookId, n);
  }
  return n;
}

export function updateNotes(bookId: string, patch: (n: BookNotes) => Partial<BookNotes>): void {
  const cur = getNotes(bookId);
  const next = { ...cur, ...patch(cur) };
  cache.set(bookId, next);
  save(notesKey(bookId), next);
  emit();
}

export function useNotes(bookId: string): BookNotes {
  return useSyncExternalStore(subscribe, () => getNotes(bookId));
}

export function useReaderSettings(): ReaderSettings {
  return useSyncExternalStore(subscribe, () => settings);
}

export function setReaderSettings(patch: Partial<ReaderSettings>): void {
  settings = { ...settings, ...patch };
  save(SETTINGS_KEY, settings);
  emit();
}

export function forgetNotes(bookId: string): void {
  cache.delete(bookId);
  try {
    localStorage.removeItem(notesKey(bookId));
  } catch {
    // ignore
  }
}

// ---- text shaping ----

const ABBREV = /\b(Mr|Mrs|Ms|Dr|St|Jr|Sr|Prof|Mt|vs|etc|e\.g|i\.e|No|Vol|Ch)\.$/i;

/** Split one paragraph into sentences, keeping closing quotes with their sentence. */
function sentences(p: string): string[] {
  const parts = p.match(/[^.!?…]+(?:[.!?…]+["'”’)\]]*|$)\s*/g) || [p];
  const out: string[] = [];
  for (const raw of parts) {
    const s = raw.trim();
    if (!s) continue;
    // Re-join false breaks after abbreviations and initials ("Mr. Darcy", "J. R. R.")
    if (out.length && (ABBREV.test(out[out.length - 1]) || /\b[A-Z]\.$/.test(out[out.length - 1]))) out[out.length - 1] += " " + s;
    else out.push(s);
  }
  return out;
}

export interface Para {
  start: number; // index of its first sentence within the chapter
  sentences: string[];
  heading: boolean;
}

/** Paragraphs → sentences for a chapter. Handles blank-line paragraphs (TXT, PDF, Gutenberg) and one-per-line text (EPUB). */
export function shapeChapter(text: string): { paras: Para[]; flat: string[] } {
  // Project Gutenberg marks italics as _like this_; show the words, not the marks
  const clean = text.replace(/\r\n/g, "\n").replace(/_([^_\n]+)_/g, "$1").trim();
  const blocks = /\n\s*\n/.test(clean)
    ? clean.split(/\n\s*\n/).map((b) => b.replace(/-\n(?=[a-z])/g, "").replace(/\s*\n\s*/g, " "))
    : clean.split(/\n/);
  const paras: Para[] = [];
  const flat: string[] = [];
  for (const b of blocks) {
    const t = b.replace(/\s+/g, " ").trim();
    if (!t || /^\d{1,4}$/.test(t)) continue; // stray page numbers
    const ss = sentences(t);
    paras.push({ start: flat.length, sentences: ss, heading: ss.length === 1 && t.length < 70 && !/[.,;:!?”"]$/.test(t) });
    flat.push(...ss);
  }
  return { paras, flat };
}

export const WORDS_PER_MINUTE = 230;
export const countWords = (s: string) => (s.match(/\S+/g) || []).length;
