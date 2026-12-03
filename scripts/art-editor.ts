import { fileURLToPath } from "node:url";
import { fetchCalendarRange } from "../src/art/calendar";

const HTML_PATH = fileURLToPath(new URL("../web/art-editor.html", import.meta.url));
const DEFAULT_PORT = 8787;

interface EditorConfig {
  owner: string | null;
  repo: string;
  streak: number;
  levels: string | null;
  start: string | null;
  text: string | null;
  hasToken: boolean;
}

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

function readConfig(): EditorConfig {
  const rawStreak = Number(clean(process.env.COMMITS_PER_DAY) ?? "1");
  const streak = Number.isInteger(rawStreak) && rawStreak >= 0 && rawStreak <= 500
    ? rawStreak
    : 1;

  return {
    owner: clean(process.env.GITHUB_OWNER) ?? null,
    repo: clean(process.env.ART_REPO) ?? "gitlarp-canvas",
    streak,
    levels: clean(process.env.ART_LEVELS) ?? null,
    start: clean(process.env.ART_START_DATE) ?? null,
    text: clean(process.env.ART_TEXT) ?? null,
    hasToken: Boolean(clean(process.env.GITHUB_TOKEN)),
  };
}

function json(data: unknown, status = 200): Response {
  return Response.json(data, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime());
}

function parsePort(argv: string[]): number | null {
  let port = Number(clean(process.env.PORT) ?? DEFAULT_PORT);

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string;
    if (arg === "--port" || arg === "-p") {
      const next = argv[index + 1];
      if (!next) return null;
      port = Number(next);
      index += 1;
    } else if (arg.startsWith("--port=")) {
      port = Number(arg.slice("--port=".length));
    }
  }

  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

function openBrowser(url: string): void {
  const command = process.platform === "darwin"
    ? ["open", url]
    : process.platform === "win32"
      ? ["cmd", "/c", "start", "", url]
      : ["xdg-open", url];

  try {
    Bun.spawn(command, { stdout: "ignore", stderr: "ignore" }).exited.catch(() => {});
  } catch {
    // No browser on this machine; the URL is printed below.
  }
}

const HELP = `gitlarp art editor - design a contribution-graph drawing in the browser

Usage: bun run editor [--port 8787] [--no-open]

Reads GITHUB_TOKEN, GITHUB_OWNER and the ART_* settings from .env.
It serves only on 127.0.0.1 and never sends the token to the browser.

Options
  --port, -p <port>  Port to listen on (default 8787, or PORT in .env)
  --no-open          Do not try to open a browser automatically
  --help, -h         Show this help
`;

export async function startEditor(argv: string[]): Promise<void> {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(HELP);
    return;
  }

  const port = parsePort(argv);
  if (port === null) {
    console.error("error: --port must be an integer between 1 and 65535.");
    return;
  }

  const config = readConfig();
  const token = clean(process.env.GITHUB_TOKEN);
  const owner = clean(process.env.GITHUB_OWNER);
  const apiBase = clean(process.env.GITHUB_API_URL) ?? "https://api.github.com";

  let server: ReturnType<typeof Bun.serve>;
  try {
    server = Bun.serve({
      hostname: "127.0.0.1",
      port,
      async fetch(request) {
        const url = new URL(request.url);

        if (url.pathname === "/" || url.pathname === "/index.html" || url.pathname === "/art-editor.html") {
          return new Response(Bun.file(HTML_PATH), {
            headers: {
              "content-type": "text/html; charset=utf-8",
              "cache-control": "no-store",
            },
          });
        }

        if (url.pathname === "/favicon.ico") {
          return new Response(null, { status: 204 });
        }

        if (url.pathname === "/api/config") {
          return json(config);
        }

        if (url.pathname === "/api/calendar") {
          if (!token || !owner) {
            return json(
              { error: "GITHUB_TOKEN and GITHUB_OWNER must be set in .env to load a live calendar." },
              400,
            );
          }

          const fromParam = url.searchParams.get("from") ?? "";
          const toParam = url.searchParams.get("to") ?? "";

          if (!isIsoDate(fromParam) || !isIsoDate(toParam)) {
            return json({ error: "from and to must be YYYY-MM-DD dates." }, 400);
          }

          const from = new Date(`${fromParam}T00:00:00Z`);
          const to = new Date(`${toParam}T00:00:00Z`);

          if (from.getTime() > to.getTime()) {
            return json({ error: "from must be before to." }, 400);
          }

          if (to.getTime() - from.getTime() > 5 * 366 * 86_400_000) {
            return json({ error: "That range is too large. Keep it under five years." }, 400);
          }

          try {
            const calendar = await fetchCalendarRange({
              token,
              login: owner,
              from,
              to,
              apiBase,
            });
            return json({
              owner,
              from: fromParam,
              to: toParam,
              days: Object.fromEntries(calendar),
            });
          } catch (error) {
            return json(
              { error: error instanceof Error ? error.message : String(error) },
              502,
            );
          }
        }

        return new Response("Not found", { status: 404 });
      },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error(`error: could not start the editor on port ${port}: ${detail}`);
    console.error("Try a different port, for example: bun run editor --port 8788");
    return;
  }

  const url = `http://127.0.0.1:${server.port}/`;
  console.log("");
  console.log("  gitlarp art editor");
  console.log(`  ${url}`);
  console.log(
    config.hasToken && config.owner
      ? `  calendar  live for @${config.owner}`
      : "  calendar  static (set GITHUB_TOKEN and GITHUB_OWNER in .env)",
  );
  console.log(`  streak    ${config.streak} commit(s)/day`);
  console.log("  ctrl-c to stop");
  console.log("");

  if (!argv.includes("--no-open") && !process.env.CI) {
    openBrowser(url);
  }

  await new Promise<void>((resolve) => {
    const stop = () => {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      server.stop(true);
      resolve();
    };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
  });
}

if (import.meta.main) {
  startEditor(process.argv.slice(2)).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
