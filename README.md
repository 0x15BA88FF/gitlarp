# gitlarp

**Green squares as a service.**

```text
🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛
🟩🟩⬛⬛🟩🟩⬛⬛⬛🟩⬛⬛⬛🟩⬛🟩⬛⬛⬛⬛🟩🟩⬛⬛🟩🟩🟩⬛⬛🟩🟩🟩⬛⬛
🟩⬛🟩🟩🟩🟩🟩⬛🟩🟩🟩⬛🟩🟩⬛🟩⬛⬛⬛🟩⬛⬛🟩⬛🟩⬛⬛🟩⬛🟩⬛⬛🟩⬛
🟩⬛🟩⬛⬛🟩🟩⬛🟩🟩🟩⬛🟩🟩⬛🟩⬛⬛⬛🟩🟩🟩🟩⬛🟩🟩🟩⬛⬛🟩🟩🟩⬛⬛
🟩⬛🟩🟩⬛🟩🟩⬛🟩🟩🟩⬛🟩🟩⬛🟩⬛⬛⬛🟩⬛⬛🟩⬛🟩⬛🟩⬛⬛🟩⬛⬛⬛⬛
🟩🟩⬛⬛🟩🟩⬛⬛⬛🟩🟩⬛🟩🟩⬛🟩🟩🟩⬛🟩⬛⬛🟩⬛🟩⬛⬛🟩⬛🟩⬛⬛⬛⬛
🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩🟩⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛⬛
```

gitlarp is a joke about the fact that a contribution graph is treated like a
personality test. It automates the dumbest possible version of "being
productive"

**Do not use this to misrepresent your work to anyone**, an employer, a client,
a grant committee, a bootcamp, a person deciding whether to hire you. That
stops being a joke and becomes a lie. The repo is public, the canvas repo is
public, and the commit messages are specifically designed so that nobody could
mistake this output for real effort.

## Two separate things

gitlarp is two tools that share a commit engine.

| | **Streak** | **Art** |
| :--- | :--- | :--- |
| What it does | Makes today's square green | Draws a picture across months or years |
| Where it runs | A Cloudflare Worker, daily cron | Your machine, once |
| Dates | Always today | Always backdated |
| Cloudflare resources | One worker | **None** |
| Command | `bun run deploy` | `bun run art` |
| Reversible | Yes, just stop | **No**, only by force-push |

The streak job never backdates. The art script never runs on a schedule. They
can point at different repositories and are configured independently.

## The commit engine

A commit is an empty commit: it reuses its parent's tree, so it changes no
files. The REST API would need one request per commit, which is what used to cap
a run at 40. Instead, every commit in a run is encoded into a **git packfile**
and delivered in one `git-receive-pack` push (very large art runs split this into
several batched pushes, as described below):

```text
GET  /repos/{o}/{r}                    default branch        (skipped if set)
GET  /repos/{o}/{r}/git/ref/heads/{b}  current tip
GET  /repos/{o}/{r}/git/commits/{sha}  its tree
GET  /user                             identity              (skipped if set)
POST /{o}/{r}.git/git-receive-pack     every commit, one request
```

Three to five requests, whatever the commit count. A thousand commits cost what
one commit costs:

```text
2000 commits: build 33ms, pack 180ms, pack size 314.5 KiB, 1 request
```

That is why `COMMITS_PER_DAY` goes up to 500 and why a daily streak run is one
push. The **art** commands deliberately split a large mural into separate
pushes: GitHub's contribution indexer can silently drop all but the newest
commits from a very large single push. No files are written: the streak job used
to append rows to a Markdown log, and it no longer does, because only the square
matters.

## Quick start: the streak

### 1. Install

```bash
bun install
```

### 2. Create a GitHub token

Create a **fine-grained personal access token**:

- **Resource owner:** you
- **Repository access:** only select repositories → your profile repo (`<username>/<username>`)
- **Repository permissions:** `Contents: Read and write`
- `Metadata: Read` is included automatically

If you also want to draw, add **Account permissions → Profile: Read**, so the
art script can see which days already have contributions.

### 3. Configure

```bash
cp .env.example .env
```

`.env` is gitignored and feeds `bun run dev`, `bun run deploy`, and
`bun run art`. For a streak you need very little:

```dotenv
GITHUB_OWNER=your-username
GITHUB_TOKEN=github_pat_...
COMMITS_PER_DAY=1
TRIGGER_SECRET=change-me-to-something-long
DRY_RUN=false
```

`GITHUB_REPO` defaults to `GITHUB_OWNER`, which targets the profile repo. If you
do not have one, create a **public** repo named exactly your username and
initialize it with a README.

`COMMITS_PER_DAY=1` is the default and all a streak needs. Raising it only makes
the square darker; it does not cost extra requests.

### 4. Deploy

```bash
bunx wrangler login   # first time only
bun run deploy
```

[`scripts/deploy.ts`](scripts/deploy.ts) reads `.env`, passes the plain settings
as `--var`, uploads `GITHUB_TOKEN` and `TRIGGER_SECRET` with `--secrets-file`,
and hands off to Wrangler. `ART_*` settings are deliberately **not** uploaded.

The cron trigger is in [`wrangler.jsonc`](wrangler.jsonc):

```text
17 9 * * *   # every day at 09:17 UTC
```

If you change it, update `CRON_SCHEDULE` in [`src/config.ts`](src/config.ts) so
`/health` stays honest.

### 5. Check it

```bash
curl "https://gitlarp.<your-subdomain>.workers.dev/preview"

export TRIGGER_SECRET="the-secret-you-set"
curl -X POST "https://gitlarp.<your-subdomain>.workers.dev/larp" \
  -H "Authorization: Bearer $TRIGGER_SECRET"
```

The response reports `requests`, so you can see the push cost holding flat as
you raise `commits`.

## Starting the streak on a date

`START_DATE` arms the job without starting it. Until that moment, every trigger
(cron, manual, dry run) returns `"skipped": true` and does nothing at all.

```dotenv
START_DATE=2027-01-01
```

ISO-8601 only. A bare date means midnight UTC, matching the UTC cron.
`01/01/2027`, `Jan 1 2027` and `2027-02-30` are rejected at startup rather than
quietly reinterpreted.

```bash
curl ".../health"     # { "startAt": ..., "pending": true, "secondsUntilStart": ... }
curl ".../preview?force=1"   # what a run would do, ignoring the gate
```

The cron trigger never forces. `START_DATE` decides **when the job begins**, not
the dates on the commits — backdating is what the art script is for.

## Graph art

```bash
bun run art                 # help
bun run art graph           # what the graph looks like right now
bun run art plan            # the drawing on its own
bun run art preview         # before and after, and what would be pushed
bun run art apply           # push it (asks first)
bun run art refresh         # re-read the graph and push only what is missing
bun run editor              # browser editor with a live profile preview
```

### Read this first

- **Art cannot be unpainted.** Commits can only be added, which can only make a
  day darker. Undoing means force-pushing the canvas branch away.
- **Use a throwaway repo.** `ART_REPO` defaults to `gitlarp-canvas`, not your
  profile repo. Contributions only count on a repo's default branch, so a
  scratch *branch* cannot contain the mess — only a scratch *repo* can.
- **Existing activity changes the picture.** The script works around it, and
  `preview` shows you exactly how. See
  [Drawing over existing commits](#drawing-over-existing-commits).

### 0. Or design it in the browser

```bash
bun run editor
```

That starts a local editor at <http://127.0.0.1:8787>. It reads `.env`, serves
only on `127.0.0.1`, and loads your real contribution calendar so the drawing is
shown over what is already on your profile.

- Type text in the built-in 3×5 pixel font, or edit the glyph JSON live.
  `FREE PALESTINE` is exactly 53 columns at kerning 1 — one year wide.
- Switch between **Design**, **Before**, and **After (profile)**.
- It shows the exact number of commits it would push and marks days that are
  already darker than the drawing wants.
- Copy the generated `ART_START_DATE`, `ART_LEVELS`, and `ART_GRID` into `.env`.

The editor never sends `GITHUB_TOKEN` to the browser, but it does need the
token's profile-read permission (the same one the art commands use).

### 1. Draw something

Two sources, pick one. The legend is `.` blank, then `-` `+` `*` `#` for the
four shades; `0`-`4` and the blocks `░▒▓█` work as aliases.

```dotenv
# Text through the built-in 7-pixel font.
ART_TEXT=HIRE ME

# Or a grid. Up to 7 rows, row 1 is Sunday, "|" separates rows.
ART_GRID=..#.....#..|...#...#...|..#######..|.##.###.##.|###########|#.#######.#|#.#.....#.#
```

Real newlines work too, in double quotes:

```dotenv
ART_GRID="..#.....#..
...#...#...
..#######..
.##.###.##.
###########
#.#######.#
#.#.....#.#"
```

Or pass it inline, which is handy while experimenting:

```bash
bun run art plan --text "HELLO" --start 2025-01-05
```

### 2. Pick where it starts

`ART_START_DATE` is the calendar date of the **top-left cell**. Graph columns
are weeks beginning on Sunday, so a mid-week date shears the picture
diagonally; a non-Sunday date is snapped **forward** to the next Sunday and the
preview says so.

```dotenv
ART_START_DATE=2025-01-05
```

### 3. Tune the shading

GitHub's five shades are **not fixed commit counts** — the darkest is scaled to
your busiest day in the window. `ART_LEVELS` sets commits per level:

```dotenv
ART_LEVELS=0,2,7,12,18   # default, clean separation
ART_LEVELS=0,1,1,1,1     # cheapest: one commit per lit cell, one shade
```

Level 0 must be 0, the numbers must not decrease, and no cell may exceed 100
commits. This is also the cost knob: at the default a single `#` cell is 18
commits.

### 4. Look before you push

```bash
bun run art graph --from 2025-01-01 --to 2025-12-31
```

```text
octocat's graph
===============

window     2025-06-01 to 2025-08-16, 11 weeks
activity   52 contributions across 5 day(s)
busiest    40 contributions in a single day

     Jun  Jul Aug
Sun
Mon  ░
Tue
Wed   █░  ░
Thu  ░
Fri
Sat
```

Then the before-and-after:

```bash
bun run art preview
```

```text
before and after
================

source     ART_TEXT "HI"
window     2025-06-01 (Sun) to 2025-08-16 (Sat)
to push    149 commits in batches
existing   40 contributions on the busiest day in the window

before                          after
     Jun  Jul Aug                    Jun  Jul Aug
Sun                             Sun  ░   ░ ░░░░░
Mon  ░                          Mon  ░   ░   ░
Tue                             Tue  ░   ░   ░
Wed   █░  ░                     Wed  ░█░░░░  ░
Thu  ░                          Thu  ░   ░   ░
Fri                             Fri  ░   ░   ░
Sat                             Sat  ░   ░ ░░░░░
```

(The two graphs print one after the other; they are side by side here to save
space.) That `after` is the warning in action: the drawing is there, but one
40-contribution day is holding the whole scale, so everything reads as the
faintest shade. The fix is in the next section.

### 5. Push

```bash
bun run art apply            # confirms first
bun run art apply --yes      # skip the prompt
```

Commits are pushed in batches (500 per push by default; `--batch` changes it).
Each batch is a separate push event. This is deliberate: GitHub can silently
index only the newest commits when a single push contains thousands of them,
which makes a drawing look like it is missing chunks. Batches keep every part of
the mural inside the indexer's working set.

Re-running is close to idempotent: the script recomputes against the live
calendar, so a second run finds the targets already met and pushes nothing.

#### If only part of the drawing appears

GitHub's contribution index is asynchronous. If a large drawing shows only its
last few letters, run:

```bash
bun run art refresh
```

`refresh` reads the calendar again and pushes only the days that are still
missing, in batches. It never force-pushes and never re-sends commits that are
already indexed, so it cannot double the parts of the drawing that did land.
Wait a few minutes after a run before deciding it is missing; running `preview`
again is the safe way to check.

The trade-off is honest: `refresh` adds new commits for the shortfall. If GitHub
later indexes the old, previously invisible commits too, those cells can read
darker than intended. That is still better than re-pushing the whole history,
which doubles every cell that was already indexed.

## Drawing over existing commits

The script never assumes a blank graph.

**It adds only the shortfall.** For each cell it reads the day's existing
contribution count and pushes `target - existing` commits. A day that already
has 4 contributions and wants 10 gets 6.

**It tells you what it cannot fix.** Commits cannot be removed, so a day busier
than its target is reported rather than ignored:

```text
warnings
  - 1 day(s) already have more activity than the drawing wants. Commits can only
    be added, so those cells will read darker than intended.
  - A day the drawing wants blank already has 6 contribution(s). Blank cells
    cannot be cleared, so expect specks in the negative space.

cells already busier than the drawing wants (1)
  - 2025-06-11 c1r3: 40 existing vs 5 wanted
```

**`--auto-levels` restores the contrast.** Since shading is relative, the fix
for a noisy window is to raise the whole ramp until its top clears the busiest
existing day:

```bash
bun run art preview --auto-levels
```

```text
auto-levels: existing peak is 40, raising the ramp from 0,1,2,3,5 to 0,9,18,27,45
to push    1394 commits in batches

after
     Jun  Jul Aug
Sun  █   █ █████
Mon  █   █   █
Tue  █   █   █
Wed  █████░  █
Thu  █   █   █
Fri  █   █   █
Sat  █   █ █████
```

The drawing now reads correctly over the existing activity. It costs more
commits — that is the trade, and the preview shows the number before you commit
to it. The one remaining `░` is that stray 6-contribution day in the negative
space, which nothing can erase.

Contribution counts come from GitHub's GraphQL contribution calendar, so they
include **all** your activity (commits anywhere, PRs, issues, reviews), which is
exactly what the shading is based on. Spans longer than a year are fetched a
year at a time, since that is the API's limit.

## Configuration

### Shared

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `GITHUB_TOKEN` | yes | — | Fine-grained PAT, `Contents: Read and write`. Art also wants `Profile: Read`. |
| `GITHUB_OWNER` | yes | — | Your GitHub username. |
| `GITHUB_API_URL` | no | `https://api.github.com` | REST host. For GitHub Enterprise. |
| `GITHUB_GIT_URL` | no | derived | Git protocol host. Derived from the API host unless set. |
| `GIT_AUTHOR_NAME` | no | token owner | Author name. Set together with the email. |
| `GIT_AUTHOR_EMAIL` | no | token owner | Must be verified on your account or commits will not count. |

### Streak (the worker)

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `GITHUB_REPO` | no | `GITHUB_OWNER` | Target repo. Defaults to the profile repo. |
| `GITHUB_BRANCH` | no | repo default | Branch to commit to. |
| `COMMITS_PER_DAY` | no | `1` | 1-500. One is enough; more only darkens the square. |
| `START_DATE` | no | — | ISO-8601. Nothing is committed before it. |
| `LARP_MESSAGES` | no | built-in list | Comma- or newline-separated commit messages. |
| `TRIGGER_SECRET` | no | — | Enables authenticated `POST /larp`. Cron runs without it. |
| `DRY_RUN` | no | `false` | Plan without pushing. |

### Art (the local script)

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `ART_TEXT` | one of two | — | Text through the built-in font. |
| `ART_GRID` | one of two | — | A drawing in the `. - + * #` legend. Rows split on `\|`. |
| `ART_START_DATE` | yes | — | Date of the top-left cell. Snapped forward to a Sunday. |
| `ART_LEVELS` | no | `0,2,7,12,18` | Commits per shade level 0-4. |
| `ART_REPO` | no | `gitlarp-canvas` | Canvas repo under `GITHUB_OWNER`. Use a throwaway. |
| `ART_BRANCH` | no | repo default | Branch to push to. Must be the default branch to count. |

Every art setting has a flag: `--text`, `--grid`, `--start`, `--levels`,
`--repo`, `--branch`, plus `--from`/`--to`, `--auto-levels` and `--yes`.

## API

The worker serves four JSON routes. Art has no routes; it is not deployed.

| Route | Auth | Description |
| :--- | :--- | :--- |
| `GET /` | none | Service summary: target, cadence, start gate, what is configured. |
| `GET /health` | none | Liveness, start gate, and configuration status. Never returns the token. |
| `GET /preview` | none | Plans a run without pushing. Always a dry run. |
| `POST /larp` | `TRIGGER_SECRET` | Pushes the commits now. |
| `POST /larp?dryRun=1` | none | Plans a run without pushing. |
| `POST /larp?commits=50` | `TRIGGER_SECRET` | Overrides the count for one run, up to 500. |
| `?force=1` | as above | Ignores `START_DATE` on `/preview` and `/larp`. |

`X-Larp-Secret: <secret>` works instead of a bearer header. A skipped run is a
success, not an error:

```json
{
  "ok": true,
  "mode": "streak",
  "skipped": true,
  "reason": "START_DATE has not arrived yet. The larp begins at 2027-01-01T00:00:00.000Z.",
  "commits": []
}
```

## Local development

```bash
cp .env.example .env
bun run dev
```

`bun run dev` adds `--var DRY_RUN:true`, so local runs never push. If an old
`.dev.vars` is lying around, delete it: Wrangler gives it precedence over
`.env`.

```bash
curl "http://localhost:8787/__scheduled?cron=17+9+*+*+*"   # fire the cron
curl "http://localhost:8787/"                              # service summary
curl "http://localhost:8787/health"                        # status and gate
curl "http://localhost:8787/preview"                        # dry-run plan
```

The art script needs no dev server at all — `bun run art plan` works offline,
since it only needs the network once it has to read the calendar.

```bash
bun run check   # typecheck + tests
bun test        # tests only
```

The commit encoder is pinned against real git: the object ids in
[`test/git-pack.test.ts`](test/git-pack.test.ts) were produced by
`git hash-object`, so a one-byte drift in the encoding fails the suite.

## Limits and footguns

- **Push size, not request count.** The packfile means commit count no longer
  costs requests. The art commands still cap each push at 500 commits by default
  (`--batch`) because GitHub's contribution indexer can under-count one huge
  push. `COMMITS_PER_DAY` caps at 500 and a cell caps at 100 commits
  for taste, not for Cloudflare.
- **Art is one-way.** A painted cell can only be made darker. Changing a drawing
  means force-pushing the canvas away, which is why art belongs in a throwaway
  repo.
- **Existing activity cannot be removed.** Blank cells with real contributions
  stay visible, and days busier than their target read too dark. `preview` lists
  every instance.
- **Shading is relative.** Your busiest day sets the scale for the whole window,
  so one heavy day flattens a drawing. `--auto-levels` compensates.
- **Only the default branch counts.** Both tools must target it.
- **A rolling year is all a profile shows.** Roughly 53 columns; wider drawings
  need the year selector.
- **Author email must be verified** on your account, or the commits will not
  count. Leave `GIT_AUTHOR_*` unset and the token owner's identity is used.
- **Branch protection** will reject the push.

## Security

- Use a fine-grained token limited to the repos you actually target.
- `TRIGGER_SECRET` is required for manual worker writes; without it they return `403`.
- `GET /preview` and `?dryRun=1` never push.
- The token is never included in responses or logs.
- `.env` is gitignored. `bun run deploy` uploads tokens as encrypted secrets, and
  `ART_*` values are never uploaded at all.
- Deleting a key from `.env` does not delete the deployed secret. Use
  `bunx wrangler secret delete <name>`.

## FAQ

**Does this actually count as a contribution?**
Yes, if the repo is yours, the commits land on the default branch, and the author
email is linked to your account. Which is the joke.

**How can a thousand commits be one request?**
Git's own push protocol. The commits go into a packfile and `git-receive-pack`
takes the whole thing in a single POST. See [The commit engine](#the-commit-engine).

**Why does the streak job only make one commit?**
Because one is all a green square needs. `COMMITS_PER_DAY` is there if you want
a darker square, and it costs no extra requests.

**Can I use the art script to backdate commits generally?**
That is what it does. Point it at a date range with a drawing that is solid
(`--text` with something wide, or a grid of all `#`) and it will fill those days.

**Can I draw on my profile repo?**
You can, and you should not. A reset is a force-push. Use a throwaway canvas repo.

**What if I already have commits in the period?**
The script reads your real contribution calendar and only adds the shortfall,
then warns about anything it cannot fix. See
[Drawing over existing commits](#drawing-over-existing-commits).

**Why does a joke repo have a hand-rolled git packfile writer?**
Committing to the bit.

**Is this unethical?**
Padding your own graph for a laugh: fine. Claiming you did work you did not do:
not fine, and no amount of "it's just a joke repo" fixes that. A contribution
graph is not a CV.

## History

This repo started life as `faker.sh`: a Bash script that backdated empty commits
from 1970 to 2024, one day at a time, until the graph was entirely green through
sheer stubbornness. An earlier iteration did 69 commits per day, for reasons that
made sense at the time. That script's handiwork is why this repository has over
40,000 commits dated from 1970 onward.

It has been replaced twice over: first by a worker using the Contents API, and
then by the packfile engine here, which does in one request what that script did
in forty thousand.

## License

MIT. See [LICENSE](LICENSE).
