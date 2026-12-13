import type { AdmissionCoordinator } from "../admission/coordinator.js";
import { snapshot } from "../application/read.js";
import type { DurableStore } from "../storage/durable-store.js";
import type { SessionStore } from "../storage/session-store.js";
import { plan, type Teardown } from "../workflow/plan.js";
import { commit, Effects } from "../workflow/commit.js";
import { closeTab, observed, requireBinding } from "../runtime/operations.js";
import { fail } from "../protocol/errors.js";

export class LifecycleService {
  constructor(
    private durable: DurableStore,
    private session: SessionStore,
    private admission?: AdmissionCoordinator,
  ) {}
  async execute(step: Teardown, effects: Effects) {
    const release = this.admission?.reserve(step.doomed);
    try {
      const initial = await this.session.read();
      const pinned = new Map(step.resources.map((id) => [id, initial.bindings[id]?.chromeTabId]));
      for (const resourceId of step.resources) {
        step.verify(await snapshot(this.durable));
        const tabId = pinned.get(resourceId);
        await requireBinding(this.session, resourceId, tabId);
        if (tabId !== undefined) await closeTab(this.session, resourceId, tabId, effects);
      }
      for (const resourceId of step.resources) {
        if ((await observed(this.session, resourceId)) !== undefined)
          fail("conflict.runtime_changed", { resourceId });
      }
      // The only writer capable of opening a dormant resource shares the user queue.
      // Revalidate all durable membership and associations again inside the writer.
      return await commit(this.durable, step.commit, effects);
    } finally {
      release?.();
    }
  }
  // Legacy direct service entry used by the Stage 4/7 tests.
  async removeResource(resourceId: string) {
    const s = await snapshot(this.durable),
      r = s.resources[resourceId];
    if (!r) throw Error("Missing resource " + resourceId);
    const step = plan(s, {
      intent: "detachResource",
      args: { target: { kind: "identity", target: { kind: "node", nodeId: r.nodeId } } },
    });
    if (step.kind === "teardown") await this.execute(step, new Effects());
  }
}
