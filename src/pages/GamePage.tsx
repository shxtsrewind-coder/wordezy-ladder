import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Flame,
  Timer as TimerIcon,
  WifiOff,
  Award,
  Play,
  Share2,
  Check,
  Lightbulb,
  Footprints,
  Keyboard,
  Route,
  UserPlus,
  Infinity as InfinityIcon,
} from "lucide-react";
import { LadderBoard } from "../components/LadderBoard.tsx";
import { MoreLadders } from "../components/MoreLadders.tsx";
import { reportFinish, passStatus, passLink, noteLadderFinished, type ExtraLadder } from "../lib/pass.ts";
import { Leaderboard } from "../components/Leaderboard.tsx";
import { GameTopBar, LeaderboardIcon, useLeaderboardJump } from "../components/GameTopBar.tsx";
import { AuthModal } from "../components/AuthModal.tsx";
import { Confetti } from "../components/Confetti.tsx";
import { AchievementToastStack } from "../components/AchievementToast.tsx";
import { AchievementsModal } from "../components/AchievementsModal.tsx";
import { getDailyPuzzle, getLinkPuzzle, getFreshPuzzle, todayUtc, msUntilNextPuzzle, type Puzzle } from "../lib/ladder.ts";
import { codeFromUrl, getChallenge, submitChallenge, challengeUpdates, savedNickname, saveNickname, type Challenge, type ChallengeResult, type ChallengeUpdate } from "../lib/challenge.ts";
import { ChallengeButton, ChallengeIntro, ChallengeResultCard, ChallengeUpdatesCard } from "../components/Challenge.tsx";
import { localSave, type DailyProgress } from "../lib/localSave.ts";
import { submitScore, ensureProfile } from "../lib/leaderboard.ts";
import { supabase, ensureSession, currentUser, withTimeout, BOOT_STEP_MS } from "../lib/supabase.ts";
import { useElapsed, formatTime, formatCountdown } from "../hooks/useTimer.ts";
import { ACHIEVEMENTS, diffNewlyUnlocked, type Achievement } from "../data/achievements.ts";
import { buildShareText, shareResult } from "../lib/share.ts";

type Mode = "daily" | "link" | "challenge";

/** A ladder opened from a link, such as a BGameWorld Pin or post (?from=ship&to=boat). Someone who tapped
 *  "turn SHIP into BOAT" gets that ladder first, then today's. */
const LINK: Puzzle | null = typeof window === "undefined" ? null : getLinkPuzzle(new URLSearchParams(window.location.search));
/** A friend's challenge from a link (?c=K7P2Q): that ladder first, with their score to beat. */
const CH_CODE = codeFromUrl();
type Phase = "auth_checking" | "choice" | "ready";

/** Shown once per browser session — a returning guest isn't re-prompted on
 *  every reload, only on a fresh session. */
const PLAY_CHOICE_KEY = "wordezyLadder.playChoice";

const OTHER_GAMES = [
  { name: "Wordezy", url: "https://bgameworld.com/play/wordezy/" },
  { name: "Wordezy Search", url: "https://bgameworld.com/play/wordezy-search/" },
  { name: "Wordezy Scramble", url: "https://bgameworld.com/play/wordezy-scramble/" },
  { name: "When & Where", url: "https://bgameworld.com/play/when-and-where/" },
];

/** The brand tiles climbing like steps — this is the ladder game. */
const WordmarkTiles: React.FC<{ className?: string }> = ({ className = "flex" }) => (
  <div className={`${className} items-end gap-1 h-8`} aria-hidden="true">
    {["W", "O", "R", "D"].map((letter, i) => (
      <span
        key={i}
        className={`w-6 h-6 rounded-[4px] flex items-center justify-center font-display font-semibold text-[11px] ${
          i % 2 === 0 ? "bg-correct text-ink" : "bg-present text-ink"
        }`}
        style={{ marginBottom: `${i * 3}px` }}
      >
        {letter}
      </span>
    ))}
  </div>
);

/** One shortest route, shown after a ladder is finished or given up. */
const RouteLine: React.FC<{ route: string[] }> = ({ route }) => (
  <p className="text-sm font-mono text-paper/80 leading-relaxed break-words">
    {route.map((w, i) => (
      <span key={i}>
        {i > 0 && <span className="text-faint"> → </span>}
        <span className={i === 0 || i === route.length - 1 ? "text-correct" : ""}>{w.toUpperCase()}</span>
      </span>
    ))}
  </p>
);

export const GamePage: React.FC = () => {
  const [phase, setPhase] = useState<Phase>("auth_checking");
  // Sign-in couldn't be reached: the game plays, the leaderboard waits.
  const [offline, setOffline] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState("Player");
  /** The leaderboard RPC needs a name, so guests who never picked one aren't submitted. */
  const [hasProfile, setHasProfile] = useState(false);
  const [showAuth, setShowAuth] = useState(false);

  const [mode, setMode] = useState<Mode>(CH_CODE ? "challenge" : LINK ? "link" : "daily");
  const [save, setSave] = useState(() => localSave.get());
  // Top-bar "Unlimited" link for players without the Wordezy Ladder Pass (hidden until known, and for pass holders).
  const [noPass, setNoPass] = useState(false);
  const [today] = useState(() => todayUtc());
  const [daily] = useState(() => getDailyPuzzle(today));

  const [leaderboardKey, setLeaderboardKey] = useState(0);
  const [scoreStatus, setScoreStatus] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [showAchievements, setShowAchievements] = useState(false);
  const leaderboardJump = useLeaderboardJump();
  const [newlyUnlocked, setNewlyUnlocked] = useState<Achievement[] | null>(null);
  const [showConfetti, setShowConfetti] = useState(false);
  const [shareState, setShareState] = useState<"idle" | "shared" | "copied" | "failed">("idle");

  const progress: DailyProgress | null = save.daily && save.daily.date === today ? save.daily : null;
  const dailyDone = !!progress && progress.finishedMs !== null;
  const dailyRunning = !!progress && !dailyDone && phase === "ready";
  const dailyElapsed = useElapsed(progress?.startedAt ?? null, dailyRunning);
  const dailyTime = dailyDone ? (progress!.finishedMs as number) : dailyElapsed;

  // The ladder from a link lives in memory only. Hints are free. An extra ladder from the library is played
  // the same way, in its place.
  const [linkPz, setLinkPz] = useState<Puzzle | null>(LINK);
  const [extra, setExtra] = useState<ExtraLadder | null>(null);
  const [lWords, setLWords] = useState<string[]>([]);
  const [lHintAt, setLHintAt] = useState<number[]>([]);
  const [lHints, setLHints] = useState(0);
  const [lGaveUp, setLGaveUp] = useState(false);
  const [lStartedAt, setLStartedAt] = useState<number>(() => Date.now());
  const [lFinishedMs, setLFinishedMs] = useState<number | null>(null);
  const linkDone = lFinishedMs !== null || lGaveUp;
  const linkElapsed = useElapsed(lStartedAt, mode === "link" && !linkDone);
  const linkTime = lFinishedMs ?? linkElapsed;
  /** "Challenge back": the fresh ladder in link mode goes back to this challenge's sender. */
  const [replyTo, setReplyTo] = useState<{ code: string; name: string } | null>(null);
  const linkIsFresh = !!linkPz && linkPz.id.startsWith("fresh:");

  // ---- A friend's challenge (?c=) -------------------------------------------
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [chState, setChState] = useState<"none" | "loading" | "ready" | "missing" | "offline">(CH_CODE ? "loading" : "none");
  const chPuzzle = useMemo(
    () => (challenge ? getLinkPuzzle(new URLSearchParams({ from: challenge.start, to: challenge.target })) : null),
    [challenge]
  );
  /** A challenge on today's daily, opened the same day: it's played as the real daily. */
  const chToday =
    !!challenge && !challenge.mine && challenge.kind === "daily" && challenge.day === today && challenge.start === daily.start && challenge.target === daily.target;
  const [chName, setChName] = useState(() => savedNickname());
  const [chStarted, setChStarted] = useState(false);
  const [cWords, setCWords] = useState<string[]>([]);
  const [cHintAt, setCHintAt] = useState<number[]>([]);
  const [cHints, setCHints] = useState(0);
  const [cStartedAt, setCStartedAt] = useState(0);
  const [cFinishedMs, setCFinishedMs] = useState<number | null>(null);
  const [cGaveUp, setCGaveUp] = useState(false);
  /** This player's result on the challenge: just played, or from an earlier go. */
  const [cMine, setCMine] = useState<ChallengeResult | null>(null);
  const [cSaveFailed, setCSaveFailed] = useState(false);
  const cDone = cFinishedMs !== null || cGaveUp;
  const cElapsed = useElapsed(chStarted ? cStartedAt : null, mode === "challenge" && chStarted && !cDone);
  const [updates, setUpdates] = useState<ChallengeUpdate[]>([]);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    passStatus().then((st) => live && setNoPass(!!st && !st.hasPass));
    return () => {
      live = false;
    };
  }, [userId]);

  useEffect(() => {
    if (!CH_CODE || phase !== "ready") return;
    if (offline) {
      setChState("offline");
      return;
    }
    if (!userId) return;
    let live = true;
    setChState("loading");
    getChallenge(CH_CODE).then((c) => {
      if (!live) return;
      if (c === "offline") return setChState("offline");
      if (!c || !getLinkPuzzle(new URLSearchParams({ from: c.start, to: c.target }))) {
        setChState("missing");
        setMode((m) => (m === "challenge" ? (LINK ? "link" : "daily") : m));
        return;
      }
      setChallenge(c);
      if (c.myResult) setCMine(c.myResult);
      setChState("ready");
      if (!c.mine && c.kind === "daily" && c.day === todayUtc() && c.start === daily.start && c.target === daily.target)
        setMode((m) => (m === "challenge" ? "daily" : m));
    });
    return () => {
      live = false;
    };
  }, [userId, offline, phase]);

  useEffect(() => {
    if (!userId || offline) return;
    let live = true;
    challengeUpdates().then((u) => live && setUpdates(u));
    return () => {
      live = false;
    };
  }, [userId, offline]);

  const submitDaily = useCallback(
    (steps: number, hints: number, timeMs: number) => {
      setScoreStatus("saving");
      window.dispatchEvent(new CustomEvent("bgw:finished", { detail: { game: "ladder" } })); // BGameWorld: suggest next games
      submitScore({ puzzleDate: today, steps, hints, par: daily.par, timeMs })
        .then(() => {
          setScoreStatus("saved");
          setLeaderboardKey((k) => k + 1);
        })
        .catch(() => setScoreStatus("failed"));
    },
    [today, daily.par]
  );

  /** `quiet` retries in the background (the Retry link, coming back online)
   *  without swapping the game out for the loading screen. */
  const bootAuth = useCallback(async (quiet = false) => {
    if (!quiet) setPhase("auth_checking");
    try {
      const session = await ensureSession();
      if (!session.ok) {
        // Offline, blocked or down. The puzzle doesn't need the server, so
        // play locally; scores sync once a later retry gets through.
        setOffline(true);
        setPhase("ready");
        return;
      }
      setOffline(false);
      const user = await currentUser();
      const uid = user?.id ?? null;
      const anon = user?.is_anonymous ?? true;
      setUserId(uid);

      const name = await withTimeout(ensureProfile(), BOOT_STEP_MS, null);
      if (name) {
        setDisplayName(name);
        setHasProfile(true);
        // A finish from earlier today that never reached the server (offline,
        // closed tab) gets another try. Only the first finish ever counts.
        const s = localSave.get();
        if (s.daily && s.daily.date === todayUtc() && s.daily.finishedMs !== null) {
          submitScore({
            puzzleDate: s.daily.date,
            steps: s.daily.words.length,
            hints: s.daily.hints,
            par: getDailyPuzzle(s.daily.date).par,
            timeMs: s.daily.finishedMs,
          })
            .then(() => setLeaderboardKey((k) => k + 1))
            .catch(() => undefined);
        }
      }

      const choiceDone = true; // BGameWorld asks new players once, for every game (bgameworld.com/account.js)
      setPhase(!anon || choiceDone || name || quiet ? "ready" : "choice");
    } catch (err) {
      console.error("Failed to establish session:", err);
      setOffline(true);
      setPhase("ready");
    }
  }, []);

  useEffect(() => {
    bootAuth();
  }, [bootAuth]);

  useEffect(() => {
    if (!offline) return;
    const retry = () => bootAuth(true);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [offline, bootAuth]);

  const handleAuthResolved = useCallback(
    (opts: { isAnonymous: boolean; displayName?: string }) => {
      if (typeof window !== "undefined") sessionStorage.setItem(PLAY_CHOICE_KEY, "true");
      setShowAuth(false);
      setPhase("ready");
      if (!opts.displayName && opts.isAnonymous) return; // plain guest
      if (opts.displayName) setDisplayName(opts.displayName);
      setHasProfile(true);
      // Logging in swaps the guest session for the account's own user.
      supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null));
      // Someone who finished as a guest and then made an account still gets
      // today's result on the board.
      const s = localSave.get();
      if (s.daily && s.daily.date === today && s.daily.finishedMs !== null) {
        submitDaily(s.daily.words.length, s.daily.hints, s.daily.finishedMs);
      }
    },
    [today, submitDaily]
  );

  // ---- Daily -------------------------------------------------------------

  const startDaily = () => setSave(localSave.startDaily(today));

  const finishDaily = (words: string[], hints: number) => {
    if (!progress) return;
    const timeMs = Math.max(1, Date.now() - progress.startedAt);
    const perfect = words.length === daily.par && hints === 0;
    const prevUnlocked = save.unlockedAchievements;
    let updated = localSave.recordDailyWin(today, timeMs, perfect);

    const newIds = diffNewlyUnlocked(updated, prevUnlocked);
    if (newIds.length > 0) {
      updated = localSave.setUnlockedAchievements([...prevUnlocked, ...newIds]);
      setNewlyUnlocked(ACHIEVEMENTS.filter((a) => newIds.includes(a.id)));
    }
    setSave(updated);
    setShowConfetti(true);
    setTimeout(() => setShowConfetti(false), 1800);
    noteLadderFinished(`daily:${today}`);
    if (hasProfile) submitDaily(words.length, hints, timeMs);
    // Guests (no name yet) finish too: tell BGameWorld, so the finish is counted and they get the
    // "play next" card and the join offer. Named players get this from the score submit above.
    else window.dispatchEvent(new CustomEvent("bgw:finished", { detail: { game: "ladder" } }));
  };

  const addDailyWord = (word: string, viaHint = false) => {
    if (!progress) return;
    const words = [...progress.words, word];
    const hintAt = viaHint ? [...progress.hintAt, words.length - 1] : progress.hintAt;
    const hints = viaHint ? progress.hints + 1 : progress.hints;
    setSave(localSave.updateDaily({ words, hintAt, hints }));
    if (word === daily.target) finishDaily(words, hints);
  };

  const undoDaily = () => {
    if (!progress || progress.words.length === 0) return;
    const words = progress.words.slice(0, -1);
    setSave(localSave.updateDaily({ words, hintAt: progress.hintAt.filter((i) => i < words.length) }));
  };

  const handleShare = async () => {
    if (!progress || progress.finishedMs === null) return;
    const text = buildShareText({
      date: today,
      start: daily.start,
      target: daily.target,
      par: daily.par,
      words: progress.words,
      hints: progress.hints,
      timeMs: progress.finishedMs,
    });
    const result = await shareResult(text);
    setShareState(result);
    setTimeout(() => setShareState("idle"), 2200);
  };

  // ---- A ladder from a link ------------------------------------------------

  const addLinkWord = (word: string, viaHint = false) => {
    if (!linkPz) return;
    const words = [...lWords, word];
    setLWords(words);
    if (viaHint) {
      setLHintAt((h) => [...h, words.length - 1]);
      setLHints((h) => h + 1);
    }
    if (word === linkPz.target) {
      setLFinishedMs(Math.max(1, Date.now() - lStartedAt));
      setShowConfetti(true);
      setTimeout(() => setShowConfetti(false), 1800);
      // Counts as a finished game in BGameWorld's stats (not as today's ladder). "quiet": no "play next"
      // card, because the next step here is today's ladder.
      noteLadderFinished(linkPz.id);
      window.dispatchEvent(new CustomEvent("bgw:finished", { detail: { game: extra ? "ladderextra" : "ladderlink", quiet: true } }));
      if (extra) reportFinish(extra.id, words.length, lHints + (viaHint ? 1 : 0));
    }
  };

  const undoLink = () => {
    const words = lWords.slice(0, -1);
    setLWords(words);
    setLHintAt((h) => h.filter((i) => i < words.length));
  };

  const playExtra = (ladder: ExtraLadder) => {
    setReplyTo(null);
    setLinkPz(ladder.puzzle);
    setExtra(ladder);
    setLWords([]);
    setLHintAt([]);
    setLHints(0);
    setLGaveUp(false);
    setLFinishedMs(null);
    setLStartedAt(Date.now());
    setMode("link");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  /** After a struggle (several hints, or Show route), offer an easy one next. */
  const suggestLevel = lGaveUp || lHints >= 2 ? "easy" : "medium";

  const goDaily = () => {
    setMode("daily");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // ---- A friend's challenge ------------------------------------------------

  const playerName = () => (hasProfile ? displayName : chName.trim() || "A friend");

  const submitMine = (r: ChallengeResult) => {
    if (!challenge) return;
    setCMine(r);
    if (!hasProfile && chName.trim()) saveNickname(chName);
    submitChallenge(challenge.code, r, playerName()).then((c) => {
      if (c) {
        setChallenge(c);
        setCSaveFailed(false);
      } else setCSaveFailed(true);
    });
  };

  // Today's daily played for a friend's challenge: its result is the challenge result, once.
  useEffect(() => {
    if (!challenge || !chToday || cMine || !progress || progress.finishedMs === null) return;
    submitMine({ moves: progress.words.length + progress.hints, hints: progress.hints, timeMs: progress.finishedMs, gaveUp: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [challenge?.code, chToday, dailyDone]);

  const startChallenge = () => {
    if (!hasProfile && chName.trim()) saveNickname(chName);
    setChStarted(true);
    setCStartedAt(Date.now());
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const addChallengeWord = (word: string, viaHint = false) => {
    if (!chPuzzle || !challenge) return;
    const words = [...cWords, word];
    setCWords(words);
    const hints = viaHint ? cHints + 1 : cHints;
    if (viaHint) {
      setCHintAt((h) => [...h, words.length - 1]);
      setCHints(hints);
    }
    if (word === chPuzzle.target) {
      const t = Math.max(1000, Date.now() - cStartedAt);
      setCFinishedMs(t);
      setShowConfetti(true);
      setTimeout(() => setShowConfetti(false), 1800);
      noteLadderFinished(`challenge:${challenge.code}`);
      window.dispatchEvent(new CustomEvent("bgw:finished", { detail: { game: "ladderchallenge", quiet: true } }));
      submitMine({ moves: words.length + hints, hints, timeMs: t, gaveUp: false });
    }
  };

  const undoChallenge = () => {
    const words = cWords.slice(0, -1);
    setCWords(words);
    setCHintAt((h) => h.filter((i) => i < words.length));
  };

  const giveUpChallenge = () => {
    setCGaveUp(true);
    submitMine({ moves: null, hints: cHints, timeMs: null, gaveUp: true });
  };

  /** A fresh ladder to play and send back to whoever sent this challenge. */
  const challengeBack = () => {
    if (!challenge) return;
    setReplyTo({ code: challenge.code, name: challenge.name });
    setLinkPz(getFreshPuzzle());
    setExtra(null);
    setLWords([]);
    setLHintAt([]);
    setLHints(0);
    setLGaveUp(false);
    setLFinishedMs(null);
    setLStartedAt(Date.now());
    setMode("link");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const memberName = hasProfile ? displayName : null;

  // ---- Screens -------------------------------------------------------------

  if (phase === "auth_checking") {
    return (
      <div className="min-h-screen bg-ink text-paper flex items-center justify-center">
        <WordmarkTiles />
      </div>
    );
  }

  if (phase === "choice") {
    return <AuthModal currentDisplayName={displayName} onResolved={handleAuthResolved} />;
  }

  const showTimer = mode === "daily" ? !!progress : mode === "link" ? true : chStarted || cFinishedMs !== null;
  const timerValue = mode === "daily" ? dailyTime : mode === "link" ? linkTime : cFinishedMs ?? cElapsed;
  const midPlay = (mode === "daily" && dailyRunning) || (mode === "link" && !linkDone) || (mode === "challenge" && chStarted && !cDone);
  const chTab = !!challenge && !chToday && !!chPuzzle;
  const modalOpen = showAuth || showAchievements;

  return (
    <div className="bgw-page min-h-screen bg-ink text-paper flex flex-col items-center px-4 py-6 gap-5">
      <GameTopBar
        className="-mx-4 -mt-6 w-[calc(100%+2rem)]"
        title="Wordezy Ladder"
        logo={<WordmarkTiles />}
        note={leaderboardJump.note}
        left={[
          { label: "Awards", icon: <Award />, value: `${save.unlockedAchievements.length}/${ACHIEVEMENTS.length}`, onClick: () => setShowAchievements(true), hideOnPhone: true },
          // Below 375px wide the label doesn't fit beside the timer, streak and ranks: icon only there, and
          // on the narrowest phones (under 340px) not even the icon fits, so the end card carries the offer.
          ...(noPass && window.innerWidth >= 340 ? [{ label: "Unlimited", icon: <InfinityIcon />, href: passLink("top-bar"), iconOnlyOnPhone: window.innerWidth < 375 }] : []),
        ]}
        right={[
          ...(showTimer ? [{ label: "Time", icon: <TimerIcon />, value: formatTime(timerValue) }] : []),
          { label: "Streak", icon: <Flame />, value: save.streak > 0 ? save.streak : undefined, active: save.streak > 0 },
          { label: "Leaderboard", icon: <LeaderboardIcon />, onClick: leaderboardJump.jump },
        ]}
      />

      {showConfetti && <Confetti durationMs={1800} />}
      {newlyUnlocked && newlyUnlocked.length > 0 && (
        <AchievementToastStack achievements={newlyUnlocked} onDone={() => setNewlyUnlocked(null)} />
      )}
      {showAchievements && <AchievementsModal save={save} onClose={() => setShowAchievements(false)} />}
      {showAuth && <AuthModal currentDisplayName={displayName} onResolved={handleAuthResolved} />}

      {(linkPz || chTab) && (
        <div className="flex flex-wrap justify-center items-center gap-1 p-1 bg-surface border border-rule rounded-lg">
          {chTab && challenge && (
            <button
              type="button"
              onClick={() => setMode("challenge")}
              className={`px-3 py-1.5 rounded-md text-sm font-medium font-mono transition-colors ${
                mode === "challenge" ? "bg-correct text-white" : "text-muted hover:text-white"
              }`}
            >
              ⚔ {challenge.start.toUpperCase()} → {challenge.target.toUpperCase()}
            </button>
          )}
          {linkPz && (
            <button
              type="button"
              onClick={() => setMode("link")}
              className={`px-3 py-1.5 rounded-md text-sm font-medium font-mono transition-colors ${
                mode === "link" ? "bg-correct text-white" : "text-muted hover:text-white"
              }`}
            >
              {linkPz.start.toUpperCase()} → {linkPz.target.toUpperCase()}
            </button>
          )}
          <button
            type="button"
            onClick={() => setMode("daily")}
            className={`px-4 py-1.5 rounded-md text-sm font-medium transition-colors ${
              mode === "daily" ? "bg-correct text-white" : "text-muted hover:text-white"
            }`}
          >
            Daily
          </button>
        </div>
      )}

      <main className="w-full max-w-xl flex flex-col items-center gap-6">
        {offline && (
          <div role="status" className="w-full flex items-center gap-2 px-3 py-2 rounded-md border border-rule bg-surface text-xs text-muted">
            <WifiOff className="w-4 h-4 shrink-0 text-present" aria-hidden="true" />
            <span className="flex-1">Playing offline. Your game saves on this device; the leaderboard comes back when you reconnect.</span>
            <button type="button" onClick={() => bootAuth(true)} className="shrink-0 font-medium text-paper underline underline-offset-2">
              Retry
            </button>
          </div>
        )}
        {!midPlay && updates.length > 0 && <ChallengeUpdatesCard updates={updates} onDone={() => setUpdates([])} />}
        {chState === "missing" && mode !== "challenge" && (
          <p role="status" className="w-full px-3 py-2 rounded-md border border-rule bg-surface text-xs text-muted">
            That challenge link doesn't work. Here's today's ladder instead.
          </p>
        )}

        {mode === "challenge" && chState === "loading" && <p className="text-sm text-muted py-10">Loading the challenge…</p>}
        {mode === "challenge" && chState === "offline" && (
          <section className="w-full bg-surface border border-rule rounded-xl p-6 text-center space-y-3">
            <p className="text-sm text-muted">Couldn't load your friend's challenge. Check your connection.</p>
            <div className="flex justify-center gap-3">
              <button type="button" onClick={() => bootAuth(true)} className="px-4 py-2 rounded-lg bg-correct text-white text-sm font-medium">
                Try again
              </button>
              <button type="button" onClick={goDaily} className="px-4 py-2 rounded-lg border border-rule text-sm font-medium">
                Play today's ladder
              </button>
            </div>
          </section>
        )}
        {mode === "challenge" && challenge && chPuzzle && (
          challenge.mine || cMine || cDone ? (
            <>
              <ChallengeResultCard
                challenge={challenge}
                mine={cMine}
                saveFailed={cSaveFailed}
                onRetrySave={() => cMine && submitMine(cMine)}
                onChallengeBack={challengeBack}
                onDaily={goDaily}
              />
              <section className="w-full text-center space-y-1">
                <p className="text-xs font-mono text-muted uppercase tracking-wide">A shortest route</p>
                <RouteLine route={chPuzzle.route} />
              </section>
              {!challenge.mine && <MoreLadders key={`more-ch-${challenge.code}`} onPlay={playExtra} suggest={cGaveUp || cHints >= 2 ? "easy" : "medium"} />}
            </>
          ) : !chStarted ? (
            <ChallengeIntro challenge={challenge} today={false} memberName={memberName} name={chName} onName={setChName} onStart={startChallenge} />
          ) : (
            <>
              <p className="w-full text-center text-sm text-muted -mb-2">
                Beat {challenge.name}: <span className="text-paper font-mono">{challenge.moves} moves</span> in {formatTime(challenge.timeMs)}. Climb from{" "}
                <span className="text-paper font-mono">{chPuzzle.start.toUpperCase()}</span> to{" "}
                <span className="text-paper font-mono">{chPuzzle.target.toUpperCase()}</span>. Hints cost a move.
              </p>
              <LadderBoard
                key={`ch-${challenge.code}`}
                puzzle={chPuzzle}
                words={cWords}
                hintAt={cHintAt}
                hints={cHints}
                active={!modalOpen}
                onAdd={(w, viaHint) => addChallengeWord(w, viaHint)}
                onUndo={undoChallenge}
                hintCostsMove={true}
                onShowRoute={giveUpChallenge}
              />
            </>
          )
        )}

        {mode === "link" && linkPz && !linkDone && (
          <>
            <p className="w-full text-center text-sm text-muted -mb-2">
              {extra
                ? `Extra ladder · ${extra.level[0].toUpperCase()}${extra.level.slice(1)}${extra.theme ? ` · ${extra.theme}` : ""}: climb`
                : linkIsFresh && replyTo
                ? `Your ladder for ${replyTo.name}: finish it, then send it back. Climb`
                : "The ladder you tapped: climb"}{" "}
              from{" "}
              <span className="text-paper font-mono">{linkPz.start.toUpperCase()}</span> to{" "}
              <span className="text-paper font-mono">{linkPz.target.toUpperCase()}</span> in {linkPz.par} moves.{" "}
              {linkIsFresh && replyTo ? "Hints cost a move." : "Hints are free."}
            </p>
            <LadderBoard
              key={linkPz.id}
              puzzle={linkPz}
              words={lWords}
              hintAt={lHintAt}
              hints={lHints}
              active={!modalOpen}
              onAdd={(w, viaHint) => addLinkWord(w, viaHint)}
              onUndo={undoLink}
              hintCostsMove={linkIsFresh && !!replyTo}
              onShowRoute={() => setLGaveUp(true)}
            />
          </>
        )}

        {mode === "link" && linkPz && linkDone && (
          <section className="w-full bg-surface border border-rule rounded-xl p-6 text-center space-y-4 animate-rise-in">
            {lFinishedMs !== null ? (
              <>
                <p className="text-xs font-mono text-muted uppercase tracking-wide">
                  {linkPz.start.toUpperCase()} → {linkPz.target.toUpperCase()} · climbed in {formatTime(lFinishedMs)}
                </p>
                <p className="font-mono text-3xl text-correct">
                  {lWords.length} moves <span className="text-base text-muted">· par {linkPz.par}</span>
                </p>
                {lHints > 0 && (
                  <p className="text-xs text-muted">
                    with {lHints} hint{lHints === 1 ? "" : "s"}
                  </p>
                )}
                <ChallengeButton
                  key={`chb-${linkPz.id}`}
                  kind={extra ? "extra" : linkIsFresh ? "fresh" : "pin"}
                  start={linkPz.start}
                  target={linkPz.target}
                  par={linkPz.par}
                  moves={lWords.length + lHints}
                  hints={lHints}
                  timeMs={lFinishedMs}
                  memberName={memberName}
                  extraId={extra?.id ?? null}
                  replyTo={linkIsFresh ? replyTo?.code ?? null : null}
                  replyName={linkIsFresh ? replyTo?.name ?? null : null}
                  primary={linkIsFresh && !!replyTo}
                  note={lHints > 0 ? `In challenges a hint counts as a move, so your score to beat is ${lWords.length + lHints}.` : undefined}
                />
                <p className="text-xs font-mono text-muted uppercase tracking-wide pt-2">A shortest route</p>
              </>
            ) : (
              <p className="text-xs font-mono text-muted uppercase tracking-wide">A shortest route</p>
            )}
            <RouteLine route={linkPz.route} />
            <button
              type="button"
              onClick={goDaily}
              className="inline-flex items-center justify-center gap-2 w-full max-w-xs py-3 rounded-lg bg-correct hover:bg-correct-dim text-white font-medium transition-colors"
            >
              <Play className="w-4 h-4" />
              Now try today's ladder
            </button>
            <p className="text-xs text-muted">A new ladder every day, free. Same rules: one letter at a time.</p>
            {/* bgameworld.com/account.js puts its join form here for guests: the daily puzzle email (email, then a code); members see nothing */}
            <div
              className="w-full text-left"
              data-bgw-join=""
              data-place="ladder_link"
              data-offer="daily"
            />
            {/* Most of these players came from a Pin: one tap to follow, so they see tomorrow's puzzles too */}
            <a
              href="https://bgameworld.com/go/pinterest"
              target="_blank"
              rel="noopener"
              className="inline-flex items-center justify-center gap-2 w-full max-w-xs py-2.5 rounded-lg border border-rule text-sm font-medium hover:bg-surface transition-colors"
            >
              <UserPlus className="w-4 h-4" />
              Follow BGameWorld on Pinterest
            </a>
            <p className="text-xs text-muted -mt-2">New puzzle Pins every day.</p>
          </section>
        )}

        {mode === "link" && linkPz && linkDone && <MoreLadders key={`more-${linkPz.id}`} onPlay={playExtra} suggest={suggestLevel} />}

        {mode === "daily" && !progress && chToday && challenge && (
          <ChallengeIntro challenge={challenge} today={true} memberName={memberName} name={chName} onName={setChName} onStart={() => { if (!hasProfile && chName.trim()) saveNickname(chName); startDaily(); }} />
        )}
        {mode === "daily" && progress && !dailyDone && chToday && challenge && (
          <p className="w-full text-center text-sm text-muted -mb-2">
            Beat {challenge.name}: <span className="text-paper font-mono">{challenge.moves} moves</span> in {formatTime(challenge.timeMs)}.
          </p>
        )}
        {mode === "daily" && !progress && !chToday && (
          <section className="w-full bg-surface border border-rule rounded-xl p-6 text-center space-y-5 animate-rise-in">
            <div className="space-y-1.5">
              <p className="text-xs font-mono text-muted uppercase tracking-wide">
                {new Date(today + "T00:00:00Z").toLocaleDateString("en-GB", {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  timeZone: "UTC",
                })}
              </p>
              <h2 className="font-display font-semibold text-2xl">Today's ladder</h2>
              <p className="text-sm text-muted">
                Climb from one 4-letter word to another, changing one letter at a time. Par today is{" "}
                <span className="text-paper font-mono">{daily.par} moves</span>.
              </p>
            </div>
            <ul className="text-sm text-paper/80 space-y-2 text-left max-w-xs mx-auto">
              <li className="flex items-start gap-2.5">
                <Footprints className="w-4 h-4 mt-0.5 text-correct shrink-0" />
                Every step must be a real word, one letter different from the last.
              </li>
              <li className="flex items-start gap-2.5">
                <Keyboard className="w-4 h-4 mt-0.5 text-correct shrink-0" />
                Tap the letter you want to change, then its new letter. Or type the whole word and press Enter.
              </li>
              <li className="flex items-start gap-2.5">
                <Lightbulb className="w-4 h-4 mt-0.5 text-present shrink-0" />
                Stuck? A hint first shows which letter to change. Showing the new letter too costs an extra move.
              </li>
            </ul>
            <button
              type="button"
              onClick={startDaily}
              className="inline-flex items-center justify-center gap-2 w-full max-w-xs py-3 rounded-lg bg-correct hover:bg-correct-dim text-white font-medium transition-colors"
            >
              <Play className="w-4 h-4" />
              Play — the clock starts now
            </button>
            {save.bestDailyTimeMs !== null && (
              <p className="text-xs font-mono text-muted">Your best time: {formatTime(save.bestDailyTimeMs)}</p>
            )}
          </section>
        )}

        {mode === "daily" && progress && !dailyDone && (
          <LadderBoard
            puzzle={daily}
            words={progress.words}
            hintAt={progress.hintAt}
            hints={progress.hints}
            active={!modalOpen}
            onAdd={(w, viaHint) => addDailyWord(w, viaHint)}
            onUndo={undoDaily}
            hintCostsMove={true}
          />
        )}

        {mode === "daily" && progress && dailyDone && (
          <>
            {chToday && challenge && (
              <ChallengeResultCard
                challenge={challenge}
                mine={cMine}
                saveFailed={cSaveFailed}
                onRetrySave={() => cMine && submitMine(cMine)}
                onChallengeBack={challengeBack}
              />
            )}
            <DailyResult
              puzzle={daily}
              progress={progress}
              streak={save.streak}
              shareState={shareState}
              onShare={handleShare}
              scoreStatus={scoreStatus}
              hasProfile={hasProfile}
              onJoin={() => setShowAuth(true)}
              challengeSlot={
                <ChallengeButton
                  kind="daily"
                  day={today}
                  start={daily.start}
                  target={daily.target}
                  par={daily.par}
                  moves={progress.words.length + progress.hints}
                  hints={progress.hints}
                  timeMs={progress.finishedMs ?? 0}
                  memberName={memberName}
                />
              }
            />
            <MoreLadders key="more-daily" onPlay={playExtra} suggest={(progress?.hints ?? 0) >= 2 ? "easy" : "medium"} />
            <Leaderboard date={today} par={daily.par} currentPlayerId={userId} refreshKey={leaderboardKey} />
          </>
        )}


      </main>

      <footer className="w-full max-w-xl mt-auto pt-6 border-t border-rule/60 text-center space-y-2">
        {/* bgameworld.com/account.js draws a "more games" showcase here; these links are the fallback */}
        <div data-bgw-more-games data-game="ladder">
          <p className="text-xs text-muted">More free games on bgameworld</p>
          <nav className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm">
            {OTHER_GAMES.map((g) => (
              <a key={g.url} href={g.url} className="text-paper/80 hover:text-correct transition-colors">
                {g.name}
              </a>
            ))}
            <a href="https://bgameworld.com/" className="text-muted hover:text-paper transition-colors">
              All games
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
};

const DailyResult: React.FC<{
  puzzle: Puzzle;
  progress: DailyProgress;
  streak: number;
  shareState: "idle" | "shared" | "copied" | "failed";
  onShare: () => void;
  scoreStatus: "idle" | "saving" | "saved" | "failed";
  hasProfile: boolean;
  onJoin: () => void;
  challengeSlot?: React.ReactNode;
}> = ({ puzzle, progress, streak, shareState, onShare, scoreStatus, hasProfile, onJoin, challengeSlot }) => {
  const [countdown, setCountdown] = useState(() => msUntilNextPuzzle());
  useEffect(() => {
    const id = setInterval(() => setCountdown(msUntilNextPuzzle()), 1000);
    return () => clearInterval(id);
  }, []);
  const moves = progress.words.length + progress.hints;
  const verdict =
    moves < puzzle.par
      ? "Under par — brilliant"
      : moves === puzzle.par && progress.hints === 0
      ? "Right on par — a perfect climb"
      : moves === puzzle.par
      ? "On par, with a little help"
      : `${moves - puzzle.par} over par`;

  return (
    <section className="w-full bg-surface border border-rule rounded-xl p-6 space-y-5 animate-rise-in">
      <div className="text-center space-y-1">
        <p className="text-xs font-mono text-muted uppercase tracking-wide">
          {puzzle.start.toUpperCase()} → {puzzle.target.toUpperCase()}
        </p>
        <p className="font-mono text-4xl text-correct">
          {moves} <span className="text-lg">moves</span>
        </p>
        <p className="text-xs text-muted">
          {verdict} · {formatTime(progress.finishedMs ?? 0)}
          {progress.hints > 0 ? ` · ${progress.hints} hint${progress.hints === 1 ? "" : "s"}` : ""}
          {streak > 1 ? ` · ${streak}-day streak` : ""}
        </p>
      </div>

      <div className="space-y-1.5">
        <p className="text-[11px] font-mono text-muted uppercase tracking-wide flex items-center gap-1.5">
          <Route className="w-3.5 h-3.5" />
          Your climb
        </p>
        <RouteLine route={[puzzle.start, ...progress.words]} />
        {moves > puzzle.par && (
          <>
            <p className="text-[11px] font-mono text-muted uppercase tracking-wide pt-2">A {puzzle.par}-move route</p>
            <RouteLine route={puzzle.route} />
          </>
        )}
      </div>

      <button
        type="button"
        onClick={onShare}
        className="inline-flex items-center justify-center gap-2 w-full py-2.5 rounded-lg bg-correct hover:bg-correct-dim text-white font-medium text-sm transition-colors"
      >
        {shareState === "copied" ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
        {shareState === "copied" ? "Copied — paste it anywhere" : shareState === "failed" ? "Couldn't copy — try again" : "Share result"}
      </button>
      {challengeSlot}

      <div className="text-center space-y-1.5">
        <p className="text-xs font-mono text-muted">Next ladder in {formatCountdown(countdown)}</p>
        {!hasProfile ? (
          <button type="button" onClick={onJoin} className="text-xs text-correct hover:underline">
            Create a free account to put today's climb on the leaderboard
          </button>
        ) : scoreStatus === "failed" ? (
          <p className="text-xs text-muted">Saved on this device — the leaderboard couldn't be reached.</p>
        ) : null}
      </div>
    </section>
  );
};
