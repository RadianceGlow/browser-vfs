# Browser VFS — Application API (Stage 10C)

状态：**C01–C04 已实现，增加全局 ID 显示长度。** 2026-12-12 用户采用默认推荐。本文不分配 CLI token、Core placeholder 或 durable schema；具体 TypeScript helper 名称非 canonical identity。

## 1. C01 Application boundary — selected design

Interaction Surface 负责文本/GUI 表达、CLI lex/option/creation-target parsing、session 生命周期及渲染。Application 是共享 typed intent/query 入口，负责角色验证、寻址协调、调用 domain/query/workflow service 以及公共 Result/Error boundary。Workflow 负责解析后 canonical identity 的状态读取、计划与执行。Core 只接受 canonical identity；内部 mutation/observation/integration 不直接暴露为用户 API。

CLI 只把相对地址的基准 cwd 随请求显式传入；Application 不拥有或修改 CLI session。`pwd` / `cd` 属于 session 操作，`cd` 复用唯一目标解析；成功后由 session 更新 cwd。Help/空输入不调用 Application。UI selection、admission.parent 与 cwd 独立。

共享 Application 入口接受明确区分的地址引用与 canonical identity 引用。CLI 传 expression + cwd identity（后台仍需验证）；UI 可传 stable identity，避免把 ID 序列化成人类地址再解析。不得把直接 identity 与名称/ID prefix 混用。所有引用都要按角色及当前状态验证；实际解析、前置条件重验和提交一致性遵守 WORKFLOW_EXECUTION，不能默认跨系统 ACID。

用户显式请求与系统自主 observation/admission 在可信服务入口分离；不得让普通 payload 中任意 source flag 授予策略覆盖权。显式 attach 可覆盖本地 URL policy，所有入口仍受领域不变量和 Chrome 权限限制。

消息边界验证 `nodeIdEncoding = "random-first-v1"` 后才能提交应用请求。所有 ParentRef、节点、锚点和候选使用完整随机段在前的 NodeId。ResourceId、OperationId、requestId 仍是标准时间段在前的 ULID。两种编码存在交集，按字段角色验证。

## 2. C02 Typed intent — selected design

```ts
// Conceptual Application DTOs; helper labels are non-canonical.
type TargetRef =
  | { kind: "address"; expression: string; cwd: ParentRef }
  | { kind: "identity"; target: ParentRef };

type Position =
  | { kind: "first" }
  | { kind: "last" }
  | { kind: "between"; prev: TargetRef; next: TargetRef };

type CreationIntent = {
  parent: TargetRef;
  name: { kind: "unnamed" } | { kind: "named"; value: string };
};
```

CLI touch 先按专用语法拆 parent 与显式末级，再组装 CreationIntent；Application 验证 named 值并使用既有 NFC 规则。普通 TARGET 不复用 creation syntax。URL 为 required string，允许空。不同 surface 使用相同 typed semantic intent；原始 CLI flag 不进入 Workflow。Core identifiers 保持 opaque，以下 Application intent 名称作为实现基线 discriminants。

| CLI | Application / Session intent | 结果方向 |
|---|---|---|
| pwd | Session getCwd | ParentRef/canonical locator |
| cd | Session setCwd via unique-target query | ParentRef |
| ls | listChildren(container) | ordered direct physical children |
| tree | readSubtree(container) | physical subtree, target included |
| stat | readNode(target) | aggregate Q11 projection |
| resolve | resolveCandidates(expression,cwd) | candidate set, 0..N |
| touch | createNode(CreationIntent) | new NodeId |
| name | setName(target,name) | command outcome |
| unname | removeName(target) | command outcome |
| rm | removeNode(target,recursive) | command outcome |
| splice | spliceNode(target) | command outcome |
| mv | moveNode(target,parent,position) | command outcome |
| reorder | reorderNode(target,position) | command outcome |
| attach | attachResource(target,restoreUrl) | new ResourceId |
| detach | detachResource(target) | command outcome |
| open | ensureLive(target) | runtime result |
| close | ensureDormant(target) | command outcome |
| goto | activateRuntime(target) | browser effect result |
| config | listConfig/getConfig/setConfig | config entries or command outcome |

`ls/tree` omitted target 由 CLI session 转换为 cwd identity；`mv` default position last；`rm -r` 与 `--recursive` 统一为 boolean；explicit slot 排除 target 后解释。Root 允许性、参数角色和 no-op/rejection 均遵守 CLI_COMMANDS。Application query 与 command 使用 [RESULT_ERROR_SPEC.md](RESULT_ERROR_SPEC.md) 的 Result boundary。

## 3. C01-B / C02-C — Typed Facade

公共入口 `query` / `execute` 使用按 intent discriminant 关联 request / response 的类型映射；UI、CLI 使用同一 DTO。后台校验跨消息边界的完整 shape、类型与角色，不信任 TypeScript cast 或 payload 自报权限。Session `pwd` / `cd` 复用只读 identity validation / unique target 查询；不新增 CLI token 或 Core placeholder。每个 document 的正常命令串行执行，cwd 由前端持有；后台在一次一致的 durable snapshot 上验证 cwd / 解析相对地址。若 cwd 在前端检查后失效，在解析开始前返回实际有效基准 Root（同步回 session），或在已固定身份后报告 stale conflict；不重新解释已绑定的目标。Help / 空输入 / 词法选项错误不触发 session 操作。

下表定义完整 typed request / response 方向（TypeScript 具体字段布局在实现中保持这些语义；不是新增领域实体）。Command 按 discriminator 返回对应 `CommandResult<data>`，Query 返回对应 `QueryResult<value>`。使用 mapped discriminated union 关联输入与输出，不能以 `unknown` 替代所有类型。

| Command discriminator | Request fields | Success data |
|---|---|---|
| createNode | CreationIntent | nodeId |
| setName | target: TargetRef, name: string | nodeId |
| removeName | target: TargetRef | nodeId |
| removeNode | target: TargetRef, recursive: boolean | nodeId |
| spliceNode | target: TargetRef | nodeId |
| moveNode | target: TargetRef, parent: TargetRef, position: Position | nodeId |
| reorderNode | target: TargetRef, position: Position | nodeId |
| attachResource | target: TargetRef, restoreUrl: string | nodeId, resourceId |
| detachResource | target: TargetRef | nodeId |
| ensureLive | target: TargetRef | resourceId, chromeTabId: number |
| ensureDormant | target: TargetRef | resourceId |
| activateRuntime | target: TargetRef | resourceId, chromeTabId: number, windowId: number |
| setConfig | `admission.parent` accepts TargetRef, `display.idLength` accepts integer 1–26 | corresponding ConfigEntry |

| Query discriminator | Request fields | Success value |
|---|---|---|
| listChildren | container: TargetRef | ordered direct children read model |
| readSubtree | container: TargetRef | subtree read model |
| readNode | target: TargetRef | NodeStatus read model |
| resolveCandidates | expression: string, cwd: ParentRef | readonly ParentRef[] |
| listConfig | no operand | readonly ConfigEntry[] |
| getConfig | `admission.parent` or `display.idLength` | corresponding ConfigEntry |
| internal validateCwd | cwd: ParentRef | effective ParentRef |
| internal resolveUnique | target: TargetRef | canonical ParentRef |

`nodeId`/`resourceId` use existing domain identity types. ConfigEntry = `{key:"admission.parent", value:ParentRef}` or `{key:"display.idLength", value:number}`. No-op returns same typed success data as applied. Deleted identities in success data are the pinned target identities, not current live references. `goto` reports browser effects through CommandResult despite no durable mutation. Session wrappers validate cwd at queued invocation boundary; omitted ls/tree target must use effective cwd (including Root recovery), not stale identity. A valid direct identity request from UI is never reinterpreted as session cwd. Actual wire envelope must provide request correlation and report effective session base when backend repairs it before resolution. `pwd`/`cd` retain session results outside shared durable commands.

共享 API 不接受原始命令行、flags、任意 storage patch。`resolveCandidates` 接受 expression + cwd（保留 set cardinality）；`cd` 的 unique lookup 与 validation 可作为内部共享 query。Identity variant 必须为 Root / 完整 NodeId，不接受短 ID。所有正常命令的角色约束见 CLI_COMMANDS。

## 4. C03-B — Query Read Model

Query 使用一次 durable snapshot 建立 topology、association、recovery、presentation 投影，再读取必要的 session / Chrome facts；有限重验与归一化，不宣称跨系统 ACID。不得在 query 中直接修复绑定或 mutate VFS；独立 integration 可协调修复。读取 durable 数据失败返回结构化 Error。

| Read model | Required data |
|---|---|
| NodeSummary | nodeId, parent: ParentRef, siblingIndex (zero-based), name: string or null |
| listChildren | container: ParentRef, ordered direct NodeSummary[] |
| readSubtree | target: ParentRef, physical ordered hierarchy (Root virtual, ordinary nodes use NodeSummary), includes target |
| readNode | NodeSummary + optional resource association / recovery / runtime / presentation |
| resolveCandidates | unique canonical ParentRef[] representing the set; zero or multiple are success; no ranking contract |
| listConfig / getConfig | registered key and typed current value |

`name: null` means absent binding, never a name string. Read model preserves raw string. `ls` / `tree` need not read Chrome for every node; a renderer must not invent live/dormant annotations.

```ts
type RuntimeReadModel =
  | {kind: "dormant"}
  | {kind: "live"; chromeTabId: number; currentUrl?: string; pendingUrl?: string}
  | {kind: "unavailable"};
type ResourceReadModel =
  | {kind: "absent"}
  | {kind: "attached"; resourceId: ResourceId; restoreUrl: string;
     runtime: RuntimeReadModel;
     presentation: {title?: string; iconUrl?: string; observedAt: number} | null};
```

当前 `stat` 为整段运行时观测分配 1500 毫秒。会话读取、标签查询和绑定复核共用这一上限。超时返回 `unavailable`，释放命令队列前仍须重验持久资源归属。迟到的观测不能改写已返回的结果或解除绑定。

`unavailable` 表示事实无法可靠读出，不是领域生命周期状态，不等于 dormant。已确认 Tab 消失，按 `stat` 契约显示当前可观测 dormant，实际解绑由 integration 处理。若 identity 在读取期间删除，重验后报告对应目标缺失/冲突，不拼接另一 Node 的数据。`<Q10>` 保留；`<Q11>` 聚合只读，无新 domain entity。

## 5. C04-B — Config Registry

[静态配置注册表](../src/config/registry.ts)按键声明作用域、默认值、CLI 解析、输入与持久值的类型、读取和写入处理函数。请求、回复、`config.changed` 的校验规则及帮助用法由同一组条目生成。持久值仍由已有 settings store 保存。重复设置相同值返回 `applied`，effects 为 `none`。

| key | value | scope | default | authority |
|---|---|---|---|---|
| admission.parent | ParentRef | global durable | Root | selectedAdmissionParent (existing settings store) |
| display.idLength | integer 1–26 | global durable | 6 | display.idLength (same store) |

list/get 只读。未知 key 返回 `config.unknown_key`，非法配置值返回 `config.invalid_value`。注册表固定，不提供 unset 或 reset。

- 设置 `admission.parent` 时，将 TargetRef 唯一解析，并在 `<U13>` 的持久事务中验证完整身份仍存在。地址错误保留原类型。删除目标时与树变更原子修复为 Root。
- 设置 `display.idLength` 时，验证数值并写入既有 settings。回复中的 ConfigEntry 使用整数。此设置不参与目标解析。
- 正常请求的回复信封携带 `displayIdLength`，取自当前快照，设置该值时返回已提交的新值。客户端用它格式化 ID。`--full` 由 CLI 在本次调用中处理。请求的身份字段、回复结果和效果始终保留完整 ID。

## 6. Cross-reference

Result / Error: [RESULT_ERROR_SPEC.md](RESULT_ERROR_SPEC.md), [ERROR_REGISTRY.md](ERROR_REGISTRY.md). Workflow / concurrency: [WORKFLOW_EXECUTION.md](WORKFLOW_EXECUTION.md), [WORKFLOW_MAPPING.md](WORKFLOW_MAPPING.md). C/W host: [INTERACTION_HOST.md](INTERACTION_HOST.md). 完整实现与验收见 [STAGE10_PLAN.md](STAGE10_PLAN.md)。
