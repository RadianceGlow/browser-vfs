import { CliSession, locator } from "../cli/session.js";
import { commands } from "../cli/commands.js";
import { visibleText } from "../language/lexer.js";
import { launchWindow } from "../interaction/client.js";

const cli = new CliSession();
const form = document.querySelector<HTMLFormElement>("#prompt")!;
const source = document.querySelector<HTMLTextAreaElement>("#source")!;
const screen = document.querySelector<HTMLElement>("#screen")!;
const history = document.querySelector<HTMLElement>("#history")!;
const cwd = document.querySelector<HTMLElement>("#cwd")!;
const status = document.querySelector<HTMLElement>("#status")!;
const lines: string[] = [];
let cursor = 0;
let draft = "";
let pending = 0;

function follow() {
  screen.scrollTop = screen.scrollHeight;
}
function edit(text: string) {
  source.value = text;
  source.setSelectionRange(text.length, text.length);
  follow();
}
function echo(text: string) {
  const command = document.createElement("pre");
  const prefix = document.createElement("span");
  prefix.className = "prefix";
  const path = document.createElement("span");
  path.className = "path";
  path.textContent = cwd.textContent;
  path.title = cwd.title;
  prefix.append("vfs:", path, "$ ");
  command.append(prefix, visibleText(text));
  return command;
}
function recall(step: number) {
  if (cursor === lines.length) draft = source.value;
  cursor = Math.max(0, Math.min(lines.length, cursor + step));
  edit(lines[cursor] ?? draft);
}

document.querySelector("#launch")!.addEventListener("click", () => {
  void launchWindow(location.pathname === "/ui/workspace.html").catch(() => {
    status.textContent = "Workspace launch could not be confirmed.";
    follow();
  });
});
screen.addEventListener("click", () => {
  if (getSelection()?.isCollapsed) source.focus({ preventScroll: true });
});
source.addEventListener("input", () => {
  if (!pending) status.textContent = "";
  follow();
});
source.addEventListener("keydown", (event) => {
  if (event.isComposing || event.shiftKey || event.altKey || event.metaKey) return;
  const { key, ctrlKey } = event;
  const { value, selectionStart: start, selectionEnd: end } = source;
  if (ctrlKey) {
    if (key === "l") {
      history.replaceChildren();
      if (!pending) status.textContent = "";
    } else if (key === "u") {
      source.setRangeText("", 0, end, "start");
    } else if (key === "c" && start === end && getSelection()?.isCollapsed && value) {
      history.append(echo(value + "^C"));
      cursor = lines.length;
      edit("");
    } else return;
  } else if (key === "Enter") {
    form.requestSubmit();
  } else if (key === "ArrowUp" && start === end && !value.slice(0, start).includes("\n")) {
    recall(-1);
  } else if (key === "ArrowDown" && start === end && !value.slice(end).includes("\n")) {
    recall(1);
  } else if (key === "Tab" && start === end && end === value.length && /^[a-z]+$/.test(value)) {
    const matches = Object.keys(commands).filter((name) => name.startsWith(value));
    if (matches.length === 0) return;
    if (matches.length === 1) {
      edit(matches[0] + " ");
      status.textContent = "";
    } else {
      status.textContent = matches.join("  ");
      follow();
    }
  } else return;
  event.preventDefault();
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const line = source.value;
  if (!line) {
    cursor = lines.length;
    edit("");
    return;
  }
  if (lines.at(-1) !== line) lines.push(line);
  cursor = lines.length;
  const command = echo(line);
  edit("");
  pending++;
  status.textContent = "Running";
  const output = await cli.submit(line);
  if (--pending === 0) status.textContent = "";
  if (output.kind === "empty") return;
  const section = document.createElement("section");
  const result = document.createElement("pre");
  result.className = output.kind;
  result.textContent = output.text;
  section.append(command, result);
  history.append(section);
  cwd.title = locator(cli.cwd);
  cwd.textContent = cli.prompt;
  follow();
});
source.dataset.ready = "true";
source.focus();
