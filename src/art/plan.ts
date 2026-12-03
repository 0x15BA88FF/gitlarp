import { ArtError, levelAt, MAX_LEVEL, type Grid } from "./grid";

export const DAY_MS = 86_400_000;
export const CELL_HOUR_UTC = 12;
export const LEVEL_COUNT = MAX_LEVEL + 1;
export const MAX_COMMITS_PER_CELL = 100;

export const DEFAULT_LEVELS: readonly number[] = [0, 2, 7, 12, 18];

export interface ArtCell {
  col: number;
  row: number;
  date: Date;
  level: number;
  commits: number;
  firstCommit: number;
}

export interface ArtPlan {
  id: string;
  grid: Grid;
  levels: readonly number[];
  startAt: Date;
  endAt: Date;
  cells: ArtCell[];
  totalCommits: number;
  totalDays: number;
}

export interface ArtCommit {
  index: number;
  total: number;
  col: number;
  row: number;
  level: number;
  nth: number;
  of: number;
  at: Date;
  message: string;
}

export function parseLevels(value: string): number[] | null {
  const parts = value
    .split(/[\s,]+/)
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length !== LEVEL_COUNT) return null;

  const levels = parts.map(Number);
  if (levels.some((level) => !Number.isInteger(level) || level < 0))
    return null;
  if (levels[0] !== 0) return null;
  if (levels.some((level) => level > MAX_COMMITS_PER_CELL)) return null;

  for (let i = 1; i < levels.length; i += 1) {
    if ((levels[i] as number) < (levels[i - 1] as number)) return null;
  }

  return levels;
}

export function isSunday(date: Date): boolean {
  return date.getUTCDay() === 0;
}

export function snapToSunday(date: Date): Date {
  const snapped = new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth(),
      date.getUTCDate(),
      CELL_HOUR_UTC,
    ),
  );
  const shift = (7 - snapped.getUTCDay()) % 7;
  return new Date(snapped.getTime() + shift * DAY_MS);
}

function hashPlan(
  grid: Grid,
  startAt: Date,
  levels: readonly number[],
): string {
  const input = [
    grid.width,
    grid.height,
    grid.cells.join(""),
    startAt.toISOString(),
    levels.join(","),
  ].join("|");

  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  return (hash >>> 0).toString(16).padStart(8, "0");
}

export interface BuildPlanOptions {
  grid: Grid;
  startAt: Date;
  levels?: readonly number[];
}

export function buildPlan({
  grid,
  startAt,
  levels = DEFAULT_LEVELS,
}: BuildPlanOptions): ArtPlan {
  if (levels.length !== LEVEL_COUNT) {
    throw new ArtError(
      `A shading ramp needs exactly ${LEVEL_COUNT} entries (level 0 to ${MAX_LEVEL}).`,
    );
  }

  const start = snapToSunday(startAt);
  const cells: ArtCell[] = [];
  let totalCommits = 0;

  for (let col = 0; col < grid.width; col += 1) {
    for (let row = 0; row < grid.height; row += 1) {
      const level = levelAt(grid, col, row);
      const commits = levels[level] ?? 0;
      if (commits <= 0) continue;

      cells.push({
        col,
        row,
        date: new Date(start.getTime() + (col * 7 + row) * DAY_MS),
        level,
        commits,
        firstCommit: totalCommits,
      });

      totalCommits += commits;
    }
  }

  if (totalCommits === 0) {
    throw new ArtError(
      "This drawing paints no commits. Every cell is blank, or the shading ramp is all zeroes.",
    );
  }

  const totalDays = grid.width * 7;

  return {
    id: hashPlan(grid, start, levels),
    grid,
    levels,
    startAt: start,
    endAt: new Date(start.getTime() + (totalDays - 1) * DAY_MS),
    cells,
    totalCommits,
    totalDays,
  };
}

function commitAt(cell: ArtCell, nth: number): Date {
  return new Date(cell.date.getTime() + (nth - 1) * 1000);
}

function messageFor(cell: ArtCell, nth: number): string {
  const day = cell.date.toISOString().slice(0, 10);
  return `larp-art: ${day} c${cell.col}r${cell.row} ${nth}/${cell.commits}`;
}

export function sliceCommits(
  plan: ArtPlan,
  cursor: number,
  limit: number,
): ArtCommit[] {
  if (!Number.isInteger(cursor) || cursor < 0) {
    throw new ArtError("The render cursor must be a non-negative integer.");
  }
  if (!Number.isInteger(limit) || limit < 1) {
    throw new ArtError("The render batch size must be a positive integer.");
  }

  const batch: ArtCommit[] = [];

  for (const cell of plan.cells) {
    if (batch.length >= limit) break;
    if (cursor >= cell.firstCommit + cell.commits) continue;

    const skip = Math.max(0, cursor - cell.firstCommit);

    for (
      let nth = skip + 1;
      nth <= cell.commits && batch.length < limit;
      nth += 1
    ) {
      batch.push({
        index: cell.firstCommit + nth - 1,
        total: plan.totalCommits,
        col: cell.col,
        row: cell.row,
        level: cell.level,
        nth,
        of: cell.commits,
        at: commitAt(cell, nth),
        message: messageFor(cell, nth),
      });
    }
  }

  return batch;
}
