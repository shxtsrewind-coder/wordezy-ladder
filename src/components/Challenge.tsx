import React, { useState } from "react";
import { Swords, Send, Check, Crown, Play, Share2, X } from "lucide-react";
import {
  createChallenge,
  sendChallenge,
  inviteText,
  passOnText,
  compare,
  savedNickname,
  saveNickname,
  challengeLink,
  markUpdatesSeen,
  type Challenge,
  type ChallengeKind,
  type ChallengeResult,
  type ChallengeUpdate,
} from "../lib/challenge.ts";
import { formatTime } from "../hooks/useTimer.ts";

const up = (w: string) => w.toUpperCase();
const movesText = (m: number | null) => (m === null ? "—" : `${m} move${m === 1 ? "" : "s"}`);

/** The nickname box guests fill in once (members use their leaderboard name). */
export const NicknameField: React.FC<{ value: string; onChange: (v: string) => void; label?: string; bad?: boolean }> = ({
  value,
  onChange,
  label = "Your name for the ranking",
  bad,
}) => (
  <label className="block text-left w-full max-w-xs mx-auto">
    <span className="text-[11px] font-mono text-muted uppercase tracking-wide">{label}</span>
    <input
      type="text"
      value={value}
      maxLength={16}
      autoComplete="nickname"
      onChange={(e) => onChange(e.target.value)}
      placeholder="e.g. Sam"
      className={`mt-1 w-full rounded-lg border bg-ink px-3 py-2.5 text-paper text-base outline-none focus:border-correct ${bad ? "border-present" : "border-rule"}`}
    />
    {bad && <span className="text-xs text-present">Please pick another name.</span>}
  </label>
);

/** "Challenge a friend" after a finished ladder: makes the link, then opens the share sheet (or copies it). */
export const ChallengeButton: React.FC<{
  kind: ChallengeKind;
  day?: string | null;
  start: string;
  target: string;
  par: number;
  moves: number;
  hints: number;
  timeMs: number;
  memberName: string | null;
  replyTo?: string | null;
  replyName?: string | null;
  extraId?: string | null;
  primary?: boolean;
  /** A line under the button, e.g. how hints count. */
  note?: string;
}> = (p) => {
  const [name, setName] = useState(() => p.memberName ?? savedNickname());
  const [step, setStep] = useState<"idle" | "naming" | "making" | "ready" | "sent" | "copied">("idle");
  const [code, setCode] = useState<string | null>(null);
  const [problem, setProblem] = useState<"" | "name" | "limit" | "failed" | "share">("");
  const text = inviteText(p.start, p.target, p.moves, p.timeMs);

  const share = async (c: string) => {
    const r = await sendChallenge(text, c);
    if (r === "failed") {
      // Some phones only open the share sheet straight from a tap: offer a second tap, and the link itself.
      setStep("ready");
      setProblem("share");
    } else setStep(r === "copied" ? "copied" : "sent");
  };

  const go = async () => {
    if (code) return share(code);
    const n = (p.memberName ?? name).trim();
    if (!n) {
      setStep("naming");
      return;
    }
    setStep("making");
    setProblem("");
    const r = await createChallenge({
      kind: p.kind,
      day: p.day,
      start: p.start,
      target: p.target,
      par: p.par,
      moves: p.moves,
      hints: p.hints,
      timeMs: p.timeMs,
      name: n,
      replyTo: p.replyTo,
      extraId: p.extraId,
    });
    if ("error" in r) {
      setProblem(r.error);
      setStep(r.error === "name" ? "naming" : "idle");
      return;
    }
    if (!p.memberName) saveNickname(n);
    setCode(r.code);
    await share(r.code);
  };

  const label =
    step === "making"
      ? "Making your link…"
      : step === "sent"
      ? "Sent! Send to another friend"
      : step === "copied"
      ? "Link copied: paste it to a friend"
      : step === "ready"
      ? "Tap to send"
      : p.replyName
      ? `Send it to ${p.replyName}`
      : "Challenge a friend";

  return (
    <div className="w-full space-y-2" aria-live="polite">
      {step === "naming" && <NicknameField value={name} onChange={setName} label="Your name, so friends know who's challenging" bad={problem === "name"} />}
      <button
        type="button"
        onClick={go}
        disabled={step === "making"}
        className={`inline-flex items-center justify-center gap-2 w-full py-2.5 rounded-lg font-medium text-sm transition-colors disabled:opacity-60 ${
          p.primary ? "bg-correct hover:bg-correct-dim text-white" : "border border-correct text-correct hover:bg-correct-soft"
        }`}
      >
        {step === "sent" || step === "copied" ? <Check className="w-4 h-4" /> : step === "ready" ? <Send className="w-4 h-4" /> : <Swords className="w-4 h-4" />}
        {label}
      </button>
      {p.note && step === "idle" && <p className="text-xs text-muted text-center">{p.note}</p>}
      {problem === "limit" && <p className="text-xs text-present text-center">That's a lot of challenges today. Try again tomorrow.</p>}
      {problem === "failed" && <p className="text-xs text-present text-center">Couldn't make the link. Check your connection and try again.</p>}
      {problem === "share" && code && (
        <p className="text-xs text-muted text-center break-all select-all">{challengeLink(code)}</p>
      )}
    </div>
  );
};

/** What a friend sees before playing someone's challenge. */
export const ChallengeIntro: React.FC<{
  challenge: Challenge;
  today: boolean;
  memberName: string | null;
  name: string;
  onName: (v: string) => void;
  onStart: () => void;
}> = ({ challenge: c, today, memberName, name, onName, onStart }) => (
  <section className="w-full bg-surface border border-rule rounded-xl p-6 text-center space-y-4 animate-rise-in" aria-label="Challenge">
    <div className="space-y-1.5">
      <p className="text-xs font-mono text-present uppercase tracking-wide flex items-center justify-center gap-1.5">
        <Swords className="w-3.5 h-3.5" /> {today ? "Today's ladder challenge" : "Ladder challenge"}
      </p>
      <h2 className="font-display font-semibold text-2xl">{c.name} challenged you</h2>
      <p className="font-mono text-lg text-paper">
        {up(c.start)} <span className="text-faint">→</span> {up(c.target)}
      </p>
      <p className="text-sm text-muted">
        {c.name} did it in <span className="text-paper font-mono">{movesText(c.moves)}</span> ({formatTime(c.timeMs)}). Par is {c.par}.
        {c.players === 2 ? " One other player has taken it." : c.players > 2 ? ` ${c.players - 1} other players have taken it.` : ""}
      </p>
    </div>
    <p className="text-xs text-muted">Fewer moves wins, then the faster time. Hints cost a move. You get one go.</p>
    {!memberName && <NicknameField value={name} onChange={onName} />}
    <button
      type="button"
      onClick={onStart}
      className="inline-flex items-center justify-center gap-2 w-full max-w-xs py-3 rounded-lg bg-correct hover:bg-correct-dim text-white font-medium transition-colors"
    >
      <Play className="w-4 h-4" />
      Start: the clock starts now
    </button>
  </section>
);

const Ranking: React.FC<{ c: Challenge }> = ({ c }) => (
  <ol className="w-full text-left text-sm divide-y divide-rule border border-rule rounded-lg overflow-hidden" aria-label="Ranking">
    {c.ranking.map((r, i) => (
      <li key={i} className={`flex items-center gap-3 px-3 py-2 ${r.me ? "bg-correct-soft" : "bg-ink"}`}>
        <span className="w-5 text-center font-mono text-muted">{r.place === 1 ? <Crown className="w-4 h-4 text-present inline" /> : r.place ?? "–"}</span>
        <span className="flex-1 truncate">
          {r.name}
          {r.me ? <span className="text-muted"> (you)</span> : r.creator ? <span className="text-muted"> (sent it)</span> : null}
        </span>
        <span className="font-mono text-paper/90">{r.gaveUp ? "gave up" : movesText(r.moves)}</span>
        <span className="w-12 text-right font-mono text-muted">{r.gaveUp || r.timeMs === null ? "" : formatTime(r.timeMs)}</span>
      </li>
    ))}
  </ol>
);

/** After a friend plays (or comes back to) a challenge, and what the sender sees on their own link. */
export const ChallengeResultCard: React.FC<{
  challenge: Challenge;
  mine: ChallengeResult | null;
  saveFailed?: boolean;
  onRetrySave?: () => void;
  onChallengeBack?: () => void;
  onDaily?: () => void;
}> = ({ challenge: c, mine, saveFailed, onRetrySave, onChallengeBack, onDaily }) => {
  const [passed, setPassed] = useState<"" | "sent" | "copied" | "failed">("");
  const sender = { moves: c.moves, timeMs: c.timeMs, gaveUp: false };
  const verdict = (() => {
    if (c.mine || !mine) return null;
    if (mine.gaveUp) return `${c.name} wins this one. Try another ladder?`;
    const k = compare(mine, sender);
    if (k === 0) return `A dead heat with ${c.name}!`;
    const byMoves = mine.moves !== c.moves;
    const gap = byMoves ? Math.abs((mine.moves ?? 0) - c.moves) : 0;
    const how = byMoves ? `by ${gap} move${gap === 1 ? "" : "s"}` : "on time";
    return k < 0 ? `You beat ${c.name} ${how}!` : `${c.name} wins ${how}.`;
  })();
  const pass = async () => {
    const r = await sendChallenge(c.mine ? inviteText(c.start, c.target, c.moves, c.timeMs) : passOnText(c, mine), c.code);
    setPassed(r === "shared" ? "sent" : r);
    setTimeout(() => setPassed(""), 2500);
  };

  return (
    <section className="w-full bg-surface border border-rule rounded-xl p-6 text-center space-y-4 animate-rise-in" aria-label="Challenge result">
      <div className="space-y-1">
        <p className="text-xs font-mono text-present uppercase tracking-wide flex items-center justify-center gap-1.5">
          <Swords className="w-3.5 h-3.5" /> {c.mine ? "Your challenge" : `${c.name}'s challenge`} · {up(c.start)} → {up(c.target)}
        </p>
        {c.mine ? (
          <h2 className="font-display font-semibold text-2xl">
            {c.players > 1 ? `${c.players - 1} friend${c.players === 2 ? " has" : "s have"} taken it` : "Nobody has taken it yet"}
          </h2>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 pt-2">
              <div className={`rounded-lg border p-3 ${verdict?.startsWith("You beat") ? "border-correct bg-correct-soft" : "border-rule bg-ink"}`}>
                <p className="text-[11px] font-mono text-muted uppercase">You</p>
                <p className="font-mono text-xl text-paper">{mine?.gaveUp ? "gave up" : movesText(mine?.moves ?? null)}</p>
                <p className="text-xs font-mono text-muted">{mine && !mine.gaveUp && mine.timeMs !== null ? formatTime(mine.timeMs) : ""}</p>
              </div>
              <div className="rounded-lg border border-rule bg-ink p-3">
                <p className="text-[11px] font-mono text-muted uppercase truncate">{c.name}</p>
                <p className="font-mono text-xl text-paper">{movesText(c.moves)}</p>
                <p className="text-xs font-mono text-muted">{formatTime(c.timeMs)}</p>
              </div>
            </div>
            {verdict && <h2 className="font-display font-semibold text-xl pt-1">{verdict}</h2>}
          </>
        )}
      </div>

      {saveFailed && (
        <p className="text-xs text-present">
          Couldn't save your score to the ranking.{" "}
          <button type="button" onClick={onRetrySave} className="underline underline-offset-2 text-paper">
            Try again
          </button>
        </p>
      )}

      {c.ranking.length > 1 && <Ranking c={c} />}

      <div className="space-y-2">
        {onChallengeBack && !c.mine && (
          <button
            type="button"
            onClick={onChallengeBack}
            className="inline-flex items-center justify-center gap-2 w-full py-2.5 rounded-lg bg-correct hover:bg-correct-dim text-white font-medium text-sm transition-colors"
          >
            <Swords className="w-4 h-4" />
            Challenge {c.name} back
          </button>
        )}
        <button
          type="button"
          onClick={pass}
          className="inline-flex items-center justify-center gap-2 w-full py-2.5 rounded-lg border border-correct text-correct hover:bg-correct-soft font-medium text-sm transition-colors"
        >
          {passed === "sent" || passed === "copied" ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
          {passed === "copied" ? "Link copied" : passed === "sent" ? "Sent!" : passed === "failed" ? "Couldn't share, try again" : c.mine ? "Send it to more friends" : "Pass it on to a friend"}
        </button>
        {onDaily && (
          <button
            type="button"
            onClick={onDaily}
            className="inline-flex items-center justify-center gap-2 w-full py-2.5 rounded-lg border border-rule text-sm font-medium hover:bg-ink transition-colors"
          >
            <Play className="w-4 h-4" />
            Play today's ladder
          </button>
        )}
      </div>
    </section>
  );
};

/** For the sender: friends who took their challenges since they last looked. Sits in the page, never over it. */
export const ChallengeUpdatesCard: React.FC<{ updates: ChallengeUpdate[]; onDone: () => void }> = ({ updates, onDone }) => {
  const [open, setOpen] = useState(false);
  if (updates.length === 0) return null;
  const line = (u: ChallengeUpdate) => {
    const k = compare({ moves: u.myMoves, timeMs: u.myTimeMs, hints: 0, gaveUp: false }, { moves: u.moves, timeMs: u.timeMs, gaveUp: u.gaveUp });
    const score = u.gaveUp ? "gave up" : movesText(u.moves);
    const end = k < 0 ? "You win!" : k > 0 ? `${u.name} wins.` : "A dead heat!";
    return (
      <>
        <b className="text-paper">{u.name}</b> took your {up(u.start)} → {up(u.target)} challenge: {score}. <b className="text-paper">{end}</b>
      </>
    );
  };
  const shown = open ? updates : updates.slice(0, 1);
  const close = () => {
    markUpdatesSeen(updates[0].at);
    onDone();
  };
  return (
    <section className="w-full rounded-xl border border-present/50 bg-surface px-4 py-3 text-sm text-muted space-y-1.5" aria-label="Your challenges">
      <div className="flex items-start gap-2">
        <Swords className="w-4 h-4 mt-0.5 shrink-0 text-present" aria-hidden="true" />
        <div className="flex-1 space-y-1.5">
          {shown.map((u, i) => (
            <p key={i}>{line(u)}</p>
          ))}
          {updates.length > 1 && (
            <button type="button" onClick={() => setOpen(!open)} className="text-xs underline underline-offset-2 text-paper">
              {open ? "Show less" : `See all ${updates.length}`}
            </button>
          )}
        </div>
        <button type="button" onClick={close} aria-label="Got it" className="shrink-0 p-1 -m-1 text-muted hover:text-paper">
          <X className="w-4 h-4" />
        </button>
      </div>
    </section>
  );
};
