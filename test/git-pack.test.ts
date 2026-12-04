import { describe, expect, test } from "bun:test";
import { buildChain } from "../src/git/chain";
import {
  buildPack,
  deflate,
  encodeBlob,
  encodeCommit,
  encodeTree,
  EMPTY_TREE_SHA,
  fromHex,
  objectId,
  pktLine,
  serializeObject,
  sha1Hex,
  toHex,
  ZERO_SHA,
} from "../src/git/pack";
import { buildPushBody, parsePktLines } from "../src/git/push";

const who = {
  name: "Octo Cat",
  email: "octo@example.test",
  date: new Date(1_750_161_600_000),
};

describe("object ids match git", () => {
  test("a commit hashes to the id git computes", async () => {
    const commit = encodeCommit({
      tree: EMPTY_TREE_SHA,
      parents: [],
      author: who,
      committer: who,
      message: "larp: hello",
    });

    expect(await objectId(commit)).toBe(
      "d53d4598136aaecb6ac0d3fc4e0899fdf60ca163",
    );
  });

  test("a blob hashes to the id git computes", async () => {
    expect(await objectId(encodeBlob("# gitlarp\n"))).toBe(
      "9fb03e78af8740cf24c5d3d531b0d08b85e58601",
    );
  });

  test("an empty tree hashes to git's well-known empty tree", async () => {
    expect(await objectId(encodeTree([]))).toBe(EMPTY_TREE_SHA);
  });

  test("sha1 matches a known digest", async () => {
    expect(await sha1Hex(new TextEncoder().encode("abc"))).toBe(
      "a9993e364706816aba3e25717850c26c9cd0d89d",
    );
  });
});

describe("object encoding", () => {
  test("prefixes the type and byte length", () => {
    const serialized = new TextDecoder().decode(
      serializeObject(encodeBlob("hi")),
    );
    expect(serialized).toBe("blob 2\0hi");
  });

  test("a commit carries parents in order and a UTC offset", () => {
    const payload = new TextDecoder().decode(
      encodeCommit({
        tree: EMPTY_TREE_SHA,
        parents: ["a".repeat(40), "b".repeat(40)],
        author: who,
        committer: who,
        message: "two parents",
      }).payload,
    );

    expect(payload).toContain(
      `parent ${"a".repeat(40)}\nparent ${"b".repeat(40)}\n`,
    );
    expect(payload).toContain("1750161600 +0000");
    expect(payload.endsWith("two parents\n")).toBe(true);
  });

  test("tree entries are sorted by name", () => {
    const payload = new TextDecoder().decode(
      encodeTree([
        { name: "z.md", mode: "100644", sha: "a".repeat(40) },
        { name: "a.md", mode: "100644", sha: "b".repeat(40) },
      ]).payload,
    );

    expect(payload.indexOf("a.md")).toBeLessThan(payload.indexOf("z.md"));
  });
});

describe("hex helpers", () => {
  test("round-trip", () => {
    expect(toHex(fromHex("00ff10"))).toBe("00ff10");
    expect(fromHex(EMPTY_TREE_SHA)).toHaveLength(20);
  });

  test("rejects malformed hex", () => {
    expect(() => fromHex("xyz")).toThrow();
    expect(() => fromHex("abc")).toThrow();
  });
});

describe("buildPack", () => {
  test("writes a version 2 header, the object count, and a sha1 trailer", async () => {
    const objects = [encodeBlob("one"), encodeBlob("two")];
    const pack = await buildPack(objects);

    expect(new TextDecoder().decode(pack.subarray(0, 4))).toBe("PACK");
    const view = new DataView(pack.buffer, pack.byteOffset, pack.byteLength);
    expect(view.getUint32(4, false)).toBe(2);
    expect(view.getUint32(8, false)).toBe(2);

    const body = pack.subarray(0, pack.length - 20);
    expect(toHex(pack.subarray(pack.length - 20))).toBe(await sha1Hex(body));
  });

  test("deflates object bodies as zlib", async () => {
    const compressed = await deflate(new TextEncoder().encode("hello"));
    expect(compressed[0]).toBe(0x78);
  });

  test("refuses an empty pack", async () => {
    await expect(buildPack([])).rejects.toThrow();
  });
});

describe("pkt-lines", () => {
  test("prefixes a self-counting hex length", () => {
    expect(new TextDecoder().decode(pktLine("a"))).toBe("0005a");
  });

  test("round-trips through the parser", () => {
    const bytes = new Uint8Array([
      ...pktLine("unpack ok\n"),
      ...pktLine("ok refs/heads/main\n"),
    ]);
    expect(parsePktLines(bytes)).toEqual(["unpack ok", "ok refs/heads/main"]);
  });

  test("ignores flush packets and trailing junk", () => {
    const encoder = new TextEncoder();
    const bytes = new Uint8Array([
      ...encoder.encode("0000"),
      ...pktLine("unpack ok\n"),
      ...encoder.encode("0000"),
    ]);
    expect(parsePktLines(bytes)).toEqual(["unpack ok"]);
  });
});

describe("buildPushBody", () => {
  test("sends one command line, a flush, then the pack", async () => {
    const pack = await buildPack([encodeBlob("x")]);
    const body = buildPushBody(
      { ref: "refs/heads/main", oldSha: ZERO_SHA, newSha: "c".repeat(40) },
      pack,
    );
    const text = new TextDecoder().decode(body.subarray(0, 200));

    expect(text).toContain(`${ZERO_SHA} ${"c".repeat(40)} refs/heads/main`);
    expect(text).toContain("\0report-status");
    expect(text).toContain("0000PACK");
  });
});

describe("buildChain", () => {
  const identity = who;

  test("chains each commit onto the previous one", async () => {
    const chain = await buildChain({
      commits: [
        { at: new Date("2027-01-03T12:00:00Z"), message: "one" },
        { at: new Date("2027-01-04T12:00:00Z"), message: "two" },
        { at: new Date("2027-01-05T12:00:00Z"), message: "three" },
      ],
      identity,
      parentSha: "f".repeat(40),
      treeSha: EMPTY_TREE_SHA,
    });

    expect(chain.commitShas).toHaveLength(3);
    expect(new Set(chain.commitShas).size).toBe(3);
    expect(chain.tipSha).toBe(chain.commitShas[2] as string);
    expect(chain.treeSha).toBe(EMPTY_TREE_SHA);
    expect(chain.objectCount).toBe(3);
  });

  test("includes a blob and tree when the repository is empty", async () => {
    const chain = await buildChain({
      commits: [{ at: new Date("2027-01-03T12:00:00Z"), message: "first" }],
      identity,
      parentSha: null,
      treeSha: null,
      initialFile: { path: "README.md", content: "# gitlarp\n" },
    });

    expect(chain.objectCount).toBe(3);
    expect(chain.commitShas).toHaveLength(1);
    expect(chain.treeSha).toHaveLength(40);
    expect(chain.treeSha).not.toBe(EMPTY_TREE_SHA);
  });

  test("is deterministic for the same input", async () => {
    const input = {
      commits: [{ at: new Date("2027-01-03T12:00:00Z"), message: "same" }],
      identity,
      parentSha: "f".repeat(40),
      treeSha: EMPTY_TREE_SHA,
    };

    expect((await buildChain(input)).tipSha).toBe(
      (await buildChain(input)).tipSha,
    );
  });

  test("a different date produces a different commit", async () => {
    const base = {
      identity,
      parentSha: "f".repeat(40),
      treeSha: EMPTY_TREE_SHA,
    };
    const first = await buildChain({
      ...base,
      commits: [{ at: new Date("2027-01-03T12:00:00Z"), message: "x" }],
    });
    const second = await buildChain({
      ...base,
      commits: [{ at: new Date("2027-01-04T12:00:00Z"), message: "x" }],
    });

    expect(first.tipSha).not.toBe(second.tipSha);
  });

  test("scales to a batch far beyond the subrequest budget", async () => {
    const commits = Array.from({ length: 600 }, (_, index) => ({
      at: new Date(Date.UTC(2026, 0, 4 + Math.floor(index / 5), 12)),
      message: `larp-art: #${index}`,
    }));

    const chain = await buildChain({
      commits,
      identity,
      parentSha: "f".repeat(40),
      treeSha: EMPTY_TREE_SHA,
    });

    expect(chain.commitShas).toHaveLength(600);
    expect(new Set(chain.commitShas).size).toBe(600);
    expect(chain.pack.length).toBeGreaterThan(0);
  });

  test("refuses an empty chain", async () => {
    await expect(
      buildChain({
        commits: [],
        identity,
        parentSha: null,
        treeSha: EMPTY_TREE_SHA,
      }),
    ).rejects.toThrow();
  });
});
