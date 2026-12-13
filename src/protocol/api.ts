import { configEntry, configKey, configRequest, idLength, settings } from "../config/registry.js";
import { expression, target } from "./target.js";
import * as v from "./schema.js";
import { id, nodeId, integer, natural, ref, text, validError, type VfsError } from "./errors.js";

const literal = v.literal,
  obj = v.strictObject,
  array = v.array,
  opt = v.optional;
const position = v.variant("kind", [
  obj({ kind: literal("first") }),
  obj({ kind: literal("last") }),
  obj({ kind: literal("between"), prev: target, next: target }),
]);
const creation = v.variant("kind", [
  obj({ kind: literal("named"), value: text }),
  obj({ kind: literal("unnamed") }),
]);
const resourceId = id,
  chromeTabId = integer,
  windowId = integer,
  parent = ref;
const node = obj({ nodeId });
const bound = obj({ resourceId, chromeTabId });
const summary = { nodeId, parent, siblingIndex: natural, name: v.nullable(text) };
const runtime = v.variant("kind", [
  obj({ kind: literal("dormant") }),
  obj({ kind: literal("unavailable") }),
  obj({ kind: literal("live"), chromeTabId, currentUrl: opt(text), pendingUrl: opt(text) }),
]);
const resource = v.variant("kind", [
  obj({ kind: literal("absent") }),
  obj({
    kind: literal("attached"),
    resourceId,
    restoreUrl: text,
    runtime,
    presentation: v.nullable(
      obj({ title: opt(text), iconUrl: opt(text), observedAt: v.pipe(v.number(), v.finite()) }),
    ),
  }),
]);
// A preorder list plus depth and parent preserves the physical hierarchy including unnamed nodes.
const tree = obj({ target: ref, entries: array(obj({ ...summary, depth: natural })) });
const queries = {
  validateCwd: [obj({ cwd: ref }), ref],
  resolveUnique: [obj({ target }), ref],
  resolveCandidates: [obj({ expression, cwd: ref }), array(ref)],
  listChildren: [obj({ container: target }), obj({ container: ref, children: array(obj(summary)) })],
  readSubtree: [obj({ container: target }), tree],
  readNode: [obj({ target }), obj({ ...summary, resource })],
  listConfig: [obj({}), array(configEntry)],
  getConfig: [obj({ key: configKey }), configEntry],
} as const;
const commands = {
  createNode: [obj({ parent: target, name: creation }), node],
  setName: [obj({ target, name: text }), node],
  removeName: [obj({ target }), node],
  moveNode: [obj({ target, parent: target, position }), node],
  reorderNode: [obj({ target, position }), node],
  attachResource: [obj({ target, restoreUrl: text }), obj({ nodeId, resourceId })],
  detachResource: [obj({ target }), node],
  ensureLive: [obj({ target }), bound],
  ensureDormant: [obj({ target }), obj({ resourceId })],
  activateRuntime: [obj({ target }), obj({ resourceId, chromeTabId, windowId })],
  removeNode: [obj({ target, recursive: v.boolean() }), node],
  spliceNode: [obj({ target }), node],
  setConfig: [configRequest, configEntry],
} as const;
const specs = { ...queries, ...commands };
export type Intent = keyof typeof specs;
export type Query = keyof typeof queries;
export type Command = keyof typeof commands;
export type { Target } from "./target.js";
export type Position = v.InferOutput<typeof position>;
export type NodeSummary = v.InferOutput<typeof tree>["entries"][number];
export type Request<I extends Intent = Intent> = {
  [K in I]: { intent: K; args: v.InferOutput<(typeof specs)[K][0]> };
}[I];
export type Data<I extends Intent> = v.InferOutput<(typeof specs)[I][1]>;
const effect = v.variant("type", [
  obj({ type: v.picklist(["node.created", "node.deleted", "name.removed"]), nodeId }),
  obj({ type: literal("name.set"), nodeId, name: text }),
  obj({ type: v.picklist(["node.moved", "node.reordered"]), nodeId, parent }),
  obj({ type: v.picklist(["resource.attached", "resource.detached"]), nodeId, resourceId }),
  obj({
    type: v.picklist([
      "runtime.tab_created",
      "runtime.bound",
      "runtime.unbound",
      "runtime.tab_closed",
      "runtime.activated",
    ]),
    resourceId,
    chromeTabId,
  }),
  obj({ type: literal("runtime.window_focused"), resourceId, windowId }),
  ...settings.map((s) => s.effect),
]);
const report = v.variant("state", [
  obj({ state: literal("none") }),
  obj({ state: literal("confirmed"), changes: v.pipe(array(effect), v.nonEmpty()) }),
  obj({ state: literal("unknown"), knownChanges: array(effect) }),
]);
export type Effect = v.InferOutput<typeof effect>;
export type EffectReport = v.InferOutput<typeof report>;
export type Result<T> = { ok: true; value: T } | { ok: false; error: VfsError };
export type Reply<I extends Intent = Intent> = I extends Command
  ? Result<{ outcome: "noop" | "applied"; data: Data<I> }> & { effects: EffectReport }
  : Result<Data<I>>;
export const isCommand = (intent: Intent): intent is Command => Object.hasOwn(commands, intent);
export function validRequest(input: unknown): input is Request {
  return (
    v.is(obj({ intent: text, args: v.unknown() }), input) &&
    Object.hasOwn(specs, input.intent) &&
    v.is(specs[input.intent as Intent][0], input.args)
  );
}
export function validReply<I extends Intent>(intent: I, value: unknown): value is Reply<I> {
  const data = specs[intent][1],
    error = v.custom<VfsError>(validError);
  if (!isCommand(intent))
    return v.is(v.union([obj({ ok: literal(true), value: data }), obj({ ok: literal(false), error })]), value);
  const success = obj({
    ok: literal(true),
    value: obj({ outcome: v.picklist(["applied", "noop"]), data }),
    effects: report,
  });
  if (v.is(success, value))
    return (
      value.effects.state !== "unknown" && (value.value.outcome !== "noop" || value.effects.state === "none")
    );
  return v.is(obj({ ok: literal(false), error, effects: report }), value);
}
export const envelope = obj({
  requestId: id,
  request: v.unknown(),
  cwd: opt(ref),
  implicitCwd: opt(v.boolean()),
});
export const response = obj({
  requestId: id,
  result: v.unknown(),
  cwd: opt(ref),
  displayIdLength: opt(idLength),
});
export type Envelope = v.InferOutput<typeof envelope>;
export type Response = v.InferOutput<typeof response>;
