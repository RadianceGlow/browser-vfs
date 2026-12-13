import { spawnSync } from "node:child_process";

const result = spawnSync(process.execPath, ["tools/acceptance.mjs"], {
  cwd: new URL("..", import.meta.url),
  env: { ...process.env, BROWSER_VFS_STAGE7: "1" },
  stdio: "inherit", timeout: 150000, windowsHide: true,
});
process.exitCode = result.status ?? 1;
