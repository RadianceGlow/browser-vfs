import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registry, fault, validError } from "../../dist/protocol/errors.js";
import { validRequest, validReply } from "../../dist/protocol/api.js";
const root = { kind: "root" },
  id = "0".repeat(26);
const fields = {
  span: { start: 0, end: 1 },
  codeUnit: 31,
  command: "cd",
  actual: 1,
  expected: [1],
  options: ["--first"],
  nodeId: id,
  resourceId: id,
  chromeTabId: 1,
  parent: root,
  target: root,
  anchors: { left: null, right: id },
  reason: "reserved",
  candidates: [root],
};
const spec = readFileSync("docs/ERROR_REGISTRY.md", "utf8");
const rows = [...spec.matchAll(/^\| ([a-z_]+\.[a-z_]+) \| (\w+) \| .+；([^|]+) \|/gm)];
test("C3 exact registry coverage", () => {
  assert.equal(rows.length, 50);
  assert.deepEqual(Object.keys(registry).sort(), rows.map((r) => r[1]).sort());
});
for (const [, type, code, keys] of rows)
  test("C3 " + type, () => {
    const details = Object.fromEntries(
      keys
        .split(", ")
        .map((k) => k.split(":")[0])
        .map((k) => [k, fields[k] ?? "example"]),
    );
    if (type === "address.invalid_target_kind") details.expected = "node";
    if (type === "address.id_ambiguous") details.candidates = [id];
    const e = fault(type, details);
    assert.equal(e.code, code);
    assert.ok(validError(JSON.parse(JSON.stringify(e))));
    assert.ok(!validError({ ...e, code: "ENOSYS" }));
    for (const k in details) {
      const invalid = { ...details };
      delete invalid[k];
      assert.ok(!validError({ ...e, details: invalid }));
      assert.ok(!validError({ ...e, details: { ...details, [k]: false } }));
    }
    if (details.span) assert.ok(!validError(e, 0));
  });
test("C1 request and correlated response validation", () => {
  const target = { kind: "identity", target: root };
  assert.ok(validRequest({ intent: "resolveUnique", args: { target } }));
  for (const value of [
    null,
    {},
    { intent: "constructor", args: {} },
    { intent: "createNode", args: { parent: target } },
    { intent: "readNode", args: { target, source: "trusted" } },
    { intent: "getConfig", args: { key: "foo" } },
    { intent: "readNode", args: { target: { kind: "identity", target: { kind: "node", nodeId: "short" } } } },
  ])
    assert.ok(!validRequest(value));
  const q = { ok: true, value: root };
  assert.ok(validReply("resolveUnique", q));
  assert.ok(!validReply("resolveCandidates", q));
  const effects = { state: "none" },
    fail = { ok: false, error: fault("name.invalid", { reason: "empty" }) };
  assert.ok(validReply("readNode", fail));
  assert.ok(!validReply("createNode", fail));
  assert.ok(!validReply("readNode", { ...fail, effects }));
  assert.ok(validReply("createNode", { ...fail, effects }));
  const value = { outcome: "noop", data: { nodeId: id } };
  assert.ok(validReply("removeName", { ok: true, value, effects }));
  assert.ok(!validReply("attachResource", { ok: true, value, effects }));
  assert.ok(
    !validReply("removeName", {
      ok: true,
      value,
      effects: { state: "confirmed", changes: [{ type: "node.created", nodeId: id }] },
    }),
  );
});
