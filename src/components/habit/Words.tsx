import { useMemo, useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Trash2, RotateCcw, Check, BookA } from "lucide-react";
import { SubScreen, Title } from "./ui";
import { getSavedWords, dueWords, reviewWord, removeWord, SavedWord } from "../../lib/dictionary";

// "My words": flashcards made from words looked up while reading. Each card
// shows the word in the sentence where it was met; the definition is on the
// back. Answers move a word along Leitner boxes, so known words come back
// less and less often.

const BOX_LABELS = ["New", "Learning", "Learning", "Familiar", "Strong", "Mastered"];

function Highlighted({ sentence, word }: { sentence: string; word: string }) {
  const at = sentence.toLowerCase().indexOf(word.toLowerCase());
  if (!sentence || at < 0) return <>{sentence}</>;
  return (
    <>
      {sentence.slice(0, at)}
      <mark className="bg-[var(--hl-yellow)] text-inherit rounded px-0.5">{sentence.slice(at, at + word.length)}</mark>
      {sentence.slice(at + word.length)}
    </>
  );
}

export default function Words({ onBack }: { onBack: () => void }) {
  const [version, setVersion] = useState(0);
  const all = useMemo(() => getSavedWords(), [version]);
  const [queue, setQueue] = useState<SavedWord[]>(() => dueWords());
  const [flipped, setFlipped] = useState(false);
  const [studying, setStudying] = useState(false);
  const [done, setDone] = useState({ knew: 0, again: 0 });
  const card = queue[0];
  const mastered = all.filter((w) => (w.box ?? 0) >= 4).length;

  const answer = (knew: boolean) => {
    if (!card) return;
    reviewWord(card.word, knew);
    setDone((d) => (knew ? { ...d, knew: d.knew + 1 } : { ...d, again: d.again + 1 }));
    // missed cards go to the back of today's pile
    setQueue((q) => (knew ? q.slice(1) : [...q.slice(1), { ...card, box: 0 }]));
    setFlipped(false);
    setVersion((v) => v + 1);
  };

  return (
    <SubScreen back="Journey" onBack={onBack} aside={<span className="text-[13px] font-bold text-[var(--ink3)]">{all.length} words</span>}>
      <Title sub="Words you looked up while reading, in the sentence where you met them. Answer honestly — the ones you know come back less often.">My words</Title>

      {all.length === 0 ? (
        <section className="card p-6 mt-6 text-center">
          <BookA className="w-9 h-9 mx-auto text-[var(--ink3)]" />
          <p className="serif text-xl font-bold mt-3">No words yet</p>
          <p className="text-sm muted mt-1.5 max-w-[30ch] mx-auto">While reading, press and hold a word, tap the dictionary button, then “Save to my words”.</p>
        </section>
      ) : !studying ? (
        <section className="mt-6 rounded-[28px] p-6 text-[#F6EAD3] relative overflow-hidden" style={{ background: "#2F5446", boxShadow: "0 22px 44px var(--shadow)" }}>
          <div className="absolute inset-2.5 rounded-[20px] border border-[#E2CF9E]/60 pointer-events-none" />
          <p className="relative text-[13px] font-bold opacity-80">Today</p>
          <p className="relative serif text-[44px] font-bold leading-none mt-1">{queue.length}</p>
          <p className="relative text-sm opacity-90 mt-1">{queue.length === 1 ? "word to review" : "words to review"} · {mastered} mastered</p>
          <button disabled={!queue.length} onClick={() => { setStudying(true); setDone({ knew: 0, again: 0 }); }}
            className="relative mt-5 w-full min-h-[52px] rounded-2xl bg-[#F6EAD3] text-[#1F2A24] font-extrabold disabled:opacity-60">
            {queue.length ? "Start reviewing" : "All caught up — come back tomorrow"}
          </button>
        </section>
      ) : card ? (
        <section className="mt-6">
          <div className="flex items-center justify-between text-xs font-bold muted px-1">
            <span>{queue.length} left</span>
            <span>{BOX_LABELS[card.box ?? 0]}</span>
          </div>
          <AnimatePresence mode="wait">
            <motion.button
              key={card.word + String(flipped)}
              initial={{ opacity: 0, y: 12, rotateX: flipped ? -8 : 0 }}
              animate={{ opacity: 1, y: 0, rotateX: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22 }}
              onClick={() => setFlipped((f) => !f)}
              aria-label={flipped ? "Show the word" : "Show the meaning"}
              className="mt-2 w-full min-h-[300px] rounded-[28px] p-6 text-left flex flex-col card"
              style={{ boxShadow: "0 18px 40px var(--shadow)" }}
            >
              <span className="serif text-[38px] font-bold leading-tight tracking-tight">{card.word}</span>
              {!flipped ? (
                <>
                  {card.sentence && (
                    <span className="serif text-[17px] leading-relaxed text-[var(--soft)] mt-4"><Highlighted sentence={card.sentence} word={card.word} /></span>
                  )}
                  <span className="mt-auto pt-6 text-sm font-bold muted">Tap to see the meaning</span>
                </>
              ) : (
                <>
                  <span className="text-[17px] leading-relaxed mt-4">{card.definition || "No definition was saved."}</span>
                  <span className="mt-auto pt-6 text-xs font-bold muted">From {card.bookTitle}</span>
                </>
              )}
            </motion.button>
          </AnimatePresence>
          <div className="grid grid-cols-2 gap-2.5 mt-3">
            <button className="btn-quiet" onClick={() => answer(false)}><RotateCcw className="w-4.5 h-4.5" /> Again</button>
            <button className="btn-primary" onClick={() => answer(true)}><Check className="w-4.5 h-4.5" /> I knew it</button>
          </div>
        </section>
      ) : (
        <section className="card p-6 mt-6 text-center">
          <p className="serif text-2xl font-bold">Well read.</p>
          <p className="text-sm muted mt-1.5">{done.knew} remembered{done.again ? `, ${done.again} to practise again` : ""}. Your next words come back on their own schedule.</p>
          <button className="btn-quiet mx-auto mt-4" onClick={() => { setStudying(false); setQueue(dueWords()); }}>Done</button>
        </section>
      )}

      {all.length > 0 && (
        <section className="mt-7">
          <h2 className="serif text-xl font-semibold px-1">All words</h2>
          <ul className="card overflow-hidden mt-3">
            {all.map((w, i) => (
              <li key={w.word} className={`flex items-start gap-3 px-4 py-3 ${i ? "border-t border-[var(--line)]" : ""}`}>
                <span className="flex-1 min-w-0">
                  <span className="flex items-baseline gap-2">
                    <span className="serif text-[17px] font-bold">{w.word}</span>
                    <span className="text-[11px] font-extrabold text-[var(--lamp-ink)]">{BOX_LABELS[w.box ?? 0]}</span>
                  </span>
                  <span className="block text-[13px] muted leading-snug line-clamp-2">{w.definition}</span>
                </span>
                <button aria-label={`Remove ${w.word}`} onClick={() => { removeWord(w.word); setQueue((q) => q.filter((x) => x.word !== w.word)); setVersion((v) => v + 1); }}
                  className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--ink3)] shrink-0"><Trash2 className="w-4 h-4" /></button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </SubScreen>
  );
}
