# Browser VFS — Stable CLI Command Contract

本文档归档 Stage 10 两批已确认的 human-facing CLI command contract，共 19 个正式 token。

当前状态：**STAGE 10A FROZEN — 19 COMMAND TOKENS**。

节点定位符使用随机段在前的完整 NodeId 或其前缀。资源 ID 保留标准 ULID。升级前请查看[旧定位符换算](PERSISTENCE_MODEL.md#93-nodeid-升级与回退)。`--full` 显示当前编码。

本文件只冻结：

- CLI token；
- 参数数量与参数角色；
- 用户可观察的效果；
- 与 cwd / physical tree / Resource runtime 的基本边界；
- 明确的 no-op / rejection 条件。

本文件**不**冻结：

- CLI parser 的 quoting / escaping 语法（由 `CLI_GRAMMAR.md` 独立冻结）；
- command 如何分解为 `<...>` Core / Workflow placeholder；
- IndexedDB / Chrome API 的执行步骤；
- 完整 user-facing error taxonomy；
- 输出排版、颜色、表格样式；
- §21 所列独立 Common CLI / Application / Workflow contract。

Core / Workflow placeholder protocol 见 `CORE_PROTOCOL.md`。CLI token 分配状态见 `CLI_VOCABULARY.md`。

---

## 1. Common Argument Rules

### ID 显示和公共选项

本节适用于以下所有命令，单条命令的 Usage 省略公共开关。NodeId 和 ResourceId 按 `display.idLength` 指定的位数显示前缀，默认 6 位，配置键见第 20 节。普通节点保留 `@` 前缀，Root 始终显示 `/`，短 ID 不附加省略号。Chrome 数字标签页 ID 和窗口 ID 保留完整数值。名称与 URL 沿用原有转义规则，不截短。

- 创建节点成功时，第一次返回新 NodeId 的结果始终显示完整 26 位，例如 `touch demo` 和 `touch /`。已有节点在其他窗口首次列出时仍按全局设置显示。
- `--full` 对单次调用的输出使用完整 ID，适用于查询、变更结果、配置中的节点和错误详情。它不改写配置、提示符、历史输出、请求或持久状态。开关置于 `--` 前。
- `tree / --full`、`resolve --full demo` 可以取得完整定位符。多个节点可能显示相同前缀，结果保持原有顺序和数量。短 ID 的全局唯一性检查见 [ADDRESSING_SPEC](ADDRESSING_SPEC.md) 第 5 节。

### 1.1 `TARGET`

`TARGET` 是一个 VFS Address Expression。

它可以使用 Stage 3 已冻结的 addressing forms，包括：

```text
/
.
..
absolute expression
relative expression
@FULL_ID
@SHORT_ID
name-based expression
```

相对 `TARGET` 从当前 CLI session 的 `cwd` 开始解析。显式空普通地址在 CLI 边界拒绝；详见 `CLI_GRAMMAR.md` §4。

除非命令特别说明 Root 合法，否则最终目标必须唯一解析为普通 Node。

Address resolution 的既有 cardinality 规则继续成立：

```text
0 final candidates   → not found
1 final candidate    → success
>1 final candidates  → ambiguous
```

CLI 不在本阶段引入 glob / wildcard semantics。`*`、`?`、`[...]` 不因为出现在 CLI 中就自动获得 shell-style 特殊意义。

### 1.2 `NAME`

`NAME` 是 CLI parser 解析完成后的一个字符串参数，不是 Address Expression。

本文件冻结 NameBinding 的命令语义约束；包含空格或特殊字符的输入表达由 `CLI_GRAMMAR.md` 定义。

CLI 不得因 option 或 lexical grammar 的保留形式而收紧 `ADDRESSING_SPEC.md` 的名称合法性。名称参数的可逆表达、选项消歧和安全显示要求见 `CLI_GRAMMAR.md`；具体 lexical grammar 已在 Stage 10B 冻结。

### 1.3 `cwd`

`cwd` 属于 interaction-session state：

```text
cwd
!= Tree UI selection
!= selectedAdmissionParent
```

本命令集不会把三者隐式同步。cwd 会话创建、失效与生命周期见 `CLI_SESSION.md`。

---

## 2. `pwd`

```text
Usage:
  pwd
```

### Effect

显示当前 CLI session 的 `cwd`。

由于 VFS 允许 duplicate names、unnamed nodes 与 transparent addressing，不承诺存在唯一、稳定的 human-readable name path。

默认按第 1 节的显示位数输出当前节点。执行 `pwd --full` 可获取稳定的完整定位符。

```text
Root          → /
ordinary Node → @<FULL_NODE_ID>
```

### Arguments

不接受位置参数。

### Mutation

只读；不修改 VFS、runtime、cwd 或 admission state。

---

## 3. `cd`

```text
Usage:
  cd TARGET
```

### Effect

把当前 CLI session 的 `cwd` 设置为 `TARGET`。

Root 与普通 Node 都是合法目标。

CLI 保存解析后的：

```text
Root | NodeId
```

而不是保存用户输入的 address string。因此后续 Node rename / reparent 不会自动让 cwd 指向其它 Node。

### Arguments

恰好一个 `TARGET`。

### Mutation Boundary

只修改 CLI session 的 cwd。

不修改：

```text
Tree topology
NameBinding
Resource
RuntimeBinding
selectedAdmissionParent
```

---

## 4. `ls`

```text
Usage:
  ls
  ls TARGET
```

### Effect

显示目标 container 的 direct physical children。

省略 `TARGET` 时：

```text
TARGET = cwd
```

Root 与普通 Node 都可以作为 container。

结果使用 Core sibling total order：

```text
(orderKey, NodeId)
```

`ls` 展示 physical Tree，而不是 Addressing traversal projection。因此 unnamed Node 仍必须显示，不能因为 Addressing 中具有 transparent semantics 而被隐藏或展开。

### Arguments

零个或一个 `TARGET`。

### Recursion

不递归。

### Mutation

只读。

---

## 5. `tree`

```text
Usage:
  tree
  tree TARGET
```

### Effect

递归显示 `TARGET` 对应的 physical VFS subtree。

省略 `TARGET` 时：

```text
TARGET = cwd
```

Root 合法。

普通 Node 作为目标时，输出语义包含 target itself 以及 descendants：

```text
TARGET
├─ child
└─ child
   └─ descendant
```

每一级 children 都按 Core sibling total order 输出。

Unnamed Node 必须真实显示；Resource live/dormant、NameBinding presence 或 Presentation title 不改变 topology。

### Arguments

零个或一个 `TARGET`。

### Mutation

只读。

---

## 6. `stat`

```text
Usage:
  stat TARGET
```

### Effect

显示一个普通 Node 的 aggregate current status。

Root 不是 Node，因此 `stat /` 不属于合法 Node target。

逻辑信息至少包括：

```text
Node
  canonical NodeId
  parent
  sibling/order position
  NameBinding?

Resource?
  ResourceId
  restoreUrl

Runtime
  live | dormant

if live:
  chromeTabId
  currentUrl?
  pendingUrl?

Presentation?
  title?
  iconUrl?
```

Runtime 部分表示 best-current browser fact，而不是 IndexedDB 与 Chrome 的跨系统 ACID snapshot。

如果查询期间 runtime 消失，查询层应规范化为当前可观测状态；这本身不等价于 durable corruption。

### Arguments

恰好一个普通 Node `TARGET`。

### Mutation

只读。

---

## 7. `name`

```text
Usage:
  name TARGET NAME
```

### Effect

给 `TARGET` 建立 NameBinding；如果它已经有 NameBinding，则替换当前 name。

因此本阶段不需要独立 `rename` command 来获得“替换名称”能力。

### Arguments

```text
TARGET  exactly one ordinary Node target
NAME    exactly one parsed string argument
```

### `NAME` Rules

继续使用 Stage 3 已冻结约束：

```text
nonempty
not "."
not ".."
no "/"
no NUL
must not begin with "@"
Unicode allowed
stored/compared as NFC
case-sensitive
duplicates allowed
```

### Preserved State

`name` 不修改：

```text
NodeId
parent
sibling order
Resource
RuntimeBinding
cwd
selectedAdmissionParent
```

---

## 8. `unname`

```text
Usage:
  unname TARGET
```

### Effect

移除 `TARGET` 当前的 NameBinding，同时保留 Node 及其它全部状态。

如果目标本来 unnamed：

```text
successful no-op
```

### Preserved State

不会删除或修改：

```text
Node identity
parent / sibling order
children
Resource
RuntimeBinding
Presentation
cwd
selectedAdmissionParent
```

---

## 9. `rm`

```text
Usage:
  rm TARGET
  rm -r TARGET
  rm --recursive TARGET
```

### 9.1 Non-recursive Form

```text
rm TARGET
```

完整终止并删除一个 Node identity。

Root 永远不是合法 target。

目标必须是 physical leaf；有 direct children 时拒绝执行。

如果目标有 live Resource，正常语义先结束 actual Chrome runtime 并通过 runtime barrier；如果目标有 Resource，再终止 Resource 并通过 resource barrier；随后修复 durable references，再删除 NameBinding / Node。

成功后目标 Node identity 不再存在。

### 9.2 Recursive Form

```text
rm -r TARGET
rm --recursive TARGET
```

完整删除 `TARGET` 及其 entire physical subtree。

Root 永远不是合法 target。

语义基于一个预先确定的 doomed subtree：

```text
all doomed live runtimes teardown
↓
runtime barrier
↓
all doomed Resources terminate
↓
resource barrier
↓
durable reference repair
↓
subtree deletion
```

它不是“依次执行多次用户级 non-recursive `rm`”的语义。

如果 `selectedAdmissionParent` 位于 doomed subtree 内，则在 Tree deletion 前修复为 Root。

### Arguments / Flags

一个 `TARGET`；可选 recursive flag：

```text
-r
--recursive
```

本阶段正式分配这两个 spelling 给 recursive form。

---

## 10. `splice`

```text
Usage:
  splice TARGET
```

### Effect

删除 `TARGET` 本身，但保留其 direct children，并把这些 children 提升到 target 原 parent 中 target 原来的位置。

例如：

```text
P
├─ A
├─ X
│  ├─ C
│  └─ D
└─ B
```

执行：

```text
splice X
```

得到：

```text
P
├─ A
├─ C
├─ D
└─ B
```

`C` / `D` 的相对 sibling order 保持。

只 target 本身进入 doomed lifecycle；surviving children 的 NodeId、NameBinding、Resource、RuntimeBinding 与 Presentation 保留。

Root 不是合法 target。

如果 target 是 leaf，最终 topology 与删除该 leaf 相同，但仍遵循完整 destructive lifecycle policy。

### Arguments

恰好一个普通 Node `TARGET`。

---

## 11. `open`

```text
Usage:
  open TARGET
```

### Effect

确保 `TARGET` 所属 Resource 处于 live 状态。

`TARGET` 必须是普通 Node，并且必须已经拥有 Resource。

状态语义：

```text
Node without Resource
→ reject

Resource dormant
→ create new Chrome runtime
→ establish RuntimeBinding

Resource already live
→ successful no-op
```

第一版 `open` 不承诺：

```text
focus Tab
activate window
navigate existing live Tab to a different URL
```

成功后只保证：

```text
Resource is live
```

Dormant Resource materialization 使用当前 `restoreUrl` 作为恢复入口。命令本身不直接修改 `restoreUrl`；真实 Chrome navigation 后是否发生 recovery promotion 仍由 Stage 8 policy 决定。

### Arguments

恰好一个普通 Node `TARGET`。

---

## 12. `close`

```text
Usage:
  close TARGET
```

### Effect

确保 `TARGET` 的 Resource 处于 dormant 状态，同时保留 durable Resource 和 Node。

`TARGET` 必须已经拥有 Resource。

状态语义：

```text
Resource live
→ close actual Chrome Tab
→ RuntimeBinding removed
→ Resource remains
→ Node remains

Resource already dormant
→ successful no-op

Node without Resource
→ reject
```

`close` 明确不同于 `rm`。成功后仍保留：

```text
Node
Resource
RecoveryState / restoreUrl
last-known Presentation title/icon
```

以后可以再次执行 `open TARGET`。

### Arguments

恰好一个普通 Node `TARGET`。

---

## 13. `resolve`

```text
Usage:
  resolve EXPR
```

读取 Stage 3 Address Expression 的最终候选集合。恰好一个表达式，相对地址以 cwd 为基准。使用 `resolveMany` 的既有语义，不要求 final candidate 唯一。零个最终候选是成功的空集合；多个最终候选也是正常结果。Root 以 `/` 表示，普通 Node 按第 1 节显示，`resolve --full EXPR` 输出完整的 `@<FULL_NODE_ID>`。

ID prefix expansion 仍须满足 Stage 3 的唯一性要求；不存在或歧义的 ID prefix 仍按原有 resolver error 处理，不等同于空的最终候选集合。非法地址拒绝。只读，不修改 cwd 或 VFS。

---

## 14. `touch`

```text
Usage:
  touch TARGET
```

`TARGET` 在此命令中是 Creation Target，而非要求已存在的普通 TARGET。恰好一个参数。先保留原始末级分量，再解析 parent expression；parent 必须唯一解析为 Root 或现存 Node。无路径前缀时 parent 为 cwd。

- 合法非空末级：创建新 Node 并按 Stage 3 NameBinding 规则建立名称（NFC）。
- 显式空末级（以 `/` 结尾，包括 `/` 本身）：创建未命名 Node。
- 非法非空末级：拒绝，不退化为未命名创建。
- 空字符串不提供显式空末级，拒绝。parent 不存在或歧义、非法内部空分量亦拒绝。

```text
foo         -> cwd, name foo
/A/foo      -> /A, name foo
./          -> cwd, unnamed
../         -> physical parent of cwd, unnamed
/           -> Root, unnamed
@ID/foo     -> resolved ID, name foo
@ID/        -> resolved ID, unnamed
. / .. / @ID (as final nonempty component) -> reject
```

这里的 `.`、`..`、`@ID` 仍可用于 parent expression。普通地址解析的 trailing-slash 等价规则不能吞掉 Creation Target 的显式空末级。不得 trim 名称或新增 CLI 特有的 NameBinding 禁止字符。

每次成功均创建新的 Node identity，即使已有同名 Node；不复用或更新时间戳。新 Node append-last，无 Resource、无 children。成功返回新 Node 的 canonical locator。创建与命名作为一个用户意图；durable transaction 边界留给 Workflow contract。

---

## 15. `reorder`

```text
Usage:
  reorder TARGET PREV NEXT
  reorder TARGET --first
  reorder TARGET --last
```

只调整 TARGET 在当前 parent 的 sibling sequence 中的位置，parent 不变。三个位置模式互斥。`TARGET`、`PREV`、`NEXT` 均按普通 TARGET 规则唯一解析为 Node，Root 不可作为 anchor 或 target。

概念上先移除 TARGET，再对 remaining physical sibling sequence 解释位置：

- `PREV NEXT`：两个不同的 anchor，不得等于 TARGET；均属于该 parent，且 PREV 紧邻 NEXT 之前。
- `--first`：插入头部。
- `--last`：插入尾部。

错误或过期的 slot 拒绝，不猜测位置；已满足位置为成功 no-op，singleton 的首尾操作均为 no-op。其它 Node 状态、subtree 内部 topology、NameBinding、Resource、RuntimeBinding、Presentation、cwd 与 admission parent 保持。

---

## 16. `mv`

```text
Usage:
  mv TARGET PARENT
  mv TARGET PARENT --reorder PREV NEXT
  mv TARGET PARENT --reorder --first
  mv TARGET PARENT --reorder --last
```

移动普通 Node 到唯一解析的 PARENT（Root 或 Node），默认 append-last。允许 same-parent move，默认仍将 TARGET 放到该序列末尾。PARENT 不得为 TARGET 本身或 TARGET 的 descendant。

只有 `--reorder` 才启用显式位置模式；必须同时给出 §15 定义的一个完整位置，禁止无 flag 的位置参数或缺失位置的 flag。`--reorder --last` 与默认形式的最终位置相同。help 中采用上述 canonical spelling；无歧义的 option 顺序规范化遵循 `CLI_GRAMMAR.md`。

显式位置在目标 parent 的 physical sibling sequence 中解释，概念上排除 TARGET（若它已在目标序列内）。PREV/NEXT 必须属于目标 parent 且在该序列中相邻。空目标 parent 可接受首尾位置。非法 parent 或 slot 不构成合法 move。成功保证最终 parent 与 placement 同时满足命令意图；复合 mutation 的执行与失败提交边界留给 Workflow contract。

保留 TARGET 的 identity、NameBinding、Resource、RuntimeBinding、Presentation、子树内部结构，以及 cwd / selectedAdmissionParent 的身份引用。

---

## 17. `attach`

```text
Usage:
  attach TARGET URL
```

为恰好一个普通 Node 创建新的 durable Resource、必需 RecoveryState 及 association。URL 是一个必需的、经词法解析后的字符串参数，用于原样初始化 restoreUrl。已有 Resource 拒绝，不替换 identity。新 Resource 为 dormant；不接管现有 Tab、不 materialize。Node identity、NameBinding、topology 及其它引用保持。

显式用户输入覆盖默认的本地 URL policy：接受空字符串、无法解析的字符串及不在自动 promotion allowlist 内的 URL；不自动规范化、trim、替换或 fallback。`attach A ""` 合法，`attach A` 缺少必需参数，拒绝。此命令不发起导航、不检查网络可达性、不绕过 Chrome 的安全限制。后续 `open` 的输入解释及运行时失败边界由 Workflow contract 定义。后续自动 observation 继续遵守原 Stage 8 promotion policy，可正常更新 restoreUrl；不建立持久锁定。详见 `RESOURCE_SPEC.md` §7.4。该修订为已冻结规格，源码适配待 Stage 10 实现。

---

## 18. `detach`

```text
Usage:
  detach TARGET
```

确保普通 Node 无 Resource。无 Resource 为成功 no-op。若 live，先关闭实际 Tab 并通过 runtime barrier，再终止 Resource、RecoveryState、association 与 Presentation；不得留下 intentionally unmanaged Tab。保留 Node identity、NameBinding、parent、children、sibling order、cwd 和 selectedAdmissionParent。成功后不能通过 `open` 恢复已销毁的 Resource；可重新 `attach` 建立新 Resource。

---

## 19. `goto`

```text
Usage:
  goto TARGET
```

定位普通 Node 的既有 live Resource 对应 Tab，激活 Tab 并聚焦所在窗口。恰好一个 TARGET，不接受 URL。无 Resource、dormant、缺失或失效的实际 Tab 均拒绝或报告 runtime failure；不隐式 `open`。

硬约束：命令只读 VFS 状态，仅允许实际浏览器的 Tab/window 激活操作；不直接写入 Node、Tree、NameBinding、Resource、RecoveryState、Presentation、RuntimeBinding 或全局配置，不创建、关闭或导航 Tab，不修改 cwd。独立的 Chrome observation 继续按照 Stage 8 policy 处理。激活及聚焦均成功才报告完整成功；具体部分失败结果由 Workflow contract 定义。

---

## 20. `config`

```text
Usage:
  config
  config KEY
  config KEY VALUE
```

无参数列出注册的公开全局配置；一个 KEY 查询；KEY VALUE 设置。KEY 是注册的字符串标识，未知 key 拒绝，不允许任意创建变量或修改内部数据库字段。

### `admission.parent`

```text
config admission.parent
config admission.parent TARGET
```

值类型为 Root 或 NodeId；设置时按普通地址规则唯一解析（允许 Root），相对值以 cwd 为基准，持久保存 identity 而非表达式。按第 1 节显示，`config admission.parent --full` 可读取完整定位符。初始值 Root；节点删除时按现有 admission/lifecycle policy 修复为 Root。`config admission.parent /` 可显式设回 Root。该操作不修改 cwd、UI selection、Tree、Resource 或 RuntimeBinding。不提供任意 `unset`/`reset` 操作；cwd 不属于全局配置。

### `display.idLength`

```text
config display.idLength
config display.idLength 10
```

全局持久化的十进制整数，默认 6，范围 1 到 26（含两端）。`config` 列出两个公开键。设为 26 会始终显示完整 ID，设为 6 可恢复默认值。显式空串、小数、超界值及非数字参数均拒绝。配置值不经过地址解析，也不改变任何节点、资源或父子关系。

---

## 21. Frozen First-Version Command Set and Subsequent Work

第一版正式命令集合（19 个 token）：

```text
pwd cd ls tree stat resolve
name unname touch
rm splice mv reorder
attach detach open close goto
config
```

公共开关为 `--full` 和独立的 `--help`。已分配的 command-specific flags 包括 `rm -r / --recursive`，`reorder --first / --last`，`mv --reorder` 及其显式位置模式。它们不是独立命令 token。

已确认的命令级意图、参数角色与成功状态以本文件为准。19 条命令冻结为第一版完整范围；未采用候选和未来 idea 不隐式分配。`attach` 接受任意显式字符串（含空字符串），自动 URL 策略保持原状。10A 设计归档完成。

Stage 10B 已独立冻结公共 grammar（quoting/escaping、`--`、option 顺序与帮助）、参数角色约束与输出安全（`CLI_GRAMMAR.md`），及 cwd 会话与失效恢复（`CLI_SESSION.md`）。Stage 10C 已确认双轨 Error identity/mapping（`RESULT_ERROR_SPEC.md` / `ERROR_REGISTRY.md`）；配置、typed results 与错误规则见 APPLICATION_API / RESULT_ERROR_SPEC / ERROR_REGISTRY；即时部分失败、durable 复合提交与并发验证见 WORKFLOW_EXECUTION / WORKFLOW_MAPPING。实现与验收见 [验证矩阵](../.agent/STAGE10E_GATE_MATRIX.md)。NameBinding 合法性不因 CLI 修改；Unicode scalar / length 议题独立保留。

Stage 10A 的文档归档不代表 CLI 已实现或 Stage 10 已验收。
