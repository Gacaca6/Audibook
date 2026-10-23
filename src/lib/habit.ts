import { useSyncExternalStore } from "react";

// The reading-habit engine. Everything lives in localStorage on the device:
// minutes listened per day, the reading promise, routines, saved lines and
// appearance. Habit strength follows the Loop Habit Tracker model — every
// night nudges the score toward 1 (kept) or 0 (missed), so one missed night
// dims the lamp a little instead of resetting anything.

export type RoutineId = "walk" | "chores" | "commute" | "bed";
export type Theme = "cream" | "black";

export interface SavedQuote {
  id: string;
  bookId: string;
  bookTitle: string;
  chapterIndex: number;
  chapterTitle: string;
  time: number; // seconds into the chapter
  text: string; // may be "" until the reader types the words
  savedAt: string;
}

export interface HabitState {
  days: Record<string, number>; // "2026-10-23" -> seconds listened
  promise: { minutes: number; cue: number; place: number; nights: number; showGoals: boolean };
  routines: Record<RoutineId, boolean>;
  quotes: SavedQuote[];
  theme: Theme;
  lamp: string;
  sleep: { fade: boolean; shake: boolean; rewind: boolean };
  lastListen?: { bookId: string; chapterIndex: number; day: string };
  recallDay?: string; // day the recall question was answered
  bannerWeek?: string; // Monday the fresh-start banner was dismissed
  celebratedDay?: string;
  favourites: string[];
}

const KEY = "aubi_habit_v1";
const DEFAULTS: HabitState = {
  days: {},
  promise: { minutes: 15, cue: 1, place: 0, nights: 5, showGoals: true },
  routines: { walk: true, chores: false, commute: false, bed: true },
  quotes: [],
  theme: "cream",
  lamp: "#FFB547",
  sleep: { fade: true, shake: false, rewind: true },
  favourites: [],
};

export const CUES = ["finish dinner", "brush my teeth", "get into bed", "start my commute"];
export const PLACES = ["in bed", "on the sofa", "on my walk", "on the bus"];
export const CUE_TIMES = ["20:30", "21:45", "22:00", "07:40"];

function load(): HabitState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw);
      return { ...DEFAULTS, ...s, promise: { ...DEFAULTS.promise, ...s.promise }, sleep: { ...DEFAULTS.sleep, ...s.sleep }, routines: { ...DEFAULTS.routines, ...s.routines } };
    }
  } catch {
    // corrupt or blocked storage — start fresh
  }
  return DEFAULTS;
}

let state = load();
const listeners = new Set<() => void>();

export function getHabit(): HabitState {
  return state;
}

export function setHabit(patch: Partial<HabitState> | ((s: HabitState) => Partial<HabitState>)): void {
  const next = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // storage full or private mode — keep working in memory
  }
  listeners.forEach((l) => l());
}

export function useHabit(): HabitState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getHabit
  );
}

// ---- dates ----

export function dayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

/** Monday of the week containing `d`. */
export function weekStart(d = new Date()): Date {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  return addDays(x, -((x.getDay() + 6) % 7));
}

// ---- listening clock (wall time while audio plays or the reader is active) ----

let startedAt: number | null = null;
let flushTimer: number | undefined;

export function listeningStarted(): void {
  if (startedAt !== null) return;
  startedAt = Date.now();
  flushTimer = window.setInterval(flush, 15000);
}

export function listeningStopped(): void {
  flush();
  startedAt = null;
  window.clearInterval(flushTimer);
}

function flush(): void {
  if (startedAt === null) return;
  const now = Date.now();
  const seconds = Math.min(3 * 3600, Math.round((now - startedAt) / 1000));
  startedAt = now;
  if (seconds <= 0) return;
  const today = dayKey();
  setHabit((s) => ({ days: { ...s.days, [today]: (s.days[today] || 0) + seconds } }));
}

export function noteListen(bookId: string, chapterIndex: number): void {
  setHabit({ lastListen: { bookId, chapterIndex, day: dayKey() } });
}

// ---- derived numbers ----

export function todaySeconds(s = state): number {
  return s.days[dayKey()] || 0;
}

export function targetSeconds(s = state): number {
  return s.promise.minutes * 60;
}

function kept(s: HabitState, day: string): boolean {
  return (s.days[day] || 0) >= targetSeconds(s);
}

/** Loop-style scores for the last `count` days (oldest first), 0..1. */
export function strengthSeries(s = state, count = 30, includeToday = true): number[] {
  const keys = Object.keys(s.days).sort();
  const today = new Date();
  const first = keys.length ? new Date(keys[0] + "T00:00:00") : today;
  const multiplier = Math.pow(0.5, Math.sqrt(s.promise.nights / 7) / 13);
  const out: number[] = [];
  let score = 0;
  for (let d = new Date(first.getFullYear(), first.getMonth(), first.getDate()); d <= today; d = addDays(d, 1)) {
    const key = dayKey(d);
    const isToday = key === dayKey(today);
    // Today only counts once it's kept — an evening that hasn't happened yet isn't a miss
    if (isToday && (!includeToday || !kept(s, key))) break;
    score = score * multiplier + (kept(s, key) ? 1 : 0) * (1 - multiplier);
    out.push(score);
  }
  while (out.length < count) out.unshift(0);
  return out.slice(-count);
}

export function strength(s = state, includeToday = true): number {
  const series = strengthSeries(s, 1, includeToday);
  return Math.round((series[series.length - 1] || 0) * 100);
}

export function nightsThisWeek(s = state): number {
  const start = weekStart();
  let n = 0;
  for (let i = 0; i < 7; i++) if (kept(s, dayKey(addDays(start, i)))) n++;
  return n;
}

export function bestRun(s = state): number {
  const keys = Object.keys(s.days).filter((k) => kept(s, k)).sort();
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const k of keys) {
    run = prev && dayKey(addDays(new Date(prev + "T00:00:00"), 1)) === k ? run + 1 : 1;
    best = Math.max(best, run);
    prev = k;
  }
  return best;
}

export function totalSeconds(s = state): number {
  return Object.values(s.days).reduce((a, b) => a + b, 0);
}

export function isKept(day: string, s = state): boolean {
  return kept(s, day);
}

/** Has the sitting just been completed today and not yet celebrated? */
export function shouldCelebrate(s = state): boolean {
  const today = dayKey();
  return s.celebratedDay !== today && kept(s, today);
}

export const LEVELS = [
  [0, "Page Turner"],
  [100, "Reader"],
  [300, "Chapter Chaser"],
  [700, "Bookworm"],
  [1500, "Story Keeper"],
  [3000, "Bibliophile"],
  [6000, "Librarian"],
] as const;

export function levelFor(xp: number) {
  let i = 0;
  while (i < LEVELS.length - 1 && xp >= LEVELS[i + 1][0]) i++;
  const next = LEVELS[i + 1];
  return { level: i + 1, name: LEVELS[i][1], floor: LEVELS[i][0], next: next ? next[0] : null };
}

export function formatMinutes(seconds: number): string {
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function saveQuote(book: { id: string; title: string; chapters: { title: string }[] }, chapterIndex: number, time: number, text = ""): void {
  const q: SavedQuote = {
    id: `${Date.now()}`,
    bookId: book.id,
    bookTitle: book.title,
    chapterIndex,
    chapterTitle: book.chapters[chapterIndex]?.title || `Chapter ${chapterIndex + 1}`,
    time,
    text: text.trim(),
    savedAt: new Date().toISOString(),
  };
  setHabit((s) => ({ quotes: [q, ...s.quotes] }));
}
