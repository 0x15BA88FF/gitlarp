import { describe, expect, test } from "bun:test";
import { ConfigError, readConfig } from "../src/config";
import { ZERO_SHA } from "../src/git/pack";
import type { PushTarget, RefUpdate } from "../src/git/push";
import type { CommitIdentity, GitHubReader, HeadState } from "../src/github";
import {
  LarpError,
  normalizeCommitCount,
  planStreak,
  runLarp,
} from "../src/larp";

class FakeReader implements GitHubReader {
  calls: string[] = [];
  #head: HeadState;

  constructor(head: Partial<HeadState> = {}) {
    this.#head = {
      branch: head.branch ?? "main",
      commitSha: "commitSha" in head ? (head.commitSha ?? null) : "head-sha",
      treeSha: "treeSha" in head ? (head.treeSha ?? null) : "tree-sha",
    };
  }

  async defaultBranch(): Promise<string> {
    this.calls.push("defaultBranch");
    return "main";
  }

  async identity(): Promise<CommitIdentity> {
    this.calls.push("identity");
    return { name: "Octo Cat", email: "octo@example.test" };
  }

  async head(branch: string): Promise<HeadState> {
    this.calls.push(`head:${branch}`);
    return this.#head;
  }
}

class FakePush {
  pushes: Array<{ target: PushTarget; update: RefUpdate; pack: Uint8Array }> =
    [];
  failure: unknown = null;

  send = async (
    target: PushTarget,
    update: RefUpdate,
    pack: Uint8Array,
  ): Promise<unknown> => {
    if (this.failure) throw this.failure;
    this.pushes.push({ target, update, pack });
    return { ref: update.ref, newSha: update.newSha, status: ["unpack ok"] };
  };
}

const config = readConfig({
  GITHUB_OWNER: "octocat",
  GITHUB_TOKEN: "token",
  COMMITS_PER_DAY: "3",
});

const fixedNow = new Date("2026-12-03T09:17:00.000Z");

describe("planStreak", () => {
  test("stamps one commit per second and prefixes the message", () => {
    const plan = planStreak({
      count: 3,
      now: fixedNow,
      messages: ["one", "two", "three"],
      random: () => 0,
    });

    expect(plan).toHaveLength(3);
    expect(plan[0]?.message.startsWith("larp: ")).toBe(true);
    expect(plan[1]!.at.getTime() - plan[0]!.at.getTime()).toBe(1000);
  });

  test("defaults to a single commit, which is all a streak needs", () => {
    expect(readConfig({ GITHUB_OWNER: "octocat" }).commitsPerDay).toBe(1);
  });
});

describe("normalizeCommitCount", () => {
  test("accepts counts far above the old subrequest-bound limit", () => {
    expect(normalizeCommitCount(400, 1)).toBe(400);
  });

  test("rejects nonsense", () => {
    for (const value of [0, -1, 1.5, 501]) {
      expect(() => normalizeCommitCount(value, 1)).toThrow(RangeError);
    }
  });
});

describe("runLarp", () => {
  test("writes no file and sends exactly one push", async () => {
    const reader = new FakeReader();
    const push = new FakePush();

    const result = await runLarp(config, {
      trigger: "test",
      reader,
      push: push.send,
      now: fixedNow,
      random: () => 0,
    });

    expect(push.pushes).toHaveLength(1);
    expect(result.commits).toHaveLength(3);
    expect(result.tipSha).toBeTruthy();
    expect(result.mode).toBe("streak");
  });

  test("costs the same number of requests regardless of commit count", async () => {
    const counts = [1, 50, 400];
    const requests: number[] = [];

    for (const count of counts) {
      const push = new FakePush();
      const result = await runLarp(config, {
        trigger: "test",
        commits: count,
        reader: new FakeReader(),
        push: push.send,
        now: fixedNow,
        random: () => 0,
      });

      expect(result.commits).toHaveLength(count);
      expect(push.pushes).toHaveLength(1);
      requests.push(result.requests);
    }

    expect(new Set(requests).size).toBe(1);
    expect(requests[0]).toBeLessThanOrEqual(5);
  });

  test("pushes to the branch it resolved, parented on the current tip", async () => {
    const push = new FakePush();
    await runLarp(config, {
      trigger: "test",
      reader: new FakeReader(),
      push: push.send,
      now: fixedNow,
      random: () => 0,
    });

    const update = push.pushes[0]?.update;
    expect(update?.ref).toBe("refs/heads/main");
    expect(update?.oldSha).toBe("head-sha");
    expect(update?.newSha).toHaveLength(40);
  });

  test("creates the branch when the repository is empty", async () => {
    const push = new FakePush();
    const result = await runLarp(config, {
      trigger: "test",
      reader: new FakeReader({ commitSha: null, treeSha: null }),
      push: push.send,
      now: fixedNow,
      random: () => 0,
    });

    expect(push.pushes[0]?.update.oldSha).toBe(ZERO_SHA);
    expect(result.tipSha).toBeTruthy();
  });

  test("uses the configured branch without asking for the default", async () => {
    const reader = new FakeReader({ branch: "trunk" });
    const scoped = readConfig({
      GITHUB_OWNER: "octocat",
      GITHUB_TOKEN: "token",
      GITHUB_BRANCH: "trunk",
    });

    await runLarp(scoped, {
      trigger: "test",
      reader,
      push: new FakePush().send,
      now: fixedNow,
      random: () => 0,
    });

    expect(reader.calls).not.toContain("defaultBranch");
    expect(reader.calls).toContain("head:trunk");
  });

  test("skips the identity call when an author is configured", async () => {
    const reader = new FakeReader();
    const authored = readConfig({
      GITHUB_OWNER: "octocat",
      GITHUB_TOKEN: "token",
      GIT_AUTHOR_NAME: "Octo Cat",
      GIT_AUTHOR_EMAIL: "octo@example.test",
    });

    const result = await runLarp(authored, {
      trigger: "test",
      reader,
      push: new FakePush().send,
      now: fixedNow,
      random: () => 0,
    });

    expect(result.requests).toBeLessThanOrEqual(4);
  });

  test("a dry run touches nothing", async () => {
    const push = new FakePush();
    const result = await runLarp(config, {
      trigger: "test",
      dryRun: true,
      reader: new FakeReader(),
      push: push.send,
      now: fixedNow,
      random: () => 0,
    });

    expect(push.pushes).toHaveLength(0);
    expect(result.dryRun).toBe(true);
    expect(result.requests).toBe(0);
    expect(result.commits).toHaveLength(3);
    expect(result.commits.every((commit) => commit.sha === null)).toBe(true);
  });

  test("respects the START_DATE gate", async () => {
    const gated = readConfig({
      GITHUB_OWNER: "octocat",
      GITHUB_TOKEN: "token",
      START_DATE: "2099-01-01",
    });
    const push = new FakePush();

    const result = await runLarp(gated, {
      trigger: "cron",
      reader: new FakeReader(),
      push: push.send,
      now: fixedNow,
    });

    expect(result.skipped).toBe(true);
    expect(result.commits).toEqual([]);
    expect(push.pushes).toHaveLength(0);
    expect(result.reason).toContain("2099-01-01T00:00:00.000Z");
  });

  test("force overrides the gate", async () => {
    const gated = readConfig({
      GITHUB_OWNER: "octocat",
      GITHUB_TOKEN: "token",
      START_DATE: "2099-01-01",
    });
    const push = new FakePush();

    const result = await runLarp(gated, {
      trigger: "manual",
      force: true,
      reader: new FakeReader(),
      push: push.send,
      now: fixedNow,
      random: () => 0,
    });

    expect(result.skipped).toBe(false);
    expect(push.pushes).toHaveLength(1);
  });

  test("requires a token for a real run", async () => {
    const error = await runLarp(readConfig({ GITHUB_OWNER: "octocat" }), {
      trigger: "test",
      reader: new FakeReader(),
      push: new FakePush().send,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConfigError);
  });

  test("wraps an unexpected failure", async () => {
    const push = new FakePush();
    push.failure = new Error("socket closed");

    const error = await runLarp(config, {
      trigger: "test",
      reader: new FakeReader(),
      push: push.send,
      now: fixedNow,
      random: () => 0,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(LarpError);
    expect((error as Error).message).toContain("socket closed");
  });

  test("rejects a count above the cap", async () => {
    const error = await runLarp(config, {
      trigger: "test",
      dryRun: true,
      commits: 501,
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RangeError);
  });
});
