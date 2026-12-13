import {profile,cleanup,launch} from "./lib/browser.mjs";
import { createServer } from "node:http";
import { mkdirSync,readFileSync,writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { browserSession, CdpSession, evaluate, listTargets } from "./lib/cdp.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const RUNTIME = join(ROOT, ".agent/runtime");
const PROFILE = profile();
const FIXTURE_PORT = 8788;
const STAGE7 = process.env.BROWSER_VFS_STAGE7 === "1";
const REPORT = join(RUNTIME, STAGE7 ? "stage7-acceptance-report.json" : "acceptance-report.json");
mkdirSync(RUNTIME, { recursive: true });

function fail(message) { throw new Error(message); }
function assert(condition, message) { if (!condition) fail(message); }
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function waitFor(description, probe, timeoutMs = 12_000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) { lastError = error; }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${description}${lastError ? `: ${lastError.message}` : ""}`);
}

function serveDirectory(root, port) {
  const types = { ".html": "text/html; charset=utf-8", ".xml": "application/xml", ".crx": "application/x-chrome-extension" };
  const server = createServer((req, res) => {
    const requestPath = new URL(req.url, `http://127.0.0.1:${port}`).pathname;
    const relative = requestPath === "/" ? "/index.html" : requestPath;
    const path = resolve(root, `.${relative}`);
    if (!path.startsWith(resolve(root))) { res.writeHead(403).end(); return; }
    try {
      const bytes = readFileSync(path);
      res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream", "cache-control": "no-store" });
      res.end(bytes);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  return new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolvePromise(server));
  });
}

async function serviceWorker(port, extensionId) {
  const target = await waitFor("Browser VFS service worker", async () => {
    const targets = await listTargets(port);
    return targets.find((item) => item.type === "service_worker" && item.url.startsWith(`chrome-extension://${extensionId}/`));
  }, 15_000);
  const session = await new CdpSession(target.webSocketDebuggerUrl).connect();
  await session.send("Runtime.enable");
  return session;
}

async function debugEval(sw, body) {
  return evaluate(sw, `(async()=>(${body}))()`);
}

async function snapshot(sw) {
  return debugEval(sw, `await globalThis.__browserVfsDebug.getSnapshot()`);
}

async function probeEvents(sw) {
  return debugEval(sw, `globalThis.__browserVfsDebug.getProbeEvents()`);
}

async function clearProbeEvents(sw) {
  return debugEval(sw, `(globalThis.__browserVfsDebug.clearProbeEvents(), true)`);
}

async function tabs(sw) {
  return debugEval(sw, `await chrome.tabs.query({}).then(xs=>xs.map(t=>({id:t.id,url:t.url,pendingUrl:t.pendingUrl,openerTabId:t.openerTabId,windowId:t.windowId,active:t.active})))`);
}

function nodeForTab(s, tabId) {
  const binding = Object.values(s.session.bindings).find((item) => item.chromeTabId === tabId);
  if (!binding) return null;
  const resource = s.durable.resources[binding.resourceId];
  if (!resource) return null;
  return { binding, resource, node: s.durable.nodes[resource.nodeId] };
}

async function chromeTabByUrl(sw, urlPart) {
  return waitFor(`Chrome tab with URL ${urlPart}`, async () => (await tabs(sw)).find((tab) => (tab.url ?? tab.pendingUrl ?? "").includes(urlPart)), 10_000);
}

async function createTarget(browser, url) {
  const result = await browser.send("Target.createTarget", { url });
  return result.targetId;
}

async function pageSession(port, targetId) {
  const target = (await listTargets(port)).find((item) => item.id === targetId);
  if (!target) throw new Error(`Missing page target ${targetId}`);
  const session = await new CdpSession(target.webSocketDebuggerUrl).connect();
  await session.send("Runtime.enable");
  return session;
}

function record(results, gate, details = {}) {
  results.push({ gate, status: "PASS", ...details });
  console.log(`PASS ${gate}`);
}

const results = [];
let fixtureServer;
let run;
let sw;
let browser;

try {
  fixtureServer = await serveDirectory(join(ROOT, "fixtures"), FIXTURE_PORT);

  mkdirSync(PROFILE, { recursive: true });

  run = await launch(PROFILE); const extensionId=run.id;
  browser = await browserSession(run.port);
  sw = await serviceWorker(run.port, extensionId);

  let s = await waitFor("initial inventory admission", async () => {
    const value = await snapshot(sw);
    return Object.keys(value.durable.nodes).length >= 1 ? value : null;
  });
  assert(s.durable.selectedAdmissionParent.kind === "root", "G0 selectedAdmissionParent must initialize to Root");
  assert(Object.keys(s.durable.nodes).length === Object.keys(s.durable.resources).length, "G0 every admitted startup node must have one Resource");
  record(results, "G0", { initialNodes: Object.keys(s.durable.nodes).length });

  const g1Url = `http://127.0.0.1:${FIXTURE_PORT}/plain.html?gate=g1`;
  const g1Target = await createTarget(browser, g1Url);
  const g1Tab = await chromeTabByUrl(sw, "gate=g1");
  s = await waitFor("G1 external admission", async () => {
    const value = await snapshot(sw); return nodeForTab(value, g1Tab.id) ? value : null;
  });
  const g1 = nodeForTab(s, g1Tab.id);
  assert(g1.node.parent.kind === "root", "G1 unparented tab must be under Root while selection is Root");
  record(results, "G1", { nodeId: g1.node.id, resourceId: g1.resource.resourceId, tabId: g1Tab.id });

  const openerUrl = `http://127.0.0.1:${FIXTURE_PORT}/opener.html?gate=g2-opener`;
  const openerTarget = await createTarget(browser, openerUrl);
  const openerTab = await chromeTabByUrl(sw, "gate=g2-opener");
  s = await waitFor("opener admission", async () => { const value = await snapshot(sw); return nodeForTab(value, openerTab.id) ? value : null; });
  const opener = nodeForTab(s, openerTab.id);
  const openerPage = await pageSession(run.port, openerTarget);
  console.log('G2 opener page diagnostic', await evaluate(openerPage, `({href:location.href,title:document.title,body:document.body?.innerText?.slice(0,160),ready:document.readyState})`));
  await waitFor("opener fixture DOM", async () => await evaluate(openerPage, `Boolean(document.querySelector('#child'))`));
  await clearProbeEvents(sw);
  await evaluate(openerPage, `document.querySelector('#child').click()`);
  const childTab = await chromeTabByUrl(sw, "/child.html");
  const targetClaim = await waitFor("G2 onCreatedNavigationTarget claim", async () => {
    const events = await probeEvents(sw);
    return events.find((event) => event.kind === "webNavigation.onCreatedNavigationTarget"
      && event.details.tabId === childTab.id
      && event.details.sourceTabId === openerTab.id) ?? null;
  });
  s = await waitFor("G2 child admission", async () => { const value = await snapshot(sw); return nodeForTab(value, childTab.id) ? value : null; });
  const child = nodeForTab(s, childTab.id);
  assert(child.node.parent.kind === "node" && child.node.parent.nodeId === opener.node.id, "G2 child Node must use navigation source Node as parent");
  record(results, "G2", { sourceNodeId: opener.node.id, childNodeId: child.node.id, sourceTabId: targetClaim.details.sourceTabId, destinationTabId: targetClaim.details.tabId });

  await debugEval(sw, `await globalThis.__browserVfsDebug.execute({type:'<U13>',parent:{kind:'node',nodeId:${JSON.stringify(opener.node.id)}}})`);
  const g3Url = `http://127.0.0.1:${FIXTURE_PORT}/plain.html?gate=g3`;
  const g3Target = await createTarget(browser, g3Url);
  const g3Tab = await chromeTabByUrl(sw, "gate=g3");
  s = await waitFor("G3 selected-parent admission", async () => { const value = await snapshot(sw); return nodeForTab(value, g3Tab.id) ? value : null; });
  const g3 = nodeForTab(s, g3Tab.id);
  assert(g3.node.parent.kind === "node" && g3.node.parent.nodeId === opener.node.id, "G3 unparented tab must use selectedAdmissionParent");
  record(results, "G3", { selectedParent: opener.node.id, childNodeId: g3.node.id });

  const nodesBeforeClose = Object.keys(s.durable.nodes).length;
  await browser.send("Target.closeTarget", { targetId: g1Target });
  s = await waitFor("G4 binding removal", async () => {
    const value = await snapshot(sw);
    return !value.session.bindings[g1.resource.resourceId] ? value : null;
  });
  assert(Boolean(s.durable.nodes[g1.node.id]), "G4 closing tab deleted durable Node");
  assert(Boolean(s.durable.resources[g1.resource.resourceId]), "G4 closing tab deleted durable Resource");
  assert(Object.keys(s.durable.nodes).length === nodesBeforeClose, "G4 close changed Tree size");
  record(results, "G4", { dormantResourceId: g1.resource.resourceId });

  const nodeCountBeforeMaterialize = Object.keys(s.durable.nodes).length;
  const materializedTabId = await debugEval(sw, `await globalThis.__browserVfsDebug.execute({type:'<T1>',resourceId:${JSON.stringify(g1.resource.resourceId)}})`);
  s = await waitFor("G6 materialization binding", async () => {
    const value = await snapshot(sw);
    return value.session.bindings[g1.resource.resourceId]?.chromeTabId === materializedTabId ? value : null;
  });
  assert(Object.keys(s.durable.nodes).length === nodeCountBeforeMaterialize, "G6 materialization created an extra Node");
  assert(Object.keys(s.session.pendingMaterializations).length === 0, "G6 PendingMaterialization did not clean up");
  record(results, "G6", { resourceId: g1.resource.resourceId, chromeTabId: materializedTabId });

  const durableBeforeRestart = s.durable;
  sw.close(); browser.close();
  await run.stop();
  run = await launch(PROFILE);
  browser = await browserSession(run.port);
  sw = await serviceWorker(run.port, extensionId);
  s = await waitFor("post-restart reconciliation", async () => {
    const value = await snapshot(sw);
    return Object.keys(value.durable.nodes).length >= Object.keys(durableBeforeRestart.nodes).length ? value : null;
  }, 15_000);
  for (const nodeId of Object.keys(durableBeforeRestart.nodes)) assert(Boolean(s.durable.nodes[nodeId]), `G5 durable Node lost across restart: ${nodeId}`);
  for (const resourceId of Object.keys(durableBeforeRestart.resources)) assert(Boolean(s.durable.resources[resourceId]), `G5 Resource lost across restart: ${resourceId}`);
  assert(s.durable.selectedAdmissionParent.kind === "node" && s.durable.selectedAdmissionParent.nodeId === opener.node.id, "G5 selectedAdmissionParent did not survive restart");
  record(results, "G5", { beforeNodes: Object.keys(durableBeforeRestart.nodes).length, afterNodes: Object.keys(s.durable.nodes).length });

  if (STAGE7) {
    await debugEval(sw, `await globalThis.__browserVfsDebug.execute({type:'<U13>',parent:{kind:'root'}})`);

    const admit = async (gate, page = "plain.html") => {
      const url = `http://127.0.0.1:${FIXTURE_PORT}/${page}?gate=${gate}`;
      await createTarget(browser, url);
      const tab = await chromeTabByUrl(sw, `gate=${gate}`);
      const current = await waitFor(`${gate} admission`, async () => {
        const value = await snapshot(sw); return nodeForTab(value, tab.id) ? value : null;
      });
      return { tab, ...nodeForTab(current, tab.id) };
    };

    const l0 = await admit("l0");
    await debugEval(sw, `await chrome.tabs.remove(${l0.tab.id})`);
    const l0s = await waitFor("L0 unbind", async () => { const value = await snapshot(sw); return !value.session.bindings[l0.resource.resourceId] ? value : null; });
    assert(Boolean(l0s.durable.nodes[l0.node.id]), "L0 close deleted Node");
    assert(Boolean(l0s.durable.resources[l0.resource.resourceId]), "L0 close deleted Resource");
    record(results, "L0", { nodeId: l0.node.id, resourceId: l0.resource.resourceId });

    const l1 = await admit("l1");
    await debugEval(sw, `await globalThis.__browserVfsDebug.execute({type:'<U2>',resourceId:${JSON.stringify(l1.resource.resourceId)}})`);
    const l1s = await snapshot(sw);
    assert(Boolean(l1s.durable.nodes[l1.node.id]), "L1 Node must survive Resource termination");
    assert(!l1s.durable.resources[l1.resource.resourceId] && !l1s.durable.recovery[l1.resource.resourceId], "L1 Resource/Recovery survived");
    assert(!(await tabs(sw)).some((tab) => tab.id === l1.tab.id), "L1 live Tab survived Resource termination");
    record(results, "L1", { nodeId: l1.node.id });

    const l2 = await admit("l2");
    await debugEval(sw, `await globalThis.__browserVfsDebug.execute({type:'<U10>',nodeId:${JSON.stringify(l2.node.id)}})`);
    const l2s = await snapshot(sw);
    assert(!l2s.durable.nodes[l2.node.id] && !l2s.durable.resources[l2.resource.resourceId], "L2 Node/Resource survived <U10>");
    assert(!(await tabs(sw)).some((tab) => tab.id === l2.tab.id), "L2 Tab survived <U10>");
    record(results, "L2");

    const l3 = await admit("l3", "opener.html");
    const l3Target = (await listTargets(run.port)).find((target) => target.type === "page" && target.url.includes("gate=l3"));
    assert(Boolean(l3Target), "L3 opener page target missing");
    const l3Page = await pageSession(run.port, l3Target.id);
    await waitFor("L3 child fixture DOM", async () => evaluate(l3Page, `Boolean(document.querySelector('#child'))`));
    const l3BeforeTabs = new Set((await tabs(sw)).map((tab) => tab.id));
    await evaluate(l3Page, `document.querySelector('#child').click()`);
    const l3ChildTab = await waitFor("L3 new child tab", async () => (await tabs(sw)).find((tab) => !l3BeforeTabs.has(tab.id) && (tab.url ?? tab.pendingUrl ?? "").includes("/child.html")));
    const l3ChildState = await waitFor("L3 child admission", async () => { const value = await snapshot(sw); return nodeForTab(value, l3ChildTab.id) ? value : null; });
    const l3Child = nodeForTab(l3ChildState, l3ChildTab.id);
    assert(l3Child.node.parent.kind === "node" && l3Child.node.parent.nodeId === l3.node.id, "L3 child not under <U12> target");
    await debugEval(sw, `await globalThis.__browserVfsDebug.execute({type:'<U12>',nodeId:${JSON.stringify(l3.node.id)}})`);
    const l3s = await snapshot(sw);
    assert(!l3s.durable.nodes[l3.node.id] && !l3s.durable.resources[l3.resource.resourceId], "L3 target survived <U12>");
    assert(l3s.durable.nodes[l3Child.node.id]?.parent.kind === "root", "L3 child not promoted");
    assert(l3s.durable.resources[l3Child.resource.resourceId]?.nodeId === l3Child.node.id, "L3 child Resource identity changed");
    assert(l3s.session.bindings[l3Child.resource.resourceId]?.chromeTabId === l3ChildTab.id, "L3 child RuntimeBinding changed");
    record(results, "L3", { childNodeId: l3Child.node.id });

    const l4 = await admit("l4", "opener.html");
    const l4Target = (await listTargets(run.port)).find((target) => target.type === "page" && target.url.includes("gate=l4"));
    assert(Boolean(l4Target), "L4 opener page target missing");
    const l4Page = await pageSession(run.port, l4Target.id);
    await waitFor("L4 child fixture DOM", async () => evaluate(l4Page, `Boolean(document.querySelector('#child'))`));
    const l4BeforeTabs = new Set((await tabs(sw)).map((tab) => tab.id));
    await evaluate(l4Page, `document.querySelector('#child').click()`);
    const l4ChildTab = await waitFor("L4 new child tab", async () => (await tabs(sw)).find((tab) => !l4BeforeTabs.has(tab.id) && (tab.url ?? tab.pendingUrl ?? "").includes("/child.html")));
    const l4ChildState = await waitFor("L4 child admission", async () => { const value = await snapshot(sw); return nodeForTab(value, l4ChildTab.id) ? value : null; });
    const l4Child = nodeForTab(l4ChildState, l4ChildTab.id);
    await debugEval(sw, `await chrome.tabs.remove(${l4.tab.id})`);
    await waitFor("L4 opener dormant", async () => !(await snapshot(sw)).session.bindings[l4.resource.resourceId]);
    await debugEval(sw, `await globalThis.__browserVfsDebug.execute({type:'<U11>',nodeId:${JSON.stringify(l4.node.id)}})`);
    const l4s = await snapshot(sw);
    assert(!l4s.durable.nodes[l4.node.id] && !l4s.durable.nodes[l4Child.node.id], "L4 subtree Nodes survived <U11>");
    assert(!l4s.durable.resources[l4.resource.resourceId] && !l4s.durable.resources[l4Child.resource.resourceId], "L4 subtree Resources survived <U11>");
    assert(!(await tabs(sw)).some((tab) => tab.id === l4ChildTab.id), "L4 live child Tab survived <U11>");
    record(results, "L4");

    const l5 = await admit("l5");
    await debugEval(sw, `await globalThis.__browserVfsDebug.execute({type:'<U13>',parent:{kind:'node',nodeId:${JSON.stringify(l5.node.id)}}})`);
    await debugEval(sw, `await globalThis.__browserVfsDebug.execute({type:'<U10>',nodeId:${JSON.stringify(l5.node.id)}})`);
    const l5s = await snapshot(sw);
    assert(l5s.durable.selectedAdmissionParent.kind === "root", "L5 selectedAdmissionParent not repaired to Root");
    record(results, "L5");
  }

  writeFileSync(REPORT, JSON.stringify({ status: "PASS", extensionId, results }, null, 2));
  console.log(`\n${STAGE7 ? "Stage 7" : "Stage 6"} automated acceptance: PASS (${results.length} gates)`);
} catch (error) {
  writeFileSync(REPORT, JSON.stringify({ status: "FAIL", results, error: error.stack ?? String(error) }, null, 2));
  console.error(error.stack ?? error);
  process.exitCode = 1;
} finally {
  try { sw?.close(); } catch {}
  try { browser?.close(); } catch {}
  try { await run?.stop();  } catch {}
  if (fixtureServer) await new Promise((resolvePromise) => fixtureServer.close(resolvePromise));
  cleanup(PROFILE);
}
