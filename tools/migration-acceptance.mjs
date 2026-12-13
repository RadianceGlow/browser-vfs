import assert from "node:assert/strict";
import { cpSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, connect, launch, profile, until } from "./lib/browser.mjs";
import { browserSession, evaluate, listTargets } from "./lib/cdp.mjs";
import { click, command } from "./lib/terminal.mjs";
import { inspectStores, readFixture, seedBinding, seedLegacy } from "./lib/legacy-idb.mjs";
import {
  compareGraph,
  convert,
  firstId,
  legacyGraph,
  liveId,
  emptyId,
  badId,
  overlap,
  parentId,
  selectedId,
  leafId,
} from "../tests/stage10/legacy-fixture.mjs";

const dir = profile(),
  bundle = profile(),
  extension = join(bundle, "fixture-extension"),
  graph = legacyGraph();
const checks = [];
function log(check) {
  checks.push(check);
  console.log("PASS", check);
}
const invoke = (page, fn, ...args) =>
  evaluate(page, "(" + fn.toString() + ")(..." + JSON.stringify(args) + ")");
function marker(data) {
  assert.equal(data.version, 3);
  assert.ok(!("previewCache" in data.records));
  assert.equal(data.records.settings.find((s) => s.key === "nodeIdEncoding")?.value, "random-first-v1");
}
let run, browser, worker;
const snapshot = () => evaluate(worker, "__browserVfsDebug.getSnapshot()");
const workerMatch = (t) => t.type === "service_worker" && t.url.includes(run.id);
const ui = (name) =>
  connect(run.port, (t) => t.url === "chrome-extension://" + run.id + "/ui/" + name + ".html");
const current = async () => (await listTargets(run.port)).find(workerMatch);
const tabs = () => evaluate(worker, "chrome.tabs.query({}).then(t=>t.map(tab=>tab.id))");
async function start() {
  run = await launch(dir, { extension });
  browser = await browserSession(run.port);
  worker = await connect(run.port, workerMatch);
}
async function stop() {
  worker?.close();
  browser?.close();
  await run?.stop();
}
async function exerciseUpgrade(page) {
  const seed = (version) => invoke(page, seedLegacy, graph, version);
  const read = (fault) => invoke(page, readFixture, fault);
  const inspect = () => invoke(page, inspectStores);
  await seed("fresh");
  assert.deepEqual((await read()).state.nodes, {});
  marker(await inspect());
  log("ID-G06 fresh v3 and marker");

  await seed(1);
  compareGraph(graph, (await read()).state);
  const fromV1 = await inspect();
  marker(fromV1);
  assert.ok(fromV1.records.presentation.every((row) => row.iconUrl && !("favIconUrl" in row)));
  log("ID-G06 v1 removes previewCache and preserves icons");

  await seed("local");
  const local = () => evaluate(page, "chrome.storage.local.get('browserVfsDurableStateV1')");
  const abort = await read("abort");
  assert.ok(abort.injected);
  assert.equal(abort.error, "persistence.commit_failed");
  assert.deepEqual((await local()).browserVfsDurableStateV1, graph);
  compareGraph(graph, (await read()).state);
  assert.deepEqual(await local(), {});
  marker(await inspect());
  log("ID-G06 legacy local source retained through abort and removed after commit");

  for (const failure of ["abort", "blocked"]) {
    await seed(2);
    const before = await inspect();
    const attempt = await read(failure);
    assert.ok(attempt.injected);
    assert.equal(attempt.error, failure === "abort" ? "persistence.commit_failed" : "persistence.read_failed");
    assert.deepEqual(await inspect(), before);
    compareGraph(graph, (await read()).state);
    marker(await inspect());
    log("ID-G06 " + failure + " preserves every v2 row and permits a clean retry");
  }

  const wrong = await read("marker");
  assert.equal(wrong.error, "integrity.invariant_violation");
  const broken = await inspect();
  assert.equal((await read()).error, "integrity.invariant_violation");
  assert.deepEqual(await inspect(), broken);
  const corrupt = structuredClone(graph);
  delete corrupt.nodes[overlap];
  await invoke(page, seedLegacy, corrupt, 2);
  const before = await inspect();
  assert.equal((await read()).error, "integrity.invariant_violation");
  assert.deepEqual(await inspect(), before);
  log("ID-G06 invalid marker and orphan v2 graph fail closed");

  await seed(2);
  const after = (await read()).state;
  compareGraph(graph, after);
  const physical = await inspect();
  marker(physical);
  assert.equal(physical.records.settings.find((s) => s.key === "fixture.unrelated").value, "preserve");
  assert.deepEqual((await read()).state, after);
  assert.deepEqual(await inspect(), physical);
  log("ID-G05/06 v2 overlap, tied siblings, exact graph and repeat initialization");
}
async function upgrade() {
  assert.equal(await evaluate(worker, "chrome.runtime.getManifest().version"), "0.0.2");
  const probe = await evaluate(worker, "chrome.tabs.create({url:chrome.runtime.getURL('fixture.html')})");
  const page = await connect(run.port, (t) => t.url.endsWith("/fixture.html"));
  await exerciseUpgrade(page);
  // Leave the old graph intact after an aborted upgrade and let the next
  // browser process retry using only the ordinary product startup path.
  await invoke(page, seedLegacy, graph, 2);
  const beforeAbort = await invoke(page, inspectStores);
  const failure = await invoke(page, readFixture, "abort");
  assert.equal(failure.error, "persistence.commit_failed");
  assert.ok(failure.injected);
  assert.deepEqual(await invoke(page, inspectStores), beforeAbort);
  page.close();
  await evaluate(worker, "chrome.tabs.remove(" + probe.id + ")");
  const tabId = await invoke(worker, seedBinding, liveId);
  assert.deepEqual(await tabs(), [tabId]);
  const oldState = await invoke(worker, inspectStores);
  assert.equal(oldState.version, 2);
  // Reload the same unpacked extension path in a new process. Chrome drops
  // session storage on browser exit. The separate worker restart below
  // exercises the retained session case.
  const identity = run.id;
  await stop();
  for (const path of ["manifest.json", "background/service-worker.js"])
    copyFileSync(join("dist", path), join(extension, path));
  await start();
  assert.equal(run.id, identity);
  assert.equal(await evaluate(worker, "chrome.runtime.getManifest().version"), "0.0.3");
  assert.equal(await evaluate(worker, "typeof legacyFixture"), "undefined");
  await until("product entry", () => evaluate(worker, "typeof __browserVfsDebug !== 'undefined'"));
  const s = await snapshot();
  compareGraph(graph, s.durable, true);
  const inventory = await tabs();
  assert.equal(inventory.length, 1);
  assert.deepEqual(
    Object.values(s.session.bindings).map((b) => b.chromeTabId),
    inventory,
  );
  assert.equal(Object.keys(s.durable.nodes).length, Object.keys(graph.nodes).length + 1);
  assert.deepEqual(s.session.pendingMaterializations, {});
  for (const id of [liveId, emptyId, badId]) assert.equal(s.session.bindings[id], undefined);
  marker(await invoke(worker, inspectStores));
  log(
    "ID-G06/07 after abort, unpacked 0.0.2 to 0.0.3 at browser restart, same extension, cleared session, single independent admission",
  );
  return inventory[0];
}
async function openPanel() {
  await evaluate(worker, "chrome.action.openPopup()");
  const popup = await ui("popup");
  await click(popup, "#panel");
  popup.close();
  const panel = await ui("side-panel");
  assert.equal(await command(panel, "pwd"), "/");
  return panel;
}

async function retainedUpgrade(tabId) {
  const c = await openPanel();
  const old = await current();
  const inventory = await tabs();
  // Recreate an old database while all clients are idle. Do not issue any
  // product request on this fixture until a *new* worker has started.
  await invoke(worker, seedLegacy, graph, 2);
  assert.equal(await invoke(worker, seedBinding, liveId), tabId);
  assert.equal((await invoke(worker, inspectStores)).version, 2);
  worker.close();
  await browser.send("Target.closeTarget", { targetId: old.id });
  await until("worker stopped", async () => !(await listTargets(run.port)).some((t) => t.id === old.id));
  assert.equal(await command(c, "pwd"), "/");
  worker = await connect(run.port, (t) => workerMatch(t) && t.id !== old.id);
  const s = await snapshot();
  compareGraph(graph, s.durable, true);
  assert.equal(Object.keys(s.durable.nodes).length, Object.keys(graph.nodes).length);
  assert.deepEqual(s.session.pendingMaterializations, {});
  assert.deepEqual(s.session.bindings, { [liveId]: { resourceId: liveId, chromeTabId: tabId } });
  assert.deepEqual(await tabs(), inventory);
  marker(await invoke(worker, inspectStores));
  assert.match(await command(c, "stat project/leaf"), /^runtime +live$/m);
  assert.match(await command(c, "stat @" + convert(firstId)), /^runtime +dormant$/m);
  log(
    "ID-G07 v2 worker restart preserves exact Tab and Resource binding, settles pending and retains dormant data",
  );
  return c;
}

async function terminals(c) {
  await click(c, "#launch");
  const w = await ui("workspace");
  const wid = await evaluate(w, "chrome.windows.getCurrent().then(w=>w.id)");
  const project = "@" + convert(parentId),
    short = project.slice(0, 9);
  assert.equal(await command(c, "cd project"), short);
  assert.equal(await command(c, "pwd --full"), project);
  assert.equal(await command(w, "pwd"), "/");
  assert.equal(await command(w, "resolve " + short), short);
  assert.equal(await command(w, "resolve --full " + short.toLowerCase()), project);
  assert.ok((await command(w, "tree / --full")).includes("@" + convert(leafId)));
  assert.ok((await command(c, "ls")).includes("@" + convert(overlap).slice(0, 8)));
  assert.equal(await command(w, "config admission.parent --full"), "admission.parent  @" + convert(selectedId));
  for (const [key, id] of [
    [firstId, emptyId],
    [overlap, badId],
  ]) {
    const stat = await command(c, "stat --full @" + convert(key));
    assert.ok(stat.includes("resource    " + id));
    assert.ok(stat.includes("restoreUrl  " + JSON.stringify(graph.recovery[id].restoreUrl)));
  }
  await command(w, "config display.idLength 6");
  assert.match(await command(c, "stat @111111 --full", true), /address\.id_ambiguous/);
  assert.equal(await command(c, "pwd"), project.slice(0, 7));
  await command(c, "config display.idLength 8");
  assert.equal(await command(w, "config display.idLength"), "display.idLength  8");
  // overlap is a valid old ID and a different migrated node's complete ID.
  // Deliver a real unversioned request from each authenticated host.
  const before = (await snapshot()).durable;
  for (const page of [c, w]) {
    const stale = {
      kind: "application",
      envelope: {
        requestId: "0".repeat(26),
        cwd: { kind: "node", nodeId: overlap },
        request: {
          intent: "createNode",
          args: {
            parent: { kind: "identity", target: { kind: "node", nodeId: overlap } },
            name: { kind: "named", value: "stale" },
          },
        },
      },
    };
    const response = await evaluate(
      page,
      "chrome.runtime.sendMessage(" + JSON.stringify(stale) + ").then(r=>r??null)",
    );
    assert.equal(response, null);
  }
  assert.deepEqual((await snapshot()).durable, before);
  assert.equal(await command(w, "resolve --full @" + overlap), "@" + convert(firstId));
  assert.equal(await command(c, "pwd --full"), project);
  assert.equal(await command(w, "pwd"), "/");
  log(
    "ID-G04/07/09 C and W migrated locators, errors, stored recovery, shared config, independent cwd, stale clients fenced",
  );
  // Ensure that the shared commit path keeps the marker and unrelated settings.
  const physical = await invoke(worker, inspectStores);
  marker(physical);
  assert.equal(physical.records.settings.find((x) => x.key === "fixture.unrelated").value, "preserve");
  w.close();
  await evaluate(worker, "chrome.windows.remove(" + wid + ")");
  c.close();
}

async function verifyRestart() {
  const identity = run.id;
  await stop();
  await start();
  assert.equal(run.id, identity);
  const s = await until("v3 restart", snapshot);
  compareGraph(graph, s.durable, true);
  assert.equal(s.session.bindings[liveId], undefined);
  assert.equal((await tabs()).length, 1);
  marker(await invoke(worker, inspectStores));
  const panel = await openPanel();
  assert.equal(await command(panel, "resolve --full project"), "@" + convert(parentId));
  assert.equal(await command(panel, "pwd"), "/");
  panel.close();
  log("ID-G07/09 v3 browser restart preserves mapping, resets cwd and never silently restores a binding");
}
try {
  cpSync("dist", extension, { recursive: true });
  const manifest = JSON.parse(readFileSync("dist/manifest.json", "utf8"));
  writeFileSync(
    join(extension, "manifest.json"),
    JSON.stringify({
      ...manifest,
      version: "0.0.2",
      background: { ...manifest.background, service_worker: "background/service-worker.js" },
    }),
  );
  writeFileSync(join(extension, "background/service-worker.js"), "globalThis.legacyFixture = true;");
  writeFileSync(join(extension, "fixture.html"), "<!doctype html><title>Migration fixture</title>");
  await start();
  const tab = await upgrade();
  const c = await retainedUpgrade(tab);
  await terminals(c);
  await verifyRestart();
  writeFileSync(".agent/runtime/migration-report.json", JSON.stringify({ status: "PASS", checks }));
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  try {
    await stop();
  } finally {
    cleanup(dir);
    cleanup(bundle);
  }
}
