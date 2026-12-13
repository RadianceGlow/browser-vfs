import assert from "node:assert/strict";

// The first addressable child's new key already exists in the old tree.
// The two root nodes sort in opposite directions after conversion.
export const parentId = "0000000001" + "Z".repeat(16);
export const selectedId = "0000000002" + "A".repeat(16);
export const firstId = "0".repeat(10) + "1".repeat(16);
export const overlap = "1".repeat(16) + "0".repeat(10);
export const hiddenId = "0000000003" + "K".repeat(16);
export const leafId = "0000000004" + "B".repeat(16);
export const convert = (old) => old.slice(10) + old.slice(0, 10);
export const liveId = "0000000010" + "X".repeat(16);
export const emptyId = "0000000011" + "Y".repeat(16);
export const badId = "0000000012" + "V".repeat(16);
export const ref = (nodeId) => (nodeId ? { kind: "node", nodeId } : { kind: "root" });

export function legacyGraph() {
  const nodes = {},
    addressBindings = {},
    resources = {},
    recovery = {},
    presentation = {};
  for (const [id, parent, orderKey, name] of [
    [parentId, null, 7, "project"],
    [selectedId, null, 7, "inbox"],
    [firstId, parentId, 4, "same"],
    [overlap, parentId, 9, "same"],
    [hiddenId, parentId, 25, null],
    [leafId, hiddenId, 15, "leaf"],
  ]) {
    nodes[id] = { id, parent: ref(parent), orderKey, createdAt: 100 + Object.keys(nodes).length };
    if (name !== null) addressBindings[id] = { nodeId: id, name };
  }
  for (const [resourceId, nodeId, restoreUrl] of [
    [liveId, leafId, "about:blank"],
    [emptyId, firstId, ""],
    [badId, overlap, "  http://[ "],
  ]) {
    resources[resourceId] = { resourceId, nodeId, createdAt: 404 };
    recovery[resourceId] = { resourceId, restoreUrl, updatedAt: 505 };
    if (resourceId !== liveId)
      presentation[resourceId] = {
        resourceId,
        title: "保留 " + restoreUrl,
        iconUrl: "https://example.test/i.ico",
        observedAt: 606,
      };
  }
  return {
    schemaVersion: 1,
    nodes,
    addressBindings,
    resources,
    recovery,
    presentation,
    selectedAdmissionParent: ref(selectedId),
    displayIdLength: 8,
  };
}

export function compareGraph(old, now, allowAdmission = false) {
  const ordered = (nodes, parent) =>
    Object.values(nodes)
      .filter((n) => (n.parent.nodeId ?? null) === parent)
      .sort((a, b) => a.orderKey - b.orderKey || a.id.localeCompare(b.id))
      .map((n) => n.id);
  assert.equal(now.schemaVersion, 2);
  assert.equal(now.displayIdLength, old.displayIdLength);
  assert.deepEqual(now.selectedAdmissionParent, ref(convert(selectedId)));
  for (const collection of ["nodes", "resources", "recovery", "addressBindings", "presentation"]) {
    if (!allowAdmission) assert.equal(Object.keys(now[collection]).length, Object.keys(old[collection]).length);
  }
  for (const [key, n] of Object.entries(old.nodes)) {
    const id = convert(key),
      node = now.nodes[id];
    assert.equal(node.id, id);
    assert.equal(node.createdAt, n.createdAt);
    assert.deepEqual(node.parent, ref(n.parent.nodeId && convert(n.parent.nodeId)));
    if (n.parent.kind === "node") assert.equal(node.orderKey, n.orderKey);
    const binding = old.addressBindings[key];
    assert.deepEqual(now.addressBindings[id], binding && { ...binding, nodeId: id });
  }
  const migrated = new Set(Object.keys(old.nodes).map(convert));
  for (const parent of [null, ...Object.keys(old.nodes)]) {
    assert.deepEqual(
      ordered(now.nodes, parent && convert(parent)).filter((id) => migrated.has(id)),
      ordered(old.nodes, parent).map(convert),
    );
  }
  for (const [id, r] of Object.entries(old.resources)) {
    assert.deepEqual(now.resources[id], { ...r, nodeId: convert(r.nodeId) });
    assert.deepEqual(now.recovery[id], old.recovery[id]);
    if (old.presentation[id]) assert.deepEqual(now.presentation[id], old.presentation[id]);
  }
}
