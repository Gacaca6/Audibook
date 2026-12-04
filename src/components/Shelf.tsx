import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Headphones, Check, FileText, Star, Upload, Loader2, Search, X, LayoutGrid, List as ListIcon, Library, MoreHorizontal, Pencil, Trash2, BookOpen } from "lucide-react";
import AudiMascot from "./AudiMascot";
import BookCover from "./BookCover";
import { Sheet } from "./habit/ui";
import { Book } from "../types";
import { useAudioPlayer } from "../lib/audioPlayer";
import { useHabit } from "../lib/habit";
import { getNotes } from "../lib/reader";
import { getStorageInfo, StorageInfo } from "../lib/storage";
import { importBookFile, ACCEPT_ATTR, looksMachineMade } from "../lib/importBook";
import { createBackup, deliverBackup, restoreBackup, formatBytes } from "../lib/backup";
import { Archive, RotateCw } from "lucide-react";

// The shelf from the design — real-looking spines on wooden planks — plus a
// cover grid and a list for big libraries, search, sorting, and a details
// sheet on every book to rename it or remove it.

const SPINES = [
  { bg: "#6E2433", ink: "#F6EAD3", foil: "#E7C48A" },
  { bg: "#2F5446", ink: "#F4EEDC", foil: "#E2CF9E" },
  { bg: "#22335E", ink: "#F1E9D6", foil: "#D9BE85" },
  { bg: "#B07A22", ink: "#22160A", foil: "#2A1A07" },
  { bg: "#2C4F59", ink: "#EEF3EF", foil: "#CFE0D8" },
  { bg: "#5A2D63", ink: "#F7ECDD", foil: "#EBCBA3" },
  { bg: "#7A3F2C", ink: "#F8EEE0", foil: "#F0D2A8" },
  { bg: "#3D3F45", ink: "#EDEFEA", foil: "#9FD7CC" },
];
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
type Status = "playing" | "offline" | "done" | "yours" | "";
type Filter = "all" | "listening" | "offline" | "finished";
type View = "shelf" | "covers" | "list";
type Sort = "recent" | "title" | "author" | "progress";
const ROW_WIDTH = 318;
// iOS greys out files whose type it doesn't know (.mobi, .azw3, .fb2), so on
// iPhone/iPad the picker allows any file and the importer checks the format.
const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const PREFS_KEY = "aubi_shelf_prefs_v1";

function loadPrefs(): { view: View; sort: Sort } {
  try {
    return { view: "shelf", sort: "recent", ...JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") };
  } catch {
    return { view: "shelf", sort: "recent" };
  }
}

/** Share of the book read or listened to, 0–1. */
function progressOf(b: Book): number {
  const n = getNotes(b.id);
  if (n.finished) return 1;
  if (n.fraction) return n.fraction;
  if (b.chapters.length > 1) return Math.min(1, n.position.chapter / b.chapters.length);
  return 0;
}

/** Press-and-hold (or right-click) opens a book's details; a normal tap still opens the book. */
function useLongPress(onLong: (b: Book) => void) {
  const timer = useRef<number | undefined>(undefined);
  const start = useRef({ x: 0, y: 0 });
  const fired = useRef(false);
  return (b: Book) => ({
    onPointerDown: (e: React.PointerEvent) => {
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        fired.current = true;
        navigator.vibrate?.(15);
        onLong(b);
      }, 480);
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (Math.abs(e.clientX - start.current.x) + Math.abs(e.clientY - start.current.y) > 10) window.clearTimeout(timer.current);
    },
    onPointerUp: () => window.clearTimeout(timer.current),
    onPointerCancel: () => window.clearTimeout(timer.current),
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      window.clearTimeout(timer.current);
      if (!fired.current) onLong(b);
      fired.current = true;
    },
    /** Swallow the click that ends a long press. */
    guard: (open: () => void) => () => {
      if (fired.current) {
        fired.current = false;
        return;
      }
      open();
    },
    style: { WebkitTouchCallout: "none" } as React.CSSProperties,
  });
}

interface ShelfProps {
  books: Book[];
  onOpen: (book: Book) => void;
  onAdded: (book: Book) => void;
  onUpdate: (book: Book) => void;
  onDelete: (bookId: string) => void;
}

export default function Shelf({ books, onOpen, onAdded, onUpdate, onDelete }: ShelfProps) {
  const player = useAudioPlayer();
  const habit = useHabit();
  const [filter, setFilter] = useState<Filter>("all");
  const [prefs, setPrefs] = useState(loadPrefs);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [busy, setBusy] = useState<{ name: string; percent: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<Book | null>(null);
  const [namePrompt, setNamePrompt] = useState(false);
  const press = useLongPress((b) => { setNamePrompt(false); setDetails(b); });
  const fileRef = useRef<HTMLInputElement>(null);
  const restoreRef = useRef<HTMLInputElement>(null);
  const [backup, setBackup] = useState<{ busy: boolean; pct: number; note: string }>({ busy: false, pct: 0, note: "" });

  const saveBackup = async () => {
    setBackup({ busy: true, pct: 0, note: "" });
    try {
      const { file, summary } = await createBackup((pct) => setBackup((b) => ({ ...b, pct })));
      await deliverBackup(file).catch(() => {});
      setBackup({ busy: false, pct: 100, note: `Backup made: ${summary.books} books, ${formatBytes(summary.bytes)}. Keep it in Files or iCloud Drive.` });
    } catch (e) {
      setBackup({ busy: false, pct: 0, note: e instanceof Error ? e.message : "The backup couldn't be made." });
    }
  };
  const restore = async (file?: File) => {
    if (!file) return;
    setBackup({ busy: true, pct: 0, note: "" });
    try {
      const n = await restoreBackup(file, (pct) => setBackup((b) => ({ ...b, pct })));
      setBackup({ busy: false, pct: 100, note: `${n} books restored. Reopening…` });
      setTimeout(() => location.reload(), 900);
    } catch (e) {
      setBackup({ busy: false, pct: 0, note: e instanceof Error ? e.message : "That backup couldn't be restored." });
    } finally {
      if (restoreRef.current) restoreRef.current.value = "";
    }
  };

  useEffect(() => {
    getStorageInfo().then(setStorage);
  }, [books]);

  const setPref = (p: Partial<typeof prefs>) => {
    const next = { ...prefs, ...p };
    setPrefs(next);
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // remembered for this session only
    }
  };

  const statusOf = (b: Book): Status => {
    if (getNotes(b.id).finished) return "done";
    if (player.nowPlaying?.book.id === b.id) return "playing";
    if (b.source !== "librivox") return "yours";
    if (b.chapters.some((c) => c.downloaded)) return "offline";
    return "";
  };
  const inProgress = (b: Book) =>
    player.nowPlaying?.book.id === b.id || habit.lastListen?.bookId === b.id || getNotes(b.id).position.chapter > 0 || getNotes(b.id).position.sentence > 0 || (getNotes(b.id).fraction || 0) > 0.01;
  const matchesFilter = (b: Book, s: Status) =>
    filter === "all" ||
    (filter === "listening" && inProgress(b) && s !== "done") ||
    (filter === "offline" && (b.source !== "librivox" || b.chapters.some((c) => c.downloaded))) ||
    (filter === "finished" && s === "done");

  const q = query.trim().toLowerCase();
  const visible = useMemo(() => {
    const list = books
      .filter((b) => b.status === "ready")
      .filter((b) => !q || b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q));
    const by = prefs.sort;
    return [...list].sort((a, b) =>
      by === "title" ? a.title.localeCompare(b.title)
      : by === "author" ? a.author.localeCompare(b.author) || a.title.localeCompare(b.title)
      : by === "progress" ? progressOf(b) - progressOf(a)
      : a.uploadDate < b.uploadDate ? 1 : -1
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [books, q, prefs.sort, filter]);

  const savedCount = books.filter((b) => b.source !== "librivox" || b.chapters.some((c) => c.downloaded)).length;

  const choose = () => fileRef.current?.click();
  const onFile = async (file?: File) => {
    if (!file) return;
    setError(null);
    setBusy({ name: file.name, percent: 0 });
    try {
      const book = await importBookFile(file, (p) => setBusy({ name: file.name, percent: p.percent }));
      onAdded(book);
      // A name like "ABUIABA9GAAgzcqu" helps nobody: ask for a real one now
      if (looksMachineMade(book.title)) {
        setNamePrompt(true);
        setDetails(book);
      }
    } catch (err: any) {
      setError(err?.message || "That file couldn't be opened.");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const mark = (s: Status, cls = "w-3 h-3") =>
    s === "playing" ? <Headphones className={cls} /> : s === "offline" ? <Check className={cls} /> : s === "done" ? <Star className={cls} /> : s === "yours" ? <FileText className={cls} /> : null;
  const plank = <div aria-hidden="true" className="h-3 -mx-1.5 rounded bg-[var(--plank)]" style={{ boxShadow: "inset 0 2px 0 var(--plank-top), 0 10px 18px var(--shadow)" }} />;
  const label = (s: Status) => (s === "playing" ? ", listening now" : s === "offline" ? ", saved offline" : s === "done" ? ", finished" : s === "yours" ? ", your file" : "");

  // ---- the wooden shelf ----
  const spines = visible.map((b) => {
    const h = hash(b.id);
    const status = statusOf(b);
    const title = b.title.length > 24 ? b.title.slice(0, 23) + "…" : b.title;
    return { book: b, status, title, w: 40 + (h % 15), h: 156 + (h % 27), fs: title.length > 18 ? 12 : title.length > 12 ? 13 : 15, ...SPINES[h % SPINES.length], dim: !matchesFilter(b, status) };
  });
  const rows: Array<typeof spines> = [[]];
  let used = 72;
  for (const s of spines) {
    if (used + s.w + 4 > ROW_WIDTH) {
      rows.push([]);
      used = 0;
    }
    rows[rows.length - 1].push(s);
    used += s.w + 4;
  }
  if (used + 50 > ROW_WIDTH) rows.push([]);

  const filtered = visible.filter((b) => matchesFilter(b, statusOf(b)));
  const pct = (b: Book) => Math.round(progressOf(b) * 100);

  return (
    <div className="h-full flex flex-col text-[var(--ink)]">
      <header className="shrink-0 px-5 pt-safe-header pb-3">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="serif text-[34px] font-bold tracking-tight leading-none">Your shelf</h1>
            <p className="text-sm font-semibold muted mt-1.5">{books.length} {books.length === 1 ? "book" : "books"} · {savedCount} saved for offline</p>
          </div>
          <div className="flex gap-2 shrink-0">
            <button onClick={() => { setSearchOpen(!searchOpen); if (searchOpen) setQuery(""); }} aria-label={searchOpen ? "Close search" : "Search your books"} aria-pressed={searchOpen}
              className="w-12 h-12 rounded-2xl bg-[var(--surface)] border border-[var(--line)] flex items-center justify-center">{searchOpen ? <X className="w-5 h-5" /> : <Search className="w-5 h-5" />}</button>
            <button onClick={choose} aria-label="Add a book from your phone" className="w-12 h-12 rounded-2xl bg-[#6D4AFF] text-white flex items-center justify-center"><Plus className="w-6 h-6" /></button>
          </div>
        </div>
        {searchOpen && (
          <input autoFocus type="search" id="shelf-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Title or author…"
            className="mt-3 w-full h-12 px-4 rounded-2xl bg-[var(--surface)] border-2 border-[var(--line)] focus:border-[#6D4AFF] outline-none font-bold text-base" />
        )}
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-6">
        <div className="flex items-center gap-2 mt-1 px-1">
          <div role="group" aria-label="Filter books" className="flex gap-2 overflow-x-auto scrollbar-none flex-1 min-w-0">
            {(["all", "listening", "offline", "finished"] as Filter[]).map((f) => (
              <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)} className="h-10 px-3.5 rounded-full border text-[13px] font-extrabold capitalize shrink-0"
                style={filter === f ? { background: "var(--ink)", color: "var(--ground)", borderColor: "var(--ink)" } : { background: "var(--surface)", color: "var(--soft)", borderColor: "var(--line)" }}>
                {f === "listening" ? "In progress" : f}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 mt-3 px-1 min-w-0">
          <div role="radiogroup" aria-label="View" className="flex gap-1 p-1 rounded-2xl bg-[var(--raised)] shrink-0">
            {([["shelf", Library, "Shelf"], ["covers", LayoutGrid, "Covers"], ["list", ListIcon, "List"]] as const).map(([id, Icon, l]) => (
              <button key={id} role="radio" aria-checked={prefs.view === id} aria-label={`${l} view`} onClick={() => setPref({ view: id })}
                className={`h-9 px-3 rounded-xl flex items-center gap-1.5 text-[13px] font-extrabold ${prefs.view === id ? "bg-[var(--surface)] shadow text-[var(--ink)]" : "muted"}`}>
                <Icon className="w-4 h-4" /> <span className="hidden min-[440px]:inline">{l}</span>
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-[13px] font-bold muted min-w-0">
            <span className="hidden min-[440px]:inline">Sort</span>
            <select aria-label="Sort books" value={prefs.sort} onChange={(e) => setPref({ sort: e.target.value as Sort })} id="shelf-sort"
              className="h-9 px-2 rounded-xl bg-[var(--surface)] border border-[var(--line)] text-[var(--ink)] font-extrabold text-[13px]">
              <option value="recent">Recent</option>
              <option value="title">Title</option>
              <option value="author">Author</option>
              <option value="progress">Progress</option>
            </select>
          </label>
        </div>

        {q && filtered.length === 0 && <p className="text-sm muted text-center py-8">No books match “{query}”.</p>}

        {prefs.view === "shelf" && (
          <section aria-label="Bookshelf" className="mt-4 pt-5.5 px-4 pb-4 rounded-[28px] bg-[var(--page)] border border-[var(--line)]">
            {rows.map((row, ri) => (
              <div key={ri} className={ri ? "mt-5.5" : ""}>
                <div className="flex items-end gap-1 h-[186px]">
                  {row.map((s) => (
                    <button key={s.book.id} {...(({ guard, style, ...h }) => h)(press(s.book))} onClick={press(s.book).guard(() => onOpen(s.book))} aria-label={`${s.book.title} by ${s.book.author}${label(s.status)}`}
                      className="shrink-0 flex flex-col items-center justify-between overflow-hidden rounded-[3px_3px_2px_2px] pt-2.5 pb-2 transition-opacity active:-translate-y-1 select-none"
                      style={{ ...press(s.book).style, width: s.w, height: s.h, background: s.bg, color: s.ink, opacity: s.dim ? 0.2 : 1, boxShadow: "inset -4px 0 0 rgba(0,0,0,0.22), inset 2px 0 0 rgba(255,255,255,0.08)" }}>
                      <span aria-hidden="true" className="w-[68%] h-[5px] border-y" style={{ borderColor: s.foil }} />
                      <span className="serif italic font-semibold leading-none whitespace-nowrap overflow-hidden" style={{ writingMode: "vertical-rl", fontSize: s.fs, maxHeight: s.h - 44 }}>{s.title}</span>
                      <span aria-hidden="true" className="h-3.5 flex items-center justify-center" style={{ color: s.foil }}>{mark(s.status)}</span>
                    </button>
                  ))}
                  {ri === rows.length - 1 && !q && (
                    <button onClick={choose} aria-label="Add a book to this shelf" className="shrink-0 w-[46px] h-[164px] rounded border-[1.5px] border-dashed border-[var(--line2)] text-[var(--link)] flex items-center justify-center"><Plus className="w-5 h-5" /></button>
                  )}
                  {ri === 0 && (
                    <div aria-hidden="true" className="ml-auto w-16 h-16 shrink-0 rounded-[22px_22px_6px_6px] bg-[#6D4AFF] flex items-center justify-center">
                      <AudiMascot mood="happy" className="w-14 h-14" />
                    </div>
                  )}
                </div>
                {plank}
              </div>
            ))}
            <p className="text-xs font-bold muted mt-4">Press and hold a book to rename or remove it.</p>
          </section>
        )}

        {prefs.view === "covers" && (
          <ul className="grid grid-cols-3 gap-x-3 gap-y-5 mt-4">
            {filtered.map((b) => {
              const s = statusOf(b);
              return (
                <li key={b.id} className="min-w-0">
                  <button {...(({ guard, style, ...h }) => h)(press(b))} style={press(b).style} onClick={press(b).guard(() => onOpen(b))} className="w-full text-left select-none" aria-label={`${b.title} by ${b.author}${label(s)}`}>
                    <span className="relative block">
                      <BookCover book={b} className="w-full aspect-[2/3] rounded-[3px_8px_8px_3px]" />
                      {mark(s) && <span className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/55 text-white flex items-center justify-center">{mark(s, "w-3.5 h-3.5")}</span>}
                      {pct(b) > 0 && pct(b) < 100 && <span className="absolute left-1.5 right-1.5 bottom-1.5 h-1 rounded-full bg-black/30"><span className="block h-full rounded-full bg-[var(--lamp)]" style={{ width: `${pct(b)}%` }} /></span>}
                    </span>
                    <span className="block text-[13px] font-extrabold leading-tight mt-1.5 line-clamp-2">{b.title}</span>
                    <span className="block text-xs muted truncate">{b.author}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {prefs.view === "list" && (
          <ul className="mt-3 card overflow-hidden">
            {filtered.map((b, i) => (
              <li key={b.id} className={`flex items-center gap-3 pl-3 pr-1 py-2.5 ${i ? "border-t border-[var(--line)]" : ""}`}>
                <button {...(({ guard, style, ...h }) => h)(press(b))} style={press(b).style} onClick={press(b).guard(() => onOpen(b))} className="flex-1 min-w-0 flex items-center gap-3 text-left select-none">
                  <BookCover book={b} className="w-10 h-14 rounded-[2px_5px_5px_2px] shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-[15px] font-extrabold leading-snug line-clamp-1">{b.title}</span>
                    <span className="block text-xs muted truncate">{b.author}</span>
                    <span className="block text-xs font-bold mt-0.5 text-[var(--lamp-ink)]">
                      {statusOf(b) === "done" ? "Finished" : pct(b) ? `${pct(b)}% read` : "Not started"}
                      <span className="muted font-semibold"> · {(b.format || (b.source === "librivox" ? "audiobook" : "text")).toUpperCase()}</span>
                    </span>
                  </span>
                </button>
                <button aria-label={`Details for ${b.title}`} onClick={() => setDetails(b)} className="w-11 h-11 rounded-xl flex items-center justify-center text-[var(--ink3)] shrink-0"><MoreHorizontal className="w-5 h-5" /></button>
              </li>
            ))}
            {filtered.length === 0 && !q && <li className="p-6 text-center text-sm muted">No books here yet.</li>}
          </ul>
        )}

        <section className="mt-5 p-4.5 rounded-3xl border-[1.5px] border-dashed border-[var(--line2)] flex items-center gap-4">
          <div className="flex-1 min-w-0">
            <h2 className="serif text-lg font-semibold">Bring your own book</h2>
            <p className="text-[13px] leading-snug muted mt-1">
              {busy ? `Opening ${busy.name}… ${busy.percent}%` : "EPUB, MOBI, AZW3, FB2, PDF, comics or TXT. Kept on your phone, shown exactly as published, with highlights, notes and a dictionary."}
            </p>
          </div>
          <button onClick={choose} disabled={!!busy} className="h-11.5 px-4 rounded-2xl bg-[var(--raised)] font-extrabold text-sm flex items-center gap-2 shrink-0">
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />} Choose
          </button>
          <input ref={fileRef} type="file" accept={IS_IOS ? undefined : ACCEPT_ATTR} className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
        </section>
        {error && <p role="alert" className="text-[13px] font-bold text-[#C2416A] mt-2 px-1">{error}</p>}

        {storage && (
          <section aria-label="Offline storage" className="card !rounded-[20px] mt-4 px-4.5 py-4">
            <div className="flex justify-between items-baseline">
              <span className="text-[13px] font-extrabold">Offline storage</span>
              <span className="text-xs font-bold muted">{storage.usedMB >= 1024 ? `${(storage.usedMB / 1024).toFixed(1)} GB` : `${storage.usedMB} MB`} of about {storage.quotaMB >= 1024 ? `${(storage.quotaMB / 1024).toFixed(1)} GB` : `${storage.quotaMB} MB`}</span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--line)] mt-2.5"><div className="h-full rounded-full" style={{ width: `${Math.max(2, storage.percentUsed)}%`, background: storage.percentUsed >= 85 ? "#E0A43A" : "var(--teal-ink)" }} /></div>
            {storage.percentUsed >= 85 && <p className="text-xs font-bold text-[var(--gold)] mt-2">Storage is nearly full — remove offline chapters you've finished.</p>}
          </section>
        )}
        <section aria-label="Backup" className="card !rounded-[20px] mt-4 p-4.5">
          <div className="flex items-start gap-3">
            <span className="w-11 h-11 rounded-2xl bg-[var(--teal-bg)] text-[var(--teal-ink)] flex items-center justify-center shrink-0"><Archive className="w-5 h-5" /></span>
            <div className="min-w-0">
              <h2 className="serif text-lg font-semibold leading-tight">Your library in one file</h2>
              <p className="text-[13px] muted leading-snug mt-1">Every book, highlight, note, bookmark and saved word. Keep it safe, or move to a new phone.</p>
            </div>
          </div>
          {backup.busy && <div className="h-1.5 rounded-full bg-[var(--line)] mt-3.5"><div className="h-full rounded-full bg-[#6D4AFF] transition-all" style={{ width: `${backup.pct}%` }} /></div>}
          <div className="grid grid-cols-2 gap-2 mt-3.5">
            <button className="btn-primary !min-h-11 text-sm" disabled={backup.busy} onClick={saveBackup}>{backup.busy ? `${backup.pct}%` : "Save backup"}</button>
            <button className="btn-quiet !min-h-11 text-sm" disabled={backup.busy} onClick={() => restoreRef.current?.click()}><RotateCw className="w-4 h-4" /> Restore</button>
          </div>
          {backup.note && <p role="status" className="text-xs font-bold mt-2.5 text-[var(--teal-ink)]">{backup.note}</p>}
          <input ref={restoreRef} type="file" accept={IS_IOS ? undefined : ".zip,application/zip"} className="hidden" onChange={(e) => restore(e.target.files?.[0])} />
        </section>

        <p className="text-[11px] text-center text-[var(--ink3)] mt-6 leading-relaxed">
          Audiobooks are public-domain recordings by <a href="https://librivox.org" target="_blank" rel="noopener noreferrer" className="underline">LibriVox</a> volunteers.<br />
          <a href="privacy.html" className="underline">Privacy policy</a> · No accounts, no ads, no tracking
        </p>
      </div>

      {details && <BookDetailsSheet book={details} prompt={namePrompt} onClose={() => setDetails(null)} onOpen={() => { setDetails(null); onOpen(details); }} onSave={(b) => { onUpdate(b); setDetails(null); }} onDelete={() => { onDelete(details.id); setDetails(null); }} />}
    </div>
  );
}

/** Rename a book (title and author) or remove it. Used by the shelf and both readers. */
export function BookDetailsSheet({ book, onClose, onSave, onDelete, onOpen, prompt }: { book: Book; onClose: () => void; onSave: (b: Book) => void; onDelete?: () => void; onOpen?: () => void; prompt?: boolean }) {
  const [title, setTitle] = useState(book.title);
  const [author, setAuthor] = useState(book.author === "Unknown Author" ? "" : book.author);
  const save = (e?: React.FormEvent) => {
    e?.preventDefault();
    const t = title.trim();
    if (!t) return;
    onSave({ ...book, title: t, author: author.trim() || "Unknown Author" });
  };
  return (
    <Sheet title={prompt ? "Name this book" : "Book details"} onClose={onClose}>
      {prompt && <p className="text-sm muted -mt-1 mb-3">The file didn't say what this book is called. Give it a name you'll recognise on your shelf.</p>}
      <div className="flex gap-3.5 items-center">
        <BookCover book={{ ...book, title: title || book.title, author: author || book.author }} className="w-16 h-24 rounded-[3px_8px_8px_3px] shrink-0" />
        <div className="min-w-0 text-sm muted">
          <p className="font-bold text-[var(--ink)] truncate">{book.fileName}</p>
          <p>{(book.format || (book.source === "librivox" ? "audiobook" : "text")).toUpperCase()} · added {new Date(book.uploadDate).toLocaleDateString()}</p>
        </div>
      </div>
      <form onSubmit={save} className="mt-4 flex flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-extrabold"><Pencil className="inline w-3.5 h-3.5 mr-1" />Title</span>
          <input id="book-title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={160} autoFocus={prompt} onFocus={(e) => prompt && e.target.select()}
            className="h-12 px-4 rounded-2xl bg-[var(--surface)] border-2 border-[var(--line)] focus:border-[#6D4AFF] outline-none text-base font-bold" />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[13px] font-extrabold">Author</span>
          <input id="book-author" value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={120} placeholder="Unknown author"
            className="h-12 px-4 rounded-2xl bg-[var(--surface)] border-2 border-[var(--line)] focus:border-[#6D4AFF] outline-none text-base" />
        </label>
        <button type="submit" className="btn-primary" disabled={!title.trim()}>Save</button>
      </form>
      {onOpen && <button onClick={onOpen} className="btn-quiet w-full mt-2.5"><BookOpen className="w-4.5 h-4.5" /> Open</button>}
      {onDelete && (
        <button onClick={() => confirm(`Remove "${book.title}" with its highlights and notes from your shelf?`) && onDelete()} className="w-full mt-3 h-11 text-sm font-extrabold text-[#C2416A] flex items-center justify-center gap-2">
          <Trash2 className="w-4 h-4" /> Remove from shelf
        </button>
      )}
    </Sheet>
  );
}
