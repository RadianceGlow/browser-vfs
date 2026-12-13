import { assertSessionState } from "../domain/invariants.js";
import type { DurableState, NavigationObservation, NavigationTargetClaim, NewTabCandidate, PendingMaterialization, RuntimeBinding, SessionState } from "../domain/types.js";
import { SerialQueue } from "./serial-queue.js";

const KEY = "browserVfsSessionStateV1";
function initialState(): SessionState {
  return {
    schemaVersion: 1,
    workspaces:{},pendingHost:false,normalFocus:[],initializedHosts:false,
    bindings: {},
    pendingMaterializations: {},
    newTabCandidates: {},
    navigationTargetClaims: {},
    firstTopLevelCommitted: {},
    pendingNavigation: {},
  };
}

function normalize(state: Partial<SessionState> & Pick<SessionState, "schemaVersion" | "bindings" | "pendingMaterializations">): SessionState {
  return {
    ...state,workspaces:state.workspaces??{},pendingHost:state.pendingHost??false,normalFocus:state.normalFocus??[],initializedHosts:state.initializedHosts??false,
    newTabCandidates: state.newTabCandidates ?? {},
    navigationTargetClaims: state.navigationTargetClaims ?? {},
    firstTopLevelCommitted: state.firstTopLevelCommitted ?? {},
    pendingNavigation: state.pendingNavigation ?? {},
  } as SessionState;
}

export class SessionStore {
  readonly #queue = new SerialQueue();

  async read(): Promise<SessionState> {
    const raw = await chrome.storage.session.get(KEY);
    const stored = raw[KEY] as (Partial<SessionState> & Pick<SessionState, "schemaVersion" | "bindings" | "pendingMaterializations">) | undefined;
    if (!stored) {
      const created = initialState();
      await chrome.storage.session.set({ [KEY]: created });
      return created;
    }
    const state = normalize(stored);
    assertSessionState(state);
    if (!stored.newTabCandidates || !stored.navigationTargetClaims || !stored.firstTopLevelCommitted || !stored.pendingNavigation) {
      await chrome.storage.session.set({ [KEY]: state });
    }
    return state;
  }

  mutate(mutator: (state: SessionState) => SessionState): Promise<SessionState> {
    return this.#queue.run(async () => {
      const current = await this.read();
      const next = mutator(current);
      if(current===next)return current;
      assertSessionState(next);
      await chrome.storage.session.set({ [KEY]: next });
      return next;
    });
  }

  async forgetHost(tabId:number){
    await this.mutate(s=>{
     if(!Object.hasOwn(s.workspaces,tabId))return s;
     const workspaces={...s.workspaces};delete workspaces[tabId];return {...s,workspaces};
    });
  }

  async bind(binding: RuntimeBinding): Promise<void> {
    await this.mutate((state) => {
      if (state.bindings[binding.resourceId]) throw new Error(`Resource ${binding.resourceId} is already live`);
      if (Object.values(state.bindings).some((item) => item.chromeTabId === binding.chromeTabId)) throw new Error(`Tab ${binding.chromeTabId} is already bound`);
      return { ...state, bindings: { ...state.bindings, [binding.resourceId]: binding } };
    });
  }

  async unbindByTabId(chromeTabId: number): Promise<void> {
    await this.mutate((state) => {
      const bindings = { ...state.bindings };
      for (const [resourceId, binding] of Object.entries(bindings)) if (binding.chromeTabId === chromeTabId) delete bindings[resourceId];
      const pendingNavigation = { ...state.pendingNavigation };
      delete pendingNavigation[chromeTabId];
      return { ...state, bindings, pendingNavigation };
    });
  }

  async replaceTabId(removedTabId: number, addedTabId: number): Promise<void> {
    await this.mutate((state) => {
      const bindings = { ...state.bindings };
      if (Object.values(bindings).some((item) => item.chromeTabId === addedTabId)) throw new Error(`Replacement target tab ${addedTabId} is already bound`);
      for (const [resourceId, binding] of Object.entries(bindings)) {
        if (binding.chromeTabId === removedTabId) { bindings[resourceId] = { ...binding, chromeTabId: addedTabId }; break; }
      }
      const pendingNavigation = { ...state.pendingNavigation };
      delete pendingNavigation[removedTabId];
      return { ...state, bindings, pendingNavigation };
    });
  }

  async putPending(pending: PendingMaterialization): Promise<void> {
    await this.mutate((state) => ({ ...state, pendingMaterializations: { ...state.pendingMaterializations, [pending.operationId]: pending } }));
  }

  async removePending(operationId: string): Promise<void> {
    await this.mutate((state) => {
      const pendingMaterializations = { ...state.pendingMaterializations };
      delete pendingMaterializations[operationId];
      return { ...state, pendingMaterializations };
    });
  }

  async putCandidate(candidate: NewTabCandidate): Promise<void> {
    await this.mutate((state) => ({ ...state, newTabCandidates: { ...state.newTabCandidates, [String(candidate.chromeTabId)]: candidate } }));
  }

  async putNavigationTarget(claim: NavigationTargetClaim): Promise<void> {
    await this.mutate((state) => ({ ...state, navigationTargetClaims: { ...state.navigationTargetClaims, [String(claim.chromeTabId)]: claim } }));
  }

  async markFirstCommit(chromeTabId: number): Promise<void> {
    await this.mutate((state) => ({ ...state, firstTopLevelCommitted: { ...state.firstTopLevelCommitted, [String(chromeTabId)]: true } }));
  }

  async cleanupCandidate(chromeTabId: number): Promise<void> {
    await this.mutate((state) => {
      const key = String(chromeTabId);
      const newTabCandidates = { ...state.newTabCandidates };
      const navigationTargetClaims = { ...state.navigationTargetClaims };
      const firstTopLevelCommitted = { ...state.firstTopLevelCommitted };
      const pendingNavigation = { ...state.pendingNavigation };
      delete newTabCandidates[key]; delete navigationTargetClaims[key]; delete firstTopLevelCommitted[key];
      // Classification may finish before the bound Resource starts its replay.
      if (!Object.values(state.bindings).some((item) => item.chromeTabId === chromeTabId)) {
        delete pendingNavigation[key];
      }
      return { ...state, newTabCandidates, navigationTargetClaims, firstTopLevelCommitted, pendingNavigation };
    });
  }

  async routeNavigation(observation: NavigationObservation) {
    // Decide under the same queue as bind and replay so a delayed read cannot
    // append to an already drained buffer.
    const { chromeTabId } = observation;
    let binding: RuntimeBinding | undefined;
    const snapshot = await this.mutate((state) => {
      binding = Object.values(state.bindings).find((item) => item.chromeTabId === chromeTabId);
      if (binding) return state;
      const key = String(chromeTabId);
      const coordinated = state.newTabCandidates[key] || Object.values(state.pendingMaterializations).some(
        (item) => item.chromeTabId === chromeTabId || item.chromeTabId === undefined,
      );
      if (!coordinated) return state;
      const current = state.pendingNavigation[key] ?? [];
      const next = [...current, observation].sort((a, b) => a.observedAt - b.observedAt).slice(-32);
      return { ...state, pendingNavigation: { ...state.pendingNavigation, [key]: next } };
    });
    if (binding) return { resourceId: binding.resourceId, buffered: !!snapshot.pendingNavigation[chromeTabId] };
  }

  async takeBufferedNavigation(chromeTabId: number, resourceId: string): Promise<readonly NavigationObservation[]> {
    let taken: readonly NavigationObservation[] = [];
    await this.mutate((state) => {
      const key = String(chromeTabId);
      if (state.bindings[resourceId]?.chromeTabId !== chromeTabId) return state;
      if (!state.pendingNavigation[key]) return state;
      taken = state.pendingNavigation[key];
      const pendingNavigation = { ...state.pendingNavigation };
      delete pendingNavigation[key];
      return { ...state, pendingNavigation };
    });
    return taken;
  }

  async pruneAgainstDurable(durable: DurableState): Promise<void> {
    await this.mutate((state) => {
      const bindings = Object.fromEntries(Object.entries(state.bindings).filter(([resourceId]) => durable.resources[resourceId]));
      const pendingMaterializations = Object.fromEntries(Object.entries(state.pendingMaterializations).filter(([, item]) => durable.resources[item.resourceId]));
      const pendingNavigation = { ...state.pendingNavigation };
      for (const binding of Object.values(state.bindings)) {
        if (!bindings[binding.resourceId]) delete pendingNavigation[binding.chromeTabId];
      }
      return { ...state, bindings, pendingMaterializations, pendingNavigation };
    });
  }
}
