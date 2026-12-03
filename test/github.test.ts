import { afterEach, describe, expect, test } from "bun:test";
import { GitHubError, GitHubRest } from "../src/github";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function stubResponses(...responses: Response[]): void {
  let index = 0;
  globalThis.fetch = (async () => {
    const response = responses[index];
    index += 1;
    if (!response) throw new Error("unexpected fetch");
    return response.clone();
  }) as unknown as typeof fetch;
}

function rest(): GitHubRest {
  return new GitHubRest({
    token: "token",
    owner: "octocat",
    repo: "canvas",
    apiBase: "https://api.github.com",
  });
}

describe("GitHubRest.head", () => {
  test("reads the commit and tree for an existing branch", async () => {
    stubResponses(
      jsonResponse({ object: { sha: "commit-sha" } }),
      jsonResponse({ sha: "commit-sha", tree: { sha: "tree-sha" } }),
    );

    await expect(rest().head("main")).resolves.toEqual({
      branch: "main",
      commitSha: "commit-sha",
      treeSha: "tree-sha",
    });
  });

  test("treats an empty repository as having no head", async () => {
    stubResponses(
      jsonResponse(
        { message: "Git Repository is empty.", status: "409" },
        409,
      ),
    );

    await expect(rest().head("main")).resolves.toEqual({
      branch: "main",
      commitSha: null,
      treeSha: null,
    });
  });

  test("treats a missing branch as having no head", async () => {
    stubResponses(new Response("", { status: 404 }));

    await expect(rest().head("main")).resolves.toEqual({
      branch: "main",
      commitSha: null,
      treeSha: null,
    });
  });

  test("does not hide other conflicts", async () => {
    stubResponses(
      jsonResponse({ message: "Conflict", status: "409" }, 409),
    );

    await expect(rest().head("main")).rejects.toBeInstanceOf(GitHubError);
  });
});
