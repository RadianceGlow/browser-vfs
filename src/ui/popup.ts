import { ROOT, type ParentRef } from "../domain/types.js";
import { admissionParentKey, defaultIdLength } from "../domain/settings.js";
import { send, launchWindow } from "../interaction/client.js";
import { quoteArgument } from "../language/lexer.js";

const parent = document.querySelector<HTMLSelectElement>("#parentSelect")!;
const status = document.querySelector<HTMLDivElement>("#status")!;
const panel = document.querySelector<HTMLButtonElement>("#panel")!;
function failed() {
  status.textContent = "Unable to confirm the operation. Reopen to refresh.";
}
async function load() {
  const win = await chrome.windows.getCurrent();
  if (win.id !== undefined && win.type === "normal" && !win.incognito) {
    const windowId = win.id;
    panel.disabled = false;
    panel.onclick = () => {
      void chrome.sidePanel.open({ windowId }).then(() => window.close(), failed);
    };
  }
  const tree = await send<"readSubtree">({
    intent: "readSubtree",
    args: { container: { kind: "identity", target: ROOT } },
  });
  const config = await send<"getConfig">({ intent: "getConfig", args: { key: admissionParentKey } });
  if (!tree.result.ok || !config.result.ok || config.result.value.key !== admissionParentKey) return failed();
  parent.add(new Option("/ (Root)", "/"));
  for (const entry of tree.result.value.entries) {
    const name = entry.name === null ? "" : quoteArgument(entry.name) + " ";
    const shortId = entry.nodeId.slice(0, config.displayIdLength ?? defaultIdLength);
    const option = new Option(name + "@" + shortId, entry.nodeId);
    option.title = "@" + entry.nodeId;
    parent.add(option);
  }
  const selected = config.result.value.value;
  parent.value = selected.kind === "root" ? "/" : selected.nodeId;
  parent.disabled = false;
  parent.focus();
}
document.querySelector("#setParent")!.addEventListener("click", () => {
  if (!parent.value) return;
  const target: ParentRef = parent.value === "/" ? ROOT : { kind: "node", nodeId: parent.value };
  void send<"setConfig">({
    intent: "setConfig",
    args: { key: admissionParentKey, value: { kind: "identity", target } },
  }).then(({ result }) => {
    status.textContent = result.ok ? "Admission parent updated." : result.error.type;
  }, failed);
});
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-window]")) {
  button.onclick = () => void launchWindow(button.dataset.window === "new").then(() => window.close(), failed);
}
void load().catch(failed);
