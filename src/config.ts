import { DEFAULT_MESSAGES } from "./messages";
import type { Env } from "./types";

export const CRON_SCHEDULE = "17 9 * * *";
export const DEFAULT_COMMITS_PER_DAY = 1;
export const DEFAULT_API_URL = "https://api.github.com";
export const MAX_COMMITS_PER_RUN = 500;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})?$/;
const ISO_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/;

export interface LarpAuthor {
  name: string;
  email: string;
}

export interface LarpConfig {
  token?: string;
  owner: string;
  repo: string;
  branch?: string;
  commitsPerDay: number;
  startAt?: Date;
  messages: string[];
  triggerSecret?: string;
  dryRun: boolean;
  author?: LarpAuthor;
  apiBase: string;
  gitBase?: string;
}

export class ConfigError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid configuration:\n- ${issues.join("\n- ")}`);
    this.name = "ConfigError";
  }
}

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function parseBoolean(value: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes(
    (value ?? "").trim().toLowerCase(),
  );
}

function parseMessages(value: string | undefined): string[] {
  const raw = clean(value);
  if (!raw) return [...DEFAULT_MESSAGES];

  const messages = raw
    .split(/\r?\n|,/)
    .map((message) => message.trim())
    .filter(Boolean);

  return messages.length > 0 ? messages : [...DEFAULT_MESSAGES];
}

function isRealCalendarDate(datePart: string): boolean {
  const [year, month, day] = datePart.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const probe = new Date(Date.UTC(year, month - 1, day));

  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export function parseStartDate(value: string): Date | null {
  const raw = value.trim();
  if (!ISO_DATE.test(raw) && !ISO_DATETIME.test(raw)) return null;
  if (!isRealCalendarDate(raw.slice(0, 10))) return null;

  let normalized = raw.replace(" ", "T");
  if (ISO_DATE.test(raw)) {
    normalized = `${normalized}T00:00:00Z`;
  } else if (!ISO_OFFSET.test(normalized)) {
    normalized = `${normalized}Z`;
  }

  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function readConfig(env: Env): LarpConfig {
  const issues: string[] = [];

  const owner = clean(env.GITHUB_OWNER) ?? "";
  if (!owner)
    issues.push(
      "GITHUB_OWNER is required (your GitHub username or organization).",
    );

  const repo = clean(env.GITHUB_REPO) ?? owner;
  if (!repo)
    issues.push("GITHUB_REPO is required when GITHUB_OWNER is not set.");

  const branch = clean(env.GITHUB_BRANCH);

  let commitsPerDay = DEFAULT_COMMITS_PER_DAY;
  const rawCount = clean(env.COMMITS_PER_DAY);
  if (rawCount) {
    const parsed = Number(rawCount);
    if (
      !Number.isInteger(parsed) ||
      parsed < 1 ||
      parsed > MAX_COMMITS_PER_RUN
    ) {
      issues.push(
        `COMMITS_PER_DAY must be an integer between 1 and ${MAX_COMMITS_PER_RUN}.`,
      );
    } else {
      commitsPerDay = parsed;
    }
  }

  let startAt: Date | undefined;
  const rawStart = clean(env.START_DATE);
  if (rawStart) {
    const parsed = parseStartDate(rawStart);
    if (!parsed) {
      issues.push(
        "START_DATE must be an ISO-8601 date or timestamp (for example 2027-01-01 or 2027-01-01T09:17:00Z).",
      );
    } else {
      startAt = parsed;
    }
  }

  let apiBase = clean(env.GITHUB_API_URL) ?? DEFAULT_API_URL;
  apiBase = apiBase.replace(/\/+$/, "");
  try {
    new URL(apiBase);
  } catch {
    issues.push(
      "GITHUB_API_URL must be a valid URL (for example https://api.github.com).",
    );
  }

  const authorName = clean(env.GIT_AUTHOR_NAME);
  const authorEmail = clean(env.GIT_AUTHOR_EMAIL);
  if (Boolean(authorName) !== Boolean(authorEmail)) {
    issues.push("Set both GIT_AUTHOR_NAME and GIT_AUTHOR_EMAIL, or neither.");
  }

  const messages = parseMessages(env.LARP_MESSAGES);
  if (messages.length === 0) {
    issues.push("LARP_MESSAGES must contain at least one message.");
  }

  if (issues.length > 0) {
    throw new ConfigError(issues);
  }

  return {
    token: clean(env.GITHUB_TOKEN),
    owner,
    repo,
    branch,
    commitsPerDay,
    startAt,
    messages,
    triggerSecret: clean(env.TRIGGER_SECRET),
    dryRun: parseBoolean(env.DRY_RUN),
    author:
      authorName && authorEmail
        ? { name: authorName, email: authorEmail }
        : undefined,
    apiBase,
    gitBase: clean(env.GITHUB_GIT_URL),
  };
}

export interface StartStatus {
  startAt: string | null;
  pending: boolean;
  secondsUntilStart: number;
}

export function startStatus(
  config: LarpConfig,
  now: Date = new Date(),
): StartStatus {
  if (!config.startAt) {
    return { startAt: null, pending: false, secondsUntilStart: 0 };
  }

  const remainingMs = config.startAt.getTime() - now.getTime();
  return {
    startAt: config.startAt.toISOString(),
    pending: remainingMs > 0,
    secondsUntilStart: Math.max(0, Math.ceil(remainingMs / 1000)),
  };
}

export function assertWritable(config: LarpConfig): void {
  if (!config.token) {
    throw new ConfigError([
      "GITHUB_TOKEN is not set. Add it with `bunx wrangler secret put GITHUB_TOKEN`.",
    ]);
  }
}
