# M2-B 读取权限与日月异常专项

日期：2026-10-27，基线 `66afe34`。已在跨日期业务指纹/历史入口修复后复跑。**13 个不同案例，SQLite 13/13、本地 D1 13/13，通过 26 次执行，0 失败/跳过。**这是隔离合成数据的真实服务与数据库测试，不是 TCP、浏览器、GPS、真实人脸或生产验收。逐用例行号和源码/日志哈希见 [reads-results.json](reads-results.json)。

| ID  | 实际断言范围                                                                  | 代码用例                                             | SQLite / D1 |
| --- | ----------------------------------------------------------------------------- | ---------------------------------------------------- | ----------- |
| R01 | 原始/有效日期工地均授权后计算总数与offset；隐藏行不令整页403。                | [用例](../../tests/hr-attendance-reads.test.ts#L261) | 通过 / 通过 |
| R02 | 按命中sessionKey取完整跨原始业务日组；无权时整个组不可见，授权后闭合8小时。   | [用例](../../tests/hr-attendance-reads.test.ts#L293) | 通过 / 通过 |
| R03 | 32小时跨3日会话必须有中间日权限；隐藏组不进入total或分页。                    | [用例](../../tests/hr-attendance-reads.test.ts#L314) | 通过 / 通过 |
| R04 | 两人使用同clientSessionId时精确详情不混组，单人列表仍独立。                   | [用例](../../tests/hr-attendance-reads.test.ts#L335) | 通过 / 通过 |
| R05 | 含隐藏更正来源的日期仅outside_scope，不令其他有权日期一起失败。               | [用例](../../tests/hr-attendance-reads.test.ts#L357) | 通过 / 通过 |
| R06 | 未保存任何计算也返回late/early/short和过滤；OT总量不能抵消计划内短工。        | [用例](../../tests/hr-attendance-reads.test.ts#L376) | 通过 / 通过 |
| R07 | 中段实际休息产生缺工；即使OT令净总量等于应工作量，也不冒充计划全部完成。      | [用例](../../tests/hr-attendance-reads.test.ts#L411) | 通过 / 通过 |
| R08 | 过去已计划工作日无证据仅absence_candidate；休息日/已批全天假/未来日期不虚报。 | [用例](../../tests/hr-attendance-reads.test.ts#L428) | 通过 / 通过 |
| R09 | 待核证据、未闭合段、未排班、已确认未工作分别保留未知值/状态。                 | [用例](../../tests/hr-attendance-reads.test.ts#L471) | 通过 / 通过 |
| R10 | correction基底指纹与含规则等的calculation复合指纹分开；GET不保存计算快照。    | [用例](../../tests/hr-attendance-reads.test.ts#L505) | 通过 / 通过 |
| R11 | 撤派工/停用成员后旧ctx拒绝；财务无普通考勤权；外公司精确ID拒绝。              | [用例](../../tests/hr-attendance-reads.test.ts#L527) | 通过 / 通过 |
| R12 | 昨日业务日夜班未到次日下班时间，不提前列缺勤候选。                            | [用例](../../tests/hr-attendance-reads.test.ts#L555) | 通过 / 通过 |
| R13 | 在stream读取之间真实推进revision，daySource以409拒绝，避免旧rows+新revision。 | [用例](../../tests/hr-attendance-reads.test.ts#L578) | 通过 / 通过 |

最新 [SQLite 合并日志](backend/day-fingerprint-sqlite-final-2.txt)与[真实本地 D1 合并日志](backend/day-fingerprint-d1-final.txt)各 36/36 通过，其中主链 23、读取 13。本报告逐标题确认上述 R01–R13 在两份最新日志中均通过，仅计读取子集的 26 次执行，不把合并总数称为新的读取用例。两次合并运行分别耗时 31092.0403 / 144881.6662 ms，不是读取子集的单独耗时。命令为同时执行 `tests/hr-attendance.test.ts tests/hr-attendance-reads.test.ts`；D1 同时启用两套测试的本地 D1 环境。

修复前独立 [SQLite 日志](reads/reads-sqlite.txt)、[D1 日志](reads/reads-d1.txt)及原源码哈希仍保留为历史运行，不据旧日志确认本轮变更。最新源码/测试哈希、逐例行号和合并日志哈希已刷新至 [JSON](reads-results.json)。使用隔离临时数据库，不读取真实业务数据库。

先前两个 fixture 错误（重复班次 code、误用 membership.status）已修，并在同组完整重跑后通过；失败日志保留 ignored work/m2b，不包装成首次全通过。源版本竞态是运行中修改真实stream revision的故障注入；其他异步 UI 隔离和生产并发吞吐不由这些案例推断。

日/月读取现在依据当前排班和有效证据动态计算，不依赖提前保存快照。缺工比较计划净时段与实际净时段，额外加班不抵消缺口。过去已结束的计划日无证据只产生缺勤候选，绝不自动确认旷工/扣款。开放段、待核证据和未排班保留 null。

本地 D1 全月动态计算约 8–9 秒/次，SQLite 约 0.5 秒/次；这是本次测试观察，尚非生产负载指标。实际页面体验和根任务全量/最终构建另行验收。

## 跨日期历史入口修复的专项边界

当日业务指纹现固定原始/有效事件版本和当日状态版本，全局 stream 只作读写一致性 CAS；下一天的普通事件不再使前一天申请失效。days 返回最近保存计算，不再按当前指纹过滤掉历史入口；精确历史结果保留旧值，sourceCurrent 与生成草稿权限分别计算。同日变化、旧格式兼容、同日状态恢复和旧快照不可变由主链新增 6 例验证，见[后端报告](backend-results.md)，不把这 6 例混入 R01–R13。实际浏览器最终回读另见 [Web 实操](web-results.md)。
