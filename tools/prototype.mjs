import { mkdirSync, cpSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { profile, launch, connect, until, cleanup } from "./lib/browser.mjs";
import { evaluate, listTargets } from "./lib/cdp.mjs";
const dir = profile(),
  ext = join(dir, "probe"),
  mode = process.argv[2];
const file = (path, text) => writeFileSync(join(ext, path), text);
mkdirSync(join(ext, "background"), { recursive: true });
cpSync("dist/language", join(ext, "language"), { recursive: true });
cpSync("dist/protocol",join(ext,"protocol"),{recursive:true});
cpSync("dist/domain",join(ext,"domain"),{recursive:true});
file(
  "manifest.json",
  JSON.stringify({
    name: "VFS probe",
    manifest_version: 3,
    version: "1",
    permissions: ["sidePanel", "tabs", "webNavigation", "storage"],
    action: { default_popup: "launcher.html" },
    side_panel: { default_path: "panel.html" },
    background: { service_worker: "background/service-worker.js", type: "module" },
  }),
);
file(
  "background/service-worker.js",
  `import {lex,quoteArgument} from "../language/lexer.js";
globalThis.parse=s=>lex(quoteArgument(s)).tokens[0];
globalThis.events=[];
for(const [name,event] of Object.entries({created:chrome.tabs.onCreated,removed:chrome.tabs.onRemoved,committed:chrome.webNavigation.onCommitted,focus:chrome.windows.onFocusChanged})){
 event.addListener(x=>events.push([name,x.id??x.tabId??x,x.windowId,x.url??x.pendingUrl]));
}`,
);
file("launcher.html", '<button>Open</button><script src="open.js"></script>');
file(
  "open.js",
  `chrome.windows.getCurrent().then(w=>document.querySelector('button').onclick=async()=>{try{await chrome.sidePanel.open({windowId:w.id})}catch(e){document.body.textContent=String(e)}})`,
);
file("panel.html", "<title>Panel</title>panel");
file("workspace.html", "<title>Window</title>window");
let run, sw;
try {
  run = await launch(dir, { extension: ext });
  sw = await connect(run.port, (t) => t.type === "service_worker" && t.url.includes(run.id));
  const ev = (body) => evaluate(sw, "(async()=>{" + body + "})()");
  const value = " 😀\ud800\0\n'";
  // A CDP target may be visible before its static module imports finish.
  await until("parser module initialized", () => evaluate(sw, "typeof globalThis.parse === 'function'"));
  const result = await evaluate(sw, "globalThis.parse(" + JSON.stringify(value) + ")");
  assert.equal(result.value, value);
  console.log("PASS static MV3 UTF-16", result.span);
  if (mode === "hosts") {
    const tabs = () => ev("return (await chrome.tabs.query({})).map(t=>[t.id,t.windowId,t.url])");
    const initial = await tabs();
    const contexts = () =>
      ev(
        "return (await chrome.runtime.getContexts({})).map(c=>[c.contextType,c.windowId,c.documentId,c.documentUrl])",
      );
    async function openPanel() {
      await ev("await chrome.action.openPopup()");
      const action = await connect(run.port, (t) => t.url.endsWith("/launcher.html"));
      await until("ready", () => evaluate(action, "!!document.querySelector('button')?.onclick"));
      for (const type of ["mousePressed", "mouseReleased"])
        await action.send("Input.dispatchMouseEvent", { type, button: "left", clickCount: 1, x: 22, y: 14 });
      action.close();
      console.log("C", await until("panel", async () => (await contexts()).find((c) => c[0] === "SIDE_PANEL")));
    }
    await openPanel();
    assert.deepEqual(await tabs(), initial);
    const panel = await connect(run.port, (t) => t.url.endsWith("/panel.html"));
    console.log("C associated", await evaluate(panel, "chrome.windows.getCurrent().then(w=>w.id)"));
    panel.close();
    const ids = await ev(`const url=chrome.runtime.getURL("workspace.html");
    const [win,tab]=await Promise.all([chrome.windows.create({url,type:'popup'}),chrome.tabs.create({url,active:false,windowId:${initial[0][1]}})]);
    return [win.id,win.tabs[0].id,tab.id,tab.active]`);
    assert.notEqual(ids[1], ids[2]);
    assert.equal(ids[3], false);
    console.log("concurrent W + resource", ids, await tabs(), await contexts());
    const observed = await ev(`const result=[];
   await chrome.windows.update(${ids[0]},{width:640,height:520,focused:true});
   for(const url of ["","not a url","http://[","about:blank"]){
    try{const t=await chrome.tabs.create({url,active:false,windowId:${initial[0][1]}});result.push([url,t.id,t.pendingUrl,t.url]);await chrome.tabs.remove(t.id);result.push((await chrome.tabs.query({})).some(x=>x.id===t.id))}
    catch(e){result.push([url,e.message])}
   }
   await chrome.tabs.update(${ids[2]},{active:true}); await chrome.windows.update(${initial[0][1]},{focused:true});
   await chrome.tabs.update(${ids[1]},{url:"about:blank"});
   const normal=await chrome.windows.create({type:"normal",url:"about:blank"});
   result.push(["normal",normal.id,normal.tabs.length]);return result`);
    console.log("API", observed, "order", await ev("return events"), await contexts());
    assert.equal(observed.at(-1)[2], 1);
    console.log("PASS host probe");
  }
} finally {
  sw?.close();
  try {
    await run?.stop();
  } finally {
    cleanup(dir);
  }
}
