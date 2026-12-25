import React, { useEffect, useState } from "react";
import { Infinity as InfinityIcon, Lock, Sparkles } from "lucide-react";
import { passStatus, nextLadder, passLink, laddersToday, type ExtraLadder, type Level, type PassStatus } from "../lib/pass.ts";

const LEVELS: { level: Level; label: string; moves: string }[] = [
  { level: "easy", label: "Easy", moves: "3–4 moves" },
  { level: "medium", label: "Medium", moves: "5 moves" },
  { level: "hard", label: "Hard", moves: "6–7 moves" },
];

/** After a ladder: play another from the library. Pass holders get as many as they like; everyone else gets
 *  a free extra each day, then an offer of the Wordezy Ladder Pass. Hidden if the library can't be reached. */
export const MoreLadders: React.FC<{ onPlay: (ladder: ExtraLadder) => void; suggest?: Level }> = ({ onPlay, suggest }) => {
  const [status, setStatus] = useState<PassStatus | null | undefined>(undefined);
  const [busy, setBusy] = useState<Level | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    passStatus().then((s) => live && setStatus(s));
    return () => {
      live = false;
    };
  }, []);

  if (!status) return null;
  const locked = !status.hasPass && (status.freeLeft ?? 0) <= 0;
  const today = laddersToday();

  const play = async (level: Level) => {
    setBusy(level);
    setProblem(null);
    const r = await nextLadder(level);
    setBusy(null);
    if ("error" in r) {
      if (r.error === "need_pass") setStatus({ ...status, freeLeft: 0 });
      else setProblem(r.error === "all_done" ? "You've played every ladder at this level. New ones arrive every fortnight." : "Couldn't load a ladder. Try again.");
      return;
    }
    onPlay(r);
  };

  return (
    <section className="w-full bg-surface border border-rule rounded-xl p-5 text-center space-y-3 animate-rise-in" aria-label="More ladders">
      <div className="space-y-1">
        <p className="text-xs font-mono uppercase tracking-wide text-present flex items-center justify-center gap-1.5">
          {status.hasPass ? <InfinityIcon className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
          {status.hasPass ? "Wordezy Ladder Pass" : locked ? "That was today's free extra" : "Free extra ladder today"}
        </p>
        <h2 className="font-display font-semibold text-xl">{locked ? "Want more ladders?" : "Play another ladder"}</h2>
        <p className="text-sm text-muted">
          {status.hasPass
            ? `${status.done} of ${status.total} done. Pick a level.`
            : locked
            ? `${today >= 3 ? `That's ${today} ladders today. ` : ""}Unlimited ladders at every level with the Wordezy Ladder Pass. $4.99 once, yours for good.`
            : "Pairs that belong together, like SHIP and BOAT. Pick a level."}
        </p>
      </div>
      {locked ? (
        <a
          href={passLink("locked-card")}
          className="inline-flex items-center justify-center gap-2 w-full max-w-xs py-3 rounded-lg bg-correct hover:bg-correct-dim text-white font-medium transition-colors"
        >
          <Lock className="w-4 h-4" />
          Get the Wordezy Ladder Pass
        </a>
      ) : (
        <div className="grid grid-cols-3 gap-2 max-w-sm mx-auto">
          {LEVELS.map(({ level, label, moves }) => (
            <button
              key={level}
              type="button"
              onClick={() => play(level)}
              disabled={busy !== null}
              className={`flex flex-col items-center gap-0.5 py-2.5 rounded-lg border text-sm font-medium transition-colors disabled:opacity-60 ${
                suggest === level ? "border-correct bg-correct-soft text-correct" : "border-rule bg-ink hover:border-muted/60"
              }`}
            >
              {busy === level ? "Loading…" : label}
              <span className="text-[10px] font-mono text-muted">{moves}</span>
            </button>
          ))}
        </div>
      )}
      {!status.hasPass && !locked && (
        <p className="text-xs text-muted">
          {today >= 3 ? `${today} ladders today! ` : "Can't get enough? "}
          <a href={passLink("end-card")} className="text-correct font-medium hover:underline">
            Get unlimited ladders with the Wordezy Ladder Pass
          </a>
          , $4.99 once.
        </p>
      )}
      {problem && <p className="text-xs text-present">{problem}</p>}
    </section>
  );
};
