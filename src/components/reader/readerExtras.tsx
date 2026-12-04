import { useEffect, useRef, useState } from "react";
import { GripHorizontal, Loader2, Languages, ArrowRight } from "lucide-react";
import { Sheet } from "../habit/ui";
import { HIGHLIGHT_INK, CfiHighlight } from "../../lib/reader";
import { LANGUAGES, translate, getTarget, setTarget } from "../../lib/translate";

// Reading tools shared by the book viewer: the focus ruler, bold word-starts,
// the "Previously…" recap, "Who's this?" and sentence translation.

// ---- Focus ruler ----------------------------------------------------------

/** A clear band to read through, with the page above and below softly dimmed. Drag the grip to move it. */
export function FocusRuler({ lineHeight, dim }: { lineHeight: number; dim: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(() => {
    try {
      return Number(localStorage.getItem("aubi_ruler_top")) || 0.34;
    } catch {
      return 0.34;
    }
  });
  const band = Math.round(lineHeight * 3.2);
  const move = (clientY: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const t = Math.min(0.92, Math.max(0.02, (clientY - r.top - band / 2) / r.height));
    setTop(t);
    try {
      localStorage.setItem("aubi_ruler_top", String(t));
    } catch {
      // not remembered
    }
  };
  return (
    <div ref={box} className="absolute inset-0 z-10 pointer-events-none" aria-hidden="false">
      <div className="absolute inset-x-0 top-0" style={{ height: `${top * 100}%`, background: dim }} />
      <div className="absolute inset-x-0" style={{ top: `calc(${top * 100}% + ${band}px)`, bottom: 0, background: dim }} />
      <div className="absolute inset-x-0" style={{ top: `${top * 100}%`, height: band, boxShadow: "inset 0 1px 0 color-mix(in srgb, var(--lamp) 70%, transparent), inset 0 -1px 0 color-mix(in srgb, var(--lamp) 70%, transparent)" }} />
      <button
        type="button"
        aria-label="Move the focus ruler (drag, or use the arrow keys)"
        className="absolute right-1.5 w-9 h-11 rounded-xl flex items-center justify-center pointer-events-auto touch-none"
        style={{ top: `calc(${top * 100}% + ${band / 2}px - 22px)`, background: "color-mix(in srgb, var(--lamp) 85%, white)", color: "#1A1206" }}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => e.buttons && move(e.clientY)}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") setTop((t) => Math.max(0.02, t - 0.03));
          if (e.key === "ArrowDown") setTop((t) => Math.min(0.92, t + 0.03));
        }}
      >
        <GripHorizontal className="w-4 h-4" />
      </button>
    </div>
  );
}

// ---- Bold word-starts ------------------------------------------------------

const HEAD = "aubi-bio-head";
const TAIL = "aubi-bio-tail";

/** CSS for the word-start highlights (styles only apply where the ranges are set). */
export const bionicCSS = (fg: string) => `
::highlight(${HEAD}) { color: ${fg}; text-shadow: 0.25px 0 0 ${fg}, -0.25px 0 0 ${fg}; }
::highlight(${TAIL}) { color: color-mix(in srgb, ${fg} 62%, transparent); }`;

/**
 * Bold the first part of every word with the CSS Custom Highlight API. The
 * book's DOM is never changed, so highlights and positions (CFIs) stay exact.
 */
export function applyBionic(doc: Document, on: boolean): void {
  const win = doc.defaultView as (Window & { Highlight?: new (...r: Range[]) => unknown; CSS: { highlights?: Map<string, unknown> } }) | null;
  const registry = win?.CSS?.highlights;
  if (!win || !registry || !win.Highlight) return;
  registry.delete(HEAD);
  registry.delete(TAIL);
  if (!on || !doc.body) return;
  const heads: Range[] = [];
  const tails: Range[] = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest("script, style, code, pre") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  const word = /\p{L}[\p{L}\p{M}'’]*/gu;
  let node: Node | null;
  while ((node = walker.nextNode()) && heads.length < 60000) {
    const text = node.textContent || "";
    for (const m of text.matchAll(word)) {
      const len = m[0].length;
      if (len < 2) continue;
      const head = len <= 3 ? 1 : Math.ceil(len * 0.45);
      const start = m.index!;
      const h = doc.createRange();
      h.setStart(node, start);
      h.setEnd(node, start + head);
      heads.push(h);
      const t = doc.createRange();
      t.setStart(node, start + head);
      t.setEnd(node, start + len);
      tails.push(t);
    }
  }
  registry.set(HEAD, new win.Highlight(...heads));
  registry.set(TAIL, new win.Highlight(...tails));
}

// ---- "Previously in this book…" -------------------------------------------

export interface Recap {
  ago: string;
  percent: number;
  label?: string;
  passage: string;
  /** "before": the lines just read; "after": the lines about to be read (stopped at a chapter start). */
  passageKind: "before" | "after";
  highlights: CfiHighlight[];
}

export function timeAgo(ms: number): string {
  const days = Math.round((Date.now() - ms) / 86400000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (days < 7) return rtf.format(-days, "day");
  if (days < 60) return rtf.format(-Math.round(days / 7), "week");
  return rtf.format(-Math.round(days / 30), "month");
}

/** The lines just before a position — or, at the start of a chapter, the lines just after it. */
export function passageNear(range: Range | undefined | null): { text: string; kind: "before" | "after" } {
  const before = passageBefore(range);
  if (before.length >= 120 || !range) return { text: before, kind: "before" };
  try {
    const doc = range.startContainer.ownerDocument;
    const post = doc!.createRange();
    post.setStart(range.startContainer, range.startOffset);
    post.setEndAfter(doc!.body.lastChild!);
    const text = post.toString().replace(/\s+/g, " ").trim();
    const cut = text.slice(0, 420);
    const end = cut.search(/[.!?]["”’)]?\s[^.!?]*$/);
    return { text: (end > 120 ? cut.slice(0, end + 1) : cut + "…").trim(), kind: "after" };
  } catch {
    return { text: before, kind: "before" };
  }
}

/** The last few sentences before a position in a section document. */
export function passageBefore(range: Range | undefined | null, max = 520): string {
  if (!range) return "";
  try {
    const doc = range.startContainer.ownerDocument;
    if (!doc?.body) return "";
    const pre = doc.createRange();
    pre.setStart(doc.body, 0);
    pre.setEnd(range.startContainer, range.startOffset);
    const text = pre.toString().replace(/\s+/g, " ").trim();
    if (text.length <= max) return text;
    const tail = text.slice(-max);
    const cut = tail.search(/[.!?]["”’)]?\s+[A-Z“"]/);
    return (cut > 0 && cut < max * 0.6 ? tail.slice(cut + 1) : "…" + tail).trim();
  } catch {
    return "";
  }
}

export function RecapSheet({ title, recap, onClose, onGoTo }: { title: string; recap: Recap; onClose: () => void; onGoTo: (cfi: string) => void }) {
  return (
    <Sheet title={`Previously in ${title}`} onClose={onClose}>
      <p className="text-sm muted -mt-1">
        You last read {recap.ago}, {recap.percent}% of the way in{recap.label ? `, in ${recap.label.replace(/[.\s]+$/, "")}` : ""}.
      </p>
      {recap.passage && (
        <figure className="mt-4 rounded-3xl p-5 relative" style={{ background: "var(--raised)" }}>
          <figcaption className="text-xs font-extrabold muted mb-2">{recap.passageKind === "before" ? "Where you stopped" : "Picking up with"}</figcaption>
          <blockquote className="serif italic text-[17px] leading-relaxed text-[var(--soft)]">{recap.passage}</blockquote>
        </figure>
      )}
      {recap.highlights.length > 0 && (
        <section className="mt-5">
          <h3 className="text-[13px] font-extrabold">Your last highlights</h3>
          <ul className="flex flex-col gap-2 mt-2">
            {recap.highlights.map((h) => (
              <li key={h.id}>
                <button onClick={() => onGoTo(h.cfi)} className="card !rounded-[18px] w-full text-left p-3.5 flex gap-3">
                  <span className="w-1.5 rounded-full shrink-0" style={{ background: HIGHLIGHT_INK[h.color] }} />
                  <span className="min-w-0">
                    <span className="block serif text-[15px] leading-snug line-clamp-3">{h.text}</span>
                    {h.note && <span className="block text-[13px] mt-1 text-[var(--soft)]">{h.note}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <button className="btn-primary w-full mt-5" onClick={onClose}>Continue reading</button>
    </Sheet>
  );
}

// ---- "Who's this?" ---------------------------------------------------------

export interface Mention {
  cfi: string;
  pre: string;
  match: string;
  post: string;
  ahead: boolean; // beyond the reader's current position (a possible spoiler)
}
export interface MentionGroup {
  label: string;
  mentions: Mention[];
}

/** A selection that reads like a name: one to three capitalised words. */
export const isName = (text: string) => {
  const t = text.trim();
  return t.length > 1 && t.length <= 40 && /^(\p{Lu}[\p{L}'’.-]*)(\s+\p{Lu}[\p{L}'’.-]*){0,2}$/u.test(t);
};

export function WhoSheet({ name, groups, loading, onClose, onGoTo }: { name: string; groups: MentionGroup[]; loading: number | null; onClose: () => void; onGoTo: (cfi: string) => void }) {
  const [spoilers, setSpoilers] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const visible = groups.map((g) => ({ ...g, mentions: g.mentions.filter((m) => spoilers || !m.ahead) })).filter((g) => g.mentions.length);
  const total = visible.reduce((a, g) => a + g.mentions.length, 0);
  const ahead = groups.reduce((a, g) => a + g.mentions.filter((m) => m.ahead).length, 0);
  const first = visible[0]?.mentions[0];
  const peak = Math.max(1, ...visible.map((g) => g.mentions.length));
  return (
    <Sheet title={name} onClose={onClose}>
      {loading !== null ? (
        <p className="flex items-center gap-2 muted"><Loader2 className="w-4 h-4 animate-spin" /> Reading through the book… {Math.round(loading * 100)}%</p>
      ) : total === 0 ? (
        <p className="muted">“{name}” doesn't appear {spoilers ? "in this book" : "before this point"}.</p>
      ) : (
        <>
          <p className="text-[15px] -mt-1">
            Mentioned <b>{total}</b> {total === 1 ? "time" : "times"} in <b>{visible.length}</b> {visible.length === 1 ? "chapter" : "chapters"}{spoilers ? "" : " so far"}.
          </p>
          {first && (
            <button onClick={() => onGoTo(first.cfi)} className="mt-4 w-full text-left rounded-3xl p-5" style={{ background: "var(--raised)" }}>
              <span className="text-xs font-extrabold muted">First mention · {visible[0].label}</span>
              <span className="block serif text-[16px] leading-relaxed mt-1.5">…{first.pre}<mark className="bg-[var(--hl-yellow)] text-inherit rounded px-0.5">{first.match}</mark>{first.post}…</span>
            </button>
          )}
          <h3 className="text-[13px] font-extrabold mt-5">Where {name} appears</h3>
          <ul className="mt-2">
            {visible.map((g) => (
              <li key={g.label} className="border-b border-[var(--line)]">
                <button onClick={() => setOpen(open === g.label ? null : g.label)} aria-expanded={open === g.label} className="w-full flex items-center gap-3 py-3 text-left">
                  <span className="flex-1 min-w-0 text-sm font-bold truncate">{g.label || "Untitled section"}</span>
                  <span className="w-20 h-1.5 rounded-full bg-[var(--line)] shrink-0"><span className="block h-full rounded-full bg-[var(--lamp-strong)]" style={{ width: `${(g.mentions.length / peak) * 100}%` }} /></span>
                  <span className="w-8 text-right text-xs font-extrabold muted tabular-nums">{g.mentions.length}</span>
                </button>
                {open === g.label && (
                  <ul className="pb-2">
                    {g.mentions.slice(0, 12).map((m) => (
                      <li key={m.cfi}>
                        <button onClick={() => onGoTo(m.cfi)} className="w-full text-left py-2 pl-3 serif text-[14px] leading-snug text-[var(--soft)]">
                          …{m.pre}<b className="text-[var(--ink)]">{m.match}</b>{m.post}…
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {ahead > 0 && loading === null && (
        <label className="flex items-center justify-between gap-3 mt-4 text-sm font-bold">
          <span>Include the rest of the book <span className="muted font-semibold">({ahead} later {ahead === 1 ? "mention" : "mentions"} — may spoil)</span></span>
          <input type="checkbox" checked={spoilers} onChange={(e) => setSpoilers(e.target.checked)} className="w-5 h-5 accent-[#6D4AFF] shrink-0" id="who-spoilers" />
        </label>
      )}
    </Sheet>
  );
}

// ---- Translate -------------------------------------------------------------

export function TranslateSheet({ text, from, onClose }: { text: string; from: string; onClose: () => void }) {
  const [to, setTo] = useState(getTarget);
  const [state, setState] = useState<{ loading: boolean; out?: string; via?: string; error?: string }>({ loading: true });
  useEffect(() => {
    let live = true;
    setState({ loading: true });
    translate(text, from, to)
      .then((r) => live && setState({ loading: false, out: r.text, via: r.via }))
      .catch((e) => live && setState({ loading: false, error: e instanceof Error ? e.message : "Translation failed" }));
    return () => {
      live = false;
    };
  }, [text, from, to]);
  return (
    <Sheet title="Translate" onClose={onClose}>
      <blockquote className="serif text-[16px] leading-relaxed text-[var(--soft)] line-clamp-6">{text}</blockquote>
      <label className="flex items-center gap-2 mt-4 text-sm font-bold">
        <Languages className="w-4 h-4" /> <ArrowRight className="w-3.5 h-3.5 muted" />
        <select id="translate-to" value={to} onChange={(e) => { setTo(e.target.value); setTarget(e.target.value); }}
          className="h-10 px-3 rounded-xl bg-[var(--surface)] border border-[var(--line)] font-extrabold text-[15px]">
          {LANGUAGES.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
      </label>
      <div className="mt-3 rounded-3xl p-5 min-h-24" style={{ background: "var(--raised)" }}>
        {state.loading ? <p className="flex items-center gap-2 muted"><Loader2 className="w-4 h-4 animate-spin" /> Translating…</p>
          : state.error ? <p className="muted">{state.error}</p>
          : <p className="serif text-[17px] leading-relaxed">{state.out}</p>}
      </div>
      {state.via && <p className="text-[11px] text-[var(--ink3)] mt-2">{state.via === "on-device" ? "Translated on your device" : "Free translation by MyMemory"} · kept on this device</p>}
    </Sheet>
  );
}
