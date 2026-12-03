import {
  ConfigError,
  CRON_SCHEDULE,
  readConfig,
  startStatus,
  type LarpConfig,
} from "./config";
import { PushError } from "./git/push";
import { GitHubError } from "./github";
import { LarpError, runLarp, type RunResult } from "./larp";
import type { Env } from "./types";

const ROUTES = ["GET /", "GET /health", "GET /preview", "POST /larp"];

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

function json(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders },
  });
}

function describeError(error: unknown): Record<string, unknown> {
  if (error instanceof ConfigError) {
    return { error: "Invalid configuration", issues: error.issues };
  }

  if (error instanceof RangeError) {
    return { error: error.message };
  }

  if (error instanceof PushError) {
    return { error: error.message, status: error.status, hint: error.detail };
  }

  if (error instanceof GitHubError) {
    return {
      error: error.message,
      status: error.status,
      hint: error.hint,
      details: error.details,
    };
  }

  if (error instanceof LarpError) {
    return { error: error.message, cause: describeError(error.originalError) };
  }

  if (error instanceof Error) {
    return { error: error.message };
  }

  return { error: String(error) };
}

function statusFor(error: unknown): number {
  if (error instanceof RangeError) return 400;
  if (error instanceof ConfigError) return 500;
  if (error instanceof GitHubError || error instanceof LarpError) return 502;
  if (error instanceof PushError)
    return error.status === 401 || error.status === 403 ? 502 : 502;
  return 500;
}

function tryReadConfig(env: Env): {
  config: LarpConfig | null;
  error: string | null;
} {
  try {
    return { config: readConfig(env), error: null };
  } catch (error) {
    return {
      config: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function parseCommitCount(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === "") return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError("commits must be a positive integer.");
  }
  return value;
}

function parseBooleanFlag(raw: string | null): boolean | undefined {
  if (raw === null || raw.trim() === "") return undefined;
  const value = raw.trim().toLowerCase();

  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;

  throw new RangeError(`Invalid boolean value "${raw}". Use 1 or 0.`);
}

function constantTimeEqual(left: string, right: string): boolean {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  let difference = leftBytes.length ^ rightBytes.length;

  for (let i = 0; i < Math.max(leftBytes.length, rightBytes.length); i += 1) {
    difference |= (leftBytes[i] ?? 0) ^ (rightBytes[i] ?? 0);
  }

  return difference === 0;
}

function isAuthorized(request: Request, secret: string | undefined): boolean {
  if (!secret) return false;

  const authorization = request.headers.get("authorization");
  const fallback = request.headers.get("x-larp-secret") ?? "";
  const match = authorization
    ? /^Bearer\s+(.+)$/i.exec(authorization.trim())
    : null;
  const provided = (match?.[1] ?? (authorization || fallback)).trim();

  return constantTimeEqual(provided, secret);
}

function logResult(event: string, result: RunResult): void {
  console.log(
    JSON.stringify({
      event,
      dryRun: result.dryRun,
      skipped: result.skipped,
      startAt: result.startAt,
      repo: result.repo,
      count: result.commits.length,
      requests: result.requests,
      tipSha: result.tipSha,
      durationMs: result.durationMs,
    }),
  );
}

function methodNotAllowed(method: string): Response {
  return json({ error: `Method not allowed. Use ${method}.` }, 405, {
    allow: method,
  });
}

function unauthorized(config: LarpConfig): Response {
  if (config.triggerSecret) {
    return json(
      {
        error: "Unauthorized",
        hint: "Send `Authorization: Bearer <TRIGGER_SECRET>` or `X-Larp-Secret: <TRIGGER_SECRET>`.",
      },
      401,
    );
  }

  return json(
    {
      error: "Manual triggers are disabled",
      hint: "Set TRIGGER_SECRET in .env and redeploy, or use `?dryRun=1`.",
    },
    403,
  );
}

export default {
  async scheduled(controller, env): Promise<void> {
    try {
      const config = readConfig(env);
      const result = await runLarp(config, {
        trigger: "cron",
        now: new Date(controller.scheduledTime),
      });
      logResult(
        result.skipped ? "gitlarp.cron.skipped" : "gitlarp.cron",
        result,
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "gitlarp.cron.failed",
          ...describeError(error),
        }),
      );
      throw error;
    }
  },

  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname === "/" ? "/" : url.pathname.replace(/\/+$/, "");

    try {
      if (path === "/") {
        if (request.method !== "GET") return methodNotAllowed("GET");

        const { config, error } = tryReadConfig(env);
        const start = config ? startStatus(config) : null;

        return json({
          service: "gitlarp",
          mode: "streak",
          satire: true,
          source: "https://github.com/0x15BA88FF/gitlarp",
          cron: `${CRON_SCHEDULE} UTC`,
          routes: ROUTES,
          configured: config !== null,
          error,
          config: config
            ? {
                owner: config.owner,
                repo: config.repo,
                branch: config.branch ?? null,
                commitsPerDay: config.commitsPerDay,
                startAt: start?.startAt ?? null,
                pending: start?.pending ?? false,
                dryRun: config.dryRun,
                tokenConfigured: Boolean(config.token),
                manualTriggerConfigured: Boolean(config.triggerSecret),
              }
            : null,
        });
      }

      if (path === "/health") {
        if (request.method !== "GET") return methodNotAllowed("GET");

        const { config, error } = tryReadConfig(env);
        const start = config ? startStatus(config) : null;

        return json({
          ok: true,
          service: "gitlarp",
          time: new Date().toISOString(),
          cron: CRON_SCHEDULE,
          configured: config !== null,
          startAt: start?.startAt ?? null,
          pending: start?.pending ?? false,
          secondsUntilStart: start?.secondsUntilStart ?? 0,
          tokenConfigured: Boolean(config?.token),
          manualTriggerConfigured: Boolean(config?.triggerSecret),
          issues: error ? [error] : [],
        });
      }

      if (path === "/preview") {
        if (request.method !== "GET") return methodNotAllowed("GET");

        const config = readConfig(env);
        return json(
          await runLarp(config, {
            trigger: "manual",
            dryRun: true,
            commits: parseCommitCount(url.searchParams.get("commits")),
            force: parseBooleanFlag(url.searchParams.get("force")),
          }),
        );
      }

      if (path === "/larp") {
        if (request.method !== "POST") return methodNotAllowed("POST");

        const config = readConfig(env);
        const dryRun =
          parseBooleanFlag(url.searchParams.get("dryRun")) ?? config.dryRun;

        if (!dryRun && !isAuthorized(request, config.triggerSecret)) {
          return unauthorized(config);
        }

        const result = await runLarp(config, {
          trigger: "manual",
          dryRun,
          commits: parseCommitCount(url.searchParams.get("commits")),
          force: parseBooleanFlag(url.searchParams.get("force")),
        });

        logResult(
          result.skipped ? "gitlarp.manual.skipped" : "gitlarp.manual",
          result,
        );
        return json(result);
      }

      return json({ error: "Not found", routes: ROUTES }, 404);
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "gitlarp.request.failed",
          method: request.method,
          path,
          ...describeError(error),
        }),
      );
      return json({ ok: false, ...describeError(error) }, statusFor(error));
    }
  },
} satisfies ExportedHandler<Env>;
