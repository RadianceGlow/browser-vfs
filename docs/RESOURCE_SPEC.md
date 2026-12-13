# Browser VFS — Network Resource Specification

本文档定义 Browser VFS 第四阶段的 **Network Resource Domain**。

Stage 4 只定义持久 Resource identity、Node ↔ Resource association 与 Recovery State。Chrome Tab runtime、导航 observation、presentation projection 与 Chrome integration 分别属于后续 Runtime / Observation / Integration 层。

## 1. 设计目标

Network Resource Domain 回答三个问题：

```text
1. 这个持久网络资源是谁？
2. 哪个 Node 拥有它？
3. 没有 live runtime 时，应从哪个 URL 重新 materialize？
```

它不负责描述：

```text
chromeTabId
windowId
currentUrl
pendingUrl
active / discarded / frozen
navigation event
title / icon Presentation
```

这些状态不属于 Resource Core。

## 2. 逻辑模型

当前逻辑模型：

```ts
type ResourceId = ULID;

interface NetworkResource {
  resourceId: ResourceId;
}

interface ResourceRecoveryState {
  resourceId: ResourceId;
  restoreUrl: string;
}
```

Node 与 Resource 的逻辑关系：

```text
Node
 │
 │ owns / association
 ▼
NetworkResource
 │
 │ exactly one
 ▼
ResourceRecoveryState
```

物理持久化可以把 Resource 与 Recovery State 合并为一条 record，但领域语义必须保持 identity 与 recovery 的区分。

## 3. Resource identity

### 3.1 `resourceId`

`resourceId` 采用 canonical ULID。

约束：

- 全局唯一；
- 创建后不可修改；
- 删除后永不复用；
- 不由 NodeId 派生；
- 不由 URL 派生；
- 不由 Chrome `tabId` 派生。

NodeId 按 [NODE_SPEC §2.2](NODE_SPEC.md) 采用随机段在前的编码。ResourceId 仍采用标准时间段在前的 ULID。两者独立生成，迁移仅换算资源的 nodeId 引用。

### 3.2 Identity boundary

`resourceId` 标识一个持久的逻辑浏览资源实例。

以下行为不改变 Resource identity：

- 普通 top-level navigation；
- redirect；
- SPA history navigation；
- fragment navigation；
- 跨 origin navigation；
- `restoreUrl` 更新；
- live Chrome Tab 被关闭；
- Resource 之后重新 materialize 成新的 Chrome Tab。

因此：

```text
Resource identity != URL identity
Resource identity != Chrome Tab identity
```

### 3.3 URL equality 不产生 identity equality

两个 Resource 可以拥有完全相同的 `restoreUrl`：

```text
R1.restoreUrl = https://example.com
R2.restoreUrl = https://example.com

R1 != R2
```

持久层不得对 `restoreUrl` 建立 identity uniqueness constraint，也不得按 URL 自动去重 Resource。

## 4. Node ↔ Resource Association

### 4.1 Cardinality

当前冻结：

```text
Node      -> 0..1 Resource
Resource  -> exactly 1 Node
```

因此：

- Node 可以没有 Resource；
- 一个 Node 当前最多拥有一个 Resource；
- 每个合法 Resource 必须且只能属于一个 Node。

### 4.2 禁止合法 orphan Resource

以下不是合法 domain state：

```text
Resource R1
└── no owning Node
```

Resource creation 与 Node association 被视为同一个 canonical domain transition。

Resource association 被终止时，该 Resource identity 的生命周期也随之终止。

### 4.3 Dangling Resource

持久层如果发现：

```text
Resource exists
AND
no Node owns it
```

该记录是：

```text
Dangling Resource
```

它属于 persistence inconsistency，而不是可寻址、可操作的 Resource。

Reconciliation 应检测并清理或进入显式恢复流程。

允许合法 orphan Resource 的替代设计保存在：

```text
idea/ORPHAN_RESOURCE_IDEA.md
```

## 5. Recovery State

### 5.1 Exactly one Recovery State

每个 Resource 在整个生命周期中必须始终拥有且仅拥有一个 Recovery State：

```text
Resource exists
=> exactly one RecoveryState exists
=> restoreUrl exists
```

以下均属于非法 persistence state：

```text
Resource without RecoveryState
RecoveryState without Resource
```

### 5.2 `restoreUrl`

`restoreUrl` 表示：

> Browser VFS 当前接受并持久保存的、用于重新 materialize 该 Resource 的恢复入口。

它不表示：

```text
当前 Chrome Tab URL
Resource identity
网页 canonical URL
完整浏览器会话快照
```

因此：

```text
currentUrl != restoreUrl
```

是正常状态，不表示数据不一致。

### 5.3 Recovery fidelity

`restoreUrl` 永远存在，但不保证能够完整恢复页面运行状态。

明确区分：

```text
restoreUrl presence != restore fidelity
```

URL 无法保证恢复 POST body、JS heap、WebSocket、未保存编辑状态等浏览器上下文。

## 6. Bootstrap Recovery Policy

Resource 创建时必须立即初始化 `restoreUrl`。自动 external Tab admission 使用以下 bootstrap policy；显式用户初始化见 §7.4。

当前简洁 bootstrap policy：

```text
1. 若 tab.pendingUrl 存在且通过 Storage Admissibility，使用 pendingUrl；
2. 否则若 tab.url 存在且通过 Storage Admissibility，使用 tab.url；
3. 否则使用 about:blank。
```

概念上：

```ts
initialRestoreUrl =
  admissible(tab.pendingUrl)
  ?? admissible(tab.url)
  ?? "about:blank";
```

`about:blank` 是合法 bootstrap fallback。初始化值不要求一开始就是高质量恢复入口。

## 7. URL Policy Framework

URL policy 保留两个独立检查阶段，即使当前 MVP 的 promotion 规则非常宽松。

### 7.1 Storage Admissibility

Storage Admissibility 回答：

> 自动产生的 candidate URL 是否允许作为 `restoreUrl` 被持久化？

Stage 8 已正式冻结 normal Recovery Promotion allowlist：

```text
ACCEPT
  http:
  https:
  chrome:
  file:
```

normal promotion 默认拒绝：

```text
about:
chrome-extension:
devtools:
javascript:
data:
blob:
view-source:
无法解析的非法 URL
```

在自动策略中，`about:blank` 仅作为 `<R1>` bootstrap fallback 合法，不作为 normal `<R3>` promotion target。显式用户输入不受此自动策略限制。

Storage Admissibility 只表示自动策略接受该 recovery candidate，不是所有持久字符串的领域结构不变量，也不保证 Chrome Runtime 一定能够成功 materialize：

```text
storable URL != guaranteed materializable URL
```

特别是 `file://` 在未授予 Chrome “Allow access to file URLs” capability 时可能无法由扩展主动 materialize，但既有 durable RecoveryState 仍然合法。完整 Stage 8 规则见 `OBSERVATION_PROJECTION.md`。

### 7.2 Recovery Promotion

Recovery Promotion 回答：

> 一个已经通过 Storage Admissibility 的 observed candidate 是否应替换当前 `restoreUrl`？

当前正式 policy：

```text
all normal-promotion-admissible new candidates -> ACCEPT
stale observation -> IGNORE
same restoreUrl   -> no-op
```

`ResourceRecoveryState.updatedAt` 用于拒绝比当前 recovery observation 更旧的异步写入。

调用顺序保持：

```text
Navigation Observation
        ↓
Storage Admissibility
        ↓
Recovery Promotion Policy
        ↓
<R3>
```

未来可以只修改 Promotion Policy，而无需修改 `NetworkResource`、`ResourceRecoveryState` 或 canonical mutation 结构。

### 7.3 Navigation error

Navigation error event 本身不构成新的 recovery candidate：

```text
onErrorOccurred
→ no candidate promotion
→ keep previous restoreUrl
```

如果 Chrome 另外观察到一个合法 URL，则由对应 URL observation 独立进入上述 policy pipeline。

### 7.4 Source-aware Policy and Explicit User Intent (Stage 10A frozen amendment)

**系统自主行为应遵守明确的默认策略。显式用户意图可以覆盖可放宽的本地策略。领域结构不变量和外部运行环境的安全约束始终有效。**

- 自动 admission / observation 继续执行既有 URL parsing、allowlist、normalization、fallback、stale/no-op 规则；用户在 Chrome 中浏览所产生的 observation 仍属自动策略来源。
- 显式用户提供的 recovery input 可以覆盖本地默认 URL policy。`attach TARGET URL` 必须保留词法解析后的字符串，含空字符串、不可解析输入和 allowlist 外的值，不自动 fallback。缺少 URL 参数仍拒绝。
- `restoreUrl` 的结构性约束为字段存在且类型为 string；不可解析或空字符串本身不构成 persistence inconsistency。Resource / RecoveryState / owner cardinality、identity、timestamp 等既有不变量保持。
- `<R1>` / `<R3>` 复用相同 canonical mutation；调用来源与可覆盖策略由 Planner / Policy 决定，不新增持久字段或 Core identity。不新增显式 `<R3>` CLI 命令。
- 覆盖是一次性的；后续符合原规则的 observation 可更新 restoreUrl，不引入 lock 或全局 disable。自动 repair 不因输入不满足默认 URL policy 而擅自替换。
- 保存字符串不等于执行导航。`open` 的实际输入解释、权限及失败处理属于 Workflow contract；Chrome 与不可覆盖的安全边界继续有效。

Implementation status: 此处为 Stage 10A 已冻结的规范修订，现有 `src/domain/invariants.ts` 仍要求 URL 可解析，旧实现及验收记录不代表新显式输入路径已经可用。Stage 10 实现必须改为字段类型/存在性检查，并验证自动策略回归及运行时失败隔离；无需数据库 schema 变更。

## 8. Recovery Mutation

Navigation Observation 不能直接写入 `restoreUrl`。

职责分离：

```text
Recovery Policy = decide
Canonical Action = mutate
```

当前 canonical mutation `<R3>` 的语义为：

```text
same resourceId
restoreUrl A -> restoreUrl B
```

更新 `restoreUrl` 永远不改变 `resourceId`。

用户显式修改恢复入口与自动 Recovery Policy 可以共用 `<R3>`；两者的来源差异属于 operation metadata / workflow，而不是不同 Resource mutation。

## 9. Presentation Projection

以下数据不属于 Resource Core：

```text
title
iconUrl
observedAt
```

它们属于 Stage 8 `ResourcePresentation` derived projection，可以持久保存，以便 dormant Resource 在 UI 中仍然具有可读展示；丢失 Presentation 不改变 Resource identity 或 Recovery State。

Stage 8 明确不采用 screenshot/Blob preview subsystem。

## 10. Runtime 边界

以下字段属于 Chrome runtime，而不是 Stage 4 Resource Domain：

```text
chromeTabId
windowId
currentUrl
pendingUrl
active
discarded
frozen
```

Stage 5 已在 `RUNTIME_BINDING.md` 中定义 `RuntimeBinding`、session persistence 与 Runtime Snapshot 边界；Stage 6 `ADMISSION_COORDINATION.md` 定义 external Tab 创建新 Node/Resource 以及 materialization correlation 的协调语义。

## 11. Canonical Resource Actions

Stage 4 当前定义三种核心 mutation semantic：

| 占位符 | 语义 | Identity 结果 |
|---|---|---|
| `<R1>` | 创建 Resource + RecoveryState + Node association | 创建新的 `resourceId` |
| `<R2>` | 终止 Resource + RecoveryState + Node association | 原 `resourceId` 生命周期终止 |
| `<R3>` | 替换当前 `restoreUrl` | `resourceId` 不变 |

### 11.1 `<R1>`

```text
Before:
Node A
└── no Resource

After:
Node A
└── Resource R1
    └── RecoveryState
        └── restoreUrl
```

`<R1>` 不允许产生以下稳定中间状态：

```text
Resource without owner Node
Resource without RecoveryState
```

### 11.2 `<R2>`

`<R2>` 终止 Resource 的持久生命周期；live Runtime 存在时的协调现由 Stage 7 `LIFECYCLE_POLICY.md` 定义：先真实关闭并解绑，再执行 `<R2>`。

### 11.3 `<R3>`

`<R3>` 只改变 Recovery State：

```text
R1.restoreUrl = A
↓
<R3>
↓
R1.restoreUrl = B
```

Resource identity 保持 `R1`。

## 12. Stage 4 State Model

只看持久 Resource Domain，合法状态只有两类：

```text
R0
Node
└── no Resource
```

```text
R1
Node
└── Resource
    └── RecoveryState
        └── restoreUrl
```

转换：

```text
R0 --<R1>--> R1
R1 --<R2>--> R0
R1 --<R3>--> R1
```

Runtime presence 由 `RUNTIME_BINDING.md` 定义，并叠加在 Stage 4 Resource invariant 之上。

## 13. Stage 4 Invariants

1. `resourceId` 使用 canonical ULID；
2. ResourceId 全局唯一、不可变、永不复用；
3. ResourceId 不由 NodeId、URL 或 Chrome `tabId` 派生；
4. 普通导航、redirect、SPA、fragment、跨 origin、close/reopen 与 `restoreUrl` 更新均不改变 `resourceId`；
5. 相同 URL 不意味着相同 Resource，禁止按 URL 去重；
6. 一个 Node 最多拥有一个 Resource；
7. 每个合法 Resource 必须且只能属于一个 Node；
8. 合法 orphan Resource 不允许存在；
9. Resource creation 与 Node association 是一个 canonical domain transition；
10. 每个 Resource 在整个生命周期中始终拥有且仅拥有一个 RecoveryState；
11. `restoreUrl` 在 Resource 创建时必须初始化为 string（显式输入可为空或不可解析，见 §7.4）；
12. `about:blank` 可以作为 bootstrap fallback；
13. `currentUrl` 与 `restoreUrl` 是独立概念；
14. Navigation Observation 不直接修改 `restoreUrl`；
15. Storage Admissibility 与 Recovery Promotion 是两个独立 policy 检查接口；
16. 当前 baseline 中，所有 normal-promotion-admissible new candidate 自动通过 Promotion Policy，stale/same-URL candidate 不产生 mutation；
17. 更新 `restoreUrl` 永远不改变 `resourceId`；
18. 无 owner 的 Resource、无 Resource 的 RecoveryState、无 RecoveryState 的 Resource 均属于 persistence inconsistency；
19. title/icon Presentation 不属于 Resource Core；
20. Chrome runtime state 不属于 Stage 4。

## 14. Stage 4 Remaining Policy Detail

Stage 4 的领域骨架已经冻结，且 Stage 8 已冻结当前 Storage Admissibility / Recovery Promotion baseline。未来仍可在不改变 Resource schema 的情况下扩展 policy，例如新增 scheme capability 或敏感 URL 过滤；任何变更必须保持 `<R3>` 不改变 Resource identity。

live Runtime 下执行 `<R2>` 的行为不属于 Stage 4；Stage 7 已冻结为 runtime teardown barrier 之后再执行 `<R2>`。
