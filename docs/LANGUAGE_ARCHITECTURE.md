# Browser VFS — Stage 10E05 Language Architecture

状态：**E05-C1 已确认：独立 build-time Parser Generator + VFS 自定义 Vocabulary / Grammar / Command Registry。已验证并锁定 Peggy 5.1.1。** 本决定替代早期 E05-B 推荐；不采用第三方 Shell 或 CLI 方言。

Project owns CLI_VOCABULARY, CLI_GRAMMAR B01–B08, CLI_COMMANDS, Addressing semantics, Result/Error. Generator supplies parsing mechanism only. Grammar file is executable lexical specification implementing frozen contract; no conflict may be resolved by changing frozen grammar silently. Use generic invocation grammar + static Command Registry, not full per-command grammar. Keep option scan, semantic role validation and typed intent building independent. No runtime dynamic grammar compilation, eval, user code execution or shell expansion.

```text
VFS grammar source (e.g. grammar/cli.peggy)
 -> pinned build-time generator -> generated static JS ESM parser
 -> project-owned syntax model / error adapter
 -> registry-driven option scan -> argument roles -> typed intent
 -> Application
```

C/W share identical parser. Project parser interface accepts JS UTF-16 string, returns ordered decoded argument tokens with source spans (zero-based, half-open code unit offsets), no engine-specific classes in API. Preserve raw source and empty arguments; fragment concatenation, four ASCII separators, exact JSON escapes, unpaired surrogate preservation, C0 rejection only in raw double-quoted state. Complete input must parse; error at first lexical violation with structured semantic type. Grammar uses explicit error productions or structured error adapter, not message matching. Generic grammar rule shape: `Invocation = Separator* ArgumentList? Separator* EOF; ArgumentList = Argument (Separator+ Argument)*; Argument = Fragment+; Fragment = SingleQuoted | DoubleQuoted | EscapedCharacter | UnquotedLiteral`. No zero-width repeated fragment; empty quotes consume source and produce empty value. Whitespace-only no invocation. Formal syntax and test examples remain CLI_GRAMMAR authority.

Command Registry owns all 19 tokens, flag aliases, mode/cardinality, help usage, semantic role mapping. After lexical decoding quote doesn't bypass option scanning. The shared `--full` switch stays in the renderer. `COMMAND --help` stands alone. `--` ends option scanning. Unknown/duplicate/mutex/dependency rejected in deterministic order per ERROR_REGISTRY. `touch` creation target parser distinct from ordinary address. Keep existing Address Resolver, no migration required. Typed syntax model + adapter isolate generator, permit future grammar modules for revision/selection/expression only through formal scope revision. Strict executable parsing only in Stage 10; future tolerant parsing cannot execute incomplete input.

Build: generator dev dependency pinned with lockfile; static output with explicit type declaration/adapter; deterministic generation or generated artifact verification before existing tsc/build, copy generated JS into extension package (tsc alone not bundler). No runtime parser-generator dependency for Peggy route. Prototype gate: actual selected version availability, local/offline build with prepared dependency, MV3 CSP/static ESM, no eval, exact UTF-16/SourceSpan, structured error discrimination incl EOF and control chars, round-trip quoteArgument, deterministic generation; all B01–B08 regression tests. If first candidate fails, investigate alternative independent generator within C1, not silently switch to B or modify grammar. No claim that Peggy is installed or tested yet.
