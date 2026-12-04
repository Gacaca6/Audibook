import { useEffect, useRef, useState } from "react";
import { Plus, Headphones, Check, FileText, Star, Upload, Loader2 } from "lucide-react";
import AudiMascot from "./AudiMascot";
import { Book } from "../types";
import { useAudioPlayer } from "../lib/audioPlayer";
import { useHabit } from "../lib/habit";
import { getNotes } from "../lib/reader";
import { getStorageInfo, StorageInfo } from "../lib/storage";
import { importBookFile, ACCEPT_ATTR } from "../lib/importBook";

// The shelf from the design: real-looking spines on wooden planks. Colour,
// width and height come from the title so each book keeps its look; a small
// mark at the foot of the spine says what state it's in.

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
const ROW_WIDTH = 318;
// iOS greys out files whose type it doesn't know (.mobi, .azw3, .fb2), so on
// iPhone/iPad the picker allows any file and the importer checks the format.
const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

interface ShelfProps {
  books: Book[];
  onOpen: (book: Book) => void;
  onAdded: (book: Book) => void;
}

export default function Shelf({ books, onOpen, onAdded }: ShelfProps) {
  const player = useAudioPlayer();
  const habit = useHabit();
  const [filter, setFilter] = useState<Filter>("all");
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [busy, setBusy] = useState<{ name: string; percent: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    getStorageInfo().then(setStorage);
  }, [books]);

  const statusOf = (b: Book): Status => {
    if (getNotes(b.id).finished) return "done";
    if (player.nowPlaying?.book.id === b.id) return "playing";
    if (b.source !== "librivox") return "yours";
    if (b.chapters.some((c) => c.downloaded)) return "offline";
    return "";
  };
  const inProgress = (b: Book) =>
    player.nowPlaying?.book.id === b.id || habit.lastListen?.bookId === b.id || getNotes(b.id).position.chapter > 0 || getNotes(b.id).position.sentence > 0 || (getNotes(b.id).fraction || 0) > 0.01;
  const matches = (b: Book, s: Status) =>
    filter === "all" ||
    (filter === "listening" && inProgress(b) && s !== "done") ||
    (filter === "offline" && (b.source !== "librivox" || b.chapters.some((c) => c.downloaded))) ||
    (filter === "finished" && s === "done");

  const spines = books
    .filter((b) => b.status === "ready")
    .map((b) => {
      const h = hash(b.id + b.title);
      const status = statusOf(b);
      const title = b.title.length > 24 ? b.title.slice(0, 23) + "…" : b.title;
      return {
        book: b,
        status,
        title,
        w: 40 + (h % 15),
        h: 156 + (h % 27),
        fs: title.length > 18 ? 12 : title.length > 12 ? 13 : 15,
        ...SPINES[h % SPINES.length],
        dim: !matches(b, status),
      };
    });

  // Fill planks left to right; the first plank keeps room for Audi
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
  const addFits = used + 50 <= ROW_WIDTH;
  if (!addFits) rows.push([]);

  const savedCount = books.filter((b) => b.source !== "librivox" || b.chapters.some((c) => c.downloaded)).length;

  const choose = () => fileRef.current?.click();
  const onFile = async (file?: File) => {
    if (!file) return;
    setError(null);
    setBusy({ name: file.name, percent: 0 });
    try {
      const book = await importBookFile(file, (p) => setBusy({ name: file.name, percent: p.percent }));
      onAdded(book);
    } catch (err: any) {
      setError(err?.message || "That file couldn't be opened.");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const mark = (s: Status) =>
    s === "playing" ? <Headphones className="w-3 h-3" /> : s === "offline" ? <Check className="w-3 h-3" /> : s === "done" ? <Star className="w-3 h-3" /> : s === "yours" ? <FileText className="w-3 h-3" /> : null;
  const plank = <div aria-hidden="true" className="h-3 -mx-1.5 rounded bg-[var(--plank)]" style={{ boxShadow: "inset 0 2px 0 var(--plank-top), 0 10px 18px var(--shadow)" }} />;
  const label = (s: Status) => (s === "playing" ? ", listening now" : s === "offline" ? ", saved offline" : s === "done" ? ", finished" : s === "yours" ? ", your file" : "");

  return (
    <div className="h-full flex flex-col text-[var(--ink)]">
      <header className="shrink-0 flex items-end justify-between gap-3 px-5 pt-safe-header pb-3">
        <div>
          <h1 className="serif text-[34px] font-bold tracking-tight leading-none">Your shelf</h1>
          <p className="text-sm font-semibold muted mt-1.5">{books.length} {books.length === 1 ? "book" : "books"} · {savedCount} saved for offline</p>
        </div>
        <button onClick={choose} aria-label="Add a book from your phone" className="w-12 h-12 rounded-2xl bg-[#6D4AFF] text-white flex items-center justify-center shrink-0"><Plus className="w-6 h-6" /></button>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-6">
        <div role="group" aria-label="Filter books" className="flex gap-2 mt-2 px-1 overflow-x-auto scrollbar-none">
          {(["all", "listening", "offline", "finished"] as Filter[]).map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)} className="h-10 px-3.5 rounded-full border text-[13px] font-extrabold capitalize shrink-0"
              style={filter === f ? { background: "var(--ink)", color: "var(--ground)", borderColor: "var(--ink)" } : { background: "var(--surface)", color: "var(--soft)", borderColor: "var(--line)" }}>
              {f === "listening" ? "In progress" : f}
            </button>
          ))}
        </div>

        <section aria-label="Bookshelf" className="mt-4.5 pt-5.5 px-4 pb-4 rounded-[28px] bg-[var(--page)] border border-[var(--line)]">
          {rows.map((row, ri) => (
            <div key={ri} className={ri ? "mt-5.5" : ""}>
              <div className="flex items-end gap-1 h-[186px]">
                {row.map((s) => (
                  <button key={s.book.id} onClick={() => onOpen(s.book)} aria-label={`${s.book.title} by ${s.book.author}${label(s.status)}`}
                    className="shrink-0 flex flex-col items-center justify-between overflow-hidden rounded-[3px_3px_2px_2px] pt-2.5 pb-2 transition-opacity active:-translate-y-1"
                    style={{ width: s.w, height: s.h, background: s.bg, color: s.ink, opacity: s.dim ? 0.2 : 1, boxShadow: "inset -4px 0 0 rgba(0,0,0,0.22), inset 2px 0 0 rgba(255,255,255,0.08)" }}>
                    <span aria-hidden="true" className="w-[68%] h-[5px] border-y" style={{ borderColor: s.foil }} />
                    <span className="serif italic font-semibold leading-none whitespace-nowrap overflow-hidden" style={{ writingMode: "vertical-rl", fontSize: s.fs, maxHeight: s.h - 44 }}>{s.title}</span>
                    <span aria-hidden="true" className="h-3.5 flex items-center justify-center" style={{ color: s.foil }}>{mark(s.status)}</span>
                  </button>
                ))}
                {ri === rows.length - 1 && (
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
          <ul className="flex flex-wrap gap-x-4 gap-y-2 mt-5 text-xs font-bold muted">
            <li className="flex items-center gap-1.5"><Headphones className="w-3.5 h-3.5" /> Listening now</li>
            <li className="flex items-center gap-1.5"><Check className="w-3.5 h-3.5" /> Saved offline</li>
            <li className="flex items-center gap-1.5"><FileText className="w-3.5 h-3.5" /> Your file</li>
            <li className="flex items-center gap-1.5"><Star className="w-3.5 h-3.5" /> Finished</li>
          </ul>
        </section>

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
        <p className="text-[11px] text-center text-[var(--ink3)] mt-6 leading-relaxed">
          Audiobooks are public-domain recordings by <a href="https://librivox.org" target="_blank" rel="noopener noreferrer" className="underline">LibriVox</a> volunteers.<br />
          <a href="privacy.html" className="underline">Privacy policy</a> · No accounts, no ads, no tracking
        </p>
      </div>
    </div>
  );
}
