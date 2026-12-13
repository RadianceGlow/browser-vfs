# Browser VFS — Cross-Lifecycle Policy

本文档定义 Browser VFS 第七阶段的 **Cross-Lifecycle Policy**，约束 Node、Resource 与 Chrome runtime 在正常成功路径中的组合生命周期。

Stage 7 建立在：

- `TREE_SPEC.md` 的 durable Tree；
- `RESOURCE_SPEC.md` 的 Node-scoped Resource；
- `RUNTIME_BINDING.md` 的 session-scoped RuntimeBinding；
- `ADMISSION_COORDINATION.md` 的 managed/unmatched Tab admission；

之上。

本阶段只冻结正常成功路径与 barrier。Stage 10D WORKFLOW_EXECUTION 补充即时部分失败与单一最终 durable group；crash recovery、retry、compensation、operation journal 留 Stage 12。

## 1. 根规则

### 1.1 Tab 关闭即解绑

Chrome Tab 一旦真实关闭，对应 `RuntimeBinding` 必须结束。

```text
live Resource
  + RuntimeBinding
  + Chrome Tab
        |
        | actual Tab closure
        v
dormant Resource
  + no RuntimeBinding
```

Tab closure 本身不删除：

```text
Node
Resource
RecoveryState
Tree topology
```

### 1.2 不允许 intentionally unmanaged Tab

Browser VFS 不把下面状态作为合法用户业务结果：

```text
Chrome Tab still exists
+
Browser VFS intentionally removed its RuntimeBinding
```

正常 steady state 下，一个 Chrome Tab 要么仍被 Browser VFS 管理，要么在 Browser VFS 放弃其 ownership 前被真实关闭。

短暂 unmanaged 状态只能来自异常或协调窗口，例如 binding commit failure / worker interruption；这类状态交给 admission/reconciliation，而不是暴露为用户 workflow。

因此 `<T4>` 保留为 integration/internal primitive，不作为普通用户的“解绑但保留 Tab”操作。

## 2. `<T2>` / `<T4>`

### 2.1 `<T2>`

`<T2>` 表示 Browser VFS 请求 Chrome 销毁当前 runtime：

```text
<T2>
  -> chrome.tabs.remove(tabId)
```

调用 `tabs.remove()` 本身不等于 runtime 已经消失。

### 2.2 `<T4>`

真实 Tab disappearance 由 Chrome 事实确认，正常外部关闭路径：

```text
user / Chrome closes Tab
  -> tabs.onRemoved(tabId)
  -> <T4>
  -> RuntimeBinding removed
```

VFS 主动关闭：

```text
<T2>
  -> Chrome closes Tab
  -> tabs.onRemoved
  -> <T4>
```

正常路径只有在对应 Tab 已不存在且 RuntimeBinding 已结束后，runtime teardown 才完成。

## 3. Standalone Resource Termination

`<R2>` 本身保持 Resource-domain mutation，不直接调用 Chrome。

Stage 7 增加前置条件：

```text
<R2> requires Resource to be dormant
```

用户级 Resource-termination workflow（CLI token 未分配）：

```text
if dormant:
  <R2>

if live:
  <T2>
  -> actual closure / <T4>
  -> <R2>
```

成功后：

```text
Node survives
Resource gone
RecoveryState gone
RuntimeBinding gone
Chrome Tab gone if it was live
```

禁止 `Resource gone + original Tab still alive` 作为成功结果。

## 4. Destructive Tree Workflow Barriers

任何将使一个或多个 Node identity 消失的 workflow，必须遵循：

```text
Target selection
  -> Runtime teardown
  -> RUNTIME BARRIER
  -> Resource teardown
  -> RESOURCE BARRIER
  -> durable external-reference repair
  -> REFERENCE BARRIER
  -> Tree destructive mutation
```

### 4.1 Runtime barrier

在 Tree destructive mutation 开始前：

```text
forall doomed Node:
  RuntimeBinding == none
```

若 doomed Node 当前 live，先真实关闭其 Tab 并确认解绑。

### 4.2 Resource barrier

在任何 doomed Node identity 消失前：

```text
forall doomed Node:
  Resource == none
```

这样不会产生合法 orphan Resource。

### 4.3 Reference barrier

所有指向 doomed Node 的 durable external reference 必须在 Tree mutation 前修复。

当前已知引用：

```text
selectedAdmissionParent
```

若其目标属于 doomed set：

```text
selectedAdmissionParent = Root
```

以后新增其他 durable Node reference 时沿用同一 phase。

## 5. `<U10>`

`<U10>` 的 target 必须是 leaf；它是跨 Runtime / Resource / Tree 的完整 workflow，而不是 `<V2>` 的别名。

成功路径：

```text
if target live:
  close target Tab
  confirm RuntimeBinding gone

if target owns Resource:
  terminate Resource

if selectedAdmissionParent == target:
  selectedAdmissionParent = Root

apply `<V2>` to target Node
```

Node 删除后，与其绑定的 `NameBinding` 必须不存在。NameBinding 与 Node deletion 是否物理处于同一事务留给 persistence stage。

## 6. `<U11>`

先计算固定 doomed subtree，然后：

```text
close every live runtime in doomed set
  -> RUNTIME BARRIER

terminate every Resource in doomed set
  -> RESOURCE BARRIER

repair selectedAdmissionParent if it points into doomed set
  -> REFERENCE BARRIER

apply `<V3>` to complete subtree
```

禁止逐 Node `close -> resource delete -> node delete` 产生部分 durable subtree deletion 作为正常语义。

具体 close API 是单次批量还是多次调用不属于 Stage 7 invariant；只要求 durable deletion phase 之前全部 doomed runtime 已结束。

## 7. `<U12>`

`<U12>` 的 doomed set 只有 target：

```text
doomed = { target }
```

因此：

```text
close target runtime if live
terminate target Resource if any
repair selectedAdmissionParent if target is selected
apply `<V4>` to target Node
```

surviving direct children：

```text
NodeId unchanged
Resource unchanged
RuntimeBinding unchanged
NameBinding unchanged
```

只执行 Stage 2 已定义的 topology promotion/order rewrite。

## 8. NameBinding 与 Projection

### 8.1 NameBinding

Node identity 消失后，对应 NameBinding 也必须不存在。

因为 unnamed Node 本身合法，本阶段不要求在 Tree deletion 前建立单独 Name barrier；具体事务边界留给 persistence stage。

### 8.2 Resource-owned Projection

Resource termination 后，对应 `ResourcePresentation` 立即失去逻辑 owner，必须随 Resource 生命周期终止。

Stage 8 不存在 screenshot/Blob preview subsystem，因此没有独立 preview blob/cache cleanup policy。

## 9. 正常成功条件

一个 destructive workflow 成功返回时：

1. 所有 doomed Node 已不存在；
2. 所有 doomed Resource / RecoveryState 已不存在；
3. 所有 doomed Node 原先对应的 live Chrome Tabs 已真实关闭；
4. 不存在这些 Resource 的 RuntimeBinding；
5. `selectedAdmissionParent` 不指向不存在 Node；
6. surviving Node / Resource / Runtime 不因删除其他 Node 而被重建或换 identity；
7. workflow 不故意留下 unmanaged Chrome Tab。

## 10. Partial Failure 边界

Stage 7 采用“可恢复动作优先”的顺序：

```text
Runtime
  -> Resource
  -> durable references
  -> Tree
```

因此正常 failure 边界倾向保持合法状态：

- runtime phase 中断：Tree / Resource 仍存在；部分 Resource 可变 dormant；
- Resource phase 中断：Tree 仍完整；所有已进入 Resource phase 的 runtime 已关闭；
- Tree destructive phase 尚未开始时，不产生 orphan Resource。

但 worker crash、API/storage partial failure、retry、compensation、journal 与错误体系不在本阶段冻结。

## 11. Chromium 144 正常路径验证

当前验证环境：Chromium 144.0.7559.96，MV3 service worker。

已实测通过：

```text
<T2> chrome.tabs.remove -> tabs.onRemoved -> RuntimeBinding gone
live Remove Resource -> Tab closed -> Resource gone -> Node survives
live `<U10>` -> Tab/Binding/Resource/Node all gone
`<U12>` live target -> target Tab/Resource/Node gone; children keep identity/runtime and are promoted
`<U11>` mixed live+dormant subtree -> all live doomed Tabs closed before final subtree removal
no destructive workflow deliberately leaves unmatched/unmanaged target Tab
```

自动门禁：

```text
npm run acceptance:stage7
```

既有 headed human-flow `Ctrl+W -> dormant, Tree preserved` 回归门禁也继续通过。

## 12. Stage 7 Invariants

1. actual Tab closure ends its RuntimeBinding;
2. Tab closure alone never deletes Resource or Node;
3. intentionally unmanaged Tab is not a valid user outcome;
4. `<T4>` is internal/integration-only in the current product surface;
5. `<R2>` requires a dormant Resource;
6. live Resource termination closes runtime before `<R2>`;
7. every doomed Node is runtime-free before Resource teardown completes;
8. every doomed Node is resource-free before Tree deletion begins;
9. durable external references to doomed Nodes are repaired before Tree deletion;
10. `<U11>` uses an all-runtime barrier before durable subtree deletion;
11. `<U12>` tears down only the target lifecycle and preserves surviving children identities/resources/runtimes;
12. Resource-owned Presentation becomes logically dead when its Resource terminates.
