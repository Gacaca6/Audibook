import { ChevronRight, Headphones, HelpCircle, Library, Star, Sparkles, Check } from "lucide-react";
import AudiMascot from "../AudiMascot";
import { getSavedWords, dueWords } from "../../lib/dictionary";
import { Flame } from "./ui";
import { Book, UserProfile } from "../../types";
import {
  useHabit, setHabit, strength, strengthSeries, nightsThisWeek, bestRun, totalSeconds, isKept,
  dayKey, addDays, weekStart, levelFor, formatMinutes, Theme,
} from "../../lib/habit";

export type HabitScreen = "promise" | "routines" | "swap" | "quotes" | "words";
const PLATE_ICONS: Record<string, typeof Star> = { "first-listen": Headphones, "quiz-master": HelpCircle, "shelf-builder": Library, "perfect-score": Star, "xp-scholar": Sparkles };
const LAMPS = ["#FFB547", "#FF8F6B", "#7FE0C8", "#C9B8FF"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function finishEstimate(book: Book | undefined, fromChapter: number, minutes: number, nights: number): string | null {
  if (!book) return null;
  const left = book.chapters.slice(fromChapter).reduce((a, c) => a + (c.duration || 0), 0);
  if (!left) return null;
  const date = addDays(new Date(), Math.ceil(left / ((minutes * 60 * nights) / 7)));
  const part = date.getDate() <= 10 ? "early" : date.getDate() <= 20 ? "mid" : "late";
  return `${part} ${MONTHS[date.getMonth()]}${date.getFullYear() !== new Date().getFullYear() ? ` ${date.getFullYear()}` : ""}`;
}

export default function Journey({ profile, books, onOpen }: { profile: UserProfile; books: Book[]; onOpen: (s: HabitScreen) => void }) {
  const h = useHabit();
  const { level, name, floor, next } = levelFor(profile.xp);
  const pct = strength(h);
  const series = strengthSeries(h, 30);
  const top = Math.max(0.01, ...series);
  const week = nightsThisWeek(h);
  const today = dayKey();
  const monday = weekStart();
  const now = new Date();
  const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const lead = (firstOfMonth.getDay() + 6) % 7;
  let monthSeconds = 0;
  const cells = Array.from({ length: Math.ceil((lead + daysInMonth) / 7) * 7 }, (_, i) => {
    const d = i - lead + 1;
    if (d < 1 || d > daysInMonth) return null;
    const key = dayKey(new Date(now.getFullYear(), now.getMonth(), d));
    const s = h.days[key] || 0;
    monthSeconds += s;
    return { d, key, s, future: key > today };
  });
  const target = h.promise.minutes * 60;
  const heat = (s: number) =>
    s >= target * 2 ? "var(--lamp-strong)" : s >= target ? "color-mix(in srgb, var(--lamp) 70%, var(--raised))" : s > 0 ? "color-mix(in srgb, var(--lamp) 32%, var(--raised))" : "var(--raised)";
  const current = books.find((b) => b.id === h.lastListen?.bookId);
  const finish = finishEstimate(current, h.lastListen?.chapterIndex || 0, h.promise.minutes, h.promise.nights);
  const tools: Array<[HabitScreen, string, string]> = [
    ["promise", "Reading promise", `${h.promise.minutes} minutes, ${h.promise.nights} nights a week`],
    ["routines", "Listen while…", `${Object.values(h.routines).filter(Boolean).length} routines on`],
    ["swap", "Swap the scroll", "Open Audibook instead of a scrolling app"],
    ["quotes", "Saved lines", `${h.quotes.length} saved · one comes back each day`],
    ["words", "My words", (() => { const n = getSavedWords().length, d = dueWords().length; return n ? `${n} saved · ${d ? `${d} to review today` : "all reviewed"}` : "Flashcards from words you look up"; })()],
  ];

  return (
    <div className="h-full flex flex-col text-[var(--ink)]">
      <header className="shrink-0 flex items-center justify-between px-5 pt-safe-header pb-3">
        <h1 className="serif text-[28px] font-bold tracking-tight">Journey</h1>
        {h.promise.showGoals && <span className="h-8 px-3 rounded-full bg-[var(--surface)] border border-[var(--line)] text-xs font-extrabold flex items-center">{profile.xp.toLocaleString()} XP</span>}
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-6 flex flex-col gap-3.5">
      <section className="flex flex-col items-center text-center pt-2">
        <div className="relative w-23 h-23 rounded-[30px] bg-[#6D4AFF] flex items-center justify-center shadow-[0_18px_40px_rgba(109,74,255,0.4)]">
          <AudiMascot mood="celebrating" className="w-20 h-20" />
          {h.promise.showGoals && <span className="absolute -bottom-2.5 left-1/2 -translate-x-1/2 h-6 px-2.5 rounded-full bg-[var(--lamp)] text-[#1A1206] text-[11px] font-extrabold tracking-wide flex items-center whitespace-nowrap">LEVEL {level}</span>}
        </div>
        <h2 className="serif text-[26px] font-bold tracking-tight mt-6">Your reading journey</h2>
        {h.promise.showGoals && (
          <>
            <p className="text-sm font-semibold muted mt-1">{name}{next ? ` · ${next - profile.xp} XP to level ${level + 1}` : ""}</p>
            <div className="w-full h-2.5 rounded-full bg-[var(--raised)] mt-3.5" role="img" aria-label={`${profile.xp} XP`}>
              <div className="h-full rounded-full bg-[#6D4AFF]" style={{ width: `${next ? ((profile.xp - floor) / (next - floor)) * 100 : 100}%` }} />
            </div>
            <div className="w-full flex justify-between text-xs font-bold text-[var(--ink3)] mt-1.5"><span>{profile.xp.toLocaleString()} XP</span>{next && <span>{next.toLocaleString()} XP</span>}</div>
          </>
        )}
      </section>

      <section className="card p-5" aria-label="Habit strength">
        <div className="flex items-center gap-4.5">
          <div className="relative w-23 h-23 shrink-0 flex items-center justify-center" aria-hidden="true">
            <span className="absolute inset-0 rounded-full border-2 border-[var(--line)]" />
            <span className="absolute inset-2.5 rounded-full" style={{ background: `color-mix(in srgb, var(--lamp) ${10 + pct * 0.3}%, var(--surface))` }} />
            <span className="relative w-12 h-12 rounded-full flex items-center justify-center text-[#1A1206]" style={{ background: pct > 0 ? "var(--lamp)" : "var(--unlit)" }}><Flame className="w-6 h-6" /></span>
          </div>
          <div className="min-w-0">
            <p className="eyebrow">Habit strength</p>
            <p className="serif text-[34px] font-bold leading-none mt-1 text-[var(--lamp-ink)]">{pct}%</p>
            <p className="text-[13px] leading-snug text-[var(--soft)] mt-1.5">
              {pct >= 80 ? "Strong. This is part of who you are now." : pct > 0 ? "Growing. A missed night only dims your lamp a little — it never goes out." : "Keep tonight's promise to light your lamp."}
            </p>
          </div>
        </div>
        <div className="mt-4.5 h-13 flex items-end gap-[3px]" role="img" aria-label="Habit strength over the last 30 days">
          {series.map((v, i) => {
            const key = dayKey(addDays(new Date(), i - 29));
            return <span key={i} className="flex-1 rounded-sm" style={{ height: Math.max(6, (v / top) * 52), background: isKept(key, h) ? "var(--lamp-strong)" : "var(--line2)" }} />;
          })}
        </div>
        <div className="flex justify-between text-[11px] font-bold text-[var(--ink3)] mt-1.5"><span>30 days ago</span><span>Today</span></div>
      </section>

      <section className="card p-4.5">
        <div className="flex items-baseline justify-between">
          <h2 className="serif text-xl font-semibold"><span className="text-[var(--lamp-ink)]">{week} of {h.promise.nights}</span> nights this week</h2>
          <button onClick={() => onOpen("promise")} className="text-xs font-extrabold text-[var(--link)]">Edit promise</button>
        </div>
        <ol className="grid grid-cols-7 gap-1 mt-4">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, i) => {
            const key = dayKey(addDays(monday, i));
            const lit = isKept(key, h);
            const isToday = key === today;
            return (
              <li key={d} className="flex flex-col items-center gap-1.5" aria-label={`${d}${lit ? ", lamp lit" : isToday ? ", tonight" : ""}`}>
                <span className="w-9.5 h-9.5 rounded-full flex items-center justify-center border-2"
                  style={{ background: lit ? "var(--lamp)" : "transparent", borderColor: lit ? "var(--lamp)" : isToday ? "var(--lamp-strong)" : "var(--line)", borderStyle: isToday && !lit ? "dashed" : "solid", color: lit ? "#1A1206" : isToday ? "var(--lamp-ink)" : "var(--unlit)" }}>
                  <Flame />
                </span>
                <span className={`text-[11px] font-extrabold ${isToday ? "" : "text-[var(--ink3)]"}`}>{d}</span>
              </li>
            );
          })}
        </ol>
        <p className="text-[13px] leading-relaxed text-[var(--soft)] mt-3.5">
          {week >= h.promise.nights ? "This week's promise is kept. Anything more is a gift." : `${h.promise.nights - week} more ${h.promise.nights - week === 1 ? "night keeps" : "nights keep"} this week's promise. Rest nights are allowed.`}
          {bestRun(h) > 1 && ` Best run so far: ${bestRun(h)} nights.`}
        </p>
      </section>

      <section className="card p-4.5" aria-label={`Minutes listened in ${MONTHS[now.getMonth()]}`}>
        <div className="flex items-baseline justify-between">
          <h2 className="serif text-xl font-semibold">{MONTHS[now.getMonth()]}</h2>
          <span className="text-xs font-bold text-[var(--ink3)]">{formatMinutes(monthSeconds)} listened</span>
        </div>
        <div className="grid grid-cols-7 gap-1.5 mt-3.5" aria-hidden="true">
          {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i} className="text-center text-[10px] font-extrabold text-[var(--ink3)]">{d}</span>)}
          {cells.map((c, i) =>
            c ? (
              <span key={i} className="h-8.5 rounded-[9px] flex items-center justify-center text-[11px] font-extrabold"
                style={{ background: c.future ? "transparent" : heat(c.s), border: c.future ? "1px dashed var(--line2)" : "0", color: c.s >= target ? "#1A1206" : "var(--ink3)" }}>{c.d}</span>
            ) : <span key={i} />
          )}
        </div>
      </section>

      {finish && current && (
        <section className="flex items-center gap-3.5 p-4 rounded-3xl bg-[var(--raised)] border border-[var(--line2)]">
          <div className="w-11 h-16 rounded-[2px_6px_6px_2px] bg-[#6E2433] text-[#F6EAD3] serif italic font-bold text-xl flex items-center justify-center shrink-0">{current.title.charAt(0)}</div>
          <div className="min-w-0">
            <p className="eyebrow">At your pace</p>
            <p className="serif text-[17px] font-bold leading-snug mt-1">You'll finish {current.title} around {finish}</p>
            <p className="text-xs font-semibold muted mt-0.5">{h.promise.minutes} minutes, {h.promise.nights} nights a week</p>
          </div>
        </section>
      )}

      <section className="grid grid-cols-3 gap-2" aria-label="Totals">
        {[[formatMinutes(totalSeconds(h)), "Listened"], [String(Object.keys(h.days).filter((k) => isKept(k, h)).length), "Nights kept"], [String(profile.completedQuizzes.length), "Quizzes"]].map(([v, l]) => (
          <div key={l} className="card !rounded-[20px] py-3.5 px-2 text-center">
            <p className="serif text-[22px] font-bold">{v}</p>
            <p className="text-[11px] font-extrabold tracking-wide uppercase text-[var(--ink3)] mt-0.5">{l}</p>
          </div>
        ))}
      </section>

      <section className="pt-3">
        <div className="flex items-baseline justify-between px-1">
          <h2 className="serif text-xl font-semibold">Bookplates</h2>
          <span className="text-xs font-bold text-[var(--ink3)]">{profile.achievements.filter((a) => a.unlocked).length} of {profile.achievements.length} earned</span>
        </div>
        <ul className="grid grid-cols-2 gap-2.5 mt-3.5">
          {profile.achievements.map((a) => {
            const Icon = PLATE_ICONS[a.id] || Star;
            return (
              <li key={a.id} className={`relative card !rounded-[18px] p-3.5 pt-4 ${a.unlocked ? "" : "opacity-75"}`}>
                <div className="absolute inset-1.5 rounded-[14px] border pointer-events-none" style={{ borderColor: a.unlocked ? "color-mix(in srgb, var(--gold) 45%, transparent)" : "var(--line)" }} />
                <div className="relative flex flex-col items-start gap-2">
                  <span className="w-11 h-11 rounded-full flex items-center justify-center shadow-[inset_0_-3px_0_rgba(0,0,0,0.25)]" style={{ background: a.unlocked ? "#8C2B3A" : "var(--raised)", color: a.unlocked ? "#F6EAD3" : "var(--ink3)" }}><Icon className="w-5 h-5" /></span>
                  <span className="serif text-base font-bold">{a.title}</span>
                  <span className="text-xs muted leading-snug">{a.description}</span>
                  <span className="text-[11px] font-extrabold tracking-wide uppercase" style={{ color: a.unlocked ? "var(--gold)" : "var(--ink3)" }}>
                    {a.unlocked ? "Earned" : `${a.currentValue} / ${a.targetValue}`}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="card overflow-hidden" aria-label="Habit tools">
        {tools.map(([id, label, desc], i) => (
          <button key={id} onClick={() => onOpen(id)} className={`w-full flex items-center gap-3 min-h-14 px-4 py-2 text-left ${i ? "border-t border-[var(--line)]" : ""}`}>
            <span className="flex-1 min-w-0"><span className="block text-sm font-extrabold">{label}</span><span className="block text-xs muted mt-0.5">{desc}</span></span>
            <ChevronRight className="w-4 h-4 text-[var(--ink3)]" />
          </button>
        ))}
      </section>

      <section className="card p-4.5" aria-label="Appearance">
        <h2 className="eyebrow">Appearance</h2>
        <div role="radiogroup" aria-label="Theme" className="grid grid-cols-2 gap-2 mt-3">
          {(["cream", "black"] as Theme[]).map((t) => (
            <button key={t} role="radio" aria-checked={h.theme === t} onClick={() => setHabit({ theme: t })} className="chip !rounded-2xl h-12 capitalize">{t}</button>
          ))}
        </div>
        <p className="text-[13px] font-bold mt-4">Lamp colour</p>
        <div role="radiogroup" aria-label="Lamp colour" className="flex gap-3 mt-2">
          {LAMPS.map((c) => (
            <button key={c} role="radio" aria-checked={h.lamp === c} aria-label={`Lamp colour ${c}`} onClick={() => setHabit({ lamp: c })}
              className="w-11 h-11 rounded-full flex items-center justify-center text-[#1A1206]" style={{ background: c, boxShadow: h.lamp === c ? "0 0 0 3px var(--ground), 0 0 0 5px #6D4AFF" : "none" }}>
              {h.lamp === c && <Check className="w-5 h-5" />}
            </button>
          ))}
        </div>
      </section>
      </div>
    </div>
  );
}
