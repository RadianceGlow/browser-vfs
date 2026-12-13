// Keep the supplied independent tests byte-for-byte in the evidence folder.
// Run their unmodified source with the relative import base it expects.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

function original(path, digest) {
  const input = readFileSync(path, "utf8").replaceAll("\r\n", "\n");
  assert.equal(createHash("sha256").update(input).digest("hex"), digest);
  return input;
}
original(
  "tests/stage10/reaudit-observation.test.mjs",
  "9bdcd1d76affb8810a3cc61a2bddbeb4547be46fbbbc259e942df651a0460f87",
);
const input = original(
  "review-evidence/second-review/original-probes/STAGE10E_AUDIT_TESTS.mjs",
  "0a5e62b631b33250b38fa1709f29139a2db4dd7aad951ed26b967181d5c7d9f8",
);
const result = spawnSync(process.execPath, ["--input-type=module", "-"], {
  cwd: "tests/stage10",
  input,
  stdio: ["pipe", "inherit", "inherit"],
  windowsHide: true,
  timeout: 30000,
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
