# Browser VFS — Stage 10D Workflow Execution

状态：**D01–D07 已实现**。依据 10A/B、APPLICATION_API、RESULT_ERROR_SPEC、INTERACTION_HOST。既有 Core placeholder 和领域不变量不变，启动必须等待 [IndexedDB v3 身份迁移](PERSISTENCE_MODEL.md#93-nodeid-升级与回退)完成，计划只使用当前编码；本阶段只处理正常执行与即时失败，Stage 12 负责持久 journal、跨重启恢复、自动 retry/compensation 和更强事件修复。

## D01-B — Typed ActionPlan

Interaction parse → Application role validation → canonical resolution + preflight → planner → executor → Result. Planner 从一致 durable snapshot 读取目标与必要前置条件，生成内存 typed ActionPlan：intent discriminator、canonical targets、有关状态依据、顺序 action/atomic group、runtime barrier、输出 identity / data。Plan 不以 CLI token、地址字符串或 raw orderKey 作为 mutation target。只读计划不产生 Chrome side effects。Executor 重验并执行；不得绕开现有生命周期权限。详细映射见 [WORKFLOW_MAPPING.md](WORKFLOW_MAPPING.md)。

## D02-B — Durable atomicity

复合纯 durable 变换复用现有 whole-state facade，在单一权威 writer/queue 内从最新状态执行同步纯变换、验证不变量，并用一个 IndexedDB transaction 提交。事务完成之前不得报告 durable Effect；已知 abort 不产生该组 durable 变更。不能把两次 `mutate` 称为原子组合。不得在 IDB transaction 内等待 Chrome API / 外部事件。当前 facade 的 read/replace 分离依赖 single-writer queue；所有 durable mutation 必须使用该权威路径，包含 targeted observation writes，不开放 UI 直写。无需改变 schema。

| operation | atomic group |
|---|---|
| named touch | `<V1>` + `<A1>` |
| unnamed touch | `<V1>` |
| explicit-position mv | `<V5>` + `<V6>` (if needed); invalid slot leaves original placement intact |
| reorder/name/unname | one domain mutation |
| attach | `<R1>` association + Resource + mandatory recovery |
| detach | `<R2>` + resource-owned cleanup after runtime barrier |
| rm/splice | D04 final durable group |
| config | `admission.parent` validates and writes a canonical target via `<U13>`. `display.idLength` commits a validated integer to settings without address resolution. |

## D03-A — Runtime execution

- `open`: requires Resource; live confirmed → noop, otherwise materialize dormant resource via `<T1>` with exact current restoreUrl, no normalization, validation-by-URL-parser, trim or fallback. Chrome decides whether/how it interprets supplied string; actual error is reported. Preserve durable Resource on rejection. PendingMaterialization must precede create, exact returned TabId associated; no URL/opener heuristic. Successful completion requires real Tab and committed valid binding, not navigation success. Navigation observations continue independently. Window policy and default background create in INTERACTION_HOST.
- Once actual Tab and exact binding are verified, complete `open` immediately. Recovery replay and presentation run independently and report their own errors. They may not revoke the binding or change the response. Replay keeps resource ordering and both pipelines recheck the binding before applying delayed observations.
- If creation times out before any bind starts, return `runtime.timeout` and unknown effects. While the worker is alive, keep the operation pending until the same browser call resolves or rejects. Remove only its own unbound pending record, then reclassify deferred candidates. A leftover Tab follows ordinary unmatched admission with its own identity. The original Resource stays dormant. Never infer ownership by URL, replay the command, close the Tab, or amend the original response. A still-unresolved call cannot establish which candidate it created. The current implementation waits five seconds for the command response.
- Creation succeeded but binding failed: inherit Stage 5 `RUNTIME_BINDING.md` §13.2. Report severe `runtime.binding_failed` with confirmed created Tab effect; original Resource stays dormant if absence of binding is confirmed. Do NOT close the created Tab, retry, or silently rebind it to original Resource. Resolve exact pending correlation and release failed creation for existing unmatched admission; if it enters ordinary admission it creates new Node/Resource. That independent system admission is not a successful effect of `open`. If session binding commit outcome cannot be confirmed, retain exact correlation for safe reconciliation, report unknown effects, and don't classify as external until binding status resolved. If binding already committed, verify live condition; separate presentation/recovery refresh failure from binding failure. No automatic compensation; worker-crash ambiguity belongs to Stage 12.
- `close`: requires Resource; confirmed dormant → noop. `<T2>` remove real Tab, event cleanup `<T4>` and finite recheck establish both actual absence and binding gone; `tabs.remove` response alone insufficient. If already absent, existing reconciliation can clear exact stale binding (not rebind by URL). Query read failure is not proof of absence; leave unconfirmed state as unknown. Recheck bounded; timeout maps `runtime.timeout`; explicit operation rejection maps corresponding runtime type. No durable Resource deletion.
- `goto`: requires existing live Resource and actual Tab. Activate target Tab then focus its current window, verify both API outcomes (revalidate identity/window if moved). Failure after activation reports confirmed activation only (and any unknown focus outcome). No implicit materialization, no VFS mutation, no cwd change. Independent observation remains allowed.
- Prefer structured external failure signals; do not infer permission category by parsing free-text Chrome error. Unknown create/remove/focus rejection uses matching runtime failure code. Timeout only for actual elapsed bound. Detailed Chrome behavior must be validated in target Chromium before marking executable gates PASS.

## D04-B — Lifecycle barriers / commit organization

`<U2>/<U9>`: target Runtime teardown then Resource termination. `<U10>/<U11>/<U12>`: preflight leaf/subtree/target-only doomed set; close every live doomed runtime and verify no bindings; then a single durable group (terminate all doomed resources/recovery/presentation → repair doomed references → Tree action + NameBinding cleanup → validate/commit). Logical barrier order preserved inside the transaction; no committed dangling references or orphan Resource. For splice only target resources end; children survive and occupy original gap per `<V4>`. Failure before final commit preserves Tree/Resource; earlier confirmed browser closures may remain dormant. Final group uses fresh durable state and revalidates membership/associations under D05. No deliberate unmanaged target tabs.

## D05-D — Coordination and stale state

Serialize normal user workflows across C/W in background; per-document queue additionally serializes session commands. Existing system events continue independently when needed for closure/binding confirmation. Do not enqueue `onRemoved` behind a workflow awaiting it; don't hold a writer lock across Chrome calls. Use short coordination critical sections around plan validation / binding changes / durable commit; all participating user, admission, materialization and binding writers obey same coordination contract. Specifically, a destructive workflow reserves its doomed identities/resources and affected topology boundary while runtime awaits; events necessary for teardown still run. Defer conflicting admissions / rebinding or revalidate and reject before committing. No loss of unrelated external event facts; release reservation and process deferred events against current state. Avoid queue lock-order inversion; no waiting for a workflow while holding a store lock. Concrete reservation implementation and deterministic test of no deadlock are 10E tasks.

Resolve ordinary expressions once on a coherent durable snapshot at planning boundary, pin canonical identity. Later same-name additions cannot retarget command. Verify target identity/association, relevant parents, exact anchors, and doomed membership under writer coordination before irreversible steps and final commit. New member in doomed subtree or changed live binding invalidates plan; no silently expanded destructive set. Changes irrelevant to intent do not cause conflict. `--first`/`--last` follow current sequence semantics when evaluated at validated transaction boundary; explicit between anchors must remain adjacent after removing target. Invalid initial slot → EINVAL/tree.invalid_slot; previously valid explicit slot stale → ESTALE/conflict.slot_changed. Invalid initial target or missing resource follows domain rules; later state change invalidating plan → conflict.target_changed / conflict.runtime_changed. Read-model queries remain read-only and bounded best-current; no global cross-system snapshot. No automatic whole-plan retry, especially after any external effect; bounded verification/read retries only. Admission parent chosen per existing automatic policy; no new parent inference.

## D06-A — Immediate failure and transport

Fail-stop: stop remaining planned user actions, report single decisive error and known effects; immediate correlation/verification as D03 is allowed, no generic rollback of successful browser operations. Destructive runtime phase closes one Tab at a time in deterministic physical traversal order; stop on first failure, never enter final durable group unless all doomed runtimes confirmed gone. Previously closed Tabs remain dormant. Commit failure after runtime phase preserves durable state if abort known; uncertain outcomes explicitly marked unknown. ErrorReport distinguishes no effect, all effects confirmed, unknown remainder (see RESULT_ERROR_SPEC). Incidental system changes are separate observations.

A valid correlated failure may precede cwd validation. Surface the original error and any command effects, and retain the last local cwd until validation succeeds. Missing cwd on a successful cwd-bearing request, invalid replies and mismatched correlation follow the transport-loss path.

A transport/Worker response loss does not establish whether command executed. Client request correlation is transient; present outcome unknown and refresh authoritative state, never auto-retry a non-idempotent command. Application Result exists only when received and validated. Stage 12 owns cross-restart exactly-once / durable recovery; Stage 10 has no such guarantee.

## D07-B — Workflow coverage and acceptance

[WORKFLOW_MAPPING.md](WORKFLOW_MAPPING.md) covers all 19 tokens and modes. [STAGE10_PLAN.md](STAGE10_PLAN.md) / `.agent/ACCEPTANCE.md` define mandatory tests (atomic failure, stale target/slot, admission interleaving, lost response, runtime failure/provenance, dual-host). These are specification gates, not PASS claims.
