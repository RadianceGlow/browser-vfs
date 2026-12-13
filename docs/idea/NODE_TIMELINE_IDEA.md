# Idea: Node Timeline / Historical Resource Revisions

> Status: **Deferred idea — not adopted or required for the initial version.**
>
> This document explores a future extension. It allocates no CLI token, Core placeholder, schema version or acceptance requirement. Stage 10–12 and the initial version remain on their existing scope.

## 1. Concept and motivation

除了在 Tree 中拥有空间位置，每个 Node 还可以拥有独立的时间线（Timeline）。同一个 Tab 的连续浏览可以表现为同一个 Node 的多个历史状态；用户能够查看或选择旧状态，例如 `HEAD~0`、`HEAD~5`。

```text
Physical Tree                 Per-node timeline (older -> newer)
/
├── Node A                    A0 -> A1 -> A2 -> A3 (HEAD)
└── Node B                    B0 -> B1 (HEAD)
    └── Node C                C0 -> C1 -> C2 (HEAD)
```

Tree 继续表达 Node 之间的组织关系。Timeline 表达同一稳定 Node 的浏览历史；普通导航不创建新的物理 child Node，不改变 NodeId，也不改变现有 ResourceId。整个树可以投影为各 Node 所选历史状态的组合，而不需要让所有 Node 共享一个全局时间游标。

## 2. Current architecture and extension boundary

现有规范（`../NODE_SPEC.md`、`../RESOURCE_SPEC.md`、`../OBSERVATION_PROJECTION.md`、`../PERSISTENCE_MODEL.md`）定义：

- Node identity、Tree topology、NameBinding、Resource、RecoveryState 和 RuntimeBinding 是独立领域。
- Node 当前最多拥有一个 Resource；每个 Resource 恰有一个 RecoveryState。普通导航不改变 Resource identity。
- `restoreUrl` 只是当前持久恢复入口，不是完整浏览器会话或导航历史。
- Stage 8 使用 top-level `webNavigation` observations，正常 promotion 通过 `<R3>` 更新 `restoreUrl`；Presentation 只保存最新 title/icon。
- Stage 9 IndexedDB v2 没有历史或页面快照 store。

因此当前实现不能从 `restoreUrl` 或 `updatedAt` 逆向重建过去的访问序列。未来 Timeline 应当新增独立的历史领域，而非把旧版本当作额外 live Resource、Node 字段、RuntimeBinding 或物理 children。历史记录不得成为第二个当前 topology authority。

## 3. Possible logical model (illustrative, not frozen)

推荐研究以 Node 为长期归属、ResourceId 为浏览生命周期来源的历史记录模型。一个 Node 可以跨 Tab close/open 甚至 Resource detach/attach 拥有多段历史；是否跨 detach 保留仍待未来决定。历史中的 ResourceId 可以是已终止 Resource 的来源标识，不表示该 Resource 仍合法存在，也不引入 orphan Resource。

```ts
// Conceptual only; not part of the current TypeScript domain.
type RevisionId = string;

interface NavigationRevision {
  revisionId: RevisionId;
  nodeId: NodeId;
  sourceResourceId: ResourceId;
  previousRevisionId: RevisionId | null;
  sequence: number;
  observedAt: number;
  observedUrl: string;
  kind: "committed" | "history-state" | "fragment";
  title?: string;
  iconUrl?: string;
}

interface TimelineRef {
  nodeId: NodeId;
  revisionId: RevisionId;
}
```

此例表示已被历史策略接受的 navigation observation，而非所有 Resource 变更。未来若需要记录 attach 初始目标、手动恢复入口、错误或其他事件，应使用明确的 entry kind，区分用户意图、真实访问、恢复入口与导航错误。`observedUrl` 不必等于 `restoreUrl`；记录历史与 Recovery Promotion 是两个 policy decision。title/icon 只是与该版本关联的可选投影，不应把迟到的当前 Tab metadata 错写给旧版本。

`sequence` 表示稳定的记录顺序，不由 URL、timestamp 或 ULID 排序性质推断。若后续允许分支，`previousRevisionId` 可以描述 ancestry，记录顺序与 ancestry 不再等价。历史条目宜保持不可变，裁剪/清除需走明确的 retention policy。

## 4. Revision addressing and three distinct positions

```text
Node A (stable identity)
R0 -> R1 -> R2 -> R3 -> R4 -> R5
                              ^ HEAD (default)
```

`HEAD~0` / `HEAD~5` 可作为 Git-inspired revision selector 的候选概念。在线性序列中，HEAD 指向 R5 时，`HEAD~5` 指向 R0。未来必须明确 HEAD 的定义、相对引用的基准和不存在/被裁剪版本的错误结果。

应区分：

- Latest revision / tip：最新记录的版本（若分支，需明确是哪个 tip）。
- Selected revision / cursor：用户正在查看的历史位置，可能不是最新版本；HEAD 是否表示它仍开放。
- Actual runtime state：现有 Chrome Tab 的实际页面；不因只读历史选择而改变。

相对引用会随 HEAD 变化，长期引用和跨 Node 链接宜使用 stable RevisionId。概念引用是 `(NodeId, RevisionSelector)`，不是已分配 CLI 语法。现有 NameBinding 允许 `~`、`HEAD~5` 等字符串；不得直接将这些名称重解释成历史后缀。未来优先考虑独立 revision 参数、明确的 typed selector 或有兼容方案的 addressing extension。Root 不是 Node，不拥有普通 Node Timeline。

## 5. Observation pipeline and policy

当前 `src/observation/recovery-service.ts` 根据 RuntimeBinding 确定 Resource、缓冲未绑定 observations、按 Resource 串行应用符合 promotion policy 的 URL；错误及被拒绝候选不会更新 RecoveryState。现有 `<R3>` 还会忽略相同恢复值和过期 observation。

未来可研究：

```text
Chrome top-level navigation observation
  -> provenance / ordering / deduplication
     |-> existing Recovery Promotion -> current restoreUrl
     |-> independent Timeline capture policy -> historical revision
```

不能仅通过拦截 `<R3>` 来重建浏览历史：重复访问同一 URL、被 recovery policy 排除的实际导航以及回退/前进均可能没有对应的 `<R3>` 更新。Timeline 是否保留这些事件须单独决定；默认不应扩大自动采集范围或保存敏感 URL。可从允许的 committed navigation 开始，再评估 SPA history-state、fragment、reload、redirect、error 的粒度。

现有 observation 字段不足以完整恢复 Chrome back/forward entries 或网页会话。未来需验证 document/navigation identity、绑定世代、事件重放、重复事件、乱序、迟到事件和 worker restart；历史记录是插件实际捕获的事实，不声称等于完整浏览器历史。对同一 URL 的真实再次访问不能仅因 URL 相等而被误判为重复事件。

## 6. Viewing, restoring, and branching

分层增加能力，避免把历史查看与实际 runtime mutation 混在一起：

1. Read-only history：列出/查看版本；不导航、不创建 Tab、不修改 `restoreUrl`。
2. Select revision：在 Tree UI 中显示所选历史版本及其 metadata；只读历史投影仍须与 live 状态区别。
3. Restore/revisit：用户明确要求访问历史 URL；通过未来的 Application/Runtime workflow 进行，并遵守真实浏览器能力与安全限制。历史状态选中不等于恢复成功。新观察应按明确规则记录，不能无声覆盖旧历史。
4. Branching/forking：从历史版本继续浏览，可以在同一 Node 的 revision graph 中形成分支；或创建一个新 Node/Resource 并保留来源引用。两种方式是不同用户意图，均未决定实现。

现有 `open` 仍 materialize 当前 Resource 的 RecoveryState，`goto` 仍只激活已存在 Tab。未来新增历史操作不能暗中改变这些已归档命令的含义。历史 URL 恢复不承诺还原 POST body、DOM、JS heap、登录上下文或原生浏览器 back/forward stack。

## 7. Cross-node provenance and tree-level views

当在 Node A 的某一页面打开新 Tab，并由现有 admission policy 创建 Node B 时，未来可选择记录 `B originated from (A, revisionId)`。这样即使 A 随后继续浏览，B 的来源仍指向当时的页面版本；此历史边不是 parent edge，也不修改现有 admission 规则。缺少可靠来源时应标记 unknown，不通过 URL 相似性猜测。

更高级的扩展包括：

- Research trail：重建一次研究过程中哪些页面来自哪个历史版本。
- Per-node bookmarks/checkpoints：固定重要版本，不受 HEAD 继续前进影响。
- Workspace checkpoint：保存各 Node 所选 RevisionId 的集合。仅保存版本集合属于当前 Tree 上的历史资源视图，不是历史 Tree；若要恢复某一时刻的完整 Tree，还需独立记录 topology、NameBinding、Node creation/deletion 及一致性边界。
- Comparison：比较两个历史版本的 URL/title 或未来显式采集的 metadata，而不是声称能比较过去页面内容。
- Branch and replay：保留不同浏览路径及其来源，逐步发展成 revision graph；不要求与 Git 完全相同。

## 8. Lifecycle and persistence considerations

| Operation | Possible future timeline behavior |
| --- | --- |
| Node move/reorder/rename | Timeline follows stable NodeId. |
| close/open | History may survive runtime replacement; distinguish a new visit from rematerialization replay. |
| detach/attach | Decide whether retain Node-owned history across Resource generations or delete with Resource. |
| rm/splice | Default candidate: delete doomed Node's history, preserve surviving children's history. Trash/archive is a separate opt-in feature. |
| browser/worker restart | Durable history survives; session bindings do not become durable history identity. |

Future storage may use an independent revision store indexed by `(nodeId, sequence)` and keyed by RevisionId, with optional references/checkpoints in separate records. No current DB migration is needed. Capture should use targeted transactions, not rewrite entire history on each navigation. Need decide whether recovery update and history append share a commit or whether an independent log can tolerate gaps; do not promise atomicity across Chrome API and IndexedDB.

Retention and privacy become first-class: per-Node/global quotas, age limits, manual clearing, pinning, incognito exclusion, sensitive URL/query/fragment handling and export/delete scope. Metadata-only history is already sensitive browsing data. Content snapshots, screenshots, credentials, form data and session capture are separate proposals, not requirements. Pruning must define behavior of old revision references, pinned checkpoints and provenance edges.

## 9. Extensibility roadmap (not a stage commitment)

| Candidate increment | Value | Principal dependency |
| --- | --- | --- |
| A. Linear navigation history | Review a Node's past URLs | Capture policy, stable revision IDs, retention |
| B. Historical selection / revisit | Use HEAD-relative and stable references | Read model, selector grammar, explicit restore workflow |
| C. Cross-node provenance | Explain where new Tabs came from | Reliable admission-time source revision |
| D. Branching/checkpoints | Explore alternate research paths | Graph and cursor semantics, pruning |
| E. Historical workspace | Inspect/reconstruct a broader working context | Multi-node references; independent topology history if required |

Recommended first experiment, only after the initial release: metadata-only linear history with explicit privacy controls. Delay branching, graph merging, global historical topology and content/session snapshots until concrete requirements emerge.

## 10. Open decisions and initial-version boundary

- What counts as a revision: visit, changed URL, recovery promotion, manual checkpoint, or explicit user mutation?
- Is Timeline ownership Node-scoped, Resource-scoped, or a Node-level view over Resource generations? What happens on detach/delete?
- Is HEAD the latest tip or selected cursor? How are ancestry, repeated visits and pruned entries addressed?
- What does historical selection change, and what requires explicit restoration?
- What is captured, retained, excluded, exported or cleared? How are gaps and stale/duplicate events represented?
- Does the future system need topology history or only browsing-resource history?

For the initial version, **none of these questions needs to be resolved or implemented**. Keep the current single RecoveryState, latest Presentation, existing Node/Resource cardinality, addressing grammar, 19 command tokens, Core placeholders, DB v2 and Stage 10–12 acceptance scope unchanged. No history collection, UI control, revision suffix, background logging or migration is introduced by this idea.
