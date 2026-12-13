import { ROOT, type AdmissionResult, type NodeId, type ParentRef, type PendingMaterialization } from "../domain/types.js";
import { RecoveryObservationService } from "../observation/recovery-service.js";
import { PresentationService } from "../observation/presentation-service.js";
import { DurableStore } from "../storage/durable-store.js";
import { SessionStore } from "../storage/session-store.js";
import { TreeService } from "./tree-service.js";

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** Coordinates Chrome creation observations with durable Browser VFS admission. */
export class AdmissionCoordinator {
  readonly #admissionResults = new Map<number, Deferred<NodeId | null>>();
  readonly #classificationChains = new Map<number, Promise<void>>();


  // Only user workflows reserve. Browser events can continue to confirm closure.
  #reservation:undefined|{nodes:ReadonlySet<string>;done:Promise<void>};
  reserve(ids:readonly string[]){
    if(this.#reservation)throw Error("Nested lifecycle reservation");
    let release!:()=>void;
    const done=new Promise<void>(resolve=>{release=resolve});
    this.#reservation={nodes:new Set(ids),done};
    return ()=>{this.#reservation=undefined;release()};
  }

  constructor(
    private readonly durable: DurableStore,
    private readonly session: SessionStore,
    private readonly tree: TreeService,
    private readonly recovery?: RecoveryObservationService,
    private readonly presentation?: PresentationService,
  ) {}

  async handleCreated(tab: chrome.tabs.Tab): Promise<void> {
    if (tab.id === undefined || tab.incognito) return;
    const tabId = tab.id;
    await this.session.putCandidate({ chromeTabId: tabId });
    this.#ensureDeferred(tabId);
    this.#enqueueClassification(tabId);
  }

  async handleNavigationTarget(details: chrome.webNavigation.CreatedNavigationTargetDetails): Promise<void> {
    await this.session.putNavigationTarget({ chromeTabId: details.tabId, sourceTabId: details.sourceTabId });
    this.#enqueueClassification(details.tabId);
  }

  async handleTopLevelCommitted(details: chrome.webNavigation.CommittedDetails): Promise<void> {
    if (details.frameId !== 0) return;
    const s=await this.session.read();
    if(Object.hasOwn(s.workspaces,details.tabId)){
      if(details.url===chrome.runtime.getURL("ui/workspace.html"))return;
      await this.session.forgetHost(details.tabId);
      await this.session.putCandidate({chromeTabId:details.tabId});
      this.#ensureDeferred(details.tabId);
    }
    await this.session.markFirstCommit(details.tabId);
    this.#enqueueClassification(details.tabId);
  }

  async handleRemoved(tabId: number): Promise<void> {
    await this.session.forgetHost(tabId);
    const pending = this.#admissionResults.get(tabId);
    if (pending) {
      pending.resolve(null);
      this.#admissionResults.delete(tabId);
    }
    await this.session.cleanupCandidate(tabId);
  }

  /** Recreates process-local Deferred/queues after a MV3 worker restart. */
  async resumeSessionCandidates(): Promise<void> {
    const state = await this.session.read();
    for (const candidate of Object.values(state.newTabCandidates)) {
      this.#ensureDeferred(candidate.chromeTabId);
      this.#enqueueClassification(candidate.chromeTabId);
    }
  }

  /** Startup inventory without creation provenance is admitted under selectedAdmissionParent. */
  async classifyInventoryTab(tab: chrome.tabs.Tab): Promise<void> {
    if (tab.id === undefined || tab.incognito) return;
    const state = await this.session.read();
    if (Object.values(state.bindings).some((binding) => binding.chromeTabId === tab.id)) return;
    if (Object.values(state.pendingMaterializations).some((pending) => pending.chromeTabId === tab.id)) return;
    if (Object.hasOwn(state.workspaces,tab.id))return;
    if (state.newTabCandidates[String(tab.id)]) {
      this.#ensureDeferred(tab.id);
      this.#enqueueClassification(tab.id);
      return;
    }

    this.#ensureDeferred(tab.id);
    const result = await this.#admitExternal(tab, undefined);
    await this.#finishCandidate(tab.id, result.nodeId);
  }

  notifyPendingChanged(): void {
    // Re-enqueue from persisted facts. A wake-up cannot be lost between reading and subscribing.
    void this.resumeSessionCandidates().catch(console.error);
  }

  #ensureDeferred(tabId: number): Deferred<NodeId | null> {
    const existing = this.#admissionResults.get(tabId);
    if (existing) return existing;
    const created = deferred<NodeId | null>();
    this.#admissionResults.set(tabId, created);
    return created;
  }

  #enqueueClassification(tabId: number): void {
    const previous = this.#classificationChains.get(tabId) ?? Promise.resolve();
    const run = previous
      .then(() => this.#classify(tabId))
      .catch((error: unknown) => {
        console.error("[BrowserVFS] candidate classification failed", tabId, error);
        this.#admissionResults.get(tabId)?.resolve(null);
        this.#admissionResults.delete(tabId);
        return this.#cleanupCandidate(tabId);
      });
    this.#classificationChains.set(tabId, run);
    void run.finally(() => {
      if (this.#classificationChains.get(tabId) === run) this.#classificationChains.delete(tabId);
    });
  }

  async #classify(tabId: number): Promise<void> {
    while (true) {
      const state = await this.session.read();
      if (!state.newTabCandidates[String(tabId)]) return;

      const exact = Object.values(state.pendingMaterializations).find((pending) => pending.chromeTabId === tabId);
      if (exact) {
        await this.#markCreationObserved(exact);
        if(exact.bindingCommitted)await this.#finishCandidate(tabId,null);
        return;
      }
      if (Object.values(state.bindings).some((binding) => binding.chromeTabId === tabId)) {
        await this.#finishCandidate(tabId, null);
        return;
      }
      if(Object.hasOwn(state.workspaces,tabId)){await this.#finishCandidate(tabId,null);return;}
      if(state.pendingHost || Object.values(state.pendingMaterializations).some(p=>p.chromeTabId===undefined))return;
      if (!state.firstTopLevelCommitted[String(tabId)]) return;

      let tab: chrome.tabs.Tab;
      try { tab = await chrome.tabs.get(tabId); } catch { await this.#finishCandidate(tabId, null); return; }
      if (tab.incognito) { await this.#finishCandidate(tabId, null); return; }
      const sourceTabId = state.navigationTargetClaims[String(tabId)]?.sourceTabId;
      const result = await this.#admitExternal(tab, sourceTabId);
      await this.#finishCandidate(tabId, result.nodeId);
      return;
    }
  }

  async #markCreationObserved(pending: PendingMaterialization): Promise<void> {
    await this.session.mutate((state) => {
      const current = state.pendingMaterializations[pending.operationId];
      if (!current) return state;
      const updated = { ...current, creationObserved: true };
      const pendingMaterializations = { ...state.pendingMaterializations, [current.operationId]: updated };
      if (updated.bindingCommitted) delete pendingMaterializations[current.operationId];
      return { ...state, pendingMaterializations };
    });
  }

  async #admitExternal(tab: chrome.tabs.Tab, sourceTabId: number | undefined): Promise<AdmissionResult> {
    let parent = await this.#resolveParentFromNavigationTarget(sourceTabId);
    while(parent.kind==="node"&&this.#reservation?.nodes.has(parent.nodeId)){
      await this.#reservation.done;
      if(tab.id===undefined||!(await chrome.tabs.query({})).some(t=>t.id===tab.id))throw Error("External tab closed during admission");
      parent=await this.#resolveParentFromNavigationTarget(sourceTabId);
    }
    const result = await this.tree.admit(parent, tab);
    if (tab.id === undefined) throw new Error("External admission lost chrome tab id");
    await this.session.bind({ resourceId: result.resourceId, chromeTabId: tab.id });
    await this.recovery?.replayForBinding(result.resourceId, tab.id);
    await this.presentation?.refreshTab(tab.id);
    return result;
  }

  async #resolveParentFromNavigationTarget(sourceTabId: number | undefined): Promise<ParentRef> {
    if (sourceTabId !== undefined) {
      const managedNode = await this.#managedNodeForTab(sourceTabId);
      if (managedNode) return { kind: "node", nodeId: managedNode };

      const sessionState = await this.session.read();
      if (sessionState.newTabCandidates[String(sourceTabId)]) this.#ensureDeferred(sourceTabId);
      const pendingAdmission = this.#admissionResults.get(sourceTabId);
      if (pendingAdmission) {
        try {
          const nodeId = await pendingAdmission.promise;
          if (nodeId) return { kind: "node", nodeId };
        } catch {
          // Fall through to durable selection.
        }
      }
    }

    const state = await this.durable.read();
    const selected = state.selectedAdmissionParent;
    if (selected.kind === "node" && !state.nodes[selected.nodeId]) {
      await this.durable.setAdmissionParent(ROOT);
      return ROOT;
    }
    return selected;
  }

  async #managedNodeForTab(tabId: number): Promise<NodeId | null> {
    const [durable, session] = await Promise.all([this.durable.read(), this.session.read()]);
    const binding = Object.values(session.bindings).find((item) => item.chromeTabId === tabId);
    return binding ? durable.resources[binding.resourceId]?.nodeId ?? null : null;
  }

  async #finishCandidate(tabId: number, nodeId: NodeId | null): Promise<void> {
    this.#admissionResults.get(tabId)?.resolve(nodeId);
    this.#admissionResults.delete(tabId);
    await this.#cleanupCandidate(tabId);
  }

  async #cleanupCandidate(tabId: number): Promise<void> {
    await this.session.cleanupCandidate(tabId);
  }
}
