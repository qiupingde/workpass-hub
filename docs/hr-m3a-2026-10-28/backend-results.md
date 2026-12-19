# M3A 后端结果（candidate3）

此页执行结果保持 C3 归属。提交前六文件空白与一处支付 map 返回类型整理已由根任务独立验证；当前源码哈希另带 normalizationProofs，原执行源不被覆盖。最终构建的全部业务模块与 C3 逐字节一致，见[对应证明](root/formatting/candidate5-byte-comparison.json)。

C3 后端主链真实本地 workerd D1 **20/20**、扣款归因定向 SQLite **1/1**、原银行/财务链 SQLite **30/30** 与真实 D1 **30/30**通过，均0失败、0跳过。C2 的主链 SQLite20/20与受影响D180/80保留各自时间边界。代码已冻结；全量HR、实际HTTP及双端验收由root分别汇总。C1全HR因已发现问题而主动停止，保留partial，不声明通过。

| 验证                              | 结果                                                  | 证据                                                                                                   |
| --------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| C2 主链 SQLite                    | 20/20                                                 | [原日志](backend/service-sqlite-candidate2-final.txt)                                                  |
| C3 主链 D1                        | 20/20                                                 | [原日志](backend/service-d1-candidate3-final.txt)                                                      |
| PA20 次日无实际片段的完整来源保护 | 两库各1/1，已包含上述20                               | [SQLite](backend/service-sqlite-candidate2-pa20.txt)、[D1](backend/service-d1-candidate2-pa20.txt)     |
| 受影响旧功能 D1                   | 80/80，0失败、0跳过                                   | [最终日志](backend/affected-d1-candidate2-final.txt)                                                   |
| 人工安全复审                      | 37个owned生产/迁移文件 + 4个测试源；无未修HIGH/MEDIUM | [逐文件表](backend/backend-security-final.md)、[源码hash](backend/backend-security-final-sources.json) |

主链覆盖真实来源/政策/计量→工资草稿→独立审批→发布→本人已阅；付款/抵扣及冲回、未付作废重开、撤回发布/最小原回执、跨公司/撤权、快照异常拒绝、完整集合竞争、跨月rich分配、同组件聚合舍入、managed无薪与缺勤去重。完整20项标题见[结果JSON](backend/backend-results.json)。

本批发现并修正了结束日期未知被当持续就业、津贴显示名或等价分数费率改变舍入、跨月无收费日本月被误拒、批准快照回退live金额、旧财务原回执恢复顺序、rich跨月来源边界等问题。没有用新增测试标题代替实际证据。独立产品探针由product另档；主服务对应回归PA07/09/10/14/15/18–20。

C1完成后额外真实复现：9/30计划22:00→10/1 06:00，但实际9/30 23:00结束。9月工资采用60分钟后，10/1新假仍能批准并令旧来源过期。原[复现输出](backend/adoption-next-day-probe-first.txt)和[执行脚本字节](backend/adoption-next-day-probe.ts.txt)保留。C2冻结计算真实依赖日期wholeSourceDates，分别验证请假/工时拒绝、旧预发行claim兼容、作废后释放、普通日班不多锁一天；没有把次日依赖伪造成实际工作分钟。

D1 union实测：preview **14 calls / 4 batch / 37 statements**；approve **21 calls / 6 batch / 100 statements**，最大32绑定/3231 SQL字节/21449绑定值字节。见[原始指标](backend/union-d1-candidate2-metrics.json)。这些是业务服务调用，不含HTTP认证/context，不是生产CPU或套餐额度保证。1000来源/250金额组件容量由product独立报告；0013迁移、数学内核/政策、假额快照与旧入口门禁由root独立报告。

开发失败全部明确分层：首次政策revision测试漏原ID、第五次重复声明导致编译失败、第七次C3B无适用政策fixture被拒；原失败日志与随后通过日志已归档。旧执行源不被当前格式/hash覆盖，当前主测试与fixture以`.ts.txt`原字节归档。统一证据manifest由refresh-backend-hashes.py校验。

本报告不含私有fixture、Cookie、真实密码/令牌/银行账号；银行测试执行源码只含明确的合成QA数据；没有修改旧批证据。现有保守整月冻结、legacy历史兼容与明确公司规则仍保留，不宣称工资法定合规。

C3修复了真实Web发现的说明归因：同日无薪不再借人工缺勤理由，同一金额组件跨日的不同说明按日期稳定列明，相同说明保持原文，不拆分金额或改变舍入。[PA10 SQLite](backend/attribution-sqlite-candidate3-second.txt)与主D1包含实际保存、独立批准、发布、本人分页明细，无私有医疗理由。首次测试错用detail.lines的[失败](backend/attribution-sqlite-candidate3-first.txt)保留，修为正式view=lines。

C2全HR939项中933通过、6个fixture失败，原日志由root保存；此处保留[银行/财务5失败摘录](backend/bank-fixture-candidate2-failure-excerpt.txt)。测试改用同人不同合法月份，所有231个金融断言调用token与HEAD相同，[证明](backend/bank-fixture-assertion-proof.json)不冒称231个测试。新增真正workerd开关后[SQLite30](backend/bank-operations-sqlite-candidate3.txt)/[D130](backend/bank-operations-d1-candidate3-first.txt)均过；默认仍SQLite，D1在应用导入前初始化并核隔离URL/provider，finally关闭及安全清理。
