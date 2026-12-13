# Browser VFS — Stage 10E 独立审查报表

审查日期：2026-12-12。输入：`browser-vfs.zip`；审查对象 `d89c1a3`，分支 `stage10e/implementation`；设计对照 `cfdd59c`；本地 Agent 记录的受测实现 `7f762d3aa34ca535df2f02d6e22a38d1f1df643d`。

## 1. 审查结论

Stage 10E 主体功能和架构已实现，已上传的 Windows 验收证据具有良好的版本关联和可追踪性。独立执行的原有 119 项直接测试全部通过，在 Linux 使用系统 TypeScript 5.8.3 重建后再执行也全部通过。新增三项即时失败/并发专项测试均复现缺陷。建议将候选状态从 READY_FOR_REVIEW 调整为 IN_PROGRESS，修复后重新执行相关门禁及完整验收；不需要重写核心架构或扩大 Stage 12 范围。未修改被审查的源码、规范或 Git 历史。

## 2. 输入与证据完整性

| 项目 | 结果 |
|---|---|
| ZIP | CRC 检查通过；2402 条目，未压缩 83,954,293 bytes |
| Git | HEAD d89c1a3；工作树干净；main 5d508db；cfdd59c 在历史中；fsck 无完整性错误，1 个 dangling tree |
| 差异 | 相对 cfdd59c，90 files, +6445/-660；git diff --check PASS |
| 受测版本 | 7f762d3 到 HEAD 只有文档及证据变化 |
| Chrome API 资料 | 压缩包及 Git 历史未发现 chrome-extension-api-reference 路径 |
| package-lock SHA256 | 015194bfc336fea77ad5ae1bcb6f1389e84e8185719ad7b184f663ef962f925f，与证据一致 |
| generated parser SHA256 | af7d1b6ff0b1a76ea0e6ded17e50d3889507fe489df6215a8ea54eb38dda8b21，与证据一致 |
| dist aggregate SHA256 | db3b632549a3cce1c4e0669e991341bc37be6a621ad238e3ef0c095aea9abaf7，与证据一致（按 tools/verify.mjs 路径+文件哈希算法） |

## 3. 本地 Agent 报告与独立复验

| 测试 | 上传的 Windows 证据 | 独立 Linux 复验 |
|---|---|---|
| 离线 npm ci | PASS | 安装命令成功，Linux 可选 native compiler 未缓存 |
| 锁定 TypeScript 7.0.2 | PASS | BLOCKED：缺 @typescript/typescript-linux-x64 |
| 系统 TypeScript 5.8.3 | 不适用 | typecheck PASS；独立替代构建 PASS |
| Core 1–3 | 18/18 | 18/18（上传 dist 和替代重建各一次） |
| Stage 4/5/8/9 | 16/16 | 16/16（同上） |
| Stage 10 | 85/85 | 85/85（同上） |
| Peggy 5.1.1 | PASS，MV3 | 生成静态 ESM 与上传文件逐字节相同；实际 MV3 未复验 |
| Host prototype | PASS | BLOCKED，当前浏览器环境 |
| Stage 6/7 浏览器 | 13/13 | 未复验 |
| Stage 8/9 浏览器 | 8/8 | 未复验 |
| Stage 10 浏览器 | 21/21 | 未复验 |
| Cold restart | PASS | 未复验 |
| Human G7 | 6 步通过 | 未复验 |
| C/W native | 6 组通过 | 未复验 |
| 聚合 verify | 14/14 | Windows 工具链专用，未完整复跑 |
| 独立补充故障注入 | 原矩阵未覆盖 | 0/3 PASS，见第5节 |

当前环境 Node 22.16.0/npm 10.9.2/Chromium 144.0.7559.96/TypeScript 5.8.3。Windows 报告 Node 26.7.0、npm 11.19.0、Chrome for Testing 158.0.8127.18、TypeScript 7.0.2。上传报告 `.agent/evidence/stage10e.json` runId `40d8f72d-f504-44fe-9be6-6080614cb385` 记录 14 步 PASS，直接测试无跳过；不计为本轮浏览器实测。root 下原型启动被 Chromium 拒绝；普通用户的隔离 profile 启动尝试未获得可用验收环境（GPU/DBus 等错误，超时）。未修改管理策略或禁用浏览器沙箱。

## 4. 设计符合性矩阵

| 契约 | 审查结果 | 实现与证据 |
|---|---|---|
| Stage 10A | 符合，真实 Chrome 证据来自上传报告 | 19 命令，attach 保留显式任意字符串；domain/invariants、workflow/plan、runtime/materializer |
| B01–03 | 符合 | grammar/cli.peggy、language/lexer；随机 UTF-16 往返、空值、引用、转义 |
| B04–05/B08 | 符合已修订语法 | cli/commands，选项扫描、参数角色、独立帮助；--full 属于新增修订 |
| B06–07 | 主体符合 | CliSession、独立 cwd 与安全渲染；客户端失败处理另见 AUDIT-03 |
| S10.C1 | 部分符合，FAIL 子项 | 严格 Valibot DTO、关联请求、共享 facade；AUDIT-03 丢弃已收到的有效失败 Result |
| S10.C2 | 部分符合，FAIL 子项 | physical read model、状态区分；AUDIT-02；配置注册表分散问题见 AUDIT-04 |
| S10.C3 | 部分符合，FAIL 子项 | 50 项 registry 映射测试通过；AUDIT-03 破坏结构化错误到 CLI 的语义 |
| S10.D1 | 主体符合 | planner/commit 与同一 IDB transaction；真实 IDB 中止证据来自上传报告 |
| S10.D2 | 部分符合，FAIL 子项 | 共享队列、reservation、stale revalidation；AUDIT-01、02 |
| S10.D3 | 部分符合，FAIL 子项 | 精确 URL、正常绑定、关闭/聚焦、binding failure 路径；AUDIT-01 |
| S10.D4 | 已检查路径符合 | teardown 逐个关闭、最终 durable group、失败不删除持久结构；当前直接测试通过 |
| S10.E5 | 生成式设计符合；实际 MV3 本轮未复验 | Peggy 5.1.1、静态生成 ESM、共享 parser |
| S10.E6 | 主体符合；实际浏览器门禁依赖上传报告 | Global Side Panel 与 popup W、launcher、独立文档 session；H-G08 仅恢复分类实证，Chrome 未实际恢复扩展创建的 W |
| S10.E9 | FAIL / 需要重新验收 | 原有测试通过，新专项失败；当前平台复验受阻 |
| Stage 11/12 | 范围控制符合 | 未提前实现 Tree UI、durable journal、自动跨重启恢复 |

## 5. 缺陷清单

### AUDIT-01 — P1，创建超时后迟到结果导致全局 Admission 停滞（已复现）

- 规范：WORKFLOW_EXECUTION D03/D05/D06；ACCEPTANCE S10.D2/D3。
- 代码：src/runtime/materializer.ts:26–38，src/runtime/operations.ts:11–24，src/admission/coordinator.ts:142–154。
- 注入：延迟 chrome.tabs.create 的完成，直到 5 秒超时返回后再允许它实际创建；之后普通外部 Tab 99 创建并 commit。
- 观察：open 返回 runtime.timeout、effects unknown（合理）；迟到结果 Tab 20 已出现，但 pending 无 chromeTabId；候选 20 和 99 未关联，bindings 为空。即使原 Promise 已完成，仍没有消费结果以解除阻塞。
- 要求：在同一 worker 生命周期内跟踪迟到完成/拒绝，保持精确 provenance，安全解除无关 Admission 阻塞。不以 URL 猜测、不自动重试、不关闭残留 Tab。对无法证明的结果按既有未知语义处理；若迟到后 disposition 缺乏规范授权，应提交局部设计问题。补测迟到成功、迟到失败和独立 Tab admission。

### AUDIT-02 — P1，Runtime Read Model 无有限等待并占用全局队列（已复现）

- 规范：APPLICATION_API §4；WORKFLOW_EXECUTION D05 的 bounded best-current；ACCEPTANCE S10.C2/D2。
- 代码：src/application/read.ts:61–86，尤其 72；src/application/application.ts:46–48。
- 注入：保持 chrome.tabs.query Promise 未完成；同时执行 stat a 与另一命令 touch survivor。
- 观察：5.2 秒后两者都未完成，释放模拟查询后才继续。代码无等待上限。5.2 秒是基于现有 runtime helper 5 秒超时选取的审查阈值，正式规范没有固定该数值。
- 要求：为 best-current runtime facts 加入有限等待及 unavailable 归一化，确保无关命令能够继续。不得把读取超时当作 dormant 或关闭事实。可调整只读队列组织，须遵守快照与身份约束。

### AUDIT-03 — P1，收到的结构化失败被误报为 transport loss（已复现）

- 规范：APPLICATION_API §4；RESULT_ERROR_SPEC §4.1；WORKFLOW_EXECUTION D06；ACCEPTANCE S10.C1/C3。
- 代码：src/application/application.ts:53–60、93–95、112–114；src/interaction/client.ts:24–30；src/cli/session.ts 的 TransportLoss 分支。
- 注入：durable.read 抛出异常，通过真实 Application.dispatch 和实际 send 适配器执行 touch a（Chrome transport 使用替身）。
- 观察：收到与请求关联的 `EIO/persistence.read_failed`，Command effects 为 none；由于失败发生在 cwd 验证之前，回复不含 cwd。send 将合法失败视为 TransportLoss，CLI 显示 `Response lost. Outcome unknown.`，并发起 validateCwd。
- 要求：保留已验证、已关联的失败 Result；cwd 未能验证时应保留或明确标记未知，不能伪造 cwd 或传输丢失。补测 command/query failure、invalid DTO、真实丢失/错误 correlation 分支。

### AUDIT-04 — P2，Config Registry 尚未形成统一注册结构（静态审查）

APPLICATION_API §5 要求 static typed registry（key/value type/scope/default/read/write handler/validation）。domain/settings.ts 仅定义两个 key、常量和整数验证；配置约束分别写入 protocol/api、cli/commands、application/read、workflow/plan。现有两个配置键行为可用，建议统一注册来源，减少新增键时的跨文件漂移。尚无专项功能测试证明此点导致错误。

## 6. 规范修订与工程交付

- 相对 cfdd59c，明确产品契约修订为 `display.idLength`（global durable，默认6，1–26）及所有19个命令的 `--full`，并调整默认 ID 显示。没有新增命令 token，仍保存完整 ULID，DB version 仍为2，既有 settings store 承载新键。相关 docs/、ACCEPTANCE 和测试已同步；本轮 119 项直接测试包含其回归。
- 本地 `.agent/DESIGN_ISSUES.md` 记录该修订由用户明确要求；当前独立审查无法核实本地会话授权。因此作为“待用户核对授权的已同步修订”，不自行认定违规，也不自动撤销。六位 ULID 前缀可能重复是修订已明确承认的限制。
- 冻结 CORE_PROTOCOL.md、RESOURCE_SPEC.md、NODE_SPEC.md、ERROR_REGISTRY.md 未被修改；旧直接测试变动主要为新增配置默认值及 Chrome mock 能力。
- GUIDE 要求的分支、checkpoint、进度/门禁矩阵、设计问题、持久证据均已建立。原 IMPLEMENTATION_GUIDE.md 未随此次 ZIP 返回，建议交付时保留原指南作为独立工程输入或根目录文档。
- `.agent/runtime/npm-cache` 和 Windows node_modules 是 ZIP 体积主体；未纳入 Git，Linux 离线安装缺 native compiler。建议将 clean source + Git 与平台相关依赖缓存分开交付。未发现常见私钥、CRX、Cookies/Login Data 路径，不等于完整秘密扫描。
- STAGE10_PLAN.md 顶部已标明下文历史状态；正文仍保留“implementation not started”和“uncommitted”等旧措辞；INTERACTION_HOST、RESULT_ERROR_SPEC 部分验收标题仍为 pending/future。建议在正式归档前清理状态描述，保留历史证据但不混淆当前状态。

## 7. 修复后的验收安排

1. 增加并通过 AUDIT-01–03 专项回归，至少分别证明独立 admission、有限 runtime 读取、真实结构化失败传输。
2. 核对 C04 registry 及 ID 显示修订授权；更新实现和文档记录。
3. 本地 Windows 用锁定工具链重跑 typecheck/build、119 项既有直接测试及新增测试；执行 `npm.cmd run verify:stage10`。保留新受测 commit 和完整门禁证据，不使用当前 PASS 报告替代。
4. 将新测试的断言加入 S10.C1/C2/C3/D2/D3 的门禁追踪；确认 C/W 两端实际失败反馈及普通 Tab admission；再确定 READY_FOR_REVIEW。正式归档仍需用户确认。

## 8. 附件与复现

`STAGE10E_AUDIT_TESTS.mjs` 可放在本地 `tests/stage10/audit-review.test.mjs`，执行 build 后运行 `node --test tests/stage10/audit-review.test.mjs`。在本次审查版本预期三个用例 FAIL。它们是替身故障注入，不表示已观察到真实 Chrome 必然发生相同故障。审查日志 ZIP 含本轮直接测试、替代构建测试、环境阻塞及补充测试日志。原始上传 ZIP 及独立解压源码未修改；未提交任何产品修复。
