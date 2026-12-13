import {profile,cleanup,launch} from "./lib/browser.mjs";
import { createServer } from "node:http";
import { mkdirSync,readFileSync,writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { browserSession, CdpSession, evaluate, listTargets } from "./lib/cdp.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const RUNTIME = join(ROOT, ".agent/runtime");
const PROFILE = profile();
const FIXTURE_PORT = 8788;
const REPORT = join(RUNTIME, "stage89-acceptance-report.json");
mkdirSync(RUNTIME, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (v, m) => { if (!v) throw new Error(m); };
async function waitFor(name, fn, timeout = 15000, interval = 100) {
  const end = Date.now() + timeout; let last;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch (e) { last = e; } await sleep(interval); }
  throw new Error(`Timed out waiting for ${name}${last ? `: ${last.message}` : ""}`);
}
function serve(root, port) {
  const types = { ".html": "text/html; charset=utf-8", ".xml": "application/xml", ".crx": "application/x-chrome-extension" };
  const server = createServer((req, res) => {
    const pathname = new URL(req.url, `http://127.0.0.1:${port}`).pathname;
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(resolve(root))) return res.writeHead(403).end();
    try { const body = readFileSync(path); res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream", "cache-control": "no-store" }); res.end(body); }
    catch { res.writeHead(404).end("not found"); }
  });
  return new Promise((ok, bad) => { server.once("error", bad); server.listen(port, "127.0.0.1", () => ok(server)); });
}
async function freePort() { const s = createServer(); await new Promise((r) => s.listen(0, "127.0.0.1", r)); const p = s.address().port; await new Promise((r) => s.close(r)); return p; }
async function worker(port,id) {
  const target = await waitFor("service worker", async()=> (await listTargets(port)).find(x=>x.type==="service_worker"&&x.url.startsWith(`chrome-extension://${id}/`)));
  const session = await new CdpSession(target.webSocketDebuggerUrl).connect(); await session.send("Runtime.enable"); return { target, session };
}
async function ev(s, code) { return evaluate(s, `(async()=>(${code}))()`); }
async function snap(s) { return ev(s, `await globalThis.__browserVfsDebug.getSnapshot()`); }
async function tabs(s) { return ev(s, `await chrome.tabs.query({}).then(xs=>xs.map(t=>({id:t.id,url:t.url,pendingUrl:t.pendingUrl,active:t.active,incognito:t.incognito,title:t.title,favIconUrl:t.favIconUrl})))`); }
function nodeForTab(s, tabId) { const b=Object.values(s.session.bindings).find(x=>x.chromeTabId===tabId); if(!b)return null; const r=s.durable.resources[b.resourceId]; return r?{binding:b,resource:r,node:s.durable.nodes[r.nodeId]}:null; }
async function createTarget(browser,url) { return (await browser.send("Target.createTarget",{url})).targetId; }
async function pageSession(port,targetId) { const t=(await listTargets(port)).find(x=>x.id===targetId); if(!t) throw new Error(`missing target ${targetId}`); const s=await new CdpSession(t.webSocketDebuggerUrl).connect(); await s.send("Runtime.enable"); return s; }
async function tabByPart(sw,part) { return waitFor(`tab ${part}`, async()=> (await tabs(sw)).find(t=>(t.url??t.pendingUrl??"").includes(part))); }
function record(results, gate, details={}) { results.push({gate,status:"PASS",...details}); console.log(`PASS ${gate}`); }

let fixtures, run, browser, swInfo;
const results=[];
try {
  fixtures=await serve(join(ROOT,"fixtures"),FIXTURE_PORT);

  const filePath=join(RUNTIME,"stage8-file.html"); writeFileSync(filePath,'<!doctype html><title>File Fixture</title><h1>File Fixture</h1>'); const fileUrl=pathToFileURL(filePath).href;
  run=await launch(PROFILE); const id=run.id; browser=await browserSession(run.port); swInfo=await worker(run.port,id);
  let sw=swInfo.session; await waitFor('startup snapshot',()=>snap(sw));

  const schema=await ev(sw, `await new Promise((resolve,reject)=>{const r=indexedDB.open('browser-vfs',3);r.onerror=()=>reject(r.error);r.onsuccess=()=>{const db=r.result;const tx=db.transaction(['nodes','resources'],'readonly');resolve({version:db.version,stores:[...db.objectStoreNames],nodeIndexes:[...tx.objectStore('nodes').indexNames],resourceIndexes:[...tx.objectStore('resources').indexNames]});db.close();}})`);
  assert(schema.version===3,"DB version must be 3"); assert(!schema.stores.includes("previewCache"),"previewCache must not exist in v3"); assert(schema.nodeIndexes.includes("parentId"),"nodes.parentId index missing"); assert(schema.resourceIndexes.includes("nodeId"),"resources.nodeId index missing");
  const legacy=await ev(sw, `await chrome.storage.local.get('browserVfsDurableStateV1')`); assert(!legacy.browserVfsDurableStateV1,"legacy durable snapshot must not remain authoritative");
  record(results,"S9.1",{schema});

  const httpUrl=`http://127.0.0.1:${FIXTURE_PORT}/plain.html?stage8=base`; const httpTarget=await createTarget(browser,httpUrl); const httpTab=await tabByPart(sw,"stage8=base");
  let s=await waitFor("HTTP admission",async()=>{const x=await snap(sw);return nodeForTab(x,httpTab.id)?x:null}); const httpNode=nodeForTab(s,httpTab.id); const httpResource=httpNode.resource.resourceId;
  await waitFor("presentation",async()=>{const x=await snap(sw); return x.durable.presentation[httpResource]?.title==="Plain Fixture" && x.durable.presentation[httpResource]?.iconUrl ? x : null});
  const page=await pageSession(run.port,httpTarget); await evaluate(page, `history.pushState({},'', '/plain.html?stage8=spa')`);
  s=await waitFor("SPA promotion",async()=>{const x=await snap(sw);return x.durable.recovery[httpResource]?.restoreUrl.includes('stage8=spa')?x:null});
  await evaluate(page, `location.hash='stage8-frag'`);
  s=await waitFor("fragment promotion",async()=>{const x=await snap(sw);return x.durable.recovery[httpResource]?.restoreUrl.endsWith('#stage8-frag')?x:null});
  assert(s.durable.presentation[httpResource]?.title==="Plain Fixture","presentation title missing"); assert(Boolean(s.durable.presentation[httpResource]?.iconUrl),"presentation icon missing"); record(results,"S8.1",{resourceId:httpResource,restoreUrl:s.durable.recovery[httpResource].restoreUrl,iconUrl:s.durable.presentation[httpResource].iconUrl});

  const chromeTarget=await createTarget(browser,"chrome://settings/"); const chromeTab=await tabByPart(sw,"chrome://settings");
  s=await waitFor("chrome admission",async()=>{const x=await snap(sw);return nodeForTab(x,chromeTab.id)?x:null}); const chromeResource=nodeForTab(s,chromeTab.id).resource.resourceId;
  assert(s.durable.recovery[chromeResource].restoreUrl.startsWith("chrome://settings"),"chrome:// restoreUrl not accepted"); record(results,"S8.2",{resourceId:chromeResource});

  const fileTarget=await createTarget(browser,fileUrl); const fileTab=await tabByPart(sw,"stage8-file.html");
  s=await waitFor("file admission",async()=>{const x=await snap(sw);return nodeForTab(x,fileTab.id)?x:null}); const fileResource=nodeForTab(s,fileTab.id).resource.resourceId;
  assert(s.durable.recovery[fileResource].restoreUrl.startsWith("file:"),"file:// restoreUrl not accepted"); record(results,"S8.3",{resourceId:fileResource,fileUrl});

  // Force service-worker termination. storage.session Binding must recover on wake.
  const oldSwTargetId=swInfo.target.id; sw.close();
  const closed=await browser.send("Target.closeTarget",{targetId:oldSwTargetId}); assert(closed.success!==false,"failed to close service worker target");
  await waitFor("old worker gone",async()=>!(await listTargets(run.port)).some(x=>x.id===oldSwTargetId),8000);
  await createTarget(browser,`http://127.0.0.1:${FIXTURE_PORT}/plain.html?stage8=wake`);
  swInfo=await worker(run.port,id); sw=swInfo.session;
  s=await waitFor("binding recovery",async()=>{const x=await snap(sw);return x.session.bindings[httpResource]?.chromeTabId===httpTab.id?x:null});
  assert(s.durable.resources[httpResource],"worker restart lost durable Resource"); record(results,"S9.2",{oldWorker:oldSwTargetId,newWorker:swInfo.target.id});

  const durableBeforeRestart=await snap(sw); const preservedTitle=durableBeforeRestart.durable.presentation[httpResource]?.title;
  // Unpacked extensions can start with local file access enabled. Use the
  // browser's own control in this disposable profile before the S9.3 restart.
  const accessBefore = await ev(sw,"await chrome.extension.isAllowedFileSchemeAccess()");
  if (accessBefore) {
    const settings = await createTarget(browser, "chrome://extensions/?id=" + id);
    const details = await pageSession(run.port,settings);
    const row = 'document.querySelector("extensions-manager").shadowRoot.querySelector("extensions-detail-view").shadowRoot.querySelector("#allow-on-file-urls")';
    await waitFor("file access enabled",()=>evaluate(details,row+".checked"));
    await evaluate(details,row+'.shadowRoot.querySelector("cr-toggle").click()');
    await waitFor("file access disabled",()=>evaluate(details,row+".checked === false"));
    details.close();
    await browser.send("Target.closeTarget",{targetId:settings});
  }
  sw.close(); browser.close(); await run.stop(); run=null; browser=null; swInfo=null;
  run=await launch(PROFILE); browser=await browserSession(run.port); swInfo=await worker(run.port,id); sw=swInfo.session;
  s=await waitFor("browser restart durable state",async()=>{const x=await snap(sw);return x.durable.resources[httpResource]?x:null});
  assert(s.durable.recovery[httpResource].restoreUrl.endsWith("#stage8-frag"),"browser restart lost promoted restoreUrl");
  assert(s.durable.presentation[httpResource]?.title===preservedTitle,"browser restart lost presentation");
  record(results,"S9.3",{restoreUrl:s.durable.recovery[httpResource].restoreUrl,title:s.durable.presentation[httpResource]?.title});

  // chrome:// Resource must be materializable after it is dormant. Close any bound instance first.
  const chromeBinding=s.session.bindings[chromeResource]; if(chromeBinding) await ev(sw, `await chrome.tabs.remove(${chromeBinding.chromeTabId})`);
  await waitFor("chrome dormant",async()=>{const x=await snap(sw);return !x.session.bindings[chromeResource]?x:null});
  const remat=await ev(sw, `await globalThis.__browserVfsDebug.execute({type:'<T1>',resourceId:${JSON.stringify(chromeResource)}})`); assert(Number.isInteger(remat),"chrome:// materialization failed"); record(results,"S9.4",{tabId:remat});

  // file:// remains a valid Resource even when extension file-access capability rejects materialization.
  const fileBinding=(await snap(sw)).session.bindings[fileResource]; if(fileBinding) await ev(sw, `await chrome.tabs.remove(${fileBinding.chromeTabId})`);
  await waitFor("file dormant",async()=>{const x=await snap(sw);return !x.session.bindings[fileResource]?x:null});
  const allowed = await ev(sw,"await chrome.extension.isAllowedFileSchemeAccess()");
  assert(allowed === false,"S9.5 requires local file access disabled");
  const outcome = await ev(sw, `await globalThis.__browserVfsDebug.execute({type:'<T1>',resourceId:${JSON.stringify(fileResource)}}).then(()=> "succeeded",e=>e.message)`);
  assert(outcome === "runtime.create_failed", "S9.5 expected file navigation rejection, got " + outcome);
  s=await snap(sw);
  assert(s.durable.resources[fileResource],"file materialization failure removed Resource");
  assert(s.durable.recovery[fileResource].restoreUrl === fileUrl,"file recovery state changed");
  assert(!s.session.bindings[fileResource],"file navigation created a binding");
  assert(!Object.values(s.session.pendingMaterializations).some(x=>x.resourceId===fileResource),"file materialization left Pending");
  record(results,"S9.5",{accessBefore,allowed,materializeResult:outcome,resourcePreserved:true,pending:false});

  writeFileSync(REPORT,JSON.stringify({status:"PASS",extensionId:id,results},null,2)); console.log(`Stage 8-9 acceptance: PASS (${results.length} gates)`);
} catch(error) {
  writeFileSync(REPORT,JSON.stringify({status:"FAIL",results,error:error.stack??String(error)},null,2)); console.error(error.stack??error); process.exitCode=1;
} finally {
  try{swInfo?.session?.close()}catch{} try{browser?.close()}catch{}
  if(run) await run.stop().catch(()=>{});
  if(fixtures) await new Promise(r=>fixtures.close(r));

  cleanup(PROFILE);
}
