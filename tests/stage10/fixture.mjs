import assert from "node:assert/strict";
import { ROOT } from "../../dist/domain/types.js";
import { Application } from "../../dist/application/application.js";
import { invocation } from "../../dist/cli/commands.js";
import { validReply } from "../../dist/protocol/api.js";
import { TreeService } from "../../dist/admission/tree-service.js";
import { AdmissionCoordinator } from "../../dist/admission/coordinator.js";
import { LifecycleService } from "../../dist/lifecycle/lifecycle-service.js";
import { Materializer } from "../../dist/runtime/materializer.js";
import { DurableStore } from "../../dist/storage/durable-store.js";
import { SessionStore } from "../../dist/storage/session-store.js";

export function setup() {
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
