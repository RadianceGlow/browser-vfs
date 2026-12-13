import type { AdmissionCoordinator } from "../admission/coordinator.js";
import { createUlid } from "../domain/ulid.js";
import type { RecoveryObservationService } from "../observation/recovery-service.js";
import type { PresentationService } from "../observation/presentation-service.js";
import type { DurableStore } from "../storage/durable-store.js";
import type { SessionStore } from "../storage/session-store.js";
import { createResourceTab } from "../interaction/windows.js";
import { fail, fault } from "../protocol/errors.js";
import { Effects } from "../workflow/commit.js";
import { bounded, RuntimeFailure, requireBinding } from "./operations.js";

export class Materializer {
  constructor(
    private readonly durable: DurableStore,
    private readonly session: SessionStore,
    private readonly coordinator: AdmissionCoordinator,
    private readonly recovery?: RecoveryObservationService,
    private readonly presentation?: PresentationService,
  ) {}
  // A timeout ends the user's attempt before bind starts. A late tab follows
  // the existing unmatched-admission path. Never bind, close or retry it here.
  async #settleLateCreate(operationId: string, creation: Promise<chrome.tabs.Tab | undefined>) {
    const tab = await creation.catch(() => undefined);
    await this.session.mutate((state) => {
      const pending = state.pendingMaterializations[operationId];
      if (!pending || pending.bindingCommitted || pending.bindingUncertain) return state;
      if (pending.chromeTabId !== undefined && pending.chromeTabId !== tab?.id) return state;
      const pendingMaterializations = { ...state.pendingMaterializations };
      delete pendingMaterializations[operationId];
      return { ...state, pendingMaterializations };
    });
    this.coordinator.notifyPendingChanged();
  }

  #observe(operation: string, work: () => Promise<void> | undefined) {
    void bounded(operation, Promise.resolve().then(work)).catch((error) =>
      console.error("[BrowserVFS] post-binding " + operation, error),
    );
  }

  async materialize(resourceId: string, effects = new Effects(), windowId?: number): Promise<number> {
    const s = await this.durable.read(),
      recovery = s.recovery[resourceId];
    if (!s.resources[resourceId] || !recovery) fail("conflict.runtime_changed", { resourceId });
    await requireBinding(this.session, resourceId, undefined);
    const operationId = createUlid();
    const pending = { operationId, resourceId, bindingCommitted: false, creationObserved: false };
    await this.session.putPending(pending);
    try {
      const creation = createResourceTab(this.session, recovery.restoreUrl, windowId);
      let tab: chrome.tabs.Tab | undefined;
      try {
        tab = await bounded("create tab", creation);
      } catch (error) {
        if (error instanceof RuntimeFailure && error.issue.type === "runtime.timeout") {
          effects.unknown = true;
          // Keep exclusion until the original browser promise settles, even if
          // onCreated and onCommitted arrived before the response.
          void this.#settleLateCreate(operationId, creation).catch(console.error);
          throw error;
        }
        await this.session.removePending(operationId);
        throw new RuntimeFailure(fault("runtime.create_failed", { resourceId }), error);
      }
      if (tab?.id === undefined || tab.incognito) {
        effects.unknown = true;
        await this.session.removePending(operationId);
        fail("runtime.create_failed", { resourceId });
      }
      const chromeTabId = tab.id;
      effects.changes.push({ type: "runtime.tab_created", resourceId, chromeTabId });
      try {
        await this.session.putPending({ ...pending, chromeTabId, bindingUncertain: true });
        await this.session.bind({ resourceId, chromeTabId });
      } catch (error) {
        const known = await this.session.read().catch(() => undefined);
        if (!known) {
          effects.unknown = true;
          throw new RuntimeFailure(fault("runtime.binding_failed", { resourceId }), error);
        }
        if (known.bindings[resourceId]?.chromeTabId !== chromeTabId) {
          // Preserve the real tab. Removing pending releases any buffered external candidate.
          await this.session.removePending(operationId);
          throw new RuntimeFailure(fault("runtime.binding_failed", { resourceId }), error);
        }
      }
      effects.changes.push({ type: "runtime.bound", resourceId, chromeTabId });
      await this.session.mutate((state) => {
        const current = state.pendingMaterializations[operationId];
        if (!current) return state;
        const pendingMaterializations = { ...state.pendingMaterializations };
        if (current.creationObserved) delete pendingMaterializations[operationId];
        else
          pendingMaterializations[operationId] = {
            ...current,
            bindingCommitted: true,
            bindingUncertain: false,
          };
        return { ...state, pendingMaterializations };
      });
      try {
        const live = await bounded("verify binding", chrome.tabs.get(chromeTabId));
        if (live.id !== chromeTabId || live.incognito) fail("conflict.runtime_changed", { resourceId });
      } catch (error) {
        effects.unknown = true;
        if (error instanceof RuntimeFailure) throw error;
        fail("runtime.binding_failed", { resourceId });
      }
      await requireBinding(this.session, resourceId, chromeTabId);
      // T1 is complete. Observations never own the user queue or its effects.
      this.#observe("recovery replay", () => this.recovery?.replayForBinding(resourceId, chromeTabId));
      this.#observe("presentation refresh", () => this.presentation?.refreshTab(chromeTabId, resourceId));
      return chromeTabId;
    } finally {
      this.coordinator.notifyPendingChanged();
    }
  }
}
