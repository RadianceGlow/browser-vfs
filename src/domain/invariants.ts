import { isIdLength } from "./settings.js";
import { assertCanonicalNodeId, assertCanonicalUlid } from "./ulid.js";
import type { DurableState, ParentRef, SessionState } from "./types.js";
import { assertTreeCoreState } from "../vfs/tree-core.js";

export function sameParent(a: ParentRef, b: ParentRef): boolean {
  return a.kind === "root" ? b.kind === "root" : b.kind === "node" && a.nodeId === b.nodeId;
}

function assertFiniteTimestamp(value: number, label: string): void {
  if (!Number.isFinite(value)) throw new Error(`${label} must be finite`);
}

export function assertDurableState(state: DurableState, validateId = assertCanonicalNodeId): void {
  if (state.schemaVersion !== 2) throw new Error("Unexpected logical state version");
  assertTreeCoreState({ nodes: state.nodes, addressBindings: state.addressBindings }, validateId);
  const resourceByNode = new Set<string>();
  for (const [key, resource] of Object.entries(state.resources)) {
    if (key !== resource.resourceId) throw new Error(`Resource map key ${key} does not match ${resource.resourceId}`);
    assertCanonicalUlid(resource.resourceId, "ResourceId");
    assertFiniteTimestamp(resource.createdAt, `Resource ${resource.resourceId} createdAt`);
    validateId(resource.nodeId);
    if (!state.nodes[resource.nodeId]) throw new Error(`Orphan resource ${resource.resourceId}`);
    if (resourceByNode.has(resource.nodeId)) throw new Error(`Node ${resource.nodeId} owns more than one Resource`);
    resourceByNode.add(resource.nodeId);
    if (!state.recovery[resource.resourceId]) throw new Error(`Resource without RecoveryState ${resource.resourceId}`);
  }
  for (const [key, recovery] of Object.entries(state.recovery)) {
    assertCanonicalUlid(key);
    if (key !== recovery.resourceId) throw new Error(`Recovery map key ${key} does not match ${recovery.resourceId}`);
    if (!state.resources[recovery.resourceId]) throw new Error(`Dangling RecoveryState ${recovery.resourceId}`);
    if (typeof recovery.restoreUrl !== "string") throw new Error(`Invalid restoreUrl for ${recovery.resourceId}`);
    assertFiniteTimestamp(recovery.updatedAt, `Recovery ${recovery.resourceId} updatedAt`);
  }
  for (const [key, presentation] of Object.entries(state.presentation)) {
    assertCanonicalUlid(key);
    if (presentation.title !== undefined && typeof presentation.title !== "string") throw new Error("Invalid title");
    if (presentation.iconUrl !== undefined && typeof presentation.iconUrl !== "string") throw new Error("Invalid icon");
    if (key !== presentation.resourceId) throw new Error(`Presentation map key ${key} does not match ${presentation.resourceId}`);
    if (!state.resources[presentation.resourceId]) throw new Error(`Dangling Presentation ${presentation.resourceId}`);
    assertFiniteTimestamp(presentation.observedAt, `Presentation ${presentation.resourceId} observedAt`);
  }
  if (!isIdLength(state.displayIdLength)) throw new Error("Invalid display.idLength");
  if (state.selectedAdmissionParent.kind !== "root" && state.selectedAdmissionParent.kind !== "node") throw new Error("Invalid admission parent");
  if (state.selectedAdmissionParent.kind === "node") validateId(state.selectedAdmissionParent.nodeId);
  if (state.selectedAdmissionParent.kind === "node" && !state.nodes[state.selectedAdmissionParent.nodeId]) {
    throw new Error(`Dangling selectedAdmissionParent ${state.selectedAdmissionParent.nodeId}`);
  }
}

export function assertSessionState(state: SessionState): void {
  const tabIds = new Set<number>();
  for (const [resourceId, binding] of Object.entries(state.bindings)) {
    assertCanonicalUlid(resourceId, "ResourceId");
    if (binding.resourceId !== resourceId) throw new Error(`Binding map key ${resourceId} does not match binding resourceId ${binding.resourceId}`);
    if (tabIds.has(binding.chromeTabId)) throw new Error(`chromeTabId ${binding.chromeTabId} is bound more than once`);
    tabIds.add(binding.chromeTabId);
  }
  for (const [key, pending] of Object.entries(state.pendingMaterializations)) {
    assertCanonicalUlid(key, "OperationId");
    if (key !== pending.operationId) throw new Error("Mismatched pending operation");
    assertCanonicalUlid(pending.resourceId, "ResourceId");
  }
}

export function assertSessionReferences(durable: DurableState, session: SessionState): void {
  for (const binding of Object.values(session.bindings)) {
    if (!durable.resources[binding.resourceId]) throw new Error(`Dangling RuntimeBinding ${binding.resourceId}`);
  }
  for (const pending of Object.values(session.pendingMaterializations)) {
    if (!durable.resources[pending.resourceId]) throw new Error(`Dangling PendingMaterialization ${pending.operationId}`);
  }
}
