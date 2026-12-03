import { githubHeaders } from "../github";
import { MAX_LEVEL } from "./grid";
import { DAY_MS, type ArtCell, type ArtPlan } from "./plan";

export interface DayCount {
  date: string;
  count: number;
}

export type Calendar = Map<string, number>;

export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

const QUERY = `query($login:String!,$from:DateTime!,$to:DateTime!){
  user(login:$login){
    contributionsCollection(from:$from,to:$to){
      contributionCalendar{
        totalContributions
        weeks{ contributionDays{ date contributionCount } }
      }
    }
  }
}`;

interface GraphQLResponse {
  data?: {
    user?: {
      contributionsCollection?: {
        contributionCalendar?: {
          totalContributions: number;
          weeks: Array<{
            contributionDays: Array<{
              date: string;
              contributionCount: number;
            }>;
          }>;
        };
      } | null;
    } | null;
  };
  errors?: Array<{ message: string }>;
}

export class CalendarError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalendarError";
  }
}

export async function fetchCalendar(options: {
  token: string;
  login: string;
  from: Date;
  to: Date;
  apiBase?: string;
  fetchImpl?: typeof fetch;
}): Promise<Calendar> {
  const apiBase = (options.apiBase ?? "https://api.github.com").replace(
    /\/+$/,
    "",
  );
  const endpoint =
    apiBase === "https://api.github.com"
      ? "https://api.github.com/graphql"
      : `${apiBase}/graphql`;
  const call = options.fetchImpl ?? fetch;

  const response = await call(endpoint, {
    method: "POST",
    headers: {
      ...githubHeaders(options.token),
      "content-type": "application/json",
    },
    body: JSON.stringify({
      query: QUERY,
      variables: {
        login: options.login,
        from: options.from.toISOString(),
        to: options.to.toISOString(),
      },
    }),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new CalendarError(
      `Reading the contribution calendar failed with HTTP ${response.status}. ${
        response.status === 401
          ? "The token needs the read:user scope (classic) or Read access to profile metadata (fine-grained)."
          : body.slice(0, 300)
      }`,
    );
  }

  const payload = (await response.json()) as GraphQLResponse;

  if (payload.errors?.length) {
    throw new CalendarError(
      `GitHub rejected the calendar query: ${payload.errors.map((issue) => issue.message).join("; ")}`,
    );
  }

  const calendar =
    payload.data?.user?.contributionsCollection?.contributionCalendar;
  if (!calendar) {
    throw new CalendarError(
      `No contribution calendar came back for "${options.login}".`,
    );
  }

  const counts: Calendar = new Map();
  for (const week of calendar.weeks) {
    for (const day of week.contributionDays) {
      counts.set(day.date, day.contributionCount);
    }
  }

  return counts;
}

export function yearWindows(
  from: Date,
  to: Date,
): Array<{ from: Date; to: Date }> {
  const windows: Array<{ from: Date; to: Date }> = [];
  let cursor = new Date(from.getTime());

  while (cursor.getTime() <= to.getTime()) {
    const end = new Date(
      Math.min(
        to.getTime(),
        Date.UTC(
          cursor.getUTCFullYear() + 1,
          cursor.getUTCMonth(),
          cursor.getUTCDate(),
        ) - DAY_MS,
      ),
    );
    windows.push({ from: new Date(cursor.getTime()), to: end });
    cursor = new Date(end.getTime() + DAY_MS);
  }

  return windows;
}

export async function fetchCalendarRange(options: {
  token: string;
  login: string;
  from: Date;
  to: Date;
  apiBase?: string;
  fetchImpl?: typeof fetch;
}): Promise<Calendar> {
  const merged: Calendar = new Map();

  for (const window of yearWindows(options.from, options.to)) {
    const chunk = await fetchCalendar({
      ...options,
      from: window.from,
      to: window.to,
    });
    for (const [date, count] of chunk) merged.set(date, count);
  }

  return merged;
}

export interface CellWork {
  cell: ArtCell;
  existing: number;
  target: number;
  add: number;
  overshoot: boolean;
}

export interface ArtWork {
  cells: CellWork[];
  totalCommits: number;
  conflicts: CellWork[];
  peakExisting: number;
  peakOnBlank: number;
}

export function planWork(plan: ArtPlan, existing: Calendar): ArtWork {
  const cells: CellWork[] = [];
  let totalCommits = 0;
  let peakExisting = 0;

  for (const cell of plan.cells) {
    const already = existing.get(isoDay(cell.date)) ?? 0;
    const target = cell.commits;
    const add = Math.max(0, target - already);

    peakExisting = Math.max(peakExisting, already);
    totalCommits += add;

    cells.push({
      cell,
      existing: already,
      target,
      add,
      overshoot: already > target,
    });
  }

  let peakOnBlank = 0;
  const lit = new Set(plan.cells.map((cell) => isoDay(cell.date)));
  for (let index = 0; index < plan.totalDays; index += 1) {
    const day = isoDay(new Date(plan.startAt.getTime() + index * DAY_MS));
    if (lit.has(day)) continue;
    peakOnBlank = Math.max(peakOnBlank, existing.get(day) ?? 0);
  }

  return {
    cells,
    totalCommits,
    conflicts: cells.filter((entry) => entry.overshoot),
    peakExisting,
    peakOnBlank,
  };
}

export function scaleLevels(levels: readonly number[], peak: number): number[] {
  const top = levels[MAX_LEVEL] ?? 0;
  if (top <= 0 || peak < top) return [...levels];

  const factor = Math.ceil((peak + 1) / top);
  return levels.map((level) => level * factor);
}
