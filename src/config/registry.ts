import { admissionParentKey, defaultIdLength, idLengthKey, isIdLength } from "../domain/settings.js";
import { ROOT, type DurableState, type ParentRef } from "../domain/types.js";
import { fail, integer, ref } from "../protocol/errors.js";
import * as v from "../protocol/schema.js";
import { target, type Target } from "../protocol/target.js";
import { sameParent } from "../vfs/tree-core.js";

type Address = (expression: string, role: string) => Target;
type Locate = (target: Target) => ParentRef;
type Check = (current: DurableState, target: ParentRef) => void;

// Derive the wire types and the command handlers from the same key and
// schemas. A setting may accept a Target but persist only its resolved identity.
function setting<const K extends string, I extends v.GenericSchema, S extends v.GenericSchema>(
  key: K,
  input: I,
  stored: S,
  spec: {
    defaultValue: v.InferOutput<S>;
    operand: string;
    parse: (raw: string, at: Address) => v.InferOutput<I>;
    read: (state: DurableState) => v.InferOutput<S>;
    resolve: (value: v.InferOutput<I>, locate: Locate) => v.InferOutput<S>;
    write: (current: DurableState, value: v.InferOutput<S>, check: Check) => DurableState;
    malformed?: (raw: unknown) => boolean;
  },
) {
  const entry = { key: v.literal(key), value: stored };
  function validate(raw: unknown): v.InferOutput<I> {
    if (v.is(input, raw)) return raw;
    if (spec.malformed?.(raw)) fail("command.invalid_argument", { command: "setConfig", role: "request" });
    fail("config.invalid_value", { key });
  }
  return Object.freeze({
    key,
    scope: "global" as const,
    storage: "durable" as const,
    defaultValue: spec.defaultValue,
    usage: key + " [" + spec.operand + "]",
    request: v.strictObject({ key: entry.key, value: input }),
    response: v.strictObject(entry),
    effect: v.strictObject({ type: v.literal("config.changed"), ...entry }),
    validate,
    parse: (raw: string, at: Address) => ({ key, value: validate(spec.parse(raw, at)) }),
    read: (state: DurableState) => ({ key, value: spec.read(state) }),
    prepare(raw: unknown, locate: Locate, check: Check) {
      const value = spec.resolve(validate(raw), locate);
      const data = { key, value };
      return (current: DurableState) => {
        const next = spec.write(current, value, check);
        const effects = next === current ? [] : [{ type: "config.changed" as const, ...data }];
        return { next, data, effects };
      };
    },
  });
}

const parent = setting(admissionParentKey, target, ref, {
  defaultValue: ROOT,
  operand: "TARGET",
  parse: (raw, at) => at(raw, "VALUE"),
  // A malformed Target object is a DTO error. A scalar is the wrong value type.
  malformed: (raw) => raw !== null && typeof raw === "object",
  read: (state) => state.selectedAdmissionParent,
  resolve: (value, locate) => locate(value),
  write(current, value, check) {
    check(current, value);
    return sameParent(current.selectedAdmissionParent, value)
      ? current
      : { ...current, selectedAdmissionParent: value };
  },
});

export const idLength = v.pipe(integer, v.check<number>(isIdLength));
const length = setting(idLengthKey, idLength, idLength, {
  defaultValue: defaultIdLength,
  operand: "N",
  parse: (raw) => (/^[0-9]+$/.test(raw) ? Number(raw) : NaN),
  read: (state) => state.displayIdLength,
  resolve: (value) => value,
  write: (current, value) =>
    current.displayIdLength === value ? current : { ...current, displayIdLength: value },
});

export const configRegistry = Object.freeze({ [parent.key]: parent, [length.key]: length });
export const settings = Object.freeze(Object.values(configRegistry));
export const configKey = v.picklist(settings.map((s) => s.key));
export const configRequest = v.variant(
  "key",
  settings.map((s) => s.request),
);
export const configEntry = v.variant(
  "key",
  settings.map((s) => s.response),
);
export function configFor(key: string) {
  if (!v.is(configKey, key)) fail("config.unknown_key", { key });
  return configRegistry[key];
}
