import { defaultIdLength, idLengthKey } from "../domain/settings.js";
import type {
  DurableState,
  NameBinding,
  NetworkResource,
  ResourcePresentation,
  VfsNode,
} from "../domain/types.js";
import { nodeIdEncoding } from "../domain/ulid.js";
import { fail, fault, validError } from "../protocol/errors.js";
import { emptyState, legacyKey, loadSnapshot } from "./node-id-migration.js";

export const DB_NAME = "browser-vfs";
export const DB_VERSION = 3;
export const stores = ["nodes", "nameBindings", "resources", "presentation", "settings"] as const;
const parentKey = "selectedAdmissionParent",
  encodingKey = "nodeIdEncoding";
type NodeRow = Omit<VfsNode, "parent"> & { parentId: string | null };
type ResourceRow = NetworkResource & { restoreUrl: string; updatedAt: number };
let cached: Promise<IDBDatabase> | null = null;

function createSchema(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains("nodes")) {
    const store = db.createObjectStore("nodes", { keyPath: "id" });
    store.createIndex("parentId", "parentId", { unique: false });
  }
  if (!db.objectStoreNames.contains("nameBindings"))
    db.createObjectStore("nameBindings", { keyPath: "nodeId" });
  if (!db.objectStoreNames.contains("resources")) {
    const store = db.createObjectStore("resources", { keyPath: "resourceId" });
    store.createIndex("nodeId", "nodeId", { unique: true });
  }
  if (!db.objectStoreNames.contains("presentation"))
    db.createObjectStore("presentation", { keyPath: "resourceId" });
  if (!db.objectStoreNames.contains("settings")) db.createObjectStore("settings", { keyPath: "key" });
}

export async function readGraph(tx: IDBTransaction, version = DB_VERSION, local?: unknown) {
  // Enqueue every read now. During versionchange we may only await IDB
  // requests in this transaction, never Chrome storage or browser APIs.
  const [nodeRows, nameRows, resourceRows, items, settings] = (await Promise.all(
    stores.map((name) => idbRequest(tx.objectStore(name).getAll())),
  )) as [NodeRow[], NameBinding[], ResourceRow[], ResourcePresentation[], { key: string; value: unknown }[]];
  const values = new Map(settings.map((s) => [s.key, s.value]));
  if (
    version < 3 &&
    !settings.length &&
    !nodeRows.length &&
    !nameRows.length &&
    !resourceRows.length &&
    !items.length
  ) {
    return { state: local === undefined ? emptyState() : loadSnapshot(local), imported: local !== undefined };
  }
  if (
    !values.has(parentKey) ||
    (version === 3 ? values.get(encodingKey) !== nodeIdEncoding : values.has(encodingKey))
  ) {
    fail("integrity.invariant_violation", { invariant: "database encoding marker" });
  }
  const snapshot = {
    schemaVersion: version < 3 ? 1 : 2,
    nodes: Object.fromEntries(
      nodeRows.map(({ parentId, ...node }) => [
        node.id,
        { ...node, parent: parentId === null ? { kind: "root" } : { kind: "node", nodeId: parentId } },
      ]),
    ),
    addressBindings: Object.fromEntries(nameRows.map((n) => [n.nodeId, n])),
    resources: Object.fromEntries(resourceRows.map(({ restoreUrl, updatedAt, ...r }) => [r.resourceId, r])),
    recovery: Object.fromEntries(
      resourceRows.map(({ resourceId, restoreUrl, updatedAt }) => [
        resourceId,
        { resourceId, restoreUrl, updatedAt },
      ]),
    ),
    presentation: Object.fromEntries(
      items.map((item) => {
        if (version === 1 && "favIconUrl" in item) {
          const { favIconUrl, ...rest } = item;
          return [item.resourceId, { ...rest, iconUrl: rest.iconUrl ?? favIconUrl }];
        }
        return [item.resourceId, item];
      }),
    ),
    selectedAdmissionParent: values.get(parentKey),
    displayIdLength: values.has(idLengthKey) ? values.get(idLengthKey) : defaultIdLength,
  };
  for (const [rows, map] of [
    [nodeRows, snapshot.nodes],
    [nameRows, snapshot.addressBindings],
    [resourceRows, snapshot.resources],
    [items, snapshot.presentation],
  ] as const) {
    if (rows.length !== Object.keys(map).length)
      fail("integrity.invariant_violation", { invariant: "database row cardinality" });
  }
  return { state: loadSnapshot(snapshot), imported: false };
}

export function writeGraph(tx: IDBTransaction, state: DurableState) {
  for (const name of stores) if (name !== "settings") tx.objectStore(name).clear();
  const nodes = tx.objectStore("nodes");
  for (const { parent, ...node } of Object.values(state.nodes))
    nodes.put({ ...node, parentId: parent.kind === "root" ? null : parent.nodeId } satisfies NodeRow);
  const names = tx.objectStore("nameBindings");
  for (const binding of Object.values(state.addressBindings)) names.put(binding);
  const resources = tx.objectStore("resources");
  for (const resource of Object.values(state.resources)) {
    const recovery = state.recovery[resource.resourceId]!;
    resources.put({
      ...resource,
      restoreUrl: recovery.restoreUrl,
      updatedAt: recovery.updatedAt,
    } satisfies ResourceRow);
  }
  const presentation = tx.objectStore("presentation");
  for (const item of Object.values(state.presentation)) presentation.put(item);
  const settings = tx.objectStore("settings");
  settings.put({ key: parentKey, value: state.selectedAdmissionParent });
  settings.put({ key: idLengthKey, value: state.displayIdLength });
  settings.put({ key: encodingKey, value: nodeIdEncoding });
}

async function connect(): Promise<IDBDatabase> {
  const local = (await chrome.storage.local.get(legacyKey))[legacyKey];
  let imported = false;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let blocked = false;
    let failure: unknown;
    request.onblocked = () => {
      // An open request cannot be cancelled. Fence a late upgrade after the
      // caller has already received the failure.
      blocked = true;
      reject(fault("persistence.read_failed", { operation: "database upgrade blocked" }));
    };
    request.onupgradeneeded = (event) => {
      const tx = request.transaction!;
      if (blocked) {
        tx.abort();
        return;
      }
      const upgrade = async () => {
        const database = request.result;
        if (event.oldVersion === 2 && stores.some((name) => !database.objectStoreNames.contains(name)))
          fail("integrity.invariant_violation", { invariant: "missing v2 object store" });
        if (event.oldVersion === 1 && database.objectStoreNames.contains("previewCache"))
          database.deleteObjectStore("previewCache");
        createSchema(database);
        const graph = await readGraph(tx, event.oldVersion, local);
        writeGraph(tx, graph.state);
        imported = graph.imported;
      };
      void upgrade().catch((error) => {
        failure = error;
        try {
          tx.abort();
        } catch {
          /* already aborted */
        }
      });
    };
    request.onerror = () =>
      reject(
        validError(failure) ? failure : fault("persistence.commit_failed", { operation: "database upgrade" }),
      );
    request.onsuccess = () => {
      const handle = request.result;
      if (blocked) {
        handle.close();
        return;
      }
      handle.onversionchange = () => {
        handle.close();
        cached = null;
      };
      resolve(handle);
    };
  });
  // onsuccess follows transaction commit. A failed cleanup must never cause
  // a second import over a committed, versioned database.
  if (imported)
    await chrome.storage.local
      .remove(legacyKey)
      .catch((error) => console.error("[BrowserVFS] legacy cleanup", error));
  return db;
}

export function openBrowserVfsDb(): Promise<IDBDatabase> {
  cached ??= connect().catch((error) => {
    cached = null;
    if (validError(error)) throw error;
    fail("persistence.read_failed", { operation: "open database" });
  });
  return cached;
}

export function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

export function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    // Request errors bubble before rollback completes. Only onabort
    // confirms that the writer did not commit any of its changes.
    tx.onabort = () =>
      reject(
        tx.error?.name === "QuotaExceededError"
          ? tx.error
          : new DOMException("IndexedDB transaction aborted", "AbortError"),
      );
  });
}
