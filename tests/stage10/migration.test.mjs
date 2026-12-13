import test from "node:test";
import assert from "node:assert/strict";
import { loadSnapshot, legacyKey } from "../../dist/storage/node-id-migration.js";
import { DurableStore } from "../../dist/storage/durable-store.js";
import { assertDurableState } from "../../dist/domain/invariants.js";
import { resolveOne } from "../../dist/addressing/resolver.js";
import { setup } from "./fixture.mjs";
import { legacyGraph, compareGraph, firstId, overlap, convert, parentId, ref } from "./legacy-fixture.mjs";

test("ID-G05 old-key overlap, exact recovery, stable sibling ties and all references", () => {
  const old = legacyGraph(),
    copy = structuredClone(old);
  const next = loadSnapshot(old);
  compareGraph(old, next);
  assertDurableState(next);
  assert.deepEqual(old, copy);
  assert.deepEqual(loadSnapshot(next), next);
  assert.equal(overlap, convert(firstId));
  assert.deepEqual(resolveOne(next, "@" + overlap), ref(convert(firstId)));
  assert.notEqual(resolveOne(next, "@" + overlap).nodeId, convert(overlap));
  assert.throws(() => resolveOne(next, "@" + parentId), { code: "ENOENT" });
});

test("ID-G06 versioned local snapshot import once, including supported historical defaults", async () => {
  const f = setup(),
    old = legacyGraph();
  await chrome.storage.local.set({ [legacyKey]: old });
  const state = await f.durable.read();
  compareGraph(old, state);
  assert.deepEqual(await new DurableStore().read(), state);
  const earlier = legacyGraph();
  for (const key of ["presentation", "displayIdLength", "addressBindings"]) delete earlier[key];
  const early = loadSnapshot(earlier);
  assert.deepEqual(early.presentation, {});
  assert.deepEqual(early.addressBindings, {});
  assert.equal(early.displayIdLength, 6);
});

test("ID-G06 malformed graphs and unsupported versions fail before replacing the source", async () => {
  for (const corrupt of [
    (s) => (s.schemaVersion = 3),
    (s) => (s.schemaVersion = 2),
    (s) => (s.nodes[firstId].id = convert(parentId)),
    (s) => (s.nodes[parentId].parent = ref(firstId)),
    (s) => (s.selectedAdmissionParent = ref("0".repeat(26))),
    (s) => delete s.nodes[overlap],
    (s) => delete s.resources,
    (s) => (s.displayIdLength = 0),
    (s) => (s.presentation[Object.keys(s.presentation)[0]].title = 123),
    (s) => (s.nodes[firstId].parent = { kind: "alias" }),
  ]) {
    const f = setup(),
      old = legacyGraph();
    corrupt(old);
    await chrome.storage.local.set({ [legacyKey]: old });
    await assert.rejects(f.durable.read(), { type: "integrity.invariant_violation" });
    assert.deepEqual((await chrome.storage.local.get(legacyKey))[legacyKey], old);
  }
});
