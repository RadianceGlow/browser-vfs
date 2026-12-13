import type { NameBinding, NodeId } from "../domain/types.js";
import { VfsCoreError, assertTreeCoreState, cloneTreeCoreState, type MutableTreeCoreState, type TreeCoreState } from "../vfs/tree-core.js";

export function normalizeName(raw: string): string {
  return raw.normalize("NFC");
}

export function invalidName(raw:string){
 const name=normalizeName(raw);
 if(!name.length)return "empty";
 if(name==="."||name==="..")return "reserved";
 if(name.includes("/"))return "contains_slash";
 if(name.includes("\0"))return "contains_nul";
 if(name.startsWith("@"))return "starts_with_at";
 return null;
}
export function validateName(raw:string):string{
 const reason=invalidName(raw);
 if(reason)throw new VfsCoreError("EINVAL","Invalid name: "+reason);
 return normalizeName(raw);
}

export function getName(state: TreeCoreState, nodeId: NodeId): string | null {
  if (!state.nodes[nodeId]) throw new VfsCoreError("ENOENT", `Missing node ${nodeId}`);
  return state.addressBindings[nodeId]?.name ?? null;
}

export function setName(state: TreeCoreState, nodeId: NodeId, rawName: string): MutableTreeCoreState {
  if (!state.nodes[nodeId]) throw new VfsCoreError("ENOENT", `Missing node ${nodeId}`);
  const binding: NameBinding = { nodeId, name: validateName(rawName) };
  const result = cloneTreeCoreState(state);
  result.addressBindings[nodeId] = binding;
  assertTreeCoreState(result);
  return result;
}

export function removeName(state: TreeCoreState, nodeId: NodeId): MutableTreeCoreState {
  if (!state.nodes[nodeId]) throw new VfsCoreError("ENOENT", `Missing node ${nodeId}`);
  const result = cloneTreeCoreState(state);
  delete result.addressBindings[nodeId];
  assertTreeCoreState(result);
  return result;
}
