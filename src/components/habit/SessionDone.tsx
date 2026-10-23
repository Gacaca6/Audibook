import { motion } from "motion/react";
import { Bookmark } from "lucide-react";
import AudiMascot from "../AudiMascot";
import { useHabit, strength, nightsThisWeek } from "../../lib/habit";

interface Props {
  bookTitle?: string;
  chapterTitle?: string;
  hasQuiz: boolean;
  onQuiz: () => void;
  onSaveLine: () => void;
  onClose: () => void;
}

/** Shown once a night, the moment tonight's promised minutes are reached. */
export default function SessionDone({ bookTitle, chapterTitle, hasQuiz, onQuiz, onSaveLine, onClose }: Props) {
  const h = useHabit();
  const before = strength(h, false);
  const after = strength(h, true);
  const week = nightsThisWeek(h);
  const rows: Array<[string, React.ReactNode]> = [
    ["Habit strength", <><span className="text-[var(--ink3)]">{before}%</span> → <span className="text-[var(--lamp-ink)]">{after}%</span></>],
    ["This week's promise", <span className={week >= h.promise.nights ? "text-[var(--ok-ink)]" : ""}>{week} of {h.promise.nights}{week >= h.promise.nights ? " · kept" : ""}</span>],
  ];
  if (h.promise.showGoals) rows.push(["Earned", <span className="text-[var(--link)]">+25 XP</span>]);

  return (
    <motion.div role="dialog" aria-modal="true" aria-labelledby="done-title" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
      className="fixed inset-0 z-50 overflow-y-auto bg-[var(--ground)] text-[var(--ink)]">
      <div className="max-w-[412px] mx-auto min-h-full flex flex-col px-4 pt-safe-header pb-safe-bar">
        <div className="absolute left-1/2 top-10 w-90 h-90 -ml-45 rounded-full pointer-events-none" style={{ background: "radial-gradient(circle, color-mix(in srgb, var(--lamp) 35%, transparent) 0%, transparent 68%)" }} />
        <section className="relative flex flex-col items-center text-center pt-8">
          <motion.div initial={{ scale: 0.6 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 180, damping: 12 }}
            className="w-33 h-33 rounded-full bg-[var(--lamp)] flex items-center justify-center" style={{ boxShadow: "0 0 0 12px color-mix(in srgb, var(--lamp) 22%, transparent), 0 24px 50px var(--shadow)" }}>
            <div className="w-24 h-24 rounded-[30px] bg-[#6D4AFF] flex items-center justify-center"><AudiMascot mood="celebrating" className="w-20 h-20" /></div>
          </motion.div>
          <p className="eyebrow !text-[var(--lamp-ink)] mt-7">Tonight's lamp is lit</p>
          <h1 id="done-title" className="serif text-[32px] font-bold tracking-tight mt-1.5">Sitting complete</h1>
          <p className="text-[15px] muted leading-relaxed mt-2">
            {h.promise.minutes} minutes{bookTitle ? ` with ${bookTitle}` : ""}.{chapterTitle ? ` You're in ${chapterTitle}.` : ""}
          </p>
        </section>

        <section className="relative card px-4.5 mt-6.5">
          {rows.map(([label, value], i) => (
            <div key={label} className={`flex items-center justify-between gap-3 py-3.5 ${i ? "border-t border-[var(--line)]" : ""}`}>
              <span className="text-sm font-bold muted">{label}</span>
              <span className="text-[15px] font-extrabold">{value}</span>
            </div>
          ))}
        </section>

        <div className="relative mt-auto pt-8 flex flex-col gap-2.5">
          {hasQuiz && <button className="btn-primary" onClick={onQuiz}>One quick question about tonight</button>}
          <div className="flex gap-2.5">
            <button className="btn-quiet flex-1" onClick={onSaveLine}><Bookmark className="w-4.5 h-4.5" /> Save a line</button>
            <button className={`${hasQuiz ? "btn-quiet" : "btn-primary"} flex-1`} onClick={onClose}>{new Date().getHours() >= 18 ? "Goodnight" : "Done"}</button>
          </div>
          <p className="text-center text-xs text-[var(--ink3)] mt-1">Keep listening if you like — the promise is already kept.</p>
        </div>
      </div>
    </motion.div>
  );
}
