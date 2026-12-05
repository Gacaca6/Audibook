import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft, ChevronRight, List, Search, Bookmark, BookmarkCheck, StickyNote, Copy, Share, Quote, Trash2, Download,
  BookA, Loader2, AlignLeft, HelpCircle, Star, Users, Languages, Headphones,
} from "lucide-react";
import { useNarrator, ListenBar, VoiceSheet, narrationCSS, FoliateSource } from "./Listen";
import {
  FocusRuler, applyBionic, bionicCSS, RecapSheet, Recap, passageNear, timeAgo, WhoSheet, MentionGroup, isName, TranslateSheet,
} from "./readerExtras";
import { Book, Chapter } from "../../types";
import { Sheet, Switch } from "../habit/ui";
import { READER_FONTS } from "./Reader";
import {
  useNotes, updateNotes, useReaderSettings, setReaderSettings, HIGHLIGHT_BG, HIGHLIGHT_INK, HighlightColor, CfiHighlight,
} from "../../lib/reader";
import { listeningStarted, listeningStopped, noteListen, saveQuote, useHabit } from "../../lib/habit";
import { getBookFile } from "../../lib/db";
import { loadFoliate } from "../../lib/importBook";
import { define, lookupTerm, saveWord, isWordSaved, Definition } from "../../lib/dictionary";
import { BookDetailsSheet } from "../Shelf";

// The full book viewer: EPUB, MOBI, AZW3, FB2, CBZ and PDF rendered exactly
// as published by foliate-js (vendored in public/foliate). Paginated or
// scrolling, with highlights and notes anchored by EPUB CFI, bookmarks,
// table of contents, full-text search, a free dictionary, and typography
// settings shared with the plain-text reader.

const COLORS: HighlightColor[] = ["yellow", "green", "blue", "pink"];
const SIZES = [15, 17, 19, 21, 24];
const SPACINGS: Array<[number, string]> = [[1.4, "Snug"], [1.6, "Comfy"], [1.9, "Airy"]];
const FIXED = ["pdf", "cbz"];

type FoliateView = HTMLElement & {
  book: { toc?: TocItem[]; dir?: string; metadata?: unknown };
  renderer: HTMLElement & { setStyles?: (css: string) => void; next: () => Promise<void> };
  lastLocation: { cfi: string; fraction: number; range?: Range; tocItem?: { label?: string; href?: string } } | null;
  open: (f: File) => Promise<void>;
  init: (o: { lastLocation?: string; showTextStart?: boolean }) => Promise<void>;
  close: () => void;
  goTo: (t: string | number) => Promise<unknown>;
  goToFraction: (f: number) => Promise<void>;
  goLeft: () => Promise<void>;
  goRight: () => Promise<void>;
  prev: () => Promise<void>;
  next: () => Promise<void>;
  getCFI: (index: number, range: Range) => string;
  addAnnotation: (a: { value: string; color?: string }, remove?: boolean) => Promise<unknown>;
  deleteAnnotation: (a: { value: string }) => Promise<unknown>;
  search: (o: { query: string }) => AsyncGenerator<SearchEvent | "done">;
  clearSearch: () => void;
  getSectionFractions: () => number[];
};
type TocItem = { label: string; href: string; subitems?: TocItem[] };
type SearchHit = { cfi: string; excerpt: { pre: string; match: string; post: string } };
type SearchEvent = { progress?: number; label?: string; subitems?: SearchHit[] };
type Selected = { cfi: string; text: string; sentence: string; existing?: CfiHighlight };

// Sub-item lists may be null in foliate's TOC, not just missing
const flattenToc = (items: TocItem[] | null | undefined, depth = 0): Array<TocItem & { depth: number }> =>
  (items || []).flatMap((t) => [{ ...t, depth }, ...flattenToc(t.subitems, depth + 1)]);

function pageColors(tint: string, appDark: boolean) {
  if (tint === "paper") return { bg: "#FFFFFF", fg: "#1F1A15", dark: false };
  if (tint === "sepia") return { bg: "#F4E9D4", fg: "#3B2C1A", dark: false };
  if (tint === "night") return { bg: "#131315", fg: "#E9E4DC", dark: true };
  return appDark ? { bg: "#131315", fg: "#F4F1EC", dark: true } : { bg: "#FFFFFF", fg: "#1F1A15", dark: false };
}

function bookCSS(o: { size: number; spacing: number; font: string; justify: boolean; fg: string; dark: boolean }) {
  const base = new URL("fonts/", document.baseURI).href;
  const family = o.font === "original" ? "" : READER_FONTS[o.font];
  return `
@namespace epub "http://www.idpf.org/2007/ops";
@font-face { font-family: "Literata"; src: url("${base}literata-latin-400-normal.woff2"); font-weight: 400; }
@font-face { font-family: "Literata"; src: url("${base}literata-latin-400-italic.woff2"); font-weight: 400; font-style: italic; }
@font-face { font-family: "Literata"; src: url("${base}literata-latin-700-normal.woff2"); font-weight: 700; }
@font-face { font-family: "Atkinson Hyperlegible"; src: url("${base}atkinson-hyperlegible-latin-400-normal.woff2"); font-weight: 400; }
@font-face { font-family: "Atkinson Hyperlegible"; src: url("${base}atkinson-hyperlegible-latin-700-normal.woff2"); font-weight: 700; }
html { color-scheme: ${o.dark ? "dark" : "light"}; font-size: ${o.size}px !important; }
html, body { background: transparent !important; color: ${o.fg}; }
${family ? `body, p, div, span, li, blockquote, dd, td, th, h1, h2, h3, h4, h5, h6 { font-family: ${family} !important; }` : ""}
p, li, blockquote, dd {
  line-height: ${o.spacing} !important;
  text-align: ${o.justify ? "justify" : "start"};
  -webkit-hyphens: ${o.justify ? "auto" : "manual"}; hyphens: ${o.justify ? "auto" : "manual"};
  widows: 2; orphans: 2;
}
[align="left"] { text-align: left; } [align="right"] { text-align: right; } [align="center"] { text-align: center; }
pre { white-space: pre-wrap !important; }
img, svg { max-width: 100%; height: auto; }
aside[epub|type~="footnote"], aside[epub|type~="endnote"], aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: none; }
::selection { background: rgba(255, 196, 0, 0.45); }
${bionicCSS(o.fg)}
${narrationCSS}
${o.dark ? `body *:not(a):not(img):not(svg):not(video) { color: inherit !important; background-color: transparent !important; border-color: #3a3a40 !important; }
a:any-link { color: #A9BFFF !important; } img { filter: brightness(0.88); }` : `a:any-link { color: #4A35C9; }`}
`;
}

/** The sentence around a selection, for Saved lines and word context. */
function sentenceAround(range: Range): string {
  const text = range.startContainer.parentElement?.closest("p, li, blockquote, div")?.textContent || range.toString();
  const sel = range.toString().trim();
  const at = text.indexOf(sel);
  if (at < 0) return sel;
  const start = Math.max(text.lastIndexOf(".", at) + 1, text.lastIndexOf("!", at) + 1, text.lastIndexOf("?", at) + 1, 0);
  const endRel = text.slice(at + sel.length).search(/[.!?](\s|$)/);
  const end = endRel < 0 ? text.length : at + sel.length + endRel + 1;
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

interface Props {
  book: Book;
  onBack: () => void;
  onOpenQuiz: (ch: Chapter) => void;
  onDelete: () => void;
  /** PDFs with text can switch to the plain-text reader. */
  onReflow?: () => void;
  onUpdateBook: (book: Book) => void;
  /** PDFs are read aloud from their text: switch to it and open the voice. */
  onListenText?: () => void;
}

export default function BookViewer({ book, onBack, onOpenQuiz, onDelete, onReflow, onUpdateBook, onListenText }: Props) {
  const notes = useNotes(book.id);
  const st = useReaderSettings();
  const habit = useHabit();
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<FoliateView | null>(null);
  const highlightsRef = useRef<CfiHighlight[]>(notes.cfiHighlights || []);
  highlightsRef.current = notes.cfiHighlights || [];
  const annotationTapAt = useRef(0);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [chrome, setChrome] = useState(true);
  const [loc, setLoc] = useState({ fraction: notes.fraction || 0, label: "", minutes: 0, cfi: notes.cfi || "" });
  const [sel, setSel] = useState<Selected | null>(null);
  const [sheet, setSheet] = useState<null | "type" | "contents" | "search" | "note" | "define" | "details" | "who" | "translate" | "voice">(null);
  const [tab, setTab] = useState<"toc" | "notes" | "marks">("toc");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Array<{ label: string; hits: SearchHit[] }>>([]);
  const [searching, setSearching] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [def, setDef] = useState<{ term: string; result: Definition | null; error?: string; loading: boolean } | null>(null);
  const [flash, setFlash] = useState("");
  const [fractions, setFractions] = useState<number[]>([]);
  const [recap, setRecap] = useState<Recap | null>(null);
  const [who, setWho] = useState<{ name: string; groups: MentionGroup[]; loading: number | null } | null>(null);
  const [translating, setTranslating] = useState<string | null>(null);
  const narrator = useNarrator(() => (viewRef.current ? new FoliateSource(viewRef.current as never) : null), book.title);
  const stRef = useRef(st);
  stRef.current = st;
  // What the book looked like before this visit, for the "Previously…" recap
  const firstOpen = useRef({ lastReadAt: notes.lastReadAt, fraction: notes.fraction || 0, label: notes.cfiLabel, highlights: notes.cfiHighlights || [] });
  const fixed = FIXED.includes(book.format || "");
  const appDark = habit.theme === "black";
  const colors = pageColors(st.tint, appDark);

  const say = (text: string) => {
    setFlash(text);
    window.setTimeout(() => setFlash(""), 2200);
  };

  // Reading time counts toward tonight's sitting while the reader is active
  const idle = useRef<number | undefined>(undefined);
  const markActive = () => {
    listeningStarted();
    window.clearTimeout(idle.current);
    idle.current = window.setTimeout(listeningStopped, 90_000);
  };

  // ---- open the book ----
  useEffect(() => {
    let cancelled = false;
    let view: FoliateView | null = null;
    (async () => {
      try {
        const file = await getBookFile(book.id);
        if (!file) throw new Error("The original file for this book isn't on this device any more. Remove it and add it again.");
        await loadFoliate();
        const { Overlayer } = await import(/* @vite-ignore */ new URL("foliate/overlayer.js", document.baseURI).href);
        if (cancelled) return;
        view = document.createElement("foliate-view") as FoliateView;
        hostRef.current!.append(view);
        await view.open(file);
        if (cancelled) return;
        viewRef.current = view;

        view.addEventListener("relocate", (e: Event) => {
          const d = (e as CustomEvent).detail;
          const next = { fraction: d.fraction ?? 0, label: d.tocItem?.label?.trim() || "", minutes: Math.round(d.time?.section ?? 0), cfi: d.cfi };
          setLoc(next);
          updateNotes(book.id, (n) => ({ cfi: d.cfi, fraction: next.fraction, cfiLabel: next.label, lastReadAt: Date.now(), finished: n.finished || next.fraction >= 0.995 }));
          markActive();
        });
        view.addEventListener("load", (e: Event) => {
          const { doc, index } = (e as CustomEvent).detail as { doc: Document; index: number };
          if (!fixed) applyBionic(doc, stRef.current.bionic);
          let t: number | undefined;
          doc.addEventListener("selectionchange", () => {
            window.clearTimeout(t);
            t = window.setTimeout(() => {
              const s = doc.getSelection();
              if (!s || s.isCollapsed || !s.rangeCount) return setSel(null);
              const range = s.getRangeAt(0);
              const text = s.toString().trim();
              if (!text) return;
              setSel({ cfi: view!.getCFI(index, range), text, sentence: sentenceAround(range) });
            }, 350);
          });
          doc.addEventListener("click", (ev: MouseEvent) => {
            if (Date.now() - annotationTapAt.current < 400) return;
            if (doc.getSelection()?.toString()) return;
            if ((ev.target as Element)?.closest?.("a")) return;
            const frame = doc.defaultView?.frameElement?.getBoundingClientRect();
            const host = hostRef.current?.getBoundingClientRect();
            if (!host) return;
            const rel = ((frame?.left || 0) + ev.clientX - host.left) / host.width;
            if (rel < 0.28) void view!.goLeft();
            else if (rel > 0.72) void view!.goRight();
            else setChrome((c) => !c);
            markActive();
          });
          doc.addEventListener("keydown", onKey);
        });
        view.addEventListener("create-overlay", () => {
          for (const h of highlightsRef.current) void view!.addAnnotation({ value: h.cfi, color: HIGHLIGHT_INK[h.color] });
        });
        view.addEventListener("draw-annotation", (e: Event) => {
          const { draw, annotation } = (e as CustomEvent).detail;
          draw(Overlayer.highlight, { color: annotation.color || HIGHLIGHT_INK.yellow });
        });
        view.addEventListener("show-annotation", (e: Event) => {
          annotationTapAt.current = Date.now();
          const h = highlightsRef.current.find((x) => x.cfi === (e as CustomEvent).detail.value);
          if (h) setSel({ cfi: h.cfi, text: h.text, sentence: h.text, existing: h });
        });
        view.addEventListener("external-link", (e: Event) => {
          e.preventDefault();
          const { href_ } = (e as CustomEvent).detail;
          if (href_) window.open(href_, "_blank", "noopener");
        });

        applyLayout(view);
        await view.init({ lastLocation: notes.cfi, showTextStart: !notes.cfi });
        if (cancelled) return;
        setFractions(view.getSectionFractions?.() || []);
        setState("ready");
        // Back after two days or more: offer a short "Previously…" recap
        const before = firstOpen.current;
        if (before.lastReadAt && Date.now() - before.lastReadAt > 2 * 86400000 && before.fraction > 0.01) {
          setRecap({
            ago: timeAgo(before.lastReadAt),
            percent: Math.round(before.fraction * 100),
            label: before.label,
            ...(({ text, kind }) => ({ passage: text, passageKind: kind }))(passageNear(view.lastLocation?.range)),
            highlights: [...before.highlights].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 3),
          });
        }
        noteListen(book.id, 0);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "This book couldn't be opened.");
          setState("error");
        }
      }
    })();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") void viewRef.current?.goLeft();
      if (e.key === "ArrowRight" || e.key === " ") void viewRef.current?.goRight();
    };
    document.addEventListener("keydown", onKey);
    const onHide = () => document.visibilityState === "hidden" && listeningStopped();
    document.addEventListener("visibilitychange", onHide);
    return () => {
      cancelled = true;
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onHide);
      window.clearTimeout(idle.current);
      listeningStopped();
      view?.close();
      view?.remove();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id]);

  // ---- typography and layout ----
  function applyLayout(view: FoliateView) {
    const r = view.renderer;
    if (fixed) {
      r.setAttribute("zoom", st.flow === "scrolled" ? "fit-width" : "fit-page");
      return;
    }
    r.setAttribute("flow", st.flow);
    r.setAttribute("gap", `${st.margin}%`);
    r.setAttribute("margin", "44px");
    r.setAttribute("max-inline-size", "760px");
    r.setAttribute("max-column-count", window.innerWidth >= 1000 ? "2" : "1");
    r.setStyles?.(bookCSS({ ...st, fg: colors.fg, dark: colors.dark }));
  }
  useEffect(() => {
    const view = viewRef.current as unknown as { renderer?: { getContents?: () => Array<{ doc: Document }> } } | null;
    if (!fixed) view?.renderer?.getContents?.().forEach(({ doc }) => applyBionic(doc, st.bionic));
  }, [st.bionic, state, fixed]);
  useEffect(() => {
    if (viewRef.current) applyLayout(viewRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.size, st.spacing, st.font, st.justify, st.flow, st.margin, st.tint, appDark, state]);

  // ---- selection actions ----
  const clearSelection = () => {
    setSel(null);
    try {
      // clear the native selection inside every rendered section
      const view = viewRef.current as unknown as { renderer: { getContents: () => Array<{ doc: Document }> } } | null;
      view?.renderer.getContents().forEach(({ doc }) => doc.getSelection()?.removeAllRanges());
    } catch {
      // nothing selected
    }
  };

  const highlight = async (color: HighlightColor) => {
    if (!sel || !viewRef.current) return;
    const view = viewRef.current;
    if (sel.existing) {
      updateNotes(book.id, (n) => ({ cfiHighlights: (n.cfiHighlights || []).map((h) => (h.id === sel.existing!.id ? { ...h, color } : h)) }));
      await view.addAnnotation({ value: sel.cfi, color: HIGHLIGHT_INK[color] });
      setSel({ ...sel, existing: { ...sel.existing, color } });
      return;
    }
    const h: CfiHighlight = { id: `${Date.now()}`, cfi: sel.cfi, color, note: "", text: sel.text, label: loc.label, createdAt: new Date().toISOString() };
    updateNotes(book.id, (n) => ({ cfiHighlights: [...(n.cfiHighlights || []), h] }));
    await view.addAnnotation({ value: sel.cfi, color: HIGHLIGHT_INK[color] });
    clearSelection();
  };
  const removeHighlight = async () => {
    if (!sel?.existing) return;
    updateNotes(book.id, (n) => ({ cfiHighlights: (n.cfiHighlights || []).filter((h) => h.id !== sel.existing!.id) }));
    await viewRef.current?.deleteAnnotation({ value: sel.cfi });
    clearSelection();
  };
  const openNote = () => {
    setNoteDraft(sel?.existing?.note || "");
    setSheet("note");
  };
  const saveNote = async () => {
    if (!sel) return;
    const note = noteDraft.trim();
    if (sel.existing) {
      updateNotes(book.id, (n) => ({ cfiHighlights: (n.cfiHighlights || []).map((h) => (h.id === sel.existing!.id ? { ...h, note } : h)) }));
    } else {
      const h: CfiHighlight = { id: `${Date.now()}`, cfi: sel.cfi, color: "yellow", note, text: sel.text, label: loc.label, createdAt: new Date().toISOString() };
      updateNotes(book.id, (n) => ({ cfiHighlights: [...(n.cfiHighlights || []), h] }));
      await viewRef.current?.addAnnotation({ value: sel.cfi, color: HIGHLIGHT_INK.yellow });
    }
    setSheet(null);
    clearSelection();
  };
  const copy = async () => {
    if (!sel) return;
    await navigator.clipboard?.writeText(`“${sel.text}” — ${book.author}, ${book.title}`).catch(() => {});
    say("Copied");
  };
  const share = () => sel && navigator.share?.({ text: `“${sel.text}” — ${book.author}, ${book.title}` }).catch(() => {});
  const keepLine = () => {
    if (!sel) return;
    saveQuote(book, 0, 0, sel.text.length > 400 ? sel.text.slice(0, 400) + "…" : sel.text);
    say("Saved to your lines");
    clearSelection();
  };
  const lookUp = async () => {
    const term = sel ? lookupTerm(sel.text) : null;
    if (!term) return say("Select a single word or a short name to look it up");
    setSheet("define");
    setDef({ term, result: null, loading: true });
    try {
      setDef({ term, result: await define(term), loading: false });
    } catch (e) {
      setDef({ term, result: null, loading: false, error: e instanceof Error ? e.message : "Lookup failed" });
    }
  };

  const whoIs = async () => {
    const view = viewRef.current;
    if (!sel || !view) return;
    const name = sel.text.trim();
    clearSelection();
    setSheet("who");
    setWho({ name, groups: [], loading: 0 });
    const CFI = await import(/* @vite-ignore */ new URL("foliate/epubcfi.js", document.baseURI).href);
    const here = view.lastLocation?.cfi;
    const groups: MentionGroup[] = [];
    // Label each section by the chapters it really holds ("CHAPTER I. – CHAPTER VIII.")
    const nav = view as unknown as { resolveNavigation: (t: string) => { index: number } | undefined };
    const bySection = new Map<number, string[]>();
    for (const t of flattenToc(view.book.toc)) {
      try {
        const idx = nav.resolveNavigation(t.href)?.index;
        if (idx != null) bySection.set(idx, [...(bySection.get(idx) || []), t.label.trim()]);
      } catch {
        // unresolvable entry
      }
    }
    const sectionLabel = (cfi: string, fallback: string) => {
      try {
        const labels = bySection.get(nav.resolveNavigation(cfi)?.index ?? -1) || [];
        return labels.length > 1 ? `${labels[0]} – ${labels[labels.length - 1]}` : labels[0] || fallback;
      } catch {
        return fallback;
      }
    };
    let count = 0;
    for await (const ev of view.search({ query: name, matchCase: true, matchWholeWords: true } as { query: string })) {
      if (ev === "done") break;
      if (ev.progress != null) setWho((w) => (w ? { ...w, loading: ev.progress! } : w));
      if (ev.subitems?.length) {
        groups.push({
          label: sectionLabel(ev.subitems[0].cfi, ev.label?.trim() || ""),
          mentions: ev.subitems.map((h) => ({ cfi: h.cfi, pre: h.excerpt.pre, match: h.excerpt.match, post: h.excerpt.post, ahead: !!here && CFI.compare(h.cfi, here) > 0 })),
        });
        count += ev.subitems.length;
        if (count > 3000) break;
      }
    }
    view.clearSearch();
    setWho({ name, groups, loading: null });
  };
  const bookLanguage = (() => {
    const lang = (viewRef.current?.book.metadata as { language?: unknown } | undefined)?.language;
    return (Array.isArray(lang) ? lang[0] : typeof lang === "string" ? lang : "en") || "en";
  })();

  // ---- bookmarks, search, export ----
  const marks = notes.cfiBookmarks || [];
  const markHere = marks.find((b) => Math.abs(b.fraction - loc.fraction) < 0.004);
  const toggleBookmark = () => {
    if (!loc.cfi) return;
    updateNotes(book.id, (n) => ({
      cfiBookmarks: markHere
        ? (n.cfiBookmarks || []).filter((b) => b.id !== markHere.id)
        : [...(n.cfiBookmarks || []), { id: `${Date.now()}`, cfi: loc.cfi, label: loc.label || "Bookmark", fraction: loc.fraction, createdAt: new Date().toISOString() }],
    }));
  };
  const goTo = async (target: string) => {
    setSheet(null);
    await viewRef.current?.goTo(target).catch(() => {});
  };
  const runSearch = async () => {
    const view = viewRef.current;
    const q = query.trim();
    if (!view || q.length < 2) return;
    setResults([]);
    setSearching(0);
    const found: Array<{ label: string; hits: SearchHit[] }> = [];
    for await (const ev of view.search({ query: q })) {
      if (ev === "done") break;
      if (ev.progress != null) setSearching(ev.progress);
      if (ev.subitems?.length) {
        found.push({ label: ev.label || "", hits: ev.subitems });
        setResults([...found]);
      }
      if (found.reduce((a, r) => a + r.hits.length, 0) > 200) break;
    }
    setSearching(null);
  };
  const exportNotes = () => {
    const hs = notes.cfiHighlights || [];
    const lines = [`# ${book.title}`, book.author, ""];
    let last = "";
    for (const h of hs) {
      if (h.label && h.label !== last) lines.push(`## ${h.label}`, "");
      last = h.label;
      lines.push(`> ${h.text}`, ...(h.note ? ["", h.note] : []), "");
    }
    const file = new File([lines.join("\n")], `${book.title} — highlights.md`, { type: "text/markdown" });
    if (navigator.canShare?.({ files: [file] })) navigator.share({ files: [file] }).catch(() => {});
    else {
      const url = URL.createObjectURL(file);
      Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
  };

  const toc = useMemo(() => flattenToc(viewRef.current?.book.toc || []), [state]);
  const quizChapter = book.chapters.find((c) => c.quiz.length && loc.label && c.title.trim().toLowerCase() === loc.label.toLowerCase());
  const pct = Math.round(loc.fraction * 100);

  return (
    <div className="h-full flex flex-col text-[var(--ink)]" style={{ background: colors.bg }}>
      <header className={`shrink-0 flex items-center justify-between gap-2 px-4 pt-safe-header pb-2 transition-opacity ${chrome ? "" : "opacity-0 pointer-events-none"}`} style={{ color: colors.fg }}>
        <button onClick={onBack} className="flex items-center gap-1 h-11 pr-2 font-bold text-[15px] shrink-0">
          <ChevronLeft className="w-5 h-5" /> Shelf
        </button>
        <button onClick={() => setSheet("details")} className="min-w-0 text-center" aria-label={`${book.title} — edit title and author`}>
          <p className="serif italic font-semibold text-[15px] truncate">{book.title}</p>
          <p className="text-[11px] font-extrabold tracking-wider uppercase opacity-60 truncate">{loc.label || book.author}</p>
        </button>
        <div className="flex gap-1.5 shrink-0">
          {(!fixed || onListenText) && (
            <button aria-label="Listen with Audi's voice" aria-pressed={narrator.active} onClick={() => (fixed ? onListenText?.() : setSheet("voice"))} className="w-11 h-11 rounded-2xl flex items-center justify-center"
              style={{ background: narrator.active ? "#6D4AFF" : colors.dark ? "#26262A" : "#F3EDE2", color: narrator.active ? "#fff" : undefined }}>
              <Headphones className="w-5 h-5" />
            </button>
          )}
          <button aria-label="Text and page settings" onClick={() => setSheet("type")} className="w-11 h-11 rounded-2xl serif font-bold text-[17px]" style={{ background: colors.dark ? "#26262A" : "#F3EDE2" }}>Aa</button>
        </div>
      </header>

      <div className={`shrink-0 mx-5 h-[3px] rounded-full transition-opacity ${chrome ? "" : "opacity-0"}`} style={{ background: colors.dark ? "#2A2A2E" : "#E8DFD0" }}>
        <div className="h-full rounded-full bg-[var(--lamp-strong)]" style={{ width: `${pct}%` }} />
      </div>

      <div ref={hostRef} className="relative flex-1 min-h-0">
        {st.ruler && state === "ready" && <FocusRuler lineHeight={st.size * st.spacing} dim={colors.dark ? "rgba(0,0,0,0.55)" : "rgba(31,26,21,0.22)"} />}
        {state !== "ready" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center" style={{ color: colors.fg }}>
            {state === "loading" ? <><Loader2 className="w-7 h-7 animate-spin opacity-60" /><p className="text-sm font-bold opacity-70">Opening {book.title}…</p></> : (
              <><p className="font-extrabold">This book couldn't be opened</p><p className="text-sm opacity-70">{error}</p>
                {onReflow && <button className="btn-quiet mt-2" onClick={onReflow}>Read as plain text instead</button>}</>
            )}
          </div>
        )}
      </div>

      {sel && (
        <div className="shrink-0 mx-3 mb-2 p-2 rounded-[20px] bg-[var(--surface)] border border-[var(--line2)] flex items-center gap-0.5 overflow-x-auto scrollbar-none" style={{ boxShadow: "0 12px 30px var(--shadow)" }} role="toolbar" aria-label="Selection actions">
          {COLORS.map((c) => (
            <button key={c} aria-label={`Highlight ${c}`} aria-pressed={sel.existing?.color === c} onClick={() => highlight(c)}
              className="w-9 h-9 rounded-full shrink-0 border-2 mx-0.5" style={{ background: HIGHLIGHT_BG[c], borderColor: sel.existing?.color === c ? "#6D4AFF" : "var(--line2)" }} />
          ))}
          <span className="w-px h-7 bg-[var(--line)] mx-1 shrink-0" />
          <button aria-label="Note" onClick={openNote} className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center"><StickyNote className="w-5 h-5" /></button>
          <button aria-label="Look up" onClick={lookUp} className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center"><BookA className="w-5 h-5" /></button>
          {isName(sel.text) && <button aria-label="Who's this?" onClick={whoIs} className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center"><Users className="w-5 h-5" /></button>}
          <button aria-label="Translate" onClick={() => { setTranslating(sel.text); setSheet("translate"); }} className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center"><Languages className="w-5 h-5" /></button>
          <button aria-label="Save to Saved lines" onClick={keepLine} className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center"><Quote className="w-5 h-5" /></button>
          <button aria-label="Copy" onClick={copy} className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center"><Copy className="w-5 h-5" /></button>
          {"share" in navigator && <button aria-label="Share" onClick={share} className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center"><Share className="w-5 h-5" /></button>}
          {sel.existing && <button aria-label="Remove highlight" onClick={removeHighlight} className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center text-[var(--ink3)]"><Trash2 className="w-5 h-5" /></button>}
        </div>
      )}
      {flash && <p role="status" className="shrink-0 text-center text-xs font-bold text-[var(--teal-ink)] pb-1">{flash}</p>}
      <ListenBar n={narrator} onSettings={() => setSheet("voice")} />

      <div className={`shrink-0 px-4 pt-2 pb-safe-bar transition-opacity ${chrome ? "" : "opacity-0 pointer-events-none"}`} style={{ color: colors.fg }}>
        <input type="range" min={0} max={1} step={0.001} value={loc.fraction} aria-label="Position in book" list="section-ticks"
          onChange={(e) => void viewRef.current?.goToFraction(parseFloat(e.target.value))} className="w-full accent-[#6D4AFF] mb-2" dir={viewRef.current?.book.dir || "ltr"} />
        <datalist id="section-ticks">{fractions.map((f, i) => <option key={i} value={f} />)}</datalist>
        <div className="flex items-center justify-between">
          <button aria-label="Previous page" onClick={() => viewRef.current?.goLeft()} className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: colors.dark ? "#1F1F22" : "#F3EDE2" }}><ChevronLeft className="w-5 h-5" /></button>
          <button aria-label="Contents, notes and bookmarks" onClick={() => setSheet("contents")} className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: colors.dark ? "#1F1F22" : "#F3EDE2" }}><List className="w-5 h-5" /></button>
          <div className="text-center min-w-0 px-1">
            <p className="text-[13px] font-extrabold">{pct}%</p>
            <p className="text-[11px] font-bold opacity-60 whitespace-nowrap">{fixed ? "" : loc.minutes > 0 ? `${loc.minutes} min left in chapter` : "End of chapter"}</p>
          </div>
          <button aria-label="Search this book" onClick={() => setSheet("search")} className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: colors.dark ? "#1F1F22" : "#F3EDE2" }}><Search className="w-5 h-5" /></button>
          <button aria-label={markHere ? "Remove bookmark" : "Bookmark this page"} aria-pressed={!!markHere} onClick={toggleBookmark} className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: colors.dark ? "#1F1F22" : "#F3EDE2", color: markHere ? "var(--lamp-ink)" : undefined }}>
            {markHere ? <BookmarkCheck className="w-5 h-5" /> : <Bookmark className="w-5 h-5" />}
          </button>
          <button aria-label="Next page" onClick={() => viewRef.current?.goRight()} className="w-12 h-12 rounded-2xl flex items-center justify-center" style={{ background: colors.dark ? "#1F1F22" : "#F3EDE2" }}><ChevronRight className="w-5 h-5" /></button>
        </div>
      </div>

      {sheet === "type" && (
        <Sheet title="Text and page" onClose={() => setSheet(null)}>
          {fixed ? (
            <>
              <p className="eyebrow">Page fit</p>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <button role="radio" aria-checked={st.flow !== "scrolled"} onClick={() => setReaderSettings({ flow: "paginated" })} className="chip">Whole page</button>
                <button role="radio" aria-checked={st.flow === "scrolled"} onClick={() => setReaderSettings({ flow: "scrolled" })} className="chip">Fit width</button>
              </div>
              {onReflow && (
                <button className="btn-quiet w-full mt-4" onClick={onReflow}><AlignLeft className="w-4.5 h-4.5" /> Reflow as text — adjustable size</button>
              )}
            </>
          ) : (
            <>
              <p className="eyebrow">Size</p>
              <div className="flex items-center gap-2 mt-2">
                {SIZES.map((s, i) => (
                  <button key={s} role="radio" aria-checked={st.size === s} aria-label={`Text size ${i + 1}`} onClick={() => setReaderSettings({ size: s })} className="chip flex-1 !px-0 serif font-bold" style={{ fontSize: 13 + i * 2.5 }}>A</button>
                ))}
              </div>
              <p className="eyebrow mt-5">Typeface</p>
              <div className="grid grid-cols-2 gap-2 mt-2">
                {([["original", "Publisher's"], ["serif", "Literata"], ["sans", "Sans"], ["dyslexic", "Easy read"]] as const).map(([id, label]) => (
                  <button key={id} role="radio" aria-checked={st.font === id} onClick={() => setReaderSettings({ font: id })} className="chip" style={{ fontFamily: id === "original" ? undefined : READER_FONTS[id] }}>{label}</button>
                ))}
              </div>
              <p className="eyebrow mt-5">Line spacing</p>
              <div className="grid grid-cols-3 gap-2 mt-2">
                {SPACINGS.map(([v, l]) => <button key={v} role="radio" aria-checked={st.spacing === v} onClick={() => setReaderSettings({ spacing: v })} className="chip">{l}</button>)}
              </div>
              <p className="eyebrow mt-5">Margins</p>
              <div className="grid grid-cols-3 gap-2 mt-2">
                {([[3, "Narrow"], [6, "Normal"], [10, "Wide"]] as const).map(([v, l]) => <button key={v} role="radio" aria-checked={st.margin === v} onClick={() => setReaderSettings({ margin: v })} className="chip">{l}</button>)}
              </div>
              <p className="eyebrow mt-5">Turn pages by</p>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <button role="radio" aria-checked={st.flow === "paginated"} onClick={() => setReaderSettings({ flow: "paginated" })} className="chip">Swiping pages</button>
                <button role="radio" aria-checked={st.flow === "scrolled"} onClick={() => setReaderSettings({ flow: "scrolled" })} className="chip">Scrolling</button>
              </div>
              <div className="flex items-center justify-between mt-5 py-2">
                <span className="text-[15px] font-extrabold">Justify text</span>
                <Switch on={st.justify} onChange={(v) => setReaderSettings({ justify: v })} label="Justify text" />
              </div>
            </>
          )}
          <p className="eyebrow mt-5">Reading comfort</p>
          <div className="mt-1 divide-y divide-[var(--line)]">
            <div className="flex items-center justify-between gap-3 py-3">
              <span className="min-w-0"><span className="block text-[15px] font-extrabold">Focus ruler</span><span className="block text-xs muted">A clear band to read through; drag it down the page.</span></span>
              <Switch on={st.ruler} onChange={(v) => setReaderSettings({ ruler: v })} label="Focus ruler" />
            </div>
            {!fixed && (
              <div className="flex items-center justify-between gap-3 py-3">
                <span className="min-w-0"><span className="block text-[15px] font-extrabold">Bold word-starts</span><span className="block text-xs muted">Guides the eye along each line. Some readers find it faster.</span></span>
                <Switch on={st.bionic} onChange={(v) => setReaderSettings({ bionic: v })} label="Bold word-starts" />
              </div>
            )}
          </div>
          <p className="eyebrow mt-4">Page</p>
          <div className="grid grid-cols-4 gap-2 mt-2">
            {(["auto", "paper", "sepia", "night"] as const).map((t) => {
              const c = pageColors(t, appDark);
              return <button key={t} role="radio" aria-checked={st.tint === t} onClick={() => setReaderSettings({ tint: t })} className="chip capitalize" style={st.tint === t ? undefined : { background: c.bg, color: c.fg }}>{t === "auto" ? "Theme" : t}</button>;
            })}
          </div>
        </Sheet>
      )}

      {sheet === "contents" && (
        <Sheet title={book.title} onClose={() => setSheet(null)}>
          <div role="tablist" className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-[var(--raised)]">
            {([["toc", "Contents"], ["notes", `Notes (${(notes.cfiHighlights || []).length})`], ["marks", `Bookmarks (${marks.length})`]] as const).map(([id, l]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`h-10 rounded-xl text-[13px] font-extrabold ${tab === id ? "bg-[var(--surface)] shadow" : "muted"}`}>{l}</button>
            ))}
          </div>
          {tab === "toc" && (
            <>
              {quizChapter && <button className="btn-quiet w-full mt-3" onClick={() => { setSheet(null); onOpenQuiz(quizChapter); }}><HelpCircle className="w-4.5 h-4.5" /> Quick quiz on “{quizChapter.title}”</button>}
              {toc.length === 0 && <p className="text-sm muted py-6 text-center">This book has no table of contents. Use the slider to move through it.</p>}
              <ol className="mt-2">
                {toc.map((t, i) => {
                  const here = loc.label && t.label?.trim() === loc.label;
                  return (
                    <li key={i}>
                      <button onClick={() => goTo(t.href)} className="w-full flex items-center gap-2 py-3 text-left border-b border-[var(--line)]" style={{ paddingLeft: t.depth * 16 }}>
                        <span className={`flex-1 min-w-0 text-[15px] truncate ${t.depth ? "font-semibold" : "font-bold"} ${here ? "text-[var(--lamp-ink)]" : ""}`}>{t.label?.trim()}</span>
                        {here && <span className="text-xs font-extrabold text-[var(--lamp-ink)]">Reading</span>}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
          {tab === "notes" && (
            <div className="mt-3">
              {(notes.cfiHighlights || []).length === 0 ? (
                <p className="text-sm muted py-6 text-center">Press and hold any words to highlight them or add a note.</p>
              ) : (
                <>
                  <button className="btn-quiet w-full mb-3" onClick={exportNotes}><Download className="w-4.5 h-4.5" /> Export highlights</button>
                  <ul className="flex flex-col gap-2">
                    {(notes.cfiHighlights || []).map((h) => (
                      <li key={h.id}>
                        <button onClick={() => goTo(h.cfi)} className="card !rounded-[18px] w-full text-left p-3.5 flex gap-3">
                          <span className="w-1.5 rounded-full shrink-0" style={{ background: HIGHLIGHT_INK[h.color] }} />
                          <span className="min-w-0">
                            <span className="block serif text-[15px] leading-snug line-clamp-3">{h.text}</span>
                            {h.note && <span className="block text-[13px] mt-1.5 text-[var(--soft)]">{h.note}</span>}
                            {h.label && <span className="block text-xs font-bold muted mt-1.5">{h.label}</span>}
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
              {marks.length === 0 && <p className="text-sm muted py-6 text-center">Tap the bookmark at the bottom to keep your place.</p>}
              {marks.map((b) => (
                <li key={b.id} className="flex gap-2">
                  <button onClick={() => goTo(b.cfi)} className="card !rounded-[18px] flex-1 text-left p-3.5">
                    <span className="block text-xs font-extrabold text-[var(--lamp-ink)]">{Math.round(b.fraction * 100)}%</span>
                    <span className="block serif text-[15px] leading-snug mt-1 line-clamp-2">{b.label}</span>
                  </button>
                  <button aria-label="Delete bookmark" onClick={() => updateNotes(book.id, (n) => ({ cfiBookmarks: (n.cfiBookmarks || []).filter((x) => x.id !== b.id) }))} className="w-11 text-[var(--ink3)] flex items-center justify-center"><Trash2 className="w-4 h-4" /></button>
                </li>
              ))}
            </ul>
          )}
          <button onClick={() => setSheet("details")} className="btn-quiet w-full mt-5">Edit title and author</button>
          {onReflow && <button onClick={onReflow} className="w-full mt-2 h-11 text-sm font-extrabold text-[var(--link)]">Read as plain text</button>}
          <button onClick={() => confirm(`Remove "${book.title}" with its highlights and notes from your shelf?`) && onDelete()} className="w-full mt-2 h-11 text-sm font-extrabold text-[#C2416A]">Remove book from shelf</button>
        </Sheet>
      )}

      {sheet === "search" && (
        <Sheet title="Search this book" onClose={() => { viewRef.current?.clearSearch(); setSheet(null); }}>
          <form onSubmit={(e) => { e.preventDefault(); void runSearch(); }} className="flex gap-2">
            <input autoFocus type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="A word, a name, a phrase…" id="book-search"
              className="flex-1 h-12 px-4 rounded-2xl bg-[var(--surface)] border-2 border-[var(--line)] focus:border-[#6D4AFF] outline-none font-bold text-base" />
            <button className="btn-primary !min-h-12 shrink-0" disabled={searching !== null}>{searching !== null ? `${Math.round(searching * 100)}%` : "Find"}</button>
          </form>
          {searching === null && results.length === 0 && query && <p className="text-sm muted mt-3">No matches yet — press Find.</p>}
          <div className="mt-2">
            {results.map((r, i) => (
              <div key={i}>
                {r.label && <p className="eyebrow mt-4 mb-1">{r.label}</p>}
                {r.hits.map((h) => (
                  <button key={h.cfi} onClick={() => goTo(h.cfi)} className="w-full text-left py-3 border-b border-[var(--line)] serif text-[15px] leading-snug">
                    …{h.excerpt.pre}<mark className="bg-[var(--hl-yellow)] text-inherit rounded px-0.5">{h.excerpt.match}</mark>{h.excerpt.post}…
                  </button>
                ))}
              </div>
            ))}
          </div>
        </Sheet>
      )}

      {recap && state === "ready" && <RecapSheet title={book.title} recap={recap} onClose={() => setRecap(null)} onGoTo={(cfi) => { setRecap(null); void viewRef.current?.goTo(cfi); }} />}
      {sheet === "who" && who && <WhoSheet name={who.name} groups={who.groups} loading={who.loading} onClose={() => { setSheet(null); setWho(null); }} onGoTo={(cfi) => goTo(cfi)} />}
      {sheet === "translate" && translating && <TranslateSheet text={translating} from={bookLanguage} onClose={() => { setSheet(null); clearSelection(); }} />}

      {sheet === "voice" && <VoiceSheet n={narrator} onClose={() => setSheet(null)} />}
      {sheet === "details" && (
        <BookDetailsSheet book={book} onClose={() => setSheet(null)} onSave={(b) => { onUpdateBook(b); setSheet(null); }} onDelete={onDelete} />
      )}

      {sheet === "note" && sel && (
        <Sheet title="Note" onClose={() => setSheet(null)}>
          <blockquote className="serif text-[15px] leading-snug border-l-4 pl-3 py-1 line-clamp-6" style={{ borderColor: "var(--lamp-strong)" }}>{sel.text}</blockquote>
          <textarea autoFocus value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} rows={5} placeholder="What does this make you think?" id="note-text"
            className="w-full mt-3 p-3.5 rounded-2xl bg-[var(--surface)] border-2 border-[var(--line)] focus:border-[#6D4AFF] outline-none text-base resize-none" />
          <button className="btn-primary w-full mt-3" onClick={saveNote}>Save note</button>
        </Sheet>
      )}

      {sheet === "define" && def && (
        <Sheet title={def.result?.word || def.term} onClose={() => { setSheet(null); clearSelection(); }}>
          {def.loading ? <p className="flex items-center gap-2 muted"><Loader2 className="w-4 h-4 animate-spin" /> Looking up…</p> : def.error ? (
            <p className="muted">{def.error}</p>
          ) : !def.result ? (
            <p className="muted">No definition found for “{def.term}”.</p>
          ) : (
            <>
              {def.result.phonetic && <p className="muted -mt-1 mb-2">{def.result.phonetic}</p>}
              <ol className="flex flex-col gap-3">
                {def.result.senses.map((s, i) => (
                  <li key={i} className="list-none">
                    {s.partOfSpeech && <span className="text-xs font-extrabold text-[var(--link)]">{s.partOfSpeech}</span>}
                    <p className="text-[15px] leading-relaxed">{s.definition}</p>
                    {s.example && <p className="text-sm italic muted">“{s.example}”</p>}
                  </li>
                ))}
              </ol>
              {def.result.source === "wikipedia" && def.result.url && <a href={def.result.url} target="_blank" rel="noopener noreferrer" className="block mt-3 text-sm font-bold text-[var(--link)]">Read more on Wikipedia</a>}
              <button className="btn-quiet w-full mt-4" disabled={isWordSaved(def.result.word)} onClick={() => {
                saveWord({ word: def.result!.word, definition: def.result!.senses[0]?.definition || "", bookTitle: book.title, sentence: sel?.sentence || "", savedAt: new Date().toISOString() });
                say("Word saved");
                setSheet(null);
                clearSelection();
              }}><Star className="w-4.5 h-4.5" /> {isWordSaved(def.result.word) ? "Saved to your words" : "Save to my words"}</button>
              <p className="text-[11px] text-[var(--ink3)] mt-3">{def.result.source === "dictionary" ? "Free Dictionary API" : "Wikipedia"} · kept on this device for offline use</p>
            </>
          )}
        </Sheet>
      )}
    </div>
  );
}
