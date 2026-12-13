# Browser VFS — Node Specification

本文档定义 Browser VFS 第一阶段的 Node identity model，以及 Node 与其他领域的最小关联边界。

Node 只负责表示稳定的 VFS entity。树拓扑由 `TREE_SPEC.md` 约束，人类可读寻址由 `ADDRESSING_SPEC.md` 约束，Network Resource lifecycle 由 `RESOURCE_SPEC.md` 约束。

## 1. Node 的职责边界

Node identity 的核心职责只有一项：

> 提供稳定、全局唯一且永不复用的 VFS entity identity。

Node identity、Tree topology 与 Resource association 在逻辑上分开：

```ts
type NodeId = string; // Canonical random-first encoding, §2
type ResourceId = ULID;

interface NodeIdentity {
  id: NodeId;
}

interface NodeTopology {
  nodeId: NodeId;
  parent: Root | NodeId;
  orderKey: OrderKey;
}

interface NodeResourceAssociation {
  nodeId: NodeId;
  resourceId: ResourceId;
}
```

物理持久化可以把 topology 或 `resourceId` 冗余/合并进 Node record，也可以使用独立 store；Stage 1/4 暂不把这种存储选择当作领域 invariant。

其中：

- `id` 属于 Node identity；
- `parent`、`orderKey` 属于 Tree topology；
- `NodeResourceAssociation` 表示当前可选 Resource association；
- NetworkResource 本身不是 Node 内嵌对象。

Node 不负责保存用户命名、页面标题、URL、Chrome runtime、路径、children 列表或节点类型。

## 2. Node ID

### 2.1 NodeId

每个正规 Node 必须拥有唯一的完整 NodeId，例如

```text
7F6CQJDCAMQEVXK201K4B6YVBJ
```

Node ID 满足：

- 非空；
- 全局唯一；
- 创建后不可修改；
- 删除后永不复用；
- 不依赖 Chrome `tabId`、URL、页面 title、Address Binding、ResourceId 或 tree location。

Node 被移动、修改 Address Binding、关联/终止 Resource、关闭 runtime 或重新 materialize Resource 时，NodeId 均保持不变。

### 2.2 Random-first NodeId

使用 ULID 的 128 位载荷。先写 80 位密码学随机数的 16 个字符，再写 48 位毫秒时间戳的 10 个字符。严格要求 26 个大写 Crockford Base32 字符，完整匹配 `^[0-9A-HJKMNP-TV-Z]{16}[0-7][0-9A-HJKMNP-TV-Z]{9}$`。高位限制在下标 16。字典序不表达创建顺序。

旧标准 ULID `u` 的唯一换算为 `u.slice(10) + u.slice(0,10)`。逆变换为 `n.slice(16) + n.slice(0,16)`。仅[一次性迁移](PERSISTENCE_MODEL.md#93-nodeid-升级与回退)允许改变已有节点的编码。逻辑身份、创建时间、唯一性和禁止复用的约束始终不变。

## 3. Root 不属于 Node

系统存在唯一隐藏权威 Root `/`：

```text
Root != Node
```

因此 Root：

- 没有 NodeId；
- 不属于 NodeId 空间；
- 没有普通 Node 的 Resource association；
- 不受普通 Node 生命周期约束。

Root 的完整 topology 语义见 `TREE_SPEC.md`。

## 4. Resource Association Boundary

Node 当前最多关联一个独立 NetworkResource：

```text
Node      -> 0..1 Resource
Resource  -> exactly 1 Node
```

Node 可以没有 Resource。逻辑上表示不存在对应 `NodeResourceAssociation`，而不要求使用某种特定的 `resourceId = null` 持久编码。

但合法 Resource 不允许没有 owner Node。Resource creation 与 association 是同一个 canonical domain transition；详细 invariant 见 `RESOURCE_SPEC.md`。

重要区分：

```text
NodeId != ResourceId
```

ResourceId 使用标准时间段在前的 ULID，与 NodeId 属于独立的身份域，彼此不派生。

## 5. Node 与 Runtime / Projection 的边界

以下数据都不属于 Node：

```text
restoreUrl
currentUrl
chromeTabId
windowId
title
iconUrl
```

它们分别属于：

```text
restoreUrl       -> ResourceRecoveryState
currentUrl       -> Runtime Snapshot / Navigation Observation
chromeTabId      -> RuntimeBinding
windowId         -> Runtime Snapshot
title/iconUrl    -> ResourcePresentation Projection
```

这些状态变化不得改变 NodeId。

## 6. Node 明确不包含的字段

以下信息不进入 Node identity/core model：

```text
name
title
url
restoreUrl
currentUrl
chromeTabId
windowId
type
alias
path
children[]
ancestorIds[]
descendants[]
depth
absolutePath
subtreeSize
```

其中：

- `name` 属于独立 Addressing Layer；
- `parent`、`orderKey` 由 Tree topology 定义；
- Resource / Recovery / Runtime / Projection 由各自领域定义；
- children、ancestor、depth 等由 topology 推导；
- 当前 Node 不引入显式 `type`。

## 7. Stage 1 Invariants

1. 每个正规 Node 都有且仅有一个 NodeId；
2. NodeId 使用 §2.2 的随机段在前编码；
3. NodeId 全局唯一、不可变、永不复用；
4. Root `/` 不是 Node，也没有 NodeId；
5. 一个 Node 当前最多关联一个独立 ResourceId；
6. Node 可以没有 Resource；
7. NetworkResource 不作为 Node 内嵌对象；
8. NodeId 与 ResourceId 彼此独立；
9. 用户命名与人类可读路径不属于 Node；
10. URL、Chrome runtime 与 Presentation 均不属于 Node；
11. Node 不保存显式 `type` 或权威 `children[]`。
