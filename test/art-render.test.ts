import { describe, expect, test } from "bun:test";
import {
  planWork,
  scaleLevels,
  yearWindows,
  type Calendar,
} from "../src/art/calendar";
import { parseGrid } from "../src/art/grid";
import { buildPlan } from "../src/art/plan";
import {
  levelForCount,
  renderCalendar,
  renderPlan,
  renderWork,
  workWarnings,
} from "../src/art/render";

const plan = (drawing: string, start: string, levels?: number[]) =>
  buildPlan({ grid: parseGrid(drawing), startAt: new Date(start), levels });

const calendar = (entries: Record<string, number>): Calendar =>
  new Map(Object.entries(entries));

describe("levelForCount", () => {
  test("is blank for no activity", () => {
    expect(levelForCount(0, 10)).toBe(0);
  });

  test("scales against the busiest day, like GitHub does", () => {
    expect(levelForCount(10, 10)).toBe(4);
    expect(levelForCount(5, 10)).toBe(2);
    expect(levelForCount(1, 10)).toBe(1);
  });

  test("never dims a day with activity to blank", () => {
    expect(levelForCount(1, 1000)).toBe(1);
  });
});

describe("renderPlan", () => {
  const output = renderPlan(plan("##|#.", "2027-01-03"), {
    source: 'ART_TEXT "HI"',
    requestedStart: new Date("2027-01-01T00:00:00Z"),
  });

  test("labels seven day rows and a month ruler", () => {
    const rows = output
      .split("\n")
      .filter((line) => /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)/.test(line));
    expect(rows).toHaveLength(7);
    expect(output).toContain("Jan");
  });

  test("shows the source, window, and snapped start", () => {
    expect(output).toContain('ART_TEXT "HI"');
    expect(output).toContain("2027-01-03 (Sun)");
    expect(output).toContain("forward from 2027-01-01 to the next Sunday");
  });
});

describe("renderCalendar", () => {
  test("renders existing activity and summarises it", () => {
    const output = renderCalendar({
      from: new Date("2026-01-04T00:00:00Z"),
      to: new Date("2026-01-17T00:00:00Z"),
      calendar: calendar({ "2026-01-05": 4, "2026-01-06": 1 }),
      title: "octocat's graph",
    });

    expect(output).toContain("octocat's graph");
    expect(output).toContain("5 contributions across 2 day(s)");
    expect(output).toContain("4 contributions in a single day");
    expect(output).toContain("█");
  });

  test("handles a completely empty range", () => {
    const output = renderCalendar({
      from: new Date("2026-01-04T00:00:00Z"),
      to: new Date("2026-01-10T00:00:00Z"),
      calendar: calendar({}),
    });

    expect(output).toContain("0 contributions across 0 day(s)");
    expect(output).not.toContain("█");
  });
});

describe("planWork", () => {
  const drawing = plan("##", "2027-01-03", [0, 1, 1, 1, 10]);

  test("only adds the shortfall on a day that already has activity", () => {
    const work = planWork(drawing, calendar({ "2027-01-03": 4 }));
    const first = work.cells[0];

    expect(first?.existing).toBe(4);
    expect(first?.target).toBe(10);
    expect(first?.add).toBe(6);
    expect(first?.overshoot).toBe(false);
  });

  test("adds the full target on an untouched day", () => {
    const work = planWork(drawing, calendar({}));
    expect(work.totalCommits).toBe(20);
    expect(work.cells.every((entry) => entry.add === entry.target)).toBe(true);
  });

  test("reports a day that is already busier than the drawing wants", () => {
    const work = planWork(drawing, calendar({ "2027-01-03": 50 }));

    expect(work.conflicts).toHaveLength(1);
    expect(work.conflicts[0]?.add).toBe(0);
    expect(work.peakExisting).toBe(50);
    expect(work.totalCommits).toBe(10);
  });

  test("notices activity on days the drawing wants blank", () => {
    const work = planWork(
      plan("#", "2027-01-03", [0, 1, 1, 1, 1]),
      calendar({ "2027-01-04": 3 }),
    );
    expect(work.peakOnBlank).toBe(3);
  });

  test("needs nothing when the graph already matches", () => {
    const work = planWork(
      drawing,
      calendar({ "2027-01-03": 10, "2027-01-10": 10 }),
    );
    expect(work.totalCommits).toBe(0);
  });
});

describe("scaleLevels", () => {
  test("leaves a ramp alone when it already clears the peak", () => {
    expect(scaleLevels([0, 2, 7, 12, 18], 5)).toEqual([0, 2, 7, 12, 18]);
  });

  test("raises the ramp above existing activity", () => {
    const scaled = scaleLevels([0, 2, 7, 12, 18], 40);
    expect(scaled[4]).toBeGreaterThan(40);
    expect(scaled[0]).toBe(0);
  });

  test("keeps the ramp non-decreasing", () => {
    const scaled = scaleLevels([0, 2, 7, 12, 18], 100);
    for (let i = 1; i < scaled.length; i += 1) {
      expect(scaled[i]!).toBeGreaterThanOrEqual(scaled[i - 1]!);
    }
  });
});

describe("yearWindows", () => {
  test("keeps a short span as one window", () => {
    const windows = yearWindows(
      new Date("2027-01-03T00:00:00Z"),
      new Date("2027-03-03T00:00:00Z"),
    );
    expect(windows).toHaveLength(1);
  });

  test("splits a long span into windows of at most a year", () => {
    const windows = yearWindows(
      new Date("2020-01-05T00:00:00Z"),
      new Date("2026-01-05T00:00:00Z"),
    );
    expect(windows.length).toBeGreaterThan(5);
    for (const window of windows) {
      const days = (window.to.getTime() - window.from.getTime()) / 86_400_000;
      expect(days).toBeLessThanOrEqual(366);
    }
    expect(windows[0]?.from.toISOString()).toContain("2020-01-05");
  });
});

describe("renderWork", () => {
  const drawing = plan("##", "2027-01-03", [0, 1, 1, 1, 10]);
  const existing = calendar({ "2027-01-03": 4, "2027-01-04": 2 });
  const output = renderWork(drawing, planWork(drawing, existing), existing, {
    source: 'ART_GRID "##"',
    now: new Date("2026-12-03T00:00:00Z"),
  });

  test("shows before, after, and the intended drawing", () => {
    expect(output).toContain("before");
    expect(output).toContain("after");
    expect(output).toContain("intended");
  });

  test("states what would be pushed and in how many requests", () => {
    expect(output).toContain("commits in 1 packfile");
  });

  test("surfaces stray activity in the negative space", () => {
    expect(output).toContain("blank already has 2 contribution(s)");
  });
});

describe("workWarnings", () => {
  const now = new Date("2026-12-03T00:00:00Z");

  test("warns when the drawing is wider than a profile shows", () => {
    const wide = plan("#".repeat(60), "2026-01-04", [0, 1, 1, 1, 1]);
    const warnings = workWarnings(wide, planWork(wide, calendar({})), now);
    expect(warnings.join(" ")).toContain("rolling 53 weeks");
  });

  test("warns when part of the window is in the future", () => {
    const future = plan("####", "2027-01-03", [0, 1, 1, 1, 1]);
    expect(
      workWarnings(future, planWork(future, calendar({})), now).join(" "),
    ).toContain("in the future");
  });

  test("warns about cells that cannot be dimmed", () => {
    const drawing = plan("#", "2025-06-01", [0, 1, 1, 1, 2]);
    const work = planWork(drawing, calendar({ "2025-06-01": 30 }));
    expect(workWarnings(drawing, work, now).join(" ")).toContain(
      "Commits can only be added",
    );
  });

  test("stays quiet for a clean past window", () => {
    const quiet = plan("####", "2025-06-01", [0, 1, 1, 1, 1]);
    expect(workWarnings(quiet, planWork(quiet, calendar({})), now)).toEqual([]);
  });
});
