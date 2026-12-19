# 实际工时上限与例外审批（M2-C3A）

**本批限定范围已完成实现与分层验收，完整 HR 目标继续进行。** 实施基线 `60f51e7`。这批补的是“公司配置上限 → 原业务动作被阻止或提示 → 提出具体例外 → 另一人审批 → 原申请人明确重试”。源码与证据由同一提交归档，提交状态以分支历史为准；本地运行不代表生产上线。

例如，同一员工在工地 B 已有 420 分钟，在工地 A 再提交 60 分钟，公司周上限为 450 分钟：主管只能看到安全累计 420→480、超 30 分钟，不能由此取得工地 B 的明细。审批人批准的是这一份完整操作；批准本身不会提交工时，修改输入、来源或策略后也不能沿用旧批准。

```mermaid
flowchart LR
  A[原保存／提交／批准] --> B{事务内最终累计}
  B -->|允许或仅警告| C[写入工时与固定回执]
  B -->|阻止| D[保留原输入，零部分写入]
  D --> E[明确保存评估与申请理由]
  E --> F[另一位有权限的 HR 审批]
  F -->|批准| G[原申请人明确重试原动作]
  G --> H{重验权限、来源、版本与完整输入}
  H -->|仍有效| I[工时、审计、回执、例外消费一起提交]
  H -->|已变化| J[重新评估]
```

## 与业务实体、代码的对应

| 实体                                | 作用                                                               | 主要代码                                                 |
| ----------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------- |
| 原规范工时 `hr_timesheet`           | 唯一实际累计来源，同公司同员工跨所有工地；正常+OT 或仅 OT          | `src/modules/hr/work-limits/source.ts`、`math.ts`        |
| 策略 `hr_work_limit_policy`         | 草稿、不可变发布版本、显式周起始和保存/提交/批准阶段；最多六条规则 | `src/modules/hr/work-limits/policies.ts`                 |
| 评估 `hr_work_limit_evaluation`     | 冻结规范操作、目标版本、策略及相关日来源向量                       | `src/modules/hr/work-limits/intent.ts`、`evaluations.ts` |
| 例外 `hr_work_limit_exception`      | 有理由的申请、独立审核、一次精确授权；批准与执行分开               | `evaluations.ts`、`plan.ts`                              |
| 日版本 `hr_work_limit_day_revision` | 追踪相关来源是否变过；没有另存一份累计数，旧日不补造历史           | `source.ts`                                              |
| 原业务回执                          | 同账号、公司、动作、键与载荷重放，结果未知时恢复原请求             | `operations/write.ts`、`persistence.ts`                  |

桌面入口 `/zh/hr-work-limits`、`/hr-work-limits`；管理员/HR 管理策略与审核，主管从原工时/单元/考勤操作进入，员工只读本人授权工时的累计。安卓使用原生 Kotlin/Compose 与同一 `/api/hr/work-limits` 服务，策略管理仍由桌面承担。

## 验收记录

- [需求与截图追溯](requirements-scope.md)、[冻结业务契约](../HR-M2C3A-CONTRACT.md)。子条件实现不代表 SHR-008 全部完成。
- [后端专项](backend-results.md)、[后端人工安全复核](backend-security-review.md)。SQLite 与本地真实 D1 的执行分开计数。
- [根任务最终整合验证](root-validation.md)：完整 HR **630/630，0 失败、0 跳过**，显式开启 5000 人日及 64/65 派生容量；最终 TypeScript、candidate4 构建及 19 项真实 HTTP 通过。受影响真实本地 D1 **120/120**，与 SQLite 用例有重叠，不相加作为独立场景总数。
- [首轮 HTTP 记录](root/http-candidate2.json)保留在超大请求后连接重用失败；使用独立连接的[第二轮 22 项断言](root/http-candidate2-second.json)通过。不是浏览器实操证据。
- [SQLite 本地迁移摘要](root/local-migration-summary.json)、[真实 D1 增量迁移](root/d1-migration.json)：新增四表，94 张旧表数据不变，外键检查通过。未部署生产。
- [桌面实际验收](web-results.md)：中英文策略/例外/整单元流程、警告成功、分页、撤权清空、精确累计导航以及最终版本的真实成功响应截断恢复；原始失败与候选版本分别保留。33 张截图不是 33 个测试。
- [Android 0.7.0 验收](android/README.md)：152 个不同 JVM 用例在 Debug/Release 各通过一次，真实 Keystore 4 项通过；模拟器共 28 个业务阶段，包含旧 0.6.0 的两阶段兼容验证。最终修复恢复记录跨实例锁的 APK 执行了 7 个收尾阶段，含真实提交后截断响应、强停重启恢复、中文警告、双语 TCP 失败恢复与英文未配置。阶段对应的 APK 和后端候选版本逐项记录，未将早期成功宣称为最终包全部重跑。

交付 APK：`WorkPassHub-Android-0.7.0-debug.apk`（versionCode 8），在本仓库的上一级输出目录；SHA-256 `2c9120ae7a577875351cc84fddf2d5db6cf73618ac5b92abd382b093dbb7eb33`。它是可安装的测试包，配套本批服务端和顺序迁移 0008；旧包保留。证据与源码对应关系见 [交付核验](delivery-verification.json)。

64 条考勤派生的首轮本地 D1 结果正确，但调用预算过高；优化后每个服务阶段最多 **40 次调用、384 条 SQL**，单条绑定数与大小断言均通过，详见 [容量报告](backend-capacity.md)。官方 D1 限制列出每次 Worker 调用的 Free 50/Paid 1000 数据库调用预算，并明确一个 batch 算一次调用；其内每条 SQL 仍受各自限制。不能用本地运行成功推断生产 CPU/吞吐。[Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/)

## 仍需完成

分段扣减、计划累计预测、约束自动排班与津贴数量仍属后续 M2；工资来源/金额/封账 M3、报销与人员变更 M4、M5–M6 及 M1 扩展均保留。参见 [完整交付计划](../HR-COMPLETION-PLAN.md)。真实人脸攻击评测、现场定位、实体手机、银行正式接入与生产容量各自需要证据，本批业务测试和本地模拟器不能替代。
