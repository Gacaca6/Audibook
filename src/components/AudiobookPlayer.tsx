import { useState, useEffect, useRef } from "react";
import { Book, Chapter } from "../types";
import {
  ChevronDown, ChevronLeft, MoreHorizontal, Check, List, HelpCircle, Download, Heart, Share, BookOpen, Bookmark, Trash2, Loader2, Mic, CloudOff,
} from "lucide-react";
import BookCover from "./BookCover";
import Reader from "./reader/Reader";
import SleepSheet from "./habit/SleepSheet";
import { Sheet } from "./habit/ui";
import { downloadChapterAudio } from "../lib/librivox";
import { fetchBookText, attachQuizzes } from "../lib/bookText";
import { audioPlayer, useAudioPlayer } from "../lib/audioPlayer";
import { hasSpaceFor, isQuotaError, STORAGE_FULL_MESSAGE } from "../lib/storage";
import { queueDownloadForRetry } from "../lib/backgroundSync";
import { useHabit, setHabit, saveQuote, todaySeconds } from "../lib/habit";
import { useSleep } from "../lib/sleepTimer";
import * as db from "../lib/db";

export type PlayerView = "player" | "book" | "read";

interface AudiobookPlayerProps {
  book: Book;
  initialChapterIndex?: number;
  initialView?: PlayerView;
  onBack: () => void;
  onOpenQuiz: (chapter: Chapter) => void;
  completedQuizzes: string[]; // bookId-chapterId
  onUpdateXP: (xp: number, kind?: "listen" | "general") => void;
  onUpdateBook: (book: Book) => void;
  onDelete: () => void;
}

const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};
const hours = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m` : `${Math.round(s / 60)}m`);

/** Deterministic "waveform" for a chapter, so it doesn't jump between renders. */
function bars(seed: number, count = 56) {
  return Array.from({ length: count }, (_, i) => {
    const v = 0.35 + 0.3 * Math.abs(Math.sin(i * 0.7 + seed)) + 0.25 * Math.abs(Math.sin(i * 1.9 + 1.3 + seed)) + 0.1 * Math.abs(Math.cos(i * 3.1));
    return Math.max(6, Math.round(Math.min(1, v) * 40));
  });
}

export default function AudiobookPlayer({
  book, initialChapterIndex = 0, initialView = "player", onBack, onOpenQuiz, completedQuizzes, onUpdateXP, onUpdateBook, onDelete,
}: AudiobookPlayerProps) {
  const [view, setView] = useState<PlayerView>(initialView);
  // The book page's back button returns to the shelf only until the player has been opened
  const [cameFromShelf, setCameFromShelf] = useState(initialView === "book");
  useEffect(() => {
    if (view === "player") setCameFromShelf(false);
  }, [view]);
  const [index, setIndex] = useState(Math.min(Math.max(0, initialChapterIndex), book.chapters.length - 1));
  const [error, setError] = useState<string | null>(null);
  const [downloadPercent, setDownloadPercent] = useState<Record<number, number>>({});
  const [sheet, setSheet] = useState<null | "more" | "sleep">(null);
  const [showAll, setShowAll] = useState(false);
  const [textState, setTextState] = useState<"idle" | "loading" | "none">("idle");
  const [note, setNote] = useState<string | null>(null);
  const player = useAudioPlayer();
  const habit = useHabit();
  const sleep = useSleep();
  const bookRef = useRef(book);
  bookRef.current = book;
  const dlQueueRef = useRef<Chapter[]>([]);
  const dlActiveRef = useRef(false);
  const waveRef = useRef<HTMLDivElement>(null);

  const chapter = book.chapters[index];
  const bound = player.nowPlaying?.book.id === book.id && player.nowPlaying.chapterIndex === index;
  const isPlaying = bound && player.isPlaying;
  const currentTime = bound ? player.currentTime : 0;
  const duration = bound && player.duration > 0 ? player.duration : chapter.duration || 0;
  const offline = bound ? player.nowPlaying!.fromDevice : !!chapter.downloaded;
  const hasText = book.chapters.some((c) => c.text.length > 200);
  const shownError = error || (bound ? player.error : null);
  const favourite = habit.favourites.includes(book.id);
  const totalSeconds = book.chapters.reduce((a, c) => a + (c.duration || 0), 0);
  const totalMB = Math.round(book.chapters.reduce((a, c) => a + (c.audioSizeMB || 0), 0));
  const savedCount = book.chapters.filter((c) => c.downloaded).length;

  // Hand the chapter to the global engine (loaded, not auto-played). If it's
  // already playing this is a no-op — playback continues across screens.
  useEffect(() => {
    setError(null);
    void audioPlayer.playChapter(book, index, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, book.id]);

  // Follow the engine's auto-advance while this book is open
  useEffect(() => {
    if (player.nowPlaying?.book.id === book.id && player.nowPlaying.chapterIndex !== index) setIndex(player.nowPlaying.chapterIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player.nowPlaying?.chapterIndex]);

  const togglePlay = () => {
    setError(null);
    if (bound) audioPlayer.toggle();
    else void audioPlayer.playChapter(book, index, true);
  };
  const playChapter = (i: number) => {
    setIndex(i);
    void audioPlayer.playChapter(book, i, true);
    setView("player");
  };
  const cycleSpeed = () => {
    const speeds = [0.8, 1, 1.1, 1.25, 1.5, 2];
    audioPlayer.setRate(speeds[(speeds.indexOf(player.rate) + 1) % speeds.length] || 1);
  };
  const seekFromPointer = (clientX: number) => {
    const r = waveRef.current?.getBoundingClientRect();
    if (!r || !bound) return;
    audioPlayer.seek(Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * duration);
  };
  const flash = (text: string) => {
    setNote(text);
    setTimeout(() => setNote(null), 2600);
  };

  // ---- offline downloads: one at a time, quota-checked, retried by Background Sync when offline ----
  const clearMark = (id: number) =>
    setDownloadPercent((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });

  const processQueue = async () => {
    if (dlActiveRef.current) return;
    dlActiveRef.current = true;
    try {
      while (dlQueueRef.current.length > 0) {
        const ch = dlQueueRef.current.shift()!;
        try {
          if (!(await hasSpaceFor(ch.audioSizeMB || 30))) throw new Error(STORAGE_FULL_MESSAGE);
          const blob = await downloadChapterAudio(ch, (p) => setDownloadPercent((prev) => ({ ...prev, [ch.id]: p })));
          await db.saveAudio(bookRef.current.id, ch.id, blob);
          const updated = { ...bookRef.current, chapters: bookRef.current.chapters.map((c) => (c.id === ch.id ? { ...c, downloaded: true } : c)) };
          onUpdateBook(updated);
          audioPlayer.syncBook(updated);
          onUpdateXP(15);
        } catch (err: any) {
          if (!isQuotaError(err) && !navigator.onLine) {
            const queued = [ch, ...dlQueueRef.current];
            const accepted = await Promise.all(queued.map((c) => queueDownloadForRetry(bookRef.current.id, c)));
            setError(accepted.some(Boolean) ? `You went offline. ${queued.length === 1 ? "This chapter" : `${queued.length} chapters`} will finish saving automatically once you're back online.` : "You're offline. Reconnect and try again.");
          } else {
            setError(isQuotaError(err) ? STORAGE_FULL_MESSAGE : err.message || "Download failed. Please try again.");
          }
          for (const p of dlQueueRef.current) clearMark(p.id);
          dlQueueRef.current = [];
        } finally {
          clearMark(ch.id);
        }
      }
    } finally {
      dlActiveRef.current = false;
    }
  };
  const download = (ch: Chapter) => {
    if (downloadPercent[ch.id] !== undefined || ch.downloaded || !ch.audioUrl) return;
    setError(null);
    setDownloadPercent((prev) => ({ ...prev, [ch.id]: 0 }));
    dlQueueRef.current.push(ch);
    void processQueue();
  };
  const downloadAll = () => bookRef.current.chapters.filter((c) => !c.downloaded).forEach(download);
  const removeDownload = async (ch: Chapter) => {
    try {
      await db.deleteAudio(book.id, ch.id);
      const updated = { ...bookRef.current, chapters: bookRef.current.chapters.map((c) => (c.id === ch.id ? { ...c, downloaded: false } : c)) };
      onUpdateBook(updated);
      audioPlayer.syncBook(updated);
    } catch {
      setError("Couldn't remove the offline copy. Please try again.");
    }
  };

  // Read along: fetch the matching public-domain text on first use
  const openReadAlong = async () => {
    setSheet(null);
    if (hasText) return setView("read");
    setTextState("loading");
    const text = await fetchBookText(book.title, book.author).catch(() => null);
    if (!text) return setTextState("none");
    const updated = attachQuizzes(book, text);
    onUpdateBook(updated);
    audioPlayer.syncBook(updated);
    setTextState("idle");
    setView("read");
  };

  const saveMoment = () => {
    saveQuote(book, index, currentTime);
    setSheet(null);
    flash("Saved to your lines — add the words in Journey › Saved lines.");
  };
  const shareBook = () => navigator.share?.({ title: book.title, text: `${book.title} by ${book.author} — free on Audibook`, url: location.origin }).catch(() => {});

  const sittingMin = Math.min(habit.promise.minutes, Math.floor(todaySeconds(habit) / 60));
  const quizDone = completedQuizzes.includes(`${book.id}-${chapter.id}`);
  const progress = duration ? Math.min(1, currentTime / duration) : 0;
  const wave = bars(chapter.id);

  const transport = (
    <div className="flex items-center justify-between">
      <button onClick={cycleSpeed} aria-label={`Playback speed ${player.rate}×, tap to change`} className="w-13 h-12 rounded-2xl bg-[var(--surface)] text-sm font-extrabold">{player.rate}×</button>
      <button onClick={() => audioPlayer.skip(-15)} aria-label="Back 15 seconds" className="w-13 h-13 rounded-full flex items-center justify-center">
        <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" /><path d="M4.5 4v4.2h4.2" /><text x="12.3" y="15" fontSize="6.8" fontWeight="800" textAnchor="middle" fill="currentColor" stroke="none">15</text></svg>
      </button>
      <button onClick={togglePlay} aria-label={isPlaying ? "Pause" : "Play"} className="w-19 h-19 rounded-full bg-[#6D4AFF] text-white flex items-center justify-center active:scale-95 transition-transform" style={{ boxShadow: "0 14px 30px rgba(109,74,255,0.45)" }}>
        {isPlaying ? (
          <svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor" /><rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor" /></svg>
        ) : (
          <svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>
        )}
      </button>
      <button onClick={() => audioPlayer.skip(15)} aria-label="Forward 15 seconds" className="w-13 h-13 rounded-full flex items-center justify-center">
        <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" /><path d="M19.5 4v4.2h-4.2" /><text x="11.7" y="15" fontSize="6.8" fontWeight="800" textAnchor="middle" fill="currentColor" stroke="none">15</text></svg>
      </button>
      <button onClick={() => setSheet("sleep")} aria-label={sleep.mode === "off" ? "Sleep timer" : sleep.mode === "chapter" ? "Sleep timer: stops at the end of the chapter" : `Sleep timer: ${Math.ceil((sleep.remaining || 0) / 60)} minutes left`} className="relative w-13 h-12 rounded-2xl bg-[var(--surface)] flex items-center justify-center">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" /></svg>
        {sleep.mode !== "off" && <span className="absolute top-2 right-2.5 w-2 h-2 rounded-full bg-[var(--lamp-strong)]" style={{ boxShadow: "0 0 0 2px var(--surface)" }} />}
      </button>
    </div>
  );

  const sheets = (
    <>
      {sheet === "sleep" && <SleepSheet chapterTitle={chapter.title} chapterLeft={Math.max(0, duration - currentTime)} onClose={() => setSheet(null)} />}
      {sheet === "more" && (
        <Sheet title={book.title} onClose={() => setSheet(null)}>
          <div className="card overflow-hidden mb-2">
            {[
              { icon: BookOpen, label: "Read along", desc: hasText ? "Follow the text while you listen" : "Fetch the free text to follow along", on: openReadAlong },
              { icon: Bookmark, label: "Save this moment", desc: `Chapter ${index + 1} at ${clock(currentTime)}`, on: saveMoment },
              chapter.downloaded
                ? { icon: CloudOff, label: "Remove offline copy", desc: "Frees space; streams next time", on: () => { void removeDownload(chapter); setSheet(null); } }
                : { icon: Download, label: "Save this chapter offline", desc: chapter.audioSizeMB ? `About ${chapter.audioSizeMB} MB` : "Listen without internet", on: () => { download(chapter); setSheet(null); } },
              { icon: List, label: "All chapters", desc: `${savedCount} of ${book.chapters.length} saved offline`, on: () => { setSheet(null); setView("book"); } },
              ...("share" in navigator ? [{ icon: Share, label: "Share this book", desc: "Free for anyone, forever", on: () => { shareBook(); setSheet(null); } }] : []),
            ].map(({ icon: Icon, label, desc, on }, i) => (
              <button key={label} onClick={on} className={`w-full flex items-center gap-3 p-3.5 text-left ${i ? "border-t border-[var(--line)]" : ""}`}>
                <span className="w-10 h-10 rounded-xl bg-[var(--raised)] flex items-center justify-center shrink-0"><Icon className="w-5 h-5" /></span>
                <span className="min-w-0"><span className="block text-[15px] font-extrabold">{label}</span><span className="block text-xs muted">{desc}</span></span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );

  // ---------- Read along ----------
  if (view === "read" && hasText) {
    return (
      <>
        <Reader
          book={book}
          chapterIndex={index}
          onChapter={(i) => playChapter(i)}
          onBack={() => setView("player")}
          backLabel="Player"
          onOpenQuiz={onOpenQuiz}
          along={{ currentTime, duration, playing: isPlaying, seek: (t) => (bound ? audioPlayer.seek(t) : void audioPlayer.playChapter(book, index, true)), controls: transport }}
        />
        {sheets}
      </>
    );
  }

  // ---------- Book page ----------
  if (view === "book") {
    const list = showAll ? book.chapters : book.chapters.slice(Math.max(0, index - 1), Math.max(0, index - 1) + 5);
    return (
      <div className="h-full flex flex-col bg-[var(--ground)] text-[var(--ink)]">
        <header className="shrink-0 flex items-center justify-between px-4 pt-safe-header pb-2">
          <button onClick={() => (cameFromShelf ? onBack() : setView("player"))} className="flex items-center gap-1 h-11 pr-3 font-bold text-[15px]">
            <ChevronLeft className="w-5 h-5" /> {cameFromShelf ? "Shelf" : "Player"}
          </button>
          <div className="flex gap-1">
            <button aria-pressed={favourite} aria-label={favourite ? "Remove from favourites" : "Add to favourites"} onClick={() => setHabit((s) => ({ favourites: favourite ? s.favourites.filter((x) => x !== book.id) : [...s.favourites, book.id] }))} className="w-11 h-11 rounded-2xl flex items-center justify-center">
              <Heart className="w-5.5 h-5.5" style={favourite ? { fill: "#E8577D", color: "#E8577D" } : undefined} />
            </button>
            {"share" in navigator && <button aria-label="Share this audiobook" onClick={shareBook} className="w-11 h-11 rounded-2xl flex items-center justify-center"><Share className="w-5 h-5" /></button>}
          </div>
        </header>
        <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-10">
          <div className="flex justify-center pt-2">
            <div className="relative w-[150px] h-[218px] rounded-[4px_12px_12px_4px] overflow-hidden" style={{ boxShadow: "0 28px 50px var(--shadow)" }}>
              <BookCover book={book} className="w-full h-full" />
            </div>
          </div>
          <section className="text-center mt-5">
            <p className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-[var(--teal-bg)] text-[var(--teal-ink)] text-xs font-extrabold"><Mic className="w-3.5 h-3.5" /> Human narrated</p>
            <h1 className="serif text-[30px] font-bold leading-tight tracking-tight mt-3">{book.title}</h1>
            <p className="text-[15px] font-bold text-[var(--soft)] mt-1">{book.author}</p>
            <p className="text-[13px] font-semibold text-[var(--ink3)] mt-0.5">Read by LibriVox volunteers</p>
          </section>
          <div className="grid grid-cols-3 gap-2 mt-5">
            {[[String(book.chapters.length), "Chapters"], [hours(totalSeconds), "Listening"], ["Free", "Public domain"]].map(([v, l]) => (
              <div key={l} className="card !rounded-[20px] py-3 text-center"><p className="serif text-xl font-bold">{v}</p><p className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--ink3)]">{l}</p></div>
            ))}
          </div>
          <div className="flex gap-2.5 mt-4">
            <button className="btn-primary flex-1" onClick={() => playChapter(index)}>{bound && isPlaying ? "Back to the player" : `Resume chapter ${index + 1}`}</button>
            <button onClick={downloadAll} disabled={savedCount === book.chapters.length} aria-label={`Save all ${book.chapters.length} chapters offline${totalMB ? `, about ${totalMB} megabytes` : ""}`} className="btn-quiet !w-13 !px-0 disabled:opacity-50">
              {savedCount === book.chapters.length ? <Check className="w-5 h-5 text-[var(--teal-ink)]" /> : Object.keys(downloadPercent).length ? <Loader2 className="w-5 h-5 animate-spin" /> : <Download className="w-5 h-5" />}
            </button>
          </div>
          <p className="text-xs text-center text-[var(--ink3)] mt-2">{savedCount === book.chapters.length ? "Every chapter is saved for offline" : `Save every chapter for offline${totalMB ? ` · about ${totalMB} MB` : ""}`}</p>
          {shownError && <p role="alert" className="text-[13px] font-bold text-[#C2416A] mt-3 text-center">{shownError}</p>}
          {book.chapters.some((c) => c.quiz.length) && (
            <div className="mt-4 p-4 rounded-3xl bg-[var(--hl)] flex gap-3 text-[13px] leading-relaxed text-[var(--soft)]"><HelpCircle className="w-5 h-5 shrink-0 text-[var(--gold)]" /><p><strong className="text-[var(--ink)]">A quiz after every chapter.</strong> Answer from memory, earn XP, keep your lamp lit.</p></div>
          )}
          {book.description && (
            <section className="mt-5"><h2 className="serif text-xl font-semibold">About this book</h2><p className="text-sm leading-relaxed text-[var(--soft)] mt-2">{book.description}</p></section>
          )}
          <section className="mt-6">
            <div className="flex items-baseline justify-between"><h2 className="serif text-xl font-semibold">Chapters</h2><span className="text-xs font-bold text-[var(--ink3)]">{savedCount} of {book.chapters.length} saved</span></div>
            <ol className="flex flex-col gap-2 mt-3">
              {list.map((c) => {
                const i = book.chapters.indexOf(c);
                const now = i === index;
                const pct = downloadPercent[c.id];
                return (
                  <li key={c.id} className="flex items-stretch gap-2">
                    <button onClick={() => playChapter(i)} className="flex-1 min-w-0 flex items-center gap-3 p-3.5 rounded-[18px] text-left border" style={{ background: now ? "var(--raised)" : "var(--surface)", borderColor: now ? "var(--lamp-strong)" : "var(--line)" }}>
                      <span className="w-6 text-sm font-extrabold shrink-0" style={{ color: now ? "var(--lamp-ink)" : "var(--link)" }}>{i + 1}</span>
                      <span className="flex-1 min-w-0 text-sm font-bold truncate">{c.title}</span>
                      <span className="text-xs font-extrabold shrink-0" style={{ color: now ? "var(--lamp-ink)" : c.downloaded ? "var(--teal-ink)" : "var(--ink3)" }}>
                        {now ? (isPlaying ? "Playing" : "Up next") : c.downloaded ? "Offline" : pct !== undefined ? `${pct}%` : hours(c.duration || 0)}
                      </span>
                    </button>
                    {!c.downloaded && pct === undefined && (
                      <button aria-label={`Save chapter ${i + 1} offline`} onClick={() => download(c)} className="w-11 rounded-[14px] bg-[var(--surface)] border border-[var(--line)] flex items-center justify-center"><Download className="w-4 h-4" /></button>
                    )}
                  </li>
                );
              })}
            </ol>
            {book.chapters.length > 5 && (
              <button onClick={() => setShowAll(!showAll)} className="w-full mt-3 h-11 text-sm font-extrabold text-[var(--link)]">{showAll ? "Show fewer" : `Show all ${book.chapters.length} chapters`}</button>
            )}
          </section>
          <button onClick={() => confirm(`Remove "${book.title}" and its offline audio from your shelf?`) && onDelete()} className="w-full mt-4 h-11 text-sm font-extrabold text-[#C2416A] flex items-center justify-center gap-2"><Trash2 className="w-4 h-4" /> Remove from shelf</button>
        </div>
        {sheets}
      </div>
    );
  }

  // ---------- Now playing ----------
  return (
    <div className="h-full relative overflow-hidden flex flex-col bg-[var(--ground)] text-[var(--ink)]">
      <div aria-hidden="true" className="absolute left-1/2 top-[calc(env(safe-area-inset-top,0px)+248px)] pointer-events-none">
        <span className="absolute w-[420px] h-[420px] -ml-[210px] -mt-[210px] rounded-full border border-[var(--line)] opacity-60" />
        <span className="absolute w-[330px] h-[330px] -ml-[165px] -mt-[165px] rounded-full border border-[var(--line)]" />
        <span className="absolute w-[250px] h-[250px] -ml-[125px] -mt-[125px] rounded-full bg-[var(--raised)]" />
      </div>

      <header className="relative shrink-0 flex items-center justify-between px-4 pt-safe-header">
        <button onClick={onBack} aria-label="Close player" className="w-11 h-11 rounded-2xl flex items-center justify-center"><ChevronDown className="w-6 h-6" /></button>
        <button onClick={() => setView("book")} className="flex flex-col items-center gap-0.5 min-w-0 px-2">
          <span className="text-[11px] font-extrabold tracking-[0.12em] uppercase text-[var(--ink3)]">Playing from</span>
          <span className="serif italic font-semibold text-base truncate max-w-[220px]">{book.title}</span>
        </button>
        <button onClick={() => setSheet("more")} aria-label="More options" className="w-11 h-11 rounded-2xl flex items-center justify-center"><MoreHorizontal className="w-6 h-6" /></button>
      </header>

      <div className="relative flex-1 min-h-0 flex flex-col justify-evenly">
        <div className="flex justify-center pt-4">
          <div className="relative rounded-[4px_12px_12px_4px] overflow-hidden" style={{ width: "min(180px, 22dvh)", aspectRatio: "180 / 262", boxShadow: "0 34px 60px var(--shadow)" }}>
            <BookCover book={book} className="w-full h-full" />
            <div className="absolute inset-y-0 left-0 w-[7%] bg-black/25" />
            <div className="absolute top-0 right-[13%] w-3.5 h-13 bg-[var(--lamp)]" style={{ clipPath: "polygon(0 0,100% 0,100% 100%,50% 80%,0 100%)" }} />
          </div>
        </div>

        <section className="text-center px-6">
          <h1 className="serif text-[28px] font-bold tracking-tight leading-tight">Chapter {index + 1}</h1>
          <p className="text-[15px] font-bold text-[var(--soft)] mt-1.5 line-clamp-1">{chapter.title}</p>
          <p className="text-[13px] font-semibold text-[var(--ink3)] mt-0.5 line-clamp-1">{book.author} · read by LibriVox volunteers</p>
        </section>

        <section aria-label="Playback position" className="px-5">
          <div
            ref={waveRef}
            role="slider"
            tabIndex={0}
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(currentTime)}
            aria-valuetext={`${clock(currentTime)} of ${clock(duration)}`}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); seekFromPointer(e.clientX); }}
            onPointerMove={(e) => e.buttons && seekFromPointer(e.clientX)}
            onKeyDown={(e) => { if (e.key === "ArrowRight") audioPlayer.skip(15); if (e.key === "ArrowLeft") audioPlayer.skip(-15); }}
            className="relative h-11 flex items-center justify-between touch-none cursor-pointer"
          >
            {wave.map((h, i) => (
              <span key={i} aria-hidden="true" className="w-[3px] rounded-sm" style={{ height: h, background: i / wave.length < progress ? "var(--lamp-strong)" : "var(--line2)" }} />
            ))}
            <span aria-hidden="true" className="absolute top-1/2 w-4 h-4 -mt-2 -ml-2 rounded-full bg-[var(--ink)]" style={{ left: `${progress * 100}%`, boxShadow: "0 0 0 4px color-mix(in srgb, var(--ink) 12%, transparent)" }} />
          </div>
          <div className="flex justify-between mt-2 text-xs font-bold text-[var(--ink3)] tabular-nums">
            <span>{clock(currentTime)}</span>
            <span>−{clock(duration - currentTime)}</span>
          </div>
        </section>

        <div className="px-4">{transport}</div>

        <div className="px-5 grid grid-cols-4 gap-2">
          {offline ? (
            <span className="h-14 rounded-2xl bg-[var(--teal-bg)] text-[var(--teal-ink)] text-xs font-extrabold flex flex-col items-center justify-center gap-1"><Check className="w-4 h-4" /> Offline</span>
          ) : (
            <button onClick={() => download(chapter)} disabled={downloadPercent[chapter.id] !== undefined} className="h-14 rounded-2xl bg-[var(--surface)] text-xs font-extrabold flex flex-col items-center justify-center gap-1">
              {downloadPercent[chapter.id] !== undefined ? <><Loader2 className="w-4 h-4 animate-spin" /> {downloadPercent[chapter.id]}%</> : <><Download className="w-4 h-4" /> Save</>}
            </button>
          )}
          <button onClick={() => setView("book")} className="h-14 rounded-2xl bg-[var(--surface)] text-xs font-extrabold flex flex-col items-center justify-center gap-1"><List className="w-4 h-4" /> Chapters</button>
          {hasText || textState !== "none" ? (
            <button onClick={openReadAlong} className="h-14 rounded-2xl bg-[var(--surface)] text-xs font-extrabold flex flex-col items-center justify-center gap-1">
              {textState === "loading" ? <Loader2 className="w-4 h-4 animate-spin" /> : <BookOpen className="w-4 h-4" />} Read along
            </button>
          ) : null}
          <button onClick={() => onOpenQuiz(chapter)} disabled={!chapter.quiz.length} className="h-14 rounded-2xl bg-[var(--surface)] text-xs font-extrabold flex flex-col items-center justify-center gap-1 disabled:opacity-45">
            {quizDone ? <Check className="w-4 h-4" /> : <HelpCircle className="w-4 h-4" />} Quiz
          </button>
        </div>

        <div className="mx-5 mb-2 flex items-center gap-3 py-2.5 pl-2.5 pr-3.5 rounded-[18px] bg-[var(--surface)] border border-[var(--line)]">
          <span className="w-10 h-10 shrink-0 rounded-[13px] bg-[#6D4AFF] flex items-center justify-center">
            <svg width="32" height="32" viewBox="0 0 100 100" fill="none" aria-hidden="true">
              <path d="M27 47L31 15L54 32Z" fill="#FFFFFF" /><path d="M73 47L69 15L46 32Z" fill="#FFFFFF" />
              <path d="M50 27C74 27 85 43 85 58C85 78 69 90 50 90C31 90 15 78 15 58C15 43 26 27 50 27Z" fill="#FFFFFF" />
              <path d="M30 58Q38 52 46 58" stroke="#1B1235" strokeWidth="4" strokeLinecap="round" /><path d="M54 58Q62 52 70 58" stroke="#1B1235" strokeWidth="4" strokeLinecap="round" />
              <path d="M46 70L54 70L50 75.5Z" fill="#FF7A45" /><path d="M13 60C8 25 92 25 87 60" stroke="#00B3A4" strokeWidth="7.5" strokeLinecap="round" />
              <rect x="5" y="49" width="16" height="27" rx="8" fill="#00B3A4" /><rect x="79" y="49" width="16" height="27" rx="8" fill="#00B3A4" />
            </svg>
          </span>
          <p role="status" className="text-[13px] leading-snug text-[var(--soft)]">
            {note || shownError || textState === "none" ? (
              <span className={shownError ? "text-[#C2416A] font-bold" : ""}>{note || shownError || "No free text matches this recording, so read along isn't available for it."}</span>
            ) : (
              <>
                Tonight's sitting: <strong className="text-[var(--lamp-ink)] font-extrabold">{sittingMin} of {habit.promise.minutes} min</strong>.{" "}
                {sleep.mode === "chapter" ? "Audi stops at the end of the chapter." : sleep.mode !== "off" ? `Audi stops in ${Math.ceil((sleep.remaining || 0) / 60)} min.` : offline ? "This chapter plays without internet." : "Save it offline to listen anywhere."}
              </>
            )}
          </p>
        </div>
      </div>
      {sheets}
    </div>
  );
}
