import { describe, expect, test } from "bun:test";
import { ArtError, parseGrid } from "../src/art/grid";
import {
  buildPlan,
  CELL_HOUR_UTC,
  DAY_MS,
  DEFAULT_LEVELS,
  isSunday,
  parseLevels,
  sliceCommits,
  snapToSunday,
} from "../src/art/plan";

const sunday = new Date("2027-01-03T00:00:00Z");

describe("snapToSunday", () => {
  test("leaves a Sunday alone apart from the cell hour", () => {
    const snapped = snapToSunday(sunday);
    expect(snapped.toISOString()).toBe(
      `2027-01-03T${String(CELL_HOUR_UTC).padStart(2, "0")}:00:00.000Z`,
    );
    expect(isSunday(snapped)).toBe(true);
  });

  test("moves a mid-week date forward to the next Sunday", () => {
    expect(
      snapToSunday(new Date("2027-01-01T00:00:00Z")).toISOString().slice(0, 10),
    ).toBe("2027-01-03");
  });

  test("always lands on a Sunday for every weekday", () => {
    for (let offset = 0; offset < 14; offset += 1) {
      const date = new Date(Date.UTC(2027, 0, 1 + offset));
      expect(isSunday(snapToSunday(date))).toBe(true);
    }
  });
});

describe("parseLevels", () => {
  test("accepts five non-decreasing integers starting at zero", () => {
    expect(parseLevels("0,2,7,12,18")).toEqual([0, 2, 7, 12, 18]);
    expect(parseLevels("0 1 1 1 1")).toEqual([0, 1, 1, 1, 1]);
  });

  test("rejects malformed ramps", () => {
    for (const value of [
      "0,1,2",
      "1,2,3,4,5",
      "0,5,4,3,2",
      "0,1,2,3,x",
      "0,1,2,3,999",
    ]) {
      expect(parseLevels(value)).toBeNull();
    }
  });
});

describe("buildPlan", () => {
  const grid = parseGrid("#.\n.#");

  test("maps columns to weeks and rows to days", () => {
    const plan = buildPlan({ grid, startAt: sunday, levels: [0, 1, 1, 1, 1] });

    expect(plan.grid.width).toBe(2);
    expect(plan.totalDays).toBe(14);
    expect(plan.startAt.toISOString().slice(0, 10)).toBe("2027-01-03");
    expect(plan.endAt.toISOString().slice(0, 10)).toBe("2027-01-16");

    expect(
      plan.cells.map((cell) => cell.date.toISOString().slice(0, 10)),
    ).toEqual(["2027-01-03", "2027-01-11"]);
  });

  test("cells are stamped at midday UTC so no timezone slips a day", () => {
    const plan = buildPlan({ grid, startAt: sunday });
    for (const cell of plan.cells) {
      expect(cell.date.getUTCHours()).toBe(CELL_HOUR_UTC);
    }
  });

  test("the shading ramp decides commits per cell", () => {
    const plan = buildPlan({
      grid: parseGrid("-+*#"),
      startAt: sunday,
      levels: [0, 2, 7, 12, 18],
    });

    expect(plan.cells.map((cell) => cell.commits)).toEqual([2, 7, 12, 18]);
    expect(plan.totalCommits).toBe(39);
  });

  test("blank cells cost nothing", () => {
    const plan = buildPlan({
      grid: parseGrid("#..#"),
      startAt: sunday,
      levels: [0, 1, 1, 1, 1],
    });
    expect(plan.cells).toHaveLength(2);
  });

  test("is ordered chronologically", () => {
    const plan = buildPlan({ grid: parseGrid("####\n####"), startAt: sunday });
    const times = plan.cells.map((cell) => cell.date.getTime());
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  test("the id changes when the drawing changes", () => {
    const a = buildPlan({ grid: parseGrid("#"), startAt: sunday });
    const b = buildPlan({ grid: parseGrid("+"), startAt: sunday });
    const c = buildPlan({
      grid: parseGrid("#"),
      startAt: new Date("2027-01-10T00:00:00Z"),
    });
    const d = buildPlan({
      grid: parseGrid("#"),
      startAt: sunday,
      levels: [0, 1, 1, 1, 1],
    });

    expect(new Set([a.id, b.id, c.id, d.id]).size).toBe(4);
    expect(buildPlan({ grid: parseGrid("#"), startAt: sunday }).id).toBe(a.id);
  });

  test("refuses a drawing that paints nothing", () => {
    expect(() =>
      buildPlan({ grid: parseGrid("..."), startAt: sunday }),
    ).toThrow(ArtError);
    expect(() =>
      buildPlan({
        grid: parseGrid("###"),
        startAt: sunday,
        levels: [0, 0, 0, 0, 0],
      }),
    ).toThrow(ArtError);
  });

  test("snaps a mid-week start date", () => {
    const plan = buildPlan({ grid, startAt: new Date("2027-01-01T00:00:00Z") });
    expect(isSunday(plan.startAt)).toBe(true);
  });
});

describe("sliceCommits", () => {
  const plan = buildPlan({
    grid: parseGrid("##"),
    startAt: sunday,
    levels: [0, 1, 1, 1, 3],
  });

  test("returns the whole plan from a zero cursor", () => {
    const batch = sliceCommits(plan, 0, 99);

    expect(plan.totalCommits).toBe(6);
    expect(batch).toHaveLength(6);
    expect(batch.map((commit) => commit.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(batch.map((commit) => `${commit.nth}/${commit.of}`)).toEqual([
      "1/3",
      "2/3",
      "3/3",
      "1/3",
      "2/3",
      "3/3",
    ]);
  });

  test("respects the batch limit", () => {
    expect(sliceCommits(plan, 0, 2).map((commit) => commit.index)).toEqual([
      0, 1,
    ]);
  });

  test("resumes mid-cell from a cursor", () => {
    const batch = sliceCommits(plan, 2, 2);
    expect(batch.map((commit) => commit.index)).toEqual([2, 3]);
    expect(batch[0]?.nth).toBe(3);
    expect(batch[1]?.nth).toBe(1);
  });

  test("returns nothing once the drawing is finished", () => {
    expect(sliceCommits(plan, plan.totalCommits, 10)).toEqual([]);
  });

  test("spaces commits inside one cell by a second", () => {
    const batch = sliceCommits(plan, 0, 3);
    const times = batch.map((commit) => commit.at.getTime());
    expect(times[1]! - times[0]!).toBe(1000);
    expect(
      new Set(batch.map((commit) => commit.at.toISOString().slice(0, 10))).size,
    ).toBe(1);
  });

  test("messages carry the cell coordinates and date", () => {
    expect(sliceCommits(plan, 0, 1)[0]?.message).toBe(
      "larp-art: 2027-01-03 c0r0 1/3",
    );
  });

  test("rejects a nonsense cursor or limit", () => {
    expect(() => sliceCommits(plan, -1, 5)).toThrow(ArtError);
    expect(() => sliceCommits(plan, 0, 0)).toThrow(ArtError);
  });

  test("a full walk in batches paints every commit exactly once", () => {
    const wide = buildPlan({
      grid: parseGrid("####\n.##.\n..#."),
      startAt: sunday,
    });
    const seen: number[] = [];
    let cursor = 0;

    while (cursor < wide.totalCommits) {
      const batch = sliceCommits(wide, cursor, 7);
      expect(batch.length).toBeGreaterThan(0);
      for (const commit of batch) seen.push(commit.index);
      cursor += batch.length;
    }

    expect(seen).toEqual([...Array(wide.totalCommits).keys()]);
    expect(DEFAULT_LEVELS[4]).toBe(18);
    expect(wide.endAt.getTime() - wide.startAt.getTime()).toBe(
      (wide.totalDays - 1) * DAY_MS,
    );
  });
});
