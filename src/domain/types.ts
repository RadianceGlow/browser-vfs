export type NodeId = string;
export type ResourceId = string;
export type OperationId = string;

export type ParentRef =
  | { readonly kind: "root" }
  | { readonly kind: "node"; readonly nodeId: NodeId };

export interface VfsNode {
  readonly id: NodeId;
  readonly parent: ParentRef;
  readonly orderKey: number;
  readonly createdAt: number;
}

export interface NameBinding {
  readonly nodeId: NodeId;
  readonly name: string;
}

export interface NetworkResource {
  readonly resourceId: ResourceId;
  readonly nodeId: NodeId;
  readonly createdAt: number;
}

export interface ResourceRecoveryState {
  readonly resourceId: ResourceId;
  readonly restoreUrl: string;
  readonly updatedAt: number;
}

/** Replaceable last-known UI projection. It is not Resource identity. */
export interface ResourcePresentation {
  readonly resourceId: ResourceId;
  readonly title?: string;
  readonly iconUrl?: string;
  readonly observedAt: number;
}

export interface DurableState {
  readonly schemaVersion: 2;
  readonly nodes: Record<NodeId, VfsNode>;
  readonly addressBindings: Record<NodeId, NameBinding>;
  readonly resources: Record<ResourceId, NetworkResource>;
  readonly recovery: Record<ResourceId, ResourceRecoveryState>;
  readonly presentation: Record<ResourceId, ResourcePresentation>;
  readonly selectedAdmissionParent: ParentRef;
  readonly displayIdLength: number;
}

export interface RuntimeBinding {
  readonly resourceId: ResourceId;
  readonly chromeTabId: number;
}

export interface PendingMaterialization {
  readonly operationId: OperationId;
  readonly resourceId: ResourceId;
  readonly chromeTabId?: number;
  readonly bindingUncertain?: boolean;
  readonly bindingCommitted: boolean;
  readonly creationObserved: boolean;
}

export interface NewTabCandidate {
  readonly chromeTabId: number;
}

export interface NavigationTargetClaim {
  readonly chromeTabId: number;
  readonly sourceTabId: number;
}

export type NavigationObservationKind = "committed" | "history-state" | "fragment" | "error";

export interface NavigationObservation {
  readonly chromeTabId: number;
  readonly kind: NavigationObservationKind;
  readonly url?: string;
  readonly observedAt: number;
}

export interface SessionState {
  readonly workspaces: Record<string,number>; // exact TabId -> popup WindowId
  readonly pendingHost: boolean;
  readonly normalFocus: readonly number[];
  readonly initializedHosts: boolean;
  readonly schemaVersion: 1;
  readonly bindings: Record<ResourceId, RuntimeBinding>;
  readonly pendingMaterializations: Record<OperationId, PendingMaterialization>;
  readonly newTabCandidates: Record<string, NewTabCandidate>;
  readonly navigationTargetClaims: Record<string, NavigationTargetClaim>;
  readonly firstTopLevelCommitted: Record<string, true>;
  readonly pendingNavigation: Record<string, readonly NavigationObservation[]>;
}

export interface AdmissionResult {
  readonly nodeId: NodeId;
  readonly resourceId: ResourceId;
}

export const ROOT: ParentRef = Object.freeze({ kind: "root" });
