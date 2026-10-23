import { motion } from "motion/react";
import { X } from "lucide-react";
import { SwitchRow } from "./ui";
import { useHabit, setHabit, todaySeconds, targetSeconds } from "../../lib/habit";
import { useSleep, setSleep, requestShakePermission, SleepMode } from "../../lib/sleepTimer";

const OPTIONS: Array<[SleepMode, string]> = [["off", "Off"], ["15", "15 min"], ["30", "30 min"], ["45", "45 min"], ["sitting", "End of sitting"], ["chapter", "End of chapter"]];

export default function SleepSheet({ chapterTitle, chapterLeft, onClose }: { chapterTitle: string; chapterLeft: number; onClose: () => void }) {
  const h = useHabit();
  const { mode } = useSleep();
  const sittingLeft = Math.max(1, Math.round((targetSeconds(h) - todaySeconds(h)) / 60));
  const summary: Record<SleepMode, string> = {
    off: "Playback continues until you pause it.",
    "5": "Stops in 5 minutes.",
    "15": "Stops in 15 minutes.",
    "30": "Stops in 30 minutes.",
    "45": "Stops in 45 minutes.",
    sitting: `Stops when tonight's ${h.promise.minutes}-minute sitting is done — ${sittingLeft} minutes from now.`,
    chapter: `Stops when ${chapterTitle} ends${chapterLeft > 0 ? ` — about ${Math.max(1, Math.round(chapterLeft / 60))} minutes from now` : ""}.`,
  };
  const flag = (key: keyof typeof h.sleep) => async (v: boolean) => {
    if (key === "shake" && v && !(await requestShakePermission())) return;
    setHabit((s) => ({ sleep: { ...s.sleep, [key]: v } }));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button aria-label="Close sleep timer" className="absolute inset-0 bg-[rgba(31,26,21,0.42)]" onClick={onClose} />
      <motion.section role="dialog" aria-modal="true" aria-labelledby="sleep-title" initial={{ y: 400 }} animate={{ y: 0 }} transition={{ type: "spring", damping: 26, stiffness: 260 }}
        className="relative w-full max-w-[412px] rounded-t-[30px] bg-[var(--ground)] text-[var(--ink)] px-5 pt-3 pb-safe-bar" style={{ boxShadow: "0 -20px 50px var(--shadow)" }}>
        <div className="w-10 h-1.5 mx-auto rounded-full bg-[var(--line2)]" />
        <div className="flex items-start justify-between gap-3 mt-4">
          <div>
            <h2 id="sleep-title" className="serif text-2xl font-bold">Sleep timer</h2>
            <p className="text-[13px] font-semibold muted mt-1">{h.routines.bed ? "Part of your bedtime routine" : "Drift off without losing your place"}</p>
          </div>
          <button aria-label="Close" onClick={onClose} className="w-11 h-11 rounded-2xl bg-[var(--raised)] flex items-center justify-center"><X className="w-4.5 h-4.5" /></button>
        </div>
        <div role="radiogroup" aria-label="Stop playing after" className="grid grid-cols-3 gap-2 mt-4.5">
          {OPTIONS.map(([id, label]) => (
            <button key={id} role="radio" aria-checked={mode === id} onClick={() => setSleep(id)} className="chip !rounded-2xl h-14 !px-1.5 text-sm !font-extrabold leading-tight">{label}</button>
          ))}
        </div>
        <p className="text-[13px] font-semibold text-[var(--soft)] mt-3 px-0.5">{summary[mode]}</p>
        <div className="card !rounded-[20px] px-4 mt-4.5 divide-y divide-[var(--line)]">
          <SwitchRow title="Fade out gently" desc="Lowers the volume over the last 30 seconds." on={h.sleep.fade} onChange={flag("fade")} />
          <SwitchRow title="Shake for 10 more minutes" desc="Still awake? Shake your phone — no need to unlock it." on={h.sleep.shake} onChange={flag("shake")} />
          <SwitchRow title="Rewind when I come back" desc="Jumps back 10 seconds after a long pause, so you never lose the thread." on={h.sleep.rewind} onChange={flag("rewind")} />
        </div>
        <button className="btn-primary w-full mt-4.5 mb-2" onClick={onClose}>{mode === "off" ? "Done" : "Set timer"}</button>
      </motion.section>
    </div>
  );
}
