const ENCODING = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CANONICAL_ULID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const CANONICAL_NODE = /^[0-9A-HJKMNP-TV-Z]{16}[0-7][0-9A-HJKMNP-TV-Z]{9}$/;
export const nodeIdEncoding = "random-first-v1";
const ULID_PREFIX = /^[0-9A-HJKMNP-TV-Z]{1,26}$/;

function encodeTime(timeMs: number): string {
  if (!Number.isSafeInteger(timeMs) || timeMs < 0 || timeMs > 0xffffffffffff) {
    throw new Error(`ULID timestamp out of range: ${timeMs}`);
  }
  let value = Math.floor(timeMs);
  let output = "";
  for (let i = 0; i < 10; i += 1) {
    output = ENCODING[value % 32]! + output;
    value = Math.floor(value / 32);
  }
  return output;
}

function encodeRandom(bytes: Uint8Array): string {
  let bits = 0;
  let bitCount = 0;
  let output = "";

  for (const byte of bytes) {
    bits = (bits << 8) | byte;
    bitCount += 8;
    while (bitCount >= 5 && output.length < 16) {
      bitCount -= 5;
      output += ENCODING[(bits >>> bitCount) & 31]!;
    }
    bits &= bitCount === 0 ? 0 : (1 << bitCount) - 1;
  }

  if (output.length < 16 && bitCount > 0) {
    output += ENCODING[(bits << (5 - bitCount)) & 31]!;
  }

  while (output.length < 16) output += ENCODING[0]!;
  return output.slice(0, 16);
}

export function createUlid(now = Date.now()): string {
  const random = new Uint8Array(10);
  crypto.getRandomValues(random);
  return encodeTime(now) + encodeRandom(random);
}

export function isCanonicalUlid(value: string): boolean {
  return typeof value === "string" && value.length === 26 && CANONICAL_ULID.test(value);
}

export function assertCanonicalUlid(value: string, label = "ULID"): void {
  if (!isCanonicalUlid(value)) throw new Error(`${label} is not a canonical ULID: ${value}`);
}

export function normalizeUlidPrefix(value: string): string {
  const normalized = value.toUpperCase();
  if (!ULID_PREFIX.test(normalized)) throw new Error(`Invalid ULID prefix: ${value}`);
  return normalized;
}

export function isCanonicalNodeId(value: string): boolean {
  return typeof value === "string" && value.length === 26 && CANONICAL_NODE.test(value);
}

export function assertCanonicalNodeId(value: string): void {
  if (!isCanonicalNodeId(value)) throw new Error("Invalid canonical NodeId");
}

// Convert only when the source encoding is known. Both languages overlap.
export function encodeNodeId(ulid: string): string {
  assertCanonicalUlid(ulid);
  return ulid.slice(10) + ulid.slice(0, 10);
}

export function decodeNodeId(nodeId: string): string {
  assertCanonicalNodeId(nodeId);
  return nodeId.slice(16) + nodeId.slice(0, 16);
}

export function createNodeId(now = Date.now()): string {
  return encodeNodeId(createUlid(now));
}
