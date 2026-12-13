// Windows aggregate. Run with npm from a clean commit and a primed local cache.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { release } from "node:os";
import assert from "node:assert/strict";

const runtime = resolve(".agent/runtime");
const npm = process.env.npm_execpath;
const exec = (bin, ...args) => execFileSync(bin, args, { encoding: "utf8", windowsHide: true }).trimEnd();
const git = (...args) => exec("git", ...args);
assert.ok(npm, "Use npm run verify:stage10");
assert.equal(git("status", "--porcelain"), "", "Commit changes before collecting final evidence");
const report = {
  runId: randomUUID(),
  start: new Date().toISOString(),
  command: "npm.cmd run verify:stage10",
  branch: git("branch", "--show-current"),
  revision: git("rev-parse", "HEAD"),
  dirty: false,
  platform: [process.platform, release(), process.arch],
  node: process.version,
  npm: exec(process.execPath, npm, "--version"),
  git: git("--version"),
  pythonAndPillow: exec(
    "python.exe",
    "-B",
    "-c",
    "import platform,PIL;print(platform.python_version(),PIL.__version__)",
  ),
  dependencies: JSON.parse(readFileSync("package.json", "utf8")).devDependencies,
  fixtures: "loopback 8788, ephemeral CDP ports, temporary Chromium profiles, private Win32 desktop",
  steps: [],
  status: "FAIL",
};
mkdirSync(runtime, { recursive: true });
const clean = mkdtempSync(join(runtime, "verify-"));
const inside = (path) => join(clean, path);
const results = inside(".agent/runtime");
const destination = join(runtime, "verification.json");
const hash = (path) =>
  createHash("sha256")
    .update(readFileSync(inside(path)))
    .digest("hex");
function distHash() {
  const h = createHash("sha256");
  for (const f of readdirSync(inside("dist"), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) =>
      join(e.parentPath, e.name)
        .slice(clean.length + 1)
        .replaceAll("\\", "/"),
    )
    .sort()) {
    h.update(f).update(hash(f));
  }
  return h.digest("hex");
}
function step(gate, script, check = () => ({})) {
  const args =
    script === "ci" ? ["ci", "--offline", "--ignore-scripts", "--no-audit", "--no-fund"] : ["run", script];
  const item = { gate, command: "npm.cmd " + args.join(" "), start: new Date().toISOString(), status: "FAIL" };
  report.steps.push(item);
  const result = spawnSync(process.execPath, [npm, "--prefix", clean, ...args], {
    cwd: clean,
    timeout: 210000,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 4000000,
    env: {
      ...process.env,
      npm_config_cache: join(runtime, "npm-cache"),
      npm_config_offline: "true",
      npm_config_update_notifier: "false",
      NO_COLOR: "1",
    },
  });
  const output = result.stdout ?? "";
  item.exit = result.status;
  if (result.status !== 0) console.error(output, result.stderr);
  if (result.error) throw result.error;
  assert.equal(result.status, 0, item.command);
  const browser = output.match(/Chrome\/[\d.]+ (?:headless|headed)/)?.[0];
  if (browser) item.browser = browser;
  Object.assign(item, check(output));
  item.status = "PASS";
  console.log("PASS", gate, script, item.count ?? "", browser ?? "");
  return item;
}
function tests(output) {
  const lines = [...output.matchAll(/^✔ (.+) \([\d.]+ms\)\r?$/gm)].map((m) => m[1]);
  const count = Number(output.match(/ℹ tests (\d+)/)?.[1]);
  assert.ok(count > 0);
  assert.equal(lines.length, count);
  assert.equal(Number(output.match(/ℹ pass (\d+)/)?.[1]), count);
  for (const k of ["fail", "skipped", "cancelled", "todo"]) assert.ok(output.includes("ℹ " + k + " 0"));
  return { count, passed: lines, skipped: 0 };
}
function browserReport(name, count) {
  return () => {
    const data = JSON.parse(readFileSync(join(results, name + "-report.json"), "utf8"), (k, v) =>
      k === "fileUrl" ? "file:///<fixture>" : v,
    );
    const passed = data.results ?? data.steps ?? data.checks;
    assert.equal(data.status, "PASS");
    assert.equal(passed.length, count);
    for (const v of passed) if (typeof v !== "string") assert.equal(v.status, "PASS");
    return { count, passed };
  };
}

try {
  // Only tracked sources, excluding dist, local dependencies and previous reports in runtime.
  for (const f of git("ls-files", "-z").split("\0").filter(Boolean)) {
    mkdirSync(dirname(inside(f)), { recursive: true });
    copyFileSync(f, inside(f));
  }
  report.lockSha256 = hash("package-lock.json");
  step("S10.E9", "ci");
  step("S10.E9", "typecheck");
  step("S10.E5", "build");
  const first = distHash();
  step("Core 1-3", "test:core", tests);
  step("4/5/8/9", "test:stages45", tests);
  const stage = step("10A/B/C/D/E5, AUDIT-01–05, ID-G01–06/08", "test:stage10", tests);
  for (const id of [
    "AUDIT-01",
    "AUDIT-02",
    "AUDIT-03",
    "AUDIT-04",
    "AUDIT-05:",
    "ID-G01",
    "ID-G02",
    "ID-G03",
    "ID-G05",
    "ID-G06",
  ]) {
    assert.ok(
      stage.passed.some((name) => name.startsWith(id)),
      "Missing regression " + id,
    );
  }
  assert.equal(distHash(), first, "Rebuilt extension differs");
  report.distSha256 = first;
  report.parserSha256 = hash("dist/language/generated.js");
  step("S10.E5", "prototype:parser", (out) => {
    const result = tests(out);
    assert.ok(out.includes("PASS static MV3 UTF-16"));
    return { ...result, staticMV3: true };
  });
  step("S10.E6", "prototype:hosts", (out) => {
    assert.ok(out.includes("PASS host probe"));
    return { observations: out.slice(out.indexOf("PASS static")).trim().split(/\r?\n/) };
  });
  step("G0-6 L0-5", "acceptance:stage7", browserReport("stage7-acceptance", 13));
  step("S8.1-3 S9.1-5", "acceptance:stage89", browserReport("stage89-acceptance", 8));
  step("S10.E6 H-G01-07 H-G09-14", "acceptance:stage10", browserReport("stage10", 25));
  step("H-G08", "acceptance:cold", (out) => {
    assert.ok(out.includes("PASS H-G08"));
    const inventories = JSON.parse(readFileSync(join(results, "cold-report.json"), "utf8"));
    assert.equal(inventories.length, 2);
    return { inventories };
  });
  step("G7", "acceptance:human", browserReport("human-acceptance", 6));
  step("S10.E6 Win32 C/W", "acceptance:native", browserReport("native", 6));
  const original = step("AUDIT-01–03 supplied probes", "test:original-probes", tests);
  assert.equal(original.count, 3);
  step("ID-G04–09 real migration and restart", "acceptance:migration", browserReport("migration", 11));
  for (const name of ["window.png", "workspace.png"]) copyFileSync(join(results, name), join(runtime, name));
  assert.equal(git("rev-parse", "HEAD"), report.revision);
  assert.equal(git("status", "--porcelain"), "");
  report.status = "PASS";
} catch (error) {
  report.failure = error.message;
  throw error;
} finally {
  report.end = new Date().toISOString();
  writeFileSync(destination, JSON.stringify(report, null, 2) + "\n");
  console.log(report.status, report.revision, ".agent/runtime/verification.json");
  if (dirname(clean) === runtime && clean.startsWith(join(runtime, "verify-")))
    rmSync(clean, { recursive: true, force: true, maxRetries: 5 });
}
