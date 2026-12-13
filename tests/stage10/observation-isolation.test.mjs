import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { setup } from "./fixture.mjs";
import { Application } from "../../dist/application/application.js";
import { Materializer } from "../../dist/runtime/materializer.js";
import { LifecycleService } from "../../dist/lifecycle/lifecycle-service.js";
import { PresentationService } from "../../dist/observation/presentation-service.js";
import { RecoveryObservationService } from "../../dist/observation/recovery-service.js";
import { invocation } from "../../dist/cli/commands.js";
import { ROOT } from "../../dist/domain/types.js";

async function fixture() {
  const f = setup(),
    { durable, session, admission } = f;
  const recovery = new RecoveryObservationService(durable, session),
    presentation = new PresentationService(durable, session);
  const app = new Application(
    durable,
    session,
    new Materializer(durable, session, admission, recovery, presentation),
    new LifecycleService(durable, session, admission),
  );
  const run = (line) => app.execute(invocation(line, ROOT).request);
  await run("touch a");
  const id = (await run("attach a about:blank")).value.data.resourceId;
  return { ...f, recovery, presentation, run, id };
}

function observeBeforeBinding(f, observation) {
  const create = chrome.tabs.create;
  chrome.tabs.create = async (args) => {
    const tab = await create(args);
    await f.recovery.observe(observation);
    return tab;
  };
}

function verified(result, id) {
  assert.equal(result.value.outcome, "applied");
  assert.deepEqual(result.effects, {
    state: "confirmed",
    changes: ["runtime.tab_created", "runtime.bound"].map((type) => ({
      type,
      resourceId: id,
      chromeTabId: 20,
    })),
  });
}

test(
  "AUDIT-05 never-settling presentation is bounded, reports a diagnostic and permits the next refresh",
  { timeout: 5000 },
  async (t) => {
    const f = await fixture(),
      get = chrome.tabs.get,
      errors = t.mock.method(console, "error", () => {});
    let count = 0;
    chrome.tabs.get = async (tab) => (++count === 2 ? new Promise(() => {}) : get(tab));
    const result = await f.run("open a");
    verified(result, f.id);
    assert.ok((await f.run("touch survivor")).ok);
    f.tabs.get(20).title = "fresh";
    await f.presentation.refreshTab(20);
    assert.equal(errors.mock.calls[0].arguments[1].issue.type, "runtime.timeout");
    assert.equal((await f.durable.read()).presentation[f.id].title, "fresh");
    verified(result, f.id);
  },
);

test(
  "AUDIT-05 rejected observers report independently and never revoke successful open",
  { timeout: 3000 },
  async (t) => {
    const f = await fixture(),
      errors = t.mock.method(console, "error", () => {});
    f.recovery.replayForBinding = async () => {
      throw Error("replay failed");
    };
    f.presentation.refreshTab = () => {
      throw Error("refresh failed");
    };
    const result = await f.run("open a");
    assert.ok((await f.run("touch survivor")).ok);
    await sleep(0);
    assert.deepEqual(errors.mock.calls.map((c) => c.arguments[1].message).sort(), [
      "refresh failed",
      "replay failed",
    ]);
    verified(result, f.id);
    assert.equal((await f.session.read()).bindings[f.id].chromeTabId, 20);
  },
);

test(
  "AUDIT-05 held replay releases the user queue and preserves equal-time navigation order",
  { timeout: 3500 },
  async () => {
    const f = await fixture(),
      take = f.session.takeBufferedNavigation.bind(f.session);
    const entered = Promise.withResolvers(),
      held = Promise.withResolvers();
    const observation = (url) => ({
      kind: "committed",
      url: "https://example.test/" + url,
      observedAt: Date.now() + 1000,
      chromeTabId: 20,
    });
    const a = observation("first"),
      b = { ...a, url: "https://example.test/last" };
    f.session.takeBufferedNavigation = async (...args) => {
      entered.resolve();
      await held.promise;
      return take(...args);
    };
    observeBeforeBinding(f, a);
    const opened = f.run("open a");
    await entered.promise;
    verified(await opened, f.id);
    assert.deepEqual((await f.session.read()).pendingNavigation[20], [a]);
    const next = f.recovery.observe(b);
    assert.ok((await f.run("touch survivor")).ok);
    held.resolve();
    await next;
    assert.equal((await f.durable.read()).recovery[f.id].restoreUrl, b.url);
    assert.deepEqual((await f.session.read()).pendingNavigation, {});
  },
);

test(
  "AUDIT-05 candidate cleanup preserves pre-binding navigation until delayed replay consumes it",
  { timeout: 3500 },
  async () => {
    const f = await fixture(),
      cleanup = f.session.cleanupCandidate.bind(f.session),
      take = f.session.takeBufferedNavigation.bind(f.session),
      replay = f.recovery.replayForBinding.bind(f.recovery);
    const held = Promise.withResolvers(),
      cleaned = Promise.withResolvers(),
      replayed = Promise.withResolvers();
    const observation = {
      chromeTabId: 20,
      kind: "committed",
      url: "https://example.test/prebound",
      observedAt: Date.now() + 1000,
    };
    observeBeforeBinding(f, observation);
    f.session.cleanupCandidate = async (id) => {
      await cleanup(id);
      cleaned.resolve(id);
    };
    f.session.takeBufferedNavigation = async (...args) => {
      await held.promise;
      return take(...args);
    };
    f.recovery.replayForBinding = (...args) => {
      const result = replay(...args);
      replayed.resolve(result);
      return result;
    };
    try {
      verified(await f.run("open a"), f.id);
      assert.equal(await cleaned.promise, 20);
      assert.ok((await f.run("touch survivor")).ok);
      const state = await f.session.read();
      assert.equal(state.newTabCandidates[20], undefined);
      assert.deepEqual(state.pendingNavigation[20], [observation]);
    } finally {
      held.resolve();
      await replayed.promise;
    }
    assert.equal((await f.durable.read()).recovery[f.id].restoreUrl, observation.url);
    assert.deepEqual((await f.session.read()).pendingNavigation, {});
  },
);

test(
  "AUDIT-05 late projections and navigation cannot follow a Tab to another owner",
  { timeout: 3000 },
  async () => {
    const f = await fixture(),
      get = chrome.tabs.get;
    const entered = Promise.withResolvers(),
      held = Promise.withResolvers();
    let count = 0;
    chrome.tabs.get = async (id) => {
      if (++count === 2) {
        entered.resolve();
        await held.promise;
        return { id, title: "stale" };
      }
      return get(id);
    };
    const result = await f.run("open a");
    await entered.promise;
    await f.run("touch b");
    const other = (await f.run("attach b about:blank")).value.data.resourceId;
    await f.session.unbindByTabId(20);
    await f.session.putCandidate({ chromeTabId: 20 });
    await f.recovery.observe({
      chromeTabId: 20,
      kind: "committed",
      url: "https://example.test/previous-owner",
      observedAt: Date.now(),
    });
    await f.session.bind({ resourceId: f.id, chromeTabId: 20 });
    assert.equal((await f.session.read()).pendingNavigation[20].length, 1);
    await f.session.unbindByTabId(20);
    assert.deepEqual((await f.session.read()).pendingNavigation, {});
    const obs = {
      chromeTabId: 20,
      kind: "committed",
      url: "https://example.test/new-owner",
      observedAt: Date.now() + 1000,
    };
    await f.recovery.observe(obs);
    await f.session.bind({ resourceId: other, chromeTabId: 20 });
    await f.recovery.replayForBinding(f.id, 20);
    assert.deepEqual((await f.session.read()).pendingNavigation[20], [obs]);
    held.resolve();
    await f.presentation.refreshTab(20, f.id);
    const state = await f.durable.read();
    assert.deepEqual(state.presentation, {});
    assert.equal(state.recovery[f.id].restoreUrl, "about:blank");
    await f.recovery.replayForBinding(other, 20);
    assert.equal((await f.durable.read()).recovery[other].restoreUrl, obs.url);
    verified(result, f.id);
  },
);

test("AUDIT-05 a navigation between binding and open verification follows earlier buffered events", async () => {
  const f = await fixture(),
    get = chrome.tabs.get;
  const first = {
    chromeTabId: 20,
    kind: "committed",
    url: "https://example.test/first",
    observedAt: Date.now() + 1000,
  };
  const last = { ...first, kind: "fragment", url: first.url + "#last" };
  observeBeforeBinding(f, first);
  chrome.tabs.get = async (id) => {
    chrome.tabs.get = get;
    await f.recovery.observe(last);
    return get(id);
  };
  verified(await f.run("open a"), f.id);
  await f.recovery.replayForBinding(f.id, 20);
  assert.equal((await f.durable.read()).recovery[f.id].restoreUrl, last.url);
  assert.deepEqual((await f.session.read()).pendingNavigation, {});
});

test("AUDIT-05 replacement and pruning drop buffers for obsolete bindings", async () => {
  const f = await fixture();
  for (const chromeTabId of [40, 50]) {
    await f.session.putCandidate({ chromeTabId });
    await f.recovery.observe({
      chromeTabId,
      kind: "committed",
      url: "https://example.test/old",
      observedAt: Date.now(),
    });
  }
  await f.session.bind({ chromeTabId: 40, resourceId: f.id });
  await f.session.replaceTabId(40, 41);
  const state = await f.session.read();
  assert.equal(state.bindings[f.id].chromeTabId, 41);
  assert.deepEqual(Object.keys(state.pendingNavigation), ["50"]);
  await f.session.unbindByTabId(41);
  await f.session.bind({ chromeTabId: 50, resourceId: f.id });
  await f.session.pruneAgainstDurable({ ...(await f.durable.read()), resources: {}, recovery: {} });
  assert.deepEqual((await f.session.read()).pendingNavigation, {});
});
