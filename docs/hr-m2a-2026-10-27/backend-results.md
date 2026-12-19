# M2-A 后端验收记录

日期：2026-10-27。基线：`b3046c6f756f64c6116ffcb420a6af6454f004c3`。完整命令、逐用例原始标题、计数和最终源文件/日志 SHA-256 见 [backend-results.json](backend-results.json)。本报告限后端；本批接口和限制以 [冻结契约](../HR-M2A-CONTRACT.md) 为准。

## 结果与计数

11 个独立排班后端用例，在隔离 SQLite 和真实本地 workerd/D1 各完成 11 次，最终 22 次均通过；SQLite 增量/重复 push 三个用例均通过。新增小时假用例是两个引擎各单独运行一次，不能把旧 10 项日志说成包含它。D1 增量迁移另有一个独立探针、五组断言，均通过，不计入 Node 用例数。

保留所有尝试：初轮 13 项为 12 通过、1 失败，失败是测试正则大小写未匹配正确的 Permission denied；改断言后两库通过，权限没有放宽。总计35次 Node 用例执行中34通过、1已解决的初轮失败、0跳过。当前没有遗留测试失败。

最终 TypeScript 检查 exit0；Prettier 对16个后端/测试/文档文件通过。初轮 typecheck 发生在新路由生成前，旧错误日志保留。业务测试之后仅3个运行文件做 Prettier 换行格式化，最终 SHA-256 已记录；未因此声称重新跑过全部业务用例。整体验收构建/真实HTTP/Web/Android/纯计算测试由根任务分别提供，不计入本报告。

## 逐项实际覆盖

| 用例      | 实际断言范围                                                                                                                                                          | 结果               |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| M2A-BE-01 | 发布后再复制发布，旧 definitionJson 和既有安排引用、月视图 revision 不变；重复 code 拒绝；员工看不到 draft。                                                          | SQLite / D1 均通过 |
| M2A-BE-02 | 并发重叠创建、同版本并发替换各恰有一个成功；保留 replacesId/完整范围/理由，员工理由为空；空理由拒绝、取消后未安排、相邻日期可并存。                                   | SQLite / D1 均通过 |
| M2A-BE-03 | 外公司 person/shift ID 拒绝，其他员工和未绑定财务不能读本人以外月份；员工不能维护；工头月中范围逐日投影；调用前解绑/停用使旧 ctx 失效。                               | SQLite / D1 均通过 |
| M2A-BE-04 | 计划跨夜和观察跨夜均需工头覆盖两日；范围末日的下一日缺授权时不返回细节；员工可读取本人跨夜净时长。                                                                    | SQLite / D1 均通过 |
| M2A-BE-05 | 无安排和空观察明确 blocker/null；无效规则/倒置观察拒绝；停用人员不能新增安排/快照，但可读既有本人历史。                                                               | SQLite / D1 均通过 |
| M2A-BE-06 | 同键重试同快照 ID，异 payload 冲突；日历变更令旧 fingerprint 失效且旧 JSON 不重算；历史 capability=false；财务工作区无 scheduling 审计；不新增工时。                  | SQLite / D1 均通过 |
| M2A-BE-07 | 真实旧单请假提交并批准后，工头预览只获最小 ID/version/date/分钟区间；无原因或病假类别；expected=0 仍保留 actual=420 并阻止快照。                                      | SQLite / D1 均通过 |
| M2A-BE-08 | 确定性先 prepare 再变更日历、取消安排、停用人员、新批准请假，直接执行正式 source guard 的 atomic 均失败且无快照。四个变体属一个测试，不冒充四个用例或 HTTP 竞态注入。 | SQLite / D1 均通过 |
| M2A-BE-09 | 25 名公司人员分页为 20+5，不丢不重；本人范围 1；pageSize=51 拒绝。本例标题含 shift discovery，但未断言班次跨多页数量，不能据此宣称该子项已动态覆盖。                  | SQLite / D1 均通过 |
| M2A-BE-10 | 真实 Better Auth 签名会话和实际 GET/POST handler：匿名401、本人200且 private/no-store、员工维护403、外公司403。直接 handler 测试，不是 TCP/浏览器验证。               | SQLite / D1 均通过 |
| M2A-BE-11 | 真实已发布单级 HR 流程与小时政策，员工09:00–10:00申请→HR批准→冻结60分钟segment；10:00–17:00观察 expected/net=360 且无迟到；09:00起观察保留60分钟假勤重叠 blocker。    | SQLite / D1 均通过 |

测试 #8 的四种源变更在一个用例内，使用正式 guards 的确定性交错，不是四个独立测试，也不是 TCP 请求竞态。测试 #10 使用真实签名会话与实际 route handler，但没有启动服务器。

## 迁移与原子性

SQLite [初轮原始日志](backend/backend-sqlite-initial.txt) 的前三项覆盖0000..0004增量迁移、旧已批请假与旧身份数据不回填不改写、三张排班表为空、修订唯一性/日期顺序/JSON约束、重复 canonical push 无变化以及旧列重建保留。

[D1迁移探针](backend/backend-d1-migration-probe.json) 在临时目录用0000..0003的既有 schema 建立真实本地D1，插入公司/人员/成员/旧请假四张表的合成记录，原子 batch 执行0004：旧行一致、新三表空、FK无异常、唯一索引及CHECK有效、失败batch会回滚前一步插入。[可复现脚本](backend/d1-migration-probe.ts) 的原执行位置是 work/m2a；归档副本已将两个 helper 导入改为适合当前目录的 `../../../tests/helpers/...`，可从仓库根用 `node --import tsx docs/hr-m2a-2026-10-27/backend/d1-migration-probe.ts` 执行。归档导入路径修正不改变原实际执行日志；JSON 单独记录归档脚本的新 hash。它不访问远端Cloudflare或生产库。根任务的本机主库备份/迁移验证不冒充本报告的隔离实验。

## 权限和数据最小化复核

静态复核了公司条件、实时成员/绑定、schedule.manage、工头日期范围、跨夜两日、输入限量、发布版引用、原子CAS和幂等收据。未发现本批已证实可达的阻断性权限旁路。批准假期只投影id/version/date/区间；无病假类别、原因、政策或额度。非管理者不可见安排替换理由；历史快照不继承创建者canSaveSnapshot；排班审计按schedule.manage过滤，财务审计旁路有负向用例。

保存快照重算fingerprint，并在同一atomic中校验成员、人员状态/版本、班次、安排、公司、日历及批准假期集合。新批准请假不能悄悄落在旧计算之后。源版本变动必须刷新；历史JSON不随新日历重算。操作没有创建工时或工资记录。

## 保留的范围与局限

- M2-A 仅手动区间模拟与 preview 快照，不读取设备事件、不自动批准工时、不计薪；M2-B/C 不在本批。
- local_clock_minutes 是民用时钟分钟，不是 DST/UTC elapsed；缺数据为 null/blocker，没有独立 absence/short 桶或法定工资结论。
- 只有人员级安排；不含团队/工地层级默认、部分范围拆段、自动排班优化或批量安排。替换只能完整原范围并留理由。
- 成员/绑定在读取前后重验；预览另在末尾重验两日派工。人员/月/安排/快照列表的多次查询不在统一读快照中，未证明请求进行中撤销派工时绝不返回此前已读片段。撤权发生在新调用之前的场景已测。
- atomic source guard 测试使用正式 helper 做确定性交错，未把它宣称为真实网络并发。安排创建/替换使用 Promise.allSettled 并发两次，未做大规模压力测试。
- D1 为真实本地 workerd binding，未部署 Cloudflare 远端。原子迁移 probe 从0000..0003 canonical schema建旧D1库再应用0004，不宣称在远端重放整条历史迁移。
- SQLite/D1 是本轮 HR 支持和验收范围；未验 PostgreSQL/MySQL HR schema、生产迁移、设备采集、PAD或生物识别攻击防御。
- 本报告不包含 root 的纯计算、浏览器、Android、生产构建和全套回归结果；这些由相应独立报告提供。

## 日志入口

- [SQLite修正后10项](backend/backend-sqlite.txt)、[D1同10项](backend/backend-d1-initial.txt)。
- [真实小时假SQLite](backend/backend-managed-hour-sqlite.txt)、[真实小时假D1](backend/backend-managed-hour-d1.txt)。
- [初轮失败及迁移三项](backend/backend-sqlite-initial.txt)、[最终格式检查](backend/backend-format-final.txt)。
- [最终tsc空日志](backend/backend-tsc-final.txt) 的exit0记录在JSON；空文件本身不单独证明成功。
