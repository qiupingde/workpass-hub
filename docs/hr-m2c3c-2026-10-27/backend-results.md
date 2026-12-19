# C3C 后端验收记录

基线 `7728b4f`。本报告验证真实隔离 SQLite 和本地 workerd D1 的后端服务、增量迁移与既有 C2 接点；不把纯内核、网页、手机、HTTP或生产部署结果混作本服务用例。

| 执行                   | 通过 / 失败 / 跳过            | 范围                                                |
| ---------------------- | ----------------------------- | --------------------------------------------------- |
| 最终主链 SQLite        | 15 / 0 / 0                    | PS01–PS15                                           |
| 最终主链真实 local D1  | 15 / 0 / 0                    | 同一15项，非mock数据库                              |
| 前轮 local D1 组合回归 | 24 / 0 / 0                    | 前12主例+既有C2 12例；不重复计作24项新增覆盖        |
| SQLite增量迁移         | 3 / 0 / 0                     | 链至0010、现有数据/约束保持、canonical push无差异   |
| 根独立 PX01容量        | SQLite 1 / D1 1，均零失败跳过 | 100人×31日、200需求、1000槽位的完整真实服务生命周期 |
| 最终TypeScript         | exit 0                        | `tsc --noEmit`                                      |

逐用例标题、命令、环境、日志和 SHA-256 见 [backend-results.json](backend-results.json)。安全边界见 [人工安全复核](backend-security-review.md)。

candidate3 冻结后的根任务补充证据独立列示：[旧 scheduling/attendance/历史范围真实 D1 回归33/33](root/affected-d1-candidate3.txt)；[PB01 SQLite](root/bridge-sqlite-atomic-final.txt) 与 [PB01 D1](root/bridge-d1-atomic-final.txt) 各1/1，覆盖真实规划排班→保存模拟/实际计算→跨夜工地撤权后旧入口拒读，以及工时派生提交前撤权使整批回滚。前轮24/24记录仍保留原执行时间边界，不将这些数字累加当作不同新增需求覆盖。

实现形成技能/有效期资格、不可变约束配置、固定全匹配名单、建议生成、明确审核、单事务发布真实C2排班和可重开历史。日锁、固定人工安排与未知来源不被自动覆盖。计划净分钟与当前C3A实际累计分列；授权不完整的外围周/月为null，跨工地实际参考为withheld；不计算计划OT或自动写入规范考勤/工资。

核心负例涵盖跨公司与非管理写入、资格撤销、批准假期phantom、人工班/日期锁、101人拒绝而非截断、最后atomic守卫失败整批回滚、同人同日并发发布只成功一个、历史跨夜次日工地失权、显式撤下后的冻结历史、技能及组合休息失败的管理诊断。PS13逐条验证14类拒配文案的中英映射；搜索诊断不表示独立人数或最小无解集合。

PS15额外通过完整真实服务构造10人/11天每日一个480分钟岗位、每人月上限480的有限搜索问题，触发固定公开预算并保存search_exhausted，明确不是infeasible，无partial plan/assignment且不可review。不通过测试后门缩小预算。该例单次服务约24–26秒，不能将其解释为免费套餐CPU已经可部署。

真实 D1 最大服务测量：24 binding calls、单次命令最多176条SQL、一个batch最多145语句、最大31绑定/语句、最大SQL 3231 bytes、单值最大863815 bytes。这些最大值可来自不同操作，不假称同一请求同时达到。完整逐阶段度量在 [容量数据](backend/capacity-d1-metrics.json)。auth/getContext未计入本次服务测量；不得称为真实最大HTTP总调用或生产CPU证明。

保留失败与修正：主链第三轮PS09使用错误的C3A测试字段 `expectedCurrentPolicyId`，严格schema拒绝；修为既有真实契约 `expectedCurrentId`，未放松业务校验。最终首轮tsc揭示测试中通用command返回unknown缺类型声明，补 `WorkLimitMutationResult` 断言后tsc通过，仅类型改动不改变已通过双库的执行逻辑。对应原始失败日志均保留。新增诊断以前的容量用例为全可行路径，诊断仅处理失败分支，未把旧失败日志覆盖成成功。

新增安全复查真实复现旧C2精确source跨夜工地旁路，修后PS11还验证source/day拒绝和本人仍可读。另PS15两次local D1运行在长同步求解后的首个读取遇Miniflare/Undici ECONNRESET，尚未进入写入；服务在纯求解后、任何重新鉴权/数据库写之前只让事件循环运行一轮，保持结果和所有source guards原样，不重试业务写。相同PS15双库及最终主15全链复验通过，原失败日志保留。

边界：只接受明确公司规则；没有最优性保证，预算耗尽与证明无解区分。自然日工作数量/最短休息采用local_clock_minutes，不声称法定合规、DST elapsed休息或自动计薪。无真实外部投递、生产数据库或外部服务调用。主库迁移、最终build、全套回归、HTTP、Web和Android证据由root及端侧报告分别给出。
