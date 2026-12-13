// Place in tests/stage10/audit-review.test.mjs, build, then run node --test tests/stage10/audit-review.test.mjs.
// Independent review regression probes. FAIL is expected at d89c1a3 until corrected.
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { ROOT } from "../../dist/domain/types.js";
import { Application } from "../../dist/application/application.js";
import { CliSession } from "../../dist/cli/session.js";
import { TransportLoss } from "../../dist/interaction/client.js";
import { invocation, commands } from "../../dist/cli/commands.js";
import { validReply } from "../../dist/protocol/api.js";
import { TreeService } from "../../dist/admission/tree-service.js";
import { AdmissionCoordinator } from "../../dist/admission/coordinator.js";
import { LifecycleService } from "../../dist/lifecycle/lifecycle-service.js";
import { Materializer } from "../../dist/runtime/materializer.js";
import { DurableStore } from "../../dist/storage/durable-store.js";
import { SessionStore } from "../../dist/storage/session-store.js";
import { bounded } from "../../dist/runtime/operations.js";

function setup() {
  function area() {
    const mem = {};
    return {
      async get(k) {
        return { [k]: structuredClone(mem[k]) };
      },
      async set(data) {
        Object.assign(mem, structuredClone(data));
      },
    };
  }
  const durable = new DurableStore(),
    session = new SessionStore(),
    tabs = new Map(),
    calls = [];
  const admission = new AdmissionCoordinator(durable, session, new TreeService(durable));
  const app = new Application(
    durable,
    session,
    new Materializer(durable, session, admission),
    new LifecycleService(durable, session, admission),
  );
  let seq = 20;
  globalThis.chrome = {
    storage: { local: area(), session: area() },
    tabs: {
      async query() {
        return [...tabs.values()];
      },
      async get(id) {
        if (!tabs.has(id)) throw Error();
        return tabs.get(id);
      },
      async create(args) {
        calls.push(["create", args]);
        const tab = { ...args, id: seq++, incognito: false };
        tabs.set(tab.id, tab);
        await admission.handleCreated(tab);
        await admission.handleTopLevelCommitted({ frameId: 0, tabId: tab.id, url: tab.url });
        return tab;
      },
      async update(id, options) {
        return Object.assign(tabs.get(id), options);
      },
      async remove(id) {
        calls.push(["remove", id]);
        tabs.delete(id);
        await admission.handleRemoved(id);
        await session.unbindByTabId(id);
      },
    },
    windows: {
      async getAll() {
        return [
          { type: "popup", id: 1, focused: true },
          { type: "normal", id: 7, incognito: true },
          { type: "normal", id: 2 },
        ];
      },
      async update(id) {
        return { id, focused: true };
      },
    },
  };
  async function send(request, cwd, implicitCwd) {
    const response = await app.dispatch({ requestId: "test", request, cwd, implicitCwd });
    assert.ok(validReply(request.intent, response.result), JSON.stringify(response));
    return response;
  }
  async function run(line) {
    const { request } = invocation(line, ROOT);
    return (await send(request, ROOT)).result;
  }
  return { app, durable, session, run, send, tabs, calls, admission };
}

import {send as actualSend} from "../../dist/interaction/client.js";
// Expected behaviors are taken from D03/D05 and C03, not existing test expectations.
test("AUDIT-01: late successful create must not leave all external admissions blocked", {timeout: 10000}, async()=>{
  const f=setup(); await f.run("touch a"); await f.run("attach a about:blank");
  const original=chrome.tabs.create; let release;
  chrome.tabs.create=async(args)=>{await new Promise(r=>release=r);return original(args)};
  const result=await f.run("open a"); assert.equal(result.error.type,"runtime.timeout");
  release(); await sleep(150);
  const t={id:99,windowId:2,url:"about:blank",incognito:false}; f.tabs.set(t.id,t);
  await f.admission.handleCreated(t); await f.admission.handleTopLevelCommitted({tabId:t.id,frameId:0,url:t.url}); await sleep(150);
  const s=await f.session.read(); console.log("AUDIT-01 observed",JSON.stringify({error:result.error.type,effects:result.effects,pending:Object.values(s.pendingMaterializations),candidates:Object.keys(s.newTabCandidates),bindings:Object.values(s.bindings)}));
  assert.ok(Object.values(s.bindings).some(b=>b.chromeTabId===99),"unrelated external Tab must be admitted after late create resolves");
});
test("AUDIT-02: a stalled runtime read must not hold the shared user queue indefinitely", {timeout: 10000}, async()=>{
  const f=setup(); for(const cmd of ["touch a","attach a about:blank","open a"])assert.ok((await f.run(cmd)).ok);
  const original=chrome.tabs.query; let release,started;
  const entered=new Promise(r=>started=r);
  chrome.tabs.query=()=>{started();return new Promise(r=>release=r)};
  let statDone=false,queueDone=false;
  const stat=f.run("stat a").then(v=>{statDone=true;return v}); await entered;
  const next=f.run("touch survivor").then(v=>{queueDone=true;return v});
  await sleep(5200); const observation={statDone,queueDone}; console.log("AUDIT-02 observed",observation);
  chrome.tabs.query=original;release([...f.tabs.values()]);await Promise.all([stat,next]);
  assert.ok(observation.statDone && observation.queueDone,"runtime query exceeded the normal 5s verification bound and blocked an unrelated mutation");
});
test("AUDIT-03: a correlated persistence failure must remain a structured error, not transport loss", async()=>{
  const f=setup(); globalThis.location={pathname:"/ui/workspace.html"};
  const captured=[]; chrome.runtime={sendMessage:async(m)=>{const r=await f.app.dispatch(m.envelope);captured.push(r);return r}};
  f.durable.read=async()=>{throw Error("injected read failure")};
  const cli=new CliSession(actualSend);const out=await cli.submit("touch a");
  console.log("AUDIT-03 observed",JSON.stringify({reply:captured,display:out}));
  assert.match(out.text,/persistence.read_failed/);
});
