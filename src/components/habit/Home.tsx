import { useState } from "react";
import { WifiOff, ChevronRight, Check, X } from "lucide-react";
import AudiMascot from "../AudiMascot";
import BookCover from "../BookCover";
import Discover from "../Discover";
import { Flame } from "./ui";
import { ROUTINES } from "./Routines";
import { QUOTE_INKS, quoteSource } from "./Quotes";
import type { HabitScreen } from "./Journey";
import { Book, UserProfile } from "../../types";
import { useHabit, setHabit, strength, todaySeconds, targetSeconds, dayKey, weekStart, RoutineId } from "../../lib/habit";
import { setSleep } from "../../lib/sleepTimer";
import { getNotes } from "../../lib/reader";

const MOODS: Array<[string, string]> = [["Better habits", "self-help"], ["Spooky", "horror"], ["Adventure", "adventure"], ["Love stories", "romance"], ["Mysteries", "detective"], ["Short & sweet", "short stories"]];

interface Props {
  books: Book[];
  profile: UserProfile;
  online: boolean;
  initialSearch?: string | null;
  swapPrompt: boolean;
  onListen: (book: Book, chapterIndex: number) => void;
  onBookFetched: (book: Book) => void;
  onOpen: (s: HabitScreen) => void;
  onStartRoutine: (id: RoutineId) => void;
  onXP: (xp: number) => void;
  onOwnCopy: () => void;
}

export default function Home({ books, profile, online, initialSearch, swapPrompt, onListen, onBookFetched, onOpen, onStartRoutine, onXP, onOwnCopy }: Props) {
  const h = useHabit();
  const [query, setQuery] = useState<string | null>(initialSearch || null);
  const [showSwap, setShowSwap] = useState(swapPrompt);
  const [answer, setAnswer] = useState<number | null>(null);
  const today = dayKey();
  const hour = new Date().getHours();
  const monday = dayKey(weekStart());

  const current = books.find((b) => b.id === h.lastListen?.bookId) || books.find((b) => b.status === "ready");
  const chapterIndex = current && current.id === h.lastListen?.bookId ? Math.min(h.lastListen.chapterIndex, current.chapters.length - 1) : 0;
  const chapter = current?.chapters[chapterIndex];
  const done = todaySeconds(h);
  const target = targetSeconds(h);
  const kept = done >= target;

  // Recall: one question about the last chapter heard on an earlier day
  const recallBook = books.find((b) => b.id === h.lastListen?.bookId);
  const recallQ = recallBook?.chapters[h.lastListen?.chapterIndex ?? -1]?.quiz?.[0];
  const showRecall = !!recallQ && h.lastListen?.day !== today && (h.recallDay !== today || answer !== null);
  const answerRecall = (i: number) => {
    if (answer !== null || !recallQ) return;
    setAnswer(i);
    if (i === recallQ.correctOptionIndex) onXP(5);
    setHabit({ recallDay: today });
  };

  const lines = h.quotes.filter((q) => q.text);
  const quoteIdx = lines.length ? Math.floor(Date.now() / 86400000) % lines.length : -1;
  const quote = lines[quoteIdx];
  const routines = ROUTINES.filter((r) => h.routines[r.id]);

  return (
    <div className="h-full flex flex-col text-[var(--ink)]">
      <header className="shrink-0 flex items-center justify-between px-4 pt-safe-header pb-3 bg-[var(--ground)]">
        <div className="flex items-center gap-2.5">
          <span className="w-11 h-11 rounded-[14px] bg-[#6D4AFF] flex items-center justify-center"><AudiMascot mood="happy" className="w-10 h-10" /></span>
          <span className="serif text-lg font-bold">Audibook</span>
        </div>
        <div className="flex items-center gap-2">
          {!online && <span className="h-8 px-2.5 rounded-full bg-[var(--hl)] text-[var(--gold)] text-xs font-extrabold flex items-center gap-1"><WifiOff className="w-3.5 h-3.5" /> Offline</span>}
          <button onClick={() => onOpen("promise")} aria-label={`Habit strength ${strength(h)}%`} className="h-8 px-2.5 rounded-full bg-[var(--surface)] border border-[var(--line)] text-[var(--lamp-ink)] text-xs font-extrabold flex items-center gap-1"><Flame className="w-3.5 h-3.5" /> {strength(h)}%</button>
          {h.promise.showGoals && <span className="h-8 px-2.5 rounded-full bg-[var(--surface)] border border-[var(--line)] text-xs font-extrabold flex items-center">{profile.xp.toLocaleString()} XP</span>}
        </div>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-6 flex flex-col gap-4">
      <h1 className="serif text-[30px] font-bold leading-tight tracking-tight px-0.5">
        What shall we listen to {hour >= 17 || hour < 4 ? "tonight" : hour < 12 ? "this morning" : "today"}?
      </h1>

      {showSwap && current && (
        <section className="card p-4" style={{ borderWidth: 2, borderColor: "#6D4AFF" }}>
          <p className="serif text-lg font-bold">Five minutes of {current.title} first?</p>
          <div className="flex gap-2 mt-3">
            <button className="btn-primary flex-1 !min-h-11 text-sm" onClick={() => { setSleep("5"); setShowSwap(false); onListen(current, chapterIndex); }}>Listen 5 minutes</button>
            <button className="btn-quiet flex-1 !min-h-11 text-sm" onClick={() => setShowSwap(false)}>Not now</button>
          </div>
        </section>
      )}

      {new Date().getDay() === 1 && h.bannerWeek !== monday && (
        <section className="flex gap-3 items-start p-4 rounded-3xl bg-[var(--hl)]">
          <p className="flex-1 text-[13px] leading-relaxed text-[var(--soft)]"><strong className="text-[var(--ink)]">Monday — a fresh page.</strong> Last week is closed. {h.promise.nights} nights is this week's promise.</p>
          <button aria-label="Dismiss" onClick={() => setHabit({ bannerWeek: monday })} className="w-8 h-8 -m-1 flex items-center justify-center text-[var(--ink3)]"><X className="w-4 h-4" /></button>
        </section>
      )}

      {current && chapter && (
        <section className="card p-4" aria-label="Tonight's sitting">
          <p className="eyebrow">{kept ? "Promise kept tonight" : "Tonight's sitting"}</p>
          <div className="flex gap-3.5 mt-3">
            <BookCover book={current} className="w-16 h-22 rounded-lg shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="serif text-lg font-bold leading-snug line-clamp-1">{current.title}</p>
              <p className="text-xs font-semibold muted line-clamp-1">
                {current.hasFile
                  ? `${Math.round((getNotes(current.id).fraction || 0) * 100)}% read${getNotes(current.id).cfiLabel ? ` · ${getNotes(current.id).cfiLabel}` : ""}`
                  : `Chapter ${chapterIndex + 1} · ${chapter.title}`}
              </p>
              <p className="text-[13px] font-extrabold mt-2 text-[var(--lamp-ink)]">{Math.min(h.promise.minutes, Math.floor(done / 60))} of {h.promise.minutes} min</p>
              <div className="h-1.5 rounded-full bg-[var(--raised)] mt-1.5"><div className="h-full rounded-full bg-[var(--lamp-strong)]" style={{ width: `${Math.min(100, (done / target) * 100)}%` }} /></div>
            </div>
          </div>
          <button className="btn-primary w-full mt-3.5" onClick={() => onListen(current, chapterIndex)}>{kept ? "Keep listening" : done > 0 ? "Continue tonight's sitting" : `Start ${h.promise.minutes} minutes`}</button>
        </section>
      )}

      {routines.length > 0 && current && (
        <section aria-label="Listen while">
          <div className="flex items-baseline justify-between px-1">
            <h2 className="serif text-lg font-semibold">Listen while…</h2>
            <button onClick={() => onOpen("routines")} className="text-xs font-extrabold text-[var(--link)]">Edit</button>
          </div>
          <div className="flex gap-2 mt-2 overflow-x-auto scrollbar-none">
            {routines.map(({ id, name, icon: Icon }) => (
              <button key={id} onClick={() => onStartRoutine(id)} className="chip shrink-0 flex items-center gap-1.5 !bg-[var(--surface)]"><Icon className="w-4 h-4" /> {name}</button>
            ))}
          </div>
        </section>
      )}

      {showRecall && recallQ && (
        <section className="card p-4" aria-label="Remember last time?">
          <p className="eyebrow">Remember last time?</p>
          <p className="serif text-[17px] font-bold leading-snug mt-2">{recallQ.question}</p>
          <div className="flex flex-col gap-2 mt-3">
            {recallQ.options.map((o, i) => {
              const state = answer === null ? "" : i === recallQ.correctOptionIndex ? "ok" : i === answer ? "bad" : "";
              return (
                <button key={i} onClick={() => answerRecall(i)} disabled={answer !== null}
                  className="min-h-11 px-3.5 rounded-2xl border-2 text-left text-sm font-bold flex items-center justify-between gap-2"
                  style={{ borderColor: state === "ok" ? "#3CA98D" : state === "bad" ? "#D65C7C" : "var(--line)", background: state === "ok" ? "var(--teal-bg)" : "var(--ground)" }}>
                  {o} {state === "ok" && <Check className="w-4 h-4 text-[var(--teal-ink)]" />}
                </button>
              );
            })}
          </div>
          {answer !== null && <p className="text-xs muted mt-2.5">{answer === recallQ.correctOptionIndex ? `Remembered! ${h.promise.showGoals ? "+5 XP. " : ""}` : "Close — "}{recallQ.explanation}</p>}
        </section>
      )}

      {quote && (
        <button onClick={() => onOpen("quotes")} className="relative text-left rounded-3xl p-5" style={{ background: QUOTE_INKS[quoteIdx % QUOTE_INKS.length].bg, color: QUOTE_INKS[quoteIdx % QUOTE_INKS.length].ink }}>
          <span className="block text-[11px] font-extrabold tracking-widest uppercase opacity-80">A line you saved</span>
          <span className="block serif italic text-lg leading-snug mt-2">“{quote.text}”</span>
          <span className="flex items-center justify-between text-xs font-bold mt-3 opacity-90">{quoteSource(quote)} <ChevronRight className="w-4 h-4" /></span>
        </button>
      )}

      <section aria-label="Moods">
        <h2 className="serif text-lg font-semibold px-1">In the mood for…</h2>
        <div className="flex gap-2 mt-2 overflow-x-auto scrollbar-none">
          {MOODS.map(([label, q]) => <button key={label} onClick={() => setQuery(q)} disabled={!online} className="chip shrink-0 !bg-[var(--surface)] disabled:opacity-50">{label}</button>)}
        </div>
      </section>

      {online ? (
        <Discover shelfBookIds={books.map((b) => b.id)} initialQuery={query} onBookAdded={onBookFetched} onOwnCopy={onOwnCopy} />
      ) : (
        <div className="card p-5 text-center">
          <WifiOff className="w-7 h-7 mx-auto text-[var(--ink3)]" />
          <p className="font-extrabold mt-2">You're offline</p>
          <p className="text-sm muted mt-1">Finding new books needs internet. Everything on your shelf still plays.</p>
        </div>
      )}
      </div>
    </div>
  );
}
