import { bounded } from "../runtime/operations.js";
import { DurableStore } from "../storage/durable-store.js";
import { SessionStore } from "../storage/session-store.js";

export class PresentationService {
  readonly #chains = new Map<number, Promise<void>>();

  constructor(
    private readonly durable: DurableStore,
    private readonly session: SessionStore,
  ) {}

  refreshTab(chromeTabId: number, expectedResource?: string): Promise<void> {
    const previous = this.#chains.get(chromeTabId) ?? Promise.resolve();
    const run = previous
      .then(() => this.#refresh(chromeTabId, expectedResource))
      .catch((error) => console.error("[BrowserVFS] presentation observation", error));
    this.#chains.set(chromeTabId, run);
    void run.finally(() => {
      if (this.#chains.get(chromeTabId) === run) this.#chains.delete(chromeTabId);
    });
    return run;
  }

  async #refresh(chromeTabId: number, expectedResource?: string): Promise<void> {
    const state = await bounded("presentation binding", this.session.read(), 1500);
    const binding = Object.values(state.bindings).find((item) => item.chromeTabId === chromeTabId);
    if (!binding || (expectedResource !== undefined && binding.resourceId !== expectedResource)) return;
    const observedAt = Date.now();
    const tab = await bounded("presentation tab", chrome.tabs.get(chromeTabId), 1500);
    if (tab.incognito || tab.id !== chromeTabId) return;
    const latest = await bounded("presentation recheck", this.session.read(), 1500);
    if (latest.bindings[binding.resourceId]?.chromeTabId !== chromeTabId) return;
    await this.durable.upsertPresentation({
      resourceId: binding.resourceId,
      ...(tab.title === undefined ? {} : { title: tab.title }),
      ...(tab.favIconUrl === undefined ? {} : { iconUrl: tab.favIconUrl }),
      observedAt,
    });
  }
}
