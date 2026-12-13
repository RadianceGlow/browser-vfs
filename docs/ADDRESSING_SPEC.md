# Browser VFS — Addressing Specification

本文档定义 Browser VFS 第三阶段的 Addressing Layer。

Addressing Layer 与 VFS Core 分离。VFS Core 只使用 Node ID、Root 与 physical tree；Addressing Layer 负责把用户可读的地址表达式解析为 Root 或 Node ID。

## 1. 设计原则

Addressing Layer 的目标是：

```text
Abstract Address
      ↓
Address Resolver
      ↓
Candidate Set
      ↓
command-specific cardinality check
      ↓
Root / NodeId
```

核心原则：

- Node identity 使用 [NODE_SPEC §2.2](NODE_SPEC.md) 的随机段在前编码；
- `name` 只是可选 Address Binding，不是 Node 字段；
- name 可以重复，不承担唯一身份；
- 中间解析允许多个 candidate；
- 只有完整表达式解析结束后才判断歧义；
- `<V5>` 永不修改 Address Binding；
- Address Resolver 读取 physical tree，但 VFS Core 不依赖 Addressing Layer。

## 2. Address Binding

### 2.1 NameBinding

当前阶段暂定一个 Node 最多拥有一个用户 `name`。

持久模型冻结为：

```ts
interface NameBinding {
  nodeId: NodeId;
  name: string;
}
```

IndexedDB 建议：

```text
store: address_bindings
primary key: nodeId
index: name      // non-unique
```

因此：

- `nodeId` 唯一，天然保证一个 Node 最多一个 name；
- `name` 不唯一，任意数量 Node 可以拥有相同 name；
- unnamed Node 表示为“没有对应 NameBinding record”，而不是 `name = null`。

### 2.2 Binding 不保存 topology

NameBinding 不保存：

```text
parent
orderKey
path
```

这些信息分别属于 Tree Core 或动态 Address Resolution。

因此执行 `<V5>` 或 `<V6>` 时，NameBinding 完全不变。

### 2.3 Binding 生命周期

NameBinding 跟随 Node identity，而不是 Node 位置或 Chrome Tab 生命周期：

```text
<V5>
→ binding 不变

<V6>
→ binding 不变

Resource / Runtime lifecycle changes
→ binding 不变

<V4>
→ 删除目标 Node 的 binding
→ surviving children 的 binding 不变

<V2> / <U10>
→ 删除目标 Node 的 binding

<V3> / <U11>
→ 删除整个被删除 subtree 的 bindings
```

Node 删除与对应 NameBinding 删除应属于同一个逻辑 mutation，以避免 dangling binding。

IndexedDB 不提供 foreign key，因此启动 reconciliation 应能够删除引用不存在 Node 的孤立 binding。

## 3. `name` 的语义与格式

`name` 是用户显式设置的人类可读 Address Binding。

它不是：

- Node identity；
- physical tree filename；
- 页面 title；
- NetworkResource identity / RecoveryState / presentation projection。

### 3.1 格式约束

NameBinding 的 `name`：

- 必须非空；
- 不能为 `.`；
- 不能为 `..`；
- 不能包含 `/`；
- 不能包含 NUL (`\0`)；
- 不能以 `@` 开头；
- 允许 Unicode；
- 存储与比较前统一进行 NFC normalization；
- 比较大小写敏感。

`@`、`.`、`..`、`/` 均由 Address Language 保留，因此不能作为冲突的 name 形式。

CLI quoting / option disambiguation / safe rendering 不新增 NameBinding 禁止字符，不 trim 或替换合法名称。见 `CLI_GRAMMAR.md`；Unicode scalar 有效性与名称长度仍为独立开放议题。

### 3.2 不做唯一性检查

NameBinding 创建或修改时不要求同 parent、同 projection scope 或全局唯一。

例如两个不同 Node 都可以拥有：

```text
name = "Second"
```

地址解析出现多个最终 candidate 时，按 Address Resolver 的歧义规则处理，而不是禁止创建 binding。

## 4. Address 语法

Addressing Layer 支持以下基础元素：

```text
/
.
..
@ID
name
```

地址可以是：

- 绝对表达式：以 `/` 开始；
- 相对表达式：从当前 `cwd` 开始；
- 全局 ID locator：以 `@ID` 作为全局 anchor；
- 上述 component 的组合。

例如：

```text
/First/Second
/First/@01KABC/Second
../Second
@01KABC
@01KABC/Second
```

尾随 `/` 不改变语义：

```text
/First == /First/
```

Root `/` 本身除外，它始终表示 Root。

## 5. ID Locator

### 5.1 Full NodeId

Canonical locator 使用完整 NodeId：

```text
@7F6CQJDCAMQEVXK201K4B6YVBJ
```

Resolved representation 始终使用完整 canonical NodeId。CLI 按 `display.idLength` 显示指定长度的前缀，`--full` 显示完整 ID。显示位数不限制输入前缀的长度，也不改变归一化、唯一性检查或存储。

旧版完整定位符须在输入前[离线换算](PERSISTENCE_MODEL.md#93-nodeid-升级与回退)。新旧字符串集合有交集，解析器只查当前命名空间，不尝试旧格式或别名。仅凭旧前缀无法恢复完整 ID。

### 5.2 Short ID

Short ID 是 Addressing Layer 的通用语法，不仅限于 CLI。

例如：

```text
@7F6CQJ
```

先按全局 Node ID prefix 展开：

```text
0 match   → ENOENT
1 match   → 展开为完整 NodeId
>1 match  → EAMBIGUOUS
```

只有完成 short-ID expansion 后，表达式才进入后续 traversal evaluation。

最小可接受前缀长度暂不冻结；无论长度如何，都必须通过唯一性检查。

### 5.3 Global anchor 与 constrained component

如果表达式以 `@ID` 开始且没有前导 `/`，该 ID 作为 global anchor：

```text
@ID
@ID/Second
```

首先全局定位到该 Node，再从该 Node 继续解析后续 component。

当 `@ID` 出现在已有 traversal context 中，例如：

```text
/First/@ID/Second
```

它是 constrained component，必须验证该 Node 位于当前 traversal 的合法范围内，不能无条件全局跳转。

## 6. Name Projection

### 6.1 Unnamed-node-transparent traversal

解析一个 name component 时，从当前 candidate 的 direct children 开始向下遍历：

- unnamed Node 是透明的，可以继续穿透其 children；
- 一旦遇到 named Node，该 branch 在当前 address level 停止继续向下；
- 如果该 Node 的 name 与 component 精确匹配，则加入下一 candidate set；
- 如果 name 不匹配，则该 branch 在本层不产生 candidate。

例如 physical tree：

```text
/
└── A (unnamed)
    └── First
        └── B (unnamed)
            └── Second
```

可以通过：

```text
/First/Second
```

解析到 `Second`。

### 6.2 Named barrier

Named Node 是当前 address level 的 barrier。

例如：

```text
First
└── Hidden
    └── Target
```

解析：

```text
/First/Target
```

不能越过 named Node `Hidden` 直接匹配 `Target`；必须写成：

```text
/First/Hidden/Target
```

## 7. `@ID` Component 的 traversal frontier

`@ID` component 使用与 name 相同的 unnamed-transparent traversal 规则。

从当前 candidate 开始：

- 可以穿过 unnamed Node；
- 如果在穿透过程中遇到目标 ID，则精确匹配该 Node；
- 如果先遇到其他 named Node，该 branch 在当前 level 停止；
- 因此路径中的 `@ID` 必须位于当前 traversal 合法范围内。

这使 ID 可以用于消歧，同时不会让前面的地址前缀失去意义。

例如：

```text
/First/@01KABC/Second
```

只有当 `@01KABC...` 可从 `First` 按上述 frontier 规则到达时才合法。

## 8. Candidate-set Evaluation

### 8.1 初始集合

绝对表达式：

```text
/First/Second
```

从：

```text
{Root}
```

开始。

相对表达式：

```text
First/Second
```

从：

```text
{cwd}
```

开始。

以 `@ID` 开始的 global-anchor 表达式先解析该 ID，并从：

```text
{NodeId}
```

继续后续 component。

### 8.2 中间候选允许多值

每个 component 都把一个 candidate set 转换为新的 candidate set。

中间结果可以是：

```text
0..N
```

不会仅因为某个中间 component 得到多个候选就立即报错。

例如：

```text
/First/Second
```

第一层 `First` 可能得到 `{A, B}`；如果第二层 `Second` 最终只留下 `{C}`，整个表达式仍然唯一解析成功。

### 8.3 最终歧义

完整表达式求值结束后：

```text
|S| = 0  → ENOENT
|S| = 1  → unique resolution
|S| > 1  → EAMBIGUOUS（对于要求单目标的调用方）
```

Resolver 本身可以暴露 `resolveMany()` 返回集合；需要唯一 Node 的命令使用 `resolveOne()` 施加 cardinality constraint。

因此歧义属于 Address Resolution 的正常状态，不表示 VFS 数据损坏。

## 9. `.` 与 `..`

`.` 和 `..` 属于 Address Language，而不是 Tree Core 字段。

### 9.1 `.`

`.` 是 candidate-set identity transform：

```text
resolve(".", S) = S
```

### 9.2 `..`

`..` 对每个 candidate 取 physical parent，然后去重：

```text
resolve("..", S)
= unique({ parent(x) | x ∈ S })
```

如果 candidate 是 Root：

```text
Root / .. = Root
```

`..` 同样遵循“完整表达式结束后才判断歧义”的原则。

## 10. Current Working Location

`cwd` 永远是单一 VFS location：

```ts
type Cwd = Root | NodeId;
```

不允许：

```text
cwd = Set<NodeId>
```

因此任何修改 cwd 的 interaction intent，其目标地址最终都必须唯一解析。

把 cwd 设置为 `/` 合法，并将 cwd 设为 Root。Stage 10A 已分配 `cd` / `pwd`；Stage 10B 会话与 cwd 失效规则见 `CLI_SESSION.md`。

## 11. Addressing Mutation / CLI Boundary

NameBinding mutation 由 `<A1>/<A2>/<A3>` 表达；CLI 有意义词汇不进入 Core protocol。

实现层可以提供读取/写入 helper，但 helper 名称不构成 canonical protocol。CLI token 的分配见 `CLI_VOCABULARY.md`；无论最终表面语法如何，对应 mutation 都只修改 NameBinding。

特别地，`<V5>` 永不隐式修改 NameBinding。

## 12. Resolved Intent 与缓存

Address 表达式必须在真正执行 VFS operation 前完成解释。Stage 10A 的 CLI token 见 `CLI_COMMANDS.md`；需要唯一目标的操作先得到 canonical Root 或完整 NodeId（按命令的 Root 约束），再交给 Workflow Planner / Executor。`resolve` 查询保留最终候选集合；short ID 仍必须先唯一展开成完整 NodeId。

CLI history/cache 中用于再次执行的权威形式只保存已经解析后的 intent 或 resolved AST，不保存仍带歧义的原始 Address Expression。

推荐内部形式：

```ts
interface ResolvedNodeTarget {
  nodeId: NodeId;
}
```

原始输入文本可以作为展示日志另行保留，但不能作为执行缓存的权威数据。

## 13. Addressing 与 topology 的关系

Address Binding 跟随 Node identity，而 Address Expression 的可解析性取决于当前 physical tree。

因此 `<V5>`、`<V4>`、`<A*>` 等 mutation 可能让一个旧表达式：

- 变得不可解析；
- 从唯一变成歧义；
- 从歧义变成唯一。

这都是正常行为。

例如两个相同 `name = "Second"` 的 Node 被移动到同一个 address projection scope 后：

```text
/First/Second
```

可能产生多个最终 candidate。用户可加入 constrained `@ID` component 或直接使用 global `@ID` 消歧。

## 14. 阶段三 Invariants

1. Addressing Layer 独立于 VFS Core；
2. Node 最多一个 NameBinding；
3. NameBinding 可以重名，不做唯一性检查；
4. unnamed Node 没有 binding record；
5. `name` 大小写敏感，并进行 NFC normalization；
6. `@FULL_NODE_ID` 是 canonical Node locator；
7. `@SHORT_ID` 是 Addressing Layer 通用语法，必须先唯一展开为 full NodeId；
8. name 和 constrained `@ID` component 都可以穿透 unnamed Node；
9. 遇到 named Node 后，该 branch 在当前 address level 停止继续穿透；
10. 中间 candidate set 允许多值；
11. 歧义只在完整表达式结束后按调用方 cardinality 判断；
12. `.` 保持 candidate set，`..` 映射到 physical parent，且 `Root/.. = Root`；
13. `cwd` 永远是单一 Root 或 NodeId；
14. `/First` 与 `/First/` 等价；
15. `<V5>` 和 `<V6>` 永不修改 Address Binding；
16. NameBinding mutation 只由 `<A*>` 表达，不属于 VFS topology mutation；
17. 持久化 NameBinding 不保存 parent、orderKey 或 path。
