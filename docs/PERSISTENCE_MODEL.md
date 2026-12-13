# Browser VFS — Persistence Model Specification

本文档归档 Browser VFS **Stage 9 — Persistence Model**。

Stage 9 冻结当前 authoritative durable backend、browser-session coordination storage、IndexedDB physical schema、migration boundary、事务边界与启动完整性规则。

它不冻结 Stage 12 的 crash journal、跨 Chrome/IndexedDB 原子性、自动 durable repair、compensation 或 retry framework。

## 1. Authority Classes

持久化首先按语义分层，而不是按 API 分层。

```text
Authoritative durable domain
├─ Node + physical topology
├─ NameBinding
├─ Resource + mandatory RecoveryState
├─ selectedAdmissionParent
└─ display.idLength

Derived persistent projection
└─ ResourcePresentation { title?, iconUrl?, observedAt }

Browser-session coordination
├─ RuntimeBinding
├─ PendingMaterialization
├─ NewTabCandidate
├─ NavigationTargetClaim
├─ firstTopLevelCommitted
└─ pendingNavigation

Chrome live runtime
└─ actual Tab / Runtime Snapshot
```

关键区别：

```text
persistent != authoritative
```

Presentation 可以持久保存并跨 browser restart 存活，但仍是可替换的 derived projection。

## 2. Durable Backend

正式 durable database：

```text
IndexedDB
DB name    = browser-vfs
DB version = 3
```

`chrome.storage.local` 不再是正常 extension runtime 的 durable authority。

历史 `browserVfsDurableStateV1` whole-state snapshot 仅作为一次 legacy migration source，以及没有 IndexedDB 的非浏览器测试适配路径；它不是 Stage 9 正式 physical schema。

## 3. IndexedDB v3 Schema

当前 stores：

```text
browser-vfs v3
├─ nodes
├─ nameBindings
├─ resources
├─ presentation
└─ settings
```

不存在 screenshot `previewCache` store。

### 3.1 `nodes`

物理 record：

```ts
interface NodeRecord {
  id: NodeId;
  parentId: NodeId | null;
  orderKey: number;
  createdAt: number;
}
```

Primary key：

```text
id
```

Index：

```text
parentId  // non-unique
```

`parentId = null` 只是 domain Root 的 persistence encoding；不得创建 `ROOT_ID`。

Stage 9 允许 physical persistence 把 Node identity 与 authoritative parent/order topology 放在同一 record，但领域边界仍保持 Node Identity 与 Tree Topology 分离。

### 3.2 `nameBindings`

```ts
interface NameBindingRecord {
  nodeId: NodeId;
  name: string; // NFC-normalized
}
```

Primary key：

```text
nodeId
```

不冗余：

```text
parentId
path
depth
```

因此 `<V5>/<V6>` 不需要同步第二份 topology authority。

### 3.3 `resources`

Stage 4 领域上保持 `NetworkResource` 与 `ResourceRecoveryState` 分离；Stage 9 physical schema 正式把 mandatory recovery state 合并到同一 record：

```ts
interface ResourceRecord {
  resourceId: ResourceId;
  nodeId: NodeId;
  createdAt: number;
  restoreUrl: string;
  updatedAt: number;
}
```

Primary key：

```text
resourceId
```

Unique index：

```text
nodeId
```

这样 physical schema 强化：

```text
Node → 0..1 Resource
Resource exists → restoreUrl exists as string in same record
```

IndexedDB 没有 foreign key，因此 `Resource.nodeId → Node` 仍由 application invariant validation 保证。

`restoreUrl` 不建 uniqueness constraint；相同 URL 可以属于任意多个 Resource。Stage 10A 规范修订：显式初始化允许空字符串和不可解析输入；不因自动 URL policy 不满足而判定 durable corruption。旧 invariant validator 尚待适配；无需 schema migration。见 `RESOURCE_SPEC.md` §7.4。

### 3.4 `presentation`

```ts
interface PresentationRecord {
  resourceId: ResourceId;
  title?: string;
  iconUrl?: string;
  observedAt: number;
}
```

Primary key：

```text
resourceId
```

一 Resource 最多一条 current last-known Presentation。Presentation record 可以不存在。

Stage 9 不保存截图或 Blob preview。

### 3.5 `settings`

`settings` 是 keyed durable global setting store。

当前使用以下两个键。

| settings key | 含义 | 缺省值 |
|---|---|---|
| `selectedAdmissionParent` | `admission.parent` 保存的完整 ParentRef | Root |
| `display.idLength` | 终端与启动器的 ID 前缀位数，整数 1–26 | 6 |
| `nodeIdEncoding` | 内部版本标识，非用户配置 | `random-first-v1` |

旧库缺少显示位数时采用默认值。每次整图写入保留编码标识。节点、父子引用、资源和绑定的持久标识不截短。`--full` 属于命令显示选项，不持久化。

上层语义仍通过 typed domain API 暴露，不把 arbitrary settings JSON 变成领域接口。

## 4. Browser-session Store

正式 browser-session backend：

```text
chrome.storage.session
```

当前 `SessionState`：

```ts
interface SessionState {
  bindings: Record<ResourceId, RuntimeBinding>;
  pendingMaterializations: Record<OperationId, PendingMaterialization>;
  newTabCandidates: Record<string, NewTabCandidate>;
  navigationTargetClaims: Record<string, NavigationTargetClaim>;
  firstTopLevelCommitted: Record<string, true>;
  pendingNavigation: Record<string, readonly NavigationObservation[]>;
}
```

这些状态要求：

```text
service-worker restart → survive within browser session
browser restart         → may expire
```

因此它们不得被提升成跨 browser restart 的 durable Resource/Tree identity claim。

## 5. Browser Restart vs Service-worker Restart

### 5.1 Service-worker restart

同一 browser session：

```text
IndexedDB survives
chrome.storage.session survives
Chrome Tabs survive
```

启动顺序必须先恢复已知 session identity，再计算 unmatched Tabs。

真实 Chromium gate 已验证：强制终止 MV3 service worker 后，已有 RuntimeBinding 可从 `chrome.storage.session` 恢复并通过 Chrome Tab existence validation。

### 5.2 Browser restart

跨 browser restart：

```text
survives
  Node / Tree
  NameBinding
  Resource / RecoveryState
  selectedAdmissionParent
  display.idLength
  ResourcePresentation

not relied upon
  RuntimeBinding
  PendingMaterialization
  admission/navigation coordination session state
```

Chrome 自己 restore 出来的 Tab 不通过 URL/title/window heuristic 接回旧 Resource。

## 6. Startup Validation and Reconciliation

启动首先读取并验证 durable state。

最低 durable invariants：

```text
all Node parents exist or Root
all Nodes reach Root
no cycles
NameBinding owner exists
Resource owner Node exists
≤ 1 Resource per Node
Resource has mandatory restoreUrl string (Stage 10A spec; validator adaptation pending)
Presentation owner Resource exists
selectedAdmissionParent exists or Root
display.idLength is an integer in [1, 26]
finite persisted timestamps
random-first NodeId, standard ULID ResourceId
```

然后读取 session state，并执行 durable ↔ session pruning：

```text
RuntimeBinding.resourceId must exist durably
PendingMaterialization.resourceId must exist durably
```

session state 非 authoritative，因此 dangling binding/pending relation 可以在 startup reconciliation 中删除。

Stage 9 对 authoritative durable inconsistency 采取：

```text
detect + fail/report
```

而不是自动猜测并修复用户 durable data。完整 repair/reconciliation policy 留 Stage 12。

## 7. Transaction Boundaries

原则：

> 能在同一个 IndexedDB database 内完成的 authoritative mutation，应使用明确 transaction boundary；不得假装 Chrome API 与 IndexedDB 之间存在跨系统 transaction。

### 7.1 `<R1>`

创建 Resource 时需要验证 owner Node，并写入含 mandatory recovery fields 的 `ResourceRecord`。

语义上仍是 Stage 4 的一个 canonical transition：

```text
Node association
+ Resource identity
+ initial RecoveryState
```

### 7.2 `<R3>` hot path

Recovery Promotion 使用 targeted transaction：

```text
resources store only
get(resourceId)
reject stale/same value
put(updated restoreUrl + updatedAt)
```

不扫描/重写整个 VFS state。

### 7.3 Presentation hot path

Presentation refresh 使用 targeted transaction：

```text
resources + presentation
verify Resource still exists
reject stale snapshot
put latest Presentation
```

Presentation 写入失败不得回滚已经成功的 authoritative `<R3>`。

### 7.4 `selectedAdmissionParent`

单独设置 admission parent 使用：

```text
nodes + settings
```

同一 transaction 中验证目标 Node 仍存在并提交 setting。

### 7.5 Destructive Tree workflows

Stage 7 先完成：

```text
Runtime barrier
↓
Resource barrier
```

最终 durable Tree phase 中，reference repair 与 Tree mutation 必须在同一 durable mutation/transaction 边界内完成：

```text
selectedAdmissionParent repair
+ NameBinding deletion/update
+ Node deletion/reparent/order mutation
```

因此 `<U11>` 不允许把 subtree durable deletion 暴露成逐 Node 已提交的中间状态；`<U12>` 的 surviving-child topology rewrite 与 target deletion 也属于同一 durable phase。

当前通用复杂 Tree mutation 实现仍可以通过 whole-state durable facade 计划并提交；Stage 9 只要求高频 `<R3>`/Presentation path 使用 targeted transaction。Stage 10D 选定在 all-runtime barrier 后将 Resource termination、reference repair 与 Tree mutation 合并为单一 durable group，逻辑顺序保持；见 WORKFLOW_EXECUTION。现有独立提交的 LifecycleService 待 10E 修订。

## 8. IndexedDB Connection Lifecycle

DB connection 必须响应：

```text
onversionchange
→ close old connection
→ clear cached connection handle
```

这样未来 context 请求新 DB version 时，旧 service-worker/repository connection 不应永久阻塞 upgrade。

`onblocked` 被视为明确的 persistence failure，而不是静默继续使用旧 schema。

## 9. Schema Migration

### 9.1 Legacy whole-state migration

若 IndexedDB 尚未初始化但存在历史：

```text
chrome.storage.local["browserVfsDurableStateV1"]
```

则：

```text
read legacy state
↓
validate logical invariants
↓
write formal IndexedDB stores
↓
successful commit
↓
remove legacy storage.local key
```

只有成功写入正式 DB 后才删除 legacy source。

### 9.2 IndexedDB v1 → v2 → v3

正式 IndexedDB version lineage 当前包含：

```text
v1 → v2 → v3
```

v2 migration：

```text
delete obsolete previewCache store
rename presentation.favIconUrl → iconUrl when needed
```

该 migration 反映 Stage 8 最终决定：没有 screenshot preview subsystem，Presentation 只保留 title + icon。

### 9.3 NodeId 升级与回退

**升级前**先在旧扩展执行 `tree / --full`，把完整列表私下保存在本机。记下扩展版本及加载目录。关闭侧栏、工作区和所有使用该用户数据目录的浏览器进程。把完整用户数据目录备份到仅自己可访问的位置，保留旧版扩展及加载路径。先用可丢弃的副本确认备份可用。切勿把配置文件、浏览记录、身份映射或备份提交到仓库。测试只使用临时配置。

**升级时**在浏览器完全退出后更新原加载目录中的扩展，再启动浏览器并重新打开界面。确认扩展 ID 不变且版本为 0.0.3。v3 使用单独的 `background/worker-v3.js` 入口，避免复用旧 worker。启动先取得旧本地快照，再进入 IndexedDB 唯一的 versionchange 事务。新装以空树初始化，已有数据库按物理版本读取，v1 亦执行 §9.2，未初始化时才导入旧本地快照。旧图先按标准 ULID 和既有完整性规则验证。由原图构造完整一一映射，再同步重写 nodes 的 key、id、parentId，nameBindings 的 key 与 nodeId，resources.nodeId 和 selectedAdmissionParent。保留资源 ID、时间、名称、恢复原文、展示和显示设置。按旧 (orderKey, id) 保序，只有等键相对顺序会改变的兄弟组需要重排 orderKey。验证新图和数量后，在同一事务提交图和编码标识。v3 每次打开核对标识，禁止靠字符串外形猜测版本。正常整图提交不能抹去标识。

事务中止保留原库，升级受阻时关闭旧文档再重启。源状态损坏或标识异常时停止，不重置。迁移完成后才开始协调、观测和用户命令。旧连接在版本变化时关闭，旧消息缺少当前编码标识时拒绝执行。保留平台仍提供的 ResourceId 会话关联。若浏览器清空会话，沿用正常启动策略，不用 URL 恢复绑定。

**换算旧地址**时去掉 `@`，把旧完整 ID 的前 10 位移至末尾，再加回 `@`。例如 `@01K4B6YVBJ7F6CQJDCAMQEVXK2` 变为 `@7F6CQJDCAMQEVXK201K4B6YVBJ`。可在构建后离线运行 `node tools/convert-node-id.mjs 01K4B6YVBJ7F6CQJDCAMQEVXK2`。只有旧前缀时先从旧版完整列表确定原节点。两种编码可能重合，直接粘贴旧地址可能误选另一个节点。用新版 `tree / --full` 核对后再操作。

**需要回退**时关闭全部相关进程，另存升级后的数据目录，恢复原始备份到原路径，并恢复原路径的旧扩展版本。先检查树与完整 ID。备份之后的更改不会自动合并。禁止让旧版直接写入 v3。

## 10. Physical vs Logical Version

当前 TypeScript `DurableState.schemaVersion` 为 2，表示当前逻辑状态版本。旧本地快照为 1。SessionState 仍为 1。IndexedDB `DB_VERSION = 3` 是 physical database schema version。

两者不是同一个 version namespace：

```text
DurableState.schemaVersion
!= IndexedDB version
```

不得用其中一个推断另一个。

## 11. Incognito Persistence Boundary

普通 durable IndexedDB 不保存 incognito admission/resource/presentation 数据。

Stage 9 不创建 incognito-specific durable store。未来若支持 private VFS，应使用单独 session-only design。

## 12. Chromium 144 Validation

真实 Chromium Stage 8–9 gate 已验证：

```text
IndexedDB v2 stores/indexes exist
previewCache absent
HTTP/SPA/fragment restoreUrl persists
latest title + icon persists
chrome:// recovery survives dormant/materialize
file:// admissibility survives materialization capability failure
browser restart preserves durable state
forced MV3 service-worker restart preserves valid session RuntimeBinding
```

门禁：

```text
npm run acceptance:stage89
```

## 13. Stage 9 Invariants

1. IndexedDB `browser-vfs` is the formal durable extension backend;
2. current physical DB schema version is 2;
3. Root is encoded as `nodes.parentId = null`, never as a Node/ROOT_ID;
4. topology has one physical authority in `nodes.parentId + orderKey`;
5. NameBinding does not duplicate topology/path fields;
6. Resource + mandatory RecoveryState are physically one `resources` record while remaining logically separate concepts;
7. `resources.nodeId` is unique;
8. Presentation is persistent but derived, optional, and one-per-Resource;
9. no screenshot/Blob `previewCache` exists in v3;
10. RuntimeBinding/Pending/admission/navigation coordination are browser-session state in `chrome.storage.session`;
11. service-worker restart must recover session state before unmatched admission;
12. browser restart never reconstructs old Resource identity through URL/title heuristics;
13. `<R3>` and Presentation updates use targeted IndexedDB transactions;
14. same-database durable reference repair and destructive Tree mutation share one durable phase/transaction boundary;
15. Chrome API effects and IndexedDB mutations are not claimed to be cross-system atomic;
16. startup detects authoritative durable corruption rather than silently repairing it;
17. dangling non-authoritative session references are pruned against durable Resources;
18. DB connections close on `versionchange` so schema upgrade can proceed;
19. migration source is removed only after successful formal DB migration;
20. Stage 12 owns crash journaling, compensation, retry and automatic durable recovery policy.
