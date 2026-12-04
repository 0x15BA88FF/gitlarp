import type { ArtWork } from "./calendar";
import { isoDay } from "./calendar";
import {
  buildChain,
  type Chain,
  type PlannedCommit,
} from "../git/chain";
import type { CommitSignature } from "../git/pack";
import {
  pushPack,
  ZERO_SHA,
  type PushResult,
  type PushTarget,
} from "../git/push";

/**
 * GitHub indexes contributions from a push incrementally. A single push with
 * thousands of commits can be silently under-indexed: only the newest commits
 * show up on the graph. Keeping each push to a few hundred commits gives the
 * indexer a separate event per batch and avoids that cutoff.
 */
export const DEFAULT_BATCH_SIZE = 500;
export const MAX_BATCH_SIZE = 1000;
export const DEFAULT_BATCH_DELAY_MS = 1000;

export function splitCommits<T>(
  commits: readonly T[],
  size: number,
): Array<readonly T[]> {
  if (!Number.isInteger(size) || size < 1) {
    throw new Error("The batch size must be a positive integer.");
  }

  const batches: Array<readonly T[]> = [];
  for (let index = 0; index < commits.length; index += size) {
    batches.push(commits.slice(index, index + size));
  }
  return batches;
}

/**
 * Turn the shortfall for a calendar into commits. This is the same commit
 * shape `apply` has always used, but pulled out so `refresh` can reuse it.
 */
export function commitsFromWork(work: ArtWork): PlannedCommit[] {
  return work.cells
    .filter((entry) => entry.add > 0)
    .flatMap((entry) =>
      Array.from({ length: entry.add }, (_unused, index) => ({
        at: new Date(entry.cell.date.getTime() + index * 1000),
        message: `larp-art: ${isoDay(entry.cell.date)} c${entry.cell.col}r${entry.cell.row} ${index + 1}/${entry.add}`,
      })),
    );
}

export interface PushBatchInfo {
  index: number;
  total: number;
  commits: number;
  tipSha: string;
  packBytes: number;
  status: string[];
}

export interface PushArtOptions {
  commits: readonly PlannedCommit[];
  identity: CommitSignature;
  parentSha: string | null;
  treeSha: string | null;
  initialFile: { path: string; content: string };
  target: PushTarget;
  ref: string;
  batchSize?: number;
  delayMs?: number;
  onBatch?: (batch: PushBatchInfo) => void;
  // Injectable for tests, matching the worker's push hook.
  build?: typeof buildChain;
  push?: typeof pushPack;
}

export interface PushArtResult {
  tipSha: string;
  batchCount: number;
  commitCount: number;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function pushArtCommits(
  options: PushArtOptions,
): Promise<PushArtResult> {
  if (options.commits.length === 0) {
    throw new Error("There are no commits to push.");
  }

  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  if (
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > MAX_BATCH_SIZE
  ) {
    throw new Error(
      `The batch size must be an integer between 1 and ${MAX_BATCH_SIZE}.`,
    );
  }

  const delayMs = options.delayMs ?? DEFAULT_BATCH_DELAY_MS;
  const build = options.build ?? buildChain;
  const push = options.push ?? pushPack;
  const batches = splitCommits(options.commits, batchSize);

  let parent = options.parentSha;
  let treeSha = options.treeSha;
  let tipSha = options.parentSha ?? ZERO_SHA;

  for (let index = 0; index < batches.length; index += 1) {
    const batch = batches[index] as readonly PlannedCommit[];
    const chain: Chain = await build({
      commits: batch,
      identity: options.identity,
      parentSha: parent,
      treeSha,
      initialFile: treeSha ? undefined : options.initialFile,
    });

    const result: PushResult = await push(
      options.target,
      {
        ref: options.ref,
        oldSha: parent ?? ZERO_SHA,
        newSha: chain.tipSha,
      },
      chain.pack,
    );

    parent = chain.tipSha;
    treeSha = chain.treeSha;
    tipSha = chain.tipSha;

    options.onBatch?.({
      index: index + 1,
      total: batches.length,
      commits: batch.length,
      tipSha: chain.tipSha,
      packBytes: chain.pack.length,
      status: result.status,
    });

    if (index < batches.length - 1 && delayMs > 0) {
      await wait(delayMs);
    }
  }

  return {
    tipSha,
    batchCount: batches.length,
    commitCount: options.commits.length,
  };
}
