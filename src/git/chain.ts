import {
  buildPack,
  encodeBlob,
  encodeCommit,
  encodeTree,
  objectId,
  type CommitSignature,
  type GitObject,
} from "./pack";

export interface PlannedCommit {
  at: Date;
  message: string;
}

export interface ChainOptions {
  commits: readonly PlannedCommit[];
  identity: CommitSignature;
  parentSha: string | null;
  treeSha?: string | null;
  initialFile?: { path: string; content: string };
}

export interface Chain {
  pack: Uint8Array;
  tipSha: string;
  treeSha: string;
  commitShas: string[];
  objectCount: number;
}

export async function buildChain(options: ChainOptions): Promise<Chain> {
  if (options.commits.length === 0) {
    throw new Error("A commit chain needs at least one commit.");
  }

  const objects: GitObject[] = [];
  let parents: string[] = options.parentSha ? [options.parentSha] : [];
  let treeSha = options.treeSha ?? null;

  if (!treeSha) {
    const file = options.initialFile ?? {
      path: "README.md",
      content: "# gitlarp\n",
    };
    const blob = encodeBlob(file.content);
    const blobSha = await objectId(blob);
    const tree = encodeTree([
      { name: file.path, mode: "100644", sha: blobSha },
    ]);

    treeSha = await objectId(tree);
    objects.push(blob, tree);
  }

  const commitShas: string[] = [];

  for (const planned of options.commits) {
    const signature: CommitSignature = {
      ...options.identity,
      date: planned.at,
    };
    const commit = encodeCommit({
      tree: treeSha,
      parents,
      author: signature,
      committer: signature,
      message: planned.message,
    });

    const sha = await objectId(commit);
    objects.push(commit);
    commitShas.push(sha);
    parents = [sha];
  }

  return {
    pack: await buildPack(objects),
    tipSha: commitShas[commitShas.length - 1] as string,
    treeSha,
    commitShas,
    objectCount: objects.length,
  };
}
