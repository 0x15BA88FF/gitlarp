import {
  readArtSettings,
  type ArtEnv,
  type ArtOverrides,
} from "../src/art/config";
import {
  fetchCalendarRange,
  isoDay,
  planWork,
  scaleLevels,
  CalendarError,
} from "../src/art/calendar";
import { ArtError } from "../src/art/grid";
import { buildPlan, DAY_MS } from "../src/art/plan";
import { renderCalendar, renderPlan, renderWork } from "../src/art/render";
import {
  commitsFromWork,
  DEFAULT_BATCH_SIZE,
  MAX_BATCH_SIZE,
  pushArtCommits,
} from "../src/art/apply";
import { PushError } from "../src/git/push";
import { gitBaseFor, GitHubRest, GitHubError } from "../src/github";
import { startEditor } from "./art-editor";

type Command =
  | "graph"
  | "plan"
  | "preview"
  | "apply"
  | "refresh"
  | "editor"
  | "help";

interface Flags {
  command: Command;
  from?: string;
  to?: string;
  yes: boolean;
  autoLevels: boolean;
  batch?: number;
  overrides: ArtOverrides;
}

function parseArgs(argv: string[]): Flags {
  const flags: Flags = {
    command: "help",
    yes: false,
    autoLevels: false,
    overrides: {},
  };

  const positional = argv.filter((arg) => !arg.startsWith("-"));
  const first = positional[0];
  if (
    first === "graph" ||
    first === "plan" ||
    first === "preview" ||
    first === "apply" ||
    first === "refresh" ||
    first === "editor"
  ) {
    flags.command = first;
  } else if (first === undefined || first === "help") {
    flags.command = "help";
  } else {
    throw new ArtError(
      `Unknown command ${JSON.stringify(first)}. Try: graph, plan, preview, apply, refresh, editor.`,
    );
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] as string;
    const next = (): string => {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("-")) {
        throw new ArtError(`${arg} needs a value.`);
      }
      i += 1;
      return value;
    };

    switch (arg) {
      case "--yes":
      case "-y":
        flags.yes = true;
        break;
      case "--auto-levels":
        flags.autoLevels = true;
        break;
      case "--from":
        flags.from = next();
        break;
      case "--to":
        flags.to = next();
        break;
      case "--text":
        flags.overrides.text = next();
        break;
      case "--grid":
        flags.overrides.grid = next();
        break;
      case "--start":
        flags.overrides.start = next();
        break;
      case "--levels":
        flags.overrides.levels = next();
        break;
      case "--batch": {
        const value = Number(next());
        if (
          !Number.isInteger(value) ||
          value < 1 ||
          value > MAX_BATCH_SIZE
        ) {
          throw new ArtError(
            `--batch must be an integer between 1 and ${MAX_BATCH_SIZE}.`,
          );
        }
        flags.batch = value;
        break;
      }
      case "--repo":
        flags.overrides.repo = next();
        break;
      case "--branch":
        flags.overrides.branch = next();
        break;
      default:
        break;
    }
  }

  return flags;
}

const HELP = `gitlarp art - draw on a contribution graph with backdated commits

Usage: bun run art <command> [options]

Commands
  graph      Show the contribution graph as it is now
  plan       Show the drawing, its dates, and what it would cost
  preview    Show before and after, and exactly what would be pushed
  apply      Push the missing commits in batches (asks first unless --yes)
  refresh    Re-read the graph and push only what is missing, in batches
  editor     Open the browser editor with a live profile preview

Options
  --text <string>     Draw text through the built-in font
  --grid <drawing>    Draw a grid; rows separated by "|"
  --start <date>      Calendar date of the top-left cell (YYYY-MM-DD)
  --levels <ramp>     Commits per shade, e.g. "0,2,7,12,18"
  --batch <n>         Commits per push (default 500, max 1000)
  --repo <name>       Canvas repo under GITHUB_OWNER
  --branch <name>     Branch to push to
  --from, --to        Date range for "graph" (defaults to the drawing's window)
  --auto-levels       Raise the ramp so the drawing clears existing activity
  --yes, -y           Skip the confirmation prompt on apply/refresh

Settings come from .env; flags override them. Commits can only be added, never
removed, so read "preview" before "apply".

Very large pushes are split into separate pushes because GitHub can silently
index only the newest commits of a huge push. "refresh" is the safe re-run: it
adds only the days the live graph is still missing.
`;

function parseDate(value: string, label: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new ArtError(
      `${label} must be YYYY-MM-DD, got ${JSON.stringify(value)}.`,
    );
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    throw new ArtError(`${label} is not a real date: ${value}.`);
  }
  return date;
}

async function confirm(question: string): Promise<boolean> {
  process.stdout.write(`${question} [y/N] `);
  const line = await new Promise<string>((resolve) => {
    process.stdin.once("data", (chunk: Buffer) => resolve(chunk.toString()));
  });
  return /^y(es)?$/i.test(line.trim());
}

async function main(): Promise<number> {
  const flags = parseArgs(process.argv.slice(2));

  if (flags.command === "help") {
    console.log(HELP);
    return 0;
  }

  if (flags.command === "editor") {
    await startEditor(process.argv.slice(2));
    return 0;
  }

  const settings = readArtSettings(process.env as ArtEnv, flags.overrides);
  const plan = settings.plan;

  if (flags.command === "plan") {
    console.log(
      renderPlan(plan, {
        source: settings.source,
        requestedStart: settings.requestedStart,
      }),
    );
    console.log(
      `${plan.totalCommits} commits if the window is empty. Run "preview" to account for what is already there.\n`,
    );
    return 0;
  }

  const from = flags.from ? parseDate(flags.from, "--from") : plan.startAt;
  const to = flags.to ? parseDate(flags.to, "--to") : plan.endAt;

  const calendar = await fetchCalendarRange({
    token: settings.token,
    login: settings.owner,
    from: new Date(from.getTime() - DAY_MS),
    to: new Date(to.getTime() + DAY_MS),
    apiBase: settings.apiBase,
  });

  if (flags.command === "graph") {
    console.log(
      renderCalendar({
        from,
        to,
        calendar,
        title: `${settings.owner}'s graph`,
      }),
    );
    return 0;
  }

  let effective = plan;
  if (flags.autoLevels) {
    const peak = Math.max(
      ...[...Array(plan.totalDays).keys()].map(
        (index) =>
          calendar.get(
            isoDay(new Date(plan.startAt.getTime() + index * DAY_MS)),
          ) ?? 0,
      ),
      0,
    );
    const scaled = scaleLevels(settings.levels, peak);
    if (scaled.join(",") !== settings.levels.join(",")) {
      console.log(
        `auto-levels: existing peak is ${peak}, raising the ramp from ${settings.levels.join(",")} to ${scaled.join(",")}\n`,
      );
      effective = buildPlan({
        grid: settings.grid,
        startAt: settings.requestedStart,
        levels: scaled,
      });
    }
  }

  const work = planWork(effective, calendar);
  console.log(
    renderWork(effective, work, calendar, { source: settings.source }),
  );

  if (flags.command === "preview") {
    console.log(
      work.totalCommits > 0
        ? `Run "bun run art apply" to push ${work.totalCommits} commits in batches.\n`
        : "Nothing to push.\n",
    );
    return 0;
  }

  const repairing = flags.command === "refresh";

  if (work.totalCommits === 0) {
    console.log(
      repairing
        ? "The graph already matches the drawing; nothing to refresh."
        : "Nothing to push; the drawing already matches the graph.",
    );
    return 0;
  }

  const batchSize = flags.batch ?? DEFAULT_BATCH_SIZE;
  const targetLabel = `${settings.owner}/${settings.repo}`;
  if (!flags.yes) {
    const question = repairing
      ? `Push the ${work.totalCommits} missing commits in ${Math.ceil(work.totalCommits / batchSize)} batches to ${targetLabel}? This only adds the shortfall; it does not re-push indexed commits.`
      : `Push ${work.totalCommits} commits in ${Math.ceil(work.totalCommits / batchSize)} batches to ${targetLabel}? This cannot be undone without a force-push.`;
    const ok = await confirm(question);
    if (!ok) {
      console.log("Nothing pushed.");
      return 1;
    }
  }

  const rest = new GitHubRest({
    token: settings.token,
    owner: settings.owner,
    repo: settings.repo,
    apiBase: settings.apiBase,
    identity: settings.identity,
  });

  const branch = settings.branch ?? (await rest.defaultBranch());
  const head = await rest.head(branch);
  const identity = await rest.identity();
  const commits = commitsFromWork(work);

  console.log(
    `Pushing ${commits.length} commits in ${Math.ceil(commits.length / batchSize)} batches of up to ${batchSize} to ${targetLabel} (${branch})...`,
  );

  const result = await pushArtCommits({
    commits,
    identity: { ...identity, date: new Date() },
    parentSha: head.commitSha,
    treeSha: head.treeSha,
    initialFile: {
      path: "README.md",
      content: canvasNote(settings.source, effective),
    },
    target: {
      gitBase: settings.gitBase ?? gitBaseFor(settings.apiBase),
      owner: settings.owner,
      repo: settings.repo,
      token: settings.token,
    },
    ref: `refs/heads/${branch}`,
    batchSize,
    onBatch: (batch) => {
      console.log(
        `  batch ${batch.index}/${batch.total}: ${batch.commits} commits, ${(batch.packBytes / 1024).toFixed(0)} KiB, ${batch.status.join(" | ")}`,
      );
    },
  });

  console.log(
    `Done. ${result.commitCount} commits pushed in ${result.batchCount} batches; ${branch} is now ${result.tipSha}.`,
  );
  console.log(
    "GitHub indexes each batch as its own push. Give the graph a few minutes to catch up, then run \"bun run art preview\".",
  );
  return 0;
}

function canvasNote(
  source: string,
  plan: ReturnType<typeof buildPlan>,
): string {
  return [
    "# gitlarp canvas",
    "",
    "This repository exists so a contribution graph can be used as a drawing surface.",
    "Every commit here is empty and automated. None of it is work.",
    "",
    `Drawing: ${source}`,
    `Window: ${isoDay(plan.startAt)} to ${isoDay(plan.endAt)}`,
    "",
    "Source: https://github.com/0x15BA88FF/gitlarp",
    "",
  ].join("\n");
}

try {
  process.exit(await main());
} catch (error) {
  if (error instanceof ArtError || error instanceof CalendarError) {
    console.error(`error: ${error.message}`);
  } else if (error instanceof PushError) {
    console.error(`push failed: ${error.message}`);
    if (error.detail) console.error(error.detail);
  } else if (error instanceof GitHubError) {
    console.error(`github: ${error.message}`);
    if (error.hint) console.error(error.hint);
  } else {
    console.error(error);
  }
  process.exit(1);
}
