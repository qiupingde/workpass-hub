# C3E 根任务验证记录

本批在 `6dda84d` 基线上实现个人公假日期与共享日型。这里记录构建、自动化、迁移、真实 HTTP 和独立审查；桌面、安卓的实际操作另有报告，不用自动测试数量代替原生验收。

## 固定候选与完整回归

| 项目            | 结果                                                                | 证据                                                                                                                                               |
| --------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| candidate1 构建 | 通过；80 份本批运行改动，877 份构建输入执行前后相同；424 个输出文件 | [构建日志](root/build-candidate1.txt)、[输入核对](root/build-candidate1-inputs-verified.json)、[产物清单摘要](root/build-candidate1-manifest.json) |
| TypeScript      | `tsc --noEmit` 退出 0，无诊断；正常构建生成新路由                   | [原日志](root/tsc-candidate1.txt)                                                                                                                  |
| 全 HR 回归      | **843/843，0 失败、0 跳过**，约 467.6 秒，六个容量开关全部开启      | [原日志](root/full-hr-candidate1.txt)                                                                                                              |
| 回归输入一致性  | 988 份输入在完整回归执行前后逐文件哈希相等                          | [原输入](root/full-hr-candidate1-inputs-before.json)、[核对结果](root/full-hr-candidate1-inputs-verified.json)                                     |

完整回归命令为 `pnpm exec tsx --test --test-concurrency=2 tests/hr-*.test.ts`。显式启用 `HR_ENTITLEMENT_CAPACITY`、`HR_ROSTER_CAPACITY`、`HR_ROSTER_PLANNING_CAPACITY`、`HR_WORK_LIMIT_CAPACITY`、`HR_WORK_QUANTITIES_RICH_CAPACITY`、`HR_WORK_QUANTITY_CAPACITY`。不同套件分别使用隔离 SQLite 或自己的本地 D1 条件；不能将这 843 项全称为 D1 用例。

候选服务运行于本机 `127.0.0.1:3158`；产物文件清单摘要 SHA256 为 `0d8f497ce39a22834645f1e0107674a4869345bd5ed9746fbe98129f5cc9a3a1`。构建副本独立保存；这不是生产部署。

最终 candidate2 只修正 `messages/zh.json` 两处原为英文的中文提示，877 份完整生产输入与 candidate1 逐项比较，仅此文件不同；JSON 键集合相同且仅两个预期字符串值改变，后端、DTO、迁移和业务代码完全一致。[对应证明](root/candidate2-equivalence.json)保留两次原构建清单及其摘要。用于核对的 candidate1 中文文件由反向替换这两处字串重建，其字节数与原构建前 SHA256 完全吻合，未声称它是当时另外捕获的文件。

candidate2 自己的[构建](root/build-candidate2.txt)、[877 输入前后核对](root/build-candidate2-inputs-verified.json)、[TypeScript](root/tsc-candidate2.txt)及[8 项 Web 重点测试](root/web-focused-candidate2.txt)通过。它在 `127.0.0.1:3168` 运行，产物文件清单摘要为 `a78634089ff7e9e50991bc9104b59bf0828dcf0ee9b99671a524d47b0bb715a2`；实际中文提示复验另见 Web 报告。上述 843 项完整回归属于 candidate1，不改写为 candidate2 执行。

## 独立业务与容量验证

| 范围                         | 实际验证                                                                                    | 边界                                                                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 公假纯解析                   | 9 项，其中一项独立枚举 3,072 个组合                                                         | 3,072 个组合不计成 3,072 个测试；[原日志](root/resolution-first.txt)                                                                           |
| 排班、计划、历史及工时消费者 | 最终 8 项真实本地 D1 通过；SQLite 与原 11 项排班、9 项纯解析合计 28/28                      | [D1 日志](root/root-consumers-d1-second.txt)、[SQLite 日志](root/root-consumers-sqlite-third.txt)；部分来源直接合成，生命周期另由 HE 测试证明  |
| 工时采用补充                 | 4 个独立案例在 SQLite / 本地 D1 各 4/4                                                      | clock-only 空计算关联、跨夜旧来源批准拒绝但可退回、成功批准回执、十人批量最后一项 0→1 真实写边界整组回滚；[报告](root/time-adoption/README.md) |
| 既有批量工时 D1              | 10/10，包括 1,000 人捕获、20 页预览、十人提交及 25 批列表                                   | [日志](root/time-batch-d1-first.txt)；不是 10 项新增个人公假案例                                                                               |
| 真实 5,000 条依赖            | SQLite 与本地 D1 各 2/2，最后一页、5,001 显式拒绝、同数换 ID、状态/版本变化、原子回滚均验证 | [D1 日志](root/impact-capacity-d1-third.txt)、[计数指标](root/impact-capacity-d1-third-metrics.json)                                           |
| 计算器所需日期               | 原 23 项加 2 项新回归全部通过；与 SQLite 容量同轮共 27/27                                   | 日班仅实际日、跨夜必须次日、排他端点 24:00 不产生额外日；[日志](root/impact-capacity-sqlite-third.txt)                                         |

5,000 条场景改进前在本地 D1 准备/分页约 12,023ms、原子守卫约 12,660ms；改进后同场景分别为 190ms、44ms。EXCEPT 四元组集合与总数保留完整来源匹配，参数最多 37 个、单个 JSON 值约 440KB。以上是本机测量，不保证生产网络、CPU 或套餐容量。

服务 HE01–HE14 的双库生命周期、组件互斥和权限回归，以及 12 项旧 M1/C3B/C3D D1 回归详见[后端报告](backend/backend-results.md)。这些与全 HR 套件有重叠，不能简单相加为独立测试总数。

## 数据库升级

`0012_holiday_observances.sql` 仅新增四表及索引，并将既有公司日历中的原公假日期物化为锚点。文件 SHA256：`f2304730a161f660058fea328ebf40e948c935670263ed5ffedd7d4dbbc5ee57`。

- 本机先备份、副本试迁移，再备份并实际应用；113 张旧表的全部既有值/历史 JSON 哈希保持不变，8 个原日期锚点，另外三张新表为空，FK 0、SQLite integrity_check 为 ok。[副本结果](root/migration-probe.json)及[实际应用](root/local-migration.json)保留逐表计数/摘要，不归档数据库或凭证。
- 独立 workerd D1 从 0000–0011 基线开始，113 张旧表及 7 段历史 JSON 不变；故意尾部 CHECK 失败证明全部 DDL、回填和旧数据整批回滚。成功后两公司的重复日历值形成 4 个锚点；15 项约束拒绝、FK 0、退役复活同 ID。[D1 结果](backend/d1-migration-probe-result.json)。D1 不支持 integrity_check 的首次失败另存，最终明确记录不支持，未冒称通过。

## 真实接口验收

[主检查 17 项](root/http/results.json)和[兼容补充 2 项](root/http/legacy-compatibility-results.json)均由已登录本地账户通过 HTTP 执行，使用独立合成公司。验证匿名/跨来源/内容类型、角色写限制、草稿和他人日型隐私、跨公司 ID、不可缓存响应、同量不同收费日预览失效、已采用请假阻止取消、原请求重放与异载荷拒绝。补充验证旧 APK 在未触及个人日版本的日期仍可无指纹提交并重放同一回执。

准备公司的 API 写入与这 19 项接口检查均不计为桌面或 Android 原生操作。已提交请假为合成测试数据，不涉及真实员工或工资。

## 保留的失败与修复

1. 新个人来源守卫一度抢先改变旧排班错误归因；调整守卫顺序后受影响回归通过。
2. 日班公开预览移除未使用次日后，旧详细工时重建仍无条件要求次日；计算器改为按实际跨度要求日期，原跨夜缺来源拒绝仍保留，BE10/BE11 复验通过。
3. 容量测试首轮受到 libsql 映射数组原型的 strictEqual 差异影响，改用序列化 DTO 值比较；第二轮实测发现重复 JSON 扫描耗时，集合比较修复后完整正反例通过。相同 NOT NULL 标记可能返回首个守卫错误，本批按安全拒绝及真实回滚验证，不篡改原子适配器。
4. 早期通过、失败、脚本和当前人工审查分别保留。没有用后来源码的哈希倒填过去执行记录；最终全量回归的实际输入已单独冻结。

原始根证据 65 项见 [root-evidence.json](root-evidence.json)，人工审查的当前 25 文件见 [root-source-review.json](root-source-review.json)。完整需求仍按[总计划](../HR-COMPLETION-PLAN.md)推进；工资来源采用、审批扩展和 M3–M6 未由这批测试替代。
