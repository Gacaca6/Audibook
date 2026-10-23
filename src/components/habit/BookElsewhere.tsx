import { useEffect, useState } from "react";
import { Library, BookOpen, FileUp, Mic, Loader2 } from "lucide-react";
import { TypesetCover } from "./ui";
import { searchBySubject, AudiobookSearchResult } from "../../lib/librivox";
import { fetchBookText } from "../../lib/bookText";
import { parseBookFile } from "../../lib/parseBook";
import { saveBook } from "../../lib/db";
import { Book } from "../../types";

// When LibriVox has no recording, look the book up in Open Library (free,
// CORS-open) and offer only legal routes: a free library loan, the book's
// page with previews, your own copy, a public-domain text for the device
// voice, and free recordings on the same subject.

interface OLBook { key: string; title: string; author: string; year?: number; subjects: string[] }

const PUBLIC_DOMAIN_BEFORE = new Date().getFullYear() - 96;

async function lookUp(query: string): Promise<OLBook | null> {
  const res = await fetch(`https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=1&fields=key,title,author_name,first_publish_year,subject`);
  if (!res.ok) return null;
  const d = (await res.json()).docs?.[0];
  if (!d) return null;
  const skip = /accessible|protected|large type|nyt|reading level|fiction, general|ebook/i;
  return {
    key: d.key,
    title: d.title,
    author: d.author_name?.[0] || "Unknown",
    year: d.first_publish_year,
    subjects: (d.subject || []).filter((s: string) => !skip.test(s) && s.length < 30).slice(0, 3),
  };
}

interface Props {
  query: string;
  shelfBookIds: string[];
  addingId: string | null;
  onGet: (r: AudiobookSearchResult) => void;
  onBookAdded: (book: Book) => void;
  onOwnCopy?: () => void;
}

export default function BookElsewhere({ query, shelfBookIds, addingId, onGet, onBookAdded, onOwnCopy }: Props) {
  const [book, setBook] = useState<OLBook | null>(null);
  const [similar, setSimilar] = useState<AudiobookSearchResult[]>([]);
  const [voiceState, setVoiceState] = useState<"idle" | "working" | "none">("idle");

  useEffect(() => {
    let live = true;
    setBook(null);
    setSimilar([]);
    setVoiceState("idle");
    lookUp(query)
      .then(async (b) => {
        if (!live || !b) return;
        setBook(b);
        if (b.subjects.length) {
          const found = await searchBySubject(b.subjects).catch(() => []);
          if (live) setSimilar(found.slice(0, 6));
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [query]);

  if (!book) return null;
  const free = !!book.year && book.year < PUBLIC_DOMAIN_BEFORE;

  const listenWithVoice = async () => {
    setVoiceState("working");
    try {
      const text = await fetchBookText(book.title, book.author);
      if (!text) return setVoiceState("none");
      const parsed = await parseBookFile(new File([text], `${book.title}.txt`, { type: "text/plain" }), () => {});
      const ready = { ...parsed, title: book.title, author: book.author };
      await saveBook(ready);
      onBookAdded(ready);
    } catch {
      setVoiceState("none");
    }
  };

  const option = (Icon: typeof Library, title: string, desc: string, props: { href?: string; onClick?: () => void }) => {
    const inner = (
      <>
        <span className="w-10 h-10 rounded-xl bg-[var(--teal-bg)] text-[var(--teal-ink)] flex items-center justify-center shrink-0"><Icon className="w-5 h-5" /></span>
        <span className="min-w-0"><span className="block text-sm font-extrabold">{title}</span><span className="block text-xs muted mt-0.5 leading-snug">{desc}</span></span>
      </>
    );
    const cls = "flex items-center gap-3 p-3.5 text-left w-full border-t border-[var(--line)] first:border-t-0";
    return props.href ? <a href={props.href} target="_blank" rel="noopener noreferrer" className={cls}>{inner}</a> : <button onClick={props.onClick} className={cls}>{inner}</button>;
  };

  return (
    <section className="flex flex-col gap-3 text-[var(--ink)]" aria-label="Other ways to get this book">
      <div className="card p-4 flex gap-3.5">
        <TypesetCover title={book.title} author={book.author} />
        <div className="min-w-0">
          <p className="serif text-lg font-bold leading-snug">{book.title}</p>
          <p className="text-xs font-semibold muted">{book.author}{book.year ? ` · ${book.year}` : ""}</p>
          <p className="text-xs font-extrabold mt-2" style={{ color: free ? "var(--teal-ink)" : "var(--gold)" }}>{free ? "Public domain — free to read" : "Still under copyright"}</p>
          <p className="text-xs muted mt-1 leading-snug">{free ? "No human recording yet, but you can read the free ebook here." : "Newer books can't be shared for free here — but you can still listen without paying."}</p>
        </div>
      </div>

      <div className="card overflow-hidden">
        {free && option(voiceState === "working" ? Loader2 : BookOpen, voiceState === "none" ? "No free text found" : "Read the free ebook", "Fetches the public-domain text from Project Gutenberg into your reader — works offline after.", { onClick: voiceState === "idle" ? listenWithVoice : undefined })}
        {!free && option(Library, "Borrow it free from your library", "Libby lends ebooks and audiobooks with a free library card.", { href: `https://www.overdrive.com/search?q=${encodeURIComponent(book.title)}` })}
        {option(BookOpen, "See editions and free previews", "Open Library shows samples and where to read it.", { href: `https://openlibrary.org${book.key}` })}
        {onOwnCopy && option(FileUp, "Own a copy? Add it", "Any DRM-free EPUB, PDF or text file — read it here with highlights and notes.", { onClick: onOwnCopy })}
      </div>
      <p className="text-xs text-[var(--ink3)] px-1">Audibook never links to pirated copies.</p>

      {similar.length > 0 && (
        <div>
          <h3 className="serif text-lg font-semibold px-1">Free books on the same idea</h3>
          <ul className="flex flex-col gap-2 mt-2">
            {similar.map((r) => {
              const onShelf = shelfBookIds.includes(`lv-${r.identifier}`);
              return (
                <li key={r.identifier} className="card !rounded-[18px] p-3 flex items-center gap-3">
                  <TypesetCover title={r.title} className="w-10 h-14" bg="#2F5446" />
                  <span className="flex-1 min-w-0"><span className="block text-sm font-extrabold line-clamp-2">{r.title}</span><span className="block text-xs muted line-clamp-1">{r.creator} · human narrated</span></span>
                  <button onClick={() => onGet(r)} disabled={onShelf || !!addingId} className="chip !min-h-9 text-xs shrink-0 disabled:opacity-60">
                    {onShelf ? "On shelf" : addingId === r.identifier ? "Adding…" : "Get"}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
