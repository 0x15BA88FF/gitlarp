import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

const VAR_KEYS = [
  "GITHUB_OWNER",
  "GITHUB_REPO",
  "GITHUB_BRANCH",
  "GITHUB_API_URL",
  "GITHUB_GIT_URL",
  "COMMITS_PER_DAY",
  "START_DATE",
  "LARP_MESSAGES",
  "DRY_RUN",
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
] as const;

const SECRET_KEYS = ["GITHUB_TOKEN", "TRIGGER_SECRET"] as const;

function read(key: string): string | undefined {
  const value = process.env[key]?.trim();
  return value ? value : undefined;
}

const PLACEHOLDER_VALUES: Record<string, string> = {
  GITHUB_OWNER: "your-username",
  GITHUB_TOKEN: "github_pat_replace_me",
  TRIGGER_SECRET: "change-me-to-something-long",
};

for (const [key, placeholder] of Object.entries(PLACEHOLDER_VALUES)) {
  if (read(key) === placeholder) {
    console.error(
      `${key} still has the placeholder value from .env.example. Edit .env before deploying.`,
    );
    process.exit(1);
  }
}

const owner = read("GITHUB_OWNER");
if (!owner) {
  console.error(
    "GITHUB_OWNER is not set. Copy .env.example to .env and fill in your GitHub username.",
  );
  process.exit(1);
}

const secrets: Record<string, string> = {};
for (const key of SECRET_KEYS) {
  const value = read(key);
  if (value !== undefined) secrets[key] = value;
}

if (!secrets.GITHUB_TOKEN) {
  console.warn(
    "warning: GITHUB_TOKEN is not set. The deploy will succeed, but the cron will not be able to write.",
  );
}

const wranglerArgs = ["deploy", ...process.argv.slice(2)];

for (const key of VAR_KEYS) {
  const value = read(key);
  if (value !== undefined) wranglerArgs.push("--var", `${key}:${value}`);
}

let tempDir: string | undefined;
if (Object.keys(secrets).length > 0) {
  tempDir = mkdtempSync(join(tmpdir(), "gitlarp-deploy-"));
  const secretsPath = join(tempDir, "secrets.json");
  writeFileSync(secretsPath, JSON.stringify(secrets), { mode: 0o600 });
  wranglerArgs.push("--secrets-file", secretsPath);
}

const repo = read("GITHUB_REPO") ?? owner;
console.log(`Deploying the streak job to ${owner}/${repo}`);
console.log(`  commits/day: ${read("COMMITS_PER_DAY") ?? "1"}`);
console.log(`  start:       ${read("START_DATE") ?? "immediately"}`);
console.log(`  dry run:     ${read("DRY_RUN") ?? "false"}`);
console.log(`  secrets:     ${Object.keys(secrets).join(", ") || "none"}`);

const localBin = join(root, "node_modules", ".bin");
const path = process.env.PATH ? `${localBin}:${process.env.PATH}` : localBin;

let exitCode = 1;

try {
  const child = Bun.spawn(["wrangler", ...wranglerArgs], {
    cwd: root,
    env: { ...process.env, PATH: path },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });

  exitCode = await child.exited;
} finally {
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
}

process.exit(exitCode);
