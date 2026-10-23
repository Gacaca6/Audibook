import { useState } from "react";
import { Share, Play, Trash2, Bookmark } from "lucide-react";
import { SubScreen, Title } from "./ui";
import { useHabit, setHabit, SavedQuote } from "../../lib/habit";

export const QUOTE_INKS = [
  { bg: "#6E2433", foil: "#E7C48A", ink: "#F6EAD3" },
  { bg: "#2F5446", foil: "#E2CF9E", ink: "#F4EEDC" },
  { bg: "#7A3F2C", foil: "#F0D2A8", ink: "#F8EEE0" },
  { bg: "#2C4F59", foil: "#CFE0D8", ink: "#EEF3EF" },
];

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
export const quoteSource = (q: SavedQuote) => `${q.bookTitle} · ${q.chapterTitle}`;

/** Draw the quote card on a canvas and hand it to the share sheet (or download it). Nothing is uploaded. */
async function shareImage(q: SavedQuote, colors: (typeof QUOTE_INKS)[number]) {
  const c = document.createElement("canvas");
  c.width = c.height = 1080;
  const g = c.getContext("2d")!;
  g.fillStyle = colors.bg;
  g.fillRect(0, 0, 1080, 1080);
  g.strokeStyle = colors.foil;
  g.lineWidth = 3;
  g.strokeRect(48, 48, 984, 984);
  g.fillStyle = colors.ink;
  g.font = "italic 500 58px Georgia, serif";
  const words = `“${q.text}”`.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if (g.measureText(line + w).width > 860 && line) {
      lines.push(line.trim());
      line = "";
    }
    line += w + " ";
  }
  lines.push(line.trim());
  const shown = lines.slice(0, 11);
  let y = 540 - (shown.length * 80) / 2 + 40;
  for (const l of shown) {
    g.fillText(l, 110, y);
    y += 80;
  }
  g.font = "800 30px system-ui, sans-serif";
  g.fillText(quoteSource(q).toUpperCase().slice(0, 48), 110, 960);
  g.font = "italic 700 34px Georgia, serif";
  g.textAlign = "right";
  g.fillText("Audibook", 970, 960);
  const blob: Blob = await new Promise((r) => c.toBlob((b) => r(b!), "image/png"));
  const file = new File([blob], "audibook-quote.png", { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file] }).catch(() => {});
  } else {
    const url = URL.createObjectURL(blob);
    Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

export default function Quotes({ onBack, onListen }: { onBack: () => void; onListen: (bookId: string, chapterIndex: number) => void }) {
  const { quotes } = useHabit();
  const [pick, setPick] = useState(0);
  const chosen = quotes[Math.min(pick, quotes.length - 1)];
  const colors = QUOTE_INKS[Math.min(pick, quotes.length - 1) % QUOTE_INKS.length];
  const update = (id: string, text: string) => setHabit((s) => ({ quotes: s.quotes.map((q) => (q.id === id ? { ...q, text } : q)) }));
  const remove = (id: string) => setHabit((s) => ({ quotes: s.quotes.filter((q) => q.id !== id) }));

  return (
    <SubScreen back="Back" onBack={onBack} aside={<span className="text-[13px] font-bold text-[var(--ink3)]">{quotes.length} saved</span>}>
      <Title sub="Tap the bookmark while you listen to keep a line. One comes back to you each day, so the best parts stay with you.">Saved lines</Title>

      {!chosen ? (
        <div className="card p-6 mt-5 text-center">
          <Bookmark className="w-8 h-8 mx-auto text-[var(--ink3)]" />
          <p className="font-extrabold mt-2">No saved lines yet</p>
          <p className="text-sm muted mt-1">In the player, tap the bookmark when a line stays with you.</p>
        </div>
      ) : (
        <>
          <section className="relative mt-5 rounded-[26px] p-6" style={{ background: colors.bg, color: colors.ink, boxShadow: "0 22px 44px var(--shadow)" }}>
            <div className="absolute inset-2.5 rounded-[18px] border pointer-events-none" style={{ borderColor: colors.foil }} />
            {chosen.text ? (
              <p className="relative serif italic text-[23px] leading-snug">“{chosen.text}”</p>
            ) : (
              <textarea
                className="relative w-full bg-transparent serif italic text-[21px] leading-snug outline-none placeholder:opacity-70 resize-none"
                rows={4}
                placeholder="Type the line you heard…"
                onBlur={(e) => e.target.value.trim() && update(chosen.id, e.target.value.trim())}
                aria-label="The words of this line"
              />
            )}
            <div className="relative flex justify-between items-center gap-2 mt-4">
              <span className="text-xs font-extrabold tracking-wider uppercase">{quoteSource(chosen)}</span>
              <span className="serif italic text-[13px] font-bold">Audibook</span>
            </div>
          </section>
          <div className="flex gap-2.5 mt-3">
            <button className="btn-primary flex-1" disabled={!chosen.text} onClick={() => shareImage(chosen, colors)}><Share className="w-4.5 h-4.5" /> Share as an image</button>
            <button className="btn-quiet !w-13 !px-0" aria-label="Listen to this line in context" onClick={() => onListen(chosen.bookId, chosen.chapterIndex)}><Play className="w-5 h-5" /></button>
          </div>
          <p className="text-xs text-[var(--ink3)] mt-2 px-0.5">The image is made on your phone — nothing is uploaded.</p>

          <h2 className="serif text-xl font-semibold mt-7 px-1">All saved lines</h2>
          <ul className="flex flex-col gap-2 mt-3">
            {quotes.map((q, i) => (
              <li key={q.id} className="flex items-stretch gap-2">
                <button aria-pressed={i === pick} onClick={() => setPick(i)} className="card !rounded-[18px] flex-1 text-left flex gap-3.5 p-3.5" style={{ borderWidth: 2, borderColor: i === pick ? "#6D4AFF" : "var(--line)" }}>
                  <span className="w-2 h-10 rounded-sm shrink-0" style={{ background: QUOTE_INKS[i % QUOTE_INKS.length].bg }} />
                  <span className="min-w-0">
                    <span className="block serif italic text-base leading-snug">{q.text ? `“${q.text}”` : "Tap to add the words"}</span>
                    <span className="block text-xs font-bold muted mt-1.5">{quoteSource(q)} · {clock(q.time)}</span>
                  </span>
                </button>
                <button aria-label="Delete this line" onClick={() => remove(q.id)} className="w-11 rounded-2xl text-[var(--ink3)] flex items-center justify-center"><Trash2 className="w-4 h-4" /></button>
              </li>
            ))}
          </ul>
        </>
      )}
    </SubScreen>
  );
}
