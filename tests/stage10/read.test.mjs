import test from "node:test";
import assert from "node:assert/strict";
import { readModel, effective } from "../../dist/application/read.js";
import { invocation } from "../../dist/cli/commands.js";
import { display } from "../../dist/cli/session.js";
import { ROOT } from "../../dist/domain/types.js";
import { validReply } from "../../dist/protocol/api.js";
const id = "0".repeat(26),
  child = id.slice(1) + "1",
  r = id.slice(1) + "2",
  parent = { kind: "node", nodeId: id };
const s = {
  nodes: { [id]: { id, parent: ROOT, orderKey: 0 }, [child]: { id: child, parent, orderKey: 0 } },
  resources: { [r]: { nodeId: child, resourceId: r } },
  addressBindings: { [child]: { name: "x", nodeId: child } },
  recovery: { [r]: { restoreUrl: " " } },
  presentation: {},
  selectedAdmissionParent: ROOT,
  displayIdLength: 6,
};
async function read(line, session) {
  const req = invocation(line, ROOT).request;
  const value = await readModel({ read: async () => s }, session, s, req);
  assert.ok(validReply(req.intent, { ok: true, value }));
  return value;
}
test("C2 physical children, unnamed root, canonical identity and set resolution", async () => {
  assert.equal((await read("ls")).children[0].name, null);
  assert.deepEqual(
    (await read("tree")).entries.map((x) => x.depth),
    [1, 2],
  );
  assert.deepEqual(
    (await read("tree x")).entries.map((x) => x.depth),
    [0],
  );
  assert.deepEqual(await read("resolve nope"), []);
  assert.deepEqual(await read("cd x"), { kind: "node", nodeId: child });
  assert.deepEqual(effective(s, { kind: "node", nodeId: r }), ROOT);
  for (const [input, type] of [
    ["cd missing", "not_found"],
    ["resolve @0", "id_ambiguous"],
    ["resolve @1", "id_not_found"],
    ["stat /", "invalid_target_kind"],
    ["resolve @!", "invalid"],
  ])
    await assert.rejects(read(input), (e) => e.type === "address." + type);
});
test("C2 stat read-only absent/unavailable/dormant/live", async () => {
  const before = structuredClone(s);
  assert.equal((await read("stat @" + id)).resource.kind, "absent");
  const session = { read: async () => ({ bindings: { [r]: { chromeTabId: 2 } } }) };
  for (const [query, kind] of [
    [
      async () => {
        throw Error();
      },
      "unavailable",
    ],
    [async () => [], "dormant"],
    [async () => [{ id: 2 }], "live"],
  ]) {
    globalThis.chrome = { tabs: { query } };
    assert.equal((await read("stat x", session)).resource.runtime.kind, kind);
  }
  assert.deepEqual(s, before);
});

test(
  "AUDIT-02 a stalled session read still rechecks the durable resource owner",
  { timeout: 5200 },
  async () => {
    const request = invocation("stat x", ROOT).request;
    const session = { read: () => new Promise(() => {}) };
    const observe = (current) => readModel({ read: async () => current }, session, s, request);
    const detached = { ...s, resources: {}, recovery: {} };
    const [same] = await Promise.all([
      observe(s),
      assert.rejects(observe(detached), {
        type: "conflict.target_changed",
        details: { target: { kind: "node", nodeId: child } },
      }),
    ]);
    assert.deepEqual(same.resource.runtime, { kind: "unavailable" });
    assert.equal(same.resource.resourceId, r);
  },
);

test("matching display prefixes do not collapse results or change @ prefix ambiguity", async () => {
  const outcome = { ok: true, value: [parent, { kind: "node", nodeId: child }] };
  assert.equal(display("resolve", outcome).text, "@000000\n@000000");
  assert.equal(display("resolve", outcome, 26).text, "@" + id + "\n@" + child);
  await assert.rejects(
    read("resolve @000000"),
    (e) => e.type === "address.id_ambiguous" && e.details.candidates.length === 2,
  );
  assert.deepEqual(await read("resolve @" + child), [{ kind: "node", nodeId: child }]);
});
