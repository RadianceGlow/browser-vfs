import { click, command } from "./lib/terminal.mjs";
import { profile, launch, connect, until, cleanup } from "./lib/browser.mjs";
import { browserSession, listTargets, evaluate } from "./lib/cdp.mjs";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { writeFileSync } from "node:fs";
const dir = profile(),
  checks = [];
let run, sw, browser;
const log = (gate) => {
  console.log("PASS", gate);
  checks.push(gate);
};
const ev = (code) => evaluate(sw, "(async()=>(" + code + "))()");
const snap = () => ev("await __browserVfsDebug.getSnapshot()");
const count = async () => Object.keys((await snap()).durable.nodes).length;
const contexts = () => ev("await chrome.runtime.getContexts({})");
const openTarget = (path) =>
  connect(run.port, (t) => t.url === "chrome-extension://" + run.id + "/ui/" + path + ".html");
async function start(extra = []) {
  run = await launch(dir, { extra });
  browser = await browserSession(run.port);
  sw = await connect(run.port, (t) => t.type === "service_worker" && t.url.includes(run.id));
  await until("ready", snap);
}
async function stop() {
  sw?.close();
  browser?.close();
  await run?.stop();
}
async function keyboard(page, host) {
  const read = () => evaluate(page, "document.querySelector('#source').value");
  const type = (text) => page.send("Input.insertText", { text });
  async function press(key, code, modifiers = 0) {
    for (const type of ["keyDown", "keyUp"])
      await page.send("Input.dispatchKeyEvent", {
        type,
        key,
        modifiers,
        windowsVirtualKeyCode: code,
        ...(key === "Enter" ? { text: "\r" } : {}),
      });
  }
  await evaluate(page, "document.querySelector('#source').focus()");
  await type("tr");
  await press("Tab", 9);
  assert.equal(await read(), "tree ");
  await press("ArrowUp", 38);
  assert.equal(await read(), "pwd");
  await press("ArrowDown", 40);
  assert.equal(await read(), "tree ");
  await press("Enter", 13, 8);
  assert.equal(await read(), "tree \n");
  await press("u", 85, 2);
  assert.equal(await read(), "");
  await type("touch cancelled");
  await press("c", 67, 2);
  assert.equal(await read(), "");
  assert.equal(await command(page, "resolve cancelled"), "(empty)");
  await press("l", 76, 2);
  assert.equal(await evaluate(page, "document.querySelector('#history').childElementCount"), 0);
  const line = 'touch "项目 <b>"';
  await command(page, line);
  assert.equal(await evaluate(page, "document.querySelector('#history pre').textContent"), "vfs:/$ " + line);
  assert.ok((await command(page, "ls")).includes('"项目 <b>"'));
  assert.equal(await evaluate(page, "document.querySelector('#history b')"), null);
  await command(page, 'rm "项目 <b>"');
  assert.equal(
    await evaluate(page, "document.querySelector('#source').getBoundingClientRect().bottom <= innerHeight"),
    true,
  );
  log(host + " terminal completion, history, draft, multiline, Ctrl+U/C/L, literal text");
}
async function suite(page, tag) {
  const cmd = (line) => command(page, line);
  assert.equal(await cmd("pwd"), "/");
  await cmd("touch " + tag);
  const locator = await cmd("cd " + tag);
  assert.match(locator, /^@[0-9A-HJKMNP-TV-Z]{6}$/);
  for (const name of ["-", "--", "-r", "--help", "--full"]) {
    await cmd("touch -- " + name);
    assert.ok((await cmd("stat -- " + name)).startsWith(JSON.stringify(name) + "  @"));
    await cmd("rm -- " + name);
  }
  await cmd("touch a");
  await cmd("touch b");
  await cmd("touch c");
  await cmd('touch "b/nested"');
  assert.match(await cmd("resolve b/nested"), /^@/);
  await cmd("rm b/nested");
  await cmd("touch ./");
  assert.match(await cmd("ls"), /\(unnamed\)/);
  assert.ok((await cmd("tree")).includes(locator));
  const id = await cmd("resolve a --full");
  assert.match(id, /^@[0-9A-Z]{26}$/);
  await cmd("name a renamed");
  await cmd("unname renamed");
  await cmd("name " + id + " a");
  await cmd("reorder c a b");
  await cmd("reorder a --last");
  await cmd("reorder a --first");
  await cmd("mv c b");
  await cmd("mv b/c . --reorder a b");
  await cmd("mv c . --reorder --last");
  await cmd("mv c . --reorder --first");
  await cmd('attach a "about:blank"');
  await cmd("open a");
  assert.match(await cmd("open a"), /^noop /);
  assert.match(await cmd("stat a"), /^runtime +live$/m);
  await cmd("goto a");
  await cmd("close a");
  assert.match(await cmd("close a"), /^noop /);
  await cmd("detach a");
  await cmd("config admission.parent .");
  assert.ok((await cmd("config")).includes(locator));
  assert.ok((await cmd("config admission.parent")).includes(locator));
  await cmd("config admission.parent /");
  assert.equal(await cmd("pwd"), locator);
  await cmd("splice a");
  await cmd("rm b");
  await cmd("rm -r .");
  assert.equal(await cmd("pwd"), "/");
  log("H-G04 " + tag + " 19 commands");
}
// Delay one real worker API response, leaving Tab events and both host
// message channels intact. Hooks exist only in this disposable CDP session.
async function holdReply(method, run) {
  await evaluate(
    sw,
    `(() => {
    const method = "${method}", original = chrome.tabs[method], gate = Promise.withResolvers();
    const held = globalThis.__audit = { release: gate.resolve };
    chrome.tabs[method] = async function(...args) {
      if (method === "get" && !new Error().stack.includes("presentation-service.js")) return original.apply(this,args);
      chrome.tabs[method] = original;
      const result = await original.apply(this, args);
      held.ready = true;
      held.id = result.id;
      await gate.promise;
      return result;
    };
  })()`,
  );
  try {
    return await run();
  } finally {
    await evaluate(sw, "__audit.release(); delete globalThis.__audit");
  }
}

async function audit(c, w) {
  const full = (await command(c, "touch audit")).split("  ")[1];
  for (const page of [c, w]) {
    assert.equal(await command(page, "cd audit --full"), full);
    for (const line of ["touch refused", "ls"]) {
      await evaluate(
        sw,
        `(() => {
        const tx = IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction = function(stores, mode, ...args) {
          if (this.name === "browser-vfs" && mode === "readonly" && Array.isArray(stores) && stores.includes("nodes")) {
            IDBDatabase.prototype.transaction = tx;
            throw new DOMException("injected snapshot failure", "AbortError");
          }
          return tx.call(this, stores, mode, ...args);
        };
      })()`,
      );
      assert.match(await command(page, line, true), /^EIO \[persistence\.read_failed\]/);
      assert.equal(await evaluate(page, "document.querySelector('#cwd').title"), full);
    }
    assert.equal(await command(page, "resolve refused"), "(empty)");
    await command(page, "cd /");
  }
  log("AUDIT-03 C/W command and query show injected snapshot EIO and retain cwd");

  await command(c, "attach audit about:blank");
  await holdReply("get", async () => {
    const open = command(c, "open audit");
    const tabId = await until("presentation read held", () => evaluate(sw, "__audit.id"));
    const [result, next] = await Promise.all([open, command(w, "touch concurrent")]);
    assert.ok(result.includes("tab " + tabId));
    assert.match(next, /^applied +@/);
    assert.match(await command(w, "stat audit"), /^runtime +live$/m);
    await command(w, "rm concurrent");
  });
  log("AUDIT-05 held presentation get allows C open and W write with live binding");
  await holdReply("query", async () => {
    const stat = command(c, "stat audit");
    await until("stat query held", () => evaluate(sw, "__audit.ready"));
    const [out, created] = await Promise.all([stat, command(w, "touch survivor")]);
    assert.match(out, /^runtime +unavailable$/m);
    assert.match(created, /^applied +@/);
  });
  assert.match(await command(w, "stat audit"), /^runtime +live$/m);
  await command(c, "close audit");
  await command(w, "rm survivor");
  log("AUDIT-02 delayed tabs.query yields unavailable while W mutation completes");

  const rid = Object.values((await snap()).durable.resources).find(
    (r) => r.nodeId === full.slice(1),
  ).resourceId;
  const ids = await holdReply("create", async () => {
    const out = await command(c, "open audit", true);
    assert.match(out, /runtime\.timeout/);
    assert.match(out, /Additional effects unknown/);
    const late = await evaluate(sw, "__audit.id");
    const ordinary = await ev("await chrome.tabs.create({url:'about:blank',active:false})");
    assert.ok(Number.isInteger(late) && late !== ordinary.id);
    await until("both candidates deferred", async () => {
      const { session } = await snap();
      return (
        [late, ordinary.id].every((id) => session.newTabCandidates[id]) &&
        Object.values(session.pendingMaterializations).some((p) => p.resourceId === rid)
      );
    });
    return [late, ordinary.id];
  });
  const state = await until("independent admissions after late create", async () => {
    const s = await snap();
    const { bindings, pendingMaterializations, newTabCandidates } = s.session;
    return (
      !Object.keys(pendingMaterializations).length &&
      ids.every((id) => !newTabCandidates[id] && Object.values(bindings).some((b) => b.chromeTabId === id)) &&
      s
    );
  });
  assert.equal(state.session.bindings[rid], undefined);
  assert.equal(state.durable.resources[rid].nodeId, full.slice(1));
  assert.match(await command(w, "stat audit"), /^runtime +dormant$/m);
  for (const id of ids) {
    const binding = Object.values(state.session.bindings).find((b) => b.chromeTabId === id);
    const nodeId = state.durable.resources[binding.resourceId].nodeId;
    assert.notEqual(nodeId, full.slice(1));
    await command(w, "rm @" + nodeId);
  }
  await command(c, "rm audit");
  log("AUDIT-01 timed-out open, late Tab and ordinary Tab admitted separately");
}
async function atomicFailures(c, w) {
  await Promise.all([command(c, "touch atomic"), command(w, "touch outside")]);
  await command(w, "touch atomic/L");
  await command(c, "touch atomic/R");
  for (const [line, abort] of [
    ["touch atomic/new", false],
    ["mv outside atomic --reorder atomic/L atomic/R", true],
    ["attach atomic url", false],
    ["rm -r atomic", true],
  ]) {
    const before = (await snap()).durable;
    // Test-only worker fault. Intercept the final store after the real IDB
    // transaction has cleared and repopulated other stores.
    await evaluate(
      sw,
      `(()=>{const put=IDBObjectStore.prototype.put; IDBObjectStore.prototype.put=function(...args){
     if(this.name==="settings"){IDBObjectStore.prototype.put=put;
       if(${abort})this.transaction.abort();throw new DOMException("injected","AbortError")}
     return put.apply(this,args);
   }})()`,
    );
    assert.match(await command(c, line, true), /persistence.commit_failed/);
    assert.deepEqual((await snap()).durable, before);
  }
  await command(c, "rm -r atomic");
  await command(w, "rm outside");
  log("D1/D4 injected synchronous and transaction abort in real IndexedDB");
}
async function extended(c, w, wid) {
  const windows = () => ev("await chrome.windows.getAll({populate:true})");
  const ids = async () => Object.values((await snap()).session.workspaces);
  const close = async (id) => ev("await chrome.windows.remove(" + id + ")");
  const lookup = async (id) => (await windows()).find((x) => x.id === id);
  const base = await count();
  const normal = (await windows()).find((x) => x.type === "normal");
  const ws = "chrome-extension://" + run.id + "/ui/workspace.html";
  for (let attempt = 0; attempt < 2; attempt++) await click(c, "#launch");
  await until("W focused", async () => (await lookup(wid))?.focused);
  assert.deepEqual(await ids(), [wid]);
  assert.equal(await count(), base);
  log("reuse W and double launch");
  await command(w, "touch explicit");
  await command(w, "attach explicit " + ws);
  await Promise.all([click(w, "#launch"), command(c, "open explicit")]);
  const second = await until("second W", async () => (await ids()).find((x) => x !== wid));
  await until(
    "same URLs",
    async () => (await windows()).flatMap((win) => win.tabs).filter((t) => t.url === ws).length === 3,
  );
  const s = await snap();
  const named = Object.values(s.durable.addressBindings).find((b) => b.name === "explicit");
  const rid = Object.values(s.durable.resources).find((r) => r.nodeId === named.nodeId).resourceId;
  const tab = s.session.bindings[rid].chromeTabId;
  const actual = (await lookup(normal.id)).tabs.find((t) => t.id === tab);
  assert.equal(actual.url, ws);
  assert.equal(actual.active, false);
  assert.equal(s.session.workspaces[tab], undefined);
  assert.equal(await count(), base + 1);
  log("H-G10/13 same URL concurrent open + New Window");
  await command(w, "rm explicit");
  const away = (await lookup(second)).tabs[0].id;
  await ev("await chrome.tabs.update(" + away + ",{url:'about:blank'})");
  await until("host relinquished", async () => !(await ids()).includes(second) && (await count()) === base + 1);
  await close(second);
  log("navigation away from W");
  const popup = await ev("await chrome.windows.create({type:'popup',url:'about:blank'})");
  await until("ordinary popup", async () =>
    Object.values((await snap()).session.bindings).some((b) => b.chromeTabId === popup.tabs[0].id),
  );
  await close(popup.id);
  log("H-G09");
  await command(c, "config display.idLength 11");
  const beforeRestart = await count();
  const old = (await listTargets(run.port)).find((t) => t.type === "service_worker" && t.url.includes(run.id));
  sw.close();
  await browser.send("Target.closeTarget", { targetId: old.id });
  await until("worker stopped", async () => !(await listTargets(run.port)).some((t) => t.id === old.id));
  assert.equal(await command(w, "pwd"), "/");
  sw = await connect(run.port, (t) => t.type === "service_worker" && t.url.includes(run.id) && t.id !== old.id);
  assert.ok((await ids()).includes(wid));
  assert.equal(await count(), beforeRestart);
  assert.equal(await command(w, "config display.idLength"), "display.idLength  11");
  log("H-G07");
  const other = await ev("await chrome.windows.create({type:'normal',url:'about:blank'})");
  await until("second focused", async () => (await snap()).session.normalFocus[0] === other.id);
  await command(c, "touch associated");
  await command(c, "attach associated about:blank");
  await command(c, "open associated");
  const associated = Number((await command(c, "stat associated")).match(/^chromeTabId +(\d+)$/m)[1]);
  assert.ok((await lookup(normal.id)).tabs.some((t) => t.id === associated && !t.active));
  await command(c, "rm associated");
  log("C opens in its associated window");
  await command(w, "touch cross");
  await command(w, "attach cross about:blank");
  await command(w, "open cross");
  const info = await command(w, "stat cross");
  const cross = Number(info.match(/^chromeTabId +(\d+)$/m)[1]);
  assert.ok((await lookup(other.id)).tabs.some((t) => t.id === cross && !t.active));
  await ev("await chrome.windows.update(" + wid + ",{focused:true})");
  await command(w, "goto cross");
  const now = await lookup(other.id);
  assert.ok(now.focused && now.tabs.some((t) => t.active && t.id === cross));
  log("H-G11");
  await command(w, "rm cross");
  await close(other.id);
  for (const value of ["", "not a url", "http://["]) {
    await command(w, "touch exact");
    await command(w, "attach exact " + JSON.stringify(value));
    assert.ok(
      (await command(w, "stat exact")).split("\n").includes("restoreUrl".padEnd(12) + JSON.stringify(value)),
    );
    const invalid = value === "http://[";
    const out = await command(w, "open exact", invalid);
    if (invalid) assert.ok(out.includes("runtime.create_failed"));
    else assert.match(await command(w, "stat exact"), /^runtime +live$/m);
    await command(w, "rm exact");
  }
  log("10A exact open strings and rejection");
  const { browserContextId } = await browser.send("Target.createBrowserContext");
  const inventory = await count();
  try {
    await browser.send("Target.createTarget", { browserContextId, url: "about:blank", newWindow: true });
    await sleep(500);
    assert.equal(await count(), inventory);
    assert.ok((await windows()).every((win) => !win.incognito));
  } finally {
    await browser.send("Target.disposeBrowserContext", { browserContextId });
  }
  log("isolated incognito context excluded");
  await command(w, "touch only");
  await command(w, "attach only about:blank");
  c.close();
  await close(normal.id);
  await until("no normal", async () => !(await windows()).some((x) => x.type === "normal"));
  await command(w, "open only");
  const normals = (await windows()).filter((x) => x.type === "normal");
  assert.equal(normals.length, 1);
  assert.equal(normals[0].tabs.length, 1);
  assert.ok(
    (await command(w, "stat only")).split("\n").includes("chromeTabId".padEnd(12) + normals[0].tabs[0].id),
  );
  log("H-G14");
  await command(w, "rm only");
  w.close();
}
try {
  await start();
  const initial = await count();
  const resources = Object.keys((await snap()).durable.resources).sort();
  await ev("await chrome.action.openPopup()");
  const action = await openTarget("popup");
  await click(action, "#panel");
  action.close();
  const c = await openTarget("side-panel");
  assert.equal(await command(c, "pwd"), "/");
  assert.equal(await count(), initial);
  log("H-G01");
  await click(c, "#launch");
  const w = await openTarget("workspace");
  const wid = await evaluate(w, "chrome.windows.getCurrent().then(w=>w.id)");
  await ev("await chrome.windows.update(" + wid + ",{width:680,height:600,focused:true})");
  assert.equal(await command(w, "pwd"), "/");
  assert.equal(await count(), initial);
  assert.deepEqual(Object.keys((await snap()).durable.resources).sort(), resources);
  log("H-G02/03/06 create");
  await keyboard(c, "C");
  await keyboard(w, "W");
  assert.equal(await command(c, "config display.idLength"), "display.idLength  6");
  const created = await command(c, "touch shared");
  assert.match(created, /^applied  @[0-9A-HJKMNP-TV-Z]{16}[0-7][0-9A-HJKMNP-TV-Z]{9}$/);
  const full = created.split("  ")[1],
    id = full.slice(1);
  assert.equal(await command(c, "cd shared"), full.slice(0, 7));
  const prompt = () =>
    evaluate(c, "[document.querySelector('#cwd').textContent,document.querySelector('#cwd').title]");
  assert.deepEqual(await prompt(), [full.slice(0, 7), full]);
  const child = (await command(c, "touch child")).split("  ")[1];
  assert.equal(child.length, 27);
  assert.ok((await command(w, "tree /")).includes('"child"  ' + child.slice(0, 7)));
  assert.equal(await command(w, "config display.idLength 10"), "applied  display.idLength  10");
  assert.equal(await command(c, "pwd --full"), full);
  assert.deepEqual(await prompt(), [full.slice(0, 11), full]);
  assert.equal(await command(c, "pwd"), full.slice(0, 11));
  assert.equal(await command(c, "resolve child"), child.slice(0, 11));
  assert.ok((await command(w, "tree --full /")).includes('"child"  ' + child));
  assert.ok((await command(w, "ls /")).split("\n").includes('"shared"  ' + full.slice(0, 11)));
  await command(c, "config admission.parent .");
  assert.equal(await command(w, "config --full admission.parent"), "admission.parent  " + full);
  const persisted = (await snap()).durable;
  assert.equal(persisted.nodes[child.slice(1)].parent.nodeId, id);
  assert.equal(persisted.selectedAdmissionParent.nodeId, id);
  assert.equal(persisted.displayIdLength, 10);
  await command(c, "config admission.parent /");
  await command(w, "config display.idLength 6");
  log("ID prefixes, --full, shared configuration, full stored identities");
  assert.equal(await command(w, "pwd"), "/");
  await command(w, "rm --recursive shared");
  assert.equal(await command(c, "pwd"), "/");
  log("H-G05");
  await audit(c, w);
  await atomicFailures(c, w);
  await suite(c, "panelCase");
  await suite(w, "windowCase");
  w.close();
  await ev("await chrome.windows.remove(" + wid + ")");
  await until("host removed", async () => !Object.keys((await snap()).session.workspaces).length);
  assert.equal(await command(c, "pwd"), "/");
  assert.equal(await count(), initial);
  assert.deepEqual(Object.keys((await snap()).durable.resources).sort(), resources);
  log("H-G06 close/H-G12");
  await click(c, "#launch");
  const fresh = await openTarget("workspace");
  await until("fresh host", async () => Object.keys((await snap()).session.workspaces).length);
  await extended(c, fresh, await evaluate(fresh, "chrome.windows.getCurrent().then(w=>w.id)"));
  await stop();
  await start();
  assert.equal((await snap()).durable.displayIdLength, 11);
  await ev("await chrome.action.openPopup()");
  const reopened = await openTarget("popup");
  const labels = await until("admission parent options", () =>
    evaluate(
      reopened,
      `(()=>{ const p=document.querySelector('#parentSelect');return p && !p.disabled && Array.from(p.options).slice(1).map(o=>[o.value,o.text,o.title]) })()`,
    ),
  );
  assert.ok(labels.length > 0);
  for (const [value, text, title] of labels) {
    assert.equal(value.length, 26);
    assert.ok(text.endsWith("@" + value.slice(0, 11)));
    assert.equal(title, "@" + value);
  }
  reopened.close();
  log("ID display setting persists across restart, full popup selection values");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
  console.error("Stage 10 case", checks.at(-1));
} finally {
  writeFileSync(
    ".agent/runtime/stage10-report.json",
    JSON.stringify({ checks, status: process.exitCode ? "FAIL" : "PASS" }),
  );
  try {
    await stop();
  } finally {
    cleanup(dir);
  }
}
