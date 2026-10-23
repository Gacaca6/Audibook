import { Footprints, Shirt, Bus, Moon, Lightbulb } from "lucide-react";
import { SubScreen, Title, Switch } from "./ui";
import { useHabit, setHabit, RoutineId } from "../../lib/habit";

export const ROUTINES: Array<{ id: RoutineId; name: string; when: string; icon: typeof Moon; tags: string[] }> = [
  { id: "walk", name: "Walking", when: "Out for a walk", icon: Footprints, tags: ["Plays at 1.1× speed", "Keeps playing in your pocket", "Lock-screen controls"] },
  { id: "chores", name: "Chores", when: "Washing up, folding, tidying", icon: Shirt, tags: ["Stops after 30 minutes", "Lock-screen controls"] },
  { id: "commute", name: "Commute", when: "Bus, train, or car", icon: Bus, tags: ["Saves the next two chapters for offline", "Works with no signal"] },
  { id: "bed", name: "Bedtime", when: "Your nightly sitting", icon: Moon, tags: ["Stops at the end of the chapter", "Fades out gently"] },
];

export default function Routines({ onBack }: { onBack: () => void }) {
  const { routines } = useHabit();
  const count = Object.values(routines).filter(Boolean).length;
  return (
    <SubScreen back="Back" onBack={onBack} aside={<span className="text-[13px] font-bold text-[var(--ink3)]">{count} on</span>}>
      <Title sub="Tie your story to something you already do. The walk gets nicer, and the book gets listened to. Turned-on routines appear on Discover.">Listen while…</Title>
      <ul className="flex flex-col gap-2.5 mt-5">
        {ROUTINES.map(({ id, name, when, icon: Icon, tags }) => {
          const on = routines[id];
          return (
            <li key={id} className="card p-4" style={{ borderWidth: 2, borderColor: on ? "#6D4AFF" : "var(--line)" }}>
              <div className="flex items-center gap-3.5">
                <span className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${on ? "bg-[var(--teal-bg)] text-[var(--teal-ink)]" : "bg-[var(--raised)] text-[var(--ink3)]"}`}><Icon className="w-6 h-6" /></span>
                <span className="flex-1 min-w-0">
                  <span className="block serif text-[19px] font-bold">{name}</span>
                  <span className="block text-xs font-semibold muted">{when}</span>
                </span>
                <Switch on={on} label={`${name} routine`} onChange={(v) => setHabit((s) => ({ routines: { ...s.routines, [id]: v } }))} />
              </div>
              <ul className={`flex flex-wrap gap-1.5 mt-3 ${on ? "" : "opacity-55"}`}>
                {tags.map((t) => <li key={t} className="h-7 px-2.5 rounded-full bg-[var(--raised)] text-[var(--soft)] text-xs font-bold flex items-center">{t}</li>)}
              </ul>
            </li>
          );
        })}
      </ul>
      <section className="mt-3.5 p-4 rounded-3xl bg-[var(--hl)] flex gap-3">
        <Lightbulb className="w-5 h-5 text-[var(--gold)] shrink-0 mt-0.5" />
        <p className="text-[13px] leading-relaxed text-[var(--soft)]"><strong className="text-[var(--ink)]">Save the gripping one.</strong> Keep your most exciting book for the walk or the chores you put off — wanting the next chapter becomes the reason to go.</p>
      </section>
    </SubScreen>
  );
}
