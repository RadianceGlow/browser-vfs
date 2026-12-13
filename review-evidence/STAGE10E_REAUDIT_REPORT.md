# Stage 10E — 第二轮独立审计

日期：2026-12-12。输入 `browser-vfs(1).zip`；HEAD `b1da775cdd6afa2fd15499b593f93045e2cabb94`；上一轮 `d89c1a3`；原设计 `cfdd59c`。本地 Agent 受测版本 `3c65261194c6e9cde4b761fd03341cf1a2915fdd`。

## 1. 结论

AUDIT-01–04 全部关闭：三个原始故障注入用例原样复跑通过，集中配置注册表及新增回归通过。131 个仓库内直接测试与原始 3 个探针，共 134/134 PASS；使用系统 TypeScript 5.8.3 重新编译源码后再次 134/134 PASS。本地 Agent 提交的新 14 步 Windows 验收全部 PASS，且三个哈希匹配。本次额外发现原有 `open` 的非必要观测刷新可以阻塞全局用户队列（AUDIT-05，建议 P1），独立故障注入 0/1。该问题在上一轮代码中已经存在，不属于本轮修复引入的回归。建议原四项关闭，阶段暂保持 IN_PROGRESS，集中修复 AUDIT-05 后复验。Stage 11 设计可继续。

## 2. 基线与证据

| 项目 | 结果 |
|---|---|
| ZIP | CRC PASS；2492 条目，未压缩 84,264,086 bytes |
| Git | stage10e/implementation，原始工作树干净；fsck 无完整性错误，1 dangling tree |
| 相对 d89c1a3 | 5 个新提交；31 文件，+937/-374 |
| 相对 cfdd59c | 95 文件，+7064/-716；git diff --check PASS |
| 受测版本至 HEAD | 仅文档、截图与证据，未改源码或测试 |
| lock SHA-256 | 015194bfc336fea77ad5ae1bcb6f1389e84e8185719ad7b184f663ef962f925f，与报告一致 |
| parser SHA-256 | af7d1b6ff0b1a76ea0e6ded17e50d3889507fe489df6215a8ea54eb38dda8b21，与报告一致 |
| dist aggregate SHA-256 | 036ddc3d19c10b961fb229a07dd9688bb38be00f589d00d4a8fdc3e56f6e57a2，与报告一致（verify.mjs 路径+文件哈希算法） |

## 3. 测试报表

| 项目 | 本地 Agent 记录 | 本轮独立实测 |
|---|---|---|
| Core | 18/18 | 18/18 × 2 |
| Stage 4/5/8/9 | 16/16 | 16/16 × 2 |
| Stage 10 | 97/97 | 97/97 × 2 |
| 上次原样探针 | PASS（迭代记录） | 3/3 × 2 |
| 新探针 AUDIT-05 | 未覆盖 | 0/1 FAIL |
| 锁定 TypeScript 7.0.2 | PASS | BLOCKED，实际执行缺 Linux native package |
| TypeScript 5.8.3 | — | 类型检查、替代源码编译 PASS |
| Peggy | PASS/MV3 | 独立生成字节完全相同；MV3 未复验 |
| Host prototype | PASS | 未复验 |
| Stage 6/7 浏览器 | 13/13 | 未复验 |
| Stage 8/9 浏览器 | 8/8 | 未复验 |
| Stage 10 浏览器 | 24/24 | 未复验 |
| 冷启动 | PASS | 未复验 |
| G7 原生操作 | 6/6 | 未复验 |
| C/W 原生操作 | 6/6 | 未复验 |

两次指上传 dist 与使用系统编译器/原 Peggy/Valibot/静态资源组装的独立 dist；不是 268 个不同用例。两次直接测试均 0 skipped/cancelled/todo。当前 Node 22.16.0、npm 10.9.2、tsc 5.8.3、Chromium 144.0.7559.96。Windows 报告使用 Node 26.7.0、npm 11.19.0、Chrome 158.0.8127.18。锁定编译器确实缺 @typescript/typescript-linux-x64；未重新安装依赖。当前 Chromium 管理策略仍禁止扩展安装及默认 URL 访问，未修改策略、未尝试真实扩展复验。上传报告 14/14 是本地证据，不计为本轮实测。哈希相符证明产物与报告关联，不证明全部外部事件已独立复现。

## 4. 原审计复核

| ID | 实现 | 结果 |
|---|---|---|
| AUDIT-01 | materializer.#settleLateCreate 保留原 Promise，迟到成功/拒绝移除自身未绑定 pending 并通知 admission。原操作 unknown 保持不变，无自动关闭、重试、重新绑定。 | CLOSED；原样测试 pending=[]、candidates=[]、20/99 两个绑定；新增成功/拒绝、同 URL 独立身份测试通过 |
| AUDIT-02 | inspectRuntime 1500 ms 单一预算覆盖 session / tabs.query / binding recheck；超时 unavailable，随后重验 durable owner。 | CLOSED；原样测试 statDone=true、queueDone=true；新增 session 挂起、ownership 冲突、绑定保留通过 |
| AUDIT-03 | client.send 仅在成功且请求带 cwd 时要求 cwd；有效失败保留 error/effects，cwd 不变。 | CLOSED；原样测试 EIO [persistence.read_failed]，effects none；新增真实 loss/错编号/无效 DTO/成功缺 cwd 的刷新无重放测试通过 |
| AUDIT-04 | src/config/registry.ts 统一键、作用域、默认、CLI parse、typed request/response/effect、read、prepare/write、validate。 | CLOSED；三项 registry 测试通过，包含拒绝键值错配、原子父引用修复、固定 canonical target |

## 5. 新发现 AUDIT-05（建议 P1）

定位：`src/runtime/materializer.ts:95–109`，`src/observation/presentation-service.ts:17–30`，`src/application/application.ts:47–48`。D03 规定成功依据实际 Tab 与有效绑定，观测继续独立；D05 要求协调正常用户操作。Materializer 已验证 Tab 与 binding 后，仍 `await Promise.allSettled([recovery.replayForBinding(...), presentation.refreshTab(...)])`。PresentationService 内 `await chrome.tabs.get` 未限时。Application 单一用户队列因此一直等待非必要的展示观测。

独立探针使用实际 Application、Materializer、RecoveryObservationService、PresentationService；注入的只是第二次 Chrome tabs.get 的迟到回复（第一次验证绑定正常）。执行 touch、attach、open；确认 binding 对应真实模拟 Tab 20，再排入 touch survivor。5.2 秒后观察 `opened=false, other=false, confirmedBinding=20, heldPresentation=true, tabGetCalls=2`。释放查询后两个操作均成功。5.2 秒是对现有 5 秒 Runtime 验证上限的审查阈值，不是文档新增固定时限。实际 Chrome 发生率未验证。该路径在 d89c1a3 已存在，测试覆盖遗漏；并非 01–04 修复退化。

修复门禁：非必要的标题/icon 或 recovery replay 不得无限阻塞已确认的 open 或无关用户工作流；迟到观测须保留正确 Resource identity 检查、原观测顺序及独立错误诊断；不得因展示失败撤销已确认 binding、改变成功效果或丢失正常观测。可以采用有界等待或与用户 workflow 解耦的观测调度，具体方案由本地 Agent 选择并验证；增加真实浏览器延迟注入，保留原四项回归。新增探针放在 tests/stage10/reaudit-observation.test.mjs，build 后 node --test tests/stage10/reaudit-observation.test.mjs。

## 6. 文档审查及边界

本轮修改的六个 docs 文件为 APPLICATION_API、IMPLEMENTATION_VALIDATION、INTERACTION_HOST、RESULT_ERROR_SPEC、STAGE10_PLAN、WORKFLOW_EXECUTION。新增 1500 ms 观测预算、迟到创建的精确处理、合法失败的 cwd 表达、配置 registry 描述及审计门禁；状态文字整理；未发现此次差异改变冻结 CLI 词汇、核心领域语义或削弱历史验收。ID display amendment 是上一轮变更，授权仅能依据本地记录，不在本轮重新推定。未完成的创建 Promise 仍会推迟候选分类直至 settle；当前 D03 明确记录这一限制。永久不完成与 worker 中断的恢复需要后续设计，不能以 URL 猜测归属；不重复记为 AUDIT-01 失败。未在此轮扩大 Stage 12 范围。

Stage 10E 当前候选：原四项 CLOSED，新增 AUDIT-05 OPEN。建议修复及重新运行完整 Windows verify:stage10 后更新审查证据。正式归档仍须用户确认。本轮只在独立解压副本内暂时添加测试、替代构建并恢复原 dist；原 ZIP、源码、规范、Git 历史均未修改。实际复跑日志与新增测试单独交付。
