import { generate } from "./generate.mjs";
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });
execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "tsconfig.json"], {
  stdio: "inherit",
  timeout: 60000,
});
cpSync("public", "dist", { recursive: true });
writeFileSync("dist/language/generated.js", generate());
cpSync("node_modules/valibot/dist/index.mjs", "dist/protocol/schema.js");
cpSync("node_modules/valibot/LICENSE.md", "dist/protocol/valibot-LICENSE.md");
