import { fail, validError } from "../protocol/errors.js";
import type { Effect, EffectReport } from "../protocol/api.js";
import type { DurableStore } from "../storage/durable-store.js";
import type { Change, Commit } from "./plan.js";
export class Effects {
  readonly changes: Effect[] = [];
  unknown = false;
  report(): EffectReport {
    return this.unknown
      ? { state: "unknown", knownChanges: this.changes }
      : this.changes.length
        ? { state: "confirmed", changes: this.changes }
        : { state: "none" };
  }
}
export async function commit(store: DurableStore, apply: Commit, effects: Effects) {
  let group: Change | undefined;
  try {
    await store.mutate((current) => {
      group = apply(current);
      return group.next;
    });
  } catch (error) {
    if (validError(error)) throw error;
    const operation = "durable group";
    if (!group) fail("persistence.read_failed", { operation: "precommit" });
    if (error instanceof DOMException && error.name === "QuotaExceededError")
      fail("persistence.quota_exceeded", { operation });
    if (!(error instanceof DOMException && error.name === "AbortError")) effects.unknown = true;
    fail("persistence.commit_failed", { operation });
  }
  if (!group) fail("internal.unexpected", { operation: "missing group" });
  effects.changes.push(...group.effects);
  return { outcome: group.noop ? ("noop" as const) : ("applied" as const), data: group.data };
}
