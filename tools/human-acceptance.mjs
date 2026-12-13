import { profile, cleanup, launch as start, until } from "./lib/browser.mjs";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { browserSession, CdpSession, evaluate, listTargets } from "./lib/cdp.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const RUNTIME = join(ROOT, ".agent/runtime");
const PROFILE = profile();
const FIXTURE_PORT = 8788;
const REPORT = join(RUNTIME, "human-acceptance-report.json");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (v, m) => {
  if (!v) throw new Error(m);
};
async function waitFor(name, fn, timeout = 12000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await sleep(120);
  }
  throw new Error(`Timed out waiting for ${name}${last ? `: ${last.message}` : ""}`);
}
function serve(root, port) {
  const types = {
    ".html": "text/html; charset=utf-8",
    ".xml": "application/xml",
    ".crx": "application/x-chrome-extension",
  };
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, `http://127.0.0.1:${port}`).pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(resolve(root))) return res.writeHead(403).end();
    try {
      const body = readFileSync(path);
      res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" });
      res.end(body);
    } catch {
      if (!res.headersSent) res.writeHead(404);
      res.end();
    }
  });
  return new Promise((ok, bad) => {
    server.once("error", bad);
    server.listen(port, "127.0.0.1", () => ok(server));
  });
}

async function closeServer(server) {
  try {
    server.closeAllConnections?.();
  } catch {}
  await Promise.race([new Promise((resolve) => server.close(resolve)), sleep(1500)]);
}
async function launch(p) {
  const r = await start(p, {
    headed: true,
    extra: ["--window-size=1100,780", "--force-device-scale-factor=1"],
  });
  if (r.chrome.input) await until("native window", async () => (await r.chrome.input("list")).length);
  return r;
}
async function stop(run, human = false) {
  if (human) {
    await input(run, "combo", "alt", "f4").catch(async (e) => {
      if (!run.chrome.input) throw e;
      await waitFor("Alt+F4 process ended before keyup", () => run.chrome.exitCode === 0, 2500);
    });
    await waitFor("Alt+F4 exit", () => run.chrome.exitCode !== null, 7000);
  } else await run.stop();
}
async function worker(port, id) {
  const t = await waitFor(
    "service worker",
    async () =>
      (await listTargets(port)).find(
        (x) => x.type === "service_worker" && x.url.startsWith(`chrome-extension://${id}/`),
      ),
    15000,
  );
  const s = await new CdpSession(t.webSocketDebuggerUrl).connect();
  await s.send("Runtime.enable");
  return s;
}
async function ev(s, code) {
  return evaluate(s, `(async()=>(${code}))()`);
}
async function snap(s) {
  return ev(s, `await globalThis.__browserVfsDebug.getSnapshot()`);
}
async function tabs(s) {
  return ev(
    s,
    `await chrome.tabs.query({}).then(xs=>xs.map(t=>({id:t.id,url:t.url,pendingUrl:t.pendingUrl,openerTabId:t.openerTabId,active:t.active})))`,
  );
}
function nodeForTab(s, tabId) {
  const b = Object.values(s.session.bindings).find((x) => x.chromeTabId === tabId);
  if (!b) return null;
  const r = s.durable.resources[b.resourceId];
  return r ? { binding: b, resource: r, node: s.durable.nodes[r.nodeId] } : null;
}
async function input(run, kind, ...args) {
  if (run.chrome.input) {
    const windows = await run.chrome.input("list");
    const win = run.popup ? windows[0] : windows.find((w) => w[2]);
    if (!win) throw Error("No browser window");
    if (kind === "type") return run.chrome.input("text", win[0], args[0]);
    const key = (name) =>
      ({ ctrl: 17, enter: 13, alt: 18, f4: 115, shift: 16, tab: 9, home: 36, down: 40, escape: 27 })[name] ??
      name.toUpperCase().charCodeAt(0);
    return run.chrome.input("key", win[0], key(args.pop()), ...args.map(key));
  }
  const r = spawnSync("python3", ["tools/x11_input.py", "--display", process.env.DISPLAY, kind, ...args], {
    timeout: 5000,
    encoding: "utf8",
  });
  if (r.status !== 0) throw Error("X11 input failed: " + (r.error ?? r.stderr));
}
async function typeUrl(run, url) {
  await input(run, "combo", "ctrl", "l");
  await input(run, "type", url);
  await input(run, "key", "enter");
}

let fixtures, run, sw;
const steps = [];
try {
  if (
    process.platform !== "win32" &&
    (!process.env.DISPLAY || process.env.DISPLAY !== process.env.BROWSER_VFS_TEST_DISPLAY)
  )
    throw Error("Use an isolated Xvfb display and explicitly set BROWSER_VFS_TEST_DISPLAY=DISPLAY");
  fixtures = await serve(join(ROOT, "fixtures"), FIXTURE_PORT);

  run = await launch(PROFILE);
  const id = run.id;
  sw = await worker(run.port, id);
  let s = await waitFor("startup admission", async () => {
    const x = await snap(sw);
    return Object.keys(x.durable.nodes).length ? x : null;
  });
  await typeUrl(run, `http://127.0.0.1:${FIXTURE_PORT}/opener.html`);
  const openerTab = await waitFor("human opener navigation", async () =>
    (await tabs(sw)).find((t) => t.url?.endsWith("/opener.html")),
  );
  s = await waitFor("managed opener", async () => {
    const x = await snap(sw);
    return nodeForTab(x, openerTab.id) ? x : null;
  });
  const opener = nodeForTab(s, openerTab.id);
  assert(opener, "missing managed opener Node");
  const openerNodeId = opener.node.id;
  await waitFor(
    "opener DOM",
    async () => await ev(sw, "await chrome.tabs.get(" + openerTab.id + ").then(t=>t.status==='complete')"),
  );
  await sleep(300);
  await input(run, "key", "tab");
  await input(run, "key", "enter");
  const childTab = await waitFor("human child tab", async () =>
    (await tabs(sw)).find((t) => t.url?.endsWith("/child.html")),
  );
  s = await waitFor("human child admission", async () => {
    const x = await snap(sw);
    return nodeForTab(x, childTab.id) ? x : null;
  });
  const child = nodeForTab(s, childTab.id);
  assert(childTab.openerTabId !== undefined, "human child missing openerTabId");
  assert(
    child.node.parent.kind === "node" && child.node.parent.nodeId === openerNodeId,
    "human child not under opener Node",
  );
  steps.push("managed opener -> child Node");

  const beforeNewIds = new Set(Object.keys(s.durable.nodes));
  await input(run, "combo", "ctrl", "t");
  s = await waitFor("human Ctrl+T admission", async () => {
    const x = await snap(sw);
    return Object.keys(x.durable.nodes).some((id) => !beforeNewIds.has(id)) ? x : null;
  });
  const ctrlTNodes = Object.values(s.durable.nodes).filter((node) => !beforeNewIds.has(node.id));
  assert(ctrlTNodes.length === 1, `Ctrl+T created ${ctrlTNodes.length} Nodes`);
  const ctrlTNode = ctrlTNodes[0];
  if (ctrlTNode.parent.kind !== "root") {
    const observedTabs = await tabs(sw);
    throw new Error(
      `Ctrl+T before selection should use Root; parent=${JSON.stringify(ctrlTNode.parent)} selected=${JSON.stringify(s.durable.selectedAdmissionParent)} tabs=${JSON.stringify(observedTabs)}`,
    );
  }
  steps.push("Ctrl+T -> Root child");

  await input(run, "combo", "ctrl", "shift", "y");
  await sleep(700);
  run.popup = true;
  await input(run, "key", "home");
  await input(run, "key", "down");
  await input(run, "key", "tab");
  await input(run, "key", "enter");
  s = await waitFor("popup admission-parent update", async () => {
    const x = await snap(sw);
    return x.durable.selectedAdmissionParent.kind === "node" ? x : null;
  });
  const selected = s.durable.selectedAdmissionParent.nodeId;
  assert(selected === openerNodeId, `popup selected unexpected Node ${selected}`);
  steps.push("popup set durable admission parent");
  await input(run, "key", "escape");
  run.popup = false;

  const beforeSelectedIds = new Set(Object.keys(s.durable.nodes));
  await input(run, "combo", "ctrl", "t");
  s = await waitFor("selected-parent Ctrl+T", async () => {
    const x = await snap(sw);
    return Object.keys(x.durable.nodes).some((id) => !beforeSelectedIds.has(id)) ? x : null;
  });
  const selectedChildren = Object.values(s.durable.nodes).filter((node) => !beforeSelectedIds.has(node.id));
  assert(selectedChildren.length === 1, `selected-parent Ctrl+T created ${selectedChildren.length} Nodes`);
  const selectedChild = selectedChildren[0];
  assert(
    selectedChild.parent.kind === "node" && selectedChild.parent.nodeId === openerNodeId,
    "Ctrl+T did not use popup-selected parent",
  );
  const selectedResource = Object.values(s.durable.resources).find((r) => r.nodeId === selectedChild.id);
  steps.push("Ctrl+T -> selected parent child");

  await input(run, "combo", "ctrl", "w");
  s = await waitFor("human close unbind", async () => {
    const x = await snap(sw);
    return !x.session.bindings[selectedResource.resourceId] ? x : null;
  });
  assert(s.durable.nodes[selectedChild.id], "human Ctrl+W deleted durable Node");
  steps.push("Ctrl+W -> dormant, Tree preserved");

  const beforeRestartIds = new Set(Object.keys(s.durable.nodes));
  sw.close();
  await stop(run, true);
  run = null;
  run = await launch(PROFILE);
  sw = await worker(run.port, id);
  s = await waitFor(
    "human restart state",
    async () => {
      const x = await snap(sw);
      return Object.keys(x.durable.nodes).length >= beforeRestartIds.size ? x : null;
    },
    15000,
  );
  for (const nodeId of beforeRestartIds) assert(s.durable.nodes[nodeId], `restart lost Node ${nodeId}`);
  assert(
    s.durable.selectedAdmissionParent.kind === "node" &&
      s.durable.selectedAdmissionParent.nodeId === openerNodeId,
    "restart lost user admission parent",
  );
  steps.push("Alt+F4 restart -> durable Tree and selection preserved");

  writeFileSync(REPORT, JSON.stringify({ status: "PASS", extensionId: id, steps }, null, 2));
  console.log("Human-flow acceptance: PASS");
  for (const step of steps) console.log(`PASS ${step}`);
} catch (error) {
  writeFileSync(
    REPORT,
    JSON.stringify({ status: "FAIL", steps, error: error.stack ?? String(error) }, null, 2),
  );
  console.error(
    error.stack ?? error,
    steps,
    await run?.chrome.input?.("list").catch(() => null),
    await tabs(sw).catch(() => null),
  );
  process.exitCode = 1;
} finally {
  try {
    sw?.close();
  } catch {}
  if (run) await stop(run, false).catch(() => {});

  if (fixtures) await closeServer(fixtures);
  cleanup(PROFILE);
}
