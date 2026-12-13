# Browser VFS — CLI Vocabulary Allocation (Stage 10 Working Draft)

本文档只管理 **human-facing CLI token**。它与 `CORE_PROTOCOL.md` 的 canonical placeholder protocol 完全解耦。

当前状态：**Stage 10A frozen**。19 个 token 已正式冻结为第一版完整命令范围，见 `CLI_COMMANDS.md` §21。

## 1. Naming Boundary

Core / Workflow canonical identity 只使用：

```text
<V*> <A*> <R*> <T*> <P*>
<O*> <I*> <Q*> <U*>
```

CLI 使用有意义的字符串，但任何字符串只有在 Stage 10 明确分配后才成为正式命令词。

因此：

```text
Core placeholder  != CLI token
Core helper method != CLI token
historical spelling != assigned CLI token
```

CLI token 可以在不改变 Core protocol 的情况下重命名；Core semantic 也不能因为某个 CLI token 的字面含义而扩张。

## 2. Allocation States

| 状态 | 含义 |
|---|---|
| `UNASSIGNED` | 文档历史或讨论中出现过，但目前没有正式分配 |
| `RESERVED` | Stage 10 暂时保留，尚未绑定最终 intent |
| `ASSIGNED` | 已正式绑定到 Stage 10 user intent / query contract |
| `REJECTED` | 明确不采用该 token |

第一版 19 个 token 已正式分配；未采用及未来候选不构成 CLI exposure。

## 3. Existing Vocabulary Pool

### 3.1 Session / location candidates

| Token | 当前状态 | 当前含义 | Core / Workflow 关系 |
|---|---|---|---|
| `pwd` | `ASSIGNED` | 显示 cwd，`pwd --full` 获取完整定位符 | 已归档于 `CLI_COMMANDS.md`；只读 |
| `cd` | `ASSIGNED` | 修改 interaction-session cwd | 已归档于 `CLI_COMMANDS.md`；不对应 Core mutation |

`config admission.parent TARGET` 访问 durable admission-parent selection（`<U13>` 相关）；它与 cwd 是独立状态。`config display.idLength N` 持久设置全局 ID 前缀显示位数，默认 6，范围 1–26。

### 3.2 Read / query candidates

| Token | 当前状态 | 当前含义 | 可能读取的 placeholder |
|---|---|---|---|
| `ls` | `ASSIGNED` | direct physical children | 已归档于 `CLI_COMMANDS.md` |
| `tree` | `ASSIGNED` | physical subtree | 已归档于 `CLI_COMMANDS.md` |
| `stat` | `ASSIGNED` | 聚合 Node / Resource 状态 | 已归档于 `CLI_COMMANDS.md`；读取 `<Q*>` read model |
| `resolve` | `ASSIGNED` | 返回最终地址候选集合 | `CLI_COMMANDS.md` §13 |

### 3.3 Addressing candidates

| Token | 当前状态 | 历史含义 | 可能涉及的 placeholder |
|---|---|---|---|
| `name` | `ASSIGNED` | 建立或替换 NameBinding | 已归档于 `CLI_COMMANDS.md` |
| `rename` | `REJECTED` | 第一版由 `name` 覆盖 | 不设独立 alias |
| `unname` | `ASSIGNED` | 删除 NameBinding | 已归档于 `CLI_COMMANDS.md` |

### 3.4 Tree / lifecycle candidates

| Token | 当前状态 | 历史含义 | 可能涉及的 placeholder |
|---|---|---|---|
| `touch` | `ASSIGNED` | 创建 named / unnamed Node | `CLI_COMMANDS.md` §14 |
| `mv` | `ASSIGNED` | 指定 parent，默认 append-last；`--reorder` 启用显式位置 | `CLI_COMMANDS.md` §16 |
| `reorder` | `ASSIGNED` | 同 parent 精确 slot 或首尾位置 | `CLI_COMMANDS.md` §15 |
| `rm` | `ASSIGNED` | 完整终止 leaf Node；支持 recursive form | 已归档于 `CLI_COMMANDS.md`；不等于 `<V2>/<V3>` |
| `rm -r` | `ASSIGNED` | `rm` 的 recursive spelling | `-r` / `--recursive` 已归档于 `CLI_COMMANDS.md` |
| `splice` | `ASSIGNED` | target lifecycle teardown + direct-child promotion | 已归档于 `CLI_COMMANDS.md`；不等于 `<V4>` |

`-r` 与 `--recursive` 已作为 `rm` 的 recursive form 正式归档；它们是 `rm` 的 flag spelling，不是独立 Core/Workflow 名称。

### 3.5 Resource / runtime candidates

| Token | 当前状态 | 历史含义 | 可能涉及的 placeholder |
|---|---|---|---|
| `open` | `ASSIGNED` | 确保已有 Resource 处于 live 状态 | 已归档于 `CLI_COMMANDS.md`；不包含 live navigation |
| `close` | `ASSIGNED` | 确保已有 Resource 处于 dormant 状态 | 已归档于 `CLI_COMMANDS.md` |
| `attach` | `ASSIGNED` | 创建 dormant Resource | `CLI_COMMANDS.md` §17 |
| `detach` | `ASSIGNED` | 销毁 Resource，保留 Node | `CLI_COMMANDS.md` §18 |
| `goto` | `ASSIGNED` | 激活既有 live Tab 与窗口，不修改 VFS | `CLI_COMMANDS.md` §19 |
| `adopt` | `UNASSIGNED` | 历史讨论中的 unmanaged Tab 纳入 VFS | `<U8>/<I3>` 相关，但 user exposure 未定 |
| `release` | `UNASSIGNED` | 历史讨论中的放弃 runtime ownership | 当前正常语义不允许 intentionally unmanaged Tab；未分配 |

### 3.6 Global configuration

| Token | 当前状态 | 当前含义 | Contract |
|---|---|---|---|
| `config` | `ASSIGNED` | 列出、查询、设置注册的全局配置 | `CLI_COMMANDS.md` §20 |

## 4. Additional Vocabulary Mentioned During Planning

以下词曾在 Stage 10 规划讨论中出现。现在其中 `pwd` / `ls` / `tree` 已正式分配并归档于 `CLI_COMMANDS.md`：

```text
ASSIGNED:
  pwd
  ls
  tree

UNASSIGNED future candidates:
  move
  place
  order
  before
  after
  first
  last
```

`UNASSIGNED` 项只作为 future candidate pool 记录，不代表推荐。

## 5. Allocation Rules for Stage 10

正式分配一个 CLI token 前必须满足：

1. 先定义 user intent / query contract，再命名；
2. token 不得反向改变 `<...>` placeholder 的 semantic；
3. 一个 token 可以调用一个 workflow，workflow 可以规划多个 Core mutations；
4. internal-only `<T3>/<T4>/<I*>` 不因为存在易懂英文词就自动获得 CLI exposure；
5. CLI grammar、flag、alias 与 Core protocol versioning 独立；
6. UI label 也不必与 CLI token 相同。

## 6. Current Allocation Summary

```text
ASSIGNED (19 command tokens):
  pwd cd ls tree stat resolve
  name unname touch
  rm splice mv reorder
  attach detach open close goto
  config

RESERVED:
  none

REJECTED (not used as first-version command or alias):
  new rename admit-parent
  resource create / resource delete (alternative command forms)

UNASSIGNED:
  adopt release
  move place order before after first last
  other future candidates
```

`rm -r` / `--recursive`, `--reorder`, `--first` / `--last` 是已分配的 command-specific flag spelling，不计为独立命令。已分配 token 的详细 contract 以 `CLI_COMMANDS.md` 为准。未分配词汇不属于第一版 CLI；所有 Core canonical identifiers 保持不变。

`--help`、`--full` 是公共选项。`--` 结束选项解析。它们均不计入命令数量，见 [CLI_GRAMMAR](CLI_GRAMMAR.md)。
