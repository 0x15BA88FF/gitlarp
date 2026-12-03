import { FONT, GLYPH_HEIGHT, supportedGlyphs } from "./font";

export const GRID_HEIGHT = GLYPH_HEIGHT;
export const MAX_LEVEL = 4;

const KERNING = 1;

const LEGEND: Record<string, number> = {
  ".": 0,
  " ": 0,
  _: 0,
  "0": 0,
  "-": 1,
  "1": 1,
  "░": 1,
  "+": 2,
  "2": 2,
  "▒": 2,
  "*": 3,
  "3": 3,
  "▓": 3,
  "#": 4,
  "4": 4,
  "█": 4,
};

const LEVEL_CHARS = [".", "-", "+", "*", "#"] as const;
const BLOCK_CHARS = [" ", "░", "▒", "▓", "█"] as const;

export interface Grid {
  width: number;
  height: number;
  cells: number[];
}

export class ArtError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArtError";
  }
}

export function levelAt(grid: Grid, col: number, row: number): number {
  if (col < 0 || col >= grid.width || row < 0 || row >= grid.height) return 0;
  return grid.cells[row * grid.width + col] ?? 0;
}

function fromRows(rows: readonly string[], source: string): Grid {
  if (rows.length === 0) {
    throw new ArtError(`${source} is empty.`);
  }

  if (rows.length > GRID_HEIGHT) {
    throw new ArtError(
      `${source} has ${rows.length} rows but the contribution graph is only ${GRID_HEIGHT} tall (row 0 is Sunday).`,
    );
  }

  const width = Math.max(...rows.map((row) => row.length));
  if (width === 0) {
    throw new ArtError(`${source} has no columns.`);
  }

  const cells: number[] = [];

  for (let row = 0; row < GRID_HEIGHT; row += 1) {
    const line = rows[row] ?? "";

    for (let col = 0; col < width; col += 1) {
      const character = line[col] ?? ".";
      const level = LEGEND[character];

      if (level === undefined) {
        throw new ArtError(
          `${source} contains an unknown character ${JSON.stringify(character)} at row ${row + 1}, column ${col + 1}. Use one of ". - + * #" (or "0".."4", or the blocks "░▒▓█").`,
        );
      }

      cells.push(level);
    }
  }

  return { width, height: GRID_HEIGHT, cells };
}

function toRows(value: string): string[] {
  const lines = value
    .replace(/\r\n?/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/\|/g, "\n")
    .split("\n");

  while (lines.length > 0 && (lines[0] ?? "").trim() === "") lines.shift();
  while (lines.length > 0 && (lines[lines.length - 1] ?? "").trim() === "")
    lines.pop();

  return lines;
}

export function parseGrid(value: string): Grid {
  return fromRows(toRows(value), "ART_GRID");
}

export function gridFromText(text: string): Grid {
  const characters = [...text.toUpperCase()];
  if (characters.length === 0) {
    throw new ArtError("ART_TEXT is empty.");
  }

  const glyphs = characters.map((character) => {
    const glyph = FONT[character];
    if (!glyph) {
      throw new ArtError(
        `ART_TEXT contains an unsupported character ${JSON.stringify(character)}. Supported: A-Z, 0-9, space, and ${supportedGlyphs()
          .filter((glyph) => !/[A-Z0-9]/.test(glyph))
          .join(" ")}`,
      );
    }
    return glyph;
  });

  const rows: string[] = [];
  for (let row = 0; row < GRID_HEIGHT; row += 1) {
    rows.push(
      glyphs.map((glyph) => glyph[row] ?? "").join(".".repeat(KERNING)),
    );
  }

  return fromRows(rows, `ART_TEXT "${text}"`);
}

export function gridToText(grid: Grid, blocks = false): string {
  const palette = blocks ? BLOCK_CHARS : LEVEL_CHARS;
  const rows: string[] = [];

  for (let row = 0; row < grid.height; row += 1) {
    let line = "";
    for (let col = 0; col < grid.width; col += 1) {
      line += palette[levelAt(grid, col, row)] ?? palette[0];
    }
    rows.push(line);
  }

  return rows.join("\n");
}

export function levelHistogram(grid: Grid): number[] {
  const counts = new Array<number>(MAX_LEVEL + 1).fill(0);

  for (const level of grid.cells) {
    counts[level] = (counts[level] ?? 0) + 1;
  }

  return counts;
}
