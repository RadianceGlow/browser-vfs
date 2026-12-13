# Browser VFS — Runtime Binding Specification

本文档定义 Browser VFS 第五阶段的 **Runtime Model**。

Stage 5 建立在 `RESOURCE_SPEC.md` 已冻结的持久 Resource Domain 之上，只定义 `NetworkResource` 与 Chrome Tab runtime 的关系、session-scoped binding persistence、Runtime Snapshot 边界，以及 materialization / binding 的基本状态语义。

本阶段不负责 external Tab admission、creation-provenance parent inference、pending materialization correlation 的具体实现，也不在本文件重新定义 Node / Resource / Runtime 的跨生命周期删除策略；前者已在 `ADMISSION_COORDINATION.md`（Stage 6）归档，后者已由 `LIFECYCLE_POLICY.md`（Stage 7）冻结。

## 1. 设计目标

Stage 5 回答四个问题：

```text
1. 一个 Resource 当前是否有 live Chrome Tab？
2. 哪个 Chrome Tab materialize 了这个 Resource？
3. RuntimeBinding 在 MV3 service-worker 生命周期中如何保存和验证？
4. 哪些 Tab 数据只是 Chrome runtime facts，而不是 Browser VFS durable state？
```

Stage 5 不把 Chrome Tab identity、URL 或 window state 混入 `NetworkResource`。

## 2. RuntimeBinding

正式逻辑模型：

```ts
interface RuntimeBinding {
  resourceId: ResourceId;
  chromeTabId: number;
}
```

`RuntimeBinding` 是一个 relation，不是一等持久 identity。

明确：

```text
no bindingId
```

它只表达：

> `chromeTabId` 当前是 `resourceId` 的 live materialization。

### 2.1 不保存 `nodeId`

`RuntimeBinding` 不重复保存 `nodeId`。

owner Node 可以通过：

```text
RuntimeBinding.resourceId
        ↓
NetworkResource
        ↓
Node ↔ Resource association
        ↓
NodeId
```

确定。

因此避免维护：

```text
nodeId + resourceId + chromeTabId
```

三者之间的重复一致性。

## 3. Cardinality

当前正式冻结双向唯一性：

```text
ResourceId  -> 0..1 RuntimeBinding
chromeTabId -> 0..1 RuntimeBinding
```

因此：

- 一个 Resource 同时最多只有一个 live Chrome Tab；
- 一个 Chrome Tab 同时最多属于一个 Resource；
- 不允许一个 Resource 同时被多个 Chrome Tab materialize；
- 不允许一个 Chrome Tab 被多个 Resource 共享。

违反上述约束时不得隐式 duplicate、steal ownership 或 rebind。

## 4. Dormant / Live

Stage 4 已保证每个 Resource 始终拥有 `ResourceRecoveryState`，因此 Runtime 只需区分两种状态。

### 4.1 Dormant

```text
Resource exists
RuntimeBinding absent
```

### 4.2 Live

```text
Resource exists
RuntimeBinding exists
```

形式化：

```text
live(resource)
iff RuntimeBinding(resource) exists
```

`currentUrl`、`windowId`、`active` 等 Runtime Snapshot 字段不参与 live/dormant 判定。

## 5. Runtime Snapshot

Chrome 当前运行事实与 RuntimeBinding 分离。

当前 **暂定、可后续修改** 的最小 Core Snapshot：

```ts
interface TabRuntimeSnapshot {
  chromeTabId: number;
  windowId: number;
  currentUrl?: string;
  pendingUrl?: string;
}
```

以下字段暂不进入 Core Snapshot，但可按需从 Chrome 读取，未来可调整：

```text
active
status
discarded
frozen
pinned
groupId
incognito
...
```

关键边界：

```text
RuntimeBinding
= Resource ↔ Chrome Tab relation

RuntimeSnapshot
= current Chrome facts
```

RuntimeSnapshot 不应演化成 Browser VFS 自己维护的一份完整 `chrome.tabs.Tab` 镜像。

## 6. Authority

### 6.1 Browser VFS authoritative

Browser VFS 负责记录：

```text
RuntimeBinding relation
```

即：

```text
Resource R1 ↔ chromeTabId #173
```

### 6.2 Chrome authoritative

Chrome 负责真实 runtime facts：

```text
Tab 是否真实存在
windowId
currentUrl
pendingUrl
active / discarded / frozen / ...
```

因此，一个保存下来的 RuntimeBinding record 本身不能证明对应 Tab 此刻仍然存在，必须能够向 Chrome 验证。

## 7. RuntimeBinding Persistence

当前版本正式采用：

```text
chrome.storage.session
```

作为 `RuntimeBinding` 的 session store。

因此权威层级为：

```text
Durable Browser VFS state
├── Node
├── NetworkResource
└── ResourceRecoveryState

Browser-session state
├── RuntimeBinding
└── Stage 6/8 coordination state（见 ADMISSION_COORDINATION / OBSERVATION_PROJECTION）

Chrome live state
└── RuntimeSnapshot / actual Tab
```

`RuntimeBinding` 不写成跨 browser restart 的 durable identity claim。

## 8. Service Worker Restart

同一个 browser session 内，MV3 service worker 终止并重新启动后：

```text
chrome.storage.session
        ↓
restore RuntimeBinding records
        ↓
validate against Chrome
```

当前 stale validation baseline：

```text
same browser session
+ RuntimeBinding exists in storage.session
+ chrome.tabs.get(chromeTabId) succeeds
=> continue accepting the binding
```

MVP 不做额外的：

```text
URL equality check
title check
window/index check
document identity heuristic
```

如果 `chrome.tabs.get(chromeTabId)` 表明 Tab 不存在，则该 Binding 视为 stale：

```text
remove RuntimeBinding
Resource becomes dormant
```

## 9. Browser Restart / Extension Session Boundary

RuntimeBinding 是 browser-session scoped。

跨 browser restart 不尝试根据旧 tabId、URL、title 或 Chrome session restore 推断已有 Resource 的 Binding。

例如：

```text
R1.restoreUrl = X

browser restart
↓
Chrome restores Tab #281 with URL X
```

这并不意味着：

```text
R1 ↔ #281
```

旧 Resource R1 仍然 dormant。

如果该 Tab 之后进入 Browser VFS，则按 Stage 6 的 external/unmatched admission 规则建立新的 Node + Resource。

## 10. Binding Provenance

已有 Resource 只能绑定具有明确 Browser VFS materialization provenance 的 Chrome Tab。

合法因果链：

```text
Resource R1
↓ explicit VFS materialization intent
chrome.tabs.create(...)
↓
Tab #173
↓
RuntimeBinding(R1, #173)
```

明确禁止通过下列 heuristic 把任意现有 Tab 绑定回旧 Resource：

```text
URL matching
title matching
window/index matching
Chrome session restore matching
```

因此：

```text
same URL != same runtime identity
same URL != same Resource identity
```

## 11. External / Unmatched Tabs

任何没有已有-Resource materialization provenance 的 Tab，都不能绑定到已有 Resource。

包括：

```text
user-created Tab
external application opened Tab
extension install 前已存在的 Tab
Chrome session-restored Tab
其他 unmatched Tab
```

当前原则：

```text
unmatched Tab
↓
new Node
↓
new NetworkResource
↓
new RuntimeBinding
```

具体 Node creation、parent inference、initial orderKey 与 admission sequencing 已在 `ADMISSION_COORDINATION.md`（Stage 6）中归档。

## 12. Canonical Runtime Actions

Stage 5 使用四个 canonical runtime semantic。

### 12.1 `<T1>` — Materialize New Runtime

语义：

> 根据已有 Resource 的 Recovery State 创建一个新的普通 Chrome Tab，并建立 RuntimeBinding。

前置条件：

```text
Resource exists
Resource has mandatory RecoveryState
Resource has no RuntimeBinding
```

正常路径：

```text
Resource.restoreUrl
      ↓
<T1>
      ↓
chrome.tabs.create(...)
      ↓
RuntimeBinding(resourceId, chromeTabId)
```

若 Resource 已 live，则 `<T1>` 失败；不得隐式 activate、duplicate 或 replace existing binding。

`tabs.onCreated` correlation 的具体机制见 `ADMISSION_COORDINATION.md`。

### 12.2 `<T2>` — Destroy Live Runtime

语义：

> 主动请求 Chrome 关闭 Resource 当前对应的 Chrome Tab，并使 Resource 回到 dormant。

正常副作用：

```text
chrome.tabs.remove(chromeTabId)
```

`<T2>` 不删除 Resource、不修改 RecoveryState、不修改 Node association。

### 12.3 `<T3>` — Bind Existing Runtime

语义：

> 为已经存在的 Chrome Tab 建立 RuntimeBinding。

基础前置条件：

```text
Resource exists
Resource has no RuntimeBinding
Chrome Tab exists
chromeTabId is not bound elsewhere
```

如果 Resource 在当前 Tab admission 之前已经存在，则还必须具备明确 VFS materialization provenance。

因此 `<T3>` 不是“把任意现有 Tab 接到任意旧 Resource”的公开语义。

对于 external/unmatched Tab，Stage 6 应先创建新的 Node + Resource，再由 `<T3>` 完成新 Resource 与该 Tab 的 binding。

### 12.4 `<T4>` — Unbind Runtime Without Destroying Tab

语义：

> 移除 RuntimeBinding，而不主动调用 `chrome.tabs.remove()`。

典型来源：

```text
tabs.onRemoved
stale binding validation
runtime disappearance
integration repair
```

必须区分：

```text
<T2> = request Chrome runtime destruction
<T4> = let Browser VFS acknowledge / repair binding disappearance
```

## 13. Materialization Failure

当前版本采用简化失败策略。

### 13.1 Chrome create 失败

如果：

```text
chrome.tabs.create(...)
→ fail
```

则：

```text
Resource remains dormant
no RuntimeBinding is created
```

### 13.2 Tab 创建成功但 Binding 建立失败

如果：

```text
chrome.tabs.create(...)
→ Tab #173 created
↓
RuntimeBinding establishment fails
```

当前版本明确：

```text
DO NOT close the created Tab
DO NOT automatically retry
DO NOT silently rebind it to the original Resource
```

结果：

```text
original Resource remains dormant
created Chrome Tab remains outside that Resource binding
```

系统应报告严重错误。

错误码体系、统一 Error Handler、retry / compensation framework 暂不在本阶段设计；随着后续体系完善再扩充。

失败残留 Tab 后续如果进入正常 admission，应作为 unmatched Tab 建立新的 Node + Resource，而不是偷偷恢复到原 Resource。

## 14. `tabs.onReplaced`

当前 **暂定、可后续修改** 的默认语义：

```text
RuntimeBinding(R1, oldTabId)
↓ tabs.onReplaced
RuntimeBinding(R1, newTabId)
```

即原位替换 relation 中的 `chromeTabId`。

不把 replacement 解释成：

```text
live → dormant → live
```

也不要求对外表现为 `<T4> + <T3>`。

该默认方案的目标是保持 NodeId / ResourceId 和同一 live materialization 的连续性。

具体 Chrome event adapter 处理见 `ADMISSION_COORDINATION.md`（Stage 6）。

## 15. Stage 5 State Model

Stage 4 的持久状态：

```text
S1
Node
└── Resource
    └── RecoveryState
```

Stage 5 live 状态：

```text
S2
Node
└── Resource
    ├── RecoveryState
    └── RuntimeBinding
```

转换：

```text
S1 --<T1> / valid <T3>--> S2
S2 --<T2> / <T4>-------> S1
```

失败的 `<T1>` 在 Browser VFS domain state 上保持：

```text
S1 → S1
```

即使 Chrome 外部可能留下一个未绑定 Tab。

## 16. Stage 5 Invariants

1. `RuntimeBinding` 与 `NetworkResource` 分离；
2. `RuntimeBinding` 只包含 `resourceId` 与 `chromeTabId`；
3. `RuntimeBinding` 不使用 `bindingId`；
4. `ResourceId -> 0..1 RuntimeBinding`；
5. `chromeTabId -> 0..1 RuntimeBinding`；
6. `RuntimeBinding` 不保存 `nodeId`；
7. Runtime Snapshot 与 RuntimeBinding 分离；
8. Chrome 对当前 live Tab facts 具有权威性；
9. `chrome.storage.session` 是当前版本正式 RuntimeBinding session store；
10. Service Worker restart 后允许从 `storage.session` 恢复 Binding，但必须向 Chrome 验证；
11. Browser restart 不通过 URL/title/session heuristic 恢复旧 Binding；
12. 已有 Resource 只能绑定具备显式 VFS materialization provenance 的 Tab；
13. unmatched Tab 不得绑定到已有 Resource；
14. unmatched Tab 进入 VFS 时必须建立新 Node + 新 Resource；
15. `same URL` 不参与 RuntimeBinding identity recovery；
16. materialization failure 不修改 Resource identity 或 RecoveryState；
17. Binding establishment failure 不关闭已创建 Tab；
18. Binding establishment failure 不自动 retry 或 rebind；
19. Binding establishment failure 应报告严重错误；
20. Resource 是否 live 只由 RuntimeBinding presence 决定。

## 17. Provisional Defaults

以下三项当前采用默认方案，但必须明确标记为 **可后续修改**：

### 17.1 RuntimeSnapshot Core Fields

当前：

```text
chromeTabId
windowId
currentUrl?
pendingUrl?
```

### 17.2 `tabs.onReplaced`

当前：原位替换 RuntimeBinding 的 `chromeTabId`，不产生 dormant transition。

### 17.3 Stale Binding Validation

当前：同一 browser session 内，`storage.session` Binding 存在且 `chrome.tabs.get(tabId)` 成功，即继续承认 Binding；不做 URL/title 等二次匹配。

## 18. Deferred Topics

以下不在 Stage 5 完成前阻塞架构推进：

```text
完整 Runtime action error matrix
统一 error code / error handler
retry framework
compensation framework
operation log
```

这些可以随着 Stage 6–12 的实际失败边界逐步扩充。

Stage 6 已归档于 `ADMISSION_COORDINATION.md`，其中已定义 external admission、PendingMaterialization、`tabs.onCreated` correlation、explicit parent、initial admission placement 与 restart ordering。

Stage 7 已在 `LIFECYCLE_POLICY.md` 冻结 live Resource termination、`<U10>/<U11>/<U12>` 的 runtime/resource barriers，以及正常 steady state 不产生 intentionally unmanaged Tab 的规则。

Stage 10A/B 已归档用户命令与公共 CLI 契约；Stage 10 Application / Workflow 已选执行设计见 WORKFLOW_EXECUTION，C/W 目标窗口策略见 INTERACTION_HOST；实现验收仍待完成，以及 Stage 12 的 retry / compensation / journal / reconciliation 与更强 stale-binding failure testing。

## 19. Stage Status

```text
Stage 5 — Runtime Model
Status: archived; selected runtime validation/replacement details remain provisional defaults
```

其中 RuntimeBinding identity、cardinality、session store 与 binding provenance 已冻结；第 17 节的 RuntimeSnapshot / stale-binding validation / replacement handling 保留为 provisional defaults，最终 hardening 留到 Stage 12。
