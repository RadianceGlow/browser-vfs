import { nodeIdEncoding } from "../domain/ulid.js";
import { Application } from "../application/application.js";
import { Hosts, rememberFocus, workspaceUrl } from "../interaction/windows.js";
import {
  envelope,
  validRequest,
  isCommand,
  type Request as AppRequest,
  type Command,
} from "../protocol/api.js";
import * as v from "../protocol/schema.js";
import { asError, fault } from "../protocol/errors.js";
import { AdmissionCoordinator } from "../admission/coordinator.js";
import { TreeService } from "../admission/tree-service.js";
import type { NavigationObservationKind, ParentRef } from "../domain/types.js";
import { LifecycleService } from "../lifecycle/lifecycle-service.js";
import { PresentationService } from "../observation/presentation-service.js";
import { RecoveryObservationService } from "../observation/recovery-service.js";
import { Materializer } from "../runtime/materializer.js";
import { DurableStore } from "../storage/durable-store.js";
import { SessionStore } from "../storage/session-store.js";

const durable = new DurableStore();
const session = new SessionStore();
const tree = new TreeService(durable);
const recovery = new RecoveryObservationService(durable, session);
const presentation = new PresentationService(durable, session);
const coordinator = new AdmissionCoordinator(durable, session, tree, recovery, presentation);
const materializer = new Materializer(durable, session, coordinator, recovery, presentation);
const lifecycle = new LifecycleService(durable, session, coordinator);
const application = new Application(durable, session, materializer, lifecycle);
const hosts = new Hosts(session, coordinator);

type ProbeEvent =
  | {
      readonly kind: "tabs.onCreated";
      readonly at: number;
      readonly tab: {
        readonly id: number | undefined;
        readonly openerTabId: number | undefined;
        readonly url: string | undefined;
        readonly pendingUrl: string | undefined;
        readonly active: boolean;
        readonly windowId: number;
        readonly index: number;
        readonly incognito: boolean | undefined;
      };
    }
  | {
      readonly kind: "webNavigation.onCreatedNavigationTarget";
      readonly at: number;
      readonly details: chrome.webNavigation.CreatedNavigationTargetDetails;
    }
  | {
      readonly kind: "webNavigation.onCommitted";
      readonly at: number;
      readonly details: chrome.webNavigation.CommittedDetails;
    };

const probeEvents: ProbeEvent[] = [];
function recordProbe(event: ProbeEvent): void {
  probeEvents.push(event);
  if (probeEvents.length > 500) probeEvents.splice(0, probeEvents.length - 500);
}

function navigation(kind: NavigationObservationKind, details: chrome.webNavigation.NavigationDetails): void {
  if (details.frameId !== 0) return;
  void ready
    .then(() =>
      recovery.observe({ chromeTabId: details.tabId, kind, url: details.url, observedAt: details.timeStamp }),
    )
    .catch(console.error);
}

chrome.webNavigation.onCreatedNavigationTarget.addListener((details) => {
  recordProbe({ kind: "webNavigation.onCreatedNavigationTarget", at: Date.now(), details });
  void ready.then(() => coordinator.handleNavigationTarget(details));
});
chrome.webNavigation.onCommitted.addListener((details) => {
  if (details.frameId !== 0) return;
  recordProbe({ kind: "webNavigation.onCommitted", at: Date.now(), details });
  void ready
    .then(async () => {
      await coordinator.handleTopLevelCommitted(details);
      await recovery.observe({
        chromeTabId: details.tabId,
        kind: "committed",
        url: details.url,
        observedAt: details.timeStamp,
      });
    })
    .catch(console.error);
});
chrome.webNavigation.onHistoryStateUpdated.addListener((details) => navigation("history-state", details));
chrome.webNavigation.onReferenceFragmentUpdated.addListener((details) => navigation("fragment", details));
chrome.webNavigation.onErrorOccurred.addListener((details) => navigation("error", details));

async function tabExists(tabId: number): Promise<boolean> {
  try {
    await chrome.tabs.get(tabId);
    return true;
  } catch {
    return false;
  }
}

async function reconcile(): Promise<void> {
  const durableState = await durable.read();
  await session.pruneAgainstDurable(durableState);
  let sessionState = await session.read();

  for (const binding of Object.values(sessionState.bindings)) {
    try {
      const tab = await chrome.tabs.get(binding.chromeTabId);
      if (tab.incognito) await session.unbindByTabId(binding.chromeTabId);
    } catch {
      await session.unbindByTabId(binding.chromeTabId);
    }
  }

  sessionState = await session.read();
  for (const pending of Object.values(sessionState.pendingMaterializations)) {
    if (pending.chromeTabId === undefined || !(await tabExists(pending.chromeTabId))) {
      await session.removePending(pending.operationId);
      continue;
    }
    const current = await session.read();
    const existing = current.bindings[pending.resourceId];
    if (existing?.chromeTabId === pending.chromeTabId) {
      await recovery.replayForBinding(pending.resourceId, pending.chromeTabId);
      await presentation.refreshTab(pending.chromeTabId);
      await session.removePending(pending.operationId);
      continue;
    }
    const tabTaken = Object.values(current.bindings).some(
      (binding) => binding.chromeTabId === pending.chromeTabId,
    );
    if (!existing && !tabTaken && !pending.bindingUncertain) {
      try {
        await session.bind({ resourceId: pending.resourceId, chromeTabId: pending.chromeTabId });
        await recovery.replayForBinding(pending.resourceId, pending.chromeTabId);
        await presentation.refreshTab(pending.chromeTabId);
      } catch (error) {
        console.error("[BrowserVFS] pending recovery binding failed", error);
      }
    }
    await session.removePending(pending.operationId);
  }

  sessionState = await session.read();
  for (const candidate of Object.values(sessionState.newTabCandidates)) {
    if (!(await tabExists(candidate.chromeTabId))) await session.cleanupCandidate(candidate.chromeTabId);
  }
  await hosts.restore();
  await coordinator.resumeSessionCandidates();

  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) await coordinator.classifyInventoryTab(tab);
}

const ready = reconcile().catch((error) => {
  console.error("[BrowserVFS] startup reconciliation failed", error);
  throw error;
});

chrome.windows.onFocusChanged.addListener((id) => {
  void ready.then(() => rememberFocus(session, id)).catch(console.error);
});
chrome.tabs.onCreated.addListener((tab) => {
  recordProbe({
    kind: "tabs.onCreated",
    at: Date.now(),
    tab: {
      id: tab.id,
      openerTabId: tab.openerTabId,
      url: tab.url,
      pendingUrl: tab.pendingUrl,
      active: tab.active,
      windowId: tab.windowId,
      index: tab.index,
      incognito: tab.incognito,
    },
  });
  void ready.then(() => coordinator.handleCreated(tab));
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void ready.then(async () => {
    await coordinator.handleRemoved(tabId);
    await session.unbindByTabId(tabId);
  });
});
chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  void ready.then(async () => {
    await session.replaceTabId(removedTabId, addedTabId);
    await presentation.refreshTab(addedTabId);
  });
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tab.incognito) return;
  if (
    changeInfo.title !== undefined ||
    changeInfo.favIconUrl !== undefined ||
    changeInfo.status !== undefined ||
    changeInfo.url !== undefined
  ) {
    void ready.then(() => presentation.refreshTab(tabId));
  }
});

type ProtocolRequest =
  | { readonly type: "<U13>"; readonly parent: ParentRef }
  | { readonly type: "<T1>"; readonly resourceId: string }
  | { readonly type: "<U2>"; readonly resourceId: string }
  | { readonly type: "<U10>"; readonly nodeId: string }
  | { readonly type: "<U11>"; readonly nodeId: string }
  | { readonly type: "<U12>"; readonly nodeId: string };

// Only the worker-local test console has this adapter. Even test mutations
// use the same Application queue and checked lifecycle as real commands.
async function executeProtocol(request: ProtocolRequest) {
  let action: AppRequest<Command>;
  if (request.type === "<U13>")
    action = {
      intent: "setConfig",
      args: { key: "admission.parent", value: { kind: "identity", target: request.parent } },
    };
  else {
    const nodeId =
      "nodeId" in request ? request.nodeId : (await durable.read()).resources[request.resourceId]?.nodeId;
    if (!nodeId) throw Error("Missing diagnostic target");
    const target = { kind: "identity", target: { kind: "node", nodeId } } as const;
    switch (request.type) {
      case "<T1>":
        action = { intent: "ensureLive", args: { target } };
        break;
      case "<U2>":
        action = { intent: "detachResource", args: { target } };
        break;
      case "<U10>":
      case "<U11>":
        action = { intent: "removeNode", args: { target, recursive: request.type === "<U11>" } };
        break;
      case "<U12>":
        action = { intent: "spliceNode", args: { target } };
        break;
    }
  }
  const result = await application.execute(action);
  if (!result.ok) throw Error(result.error.type);
  const data = result.value.data;
  return "chromeTabId" in data ? data.chromeTabId : data;
}

const wire = v.strictObject({
  kind: v.literal("application"),
  nodeIdEncoding: v.literal(nodeIdEncoding),
  envelope,
  associated: v.optional(v.pipe(v.number(), v.safeInteger())),
});
const launcher = v.strictObject({
  kind: v.literal("workspace"),
  nodeIdEncoding: v.literal(nodeIdEncoding),
  fresh: v.boolean(),
});
async function handle(message: unknown, sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id || !sender.url || sender.tab?.incognito) return;
  // Chrome can omit documentId for extension UI without a Tab. Cross-check
  // the browser-provided URL, presence/absence of a Tab and actual context.
  const contexts = await chrome.runtime.getContexts(
    sender.documentId ? { documentIds: [sender.documentId] } : { documentUrls: [sender.url] },
  );
  const context = contexts.find(
    (c) =>
      !c.incognito && c.documentUrl === sender.url && (sender.tab ? c.tabId === sender.tab.id : c.tabId === -1),
  );
  if (!context) return;
  const panel =
    sender.url === chrome.runtime.getURL("ui/side-panel.html") && context.contextType === "SIDE_PANEL";
  const popup = sender.url === chrome.runtime.getURL("ui/popup.html") && context.contextType === "POPUP";
  const workspace = sender.url === workspaceUrl() && context.contextType === "TAB";
  if (!panel && !popup && !workspace) return;
  try {
    await ready;
  } catch (error) {
    if (!v.is(wire, message) || !validRequest(message.envelope.request)) return;
    const result = {
      ok: false,
      error: asError(error, "startup"),
      ...(isCommand(message.envelope.request.intent) ? { effects: { state: "none" } } : {}),
    };
    return { requestId: message.envelope.requestId, result };
  }
  if (workspace && (await session.read()).workspaces[context.tabId] !== context.windowId) return;
  if (v.is(launcher, message)) {
    try {
      return { ok: true, windowId: await hosts.open(message.fresh) };
    } catch {
      return { ok: false, error: fault("internal.unexpected", { operation: "launch workspace" }) };
    }
  }
  if (!v.is(wire, message)) return;
  if (popup) {
    const r = message.envelope.request;
    if (
      !r ||
      typeof r !== "object" ||
      !("intent" in r) ||
      !["setConfig", "getConfig", "readSubtree"].includes(String(r.intent))
    )
      return;
  }
  // Only an authenticated side-panel document may supply its windows.getCurrent result.
  // Chrome 158 reports -1 for the panel in getContexts. Eligibility is rechecked at creation.
  const associated = panel ? (context.windowId >= 0 ? context.windowId : message.associated) : undefined;
  return application.dispatch(message.envelope, associated);
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void handle(message, sender).then(sendResponse, (e) => {
    console.error(asError(e, "message"));
    sendResponse();
  });
  return true;
});

interface DebugApi {
  getSnapshot(): Promise<unknown>;
  execute(request: ProtocolRequest): Promise<unknown>;
  getProbeEvents(): readonly ProbeEvent[];
  clearProbeEvents(): void;
}

(globalThis as typeof globalThis & { __browserVfsDebug?: DebugApi }).__browserVfsDebug = {
  async getSnapshot() {
    await ready;
    return { durable: await durable.read(), session: await session.read() };
  },
  async execute(request) {
    await ready;
    return executeProtocol(request);
  },
  getProbeEvents() {
    return structuredClone(probeEvents);
  },
  clearProbeEvents() {
    probeEvents.splice(0);
  },
};

console.info("[BrowserVFS] service worker loaded");
