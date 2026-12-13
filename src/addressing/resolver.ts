import {fault,type VfsError} from "../protocol/errors.js";
import { isCanonicalNodeId, normalizeUlidPrefix } from "../domain/ulid.js";
import { ROOT, type NodeId, type ParentRef } from "../domain/types.js";
import { childrenOf, type TreeCoreState } from "../vfs/tree-core.js";

export type AddressLocation = ParentRef;

export class AddressResolutionError extends Error {
  constructor(
    readonly code: "ENOENT" | "EAMBIGUOUS" | "EINVAL",
    message: string,
    readonly issue?: VfsError,
  ) {
    super(message);
    this.name = "AddressResolutionError";
  }
}

function locationKey(location: AddressLocation): string {
  return location.kind === "root" ? "/" : location.nodeId;
}

function dedupe(locations: readonly AddressLocation[]): AddressLocation[] {
  const unique = new Map<string, AddressLocation>();
  for (const location of locations) unique.set(locationKey(location), location);
  return [...unique.values()];
}

function parseAddress(expression: string): { readonly absolute: boolean; readonly parts: string[]; readonly trailingSlash: boolean } {
  if (expression.includes("//")) throw new AddressResolutionError("EINVAL","Empty address component");
  if (expression.includes("\0")) throw new AddressResolutionError("EINVAL", "Address must not contain NUL");
  const absolute = expression.startsWith("/");
  const trailingSlash = expression.length > 1 && expression.endsWith("/");
  let body = absolute ? expression.slice(1) : expression;
  if (trailingSlash) body = body.slice(0, -1);
  if (body === "") return { absolute, parts: [], trailingSlash };
  const parts = body.split("/");
  if (parts.some((part) => part.length === 0)) {
    throw new AddressResolutionError("EINVAL", `Empty address component in ${expression}`);
  }
  return { absolute, parts, trailingSlash };
}

function expandIdPrefix(state: TreeCoreState, raw: string): NodeId {
  let prefix: string;
  try {
    prefix = normalizeUlidPrefix(raw);
  } catch (error) {
    throw new AddressResolutionError("EINVAL", error instanceof Error ? error.message : String(error));
  }
  const matches = Object.keys(state.nodes).filter((nodeId) => nodeId.startsWith(prefix)).sort();
  if (matches.length === 0) throw new AddressResolutionError("ENOENT", `No NodeId matches @${raw}`,fault("address.id_not_found",{prefix:raw}));
  if (matches.length > 1) throw new AddressResolutionError("EAMBIGUOUS", `NodeId prefix @${raw} matches ${matches.length} nodes`,fault("address.id_ambiguous",{prefix:raw,candidates:matches}));
  return matches[0]!;
}

function traverseName(state: TreeCoreState, location: AddressLocation, name: string): AddressLocation[] {
  const matches: AddressLocation[] = [];
  const stack = [...childrenOf(state, location)].reverse();
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) break;
    const binding = state.addressBindings[node.id];
    if (binding) {
      if (binding.name === name) matches.push({ kind: "node", nodeId: node.id });
      continue;
    }
    const children = childrenOf(state, { kind: "node", nodeId: node.id });
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]!);
  }
  return matches;
}

function traverseConstrainedId(state: TreeCoreState, location: AddressLocation, targetId: NodeId): AddressLocation[] {
  const matches: AddressLocation[] = [];
  const stack = [...childrenOf(state, location)].reverse();
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) break;
    if (node.id === targetId) {
      matches.push({ kind: "node", nodeId: node.id });
      continue;
    }
    if (state.addressBindings[node.id]) continue;
    const children = childrenOf(state, { kind: "node", nodeId: node.id });
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]!);
  }
  return matches;
}

function parentOf(state: TreeCoreState, location: AddressLocation): AddressLocation {
  if (location.kind === "root") return ROOT;
  const node = state.nodes[location.nodeId];
  if (!node) throw new AddressResolutionError("ENOENT", `Missing cwd/candidate node ${location.nodeId}`);
  return node.parent;
}

function validateCwd(state: TreeCoreState, cwd: AddressLocation): void {
  if (cwd.kind === "node" && !state.nodes[cwd.nodeId]) {
    throw new AddressResolutionError("ENOENT", `cwd node ${cwd.nodeId} does not exist`);
  }
}

export function resolveMany(state: TreeCoreState, expression: string, cwd: AddressLocation = ROOT): AddressLocation[] {
  validateCwd(state, cwd);
  const parsed = parseAddress(expression);
  let parts = [...parsed.parts];
  let candidates: AddressLocation[];

  if (parsed.absolute) {
    candidates = [ROOT];
  } else if (parts[0]?.startsWith("@")) {
    const anchorRaw = parts.shift()!.slice(1);
    if (anchorRaw.length === 0) throw new AddressResolutionError("EINVAL", "Missing ID after '@'");
    const nodeId = expandIdPrefix(state, anchorRaw);
    candidates = [{ kind: "node", nodeId }];
  } else {
    candidates = [cwd];
  }

  for (const part of parts) {
    if (part === ".") continue;
    if (part === "..") {
      candidates = dedupe(candidates.map((candidate) => parentOf(state, candidate)));
      continue;
    }
    if (part.startsWith("@")) {
      const raw = part.slice(1);
      if (raw.length === 0) throw new AddressResolutionError("EINVAL", "Missing ID after '@'");
      const targetId = expandIdPrefix(state, raw);
      candidates = dedupe(candidates.flatMap((candidate) => traverseConstrainedId(state, candidate, targetId)));
      continue;
    }
    candidates = dedupe(candidates.flatMap((candidate) => traverseName(state, candidate, part.normalize("NFC"))));
  }

  return candidates;
}

export function resolveOne(state: TreeCoreState, expression: string, cwd: AddressLocation = ROOT): AddressLocation {
  const candidates = resolveMany(state, expression, cwd);
  if (candidates.length === 0) throw new AddressResolutionError("ENOENT", `Address resolves to no target: ${expression}`);
  if (candidates.length > 1) throw new AddressResolutionError("EAMBIGUOUS", `Address resolves to ${candidates.length} targets: ${expression}`);
  return candidates[0]!;
}

export function canonicalLocator(nodeId: NodeId): string {
  if (!isCanonicalNodeId(nodeId)) throw new AddressResolutionError("EINVAL", `Invalid canonical NodeId: ${nodeId}`);
  return `@${nodeId}`;
}
