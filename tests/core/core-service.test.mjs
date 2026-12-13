import test from "node:test";
import assert from "node:assert/strict";

import { ROOT } from "../../dist/domain/types.js";
import { DurableStore } from "../../dist/storage/durable-store.js";
import { VfsCoreService } from "../../dist/vfs/core-service.js";

function installStorage(initial = {}) {
  const data = structuredClone(initial);
  globalThis.chrome = {
    storage: {
      local: {
        async get(key) { return { [key]: data[key] }; },
        async set(values) { Object.assign(data, structuredClone(values)); },
      },
    },
  };
  return data;
}

test("durable facade persists Node/NameBinding and resolves addresses without Chrome runtime", async () => {
  installStorage();
  const store = new DurableStore();
  const core = new VfsCoreService(store);

  const a = await core.execute({ type: "<V1>", parent: ROOT });
  await core.execute({ type: "<A1>", nodeId: a, name: "A" });
  const b = await core.execute({ type: "<V1>", parent: { kind: "node", nodeId: a } });
  await core.execute({ type: "<A1>", nodeId: b, name: "B" });
  const c = await core.execute({ type: "<V1>", parent: { kind: "node", nodeId: a } });
  await core.execute({ type: "<A1>", nodeId: c, name: "C" });
  await core.execute({ type: "<V6>", nodeId: c, slot: { left: null, right: b } });
  assert.deepEqual((await core.query({ type: "<Q2>", parent: { kind: "node", nodeId: a } })).map((node) => node.id), [c, b]);

  const resolved = await core.query({ type: "<Q4>", expression: "/A/B" });
  assert.deepEqual(resolved, { kind: "node", nodeId: b });
  assert.deepEqual((await core.query({ type: "<Q2>", parent: { kind: "node", nodeId: a } })).map((node) => node.id), [c, b]);

  await core.execute({ type: "<V5>", nodeId: b, targetParent: ROOT });
  await assert.rejects(() => core.query({ type: "<Q4>", expression: "/A/B" }), (error) => error?.code === "ENOENT");
  assert.deepEqual(await core.query({ type: "<Q4>", expression: "/B" }), { kind: "node", nodeId: b });
});

test("DurableStore upgrades the Stage 6/7 snapshot with an empty addressBindings map", async () => {
  const key = "browserVfsDurableStateV1";
  const legacy = {
    schemaVersion: 1,
    nodes: {},
    resources: {},
    recovery: {},
    selectedAdmissionParent: ROOT,
  };
  const data = installStorage({ [key]: legacy });
  const state = await new DurableStore().read();
  assert.deepEqual(state.addressBindings, {});
  assert.deepEqual(data[key].addressBindings, {});
  assert.equal(state.displayIdLength, 6);
  assert.equal(data[key].displayIdLength, 6);
});
