import { useState, useEffect } from "react";
import { Book, UserProfile } from "../types";
import { Compass, Library, Trophy } from "lucide-react";
import Home from "./habit/Home";
import Shelf from "./Shelf";
import MiniPlayer from "./MiniPlayer";
import Journey, { HabitScreen } from "./habit/Journey";
import ReadingPromise from "./habit/ReadingPromise";
import Routines from "./habit/Routines";
import SwapScroll from "./habit/SwapScroll";
import Quotes from "./habit/Quotes";
import Words from "./habit/Words";
import { RoutineId, getHabit } from "../lib/habit";

interface DashboardProps {
  books: Book[];
  userProfile: UserProfile;
  /** Tab requested by a launcher shortcut (?tab=…), if any. */
  initialTab?: "discover" | "books" | "continue" | null;
  /** Search terms handed over by a web+audibook: link, if any. */
  initialSearch?: string | null;
  onOpenBook: (book: Book) => void;
  onBookAdded: (book: Book) => void;
  onBookFetched: (book: Book) => void;
  onUpdateXP: (xpGained: number) => void;
  habitScreen: HabitScreen | null;
  onHabitScreen: (s: HabitScreen | null) => void;
  onListen: (book: Book, chapterIndex: number) => void;
  onStartRoutine: (id: RoutineId) => void;
  onOpenNowPlaying: (bookId: string, chapterIndex: number) => void;
  onUpdateBook: (book: Book) => void;
  onDeleteBook: (bookId: string) => void;
}

type Tab = "discover" | "books" | "journey";

// The tab bar unmounts while a book is open; remember where the reader was so
// "back" returns to the same tab (Shelf after reading, not Discover).
let lastTab: Tab | null = null;

const TABS: Array<{ id: Tab; label: string; icon: typeof Compass }> = [
  { id: "discover", label: "Discover", icon: Compass },
  { id: "books", label: "Shelf", icon: Library },
  { id: "journey", label: "Journey", icon: Trophy },
];

/** Tabs share one frame: a fixed header, a scrolling middle, and a fixed mini player + tab bar. */
export default function Dashboard({
  books, userProfile, initialTab, initialSearch, onOpenBook, onBookAdded, onBookFetched, onUpdateXP,
  habitScreen, onHabitScreen, onListen, onStartRoutine, onOpenNowPlaying, onUpdateBook, onDeleteBook,
}: DashboardProps) {
  const [activeTab, setActiveTabState] = useState<Tab>(lastTab ?? (!initialSearch && initialTab === "books" ? "books" : "discover"));
  const setActiveTab = (t: Tab) => {
    lastTab = t;
    setActiveTabState(t);
  };
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const handleBookFetched = (book: Book) => {
    onBookFetched(book);
    setActiveTab("books"); // show it landing on the shelf
  };

  return (
    <div className="h-full flex flex-col bg-[var(--ground)]" id="dashboard-container">
      <div className="flex-1 min-h-0">
        {activeTab === "discover" ? (
          <Home
            books={books}
            profile={userProfile}
            online={isOnline}
            initialSearch={initialSearch}
            swapPrompt={initialTab === "continue"}
            onListen={onListen}
            onBookFetched={handleBookFetched}
            onOpen={onHabitScreen}
            onStartRoutine={onStartRoutine}
            onXP={onUpdateXP}
            onOwnCopy={() => setActiveTab("books")}
          />
        ) : activeTab === "books" ? (
          <Shelf books={books} onOpen={onOpenBook} onAdded={onBookAdded} onUpdate={onUpdateBook} onDelete={onDeleteBook} />
        ) : (
          <Journey profile={userProfile} books={books} onOpen={onHabitScreen} />
        )}
      </div>

      <MiniPlayer onOpen={onOpenNowPlaying} />

      <nav aria-label="Main" className="shrink-0 bg-[var(--tabbar)] border-t border-[var(--line)] pb-safe-nav">
        <div className="max-w-[412px] mx-auto grid grid-cols-3 px-3 pt-2 pb-3">
          {TABS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button key={id} onClick={() => setActiveTab(id)} aria-current={active ? "page" : undefined} className={`flex flex-col items-center gap-0.5 text-[11px] font-extrabold ${active ? "text-[var(--ink)]" : "text-[var(--ink3)]"}`}>
                <span className={`w-14.5 h-7.5 rounded-full flex items-center justify-center ${active ? "bg-[var(--raised)] text-[var(--lamp-ink)]" : ""}`}>
                  <Icon className="w-5 h-5" />
                </span>
                {label}
              </button>
            );
          })}
        </div>
      </nav>

      {habitScreen === "promise" && <ReadingPromise onBack={() => onHabitScreen(null)} />}
      {habitScreen === "routines" && <Routines onBack={() => onHabitScreen(null)} />}
      {habitScreen === "swap" && <SwapScroll onBack={() => onHabitScreen(null)} bookTitle={books.find((b) => b.id === getHabit().lastListen?.bookId)?.title} />}
      {habitScreen === "words" && <Words onBack={() => onHabitScreen(null)} />}
      {habitScreen === "quotes" && (
        <Quotes
          onBack={() => onHabitScreen(null)}
          onListen={(id, ch) => {
            const book = books.find((b) => b.id === id);
            onHabitScreen(null);
            if (book) onListen(book, ch);
          }}
        />
      )}
    </div>
  );
}
