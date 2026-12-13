import test from "node:test";
import assert from "node:assert/strict";
import {
  encodeNodeId,
  decodeNodeId,
  isCanonicalNodeId,
  isCanonicalUlid,
  createNodeId,
} from "../../dist/domain/ulid.js";
import { ROOT } from "../../dist/domain/types.js";
import { TreeService } from "../../dist/admission/tree-service.js";
import { VfsCoreService } from "../../dist/vfs/core-service.js";
import { resolveOne } from "../../dist/addressing/resolver.js";
import { validError, fault } from "../../dist/protocol/errors.js";
import { validRequest, validReply, envelope } from "../../dist/protocol/api.js";
import { is } from "../../dist/protocol/schema.js";
import { CliSession, display } from "../../dist/cli/session.js";
import { setup } from "./fixture.mjs";

const u = "01K4B6YVBJ7F6CQJDCAMQEVXK2",
  n = "7F6CQJDCAMQEVXK201K4B6YVBJ";
const randomOnly = "Z" + n.slice(1);
const ref = (nodeId) => ({ kind: "node", nodeId });
test("ID-G01 vectors, timestamp bounds, 80 random bits and strict alphabets", (t) => {
  assert.equal(encodeNodeId(u), n);
  assert.equal(decodeNodeId(n), u);
  assert.ok(!isCanonicalNodeId(u) && !isCanonicalUlid(randomOnly));
  for (const bad of [
    "",
    n + "\n",
    n + " ",
    n.slice(1),
    n.toLowerCase(),
    ...["I", "L", "O", "U", "!"].map((c) => c + n.slice(1)),
    n.slice(0, 16) + "8" + n.slice(17),
  ]) {
    assert.equal(isCanonicalNodeId(bad), false, bad);
    assert.throws(() => decodeNodeId(bad));
  }
  for (const bad of [u + "\n", u.toLowerCase(), randomOnly]) assert.throws(() => encodeNodeId(bad));
  for (const time of [-1, 0x1000000000000, 0.5, NaN]) assert.throws(() => createNodeId(time));
  for (let high = 0; high <= 7; high++) assert.equal(createNodeId(high * 2 ** 45)[16], String(high));
  assert.equal(createNodeId(0).slice(16), "0000000000");
  assert.equal(createNodeId(2 ** 48 - 1).slice(16), "7ZZZZZZZZZ");
  assert.equal(new Set(Array.from({ length: 512 }, () => createNodeId(42))).size, 512);
  let bit = 0;
  t.mock.method(crypto, "getRandomValues", (bytes) => {
    assert.equal(bytes.length, 10);
    bytes[bit >> 3] = 128 >> (bit % 8);
    return bytes;
  });
  const variants = new Set();
  for (; bit < 80; bit++) variants.add(createNodeId(42).slice(0, 16));
  assert.equal(variants.size, 80);
  assert.ok(!variants.has("0".repeat(16)));
});
test("ID-G01 seeded 413 round trips preserve whole ULID components", () => {
  let seed = 413;
  const digit = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 27;
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  for (let i = 0; i < 2500; i++) {
    const standard = String(digit() % 8) + Array.from({ length: 25 }, () => alphabet[digit()]).join("");
    const node = encodeNodeId(standard);
    assert.equal(node, standard.slice(10) + standard.slice(0, 10));
    assert.equal(decodeNodeId(node), standard);
  }
});
test("ID-G02 Core, explicit and automatic creation distinguish Node and Resource roles", async (t) => {
  const f = setup();
  let seq = 0;
  t.mock.method(crypto, "getRandomValues", (bytes) => {
    bytes.fill(255);
    bytes[9] = seq++;
    return bytes;
  });
  const a = await new VfsCoreService(f.durable).execute({ type: "<V1>", parent: ROOT });
  const b = (await f.run("touch b")).value.data.nodeId;
  const c = await new TreeService(f.durable).admit(ROOT, { id: 1, url: "about:blank" });
  for (const id of [a, b, c.nodeId]) assert.ok(isCanonicalNodeId(id) && !isCanonicalUlid(id));
  for (const id of [c.resourceId, (await f.run("attach b about:blank")).value.data.resourceId])
    assert.ok(isCanonicalUlid(id) && !isCanonicalNodeId(id));
  let operation;
  const create = chrome.tabs.create;
  chrome.tabs.create = async (args) => {
    operation = Object.keys((await f.session.read()).pendingMaterializations)[0];
    return create(args);
  };
  assert.ok((await f.run("open b")).ok);
  assert.ok(isCanonicalUlid(operation) && !isCanonicalNodeId(operation));
});
test("ID-G02 protocol roles for requests, references, effects, candidates, anchors and config", () => {
  for (const [nodeId, resourceId, valid] of [
    [randomOnly, u, true],
    [u, randomOnly, false],
  ]) {
    const parent = ref(nodeId);
    assert.equal(is(envelope, { requestId: resourceId, request: {} }), valid);
    assert.equal(
      validRequest({
        intent: "setConfig",
        args: { key: "admission.parent", value: { kind: "identity", target: parent } },
      }),
      valid,
    );
    assert.equal(validError(fault("address.id_ambiguous", { prefix: "Z", candidates: [nodeId] })), valid);
    assert.equal(
      validError(
        fault("conflict.slot_changed", { nodeId: randomOnly, anchors: { left: nodeId, right: null } }),
      ),
      valid,
    );
    assert.equal(validError(fault("runtime.not_live", { resourceId })), valid);
    assert.equal(
      validReply("attachResource", {
        ok: true,
        value: { outcome: "applied", data: { nodeId: randomOnly, resourceId: u } },
        effects: { state: "confirmed", changes: [{ type: "resource.attached", nodeId, resourceId }] },
      }),
      valid,
    );
  }
});
test("ID-G03/04 global collisions, constrained traversal and canonical display without legacy fallback", async () => {
  const f = setup();
  const second = n.slice(0, 15) + "Z" + n.slice(16);
  await f.durable.mutate((s) => ({
    ...s,
    nodes: Object.fromEntries(
      [n, second, randomOnly].map((id, i) => [
        id,
        { id, parent: i === 1 ? ref(n) : ROOT, createdAt: 1, orderKey: i },
      ]),
    ),
    addressBindings: { [n]: { nodeId: n, name: "barrier" } },
  }));
  const state = await f.durable.read();
  assert.equal(resolveOne(state, "@" + randomOnly.slice(0, 6).toLowerCase()).nodeId, randomOnly);
  assert.equal(resolveOne(state, "@" + n).nodeId, n);
  assert.equal(resolveOne(state, "barrier/@" + second).nodeId, second);
  for (const input of ["@7F6CQJ", "barrier/@7F6CQJ"])
    assert.throws(() => resolveOne(state, input), { code: "EAMBIGUOUS" });
  for (const input of ["@" + u, "@" + decodeNodeId(randomOnly), "/@" + second])
    assert.throws(() => resolveOne(state, input), { code: "ENOENT" });
  const cli = new CliSession(f.send);
  const run = async (line) => (await cli.submit(line)).text;
  const short = "@" + randomOnly.slice(0, 6);
  assert.equal(await run("cd " + short), short);
  assert.equal(await run("pwd --full"), "@" + randomOnly);
  for (const line of ["ls /", "tree /", "stat .", "resolve ."]) {
    assert.ok((await run(line)).includes(short));
    assert.ok((await run(line + " --full")).includes("@" + randomOnly));
  }
  assert.ok((await run("stat @7F6CQJ")).includes('["7F6CQJ","7F6CQJ"]'));
  assert.ok((await run("stat @7F6CQJ --full")).includes(second));
  const error = {
    ok: false,
    error: fault("tree.node_missing", { nodeId: n }),
    effects: { state: "confirmed", changes: [{ type: "node.deleted", nodeId: n }] },
  };
  for (const len of [1, 6, 26]) assert.ok(display("rm", error, len).text.endsWith("@" + n.slice(0, len)));
});
