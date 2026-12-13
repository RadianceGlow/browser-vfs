import { configRegistry } from "../config/registry.js";
import { admissionParentKey } from "../domain/settings.js";
import type { DurableState as State, ParentRef, ResourceId } from "../domain/types.js";
import { ROOT } from "../domain/types.js";
import { invalidName, removeName, setName, normalizeName } from "../addressing/name-bindings.js";
import {
  appendNode,
  childrenOf,
  descendantsOf,
  insertIntoSiblingSlot,
  isDescendantOf,
  moveNode,
  removeLeafNode,
  removeSubtree,
  sameParent,
  spliceNode,
  type SiblingSlot,
} from "../vfs/tree-core.js";
import { createNodeId, createUlid } from "../domain/ulid.js";
import { ordinary, ownerResource, resolve } from "../application/read.js";
import type { Command, Data, Effect, Request, Target } from "../protocol/api.js";
import { fail } from "../protocol/errors.js";

export type Change = { next: State; data: Data<Command>; effects: Effect[]; noop?: boolean };
export type Commit = (current: State) => Change;
type Atomic = { kind: "atomic"; commit: Commit };
export type RuntimePlan = {
  kind: "ensureLive" | "ensureDormant" | "activateRuntime";
  nodeId: string;
  resourceId: string;
};
export type Teardown = {
  kind: "teardown";
  doomed: string[];
  resources: ResourceId[];
  verify: (s: State) => void;
  commit: Commit;
};
export type Plan = Atomic | RuntimePlan | Teardown;
function atomic(commit: Commit): Atomic {
  return { kind: "atomic", commit };
}
const ref = (nodeId: string): ParentRef => ({ kind: "node", nodeId });
function check(s: State, target: ParentRef) {
  if (target.kind === "node" && !s.nodes[target.nodeId]) fail("conflict.target_changed", { target });
}
function nameValue(value: string) {
  const reason = invalidName(value);
  if (reason) fail("name.invalid", { reason });
  return normalizeName(value);
}

export function plan(s: State, request: Request<Command>, base?: ParentRef): Plan {
  const locate = (t: Target) => resolve(s, t, base);
  switch (request.intent) {
    case "createNode": {
      const name = request.args.name.kind === "named" ? nameValue(request.args.name.value) : null;
      const parent = locate(request.args.parent),
        nodeId = createNodeId();
      return atomic((current) => {
        check(current, parent);
        if (current.nodes[nodeId]) fail("tree.node_exists", { nodeId });
        let tree = appendNode(current, { id: nodeId, createdAt: Date.now() }, parent);
        const effects: Effect[] = [{ type: "node.created", nodeId }];
        if (name !== null) {
          tree = setName(tree, nodeId, name);
          effects.push({ type: "name.set", nodeId, name });
        }
        return { next: { ...current, ...tree }, data: { nodeId }, effects };
      });
    }
    case "setConfig":
      return atomic(configRegistry[request.args.key].prepare(request.args.value, locate, check));
    case "setName":
    case "removeName": {
      const name = request.intent === "setName" ? nameValue(request.args.name) : null;
      const target = locate(request.args.target),
        nodeId = ordinary(target);
      return atomic((current) => {
        check(current, target);
        const prior = current.addressBindings[nodeId]?.name;
        if (name === null && !prior) return { next: current, data: { nodeId }, effects: [], noop: true };
        const tree = name === null ? removeName(current, nodeId) : setName(current, nodeId, name);
        const effects: Effect[] =
          name === null
            ? [{ type: "name.removed", nodeId }]
            : prior === name
              ? []
              : [{ type: "name.set", nodeId, name }];
        return { next: { ...current, ...tree }, data: { nodeId }, effects };
      });
    }
    case "moveNode":
    case "reorderNode":
      return placement(s, request, locate);
  }
  const target = locate(request.args.target),
    nodeId = ordinary(target);
  const attached = ownerResource(s, nodeId);
  switch (request.intent) {
    case "attachResource": {
      if (attached) fail("resource.already_attached", { nodeId, resourceId: attached.resourceId });
      const resourceId = createUlid(),
        { restoreUrl } = request.args;
      return atomic((current) => {
        check(current, target);
        if (ownerResource(current, nodeId) || current.resources[resourceId])
          fail("conflict.target_changed", { target });
        const now = Date.now();
        const resources = { ...current.resources, [resourceId]: { nodeId, resourceId, createdAt: now } };
        const recovery = { ...current.recovery, [resourceId]: { resourceId, restoreUrl, updatedAt: now } };
        return {
          next: { ...current, resources, recovery },
          data: { nodeId, resourceId },
          effects: [{ type: "resource.attached", resourceId, nodeId }],
        };
      });
    }
    case "ensureLive":
    case "ensureDormant":
    case "activateRuntime":
      if (!attached) fail("resource.missing", { nodeId });
      return { kind: request.intent, nodeId, resourceId: attached.resourceId };
    case "detachResource":
    case "removeNode":
    case "spliceNode":
      return teardown(
        s,
        nodeId,
        request.intent === "removeNode"
          ? request.args.recursive
            ? "subtree"
            : "leaf"
          : request.intent === "spliceNode"
            ? "splice"
            : "detach",
      );
  }
}

function placement(
  s: State,
  request: Request<"moveNode" | "reorderNode">,
  locate: (t: Target) => ParentRef,
): Plan {
  const target = locate(request.args.target),
    nodeId = ordinary(target);
  const previous = s.nodes[nodeId]!.parent;
  const moving = request.intent === "moveNode";
  const parent = moving ? locate(request.args.parent) : previous;
  const pos = request.args.position;
  const fixed =
    pos.kind === "between" ? { left: ordinary(locate(pos.prev)), right: ordinary(locate(pos.next)) } : null;
  function slot(state: State, initial: boolean): SiblingSlot {
    if (parent.kind === "node" && (parent.nodeId === nodeId || isDescendantOf(state, parent.nodeId, nodeId))) {
      if (!initial) fail("conflict.target_changed", { target });
      fail("tree.cycle", { nodeId, parent });
    }
    const ids = childrenOf(state, parent)
      .map((n) => n.id)
      .filter((x) => x !== nodeId);
    if (!fixed)
      return pos.kind === "first"
        ? { left: null, right: ids[0] ?? null }
        : { left: ids.at(-1) ?? null, right: null };
    const i = ids.indexOf(fixed.left);
    if (i < 0 || ids[i + 1] !== fixed.right) {
      if (!initial) fail("conflict.slot_changed", { nodeId, anchors: fixed });
      fail("tree.invalid_slot", { nodeId, parent, anchors: fixed });
    }
    return fixed;
  }
  slot(s, true);
  return atomic((current) => {
    check(current, target);
    check(current, parent);
    if (!sameParent(current.nodes[nodeId]!.parent, previous)) fail("conflict.target_changed", { target });
    const anchors = slot(current, false);
    const siblings = childrenOf(current, parent).map((n) => n.id),
      i = siblings.indexOf(nodeId);
    const satisfied =
      i >= 0 && (siblings[i - 1] ?? null) === anchors.left && (siblings[i + 1] ?? null) === anchors.right;
    if (!moving && satisfied) return { next: current, data: { nodeId }, effects: [], noop: true };
    const tree = insertIntoSiblingSlot(moving ? moveNode(current, nodeId, parent) : current, nodeId, anchors);
    return {
      next: { ...current, ...tree },
      data: { nodeId },
      effects: satisfied ? [] : [{ type: moving ? "node.moved" : "node.reordered", nodeId, parent }],
    };
  });
}

function teardown(s: State, nodeId: string, mode: "detach" | "leaf" | "subtree" | "splice"): Teardown {
  const target = ref(nodeId),
    parent = s.nodes[nodeId]!.parent;
  const members = (state: State) =>
    mode === "detach" ? [] : [nodeId, ...(mode === "subtree" ? descendantsOf(state, nodeId) : [])];
  const children = (state: State) => childrenOf(state, target).map((n) => n.id);
  const direct = children(s);
  if (mode === "leaf" && direct.length) fail("tree.not_empty", { nodeId });
  const doomed = members(s);
  const affected = mode === "detach" ? [nodeId] : doomed;
  const associations = affected.map((id) => ownerResource(s, id)?.resourceId);
  const resources = associations.filter((id): id is string => id !== undefined);
  function verify(current: State) {
    check(current, target);
    if (
      mode !== "detach" &&
      (!sameParent(current.nodes[nodeId]!.parent, parent) ||
        members(current).join() !== doomed.join() ||
        children(current).join() !== direct.join() ||
        doomed.some((id) => !current.nodes[id] || !sameParent(current.nodes[id]!.parent, s.nodes[id]!.parent)))
    )
      fail("conflict.target_changed", { target });
    affected.forEach((id, i) => {
      if (ownerResource(current, id)?.resourceId !== associations[i])
        fail("conflict.target_changed", { target: ref(id) });
    });
  }
  return {
    kind: "teardown",
    doomed,
    resources,
    verify,
    commit(current) {
      verify(current);
      if (mode === "detach" && !resources.length)
        return { next: current, data: { nodeId }, effects: [], noop: true };
      const effects: Effect[] = [];
      const next = {
        ...current,
        resources: { ...current.resources },
        presentation: { ...current.presentation },
        recovery: { ...current.recovery },
      };
      for (const resourceId of resources) {
        effects.push({ type: "resource.detached", nodeId: next.resources[resourceId]!.nodeId, resourceId });
        delete next.resources[resourceId];
        delete next.recovery[resourceId];
        delete next.presentation[resourceId];
      }
      if (
        next.selectedAdmissionParent.kind === "node" &&
        doomed.includes(next.selectedAdmissionParent.nodeId)
      ) {
        next.selectedAdmissionParent = ROOT;
        effects.push({ type: "config.changed", key: admissionParentKey, value: ROOT });
      }
      if (mode !== "detach") {
        const tree = (mode === "subtree" ? removeSubtree : mode === "leaf" ? removeLeafNode : spliceNode)(
          next,
          nodeId,
        );
        Object.assign(next, tree);
        for (const id of doomed) {
          if (current.addressBindings[id]) effects.push({ type: "name.removed", nodeId: id });
          effects.push({ type: "node.deleted", nodeId: id });
        }
        if (mode === "splice")
          for (const id of direct) effects.push({ type: "node.moved", nodeId: id, parent });
      }
      return { next, data: { nodeId }, effects };
    },
  };
}
