# Browser VFS — Resource Structure Overview

本文档汇总 Browser VFS 当前已经冻结或建立边界的主要领域结构。详细规范分别见：

- `NODE_SPEC.md`：Node identity 与最小跨域关联；
- `TREE_SPEC.md`：Root、parent、orderKey 与 topology operations；
- `ADDRESSING_SPEC.md`：NameBinding 与 Abstract Address resolver；
- `RESOURCE_SPEC.md`：NetworkResource identity、association、RecoveryState 与 URL policy；
- `RUNTIME_BINDING.md`：RuntimeBinding、session persistence、binding provenance 与 Runtime Snapshot；
- `ADMISSION_COORDINATION.md`：external Tab admission、durable admission parent selection 与 materialization correlation；
- `LIFECYCLE_POLICY.md`：Node / Resource / Runtime 的跨生命周期正常路径与 barriers；
- `OBSERVATION_PROJECTION.md`：Navigation Observation、Recovery Promotion 与 last-known Presentation；
- `PERSISTENCE_MODEL.md`：IndexedDB v3、session state、transaction 与 migration；
- `CORE_PROTOCOL.md`：Canonical Action、Observation、Integration、Query 与 User Workflow 占位协议。
- `CLI_VOCABULARY.md`：Stage 10A 冻结的 19 个 CLI token；
- `CLI_COMMANDS.md`：用户级命令契约；
- `CLI_GRAMMAR.md`：Stage 10B 公共 CLI 语法；
- `CLI_SESSION.md`：Stage 10B CLI 会话；
- `STAGE10_PLAN.md`：Stage 10C/D/E 已确认设计、详细规范索引及待实现验收。

## 1. 总体分层

当前系统不把“网页、Chrome Tab、名称、树位置”揉成一个对象，而按权威性和职责拆分：

```text
Browser VFS
│
├─ Node / Tree Core
│  ├─ Node identity
│  ├─ parent
│  └─ orderKey
│
├─ Addressing Layer
│  └─ NameBinding(nodeId, name)
│
├─ Network Resource Subsystem
│  ├─ Association
│  ├─ Resource Domain
│  │  ├─ Resource Identity
│  │  └─ Recovery State
│  ├─ Runtime
│  │  ├─ RuntimeBinding
│  │  └─ Runtime Snapshot
│  ├─ Observation / Presentation
│  │  ├─ Navigation Observation
│  │  ├─ Recovery Promotion → <R3>
│  │  └─ ResourcePresentation
│  │     ├─ title
│  │     └─ iconUrl
│  └─ Integration / Coordination
│     ├─ Admission Context
│     │  └─ selectedAdmissionParent
│     ├─ PendingMaterialization
│     ├─ Chrome adapters
│     ├─ Runtime Coordinator
│     └─ Reconciler
│
└─ Command System
   ├─ Canonical Actions
   ├─ Observation Protocol
   ├─ Integration Procedures
   ├─ Query Protocol
   └─ User Workflows
```

## 2. Node / Tree Core

当前逻辑分层：

```text
Node Identity
└── id: NodeId(16 random + 10 time)

Tree Topology
├── nodeId
├── parent: Root | NodeId
└── orderKey

Resource Association
├── nodeId
└── resourceId: ResourceId(ULID)
```

职责：

```text
NodeId
→ Node identity

parent + orderKey
→ physical topology

Node ↔ Resource association
→ optional Resource ownership relation
```

Stage 9 已冻结物理持久化：`resourceId` 不进入 Node record；Resource record 通过 `nodeId` unique index 表达 association。领域 cardinality 保持不变。

Node 不保存 `name`、URL、title/icon Presentation 或 RuntimeBinding。

## 3. Physical Tree

系统存在唯一纯虚拟 Root：

```text
/
```

Root 不是 Node，也没有 ID。

所有正规 Node：

- 恰好一个 parent；
- 最终沿 parent 链可达 Root；
- 不允许形成环。

Sibling order 使用：

```text
(orderKey, id)
```

得到稳定 total order。

Tree mutation 只改变 topology，不隐式改变 Address Binding 或 Resource identity。

## 4. Addressing Layer

NameBinding：

```ts
interface NameBinding {
  nodeId: NodeId;
  name: string;
}
```

当前：

```text
Node -> 0..1 NameBinding
name -> non-unique
```

Address Resolver 支持：

```text
/
.
..
@FULL_NODE_ID
@SHORT_ID
name component
```

name 与 constrained `@ID` component 可以穿透 unnamed Node；中间 candidate set 可以多值；只在完整表达式结束后按调用方 cardinality 判断歧义。

## 5. Network Resource Domain

### 5.1 Identity 与 Association

Resource 使用独立 ULID：

```ts
interface NetworkResource {
  resourceId: ResourceId;
}
```

当前基数：

```text
Node      -> 0..1 Resource
Resource  -> exactly 1 Node
```

合法 orphan Resource 被禁止。

因此：

```text
Resource creation + Node association
```

是一个 canonical domain transition。

无 owner 的持久 Resource 属于 dangling data，而不是合法可操作对象。

### 5.2 Recovery State

每个 Resource 始终且仅拥有一个 RecoveryState：

```ts
interface ResourceRecoveryState {
  resourceId: ResourceId;
  restoreUrl: string;
}
```

强 invariant：

```text
Resource exists
=> RecoveryState exists
=> restoreUrl exists and is a string
```

`about:blank` 可以作为 bootstrap fallback。

### 5.3 Resource identity 与 URL 解耦

普通 navigation、redirect、SPA、fragment、跨 origin、close/reopen 与 `restoreUrl` 更新都不改变 `resourceId`。

相同 URL 也不意味着相同 Resource：

```text
R1.restoreUrl == R2.restoreUrl
```

仍然允许：

```text
R1 != R2
```

## 6. Recovery Policy

Runtime 的 `currentUrl` 不直接覆盖 `restoreUrl`。

流程：

```text
Navigation Observation
        ↓
Storage Admissibility Check
        ↓
Recovery Promotion Policy
        ↓
<R3>
        ↓
restoreUrl update
```

当前 MVP：

```text
all storable observed candidate URLs -> promote
```

但 Storage Admissibility 与 Promotion Policy 两个检查接口都保留，以便未来加入 transient/OAuth/sensitive URL 等过滤，而不修改 Resource schema。

当前自动 admission bootstrap 规则：

```text
admissible pendingUrl
else admissible url
else about:blank
```

Stage 10A 显式 `attach` 保留任意 recovery input string（含空字符串），不执行自动 fallback；后续自动 promotion 不变。见 `RESOURCE_SPEC.md` §7.4。旧实现适配待 Stage 10。

## 7. Runtime

详细规范见 `RUNTIME_BINDING.md`。

### 7.1 RuntimeBinding

正式逻辑模型：

```ts
interface RuntimeBinding {
  resourceId: ResourceId;
  chromeTabId: number;
}
```

当前冻结：

```text
ResourceId  -> 0..1 RuntimeBinding
chromeTabId -> 0..1 RuntimeBinding
no bindingId
```

RuntimeBinding 只表达 Resource 与 Chrome Tab 的 live materialization relation，不保存 `nodeId`，也不承载 current URL / window 等 runtime facts。

RuntimeBinding 是 browser-session scoped state，当前正式 session store 为：

```text
chrome.storage.session
```

已有 Resource 只能绑定具有明确 VFS materialization provenance 的 Tab；不得按 URL、title、window/index 或 Chrome session restore heuristic 接回旧 Resource。没有既有-Resource provenance 的 Tab 进入 VFS 时必须建立新的 Node + Resource。

### 7.2 Runtime Snapshot

Chrome 当前事实单独建模。当前 **暂定、可后续修改** 的最小 Core Snapshot：

```text
chromeTabId
windowId
currentUrl?
pendingUrl?
```

`active`、`status`、`discarded`、`frozen`、`pinned`、`groupId`、`incognito` 等暂按需读取，不进入 Core Snapshot。

这些状态的 source of truth 是 Chrome，而不是 Browser VFS。

因此：

```text
currentUrl != restoreUrl
```

是正常状态。

### 7.3 Session Validation / Replacement

Service Worker restart 后可从 `chrome.storage.session` 恢复 Binding，并向 Chrome 校验。当前 **provisional default**：同一 browser session 内 `tabs.get(chromeTabId)` 成功即可继续承认 Binding，不做 URL/title 二次匹配。

`tabs.onReplaced` 当前 **provisional default**：原位把 Binding 的 `chromeTabId` 从 old 替换为 new，不产生 `live -> dormant -> live`。

Binding establishment 失败时，当前版本不关闭已创建 Tab、不自动 retry 或 rebind；原 Resource 保持 dormant，并报告严重错误。完整 error framework 后置。

## 8. Observation / Projection

### 8.1 Navigation Observation

来自 `chrome.webNavigation` / `chrome.tabs` 的 navigation facts 首先进入 Observation 层，不直接成为持久 Resource mutation。

### 8.2 Presentation Projection

```text
title
iconUrl
```

属于 persistent last-known `ResourcePresentation`，可以跨 browser restart 保留，但仍是 derived projection，不是 Resource Core。

Stage 8 明确不采用 screenshot/Blob preview subsystem。UI 的“预览”只由 last-known title + icon 组合。

## 9. Integration / Coordination

详细规范见 `ADMISSION_COORDINATION.md`。

Chrome 是外部 runtime system，会自主创建、关闭、替换和移动 Tabs。Integration / Coordination 层负责：

```text
Chrome event -> Observation / candidate
Domain intent -> Chrome API
startup reconciliation
PendingMaterialization correlation
external Tab admission
RuntimeBinding repair
```

### 9.1 Durable Admission Context

Stage 6 定义：

```ts
type AdmissionParent = Root | NodeId;

interface AdmissionContext {
  selectedAdmissionParent: AdmissionParent;
}
```

`selectedAdmissionParent` 是 durable、全局、单值设置，初始为 Root；与 cwd、普通 UI selection、active Tab / Window 独立。被选 Node 删除时回 Root。

External Tab parent policy：

```text
onCreatedNavigationTarget(sourceTabId -> destinationTabId)
  + source resolves to managed/pending-admission Node
    -> explicit parent
otherwise
    -> selectedAdmissionParent
```

explicit parent 始终优先。`openerTabId`、URL/title/window/index/active-tab 都不是 parent positive evidence。

### 9.2 External Admission

`tabs.onCreated` 开始 candidate classification；普通实时创建路径在首次 top-level `webNavigation.onCommitted` 时完成 parent classification，以接收 `onCreatedNavigationTarget` claim。确认 external 后：

```text
<V1> Create Node (append-last)
↓
<R1> Create Resource + RecoveryState + association
↓
<T3> Bind existing Chrome Tab
```

new admission 的 `<V1>` initial placement 与 `<V5>` 的 target-parent placement 现在都采用 append-last；两者仍是不同 Core mutation。

### 9.3 Materialization Correlation

`PendingMaterialization` 使用 `chrome.storage.session`，核心包含：

```text
operationId
resourceId
chromeTabId?
bindingCommitted
creationObserved
```

`NewTabCandidate`、`NavigationTargetClaim(sourceTabId -> destinationTabId)`、first-commit 与 pending-navigation 都是 `chrome.storage.session` browser-session coordination state。它们不是 durable topology identity。Materialization correlation 只使用 exact `chromeTabId`，不使用 URL/title/window/index/time heuristic；NavigationTargetClaim 只决定 external admission 的 creation parent。

Service Worker restart 时先恢复/校验 RuntimeBinding、PendingMaterialization 与 admission/navigation coordination state，再计算 unmatched Tabs；unknown-tabId Pending 无法可靠恢复时终止该 attempt，不进行 heuristic rebind。

Chrome event 不应直接改 physical topology 或 Resource identity。`onMoved` / `onAttached` / `onDetached` 只改变 runtime facts，不触发 `<V5>/<V6>`。

## 10. 权威性划分

### 10.1 Browser VFS authoritative

```text
Node identity
physical parent / orderKey
NameBinding
Node ↔ Resource association
resourceId
restoreUrl
selectedAdmissionParent
```

### 10.2 Chrome authoritative

```text
Chrome Tab 是否存在
chromeTabId 当前 runtime identity
windowId
currentUrl
pendingUrl
active / discarded / frozen
```

### 10.3 Derived persistent projection

```text
title
iconUrl
```

### 10.4 Policy-produced persistent state

`restoreUrl` 的候选来源可以是 Chrome observation，但只有通过 Browser VFS policy 并执行 canonical mutation 后，才成为持久权威状态。

### 10.5 Physical persistence

Stage 9 已冻结：

```text
IndexedDB browser-vfs v3
├── nodes
├── nameBindings
├── resources   // physically includes mandatory recovery fields
├── presentation
└── settings

chrome.storage.session
├── RuntimeBinding
├── PendingMaterialization
└── admission/navigation coordination
```

详细 schema、transaction、migration 与 restart 语义见 `PERSISTENCE_MODEL.md`。

## 11. Core Protocol / Interaction Architecture

Network Resource / Runtime canonical mutation 只以 placeholder 标识：

```text
<R1> <R2> <R3>
<T1> <T2> <T3> <T4>
```

具体英文语义说明不构成 canonical action name；CLI meaningful token 由 Stage 10 独立分配。

Observation、Integration Procedure、Query 与 User Workflow 使用不同占位命名空间，详见 `CORE_PROTOCOL.md`。

CLI meaningful token 与这些 placeholder 解耦，19 个正式 token 及未来候选状态见 `CLI_VOCABULARY.md`。Workflow Planner 根据 resolved user intent 与当前状态生成 ActionPlan。

## 12. 当前状态边界

只看 Resource Domain：

```text
R0 = Node only
R1 = Node + Resource + RecoveryState
```

叠加 Runtime 后：

```text
S0 = Node only
S1 = Node + Resource + RecoveryState, no RuntimeBinding
S2 = Node + Resource + RecoveryState + RuntimeBinding
```

Stage 1–4 的 Node/Tree/Addressing/Resource 核心已归档；Stage 5 Runtime Model 的 identity/cardinality/session/provenance 已冻结，少量 runtime snapshot / replacement validation 仍为 provisional default；Stage 6–9 的 Admission、Cross-Lifecycle、Observation/Presentation 与 Persistence 已归档并通过相应直接测试与真实 Chromium 门禁。

下一阶段从 Stage 10 Application Command Layer 开始；`<V5>` 的 Core placement 已冻结为 append-last，`<V6>` 已冻结为 exact sibling-slot insertion。Stage 10A 已冻结 CLI vocabulary、命令级 position syntax 与用户意图；Stage 10B 已冻结公共 grammar/session；Application API (10C)、Workflow execution (10D) 已选设计，10E 实现与验收待推进；见 STAGE10_PLAN。跨系统 crash recovery、journal、compensation、corruption repair 与 adversarial event hardening 留待 Stage 12。
