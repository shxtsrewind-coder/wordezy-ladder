// The Wordezy Ladder Pass: extra ladders from BGameWorld's checked library (the same database as the scores).
// Free players get a free extra ladder a day; a pass bought through Gumroad unlocks the rest.
import { supabase } from "./supabase.ts";
import { getLinkPuzzle, type Puzzle } from "./ladder.ts";

export type Level = "easy" | "medium" | "hard";

export interface PassStatus {
  hasPass: boolean;
  /** Free extra ladders left today (null with a pass). */
  freeLeft: number | null;
  done: number;
  total: number;
}

export interface ExtraLadder {
  /** Library id, for reporting the finish. */
  id: string;
  level: Level;
  theme: string | null;
  puzzle: Puzzle;
}

/** Null when the pass isn't set up in the database yet, or offline: the extra-ladder card then stays hidden. */
export async function passStatus(): Promise<PassStatus | null> {
  const { data, error } = await supabase.rpc("ladder_pass_status");
  if (error || !data) return null;
  const d = data as { has_pass: boolean; free_left: number | null; done: number; total: number };
  return { hasPass: !!d.has_pass, freeLeft: d.free_left, done: d.done ?? 0, total: d.total ?? 0 };
}

/** The next library ladder at a level, or why there isn't one. The route and par are worked out by the game. */
export async function nextLadder(level: Level): Promise<ExtraLadder | { error: "need_pass" | "all_done" | "failed" }> {
  const { data, error } = await supabase.rpc("ladder_next", { p_level: level });
  if (error || !data) return { error: "failed" };
  const d = data as { error?: string; id: string; start: string; target: string; level: Level; theme: string | null };
  if (d.error === "need_pass" || d.error === "all_done") return { error: d.error };
  if (d.error) return { error: "failed" };
  const puzzle = getLinkPuzzle(new URLSearchParams({ from: d.start, to: d.target }));
  if (!puzzle) return { error: "failed" };
  return { id: d.id, level: d.level, theme: d.theme, puzzle: { ...puzzle, id: `extra:${d.id}` } };
}

export function reportFinish(id: string, moves: number, hints: number): void {
  // A Supabase request only goes out once something waits on it.
  supabase.rpc("ladder_finish", { p_id: id, p_moves: moves, p_hints: hints }).then(
    () => undefined,
    () => undefined
  );
}

/** The pass page, tagged with which spot in the game the player tapped (shows up in BGameWorld's visits). */
export const passLink = (spot: string) =>
  `https://bgameworld.com/pass/?utm_source=wordezy-ladder&utm_medium=game&utm_campaign=ladder-pass&utm_content=${spot}`;
export const PASS_URL = passLink("end-card");

// Ladders finished today on this device (daily, Pin and extra ladders), for the end card's note.
const TODAY_KEY = "wl-ladders-today";
const utcDay = () => new Date().toISOString().slice(0, 10);

function readToday(): { day: string; ids: string[] } {
  try {
    const v = JSON.parse(localStorage.getItem(TODAY_KEY) || "null");
    if (v && v.day === utcDay() && Array.isArray(v.ids)) return v;
  } catch {
    /* storage blocked */
  }
  return { day: utcDay(), ids: [] };
}

/** Note a finished ladder (the same ladder twice counts once). */
export function noteLadderFinished(id: string): void {
  const t = readToday();
  if (t.ids.includes(id)) return;
  t.ids.push(id);
  try {
    localStorage.setItem(TODAY_KEY, JSON.stringify({ day: t.day, ids: t.ids.slice(-200) }));
  } catch {
    /* storage blocked */
  }
}

export function laddersToday(): number {
  return readToday().ids.length;
}
