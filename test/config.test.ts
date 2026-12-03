import { describe, expect, test } from "bun:test";
import {
  assertWritable,
  ConfigError,
  DEFAULT_COMMITS_PER_DAY,
  readConfig,
  startStatus
} from "../src/config";
import { DEFAULT_MESSAGES } from "../src/messages";

describe("readConfig", () => {
  test("uses sensible defaults", () => {
    const config = readConfig({ GITHUB_OWNER: "octocat" });

    expect(config.owner).toBe("octocat");
    expect(config.repo).toBe("octocat");
    expect(config.branch).toBeUndefined();
    expect(config.commitsPerDay).toBe(DEFAULT_COMMITS_PER_DAY);
    expect(config.dryRun).toBe(false);
    expect(config.apiBase).toBe("https://api.github.com");
    expect(config.messages).toEqual([...DEFAULT_MESSAGES]);
  });

  test("accepts overrides and trims values", () => {
    const config = readConfig({
      GITHUB_OWNER: "  octocat  ",
      GITHUB_REPO: " profile ",
      GITHUB_BRANCH: " main ",
      COMMITS_PER_DAY: "7",
      DRY_RUN: "true",
      GITHUB_API_URL: "https://github.example.test/api/v3/",
      TRIGGER_SECRET: " super-secret "
    });

    expect(config.owner).toBe("octocat");
    expect(config.repo).toBe("profile");
    expect(config.branch).toBe("main");
    expect(config.commitsPerDay).toBe(7);
    expect(config.dryRun).toBe(true);
    expect(config.apiBase).toBe("https://github.example.test/api/v3");
    expect(config.triggerSecret).toBe("super-secret");
  });

  test("parses custom messages separated by commas or newlines", () => {
    const config = readConfig({
      GITHUB_OWNER: "octocat",
      LARP_MESSAGES: "feat: one,fix: two\ndocs: three"
    });

    expect(config.messages).toEqual(["feat: one", "fix: two", "docs: three"]);
  });

  test("keeps default messages when the override is blank", () => {
    const config = readConfig({ GITHUB_OWNER: "octocat", LARP_MESSAGES: "   " });
    expect(config.messages).toEqual([...DEFAULT_MESSAGES]);
  });

  test("requires an owner", () => {
    expect(() => readConfig({})).toThrow(ConfigError);
  });

  test("rejects out-of-range commit counts", () => {
    for (const count of ["0", "501", "nope", "1.5"]) {
      expect(() => readConfig({ GITHUB_OWNER: "octocat", COMMITS_PER_DAY: count })).toThrow(ConfigError);
    }
  });

  test("rejects partial author identity", () => {
    expect(() =>
      readConfig({ GITHUB_OWNER: "octocat", GIT_AUTHOR_NAME: "Octo Cat" })
    ).toThrow(ConfigError);
  });

  test("accepts a complete author identity", () => {
    const config = readConfig({
      GITHUB_OWNER: "octocat",
      GIT_AUTHOR_NAME: "Octo Cat",
      GIT_AUTHOR_EMAIL: "octo@example.test"
    });

    expect(config.author).toEqual({ name: "Octo Cat", email: "octo@example.test" });
  });

  test("rejects invalid API URLs", () => {
    expect(() =>
      readConfig({ GITHUB_OWNER: "octocat", GITHUB_API_URL: "not a url" })
    ).toThrow(ConfigError);
  });
});

describe("assertWritable", () => {
  test("rejects a missing token", () => {
    expect(() => assertWritable(readConfig({ GITHUB_OWNER: "octocat" }))).toThrow(ConfigError);
  });

  test("accepts a token", () => {
    expect(() =>
      assertWritable(readConfig({ GITHUB_OWNER: "octocat", GITHUB_TOKEN: "token" }))
    ).not.toThrow();
  });
});

describe("START_DATE", () => {
  test("defaults to no start gate", () => {
    expect(readConfig({ GITHUB_OWNER: "octocat" }).startAt).toBeUndefined();
  });

  test("reads a date-only value as midnight UTC", () => {
    const config = readConfig({ GITHUB_OWNER: "octocat", START_DATE: "2027-01-01" });
    expect(config.startAt?.toISOString()).toBe("2027-01-01T00:00:00.000Z");
  });

  test("accepts a full ISO timestamp", () => {
    const config = readConfig({ GITHUB_OWNER: "octocat", START_DATE: " 2027-01-01T09:17:00Z " });
    expect(config.startAt?.toISOString()).toBe("2027-01-01T09:17:00.000Z");
  });

  test("rejects unparseable values", () => {
    for (const value of ["someday", "2027-13-45", "2027-02-30", "01/01/2027", "Jan 1 2027"]) {
      expect(() => readConfig({ GITHUB_OWNER: "octocat", START_DATE: value })).toThrow(ConfigError);
    }
  });
});

describe("startStatus", () => {
  const at = (iso: string): Date => new Date(iso);

  test("is never pending without a start date", () => {
    const config = readConfig({ GITHUB_OWNER: "octocat" });
    expect(startStatus(config, at("2026-12-03T00:00:00Z"))).toEqual({
      startAt: null,
      pending: false,
      secondsUntilStart: 0
    });
  });

  test("counts down to a future start date", () => {
    const config = readConfig({ GITHUB_OWNER: "octocat", START_DATE: "2027-01-01" });
    const status = startStatus(config, at("2026-12-31T00:00:00Z"));

    expect(status.pending).toBe(true);
    expect(status.secondsUntilStart).toBe(86_400);
  });

  test("stops being pending once the start date passes", () => {
    const config = readConfig({ GITHUB_OWNER: "octocat", START_DATE: "2027-01-01" });
    const status = startStatus(config, at("2027-01-01T00:00:00Z"));

    expect(status.pending).toBe(false);
    expect(status.secondsUntilStart).toBe(0);
  });
});
