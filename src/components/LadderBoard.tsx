import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Delete, CornerDownLeft, Undo2, Lightbulb, Route, CircleDot, Flag } from "lucide-react";
import { checkStep, STEP_ERROR_TEXT, nextBestWord, web, type Puzzle } from "../lib/ladder.ts";

const KEY_ROWS = [
  ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"],
  ["A", "S", "D", "F", "G", "H", "J", "K", "L"],
  ["ENTER", "Z", "X", "C", "V", "B", "N", "M", "BACKSPACE"],
];

interface Props {
  puzzle: Puzzle;
  /** Words entered after the start word. */
  words: string[];
  /** Positions in `words` filled in by a hint. */
  hintAt: number[];
  hints: number;
  /** Whether keyboard input is accepted (false behind modals, when finished). */
  active: boolean;
  /** `viaHint`: the hint showed the letter (or filled the word in) for this step. */
  onAdd: (word: string, viaHint?: boolean) => void;
  onUndo: () => void;
  /** Whether a shown letter costs an extra move (the daily ladder) or is free (a ladder from a link). */
  hintCostsMove: boolean;
  /** Ladders from a link only: reveal a shortest route and end this ladder. */
  onShowRoute?: () => void;
}

/** Tile size: five tiles plus the row labels fit a 320px phone; capped on desktop. */
const TILE = "min(11vw, 3.1rem)";
const FONT = "min(6vw, 1.45rem)";

const Tile: React.FC<{ letter: string; tone: string; className?: string }> = ({ letter, tone, className = "" }) => (
  <span
    className={`rounded-[6px] border-2 flex items-center justify-center font-display font-semibold uppercase ${tone} ${className}`}
    style={{ width: TILE, height: TILE, fontSize: FONT }}
  >
    {letter}
  </span>
);

/** One ladder rung: green where a letter already matches the target, and a
 *  gold edge on the letter that changed from the rung above. */
const Rung: React.FC<{ word: string; previous: string | null; target: string; hinted?: boolean; isTarget?: boolean }> = ({
  word,
  previous,
  target,
  hinted,
  isTarget,
}) => (
  <div className="flex items-center gap-[5px]">
    {word.split("").map((ch, i) => {
      const match = ch === target[i];
      const changed = previous !== null && previous[i] !== ch;
      const tone = isTarget
        ? "bg-correct border-correct text-ink"
        : match
        ? `bg-correct border-correct text-ink ${changed ? "ring-2 ring-present ring-offset-2 ring-offset-ink" : ""}`
        : changed
        ? "bg-surface-high border-present text-paper"
        : "bg-surface-high border-rule text-paper";
      return <Tile key={i} letter={ch} tone={tone} />;
    })}
    {hinted && <Lightbulb className="w-4 h-4 text-present ml-1 shrink-0" aria-label="Filled in by a hint" />}
  </div>
);

const ORDINAL = ["1st", "2nd", "3rd", "4th", "5th"];

/** Moves left from `word` to the target through everyday words, or null when there's no route.
 *  Works for a rarer word the player typed too: one more than its closest everyday neighbour. */
function movesToGo(word: string, toTarget: Map<string, number>, length: 4 | 5): number | null {
  const d = toTarget.get(word);
  if (d !== undefined) return d;
  let best: number | null = null;
  for (const nb of web(length).neighbours(word)) {
    const e = toTarget.get(nb);
    if (e !== undefined && (best === null || e + 1 < best)) best = e + 1;
  }
  return best;
}

/** The first position where two same-length words differ. */
function changedAt(a: string, b: string): number {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return i;
  return -1;
}

export const LadderBoard: React.FC<Props> = ({ puzzle, words, hintAt, hints, active, onAdd, onUndo, hintCostsMove, onShowRoute }) => {
  const n = puzzle.length;
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);
  /** The letter of the last word the player tapped to change (two-tap moves). */
  const [sel, setSel] = useState<number | null>(null);
  /** Hint for this step: 0 none, 1 which letter, 2 the new letter too. */
  const [hintStage, setHintStage] = useState(0);
  const inputRowRef = useRef<HTMLDivElement>(null);

  const last = words.length > 0 ? words[words.length - 1] : puzzle.start;
  const done = last === puzzle.target;
  const moves = words.length + hints;

  // How far each word is from the target, worked out once per ladder.
  const toTarget = useMemo(() => web(puzzle.length).distancesFrom(puzzle.target), [puzzle.length, puzzle.target]);
  const toGo = movesToGo(last, toTarget, puzzle.length);
  const prevWord = words.length > 1 ? words[words.length - 2] : words.length === 1 ? puzzle.start : null;
  const prevToGo = prevWord === null ? null : movesToGo(prevWord, toTarget, puzzle.length);
  /** The best next word from here, for hints. */
  const next = useMemo(
    () => (done ? null : nextBestWord(last, puzzle.target, puzzle.length, [puzzle.start, ...words])),
    [done, last, puzzle.target, puzzle.length, puzzle.start, words]
  );
  const hintPos = next ? changedAt(last, next) : -1;
  const hintLetter = next && hintPos >= 0 ? next[hintPos].toUpperCase() : null;

  // A new step starts fresh: no letter picked, no hint showing.
  useEffect(() => {
    setSel(null);
    setHintStage(0);
  }, [words.length]);

  // Keep the row being typed in view as the ladder grows on a phone.
  useEffect(() => {
    inputRowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [words.length]);

  const flashError = useCallback((msg: string) => {
    setError(msg);
    setShake(true);
    setTimeout(() => setShake(false), 420);
  }, []);

  /** Adds a word if it's a valid next step; true when it was added. */
  const tryWord = useCallback(
    (word: string) => {
      const problem = checkStep(word, last, [puzzle.start, ...words], n);
      if (problem) {
        flashError(STEP_ERROR_TEXT[problem]);
        return false;
      }
      setTyped("");
      setError(null);
      // A step made after the hint showed the letter counts as a hinted step.
      onAdd(word, hintStage >= 2);
      return true;
    },
    [last, puzzle.start, words, n, flashError, onAdd, hintStage]
  );

  const submit = useCallback(() => {
    if (done) return;
    tryWord(typed.toLowerCase());
  }, [done, typed, tryWord]);

  const press = useCallback(
    (key: string) => {
      if (!active || done) return;
      if (key === "ENTER") return submit();
      if (key === "BACKSPACE") {
        if (typed === "" && sel !== null) setSel(null);
        setTyped((t) => t.slice(0, -1));
        setError(null);
        return;
      }
      if (/^[A-Z]$/.test(key)) {
        // Two-tap move: a letter of the last word is picked, so this key replaces it.
        if (sel !== null && typed === "") {
          const letter = key.toLowerCase();
          if (last[sel] === letter) return;
          tryWord(last.slice(0, sel) + letter + last.slice(sel + 1));
          return;
        }
        setTyped((t) => (t.length < n ? t + key : t));
        setError(null);
      }
    },
    [active, done, submit, n, sel, typed, last, tryWord]
  );

  const pick = (i: number) => {
    if (!active || done) return;
    setTyped("");
    setError(null);
    setSel((s) => (s === i ? null : i));
  };

  const hint = () => {
    if (!next) return;
    setTyped("");
    setError(null);
    if (hintStage === 0) {
      setHintStage(1);
      setSel(hintPos);
    } else if (hintStage === 1) {
      setHintStage(2);
      setSel(hintPos);
    } else {
      onAdd(next, true);
    }
  };

  const hintButton =
    hintStage === 0 ? "Which letter?" : hintStage === 1 ? `Show letter${hintCostsMove ? " (+1)" : ""}` : "Fill it in";

  /** The line under the row being filled in: errors first, then the hint, then how far is left. */
  const status = (() => {
    if (error) return { text: error, tone: "text-danger" };
    if (!next && toGo === null) return { text: "No everyday route from here. Undo a step and try another way.", tone: "text-present" };
    if (hintStage === 1 && hintPos >= 0) return { text: `Change the ${ORDINAL[hintPos]} letter (${last[hintPos].toUpperCase()})`, tone: "text-present" };
    if (hintStage >= 2 && hintLetter) return { text: `Change ${last[hintPos].toUpperCase()} to ${hintLetter}`, tone: "text-present" };
    if (sel !== null && typed === "") return { text: `Now tap the new letter for ${last[sel].toUpperCase()}`, tone: "text-paper/80" };
    if (toGo === null) return { text: `Change one letter of ${last.toUpperCase()}`, tone: "text-faint" };
    const left = toGo === 1 ? "One more move!" : `${toGo} moves to go`;
    if (prevToGo === null) return { text: `Change one letter of ${last.toUpperCase()} · ${left}`, tone: "text-faint" };
    if (toGo < prevToGo) return { text: toGo === 1 ? left : `Nice, ${left}`, tone: "text-correct" };
    if (toGo === prevToGo) return { text: `Still ${toGo} to go. Try another letter`, tone: "text-present" };
    return { text: `That's ${toGo} to go now. Undo is free`, tone: "text-present" };
  })();

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.key === "Enter") {
        e.preventDefault();
        press("ENTER");
      } else if (e.key === "Backspace") {
        e.preventDefault();
        press("BACKSPACE");
      } else if (/^[a-zA-Z]$/.test(e.key)) {
        press(e.key.toUpperCase());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, press]);

  const handleUndo = () => {
    setTyped("");
    setError(null);
    setSel(null);
    onUndo();
  };

  return (
    <div className="w-full flex flex-col items-center gap-5 select-none">
      <div className="flex items-center gap-3 text-xs font-mono uppercase tracking-wide">
        <span className={moves > puzzle.par ? "text-present" : "text-paper/80"}>
          {moves} {moves === 1 ? "move" : "moves"}
        </span>
        <span className="text-faint">·</span>
        <span className="text-muted">par {puzzle.par}</span>
        {hints > 0 && (
          <>
            <span className="text-faint">·</span>
            <span className="text-present">
              {hints} hint{hints === 1 ? "" : "s"}
            </span>
          </>
        )}
      </div>

      <div className="flex flex-col items-center gap-[7px]" aria-label="Your ladder">
        <div className="flex items-center gap-1.5 sm:gap-2">
          <span className="w-8 sm:w-12 flex justify-end text-muted" title="Start word">
            <CircleDot className="w-4 h-4" aria-label="Start word" />
          </span>
          <Rung word={puzzle.start} previous={null} target={puzzle.target} />
          <span className="w-8 sm:w-12" />
        </div>

        {words.map((w, i) => (
          <div key={i} className="flex items-center gap-1.5 sm:gap-2 animate-rise-in">
            <span className="w-8 sm:w-12 text-right text-[10px] font-mono text-faint">{i + 1}</span>
            <Rung
              word={w}
              previous={i === 0 ? puzzle.start : words[i - 1]}
              target={puzzle.target}
              hinted={hintAt.includes(i)}
              isTarget={w === puzzle.target}
            />
            <span className="w-8 sm:w-12" />
          </div>
        ))}

        {!done && (
          <div ref={inputRowRef} className="flex flex-col items-center gap-1.5">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="w-8 sm:w-12 text-right text-[10px] font-mono text-faint">{words.length + 1}</span>
              {typed === "" ? (
                // Nothing typed: the last word's letters, ready to tap one and change it.
                <div className={`flex items-center gap-[5px] ${shake ? "animate-shake" : ""}`} role="group" aria-label={`Tap a letter of ${last.toUpperCase()} to change it`}>
                  {last.split("").map((ch, i) => {
                    const picked = sel === i;
                    const hinted = hintStage >= 1 && i === hintPos;
                    const tone = error && picked
                      ? "bg-danger-soft border-danger text-paper"
                      : picked
                      ? "bg-present-soft border-present text-present ring-2 ring-present/70 ring-offset-2 ring-offset-ink"
                      : hinted
                      ? "bg-ink border-present border-dashed text-paper/70"
                      : "bg-ink border-rule border-dashed text-paper/45";
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => pick(i)}
                        disabled={!active}
                        aria-pressed={picked}
                        aria-label={`Change the ${ORDINAL[i]} letter, ${ch.toUpperCase()}`}
                        title="Tap, then tap its new letter"
                        className="rounded-[6px] transition-transform active:scale-95"
                      >
                        <Tile letter={ch} tone={tone} />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className={`flex items-center gap-[5px] ${shake ? "animate-shake" : ""}`} aria-live="polite" aria-label={`Typing: ${typed}`}>
                  {Array.from({ length: n }, (_, i) => {
                    const ch = typed[i];
                    const tone = error
                      ? "bg-danger-soft border-danger text-paper"
                      : ch
                      ? "bg-ink border-muted/70 text-paper"
                      : i === typed.length && active
                      ? "bg-ink border-paper/60 border-dashed text-transparent"
                      : "bg-ink border-rule border-dashed text-transparent";
                    return <Tile key={i} letter={ch ?? "·"} tone={tone} />;
                  })}
                </div>
              )}
              <span className="w-8 sm:w-12" />
            </div>
            <p className={`min-h-4 text-xs text-center ${status.tone}`} aria-live="polite">
              {status.text}
            </p>
          </div>
        )}

        {!done && (
          <div className="flex items-center gap-1.5 sm:gap-2 opacity-90">
            <span className="w-8 sm:w-12 flex justify-end text-correct" title="Target word">
              <Flag className="w-4 h-4" aria-label="Target word" />
            </span>
            <div className="flex items-center gap-[5px]">
              {puzzle.target.split("").map((ch, i) => (
                <Tile key={i} letter={ch} tone="bg-correct-soft border-correct-dim text-correct" />
              ))}
            </div>
            <span className="w-8 sm:w-12" />
          </div>
        )}
      </div>

      {!done && (
        <>
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            <button
              type="button"
              onClick={handleUndo}
              disabled={words.length === 0}
              className="flex items-center gap-1.5 px-2.5 py-2 rounded-md border border-rule bg-surface text-sm text-paper/90 hover:border-muted/60 transition-colors disabled:opacity-40"
            >
              <Undo2 className="w-4 h-4" />
              Undo
            </button>
            <button
              type="button"
              onClick={hint}
              disabled={!next}
              className="flex items-center gap-1.5 px-2.5 py-2 rounded-md border border-present-dim/50 bg-present-soft text-sm text-present hover:border-present transition-colors disabled:opacity-40"
            >
              <Lightbulb className="w-4 h-4" />
              {hintButton}
            </button>
            {onShowRoute && (
              <button
                type="button"
                onClick={onShowRoute}
                className="flex items-center gap-1.5 px-2.5 py-2 rounded-md border border-rule bg-surface text-sm text-muted hover:text-paper transition-colors"
              >
                <Route className="w-4 h-4" />
                Show route
              </button>
            )}
          </div>

          <div className="w-full max-w-md flex flex-col gap-1.5" role="group" aria-label="Keyboard">
            {KEY_ROWS.map((row, r) => (
              <div key={r} className="flex justify-center gap-1.5">
                {row.map((key) => {
                  const wide = key === "ENTER" || key === "BACKSPACE";
                  const inTarget = puzzle.target.toUpperCase().includes(key);
                  const hintKey = hintStage >= 2 && key === hintLetter;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => press(key)}
                      disabled={!active}
                      aria-label={key === "BACKSPACE" ? "Delete letter" : key === "ENTER" ? "Enter word" : key}
                      className={`${wide ? "flex-[1.5] text-[10px]" : "flex-1 text-sm"} h-12 rounded-md font-semibold flex items-center justify-center transition-transform active:scale-90 disabled:opacity-60 ${
                        key === "ENTER"
                          ? "bg-correct text-white"
                          : hintKey
                          ? "bg-present text-ink ring-2 ring-present animate-pulse"
                          : inTarget
                          ? "bg-surface-high text-correct ring-1 ring-inset ring-correct-dim/60"
                          : "bg-surface-high text-paper hover:bg-rule"
                      }`}
                    >
                      {key === "BACKSPACE" ? <Delete className="w-4 h-4" /> : key === "ENTER" ? <CornerDownLeft className="w-4 h-4" /> : key}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
};
