import { configFor } from "../config/registry.js";
import { idLengthKey } from "../domain/settings.js";
import {
  isCommand,
  validRequest,
  validReply,
  type Command,
  type Query,
  type Envelope,
  type Response,
  type Request,
  type Reply,
  type Intent,
  type Data,
} from "../protocol/api.js";
import { asError, fail, fault } from "../protocol/errors.js";
import { ROOT, type ParentRef } from "../domain/types.js";
import { SerialQueue } from "../storage/serial-queue.js";
import type { DurableStore } from "../storage/durable-store.js";
import type { SessionStore } from "../storage/session-store.js";
import type { Materializer } from "../runtime/materializer.js";
import { activate, closeTab, observed, lookup, requireBinding, RuntimeFailure } from "../runtime/operations.js";
import type { LifecycleService } from "../lifecycle/lifecycle-service.js";
import { effective, readModel, snapshot } from "./read.js";
import { plan, type Plan } from "../workflow/plan.js";
import { Effects, commit } from "../workflow/commit.js";

export class Application {
  readonly #users = new SerialQueue();
  constructor(
    private durable: DurableStore,
    private session: SessionStore,
    private materializer: Materializer,
    private lifecycle: LifecycleService,
  ) {}
  async query<I extends Query>(request: Request<I>): Promise<Reply<I>> {
    return this.#typed(request);
  }
  async execute<I extends Command>(request: Request<I>, windowId?: number): Promise<Reply<I>> {
    return this.#typed(request, windowId);
  }
  async #typed<I extends Intent>(request: Request<I>, windowId?: number): Promise<Reply<I>> {
    const { result } = await this.dispatch({ requestId: "internal", request }, windowId);
    if (!validReply<I>(request.intent, result)) throw Error("Invalid application result");
    return result;
  }
  dispatch(message: Envelope, windowId?: number): Promise<Response> {
    return this.#users.run(() => this.#invoke(message, windowId));
  }
  async #invoke({ requestId, request, cwd, implicitCwd }: Envelope, windowId?: number): Promise<Response> {
    const effects = new Effects();
    let command = false,
      operation = "application";
    let base: ParentRef | undefined;
    let displayIdLength: number | undefined;
    const respond = (result: unknown) => ({
      requestId,
      result,
      ...(base ? { cwd: base } : {}),
      ...(displayIdLength === undefined ? {} : { displayIdLength }),
    });
    try {
      if (typeof request === "object" && request && "intent" in request && typeof request.intent === "string") {
        operation = request.intent;
        command = isCommand(operation as Intent);
      }
      if (!validRequest(request)) {
        if (
          (operation === "getConfig" || operation === "setConfig") &&
          typeof request === "object" &&
          request &&
          "args" in request
        ) {
          const a = request.args;
          if (a && typeof a === "object" && "key" in a && typeof a.key === "string") {
            const entry = configFor(a.key);
            if (operation === "setConfig") entry.validate("value" in a ? a.value : undefined);
          }
        }
        fail("command.invalid_argument", { command: operation, role: "request" });
      }
      if (
        implicitCwd &&
        (!cwd ||
          !(request.intent === "listChildren" || request.intent === "readSubtree") ||
          request.args.container.kind !== "identity")
      )
        fail("command.invalid_argument", { command: operation, role: "implicitCwd" });
      const s = await snapshot(this.durable);
      displayIdLength = s.displayIdLength;
      if (cwd) base = effective(s, cwd);
      if (!isCommand(request.intent)) {
        const value = await readModel(
          this.durable,
          this.session,
          s,
          request as Request<Query>,
          base,
          implicitCwd,
        );
        return respond({ ok: true, value });
      }
      const step = plan(s, request as Request<Command>, base);
      const value = await this.#run(step, effects, windowId);
      if ("key" in value.data && value.data.key === idLengthKey) displayIdLength = value.data.value;
      if (base?.kind === "node" && step.kind === "teardown" && step.doomed.includes(base.nodeId)) base = ROOT;
      return respond({ ok: true, value, effects: effects.report() });
    } catch (e) {
      const error = e instanceof RuntimeFailure ? e.issue : asError(e, operation);
      return respond({ ok: false, error, ...(command ? { effects: effects.report() } : {}) });
    }
  }
  async #run(
    step: Plan,
    effects: Effects,
    windowId?: number,
  ): Promise<{ outcome: "applied" | "noop"; data: Data<Command> }> {
    if (step.kind === "atomic") return commit(this.durable, step.commit, effects);
    if (step.kind === "teardown") return this.lifecycle.execute(step, effects);
    const { resourceId, nodeId } = step;
    const chromeTabId = await observed(this.session, resourceId);
    if ((await snapshot(this.durable)).resources[resourceId]?.nodeId !== nodeId)
      fail("conflict.target_changed", { target: { kind: "node", nodeId } });
    if (chromeTabId !== undefined) {
      const tab = await lookup(chromeTabId).catch((error) => {
        if (error instanceof RuntimeFailure) throw error;
        throw fault("persistence.read_failed", { operation: "tab inventory" });
      });
      await requireBinding(this.session, resourceId, chromeTabId);
      if (tab?.incognito) fail("conflict.runtime_changed", { resourceId });
      if (!tab && step.kind === "activateRuntime") fail("runtime.tab_missing", { resourceId, chromeTabId });
      if (!tab || step.kind === "ensureDormant") {
        await closeTab(this.session, resourceId, chromeTabId, effects);
        if (step.kind === "ensureDormant") return { outcome: "applied", data: { resourceId } };
      } else if (step.kind === "activateRuntime") {
        return { outcome: "applied", data: await activate(this.session, resourceId, chromeTabId, effects) };
      } else return { outcome: "noop", data: { resourceId, chromeTabId } };
    }
    if (step.kind === "activateRuntime") fail("runtime.not_live", { resourceId });
    if (step.kind === "ensureDormant") return { outcome: "noop", data: { resourceId } };
    return {
      outcome: "applied",
      data: { resourceId, chromeTabId: await this.materializer.materialize(resourceId, effects, windowId) },
    };
  }
}
