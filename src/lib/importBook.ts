import { Book, Chapter, ParseProgress } from "../types";
import { parseBookFile } from "./parseBook";
import { saveBook, saveBookFile, saveCover } from "./db";
import { hasSpaceFor, STORAGE_FULL_MESSAGE } from "./storage";
import { countWords, estimateDuration, extractiveSummary } from "./textUtils";
import { generateQuiz } from "./quizGen";

// One way in for every book a reader brings — the file picker, "Open with
// Audibook" and the share sheet. The original file is kept on the device so
// the viewer renders it exactly as published (layout, images, footnotes), and
// plain chapter text is extracted alongside it for search, quizzes and, later,
// listening.

/** Formats the full book viewer (foliate-js) renders. */
export const VIEWER_FORMATS = ["epub", "mobi", "azw3", "azw", "prc", "fb2", "fbz", "cbz", "pdf"];
export const BOOK_FORMATS = [...VIEWER_FORMATS, "txt"];
/** For <input accept>: extensions plus the MIME types iOS needs to enable the files. */
export const ACCEPT_ATTR =
  BOOK_FORMATS.map((f) => "." + f).join(",") +
  ",.fb2.zip,application/epub+zip,application/pdf,text/plain,application/x-mobipocket-ebook,application/vnd.amazon.ebook,application/x-fictionbook+xml,application/vnd.comicbook+zip";

const MAX_FILE_MB = 300;

export function formatOf(name: string): string {
  const n = name.toLowerCase();
  if (n.endsWith(".fb2.zip")) return "fbz";
  return n.slice(n.lastIndexOf(".") + 1);
}

// ---- foliate-js (vendored as static ES modules in public/foliate) ----

type FoliateBook = {
  metadata?: { title?: unknown; author?: unknown; language?: unknown };
  sections?: Array<{ createDocument?: () => Promise<Document>; linear?: string }>;
  getCover?: () => Promise<Blob | null>;
  destroy?: () => void;
};

let foliatePromise: Promise<{ makeBook: (f: File) => Promise<FoliateBook> }> | null = null;

/** Load foliate-js once. It also registers the <foliate-view> element. */
export function loadFoliate() {
  foliatePromise ??= import(/* @vite-ignore */ new URL("foliate/view.js", document.baseURI).href);
  return foliatePromise;
}

const textOf = (x: unknown): string => {
  if (!x) return "";
  if (typeof x === "string") return x;
  if (Array.isArray(x)) return x.map(textOf).filter(Boolean).join(", ");
  if (typeof x === "object") {
    const o = x as Record<string, unknown>;
    if ("name" in o) return textOf(o.name);
    const first = Object.values(o)[0];
    return textOf(first);
  }
  return String(x);
};

const JUNK_TITLE = /^(untitled|untitled document|document\d*|unknown|no title|title|book|new document|microsoft word|scan\d*|img_?\d+|\d+)$/i;
const JUNK_AUTHOR = /^(unknown( author)?|admin(istrator)?|user|owner|author|\s*)$/i;

/** A readable title from a file name: "the_great-gatsby (1).pdf" → "The great gatsby". */
function titleFromFileName(name: string): string {
  const base = name.replace(/\.(fb2\.zip|[a-z0-9]+)$/i, "").replace(/\s*\(\d+\)$/, "").replace(/[_]+|(?<=\w)-(?=\w)/g, " ").replace(/\s+/g, " ").trim();
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : "My book";
}

/**
 * Many files carry junk metadata ("Untitled", "Microsoft Word - draft.docx").
 * Keep a real title, otherwise fall back to the file name.
 */
export function cleanTitle(raw: string, fileName: string): string {
  // "I-Saw-Hell-Then-God" / "my_great_book" → spaced words
  const spaced = /\s/.test(raw || "") ? raw : (raw || "").replace(/[_]+|(?<=\p{L})-(?=\p{L})/gu, " ");
  const t = (spaced || "")
    .replace(/^Microsoft (Word|PowerPoint) - /i, "")
    .replace(/\.(docx?|pdf|epub|txt|pptx?)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return t && !JUNK_TITLE.test(t) ? t : titleFromFileName(fileName);
}

/** "ABUIABA9GAAgzcqu", "IMG_2041", "8f3c2a91" — a name only a machine would give. */
export function looksMachineMade(title: string): boolean {
  const t = title.trim();
  if (/\s/.test(t) || t.length < 8) return /^(img|scan|doc|file)[_ -]?\d+$/i.test(t);
  const digits = (t.match(/\d/g) || []).length;
  const caseSwaps = (t.match(/[a-z][A-Z]|[A-Z][a-z]/g) || []).length;
  return /^[A-Za-z0-9]+$/.test(t) && (digits >= 2 || caseSwaps >= 3);
}

function buildChapter(id: number, title: string, text: string): Chapter {
  return {
    id,
    title,
    text,
    duration: estimateDuration(text),
    summary: text ? extractiveSummary(text) : "",
    quiz: text.length > 2000 ? generateQuiz(text) : [],
  };
}

/** Text chapters from a foliate book (MOBI, AZW3, FB2…), one per readable section. */
async function sectionsToChapters(book: FoliateBook, onProgress: (p: ParseProgress) => void): Promise<Chapter[]> {
  const sections = (book.sections || []).filter((s) => s.linear !== "no" && s.createDocument);
  const chapters: Chapter[] = [];
  for (let i = 0; i < sections.length; i++) {
    onProgress({ stage: "chapters", percent: 20 + Math.round((i / sections.length) * 70) });
    try {
      const doc = await sections[i].createDocument!();
      doc.querySelectorAll("script, style").forEach((el) => el.remove());
      doc.querySelectorAll("p, div, h1, h2, h3, h4, h5, h6, li, br").forEach((el) => el.append("\n\n"));
      const text = (doc.body?.textContent || "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
      if (text.length < 200) continue;
      const heading = doc.querySelector("h1, h2, h3")?.textContent?.replace(/\s+/g, " ").trim();
      chapters.push(buildChapter(chapters.length + 1, heading?.slice(0, 80) || `Part ${chapters.length + 1}`, text));
    } catch {
      // a broken section shouldn't stop the rest of the book
    }
  }
  return chapters;
}

/**
 * Import any supported book file: keep the original, extract text, save the
 * cover, and store the book on the shelf. Returns the saved book.
 */
export async function importBookFile(file: File, onProgress: (p: ParseProgress) => void = () => {}): Promise<Book> {
  const format = formatOf(file.name);
  if (!BOOK_FORMATS.includes(format)) {
    throw new Error("Audibook opens EPUB, MOBI, AZW3, FB2, CBZ, PDF and TXT files.");
  }
  if (file.size > MAX_FILE_MB * 1048576) {
    throw new Error(`This file is over ${MAX_FILE_MB} MB — too big to keep on a phone.`);
  }
  if (!(await hasSpaceFor(file.size / 1048576 + 5))) throw new Error(STORAGE_FULL_MESSAGE);
  onProgress({ stage: "reading", percent: 2 });

  const viewer = VIEWER_FORMATS.includes(format);
  let foliate: FoliateBook | null = null;
  if (viewer) {
    const { makeBook } = await loadFoliate();
    foliate = await makeBook(file);
  }

  let book: Book;
  if (format === "epub" || format === "pdf" || format === "txt") {
    try {
      book = await parseBookFile(file, onProgress);
    } catch (err) {
      // A scanned PDF has no text layer, but it still reads fine as pages
      if (format !== "pdf") throw err;
      book = blankBook(file, [buildChapter(1, "Pages", "")]);
    }
  } else {
    const chapters = format === "cbz" ? [buildChapter(1, "Pages", "")] : await sectionsToChapters(foliate!, onProgress);
    book = blankBook(file, chapters.length ? chapters : [buildChapter(1, "Book", "")]);
  }

  if (foliate) {
    book.title = textOf(foliate.metadata?.title) || book.title;
    const author = textOf(foliate.metadata?.author).trim();
    if (author && !JUNK_AUTHOR.test(author)) book.author = author;
    const cover = await foliate.getCover?.().catch(() => null);
    if (cover && cover.size > 0) await saveCover(book.id, cover).catch(() => {});
    foliate.destroy?.();
  }

  book.title = cleanTitle(book.title, file.name);
  book.format = format;
  book.hasFile = viewer;
  book.fileName = file.name;
  if (viewer) await saveBookFile(book.id, file);
  onProgress({ stage: "quizzes", percent: 100 });
  await saveBook(book);
  return book;
}

function blankBook(file: File, chapters: Chapter[]): Book {
  const totalWords = chapters.reduce((sum, c) => sum + countWords(c.text), 0);
  return {
    id: "book-" + Date.now(),
    title: file.name.replace(/\.(fb2\.zip|[a-z0-9]+)$/i, ""),
    author: "Unknown Author",
    fileName: file.name,
    uploadDate: new Date().toISOString(),
    chaptersCount: chapters.length,
    totalWords,
    status: "ready",
    chapters,
    xpReward: Math.min(1000, chapters.length * 100),
  };
}

const READER_FILES = [
  "view.js", "paginator.js", "fixed-layout.js", "epub.js", "epubcfi.js", "progress.js", "overlayer.js", "text-walker.js",
  "mobi.js", "fb2.js", "comic-book.js", "search.js", "footnotes.js", "vendor/zip.js", "vendor/fflate.js",
].map((f) => "foliate/" + f).concat([
  "fonts/literata-latin-400-normal.woff2", "fonts/literata-latin-400-italic.woff2", "fonts/literata-latin-700-normal.woff2",
  "fonts/atkinson-hyperlegible-latin-400-normal.woff2", "fonts/atkinson-hyperlegible-latin-700-normal.woff2",
]);
const PDF_FILES = ["foliate/pdf.js", "foliate/vendor/pdfjs/pdf.mjs", "foliate/vendor/pdfjs/pdf.worker.mjs",
  "foliate/vendor/pdfjs/text_layer_builder.css", "foliate/vendor/pdfjs/annotation_layer_builder.css"];

/**
 * Fetch the reader's modules once while the app is idle, so the service
 * worker caches them and any book opens offline — even a format never opened
 * before. pdf.js (~3 MB) is only fetched when a PDF is on the shelf.
 */
export function warmReaderCache(withPdf: boolean): void {
  if (!navigator.onLine || !("serviceWorker" in navigator)) return;
  const run = () => {
    const files = withPdf ? [...READER_FILES, ...PDF_FILES] : READER_FILES;
    files.reduce<Promise<unknown>>(
      (p, f) => p.then(() => fetch(new URL(f, document.baseURI).href).catch(() => null)),
      Promise.resolve()
    );
  };
  const w = window as Window & { requestIdleCallback?: (cb: () => void) => void };
  if (w.requestIdleCallback) w.requestIdleCallback(run);
  else setTimeout(run, 4000);
}
