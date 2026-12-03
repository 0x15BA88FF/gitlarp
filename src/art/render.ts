import { gridToText, levelAt, levelHistogram, MAX_LEVEL } from "./grid";
import { isoDay, type ArtWork, type Calendar } from "./calendar";
import { DAY_MS, snapToSunday, type ArtPlan } from "./plan";

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
const BLOCKS = [" ", "░", "▒", "▓", "█"] as const;
const LABEL_WIDTH = 5;
const VISIBLE_COLUMNS = 53;

export interface PreviewOptions {
  now?: Date;
  requestedStart?: Date;
  source?: string;
}

function labelled(label: string, value: string): string {
  return `${label.padEnd(11)}${value}`;
}

export function levelForCount(count: number, peak: number): number {
  if (count <= 0) return 0;
  if (peak <= 0) return 0;
  return Math.max(
    1,
    Math.min(MAX_LEVEL, Math.ceil((count / peak) * MAX_LEVEL)),
  );
}

function renderGraph(
  startSunday: Date,
  width: number,
  levelAt: (col: number, row: number) => number,
): string[] {
  const marks: string[] = [];
  let previousMonth = -1;

  for (let col = 0; col < width; col += 1) {
    const month = new Date(
      startSunday.getTime() + col * 7 * DAY_MS,
    ).getUTCMonth();
    if (month !== previousMonth) {
      const name = MONTH_NAMES[month] ?? "";
      for (let i = 0; i < name.length; i += 1)
        marks[col + i] = name[i] as string;
      previousMonth = month;
    }
  }

  const lines = [
    `${" ".repeat(LABEL_WIDTH)}${Array.from(marks, (mark) => mark ?? " ")
      .join("")
      .replace(/\s+$/, "")}`,
  ];

  for (let row = 0; row < 7; row += 1) {
    let cells = "";
    for (let col = 0; col < width; col += 1) {
      cells += BLOCKS[levelAt(col, row)] ?? BLOCKS[0];
    }
    lines.push(`${(DAY_NAMES[row] ?? "").padEnd(LABEL_WIDTH)}${cells}`);
  }

  return lines;
}

export function renderCalendar(options: {
  from: Date;
  to: Date;
  calendar: Calendar;
  title?: string;
}): string {
  const start = snapToSunday(new Date(options.from.getTime() - 6 * DAY_MS));
  const span = Math.max(
    1,
    Math.ceil((options.to.getTime() - start.getTime()) / DAY_MS) + 1,
  );
  const width = Math.ceil(span / 7);

  let peak = 0;
  let total = 0;
  let activeDays = 0;

  for (let index = 0; index < width * 7; index += 1) {
    const count =
      options.calendar.get(
        isoDay(new Date(start.getTime() + index * DAY_MS)),
      ) ?? 0;
    peak = Math.max(peak, count);
    total += count;
    if (count > 0) activeDays += 1;
  }

  const levelAt = (col: number, row: number): number => {
    const count =
      options.calendar.get(
        isoDay(new Date(start.getTime() + (col * 7 + row) * DAY_MS)),
      ) ?? 0;
    return levelForCount(count, peak);
  };

  return [
    options.title ?? "existing contribution graph",
    "=".repeat((options.title ?? "existing contribution graph").length),
    "",
    labelled(
      "window",
      `${isoDay(start)} to ${isoDay(options.to)}, ${width} weeks`,
    ),
    labelled("activity", `${total} contributions across ${activeDays} day(s)`),
    labelled("busiest", `${peak} contributions in a single day`),
    "",
    ...renderGraph(start, width, levelAt),
    "",
  ].join("\n");
}

export function renderPlan(
  plan: ArtPlan,
  options: PreviewOptions = {},
): string {
  const histogram = levelHistogram(plan.grid);
  const lines: string[] = ["drawing", "=======", ""];

  if (options.source) lines.push(labelled("source", options.source));
  lines.push(labelled("plan", plan.id));
  lines.push(
    labelled(
      "size",
      `${plan.grid.width} x ${plan.grid.height} cells, ${plan.cells.length} lit`,
    ),
  );
  lines.push(
    labelled(
      "window",
      `${isoDay(plan.startAt)} (Sun) to ${isoDay(plan.endAt)} (Sat), ${plan.totalDays} days`,
    ),
  );

  if (
    options.requestedStart &&
    isoDay(options.requestedStart) !== isoDay(plan.startAt)
  ) {
    lines.push(
      labelled(
        "snapped",
        `forward from ${isoDay(options.requestedStart)} to the next Sunday`,
      ),
    );
  }

  lines.push("");
  lines.push(
    ...renderGraph(plan.startAt, plan.grid.width, (col, row) =>
      levelAt(plan.grid, col, row),
    ),
  );

  lines.push("", labelled("shading", "level  commits/day  cells"));
  for (let level = 1; level <= MAX_LEVEL; level += 1) {
    lines.push(
      labelled(
        "",
        `${String(level).padStart(5)}  ${String(plan.levels[level] ?? 0).padStart(11)}  ${String(histogram[level] ?? 0).padStart(5)}`,
      ),
    );
  }

  lines.push("");
  return lines.join("\n");
}

export function renderWork(
  plan: ArtPlan,
  work: ArtWork,
  existing: Calendar,
  options: PreviewOptions = {},
): string {
  const width = plan.grid.width;
  const targetByDay = new Map<string, number>();
  const addByDay = new Map<string, number>();

  for (const entry of work.cells) {
    targetByDay.set(isoDay(entry.cell.date), entry.target);
    addByDay.set(isoDay(entry.cell.date), entry.add);
  }

  const dayAt = (col: number, row: number): string =>
    isoDay(new Date(plan.startAt.getTime() + (col * 7 + row) * DAY_MS));

  let afterPeak = 0;
  let beforePeak = 0;
  for (let index = 0; index < width * 7; index += 1) {
    const day = isoDay(new Date(plan.startAt.getTime() + index * DAY_MS));
    const before = existing.get(day) ?? 0;
    beforePeak = Math.max(beforePeak, before);
    afterPeak = Math.max(afterPeak, before + (addByDay.get(day) ?? 0));
  }

  const lines: string[] = ["before and after", "================", ""];

  if (options.source) lines.push(labelled("source", options.source));
  lines.push(labelled("plan", plan.id));
  lines.push(
    labelled(
      "window",
      `${isoDay(plan.startAt)} (Sun) to ${isoDay(plan.endAt)} (Sat)`,
    ),
  );
  lines.push(labelled("to push", `${work.totalCommits} commits in 1 packfile`));
  lines.push(
    labelled(
      "existing",
      `${work.peakExisting} contributions on the busiest day in the window`,
    ),
  );

  lines.push("", "before");
  lines.push(
    ...renderGraph(plan.startAt, width, (col, row) =>
      levelForCount(existing.get(dayAt(col, row)) ?? 0, beforePeak),
    ),
  );

  lines.push("", "after");
  lines.push(
    ...renderGraph(plan.startAt, width, (col, row) => {
      const day = dayAt(col, row);
      return levelForCount(
        (existing.get(day) ?? 0) + (addByDay.get(day) ?? 0),
        afterPeak,
      );
    }),
  );

  lines.push("", "intended");
  lines.push(
    ...gridToText(plan.grid, true)
      .split("\n")
      .map(
        (row, index) => `${(DAY_NAMES[index] ?? "").padEnd(LABEL_WIDTH)}${row}`,
      ),
  );

  const warnings = workWarnings(plan, work, options.now ?? new Date());
  if (warnings.length > 0) {
    lines.push("", "warnings");
    for (const warning of warnings) lines.push(`  - ${warning}`);
  }

  if (work.conflicts.length > 0) {
    lines.push(
      "",
      `cells already busier than the drawing wants (${work.conflicts.length})`,
    );
    for (const conflict of work.conflicts.slice(0, 10)) {
      lines.push(
        `  - ${isoDay(conflict.cell.date)} c${conflict.cell.col}r${conflict.cell.row}: ${conflict.existing} existing vs ${conflict.target} wanted`,
      );
    }
    if (work.conflicts.length > 10) {
      lines.push(`  - ... and ${work.conflicts.length - 10} more`);
    }
  }

  lines.push("");
  return lines.join("\n");
}

export function workWarnings(
  plan: ArtPlan,
  work: ArtWork,
  now: Date,
): string[] {
  const warnings: string[] = [];
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );

  if (plan.grid.width > VISIBLE_COLUMNS) {
    warnings.push(
      `The drawing is ${plan.grid.width} columns wide. A profile shows a rolling ${VISIBLE_COLUMNS} weeks, so viewers need the year selector to see all of it.`,
    );
  }

  if (plan.endAt.getTime() > today) {
    warnings.push(
      "Part of the window is in the future. Those commits exist immediately but only appear on the graph as those days arrive.",
    );
  }

  if (work.conflicts.length > 0) {
    warnings.push(
      `${work.conflicts.length} day(s) already have more activity than the drawing wants. Commits can only be added, so those cells will read darker than intended. Raising ART_LEVELS increases the contrast around them.`,
    );
  }

  if (work.peakOnBlank > 0) {
    warnings.push(
      `A day the drawing wants blank already has ${work.peakOnBlank} contribution(s). Blank cells cannot be cleared, so expect specks in the negative space.`,
    );
  }

  if (work.totalCommits === 0) {
    warnings.push("Nothing to push: every cell already meets its target.");
  }

  return warnings;
}
