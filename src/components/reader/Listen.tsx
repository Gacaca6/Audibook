import { useEffect, useRef, useState } from "react";
import { Play, Pause, X, Loader2, Download, Check, Trash2, AlertTriangle, Volume2 } from "lucide-react";
import { Sheet } from "../habit/ui";
import {
  VOICES, getVoicePrefs, setVoicePrefs, supportsVoice, isInstalled, installVoice, removeVoice, getEngine, stopEngine,
  crashedLastTime, clearCrash, DOWNLOAD_MB, ensureVoice,
} from "../../lib/voice";
import { listeningStarted, listeningStopped } from "../../lib/habit";
import { registerEngine } from "../../lib/sleepTimer";
import { audioPlayer } from "../../lib/audioPlayer";

// Listening to your own books with Audi's voice (Kokoro, on the phone).
// The narrator walks the book sentence by sentence with foliate's TTS helper,
// highlights the sentence being read, turns pages and chapters by itself, and
// prepares the next sentences while the current one plays.

type FoliateTTSView = {
  lastLocation: { range?: Range } | null;
  initTTS: (granularity: string, highlight: (r: Range) => void) => Promise<void>;
  tts: { from: (r: Range) => string | undefined; start: () => string | undefined; next: () => string | undefined; setMark: (m: string) => void } | null;
  renderer: { scrollToAnchor?: (r: Range, select?: boolean) => Promise<void>; nextSection?: () => Promise<void>; getContents?: () => Array<{ index: number }> };
};

/** A tenth of a second of silence: played on the tap itself so iOS lets this element speak later. */
const SILENT = "data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQgAAAAAAAAAAAAAAA==";
export function unlockedAudio(): HTMLAudioElement {
  const a = new Audio(SILENT);
  a.play().catch(() => {});
  return a;
}

/** One sentence to speak, with how to show it on the page while it plays. */
export interface Spoken {
  text: string;
  show: () => Promise<void> | void;
  hide: () => void;
}

/** Where the sentences come from: the real book layout, or chapter text. */
export interface NarrationSource {
  /** Get ready to read from the reader's current place. */
  begin(): Promise<void>;
  /** The next few sentences of this chapter; [] once the chapter is done. */
  pull(): Spoken[];
  /** Move on to the next chapter; false at the end of the book. */
  advance(): Promise<boolean>;
}

interface Item extends Spoken {
  sound?: Promise<{ blob: Blob; seconds: number }>;
}

const HL = "aubi-tts";
export const narrationCSS = `::highlight(${HL}) { background-color: rgba(255, 181, 71, 0.38); }`;

function paint(range: Range | null) {
  if (!range) return;
  const doc = range.startContainer.ownerDocument;
  const win = doc?.defaultView as (Window & { Highlight?: new (...r: Range[]) => unknown; CSS: { highlights?: Map<string, unknown> } }) | null;
  if (win?.CSS?.highlights && win.Highlight) win.CSS.highlights.set(HL, new win.Highlight(range));
}
function unpaint(range: Range | null) {
  const win = range?.startContainer.ownerDocument?.defaultView as (Window & { CSS: { highlights?: Map<string, unknown> } }) | null;
  win?.CSS?.highlights?.delete(HL);
}

/** Sentences and their mark names from foliate's SSML for one block. */
function parseSSML(ssml: string): Array<{ mark: string; text: string }> {
  const doc = new DOMParser().parseFromString(ssml, "application/xml");
  const out: Array<{ mark: string; text: string }> = [];
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 1 && (child as Element).localName === "mark") out.push({ mark: (child as Element).getAttribute("name") || "", text: "" });
      else if (child.nodeType === 3) {
        if (!out.length) out.push({ mark: "", text: "" });
        out[out.length - 1].text += child.textContent || "";
      } else walk(child);
    }
  };
  walk(doc.documentElement);
  return out.map((s) => ({ ...s, text: s.text.replace(/\s+/g, " ").trim() })).filter((s) => /\p{L}|\p{N}/u.test(s.text));
}

/** The sentence splitter ends sentences at "Mr." and friends: those are read with what follows. */
const ENDS_IN_TITLE = /(^|[^\p{L}])(Mr|Mrs|Ms|Dr|St|Mt|Jr|Sr|Prof|Capt|Col|Gen|Rev|Hon|vs)\.$/u;

/** EPUB, MOBI, AZW3, FB2: sentences straight from the rendered book, highlighted in place. */
export class FoliateSource implements NarrationSource {
  private capture: Range | null = null;
  private capturing = false;
  private done = false;
  constructor(private view: FoliateTTSView) {}

  private highlight = (range: Range) => {
    if (this.capturing) this.capture = range.cloneRange();
  };

  private spoken(text: string, range: Range | null): Spoken {
    return {
      text,
      show: async () => {
        if (!range) return;
        try {
          await this.view.renderer.scrollToAnchor?.(range);
        } catch {
          // keep reading even if the page couldn't turn
        }
        paint(range);
      },
      hide: () => unpaint(range),
    };
  }

  private toItems(ssml: string | undefined): Spoken[] | null {
    if (!ssml || !this.view.tts) return null;
    const out: Spoken[] = [];
    let carry: { text: string; range: Range | null } | null = null;
    for (const s of parseSSML(ssml)) {
      this.capturing = true;
      this.capture = null;
      if (s.mark) this.view.tts.setMark(s.mark);
      this.capturing = false;
      let cur = { text: s.text, range: this.capture as Range | null };
      if (carry) {
        const range = carry.range ? carry.range.cloneRange() : cur.range;
        if (range && carry.range && cur.range) range.setEnd(cur.range.endContainer, cur.range.endOffset);
        cur = { text: `${carry.text} ${cur.text}`, range };
        carry = null;
      }
      if (ENDS_IN_TITLE.test(cur.text)) carry = cur;
      else out.push(this.spoken(cur.text, cur.range));
    }
    if (carry) out.push(this.spoken(carry.text, carry.range));
    return out;
  }

  private first: Spoken[] = [];
  async begin() {
    await this.view.initTTS("sentence", this.highlight);
    const from = this.view.lastLocation?.range;
    this.first = this.toItems((from && this.view.tts?.from(from)) || this.view.tts?.start()) || [];
  }

  pull(): Spoken[] {
    if (this.first.length) {
      const f = this.first;
      this.first = [];
      return f;
    }
    if (this.done || !this.view.tts) return [];
    const items = this.toItems(this.view.tts.next());
    if (!items) this.done = true;
    return items || [];
  }

  async advance(): Promise<boolean> {
    if (!this.view.renderer.nextSection) return false;
    const index = () => this.view.renderer.getContents?.()[0]?.index;
    const before = index();
    try {
      await this.view.renderer.nextSection();
    } catch {
      return false;
    }
    if (index() === before) return false; // that was the last chapter
    await this.view.initTTS("sentence", this.highlight);
    this.done = false;
    this.first = this.toItems(this.view.tts?.start()) || [];
    return true;
  }
}

/** PDF, TXT and other text-mode books: sentences from each chapter's text. */
export class TextSource implements NarrationSource {
  private chapter: number;
  private sentence: number;
  constructor(
    private sentencesOf: (chapter: number) => string[] | null,
    start: { chapter: number; sentence: number },
    private onShow: (chapter: number, sentence: number | null) => void
  ) {
    this.chapter = start.chapter;
    this.sentence = start.sentence;
  }
  async begin() {}
  pull(): Spoken[] {
    const list = this.sentencesOf(this.chapter);
    if (!list || this.sentence >= list.length) return [];
    const out: Spoken[] = [];
    const ch = this.chapter;
    while (out.length < 6 && this.sentence < list.length) {
      const i = this.sentence++;
      out.push({ text: list[i], show: () => this.onShow(ch, i), hide: () => this.onShow(ch, null) });
    }
    return out;
  }
  async advance(): Promise<boolean> {
    if (!this.sentencesOf(this.chapter + 1)) return false;
    this.chapter++;
    this.sentence = 0;
    return true;
  }
}

export type NarratorState = "idle" | "starting" | "preparing" | "playing" | "paused" | "finished" | "error";

class Narrator {
  private queue: Item[] = [];
  private current: Item | null = null;
  private audio: HTMLAudioElement;
  private stopped = false;
  private chapterDone = false;
  private wake: { release: () => Promise<void> } | null = null;
  private unregister: () => void;

  constructor(private source: NarrationSource, private voice: string, private rate: number, private onState: (s: NarratorState, msg?: string) => void) {
    this.audio = unlockedAudio(); // must run inside the tap that started listening
    this.audio.preload = "auto";
    this.unregister = registerEngine({ pause: () => this.pause() });
  }

  private refill() {
    if (this.chapterDone) return;
    const items = this.source.pull();
    if (!items.length) this.chapterDone = true;
    this.queue.push(...items);
  }

  private prepare(engine: Awaited<ReturnType<typeof getEngine>>) {
    const ahead = [this.current, ...this.queue].filter(Boolean).slice(0, 4) as Item[];
    for (const item of ahead) item.sound ??= engine.speak(item.text, this.voice);
  }

  async start() {
    this.onState("starting");
    audioPlayer.pause();
    const engine = await getEngine();
    await ensureVoice(this.voice);
    await this.source.begin();
    this.wake = (await (navigator as Navigator & { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request("screen").catch(() => null)) || null;
    this.setupMediaSession();

    while (!this.stopped) {
      while (this.queue.length < 4 && !this.chapterDone) this.refill();
      if (!this.queue.length) {
        // move to the next chapter only once this one has been heard to the end
        if (!(await this.source.advance())) {
          this.onState("finished");
          break;
        }
        this.chapterDone = false;
        continue;
      }
      const item = this.queue.shift()!;
      this.current = item;
      this.prepare(engine);
      let ready = false;
      item.sound!.then(() => (ready = true), () => (ready = true));
      await Promise.resolve();
      if (!ready) this.onState("preparing");
      const { blob } = await item.sound!;
      if (this.stopped) break;
      await item.show();
      const url = URL.createObjectURL(blob);
      this.audio.src = url;
      this.audio.playbackRate = this.rate;
      try {
        await this.audio.play();
      } catch {
        this.onState("paused");
        await new Promise<void>((resolve) => (this.resume = () => { this.audio.play().then(resolve, resolve); }));
      }
      this.onState("playing");
      listeningStarted();
      await new Promise<void>((resolve) => {
        this.audio.onended = () => resolve();
        this.audio.onerror = () => resolve();
        this.finishNow = resolve;
      });
      item.hide();
      URL.revokeObjectURL(url);
    }
    listeningStopped();
  }

  private finishNow: () => void = () => {};
  private resume: () => void = () => {};

  pause() {
    if (this.audio.paused) return;
    this.audio.pause();
    listeningStopped();
    this.onState("paused");
  }

  play() {
    this.audio.playbackRate = this.rate;
    this.audio.play().then(() => {
      listeningStarted();
      this.onState("playing");
    }).catch(() => this.resume());
  }

  setRate(rate: number) {
    this.rate = rate;
    this.audio.playbackRate = rate;
  }

  stop() {
    this.stopped = true;
    this.audio.pause();
    this.finishNow();
    this.resume();
    this.current?.hide();
    this.wake?.release().catch(() => {});
    this.unregister();
    listeningStopped();
    if ("mediaSession" in navigator) navigator.mediaSession.metadata = null;
  }

  private setupMediaSession() {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.setActionHandler("play", () => this.play());
      navigator.mediaSession.setActionHandler("pause", () => this.pause());
    } catch {
      // nice to have
    }
  }
}

// ---- UI ----

const RATES = [0.8, 0.9, 1, 1.1, 1.25, 1.5];

/** The listen bar shown over the reader while Audi reads aloud. */
export function useNarrator(makeSource: () => NarrationSource | null, title: string) {
  const [state, setState] = useState<NarratorState>("idle");
  const [error, setError] = useState("");
  const [prefs, setPrefs] = useState(getVoicePrefs);
  const narrator = useRef<Narrator | null>(null);

  useEffect(() => () => narrator.current?.stop(), []);

  const start = async () => {
    const source = makeSource();
    if (!source) return;
    narrator.current?.stop();
    setError("");
    const n = new Narrator(source, prefs.voice, prefs.rate, setState);
    narrator.current = n;
    if ("mediaSession" in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title, artist: "Read by Audi" });
    try {
      await n.start();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Audi's voice couldn't start.");
      setState("error");
      stopEngine();
    }
  };
  const stop = () => {
    narrator.current?.stop();
    narrator.current = null;
    setState("idle");
  };
  const toggle = () => (state === "playing" ? narrator.current?.pause() : state === "paused" ? narrator.current?.play() : undefined);
  const setRate = (rate: number) => {
    setVoicePrefs({ rate });
    setPrefs((p) => ({ ...p, rate }));
    narrator.current?.setRate(rate);
  };
  const setVoice = (voice: string) => {
    setVoicePrefs({ voice });
    setPrefs((p) => ({ ...p, voice }));
  };
  return { state, error, prefs, start, stop, toggle, setRate, setVoice, active: state !== "idle" };
}

export function ListenBar({ n, onSettings }: { n: ReturnType<typeof useNarrator>; onSettings: () => void }) {
  if (!n.active) return null;
  const voice = VOICES.find((v) => v.id === n.prefs.voice);
  const busy = n.state === "starting" || n.state === "preparing";
  return (
    <div className="shrink-0 mx-3 mb-2 rounded-[20px] bg-[var(--raised)] border border-[var(--line2)] flex items-center gap-2 pl-2 pr-1.5 py-1.5" style={{ boxShadow: "0 12px 30px var(--shadow)" }} role="region" aria-label="Listening">
      <button onClick={n.toggle} disabled={busy || n.state === "error" || n.state === "finished"} aria-label={n.state === "playing" ? "Pause" : "Play"}
        className="w-11 h-11 rounded-2xl bg-[#6D4AFF] text-white flex items-center justify-center shrink-0 disabled:opacity-70">
        {busy ? <Loader2 className="w-5 h-5 animate-spin" /> : n.state === "playing" ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
      </button>
      <button onClick={onSettings} className="flex-1 min-w-0 text-left">
        <span className="block text-sm font-extrabold truncate">
          {n.state === "error" ? "Couldn't start" : n.state === "finished" ? "End of the book" : n.state === "starting" ? "Waking Audi's voice…" : n.state === "preparing" ? "Preparing the next lines…" : `Read by ${voice?.name || "Audi"}`}
        </span>
        <span className="block text-xs muted truncate">{n.state === "error" ? n.error : `${voice?.accent || ""} voice · ${n.prefs.rate}× · tap to change`}</span>
      </button>
      <button onClick={() => n.setRate(RATES[(RATES.indexOf(n.prefs.rate) + 1) % RATES.length] || 1)} aria-label={`Speed ${n.prefs.rate}×`} className="h-10 px-2.5 rounded-xl text-[13px] font-extrabold bg-[var(--surface)] shrink-0">{n.prefs.rate}×</button>
      <button onClick={n.stop} aria-label="Stop listening" className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--ink3)] shrink-0"><X className="w-5 h-5" /></button>
    </div>
  );
}

/** Set up, choose and manage Audi's voice. */
export function VoiceSheet({ n, onClose }: { n: ReturnType<typeof useNarrator>; onClose: () => void }) {
  const [phase, setPhase] = useState<"checking" | "unsupported" | "crashed" | "absent" | "downloading" | "ready">("checking");
  const [pct, setPct] = useState(0);
  const [err, setErr] = useState("");
  const [sample, setSample] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    (async () => {
      if (!(await supportsVoice())) return setPhase("unsupported");
      if (crashedLastTime()) return setPhase("crashed");
      setPhase((await isInstalled()) ? "ready" : "absent");
    })();
    return () => abort.current?.abort();
  }, []);

  const download = async () => {
    setErr("");
    setPhase("downloading");
    abort.current = new AbortController();
    try {
      await installVoice(setPct, abort.current.signal);
      setPhase("ready");
    } catch (e) {
      if ((e as Error).name !== "AbortError") setErr(e instanceof Error ? e.message : "The download didn't finish.");
      setPhase("absent");
    }
  };

  const preview = async (id: string) => {
    setSample(id);
    const a = unlockedAudio(); // unlocked inside the tap, played once the sample is ready
    try {
      await ensureVoice(id);
      const engine = await getEngine();
      const { blob } = await engine.speak("Hello. I'm Audi, and I'll read your books to you, any time you like.", id);
      a.src = URL.createObjectURL(blob);
      a.playbackRate = n.prefs.rate;
      await a.play();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't play the sample.");
    } finally {
      setSample(null);
    }
  };

  return (
    <Sheet title="Audi's voice" onClose={onClose}>
      {phase === "checking" && <p className="flex items-center gap-2 muted"><Loader2 className="w-4 h-4 animate-spin" /> Checking this device…</p>}

      {phase === "unsupported" && (
        <div className="rounded-3xl p-5" style={{ background: "var(--raised)" }}>
          <p className="font-extrabold flex items-center gap-2"><AlertTriangle className="w-4.5 h-4.5 text-[var(--gold)]" /> Not on this device yet</p>
          <p className="text-sm muted mt-2 leading-relaxed">Audi's natural voice runs on your phone's graphics chip (WebGPU). It needs iOS 26 or later on iPhone, or a recent Chrome or Edge. Reading, highlights and everything else work as normal.</p>
        </div>
      )}

      {phase === "crashed" && (
        <div className="rounded-3xl p-5" style={{ background: "var(--raised)" }}>
          <p className="font-extrabold flex items-center gap-2"><AlertTriangle className="w-4.5 h-4.5 text-[var(--gold)]" /> The voice stopped last time</p>
          <p className="text-sm muted mt-2 leading-relaxed">Audibook closed while Audi's voice was starting — usually the phone running short of memory. It's switched off so reading stays smooth. Close other apps, then try again.</p>
          <button className="btn-quiet w-full mt-3" onClick={() => { clearCrash(); setPhase("ready"); }}>Try again</button>
        </div>
      )}

      {(phase === "absent" || phase === "downloading") && (
        <>
          <p className="text-[15px] leading-relaxed">A natural reading voice that runs <b>entirely on your phone</b> — free, private, and offline once downloaded. It reads any book on your shelf, highlighting each sentence as it goes.</p>
          <div className="rounded-3xl p-4 mt-4 flex items-center gap-3" style={{ background: "var(--raised)" }}>
            <Volume2 className="w-6 h-6 text-[var(--lamp-ink)] shrink-0" />
            <p className="text-sm muted leading-snug">One download of about <b className="text-[var(--ink)]">{DOWNLOAD_MB} MB</b>. Use Wi-Fi. You can remove it any time.</p>
          </div>
          {phase === "downloading" ? (
            <div className="mt-4">
              <div className="h-2 rounded-full bg-[var(--line)]"><div className="h-full rounded-full bg-[#6D4AFF] transition-all" style={{ width: `${pct}%` }} /></div>
              <p className="text-xs font-bold muted mt-2 flex justify-between"><span>Downloading Audi's voice…</span><span>{pct}%</span></p>
              <button className="btn-quiet w-full mt-3" onClick={() => abort.current?.abort()}>Cancel</button>
            </div>
          ) : (
            <button className="btn-primary w-full mt-4" onClick={download}><Download className="w-4.5 h-4.5" /> Download Audi's voice</button>
          )}
        </>
      )}

      {phase === "ready" && (
        <>
          <p className="text-sm muted -mt-1">Choose who reads to you. Tap ▶ to hear a voice.</p>
          <ul className="mt-3 card overflow-hidden">
            {VOICES.map((v, i) => (
              <li key={v.id} className={`flex items-center gap-2 pl-4 pr-2 py-2 ${i ? "border-t border-[var(--line)]" : ""}`}>
                <button onClick={() => n.setVoice(v.id)} role="radio" aria-checked={n.prefs.voice === v.id} className="flex-1 min-w-0 flex items-center gap-3 text-left min-h-11">
                  <span className="w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0" style={{ borderColor: n.prefs.voice === v.id ? "#6D4AFF" : "var(--line2)", background: n.prefs.voice === v.id ? "#6D4AFF" : "transparent" }}>
                    {n.prefs.voice === v.id && <Check className="w-3 h-3 text-white" />}
                  </span>
                  <span className="min-w-0"><span className="block text-[15px] font-extrabold">{v.name} <span className="text-xs font-bold muted">· {v.accent}</span></span><span className="block text-xs muted truncate">{v.note}</span></span>
                </button>
                <button onClick={() => preview(v.id)} disabled={!!sample} aria-label={`Hear ${v.name}`} className="w-10 h-10 rounded-xl bg-[var(--raised)] flex items-center justify-center shrink-0">
                  {sample === v.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                </button>
              </li>
            ))}
          </ul>
          <button className="btn-primary w-full mt-4" onClick={() => { onClose(); void n.start(); }}><Play className="w-4.5 h-4.5" /> {n.active ? "Restart from this page" : "Read from this page"}</button>
          <button onClick={async () => { if (confirm(`Remove Audi's voice? This frees about ${DOWNLOAD_MB} MB. You can download it again later.`)) { n.stop(); await removeVoice(); setPhase("absent"); } }}
            className="w-full mt-3 h-11 text-sm font-extrabold text-[#C2416A] flex items-center justify-center gap-2"><Trash2 className="w-4 h-4" /> Remove voice from this phone</button>
        </>
      )}
      {err && <p role="alert" className="text-[13px] font-bold text-[#C2416A] mt-3">{err}</p>}
      <p className="text-[11px] text-[var(--ink3)] mt-4">Kokoro voice (Apache-2.0) · runs on this device · nothing you read is sent anywhere.</p>
    </Sheet>
  );
}
