import { encodeNodeId } from "../../dist/domain/ulid.js";
import test from "node:test";
import assert from "node:assert/strict";

import { ROOT } from "../../dist/domain/types.js";
import { assertDurableState, assertSessionState } from "../../dist/domain/invariants.js";
import { DurableStore } from "../../dist/storage/durable-store.js";
import { SessionStore } from "../../dist/storage/session-store.js";
import { TreeService } from "../../dist/admission/tree-service.js";
import { AdmissionCoordinator } from "../../dist/admission/coordinator.js";
import { Materializer } from "../../dist/runtime/materializer.js";
import { LifecycleService } from "../../dist/lifecycle/lifecycle-service.js";
import { RecoveryObservationService } from "../../dist/observation/recovery-service.js";
import { PresentationService } from "../../dist/observation/presentation-service.js";
import { initialRestoreUrl, promotionRestoreUrl } from "../../dist/runtime/url-policy.js";

const NODE_A = encodeNodeId("01ARZ3NDEKTSV4RRFFQ69G5FAV");
const NODE_B = encodeNodeId("01ARZ3NDEKTSV4RRFFQ69G5FAW");
const RESOURCE_A = "01ARZ3NDEKTSV4RRFFQ69G5FAX";
const RESOURCE_B = "01ARZ3NDEKTSV4RRFFQ69G5FAY";

function baseDurable() {
  return {
    schemaVersion: 2,
    nodes: {
      [NODE_A]: { id: NODE_A, parent: ROOT, orderKey: 0, createdAt: 1 },
      [NODE_B]: { id: NODE_B, parent: ROOT, orderKey: 1, createdAt: 1 },
    },
    addressBindings: {},
    resources: {},
    recovery: {},
    presentation: {},
    selectedAdmissionParent: ROOT,
    displayIdLength: 6,
  };
}

function installChromeStorage({ local = {}, session = {} } = {}) {
  const localData = structuredClone(local);
  const sessionData = structuredClone(session);
  const area = (data) => ({
    async get(key) { return { [key]: structuredClone(data[key]) }; },
    async set(values) { Object.assign(data, structuredClone(values)); },
    async remove(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) delete data[key]; },
    async clear() { for (const key of Object.keys(data)) delete data[key]; },
  });
  globalThis.chrome = {
    storage: { local: area(localData), session: area(sessionData) },
    windows: { async getAll(){return [{id:1,type:"normal",focused:true,incognito:false}]} },
    tabs: { async query() { return []; }, async get(id){return {id,windowId:1,incognito:false}} },
  };
  return { localData, sessionData };
}

function durableWithResource(resourceId = RESOURCE_A, nodeId = NODE_A, restoreUrl = "https://example.test/") {
  const state = baseDurable();
  state.resources[resourceId] = { resourceId, nodeId, createdAt: 2 };
  state.recovery[resourceId] = { resourceId, restoreUrl, updatedAt: 2 };
  return state;
}

async function eventually(fn, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("condition not reached before timeout");
}

test("Stage 4: Resource requires owner and exactly one RecoveryState", () => {
  const valid = durableWithResource();
  assert.doesNotThrow(() => assertDurableState(valid));

  const orphan = structuredClone(valid);
  orphan.resources[RESOURCE_A].nodeId = encodeNodeId("01ARZ3NDEKTSV4RRFFQ69G5FAZ");
  assert.throws(() => assertDurableState(orphan), /Orphan resource/);

  const noRecovery = structuredClone(valid);
  delete noRecovery.recovery[RESOURCE_A];
  assert.throws(() => assertDurableState(noRecovery), /Resource without RecoveryState/);

  const danglingRecovery = baseDurable();
  danglingRecovery.recovery[RESOURCE_A] = { resourceId: RESOURCE_A, restoreUrl: "about:blank", updatedAt: 1 };
  assert.throws(() => assertDurableState(danglingRecovery), /Dangling RecoveryState/);

  const twoForOne = structuredClone(valid);
  twoForOne.resources[RESOURCE_B] = { resourceId: RESOURCE_B, nodeId: NODE_A, createdAt: 3 };
  twoForOne.recovery[RESOURCE_B] = { resourceId: RESOURCE_B, restoreUrl: "about:blank", updatedAt: 3 };
  assert.throws(() => assertDurableState(twoForOne), /owns more than one Resource/);
});

test("Stage 4/8: initial and promotion URL policies are deliberately different", () => {
  assert.equal(initialRestoreUrl({ pendingUrl: "https://pending.test/a", url: "https://url.test/b" }), "https://pending.test/a");
  assert.equal(initialRestoreUrl({ pendingUrl: "javascript:alert(1)", url: "https://url.test/b" }), "https://url.test/b");
  assert.equal(initialRestoreUrl({ pendingUrl: "not a url", url: undefined }), "about:blank");
  assert.equal(promotionRestoreUrl("chrome://settings/"), "chrome://settings/");
  assert.equal(promotionRestoreUrl("file:///tmp/a.txt"), "file:///tmp/a.txt");
  assert.equal(promotionRestoreUrl("about:blank"), null);
  assert.equal(promotionRestoreUrl("data:text/plain,hi"), null);
});

test("Stage 4: admission creates Node + Resource + RecoveryState in one durable mutation", async () => {
  installChromeStorage();
  const store = new DurableStore();
  const tree = new TreeService(store);
  const result = await tree.admit(ROOT, { pendingUrl: "https://pending.test/start", url: "https://url.test/" });
  const state = await store.read();
  assert.ok(state.nodes[result.nodeId]);
  assert.equal(state.resources[result.resourceId]?.nodeId, result.nodeId);
  assert.equal(state.recovery[result.resourceId]?.restoreUrl, "https://pending.test/start");
  assert.doesNotThrow(() => assertDurableState(state));
});

test("Stage 4/7/8: dormant <R2> removes Resource + RecoveryState + Presentation while preserving Node", async () => {
  const durableKey = "browserVfsDurableStateV1";
  const state = durableWithResource();
  state.presentation[RESOURCE_A] = { resourceId: RESOURCE_A, title: "Example", iconUrl: "https://example.test/icon.png", observedAt: 3 };
  installChromeStorage({ local: { [durableKey]: state } });
  const durable = new DurableStore();
  const session = new SessionStore();
  let removeCalled = false;
  chrome.tabs.remove = async () => { removeCalled = true; };
  const lifecycle = new LifecycleService(durable, session);
  await lifecycle.removeResource(RESOURCE_A);
  const after = await durable.read();
  assert.ok(after.nodes[NODE_A]);
  assert.equal(after.resources[RESOURCE_A], undefined);
  assert.equal(after.recovery[RESOURCE_A], undefined);
  assert.equal(after.presentation[RESOURCE_A], undefined);
  assert.equal(removeCalled, false);
});

test("Stage 5: RuntimeBinding enforces Resource and chromeTabId uniqueness", async () => {
  installChromeStorage();
  const store = new SessionStore();
  await store.bind({ resourceId: RESOURCE_A, chromeTabId: 101 });
  await assert.rejects(() => store.bind({ resourceId: RESOURCE_A, chromeTabId: 102 }), /already live/);
  await assert.rejects(() => store.bind({ resourceId: RESOURCE_B, chromeTabId: 101 }), /already bound/);
  const state = await store.read();
  assert.doesNotThrow(() => assertSessionState(state));
});

test("Stage 5: unbind and onReplaced-style replacement preserve binding identity semantics", async () => {
  installChromeStorage();
  const store = new SessionStore();
  await store.bind({ resourceId: RESOURCE_A, chromeTabId: 201 });
  await store.replaceTabId(201, 202);
  let state = await store.read();
  assert.deepEqual(state.bindings[RESOURCE_A], { resourceId: RESOURCE_A, chromeTabId: 202 });
  await store.unbindByTabId(202);
  state = await store.read();
  assert.equal(state.bindings[RESOURCE_A], undefined);
});

test("Stage 5/6: materialization writes Pending before tabs.create, binds exact returned tab, and correlation cleans Pending", async () => {
  const durableKey = "browserVfsDurableStateV1";
  installChromeStorage({ local: { [durableKey]: durableWithResource() } });
  const durable = new DurableStore();
  const session = new SessionStore();
  const tree = new TreeService(durable);
  const coordinator = new AdmissionCoordinator(durable, session, tree);
  let pendingSeenBeforeCreate = false;
  chrome.tabs.create = async ({ url }) => {
    const s = await session.read();
    pendingSeenBeforeCreate = Object.values(s.pendingMaterializations).some((p) => p.resourceId === RESOURCE_A && p.chromeTabId === undefined);
    assert.equal(url, "https://example.test/");
    const tab = { id: 301, active: true, windowId: 1, index: 0, pendingUrl: url, incognito: false };
    await coordinator.handleCreated(tab);
    return tab;
  };
  const materializer = new Materializer(durable, session, coordinator);
  const tabId = await materializer.materialize(RESOURCE_A);
  assert.equal(tabId, 301);
  assert.equal(pendingSeenBeforeCreate, true);
  const finalState = await eventually(async () => {
    const s = await session.read();
    return Object.keys(s.pendingMaterializations).length === 0 ? s : null;
  });
  assert.deepEqual(finalState.bindings[RESOURCE_A], { resourceId: RESOURCE_A, chromeTabId: 301 });
});

test("Stage 5: tabs.create failure removes Pending and leaves Resource dormant", async () => {
  const durableKey = "browserVfsDurableStateV1";
  installChromeStorage({ local: { [durableKey]: durableWithResource() } });
  const durable = new DurableStore();
  const session = new SessionStore();
  const tree = new TreeService(durable);
  const coordinator = new AdmissionCoordinator(durable, session, tree);
  chrome.tabs.create = async () => { throw new Error("create failed"); };
  const materializer = new Materializer(durable, session, coordinator);
  await assert.rejects(() => materializer.materialize(RESOURCE_A), /create failed/);
  const s = await session.read();
  assert.deepEqual(s.bindings, {});
  assert.deepEqual(s.pendingMaterializations, {});
  assert.ok((await durable.read()).resources[RESOURCE_A]);
});

test("Stage 5: binding establishment failure removes Pending and never closes the created Tab", async () => {
  const durableKey = "browserVfsDurableStateV1";
  installChromeStorage({ local: { [durableKey]: durableWithResource() } });
  const durable = new DurableStore();
  const session = new SessionStore();
  const tree = new TreeService(durable);
  const coordinator = new AdmissionCoordinator(durable, session, tree);
  await session.bind({ resourceId: RESOURCE_B, chromeTabId: 401 });
  let removeCalled = false;
  chrome.tabs.create = async () => ({ id: 401, active: true, windowId: 1, index: 0, url: "https://example.test/", incognito: false });
  chrome.tabs.remove = async () => { removeCalled = true; };
  const materializer = new Materializer(durable, session, coordinator);
  const originalError = console.error; console.error = () => {};
  try { await assert.rejects(() => materializer.materialize(RESOURCE_A), /already bound/); }
  finally { console.error = originalError; }
  const s = await session.read();
  assert.equal(s.bindings[RESOURCE_A], undefined);
  assert.deepEqual(s.bindings[RESOURCE_B], { resourceId: RESOURCE_B, chromeTabId: 401 });
  assert.deepEqual(s.pendingMaterializations, {});
  assert.equal(removeCalled, false);
  assert.ok((await durable.read()).resources[RESOURCE_A]);
});

test("Stage 8: <R3> promotes admissible observation without changing Resource identity", async () => {
  const durableKey = "browserVfsDurableStateV1";
  installChromeStorage({ local: { [durableKey]: durableWithResource() } });
  const durable = new DurableStore(); const session = new SessionStore();
  await session.bind({ resourceId: RESOURCE_A, chromeTabId: 501 });
  const recovery = new RecoveryObservationService(durable, session);
  await recovery.observe({ chromeTabId: 501, kind: "committed", url: "chrome://settings/", observedAt: 10 });
  const state = await durable.read();
  assert.equal(state.resources[RESOURCE_A].resourceId, RESOURCE_A);
  assert.equal(state.recovery[RESOURCE_A].restoreUrl, "chrome://settings/");
});

test("Stage 8: stale recovery observation cannot overwrite a newer restoreUrl", async () => {
  const durableKey = "browserVfsDurableStateV1";
  installChromeStorage({ local: { [durableKey]: durableWithResource() } });
  const durable = new DurableStore(); const session = new SessionStore();
  await session.bind({ resourceId: RESOURCE_A, chromeTabId: 502 });
  const recovery = new RecoveryObservationService(durable, session);
  await recovery.observe({ chromeTabId: 502, kind: "history-state", url: "https://example.test/new", observedAt: 20 });
  await recovery.observe({ chromeTabId: 502, kind: "committed", url: "https://example.test/old", observedAt: 10 });
  assert.equal((await durable.read()).recovery[RESOURCE_A].restoreUrl, "https://example.test/new");
});

test("Stage 8: failed and inadmissible navigation do not erase a valid restoreUrl", async () => {
  const durableKey = "browserVfsDurableStateV1";
  installChromeStorage({ local: { [durableKey]: durableWithResource() } });
  const durable = new DurableStore(); const session = new SessionStore();
  await session.bind({ resourceId: RESOURCE_A, chromeTabId: 503 });
  const recovery = new RecoveryObservationService(durable, session);
  await recovery.observe({ chromeTabId: 503, kind: "error", url: "https://broken.test/", observedAt: 10 });
  await recovery.observe({ chromeTabId: 503, kind: "committed", url: "about:blank", observedAt: 11 });
  assert.equal((await durable.read()).recovery[RESOURCE_A].restoreUrl, "https://example.test/");
});

test("Stage 8/9: pre-binding navigation is buffered in session and replayed after binding", async () => {
  const durableKey = "browserVfsDurableStateV1";
  installChromeStorage({ local: { [durableKey]: durableWithResource() } });
  const durable = new DurableStore(); const session = new SessionStore();
  await session.putCandidate({ chromeTabId: 504 });
  const recovery = new RecoveryObservationService(durable, session);
  await recovery.observe({ chromeTabId: 504, kind: "fragment", url: "file:///tmp/a.txt#x", observedAt: 30 });
  assert.equal((await durable.read()).recovery[RESOURCE_A].restoreUrl, "https://example.test/");
  await session.bind({ resourceId: RESOURCE_A, chromeTabId: 504 });
  await recovery.replayForBinding(RESOURCE_A, 504);
  assert.equal((await durable.read()).recovery[RESOURCE_A].restoreUrl, "file:///tmp/a.txt#x");
  assert.deepEqual((await session.read()).pendingNavigation, {});
});

test("Stage 8: Presentation refresh persists a complete latest title+icon snapshot", async () => {
  const durableKey = "browserVfsDurableStateV1";
  installChromeStorage({ local: { [durableKey]: durableWithResource() } });
  const durable = new DurableStore(); const session = new SessionStore();
  await session.bind({ resourceId: RESOURCE_A, chromeTabId: 505 });
  chrome.tabs.get = async () => ({ id: 505, active: true, windowId: 1, index: 0, title: "Current", favIconUrl: "https://example.test/current.ico", incognito: false });
  const presentation = new PresentationService(durable, session);
  await presentation.refreshTab(505);
  const item = (await durable.read()).presentation[RESOURCE_A];
  assert.equal(item.title, "Current");
  assert.equal(item.iconUrl, "https://example.test/current.ico");
});

test("Stage 8/9: incognito tabs are not durably admitted", async () => {
  installChromeStorage();
  const durable = new DurableStore(); const session = new SessionStore(); const tree = new TreeService(durable);
  const coordinator = new AdmissionCoordinator(durable, session, tree);
  await coordinator.handleCreated({ id: 506, active: true, windowId: 2, index: 0, incognito: true, url: "https://private.test/" });
  await coordinator.classifyInventoryTab({ id: 506, active: true, windowId: 2, index: 0, incognito: true, url: "https://private.test/" });
  assert.equal(Object.keys((await durable.read()).nodes).length, 0);
  assert.equal(Object.keys((await session.read()).newTabCandidates).length, 0);
});

test("Stage 9: dangling session Resource references are pruned against durable authority", async () => {
  installChromeStorage();
  const session = new SessionStore();
  await session.bind({ resourceId: RESOURCE_A, chromeTabId: 507 });
  await session.putPending({ operationId: RESOURCE_B, resourceId: RESOURCE_B, chromeTabId: 508, bindingCommitted: false, creationObserved: false });
  await session.pruneAgainstDurable(baseDurable());
  const state = await session.read();
  assert.deepEqual(state.bindings, {});
  assert.deepEqual(state.pendingMaterializations, {});
});
