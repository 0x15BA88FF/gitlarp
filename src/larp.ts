import {
  assertWritable,
  MAX_COMMITS_PER_RUN,
  startStatus,
  type LarpConfig,
} from "./config";
import { buildChain, type PlannedCommit } from "./git/chain";
import { pushPack, PushError, ZERO_SHA, type PushTarget } from "./git/push";
import { gitBaseFor, GitHubRest, type GitHubReader } from "./github";
import { pickMessages } from "./messages";

export type Trigger = "cron" | "manual" | "test";

export interface RunOptions {
  trigger: Trigger;
  dryRun?: boolean;
  commits?: number;
  now?: Date;
  force?: boolean;
  random?: () => number;
  reader?: GitHubReader;
  push?: (
    target: PushTarget,
    update: { ref: string; oldSha: string; newSha: string },
    pack: Uint8Array,
  ) => Promise<unknown>;
}

export interface RunResult {
  ok: true;
  mode: "streak";
  trigger: Trigger;
  dryRun: boolean;
  skipped: boolean;
  reason: string | null;
  startAt: string | null;
  repo: {
    owner: string;
    repo: string;
    branch: string | null;
  };
  commits: Array<{ at: string; message: string; sha: string | null }>;
  tipSha: string | null;
  requests: number;
  startedAt: string;
  durationMs: number;
}

export class LarpError extends Error {
  constructor(
    message: string,
    readonly originalError?: unknown,
  ) {
    super(message);
    this.name = "LarpError";
  }
}

export function normalizeCommitCount(
  value: number | undefined,
  fallback: number,
): number {
  const count = value ?? fallback;
  if (!Number.isInteger(count) || count < 1 || count > MAX_COMMITS_PER_RUN) {
    throw new RangeError(
      `commits must be an integer between 1 and ${MAX_COMMITS_PER_RUN}.`,
    );
  }
  return count;
}

export function planStreak(options: {
  count: number;
  now: Date;
  messages: readonly string[];
  random?: () => number;
}): PlannedCommit[] {
  return pickMessages(options.messages, options.count, options.random).map(
    (message, index) => ({
      at: new Date(options.now.getTime() + index * 1000),
      message: `larp: ${message}`,
    }),
  );
}

export async function runLarp(
  config: LarpConfig,
  options: RunOptions,
): Promise<RunResult> {
  const started = Date.now();
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? config.dryRun;
  const count = normalizeCommitCount(options.commits, config.commitsPerDay);
  const start = startStatus(config, now);
  const gated = start.pending && !options.force;

  const plan = planStreak({
    count,
    now,
    messages: config.messages,
    random: options.random,
  });

  const base: Omit<
    RunResult,
    "durationMs" | "commits" | "tipSha" | "requests"
  > = {
    ok: true,
    mode: "streak",
    trigger: options.trigger,
    dryRun,
    skipped: gated,
    reason: gated
      ? `START_DATE has not arrived yet. The larp begins at ${start.startAt}.`
      : null,
    startAt: start.startAt,
    repo: {
      owner: config.owner,
      repo: config.repo,
      branch: config.branch ?? null,
    },
    startedAt: new Date(started).toISOString(),
  };

  if (gated) {
    return {
      ...base,
      commits: [],
      tipSha: null,
      requests: 0,
      durationMs: Date.now() - started,
    };
  }

  if (dryRun) {
    return {
      ...base,
      commits: plan.map((entry) => ({
        at: entry.at.toISOString(),
        message: entry.message,
        sha: null,
      })),
      tipSha: null,
      requests: 0,
      durationMs: Date.now() - started,
    };
  }

  assertWritable(config);
  const token = config.token as string;

  const reader =
    options.reader ??
    new GitHubRest({
      token,
      owner: config.owner,
      repo: config.repo,
      apiBase: config.apiBase,
      identity: config.author,
    });

  let requests = 0;

  try {
    let branch = config.branch;
    if (!branch) {
      branch = await reader.defaultBranch();
      requests += 1;
    }

    const head = await reader.head(branch);
    requests += head.commitSha ? 2 : 1;

    const identity = await reader.identity();
    if (!config.author) requests += 1;

    const chain = await buildChain({
      commits: plan,
      identity: { ...identity, date: now },
      parentSha: head.commitSha,
      treeSha: head.treeSha,
      initialFile: {
        path: "README.md",
        content: initialReadme(config),
      },
    });

    const target: PushTarget = {
      gitBase: config.gitBase ?? gitBaseFor(config.apiBase),
      owner: config.owner,
      repo: config.repo,
      token,
    };

    const update = {
      ref: `refs/heads/${branch}`,
      oldSha: head.commitSha ?? ZERO_SHA,
      newSha: chain.tipSha,
    };

    const send = options.push ?? pushPack;
    await send(target, update, chain.pack);
    requests += 1;

    return {
      ...base,
      repo: { ...base.repo, branch },
      commits: plan.map((entry, index) => ({
        at: entry.at.toISOString(),
        message: entry.message,
        sha: chain.commitShas[index] ?? null,
      })),
      tipSha: chain.tipSha,
      requests,
      durationMs: Date.now() - started,
    };
  } catch (error) {
    if (error instanceof PushError) throw error;
    const detail = error instanceof Error ? error.message : String(error);
    throw new LarpError(`The streak run failed: ${detail}`, error);
  }
}

function initialReadme(config: LarpConfig): string {
  return [
    "# gitlarp",
    "",
    `Automated empty commits keep ${config.owner}'s contribution graph green.`,
    "None of this is work.",
    "",
    "Source: https://github.com/0x15BA88FF/gitlarp",
    "",
  ].join("\n");
}
