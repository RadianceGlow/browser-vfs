import * as v from "./schema.js";
import { isCanonicalNodeId, isCanonicalUlid } from "../domain/ulid.js";

export const text = v.string(),
  nodeId = v.pipe(text, v.check(isCanonicalNodeId)),
  id = v.pipe(text, v.check(isCanonicalUlid)),
  integer = v.pipe(v.number(), v.safeInteger()),
  natural = v.pipe(integer, v.minValue(0));
export const ref = v.variant("kind", [
  v.strictObject({ kind: v.literal("root") }),
  v.strictObject({ kind: v.literal("node"), nodeId }),
]);
const anchors = v.strictObject({ left: v.nullable(nodeId), right: v.nullable(nodeId) });
const span = v.pipe(
  v.strictObject({ start: natural, end: natural }),
  v.check((x) => x.start <= x.end),
);
const reason = v.picklist(["empty", "reserved", "contains_slash", "contains_nul", "starts_with_at"]);
function rule<C extends string, T extends v.ObjectEntries>(code: C, fields: T) {
  return { code, details: v.strictObject(fields) };
}
export const registry = {
  "lexical.unterminated_quote": rule("EINVAL", { span: span }),
  "lexical.invalid_escape": rule("EINVAL", { span: span }),
  "lexical.trailing_escape": rule("EINVAL", { span: span }),
  "lexical.unescaped_control_character": rule("EINVAL", {
    span: span,
    codeUnit: v.pipe(natural, v.maxValue(31)),
  }),
  "command.unknown": rule("ENOENT", { token: text }),
  "command.invalid_arity": rule("EINVAL", { command: text, actual: natural, expected: v.array(natural) }),
  "command.unknown_option": rule("EINVAL", { command: text, option: text }),
  "command.duplicate_option": rule("EINVAL", { command: text, option: text }),
  "command.conflicting_options": rule("EINVAL", { command: text, options: v.array(text) }),
  "command.missing_option_dependency": rule("EINVAL", { command: text, option: text, requires: text }),
  "command.invalid_help_usage": rule("EINVAL", { command: text }),
  "command.invalid_argument": rule("EINVAL", { command: text, role: text }),
  "address.invalid": rule("EINVAL", { expression: text }),
  "address.not_found": rule("ENOENT", { expression: text }),
  "address.ambiguous": rule("EAMBIGUOUS", { expression: text, candidates: v.array(ref) }),
  "address.id_not_found": rule("ENOENT", { prefix: text }),
  "address.id_ambiguous": rule("EAMBIGUOUS", { prefix: text, candidates: v.array(nodeId) }),
  "address.invalid_target_kind": rule("EINVAL", { target: ref, expected: v.picklist(["root", "node"]) }),
  "name.invalid": rule("EINVAL", { reason: reason }),
  "name.binding_missing": rule("ENOENT", { nodeId }),
  "tree.node_missing": rule("ENOENT", { nodeId }),
  "tree.parent_missing": rule("ENOENT", { parent: ref }),
  "tree.node_exists": rule("EEXIST", { nodeId }),
  "tree.cycle": rule("EINVAL", { nodeId, parent: ref }),
  "tree.not_empty": rule("ENOTEMPTY", { nodeId }),
  "tree.invalid_slot": rule("EINVAL", { nodeId, parent: ref, anchors: anchors }),
  "resource.missing": rule("ENOENT", { nodeId }),
  "resource.already_attached": rule("EEXIST", { nodeId, resourceId: id }),
  "runtime.not_live": rule("ENOENT", { resourceId: id }),
  "runtime.tab_missing": rule("ENOENT", { resourceId: id, chromeTabId: integer }),
  "runtime.create_failed": rule("EIO", { resourceId: id }),
  "runtime.close_failed": rule("EIO", { resourceId: id }),
  "runtime.binding_failed": rule("EIO", { resourceId: id }),
  "runtime.activation_failed": rule("EIO", { resourceId: id }),
  "runtime.focus_failed": rule("EIO", { resourceId: id }),
  "runtime.timeout": rule("ETIMEDOUT", { operation: text }),
  "runtime.operation_not_permitted": rule("EPERM", { operation: text }),
  "runtime.permission_denied": rule("EACCES", { operation: text }),
  "runtime.unsupported": rule("ENOTSUP", { operation: text }),
  "config.unknown_key": rule("ENOENT", { key: text }),
  "config.invalid_value": rule("EINVAL", { key: text }),
  "conflict.target_changed": rule("ESTALE", { target: ref }),
  "conflict.slot_changed": rule("ESTALE", { nodeId, anchors: anchors }),
  "conflict.runtime_changed": rule("ESTALE", { resourceId: id }),
  "conflict.operation_in_progress": rule("EBUSY", { target: ref }),
  "persistence.read_failed": rule("EIO", { operation: text }),
  "persistence.commit_failed": rule("EIO", { operation: text }),
  "persistence.quota_exceeded": rule("ENOSPC", { operation: text }),
  "integrity.invariant_violation": rule("EINTEGRITY", { invariant: text }),
  "internal.unexpected": rule("EINTERNAL", { operation: text }),
};
export type ErrorType = keyof typeof registry;
type Definition = typeof registry;
type Details<K extends ErrorType> = v.InferOutput<Definition[K]["details"]>;
type Fault<K extends ErrorType> = {
  type: K;
  code: Definition[K]["code"];
  details: Details<K>;
  message?: string;
};
export type VfsError = { [K in ErrorType]: Fault<K> }[ErrorType];
export function fault<K extends ErrorType>(type: K, details: Details<K>): Fault<K> {
  return { type, code: registry[type].code, details };
}
export function fail<K extends ErrorType>(type: K, details: Details<K>): never {
  throw fault(type, details);
}
export function validError(value: unknown, sourceLength = Number.MAX_SAFE_INTEGER): value is VfsError {
  if (
    !v.is(v.strictObject({ type: text, code: text, details: v.unknown(), message: v.optional(text) }), value) ||
    !Object.hasOwn(registry, value.type)
  )
    return false;
  const spec = registry[value.type as ErrorType];
  if (value.code !== spec.code || !v.is(spec.details, value.details)) return false;
  return !("span" in value.details) || value.details.span.end <= sourceLength;
}
export function asError(value: unknown, operation: string): VfsError {
  return validError(value) ? value : fault("internal.unexpected", { operation });
}
