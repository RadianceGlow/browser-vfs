// Regression probes from STAGE10E_AUDIT_TESTS.mjs, extended with state and transport assertions.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { CliSession } from "../../dist/cli/session.js";
import { send } from "../../dist/interaction/client.js";
import { setup } from "./fixture.mjs";

async function external(f, id) {
  const tab = { id, windowId: 2, url: "about:blank", incognito: false };
  f.tabs.set(id, tab);
  await f.admission.handleCreated(tab);
  await f.admission.handleTopLevelCommitted({ tabId: id, frameId: 0, url: tab.url });
}

// Wait for actual classification rather than assuming it finished after a fixed sleep.
async function settled(f) {
  const end = Date.now() + 2000;
  for (;;) {
    const s = await f.session.read();
    if (!Object.keys(s.pendingMaterializations).length && !Object.keys(s.newTabCandidates).length) return s;
    assert.ok(Date.now() < end, "creation or candidate still pending");
    await sleep(10);
  }
}
for (const outcome of ["success", "rejection"]) {
  test(
    "AUDIT-01 late create " + outcome + " releases ordinary admissions without retry or rebinding",
    { timeout: 10000 },
    async () => {
      const f = setup();
      await f.run("touch a");
      const id = (await f.run("attach a about:blank")).value.data.resourceId;
      const gate = Promise.withResolvers();
      const create = chrome.tabs.create;
      let attempts = 0;
      chrome.tabs.create = async (args) => {
        attempts++;
        await gate.promise;
        if (outcome === "rejection") throw Error("late rejection");
        return create(args);
      };
      const result = await f.run("open a");
      assert.equal(result.error.type, "runtime.timeout");
      assert.deepEqual(result.effects, { state: "unknown", knownChanges: [] });
      // Same URL, different Tab. Its events precede completion of the original call.
      await external(f, 98);
      assert.equal(Object.keys((await f.session.read()).pendingMaterializations).length, 1);
      assert.equal((await f.run("open a")).error.type, "conflict.runtime_changed");
      gate.resolve();
      await settled(f);
      await external(f, 99);
      const state = await settled(f);
      const expected = outcome === "success" ? [20, 98, 99] : [98, 99];
      assert.deepEqual(
        Object.values(state.bindings)
          .map((b) => b.chromeTabId)
          .sort(),
        expected,
      );
      assert.equal(state.bindings[id], undefined);
      assert.deepEqual([...f.tabs.keys()].sort(), expected);
      assert.equal(Object.keys((await f.durable.read()).resources).length, 1 + expected.length);
      assert.equal(attempts, 1);
      assert.equal(
        f.calls.some(([op]) => op === "remove"),
        false,
      );
      assert.deepEqual(result.effects, { state: "unknown", knownChanges: [] });
    },
  );
}

test(
  "AUDIT-02 stalled stat returns unavailable and releases the shared queue",
  { timeout: 10000 },
  async () => {
    const f = setup();
    for (const line of ["touch a", "attach a about:blank", "open a"]) assert.ok((await f.run(line)).ok);
    const before = (await f.session.read()).bindings;
    const query = chrome.tabs.query,
      entered = Promise.withResolvers(),
      held = Promise.withResolvers();
    chrome.tabs.query = () => {
      entered.resolve();
      return held.promise;
    };
    const stat = f.run("stat a");
    await entered.promise;
    const next = f.run("touch survivor");
    const signal = AbortSignal.timeout(5200);
    try {
      const [read, write] = await Promise.race([
        Promise.all([stat, next]),
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(Error("stat blocked the shared queue")), {
            once: true,
          }),
        ),
      ]);
      assert.ok(read.ok && write.ok);
      assert.deepEqual(read.value.resource.runtime, { kind: "unavailable" });
      assert.deepEqual((await f.session.read()).bindings, before);
      assert.ok((await f.durable.read()).nodes[write.value.data.nodeId]);
    } finally {
      chrome.tabs.query = query;
      held.resolve([...f.tabs.values()]);
    }
    assert.equal((await f.run("stat a")).value.resource.runtime.kind, "live");
  },
);

function transport(f, intercept = (response) => response) {
  globalThis.location = { pathname: "/ui/workspace.html" };
  const calls = [];
  chrome.runtime = {
    sendMessage: async ({ envelope }) => {
      const response = await f.app.dispatch(envelope);
      calls.push({ intent: envelope.request.intent, response });
      return intercept(response, envelope.request.intent);
    },
  };
  return { cli: new CliSession(send), calls };
}

test("AUDIT-03 correlated command and query failures preserve the last cwd without recovery reads", async () => {
  const f = setup();
  const { cli, calls } = transport(f);
  await cli.submit("touch a");
  await cli.submit("cd a");
  const cwd = cli.cwd;
  assert.equal(cwd.kind, "node");
  calls.length = 0;
  f.durable.read = async () => {
    throw Error("injected read failure");
  };
  for (const line of ["touch a", "ls"]) {
    const out = await cli.submit(line);
    assert.equal(out.kind, "error");
    assert.match(out.text, /^EIO \[persistence\.read_failed\]/);
    assert.deepEqual(cli.cwd, cwd);
    assert.equal(calls.at(-1).response.cwd, undefined);
  }
  assert.deepEqual(
    calls.map((c) => c.intent),
    ["createNode", "listChildren"],
  );
  assert.deepEqual(calls[0].response.result.effects, { state: "none" });
  assert.ok(!("effects" in calls[1].response.result));
});

for (const [name, corrupt] of Object.entries({
  "lost message": () => {
    throw Error("channel closed");
  },
  "wrong correlation": (r) => ({ ...r, requestId: "0".repeat(26) }),
  "invalid DTO": (r) => ({ ...r, result: { ok: false, error: { code: "EIO" } } }),
  "missing success cwd": ({ cwd, ...r }) => r,
})) {
  test("AUDIT-03 " + name + " still refreshes once without replay", async () => {
    const f = setup();
    const { cli, calls } = transport(f, (response, intent) =>
      intent === "createNode" ? corrupt(response) : response,
    );
    const out = await cli.submit("touch once");
    assert.match(out.text, /Response lost/);
    assert.deepEqual(
      calls.map((c) => c.intent),
      ["createNode", "validateCwd"],
    );
    assert.equal(Object.keys((await f.durable.read()).nodes).length, 1);
  });
}
