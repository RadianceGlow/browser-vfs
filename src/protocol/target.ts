import * as v from "./schema.js";
import { ref, text } from "./errors.js";

export const expression = v.pipe(text, v.nonEmpty());
export const target = v.variant("kind", [
  v.strictObject({ kind: v.literal("identity"), target: ref }),
  v.strictObject({ kind: v.literal("address"), expression, cwd: ref }),
]);
export type Target = v.InferOutput<typeof target>;
