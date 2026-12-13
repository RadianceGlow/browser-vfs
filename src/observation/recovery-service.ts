import type { NavigationObservation, ResourceId } from "../domain/types.js";
import { promotionRestoreUrl } from "../runtime/url-policy.js";
import { DurableStore } from "../storage/durable-store.js";
import { SessionStore } from "../storage/session-store.js";

export class RecoveryObservationService {
  readonly #chains = new Map<ResourceId, Promise<void>>();

  constructor(
    private readonly durable: DurableStore,
    private readonly session: SessionStore,
  ) {}

  async observe(observation: NavigationObservation): Promise<void> {
    const route = await this.session.routeNavigation(observation);
    if (!route) return;
    const { resourceId, buffered } = route;
    await this.#enqueue(resourceId, async () => {
      // A live navigation can arrive between binding and open verification.
      if (buffered) await this.#drain(resourceId, observation.chromeTabId);
      await this.#apply(resourceId, observation);
    });
  }

  replayForBinding(resourceId: ResourceId, chromeTabId: number): Promise<void> {
    // Reserve the entire batch before asynchronous buffer access. Later
    // navigation must not overtake earlier events with the same timestamp.
    return this.#enqueue(resourceId, () => this.#drain(resourceId, chromeTabId));
  }

  async #drain(resourceId: ResourceId, chromeTabId: number) {
    const observations = await this.session.takeBufferedNavigation(chromeTabId, resourceId);
    for (const observation of observations) {
      if (observation.chromeTabId === chromeTabId) await this.#apply(resourceId, observation);
    }
  }

  #enqueue(resourceId: ResourceId, work: () => Promise<void>): Promise<void> {
    const previous = this.#chains.get(resourceId) ?? Promise.resolve();
    const run = previous.then(work, work);
    this.#chains.set(resourceId, run);
    const clear = () => {
      if (this.#chains.get(resourceId) === run) this.#chains.delete(resourceId);
    };
    void run.then(clear, clear);
    return run;
  }

  async #apply(resourceId: ResourceId, observation: NavigationObservation): Promise<void> {
    if (observation.kind === "error") return;
    const candidate = promotionRestoreUrl(observation.url);
    if (!candidate) return;
    const binding = (await this.session.read()).bindings[resourceId];
    if (binding?.chromeTabId !== observation.chromeTabId) return;
    await this.durable.updateRecovery(resourceId, candidate, observation.observedAt);
  }
}
