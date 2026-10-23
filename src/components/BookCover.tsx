import { useState, useEffect } from "react";
import { Book } from "../types";
import { getCover } from "../lib/db";

const COVER_INKS = [
  { bg: "#6E2433", text: "#F6EAD3", foil: "#E7C48A" },
  { bg: "#2F5446", text: "#F4EEDC", foil: "#E2CF9E" },
  { bg: "#22335E", text: "#F1E9D6", foil: "#D9BE85" },
  { bg: "#2C4F59", text: "#EEF3EF", foil: "#CFE0D8" },
  { bg: "#5A2D63", text: "#F7ECDD", foil: "#EBCBA3" },
  { bg: "#7A3F2C", text: "#F8EEE0", foil: "#F0D2A8" },
];

interface BookCoverProps {
  book: Book;
  className?: string;
}

/**
 * Book cover that works offline: shows the locally stored blob when we have
 * one, falls back to the network URL, and always has the gradient+headphones
 * placeholder underneath so a failed image never leaves a blank box.
 */
export default function BookCover({ book, className = "" }: BookCoverProps) {
  const [localUrl, setLocalUrl] = useState<string | null>(null);
  const [networkFailed, setNetworkFailed] = useState(false);

  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    setLocalUrl(null);
    setNetworkFailed(false);
    getCover(book.id)
      .then((blob) => {
        if (blob && !cancelled) {
          objectUrl = URL.createObjectURL(blob);
          setLocalUrl(objectUrl);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [book.id]);

  const src = localUrl || (!networkFailed ? book.coverUrl : null);

  // Typeset foil cover (the design's look) underneath; real artwork on top when it loads
  const ink = COVER_INKS[[...book.id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COVER_INKS.length];
  return (
    <div className={`relative overflow-hidden ${className}`} style={{ background: ink.bg, containerType: "inline-size" }}>
      <div className="absolute inset-y-0 left-0 w-[7%] bg-black/25" />
      <div className="absolute top-[5%] right-[7%] bottom-[5%] left-[13%] rounded-[2px] border flex flex-col items-center justify-between text-center py-[12%] px-[4%]" style={{ borderColor: ink.foil, color: ink.text }}>
        <span className="font-extrabold uppercase tracking-[0.15em] line-clamp-1" style={{ fontSize: "clamp(0px, 6cqw, 10px)" }}>{book.author}</span>
        <span className="serif italic font-semibold leading-none line-clamp-4" style={{ fontSize: `clamp(7px, ${book.title.length > 14 ? 11 : 17}cqw, 34px)` }}>{book.title}</span>
        <svg viewBox="0 0 44 12" fill="none" stroke={ink.foil} strokeWidth="1" aria-hidden="true" style={{ width: "30%" }}><path d="M1 6h15M28 6h15" /><path d="M22 1l5 5-5 5-5-5z" /></svg>
      </div>
      {src && (
        <img
          src={src}
          alt=""
          className="absolute inset-0 w-full h-full object-cover"
          onError={() => {
            if (localUrl) setLocalUrl(null);
            else setNetworkFailed(true);
          }}
        />
      )}
    </div>
  );
}
