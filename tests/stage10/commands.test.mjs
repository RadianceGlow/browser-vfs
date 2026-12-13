import test from "node:test";
import assert from "node:assert/strict";
import { commands, invocation } from "../../dist/cli/commands.js";
import { validRequest } from "../../dist/protocol/api.js";
import { admissionParentKey, idLengthKey } from "../../dist/domain/settings.js";
const parse = (s) => invocation(s, { kind: "root" });
export const modes = [
  "pwd",
  "cd /",
  "resolve .",
  "ls",
  "ls /",
  "tree",
  "tree /",
  "stat a",
  "touch /",
  "touch a/",
  "touch ../a",
  "name x a",
  "unname x",
  "rm x",
  "rm -r x",
  "rm x --recursive",
  "splice x",
  "mv x /",
  "mv x / --reorder l r",
  "mv --reorder x / --last",
  "mv x / --first --reorder",
  "reorder x --first",
  "reorder x --last",
  "reorder x a b",
  'attach a ""',
  "detach a",
  "open a",
  "close a",
  "goto x",
  "config",
  "config " + admissionParentKey,
  "config " + admissionParentKey + " /",
  "config " + idLengthKey,
  "config " + idLengthKey + " 12",
];
test("B04/05/08 all command modes and standalone help", () => {
  assert.equal(Object.keys(commands).length, 19);
  assert.deepEqual(new Set(modes.map((x) => x.split(" ")[0])), new Set(Object.keys(commands)));
  for (const s of modes) {
    const plain = parse(s);
    const full = parse(s + " --full");
    assert.ok(validRequest(plain.request), s);
    assert.equal(plain.full, false);
    assert.equal(full.full, true);
    assert.deepEqual(full.request, plain.request, s);
  }
  assert.equal(parse("stat -- --full").request.args.target.expression, "--full");
  assert.equal(parse("stat -- --full").full, false);
  assert.equal(parse("rm --full -r -- -x").request.args.recursive, true);
  assert.equal(parse("config display.idLength 26").request.args.value, 26);
  for (const c of Object.keys(commands)) {
    assert.equal(parse(c + ' "--help"').kind, "help");
    assert.match(parse(c + " --help").text, /--full/);
    assert.throws(
      () => parse(c + " --help --"),
      (e) => e.type === "command.invalid_help_usage",
    );
  }
  assert.equal(parse("stat -- --help").request.args.target.expression, "--help");
  assert.equal(parse("name a -- --").request.args.name, "--");
  assert.equal(parse("touch -- -").request.args.name.value, "-");
  assert.equal(parse("touch /A/").request.args.name.kind, "unnamed");
  assert.equal(parse("touch /A").request.args.name.value, "A");
  assert.equal(parse("attach a '  '").request.args.restoreUrl, "  ");
});
for (const [kind, inputs] of Object.entries({
  "lexical.invalid_escape": ['x "\\q"'],
  "command.unknown": ['""', "TOUCH", "--help", "__proto__", "rename a b"],
  "command.unknown_option": ["rm -rr", "rm --help --bad", "stat -", "cd -r", "touch --x=1"],
  "command.invalid_help_usage": ["stat x --help", "rm -r --help", "ls --help --full"],
  "command.duplicate_option": ["rm -r x --recursive", "tree --full --full", "mv --last --first --last"],
  "command.conflicting_options": ["mv --first --last"],
  "command.missing_option_dependency": ["mv --first"],
  "command.invalid_arity": ["attach x", "mv x / --reorder", "reorder a b", "pwd x", "rm"],
  "command.invalid_argument": ['touch ""', "touch a//b", 'stat ""', 'config admission.parent ""', 'resolve ""'],
  "config.invalid_value": [
    'config display.idLength ""',
    "config display.idLength 0",
    "config display.idLength 27",
    "config display.idLength 1.5",
    "config display.idLength 1e1",
    'config display.idLength " 6"',
  ],
  "config.unknown_key": ['config ""', 'config unknown ""'],
}))
  test("B04 deterministic priority " + kind, () => {
    for (const s of inputs)
      assert.throws(
        () => parse(s),
        (e) => e.type === kind,
        s,
      );
  });
