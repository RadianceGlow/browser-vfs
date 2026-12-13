import { removeName as removeNameBinding, setName as setNameBinding } from "../addressing/name-bindings.js";
import { resolveMany, resolveOne, type AddressLocation } from "../addressing/resolver.js";
import { createNodeId } from "../domain/ulid.js";
import type { NodeId, ParentRef, VfsNode } from "../domain/types.js";
import { DurableStore } from "../storage/durable-store.js";
import { appendNode, childrenOf, insertIntoSiblingSlot, moveNode, type SiblingSlot } from "./tree-core.js";

export type CoreMutationRequest =
  | { readonly type: "<V1>"; readonly parent: ParentRef }
  | { readonly type: "<V5>"; readonly nodeId: NodeId; readonly targetParent: ParentRef }
  | { readonly type: "<V6>"; readonly nodeId: NodeId; readonly slot: SiblingSlot }
  | { readonly type: "<A1>"; readonly nodeId: NodeId; readonly name: string }
  | { readonly type: "<A2>"; readonly nodeId: NodeId; readonly name: string }
  | { readonly type: "<A3>"; readonly nodeId: NodeId };

export type CoreQueryRequest =
  | { readonly type: "<Q2>"; readonly parent: ParentRef }
  | { readonly type: "<Q3>"; readonly expression: string; readonly cwd?: AddressLocation }
  | { readonly type: "<Q4>"; readonly expression: string; readonly cwd?: AddressLocation };

/**
 * Durable Stage 1-3 facade.
 *
 * Canonical protocol identity is carried only by the opaque placeholder in
 * request.type. Helper function names imported by this module are implementation
 * details and do not allocate CLI vocabulary.
 *
 * Resource/runtime-aware destructive workflows intentionally remain in
 * LifecycleService so a Core Tree mutation cannot bypass Stage 7 barriers.
 */
export class VfsCoreService {
  constructor(private readonly durable: DurableStore) {}

  async execute(request: Extract<CoreMutationRequest, { readonly type: "<V1>" }>): Promise<NodeId>;
  async execute(request: Exclude<CoreMutationRequest, { readonly type: "<V1>" }>): Promise<void>;
  async execute(request: CoreMutationRequest): Promise<NodeId | void> {
    switch (request.type) {
      case "<V1>": {
        const nodeId = createNodeId();
        const createdAt = Date.now();
        await this.durable.mutate((state) => {
          const core = appendNode(
            { nodes: state.nodes, addressBindings: state.addressBindings },
            { id: nodeId, createdAt },
            request.parent,
          );
          return { ...state, nodes: core.nodes, addressBindings: core.addressBindings };
        });
        return nodeId;
      }
      case "<V5>": {
        await this.durable.mutate((state) => {
          const core = moveNode(
            { nodes: state.nodes, addressBindings: state.addressBindings },
            request.nodeId,
            request.targetParent,
          );
          return { ...state, nodes: core.nodes, addressBindings: core.addressBindings };
        });
        return;
      }
      case "<V6>": {
        await this.durable.mutate((state) => {
          const core = insertIntoSiblingSlot(
            { nodes: state.nodes, addressBindings: state.addressBindings },
            request.nodeId,
            request.slot,
          );
          return { ...state, nodes: core.nodes, addressBindings: core.addressBindings };
        });
        return;
      }
      case "<A1>": {
        await this.durable.mutate((state) => {
          const core = setNameBinding(
            { nodes: state.nodes, addressBindings: state.addressBindings },
            request.nodeId,
            request.name,
          );
          return { ...state, nodes: core.nodes, addressBindings: core.addressBindings };
        });
        return;
      }
      case "<A2>": {
        await this.durable.mutate((state) => {
          if (!state.addressBindings[request.nodeId]) {
            throw new Error(`ENOENT: NameBinding for ${request.nodeId} does not exist`);
          }
          const core = setNameBinding(
            { nodes: state.nodes, addressBindings: state.addressBindings },
            request.nodeId,
            request.name,
          );
          return { ...state, nodes: core.nodes, addressBindings: core.addressBindings };
        });
        return;
      }
      case "<A3>": {
        await this.durable.mutate((state) => {
          const core = removeNameBinding(
            { nodes: state.nodes, addressBindings: state.addressBindings },
            request.nodeId,
          );
          return { ...state, nodes: core.nodes, addressBindings: core.addressBindings };
        });
        return;
      }
    }
  }

  async query(request: Extract<CoreQueryRequest, { readonly type: "<Q2>" }>): Promise<readonly VfsNode[]>;
  async query(request: Extract<CoreQueryRequest, { readonly type: "<Q3>" }>): Promise<readonly AddressLocation[]>;
  async query(request: Extract<CoreQueryRequest, { readonly type: "<Q4>" }>): Promise<AddressLocation>;
  async query(request: CoreQueryRequest): Promise<readonly VfsNode[] | readonly AddressLocation[] | AddressLocation> {
    const state = await this.durable.read();
    const core = { nodes: state.nodes, addressBindings: state.addressBindings };
    switch (request.type) {
      case "<Q2>": return childrenOf(core, request.parent);
      case "<Q3>": return resolveMany(core, request.expression, request.cwd);
      case "<Q4>": return resolveOne(core, request.expression, request.cwd);
    }
  }
}
