import { emptyState, legacyKey as LEGACY_KEY, loadSnapshot } from "./node-id-migration.js";
import { fail } from "../protocol/errors.js";
import { assertDurableState as validateState } from "../domain/invariants.js";
import {
  type DurableState,
  type ParentRef,
  type ResourceId,
  type ResourcePresentation,
} from "../domain/types.js";
import { openBrowserVfsDb, idbRequest, transactionDone, stores, readGraph, writeGraph } from "./indexed-db.js";
import { SerialQueue } from "./serial-queue.js";

function assertDurableState(state: DurableState) {
  try {
    validateState(state);
  } catch {
    fail("integrity.invariant_violation", { invariant: "durable state" });
  }
}
type ResourceRecord = {
  readonly resourceId: string;
  readonly nodeId: string;
  readonly createdAt: number;
  readonly restoreUrl: string;
  readonly updatedAt: number;
};

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

export class DurableStore {
  readonly #queue = new SerialQueue();
  async #readLegacy(): Promise<DurableState> {
    const stored = (await chrome.storage.local.get(LEGACY_KEY))[LEGACY_KEY];
    const state = stored === undefined ? emptyState() : loadSnapshot(stored);
    if (stored === undefined || (stored as { schemaVersion: number }).schemaVersion === 1)
      await chrome.storage.local.set({ [LEGACY_KEY]: state });
    return state;
  }

  async #replaceIdb(state: DurableState): Promise<void> {
    assertDurableState(state);
    const db = await openBrowserVfsDb();
    const tx = db.transaction([...stores], "readwrite");
    // Install handlers before the first clear. A synchronous exception while
    // enqueuing puts does not automatically cancel requests already enqueued.
    const done = transactionDone(tx);
    try {
      writeGraph(tx, state);
    } catch (e) {
      try {
        tx.abort();
      } catch {
        /* already aborting */
      }
      await done.catch(() => {});
      throw e instanceof DOMException && e.name === "QuotaExceededError"
        ? e
        : new DOMException("Durable write aborted", "AbortError");
    }
    await done;
  }

  async read(): Promise<DurableState> {
    if (!hasIndexedDb()) return this.#readLegacy();
    const db = await openBrowserVfsDb();
    return (await readGraph(db.transaction([...stores], "readonly"))).state;
  }

  mutate(mutator: (state: DurableState) => DurableState): Promise<DurableState> {
    return this.#queue.run(async () => {
      const current = await this.read();
      const next = mutator(current);
      if (next === current) return current;
      assertDurableState(next);
      if (!hasIndexedDb()) {
        await chrome.storage.local.set({ [LEGACY_KEY]: next });
      } else {
        await this.#replaceIdb(next);
      }
      return next;
    });
  }

  setAdmissionParent(parent: ParentRef): Promise<DurableState> {
    return this.#queue.run(async () => {
      const state = await this.read();
      if (parent.kind === "node" && !state.nodes[parent.nodeId])
        throw new Error(`Cannot select missing admission parent ${parent.nodeId}`);
      if (!hasIndexedDb()) {
        const next = { ...state, selectedAdmissionParent: parent };
        assertDurableState(next);
        await chrome.storage.local.set({ [LEGACY_KEY]: next });
        return next;
      }
      const db = await openBrowserVfsDb();
      const tx = db.transaction(["nodes", "settings"], "readwrite");
      if (parent.kind === "node") {
        const existing = await idbRequest(tx.objectStore("nodes").get(parent.nodeId));
        if (!existing) {
          tx.abort();
          throw new Error(`Cannot select missing admission parent ${parent.nodeId}`);
        }
      }
      tx.objectStore("settings").put({ key: "selectedAdmissionParent", value: parent });
      await transactionDone(tx);
      return { ...state, selectedAdmissionParent: parent };
    });
  }

  updateRecovery(resourceId: ResourceId, restoreUrl: string, observedAt: number): Promise<boolean> {
    return this.#queue.run(async () => {
      if (!hasIndexedDb()) {
        const state = await this.#readLegacy();
        const current = state.recovery[resourceId];
        if (!current || observedAt < current.updatedAt || current.restoreUrl === restoreUrl) return false;
        const next = {
          ...state,
          recovery: { ...state.recovery, [resourceId]: { ...current, restoreUrl, updatedAt: observedAt } },
        };
        assertDurableState(next);
        await chrome.storage.local.set({ [LEGACY_KEY]: next });
        return true;
      }
      const db = await openBrowserVfsDb();
      const tx = db.transaction("resources", "readwrite");
      const store = tx.objectStore("resources");
      const current = (await idbRequest(store.get(resourceId))) as ResourceRecord | undefined;
      if (!current || observedAt < current.updatedAt || current.restoreUrl === restoreUrl) {
        await transactionDone(tx);
        return false;
      }
      store.put({ ...current, restoreUrl, updatedAt: observedAt });
      await transactionDone(tx);
      return true;
    });
  }

  upsertPresentation(item: ResourcePresentation): Promise<boolean> {
    return this.#queue.run(async () => {
      if (!hasIndexedDb()) {
        const state = await this.#readLegacy();
        if (!state.resources[item.resourceId]) return false;
        const current = state.presentation[item.resourceId];
        if (current && item.observedAt < current.observedAt) return false;
        const next = { ...state, presentation: { ...state.presentation, [item.resourceId]: item } };
        assertDurableState(next);
        await chrome.storage.local.set({ [LEGACY_KEY]: next });
        return true;
      }
      const db = await openBrowserVfsDb();
      const tx = db.transaction(["resources", "presentation"], "readwrite");
      const resource = await idbRequest(tx.objectStore("resources").get(item.resourceId));
      if (!resource) {
        await transactionDone(tx);
        return false;
      }
      const store = tx.objectStore("presentation");
      const current = (await idbRequest(store.get(item.resourceId))) as ResourcePresentation | undefined;
      if (current && item.observedAt < current.observedAt) {
        await transactionDone(tx);
        return false;
      }
      store.put(item);
      await transactionDone(tx);
      return true;
    });
  }
}
