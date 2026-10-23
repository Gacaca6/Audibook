import { useState } from "react";
import { Lock } from "lucide-react";
import { SubScreen, Title } from "./ui";

const LINK = "https://audibook-beta.vercel.app/?tab=continue";
const STEPS = {
  iphone: [
    ["Open the Shortcuts app", "Tap Automation, then New Automation, then App."],
    ["Pick the app you scroll", "Choose it, tick “Is Opened”, and set it to Run Immediately."],
    ["Add “Open URLs”", "Paste the link below. That's the whole shortcut."],
    ["Try it", "Open that app — Audibook appears with your story ready."],
  ],
  android: [
    ["Press and hold the Audibook icon", "A small menu appears with “Continue listening”."],
    ["Drag it to your home screen", "Put it where the scrolling app used to sit."],
    ["Move the scrolling app away", "One swipe further makes the habit easier to break."],
    ["Optional: a gentle limit", "Digital Wellbeing can set a daily timer on that app."],
  ],
};

export default function SwapScroll({ onBack, bookTitle }: { onBack: () => void; bookTitle?: string }) {
  const [phone, setPhone] = useState<"iphone" | "android">(/android/i.test(navigator.userAgent) ? "android" : "iphone");
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(LINK);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <SubScreen back="Journey" onBack={onBack}>
      <Title sub="Reach for a scrolling app, get offered five minutes of your story instead. You can always say no.">Swap the scroll</Title>

      <section className="mt-5 p-4.5 rounded-3xl bg-[var(--raised)] border border-[var(--line2)]">
        <p className="eyebrow">What you'll see</p>
        <div className="card mt-3 p-4">
          <p className="serif text-lg font-bold leading-snug">Five minutes of {bookTitle || "your book"} first?</p>
          <div className="flex gap-2 mt-3">
            <span className="btn-primary flex-1 !min-h-11 text-sm">Listen 5 minutes</span>
            <span className="btn-quiet flex-1 !min-h-11 text-sm muted">Not now</span>
          </div>
        </div>
      </section>

      <div role="tablist" aria-label="Your phone" className="grid grid-cols-2 gap-1 p-1 mt-5 rounded-2xl bg-[var(--raised)]">
        {(["iphone", "android"] as const).map((id) => (
          <button key={id} role="tab" aria-selected={phone === id} onClick={() => setPhone(id)} className={`h-10.5 rounded-xl font-extrabold text-sm ${phone === id ? "bg-[var(--surface)] text-[var(--ink)] shadow" : "muted"}`}>
            {id === "iphone" ? "iPhone" : "Android"}
          </button>
        ))}
      </div>
      <ol className="flex flex-col gap-2.5 mt-4">
        {STEPS[phone].map(([t, d], i) => (
          <li key={t} className="card !rounded-[20px] p-4 flex gap-3.5">
            <span className="w-7.5 h-7.5 rounded-full bg-[var(--teal-bg)] text-[var(--teal-ink)] text-sm font-extrabold flex items-center justify-center shrink-0">{i + 1}</span>
            <span><span className="block text-[15px] font-extrabold">{t}</span><span className="block text-[13px] muted mt-0.5 leading-snug">{d}</span></span>
          </li>
        ))}
      </ol>
      {phone === "iphone" && (
        <div className="mt-2.5 flex items-center gap-2.5 pl-4 pr-2 py-2 rounded-2xl bg-[var(--surface)] border border-dashed border-[var(--line2)]">
          <code className="flex-1 min-w-0 truncate text-xs text-[var(--soft)]">{LINK.replace("https://", "")}</code>
          <button onClick={copy} className="h-10 px-3.5 rounded-xl bg-[var(--raised)] font-extrabold text-[13px]">{copied ? "Copied" : "Copy"}</button>
        </div>
      )}
      <p className="mt-4.5 flex gap-2 text-xs text-[var(--ink3)] leading-relaxed">
        <Lock className="w-4 h-4 shrink-0 mt-0.5" /> Your phone runs this, not Audibook. Audibook never sees which apps you open, and it works without internet.
      </p>
    </SubScreen>
  );
}
