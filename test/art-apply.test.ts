import { describe, expect, test } from "bun:test";
import { parseGrid } from "../src/art/grid";
import { buildPlan } from "../src/art/plan";
import { planWork } from "../src/art/calendar";
import {
  commitsFromWork,
  pushArtCommits,
  splitCommits,
} from "../src/art/apply";
import { buildChain, type ChainOptions } from "../src/git/chain";
import { EMPTY_TREE_SHA, ZERO_SHA } from "../src/git/pack";
import type { PushResult, RefUpdate } from "../src/git/push";

const sunday = new Date("2027-01-03T00:00:00Z");
const identity = {
  name: "Octo Cat",
  email: "octo@example.test",
  date: new Date(0),
};
const target = {
  gitBase: "https://example.test",
  owner: "owner",
  repo: "canvas",
  token: "token",
};
const initialFile = { path: "README.md", content: "# gitlarp\n" };

describe("commitsFromWork", () => {
  test("turns only the shortfall into commits", () => {
    const plan = buildPlan({
      grid: parseGrid("##"),
      startAt: sunday,
      levels: [0, 1, 1, 1, 3],
    });
    const work = planWork(plan, new Map());
    const commits = commitsFromWork(work);

    expect(commits).toHaveLength(work.totalCommits);
    expect(commits).toHaveLength(6);
    expect(commits.map((commit) => commit.message)).toEqual([
      "larp-art: 2027-01-03 c0r0 1/3",
      "larp-art: 2027-01-03 c0r0 2/3",
      "larp-art: 2027-01-03 c0r0 3/3",
      "larp-art: 2027-01-10 c1r0 1/3",
      "larp-art: 2027-01-10 c1r0 2/3",
      "larp-art: 2027-01-10 c1r0 3/3",
    ]);
  });

  test("skips cells that already meet their target", () => {
    const plan = buildPlan({
      grid: parseGrid("#"),
      startAt: sunday,
      levels: [0, 2, 2, 2, 2],
    });
    const work = planWork(plan, new Map([["2027-01-03", 2]]));
    expect(commitsFromWork(work)).toEqual([]);
  });
});

describe("splitCommits", () => {
  test("splits into ordered batches, with a short final batch", () => {
    expect(splitCommits([1, 2, 3, 4, 5], 2)).toEqual([
      [1, 2],
      [3, 4],
      [5],
    ]);
  });

  test("returns one batch when the limit is larger than the input", () => {
    expect(splitCommits(["a", "b"], 10)).toEqual([["a", "b"]]);
  });

  test("rejects a zero or non-integer batch size", () => {
    expect(() => splitCommits([1], 0)).toThrow();
    expect(() => splitCommits([1], -1)).toThrow();
    expect(() => splitCommits([1], 1.5)).toThrow();
  });
});

describe("pushArtCommits", () => {
  test("chains each batch onto the previous push", async () => {
    const updates: RefUpdate[] = [];
    const builds: ChainOptions[] = [];

    const result = await pushArtCommits({
      commits: [1, 2, 3, 4, 5].map((nth) => ({
        at: new Date(sunday.getTime() + nth * 1000),
        message: `commit ${nth}`,
      })),
      identity,
      parentSha: "f".repeat(40),
      treeSha: EMPTY_TREE_SHA,
      initialFile,
      target,
      ref: "refs/heads/main",
      batchSize: 2,
      delayMs: 0,
      build: async (options) => {
        builds.push(options);
        return buildChain(options);
      },
      push: async (_target, update): Promise<PushResult> => {
        updates.push(update);
        return {
          ref: update.ref,
          newSha: update.newSha,
          status: ["unpack ok", `ok ${update.ref}`],
        };
      },
    });

    expect(result.batchCount).toBe(3);
    expect(result.commitCount).toBe(5);
    expect(updates).toHaveLength(3);
    expect(updates[0]?.oldSha).toBe("f".repeat(40));
    expect(updates[1]?.oldSha).toBe(updates[0]?.newSha);
    expect(updates[2]?.oldSha).toBe(updates[1]?.newSha);
    expect(updates[2]?.newSha).toBe(result.tipSha);
    expect(builds.map((options) => options.treeSha)).toEqual([
      EMPTY_TREE_SHA,
      EMPTY_TREE_SHA,
      EMPTY_TREE_SHA,
    ]);
  });

  test("creates the tree on an empty repository, then reuses it", async () => {
    const updates: RefUpdate[] = [];
    const builds: ChainOptions[] = [];

    const result = await pushArtCommits({
      commits: [1, 2, 3].map((nth) => ({
        at: new Date(sunday.getTime() + nth * 1000),
        message: `commit ${nth}`,
      })),
      identity,
      parentSha: null,
      treeSha: null,
      initialFile,
      target,
      ref: "refs/heads/main",
      batchSize: 2,
      delayMs: 0,
      build: async (options) => {
        builds.push(options);
        return buildChain(options);
      },
      push: async (_target, update): Promise<PushResult> => {
        updates.push(update);
        return {
          ref: update.ref,
          newSha: update.newSha,
          status: ["unpack ok", `ok ${update.ref}`],
        };
      },
    });

    expect(updates[0]?.oldSha).toBe(ZERO_SHA);
    expect(updates[1]?.oldSha).toBe(updates[0]?.newSha);
    expect(updates[1]?.newSha).toBe(result.tipSha);
    expect(builds[0]?.treeSha).toBeNull();
    expect(builds[0]?.initialFile).toBe(initialFile);
    expect(builds[1]?.treeSha).toHaveLength(40);
    expect(builds[1]?.initialFile).toBeUndefined();
  });

  test("rejects an empty commit list", async () => {
    await expect(
      pushArtCommits({
        commits: [],
        identity,
        parentSha: null,
        treeSha: null,
        initialFile,
        target,
        ref: "refs/heads/main",
      }),
    ).rejects.toThrow("no commits");
  });
});
