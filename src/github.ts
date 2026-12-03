export interface RepoRef {
  owner: string;
  repo: string;
}

export interface HeadState {
  branch: string;
  commitSha: string | null;
  treeSha: string | null;
}

export interface CommitIdentity {
  name: string;
  email: string;
}

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly hint?: string,
    readonly details?: string,
  ) {
    super(message);
    this.name = "GitHubError";
  }
}

export function githubHeaders(token: string): Record<string, string> {
  return {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${token}`,
    "user-agent": "gitlarp (+https://github.com/0x15BA88FF/gitlarp)",
    "x-github-api-version": "2022-11-28",
  };
}

function hintForStatus(status: number, body: string): string | undefined {
  if (status === 401) {
    return "GITHUB_TOKEN is invalid or expired. Create a fresh fine-grained token.";
  }
  if (status === 403) {
    if (/rate limit/i.test(body)) {
      return "GitHub rate limit hit. Wait for the reset window and try again.";
    }
    return "The token is missing Contents: Read and write access, or the repository is not selected for this token.";
  }
  if (status === 404) {
    return "Repository or branch not found. Check the owner, repo, and the token's repository access.";
  }
  if (status === 422) {
    return "GitHub rejected the request. Check for branch protection rules.";
  }
  return undefined;
}

export async function toGitHubError(
  response: Response,
  action: string,
  subject: string,
): Promise<GitHubError> {
  let body = "";
  try {
    body = await response.text();
  } catch {}

  const requestId = response.headers.get("x-github-request-id");
  const details = [
    body.slice(0, 1000),
    requestId ? `request id: ${requestId}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return new GitHubError(
    `GitHub ${action} failed for "${subject}" with HTTP ${response.status}.`,
    response.status,
    hintForStatus(response.status, body),
    details || undefined,
  );
}

export interface GitHubReader {
  defaultBranch(): Promise<string>;
  identity(): Promise<CommitIdentity>;
  head(branch: string): Promise<HeadState>;
}

interface RepoResponse {
  default_branch: string;
}

interface RefResponse {
  object: { sha: string };
}

interface CommitResponse {
  sha: string;
  tree: { sha: string };
}

interface UserResponse {
  login: string;
  id: number;
  name: string | null;
  email: string | null;
}

export class GitHubRest implements GitHubReader {
  readonly #token: string;
  readonly #owner: string;
  readonly #repo: string;
  readonly #apiBase: string;
  readonly #override?: CommitIdentity;
  #identity: CommitIdentity | null = null;

  constructor(options: {
    token: string;
    owner: string;
    repo: string;
    apiBase: string;
    identity?: CommitIdentity;
  }) {
    this.#token = options.token;
    this.#owner = options.owner;
    this.#repo = options.repo;
    this.#apiBase = options.apiBase.replace(/\/+$/, "");
    this.#override = options.identity;
    this.#identity = options.identity ?? null;
  }

  get subject(): string {
    return `${this.#owner}/${this.#repo}`;
  }

  #url(path: string): string {
    return `${this.#apiBase}/repos/${encodeURIComponent(this.#owner)}/${encodeURIComponent(this.#repo)}${path}`;
  }

  async #get<T>(url: string, action: string): Promise<T> {
    const response = await fetch(url, { headers: githubHeaders(this.#token) });
    if (!response.ok) throw await toGitHubError(response, action, this.subject);
    return (await response.json()) as T;
  }

  async defaultBranch(): Promise<string> {
    const data = await this.#get<RepoResponse>(
      this.#url(""),
      "repository read",
    );
    return data.default_branch;
  }

  async identity(): Promise<CommitIdentity> {
    if (this.#identity) return this.#identity;

    const data = await this.#get<UserResponse>(
      `${this.#apiBase}/user`,
      "identity read",
    );
    this.#identity = {
      name: data.name ?? data.login,
      email: data.email ?? `${data.id}+${data.login}@users.noreply.github.com`,
    };

    return this.#identity;
  }

  async head(branch: string): Promise<HeadState> {
    const response = await fetch(
      this.#url(`/git/ref/heads/${encodeURIComponent(branch)}`),
      {
        headers: githubHeaders(this.#token),
      },
    );

    if (response.status === 404) {
      return { branch, commitSha: null, treeSha: null };
    }
    if (response.status === 409) {
      // GitHub returns 409 "Git Repository is empty." for the first ref read
      // in a brand-new repository. That is not an error: the first push will
      // create the branch.
      const body = await response.clone().text();
      if (/repository is empty/i.test(body)) {
        return { branch, commitSha: null, treeSha: null };
      }
    }
    if (!response.ok)
      throw await toGitHubError(response, "ref read", `heads/${branch}`);

    const ref = (await response.json()) as RefResponse;
    const commit = await this.#get<CommitResponse>(
      this.#url(`/git/commits/${ref.object.sha}`),
      "commit read",
    );

    return { branch, commitSha: commit.sha, treeSha: commit.tree.sha };
  }

  get identityOverride(): CommitIdentity | undefined {
    return this.#override;
  }
}

export function gitBaseFor(apiBase: string): string {
  const trimmed = apiBase.replace(/\/+$/, "");
  if (/^https?:\/\/api\.github\.com$/i.test(trimmed))
    return "https://github.com";
  return trimmed.replace(/\/api\/v3$/i, "");
}
