import { assertDurableState } from "../domain/invariants.js";
import { defaultIdLength } from "../domain/settings.js";
import { ROOT, type DurableState, type ParentRef, type VfsNode } from "../domain/types.js";
import { assertCanonicalUlid, encodeNodeId } from "../domain/ulid.js";
import { fail } from "../protocol/errors.js";

export const legacyKey = "browserVfsDurableStateV1";

export function emptyState(): DurableState {
  return {
    schemaVersion: 2,
    nodes: {},
    addressBindings: {},
    resources: {},
    recovery: {},
    presentation: {},
    selectedAdmissionParent: ROOT,
    displayIdLength: defaultIdLength,
  };
}

function remap(old: DurableState): DurableState {
  // Validate the *source* graph with standard ULIDs before deriving any keys.
  assertDurableState(old, assertCanonicalUlid);
  const ids = new Map(Object.keys(old.nodes).map((id) => [id, encodeNodeId(id)]));
  if (new Set(ids.values()).size !== ids.size) throw Error("Non-bijective identity conversion");
  function convert(id: string) {
    const next = ids.get(id);
    if (!next) throw Error("Missing identity");
    return next;
  }
  const parent = (ref: ParentRef): ParentRef =>
    ref.kind === "root" ? ROOT : { kind: "node", nodeId: convert(ref.nodeId) };
  const groups = new Map<string, VfsNode[]>();
  for (const node of Object.values(old.nodes)) {
    const key = node.parent.kind === "root" ? "/" : node.parent.nodeId;
    const group = groups.get(key) ?? [];
    group.push(node);
    groups.set(key, group);
  }
  const nodes: DurableState["nodes"] = {};
  for (const siblings of groups.values()) {
    siblings.sort((a, b) => a.orderKey - b.orderKey || a.id.localeCompare(b.id));
    const renumber = siblings.some((node, i) => {
      const previous = siblings[i - 1];
      return (
        previous &&
        previous.orderKey === node.orderKey &&
        convert(previous.id).localeCompare(convert(node.id)) > 0
      );
    });
    siblings.forEach((node, i) => {
      const id = convert(node.id);
      nodes[id] = { ...node, id, parent: parent(node.parent), orderKey: renumber ? i : node.orderKey };
    });
  }
  const addressBindings: DurableState["addressBindings"] = {};
  for (const binding of Object.values(old.addressBindings)) {
    const nodeId = convert(binding.nodeId);
    addressBindings[nodeId] = { ...binding, nodeId };
  }
  const resources: DurableState["resources"] = {};
  for (const r of Object.values(old.resources)) resources[r.resourceId] = { ...r, nodeId: convert(r.nodeId) };
  const next = {
    ...old,
    nodes,
    addressBindings,
    resources,
    selectedAdmissionParent: parent(old.selectedAdmissionParent),
  };
  for (const name of ["nodes", "addressBindings", "resources", "recovery", "presentation"] as const) {
    if (Object.keys(old[name]).length !== Object.keys(next[name]).length) throw Error("Lost durable records");
  }
  return next;
}

// The version comes from the source snapshot or the physical IDB upgrade,
// never from the characters in an ID. The test fallback writes logical v2.
export function loadSnapshot(input: unknown): DurableState {
  try {
    const raw = input as Partial<Omit<DurableState, "schemaVersion">> & { schemaVersion: unknown };
    if (raw.schemaVersion !== 1 && raw.schemaVersion !== 2) throw Error("Unknown snapshot version");
    const { schemaVersion, ...data } = raw;
    const state = {
      ...(schemaVersion === 1
        ? { addressBindings: {}, presentation: {}, displayIdLength: defaultIdLength }
        : {}),
      ...data,
      schemaVersion: 2,
    } as DurableState;
    for (const map of [
      state.nodes,
      state.addressBindings,
      state.resources,
      state.recovery,
      state.presentation,
    ]) {
      if (!map || Object.getPrototypeOf(map) !== Object.prototype) throw Error("Invalid record map");
    }
    const result = schemaVersion === 1 ? remap(state) : state;
    assertDurableState(result);
    return result;
  } catch {
    fail("integrity.invariant_violation", { invariant: "durable snapshot or NodeId encoding" });
  }
}
