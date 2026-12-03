export const DEFAULT_MESSAGES = [
  "chore: water the green squares",
  "fix: make the grass greener",
  "feat: ship absolutely nothing",
  "docs: explain the unexplainable",
  "refactor: move pixels from left to right",
  "perf: cache the vibes",
  "test: trust me bro",
  "ci: let the robot drive",
  "build: ship it and pray",
  "style: format the void",
  "chore: bump the green square counter",
  "feat: add one more meaningless commit",
  "fix: contribution graph not green enough",
  "docs: add comments nobody requested",
  "perf: reduce time spent touching grass",
  "refactor: rename things until it looks intentional",
  "test: works on my machine",
  "ci: yolo deploy",
  "build: upgrade the hamster wheel",
  "style: tabs versus spaces peace treaty",
  "chore: feed the cron job",
  "feat: implement the illusion of progress",
  "fix: off by one in the motivation module",
  "docs: document the undocumented",
  "perf: skip the tests for speed",
  "refactor: delete code and call it simplification",
  "test: add a test that always passes",
  "ci: green build by any means necessary",
  "build: pin the dependencies and hope",
  "style: prettier made me do it",
  "chore: rotate the API key in my heart",
  "feat: add dark mode to the void",
  "fix: handle the edge case of caring",
  "docs: write a README nobody reads",
  "perf: micro-optimize the wrong function",
  "refactor: extract a method and feel powerful",
  "test: mock the entire universe",
  "ci: retry until green",
  "build: bundle the vibes",
  "style: align the pixels",
  "chore: update the thing nobody asked about",
  "feat: introduce a bug with confidence",
  "fix: undo yesterday's confidence",
  "docs: add a warning label",
  "perf: benchmark the benchmark",
  "refactor: move the problem somewhere else",
  "test: assert that true is true",
  "ci: sacrifice a lambda to the build gods",
  "build: increase the bundle size budget",
  "style: add whitespace for emotional support",
  "chore: final cleanup (definitely final)",
  "feat: make it look busy in code review",
  "fix: resolve merge conflict with myself",
] as const;

function shuffle<T>(values: readonly T[], random: () => number): T[] {
  const copy = [...values];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.max(0, Math.min(i, Math.floor(random() * (i + 1))));
    const current = copy[i] as T;
    copy[i] = copy[j] as T;
    copy[j] = current;
  }
  return copy;
}

export function pickMessages(
  messages: readonly string[],
  count: number,
  random: () => number = Math.random,
): string[] {
  if (messages.length === 0) {
    throw new RangeError("The message pool is empty.");
  }

  const shuffled = shuffle(messages, random);
  const picked: string[] = [];

  for (let i = 0; i < count; i += 1) {
    const base = shuffled[i % shuffled.length] as string;
    const encore = Math.floor(i / shuffled.length);
    picked.push(encore === 0 ? base : `${base} (encore ${encore + 1})`);
  }

  return picked;
}
