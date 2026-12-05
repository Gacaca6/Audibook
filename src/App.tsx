import { useState, useEffect, useRef } from "react";
import { Book, Chapter, UserProfile, Achievement } from "./types";
import Dashboard from "./components/Dashboard";
import AudiobookPlayer, { PlayerView } from "./components/AudiobookPlayer";
import Reader from "./components/reader/Reader";
import { getNotes, updateNotes, forgetNotes } from "./lib/reader";
import QuizModal from "./components/QuizModal";
import UpdatePrompt from "./components/UpdatePrompt";
import { motion, AnimatePresence } from "motion/react";
import { Trophy, X } from "lucide-react";
import * as db from "./lib/db";
import { audioPlayer } from "./lib/audioPlayer";
import { importBookFile, VIEWER_FORMATS, warmReaderCache, cleanTitle } from "./lib/importBook";
import BookViewer from "./components/reader/BookViewer";
import { listenForIncomingFiles, readShortcutTab, readProtocolQuery } from "./lib/fileIntake";
import { registerPeriodicRefresh, onQueuedDownloadFinished } from "./lib/backgroundSync";
import { sampleBook } from "./data/sampleBook";
import SessionDone from "./components/habit/SessionDone";
import type { HabitScreen } from "./components/habit/Journey";
import { useHabit, setHabit, getHabit, shouldCelebrate, dayKey, saveQuote, RoutineId } from "./lib/habit";
import { setSleep } from "./lib/sleepTimer";
import { downloadChapterAudio } from "./lib/librivox";

// Default initial achievements
const initialAchievements: Achievement[] = [
  {
    id: "first-listen",
    title: "Starter Listener",
    description: "Listen to your first audiobook chapter and gain focus.",
    icon: "🎧",
    targetValue: 1,
    currentValue: 0,
    unlocked: false,
  },
  {
    id: "quiz-master",
    title: "Quiz Whiz",
    description: "Clear a chapter comprehension quiz with flying colors.",
    icon: "🎓",
    targetValue: 1,
    currentValue: 0,
    unlocked: false,
  },
  {
    id: "xp-scholar",
    title: "XP Scholar",
    description: "Reach 200 cumulative experience points in your library.",
    icon: "👑",
    targetValue: 200,
    currentValue: 0,
    unlocked: false,
  },
  {
    id: "perfect-score",
    title: "Perfect Score",
    description: "Get a perfect 3/3 score on any chapter quiz.",
    icon: "🎯",
    targetValue: 1,
    currentValue: 0,
    unlocked: false,
  },
  {
    id: "shelf-builder",
    title: "Shelf Builder",
    description: "Turn one of your own books into an audiobook.",
    icon: "📚",
    targetValue: 1,
    currentValue: 0,
    unlocked: false,
  }
];

/** Keep earned progress when the achievement list itself changes between versions. */
function mergeAchievements(stored: unknown): Achievement[] {
  if (!Array.isArray(stored)) return initialAchievements;
  return initialAchievements.map((base) => {
    const prev = stored.find((a: Achievement) => a?.id === base.id);
    return prev ? { ...base, currentValue: prev.currentValue ?? 0, unlocked: !!prev.unlocked } : base;
  });
}

export default function App() {
  const [books, setBooks] = useState<Book[]>([]);
  const [selectedBook, setSelectedBook] = useState<Book | null>(null);
  const [playerStartChapter, setPlayerStartChapter] = useState(0);
  const [playerView, setPlayerView] = useState<PlayerView>("player");
  // A PDF the reader switched to plain-text reflow (instead of original pages)
  const [reflowBookId, setReflowBookId] = useState<string | null>(null);
  const [listenOnReflow, setListenOnReflow] = useState(false);
  const [activeQuizChapter, setActiveQuizChapter] = useState<Chapter | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  // Name of a book arriving from the OS (share sheet / "Open with"), if any
  const [importingFile, setImportingFile] = useState<string | null>(null);
  const [initialTab] = useState(() => readShortcutTab());
  // Search terms from a web+audibook: link opened elsewhere on the system
  const [initialSearch] = useState(() => readProtocolQuery());

  const habit = useHabit();
  const [habitScreen, setHabitScreen] = useState<HabitScreen | null>(null);
  const [celebrating, setCelebrating] = useState(false);

  // Cream or Black paper, and the reader's lamp colour
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = habit.theme;
    root.style.setProperty("--lamp", habit.lamp);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", habit.theme === "black" ? "#0B0B0C" : "#FBF7EF");
  }, [habit.theme, habit.lamp]);

  // Initialize and persist user profile in localStorage
  const [userProfile, setUserProfile] = useState<UserProfile>(() => {
    try {
      const stored = localStorage.getItem("aubi_profile_v1");
      if (stored) {
        const parsed = JSON.parse(stored);
        parsed.achievements = mergeAchievements(parsed.achievements);
        return parsed;
      }
    } catch (e) {
      console.error("Failed to parse user profile from localStorage", e);
    }

    return {
      xp: 0,
      streak: 1,
      lastActiveDate: new Date().toDateString(),
      unlockedChapters: [],
      completedQuizzes: [],
      achievements: initialAchievements,
    };
  });

  // Sync profile changes to localStorage
  useEffect(() => {
    localStorage.setItem("aubi_profile_v1", JSON.stringify(userProfile));
  }, [userProfile]);

  // Load books list on startup
  useEffect(() => {
    fetchBooks();
    checkStreakOnLaunch();
  }, []);

  // Hand off from the static splash (index.html) once the library is ready,
  // holding it long enough for the intro animation to actually land.
  useEffect(() => {
    if (isLoading) return;
    const splash = document.getElementById("splash");
    if (!splash) return;

    const shownAt = Number(splash.dataset.shownAt || Date.now());
    const remaining = Math.max(0, 2100 - (Date.now() - shownAt));

    const timer = setTimeout(() => {
      splash.classList.add("splash-out");
      setTimeout(() => splash.remove(), 650);
    }, remaining);
    return () => clearTimeout(timer);
  }, [isLoading]);

  const fetchBooks = async () => {
    try {
      setIsLoading(true);
      let stored = await db.getAllBooks();
      // First launch: seed the starter audiobook
      if (stored.length === 0) {
        await db.saveBook(sampleBook);
        stored = [sampleBook];
      }
      // Books added before titles were cleaned up may be called "Untitled"
      stored = await Promise.all(
        stored.map(async (b) => {
          if (b.source === "librivox" || !b.fileName) return b;
          const title = cleanTitle(b.title, b.fileName);
          if (title === b.title) return b;
          const fixed = { ...b, title };
          await db.saveBook(fixed).catch(() => {});
          return fixed;
        })
      );
      stored.sort((a, b) => (a.uploadDate < b.uploadDate ? 1 : -1));
      setBooks(stored);
      warmReaderCache(stored.some((b) => b.format === "pdf"));
    } catch (err) {
      console.error("Failed to load books from storage:", err);
    } finally {
      setIsLoading(false);
    }
  };

  // Check and increment daily streak on startup
  const checkStreakOnLaunch = () => {
    const today = new Date().toDateString();
    const lastActive = userProfile.lastActiveDate;

    if (today !== lastActive) {
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);

      setUserProfile((prev) => {
        let newStreak = prev.streak;
        if (lastActive === yesterday.toDateString()) {
          newStreak += 1;
        } else {
          // If break of streak, reset to 1
          newStreak = 1;
        }

        return {
          ...prev,
          streak: newStreak,
          lastActiveDate: today,
        };
      });
    }
  };

  // XP progression and achievement unlocks. `kind` ties trophies to the
  // action that actually earns them (not just any XP gain).
  const handleUpdateXP = (xpGained: number, kind: "listen" | "add-book" | "general" = "general") => {
    setUserProfile((prev) => {
      const nextXP = prev.xp + xpGained;

      const updatedAchievements = prev.achievements.map((ach) => {
        if (ach.unlocked) return ach;

        let currentValue = ach.currentValue;
        if (ach.id === "xp-scholar") {
          currentValue = nextXP;
        } else if (ach.id === "first-listen" && kind === "listen") {
          currentValue = 1;
        } else if (ach.id === "shelf-builder" && kind === "add-book") {
          currentValue = 1;
        }

        return { ...ach, currentValue, unlocked: currentValue >= ach.targetValue };
      });

      return {
        ...prev,
        xp: nextXP,
        achievements: updatedAchievements,
      };
    });
  };

  // Display toast notification when achievements unlock (watches state so the
  // profile updaters above stay pure)
  // One short message at a time. Every kind closes itself, and none shows
  // while a book is open (it used to sit over the reader's back button).
  const [toast, setToast] = useState<{ text: string; kind: "trophy" | "info" | "error" } | null>(null);
  const setToastText = (text: string | null, kind: "trophy" | "info" | "error" = "info") =>
    setToast(text ? { text, kind } : null);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.kind === "error" ? 6000 : 3500);
    return () => clearTimeout(timer);
  }, [toast]);
  const seenUnlocksRef = useRef<Set<string>>(
    new Set(userProfile.achievements.filter((a) => a.unlocked).map((a) => a.id))
  );
  useEffect(() => {
    for (const ach of userProfile.achievements) {
      if (ach.unlocked && !seenUnlocksRef.current.has(ach.id)) {
        seenUnlocksRef.current.add(ach.id);
        setToastText(`Trophy unlocked: ${ach.title}`, "trophy");
        return;
      }
    }
  }, [userProfile.achievements]);

  // An open book is a step in history, so the phone's back button or back
  // swipe closes it (and the on-screen "Shelf" button walks the same path).
  useEffect(() => {
    const onPop = () => {
      setSelectedBook(null);
      setActiveQuizChapter(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    if (selectedBook && !window.history.state?.audibookBook) {
      window.history.pushState({ audibookBook: true }, "");
    }
  }, [selectedBook]);
  const closeBook = () => {
    if (window.history.state?.audibookBook) window.history.back();
    else setSelectedBook(null);
  };

  // Delete a book (and its stored audio + cover)
  const handleDeleteBook = async (bookId: string) => {
    // Stop playback if the deleted book is the one playing
    if (audioPlayer.getSnapshot().nowPlaying?.book.id === bookId) {
      audioPlayer.stop();
    }
    forgetNotes(bookId);
    try {
      await db.deleteBook(bookId);
    } catch (err) {
      console.error("Failed to delete book from storage:", err);
    }
    setBooks((prev) => prev.filter((b) => b.id !== bookId));
    if (selectedBook?.id === bookId) closeBook();
  };


  // An audiobook fetched from the free library (already saved to IndexedDB)
  const handleBookFetched = (book: Book) => {
    setBooks((prev) => [book, ...prev.filter((b) => b.id !== book.id)]);
    handleUpdateXP(25, "add-book");
  };

  // Persist chapter updates (e.g. a chapter downloaded for offline) from the player
  const handleUpdateBook = async (updated: Book) => {
    setBooks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
    setSelectedBook((prev) => (prev?.id === updated.id ? updated : prev));
    try {
      await db.saveBook(updated);
    } catch (err) {
      console.error("Failed to persist book update:", err);
    }
  };

  // A spine on the shelf: narrated books open their book page (or the
  // player if they're already playing); your own books open in the reader
  // where you left off.
  const handleOpenBook = (book: Book) => {
    const np = audioPlayer.getSnapshot().nowPlaying;
    if (book.source === "librivox") {
      const playing = np?.book.id === book.id;
      setPlayerStartChapter(playing ? np!.chapterIndex : book.id === getHabit().lastListen?.bookId ? getHabit().lastListen!.chapterIndex : 0);
      setPlayerView(playing ? "player" : "book");
    } else {
      setPlayerStartChapter(getNotes(book.id).position.chapter);
    }
    setSelectedBook(book);
  };

  // A book you added from your phone landed on the shelf
  const handleBookUploaded = (book: Book) => {
    setBooks((prev) => [book, ...prev.filter((b) => b.id !== book.id)]);
    handleUpdateXP(25, "add-book");
    setToastText(`"${book.title}" is on your shelf.`);
  };

  // Open a book at a chapter (tonight's sitting, a saved line, a routine)
  const handleListen = (book: Book, chapterIndex: number) => {
    setPlayerStartChapter(chapterIndex);
    setPlayerView("player");
    setSelectedBook(book);
  };

  // "Listen while…" presets, applied before the player opens
  const handleStartRoutine = (id: RoutineId) => {
    const last = getHabit().lastListen;
    const book = books.find((b) => b.id === last?.bookId) || books.find((b) => b.status === "ready");
    if (!book) return;
    const chapterIndex = book.id === last?.bookId ? last.chapterIndex : 0;
    if (id === "walk") audioPlayer.setRate(1.1);
    if (id === "chores") setSleep("30");
    if (id === "bed") setSleep("chapter");
    if (id === "commute" && navigator.onLine) {
      // Save the next two chapters so the ride works without signal
      void (async () => {
        let updated = book;
        for (const ch of book.chapters.slice(chapterIndex, chapterIndex + 2)) {
          if (!ch.audioUrl || ch.downloaded) continue;
          try {
            await db.saveAudio(book.id, ch.id, await downloadChapterAudio(ch, () => {}));
            updated = { ...updated, chapters: updated.chapters.map((c) => (c.id === ch.id ? { ...c, downloaded: true } : c)) };
            await handleUpdateBook(updated);
          } catch {
            break;
          }
        }
      })();
    }
    handleListen(book, chapterIndex);
  };

  // Tonight's promised minutes reached: celebrate once
  useEffect(() => {
    if (!shouldCelebrate(habit)) return;
    setHabit({ celebratedDay: dayKey() });
    handleUpdateXP(25);
    setCelebrating(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [habit]);
  const lastBook = books.find((b) => b.id === habit.lastListen?.bookId);
  const lastChapter = lastBook?.chapters[habit.lastListen?.chapterIndex ?? 0];

  // Jump back into whatever's playing (from the mini player)
  const handleOpenNowPlaying = (bookId: string, chapterIndex: number) => {
    const book = books.find((b) => b.id === bookId);
    if (!book) return;
    setPlayerStartChapter(chapterIndex);
    setPlayerView("player");
    setSelectedBook(book);
  };

  // Award XP whenever the global audio engine finishes a chapter — playback
  // keeps running (and earning) even while browsing other screens
  const handleUpdateXPRef = useRef(handleUpdateXP);
  handleUpdateXPRef.current = handleUpdateXP;
  useEffect(() => {
    audioPlayer.onChapterEnd = (bookId, chapterId) => {
      handleUpdateXPRef.current(10, "listen");
      // Last chapter heard → the book counts as finished on the shelf
      const np = audioPlayer.getSnapshot().nowPlaying;
      if (np?.book.id === bookId && np.book.chapters[np.book.chapters.length - 1]?.id === chapterId) {
        updateNotes(bookId, () => ({ finished: true }));
      }
    };
    // Storage pressure can evict a downloaded chapter; keep the shelf honest
    audioPlayer.onMissingDownload = (bookId, chapterId) => {
      setBooks((prev) => {
        const next = prev.map((b) =>
          b.id === bookId
            ? {
                ...b,
                chapters: b.chapters.map((ch) =>
                  ch.id === chapterId ? { ...ch, downloaded: false } : ch
                ),
              }
            : b
        );
        const updated = next.find((b) => b.id === bookId);
        if (updated) {
          db.saveBook(updated).catch(() => {});
          audioPlayer.syncBook(updated);
          setSelectedBook((cur) => (cur?.id === bookId ? updated : cur));
        }
        return next;
      });
    };
    return () => {
      audioPlayer.onChapterEnd = undefined;
      audioPlayer.onMissingDownload = undefined;
    };
  }, []);

  // Background Sync finished a download the user queued while offline —
  // reflect it on the shelf without needing a reload.
  useEffect(() => {
    registerPeriodicRefresh();
    return onQueuedDownloadFinished((bookId, chapterId, title) => {
      setBooks((prev) =>
        prev.map((b) =>
          b.id === bookId
            ? {
                ...b,
                chapters: b.chapters.map((ch) =>
                  ch.id === chapterId ? { ...ch, downloaded: true } : ch
                ),
              }
            : b
        )
      );
      setSelectedBook((cur) =>
        cur?.id === bookId
          ? {
              ...cur,
              chapters: cur.chapters.map((ch) =>
                ch.id === chapterId ? { ...ch, downloaded: true } : ch
              ),
            }
          : cur
      );
      setToastText(`"${title}" finished downloading for offline listening.`);
    });
  }, []);

  // Books opened from the OS ("Open with Audibook") or shared into the app
  useEffect(() => {
    const stop = listenForIncomingFiles(async (file) => {
      setSelectedBook(null);
      setImportingFile(file.name);
      try {
        const book = await importBookFile(file);
        await fetchBooks();
        handleUpdateXPRef.current(25, "add-book");
        setToastText(`"${book.title}" is on your shelf`);
      } catch (err: any) {
        setToastText(err?.message || "That file couldn't be opened.", "error");
      } finally {
        setImportingFile(null);
      }
    });
    return stop;
  }, []);

  // Complete chapter quiz and award XP
  const handleCompleteQuiz = (xpEarned: number) => {
    if (!activeQuizChapter || !selectedBook) return;

    const key = `${selectedBook.id}-${activeQuizChapter.id}`;

    setUserProfile((prev) => {
      const isAlreadyCompleted = prev.completedQuizzes.includes(key);
      const nextCompleted = isAlreadyCompleted ? prev.completedQuizzes : [...prev.completedQuizzes, key];

      // Mark quiz achievements (kept pure — the toast effect reacts to unlocks)
      const updatedAchievements = prev.achievements.map((ach) => {
        if (ach.unlocked) return ach;

        let currentValue = ach.currentValue;
        if (ach.id === "quiz-master") {
          currentValue = nextCompleted.length;
        } else if (ach.id === "perfect-score" && xpEarned >= 60) {
          currentValue = 1;
        }

        return { ...ach, currentValue, unlocked: currentValue >= ach.targetValue };
      });

      return {
        ...prev,
        completedQuizzes: nextCompleted,
        achievements: updatedAchievements,
      };
    });

    handleUpdateXP(xpEarned);
    setActiveQuizChapter(null);
  };

  return (
    <div className="h-[100dvh] bg-[var(--ground)] md:py-8 flex items-center justify-center font-sans overflow-hidden select-none">
      {/* 📱 Real iPhone 15 Pro simulated device wrapper for desktops, collapses on mobile */}
      <div
        className="w-full h-full md:max-w-[412px] md:h-[840px] md:rounded-[50px] bg-[var(--ground)] md:shadow-2xl md:border-[12px] md:border-slate-800 relative overflow-hidden flex flex-col"
        id="iphone-wrapper"
      >
        {/* iOS Native Status Bar (Mocked inside container for immersive look) */}
        <div className="hidden md:flex absolute top-0 left-0 w-full h-[40px] bg-white px-8 justify-between items-center z-30 select-none pointer-events-none border-b border-gray-100">
          <span className="text-[11px] font-bold text-slate-800 font-sans tracking-wide">9:41</span>
          {/* Simulated Dynamic Island Speaker pill */}
          <div className="w-24 h-4.5 bg-black rounded-full mx-auto" />
          <div className="flex gap-1 items-center">
            {/* Battery & Signal */}
            <span className="text-[10px] font-extrabold text-slate-800">5G</span>
            <div className="w-4.5 h-2.5 border border-slate-800 rounded-sm p-[1px] flex items-center">
              <div className="bg-slate-800 h-full w-[80%] rounded-2xs" />
            </div>
          </div>
        </div>

        {/* New-version banner (service worker update waiting) */}
        <UpdatePrompt />

        {/* Importing a book handed to us by the OS (share sheet / "Open with") */}
        <AnimatePresence>
          {importingFile && (
            <motion.div
              initial={{ opacity: 0, y: -30 }}
              animate={{ opacity: 1, y: 15 }}
              exit={{ opacity: 0, y: -20 }}
              className="absolute top-safe left-4 right-4 bg-white border-2 border-[#6D4AFF]/30 rounded-2xl p-3.5 flex items-center gap-3 shadow-lg z-40"
            >
              <span className="w-5 h-5 border-2 border-[#6D4AFF] border-t-transparent rounded-full animate-spin shrink-0" />
              <div className="text-left min-w-0">
                <h5 className="font-sans font-black text-slate-800 text-xs">Adding your book...</h5>
                <p className="font-sans font-bold text-slate-400 text-[10px] truncate">{importingFile}</p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Short messages: bottom of the screen, above the tab bar, never over a book */}
        <AnimatePresence>
          {toast && !selectedBook && (
            <motion.button
              type="button"
              role="status"
              onClick={() => setToast(null)}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              className={`absolute left-4 right-4 bottom-[calc(env(safe-area-inset-bottom,0px)+150px)] z-40 rounded-2xl px-4 py-3 flex items-center gap-3 text-left shadow-lg border ${
                toast.kind === "trophy"
                  ? "bg-[#FF7A45] border-[#E35D28] text-white"
                  : toast.kind === "error"
                  ? "bg-[var(--surface)] border-[#D65C7C] text-[var(--ink)]"
                  : "bg-[var(--ink)] border-transparent text-[var(--ground)]"
              }`}
            >
              {toast.kind === "trophy" && <Trophy className="w-5 h-5 shrink-0" />}
              <span className="flex-1 text-sm font-bold">{toast.text}</span>
              <X className="w-4 h-4 shrink-0 opacity-70" aria-label="Dismiss" />
            </motion.button>
          )}
        </AnimatePresence>

        {/* Dynamic Screen View Changer */}
        <div className="flex-1 min-h-0 flex flex-col bg-[var(--ground)] md:pt-10">
          {isLoading ? (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
              <div className="w-12 h-12 border-4 border-[#6D4AFF] border-t-transparent rounded-full animate-spin mb-4" />
              <h4 className="font-sans font-black text-slate-700 text-sm">Warming up vocal cords...</h4>
            </div>
          ) : (
            /* Entrance-only animations: navigation must never wait on an exit
               animation (throttled rAF in background tabs can stall it) */
            <>
              {selectedBook ? (
                <motion.div key={`book-${selectedBook.id}`} initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} className="flex-1 min-h-0 flex flex-col">
                  {selectedBook.source === "librivox" ? (
                    /* 1. NARRATED AUDIOBOOK: player, book page, read along */
                    <AudiobookPlayer
                      key={selectedBook.id}
                      initialChapterIndex={playerStartChapter}
                      initialView={playerView}
                      book={selectedBook}
                      onBack={closeBook}
                      onOpenQuiz={(ch) => setActiveQuizChapter(ch)}
                      completedQuizzes={userProfile.completedQuizzes}
                      onUpdateXP={handleUpdateXP}
                      onUpdateBook={handleUpdateBook}
                      onDelete={() => handleDeleteBook(selectedBook.id)}
                    />
                  ) : selectedBook.hasFile && VIEWER_FORMATS.includes(selectedBook.format || "") && reflowBookId !== selectedBook.id ? (
                    /* 2. YOUR OWN BOOK, exactly as published: EPUB, MOBI, AZW3, FB2, CBZ, PDF */
                    <BookViewer
                      key={selectedBook.id}
                      book={selectedBook}
                      onBack={closeBook}
                      onOpenQuiz={(ch) => setActiveQuizChapter(ch)}
                      onDelete={() => handleDeleteBook(selectedBook.id)}
                      onReflow={selectedBook.chapters.some((c) => c.text.length > 200) ? () => setReflowBookId(selectedBook.id) : undefined}
                      onUpdateBook={handleUpdateBook}
                      onListenText={selectedBook.chapters.some((c) => c.text.length > 200) ? () => { setListenOnReflow(true); setReflowBookId(selectedBook.id); } : undefined}
                    />
                  ) : (
                    /* 3. Plain text (TXT, older imports, PDF reflow) */
                    <Reader
                      key={selectedBook.id}
                      book={selectedBook}
                      chapterIndex={Math.min(playerStartChapter, selectedBook.chapters.length - 1)}
                      onChapter={(i) => {
                        updateNotes(selectedBook.id, () => ({ position: { chapter: i, sentence: 0 } }));
                        setPlayerStartChapter(i);
                      }}
                      onBack={() => { setListenOnReflow(false); if (reflowBookId === selectedBook.id) setReflowBookId(null); else closeBook(); }}
                      autoVoice={listenOnReflow && reflowBookId === selectedBook.id}
                      backLabel={reflowBookId === selectedBook.id ? "Pages" : "Shelf"}
                      onOpenQuiz={(ch) => setActiveQuizChapter(ch)}
                      onDelete={() => handleDeleteBook(selectedBook.id)}
                      onUpdateBook={handleUpdateBook}
                    />
                  )}
                </motion.div>
              ) : (
                /* 3. TABS: Discover, Shelf, Journey */
                <motion.div key="dashboard" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex-1 min-h-0 flex flex-col">
                  <Dashboard
                    books={books}
                    userProfile={userProfile}
                    initialTab={initialTab}
                    initialSearch={initialSearch}
                    onOpenBook={handleOpenBook}
                    onBookAdded={handleBookUploaded}
                    onBookFetched={handleBookFetched}
                    onUpdateXP={handleUpdateXP}
                    habitScreen={habitScreen}
                    onHabitScreen={setHabitScreen}
                    onListen={handleListen}
                    onStartRoutine={handleStartRoutine}
                    onOpenNowPlaying={handleOpenNowPlaying}
                    onUpdateBook={handleUpdateBook}
                    onDeleteBook={handleDeleteBook}
                  />
                </motion.div>
              )}
            </>
          )}
        </div>


        {celebrating && !activeQuizChapter && (
          <SessionDone
            bookTitle={lastBook?.title}
            chapterTitle={lastChapter?.title}
            hasQuiz={!!lastChapter?.quiz.length}
            onQuiz={() => {
              setCelebrating(false);
              if (lastBook && lastChapter) {
                setSelectedBook(lastBook);
                setActiveQuizChapter(lastChapter);
              }
            }}
            onSaveLine={() => {
              setCelebrating(false);
              const np = audioPlayer.getSnapshot();
              if (lastBook) saveQuote(lastBook, habit.lastListen?.chapterIndex ?? 0, np.nowPlaying?.book.id === lastBook.id ? np.currentTime : 0);
              setSelectedBook(null);
              setHabitScreen("quotes");
            }}
            onClose={() => setCelebrating(false)}
          />
        )}

        {/* 3. GAMIFIED COMPREHENSION QUIZ MODAL */}
        <AnimatePresence>
          {activeQuizChapter && (
            <QuizModal
              chapter={activeQuizChapter}
              onClose={() => setActiveQuizChapter(null)}
              onCompleteQuiz={handleCompleteQuiz}
            />
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
