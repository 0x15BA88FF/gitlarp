export type GitObjectType = "commit" | "tree" | "blob" | "tag";

const TYPE_IDS: Record<GitObjectType, number> = {
  commit: 1,
  tree: 2,
  blob: 3,
  tag: 4,
};

export const EMPTY_TREE_SHA = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
export const ZERO_SHA = "0".repeat(40);

export interface GitObject {
  type: GitObjectType;
  payload: Uint8Array;
}

export interface CommitSignature {
  name: string;
  email: string;
  date: Date;
}

export interface CommitSpec {
  tree: string;
  parents: string[];
  author: CommitSignature;
  committer: CommitSignature;
  message: string;
}

const encoder = new TextEncoder();

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

export function fromHex(value: string): Uint8Array {
  if (!/^[0-9a-f]+$/i.test(value) || value.length % 2 !== 0) {
    throw new Error(`Not a hex string: ${value}`);
  }

  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export async function sha1Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-1",
    data as unknown as BufferSource,
  );
  return toHex(new Uint8Array(digest));
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new CompressionStream("deflate");
  const writer = stream.writable.getWriter();
  void writer.write(data as unknown as BufferSource);
  void writer.close();
  const buffer = await new Response(stream.readable).arrayBuffer();
  return new Uint8Array(buffer);
}

export function serializeObject(object: GitObject): Uint8Array {
  return concat([
    encoder.encode(`${object.type} ${object.payload.length}\0`),
    object.payload,
  ]);
}

export async function objectId(object: GitObject): Promise<string> {
  return sha1Hex(serializeObject(object));
}

function signature(label: string, who: CommitSignature): string {
  const seconds = Math.floor(who.date.getTime() / 1000);
  return `${label} ${who.name} <${who.email}> ${seconds} +0000\n`;
}

export function encodeCommit(spec: CommitSpec): GitObject {
  const message = spec.message.endsWith("\n")
    ? spec.message
    : `${spec.message}\n`;
  const header = [
    `tree ${spec.tree}\n`,
    ...spec.parents.map((parent) => `parent ${parent}\n`),
    signature("author", spec.author),
    signature("committer", spec.committer),
    "\n",
  ].join("");

  return { type: "commit", payload: encoder.encode(header + message) };
}

export function encodeBlob(content: string): GitObject {
  return { type: "blob", payload: encoder.encode(content) };
}

export interface TreeEntry {
  name: string;
  mode: string;
  sha: string;
}

export function encodeTree(entries: TreeEntry[]): GitObject {
  const sorted = [...entries].sort((left, right) =>
    left.name < right.name ? -1 : 1,
  );
  const chunks = sorted.map((entry) =>
    concat([
      encoder.encode(`${entry.mode} ${entry.name}\0`),
      fromHex(entry.sha),
    ]),
  );

  return { type: "tree", payload: concat(chunks) };
}

function objectHeader(type: GitObjectType, size: number): Uint8Array {
  const bytes: number[] = [];
  let remaining = size;
  let first = (TYPE_IDS[type] << 4) | (remaining & 0x0f);
  remaining >>>= 4;

  while (remaining > 0) {
    bytes.push(first | 0x80);
    first = remaining & 0x7f;
    remaining >>>= 7;
  }

  bytes.push(first);
  return new Uint8Array(bytes);
}

function beUint32(value: number): Uint8Array {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, false);
  return bytes;
}

export async function buildPack(objects: GitObject[]): Promise<Uint8Array> {
  if (objects.length === 0) {
    throw new Error("A packfile needs at least one object.");
  }

  const chunks: Uint8Array[] = [
    encoder.encode("PACK"),
    beUint32(2),
    beUint32(objects.length),
  ];

  for (const object of objects) {
    chunks.push(objectHeader(object.type, object.payload.length));
    chunks.push(await deflate(object.payload));
  }

  const body = concat(chunks);
  return concat([body, fromHex(await sha1Hex(body))]);
}

export function pktLine(payload: string | Uint8Array): Uint8Array {
  const bytes = typeof payload === "string" ? encoder.encode(payload) : payload;
  const length = bytes.length + 4;
  return concat([encoder.encode(length.toString(16).padStart(4, "0")), bytes]);
}

export const FLUSH_PKT = encoder.encode("0000");

export function concatBytes(chunks: Uint8Array[]): Uint8Array {
  return concat(chunks);
}
