// Challenge a friend, turn by turn: a ladder plus the sender's score under a short code (?c=K7P2Q).
// Friends play it once (hints cost a move, like the daily) and join that challenge's ranking.
// Backed by BGameWorld's database (ladder_challenge_* functions); nicknames and scores only.
import { supabase } from "./supabase.ts";
import { shareResult, GAME_URL } from "./share.ts";
import { formatTime } from "../hooks/useTimer.ts";

export type ChallengeKind = "daily" | "pin" | "extra" | "fresh";

export interface RankEntry {
  name: string;
  moves: number | null;
  hints: number;
  timeMs: number | null;
  gaveUp: boolean;
  creator: boolean;
  me: boolean;
  /** Shared places for equal scores; null for "gave up". */
  place: number | null;
}

export interface ChallengeResult {
  moves: number | null;
  hints: number;
  timeMs: number | null;
  gaveUp: boolean;
}

export interface Challenge {
  code: string;
  name: string;
  kind: ChallengeKind;
  day: string | null;
  start: string;
  target: string;
  par: number;
  moves: number;
  hints: number;
  timeMs: number;
  mine: boolean;
  myResult: ChallengeResult | null;
  players: number;
  ranking: RankEntry[];
}

type Raw = Record<string, unknown>;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function parse(d: Raw | null): Challenge | null {
  if (!d || typeof d !== "object" || !d.code) return null;
  const mr = d.my_result as Raw | null;
  return {
    code: String(d.code),
    name: String(d.name),
    kind: d.kind as ChallengeKind,
    day: (d.day as string) ?? null,
    start: String(d.start),
    target: String(d.target),
    par: Number(d.par),
    moves: Number(d.moves),
    hints: Number(d.hints ?? 0),
    timeMs: Number(d.time_ms),
    mine: !!d.mine,
    myResult: mr ? { moves: num(mr.moves), hints: Number(mr.hints ?? 0), timeMs: num(mr.time_ms), gaveUp: !!mr.gave_up } : null,
    players: Number(d.players ?? 1),
    ranking: ((d.ranking as Raw[]) ?? []).map((r) => ({
      name: String(r.name),
      moves: num(r.moves),
      hints: Number(r.hints ?? 0),
      timeMs: num(r.time_ms),
      gaveUp: !!r.gave_up,
      creator: !!r.creator,
      me: !!r.me,
      place: num(r.place),
    })),
  };
}

/** The challenge code from the address, if it looks like one. */
export function codeFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  const c = (new URLSearchParams(window.location.search).get("c") ?? "").trim().toUpperCase();
  return /^[A-Z0-9]{5}$/.test(c) ? c : null;
}

export function challengeLink(code: string): string {
  return `${GAME_URL}?c=${code}&utm_source=friend&utm_medium=challenge&utm_content=${code.toLowerCase()}`;
}

export async function getChallenge(code: string): Promise<Challenge | null | "offline"> {
  const { data, error } = await supabase.rpc("ladder_challenge_get", { p_code: code });
  if (error) return "offline";
  return parse(data as Raw | null);
}

export async function createChallenge(opts: {
  kind: ChallengeKind;
  day?: string | null;
  start: string;
  target: string;
  par: number;
  moves: number;
  hints: number;
  timeMs: number;
  name: string;
  replyTo?: string | null;
  extraId?: string | null;
}): Promise<{ code: string } | { error: "name" | "limit" | "failed" }> {
  const { data, error } = await supabase.rpc("ladder_challenge_create", {
    p_kind: opts.kind,
    p_day: opts.kind === "daily" ? opts.day ?? null : null,
    p_start: opts.start,
    p_target: opts.target,
    p_par: opts.par,
    p_moves: opts.moves,
    p_hints: opts.hints,
    p_time_ms: Math.max(1000, Math.round(opts.timeMs)),
    p_name: opts.name,
    p_reply_to: opts.replyTo ?? null,
    p_extra_id: opts.extraId ?? null,
  });
  if (error || !data) return { error: "failed" };
  const d = data as { code?: string; error?: string };
  if (d.code) return { code: d.code };
  return { error: d.error === "name" ? "name" : d.error === "limit" ? "limit" : "failed" };
}

export async function submitChallenge(code: string, r: ChallengeResult, name: string): Promise<Challenge | null> {
  const { data, error } = await supabase.rpc("ladder_challenge_submit", {
    p_code: code,
    p_moves: r.gaveUp ? null : r.moves,
    p_hints: r.hints,
    p_time_ms: r.gaveUp || r.timeMs === null ? null : Math.max(1000, Math.round(r.timeMs)),
    p_gave_up: r.gaveUp,
    p_name: name,
  });
  if (error || !data || (data as Raw).error) return null;
  return parse(data as Raw);
}

export interface ChallengeUpdate {
  code: string;
  start: string;
  target: string;
  myMoves: number;
  myTimeMs: number;
  name: string;
  moves: number | null;
  timeMs: number | null;
  gaveUp: boolean;
  at: string;
}

const SEEN_KEY = "wl-challenges-seen";

/** Results on the challenges this player sent that they haven't seen yet. */
export async function challengeUpdates(): Promise<ChallengeUpdate[]> {
  let since: string | null = null;
  try {
    since = localStorage.getItem(SEEN_KEY);
  } catch {
    /* storage blocked */
  }
  const { data, error } = await supabase.rpc("ladder_challenge_updates", { p_since: since });
  if (error || !Array.isArray(data)) return [];
  return (data as Raw[]).map((u) => ({
    code: String(u.code),
    start: String(u.start),
    target: String(u.target),
    myMoves: Number(u.my_moves),
    myTimeMs: Number(u.my_time_ms),
    name: String(u.name),
    moves: num(u.moves),
    timeMs: num(u.time_ms),
    gaveUp: !!u.gave_up,
    at: String(u.at),
  }));
}

export function markUpdatesSeen(at: string = new Date().toISOString()): void {
  try {
    localStorage.setItem(SEEN_KEY, at);
  } catch {
    /* storage blocked */
  }
}

// The nickname a guest picked, remembered on this device.
const NAME_KEY = "wl-challenge-name";
export function savedNickname(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}
export function saveNickname(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name.trim().slice(0, 16));
  } catch {
    /* storage blocked */
  }
}

/** Who wins between two scores: fewer moves, then the faster time. Gave up always loses. */
export function compare(a: ChallengeResult, b: { moves: number | null; timeMs: number | null; gaveUp?: boolean }): -1 | 0 | 1 {
  if (a.gaveUp && b.gaveUp) return 0;
  if (a.gaveUp) return 1;
  if (b.gaveUp) return -1;
  if ((a.moves ?? 99) !== (b.moves ?? 99)) return (a.moves ?? 99) < (b.moves ?? 99) ? -1 : 1;
  if ((a.timeMs ?? 0) !== (b.timeMs ?? 0)) return (a.timeMs ?? 0) < (b.timeMs ?? 0) ? -1 : 1;
  return 0;
}

const up = (w: string) => w.toUpperCase();

export function inviteText(start: string, target: string, moves: number, timeMs: number): string {
  return `🪜 I climbed ${up(start)} → ${up(target)} in ${moves} moves (${formatTime(timeMs)}). Can you beat me?`;
}

export function passOnText(c: Challenge, mine: ChallengeResult | null): string {
  const me = mine && !mine.gaveUp && mine.moves !== null ? ` I did it in ${mine.moves} moves.` : "";
  return `🪜 ${c.name} challenged me to climb ${up(c.start)} → ${up(c.target)} on Wordezy Ladder.${me} Your turn!`;
}

/** Opens the share sheet (phones) or copies (computers) with the text and the link. */
export function sendChallenge(text: string, code: string) {
  return shareResult(`${text}\n${challengeLink(code)}`);
}
