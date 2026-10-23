import { Minus, Plus, CalendarPlus } from "lucide-react";
import { SubScreen, Title, SwitchRow } from "./ui";
import { useHabit, setHabit, CUES, PLACES, CUE_TIMES } from "../../lib/habit";

const SIZE_NOTES: Record<number, string> = {
  5: "Tiny on purpose. On good nights you can always keep going.",
  10: "About one short section of a chapter.",
  15: "Most people finish a classic in two to three months at this pace.",
  30: "A big promise. If it starts to slip, step down — that still counts.",
};
const DAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

/** A repeating calendar event: the phone's own calendar does the reminding, offline. */
function downloadReminder(minutes: number, cue: number, place: number, nights: number) {
  const [h, m] = CUE_TIMES[cue].split(":");
  const d = new Date();
  const stamp = (x: Date) => x.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const start = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}T${h}${m}00`;
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Audibook//Reading promise//EN", "BEGIN:VEVENT",
    `UID:audibook-promise-${Date.now()}@audibook`, `DTSTAMP:${stamp(d)}`, `DTSTART:${start}`, `DURATION:PT${minutes}M`,
    `RRULE:FREQ=WEEKLY;BYDAY=${DAYS.slice(0, nights).join(",")}`,
    `SUMMARY:Listen ${minutes} minutes with Audibook`,
    `DESCRIPTION:After I ${CUES[cue]}\\, I'll listen ${PLACES[place]}.\\nhttps://audibook-beta.vercel.app/?tab=continue`,
    "BEGIN:VALARM", "TRIGGER:PT0M", "ACTION:DISPLAY", "DESCRIPTION:Time for tonight's sitting", "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: "audibook-reading-promise.ics" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export default function ReadingPromise({ onBack }: { onBack: () => void }) {
  const { promise: p } = useHabit();
  const set = (patch: Partial<typeof p>) => setHabit((s) => ({ promise: { ...s.promise, ...patch } }));
  const chips = (list: string[], value: number, key: "cue" | "place", label: string) => (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2 mt-2">
      {list.map((c, i) => (
        <button key={c} role="radio" aria-checked={i === value} className="chip" onClick={() => set({ [key]: i })}>
          {c.charAt(0).toUpperCase() + c.slice(1)}
        </button>
      ))}
    </div>
  );

  return (
    <SubScreen back="Journey" onBack={onBack}>
      <Title sub="Small and specific beats big and vague. Pick a size you could keep on your worst day.">Your reading promise</Title>

      <section className="card p-4.5 mt-5">
        <h2 className="eyebrow">Each sitting</h2>
        <div role="radiogroup" aria-label="Minutes each sitting" className="grid grid-cols-4 gap-2 mt-3">
          {[5, 10, 15, 30].map((n) => (
            <button key={n} role="radio" aria-checked={p.minutes === n} onClick={() => set({ minutes: n })} className="chip !rounded-2xl h-15 flex flex-col items-center justify-center">
              <span className="serif text-xl font-bold leading-none">{n}</span>
              <span className="text-[11px] font-extrabold">min</span>
            </button>
          ))}
        </div>
        <p className="text-xs muted mt-2.5">{SIZE_NOTES[p.minutes]}</p>
      </section>

      <section className="card p-4.5 mt-3">
        <h2 className="eyebrow">When and where</h2>
        <p className="text-[15px] font-extrabold mt-3.5">After I…</p>
        {chips(CUES, p.cue, "cue", "After I")}
        <p className="text-[15px] font-extrabold mt-4">I'll listen…</p>
        {chips(PLACES, p.place, "place", "I'll listen")}
      </section>

      <section className="relative mt-3 rounded-3xl p-5.5 bg-[#6E2433] text-[#F6EAD3]" style={{ boxShadow: "0 18px 40px var(--shadow)" }}>
        <div className="absolute inset-2 border border-[#E7C48A] rounded-[17px] pointer-events-none" />
        <p className="relative text-[11px] font-extrabold tracking-widest uppercase text-[#E7C48A]">I promise myself</p>
        <p className="relative serif italic text-[21px] leading-snug mt-2">
          After I {CUES[p.cue]}, I'll listen {PLACES[p.place]} for {p.minutes} minutes, {p.nights} nights a week.
        </p>
      </section>

      <section className="card p-4 mt-3 flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-[15px] font-extrabold">Nights a week</p>
          <p className="text-xs muted mt-0.5">Rest nights are built in. Missing one never resets anything.</p>
        </div>
        <button aria-label="Fewer nights" onClick={() => set({ nights: Math.max(2, p.nights - 1) })} className="w-11 h-11 rounded-2xl bg-[var(--raised)] flex items-center justify-center"><Minus className="w-4 h-4" /></button>
        <span aria-live="polite" className="serif w-7 text-center text-2xl font-bold">{p.nights}</span>
        <button aria-label="More nights" onClick={() => set({ nights: Math.min(7, p.nights + 1) })} className="w-11 h-11 rounded-2xl bg-[var(--raised)] flex items-center justify-center"><Plus className="w-4 h-4" /></button>
      </section>

      <section className="card p-4.5 mt-3">
        <div className="flex items-center gap-3">
          <span className="w-11 h-11 rounded-2xl bg-[var(--teal-bg)] text-[var(--teal-ink)] flex items-center justify-center shrink-0"><CalendarPlus className="w-5 h-5" /></span>
          <div>
            <p className="text-[15px] font-extrabold">A gentle reminder</p>
            <p className="text-xs muted mt-0.5">Every evening at {CUE_TIMES[p.cue]}, around when you usually {CUES[p.cue]}.</p>
          </div>
        </div>
        <button className="btn-quiet w-full mt-3.5" onClick={() => downloadReminder(p.minutes, p.cue, p.place, p.nights)}>Add to my calendar</button>
        <p className="text-xs text-[var(--ink3)] mt-2">Your phone's own calendar does the reminding — it works offline and needs no account.</p>
      </section>

      <section className="card px-4.5 mt-3">
        <SwitchRow title="Show XP and goals" desc="Prefer it quiet? Turn this off and just listen." on={p.showGoals} onChange={(v) => set({ showGoals: v })} />
      </section>

      <button className="btn-primary w-full mt-5" onClick={onBack}>Keep this promise</button>
    </SubScreen>
  );
}
