import { audioPlayer, useAudioPlayer } from "../lib/audioPlayer";
import BookCover from "./BookCover";

interface MiniPlayerProps {
  onOpen: (bookId: string, chapterIndex: number) => void;
}

/**
 * Playback bar that sits above the tab bar while an audiobook is loaded and
 * the full player is closed. Pause/resume from anywhere; tap to jump back in.
 */
export default function MiniPlayer({ onOpen }: MiniPlayerProps) {
  const { nowPlaying, isPlaying, currentTime, duration } = useAudioPlayer();
  if (!nowPlaying) return null;

  const chapter = nowPlaying.book.chapters[nowPlaying.chapterIndex];
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div className="shrink-0 px-3 pb-2" id="mini-player">
      <div className="relative h-16 rounded-[20px] bg-[var(--raised)] border border-[var(--line2)] overflow-hidden flex items-center gap-3 pl-2.5 pr-2" style={{ boxShadow: "0 12px 30px var(--shadow)" }}>
        <div className="absolute left-0 top-0 h-0.5 bg-[var(--lamp-strong)]" style={{ width: `${progress}%` }} />
        <button onClick={() => onOpen(nowPlaying.book.id, nowPlaying.chapterIndex)} className="flex-1 min-w-0 flex items-center gap-3 text-left">
          <BookCover book={nowPlaying.book} className="w-10 h-11 rounded-[2px_6px_6px_2px] shrink-0" />
          <span className="min-w-0 flex flex-col gap-0.5">
            <span className="text-sm font-extrabold truncate">{nowPlaying.book.title}</span>
            <span className="text-xs font-semibold muted truncate">Chapter {nowPlaying.chapterIndex + 1} · {chapter?.title}</span>
          </span>
        </button>
        <button onClick={() => audioPlayer.toggle()} aria-label={isPlaying ? `Pause ${nowPlaying.book.title}` : `Play ${nowPlaying.book.title}`} className="w-11.5 h-11.5 shrink-0 rounded-2xl bg-[#6D4AFF] text-white flex items-center justify-center">
          {isPlaying ? (
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1" fill="currentColor" /><rect x="13.5" y="5" width="4" height="14" rx="1" fill="currentColor" /></svg>
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>
          )}
        </button>
      </div>
    </div>
  );
}
