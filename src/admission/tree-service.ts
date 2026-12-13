import { createNodeId, createUlid } from "../domain/ulid.js";
import type { AdmissionResult, DurableState, ParentRef } from "../domain/types.js";
import { appendNode } from "../vfs/tree-core.js";
import { initialRestoreUrl } from "../runtime/url-policy.js";
import { DurableStore } from "../storage/durable-store.js";

export class TreeService {
  constructor(private readonly durable: DurableStore) {}

  async admit(parent: ParentRef, tab: chrome.tabs.Tab): Promise<AdmissionResult> {
    const nodeId = createNodeId();
    const resourceId = createUlid();
    const now = Date.now();
    await this.durable.mutate((state) => {
      const actualParent = this.validateOrFallbackParent(state, parent);
      const core = appendNode(
        { nodes: state.nodes, addressBindings: state.addressBindings },
        { id: nodeId, createdAt: now },
        actualParent,
      );
      return {
        ...state,
        nodes: core.nodes,
        addressBindings: core.addressBindings,
        resources: { ...state.resources, [resourceId]: { resourceId, nodeId, createdAt: now } },
        recovery: { ...state.recovery, [resourceId]: { resourceId, restoreUrl: initialRestoreUrl(tab), updatedAt: now } },
      };
    });
    return { nodeId, resourceId };
  }

  private validateOrFallbackParent(state: DurableState, parent: ParentRef): ParentRef {
    if (parent.kind === "root") return parent;
    return state.nodes[parent.nodeId] ? parent : { kind: "root" };
  }
}
