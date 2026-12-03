import { concatBytes, FLUSH_PKT, pktLine, ZERO_SHA } from "./pack";

export interface PushTarget {
  gitBase: string;
  owner: string;
  repo: string;
  token: string;
  userAgent?: string;
}

export interface RefUpdate {
  ref: string;
  oldSha: string;
  newSha: string;
}

export interface PushResult {
  ref: string;
  newSha: string;
  status: string[];
}

export class PushError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "PushError";
  }
}

const decoder = new TextDecoder();

export function parsePktLines(bytes: Uint8Array): string[] {
  const lines: string[] = [];
  let offset = 0;

  while (offset + 4 <= bytes.length) {
    const header = decoder.decode(bytes.subarray(offset, offset + 4));
    const length = Number.parseInt(header, 16);

    if (Number.isNaN(length)) break;
    if (length === 0) {
      offset += 4;
      continue;
    }
    if (length < 4 || offset + length > bytes.length) break;

    lines.push(
      decoder
        .decode(bytes.subarray(offset + 4, offset + length))
        .replace(/\n$/, ""),
    );
    offset += length;
  }

  return lines;
}

export function buildPushBody(update: RefUpdate, pack: Uint8Array): Uint8Array {
  const command = `${update.oldSha} ${update.newSha} ${update.ref}\0report-status\n`;
  return concatBytes([pktLine(command), FLUSH_PKT, pack]);
}

function authHeader(token: string): string {
  return `Basic ${btoa(`x-access-token:${token}`)}`;
}

function gitUrl(target: PushTarget, service: string): string {
  const base = target.gitBase.replace(/\/+$/, "");
  return `${base}/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}.git/${service}`;
}

export async function pushPack(
  target: PushTarget,
  update: RefUpdate,
  pack: Uint8Array,
): Promise<PushResult> {
  const body = buildPushBody(update, pack);

  const response = await fetch(gitUrl(target, "git-receive-pack"), {
    method: "POST",
    headers: {
      authorization: authHeader(target.token),
      "content-type": "application/x-git-receive-pack-request",
      accept: "application/x-git-receive-pack-result",
      "user-agent": target.userAgent ?? "git/2.0 (gitlarp)",
    },
    body: body as unknown as BodyInit,
  });

  const raw = new Uint8Array(await response.arrayBuffer());

  if (!response.ok) {
    throw new PushError(
      `Git push failed with HTTP ${response.status}.`,
      response.status,
      hintForPushStatus(response.status, decoder.decode(raw).slice(0, 500)),
    );
  }

  const status = parsePktLines(raw);
  const unpack = status.find((line) => line.startsWith("unpack "));
  const rejection = status.find((line) => line.startsWith("ng "));

  if (unpack && unpack !== "unpack ok") {
    throw new PushError(
      `The server could not unpack the push: ${unpack}`,
      response.status,
    );
  }

  if (rejection) {
    throw new PushError(
      `The server rejected the ref update: ${rejection}`,
      response.status,
      "A protected branch or a non-fast-forward update is the usual cause.",
    );
  }

  if (!status.some((line) => line.startsWith("ok "))) {
    throw new PushError(
      "The server did not confirm the ref update.",
      response.status,
      status.join(" | ") || decoder.decode(raw).slice(0, 500),
    );
  }

  return { ref: update.ref, newSha: update.newSha, status };
}

function hintForPushStatus(status: number, body: string): string {
  if (status === 401 || status === 403) {
    return "The token needs Contents: Read and write on this repository. Fine-grained tokens must also list the repo.";
  }
  if (status === 404) {
    return "Repository not found, or the token cannot see it. Create the canvas repo first.";
  }
  if (status === 413) {
    return "The push was too large. Lower the batch size.";
  }
  return body;
}

export { ZERO_SHA };
