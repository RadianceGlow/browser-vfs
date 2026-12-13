# Browser VFS — Result / Error Protocol (Stage 10C)

状态：**C05-C / C06-B 已实现。双轨错误标识与命令执行效果的验证见[验收矩阵](../.agent/STAGE10E_GATE_MATRIX.md)。**

依据：用户确认 POSIX-style 与 Semantic namespace 并行，并接受上一轮 ER04.1–ER04.12 方案。本文件归档该决定及与之配套的 Result 模型；不改变 Stage 1–9 Core protocol、10A command intent 或 10B grammar。具体分配见 [ERROR_REGISTRY.md](ERROR_REGISTRY.md)。

## 1. Result, Error and Effect

- Result 回答本次操作是否完成约定的意图；Error 回答失败的原因；Effect 回答已发生的影响。三者不等价。
- 使用 `ok` 判别的 union，避免 success/error 字段共存。Query 可成功返回空集合；Command 可成功 no-op。Partial execution 属于未完成意图的 Failure，不另设第三种顶层结果。
- Query Result 不携带 EffectReport；所有 Command Result（含 success/noop/failure）携带 EffectReport。CLI 解析失败/help/空输入是 Interaction 结果，不伪装成已执行 Command。

```ts
type Result<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: AnyVfsError };
type QueryResult<T> = Result<T>;

type CommandOutcome<T> = {
  readonly outcome: "applied" | "noop";
  readonly data: T;
};
type CommandResult<T> = Result<CommandOutcome<T>> & { readonly effects: EffectReport };
```

Applied 表示操作按契约完成；noop 表示约定目标已经满足且本次无需执行对应 mutation。未规定 no-op 的命令不得仅由通用 Result 模型推出新的 no-op 条件。`goto` 的 browser activation / focus 属于用户意图的执行效果，即便无 durable mutation。`resolve` 的零个或多个最终候选都是成功结果；ID expansion 失败仍是 Error。`pwd` / `cd` 的结果属于 session surface；help 不调用 Application；空白输入不形成 invocation。Session 自动失效修复按 CLI_SESSION 独立执行，不被误记为用户操作的变更。

## 2. Dual identity (ER04.1–ER04.12)

1. POSIX-style 和 Semantic namespace 并行，均为公共稳定标识；分别使用 `code` 与 `type`。
2. 每个 public Error 必须同时包含两个标识。Semantic type 对应恰好一个 code；多个 type 可以共享一个 code。已分配映射不得无声明变更或复用。
3. Registry 为映射唯一权威。Semantic type 决定 typed details；factory 从 type 生成 code，禁止不匹配的组合。公共反序列化边界需要检查映射及 payload，而不仅依赖 TypeScript。
4. 保留现有 `EINVAL`, `ENOENT`, `EEXIST`, `ENOTEMPTY`, `EAMBIGUOUS`；明确登记 VFS 自定义扩展。不引入数字 errno 或宿主操作系统 ABI；POSIX-style 不要求复制完整 POSIX errno 集合。
5. Error namespace 与 `<V*>/<A*>/<R*>/<T*>/<P*>/<O*>/<I*>/<Q*>/<U*>` 及 CLI vocabulary 独立。
6. 在识别具体失败原因的位置分配 type；禁止由 message 文本或仅由粗粒度 code 猜测精确 type。

概念类型（Registry 完整实现时保证 ErrorDetails 键集合恰等于 ErrorType）：

```ts
type VfsError<T extends ErrorType> = {
  readonly code: ErrorCodeOf<T>;
  readonly type: T;
  readonly details: ErrorDetails[T];
  readonly message?: string;
};
type AnyVfsError = {
  [T in ErrorType]: VfsError<T>
}[ErrorType];
```

`createError(type, details, message?)` 构造上述相关 union 的合法成员。程序可按 `code` 粗粒度处理，也可按 `type` 精确缩窄 `details`。Message 仅用于诊断，不承担 identity 或程序分支意义。公共 DTO 为可序列化数据，不要求携带 JS Error 实例、stack 或原始 Chrome exception。Renderer 遵守 CLI_GRAMMAR 安全转义规则；默认 `CODE [semantic.type]: message`，实际 layout 属于 10E。

## 3. Propagation boundary

- 内部 Core/adapter/service 可以 throw typed exceptions；不要求所有纯函数改成 Result。保留旧 `.code` 的兼容语义，迁移具体 throw site 时增加精确 type/details。
- Workflow 负责补充操作上下文及已确认的 effects，不抹去具体原因。Application 公共调用以 resolved Result 表达预期失败；未知实现异常映射为 `EINTERNAL / internal.unexpected`。不假定 transport loss 或 worker crash 一定能返回 Result。
- Interaction 层词法/选项/参数错误使用同一公共错误结构；解析失败不调用 workflow。源位置采用 UTF-16 offsets 的左闭右开 SourceSpan。
- Operation Error、`<O4>` navigation-error observation、Integrity Error 与 diagnostic event 独立。`open` 成功判据为 live，而非页面导航成功；后续 observation 不改写已完成 Result。自动 admission/reconciliation 可复用 Error DTO，通过系统诊断渠道报告，不伪造用户请求。
- 客户端先验证回复结构、请求编号和 Result。快照读取失败可能早于 cwd 验证，此时合法失败回复可省略 cwd。客户端展示原错误和命令效果，保留已有目录。收到此类失败时无需恢复查询，也不重试命令。

## 4. EffectReport (C05-C / D06-A)

```ts
type EffectReport =
  | { readonly state: "none" }
  | { readonly state: "confirmed"; readonly changes: readonly Effect[] }
  | { readonly state: "unknown"; readonly knownChanges: readonly Effect[] };
```

`none` 仅用于已知没有本次意图导致的变更；`confirmed` 表示所有本次相关影响已确定且存在已确认变更；`unknown` 表示结果仍有不确定部分，可携带已知变更（允许为空）。计划或尝试执行的 Action 不等于 Effect。仅凭 Chrome API rejection 不能一概认定无变更。Effect 按以下语义与 WORKFLOW_EXECUTION 的确认点报告。

例：`rm -r A` 在第三个 live Tab 关闭失败，前两个已确认关闭并解绑，按 Stage 7 runtime barrier 保留 Tree/Resource；Error 为 `EIO / runtime.close_failed`，报告两个已确认 runtime closure。若第三个 Tab 的真实状态无法确认则 state 为 unknown。不得因失败自动恢复先前已关闭的 Tab，除非后续独立契约允许。

本协议不建立 journal、自动 retry/compensation 或跨重启完成保证（Stage 12）。

### 4.1 Effect entries

Effect 是已确认的本次操作语义变更，采用 discriminated union，列出的 identity 为必需字段（实际 DTO 名称可调整，必须保留语义）：

| type | payload | confirmation |
|---|---|---|
| node.created / node.deleted | nodeId | durable commit; subtree deletion 枚举 doomed identities |
| node.moved | nodeId, parent: ParentRef | durable commit of parent/placement |
| node.reordered | nodeId, parent: ParentRef | durable commit of placement |
| name.set / name.removed | nodeId; name.set additionally name | durable commit |
| resource.attached / resource.detached | nodeId, resourceId | durable commit incl. owned data |
| runtime.tab_created / runtime.tab_closed | resourceId, chromeTabId | confirmed Chrome fact |
| runtime.bound / runtime.unbound | resourceId, chromeTabId | confirmed session state |
| runtime.activated | resourceId, chromeTabId | confirmed activation |
| runtime.window_focused | resourceId, windowId | confirmed focus |
| config.changed | `admission.parent` with ParentRef or `display.idLength` with integer 1–26 | durable setting change, including admission parent repair |

Structured identities in results, error details and effects are always complete. Node references and sibling anchors use random-first NodeId. Resource and request IDs retain standard ULID order. Only terminal output uses the configured prefix length or the per-invocation `--full` switch.

splice reports target deletion and surviving children's topology changes. No full snapshots or incidental independent navigation observations. Report ordered confirmed events (including a created then cleaned-up tab); not a net-state-only diff. A successful noop has state none. Applied may have none if a command whose contract has no noop executes idempotently without change. Success requires confirmed intended outcome; never hide unknown relevant execution effects. Query failures have no command effects; transport failure with no response is separate, outcome unknown, no fabricated Result. Session-local cd outcome and host launch outcome use shared Error identity without introducing domain mutations.

## 5. Acceptance

- 每个 registered type 唯一绑定 code，details 键覆盖完整，factory/serialization round trip 保持 identity，拒绝不一致组合；不靠 message 推断。
- 保留既有 Core/Address errno 测试；区分最终候选歧义与 ID prefix 歧义；resolve 空/多候选成功，普通唯一目标命令拒绝。
- 按 command contract 检查 no-op / rejection（open/close/attach/detach/unname/reorder 等）；重复 name 允许；显式 attach 空字符串/无效 URL 不触发 URL 格式错误。
- lexical/option failure 无 workflow side effect；帮助与空输入保持 10B 语义。
- 区分操作前置条件错误与已有状态不变量违反；区分确认无影响、确认有影响、影响未知；部分失败不得报告完整成功。核对请求编号不匹配、无效回复、真实丢包，以及无 cwd 的合法失败。
