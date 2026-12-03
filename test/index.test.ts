import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import worker from "../src/index";
import type { Env } from "../src/types";

const originalLog = console.log;
const originalError = console.error;

beforeAll(() => {
  console.log = () => {};
  console.error = () => {};
});

afterAll(() => {
  console.log = originalLog;
  console.error = originalError;
});

const configured: Env = {
  GITHUB_OWNER: "octocat",
  GITHUB_REPO: "octocat",
  COMMITS_PER_DAY: "2",
  GITHUB_TOKEN: "token",
  TRIGGER_SECRET: "super-secret",
};

type WorkerRequest = Parameters<typeof worker.fetch>[0];

async function call(
  path: string,
  init: RequestInit = {},
  env: Env = configured,
): Promise<Response> {
  const request = new Request(
    `https://larp.test${path}`,
    init,
  ) as WorkerRequest;
  return worker.fetch(request, env);
}

describe("worker routes", () => {
  test("serves a JSON service summary at the root", async () => {
    const response = await call("/");
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(body.service).toBe("gitlarp");
    expect(body.satire).toBe(true);
    expect(body.configured).toBe(true);
    expect(body.config).toMatchObject({
      owner: "octocat",
      repo: "octocat",
      commitsPerDay: 2,
      startAt: null,
      pending: false,
    });
  });

  test("reports configuration problems at the root", async () => {
    const response = await call("/", {}, {});
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(body.configured).toBe(false);
    expect(body.config).toBeNull();
    expect(String(body.error)).toContain("GITHUB_OWNER is required");
  });

  test("reports health without leaking configuration", async () => {
    const response = await call("/health", {}, {});
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.configured).toBe(false);
    expect(body.tokenConfigured).toBe(false);
    expect(body.manualTriggerConfigured).toBe(false);
    expect(body.cron).toBe("17 9 * * *");
  });

  test("reports the start gate on /health", async () => {
    const response = await call(
      "/health",
      {},
      { ...configured, START_DATE: "2099-01-01" },
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(body.startAt).toBe("2099-01-01T00:00:00.000Z");
    expect(body.pending).toBe(true);
    expect(body.secondsUntilStart as number).toBeGreaterThan(0);
  });

  test("previews commits without writing", async () => {
    const response = await call("/preview?commits=2");
    const body = (await response.json()) as {
      dryRun: boolean;
      skipped: boolean;
      commits: Array<{ message: string; sha: string | null }>;
    };

    expect(response.status).toBe(200);
    expect(body.dryRun).toBe(true);
    expect(body.skipped).toBe(false);
    expect(body.commits).toHaveLength(2);
    expect(body.commits.every((commit) => commit.sha === null)).toBe(true);
  });

  test("rejects an invalid preview count", async () => {
    const response = await call("/preview?commits=999");
    expect(response.status).toBe(400);
  });

  test("skips a preview while START_DATE is in the future", async () => {
    const response = await call(
      "/preview",
      {},
      { ...configured, START_DATE: "2099-01-01" },
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(body.skipped).toBe(true);
    expect(body.commits).toEqual([]);
    expect(String(body.reason)).toContain("2099-01-01T00:00:00.000Z");
  });

  test("force overrides the start gate on a preview", async () => {
    const response = await call(
      "/preview?force=1&commits=2",
      {},
      { ...configured, START_DATE: "2099-01-01" },
    );
    const body = (await response.json()) as {
      skipped: boolean;
      commits: unknown[];
    };

    expect(body.skipped).toBe(false);
    expect(body.commits).toHaveLength(2);
  });

  test("rejects an invalid START_DATE", async () => {
    const response = await call(
      "/preview",
      {},
      { ...configured, START_DATE: "someday" },
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(500);
    expect(JSON.stringify(body.issues)).toContain("START_DATE must be");
  });

  test("refuses manual writes without a configured secret", async () => {
    const response = await call(
      "/larp",
      { method: "POST" },
      { ...configured, TRIGGER_SECRET: undefined },
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(403);
    expect(body.error).toBe("Manual triggers are disabled");
  });

  test("refuses a wrong bearer token", async () => {
    const response = await call("/larp", {
      method: "POST",
      headers: { authorization: "Bearer wrong" },
    });

    expect(response.status).toBe(401);
  });

  test("accepts the bearer token and reaches the write path", async () => {
    const response = await call(
      "/larp",
      { method: "POST", headers: { authorization: "Bearer super-secret" } },
      { ...configured, GITHUB_TOKEN: undefined },
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(500);
    expect(JSON.stringify(body.issues)).toContain("GITHUB_TOKEN is not set");
  });

  test("accepts the X-Larp-Secret header", async () => {
    const response = await call(
      "/larp",
      { method: "POST", headers: { "x-larp-secret": "super-secret" } },
      { ...configured, GITHUB_TOKEN: undefined },
    );

    expect(response.status).toBe(500);
  });

  test("allows an unauthenticated dry run", async () => {
    const response = await call("/larp?dryRun=1", { method: "POST" });
    const body = (await response.json()) as {
      dryRun: boolean;
      commits: unknown[];
    };

    expect(response.status).toBe(200);
    expect(body.dryRun).toBe(true);
    expect(body.commits).toHaveLength(2);
  });

  test("never reaches the write path before START_DATE", async () => {
    const response = await call(
      "/larp",
      { method: "POST", headers: { authorization: "Bearer super-secret" } },
      { ...configured, GITHUB_TOKEN: undefined, START_DATE: "2099-01-01" },
    );
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(body.skipped).toBe(true);
    expect(body.commits).toEqual([]);
  });

  test("rejects the wrong method and unknown routes", async () => {
    expect((await call("/", { method: "POST" })).status).toBe(405);
    expect((await call("/larp")).status).toBe(405);
    expect((await call("/nope")).status).toBe(404);
  });

  test("runs the scheduled handler in dry-run mode", async () => {
    const controller = {
      scheduledTime: Date.parse("2026-12-03T09:17:00.000Z"),
      cron: "17 9 * * *",
      noRetry: () => {},
    } as ScheduledController;

    await expect(
      worker.scheduled(controller, { ...configured, DRY_RUN: "true" }),
    ).resolves.toBeUndefined();
  });
});
