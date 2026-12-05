import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft, ChevronRight, List, Search, Bookmark, BookmarkCheck, StickyNote, Copy, Share, Quote, Trash2, HelpCircle, Download,
} from "lucide-react";
import { Book, Chapter } from "../../types";
import { Sheet, Switch } from "../habit/ui";
import { BookDetailsSheet } from "../Shelf";
import { FocusRuler } from "./readerExtras";
import { useNarrator, ListenBar, VoiceSheet, TextSource } from "./Listen";
import { Headphones } from "lucide-react";

/** "Reading" → <b>Rea</b>ding: bold word-starts to guide the eye. */
function bionic(text: string) {
  return text.split(/(\s+)/).map((w, i) => {
    const m = w.match(/^([^\p{L}]*)(\p{L}[\p{L}\p{M}'’]*)(.*)$/u);
    if (!m || m[2].length < 2) return w;
    const head = m[2].length <= 3 ? 1 : Math.ceil(m[2].length * 0.45);
    return (
      <span key={i}>
        {m[1]}
        <b className="font-bold">{m[2].slice(0, head)}</b>
        <span className="opacity-75">{m[2].slice(head)}</span>
        {m[3]}
      </span>
    );
  });
}
import {
  shapeChapter, useNotes, updateNotes, useReaderSettings, setReaderSettings, HIGHLIGHT_BG, HighlightColor, Highlight,
  WORDS_PER_MINUTE, countWords,
} from "../../lib/reader";
import { listeningStarted, listeningStopped, noteListen, saveQuote } from "../../lib/habit";

export const READER_FONTS: Record<string, string> = {
  original: '"Literata", Georgia, serif',
  serif: '"Literata", Georgia, serif',
  sans: "var(--font-sans)",
  dyslexic: '"Atkinson Hyperlegible", var(--font-sans)',
};

const COLORS: HighlightColor[] = ["yellow", "green", "blue", "pink"];
const SIZES = [16, 17.5, 19, 21, 23.5];
const SPACINGS: Array<[number, string]> = [[1.5, "Snug"], [1.68, "Comfy"], [1.9, "Airy"]];

export interface AlongProps {
  currentTime: number;
  duration: number;
  playing: boolean;
  seek: (t: number) => void;
  controls: React.ReactNode; // the narrated player's transport row
}

interface ReaderProps {
  book: Book;
  chapterIndex: number;
  onChapter: (i: number) => void;
  onBack: () => void;
  backLabel: string;
  onOpenQuiz: (ch: Chapter) => void;
  onDelete?: () => void;
  onUpdateBook?: (book: Book) => void;
  /** Read-along mode: follow the human narration instead of free reading. */
  along?: AlongProps;
  /** Open the voice sheet straight away (arrived here from "Listen" on a PDF's pages). */
  autoVoice?: boolean;
}

const fileKind = (b: Book) => (b.fileName.split(".").pop() || "").toUpperCase();

export default function Reader({ book, chapterIndex, onChapter, onBack, backLabel, onOpenQuiz, onDelete, onUpdateBook, along, autoVoice }: ReaderProps) {
  const notes = useNotes(book.id);
  const st = useReaderSettings();
  const chapter = book.chapters[chapterIndex];
  const { paras, flat } = useMemo(() => shapeChapter(chapter?.text || ""), [chapter?.text]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const refs = useRef<Array<HTMLSpanElement | null>>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [sheet, setSheet] = useState<null | "type" | "contents" | "search" | "note" | "details" | "voice">(autoVoice && !along ? "voice" : null);
  // Audi reading this book aloud: which sentence is being spoken
  const [speaking, setSpeaking] = useState<number | null>(null);
  const chapterRef = useRef(chapterIndex);
  chapterRef.current = chapterIndex;
  const narrator = useNarrator(
    () =>
      new TextSource(
        (ch) => (ch < book.chapters.length ? shapeChapter(book.chapters[ch].text || "").flat : null),
        { chapter: chapterIndex, sentence: current },
        (ch, i) => {
          if (ch !== chapterRef.current) onChapter(ch);
          setSpeaking(i);
        }
      ),
    book.title
  );
  const [tab, setTab] = useState<"chapters" | "notes" | "marks">("chapters");
  const [current, setCurrent] = useState(notes.position.chapter === chapterIndex ? notes.position.sentence : 0);
  const [query, setQuery] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [copied, setCopied] = useState(false);
  const userScrolledAt = useRef(0);

  const hlBySentence = useMemo(() => {
    const m = new Map<number, Highlight>();
    notes.highlights.filter((h) => h.chapter === chapterIndex).forEach((h) => m.set(h.sentence, h));
    return m;
  }, [notes.highlights, chapterIndex]);

  // Book-level progress by characters read
  const lengths = useMemo(() => book.chapters.map((c) => (c.text || "").length || 1), [book.chapters]);
  const totalLen = lengths.reduce((a, b) => a + b, 0);
  const charsBefore = lengths.slice(0, chapterIndex).reduce((a, b) => a + b, 0);
  const charsInto = flat.slice(0, current).reduce((a, s) => a + s.length + 1, 0);

  // Read-along: which sentence is the narrator on? (proportional to time,
  // skipping the ~15 s LibriVox introduction)
  const cum = useMemo(() => {
    let c = 0;
    return flat.map((s) => (c += s.length + 1));
  }, [flat]);
  const intro = along ? Math.min(15, along.duration * 0.04) : 0;
  const alongIndex = useMemo(() => {
    if (!along || !along.duration || !cum.length) return -1;
    const frac = Math.max(0, (along.currentTime - intro) / Math.max(1, along.duration - intro));
    const target = frac * cum[cum.length - 1];
    let lo = 0;
    while (lo < cum.length - 1 && cum[lo] < target) lo++;
    return lo;
  }, [along?.currentTime, along?.duration, cum, intro]);

  // Restore position when the chapter opens
  useEffect(() => {
    const start = notes.position.chapter === chapterIndex ? notes.position.sentence : 0;
    setCurrent(start);
    setSelected(null);
    requestAnimationFrame(() => {
      if (start > 0 && !along) refs.current[start]?.scrollIntoView({ block: "start" });
      else scrollRef.current?.scrollTo({ top: 0 });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterIndex, book.id]);

  // Keep the sentence Audi is reading in view
  useEffect(() => {
    if (speaking === null) return;
    requestAnimationFrame(() => refs.current[speaking]?.scrollIntoView({ block: "center", behavior: "smooth" }));
  }, [speaking, chapterIndex]);

  // Follow the narrator unless the reader just scrolled on their own
  useEffect(() => {
    if (alongIndex < 0 || Date.now() - userScrolledAt.current < 4000) return;
    refs.current[alongIndex]?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [alongIndex]);

  // Track the first visible sentence → saved position + progress
  const onScroll = () => {
    userScrolledAt.current = Date.now();
    markActive();
    const box = scrollRef.current?.getBoundingClientRect();
    if (!box) return;
    let idx = 0;
    for (let i = 0; i < refs.current.length; i++) {
      const r = refs.current[i]?.getBoundingClientRect();
      if (r && r.bottom > box.top + 8) {
        idx = i;
        break;
      }
    }
    if (idx !== current) {
      setCurrent(idx);
      updateNotes(book.id, () => ({ position: { chapter: chapterIndex, sentence: idx } }));
    }
  };

  // Reading time counts toward tonight's sitting while the reader is active
  const idleTimer = useRef<number | undefined>(undefined);
  const markActive = () => {
    if (along) return;
    listeningStarted();
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(listeningStopped, 90_000);
  };
  useEffect(() => {
    if (along) return;
    noteListen(book.id, chapterIndex);
    updateNotes(book.id, () => ({ position: { chapter: chapterIndex, sentence: notes.position.chapter === chapterIndex ? notes.position.sentence : 0 } }));
    markActive();
    const onHide = () => document.visibilityState === "hidden" && listeningStopped();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.clearTimeout(idleTimer.current);
      listeningStopped();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapterIndex, book.id, !!along]);

  const tapSentence = (i: number) => {
    if (along) {
      userScrolledAt.current = 0;
      along.seek(intro + ((i ? cum[i - 1] : 0) / cum[cum.length - 1]) * (along.duration - intro));
      return;
    }
    markActive();
    setSelected(selected === i ? null : i);
  };

  const sel = selected !== null ? hlBySentence.get(selected) : undefined;
  const setColor = (color: HighlightColor) => {
    if (selected === null) return;
    updateNotes(book.id, (n) => ({
      highlights: sel
        ? n.highlights.map((h) => (h.id === sel.id ? { ...h, color } : h))
        : [...n.highlights, { id: `${Date.now()}`, chapter: chapterIndex, sentence: selected, color, note: "", text: flat[selected], createdAt: new Date().toISOString() }],
    }));
  };
  const removeHighlight = () => sel && updateNotes(book.id, (n) => ({ highlights: n.highlights.filter((h) => h.id !== sel.id) }));
  const openNote = () => {
    setNoteDraft(sel?.note || "");
    setSheet("note");
  };
  const saveNote = () => {
    if (selected === null) return;
    const note = noteDraft.trim();
    updateNotes(book.id, (n) => {
      const existing = n.highlights.find((h) => h.chapter === chapterIndex && h.sentence === selected);
      if (existing) return { highlights: n.highlights.map((h) => (h === existing ? { ...h, note } : h)) };
      return { highlights: [...n.highlights, { id: `${Date.now()}`, chapter: chapterIndex, sentence: selected, color: "yellow", note, text: flat[selected], createdAt: new Date().toISOString() }] };
    });
    setSheet(null);
  };
  const copy = async () => {
    if (selected === null) return;
    await navigator.clipboard?.writeText(`“${flat[selected]}” — ${book.title}`).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const share = () => selected !== null && navigator.share?.({ text: `“${flat[selected]}” — ${book.author}, ${book.title}` }).catch(() => {});

  const markHere = notes.bookmarks.find((b) => b.chapter === chapterIndex && Math.abs(b.sentence - current) <= 2);
  const toggleBookmark = () =>
    updateNotes(book.id, (n) => ({
      bookmarks: markHere
        ? n.bookmarks.filter((b) => b.id !== markHere.id)
        : [...n.bookmarks, { id: `${Date.now()}`, chapter: chapterIndex, sentence: current, label: flat[current]?.slice(0, 90) || chapter.title, createdAt: new Date().toISOString() }],
    }));

  const goTo = (ch: number, sentence: number) => {
    updateNotes(book.id, () => ({ position: { chapter: ch, sentence } }));
    setSheet(null);
    if (ch !== chapterIndex) onChapter(ch);
    else requestAnimationFrame(() => refs.current[sentence]?.scrollIntoView({ block: "center" }));
  };

  const exportNotes = () => {
    const lines = [`# ${book.title}`, `${book.author}`, ""];
    book.chapters.forEach((c, ci) => {
      const hs = notes.highlights.filter((h) => h.chapter === ci).sort((a, b) => a.sentence - b.sentence);
      if (!hs.length) return;
      lines.push(`## ${c.title}`, "");
      hs.forEach((h) => lines.push(`> ${h.text}`, ...(h.note ? ["", h.note] : []), ""));
    });
    const file = new File([lines.join("\n")], `${book.title} — notes.md`, { type: "text/markdown" });
    if (navigator.canShare?.({ files: [file] })) navigator.share({ files: [file] }).catch(() => {});
    else {
      const url = URL.createObjectURL(file);
      Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
  };

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length < 3) return [];
    const out: Array<{ ch: number; sentence: number; text: string }> = [];
    book.chapters.forEach((c, ci) => {
      if (!c.text.toLowerCase().includes(q)) return;
      shapeChapter(c.text).flat.forEach((s, si) => {
        if (out.length < 60 && s.toLowerCase().includes(q)) out.push({ ch: ci, sentence: si, text: s });
      });
    });
    return out;
  }, [query, book.chapters]);

  const wordsLeft = flat.slice(current).reduce((a, s) => a + countWords(s), 0);
  const minsLeft = Math.max(1, Math.round(wordsLeft / WORDS_PER_MINUTE));
  const progress = along
    ? (along.currentTime / (along.duration || 1)) * 100
    : ((charsBefore + charsInto) / totalLen) * 100;
  const isLast = chapterIndex >= book.chapters.length - 1;
  const tintClass = st.tint === "auto" ? "" : `page-${st.tint}`;

  const finishChapter = () => {
    if (isLast) updateNotes(book.id, () => ({ finished: true }));
    else onChapter(chapterIndex + 1);
  };

  return (
    <div className="h-full flex flex-col bg-[var(--ground)] text-[var(--ink)]">
      <header className="shrink-0 flex items-center justify-between gap-2 px-4 pt-safe-header">
        <button onClick={onBack} className="flex items-center gap-1 h-11 pr-2 font-bold text-[15px] shrink-0">
          <ChevronLeft className="w-5 h-5" /> {backLabel}
        </button>
        <div className="min-w-0 text-center" onClick={() => onUpdateBook && setSheet("details")} role={onUpdateBook ? "button" : undefined} tabIndex={onUpdateBook ? 0 : undefined} aria-label={onUpdateBook ? `${book.title} — edit title and author` : undefined}>
          <p className="serif italic font-semibold text-[15px] truncate">{book.title}</p>
          <p className="text-[11px] font-extrabold tracking-wider uppercase text-[var(--ink3)] truncate">
            Chapter {chapterIndex + 1} · {along ? "read along" : `your ${fileKind(book) || "book"}`}
          </p>
        </div>
        <div className="flex gap-1.5 shrink-0">
          {!along && (
            <button aria-label="Listen with Audi's voice" aria-pressed={narrator.active} onClick={() => setSheet("voice")}
              className={`w-11 h-11 rounded-2xl flex items-center justify-center ${narrator.active ? "bg-[#6D4AFF] text-white" : "bg-[var(--surface)]"}`}>
              <Headphones className="w-5 h-5" />
            </button>
          )}
          <button aria-label="Text size and page" onClick={() => setSheet("type")} className="w-11 h-11 rounded-2xl bg-[var(--surface)] serif font-bold text-[17px]">Aa</button>
        </div>
      </header>

      <div className="shrink-0 mx-5 mt-3.5 h-[3px] rounded-full bg-[var(--line)]" role="progressbar" aria-valuenow={Math.round(progress)} aria-label="Progress">
        <div className="h-full rounded-full bg-[var(--lamp-strong)]" style={{ width: `${Math.min(100, progress)}%` }} />
      </div>

      <div className="relative flex-1 min-h-0 mx-4 mt-4">
      {st.ruler && !along && <FocusRuler lineHeight={st.size * st.spacing} dim={st.tint === "night" ? "rgba(0,0,0,0.55)" : "rgba(31,26,21,0.22)"} />}
      <div ref={scrollRef} onScroll={onScroll} className={`h-full overflow-y-auto rounded-[26px] border border-[var(--line)] bg-[var(--page)] text-[var(--page-ink)] ${tintClass}`}>
        <article
          aria-label="Chapter text"
          className="reader-text px-5.5 py-6"
          style={{ fontFamily: READER_FONTS[st.font] || READER_FONTS.original, fontSize: st.size, lineHeight: st.spacing, textAlign: st.justify ? "justify" : "left", hyphens: st.justify ? "auto" : "manual" }}
        >
          <h1 className="serif text-[1.35em] font-bold leading-tight mb-5">{chapter.title}</h1>
          {flat.length === 0 && <p className="muted">This chapter has no text.</p>}
          {paras.map((p, pi) =>
            p.heading ? (
              <h2 key={pi} className="font-bold text-[1.05em] mt-6 mb-3">
                <span ref={(el) => { refs.current[p.start] = el; }}>{p.sentences[0]}</span>
              </h2>
            ) : (
              <p key={pi} className={`mb-4 ${pi === 0 || (pi === 1 && paras[0].heading) ? "lead" : ""}`}>
                {p.sentences.map((s, k) => {
                  const i = p.start + k;
                  const h = hlBySentence.get(i);
                  const now = along ? i === alongIndex : speaking !== null ? i === speaking : i === selected;
                  const past = along && i < alongIndex;
                  return (
                    <span key={i}>
                      <span
                        ref={(el) => { refs.current[i] = el; }}
                        role="button"
                        tabIndex={0}
                        onClick={() => tapSentence(i)}
                        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), tapSentence(i))}
                        className="sentence"
                        style={{
                          background: now ? "var(--hl-yellow)" : h ? HIGHLIGHT_BG[h.color] : "transparent",
                          color: past ? "var(--ink3)" : undefined,
                          textDecoration: now ? "underline" : h?.note ? "underline dotted" : "none",
                          textDecorationColor: "var(--lamp-strong)",
                          textDecorationThickness: 2,
                          textUnderlineOffset: 5,
                        }}
                      >
                        {st.bionic && !along ? bionic(s) : s}
                      </span>{" "}
                    </span>
                  );
                })}
              </p>
            )
          )}

          {!along && (
            <div className="mt-8 pt-6 border-t border-[var(--line)] font-sans flex flex-col gap-2.5" style={{ fontSize: 15, lineHeight: 1.4 }}>
              <p className="eyebrow text-center">{isLast ? (notes.finished ? "You finished this book" : "The end") : `End of chapter ${chapterIndex + 1}`}</p>
              {chapter.quiz.length > 0 && (
                <button className="btn-quiet" onClick={() => onOpenQuiz(chapter)}><HelpCircle className="w-4.5 h-4.5" /> Quick quiz on this chapter</button>
              )}
              {!(isLast && notes.finished) && <button className="btn-primary" onClick={finishChapter}>{isLast ? "Mark as finished" : "Next chapter"}</button>}
            </div>
          )}
        </article>
      </div>
      </div>

      {/* Selection actions */}
      {selected !== null && !along && (
        <div className="shrink-0 mx-4 mt-3 p-2 rounded-[20px] bg-[var(--surface)] border border-[var(--line2)] flex items-center gap-1" style={{ boxShadow: "0 12px 30px var(--shadow)" }} role="toolbar" aria-label="Sentence actions">
          {COLORS.map((c) => (
            <button key={c} aria-label={`Highlight ${c}`} aria-pressed={sel?.color === c} onClick={() => setColor(c)}
              className="w-9 h-9 rounded-full shrink-0 border-2" style={{ background: HIGHLIGHT_BG[c], borderColor: sel?.color === c ? "#6D4AFF" : "var(--line2)" }} />
          ))}
          <span className="w-px h-7 bg-[var(--line)] mx-1" />
          <button aria-label="Add a note" onClick={openNote} className="w-10 h-10 rounded-xl flex items-center justify-center"><StickyNote className="w-5 h-5" /></button>
          <button aria-label="Save to Saved lines" onClick={() => { saveQuote(book, chapterIndex, 0, flat[selected]); setSelected(null); }} className="w-10 h-10 rounded-xl flex items-center justify-center"><Quote className="w-5 h-5" /></button>
          <button aria-label={copied ? "Copied" : "Copy"} onClick={copy} className="w-10 h-10 rounded-xl flex items-center justify-center"><Copy className="w-5 h-5" /></button>
          {"share" in navigator && <button aria-label="Share" onClick={share} className="w-10 h-10 rounded-xl flex items-center justify-center"><Share className="w-5 h-5" /></button>}
          {sel && <button aria-label="Remove highlight" onClick={removeHighlight} className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--ink3)]"><Trash2 className="w-5 h-5" /></button>}
        </div>
      )}

      {!along && <ListenBar n={narrator} onSettings={() => setSheet("voice")} />}

      {/* Bottom bar */}
      <div className="shrink-0 px-4 pt-3.5 pb-safe-bar">
        {along ? (
          <>
            <div className="flex items-center justify-between gap-2.5 mb-3.5">
              <span className="text-xs font-bold text-[var(--ink3)]">Tap a line to jump · sync is approximate</span>
            </div>
            {along.controls}
          </>
        ) : (
          <div className="flex items-center justify-between">
            <button aria-label="Previous chapter" disabled={chapterIndex === 0} onClick={() => onChapter(chapterIndex - 1)} className="w-13 h-12 rounded-2xl bg-[var(--surface)] flex items-center justify-center disabled:opacity-40"><ChevronLeft className="w-5 h-5" /></button>
            <button aria-label="Contents, notes and bookmarks" onClick={() => setSheet("contents")} className="w-13 h-12 rounded-2xl bg-[var(--surface)] flex items-center justify-center"><List className="w-5 h-5" /></button>
            <div className="text-center min-w-0 px-1">
              <p className="text-[13px] font-extrabold">{Math.round(progress)}%</p>
              <p className="text-[11px] font-bold text-[var(--ink3)] whitespace-nowrap">{minsLeft} min left in chapter</p>
            </div>
            <button aria-label="Search in book" onClick={() => setSheet("search")} className="w-13 h-12 rounded-2xl bg-[var(--surface)] flex items-center justify-center"><Search className="w-5 h-5" /></button>
            <button aria-label={markHere ? "Remove bookmark" : "Bookmark this page"} aria-pressed={!!markHere} onClick={toggleBookmark} className="w-13 h-12 rounded-2xl bg-[var(--surface)] flex items-center justify-center" style={{ color: markHere ? "var(--lamp-ink)" : undefined }}>
              {markHere ? <BookmarkCheck className="w-5 h-5" /> : <Bookmark className="w-5 h-5" />}
            </button>
            <button aria-label="Next chapter" disabled={isLast} onClick={() => onChapter(chapterIndex + 1)} className="w-13 h-12 rounded-2xl bg-[var(--surface)] flex items-center justify-center disabled:opacity-40"><ChevronRight className="w-5 h-5" /></button>
          </div>
        )}
      </div>

      {sheet === "type" && (
        <Sheet title="Text and page" onClose={() => setSheet(null)}>
          <p className="eyebrow">Size</p>
          <div className="flex items-center gap-2 mt-2">
            {SIZES.map((s, i) => (
              <button key={s} role="radio" aria-checked={st.size === s} aria-label={`Text size ${i + 1}`} onClick={() => setReaderSettings({ size: s })} className="chip flex-1 !px-0 serif font-bold" style={{ fontSize: 13 + i * 2.5 }}>A</button>
            ))}
          </div>
          <p className="eyebrow mt-5">Line spacing</p>
          <div className="grid grid-cols-3 gap-2 mt-2">
            {SPACINGS.map(([v, l]) => <button key={v} role="radio" aria-checked={st.spacing === v} onClick={() => setReaderSettings({ spacing: v })} className="chip">{l}</button>)}
          </div>
          <p className="eyebrow mt-5">Typeface</p>
          <div className="grid grid-cols-3 gap-2 mt-2">
            <button role="radio" aria-checked={st.font === "original" || st.font === "serif"} onClick={() => setReaderSettings({ font: "original" })} className="chip" style={{ fontFamily: READER_FONTS.original }}>Literata</button>
            <button role="radio" aria-checked={st.font === "sans"} onClick={() => setReaderSettings({ font: "sans" })} className="chip">Sans</button>
            <button role="radio" aria-checked={st.font === "dyslexic"} onClick={() => setReaderSettings({ font: "dyslexic" })} className="chip" style={{ fontFamily: READER_FONTS.dyslexic }}>Easy read</button>
          </div>
          <p className="eyebrow mt-5">Reading comfort</p>
          <div className="mt-1 divide-y divide-[var(--line)]">
            <div className="flex items-center justify-between gap-3 py-3">
              <span className="min-w-0"><span className="block text-[15px] font-extrabold">Focus ruler</span><span className="block text-xs muted">A clear band to read through; drag it down the page.</span></span>
              <Switch on={st.ruler} onChange={(v) => setReaderSettings({ ruler: v })} label="Focus ruler" />
            </div>
            <div className="flex items-center justify-between gap-3 py-3">
              <span className="min-w-0"><span className="block text-[15px] font-extrabold">Bold word-starts</span><span className="block text-xs muted">Guides the eye along each line.</span></span>
              <Switch on={st.bionic} onChange={(v) => setReaderSettings({ bionic: v })} label="Bold word-starts" />
            </div>
          </div>
          <p className="eyebrow mt-5">Page</p>
          <div className="grid grid-cols-4 gap-2 mt-2">
            {(["auto", "paper", "sepia", "night"] as const).map((t) => (
              <button key={t} role="radio" aria-checked={st.tint === t} onClick={() => setReaderSettings({ tint: t })} className={`chip capitalize ${t === "auto" ? "" : `page-${t}`}`} style={t === "auto" ? undefined : { background: "var(--page)", color: "var(--page-ink)" }}>
                {t === "auto" ? "Theme" : t}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between mt-5 py-2">
            <span className="text-[15px] font-extrabold">Justify text</span>
            <Switch on={st.justify} onChange={(v) => setReaderSettings({ justify: v })} label="Justify text" />
          </div>
        </Sheet>
      )}

      {sheet === "contents" && (
        <Sheet title={book.title} onClose={() => setSheet(null)}>
          <div role="tablist" className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-[var(--raised)]">
            {([["chapters", "Chapters"], ["notes", `Notes (${notes.highlights.length})`], ["marks", `Bookmarks (${notes.bookmarks.length})`]] as const).map(([id, l]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`h-10 rounded-xl text-[13px] font-extrabold ${tab === id ? "bg-[var(--surface)] shadow" : "muted"}`}>{l}</button>
            ))}
          </div>
          {tab === "chapters" && (
            <ol className="mt-3">
              {book.chapters.map((c, i) => (
                <li key={c.id}>
                  <button onClick={() => goTo(i, 0)} className={`w-full flex items-center gap-3 py-3 text-left border-b border-[var(--line)] ${i === chapterIndex ? "text-[var(--lamp-ink)]" : ""}`}>
                    <span className="w-7 text-sm font-extrabold text-[var(--link)]">{i + 1}</span>
                    <span className="flex-1 min-w-0 text-[15px] font-bold truncate">{c.title}</span>
                    {i === chapterIndex && <span className="text-xs font-extrabold">Reading</span>}
                  </button>
                </li>
              ))}
            </ol>
          )}
          {tab === "notes" && (
            <div className="mt-3">
              {notes.highlights.length === 0 ? (
                <p className="text-sm muted py-6 text-center">Tap any sentence to highlight it or add a note.</p>
              ) : (
                <>
                  <button className="btn-quiet w-full mb-3" onClick={exportNotes}><Download className="w-4.5 h-4.5" /> Export notes</button>
                  <ul className="flex flex-col gap-2">
                    {[...notes.highlights].sort((a, b) => a.chapter - b.chapter || a.sentence - b.sentence).map((h) => (
                      <li key={h.id}>
                        <button onClick={() => goTo(h.chapter, h.sentence)} className="card !rounded-[18px] w-full text-left p-3.5 flex gap-3">
                          <span className="w-1.5 rounded-full shrink-0" style={{ background: HIGHLIGHT_BG[h.color] }} />
                          <span className="min-w-0">
                            <span className="block serif text-[15px] leading-snug line-clamp-3">{h.text}</span>
                            {h.note && <span className="block text-[13px] mt-1.5 text-[var(--soft)]">{h.note}</span>}
                            <span className="block text-xs font-bold muted mt-1.5">Chapter {h.chapter + 1}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}
          {tab === "marks" && (
            <ul className="mt-3 flex flex-col gap-2">
              {notes.bookmarks.length === 0 && <p className="text-sm muted py-6 text-center">Tap the bookmark at the bottom to keep your place.</p>}
              {notes.bookmarks.map((b) => (
                <li key={b.id} className="flex gap-2">
                  <button onClick={() => goTo(b.chapter, b.sentence)} className="card !rounded-[18px] flex-1 text-left p-3.5">
                    <span className="block text-xs font-extrabold text-[var(--lamp-ink)]">Chapter {b.chapter + 1}</span>
                    <span className="block serif text-[15px] leading-snug mt-1 line-clamp-2">{b.label}</span>
                  </button>
                  <button aria-label="Delete bookmark" onClick={() => updateNotes(book.id, (n) => ({ bookmarks: n.bookmarks.filter((x) => x.id !== b.id) }))} className="w-11 text-[var(--ink3)] flex items-center justify-center"><Trash2 className="w-4 h-4" /></button>
                </li>
              ))}
            </ul>
          )}
          {onUpdateBook && <button onClick={() => setSheet("details")} className="btn-quiet w-full mt-5">Edit title and author</button>}
          {onDelete && (
            <button onClick={() => confirm(`Remove "${book.title}" and its notes from your shelf?`) && onDelete()} className="w-full mt-6 h-11 text-sm font-extrabold text-[#C2416A]">Remove book from shelf</button>
          )}
        </Sheet>
      )}

      {sheet === "search" && (
        <Sheet title="Search this book" onClose={() => setSheet(null)}>
          <input autoFocus type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="A word, a name, a phrase…"
            className="w-full h-12 px-4 rounded-2xl bg-[var(--surface)] border-2 border-[var(--line)] focus:border-[#6D4AFF] outline-none font-bold text-[15px]" />
          <p className="text-xs muted mt-2">{query.trim().length < 3 ? "Type at least 3 letters." : `${results.length}${results.length === 60 ? "+" : ""} matches`}</p>
          <ul className="mt-2">
            {results.map((r, i) => {
              const at = r.text.toLowerCase().indexOf(query.trim().toLowerCase());
              return (
                <li key={i}>
                  <button onClick={() => goTo(r.ch, r.sentence)} className="w-full text-left py-3 border-b border-[var(--line)]">
                    <span className="block text-xs font-extrabold text-[var(--link)]">Chapter {r.ch + 1}</span>
                    <span className="block serif text-[15px] leading-snug mt-0.5 line-clamp-2">
                      {r.text.slice(0, at)}<mark className="bg-[var(--hl-yellow)] text-inherit rounded px-0.5">{r.text.slice(at, at + query.trim().length)}</mark>{r.text.slice(at + query.trim().length)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Sheet>
      )}

      {sheet === "voice" && <VoiceSheet n={narrator} onClose={() => setSheet(null)} />}
      {sheet === "details" && onUpdateBook && (
        <BookDetailsSheet book={book} onClose={() => setSheet(null)} onSave={(b) => { onUpdateBook(b); setSheet(null); }} />
      )}

      {sheet === "note" && selected !== null && (
        <Sheet title="Note" onClose={() => setSheet(null)}>
          <blockquote className="serif text-[15px] leading-snug border-l-4 pl-3 py-1" style={{ borderColor: "var(--lamp-strong)" }}>{flat[selected]}</blockquote>
          <textarea autoFocus value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} rows={5} placeholder="What does this make you think?"
            className="w-full mt-3 p-3.5 rounded-2xl bg-[var(--surface)] border-2 border-[var(--line)] focus:border-[#6D4AFF] outline-none text-[15px] resize-none" />
          <button className="btn-primary w-full mt-3" onClick={saveNote}>Save note</button>
        </Sheet>
      )}
    </div>
  );
}
