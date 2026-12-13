import type { SessionStore } from "../storage/session-store.js";
import { fail, fault, validError as isFault, type VfsError } from "../protocol/errors.js";
import type { Effects } from "../workflow/commit.js";
export class RuntimeFailure extends Error {
  constructor(
    readonly issue: VfsError,
    source?: unknown,
  ) {
    super(source instanceof Error ? source.message : issue.type);
  }
}
export async function bounded<T>(operation: string, promise: Promise<T>, ms = 5000) {
  let timer: number | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new RuntimeFailure(fault("runtime.timeout", { operation }))), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export async function observed(session: SessionStore, resourceId: string) {
  const state = await session.read();
  const id = state.bindings[resourceId]?.chromeTabId;
  if (
    id === undefined &&
    Object.values(state.pendingMaterializations).some((p) => p.resourceId === resourceId && !p.bindingCommitted)
  )
    fail("conflict.runtime_changed", { resourceId });
  return id;
}
export async function requireBinding(session: SessionStore, resourceId: string, id: number | undefined) {
  if ((await observed(session, resourceId)) !== id) fail("conflict.runtime_changed", { resourceId });
}
export async function lookup(chromeTabId: number) {
  const all = await bounded("tabs.query", chrome.tabs.query({}));
  return all.find((t) => t.id === chromeTabId);
}
export async function closeTab(
  session: SessionStore,
  resourceId: string,
  chromeTabId: number,
  effects: Effects,
) {
  const info = { resourceId, chromeTabId };
  let attempted = false,
    removed = false;
  try {
    const tab = await lookup(chromeTabId);
    await requireBinding(session, resourceId, chromeTabId);
    if (tab?.incognito) fail("conflict.runtime_changed", { resourceId });
    if (tab) {
      attempted = true;
      let rejection: unknown;
      try {
        await bounded("tabs.remove", chrome.tabs.remove(chromeTabId));
      } catch (error) {
        rejection = error;
      }
      const deadline = Date.now() + 5000;
      while (await lookup(chromeTabId)) {
        if (rejection) {
          if (rejection instanceof RuntimeFailure) effects.unknown = true;
          attempted = false;
          throw rejection;
        }
        if (Date.now() >= deadline)
          throw new RuntimeFailure(fault("runtime.timeout", { operation: "verify closure" }));
        await new Promise((resolve) => setTimeout(resolve, 35));
      }
      removed = true;
      effects.changes.push({ type: "runtime.tab_closed", ...info });
    }
    if ((await observed(session, resourceId)) === chromeTabId) await session.unbindByTabId(chromeTabId);
    await requireBinding(session, resourceId, undefined);
    effects.changes.push({ type: "runtime.unbound", ...info });
  } catch (error) {
    if (attempted && !removed) effects.unknown = true;
    if (error instanceof RuntimeFailure || isFault(error)) throw error;
    if (removed) effects.unknown = true;
    throw new RuntimeFailure(fault("runtime.close_failed", { resourceId }), error);
  }
}

export async function activate(
  session: SessionStore,
  resourceId: string,
  chromeTabId: number,
  effects: Effects,
) {
  let focusing = false;
  try {
    await requireBinding(session, resourceId, chromeTabId);
    const tab = await bounded("tabs.update", chrome.tabs.update(chromeTabId, { active: true }));
    if (tab.id !== chromeTabId || !tab.active) throw Error("Activation unconfirmed");
    effects.changes.push({ type: "runtime.activated", resourceId, chromeTabId });
    focusing = true;
    const current = await bounded("tabs.get", chrome.tabs.get(chromeTabId));
    await requireBinding(session, resourceId, chromeTabId);
    const { windowId } = current;
    const w = await bounded("windows.update", chrome.windows.update(windowId, { focused: true }));
    if (w.id !== windowId || !w.focused) throw Error("Focus unconfirmed");
    effects.changes.push({ type: "runtime.window_focused", resourceId, windowId });
    const final = await bounded("tabs.get", chrome.tabs.get(chromeTabId));
    if (!final.active || final.windowId !== windowId) fail("conflict.runtime_changed", { resourceId });
    await requireBinding(session, resourceId, chromeTabId);
    return { resourceId, chromeTabId, windowId };
  } catch (error) {
    if (isFault(error)) throw error;
    effects.unknown = true;
    if (error instanceof RuntimeFailure) throw error;
    throw new RuntimeFailure(
      fault(focusing ? "runtime.focus_failed" : "runtime.activation_failed", { resourceId }),
      error,
    );
  }
}
