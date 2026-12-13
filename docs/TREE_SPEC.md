# Browser VFS — Tree Specification

本文档定义 Browser VFS 第二阶段的 physical tree：Root、parent、sibling order，以及直接改变树结构的操作。

Tree Core 不认识用户 `name` 或 Abstract Address；这些概念由 `ADDRESSING_SPEC.md` 管理。

## 1. 树模型

Browser VFS 的所有正规 Node 组成一棵唯一有根、有序、无环树。

一个 Node 的 physical tree 位置由：

```text
(parent, orderKey)
```

共同决定。

其中：

- `parent` 决定层级；
- `orderKey` 决定同一 parent 下的 sibling 顺序。

## 2. Root `/`

### 2.1 纯虚拟 Root

系统存在唯一隐藏权威根：

```text
/
```

采用纯方案 A：

```text
Root ≠ Node
```

Root：

- 没有 Node ID；
- 没有 parent；
- 没有 `orderKey`；
- 没有 NetworkResource；
- 不作为普通 Node 持久化；
- 不能执行普通 Node 的删除、移动或资源操作。

### 2.2 一级 Node

一级 Node 的 parent 是 Root，而不是 `null`：

```text
/
├── A
└── B
```

概念上表示：

```text
A.parent = Root
B.parent = Root
```

Root 本身没有 `orderKey`，但所有 `parent = Root` 的 Node 仍然必须具有 `orderKey`。

## 3. Parent 关系

### 3.1 单 Parent

每个正规 Node 恰好拥有一个 physical parent：

```text
Root | NodeId
```

不允许多 parent，也不允许 orphan Node。

### 3.2 根可达

从任意 Node 开始持续沿 parent 向上遍历，最终必须到达 Root。

### 3.3 无环

parent 关系禁止形成环。

例如：

```text
A -> B
B -> C
C -> A
```

非法。

任何 reparent 操作执行前，都必须验证目标 parent 不是当前 Node 自身，也不位于当前 Node 的 subtree 中。

## 4. 权威树数据

Tree Core 的权威结构数据只有：

```text
parent
orderKey
```

Node 不保存权威：

```text
children[]
ancestorIds[]
descendants[]
depth
absolutePath
subtreeSize
```

Direct children 由反向查询得到：

```text
child.parent == currentNode.id
```

Root 的 direct children 则满足：

```text
child.parent == Root
```

持久层可以建立 `parent -> children` 索引，但该索引属于可重建的派生结构，不是第二份事实来源。

### 4.1 Durable Tree

Browser VFS physical tree 是 durable logical state，而不是当前 Chrome Tabs 的镜像。

Browser restart 后：

```text
Node identity survives
parent / orderKey survive
```

即使部分或全部 `RuntimeBinding` 消失，也不得因此删除 Node、改变 parent/orderKey，或从 Chrome 当前 Tabs 重新构造 Tree。

Chrome tab-strip move、window attach/detach 等 runtime layout 也不具有 physical topology authority；Stage 6 只允许它们更新 runtime facts。

## 5. Sibling Order

### 5.1 稳定总顺序

同一 parent 下的 children 是有序的。

实际排序规则冻结为：

```text
(orderKey, id)
```

即先按 `orderKey` 比较；当两个 sibling 的 `orderKey` 相同，再按 完整 canonical NodeId 比较，以保证确定性的 total order。NodeId 比较没有时间语义。迁移时先按旧规则确定每组兄弟的顺序。若同一 orderKey 的节点因换码将改变相对顺序，只对受影响的兄弟组按原顺序重新分配 orderKey。

### 5.2 `orderKey`

`orderKey` 是 sibling total order 的持久化/实现坐标，而不是 `<V6>` 的 canonical 输入。Stage 9 当前物理类型为 `number`；Core 只要求 `(orderKey, id)` 提供稳定 total order。

当前实现对真正发生的 `<V6>` 顺序变化构造最终 sibling sequence，并把该 sequence 的 `orderKey` 归一化为 `0..N-1`。如果目标 Node 已经位于请求 slot，则 `<V6>` 是 true no-op，并保留现有 `orderKey`。未来可替换 allocation/rebalancing 算法，但不得改变 `<V6>` 的 slot semantic。

### 5.3 手动排序

系统必须允许用户手动调整 sibling 顺序。

`<V6>` 的 canonical input 是目标 Node 与一个 sibling slot：

```ts
interface SiblingSlot {
  left: NodeId | null;
  right: NodeId | null;
}
```

slot 在“先从当前 sibling sequence 中移除目标 Node”后的 remaining sequence 上解释：

- `(null, first)` 表示序列头；
- `(left, right)` 表示两个相邻 sibling 之间；
- `(last, null)` 表示序列尾；
- `(null, null)` 仅当 remaining sequence 为空时合法。

`left/right` 若存在，必须与目标 Node 同 parent，且不能引用目标 Node 自身；两者同时存在时必须在 remaining sequence 中相邻。`<V6>` 永不修改 parent 或 Address Binding。

具体 CLI token 与用户位置描述语法独立于 `<V6>` placeholder；例如 `first/last/before/after/index` 都只能由上层 planner 转换成 exact slot，不能反向成为 Core identity。

## 6. `<V5>`

`<V5>` 修改 physical tree 的 parent relation，并把目标 Node 放到 target parent 的当前 sibling sequence 最后；不修改 NameBinding。任何有意义的 CLI token 均由 Stage 10 独立分配。

为讨论方便，本文允许用 `alias: mv` 指代 `<V5>`；该 alias 不是 Core canonical name，也不占用未来 CLI token `mv`。

Core semantic input 为：

```ts
{ nodeId: NodeId; targetParent: Root | NodeId }
```

`<V5>` 只接受：

1. 被移动 Node；
2. 目标 parent。

执行成功后：

- `node.parent` 改为目标 parent；
- reparent 后为该 Node 生成目标 parent 下的新 `orderKey`；
- sibling placement 冻结为 target parent 下 append-last；
- Node ID 不变；
- Address Binding 不变；
- subtree 内部结构和顺序不变。

`<V5>` 的 append-last 是 Core semantic，而不是 CLI default。若 target parent 与当前 parent 相同，`<V5>` 仍按相同规则重新生成 `orderKey`，因此目标 Node 被放到该 parent 的最后。

需要表达其他 sibling 位置时，使用独立的 `<V6>`；未来 CLI 可自行决定是否把 parent change 与 position intent 组合成一个用户命令，但不得改变 `<V5>` 本身的语义。

## 7. `<V6>`

`<V6>` 在不改变 parent 的情况下，把目标 Node 插入当前 sibling sequence 的一个精确 slot。

Core semantic input：

```ts
{
  nodeId: NodeId;
  slot: {
    left: NodeId | null;
    right: NodeId | null;
  };
}
```

执行时先从当前 sibling sequence 中概念性移除 `nodeId`，然后在 remaining sequence 中验证 `slot` 是否对应一个真实 gap。slot anchor 必须是同 parent 的 immediate siblings；stale/non-adjacent slot 必须拒绝，而不是近似插入。

若目标 Node 已经处于该 slot，操作成功但不改变 `orderKey`。若顺序实际变化，当前实现构造最终 sibling sequence 并归一化 `orderKey = 0..N-1`。

`<V6>` 不改变 Node ID、parent、NameBinding、Resource、RuntimeBinding 或 Presentation。raw `orderKey` assignment 只是低层 implementation helper，不属于 `<V6>` contract。

## 8. `<V2>` / `<V3>`

Tree Core 使用两个独立 placeholder 表达 leaf identity termination 与 subtree identity termination。历史 CLI spelling 不属于本规范。

### 8.1 `<V2>`

如果目标 Node 没有 children，则删除该 Node。

如果目标 Node 存在 children，则拒绝，返回类似：

```text
ENOTEMPTY
```

### 8.2 `<V3>`

删除：

```text
目标 Node + 完整 descendant subtree
```

例如：

```text
/
├── X
├── A
│   ├── B
│   │   └── D
│   └── C
└── Y
```

执行 `<V3>`，目标为 `A`：

得到：

```text
/
├── X
└── Y
```

被删除集合为 `A, B, C, D`。

Stage 2 这里只定义 Tree mutation；跨 Resource/Runtime lifecycle 的正常成功路径后来由 Stage 7 `<U10>/<U11>` workflow barriers 冻结。

## 9. `<V4>`

`<V4>` 表示：

> 删除目标 Node 自身，同时把它的 direct children 提升到目标 Node 原来的 parent。

例如：

```text
/
├── X
├── A
│   ├── B
│   └── C
└── Y
```

执行 `<V4>`，目标为 `A`：

得到：

```text
/
├── X
├── B
├── C
└── Y
```

### 8.1 顺序语义

被提升的 children：

- 保持原来的相对 sibling 顺序；
- 整体占据被删除 Node 原来的位置。

因此 `<V4>` 需要重新生成相应 `orderKey`，但不会修改 surviving child 的 Address Binding。

如果目标 Node 是 leaf，则 `<V4>` 在 topology 结果上与 `<V2>` 相同。

## 9. 结构操作的一致性

`<V3>`、`<V4>`、`<V5>`、`<V6>` 等多记录 topology mutation 在语义上应表现为原子操作：调用方不应观察到半完成树状态。

具体事务、补偿与 crash recovery 机制留待持久化/一致性阶段冻结。

## 10. 阶段二 Invariants

1. `/` 是唯一虚拟 Root，且不是 Node；
2. 每个正规 Node 恰好拥有一个 parent；
3. parent 只能是 Root 或一个存在的 Node；
4. 所有 Node 最终沿 parent 链到达 Root；
5. physical tree 无环；
6. 同一 parent 下 children 使用 `(orderKey, id)` 得到稳定总顺序；
7. 用户可以通过独立排序操作修改 sibling order；
8. `children[]` 不作为权威树数据保存；
9. `<V5>` 只接受 Node 与 target parent；执行时更新 parent，并重新生成 target parent 下的 `orderKey`，使 Node append-last；
10. `<V5>` 永不修改 Address Binding；
11. `<V2>` 只终止 leaf Node identity；
12. `<V3>` 终止完整 subtree identities；
13. `<V4>` 终止目标自身并提升 direct children，同时保持相对顺序；
14. physical Tree 是 durable logical state，browser restart 或 RuntimeBinding 丢失不得重建/改写 Tree；
15. Chrome tab-strip / window layout 不具有 VFS topology authority。
