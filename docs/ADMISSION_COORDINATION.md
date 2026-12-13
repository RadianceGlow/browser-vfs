# Browser VFS — Chrome Admission & Coordination Specification

本文档归档 Browser VFS 第六阶段的 **Chrome Admission & Coordination**。

Stage 6 建立在 `RESOURCE_SPEC.md` 与 `RUNTIME_BINDING.md` 之上，负责：

- genuine new Chrome Tab 的 admission；
- external Tab 的初始 Node parent / sibling placement；
- Browser VFS 主动 materialization 与 `tabs.onCreated` 的精确 correlation；
- service-worker restart 后的 session coordination recovery；
- Chrome runtime event 与 VFS topology 之间的权威边界。

本阶段本身不定义 Node / Resource / Runtime 的跨生命周期删除策略；这些组合行为现已由 Stage 7 的 `LIFECYCLE_POLICY.md` 冻结。

---

## 1. 核心目标

Stage 6 解决三个问题：

```text
1. 一个 genuine new Chrome Tab 是否应该创建新的 Node + Resource？
2. 如果创建，新 Node 的初始 parent / sibling position 是什么？
3. Browser VFS 自己创建的 Tab 如何避免被 tabs.onCreated 二次导入？
```

基本原则：

> Chrome runtime 可以产生新的 admission input，但不能成为 durable VFS tree 的第二份 topology authority。

---

## 2. 已继承的 Identity 约束

Stage 5 已冻结：已有 Resource 只有在存在明确 VFS materialization provenance 时，才能获得新的 RuntimeBinding。

禁止通过以下 heuristic 把任意 Tab 接回旧 Resource：

```text
URL equality
title equality
window / tab index
Chrome session restore similarity
history / recently closed similarity
```

因此，没有 existing-Resource provenance 的 Tab 如果进入 Browser VFS，必须建立：

```text
new Node
+ new Resource
+ new RuntimeBinding
```

`same URL` 永远不等于 `same Resource`。

---

## 3. Durable Tree 与 Runtime 的重启边界

Browser VFS Tree 是 durable logical state。

浏览器重启不得：

```text
从当前 Chrome Tabs 重建 Tree
删除原有 Node / topology
因为 RuntimeBinding 消失而删除 Resource
```

浏览器重启后，下列 durable state 继续存在：

```text
Node identity
Tree topology(parent / orderKey)
NameBinding
Node ↔ Resource association
Resource identity
RecoveryState.restoreUrl
selectedAdmissionParent
```

而 RuntimeBinding 是 browser-session scoped，允许在 browser restart 后消失。

因此：

```text
browser restart
    ↓
existing Tree / Resource state survives
    ↓
old Resources may become dormant
```

Chrome 自己恢复出的 Tabs 不会因此自动重新绑定旧 Resource；没有当前 session 的明确 provenance 时，它们按照 unmatched Tab 处理。

---

## 4. Admission Parent Selection

### 4.1 模型

Stage 6 定义一个 durable、全局、单值的 admission setting：

```ts
type AdmissionParent = Root | NodeId;

interface AdmissionContext {
  selectedAdmissionParent: AdmissionParent;
}
```

语义：

> `selectedAdmissionParent` 是没有 explicit parent 的 genuine new Tab 创建 Node 时所使用的默认 parent。

初始值：

```text
selectedAdmissionParent = Root
```

### 4.2 与其他 selection 分离

`selectedAdmissionParent` 明确独立于：

```text
cwd
ordinary Tree UI selection
active Tab
active Window
recently used Node
```

尤其：

```text
cwd != selectedAdmissionParent
```

是合法且常见的状态。

用户必须能够显式改变 `selectedAdmissionParent`；Stage 10A 已冻结 CLI `config admission.parent TARGET`（见 `CLI_COMMANDS.md` §20）；Tree UI 暴露仍留 Stage 11。Stage 9 已冻结其物理 durable backend：`IndexedDB browser-vfs v2` 的 `settings` store。

### 4.3 Durable semantics

`selectedAdmissionParent` 在 browser restart 后保留。

它持久化 resolved identity，而不是 path / name：

```text
Root
or
canonical NodeId
```

Root 仍是纯虚拟 Root，不需要伪造 `ROOT_ID`。

### 4.4 Referential integrity

合法状态只有：

```text
Root
or an existing NodeId
```

如果被选中的 Node 被删除：

```text
selectedAdmissionParent -> Root
```

`<U11>` 的 doomed subtree 包含它时同理。

以下 mutation 不改变 selection：

```text
<V5>
<V6>
<A1>/<A2>/<A3>
```

因为 canonical NodeId 不变。

在真正执行 admission `<V1>` 前必须再次验证 parent。若 selection 因并发删除或持久化异常已失效，则使用 Root，并修复 dangling selection。

---

## 5. Explicit Parent

### 5.1 定义

只有 Chrome 明确报告的 source-target navigation provenance 才能形成 explicit parent。

当前版本的 positive evidence 是：

```text
webNavigation.onCreatedNavigationTarget
    sourceTabId -> destination tabId
```

`Tab.openerTabId` **不再构成 positive evidence**。Chromium 144 实测中，普通 `Ctrl+T`、tab-strip `+`、菜单 New Tab 以及 `tabs.duplicate()` 都可能携带指向原 active Tab 的 `openerTabId`，因此它不足以表达 Browser VFS 所需的“明确 parent”语义。

### 5.2 Managed navigation source

如果：

```text
onCreatedNavigationTarget
    sourceTabId -> newTabId
        ↓
sourceTabId RuntimeBinding
        ↓
Resource
        ↓
owner Node
```

则：

```text
explicitParent = owner Node
```

### 5.3 Source admission pending

如果 `sourceTabId` 对应的 genuine new external Tab 已进入 admission，但其 Node 尚未创建完成：

```text
NavigationTargetClaim(sourceTabId -> childTabId)
    ↓
WAIT_PARENT
    ↓
source admission obtains NodeId
    ↓
explicitParent = source Node
```

此时不得因为 NodeId 暂时尚未产生而提前 fallback 到 `selectedAdmissionParent`。

如果 source admission 最终无法产生合法 Node，则 explicit parent 解析失败，再使用 `selectedAdmissionParent`。

### 5.4 不构成 explicit parent 的信息

以下都不是 explicit parent 的 positive evidence：

```text
Tab.openerTabId alone
URL / title similarity
same Chrome window
adjacent tab.index
currently active Tab
cwd
recently selected Node
sourceTabId that cannot resolve to managed/pending-admission Node
```

`openerTabId` 可以保留用于 diagnostics，但不得据此决定 topology。

### 5.5 Parent precedence

新 external Tab 的 parent 选择固定为：

```text
explicit parent from NavigationTargetClaim, if resolvable
    >
selectedAdmissionParent
```

没有第三层 heuristic fallback。

在 `<V1>` 前仍需验证 chosen parent 存在；若 explicit parent 在并发窗口中已被删除，则重新执行 fallback selection validation，最终至少可回到 Root。

---

## 6. New External Tab Admission

### 6.1 Discovery 与 classification boundary

真正的新 Tab 从 `chrome.tabs.onCreated` 开始 admission classification，但 `tabs.onCreated` **不是 external topology 的最终判定点**。

`tabs.onCreated` 只登记 transient `NewTabCandidate`。对于普通实时创建路径，external parent classification 等到该 Tab 的首次 top-level：

```text
webNavigation.onCommitted(frameId = 0)
```

再最终确定。

原因是 `webNavigation.onCreatedNavigationTarget` 与 `tabs.onCreated` 的 listener 顺序不能假定；Chromium 144 普通使用实测中，source-target event 可能出现在 `tabs.onCreated` 前或紧随其后，但页面派生的新 Tab 均在首次 top-level commit 前提供了 claim。

因此不采用固定毫秒 debounce。

### 6.2 `onCreated` 不直接 mutation

`tabs.onCreated` handler 不直接执行：

```text
<V1> + <R1> + <T3>
```

而只产生：

```ts
interface NewTabCandidate {
  chromeTabId: number;
}
```

Coordinator 同时可以收到：

```text
NavigationTargetClaim {
  sourceTabId;
  destinationTabId;
}
```

并以 `destinationTabId` 精确关联 Candidate。

Candidate 最终分类为：

```text
MATERIALIZED
or
EXTERNAL
```

### 6.3 External finalization

在首次 top-level commit 到达后，如果 Candidate 已排除 VFS PendingMaterialization：

```text
NavigationTargetClaim exists
AND sourceTabId resolves to managed/pending-admission Node
    -> EXTERNAL with explicit parent

otherwise
    -> EXTERNAL under selectedAdmissionParent
```

不使用 `openerTabId`、URL、transitionType 或时间接近程度补猜 parent。

`transitionType` 可用于 diagnostics，但不是 topology authority。

### 6.4 Candidate persistence

Stage 9 已正式把尚未完成分类的 admission coordination state 放入 `chrome.storage.session`：

```text
NewTabCandidate
NavigationTargetClaim
firstTopLevelCommitted
pendingNavigation
```

因此 service worker 中断后可以恢复 creation-time source-target provenance 与尚未完成的 candidate classification，而不依赖 worker global memory。

这些记录仍然只是 browser-session coordination state，不是跨 browser restart 的 durable topology identity。

---

## 7. External Admission Canonical Sequence

Candidate 被确认 `EXTERNAL` 后：

```text
resolve NavigationTargetClaim, if any
    ↓
if source admission pending: wait for NodeId
    ↓
choose explicit parent or selectedAdmissionParent
    ↓
validate chosen parent
    ↓
<V1> Create Node
    parent = chosen parent
    initial position = append-last
    ↓
<R1> Create Resource + RecoveryState + Node association
    ↓
<T3> Bind existing Chrome Tab
```

该顺序冻结为：

```text
<V1> -> <R1> -> <T3>
```

因为 Stage 4 禁止合法 orphan Resource，`<R1>` 必须以已经存在的 owner Node 为前置条件。

对于 external admission，`<T3>` 绑定的是**为该 Tab 刚创建的 Resource**，不是把 arbitrary Tab 接入某个历史 Resource。

---

## 8. Initial Sibling Placement

新 admission Node 在 chosen parent 下采用：

```text
append-last
```

也就是生成一个 `orderKey`，使它位于当前 existing siblings 之后。

Chrome 的：

```text
tab.index
window tab-strip order
```

不参与 VFS sibling ordering。

该规则冻结 new admission 的 `<V1>` initial placement；`TREE_SPEC.md` 另外冻结 `<V5>` 的 target-parent placement 为 append-last。两者语义独立，但当前采用相同 placement rule。

---

## 9. PendingMaterialization

### 9.1 目的

`PendingMaterialization` 证明某个新 Chrome Tab 来自 Browser VFS 对已有 Resource 的明确 materialization operation。

它不是：

```text
RuntimeBinding
Resource state
Tree state
```

而是 session-scoped coordination state。

### 9.2 正式结构

当前结构：

```ts
type OperationId = ULID;

interface PendingMaterialization {
  operationId: OperationId;
  resourceId: ResourceId;
  chromeTabId?: number;
  bindingCommitted: boolean;
  creationObserved: boolean;
}
```

字段语义：

```text
operationId
  materialization attempt 的 coordination identity

resourceId
  明确要 materialize 的 existing Resource

chromeTabId?
  tabs.create() 返回后写入的精确 Tab identity

bindingCommitted
  本 attempt 的 RuntimeBinding 已成功建立

creationObserved
  tabs.onCreated 已被 coordinator 消费/抑制，
  或 restart reconciliation 已确认该 creation 已被 accounted for
```

### 9.3 Store

正式 session store：

```text
chrome.storage.session
```

因此以下都属于 browser-session state：

```text
RuntimeBinding
PendingMaterialization
NewTabCandidate
NavigationTargetClaim
firstTopLevelCommitted
pendingNavigation
```

它们语义独立，不进入 IndexedDB durable Tree/Resource identity。

---

## 10. Materialization Operation Ordering

对 dormant Resource `R1` 执行 `<T1>`：

```text
1. allocate operationId O1
2. persist PendingMaterialization(O1, R1)
3. call chrome.tabs.create(...)
4. receive exact chromeTabId
5. persist Pending.chromeTabId
6. commit RuntimeBinding(R1, chromeTabId)
7. mark bindingCommitted = true
8. consume/suppress matching onCreated observation
9. mark creationObserved = true
10. when both flags are true, delete Pending
```

关键 invariant：

> Pending 必须在调用 `chrome.tabs.create()` 之前持久化。

这样 Browser VFS 至少知道存在一个未完成的 materialization attempt。

---

## 11. `tabs.create()` / `tabs.onCreated` Correlation

### 11.1 禁止 heuristic correlation

Correlation 只使用最终精确的：

```text
chromeTabId
```

不得使用：

```text
URL
requested URL
windowId
tab.index
title
时间接近程度
```

作为 identity matching。

### 11.2 create result first

如果：

```text
Pending O1(R1)
↓
tabs.create resolves Tab #173
↓
Pending O1(R1, #173)
↓
onCreated(#173)
```

则 Candidate #173 精确匹配 Pending，分类为：

```text
MATERIALIZED(R1)
```

不得创建新 Node / Resource。

### 11.3 onCreated first

如果：

```text
Pending O1(R1, tabId unknown)
↓
onCreated(#173)
```

并且仍存在至少一个 `chromeTabId` 未知的 materialization attempt，则 Candidate #173 暂时进入 `UNRESOLVED`。

当 `tabs.create()` 返回并把某个 Pending 的 `chromeTabId` 写成 `#173` 后：

```text
Candidate #173 -> MATERIALIZED
```

### 11.4 External confirmation boundary

Candidate 只有在两类条件都满足后才最终进入 external admission：

```text
A. materialization exclusion
   candidate does not match any known Pending.chromeTabId
   AND
   there is no unresolved Pending with chromeTabId absent

B. creation-context boundary
   first top-level webNavigation.onCommitted for candidate has been observed
```

在 B 之前，Coordinator 继续接受 keyed by destination `tabId` 的 `onCreatedNavigationTarget` claim。

达到 B 后：

```text
valid NavigationTargetClaim -> explicit-parent external admission
no valid claim              -> selectedAdmissionParent external admission
```

因此不采用固定毫秒 debounce，也不使用 `openerTabId` 补猜。

多个并发 `<T1>` 可以同时存在；Candidate 先等待所有可能相关的 unknown-tabId attempts 解析，再按首次 top-level commit boundary 完成 external classification。

---

## 12. RuntimeBinding Commit Ownership

正常主动 materialization 中，RuntimeBinding commit 由 `<T1>` materialization operation owner 负责。

`tabs.onCreated` coordinator 的职责是：

```text
classify candidate
suppress duplicate external admission
record creationObserved
```

而不是另起一个独立 command 来重复建立 Binding。

Service-worker restart 后恢复同一个 persisted Pending 时，recovery coordinator 被视为原 materialization attempt 的 continuation，而不是一次新的 heuristic `<T3>` binding attempt。

---

## 13. Pending Cleanup

Pending 只有在：

```text
bindingCommitted == true
AND
creationObserved == true
```

时才正常删除。

这样避免：

```text
Binding committed
↓
Pending deleted too early
↓
late onCreated
↓
incorrect external admission
```

在 restart reconciliation 中，如果已验证 exact `chromeTabId` 对应的 RuntimeBinding 已成立并且实际 Tab 存在，可以把该 creation 视为已 accounted for，并完成 Pending cleanup；不要求历史 `onCreated` event 必须再次出现。

---

## 14. Materialization Failure / Interruption

### 14.1 `tabs.create()` 明确失败

如果 `tabs.create()` rejects：

```text
remove Pending
Resource remains dormant
```

不产生 Candidate / RuntimeBinding。

### 14.2 Binding establishment 明确失败

继承 Stage 5 当前策略：

```text
created Tab remains open
original Resource remains dormant
no automatic retry
no automatic rebind
report severe error
terminate Pending attempt
```

该 leftover Tab 随后可以作为 unmatched Tab 进入普通 external admission，得到新的 Node + Resource。

### 14.3 Worker interruption before exact `chromeTabId` is persisted

存在一个不可避免的边界：

```text
Pending persisted
↓
Chrome may have created a Tab
↓
worker terminates before tabs.create() result / chromeTabId is persisted
```

重启后：

```text
Pending exists
chromeTabId absent
```

由于本系统禁止 URL/window/time heuristic，无法可靠恢复 provenance。

当前策略：

```text
terminate the unrecoverable Pending attempt
original Resource remains dormant
report / record severe coordination fault as available
any surviving unmatched Tab follows normal external admission
```

不得让 unknown-tabId Pending 永久阻塞所有 NewTabCandidate。

这不是 error-handler framework；只是为了维持 identity correctness 所必须的 Stage 6 recovery boundary。

### 14.4 Recoverable interrupted Pending

如果 restart 时 Pending 已经持有精确 `chromeTabId`，则它具有可靠 provenance。

在 Resource 仍满足 materialization 前置条件、Tab 真实存在且没有 binding conflict 的正常路径下，可以继续同一 materialization attempt，完成/确认 RuntimeBinding 与 cleanup。

冲突情况属于 consistency fault；完整 error matrix 继续后置。

---

## 15. Service Worker Restart Reconciliation

同一 browser session 内推荐并冻结以下正常顺序：

```text
1. load RuntimeBindings / PendingMaterializations from chrome.storage.session
2. load NewTabCandidate / NavigationTargetClaim / commit/navigation coordination state
3. validate/prune session references against durable Resources
4. enumerate current Chrome Tabs
5. validate existing RuntimeBindings
6. recover / terminate PendingMaterializations according to exact tabId availability
7. resume valid pending candidates/claims
8. mark all valid bound Tabs as managed
9. compute remaining unmatched Tabs
10. run normal admission for unmatched Tabs
```

核心原则：

```text
known session identity
before
new admission
```

不能先把 inventory 中所有 Tab 建成新 Node，再恢复 RuntimeBinding。

---

## 16. Browser Restart Admission

Browser restart 后：

```text
Tree / Resource / selectedAdmissionParent survive
RuntimeBinding expires
PendingMaterialization expires
```

当前 Chrome session 中出现的 Tabs，如果没有新的 explicit VFS materialization provenance，则按 unmatched Tab 处理。

即使：

```text
restoredTab.url == oldResource.restoreUrl
```

也不会重新绑定旧 Resource。

这可能产生多个 URL 相同的 Resource；当前架构允许这种情况，以换取 identity correctness。

---

## 17. Chrome Runtime Events 与 Topology

### 17.1 Navigation

同一个 bound Tab 的普通 navigation：

```text
same Node
same Resource
same RuntimeBinding
```

Navigation Observation 经过 Recovery Policy 后可以触发 `<R3>`，但不会重新 admission。

### 17.2 Chrome Tab Layout Events

以下事件：

```text
tabs.onMoved
tabs.onDetached
tabs.onAttached
```

只反映 Chrome runtime layout / window context。

它们不得自动触发：

```text
<V5>
<V6>
```

Chrome tab-strip topology 不是 VFS topology authority。

### 17.3 Replacement

`tabs.onReplaced` 继续采用 Stage 5 的 provisional default：

```text
RuntimeBinding(R1, oldTabId)
->
RuntimeBinding(R1, newTabId)
```

不制造假的 `live -> dormant -> live` transition。

具体 adapter 属于 Integration 层；replacement conflict 的完整 error handling 后置。

---

## 18. Common Chrome Cases

以下表面场景不需要各自建立新的 identity policy：

| Chrome 情境 | 当前分类 |
|---|---|
| Browser VFS `<T1>` 创建并精确 correlate | `MATERIALIZED`，existing Resource |
| `onCreatedNavigationTarget(source -> destination)` 且 source 已 managed | `EXTERNAL`，new Node/Resource；parent = source Node |
| Navigation source admission pending | `EXTERNAL`，等待 source Node 后作为其 child |
| Ctrl/Cmd+T / tab-strip `+` / 菜单 New Tab | 无 target claim 时 `EXTERNAL`，parent = selectedAdmissionParent |
| `tabs.duplicate()` | 无 target claim；new Node + new Resource，parent = selectedAdmissionParent |
| external app / other extension 创建 | `EXTERNAL`，按通用 parent policy |
| Chrome session restore / reopen closed | 没有当前 provenance 时按 unmatched admission |
| extension install/enable 时已存在且未绑定的 Tab | inventory 后按 unmatched admission |
| Binding failure leftover Tab | 后续按 unmatched admission |
| navigation / reload / discard / freeze | runtime continuation，不 admission |
| onMoved / onAttached / onDetached | runtime continuation，不改 topology |
| onReplaced | runtime replacement，不创建 Node/Resource |

---

## 19. Stage 6 Invariants

1. VFS Tree 是 durable logical state，不从 Chrome Tabs 重建；
2. `selectedAdmissionParent` 是 durable、全局、单值的 `Root | NodeId`；
3. `selectedAdmissionParent` 初始为 Root，与 cwd / ordinary UI selection 独立；
4. selected Node 被删除时 selection 回 Root；`<V5>/<V6>/<A*>` 不改变 selection；
5. explicit parent 始终优先于 `selectedAdmissionParent`；
6. explicit parent 只来自 `webNavigation.onCreatedNavigationTarget` 的 source-target claim，且 source 必须解析到 managed 或 pending-admission Node；
7. `openerTabId`、URL/title/window/index/active Tab/cwd 不构成 parent positive evidence；
8. new external Tab 从 `tabs.onCreated` 开始 candidate classification，但普通实时创建路径在首次 top-level `webNavigation.onCommitted` 才最终确定 external parent；
9. `tabs.onCreated` 不直接执行 external admission mutation；
10. external admission canonical sequence 为 `<V1> -> <R1> -> <T3>`；
11. new admitted Node 在 chosen parent 下 append-last；
12. new admission 的 `<V1>` initial placement 为 append-last；`<V5>` 的 target-parent placement 也独立冻结为 append-last；
13. `PendingMaterialization` 使用 `chrome.storage.session`；
14. `PendingMaterialization` 与 RuntimeBinding 是不同的 session state；
15. `NewTabCandidate` / `NavigationTargetClaim` / first-commit / pending-navigation 是 `chrome.storage.session` browser-session coordination state；
16. materialization correlation 只使用 exact `chromeTabId`；
17. unresolved materialization 存在时，不把无法排除相关性的 Candidate 提前判为 external；
18. 正常 `<T1>` 的 RuntimeBinding commit 由 materialization operation owner 完成；
19. Pending 正常 cleanup 需要 Binding commit 与 creation accounting 均完成；
20. unknown-tabId Pending 在 worker restart 后不使用 heuristic recovery，并终止该 attempt；
21. startup/restart reconciliation 先恢复已知 session identity，再 admit unmatched Tabs；
22. browser restart 不通过 Chrome restored Tabs 重建旧 RuntimeBinding；
23. Chrome tab move/window move 不自动改变 VFS parent / sibling order；
24. navigation 不产生新的 Node / Resource；
25. `onCreatedNavigationTarget` 仅用于新 Tab creation provenance；普通后续 navigation 不改变既有 topology；
26. `transitionType` 与 `openerTabId` 只可作为 diagnostics，不是 topology authority；
27. incognito Tab 不进入 ordinary durable Browser VFS admission。

---

## 20. Deferred Topics

Stage 6 仍不冻结：

```text
selectedAdmissionParent 的最终 CLI / UI vocabulary
完整 user-facing error taxonomy / handler
完整 partial-failure compensation framework
Pending / admission diagnostics 的最终可观测字段
Runtime replacement conflict hardening
```

Stage 9 已冻结 `selectedAdmissionParent` 的 durable settings backend，以及未完成 admission/navigation coordination 的 `chrome.storage.session` 持久方式。

Stage 7 已冻结 live Resource termination 与 `<U10>/<U11>/<U12>` 的跨生命周期 barrier，以及正常 steady state 不产生 intentionally unmanaged Tab 的规则。Stage 10A/B 已归档 CLI 命令及公共语法/会话；Application / Workflow 已选设计及 CLI 实现见 STAGE10_PLAN；C/W 双宿主引入内部 Host 分类，见 INTERACTION_HOST §H05（尚未实现/验收）；Tree UI 属于 Stage 11，cross-system failure recovery 属于 Stage 12。

---

## 21. Stage Status

```text
Stage 6 — Chrome Admission & Coordination
Status: archived
```

Stage 6 的 admission identity、parent precedence、durable admission selection、initial placement、PendingMaterialization store、exact-tab correlation 与 restart ordering 已归档。
