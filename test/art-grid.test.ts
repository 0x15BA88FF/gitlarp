import { describe, expect, test } from "bun:test";
import {
  ArtError,
  GRID_HEIGHT,
  gridFromText,
  gridToText,
  levelAt,
  levelHistogram,
  parseGrid,
} from "../src/art/grid";
import { FONT, GLYPH_HEIGHT } from "../src/art/font";

describe("parseGrid", () => {
  test("reads the legend into shade levels", () => {
    const grid = parseGrid(".-+*#");

    expect(grid.width).toBe(5);
    expect(grid.height).toBe(GRID_HEIGHT);
    expect([0, 1, 2, 3, 4].map((col) => levelAt(grid, col, 0))).toEqual([
      0, 1, 2, 3, 4,
    ]);
  });

  test("accepts digits and block characters as aliases", () => {
    expect(parseGrid("01234").cells.slice(0, 5)).toEqual([0, 1, 2, 3, 4]);
    expect(parseGrid(" ░▒▓█").cells.slice(0, 5)).toEqual([0, 1, 2, 3, 4]);
  });

  test("pads short rows and missing rows with blanks", () => {
    const grid = parseGrid("####\n#");

    expect(grid.width).toBe(4);
    expect(levelAt(grid, 3, 1)).toBe(0);
    expect(levelAt(grid, 0, 6)).toBe(0);
    expect(grid.cells).toHaveLength(4 * GRID_HEIGHT);
  });

  test("ignores blank leading and trailing lines", () => {
    expect(parseGrid("\n\n##\n\n").width).toBe(2);
  });

  test("rejects an unknown character and says where it is", () => {
    expect(() => parseGrid("..x")).toThrow(
      /unknown character "x" at row 1, column 3/,
    );
  });

  test("rejects more than seven rows", () => {
    expect(() => parseGrid("#\n#\n#\n#\n#\n#\n#\n#")).toThrow(ArtError);
  });

  test("rejects an empty drawing", () => {
    expect(() => parseGrid("")).toThrow(ArtError);
  });
});

describe("gridFromText", () => {
  test("renders glyphs with one column of kerning", () => {
    const grid = gridFromText("II");
    expect(grid.width).toBe(11);
    expect(levelAt(grid, 5, 0)).toBe(0);
  });

  test("is case insensitive", () => {
    expect(gridToText(gridFromText("hi"))).toBe(gridToText(gridFromText("HI")));
  });

  test("rejects a character the font does not have", () => {
    expect(() => gridFromText("hi™")).toThrow(/unsupported character/);
  });

  test("every glyph is seven rows of equal width", () => {
    for (const [character, rows] of Object.entries(FONT)) {
      expect(rows).toHaveLength(GLYPH_HEIGHT);
      const widths = new Set(rows.map((row) => row.length));
      expect([...widths]).toHaveLength(1);
      expect(rows.join("")).toMatch(/^[#.]+$/);
      expect(character).toHaveLength(1);
    }
  });
});

describe("gridToText", () => {
  test("round-trips through the legend", () => {
    const drawing = "#.#\n.#.\n#.#";
    expect(gridToText(parseGrid(drawing)).startsWith(drawing)).toBe(true);
  });

  test("can render blocks instead", () => {
    expect(gridToText(parseGrid("#"), true).startsWith("█")).toBe(true);
  });
});

describe("one-line drawings", () => {
  test("accepts a pipe as a row separator", () => {
    expect(gridToText(parseGrid("##|#.|.#"))).toBe(
      gridToText(parseGrid("##\n#.\n.#")),
    );
  });

  test("accepts a literal backslash-n as a row separator", () => {
    expect(gridToText(parseGrid("##\\n#."))).toBe(
      gridToText(parseGrid("##\n#.")),
    );
  });

  test("still rejects too many rows written on one line", () => {
    expect(() => parseGrid("#|#|#|#|#|#|#|#")).toThrow(ArtError);
  });
});
