import { bounded } from "../runtime/operations.js";
import { configRegistry, settings } from "../config/registry.js";
import { AddressResolutionError, resolveMany } from "../addressing/resolver.js";
import { ROOT, type DurableState, type ParentRef, type VfsNode } from "../domain/types.js";
import { childrenOf, descendantsOf } from "../vfs/tree-core.js";
import type { DurableStore } from "../storage/durable-store.js";
import type { SessionStore } from "../storage/session-store.js";
import type { Query, Request, Data, Target } from "../protocol/api.js";
import { fail, validError } from "../protocol/errors.js";

export function effective(state: DurableState, cwd: ParentRef) {
  return cwd.kind === "node" && !state.nodes[cwd.nodeId] ? ROOT : cwd;
}
export function candidates(state: DurableState, expression: string, cwd: ParentRef) {
  try {
    return resolveMany(state, expression, cwd);
  } catch (e) {
    if (e instanceof AddressResolutionError) {
      if (e.issue) throw e.issue;
      fail("address.invalid", { expression });
    }
    throw e;
  }
}
export function resolve(state: DurableState, t: Target, base?: ParentRef): ParentRef {
  if (t.kind === "identity") {
    if (t.target.kind === "node" && !state.nodes[t.target.nodeId])
      fail("tree.node_missing", { nodeId: t.target.nodeId });
    return t.target;
  }
  const { expression } = t;
  const matches = candidates(state, expression, base ?? t.cwd);
  if (!matches.length) fail("address.not_found", { expression });
  if (matches.length > 1) fail("address.ambiguous", { expression, candidates: matches });
  return matches[0]!;
}
export function ordinary(ref: ParentRef) {
  if (ref.kind === "root") fail("address.invalid_target_kind", { target: ref, expected: "node" });
  return ref.nodeId;
}
export function ownerResource(state: DurableState, nodeId: string) {
  return Object.values(state.resources).find((r) => r.nodeId === nodeId);
}
export async function snapshot(durable: DurableStore) {
  try {
    return await durable.read();
  } catch (e) {
    if (validError(e)) throw e;
    fail("persistence.read_failed", { operation: "snapshot" });
  }
}

function summary(state: DurableState, n: VfsNode, index?: number) {
  return {
    nodeId: n.id,
    parent: n.parent,
    siblingIndex: index ?? childrenOf(state, n.parent).findIndex((x) => x.id === n.id),
    name: state.addressBindings[n.id]?.name ?? null,
  };
}
type Attached = Extract<Data<"readNode">["resource"], { kind: "attached" }>;
async function inspectRuntime(session: SessionStore, resourceId: string): Promise<Attached["runtime"]> {
  // One budget includes both session reads, the browser query and any
  // binding recheck. A slow observation is never proof of tab absence.
  try {
    return await bounded("stat runtime", readRuntime(session, resourceId), 1500);
  } catch {
    return { kind: "unavailable" };
  }
}
async function readRuntime(session: SessionStore, resourceId: string): Promise<Attached["runtime"]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const s = await session.read();
    const tabId = s.bindings[resourceId]?.chromeTabId;
    if (tabId === undefined)
      return {
        kind: Object.values(s.pendingMaterializations).some((p) => p.resourceId === resourceId)
          ? "unavailable"
          : "dormant",
      };
    const tab = (await chrome.tabs.query({})).find((t) => t.id === tabId);
    if ((await session.read()).bindings[resourceId]?.chromeTabId !== tabId) continue;
    if (!tab) return { kind: "dormant" };
    if (tab.incognito) return { kind: "unavailable" };
    return {
      kind: "live",
      chromeTabId: tabId,
      ...(tab.url === undefined ? {} : { currentUrl: tab.url }),
      ...(tab.pendingUrl === undefined ? {} : { pendingUrl: tab.pendingUrl }),
    };
  }
  return { kind: "unavailable" };
}
export async function readModel(
  durable: DurableStore,
  session: SessionStore,
  s: DurableState,
  request: Request<Query>,
  base?: ParentRef,
  implicit = false,
): Promise<Data<Query>> {
  switch (request.intent) {
    case "validateCwd":
      return effective(s, request.args.cwd);
    case "resolveUnique":
      return resolve(s, request.args.target, base);
    case "resolveCandidates":
      return candidates(s, request.args.expression, base ?? request.args.cwd);
    case "listConfig":
      return settings.map((entry) => entry.read(s));
    case "getConfig":
      return configRegistry[request.args.key].read(s);
    case "listChildren": {
      const container = implicit && base ? base : resolve(s, request.args.container, base);
      return { container, children: childrenOf(s, container).map((n, i) => summary(s, n, i)) };
    }
    case "readSubtree": {
      const target = implicit && base ? base : resolve(s, request.args.container, base);
      const entries: Data<"readSubtree">["entries"] = [];
      const roots = target.kind === "root" ? childrenOf(s, target) : [s.nodes[target.nodeId]!];
      for (const n of roots) {
        const depths = new Map([[n.id, target.kind === "root" ? 1 : 0]]);
        for (const nodeId of [n.id, ...descendantsOf(s, n.id)]) {
          const node = s.nodes[nodeId]!;
          const depth = depths.get(nodeId) ?? depths.get(ordinary(node.parent))! + 1;
          depths.set(nodeId, depth);
          entries.push({ ...summary(s, node), depth });
        }
      }
      return { target, entries };
    }
    case "readNode": {
      const target = resolve(s, request.args.target, base),
        nodeId = ordinary(target);
      const node = summary(s, s.nodes[nodeId]!);
      const r = ownerResource(s, nodeId);
      if (!r) return { ...node, resource: { kind: "absent" } };
      const { resourceId } = r,
        runtime = await inspectRuntime(session, resourceId);
      const current = await snapshot(durable);
      if (current.resources[resourceId]?.nodeId !== nodeId) fail("conflict.target_changed", { target });
      const p = s.presentation[resourceId];
      return {
        ...node,
        resource: {
          kind: "attached",
          resourceId,
          restoreUrl: s.recovery[resourceId]!.restoreUrl,
          runtime,
          presentation: p
            ? {
                observedAt: p.observedAt,
                ...(p.title === undefined ? {} : { title: p.title }),
                ...(p.iconUrl === undefined ? {} : { iconUrl: p.iconUrl }),
              }
            : null,
        },
      };
    }
  }
}
