import { defaultIdLength, fullIdLength } from "../domain/settings.js";
import { ROOT, type ParentRef } from "../domain/types.js";
import { SerialQueue } from "../storage/serial-queue.js";
import { send, TransportLoss } from "../interaction/client.js";
import { asError, type VfsError } from "../protocol/errors.js";
import type { Data, Query, Reply, EffectReport } from "../protocol/api.js";
import { quoteArgument, visibleText } from "../language/lexer.js";
import { invocation, type Token } from "./commands.js";
// Only shorten rendered identities. Internal maps, targets and the session cwd
// always retain canonical IDs, even when several labels share a prefix.
export const locator = (r: ParentRef, length = fullIdLength) =>
  r.kind === "root" ? "/" : "@" + r.nodeId.slice(0, length);
const setting = (value: ParentRef | number, length: number) =>
  typeof value === "number" ? String(value) : locator(value, length);

function diagnostic(error: VfsError, length: number) {
  const details = JSON.stringify(error.details, (key, value) => {
    if (key === "candidates" && error.type === "address.id_ambiguous")
      return error.details.candidates.map((id) => id.slice(0, length));
    if (typeof value === "string" && ["nodeId", "resourceId", "left", "right"].includes(key))
      return value.slice(0, length);
    return value;
  });
  return error.code + " [" + error.type + "] " + visibleText(details);
}
const summary = (n: Data<"listChildren">["children"][number], length: number) =>
  (n.name === null ? "(unnamed)" : quoteArgument(n.name)) + "  @" + n.nodeId.slice(0, length);

function tree({ target, entries }: Data<"readSubtree">, length: number) {
  const last = new Map(entries.map((n) => [locator(n.parent), n.nodeId]));
  const lines = target.kind === "root" ? ["/"] : [];
  const branches: string[] = [];
  for (const n of entries) {
    if (n.depth === 0) {
      lines.push(summary(n, length));
      continue;
    }
    const end = last.get(locator(n.parent)) === n.nodeId;
    branches.length = n.depth - 1;
    lines.push(branches.join("") + (end ? "└── " : "├── ") + summary(n, length));
    branches.push(end ? "    " : "│   ");
  }
  return lines.join("\n");
}

function stat(n: Data<"readNode">, length: number) {
  const lines = [summary(n, length)];
  function row(key: string, value: string | number | undefined) {
    if (value !== undefined) lines.push(key.padEnd(12) + value);
  }
  row("parent", locator(n.parent, length));
  row("index", n.siblingIndex);
  const resource = n.resource;
  row("resource", resource.kind === "attached" ? resource.resourceId.slice(0, length) : "absent");
  if (resource.kind === "attached") {
    const { runtime, presentation } = resource;
    row("restoreUrl", quoteArgument(resource.restoreUrl));
    row("runtime", runtime.kind);
    if (runtime.kind === "live") {
      row("chromeTabId", runtime.chromeTabId);
      if (runtime.currentUrl !== undefined) row("currentUrl", quoteArgument(runtime.currentUrl));
      if (runtime.pendingUrl !== undefined) row("pendingUrl", quoteArgument(runtime.pendingUrl));
    }
    if (presentation?.title !== undefined) row("title", quoteArgument(presentation.title));
    if (presentation?.iconUrl !== undefined) row("iconUrl", quoteArgument(presentation.iconUrl));
    row("observedAt", presentation?.observedAt);
  }
  return lines.join("\n");
}
function render(token: Token, value: Data<Query>, length: number): string {
  switch (token) {
    case "cd":
    case "pwd":
      return locator(value as ParentRef, length);
    case "config":
      return (Array.isArray(value) ? (value as Data<"listConfig">) : [value as Data<"getConfig">])
        .map((c) => c.key + "  " + setting(c.value, length))
        .join("\n");
    case "resolve":
      return (value as ParentRef[]).map((r) => locator(r, length)).join("\n") || "(empty)";
    case "ls":
      return (value as Data<"listChildren">).children.map((n) => summary(n, length)).join("\n") || "(empty)";
    case "tree":
      return tree(value as Data<"readSubtree">, length);
    case "stat":
      return stat(value as Data<"readNode">, length);
    default:
      throw Error("Unexpected query");
  }
}
function describe(report: EffectReport, length: number) {
  if (report.state === "none") return "";
  const changes = report.state === "confirmed" ? report.changes : report.knownChanges;
  return (
    (report.state === "unknown" ? "\nAdditional effects unknown" : "") +
    changes
      .map((e) => {
        const target =
          "nodeId" in e
            ? "@" + e.nodeId.slice(0, length)
            : "resourceId" in e
              ? e.resourceId.slice(0, length)
              : setting(e.value, length);
        const detail =
          "name" in e
            ? quoteArgument(e.name)
            : "parent" in e
              ? locator(e.parent, length)
              : "chromeTabId" in e
                ? "tab " + e.chromeTabId
                : "windowId" in e
                  ? "window " + e.windowId
                  : "nodeId" in e && "resourceId" in e
                    ? e.resourceId.slice(0, length)
                    : "";
        return "\n" + e.type + "  " + target + (detail ? "  " + detail : "");
      })
      .join("")
  );
}
export function display(token: Token, result: Reply, length = defaultIdLength) {
  if (!result.ok)
    return {
      kind: "error",
      text: diagnostic(result.error, length) + ("effects" in result ? describe(result.effects, length) : ""),
    };
  if ("effects" in result) {
    const { outcome, data } = result.value;
    const fields: string[] = [outcome];
    if ("key" in data) fields.push(data.key, setting(data.value, length));
    if ("nodeId" in data) {
      const created =
        result.effects.state === "confirmed" &&
        result.effects.changes.some((e) => e.type === "node.created" && e.nodeId === data.nodeId);
      fields.push("@" + (created ? data.nodeId : data.nodeId.slice(0, length)));
    }
    if ("resourceId" in data) fields.push("resource " + data.resourceId.slice(0, length));
    if ("chromeTabId" in data) fields.push("tab " + data.chromeTabId);
    if ("windowId" in data) fields.push("window " + data.windowId);
    return { kind: "success", text: fields.join("  ") };
  }
  return { kind: "query", text: render(token, result.value, length) };
}
export class CliSession {
  #cwd: ParentRef = ROOT;
  #idLength = defaultIdLength;
  get prompt() {
    return locator(this.#cwd, this.#idLength);
  }
  #queue = new SerialQueue();
  constructor(private transport: typeof send = send) {}
  get cwd() {
    return this.#cwd;
  }
  submit(source: string) {
    return this.#queue.run(async () => {
      try {
        const item = invocation(source, this.#cwd);
        if (item.kind === "empty") return { kind: "empty", text: "" };
        if (item.kind === "help") return item;
        const { result, cwd, displayIdLength } = await this.transport(
          item.request,
          this.#cwd,
          item.implicitCwd,
        );
        if (cwd) this.#cwd = cwd;
        if (displayIdLength !== undefined) this.#idLength = displayIdLength;
        if (item.token === "cd" && result.ok) this.#cwd = result.value as ParentRef;
        return display(item.token, result, item.full ? fullIdLength : this.#idLength);
      } catch (error) {
        if (error instanceof TransportLoss) {
          // Recovery reads are never a replay of the user's invocation.
          const cwd = this.#cwd;
          const refreshed = await this.transport<"validateCwd">(
            { intent: "validateCwd", args: { cwd } },
            cwd,
          ).catch(() => undefined);
          if (refreshed?.result.ok) this.#cwd = refreshed.result.value;
          return {
            kind: "error",
            text: "Response lost. Outcome unknown. Inspect current state before retrying.",
          };
        }
        return { kind: "error", text: diagnostic(asError(error, "CLI"), this.#idLength) };
      }
    });
  }
}
