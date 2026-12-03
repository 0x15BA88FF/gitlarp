import { ArtError, gridFromText, parseGrid, type Grid } from "./grid";
import { buildPlan, DEFAULT_LEVELS, parseLevels, type ArtPlan } from "./plan";

export const DEFAULT_ART_REPO = "gitlarp-canvas";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface ArtSettings {
  token: string;
  owner: string;
  repo: string;
  branch?: string;
  source: string;
  grid: Grid;
  plan: ArtPlan;
  requestedStart: Date;
  levels: readonly number[];
  apiBase: string;
  gitBase?: string;
  identity?: { name: string; email: string };
}

export interface ArtEnv {
  GITHUB_TOKEN?: string;
  GITHUB_OWNER?: string;
  GITHUB_API_URL?: string;
  GITHUB_GIT_URL?: string;
  GIT_AUTHOR_NAME?: string;
  GIT_AUTHOR_EMAIL?: string;
  ART_TEXT?: string;
  ART_GRID?: string;
  ART_START_DATE?: string;
  ART_LEVELS?: string;
  ART_REPO?: string;
  ART_BRANCH?: string;
}

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export interface ArtOverrides {
  text?: string;
  grid?: string;
  start?: string;
  levels?: string;
  repo?: string;
  branch?: string;
}

export function readArtSettings(
  env: ArtEnv,
  overrides: ArtOverrides = {},
): ArtSettings {
  const token = clean(env.GITHUB_TOKEN);
  if (!token) {
    throw new ArtError(
      "GITHUB_TOKEN is not set. Put it in .env before drawing.",
    );
  }

  const owner = clean(env.GITHUB_OWNER);
  if (!owner) {
    throw new ArtError(
      "GITHUB_OWNER is not set. Put your GitHub username in .env.",
    );
  }

  const text = overrides.text ?? clean(env.ART_TEXT);
  const drawing = overrides.grid ?? clean(env.ART_GRID);

  if (text && drawing) {
    throw new ArtError(
      "Set only one of ART_TEXT and ART_GRID (or --text and --grid).",
    );
  }
  if (!text && !drawing) {
    throw new ArtError(
      "Nothing to draw. Set ART_TEXT or ART_GRID in .env, or pass --text or --grid.",
    );
  }

  const grid = text ? gridFromText(text) : parseGrid(drawing as string);
  const source = text
    ? `ART_TEXT ${JSON.stringify(text)}`
    : `ART_GRID ${JSON.stringify(drawing)}`;

  const rawStart = overrides.start ?? clean(env.ART_START_DATE);
  if (!rawStart) {
    throw new ArtError(
      "ART_START_DATE is not set. It is the calendar date of the drawing's top-left cell, for example 2027-01-03.",
    );
  }
  if (!ISO_DATE.test(rawStart)) {
    throw new ArtError(
      `ART_START_DATE must be YYYY-MM-DD, got ${JSON.stringify(rawStart)}.`,
    );
  }

  const requestedStart = new Date(`${rawStart}T00:00:00Z`);
  if (Number.isNaN(requestedStart.getTime())) {
    throw new ArtError(`ART_START_DATE is not a real date: ${rawStart}.`);
  }

  let levels: readonly number[] = DEFAULT_LEVELS;
  const rawLevels = overrides.levels ?? clean(env.ART_LEVELS);
  if (rawLevels) {
    const parsed = parseLevels(rawLevels);
    if (!parsed) {
      throw new ArtError(
        'ART_LEVELS must be five non-decreasing integers starting at 0, for example "0,2,7,12,18".',
      );
    }
    levels = parsed;
  }

  const authorName = clean(env.GIT_AUTHOR_NAME);
  const authorEmail = clean(env.GIT_AUTHOR_EMAIL);

  return {
    token,
    owner,
    repo: overrides.repo ?? clean(env.ART_REPO) ?? DEFAULT_ART_REPO,
    branch: overrides.branch ?? clean(env.ART_BRANCH),
    source,
    grid,
    plan: buildPlan({ grid, startAt: requestedStart, levels }),
    requestedStart,
    levels,
    apiBase: clean(env.GITHUB_API_URL) ?? "https://api.github.com",
    gitBase: clean(env.GITHUB_GIT_URL),
    identity:
      authorName && authorEmail
        ? { name: authorName, email: authorEmail }
        : undefined,
  };
}
