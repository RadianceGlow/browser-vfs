import { assertCanonicalNodeId } from "../domain/ulid.js";
import { ROOT, type NameBinding, type NodeId, type ParentRef, type VfsNode } from "../domain/types.js";

export interface TreeCoreState {
  readonly nodes: Readonly<Record<NodeId, VfsNode>>;
  readonly addressBindings: Readonly<Record<NodeId, NameBinding>>;
}

export interface MutableTreeCoreState {
  readonly nodes: Record<NodeId, VfsNode>;
  readonly addressBindings: Record<NodeId, NameBinding>;
}

export interface SiblingSlot {
  readonly left: NodeId | null;
  readonly right: NodeId | null;
}

export class VfsCoreError extends Error {
  constructor(
    readonly code: "EEXIST" | "ENOENT" | "ENOTEMPTY" | "EINVAL",
    message: string,
  ) {
    super(message);
    this.name = "VfsCoreError";
  }
}

export function sameParent(a: ParentRef, b: ParentRef): boolean {
  return a.kind === "root"
    ? b.kind === "root"
    : b.kind === "node" && a.nodeId === b.nodeId;
}

export function parentRefKey(parent: ParentRef): string {
  return parent.kind === "root" ? "/" : `@${parent.nodeId}`;
}

function requireNode(state: TreeCoreState, nodeId: NodeId): VfsNode {
  const node = state.nodes[nodeId];
  if (!node) throw new VfsCoreError("ENOENT", `Missing node ${nodeId}`);
  return node;
}

function requireParent(state: TreeCoreState, parent: ParentRef): void {
  if (parent.kind === "node" && !state.nodes[parent.nodeId]) {
    throw new VfsCoreError("ENOENT", `Missing parent ${parent.nodeId}`);
  }
}

export function childrenOf(state: TreeCoreState, parent: ParentRef): VfsNode[] {
  return Object.values(state.nodes)
    .filter((node) => sameParent(node.parent, parent))
    .sort((a, b) => a.orderKey - b.orderKey || a.id.localeCompare(b.id));
}

export function descendantsOf(state: TreeCoreState, nodeId: NodeId): NodeId[] {
  requireNode(state, nodeId);
  const result: NodeId[] = [];
  const stack = [...childrenOf(state, { kind: "node", nodeId })].reverse();
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node) break;
    result.push(node.id);
    const children = childrenOf(state, { kind: "node", nodeId: node.id });
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]!);
  }
  return result;
}

export function isDescendantOf(state: TreeCoreState, candidateId: NodeId, ancestorId: NodeId): boolean {
  requireNode(state, candidateId);
  requireNode(state, ancestorId);
  let current = state.nodes[candidateId]!;
  const visited = new Set<NodeId>();
  while (current.parent.kind === "node") {
    if (current.parent.nodeId === ancestorId) return true;
    if (visited.has(current.id)) return false;
    visited.add(current.id);
    const parent = state.nodes[current.parent.nodeId];
    if (!parent) return false;
    current = parent;
  }
  return false;
}

export function nextAppendOrderKey(state: TreeCoreState, parent: ParentRef): number {
  const siblings = childrenOf(state, parent);
  if (siblings.length === 0) return 0;
  const max = Math.max(...siblings.map((node) => node.orderKey));
  return Number.isFinite(max) ? max + 1 : siblings.length;
}

export function appendNode(
  state: TreeCoreState,
  node: Pick<VfsNode, "id" | "createdAt">,
  parent: ParentRef,
): MutableTreeCoreState {
  assertCanonicalNodeId(node.id);
  if (state.nodes[node.id]) throw new VfsCoreError("EEXIST", `Node ${node.id} already exists`);
  requireParent(state, parent);
  const created: VfsNode = {
    id: node.id,
    createdAt: node.createdAt,
    parent,
    orderKey: nextAppendOrderKey(state, parent),
  };
  const result = cloneTreeCoreState(state);
  result.nodes[node.id] = created;
  assertTreeCoreState(result);
  return result;
}

/**
 * Execute <V5>: update the target parent and place the Node last in that
 * parent's current sibling sequence. `moveNode` is only an implementation
 * helper name; CLI vocabulary is assigned independently.
 */
export function moveNode(state: TreeCoreState, nodeId: NodeId, targetParent: ParentRef): MutableTreeCoreState {
  const node = requireNode(state, nodeId);
  requireParent(state, targetParent);
  if (targetParent.kind === "node") {
    if (targetParent.nodeId === nodeId) throw new VfsCoreError("EINVAL", "A node cannot be its own parent");
    if (isDescendantOf(state, targetParent.nodeId, nodeId)) {
      throw new VfsCoreError("EINVAL", `Cannot move ${nodeId} under its descendant ${targetParent.nodeId}`);
    }
  }
  const result = cloneTreeCoreState(state);
  result.nodes[nodeId] = {
    ...node,
    parent: targetParent,
    orderKey: nextAppendOrderKey(state, targetParent),
  };
  assertTreeCoreState(result);
  return result;
}

export function setSiblingOrderKey(state: TreeCoreState, nodeId: NodeId, orderKey: number): MutableTreeCoreState {
  if (!Number.isFinite(orderKey)) throw new VfsCoreError("EINVAL", "orderKey must be finite");
  const node = requireNode(state, nodeId);
  const result = cloneTreeCoreState(state);
  result.nodes[nodeId] = { ...node, orderKey };
  assertTreeCoreState(result);
  return result;
}

/**
 * Execute <V6>: remove the target from its current sibling sequence and insert
 * it into an exact gap of the remaining sequence. The gap is identified by
 * its immediate left/right sibling anchors. This helper name is non-normative.
 */
export function insertIntoSiblingSlot(
  state: TreeCoreState,
  nodeId: NodeId,
  slot: SiblingSlot,
): MutableTreeCoreState {
  const target = requireNode(state, nodeId);
  if (slot.left === nodeId || slot.right === nodeId) {
    throw new VfsCoreError("EINVAL", "The target node cannot anchor its own sibling slot");
  }

  const siblings = childrenOf(state, target.parent);
  const currentIndex = siblings.findIndex((node) => node.id === nodeId);
  if (currentIndex < 0) throw new VfsCoreError("EINVAL", `Node ${nodeId} missing from sibling sequence`);

  const remaining = siblings.filter((node) => node.id !== nodeId);
  const ids = remaining.map((node) => node.id);

  const leftIndex = slot.left === null ? -1 : ids.indexOf(slot.left);
  const rightIndex = slot.right === null ? ids.length : ids.indexOf(slot.right);

  if (slot.left !== null && leftIndex < 0) {
    const anchor = state.nodes[slot.left];
    if (!anchor) throw new VfsCoreError("ENOENT", `Missing left slot anchor ${slot.left}`);
    if (!sameParent(anchor.parent, target.parent)) {
      throw new VfsCoreError("EINVAL", "Left slot anchor must share the target parent");
    }
    throw new VfsCoreError("EINVAL", "Left slot anchor is not in the remaining sibling sequence");
  }
  if (slot.right !== null && rightIndex < 0) {
    const anchor = state.nodes[slot.right];
    if (!anchor) throw new VfsCoreError("ENOENT", `Missing right slot anchor ${slot.right}`);
    if (!sameParent(anchor.parent, target.parent)) {
      throw new VfsCoreError("EINVAL", "Right slot anchor must share the target parent");
    }
    throw new VfsCoreError("EINVAL", "Right slot anchor is not in the remaining sibling sequence");
  }

  if (slot.left === null && slot.right === null) {
    if (remaining.length !== 0) {
      throw new VfsCoreError("EINVAL", "An empty sibling slot is valid only for a singleton sequence");
    }
  } else if (rightIndex !== leftIndex + 1) {
    throw new VfsCoreError("EINVAL", "Sibling slot anchors must identify one adjacent gap");
  }

  const insertionIndex = rightIndex;
  const finalSequence = [
    ...remaining.slice(0, insertionIndex),
    target,
    ...remaining.slice(insertionIndex),
  ];

  const alreadySatisfied = finalSequence.every((node, index) => siblings[index]?.id === node.id);
  if (alreadySatisfied) return cloneTreeCoreState(state);

  const result = cloneTreeCoreState(state);
  finalSequence.forEach((node, index) => {
    result.nodes[node.id] = { ...node, orderKey: index };
  });
  assertTreeCoreState(result);
  return result;
}

export function removeLeafNode(state: TreeCoreState, nodeId: NodeId): MutableTreeCoreState {
  requireNode(state, nodeId);
  if (childrenOf(state, { kind: "node", nodeId }).length > 0) {
    throw new VfsCoreError("ENOTEMPTY", `Node ${nodeId} has children`);
  }
  const result = cloneTreeCoreState(state);
  delete result.nodes[nodeId];
  delete result.addressBindings[nodeId];
  assertTreeCoreState(result);
  return result;
}

export function removeSubtree(state: TreeCoreState, nodeId: NodeId): MutableTreeCoreState {
  requireNode(state, nodeId);
  const doomed = new Set<NodeId>([nodeId, ...descendantsOf(state, nodeId)]);
  const result = cloneTreeCoreState(state);
  for (const id of doomed) {
    delete result.nodes[id];
    delete result.addressBindings[id];
  }
  assertTreeCoreState(result);
  return result;
}

export function spliceNode(state: TreeCoreState, nodeId: NodeId): MutableTreeCoreState {
  const target = requireNode(state, nodeId);
  const siblings = childrenOf(state, target.parent);
  const targetIndex = siblings.findIndex((node) => node.id === nodeId);
  if (targetIndex < 0) throw new VfsCoreError("EINVAL", `Node ${nodeId} missing from sibling sequence`);
  const children = childrenOf(state, { kind: "node", nodeId });
  const replacement = [
    ...siblings.slice(0, targetIndex),
    ...children,
    ...siblings.slice(targetIndex + 1),
  ];

  const result = cloneTreeCoreState(state);
  delete result.nodes[nodeId];
  delete result.addressBindings[nodeId];
  replacement.forEach((node, index) => {
    const promoted = children.some((child) => child.id === node.id);
    result.nodes[node.id] = {
      ...node,
      parent: promoted ? target.parent : node.parent,
      orderKey: index,
    };
  });
  assertTreeCoreState(result);
  return result;
}

export function cloneTreeCoreState(state: TreeCoreState): MutableTreeCoreState {
  return {
    nodes: { ...state.nodes },
    addressBindings: { ...state.addressBindings },
  };
}

export function assertTreeCoreState(state: TreeCoreState, validateId = assertCanonicalNodeId): void {
  for (const [key, node] of Object.entries(state.nodes)) {
    if (key !== node.id) throw new Error(`Node map key ${key} does not match NodeId ${node.id}`);
    validateId(node.id);
    if (node.parent.kind !== "root" && node.parent.kind !== "node") throw new Error("Invalid parent kind");
    if (node.parent.kind === "node") validateId(node.parent.nodeId);
    if (!Number.isFinite(node.createdAt)) throw new Error("Invalid creation timestamp");
    if (!Number.isFinite(node.orderKey)) throw new Error(`Non-finite orderKey for node ${node.id}`);
    if (node.parent.kind === "node") {
      if (node.parent.nodeId === node.id) throw new Error(`Node ${node.id} cannot parent itself`);
      if (!state.nodes[node.parent.nodeId]) throw new Error(`Dangling parent for node ${node.id}`);
    }
  }

  for (const node of Object.values(state.nodes)) {
    const seen = new Set<NodeId>([node.id]);
    let current = node;
    while (current.parent.kind === "node") {
      if (seen.has(current.parent.nodeId)) throw new Error(`Tree cycle detected at node ${current.parent.nodeId}`);
      seen.add(current.parent.nodeId);
      const parent = state.nodes[current.parent.nodeId];
      if (!parent) throw new Error(`Dangling parent for node ${current.id}`);
      current = parent;
    }
  }

  for (const [nodeId, binding] of Object.entries(state.addressBindings)) {
    validateId(nodeId);
    if (nodeId !== binding.nodeId) throw new Error(`NameBinding map key ${nodeId} does not match ${binding.nodeId}`);
    if (!state.nodes[nodeId]) throw new Error(`Dangling NameBinding for node ${nodeId}`);
    if (binding.name !== binding.name.normalize("NFC")) throw new Error(`NameBinding for ${nodeId} is not NFC-normalized`);
    if (binding.name.length === 0 || binding.name === "." || binding.name === ".." || binding.name.includes("/") || binding.name.includes("\0") || binding.name.startsWith("@")) {
      throw new Error(`Invalid persisted NameBinding for node ${nodeId}`);
    }
  }
}

export function rootRef(): ParentRef {
  return ROOT;
}
