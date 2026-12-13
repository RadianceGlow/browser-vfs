# Browser VFS — CLI Session (Stage 10B)

已实现文档级 CLI 会话。归档 B06；命令效果见 `CLI_COMMANDS.md`，语法见 `CLI_GRAMMAR.md`。

## 1. Identity and ownership

数据库编码升级后需重新打开旧文档，新会话从 Root 开始。命令信封必须携带当前 NodeId 编码标识。旧文档的 cwd 和缓存选择不得跨编码沿用。

CLI session 是独立 interaction-session state。每个 session 拥有自己的 cwd，概念模型为：

```ts
interface CliSession {
  cwd: ParentRef;
}
```

`ParentRef` 使用现有 Root 或 NodeId identity（`src/domain/types.ts`）。不得保存用户输入的路径作为 cwd 权威值；不新增 durable schema、全局配置或 RuntimeBinding 字段。

```text
cwd != Tree UI selection != selectedAdmissionParent
```

多个 session 共享 durable VFS tree 和全局配置，各自保存 cwd；不隐式同步或相互覆盖。

## 2. Lifecycle

| Event | cwd behavior |
|---|---|
| Create session | Root |
| Successful `cd TARGET` | resolved Root or NodeId |
| Failed `cd` | preserve valid previous cwd |
| cwd Node rename / unname / reparent / reorder | same identity |
| cwd Node deleted (including subtree deletion or splice of that Node) | reset to Root |
| Ancestor deleted by splice while cwd survives | same identity |
| Resource attach/detach or runtime open/close | same identity |
| `config admission.parent` / `config display.idLength` / UI selection change | unchanged |
| End session | discard cwd |

Session state is not durable configuration; a new session starts at Root, including after the previous session ends or a browser restart. E06 now selects C/W; session lives in actual Interaction document, new document starts Root (INTERACTION_HOST). Specific browser document recreation behavior requires empirical tests.

## 3. Validity and command boundary

cwd 必须是 Root 或仍存在的 Node。若观察到 cwd identity 已失效，应恢复 Root；在普通有效命令使用 cwd 前重新验证，避免持有删除目标的 stale identity。若当前命令删除自己的 cwd，命令结束后恢复 Root；其他 session 在观察到删除或下一次使用时同样修复。不得根据同名节点、旧路径、原 parent 或 admission parent 猜测替代身份。

`pwd` 和提示符显示 `/` 或按 `display.idLength` 截取的 `@前缀`，不含省略号。`pwd --full` 返回完整定位符，提示符仍使用配置位数。`cd` 成功才改写 cwd；失败时不把 cwd 改为目标或候选。先前已失效 cwd 的 Root 修复属于独立 session validity 维护。`ls` / `tree` 未提供 TARGET 时使用 cwd；其他相对表达式和 `touch` parent resolution 按命令契约使用 cwd。

Lexical/option/cardinality failure 和 `COMMAND --help` 不执行普通 command，不能以该调用触发 `cd` 或其它 mutation。独立的 session invalidation 仍可因 Node 删除而发生；帮助本身不读取地址或修改 cwd。

跨解析、规划、提交的并发与 stale-state handling 属于 Stage 10D；本文件不冻结锁策略、快照协议或 Chrome 事务。Session host 的 UI 选择见 INTERACTION_HOST；实际生命周期及输出 layout 在 10E 验证。

每次普通调用使用应用回复中的全局显示位数。设置成功后当前提示符立即刷新，其他文档在下次普通调用时刷新。已经输出的文本保留原样。↑ / ↓ 回调该文档中实际输入的命令，包含原始参数与选项。输入历史随文档销毁。工作目录和计划中的节点身份始终是完整 ID。

## 4. Acceptance

验证多个 session 的 cwd 隔离、初始 Root、成功/失败 cd、rename/reparent 后 identity 保持、当前 cwd 删除后的 Root 修复（含本 session 和其他 session 的删除）、surviving child 保持、与 admission.parent/UI selection 的独立性，以及 session 结束后新 session 回到 Root。详见 `.agent/ACCEPTANCE.md` Stage 10B。
