import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT } from "../../dist/domain/types.js";
import { CliSession } from "../../dist/cli/session.js";
import { TransportLoss } from "../../dist/interaction/client.js";
import { commands } from "../../dist/cli/commands.js";
import { DurableStore } from "../../dist/storage/durable-store.js";
import { bounded } from "../../dist/runtime/operations.js";

import { setup } from "./fixture.mjs";

const fail = () => {
  throw Error("injected");
};
test("B06–08 per-document cwd, safe rendering, lexical/option/help purity", async () => {
  const f = setup();
  let calls = 0;
  const c = new CliSession((...args) => {
      calls++;
      return f.send(...args);
    }),
    w = new CliSession(f.send);
  for (const token of Object.keys(commands)) assert.equal((await c.submit(token + " --help")).kind, "help");
  for (const s of ["", "   ", "touch '", "rm --xyz", "pwd extra", "touch //"]) await c.submit(s);
  assert.equal(calls, 0);
  await Promise.all(["touch a", "cd a", "touch child"].map((s) => c.submit(s)));
  const id = c.cwd.nodeId;
  assert.ok(id);
  assert.deepEqual(w.cwd, ROOT);
  assert.match((await c.submit("tree /")).text, /^\/\n└── "a"  @\w+\n    └── "child"  @\w+$/);
  assert.match((await c.submit("stat .")).text, /\nparent +\/\nindex +0\nresource +absent$/);
  await c.submit("cd unknown");
  assert.equal(c.cwd.nodeId, id);
  await w.submit("name a b");
  await w.submit("touch p");
  assert.equal((await w.submit("reorder b --last")).kind, "success");
  assert.equal((await c.submit("pwd --full")).text, "@" + id);
  await w.submit("mv b p");
  await w.submit("splice p");
  assert.equal((await c.submit("pwd --full")).text, "@" + id);
  await w.submit("rm -r b");
  assert.equal((await c.submit("tree")).text, "/");
  assert.deepEqual(c.cwd, ROOT);
  for (const line of ["touch /", 'touch "(unnamed)"', 'touch "  "', 'touch "\\u202e\\n<x>"'])
    assert.equal((await c.submit(line)).kind, "success");
  assert.equal((await c.submit('name "(unnamed)" ""')).kind, "error");
  assert.equal((await c.submit('name "(unnamed)" "a/b"')).kind, "error");
  assert.equal((await c.submit("touch dup")).kind, "success");
  assert.equal((await c.submit("touch dup")).kind, "success");
  const many = await c.submit("resolve dup --full");
  assert.equal(many.kind, "query");
  assert.equal(new Set(many.text.split("\n")).size, 2);
  const out = (await c.submit("ls")).text;
  assert.ok(
    out.includes("(unnamed)  @") &&
      out.includes('"(unnamed)"') &&
      out.includes('"  "') &&
      out.includes("\\u202e\\n<x>"),
  );
});
test("D06 lost response only refreshes current state, no mutation replay", async () => {
  const f = setup(),
    calls = [];
  const c = new CliSession(async (...args) => {
    calls.push(args[0].intent);
    const reply = await f.send(...args);
    if (calls.length === 1) throw new TransportLoss();
    return reply;
  });
  assert.match((await c.submit("touch a")).text, /unknown/);
  assert.deepEqual(calls, ["createNode", "validateCwd"]);
  assert.equal(Object.keys((await f.durable.read()).nodes).length, 1);
});
test("D03 exact URL, Chrome rejection, live/noop and partial goto", async () => {
  const f = setup();
  await f.run("touch a");
  await f.run('attach a ""');
  const original = chrome.tabs.create;
  chrome.tabs.create = async () => fail();
  assert.equal((await f.run("open a")).error.type, "runtime.create_failed");
  chrome.tabs.create = original;
  const [first, again] = await Promise.all([f.run("open a"), f.run("open a")]);
  assert.equal(first.value.outcome, "applied");
  assert.equal(again.value.outcome, "noop");
  assert.deepEqual(f.calls, [["create", { windowId: 2, active: false, url: "" }]]);
  const before = await f.durable.read();
  chrome.windows.update = async () => fail();
  const r = await f.run("goto a");
  assert.equal(r.error.type, "runtime.focus_failed");
  assert.equal(r.effects.state, "unknown");
  assert.equal(r.effects.knownChanges[0].type, "runtime.activated");
  assert.deepEqual(await f.durable.read(), before);
  chrome.tabs.query = async () => fail();
  assert.ok(!(await f.run("close a")).ok);
  assert.equal(f.tabs.size, 1);
  await assert.rejects(bounded("test", new Promise(() => {}), 15), (e) => e.issue.type === "runtime.timeout");
});
test("D03 failed binding leaves actual Tab for independent admission", async () => {
  const f = setup();
  await f.run("touch a");
  const id = (await f.run("attach a url")).value.data.resourceId;
  const bind = f.session.bind.bind(f.session);
  f.session.bind = async (b) => {
    if (b.resourceId === id) fail();
    await bind(b);
  };
  const result = await f.run("open a");
  assert.equal(result.error.type, "runtime.binding_failed");
  assert.equal(result.effects.changes[0].type, "runtime.tab_created");
  for (let i = 0; i < 80 && Object.keys((await f.session.read()).bindings).length === 0; i++) await sleep(5);
  const s = await f.session.read();
  assert.equal(s.bindings[id], undefined);
  assert.equal(Object.keys(s.bindings).length, 1);
  assert.equal(f.tabs.size, 1);
  assert.equal(f.calls.length, 1);
  assert.equal(Object.keys((await f.durable.read()).resources).length, 2);
});
test("D03 unknown binding retained by exact correlation", async () => {
  const f = setup();
  await f.run("touch a");
  await f.run("attach a url");
  const read = f.session.read.bind(f.session);
  f.session.bind = async () => {
    f.session.read = async () => fail();
    fail();
  };
  f.admission.notifyPendingChanged = () => {};
  const r = await f.run("open a");
  f.session.read = read;
  assert.equal(r.effects.state, "unknown");
  assert.equal(r.error.type, "runtime.binding_failed");
  assert.equal(Object.values((await read()).pendingMaterializations)[0].chromeTabId, 20);
  assert.equal(f.calls.length, 1);
});
async function tree() {
  const f = setup();
  for (const name of ["a", "a/b", "a/c"])
    for (const s of ["touch " + name, "attach " + name + " https://example.test", "open " + name])
      assert.ok((await f.run(s)).ok, s);
  await f.run("config admission.parent a");
  return f;
}
test("D4 fail-stop at second close and release reservation", { timeout: 3000 }, async () => {
  const f = await tree();
  const before = await f.durable.read(),
    remove = chrome.tabs.remove;
  chrome.tabs.remove = async (id) => {
    if (id === 21) fail();
    await remove(id);
  };
  const r = await f.run("rm -r a");
  assert.equal(r.error.type, "runtime.close_failed");
  assert.deepEqual(
    r.effects.changes.map((e) => e.type),
    ["runtime.tab_closed", "runtime.unbound"],
  );
  assert.deepEqual([...f.tabs.keys()], [21, 22]);
  assert.deepEqual(await f.durable.read(), before);
  chrome.tabs.remove = remove;
  assert.ok((await f.run("rm -r a")).ok);
  assert.deepEqual((await f.durable.read()).selectedAdmissionParent, ROOT);
});
test("D4 final abort after runtime barrier", async () => {
  const f = await tree(),
    before = await f.durable.read();
  chrome.storage.local.set = async () => {
    throw new DOMException("abort", "AbortError");
  };
  const r = await f.run("rm -r a");
  assert.equal(r.error.type, "persistence.commit_failed");
  assert.equal(r.effects.changes.length, 6);
  assert.deepEqual(await f.durable.read(), before);
  assert.equal(f.tabs.size, 0);
});
test("D2 user queue and admission survive teardown with independent onRemoved", { timeout: 3000 }, async () => {
  const f = await tree();
  const remove = chrome.tabs.remove;
  chrome.tabs.remove = async (id) => {
    if (id === 20) {
      const t = { id: 99, windowId: 2, url: "about:blank" };
      f.tabs.set(99, t);
      await f.admission.handleCreated(t);
      await f.admission.handleTopLevelCommitted({ tabId: 99, frameId: 0, url: t.url });
      await sleep(20);
    }
    await remove(id);
  };
  const [r, next] = await Promise.all([f.run("rm -r a"), f.run("touch survivor")]);
  assert.ok(r.ok);
  assert.ok(next.ok);
  for (let i = 0; i < 80 && !Object.keys((await f.durable.read()).resources).length; i++) await sleep(5);
  const s = await f.durable.read();
  assert.equal(Object.keys(s.nodes).length, 2);
  assert.ok(Object.values(s.nodes).every((n) => n.parent.kind === "root"));
});
test("C1 typed rejection never executes an invalid request", async () => {
  const { app } = setup();
  for (const [args, type] of [
    [{ key: "other", value: false }, "config.unknown_key"],
    [{ key: "admission.parent", value: 2 }, "config.invalid_value"],
    [{ key: "display.idLength", value: "6" }, "config.invalid_value"],
    [{ key: "display.idLength", value: 27 }, "config.invalid_value"],
    [{ key: "admission.parent", value: { kind: "identity", target: "/" } }, "command.invalid_argument"],
  ]) {
    const r = await app.execute({ intent: "setConfig", args });
    assert.equal(r.error.type, type);
    assert.equal(r.effects.state, "none");
  }
});

test("display.idLength is global and --full never changes stored identities or cwd", async () => {
  const f = setup();
  const c = new CliSession(f.send),
    w = new CliSession(f.send);
  const run = async (cli, line) => {
    const out = await cli.submit(line);
    assert.notEqual(out.kind, "error", line + " => " + out.text);
    return out.text;
  };
  assert.equal(await run(c, "config"), "admission.parent  /\ndisplay.idLength  6");
  const created = await run(c, "touch example");
  assert.match(created, /^applied  @[0-9A-HJKMNP-TV-Z]{16}[0-7][0-9A-HJKMNP-TV-Z]{9}$/);
  const full = created.split("  ")[1],
    id = full.slice(1);
  assert.equal(await run(c, "cd example"), full.slice(0, 7));
  assert.equal(c.prompt, full.slice(0, 7));
  assert.equal(await run(c, "pwd --full"), full);
  assert.equal(c.prompt, full.slice(0, 7));
  assert.equal(await run(c, "config admission.parent ."), "applied  admission.parent  " + full.slice(0, 7));
  const changed = await f.run("config display.idLength 12");
  assert.deepEqual(changed.effects.changes, [{ type: "config.changed", key: "display.idLength", value: 12 }]);
  assert.equal(await run(w, "config admission.parent"), "admission.parent  " + full.slice(0, 13));
  assert.equal(await run(c, "pwd"), full.slice(0, 13));
  assert.equal(c.prompt, full.slice(0, 13));
  assert.equal(c.cwd.nodeId, id);
  assert.equal(await run(w, "config --full admission.parent"), "admission.parent  " + full);
  assert.equal(await run(w, "resolve example"), full.slice(0, 13));
  assert.equal(await run(c, "touch child").then((t) => t.split("@")[1].length), 26);
  const child = (await run(c, "resolve --full child")).slice(1);
  await run(w, "config display.idLength 1");
  assert.equal(await run(w, "ls"), '"example"  ' + full.slice(0, 2));
  assert.equal(await run(c, "ls"), '"child"  @' + child[0]);
  assert.ok((await run(w, "tree --full /")).includes("@" + child));
  await run(w, "config display.idLength 6");
  const attached = await run(c, "attach . " + id);
  const state = await new DurableStore().read();
  const [rid] = Object.keys(state.resources);
  assert.equal(rid.length, 26);
  assert.equal(state.resources[rid].nodeId, id);
  assert.equal(state.nodes[child].parent.nodeId, id);
  assert.equal(state.selectedAdmissionParent.nodeId, id);
  assert.equal(state.recovery[rid].restoreUrl, id);
  assert.equal(attached, "applied  " + full.slice(0, 7) + "  resource " + rid.slice(0, 6));
  const stat = await run(w, "stat " + full);
  assert.ok(stat.includes("resource    " + rid.slice(0, 6) + "\n"));
  assert.ok(stat.includes('restoreUrl  "' + id + '"'));
  assert.ok((await run(w, "stat --full " + full)).includes("resource    " + rid + "\n"));
  assert.equal(await run(w, "config display.idLength"), "display.idLength  6");
  assert.equal((await w.submit("config display.idLength 27")).kind, "error");
  assert.deepEqual(await f.durable.read(), state);
  assert.equal(await run(c, "config display.idLength 26"), "applied  display.idLength  26");
  assert.equal(await run(c, "pwd"), full);
  assert.equal(await run(w, "resolve example"), full);
});
