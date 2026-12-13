# Browser VFS — Core Protocol Placeholder Registry

本文档整理 Browser VFS 当前已经冻结或保留的 **Core / Workflow 占位协议**。

本文档不分配任何最终 CLI 动词，也不把有意义的英文词当作 Core canonical name。当前目标是先固定：

1. 不同领域层需要哪些不可混淆的核心状态变换；
2. 哪些内容属于 mutation、query、observation、integration planning 或 user workflow；
3. 每个内部协议只以 `<V*>/<A*>/<R*>/<T*>/<P*>/<O*>/<I*>/<Q*>/<U*>` 作为 canonical identifier；
4. CLI 有意义词汇由 Stage 10 独立分配，不能反向决定 Core protocol。

Network Resource 相关 canonical semantic 的领域约束以 `RESOURCE_SPEC.md` 为准。

占位符不是“等待被 CLI 名称替换的临时名字”，而是 Core / Workflow protocol 的正式 opaque identifier。英文语义描述只用于解释，不构成 canonical name。

CLI vocabulary 与 Core protocol 独立，Stage 10 的候选词与分配状态见 `CLI_VOCABULARY.md`。实现函数名（例如 `moveNode()` / `materialize()`）也只是 implementation helper name，不具备协议命名权。

---

## 1. Protocol / Interaction 总体分层

当前命令系统采用以下层次：

```text
Interaction Surface
├── CLI
├── Tree UI
├── keyboard shortcut
└── future API
        │
        ▼
User Workflow Intent
        │
        │ 读取当前状态、解析地址、规划组合动作
        ▼
Canonical Action Plan
        │
        ▼
Canonical Action Protocol
├── Tree mutation
├── Address Binding mutation
├── Resource association / recovery mutation
├── Runtime mutation
└── Projection mutation
        │
        ▼
Domain / Chrome Adapter / Persistence
```

另外存在三套与 Canonical Mutation 平行、但不能混为同一类别的协议：

```text
Observation Protocol
Query Protocol
Integration / Reconciliation Planner
```

因此：

```text
Canonical Action  ≠ User Workflow Intent
Canonical Action  ≠ Observation
Canonical Action  ≠ Query
Canonical Action  ≠ Integration Procedure
```

### 1.1 Canonical Action

Canonical Action 表示一个定义明确、可验证前置条件的状态变换。

要求：

- 语义稳定；
- 输入必须是 canonical identity，例如 full NodeId / ResourceId；
- 不依赖模糊的人类地址；
- 可以形成 typed AST / ActionPlan；
- 可以由 CLI、UI、Chrome integration 或 reconciliation 共同调用；
- 是否暴露给用户属于后续权限 / UX 决策。

### 1.2 User Workflow Intent

User Workflow Intent 表示用户意图。

它不是简单 alias，而是 state-aware workflow：

```text
raw interaction intent
      ↓
Address Resolver
      ↓
resolved identity
      ↓
read current state
      ↓
Workflow Planner
      ↓
Canonical Action Plan
      ↓
Action Executor
```

一个 CLI/UI intent 可以展开为一个或多个 Canonical Action；CLI 最终动词不在本文档中分配。

### 1.3 Observation

Observation 表示 Chrome / 页面已经发生的事实，例如 navigation committed。

Observation 本身不应直接被视为 domain mutation；它通常先进入 policy，再由 policy 决定是否产生 Canonical Action。

### 1.4 Query

Query 只读取状态，不改变权威数据。

### 1.5 Integration / Reconciliation

Integration Procedure 负责把 Chrome 外部状态与 Browser VFS 状态协调起来。它通常读取 Chrome 状态，再规划 Canonical Action，而不是自己成为第二套 mutation semantics。

---

## 2. 占位符命名规则

当前使用以下前缀：

| 前缀 | 类别 | 说明 |
|---|---|---|
| `<V*>` | VFS Tree Mutation | Node / topology 的权威结构变换 |
| `<A*>` | Address Binding Mutation | NameBinding 的创建、修改、删除 |
| `<R*>` | Resource Mutation | Resource association 与 recovery state |
| `<T*>` | Runtime Mutation | Chrome runtime materialization / binding |
| `<P*>` | Projection Mutation | latest title/icon Presentation 派生投影 |
| `<O*>` | Observation | Chrome / navigation / page 事实事件 |
| `<I*>` | Integration Procedure | external admission、reconciliation、correlation 等协调流程 |
| `<Q*>` | Query | 只读查询 / read model |
| `<U*>` | User Workflow Placeholder | 面向用户的组合工作流，占位而非最终 CLI 动词 |

同一前缀中的编号只表示同一层级、同一类别下的并列语义，不表示执行顺序。

### 2.1 Canonical naming discipline

以下形式才是 canonical protocol identifier：

```text
<V5>
<R2>
<T1>
<Q11>
<U10>
```

诸如 “create”, “delete”, “move”, “reparent”, “materialize”, “open”, “close”, “attach”, “splice” 等词，只能出现在 prose 语义说明、implementation helper 或独立 CLI vocabulary 讨论中；它们不是 Core protocol name。

因此：

```text
Core identity      = <...> placeholder
semantic prose     = explanatory only
implementation API = non-normative helper name
CLI token          = separately allocated Stage 10 vocabulary
```


---

## 3. Canonical Mutation Protocol

本章只列出 **改变 Browser VFS 权威状态或明确请求 Chrome runtime 变更** 的基础动作。

### 3.1 VFS Tree Mutation — `<V*>`

这一组只处理 Node identity 与 physical topology，不处理 Address Binding、Resource、Runtime 或 presentation metadata。

#### 3.1.1 `<V1>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<V1>` |
| 语义 | 创建一个新的 Node identity，并放入 physical tree |
| 主要输入 | `nodeId`, `parent`, `orderKey` |
| 前置条件 | `nodeId` 尚不存在；`parent` 为 Root 或合法 Node；不会产生非法 topology |
| 后置状态 | 新 Node 存在并可从 Root 到达 |
| 不应隐式修改 | NameBinding、NetworkResource、RuntimeBinding |

说明：

- `nodeId` 使用 [NODE_SPEC §2.2](NODE_SPEC.md) 的完整随机段在前编码，旧编码仅在持久迁移边界转换；
- Node 创建与“创建网页资源”是不同语义；
- 上层 workflow 可以组合 `<V1>` 与 `<R1>`、`<T3>` 等动作。

#### 3.1.2 `<V2>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<V2>` |
| 语义 | 删除一个没有 children 的 Node |
| 主要输入 | `nodeId` |
| 前置条件 | Node 存在；direct children 为空 |
| 失败条件 | 有 children 时返回类似 `ENOTEMPTY` |
| 后置状态 | Node identity 终止 |

注意：

`<V2>` 只表达 Tree Core 的 leaf deletion。Node 删除时 Resource/runtime teardown、durable reference repair 与 NameBinding cleanup 必须由 Stage 7 lifecycle workflow 协调；Stage 8 不存在独立 screenshot Preview 子系统。不能假设 `<V2>` 自己偷偷完成跨域清理。

#### 3.1.3 `<V3>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<V3>` |
| 语义 | 递归删除目标 Node 及完整 descendant subtree |
| 主要输入 | `nodeId` |
| 前置条件 | Node 存在 |
| 后置状态 | 整个 subtree 的 Node identities 终止 |

它只定义 Tree Core 的完整 subtree identity termination；跨域资源清理属于上层 workflow。

#### 3.1.4 `<V4>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<V4>` |
| 语义 | 删除目标 Node 自身，并把 direct children 提升到原 parent |
| 主要输入 | `nodeId` |
| 前置条件 | Node 存在 |
| 后置状态 | 目标 Node 删除；direct children 的 parent 改为原 parent |
| 排序要求 | children 保持原相对顺序，并占据被删除 Node 的原 sibling 位置 |

`<V4>` 是一个 topology atomic semantic，而不是 `<V2> + 多次 <V5>` 的用户可观察拼接。

#### 3.1.5 `<V5>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<V5>` |
| 语义 | 修改 Node 的 physical parent，并在 target parent 下 append-last |
| 主要输入 | `nodeId`, `targetParent` |
| 前置条件 | Node 和 targetParent 合法；targetParent 不在 Node subtree 中 |
| 后置状态 | `parent` 更新，并生成 target parent 下的新 `orderKey`；Node 位于执行时 existing siblings 之后 |
| Placement policy | **冻结为 append-last**；同 parent 调用也重新落到该 parent 的最后 |
| 明确不做 | NameBinding 修改 |

该协议只由 `<V5>` 标识；任何 CLI 动词或实现函数名都不属于 canonical identity。讨论中可使用 `alias: mv` 帮助理解，但该 alias 不对未来 CLI token `mv` 施加任何语义约束。

#### 3.1.6 `<V6>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<V6>` |
| 语义 | 从当前 sibling sequence 中移除目标 Node，再插入 remaining sequence 的一个 exact slot |
| 主要输入 | `nodeId`, `slot { left: NodeId | null, right: NodeId | null }` |
| 前置条件 | Node 存在；slot anchors（若存在）与目标同 parent、不是目标自身，并在 remaining sequence 中标识一个真实相邻 gap |
| 后置状态 | parent 不变；目标 Node 位于指定 slot；若顺序实际变化，当前实现归一化该 sibling sequence 的 `orderKey` |
| no-op | Node 已位于指定 slot 时成功且保留现有 `orderKey` |
| 明确不做 | parent 修改、NameBinding 修改；不接受 raw `orderKey` 作为 canonical input |

slot boundary：`(null, first)` 为头部，`(last, null)` 为尾部，`(null, null)` 仅在 remaining sequence 为空时合法。stale/non-adjacent slot 必须拒绝。CLI 最终如何表达用户位置仍独立分配；`orderKey` allocation/rebalancing 可在不改变该 slot semantic 的前提下替换。

---

### 3.2 Address Binding Mutation — `<A*>`

这一组只改变 Addressing Layer 的 `NameBinding`。

当前模型：

```ts
interface NameBinding {
  nodeId: NodeId;
  name: string;
}
```

#### 3.2.1 `<A1>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<A1>` |
| 语义 | 为 unnamed Node 建立 NameBinding，或作为统一 setter 设置 name |
| 主要输入 | `nodeId`, `normalizedName` |
| 前置条件 | Node 存在；name 满足 Addressing grammar |
| 后置状态 | Node 拥有一个 NameBinding |

#### 3.2.2 `<A2>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<A2>` |
| 语义 | 修改已有 NameBinding 的 `name` |
| 主要输入 | `nodeId`, `normalizedName` |
| 前置条件 | Node 与 NameBinding 存在 |
| 后置状态 | 同一 binding 的 name 更新 |

`<A1>` 与 `<A2>` 最终可能合并成一个 canonical `setName(nodeId, name)`；目前保留两个占位符仅为了讨论 create 与 replace 的前置条件差异。

#### 3.2.3 `<A3>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<A3>` |
| 语义 | 删除 Node 的 NameBinding，使 Node 变为 unnamed |
| 主要输入 | `nodeId` |
| 前置条件 | Node 存在；NameBinding 存在 |
| 后置状态 | Node 仍存在，但没有 Address Binding |

---

### 3.3 Resource Association / Recovery Mutation — `<R*>`

这一组处理持久 `NetworkResource` identity、Node association 与 Recovery State。详细 domain invariant 以 `RESOURCE_SPEC.md` 为准。

当前逻辑分层：

```text
Node
 │
 │ owns / association
 ▼
NetworkResource Identity
 │
 │ exactly one
 ▼
ResourceRecoveryState
 └── restoreUrl
```

当前强约束：

```text
ResourceId = canonical ULID
Node      -> 0..1 Resource
Resource  -> exactly 1 Node
Resource  -> exactly 1 RecoveryState
```

合法 orphan Resource 不允许存在。无 owner Resource、Resource without RecoveryState、RecoveryState without Resource 都属于 persistence inconsistency。

#### 3.3.1 `<R1>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<R1>` |
| 语义 | 创建新的 Resource identity、初始化唯一 RecoveryState，并与 Node 建立 association |
| 主要输入 | `nodeId`, `resourceSeed` |
| 最小 ResourceSeed | 一个最终可确定的初始 `restoreUrl` |
| ResourceId | 新生成 canonical ULID；全局唯一、不可变、永不复用 |
| 前置条件 | Node 存在且当前没有 Resource；初始 `restoreUrl` 为已确定的 string，调用方按来源执行 policy（见 `RESOURCE_SPEC.md` §7.4） |
| 后置状态 | Node 关联新的 Resource；Resource 同时拥有一个已初始化 RecoveryState |
| Chrome 操作 | 无 |

`<R1>` 把以下内容视为一个 canonical domain transition：

```text
allocate resourceId
+ create Resource
+ create initial RecoveryState
+ associate Node ↔ Resource
```

不允许产生稳定中间状态：

```text
Resource without owner Node
Resource without RecoveryState
```

若 `<R1>` 来源于现有 Chrome Tab，当前 bootstrap policy 由 integration / workflow 在调用前计算：

```text
admissible tab.pendingUrl
else admissible tab.url
else about:blank
```

因此 `<R1>` 本身始终接收已经确定的初始 `restoreUrl`，而不直接读取 Chrome Tab。

#### 3.3.2 `<R2>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<R2>` |
| 语义 | 终止 Node 当前 Resource identity、删除其 RecoveryState，并解除 Node ↔ Resource association |
| 主要输入 | `nodeId` 或 canonical `resourceId` + association context |
| 前置条件 | Node 当前有关联 Resource |
| 后置状态 | Node 保留但变为 resource-less；原 `resourceId` 生命周期终止且永不复用 |
| Chrome 操作 | 原则上无 |

`<R2>` 不允许把 Resource 留成合法 orphan。持久层若因 partial failure 留下 unowned Resource，只能作为 dangling data 交给 reconciliation。

Stage 7 已冻结 `<R2>` 的跨生命周期前置条件：

```text
<R2> requires Resource to be dormant
```

因此用户级 Resource termination 在 live 时先执行 `<T2>`，等待实际 Tab closure / `<T4>` 完成 Runtime barrier，再执行 `<R2>`。Resource termination 同时终止其 `ResourcePresentation` 的逻辑生命周期；Stage 8 不存在独立 screenshot/Blob preview cleanup。

`<R2>` 自身仍保持 Resource-domain mutation，不直接调用 Chrome。

#### 3.3.3 `<R3>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<R3>` |
| 语义 | 在不改变 Resource identity 的情况下替换当前持久 `restoreUrl` |
| 主要输入 | `resourceId`, `newRestoreUrl` |
| 前置条件 | Resource 与其唯一 RecoveryState 存在；`newRestoreUrl` 为 string，调用方按来源执行 policy（见 `RESOURCE_SPEC.md` §7.4） |
| 后置状态 | 同一 `resourceId` 保持不变；`restoreUrl` 更新 |
| Chrome 操作 | 无 |

典型来源：

```text
User intent
Recovery Policy
Reconciliation / repair
```

重要 invariant：

```text
currentUrl != restoreUrl
```

`currentUrl` 属于 Chrome Runtime Snapshot / Navigation Observation。Navigation Observation 不能直接写 RecoveryState，必须经过：

```text
candidate URL
    ↓
Storage Admissibility
    ↓
Recovery Promotion Policy
    ↓
<R3>
```

当前 MVP policy：

```text
all storable observed candidates -> promote
```

Promotion Policy 接口仍然保留，以便未来加入 OAuth/transient/sensitive URL 等过滤，而不改变 `<R3>` 或 Resource schema。

---

### 3.4 Runtime Mutation — `<T*>`

这一组处理 `NetworkResource` 与 Chrome Tab runtime 之间的 materialization / binding。详细 Stage 5 invariant 见 `RUNTIME_BINDING.md`。

正式 RuntimeBinding：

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
RuntimeBinding store = chrome.storage.session
```

`windowId`、`currentUrl`、`pendingUrl` 等属于 Runtime Snapshot，不是 RuntimeBinding identity。

#### 3.4.1 `<T1>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<T1>` |
| 语义 | 根据已有 Resource 的 Recovery State 创建新的普通 Chrome Tab，并建立 RuntimeBinding |
| 主要输入 | `resourceId` |
| 前置条件 | Resource 存在；当前不存在 RuntimeBinding |
| 后置状态 | 成功时 Resource 具有唯一 live RuntimeBinding |
| Chrome 操作 | `chrome.tabs.create(...)` |
| 明确不做 | 创建 Resource、修改 Node association、隐式 duplicate / activate / replace |

典型流程：

```text
Resource.restoreUrl
      ↓
<T1>
      ↓
chrome.tabs.create()
      ↓
RuntimeBinding(resourceId, chromeTabId)
```

既有 Resource 绑定该 Tab 的合法性来自明确 VFS materialization provenance。`tabs.onCreated` correlation / duplicate prevention 的具体实现属于 Integration 层。

失败基线：Chrome create 失败时 Resource 保持 dormant；若 Tab 已创建但 Binding 建立失败，当前版本不关闭该 Tab、不自动 retry / rebind，原 Resource 仍 dormant，并报告严重错误。完整 error handler 后置。

#### 3.4.2 `<T2>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<T2>` |
| 语义 | 主动请求关闭 Resource 当前对应的 Chrome Tab，并结束 RuntimeBinding |
| 主要输入 | `resourceId` 或 resolved RuntimeBinding |
| 前置条件 | Resource 存在唯一 live RuntimeBinding |
| 后置状态 | Resource 继续存在，但变为 dormant |
| Chrome 操作 | `chrome.tabs.remove(tabId)` |
| 明确不做 | 删除 Resource、修改 RecoveryState、修改 Node association |

`<T2>` 表示 **主动 runtime destruction intent**。

#### 3.4.3 `<T3>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<T3>` |
| 语义 | 为已经存在的 Chrome Tab 建立某 Resource 的 RuntimeBinding |
| 主要输入 | `resourceId`, `chromeTabId` |
| 基础前置条件 | Resource 无 RuntimeBinding；Tab 存在；Tab 未被其他 Resource 占用 |
| Existing Resource 附加前置条件 | 若 Resource 在当前 Tab admission 前已存在，必须具有明确 VFS materialization provenance |
| 后置状态 | 建立唯一 RuntimeBinding |
| Chrome 操作 | 不创建 Tab；只读取 / 验证现有 Tab |

`<T3>` 不是“把任意已有 Tab 接到任意旧 Resource”的通用认领动作。

对于 external / unmatched Tab，当前规则是：

```text
new Node
↓
<R1> create new Resource
↓
<T3> bind that new Resource to the Tab
```

禁止用 URL/title/window/index/session restore heuristic 把其绑定回已有 Resource。

#### 3.4.4 `<T4>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<T4>` |
| 语义 | 删除 RuntimeBinding，但不主动调用 `tabs.remove()` |
| 主要输入 | `resourceId` / `chromeTabId` |
| 前置条件 | RuntimeBinding 存在 |
| 后置状态 | Resource 变为 dormant |
| Chrome 操作 | 通常无 |

典型用途：

```text
tabs.onRemoved
stale binding validation
runtime disappearance
integration repair
```

必须区分：

```text
<T2> = 请求 Chrome 销毁 runtime
<T4> = 让 VFS 承认 binding 已结束 / 已失效
```

`tabs.onReplaced` 当前 provisional default 不通过 `<T4> + <T3>` 暴露 dormant transition，而是由 Integration 层原位替换 Binding 的 `chromeTabId`。

---

### 3.5 Projection Mutation — `<P*>`

这一组处理可重新生成或缓存的派生状态。它们不属于 Resource identity 或 RuntimeBinding identity。

#### 3.5.1 `<P1>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<P1>` |
| 语义 | 用一次 Chrome Tab snapshot 替换 Resource 的 last-known Presentation |
| 字段 | `title?`, `iconUrl?`, `observedAt` |
| Source | `chrome.tabs.get(chromeTabId)` |
| 权威性 | Derived persistent projection |

Stage 8 不定义 `<P2>/<P3>` screenshot preview actions，也不采用 `captureVisibleTab()`、Blob preview 或 `activeTab` preview permission。未来额外 page-derived enrichment 若出现，应新增独立 capability，而不是改变 `<P1>` 的 title/icon snapshot 语义。

---

## 4. Observation Protocol — `<O*>`

Observation 与 Canonical Mutation 平行。它们表示 Chrome / 页面已经发生的事实，不直接等同于 Browser VFS 权威状态更新。

### 4.1 Navigation Observation

| 占位符 | Observation | 典型 Chrome 来源 | 直接修改 Resource？ |
|---|---|---|---|
| `<O1>` | top-level navigation committed | `webNavigation.onCommitted` | 否 |
| `<O2>` | SPA history state changed | `webNavigation.onHistoryStateUpdated` | 否 |
| `<O3>` | reference fragment changed | `webNavigation.onReferenceFragmentUpdated` | 否 |
| `<O4>` | navigation failed | `webNavigation.onErrorOccurred` | 否 |

推荐流向：

```text
<O1>/<O2>/<O3>/<O4>
        ↓
Navigation Observation Model
        ↓
Recovery Policy
        ↓
必要时生成 <R3>
```

### 4.2 Tab Observation

| 占位符 | Observation | 典型 Chrome 来源 |
|---|---|---|
| `<O5>` | Tab created | `tabs.onCreated` |
| `<O6>` | Tab metadata / URL / status updated | `tabs.onUpdated` |
| `<O7>` | Tab removed | `tabs.onRemoved` |
| `<O8>` | Tab activated | `tabs.onActivated` |
| `<O9>` | Tab moved / attached / detached | `tabs.onMoved`, `onAttached`, `onDetached` |
| `<O10>` | Tab replaced | `tabs.onReplaced` |

这些 observation 可以触发 Integration Planner，但不应直接把 Chrome runtime state 当作 Node topology 或 Resource identity。

### 4.3 Creation Provenance Observation

| 占位符 | Observation | 典型 Chrome 来源 |
|---|---|---|
| `<O11>` | navigation target created from source frame/tab | `webNavigation.onCreatedNavigationTarget` |

`<O11>` 提供 Stage 6 当前唯一的 explicit-parent positive evidence：`sourceTabId -> destinationTabId`。它必须与 destination `tabId` 精确关联；`openerTabId` 只保留为 diagnostic/runtime fact，不能代替 `<O11>`。

---

## 5. Integration / Reconciliation Procedures — `<I*>`

这一组负责 **读取外部 Chrome 状态、识别差异、规划 Canonical Actions**。

它们不是新的 domain mutation protocol。

### 5.1 `<I1>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<I1>` |
| 语义 | 扫描当前扩展可见的 Chrome Tabs / Windows |
| 典型 API | `chrome.tabs.query({})`, `chrome.windows.getAll(...)` |
| 输出 | Runtime facts / candidate reconciliation set |

### 5.2 `<I2>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<I2>` |
| 语义 | 校验 `chrome.storage.session` 中的 RuntimeBinding 与实际 Chrome Tab 是否一致 |
| 当前默认验证 | 同一 browser session 内 `tabs.get(chromeTabId)` 成功即继续承认；失败则视为 stale |
| 可能规划 | `<T4>` |

### 5.3 `<I3>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<I3>` |
| 语义 | 将一个当前未被 Browser VFS 管理的现有 Chrome Tab 纳入模型 |
| 当前原则 | unmatched Tab 不得绑定到已有 Resource；必须建立新 Node + 新 Resource |
| Parent policy | `onCreatedNavigationTarget(source -> destination)` 且 source 可解析到 managed/pending-admission Node 时为 explicit parent；否则使用 durable `selectedAdmissionParent` |
| Initial placement | chosen parent 下 append-last |
| Canonical sequence | `<V1> -> <R1> -> <T3>` |

`<I3>` 是 workflow / integration procedure，而不是新的底层 Resource primitive。`tabs.onCreated` 先登记 candidate；普通实时创建路径在首次 top-level `webNavigation.onCommitted` 完成 external parent classification。`openerTabId` 不作为 positive evidence。只有确认 external 后才执行该 sequence。

### 5.4 `<I4>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<I4>` |
| 语义 | 发现 binding 指向不存在或失效 Tab 时生成修复计划 |
| 常见结果 | `<T4>` |

### 5.5 `<I5>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<I5>` |
| 语义 | 处理 Chrome `tabs.onReplaced` 等导致的 tab identity 变化 |
| 当前 provisional default | 原位把 RuntimeBinding 的 `chromeTabId` 从 old 替换为 new，不制造 dormant transition |
| 目标 invariant | NodeId / ResourceId 不因 Chrome tab replacement 而变化 |

### 5.6 `<I6>`

| 项目 | 定义 |
|---|---|
| 占位符 | `<I6>` |
| 语义 | 将 `<T1>` 触发的 `tabs.create()` 与 `tabs.onCreated` 精确关联 |
| Session state | `PendingMaterialization` stored in `chrome.storage.session` |
| Matching key | exact `chromeTabId` only |
| 禁止 | URL/title/window/index/time heuristic correlation |
| 目标 | 防止同一个 Tab 被再次当作 external/unmanaged Tab 导入 |

Stage 6 的 Pending core 为：

```text
operationId
resourceId
chromeTabId?
bindingCommitted
creationObserved
```

`NewTabCandidate` / `NavigationTargetClaim` / first-commit / pending-navigation 均持久在 `chrome.storage.session` 作为 browser-session coordination state。存在 unknown-tabId materialization attempt 时，无法排除相关性的 Candidate 暂不判为 external；worker restart 后仍无 exact tabId 的 Pending 被视为不可可靠恢复并终止 attempt。

---

## 6. Query Protocol — `<Q*>`

Query 与 mutation 完全分开。Query 只读，不产生状态改变。

### 6.1 VFS / Address Queries

| 占位符 | 查询语义 | 返回 |
|---|---|---|
| `<Q1>` | Node → physical parent / sibling position | topology read model |
| `<Q2>` | 列出 direct children | ordered NodeIds |
| `<Q3>` | Address expression → candidate set | `Set<Root | NodeId>` |
| `<Q4>` | candidate set → exactly one target | `Root | NodeId` 或 `ENOENT` / `EAMBIGUOUS` |

### 6.2 Resource Queries

| 占位符 | 查询语义 | 返回 |
|---|---|---|
| `<Q5>` | Node → Resource association | `ResourceId | none` |
| `<Q6>` | Resource → Recovery State | `restoreUrl` 等 |
| `<Q7>` | Resource → RuntimeBinding | binding 或 dormant |
| `<Q8>` | `chromeTabId` → Runtime Snapshot | current Chrome facts |
| `<Q9>` | Resource → Presentation | latest `title? / iconUrl? / observedAt` |
| `<Q10>` | 保留 | 当前 Stage 8 不定义 screenshot/Blob preview query |

### 6.3 Aggregated Query

#### `<Q11>`

聚合：

```text
Node
├── topology
├── Address Binding
├── Resource association
├── Recovery State
├── RuntimeBinding
├── Runtime Snapshot
└── Presentation metadata
```

`<Q11>` 是 read model，不应因此创建一个新的“大而全” domain entity。

未来 CLI 可以把某个只读词汇分配给 `<Q11>`，但本文档不预先指定具体词。

---

## 7. User Workflow Placeholders — `<U*>`

本章只描述常见用户工作目标，不冻结最终 CLI 动词。

这些 workflow 可以读取当前状态，并生成多个 Canonical Action。

本文后续的 `dormant Resource` / `live Resource` 都隐含 Resource 已拥有其 mandatory `ResourceRecoveryState`；两者只以 RuntimeBinding 是否存在区分。

### 7.1 Resource-oriented Workflows

#### 7.1.1 `<U1>`

目标：

```text
Node only
→
Node + dormant Resource
```

典型计划：

```text
<R1>
```

#### 7.1.2 `<U2>`

目标：

```text
Node + Resource
→
Node only
```

如果 Resource dormant：

```text
<R2>
```

如果 Resource live，Stage 7 已冻结正常成功路径：

```text
<T2>
→ actual Tab closure / <T4>
→ Runtime barrier
→ <R2>
```

正常用户 workflow 不留下 intentionally unmanaged Tab。

#### 7.1.3 `<U3>`

目标：

```text
same resourceId
restoreUrl A → B
```

典型计划：

```text
<R3>
```

---

### 7.2 Runtime-oriented Workflows

#### 7.2.1 `<U4>`

目标：

```text
Node + dormant Resource
→
Node + live Resource
```

典型计划：

```text
<T1>
```

#### 7.2.2 `<U5>`

目标：

```text
Node + live Resource
→
Node + dormant Resource
```

典型计划：

```text
<T2>
```

#### 7.2.3 `<U6>`

目标：

```text
existing Resource
+ Tab proven to originate from that Resource's VFS materialization
→
existing Resource + RuntimeBinding
```

典型计划：

```text
<T3>
```

任意 unmanaged / external Tab 不允许通过该 workflow 接到已有 Resource；它们进入 VFS 时使用 `<U8>` 一类的新 Node + 新 Resource admission workflow。该 workflow 是否需要直接暴露给普通用户仍待后续讨论。

---

### 7.3 Composite Resource + Runtime Workflows

#### 7.3.1 `<U7>`

用户意图：

> 让一个当前没有 Resource 的 Node 立即拥有并显示某个 URL。

典型计划：

```text
<R1>
<T1>
```

这说明未来某个常见用户动词可能是组合 workflow，而不是单一 canonical action。

#### 7.3.2 `<U8>`

Stage 6 已冻结 unmatched / unmanaged Chrome Tab 的普通 admission 规则：不得把它绑定到已有 Resource，也不采用一个预先存在的 resource-less Node 作为隐式 owner。确认 external 后创建新的 Node + Resource：

```text
derive initial restoreUrl from existing Tab
(pendingUrl → url → about:blank, subject to admissibility)
        ↓
<V1>
<R1>
<T3>
```

“用户显式把现有 Tab 关联到既有 resource-less Node”的能力仍是未来候选；Stage 10A 的 `attach` 仅创建 dormant Resource，首版不分配接管 Tab 的命令。任何未来接管能力须独立定义 workflow，不能从当前 external admission 规则自动推出。

#### 7.3.3 `<U9>`

目标：

```text
Node + Resource + Runtime
→
Node only
```

正常成功路径已经由 Stage 7 冻结：

```text
<T2>
→ actual Tab closure / <T4>
→ Runtime barrier
→ <R2>
```

用户级 Resource termination 已在 Stage 10A 命令契约中归档；具体 workflow 分解及正常部分失败边界见 WORKFLOW_EXECUTION，完整跨系统 retry / compensation / crash recovery 留 Stage 12。CLI 词汇由 `CLI_COMMANDS.md` / `CLI_VOCABULARY.md` 独立定义。

---

### 7.4 Tree + Resource Cross-domain Workflows

Node identity termination 天然跨越多个领域，因此不能把用户层 workflow 简化成单独的 `<V2>`。

#### 7.4.1 `<U10>`

Stage 7 已冻结正常成功路径：

```text
if live: <T2> → actual closure / <T4>
Runtime barrier
if Resource exists: <R2>
Resource barrier
repair durable references
Reference barrier
<V2> leaf deletion + NameBinding cleanup
```

Resource termination 同时结束 `ResourcePresentation`；不存在独立 Preview cleanup。即时 partial failure 与 EffectReport 见 WORKFLOW_EXECUTION；跨重启 recovery / compensation 留 Stage 12。

#### 7.4.2 `<U11>`

Stage 7 对 `<U11>` 的整个 doomed subtree 使用批量 barrier，而不是逐 Node 完成一整套删除后再处理下一个 Node：

```text
close all live doomed runtimes
Runtime barrier
terminate all doomed Resources
Resource barrier
repair durable references
Reference barrier
<V3> delete subtree + NameBindings
```

Stage 9 进一步要求最终 durable reference repair 与 subtree Tree mutation 处于同一 durable phase/transaction boundary。

#### 7.4.3 `<U12>`

`<U12>` 的 doomed set 只有 target。正常成功路径先 teardown target 自身 runtime/resource，修复 durable references，再执行 `<V4>`；surviving children 的 NodeId、Resource、RuntimeBinding 与 NameBinding 均保持，只修改 topology。Resource termination 同时结束 target 的 Presentation，不存在独立 Preview cleanup。

### 7.5 Admission-selection Workflow

#### 7.5.1 `<U13>`

目标：

```text
selectedAdmissionParent
old Root | NodeId
→
new Root | NodeId
```

约束：

- 输入必须是 Root 或现存 canonical NodeId；
- mutation 只改变 durable admission selection；
- 不改变 cwd、ordinary UI selection、Tree topology、Resource 或 RuntimeBinding；
- CLI token 独立分配状态见 `CLI_VOCABULARY.md`（本文件不分配 token）。

---

## 8. Core Network Resource State Machine

当前 Network Resource 子系统的稳定状态可压缩为三种：

```text
S0 = Node only
     Resource = none

S1 = Node + Resource + RecoveryState
     RuntimeBinding = none

S2 = Node + Resource + RecoveryState + RuntimeBinding
```

核心转换：

| Canonical Action | 状态转换 | 核心含义 |
|---|---|---|
| `<R1>` | `S0 → S1` | 建立持久 Resource |
| `<R2>` | `S1 → S0` | 终止持久 Resource |
| `<R3>` | `S1 → S1` / `S2 → S2` | 修改 Recovery State，不改变 identity |
| `<T1>` | `S1 → S2` | 创建新的 Chrome runtime |
| `<T2>` | `S2 → S1` | 主动销毁 Chrome runtime |
| `<T3>` | `S1 + existing Tab → S2` | 绑定已经存在的 Chrome runtime |
| `<T4>` | `S2 → S1` | 解除 / 修复 RuntimeBinding，不主动销毁 Tab |

其中 `<R1> ~ <T4>` 是目前 Network Resource 部分最核心的七个 mutation semantic。

---

## 9. Canonical Action 与 User Workflow 的关系

推荐关系：

```text
Canonical Action
= stable mutation IR

User Workflow
= state-aware planner that produces ActionPlan
```

示例：

```text
<U7> "让 Node A 打开 URL X"
        ↓
resolve Node A
        ↓
read Node / Resource state
        ↓
plan
        ↓
<R1>(A, X)
<T1>(newResourceId)
```

再例如：

```text
<U8> "把 unmanaged Tab 173 纳入 VFS"
        ↓
inspect Tab 173
        ↓
<V1>(newNode)
<R1>(newNode, seedFromTab)
<T3>(newResourceId, 173)
```

未来 Tree UI 的按钮和 CLI 的常见动词都应复用同一 Workflow Planner，而不是各自实现一套 domain mutation。

---

## 10. 暂未冻结的命令设计问题

本文件只整理当前框架，以下问题仍保持开放：

### 10.1 Canonical Action 粒度

`<R1>` 的 canonical domain semantic 已冻结为一个原子 transition：

```text
create Resource
+ initialize mandatory RecoveryState
+ establish Node association
```

实现层可以在同一事务/operation 内分解为多个 persistence steps，但不得暴露允许 orphan Resource 或 Resource-without-RecoveryState 的独立 canonical 中间状态。

Node deletion 的正常路径跨域级联已由 Stage 7 application-level workflow/barrier 冻结；即时 partial failure 由 Stage 10D WORKFLOW_EXECUTION 约束；worker crash、journal/compensation 仍属于 Stage 12 consistency。

### 10.2 User Exposure

尚未决定哪些 action：

```text
public
advanced
internal-only
```

尤其 `<T3>`、`<T4>` 很可能主要服务 Integration / Reconciliation。

### 10.3 Workflow Atomicity

组合 workflow 跨 IndexedDB 与 Chrome API，无法假装存在单一 ACID transaction。

Stage 10D 已选 preflight、durable atomic group、即时 failure/EffectReport 及 stale revalidation，见 WORKFLOW_EXECUTION。持久 compensation / retry / crash reconciliation 留 Stage 12。

### 10.4 Runtime / Resource Cross-domain Policy Baseline

Stage 7 已关闭以下正常路径问题：

- `<R2>` 只接受 dormant Resource；live Resource 的用户级 termination 先 `<T2>` 并等待 actual closure / `<T4>`；
- `<U10>/<U11>/<U12>` 对 doomed live runtime 均先物理结束，再进入 Resource/Tree teardown；
- 正常用户 workflow 不产生 intentionally unmanaged Tab。

Stage 10A 已冻结 19 个用户命令（见 `CLI_COMMANDS.md`）；Stage 10B 公共 CLI 已冻结（`CLI_GRAMMAR.md` / `CLI_SESSION.md`），Stage 10C 已确认独立双轨 Error protocol（`RESULT_ERROR_SPEC.md`），Application / Workflow 已选设计见 APPLICATION_API、WORKFLOW_EXECUTION、WORKFLOW_MAPPING；实现与验收待 10E。即时 partial failure 属于 10D，Stage 12 继续处理 crash recovery / retry / compensation / reconciliation。

### 10.5 Final CLI Vocabulary

Core protocol 不登记、保留或推荐任何 meaningful CLI token。Stage 1–9 历史文本中出现过的词汇已统一降级为 Stage 10 candidate pool，其状态与未来分配只记录在 `CLI_VOCABULARY.md`。

Stage 10A 已依据 user intent / query contract 独立冻结首版 19 个 token。未来分配仍须遵守相同原则。

---

## 11. 当前协议体系摘要

```text
Canonical Mutation Protocol
├── <V*>  Tree topology
├── <A*>  Address Binding
├── <R*>  Resource association / recovery
├── <T*>  Runtime
└── <P*>  Projection

Observation Protocol
└── <O*>  Chrome / navigation facts

Integration / Reconciliation
└── <I*>  external-state coordination / planning

Query Protocol
└── <Q*>  read-only state / aggregate read model

User Workflow Layer
└── <U*>  state-aware composite workflows

Interaction Surfaces
├── CLI
├── Tree UI
├── shortcuts
└── future API
```

当前原则：

> Core / Workflow 只以 opaque placeholder 作为 canonical identifier；CLI 再独立把有意义词汇分配给 user intent。CLI vocabulary 可以改变而不改变 Core protocol，Core protocol 也不得因为某个 CLI 词看起来方便而扩张语义。
