import { nativeBrowser } from "./native.mjs";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { browserSession, CdpSession, listTargets } from "./cdp.mjs";

const root = resolve(import.meta.dirname, "../..");
const runtime = join(root, ".agent/runtime");
const owned = new Set(),
  children = new Set();
export function profile() {
  mkdirSync(runtime, { recursive: true });
  const p = mkdtempSync(join(runtime, "profile-"));
  owned.add(p);
  return p;
}
export function cleanup(p) {
  if (owned.has(p)) {
    rmSync(p, { force: true, recursive: true, maxRetries: 8, retryDelay: 150 });
    owned.delete(p);
  }
}
process.on("exit", () => {
  for (const child of children) child.kill();
});
export async function until(label, read, ms = 12000) {
  const deadline = Date.now() + ms;
  let error;
  do {
    try {
      const v = await read();
      if (v) return v;
    } catch (e) {
      error = e;
    }
    await sleep(80);
  } while (Date.now() < deadline);
  throw Error("Timeout " + label + ": " + (error?.message ?? "no matching target"));
}
export async function connect(port, match) {
  const target = await until("CDP target", async () => (await listTargets(port)).find(match));
  return new CdpSession(target.webSocketDebuggerUrl).connect();
}
export async function launch(p, { extension = join(root, "dist"), headed = false, extra = [] } = {}) {
  if (!owned.has(p)) throw Error("Use an isolated test profile");
  const bin =
    process.env.BROWSER_VFS_CHROME ||
    (process.platform === "win32"
      ? join(process.env.LOCALAPPDATA, "ms-playwright/chromium-1254/chrome-win64/chrome.exe")
      : "/usr/bin/chromium");
  if (!existsSync(bin)) throw Error("Set BROWSER_VFS_CHROME to a local extension-capable Chromium executable");
  const entry = JSON.parse(readFileSync(join(extension, "manifest.json"), "utf8")).background.service_worker;
  const args = [
    ...(headed ? [] : ["--headless=new"]),
    "--user-data-dir=" + p,
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-sync",
    "--disable-extensions-except=" + extension,
    "--load-extension=" + extension,
    ...extra,
    ...(extra.some((x) => x.startsWith("--app=") || x === "--restore-last-session") ? [] : ["about:blank"]),
  ];
  const chrome =
    headed && process.platform === "win32"
      ? nativeBrowser(bin, args)
      : spawn(bin, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  children.add(chrome);
  let log = "";
  chrome.on("error", (e) => (log += e.message));
  chrome.once("exit", () => children.delete(chrome));
  chrome.stderr.on("data", (x) => (log = (log + x).slice(-1600)));
  let port;
  async function stop() {
    if (!children.has(chrome)) return;
    try {
      const b = await browserSession(port);
      try {
        await b.send("Browser.close");
      } finally {
        b.close();
      }
    } catch {}
    await until("Chromium exit", () => !children.has(chrome), 4000).catch(() => chrome.kill());
    await until("Chromium cleanup", () => !children.has(chrome), 3000);
  }
  try {
    const target = await until(
      "MV3 service worker",
      async () => {
        port = Number(readFileSync(join(p, "DevToolsActivePort"), "utf8").split("\n")[0]);
        return (await listTargets(port)).find(
          (t) =>
            t.type === "service_worker" &&
            t.url.startsWith("chrome-extension://") &&
            t.url.endsWith("/" + entry),
        );
      },
      16000,
    );
    const id = new URL(target.url).hostname;
    const version = await (
      await fetch("http://127.0.0.1:" + port + "/json/version", { signal: AbortSignal.timeout(4000) })
    ).json();
    console.log(version.Browser, headed ? "headed" : "headless");
    return { chrome, port, id, stop, version: version.Browser };
  } catch (e) {
    chrome.kill();
    await until("failed launch exit", () => !children.has(chrome), 3000);
    throw Error(e.message + " " + log);
  }
}
