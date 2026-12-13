# Browser VFS — Common CLI Grammar (Stage 10B)

已实现 Stage 10B 语法。2026-12-12 增加公共显示选项 `--full` 和配置键 `display.idLength`。

本规范归档 2026-12-08 06:05:15 对 B01–B08 的确认。第一版命令、参数 cardinality、领域效果仍由 `CLI_COMMANDS.md` 决定；会话由 `CLI_SESSION.md` 定义。本文不分配新命令或 Core placeholder，不引入完整 Shell，不改变 Stage 3 NameBinding 合法性。

## 1. Layers and name validity

```text
CLI source text
  -> Lexical parser (argument strings)
  -> Command token / option parser (argument roles)
  -> Address / NameBinding validation and resolution
  -> Application intent
  -> Structured result
  -> CLI / UI renderer
```

- Lexer 仅还原有序字符串数组；Option parser 识别命令、选项及位置参数；Addressing Layer 解释地址与校验名称；Application 层接收 typed intent；Renderer 安全表达结果。
- Stage 3 `ADDRESSING_SPEC.md` §3.1 仍是 NameBinding 合法性的权威：非空、不等于 `.` 或 `..`、不含 `/` 或 NUL、不以 `@` 开头，NFC normalization、大小写敏感、允许 Unicode 与重名。
- 以 `-` 开头、单双引号、反斜杠、首尾或内部空白、纯空白、现有规则允许的控制字符/不可见字符均不因 CLI grammar 被禁止。未命名表示 binding absent。
- 不得 trim、删除或替换合法字符来适配 CLI；NFC 仅由 NameBinding/Addressing Layer 执行。`URL` 等其他字符串不自动 NFC 或 trim。
- 不执行 glob、变量展开、pipeline、重定向、command substitution、注释、Shell expansion 或多命令串联。未保留的标点均为字面字符。

## 2. Lexical grammar (B01–B03)

概念接口（非冻结 implementation helper 名称）：

```ts
parseArguments(input: string): string[]
quoteArgument(value: string): string
```

一次输入最多表示一次命令调用。换行不分隔命令。以 JavaScript UTF-16 string 为输入/输出模型；不得因解析而丢弃 unpaired surrogate 或改变 surrogate pair。本阶段不改变领域 Unicode 合法性。

### 2.1 Unquoted state and separators

仅未引用且未转义的四个 ASCII 字符分隔参数：Space U+0020、Tab U+0009、LF U+000A、CR U+000D。连续分隔符不产生空参数，首尾分隔符忽略。其他 Unicode 空白（如 NBSP U+00A0）不是分隔符；不得直接用 JS `\s` 代替。

未引用状态中 `'` / `"` 开启对应引用片段；反斜杠消费紧随其后的一个字符并原样加入当前参数，包含空白、换行、引号、反斜杠。反斜杠后无字符为 lexical error。不解释未引用状态的 `\n`、`\uXXXX`，不执行反斜杠换行删除。其余字符按原值加入。

### 2.2 Single-quoted state

单引号内所有字符按字面值保留，反斜杠无转义含义。下一个单引号结束该片段。EOF 未闭合为 lexical error。`''` 为显式空片段，可形成空参数。

### 2.3 Double-quoted state

双引号内使用 JSON-style escape table，其他字符按原值保留。未转义 C0 控制字符（U+0000–U+001F）拒绝；单双引号规则互相独立。下一个未转义双引号结束片段。

| Escape | Result |
|---|---|
| `\"` | U+0022 double quote |
| `\\` | U+005C backslash |
| `\/` | U+002F slash |
| `\b` | U+0008 backspace |
| `\f` | U+000C form feed |
| `\n` | U+000A LF |
| `\r` | U+000D CR |
| `\t` | U+0009 Tab |
| `\uXXXX` | exactly one UTF-16 code unit, four ASCII hex digits (0–9, a–f, A–F) |

未知 escape、尾随反斜杠、不完整或非 hex Unicode escape、未闭合双引号均为 lexical error。`\u{...}`、`\xNN` 等不属于本表。`\u0000` 在 lexer 层合法，作为 NAME 时由领域规则拒绝；surrogate escapes 原样还原为 code units，不要求成对。

### 2.4 Adjacent fragments and empty parameters

无未引用分隔符的片段拼接为同一个 argument。引号自身不属于结果。显式空引用仍标记参数存在；多个空片段相邻仅形成一个空参数。

| CLI source fragment | Parsed arguments (JSON notation) |
|---|---|
| `foo" bar"` | `["foo bar"]` |
| `Research\ Notes` | `["Research Notes"]` |
| `'a\b'` | `["a\\b"]` |
| `a\n` | `["an"]` |
| `"a\n"` | `["a\n"]` |
| `"/Projects/"'Research Notes'` | `["/Projects/Research Notes"]` |
| `'' ""` | `["", ""]` |
| `a''b` | `["ab"]` |
| `""''` | `[""]` |
| `"\uD800"` | `["\ud800"]` |
| `"\u0000"` | `["\u0000"]` |

空输入或仅分隔符产生 `[]`（无命令调用）；`""` 产生 `[""]`，随后因空 command token 拒绝。此处的空输入处理是为实现补齐的 mechanical boundary，不新增命令。

### 2.5 Lexical failures

完整输入必须先通过词法解析；失败不返回部分可执行命令，不进入 option parsing、地址解析或 workflow。错误应携带可定位到源文本的字符位置；双轨错误协议及 SourceSpan 设计基线见 `RESULT_ERROR_SPEC.md` / `ERROR_REGISTRY.md`，完整 payload 与优先级见 ERROR_REGISTRY。建议测试 `touch "foo`、`touch 'foo`、`touch foo\`、`touch "\q"`、`touch "\u123"`、未转义的双引号内 LF。

## 3. Command and option grammar (B04, B08)

### 3.1 Token and options

第一个还原后的 argument 是 case-sensitive command token，必须为 `CLI_VOCABULARY.md` 的 19 个正式 token 之一。没有 alias expansion；引号只还原字符串，不改变其角色。

其余 arguments 按顺序扫描：第一次遇到 `--`（尚未终止 option scanning）时消费该 terminator；之后所有字符串均为位置参数，包括再次出现的 `--`。之前以 `-` 开头的参数按 option spelling 匹配；未知或不适用于该 command 的 option 拒绝。为明确边界，单独的 `-` 也使用同一消歧规则，可写 `-- -` 或 TARGET 的 `./-`。不支持 short-option clustering、`--option=value`、option abbreviation 或 options 自带值。

选项允许在 command token 后与位置参数交错出现。移除已识别选项和 terminator 后，位置参数保留原始顺序及空字符串。所有当前 options 均为无值 flags。

| Command | Allowed command-specific flags |
|---|---|
| `rm` | `-r`, `--recursive` (same logical flag) |
| `reorder` | `--first`, `--last` |
| `mv` | `--reorder`, `--first`, `--last` |
| Other 16 commands | none |

`--help` 和 `--full` 是公共选项，`--` 是语法终止符。所有命令的普通执行模式都可指定一次 `--full`，只请求完整 ID 输出。它可与命令专用选项交错使用，不能重复或与 `--help` 混用。`stat -- --full` 把 `--full` 作为节点名。

### 3.2 Cardinality and combinations

完成 option scan 后，严格验证逻辑 flag 的重复（含 `-r` 与 `--recursive` 同时出现）、互斥、依赖与 positional cardinality。以下是 `CLI_COMMANDS.md` 契约的统一解析表；领域前置条件仍由原契约决定。

| Command | Positional arguments after scanning | Conditions |
|---|---|---|
| `pwd` | none | no command-specific flags |
| `cd`, `stat`, `unname`, `splice`, `open`, `close`, `detach`, `goto` | `TARGET` | no command-specific flags |
| `ls`, `tree` | zero or one `TARGET` | omitted target uses cwd |
| `resolve` | `EXPR` | final candidate-set query |
| `touch` | `CREATION_TARGET` | independent creation parsing |
| `name` | `TARGET NAME` | distinct argument roles |
| `attach` | `TARGET URL` | URL is required string, may be empty |
| `config` | none, `KEY`, or `KEY VALUE` | registered key determines VALUE type |
| `rm` | `TARGET` | optional single logical recursive flag |
| `reorder` | `TARGET PREV NEXT` | no position flags |
| `reorder` | `TARGET` | exactly one of `--first` / `--last` |
| `mv` | `TARGET PARENT` | no position flags or `--reorder` |
| `mv` | `TARGET PARENT PREV NEXT` | exactly `--reorder`, no first/last |
| `mv` | `TARGET PARENT` | `--reorder` and exactly one of first/last |

未知、重复或互斥选项、未满足依赖、缺失或额外位置参数均拒绝整次调用，不进入领域 mutation。`--help` 模式见下一节。

### 3.3 Help

每个已分配 command 支持 `COMMAND --help`。词法还原后须恰为 `[COMMAND, "--help"]`；不得与普通执行参数、其他 flags、额外 terminator 混用。帮助输出命令 usage 与参数语义，且不解析目标、不进入 workflow、不修改 cwd 或 VFS/Chrome 状态。`stat "--help"` 同样是 help；`stat -- --help` 是普通 TARGET。

空输入、未知 command 或独立 `--help` 不执行命令。全局 help command/alias 不属于首版范围。

### 3.4 Option examples

| Input | Parse outcome |
|---|---|
| `rm -r A` / `rm A -r` | equivalent recursive intent |
| `mv A Q --reorder --first` / `mv --reorder A Q --first` | equivalent intent |
| `stat -- --help` / `stat ./--help` | TARGET for a node named `--help` (subject to resolution) |
| `name A -- --last` | NAME `--last` |
| `touch -- --` | creation name `--` |
| `attach A -- --first` | URL `--first` |
| `mv A Q --reorder -- --first --last` | explicit anchors with names `--first`, `--last` |
| `rm A -r -r` / `rm A -r --recursive` | reject duplicate logical flag |
| `reorder A --first --last` | reject conflicting flags |
| `mv A Q --first` | reject missing dependency |
| `mv A Q --reorder` | reject missing position |
| `rm A --unknown` / `rm -rr A` | reject unknown option |
| `stat A --help` | reject mixed help and execution |

## 4. Argument roles and Addressing boundary (B05)

- `TARGET` / `PARENT` / `PREV` / `NEXT`: ordinary address expression, unique final candidate, with Root admissibility per command.
- `EXPR`: ordinary address expression allowing zero or multiple final candidates; ID-prefix uniqueness requirement unchanged.
- `CREATION_TARGET`: `touch`-specific syntax per `CLI_COMMANDS.md` §14. Preserve explicit empty final component; resolve parent expression separately; no global trailing-slash stripping.
- `NAME`: raw name string after lexical decoding, validated and NFC-normalized by Addressing Layer.
- `URL`: required string, preserved exactly per `RESOURCE_SPEC.md` §7.4; no syntax, allowlist or reachability check by CLI.
- `KEY` / `VALUE`: registered configuration key and value, typed by registry. For `admission.parent`, VALUE is a nonempty ordinary address expression resolving uniquely to Root or Node. For `display.idLength`, VALUE must contain only ASCII decimal digits and represent an integer from 1 through 26. The Application receives the number.

Empty string is distinct from omitted argument. All explicit ordinary address roles reject empty string at CLI boundary (including `resolve ""`, `stat ""`, `config admission.parent ""`); do not alter the underlying resolver's empty-expression behavior. Use `.` to explicitly reference cwd. `touch ""` is invalid, `touch /` is valid unnamed creation. `name A ""` fails NameBinding validation; `attach A ""` is valid, `attach A` fails cardinality; `config ""` is not a registered key. Pure whitespace is not an empty string and must not be trimmed.

Quoting/escaping changes textual representation only: `touch "A/B"` still creates a Node named B under A; escaped `/`, `.`, `..`, leading `@`, or NUL do not become valid NameBinding characters. `touch /A` and `touch /A/` have distinct creation meanings, even though `/A` and `/A/` are equivalent ordinary addresses.

## 5. Reversible quoting and safe output (B07)

`parseArguments(quoteArgument(value))` must equal exactly `[value]` for every supported JavaScript string, including empty, special characters, control code units and unpaired surrogates. No NFC or trim in lexer/quoting.

A reference implementation strategy is a double-quoted argument using the §2.3 escape table, with `\uXXXX` for unsafe code units. Preserve UTF-16 exactness; escaping both code units of supplementary characters is permitted. Quoting alone does not bypass option scanning; when copying an operand beginning with `-`, ensure the command position follows a terminator or, for an address, use an equivalent explicit address prefix. Insert command-specific options before the terminator.

Keep raw value, display representation and canonical identity distinct. Always quote actual names, including whitespace-only names. Missing NameBinding displays `(unnamed)` independently of actual name `"(unnamed)"`; `" "` and `"  "` remain distinguishable. Escape quotes, backslash, controls, line breaks, tabs, invisible and direction-control characters, and ambiguous whitespace so data cannot alter output structure. Safe escaping may conservatively use `\uXXXX` for non-ASCII code units when visibility is uncertain. DOM output must be text, never interpreted as markup. Apply safe rendering to other untrusted displayed fields too. Render the leading digits of each NodeId or ResourceId without ellipses, using the configured width (default 6). Node creation results and output requested with `--full` show complete IDs. Stable copyable locators are `/` and `@FULL_NODE_ID`.

Display format may differ from copyable argument representation; if copyable representation is provided, ensure lexical round-trip and option disambiguation. Preserve raw values in structured Application results.

Output distinguishes at least success, successful no-op, query result, successful empty query, and failure. Dual Error identity and Result design baseline are recorded in `RESULT_ERROR_SPEC.md` / `ERROR_REGISTRY.md`; payloads and partial execution conditions follow RESULT_ERROR_SPEC / WORKFLOW_EXECUTION. The only output switch is `--full`.

## 6. Session and execution boundary (B06)

See `CLI_SESSION.md`. Grammar failures and help do not initiate an execution. Before using cwd in a valid normal invocation, enforce session validity; then use the resulting identity for relative address resolution. No parse operation changes the durable tree, runtime or global configuration.

## 7. Acceptance and open boundaries

Stage 10 implementation must satisfy the tests specified in `.agent/ACCEPTANCE.md` Stage 10B, including lexer exactness, option combinations, help purity, role-specific empty values, special-name preservation, safe rendering and cwd lifecycle. See the [current verification matrix](../.agent/STAGE10E_GATE_MATRIX.md).

Stage 10C/10D design baseline: APPLICATION_API / RESULT_ERROR_SPEC / ERROR_REGISTRY / WORKFLOW_EXECUTION. See LANGUAGE_ARCHITECTURE for the E05-C1 parser and INTERACTION_HOST for C/W. Unicode scalar validity and NameBinding length limits remain separate Stage 3 revision topics; no new persistence validation in 10B. Exact display layout remains an implementation decision.

Recovery note: B01–B08 and the preceding concrete recommendations come from the 2026-12-08 conversation. Empty source handling, treatment of bare `-`, exact help argv boundary and code-unit-oriented escape details are mechanical completions of the approved grammar; the later display amendment adds `--full` without adding a command.
