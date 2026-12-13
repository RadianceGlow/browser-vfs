# Browser VFS — Observation & Presentation Specification

本文档归档 Browser VFS **Stage 8 — Observation / Recovery Promotion / Presentation Projection**。

Stage 8 建立在 Stage 4 Resource Domain、Stage 5 RuntimeBinding 与 Stage 6 Admission/Coordination 之上。它定义 Chrome 导航事实如何进入领域 Observation、哪些 URL 可以晋升为 durable `restoreUrl`，以及 Resource 的 last-known `title + icon` 展示投影。

本阶段明确**不包含页面截图、Blob preview、页面内容快照或浏览器会话快照**。

## 1. 总体数据流

```text
Chrome runtime event
        ↓
Domain Observation
        ↓
Policy
        ↓
Authoritative mutation or derived projection
```

Navigation Observation 与 Presentation Projection 是两个不同通道：

```text
webNavigation
    ↓
NavigationObservation
    ↓
Storage Admissibility
    ↓
Recovery Promotion
    ↓
<R3> update restoreUrl

chrome.tabs
    ↓
Presentation refresh trigger
    ↓
tabs.get(chromeTabId)
    ↓
ResourcePresentation { title, iconUrl }
```

Chrome event payload 不直接成为 Resource Core 或 Tree Core 的持久结构。

## 2. Navigation Authority

当前冻结：

```text
webNavigation
= navigation semantic authority

chrome.tabs
= runtime / presentation fact source
```

Recovery navigation 只处理 top-level frame：

```text
frameId === 0
```

subframe / iframe navigation 不改变 Resource 的 `restoreUrl`。

## 3. NavigationObservation

逻辑模型：

```ts
type NavigationObservationKind =
  | "committed"
  | "history-state"
  | "fragment"
  | "error";

interface NavigationObservation {
  chromeTabId: number;
  kind: NavigationObservationKind;
  url?: string;
  observedAt: number;
}
```

Observation 先以 `chromeTabId` 关联 live RuntimeBinding，再确定 Resource。它不保存 `nodeId`，也不改变 Resource identity。

### 3.1 Event mapping

当前正式 mapping：

```text
webNavigation.onCommitted
→ kind = committed
→ recovery candidate

webNavigation.onHistoryStateUpdated
→ kind = history-state
→ recovery candidate

webNavigation.onReferenceFragmentUpdated
→ kind = fragment
→ recovery candidate

webNavigation.onErrorOccurred
→ kind = error
→ no recovery candidate
```

`onCompleted` 不作为 Recovery Promotion 的必要门槛。恢复入口以 committed navigation 事实为基础，不等待页面全部子资源加载完成。

### 3.2 Redirect

redirect 不产生新 Resource：

```text
A → B → C
same ResourceId
```

每个实际收到且可晋升的 top-level candidate 都允许更新同一个 Resource 的 RecoveryState。Stage 8 不建立“等待最终 redirect URL”的额外状态机。

### 3.3 SPA history navigation

`history.pushState()` / `history.replaceState()` 对应的 `onHistoryStateUpdated` 可以产生 recovery candidate。

因此：

```text
/app
→ /app/item/42
```

允许把 `/app/item/42` 作为新的 `restoreUrl`。

### 3.4 Fragment navigation

`onReferenceFragmentUpdated` 可以产生 recovery candidate，并保留 fragment：

```text
/page#one
→ /page#two
→ restoreUrl may become /page#two
```

### 3.5 Navigation error

`onErrorOccurred` 本身不产生 candidate，也不清空已有 RecoveryState：

```text
restoreUrl = A
attempt B
B fails
→ restoreUrl remains A
```

## 4. Pre-binding Observation Coordination

Chrome event 与 RuntimeBinding 建立之间存在时序竞争。

若 NavigationObservation 到达时目标 Tab 尚未建立 RuntimeBinding，但该 Tab 正处于已知 admission/materialization coordination 中，则 Observation 先保存为 browser-session coordination state：

```text
pendingNavigation[chromeTabId]
```

Binding 成功后：

```text
bind Resource ↔ Tab
↓
replay buffered observations in observed order
↓
clear pendingNavigation for that Tab
```

该机制只用于消除 binding-before-observation / observation-before-binding race，不允许通过 URL、title、window/index 等 heuristic 推断 Resource identity。

当前实现对单 Tab buffer 做有界保存；具体容量不是领域 invariant，只要求足以保留未绑定窗口内最近的有效观察，并在 replay 后清理。

## 5. Observation Ordering

同一个 Resource 的 Recovery Observation 必须按 Resource 串行应用，并防止旧 observation 覆盖更新状态。

`ResourceRecoveryState.updatedAt` 作为当前 recovery observation 时间边界：

```text
incoming.observedAt < current.updatedAt
→ stale
→ ignore
```

同 URL promotion 是 no-op：

```text
candidate == current.restoreUrl
→ no mutation
```

Stage 8 不依赖异步 handler 完成顺序来判断“最新导航”。

## 6. Storage Admissibility

Storage Admissibility 回答：

> 自动 observation 的 candidate URL 是否允许作为 durable `restoreUrl` 保存？

Stage 10A 的显式 `attach` 输入不受此自动 allowlist 约束；后续 observation 仍走相同 promotion pipeline，不引入恢复值锁定。见 `RESOURCE_SPEC.md` §7.4。

当前 promotion allowlist 正式冻结为：

```text
ACCEPT
  http:
  https:
  chrome:
  file:
```

当前 promotion 默认拒绝：

```text
about:
chrome-extension:
devtools:
javascript:
data:
blob:
view-source:
malformed URL
```

其中 `about:blank` 是 Stage 4 `<R1>` bootstrap 的特殊 fallback：

```text
Automatic admission initialization:
  about:blank ACCEPT as fallback

normal <R3> promotion:
  about:blank REJECT
```

因此：

```text
initialization admissibility
!=
normal promotion admissibility
```

### 6.1 `chrome://`

`chrome://` 是合法 durable recovery target。

实测 `chrome://settings/` 可以通过扩展 `tabs.create()` materialize，并产生 top-level `webNavigation.onCommitted`。这不意味着所有 Chrome internal page 都保证具备相同 runtime capability。

### 6.2 `file://`

`file://` 是合法 durable recovery target。

必须保持：

```text
storage admissible
!= guaranteed materializable
```

浏览器/用户已经打开的 `file://` Tab 可以被观察和 admission；扩展主动 `tabs.create(file://...)` 在 Chrome 未授予 “Allow access to file URLs” 时可以失败。该失败不使 Resource/RecoveryState 非法，也不得删除已保存的 `file://` recovery target。

## 7. Recovery Promotion / `<R3>`

当前 promotion policy：

```text
new top-level navigation observation
↓
produces candidate?
├─ no → ignore
└─ yes
   ↓
promotion-admissible URL?
├─ no → ignore
└─ yes
   ↓
stale or same URL?
├─ yes → ignore
└─ no  → <R3>
```

`<R3>` 只改变：

```text
ResourceRecoveryState.restoreUrl
ResourceRecoveryState.updatedAt
```

并保持：

```text
ResourceId unchanged
Node association unchanged
RuntimeBinding unchanged
```

`pendingUrl` 只参加 Stage 4 Resource creation bootstrap，不作为 normal lifetime `<R3>` source。

## 8. ResourcePresentation

正式逻辑模型：

```ts
interface ResourcePresentation {
  resourceId: ResourceId;
  title?: string;
  iconUrl?: string;
  observedAt: number;
}
```

Cardinality：

```text
Resource → 0..1 ResourcePresentation
```

Presentation 是 replaceable、derived、last-known projection，不是 Resource identity 或 runtime authority。

### 8.1 Source

当前实现不直接拼接多个 `tabs.onUpdated` partial payload。

`tabs.onUpdated` 等事件只是 refresh trigger：

```text
refresh trigger
↓
resolve RuntimeBinding
↓
chrome.tabs.get(chromeTabId)
↓
read one current Tab snapshot
↓
replace ResourcePresentation
```

字段来源：

```text
title   ← Tab.title
iconUrl ← Tab.favIconUrl
```

领域字段使用 `iconUrl`；Chrome API 的 `favIconUrl` 只是当前 source field 名称。

### 8.2 Lifetime

```text
live Resource
→ refresh last-known title/icon when observed

Tab closes / Resource becomes dormant
→ keep last-known Presentation

Resource terminates
→ Presentation must cease to exist
```

navigation start 不要求清空旧 title/icon；旧值保留到新的完整 snapshot 被接受。

Presentation 缺失或字段缺失均为合法状态：

```text
Resource exists
!= Presentation must exist
!= title/icon must exist
```

这尤其适用于 `chrome://`、`file://` 或 Chrome 没有暴露 favicon 的页面。

## 9. No Screenshot Preview Subsystem

Stage 8 正式不采用 screenshot preview。

明确不存在以下 MVP domain/persistence requirement：

```text
captureVisibleTab
activeTab permission for preview
screenshot Blob
preview width/height/contentType
previewCache store
capture history
preview quota/eviction policy
```

UI 所谓“预览”如果存在，只由当前 last-known `title + icon` 组合而成；它不是独立 ResourcePreview entity。

## 10. Incognito Policy

当前 durable Browser VFS 不接纳 incognito Tab：

```text
incognito Tab
→ no durable Node/Resource admission
→ no durable RecoveryState
→ no durable Presentation
```

已有 durable Resource 的 materialization 也不得故意落到 incognito Tab。

未来若支持隐身 VFS，应设计独立 session-only model；当前不把 private browsing 数据写入普通 durable VFS。

## 11. Chromium 144 Validation

已在 Chromium 144.0.7559.96 实测：

```text
HTTP committed navigation → <R3>
SPA history update → <R3>
fragment update → <R3>
failed navigation → previous restoreUrl retained
chrome://settings/ admission + materialization
browser/user-originated file:// admission
file:// extension materialization capability failure without durable corruption
last-known title + icon persistence
pre-binding observation replay
stale observation rejection
```

真实集成门禁：

```text
npm run acceptance:stage89
```

## 12. Stage 8 Invariants

1. navigation semantic authority comes from top-level `webNavigation` observations;
2. subframe navigation never changes Resource recovery state;
3. committed/history-state/fragment observations may produce recovery candidates;
4. navigation error does not promote and does not clear existing recovery state;
5. normal lifetime `pendingUrl` is not an `<R3>` source;
6. normal promotion accepts only `http:`, `https:`, `chrome:`, and `file:`;
7. `about:blank` is creation fallback only, not normal promotion target;
8. `chrome://` and `file://` admissibility does not imply guaranteed runtime materialization capability;
9. stale observations cannot overwrite a newer recovery observation;
10. pre-binding navigation facts for coordinated Tabs are buffered in session state and replayed after exact binding;
11. `ResourcePresentation` contains only latest last-known `title + iconUrl` snapshot;
12. Presentation is derived and optional; its failure never invalidates Resource identity or RecoveryState;
13. dormant Resources retain last-known Presentation;
14. Resource termination removes its Presentation ownership;
15. Stage 8 has no screenshot/blob preview subsystem;
16. incognito Tabs are excluded from ordinary durable Browser VFS admission and projection.
