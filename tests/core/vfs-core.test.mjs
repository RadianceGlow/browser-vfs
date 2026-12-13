import test from "node:test";
import assert from "node:assert/strict";

import { createUlid, isCanonicalUlid, createNodeId, encodeNodeId } from "../../dist/domain/ulid.js";
import { ROOT } from "../../dist/domain/types.js";
import {
  VfsCoreError,
  appendNode,
  assertTreeCoreState,
  childrenOf,
  moveNode,
  removeLeafNode,
  removeSubtree,
  insertIntoSiblingSlot,
  setSiblingOrderKey,
  spliceNode,
} from "../../dist/vfs/tree-core.js";
import { getName, removeName, setName, validateName } from "../../dist/addressing/name-bindings.js";
import { AddressResolutionError, canonicalLocator, resolveMany, resolveOne } from "../../dist/addressing/resolver.js";

const IDS = [
  "01ARZ3NDEKTSV4RRFFQ69G5FAV",
  "01ARZ3NDEKTSV4RRFFQ69G5FAW",
  "01ARZ3NDEKTSV4RRFFQ69G5FAX",
  "01ARZ3NDEKTSV4RRFFQ69G5FAY",
  "01ARZ3NDEKTSV4RRFFQ69G5FAZ",
  "01ARZ3NDEKTSV4RRFFQ69G5FB0",
  "01ARZ3NDEKTSV4RRFFQ69G5FB1",
  "01ARZ3NDEKTSV4RRFFQ69G5FB2",
  "01ARZ3NDEKTSV4RRFFQ69G5FB3",
  "01ARZ3NDEKTSV4RRFFQ69G5FB4",
  "01ARZ3NDEKTSV4RRFFQ69G5FB5",
  "01ARZ3NDEKTSV4RRFFQ69G5FB6",
].map(encodeNodeId);

function empty() {
  return { nodes: {}, addressBindings: {} };
}

function add(state, id, parent = ROOT, createdAt = 0) {
  return appendNode(state, { id, createdAt }, parent);
}

function nodeRef(nodeId) {
  return { kind: "node", nodeId };
}

function ids(locations) {
  return locations.map((location) => location.kind === "root" ? "/" : location.nodeId);
}

function errorCode(fn, code) {
  assert.throws(fn, (error) => error?.code === code);
}

test("Stage 1: generated IDs are canonical 26-char ULIDs", () => {
  const values = Array.from({ length: 200 }, () => createUlid());
  assert.equal(new Set(values).size, values.length);
  for (const value of values) {
    assert.equal(value.length, 26);
    assert.equal(isCanonicalUlid(value), true);
    assert.equal(value, value.toUpperCase());
  }
  assert.equal(isCanonicalUlid("not-an-ulid"), false);
  assert.equal(canonicalLocator(IDS[0]), `@${IDS[0]}`);
});

test("Stage 2: Root is virtual and sibling order is (orderKey, id)", () => {
  let state = empty();
  state = add(state, IDS[1]);
  state = add(state, IDS[0]);
  state = setSiblingOrderKey(state, IDS[1], 4);
  state = setSiblingOrderKey(state, IDS[0], 4);
  assert.deepEqual(childrenOf(state, ROOT).map((node) => node.id), [IDS[0], IDS[1]]);
  assertTreeCoreState(state);
});

test("Stage 2: invariant validation rejects dangling parent, self-parent and cycles", () => {
  const node = { id: IDS[0], parent: nodeRef(IDS[1]), orderKey: 0, createdAt: 0 };
  assert.throws(() => assertTreeCoreState({ nodes: { [IDS[0]]: node }, addressBindings: {} }), /Dangling parent/);

  const self = { id: IDS[0], parent: nodeRef(IDS[0]), orderKey: 0, createdAt: 0 };
  assert.throws(() => assertTreeCoreState({ nodes: { [IDS[0]]: self }, addressBindings: {} }), /cannot parent itself/);

  const a = { id: IDS[0], parent: nodeRef(IDS[1]), orderKey: 0, createdAt: 0 };
  const b = { id: IDS[1], parent: nodeRef(IDS[0]), orderKey: 0, createdAt: 0 };
  assert.throws(() => assertTreeCoreState({ nodes: { [IDS[0]]: a, [IDS[1]]: b }, addressBindings: {} }), /cycle/);
});

test("Stage 2/3: <V5> append-last preserves identity/binding and rejects cycles", () => {
  let state = empty();
  state = add(state, IDS[0]);
  state = add(state, IDS[1]);
  state = add(state, IDS[3], nodeRef(IDS[1]));
  state = add(state, IDS[4], nodeRef(IDS[1]));
  state = add(state, IDS[2], nodeRef(IDS[0]));
  state = setName(state, IDS[2], "Child");

  const moved = moveNode(state, IDS[2], nodeRef(IDS[1]));
  assert.deepEqual(moved.nodes[IDS[2]].parent, nodeRef(IDS[1]));
  assert.equal(moved.addressBindings[IDS[2]].name, "Child");
  assert.equal(moved.nodes[IDS[2]].id, IDS[2]);
  assert.equal(childrenOf(moved, nodeRef(IDS[1])).at(-1)?.id, IDS[2]);

  const sameParentMoved = moveNode(moved, IDS[3], nodeRef(IDS[1]));
  assert.equal(childrenOf(sameParentMoved, nodeRef(IDS[1])).at(-1)?.id, IDS[3]);

  errorCode(() => moveNode(sameParentMoved, IDS[1], nodeRef(IDS[2])), "EINVAL");
  errorCode(() => moveNode(sameParentMoved, IDS[1], nodeRef(IDS[1])), "EINVAL");
});

test("Stage 2: <V6> inserts into exact sibling slots and normalizes changed sequences", () => {
  let state = empty();
  for (const id of [IDS[0], IDS[1], IDS[2], IDS[3]]) state = add(state, id);
  state = setName(state, IDS[2], "KeepName");

  const middle = insertIntoSiblingSlot(state, IDS[3], { left: IDS[0], right: IDS[1] });
  assert.deepEqual(childrenOf(middle, ROOT).map((node) => node.id), [IDS[0], IDS[3], IDS[1], IDS[2]]);
  assert.deepEqual(childrenOf(middle, ROOT).map((node) => node.orderKey), [0, 1, 2, 3]);
  assert.equal(middle.addressBindings[IDS[2]].name, "KeepName");

  const head = insertIntoSiblingSlot(middle, IDS[2], { left: null, right: IDS[0] });
  assert.deepEqual(childrenOf(head, ROOT).map((node) => node.id), [IDS[2], IDS[0], IDS[3], IDS[1]]);

  const tail = insertIntoSiblingSlot(head, IDS[0], { left: IDS[1], right: null });
  assert.deepEqual(childrenOf(tail, ROOT).map((node) => node.id), [IDS[2], IDS[3], IDS[1], IDS[0]]);
  assert.deepEqual(tail.nodes[IDS[0]].parent, ROOT);

  const beforeKeys = Object.fromEntries(Object.entries(tail.nodes).map(([id, node]) => [id, node.orderKey]));
  const noop = insertIntoSiblingSlot(tail, IDS[3], { left: IDS[2], right: IDS[1] });
  assert.deepEqual(childrenOf(noop, ROOT).map((node) => node.id), [IDS[2], IDS[3], IDS[1], IDS[0]]);
  assert.deepEqual(Object.fromEntries(Object.entries(noop.nodes).map(([id, node]) => [id, node.orderKey])), beforeKeys);
});

test("Stage 2: <V6> rejects invalid or stale sibling slots", () => {
  let state = empty();
  for (const id of [IDS[0], IDS[1], IDS[2], IDS[3]]) state = add(state, id);
  state = add(state, IDS[4], nodeRef(IDS[3]));

  errorCode(() => insertIntoSiblingSlot(state, IDS[0], { left: IDS[0], right: IDS[1] }), "EINVAL");
  errorCode(() => insertIntoSiblingSlot(state, IDS[0], { left: IDS[1], right: IDS[3] }), "EINVAL");
  errorCode(() => insertIntoSiblingSlot(state, IDS[0], { left: IDS[4], right: IDS[1] }), "EINVAL");
  errorCode(() => insertIntoSiblingSlot(state, IDS[0], { left: null, right: null }), "EINVAL");

  let singleton = empty();
  singleton = add(singleton, IDS[0]);
  const noop = insertIntoSiblingSlot(singleton, IDS[0], { left: null, right: null });
  assert.deepEqual(childrenOf(noop, ROOT).map((node) => node.id), [IDS[0]]);
});

test("Stage 2/3: <V2> rejects non-leaf and removes target binding", () => {
  let state = empty();
  state = add(state, IDS[0]);
  state = add(state, IDS[1], nodeRef(IDS[0]));
  state = setName(state, IDS[0], "Parent");
  state = setName(state, IDS[1], "Leaf");

  errorCode(() => removeLeafNode(state, IDS[0]), "ENOTEMPTY");
  const result = removeLeafNode(state, IDS[1]);
  assert.equal(result.nodes[IDS[1]], undefined);
  assert.equal(result.addressBindings[IDS[1]], undefined);
  assert.equal(result.addressBindings[IDS[0]].name, "Parent");
});

test("Stage 2/3: <V3> removes exactly the subtree and its bindings", () => {
  let state = empty();
  state = add(state, IDS[0]);
  state = add(state, IDS[1], nodeRef(IDS[0]));
  state = add(state, IDS[2], nodeRef(IDS[1]));
  state = add(state, IDS[3]);
  for (const [id, name] of [[IDS[0], "A"], [IDS[1], "B"], [IDS[2], "C"], [IDS[3], "Keep"]]) {
    state = setName(state, id, name);
  }

  const result = removeSubtree(state, IDS[0]);
  assert.deepEqual(Object.keys(result.nodes), [IDS[3]]);
  assert.deepEqual(Object.keys(result.addressBindings), [IDS[3]]);
  assertTreeCoreState(result);
});

test("Stage 2/3: <V4> removes only target, promotes children in place, preserves child bindings", () => {
  let state = empty();
  for (const id of [IDS[0], IDS[1], IDS[2]]) state = add(state, id);
  state = add(state, IDS[3], nodeRef(IDS[1]));
  state = add(state, IDS[4], nodeRef(IDS[1]));
  state = setName(state, IDS[1], "DeleteMe");
  state = setName(state, IDS[3], "B");
  state = setName(state, IDS[4], "C");

  const before = childrenOf(state, ROOT).map((node) => node.id);
  assert.deepEqual(before, [IDS[0], IDS[1], IDS[2]]);
  const result = spliceNode(state, IDS[1]);
  assert.deepEqual(childrenOf(result, ROOT).map((node) => node.id), [IDS[0], IDS[3], IDS[4], IDS[2]]);
  assert.equal(result.nodes[IDS[1]], undefined);
  assert.equal(result.addressBindings[IDS[1]], undefined);
  assert.equal(result.addressBindings[IDS[3]].name, "B");
  assert.equal(result.addressBindings[IDS[4]].name, "C");
});

test("Stage 3: NameBinding validates reserved syntax, normalizes NFC, and permits duplicates", () => {
  assert.equal(validateName("e\u0301"), "é");
  for (const invalid of ["", ".", "..", "a/b", "a\0b", "@id"]) {
    errorCode(() => validateName(invalid), "EINVAL");
  }

  let state = empty();
  state = add(state, IDS[0]);
  state = add(state, IDS[1]);
  state = setName(state, IDS[0], "Same");
  state = setName(state, IDS[1], "Same");
  assert.equal(getName(state, IDS[0]), "Same");
  assert.equal(getName(state, IDS[1]), "Same");
  state = removeName(state, IDS[0]);
  assert.equal(getName(state, IDS[0]), null);
});

test("Stage 3: unnamed-transparent traversal, named barriers, and intermediate ambiguity", () => {
  // /
  // ├─ u1 ─ First(A) ─ ua ─ Second(X)
  // └─ u2 ─ First(B) ─ Blocker ─ Second(Y)
  let state = empty();
  state = add(state, IDS[0]); // u1
  state = add(state, IDS[1], nodeRef(IDS[0])); // First A
  state = setName(state, IDS[1], "First");
  state = add(state, IDS[2], nodeRef(IDS[1])); // ua
  state = add(state, IDS[3], nodeRef(IDS[2])); // Second X
  state = setName(state, IDS[3], "Second");

  state = add(state, IDS[4]); // u2
  state = add(state, IDS[5], nodeRef(IDS[4])); // First B
  state = setName(state, IDS[5], "First");
  state = add(state, IDS[6], nodeRef(IDS[5])); // blocker
  state = setName(state, IDS[6], "Blocker");
  state = add(state, IDS[7], nodeRef(IDS[6])); // hidden Second
  state = setName(state, IDS[7], "Second");

  assert.deepEqual(ids(resolveMany(state, "/First")), [IDS[1], IDS[5]]);
  assert.deepEqual(ids(resolveMany(state, "/First/Second")), [IDS[3]]);
  assert.equal(resolveOne(state, "/First/Second").nodeId, IDS[3]);
  assert.deepEqual(ids(resolveMany(state, "/First/Blocker/Second")), [IDS[7]]);
});

test("Stage 3: final ambiguity is reported only by resolveOne", () => {
  let state = empty();
  state = add(state, IDS[0]);
  state = add(state, IDS[1]);
  state = setName(state, IDS[0], "Same");
  state = setName(state, IDS[1], "Same");
  assert.equal(resolveMany(state, "/Same").length, 2);
  assert.throws(() => resolveOne(state, "/Same"), (error) => error instanceof AddressResolutionError && error.code === "EAMBIGUOUS");
  assert.throws(() => resolveOne(state, "/Missing"), (error) => error instanceof AddressResolutionError && error.code === "ENOENT");
});

test("Stage 3: global @ID anchor and constrained @ID frontier have different semantics", () => {
  let state = empty();
  state = add(state, IDS[0]);
  state = setName(state, IDS[0], "NamedBarrier");
  state = add(state, IDS[1], nodeRef(IDS[0]));
  state = add(state, IDS[2]); // unnamed branch
  state = add(state, IDS[3], nodeRef(IDS[2]));

  assert.equal(resolveOne(state, `@${IDS[1]}`).nodeId, IDS[1]); // global jump is always legal
  assert.equal(resolveMany(state, `/@${IDS[1]}`).length, 0); // blocked by NamedBarrier
  assert.equal(resolveOne(state, `/@${IDS[3]}`).nodeId, IDS[3]); // unnamed-transparent frontier
});

test("Stage 3: short ID expansion is globally unique before traversal", () => {
  let state = empty();
  state = add(state, IDS[0]);
  state = add(state, IDS[1]);
  const unique = encodeNodeId("02ARZ3NDEKZZV4RRFFQ69G5FAV");
  state = add(state, unique);

  assert.throws(() => resolveOne(state, "@" + IDS[0].slice(0, 15)), (error) => error instanceof AddressResolutionError && error.code === "EAMBIGUOUS");
  assert.equal(resolveOne(state, "@ZZ").nodeId, unique);
  assert.throws(() => resolveOne(state, "@7ZZZZZ"), (error) => error instanceof AddressResolutionError && error.code === "ENOENT");
});

test("Stage 3: relative cwd, dot, dot-dot, root-dot-dot and trailing slash", () => {
  let state = empty();
  state = add(state, IDS[0]);
  state = setName(state, IDS[0], "A");
  state = add(state, IDS[1], nodeRef(IDS[0]));
  state = setName(state, IDS[1], "B");

  assert.equal(resolveOne(state, ".", nodeRef(IDS[0])).nodeId, IDS[0]);
  assert.deepEqual(resolveOne(state, "..", nodeRef(IDS[0])), ROOT);
  assert.deepEqual(resolveOne(state, "/.."), ROOT);
  assert.equal(resolveOne(state, "B", nodeRef(IDS[0])).nodeId, IDS[1]);
  assert.equal(resolveOne(state, "/A/B/").nodeId, IDS[1]);
});

test("property: random topology mutations preserve all tree invariants", () => {
  let state = empty();
  const live = [];
  for (let i = 0; i < 80; i += 1) {
    const id = createNodeId(1_800_000_000_000 + i);
    const parent = live.length === 0 || i % 4 === 0 ? ROOT : nodeRef(live[(i * 17) % live.length]);
    state = add(state, id, parent, i);
    live.push(id);
    if (i % 3 === 0) state = setName(state, id, `N${i % 11}`);
    assertTreeCoreState(state);
  }

  for (let step = 0; step < 300; step += 1) {
    if (live.length === 0) break;
    const id = live[(step * 29) % live.length];
    if (!id || !state.nodes[id]) continue;
    const op = step % 4;
    if (op === 0) {
      state = setSiblingOrderKey(state, id, (step * 7) % 13);
    } else if (op === 1) {
      const possible = live.filter((candidate) => state.nodes[candidate] && candidate !== id);
      const candidate = possible[(step * 31) % Math.max(possible.length, 1)];
      const parent = candidate ? nodeRef(candidate) : ROOT;
      try { state = moveNode(state, id, parent); } catch (error) {
        assert.ok(error instanceof VfsCoreError && error.code === "EINVAL");
      }
    } else if (op === 2) {
      if (childrenOf(state, nodeRef(id)).length === 0 && live.length > 20) {
        state = removeLeafNode(state, id);
        live.splice(live.indexOf(id), 1);
      }
    } else if (live.length > 25) {
      const children = childrenOf(state, nodeRef(id));
      if (children.length <= 3) {
        state = spliceNode(state, id);
        live.splice(live.indexOf(id), 1);
      }
    }
    assertTreeCoreState(state);
    for (const binding of Object.values(state.addressBindings)) assert.ok(state.nodes[binding.nodeId]);
  }
});
