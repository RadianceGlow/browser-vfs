// These functions run via CDP only in the isolated migration fixture.
// They model the physical v1 and v2 stores independently of production code.
export async function seedLegacy(graph, version) {
  const name = "browser-vfs";
  const request = (req) =>
    new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  await request(indexedDB.deleteDatabase(name));
  await chrome.storage.local.remove("browserVfsDurableStateV1");
  if (version === "fresh") return;
  if (version === "local") {
    await chrome.storage.local.set({ browserVfsDurableStateV1: graph });
    return;
  }
  const open = indexedDB.open(name, version);
  open.onupgradeneeded = () => {
    const db = open.result;
    const nodes = db.createObjectStore("nodes", { keyPath: "id" });
    nodes.createIndex("parentId", "parentId");
    const names = db.createObjectStore("nameBindings", { keyPath: "nodeId" });
    const resources = db.createObjectStore("resources", { keyPath: "resourceId" });
    resources.createIndex("nodeId", "nodeId");
    const presentation = db.createObjectStore("presentation", { keyPath: "resourceId" });
    const settings = db.createObjectStore("settings", { keyPath: "key" });
    if (version === 1) db.createObjectStore("previewCache");
    for (const { parent, ...n } of Object.values(graph.nodes))
      nodes.add({ ...n, parentId: parent.nodeId ?? null });
    for (const b of Object.values(graph.addressBindings)) names.add(b);
    for (const r of Object.values(graph.resources)) resources.add({ ...r, ...graph.recovery[r.resourceId] });
    for (const item of Object.values(graph.presentation)) {
      if (version === 1) {
        const { iconUrl, ...rest } = item;
        presentation.add({ ...rest, favIconUrl: iconUrl });
      } else presentation.add(item);
    }
    settings.add({ key: "selectedAdmissionParent", value: graph.selectedAdmissionParent });
    settings.add({ key: "display.idLength", value: graph.displayIdLength });
    settings.add({ key: "fixture.unrelated", value: "preserve" });
  };
  (await request(open)).close();
}

export async function inspectStores() {
  const request = (req) =>
    new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  const db = await request(indexedDB.open("browser-vfs"));
  try {
    const names = [...db.objectStoreNames],
      tx = db.transaction(names, "readonly");
    const records = Object.fromEntries(
      await Promise.all(names.map(async (name) => [name, await request(tx.objectStore(name).getAll())])),
    );
    return { version: db.version, records };
  } finally {
    db.close();
  }
}

// Run the ordinary repository in an extension document. The wrapper changes
// only the behavior of a single browser operation on the fault path.
export async function readFixture(fault) {
  const { DurableStore } = await import(chrome.runtime.getURL("storage/durable-store.js"));
  const store = new DurableStore();
  let injected = false,
    held;
  const put = IDBObjectStore.prototype.put;
  if (fault === "blocked") {
    held = await new Promise((resolve, reject) => {
      const req = indexedDB.open("browser-vfs", 2);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    held.onversionchange = () => {
      injected = true;
    };
  }
  if (fault === "abort") {
    IDBObjectStore.prototype.put = function (value, ...rest) {
      const result = put.call(this, value, ...rest);
      if (this.name === "settings" && value.key === "nodeIdEncoding") {
        injected = true;
        this.transaction.abort();
      }
      return result;
    };
  }
  if (fault === "marker") {
    const db = await new Promise((resolve) => {
      const req = indexedDB.open("browser-vfs");
      req.onsuccess = () => resolve(req.result);
    });
    const tx = db.transaction("settings", "readwrite");
    tx.objectStore("settings").put({ key: "nodeIdEncoding", value: "unexpected" });
    await new Promise((resolve) => {
      tx.oncomplete = () => resolve();
    });
    db.close();
    injected = true;
  }
  try {
    const state = await store.read();
    return { state, injected };
  } catch (error) {
    return { error: error.type ?? String(error), injected, details: error.details };
  } finally {
    IDBObjectStore.prototype.put = put;
    held?.close();
  }
}

export async function seedBinding(liveId) {
  const normal = (await chrome.tabs.query({})).filter((t) => !t.incognito && t.url === "about:blank");
  if (normal.length !== 1) throw Error("expected one ordinary Tab");
  const tab = normal[0];
  const operationId = "0000000014" + "F".repeat(16);
  const session = {
    schemaVersion: 1,
    bindings: { [liveId]: { resourceId: liveId, chromeTabId: tab.id } },
    pendingMaterializations: {
      [operationId]: {
        operationId,
        resourceId: liveId,
        chromeTabId: tab.id,
        bindingCommitted: true,
        creationObserved: false,
      },
    },
    newTabCandidates: {},
    navigationTargetClaims: {},
    firstTopLevelCommitted: {},
    pendingNavigation: {},
    workspaces: {},
    pendingHost: false,
    normalFocus: [tab.windowId],
    initializedHosts: true,
  };
  await chrome.storage.session.set({ browserVfsSessionStateV1: session });
  return tab.id;
}
