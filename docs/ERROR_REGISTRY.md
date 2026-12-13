# Browser VFS — Dual Error Registry (Stage 10C)

状态：**C06-B 已选：双轨规则与确定的词法/命令/寻址/领域映射已确认；Runtime/Conflict/Persistence 按 10D 执行边界登记，外部检测能力待验。** 本文与 [RESULT_ERROR_SPEC.md](RESULT_ERROR_SPEC.md) 共同定义独立 Error protocol。保留现有源码的五个 code；新增 code/type 为设计分配，尚未实现；无触发路径者保留，不强制新增能力。以下分配来自已接受的双轨方案；没有执行路径的候选不强制首版新增能力。

## 1. Coarse code inventory

| code | VFS 通用语义 | 状态 |
|---|---|---|
| EINVAL | 输入/操作条件非法 | existing |
| ENOENT | 要求存在的对象不存在 | existing |
| EEXIST | 要求不存在的对象已存在 | existing |
| ENOTEMPTY | 要求空容器却存在 children | existing |
| EAMBIGUOUS | 无法唯一确定身份 | existing VFS extension |
| EPERM | 操作被权限或强制策略拒绝 | candidate |
| EACCES | 访问权限不足 | candidate |
| EBUSY | 对象忙，操作暂无法执行 | candidate |
| ESTALE | 规划依据/引用失效 | candidate |
| ETIMEDOUT | 执行/确认超时 | candidate |
| EIO | 外部运行时/持久操作失败 | candidate |
| ENOSPC | 已识别的空间/quota 不足 | candidate |
| ENOTSUP | 当前环境不支持 | candidate |
| ENOSYS | 已识别而未实现 | reserved candidate |
| ECANCELED | 明确取消 | reserved candidate |
| EINTEGRITY | 已有领域状态违反不变量 | candidate VFS extension |
| EINTERNAL | 未分类的实现异常 | candidate VFS extension |

`ENOSYS`/`ECANCELED` 尚无具体 type 分配，不新增取消或未实现命令。所有已分配 type 均应对应固定 code；不引入数值 errno。

## 2. Mapping and detection semantics

| Semantic type | code | 检测语义 / payload 字段 |
|---|---|---|
| lexical.unterminated_quote | EINVAL | 未闭合引用；span |
| lexical.invalid_escape | EINVAL | 未知/非法 escape；span |
| lexical.trailing_escape | EINVAL | 末尾反斜杠无后续字符；span |
| lexical.unescaped_control_character | EINVAL | 双引号中未转义 C0；span, codeUnit |
| command.unknown | ENOENT | 未注册命令；token |
| command.invalid_arity | EINVAL | 参数数量不合法；command, actual, expected |
| command.unknown_option | EINVAL | 未知/不适用 flag；command, option |
| command.duplicate_option | EINVAL | 重复 logical option；command, option |
| command.conflicting_options | EINVAL | 互斥选项；command, options |
| command.missing_option_dependency | EINVAL | 缺少 flag 依赖；command, option, requires |
| command.invalid_help_usage | EINVAL | help 非独立形式；command |
| command.invalid_argument | EINVAL | 参数角色不满足；command, role |
| address.invalid | EINVAL | 普通地址语法非法；expression |
| address.not_found | ENOENT | 唯一目标要求下最终候选为空；expression |
| address.ambiguous | EAMBIGUOUS | 唯一目标要求下最终候选多个；expression, candidates: ParentRef[] |
| address.id_not_found | ENOENT | ID expansion 无匹配；prefix |
| address.id_ambiguous | EAMBIGUOUS | ID expansion 多匹配；prefix, candidates: NodeId[] |
| address.invalid_target_kind | EINVAL | Root/Node 角色不符合；target, expected |
| name.invalid | EINVAL | 违反现有 NameBinding 规则；reason |
| name.binding_missing | ENOENT | 明确要求已有 binding；nodeId |
| tree.node_missing | ENOENT | canonical Node 不存在；nodeId |
| tree.parent_missing | ENOENT | parent 不存在；parent |
| tree.node_exists | EEXIST | 创建 identity 已存在；nodeId |
| tree.cycle | EINVAL | 操作将导致 cycle；nodeId, parent |
| tree.not_empty | ENOTEMPTY | leaf 要求不满足；nodeId |
| tree.invalid_slot | EINVAL | 当前输入 slot 非法；nodeId, parent, anchors |
| resource.missing | ENOENT | 需要已有 Resource；nodeId |
| resource.already_attached | EEXIST | 已有关联 Resource；nodeId, resourceId |
| runtime.not_live | ENOENT | 需要 live runtime；resourceId |
| runtime.tab_missing | ENOENT | 所需实际 Tab 不存在；resourceId, chromeTabId |
| runtime.create_failed | EIO | 创建 Tab 失败；resourceId |
| runtime.close_failed | EIO | 关闭 Tab 失败；resourceId |
| runtime.binding_failed | EIO | 建立 RuntimeBinding 失败；resourceId |
| runtime.activation_failed | EIO | 激活 Tab 失败；resourceId |
| runtime.focus_failed | EIO | 聚焦 window 失败；resourceId |
| runtime.timeout | ETIMEDOUT | 可确认的 timeout；operation |
| runtime.operation_not_permitted | EPERM | 明确操作禁止；operation |
| runtime.permission_denied | EACCES | 明确访问权限拒绝；operation |
| runtime.unsupported | ENOTSUP | 环境不支持；operation |
| config.unknown_key | ENOENT | key 未注册；key |
| config.invalid_value | EINVAL | 值不符合已注册类型；key |
| conflict.target_changed | ESTALE | 原先有效的目标条件失效；target |
| conflict.slot_changed | ESTALE | 原先有效的 slot 失效；nodeId, anchors |
| conflict.runtime_changed | ESTALE | 原先有效的 runtime 条件失效；resourceId |
| conflict.operation_in_progress | EBUSY | 存在不兼容的进行中操作；target |
| persistence.read_failed | EIO | 读取失败；operation |
| persistence.commit_failed | EIO | 持久提交失败；operation |
| persistence.quota_exceeded | ENOSPC | 明确识别 quota/space 不足；operation |
| integrity.invariant_violation | EINTEGRITY | 已有状态违反不变量；invariant |
| internal.unexpected | EINTERNAL | 未分类实现异常；operation |

### 2.1 Typed details and validation

上表分配为首版 Registry 基线。以下字段类型规则补齐其 payload；同名字段按下述类型，除明确标注 optional 外均必需。实际 wire validator 与完整 TypeScript union 在 10E 实现并逐项测试；不因新增类型而暴露额外 CLI 能力。`ENOSYS`/`ECANCELED` 仍保留无 type。运行时/持久化/冲突类的实际可观察检测条件以 WORKFLOW_EXECUTION 为准；外部 API 不具备结构化区分能力时使用已注册的操作失败类型，不猜测权限类别。

| field | type |
|---|---|
| span | `{start:number,end:number}` (integer UTF-16 offsets, 0 <= start <= end <= source.length) |
| codeUnit | integer 0..31 |
| token, expression, prefix, option, requires, key, role, invariant, operation, command | string (command is registered token or Application intent label; unknown uses token; operation is stable implementation operation label) |
| actual | nonnegative integer positional count |
| expected (arity) | readonly number[] (allowed positional counts for selected mode) |
| options | readonly string[] (logical flag identifiers) |
| candidates (address.ambiguous) | readonly ParentRef[] |
| candidates (address.id_ambiguous) | readonly NodeId[] |
| nodeId, resourceId | canonical NodeId / ResourceId |
| parent, target | ParentRef |
| chromeTabId | integer Chrome Tab identity |
| expected (target kind) | `"node"` or `"root"` |
| anchors | `{left: NodeId or null, right: NodeId or null}` |
| reason (name.invalid) | `empty / reserved / contains_slash / contains_nul / starts_with_at` |

`internal.unexpected` carries required `operation` (not arbitrary exception object). For `address.invalid_target_kind`, target role is the rejected canonical reference. For invalid input identity shape at public DTO boundary use `command.invalid_argument` with intent operation label and role; the lexical/CLI use of `command` is a command token, and non-CLI DTO use is an application intent label. Unknown config key is independent of any attempt to parse its value. `command.duplicate_option` reports canonical logical flag; aliases map to same flag. Optional diagnostic message not a type discriminator; source strings / URLs rendered safely. No raw stack in public DTO. Concrete Chrome failure lacking known identity uses the registered operation-specific fields (resource identity known before materialization); no fabricated tab ID. Persistence errors carry operation label. H05–H09 host-launch failures use same Error protocol internally; exact host-only diagnostics not a new VFS command contract.

### 2.2 Deterministic validation order

1. Complete lexical scan: report first encountered violation in source order. EOF with dangling backslash → trailing_escape; incomplete/nonhex Unicode escape → invalid_escape; otherwise unclosed quote → unterminated_quote. Raw C0 in double quote → unescaped_control_character. No partial executable output.
2. Identify command (empty source no invocation; empty command token unknown).
3. Option recognition and help: scan decoded tokens before first `--`; unknown/inapplicable option in source order first; recognized `--help` allowed only exact standalone argv. After terminator `--help` is operand. No workflow/help side effect on rejection.
4. Reject duplicate logical flags (first repeated in source order), then mutex, then missing dependency, then positional cardinality for selected mode; canonical registry order breaks any same-phase tie. No inference from quoting.
5. Validate typed argument roles (including empty ordinary address and creation target syntax); config key registration before value interpretation; NameBinding legality uses `name.invalid` (including empty NAME), not generic command error. Domain name rule order: empty, reserved, slash, NUL, starts_with_at.
6. Resolve address roles in original positional order (touch parent separately); Root/Node role constraints; preserve Q3 final set semantics versus mandatory ID expansion uniqueness. Direct identity existence uses tree missing type; ordinary address singleton misses use address.not_found.
7. Initial domain preconditions (resource association, topology, slot, leaf), then workflow stale-state checks / execution. Initial invalidity is distinct from previously valid state invalidated after planning. Persistence read failure or detected integrity fault prevents safe execution rather than guessing. During execution preserve first decisive error and report effects; no aggregate-error requirement.

This phase ordering is a mechanical completion of the accepted C06-B recommendation. Test ambiguous multi-error cases before implementation acceptance. Error identity cannot depend on arbitrary internal throw order or message text. Exact external failure signals, timeout and confirmation behavior must pass 10D/10E gates; no new operation for a reserved type.

## 3. Contract examples

| 场景 | Result / type |
|---|---|
| resolve 最终 0 或 N 个候选 | success (including empty) |
| 唯一目标不存在/歧义 | address.not_found / address.ambiguous |
| ID prefix 不存在/歧义 | address.id_not_found / address.id_ambiguous，resolve 也拒绝 |
| name/touch 重复名称 | allowed |
| open/close 无 Resource | resource.missing |
| open live / close dormant | success noop |
| attach 已有 Resource | resource.already_attached |
| attach 任意显式字符串，包括空 | allowed; no URL-validation error |
| detach 无 Resource / unname 无 binding | success noop |
| goto 无 Resource / dormant | resource.missing / runtime.not_live |
| rm 非递归遇到 children | tree.not_empty |
| reorder 已满足位置 | success noop |
| 新 move 会产生环 | tree.cycle |
| 已有持久 Tree 存在环 | integrity.invariant_violation |

以上不得改变命令契约。针对同一 coarse code 的精确 type 在检测位置产生，不能用旧错误 message 反推。现有 `resolveMany`/`resolveOne`、`VfsCoreError` 等实现的迁移属于 10E。
