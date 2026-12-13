import type { SessionStore } from "../storage/session-store.js";
import type { AdmissionCoordinator } from "../admission/coordinator.js";
import { SerialQueue } from "../storage/serial-queue.js";

export const workspaceUrl = () => chrome.runtime.getURL("ui/workspace.html");
const eligible = (w: chrome.windows.Window) => w.type === "normal" && !w.incognito && w.id !== undefined;
export async function rememberFocus(session: SessionStore, id: number) {
  if (id < 0) return;
  const list = await chrome.windows.getAll();
  if (!list.some((w) => w.id === id && eligible(w))) return;
  await session.mutate((s) => ({
    ...s,
    normalFocus: [id, ...s.normalFocus.filter((x) => x !== id && list.some((w) => eligible(w) && w.id === x))],
  }));
}
export async function createResourceTab(session: SessionStore, url: string, associated?: number) {
  const { normalFocus } = await session.read();
  const normals = (await chrome.windows.getAll()).filter(eligible).sort((a, b) => a.id! - b.id!);
  // Chromium can report multiple focused windows in one inventory. Prefer ordered focus events.
  const preferred = [associated, ...normalFocus, normals.find((w) => w.focused)?.id].find((id) =>
    normals.some((w) => w.id === id),
  );
  const windowId = preferred ?? normals[0]?.id;
  if (windowId !== undefined) return chrome.tabs.create({ windowId, active: false, url });
  const w = await chrome.windows.create({ type: "normal", url });
  const tab = w.tabs?.length === 1 ? w.tabs[0] : undefined;
  if (!eligible(w) || !tab || tab.windowId !== w.id) return undefined;
  return tab;
}
export class Hosts {
  readonly #queue = new SerialQueue();
  constructor(
    private session: SessionStore,
    private admission: AdmissionCoordinator,
  ) {}
  async restore() {
    const windows = await chrome.windows.getAll({ populate: true });
    await this.session.mutate((s) => {
      const workspaces: Record<string, number> = {};
      for (const w of windows) {
        if (w.type !== "popup" || w.incognito || w.id === undefined) continue;
        for (const t of w.tabs ?? []) {
          if (t.id === undefined || t.incognito) continue;
          if (
            Object.values(s.bindings).some((b) => b.chromeTabId === t.id) ||
            Object.values(s.pendingMaterializations).some((b) => b.chromeTabId === t.id)
          )
            continue;
          const exact = s.workspaces[t.id] === w.id;
          const url = t.url || t.pendingUrl;
          if ((exact && (!url || url === workspaceUrl())) || (!s.initializedHosts && url === workspaceUrl()))
            workspaces[t.id] = w.id;
        }
      }
      const focused = s.normalFocus.length ? undefined : windows.find((w) => eligible(w) && w.focused)?.id;
      return {
        ...s,
        workspaces,
        pendingHost: false,
        initializedHosts: true,
        normalFocus:
          focused === undefined ? s.normalFocus : [focused, ...s.normalFocus.filter((x) => x !== focused)],
      };
    });
  }
  open(fresh: boolean) {
    return this.#queue.run(async () => {
      if (!fresh) {
        const { workspaces } = await this.session.read();
        for (const w of await chrome.windows.getAll({ populate: true })) {
          if (
            w.id !== undefined &&
            w.type === "popup" &&
            !w.incognito &&
            w.tabs?.some((t) => t.id !== undefined && workspaces[t.id] === w.id)
          ) {
            await chrome.windows.update(w.id, { focused: true });
            return w.id;
          }
        }
      }
      await this.session.mutate((s) => ({ ...s, pendingHost: true }));
      try {
        const w = await chrome.windows.create({ type: "popup", url: workspaceUrl(), width: 760, height: 620 });
        const id = w.id,
          t = w.tabs?.[0]?.id;
        if (id === undefined || t === undefined || w.incognito || w.type !== "popup")
          throw Error("Unconfirmed workspace");
        await this.session.mutate((s) => ({
          ...s,
          workspaces: { ...s.workspaces, [t]: id },
          pendingHost: false,
        }));
        return id;
      } catch (error) {
        await this.session.mutate((s) => ({ ...s, pendingHost: false }));
        throw error;
      } finally {
        this.admission.notifyPendingChanged();
      }
    });
  }
}
