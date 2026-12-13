import { lex } from "../language/lexer.js";
import type { Position, Request, Target } from "../protocol/api.js";
import { configFor, settings } from "../config/registry.js";
import { defaultIdLength, fullIdLength } from "../domain/settings.js";
import { fail } from "../protocol/errors.js";
import type { ParentRef } from "../domain/types.js";

const order = ["--first", "--last"];
const definition = (usage: string, hint: string, counts: number[], flags: string[] = []) => ({
  usage,
  hint,
  counts,
  flags,
});
export const commands = {
  pwd: definition("", "Show the current working directory.", [0]),
  cd: definition("TARGET", "Use one location as this document's working directory.", [1]),
  resolve: definition("EXPR", "List all final candidates, including an empty set.", [1]),
  ls: definition("[TARGET]", "List physical children. Defaults to the working directory.", [0, 1]),
  tree: definition(
    "[TARGET]",
    "Show the physical subtree, including its root. Defaults to the working directory.",
    [0, 1],
  ),
  stat: definition("TARGET", "Inspect one ordinary node, its resource and current tab.", [1]),
  touch: definition("CREATION_TARGET", "Create a node. A trailing slash creates an unnamed child.", [1]),
  name: definition("TARGET NAME", "Set or replace the node's name. Duplicates are allowed.", [2]),
  unname: definition("TARGET", "Remove its name without deleting the node.", [1]),
  mv: definition(
    "TARGET PARENT [--reorder (PREV NEXT | --first | --last)]",
    "Move to the end or between adjacent siblings of the destination.",
    [2],
    ["--reorder", ...order],
  ),
  reorder: definition(
    "TARGET (PREV NEXT | --first | --last)",
    "Place between adjacent siblings or at either end.",
    [3],
    order,
  ),
  attach: definition("TARGET URL", "Attach an exact recovery string without opening a tab.", [2]),
  detach: definition("TARGET", "Close and remove the resource, preserving the node.", [1]),
  open: definition("TARGET", "Ensure the attached resource has a live tab.", [1]),
  close: definition("TARGET", "Close the tab and retain the resource.", [1]),
  goto: definition("TARGET", "Activate a live tab and focus its window.", [1]),
  rm: definition(
    "[-r | --recursive] TARGET",
    "Remove a leaf or, with the flag, its entire subtree and tabs.",
    [1],
    ["-r", "--recursive"],
  ),
  splice: definition("TARGET", "Delete only this node and promote its children in place.", [1]),
  config: definition(
    "[" + settings.map((s) => s.usage).join(" | ") + "]",
    `List, read or set the parent for new tabs or the ID prefix length (1–${fullIdLength}, default ${defaultIdLength}).`,
    [0, 1, 2],
  ),
};
export type Token = keyof typeof commands;
export type Invocation =
  | { kind: "empty" }
  | { kind: "help"; text: string }
  | { kind: "request"; request: Request; token: Token; implicitCwd: boolean; full: boolean };

export function invocation(source: string, cwd: ParentRef): Invocation {
  const [first, ...tail] = lex(source).tokens.map((t) => t.value);
  if (first === undefined) return { kind: "empty" };
  if (!Object.hasOwn(commands, first)) fail("command.unknown", { token: first });
  const command = first as Token,
    def = commands[command];
  const options: string[] = [],
    args: string[] = [];
  let scanning = true;
  for (const option of tail) {
    if (scanning && option === "--") {
      scanning = false;
      continue;
    }
    if (!scanning || !option.startsWith("-")) {
      args.push(option);
      continue;
    }
    if (option !== "--help" && option !== "--full" && !def.flags.includes(option))
      fail("command.unknown_option", { command, option });
    options.push(option === "-r" ? "--recursive" : option);
  }
  if (options.includes("--help")) {
    if (tail.length !== 1) fail("command.invalid_help_usage", { command });
    return {
      kind: "help",
      text:
        [command, "[--full]", def.usage].filter(Boolean).join(" ") +
        "\n" +
        def.hint +
        "\n--full  Show complete IDs for this command.",
    };
  }
  for (const [i, option] of options.entries())
    if (options.indexOf(option) < i) fail("command.duplicate_option", { command, option });
  const edge = order.filter((x) => options.includes(x));
  if (edge.length > 1) fail("command.conflicting_options", { command, options: edge });
  const moving = options.includes("--reorder");
  if (command === "mv" && edge.length && !moving)
    fail("command.missing_option_dependency", { command, option: edge[0]!, requires: "--reorder" });
  const expected =
    command === "mv" && moving && !edge.length ? [4] : command === "reorder" && edge.length ? [1] : def.counts;
  if (!expected.includes(args.length))
    fail("command.invalid_arity", { command, expected, actual: args.length });
  const invalid = (role: string): never => fail("command.invalid_argument", { command, role });
  function at(expression: string, role = "TARGET"): Target {
    if (!expression) invalid(role);
    return { kind: "address", expression, cwd };
  }
  const a = args[0]!,
    b = args[1]!;
  function position(i: number): Position {
    if (edge.length) return { kind: edge[0] === "--first" ? "first" : "last" };
    if (command === "mv" && !moving) return { kind: "last" };
    return { kind: "between", prev: at(args[i]!, "PREV"), next: at(args[i + 1]!, "NEXT") };
  }
  function build(): Request {
    switch (command) {
      case "pwd":
        return { intent: "validateCwd", args: { cwd } };
      case "cd":
        return { intent: "resolveUnique", args: { target: at(a) } };
      case "resolve":
        return { intent: "resolveCandidates", args: { expression: a || invalid("EXPR"), cwd } };
      case "ls":
      case "tree":
        return {
          intent: command === "ls" ? "listChildren" : "readSubtree",
          args: { container: args.length ? at(a) : { kind: "identity", target: cwd } },
        };
      case "stat":
        return { intent: "readNode", args: { target: at(a) } };
      case "touch": {
        if (!a || a.includes("//")) invalid("CREATION_TARGET");
        const slash = a.lastIndexOf("/"),
          value = a.slice(slash + 1);
        const parent = slash < 0 ? "." : a.slice(0, slash) || "/";
        return {
          intent: "createNode",
          args: { parent: at(parent, "PARENT"), name: value ? { kind: "named", value } : { kind: "unnamed" } },
        };
      }
      case "name":
        return { intent: "setName", args: { target: at(a), name: b } };
      case "unname":
        return { intent: "removeName", args: { target: at(a) } };
      case "mv":
        return { intent: "moveNode", args: { target: at(a), parent: at(b, "PARENT"), position: position(2) } };
      case "reorder":
        return { intent: "reorderNode", args: { target: at(a), position: position(1) } };
      case "rm":
        return { intent: "removeNode", args: { target: at(a), recursive: options.includes("--recursive") } };
      case "splice":
        return { intent: "spliceNode", args: { target: at(a) } };
      case "attach":
        return { intent: "attachResource", args: { target: at(a), restoreUrl: b } };
      case "detach":
        return { intent: "detachResource", args: { target: at(a) } };
      case "open":
        return { intent: "ensureLive", args: { target: at(a) } };
      case "close":
        return { intent: "ensureDormant", args: { target: at(a) } };
      case "goto":
        return { intent: "activateRuntime", args: { target: at(a) } };
      case "config": {
        if (!args.length) return { intent: "listConfig", args: {} };
        const entry = configFor(a);
        if (args.length === 1) return { intent: "getConfig", args: { key: entry.key } };
        return { intent: "setConfig", args: entry.parse(b, at) };
      }
    }
  }
  return {
    kind: "request",
    request: build(),
    token: command,
    full: options.includes("--full"),
    implicitCwd: (command === "ls" || command === "tree") && !args.length,
  };
}
