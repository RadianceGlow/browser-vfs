import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { generate } from "../../tools/generate.mjs";
import { lex, quoteArgument } from "../../dist/language/lexer.js";
const argv = (s) => lex(s).tokens.map((t) => t.value);
test("E05 reproducible static ESM", () => {
  const p = generate();
  assert.equal(p, generate());
  assert.equal(p, readFileSync("dist/language/generated.js", "utf8"));
  assert.doesNotMatch(p, /\beval\s*\(|new Function\b/);
});
test("B01–03 fragments, separators, escapes, UTF-16 spans", () => {
  assert.deepEqual(argv(" \r\n\t"), []);
  assert.deepEqual(argv(" x\u00a0y 'a\\b'\"c\" a\\n \\\n\t'' \"\""), ["x\u00a0y", "a\\bc", "an", "\n", "", ""]);
  assert.deepEqual(argv('"\\b\\f\\t\\r\\n\\uD800\\u0000\\\"\\\\\\/"'), ['\b\f\t\r\n\ud800\0"\\/']);
  assert.deepEqual(lex(' 😀 "\\uD800"').tokens, [
    { value: "😀", span: { start: 1, end: 3 } },
    { value: "\ud800", span: { start: 4, end: 12 } },
  ]);
  for (const [s, type, pos] of [
    ["'a", "unterminated_quote", 0],
    ['"b', "unterminated_quote", 0],
    ["abc\\", "trailing_escape", 3],
    ['"\\', "trailing_escape", 1],
    ['"\\q"', "invalid_escape", 1],
    ['"\\u123', "invalid_escape", 1],
    ['"\\u1g"', "invalid_escape", 1],
    ['😀"\t\\q', "unescaped_control_character", 3],
  ]) {
    assert.throws(
      () => lex(s),
      (e) => e.type === "lexical." + type && e.details.span.start === pos && e.details.span.end <= s.length,
    );
  }
  for (let i = 0; i < 32; i++)
    assert.throws(
      () => lex('"' + String.fromCharCode(i) + '"'),
      (e) => e.details.codeUnit === i,
    );
});
test("B07 terminal shows names directly and escapes invisible data", () => {
  assert.equal(quoteArgument("项目 😀"), '"项目 😀"');
  assert.equal(quoteArgument("a\u200b\u00a0\t\u202eb"), '"a\\u200b\\u00a0\\t\\u202eb"');
});
test("B07 exact round-trip seed 413, 2500 arbitrary UTF-16 strings", () => {
  let seed = 413;
  const next = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0);
  for (let i = 0; i < 2500; i++) {
    const s = Array.from({ length: (next() >>> 16) % 64 }, () => String.fromCharCode(next() >>> 16)).join("");
    assert.deepEqual(argv(quoteArgument(s)), [s]);
  }
});
