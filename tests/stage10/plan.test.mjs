import test from "node:test";
import assert from "node:assert/strict";
import { ROOT } from "../../dist/domain/types.js";
import { assertDurableState } from "../../dist/domain/invariants.js";
import { invocation } from "../../dist/cli/commands.js";
import { plan } from "../../dist/workflow/plan.js";
import { commit, Effects } from "../../dist/workflow/commit.js";
import { childrenOf } from "../../dist/vfs/tree-core.js";
function setup() {
  let state = {
    schemaVersion: 2,
    nodes: {},
    addressBindings: {},
    resources: {},
    presentation: {},
    recovery: {},
    selectedAdmissionParent: ROOT,
    displayIdLength: 6,
  };
  const prepare = (line) => plan(state, invocation(line, ROOT).request);
  function run(line) {
    const step = prepare(line);
    const { data, next, noop } = step.commit(state);
    assertDurableState(next);
    state = next;
    return { ...data, noop };
  }
  return {
    run,
    prepare,
    get state() {
      return state;
    },
  };
}
test("B2/B3/B5 named, unnamed, duplicate, ordered moves and splice", () => {
  const f = setup(),
    run = f.run;
  const a = run("touch a").nodeId,
    b = run("touch b").nodeId,
    c = run("touch c").nodeId;
  const ids = () => childrenOf(f.state, ROOT).map((n) => n.id);
  run("mv a /");
  assert.deepEqual(ids(), [b, c, a]);
  run("mv a / --reorder --first");
  assert.deepEqual(ids(), [a, b, c]);
  run("mv c / --reorder a b");
  assert.deepEqual(ids(), [a, c, b]);
  assert.ok(run("reorder c a b").noop);
  run("reorder a --last");
  run("reorder a --first");
  run("mv b a");
  assert.throws(
    () => run("mv a b"),
    (e) => e.type === "address.not_found",
  );
  assert.throws(
    () => run("mv a a/b"),
    (e) => e.type === "tree.cycle",
  );
  assert.throws(
    () => run("rm a"),
    (e) => e.type === "tree.not_empty",
  );
  run("config admission.parent a");
  run("splice a");
  assert.deepEqual(ids(), [b, c]);
  assert.deepEqual(f.state.selectedAdmissionParent, ROOT);
  run("unname b");
  assert.ok(run("unname @" + b).noop);
  run("name @" + b + " c");
  assert.throws(
    () => run("rm c"),
    (e) => e.type === "address.ambiguous",
  );
  const u = run("touch /").nodeId;
  assert.equal(f.state.addressBindings[u], undefined);
  assert.throws(
    () => run("touch ."),
    (e) => e.type === "name.invalid",
  );
});
test("D1 atomic abort and uncertain write report", async () => {
  const f = setup();
  for (const line of ["touch x", "touch p", "touch p/l", "touch p/r"]) f.run(line);
  for (const line of ["touch new", "mv x p --reorder p/l p/r", "attach x bad"]) {
    const before = structuredClone(f.state);
    for (const known of [true, false]) {
      const effects = new Effects();
      let calls = 0;
      const store = {
        async mutate(fn) {
          calls++;
          assertDurableState(fn(f.state));
          throw known ? new DOMException("abort", "AbortError") : Error("lost confirmation");
        },
      };
      await assert.rejects(
        commit(store, f.prepare(line).commit, effects),
        (e) => e.type === "persistence.commit_failed",
      );
      assert.equal(calls, 1);
      assert.deepEqual(before, f.state);
      assert.equal(effects.report().state, known ? "none" : "unknown");
    }
  }
});
test("D2 pin identity, invalid vs stale slot, stale associations and doomed membership", () => {
  const f = setup();
  for (const line of ["touch x", "touch p", "touch p/a", "touch p/b"]) f.run(line);
  assert.throws(
    () => f.prepare("mv x p --reorder p/b p/a"),
    (e) => e.type === "tree.invalid_slot",
  );
  const slot = f.prepare("mv x p --reorder p/a p/b"),
    removal = f.prepare("rm -r p"),
    pinned = f.prepare("name x z");
  f.run("touch p/new");
  f.run("reorder p/new p/a p/b");
  assert.throws(
    () => slot.commit(f.state),
    (e) => e.type === "conflict.slot_changed",
  );
  assert.throws(
    () => removal.commit(f.state),
    (e) => e.type === "conflict.target_changed",
  );
  const attached = f.prepare("attach x y");
  f.run("attach x bad");
  assert.throws(
    () => attached.commit(f.state),
    (e) => e.type === "conflict.target_changed",
  );
  f.run("rm x");
  f.run("touch x");
  assert.throws(
    () => pinned.commit(f.state),
    (e) => e.type === "conflict.target_changed",
  );
});
test("10A exact explicit strings and detach preserves owner", () => {
  const f = setup(),
    x = f.run("touch a").nodeId;
  for (const str of ["", "  ", "not a url", "http://[", "file:///a", "data:text/plain,ok", "\0"]) {
    const id = f.run("attach a " + JSON.stringify(str)).resourceId;
    assert.equal(f.state.recovery[id].restoreUrl, str);
    assert.throws(
      () => f.run("attach a url"),
      (e) => e.type === "resource.already_attached",
    );
    f.run("detach a");
    assert.ok(f.state.nodes[x]);
    assert.ok(f.run("detach a").noop);
  }
});
