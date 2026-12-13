# Browser VFS

Browser VFS 是一个基于 Chrome Extension Manifest V3 的浏览器资源虚拟文件系统。

项目目标不是简单实现 Tree Tabs，而是建立一个 **以随机段在前的 NodeId 标识节点的 physical VFS tree**，再在其上叠加独立的 Addressing Layer、Network Resource subsystem、CLI、Tree UI 与 persistent last-known presentation。

当前范围限定在 Chrome 扩展内部，不包含 Native Messaging、FUSE 或系统级 Terminal。

Stage 1–9 已归档。Stage 10E 的 19 条命令已接入侧栏和独立窗口，正等待用户审阅。当前状态见[进度记录](.agent/STAGE10E_PROGRESS.md)和[验收矩阵](.agent/STAGE10E_GATE_MATRIX.md)。可查看实际的[侧栏](.agent/evidence/side-panel.png)和[独立窗口](.agent/evidence/workspace.png)。

## 已有数据升级前请先备份

本版将节点 ID 从时间段在前改为随机段在前，启动时会一次性升级数据库。**旧的 `@ID` 和前缀可能指向不同的节点。** 升级前在旧版本用 `tree / --full` 私下保存完整定位符，完全退出浏览器后备份整个用户数据目录和旧版扩展。保留原有扩展加载路径，按[备份、换算和回退步骤](docs/PERSISTENCE_MODEL.md#93-nodeid-升级与回退)升级到 0.0.3，重启浏览器后核对扩展 ID。此次升级请勿热重载，也不要让旧版直接写入已升级的数据库。

## 开始使用

已配置 Node 和 npm 的 Windows 环境可在仓库根目录运行以下命令。安装和缓存均放在项目内。

```powershell
$env:npm_config_cache = "$PWD\.agent\runtime\npm-cache"
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run build
```

在 Chrome 扩展管理页启用开发者模式，选择“加载已解压的扩展程序”，指定 `dist/`。在专用浏览器配置中试用，扩展会把该配置中的普通标签页纳入 VFS。同版本开发调试时，修改代码后重新构建并在扩展管理页重新加载扩展。

从工具栏或默认快捷键 `Ctrl+Shift+Y` 打开启动器。选择 `[open side panel]` 进入侧栏，或用 `[open window]` 打开独立窗口。已有窗口会被复用，`[new window]` 会另开一个。各窗口共享树和配置，工作目录与历史记录相互独立。

在 `vfs:/$` 后逐行输入。下面的例子会新建一个名为 demo 的节点，打开并关闭它的标签页，节点仍然保留。

```text
touch demo
attach demo about:blank
open demo
stat demo
goto demo
close demo
tree /
```

- 用 ↑ / ↓ 浏览当前窗口的历史并取回草稿。输入命令前缀后按 Tab 补全或查看候选，`ls --help` 可查看用法。
- Enter 执行一条命令，Shift+Enter 插入换行。Ctrl+U 删除光标之前的内容，Ctrl+C 在无选区时放弃当前输入。焦点在输入区且浏览器将快捷键交给扩展时，Ctrl+L 清屏。
- 提示符显示当前节点的 ID 前缀，悬停或执行 `pwd --full` 查看完整定位符。名称带空格时用引号，名称以短横线开头时可用 `touch -- -demo`。扩展仅执行 VFS 命令。
- 运行完整 Windows 验收前先查看[环境说明](.agent/ENVIRONMENT.md)并准备本地浏览器。缓存准备好后，在干净的 Git 工作区运行 `npm.cmd run verify:stage10`。

### ID 显示

默认显示 ID 的前 6 位，无省略号。`touch` 创建节点时会返回完整的 26 位 ID。侧栏和独立窗口共享显示设置，其他窗口在下一次执行命令时采用新值，重启浏览器后仍保留。

| 用途 | 命令 |
|---|---|
| 查看当前显示位数 | `config display.idLength` |
| 全局改为前 10 位 | `config display.idLength 10` |
| 全局显示完整 ID | `config display.idLength 26` |
| 恢复默认值 | `config display.idLength 6` |
| 只在本次显示完整 ID | `ls --full`、`tree / --full`、`stat demo --full`、`resolve demo --full` |

`display.idLength` 接受 1 到 26 的整数。全部 19 条命令都支持 `--full`。开关只影响这次输出，提示符和后续命令继续使用全局设置。

NodeId 的前 6 位来自 30 个随机位，仍可能重复。使用 `tree / --full` 查看并复制完整的 `@ID`。短 ID 仍按全局唯一前缀寻址，歧义时不会自动选中某个节点。命令执行和本地存储使用完整 ID。输入历史保留原文，仅存在于当前终端文档中。

## 1. 核心模型

系统明确分离 Node identity、physical topology、人类寻址、持久网络资源和 Chrome runtime：

```text
Node / Tree Core
├── NodeId(16 位随机段 + 10 位时间段)
├── parent: Root | NodeId
└── orderKey

Resource Association
└── NodeId ↔ ResourceId(ULID)

Addressing Layer
└── NameBinding(nodeId, name)

Network Resource Domain
├── NetworkResource(resourceId)
└── ResourceRecoveryState(resourceId, restoreUrl)

Chrome Runtime
├── RuntimeBinding(resourceId, chromeTabId)
└── Runtime Snapshot(currentUrl, windowId, ...)

Admission / Coordination
├── selectedAdmissionParent: Root | NodeId
├── PendingMaterialization
└── NewTabCandidate / navigation claims (browser-session)

Projection
└── ResourcePresentation(title, iconUrl)
```

核心原则：

- NodeId 使用随机段在前的 ULID 载荷编码，唯一、不可变、永不复用；
- ResourceId 独立使用 ULID，唯一、不可变、永不复用；
- `/` 是唯一纯虚拟 Root，不是 Node；
- physical tree 只由 `parent + orderKey` 决定；
- sibling 使用 `(orderKey, id)` 得到稳定 total order；
- `name` 不属于 Node，而属于独立 Addressing Layer；
- name 可以重复，歧义由 Address Resolver 在完整表达式结束后判断；
- 一个 Node 最多拥有一个 Resource，每个合法 Resource 必须属于一个 Node；
- 合法 orphan Resource 被禁止；无 owner Resource 是 dangling persistence data；
- 每个 Resource 始终拥有一个已初始化的 RecoveryState；
- `restoreUrl` 与 runtime `currentUrl` 是不同概念；
- title/icon 属于 derived Presentation projection，不属于 Resource Core；
- 所有由系统 materialize 的 Chrome Tab 都是普通 Chrome Tab。

## 2. 架构

```text
Interaction Surfaces
CLI / Tree UI / Shortcuts / Future API
                │
                ▼
Workflow Planner / Query Layer
                │
                ▼
Canonical Action Protocol
                │
     ┌──────────┼──────────┐
     ▼          ▼          ▼
 VFS Core   Addressing   Network Resource
                           Subsystem
                              │
             ┌────────────────┼───────────────┐
             ▼                ▼               ▼
         Resource          Runtime        Projection
          Domain           Binding        / Observation
                              │
                              ▼
                       Chrome Integration
                              │
                              ▼
                         Chrome APIs

Durable VFS domain state is persisted independently of Chrome runtime in IndexedDB `browser-vfs` v3.
`chrome.storage.session` stores RuntimeBinding, PendingMaterialization and admission/navigation coordination state for the current browser session.
ResourcePresentation is persisted in IndexedDB but remains a derived, replaceable projection.
Chrome is authoritative for current runtime facts.
```

Addressing Layer 可以读取 physical topology，但 VFS Core 不依赖 Addressing Layer。Chrome observation 也不能直接成为 physical tree 或 Resource identity 的第二份事实来源。

Stage 1–3 的 Core 实现与验证映射见 `docs/VFS_CORE_IMPLEMENTATION.md`。Stage 8 Observation/Presentation 与 IndexedDB v3 persistence 已归档，分别见 `docs/OBSERVATION_PROJECTION.md` 与 `docs/PERSISTENCE_MODEL.md`。

## 3. Tree Protocol

Tree Core 的 canonical identity 只使用 opaque placeholder：

```text
<V2>  leaf Node identity termination
<V3>  subtree identity termination
<V4>  target termination + direct-child promotion
<V5>  parent relation change
<V6>  sibling-order change
```

这些英文语义说明不是 Core action name。Stage 10 的 CLI meaningful token 与 Core placeholder 独立分配，见 `docs/CLI_VOCABULARY.md`。

`<V5>` 的 Core placement 已冻结为 append-last；`<V6>` 已冻结为 exact sibling-slot insertion：先从当前 sibling sequence 中移除目标 Node，再将其插入由 immediate left/right sibling anchors 标识的真实 gap。CLI 用户位置语法仍独立分配；`orderKey` 只保留为持久化/实现机制。

跨域 Node identity termination 时如何处理 Resource / Runtime / Presentation 不由 Tree Core 单独决定；当前由 Stage 7 `docs/LIFECYCLE_POLICY.md` 的 `<U10>/<U11>/<U12>` workflow 统一定义。

## 4. Addressing

VFS Core 只认识 Root / NodeId；用户可读地址先经过 Addressing Layer。

支持：

```text
/
.
..
@FULL_NODE_ID
@SHORT_ID
name component
```

规则包括：

- short ID 必须唯一展开成 完整 NodeId 后才能执行；
- name 大小写敏感并按 NFC normalization 比较；
- name 可以重复；
- name 与 constrained `@ID` component 都可穿透 unnamed Node；
- 遇到 named Node 后，该 branch 在当前 address level 停止；
- 中间 candidate 可以有多个；
- 只有完整表达式结束后才判断最终歧义；
- `Root/.. = Root`；
- `/First` 与 `/First/` 等价；
- `cwd` 永远是单一 Root 或 NodeId。

NameBinding 的创建、修改、删除由 `<A*>` 表达；`<V5>/<V6>`、Resource lifecycle 与 Chrome runtime lifecycle 都不隐式修改 NameBinding。CLI vocabulary 独立于这些 placeholder。

## 5. Network Resource Domain

Resource 使用独立 ULID：

```ts
interface NetworkResource {
  resourceId: ResourceId;
}

interface ResourceRecoveryState {
  resourceId: ResourceId;
  restoreUrl: string;
}
```

当前基数：

```text
Node      -> 0..1 Resource
Resource  -> exactly 1 Node
Resource  -> exactly 1 RecoveryState
```

Resource creation、RecoveryState 初始化和 Node association 是同一个 canonical domain transition。

`restoreUrl` 创建时永远初始化；自动 external admission 的 bootstrap rule 为：

```text
admissible pendingUrl
else admissible url
else about:blank
```

显式 `attach TARGET URL` 按 Stage 10A 修订原样保存解析后的 string（含空或不可解析值），不改变自动策略；见 `docs/RESOURCE_SPEC.md` §7.4。显式输入在挂接时不做 URL 可解析性检查，打开时交给浏览器处理。

Navigation candidate 先经过 Storage Admissibility 和 Recovery Promotion Policy。当前 MVP 暂时接受所有可存储 candidate 自动更新 `restoreUrl`，但两层 policy framework 保留。

## 6. Chrome Runtime 与 Projection

Stage 5 已归档于 `docs/RUNTIME_BINDING.md`。当前正式 RuntimeBinding：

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

已有 Resource 只能绑定具有明确 VFS materialization provenance 的 Tab；不通过 URL、title、window/index 或 Chrome session restore heuristic 把任意现有 Tab 接回旧 Resource。没有既有-Resource provenance 的 Tab 进入 VFS 时必须建立新的 Node + Resource。

Runtime Snapshot 与 Binding 分离。当前 **暂定、可后续修改** 的 Core Snapshot：

```text
chromeTabId
windowId
currentUrl?
pendingUrl?
```

Chrome 对当前 runtime facts 具有权威性。Service Worker restart 后可从 `chrome.storage.session` 恢复 Binding 并通过 `tabs.get(tabId)` 校验；该 stale validation 规则当前也是 provisional default。`tabs.onReplaced` 当前暂定为原位替换 Binding 中的 `chromeTabId`，不产生虚假的 dormant transition。

Binding establishment 失败时，当前版本不关闭已经创建的 Tab、不自动 retry 或 rebind；原 Resource 保持 dormant，并报告严重错误。完整 error handler 暂不设计。

当前 derived projection 只有 Resource 的 last-known Presentation：

```text
title
iconUrl
```

Stage 8 不采用 screenshot/Blob preview subsystem。

`openerTabId` 只保留为 runtime/diagnostic fact，不再用于 Stage 6 的 explicit-parent positive evidence。Chromium 144 实测显示普通 Ctrl+T / tab-strip `+` / 菜单 New Tab / duplicate 都可能携带 opener，因此 topology 判定改用 `webNavigation.onCreatedNavigationTarget` 的 source-target provenance。

## 7. Chrome Admission & Coordination

Stage 6 已归档于 `docs/ADMISSION_COORDINATION.md`。

对 genuine new unmatched Tab：

```text
explicit parent, if deterministically resolvable
    >
selectedAdmissionParent
```

`selectedAdmissionParent` 是 durable、全局、单值的 `Root | NodeId`，初始为 Root，与 `cwd`、普通 Tree UI selection、active Tab / Window 都独立。被选 Node 删除时回退 Root；`<V5>/<V6>/<A*>` 不改变 selection。

当前 explicit parent 只来自：

```text
webNavigation.onCreatedNavigationTarget
sourceTabId -> destinationTabId

sourceTabId resolves to:
  managed Node
  or currently-admitting Node
```

`openerTabId`、URL、title、window/index、active Tab 都不构成 parent positive evidence。没有 explicit parent 时使用 `selectedAdmissionParent`。External admission 的 canonical 顺序为：

```text
<V1>
↓
<R1>
↓
<T3>
```

`tabs.onCreated` 只登记 candidate，不直接执行上述 mutation。普通实时创建路径在该 Tab 的首次 top-level `webNavigation.onCommitted` 时完成 external parent classification，以便在截止前接受 `onCreatedNavigationTarget` claim；不使用固定 debounce。Browser VFS 主动 `<T1>` 创建的 Tab 仍通过 `PendingMaterialization` 与 exact `chromeTabId` correlation，禁止 URL/title/window/index/time heuristic。

```text
RuntimeBinding / PendingMaterialization / NewTabCandidate /
NavigationTargetClaim / firstTopLevelCommitted / pendingNavigation
= chrome.storage.session browser-session coordination state
```

Service Worker restart 时先恢复/校验 RuntimeBinding、PendingMaterialization 与 admission/navigation coordination state，再计算 unmatched Tabs；browser restart 后 durable Tree / Resource / admission selection / Presentation 保留，而 browser-session state 不作为跨重启 identity claim。Chrome 自己 restore 出来的页面不会据此重建旧 Binding。

Chrome `onMoved` / `onAttached` / `onDetached` 不自动改变 VFS parent 或 sibling order。

## 8. Protocol / Interaction Architecture

命令系统不再假定一个常见动词必须对应一个底层 primitive。

当前结构：

```text
Canonical Mutation
├── <V*> Tree
├── <A*> Address Binding
├── <R*> Resource / Recovery
├── <T*> Runtime
└── <P*> Projection

Observation
└── <O*>

Integration / Reconciliation
└── <I*>

Query
└── <Q*>

User Workflow
└── <U*>
```

CLI token 与 Core placeholder 完全解耦。Workflow Planner 根据 resolved user intent 与当前状态生成 canonical `ActionPlan`。Core/Workflow 占位协议见 `docs/CORE_PROTOCOL.md`；Stage 10A 已冻结的 19 个 CLI token 与分配状态见 `docs/CLI_VOCABULARY.md`。

## 9. MVP Scope

当前目标：

```text
Chrome Extension
+ VFS Core
+ Addressing Layer
+ Network Resource subsystem
+ CLI
+ Tree UI
+ Persistent last-known title/icon Presentation
```

暂不包含：

```text
Native Messaging
FUSE
系统 Terminal
POSIX Shell
Pipe / Redirect
Chrome Debugger 后台实时截图
跨设备同步
多人协作
独立 Resource Library
合法 orphan Resource
```

## 10. 规范文档

- [`docs/NODE_SPEC.md`](./docs/NODE_SPEC.md) — Node identity 与最小跨域关联；
- [`docs/TREE_SPEC.md`](./docs/TREE_SPEC.md) — Root、parent、orderKey 与 topology operations；
- [`docs/ADDRESSING_SPEC.md`](./docs/ADDRESSING_SPEC.md) — NameBinding、Abstract Address 与 candidate-set resolver；
- [`docs/RESOURCE_SPEC.md`](./docs/RESOURCE_SPEC.md) — Stage 4 NetworkResource identity、association、RecoveryState 与 URL policy；
- [`docs/RUNTIME_BINDING.md`](./docs/RUNTIME_BINDING.md) — Stage 5 RuntimeBinding、session persistence、binding provenance 与 Runtime Snapshot；
- [`docs/ADMISSION_COORDINATION.md`](./docs/ADMISSION_COORDINATION.md) — Stage 6 external admission、parent selection、PendingMaterialization 与 Chrome event coordination；
- [`docs/LIFECYCLE_POLICY.md`](./docs/LIFECYCLE_POLICY.md) — Stage 7 Node / Resource / Runtime cross-lifecycle policy 与 destructive workflow barriers；
- [`docs/OBSERVATION_PROJECTION.md`](./docs/OBSERVATION_PROJECTION.md) — Stage 8 navigation observation、Recovery Promotion 与 title/icon Presentation；
- [`docs/PERSISTENCE_MODEL.md`](./docs/PERSISTENCE_MODEL.md) — IndexedDB v3、session persistence、migration 与 transaction boundaries；
- [`docs/RESOURCE_STRUCTURE.md`](./docs/RESOURCE_STRUCTURE.md) — 当前总体领域结构与权威性总览；
- [`docs/CORE_PROTOCOL.md`](./docs/CORE_PROTOCOL.md) — Canonical Action / Observation / Integration / Query / Workflow 占位表；
- [`docs/CLI_VOCABULARY.md`](./docs/CLI_VOCABULARY.md) — Stage 10A 冻结的 19 个 CLI token；
- [`docs/CLI_COMMANDS.md`](./docs/CLI_COMMANDS.md) — 19 个命令的用户级契约；
- [`docs/CLI_GRAMMAR.md`](./docs/CLI_GRAMMAR.md) — Stage 10B 冻结的公共 CLI 语法；
- [`docs/CLI_SESSION.md`](./docs/CLI_SESSION.md) — Stage 10B 冻结的会话、cwd 生命周期与失效修复；
- [`docs/RESULT_ERROR_SPEC.md`](./docs/RESULT_ERROR_SPEC.md) — Stage 10C 双轨 Error 协议及 Command EffectReport；
- [`docs/ERROR_REGISTRY.md`](./docs/ERROR_REGISTRY.md) — 双轨错误码映射、typed details 及检测顺序；
- [`docs/APPLICATION_API.md`](./docs/APPLICATION_API.md) — Stage 10C Application API / Query / Config；
- [`docs/WORKFLOW_EXECUTION.md`](./docs/WORKFLOW_EXECUTION.md) — Stage 10D planner、事务、并发与即时失败；
- [`docs/WORKFLOW_MAPPING.md`](./docs/WORKFLOW_MAPPING.md) — 19 条命令的执行映射；
- [`docs/LANGUAGE_ARCHITECTURE.md`](./docs/LANGUAGE_ARCHITECTURE.md) — E05 独立 Parser Generator 与自定义 Grammar；
- [`docs/INTERACTION_HOST.md`](./docs/INTERACTION_HOST.md) — E06 C/W 双宿主与窗口策略；
- [`docs/STAGE10_PLAN.md`](./docs/STAGE10_PLAN.md) — Stage 10 决策总览、实现计划与验收状态；
- [`idea/ORPHAN_RESOURCE_IDEA.md`](./docs/idea/ORPHAN_RESOURCE_IDEA.md) — 当前不采用的 orphan Resource 替代方向；
- [`idea/NODE_TIMELINE_IDEA.md`](./docs/idea/NODE_TIMELINE_IDEA.md) — 独立未来构想，初版不引入历史数据、命令或验收要求。


## 11. Cross-Lifecycle Policy

Stage 7 已在 `docs/LIFECYCLE_POLICY.md` 定义并通过 Chromium 144 正常路径验证。核心顺序：

```text
Runtime teardown
  -> RUNTIME BARRIER
Resource teardown
  -> RESOURCE BARRIER
Durable reference repair
  -> REFERENCE BARRIER
Tree destructive mutation
```

实际 Tab 关闭会解绑，但不删除 Node/Resource；会终止 Node identity 的 `<U10>/<U11>/<U12>` workflow 必须先结束相应 live runtime。当前不允许 intentionally unmanaged Tab 作为用户成功结果。
