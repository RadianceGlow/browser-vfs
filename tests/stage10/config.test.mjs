import assert from "node:assert/strict";
import test from "node:test";
import { invocation } from "../../dist/cli/commands.js";
import { configRegistry } from "../../dist/config/registry.js";
import { ROOT } from "../../dist/domain/types.js";
import { validRequest, validReply } from "../../dist/protocol/api.js";
import { plan } from "../../dist/workflow/plan.js";
import { setup } from "./fixture.mjs";

test("AUDIT-04 registry drives global defaults, help, list/get, set and change effects", async () => {
  const f = setup();
  const defaults = [
    { key: "admission.parent", value: ROOT },
    { key: "display.idLength", value: 6 },
  ];
  assert.deepEqual(
    Object.keys(configRegistry),
    defaults.map(({ key }) => key),
  );
  assert.deepEqual((await f.run("config")).value, defaults);
  const id = (await f.run("touch example")).value.data.nodeId;
  const help = invocation("config --help", ROOT).text;
  for (const initial of defaults) {
    const { key } = initial;
    const setting = configRegistry[key];
    assert.equal(setting.scope, "global");
    assert.equal(setting.storage, "durable");
    assert.deepEqual(setting.defaultValue, initial.value);
    assert.ok(help.includes(setting.usage));
    assert.deepEqual((await f.run("config " + key)).value, initial);
    const [raw, value] = key === "admission.parent" ? ["example", { kind: "node", nodeId: id }] : ["12", 12];
    const line = "config " + key + " " + raw;
    assert.ok(validRequest(invocation(line, ROOT).request));
    const write = await f.run(line);
    assert.deepEqual(write.value.data, { key, value });
    assert.deepEqual(write.effects, { state: "confirmed", changes: [{ type: "config.changed", key, value }] });
    assert.deepEqual((await f.run(line)).effects, { state: "none" });
    assert.deepEqual((await f.run("config " + key)).value, { key, value });
    assert.deepEqual(setting.read(await f.durable.read()), { key, value });
  }
  const removed = await f.run("rm example");
  assert.ok(
    removed.effects.changes.some(
      (e) => e.type === "config.changed" && e.key === "admission.parent" && e.value.kind === "root",
    ),
  );
  assert.deepEqual((await f.run("config")).value, [defaults[0], { key: "display.idLength", value: 12 }]);
});

test("AUDIT-04 config request, response and effect schemas reject mismatched keys and values", async () => {
  const f = setup();
  const before = await f.durable.read();
  for (const key of ["__proto__", "constructor", "unknown"]) {
    assert.throws(() => invocation("config " + key, ROOT), { type: "config.unknown_key" });
    const read = await f.app.query({ intent: "getConfig", args: { key } });
    assert.equal(read.error.type, "config.unknown_key");
  }
  for (const args of [
    { key: "display.idLength", value: ROOT },
    { key: "admission.parent", value: 6 },
    { key: "display.idLength", value: 1.5 },
    { key: "display.idLength", value: "6" },
  ]) {
    const req = { intent: "setConfig", args };
    assert.equal(validRequest(req), false);
    assert.equal((await f.app.execute(req)).error.type, "config.invalid_value");
    assert.equal(validReply("getConfig", { ok: true, value: args }), false);
    assert.equal(
      validReply("setConfig", {
        ok: true,
        value: { outcome: "applied", data: { key: "display.idLength", value: 6 } },
        effects: { state: "confirmed", changes: [{ type: "config.changed", ...args }] },
      }),
      false,
    );
  }
  assert.deepEqual(await f.durable.read(), before);
});

test("AUDIT-04 admission.parent pins the resolved identity and rechecks it on commit", async () => {
  const f = setup();
  const id = (await f.run("touch target")).value.data.nodeId;
  const { request } = invocation("config admission.parent target", ROOT);
  const write = plan(await f.durable.read(), request, ROOT);
  await f.run("rm target");
  assert.notEqual((await f.run("touch target")).value.data.nodeId, id);
  const current = await f.durable.read();
  assert.throws(() => write.commit(current), {
    type: "conflict.target_changed",
    details: { target: { kind: "node", nodeId: id } },
  });
  assert.deepEqual(current.selectedAdmissionParent, ROOT);
});
