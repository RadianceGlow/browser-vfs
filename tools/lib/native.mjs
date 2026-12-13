import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
export function nativeBrowser(bin, args) {
  if (process.platform !== "win32") throw Error("Use the X11 harness on Linux");
  const proc = spawn("python.exe", ["-B", "tools/lib/desktop.py", bin, ...args], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const lines = createInterface({ input: proc.stdout });
  proc.input = (...args) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Native input timeout " + args[0])), 3000);
      lines.once("line", (line) => {
        clearTimeout(timer);
        const response = JSON.parse(line);
        if (response.error) reject(Error(response.error));
        else resolve(response.result);
      });
      proc.stdin.write(JSON.stringify(args) + "\n");
    });
  proc.stdin.on("error", () => {});
  return proc;
}
