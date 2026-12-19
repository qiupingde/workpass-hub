# C3D 后端实现与验证

本批接通真实权益资金流程：明确配置的分钟/半日批次、PH来源组件防重、自动授额、M1预占/扣用/释放、到期与年度结转、已批准整单撤销，以及旧分钟余额永久关账转入。未修改规范工时、C3A实际上限或C3B计量结果。PH个人替代日（Observance）与工资采用仍是独立后续范围。

## 验证与代码边界

| 验证                                  | 实际结果                                               | 证据                                                                                                                             |
| ------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| 主服务 ED01–ED19，SQLite              | 19通过、0失败、0跳过                                   | [原始日志](service-sqlite-sixth.txt)                                                                                             |
| 主服务 ED01–ED20，真实本地 D1         | 20通过、0失败、0跳过；包含最后ED20入口修复             | [最终日志](service-d1-projection-final.txt)                                                                                      |
| M1撤销入口 ED20，SQLite/D1定向        | 各1通过、0失败                                         | [SQLite](projection-sqlite-first.txt)、[D1](projection-d1-first.txt)                                                             |
| C4真实HTTP入口/隐私GET                | 5通过、0失败；无业务写入                               | [日志](http-revocation-projection-candidate4-approved.txt)、[逐项+响应hash](http-revocation-projection-candidate4-approved.json) |
| 原M1与假勤互斥，真实D1首轮            | 38项中37通过，1项错误文案归因回归                      | [保留首轮](affected-leave-d1-first.txt)                                                                                          |
| 修复后原managed leave完整D1           | 20通过、0失败                                          | [修后日志](affected-managed-leave-d1-final.txt)                                                                                  |
| 原就业并发错误及旧关账，SQLite/D1定向 | 各2通过；未放宽原错误断言                              | [SQLite](legacy-marker-sqlite.txt)、[D1](legacy-marker-d1.txt)                                                                   |
| 追加直接闭账原子守卫、次年零新行      | D1 1通过                                               | [证据](legacy-closed-atomic-d1.txt)                                                                                              |
| root独立资金/兼容不变量               | SQLite/D1各6通过                                       | [SQLite](invariants-second.txt)、[D1](invariants-d1-first.txt)                                                                   |
| 独立work维护容量 EDCAP02              | SQLite/D1各1通过；不增加冻结主suite或全HR计数          | [SQLite最终](maintenance-capacity-sqlite-second.txt)、[D1最终](maintenance-capacity-d1-second.txt)                               |
| root最大2,399期间服务容量             | SQLite/D1各1通过；不是2,399个测试                      | [SQLite](automatic-capacity-sqlite-second.txt)、[D1](automatic-capacity-d1-second.txt)                                           |
| root增量0011迁移与故障回滚            | SQLite/D1各1通过，107张旧表原列/JSON保留、19个约束断言 | [SQLite详情](migration-sqlite-third.json)、[D1详情](migration-d1-first.json)                                                     |

不把复跑重复累加为不同测试。SQLite主19项日志先于最后一条闭账直接atomic断言和marker兼容修复；旧D1主19已包含该断言；补投影后的主20项另存新日志，20/20通过。本轮执行期间root离线重新链接drizzle-kit补丁依赖（已加载的业务模块不变），该时点不隐去；后续root最终全HR仍独立复验。最终SQLite全HR、构建、真实HTTP与两端UI由root独立报告，不以本报告服务测试代替。补投影后的typecheck exit0且无输出：[日志](backend-tsc-projection.txt)；最终构建/source capture以root记录为准。

所有命令、逐标题结果、源码与日志SHA256见 [backend-results.json](backend-results.json)。仅本地合成测试和真实local workerd-D1；没有生产数据库或外发消息验收。主库最初测试隔离事故及root精确清理见下文，不能笼统声称整个开发过程从未触碰主库。

## 逐用例覆盖

| ID   | 实际验证的规则                                                                                                                                                                              |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ED01 | 真实M1预览→提交冻结lot分配→最终扣用；新资金没有伪造旧balance；同键返回原回执。                                                                                                              |
| ED02 | 半日1 tick与240覆盖分钟独立；陈旧fingerprint不重扣；撤回释放。                                                                                                                              |
| ED03 | 同PH组件并发授额只有一次；跨公司与非管理角色拒绝。                                                                                                                                          |
| ED04 | 已批准整单撤销禁止自审；退款一次；原批准人/时间/理由不改。                                                                                                                                  |
| ED05 | 真实发布新政策revision后，同account/year仍使用首版冻结cap；只结算一次，迟办子lot立即过期。                                                                                                  |
| ED06 | 自动年度额度原子入账并预占，同期间不重复授额。                                                                                                                                              |
| ED07 | 旧used余额关账、全部旧年度与永久key封闭；未来年调整/直接atomic写入均拒；已用退额导入目标而旧可用保持0。                                                                                     |
| ED08 | 0额度期间写真实事件、不造0lot；后续新费率不能重发该期。                                                                                                                                     |
| ED09 | 预占后到期仍可最终扣用；拒绝与已批撤销都按原到期退入expired；成功提交原key仍可恢复。                                                                                                        |
| ED10 | 300个已结清历史lot不使账户永久触发容量错误；真实分页与新授额/申请可用。                                                                                                                     |
| ED11 | 已过期但尚未维护的lot不能冲销；停用人员的manual年度仍可结算。                                                                                                                               |
| ED12 | 真实补卡→跨夜计算→完整linked time批准后，选定实际PH日期验证raw PH分钟；换政策不能重复同组件，人工改linked time后原rich来源不再合格。                                                        |
| ED13 | 300个live lot完整SQL余额；FEFO前缀足够240时可提交，不足且还有更多来源时明确capacity；240笔预占/释放真实D1计量。                                                                             |
| ED14 | 在实际batch提交前插入工资批准，撤销/退款/回执全部回滚；有工资blocker仍能合法拒绝申请。                                                                                                      |
| ED15 | 账号改绑和管理角色撤销后，旧个人详情/leaveReceipt/grant receipt及重放不可读。                                                                                                               |
| ED16 | 年结预读后新增已确认雇佣，完整source-set原子守卫阻止提前年结，遗漏期间仍可入账。                                                                                                            |
| ED17 | 多lot同cycle各次预占/释放/扣用/退款仅推进一次版本；退款后保持已settled，不重开年度cap。                                                                                                     |
| ED18 | 停用员工的历史earned due仍计算并阻止提前结算；停用状态不能执行新自动授额。                                                                                                                  |
| ED19 | 217期集合授额最后分块出现真实唯一键冲突，前面所有lot/grant event/account version全部回滚。                                                                                                  |
| ED20 | funded和legacy原请假精确/分页均投影撤销入口；pending只返回id/status/canOpen，禁止重复申请；工资锁仍能申请/拒绝；拒绝或撤回后可再申请；主管原审批权不扩成撤销详情权；跨公司/账号重绑不泄漏。 |

ED10/ED13历史或大名册为明确SQL合成种子；ED14/ED16/ED19为测试端在真实atomic边界注入并发状态，不存在生产调试后门。它们不冒称数百次人工UI创建。

## 容量与原子性

授权、account CAS、周期版本、批次守恒、冻结allocation、不可变差额事件、来源唯一键、回执与审计在同一 `atomic()` 内。自动授额的集合SQL每块最多200行且绑定JSON最多256 KiB，所有块仍属一个业务提交，没有分次成功。

旧逐笔自动路径在真实D1约40秒后连接重置，不能按SQLite成功认定通过：[原始失败](automatic-capacity-d1-first.txt)、[失败指标](automatic-capacity-d1-first-metrics.json)。集合化后，同一2,399期真实路径产生2,399 lot及4,798 event，重放零额外写。该本机样例apply约886ms、9次binding调用（2次batch）、54条SQL，最大batch45条、每句最多12个绑定、最大绑定值90,201字节：[最终指标](automatic-capacity-d1-second-metrics.json)。这些是本地样例观测，不是生产延迟/CPU承诺。

[主服务D1指标](service-d1-final-metrics.json)还公开240笔分配：提交19次调用、4次batch、1,003条SQL；释放8次调用、2次batch、740条SQL。不能把“调用数”写成“SQL数”。未计HTTP鉴权开销，未证明所有生产套餐/并发流量可部署。

另一个独立[原probe](maintenance-capacity-probe.ts.txt)固定公司日期2027-01-15，1笔真实授额后用明确SQL合成其余249个合法父lot及grant事件。实际维护250个年末批次：750合计×3333bp向下取整249，再按年度cap取200（逐lot取整会错误变0）；父lot过期550，生成67个子lot合计200，原固定到期2026-06-30已过，因此子lot200立即过期。每个lot的事件差额均与计数一致，周期只推进一次且settled，同key重放完整lot/event/account/cycle快照不变。真实D1 apply16次调用/4次batch/786条SQL，最大写batch764条、每句最多18绑定、最大值40,804字节、本机约3.336秒；preview13调用、replay4调用：[指标](maintenance-capacity-d1-first-metrics.json)。首轮业务双库通过后，完整tsc发现work脚本报告路径可空的静态窄化遗漏；只在work脚本加显式路径检查，第二轮原业务双库再次通过，tsc exit0。第一轮[原字节](maintenance-capacity-probe.ts.txt)与成功结果保留；第二轮[原字节](maintenance-capacity-probe-second.ts.txt)、[D1结果](maintenance-capacity-d1-second.json)另档，其本机apply约2.919秒。没有修改运行服务或冻结tests。这个work目录单独1个probe，不向主20或root全HR追加假计数，也不证明生产性能。

250是单次相关lot预算，不是账户终生lot上限。全eligible余额用SQL聚合；FEFO有界前缀不足但仍有更多lot时返回capacity，不伪报insufficient。年结必须读取该年度完整集合，超出预算明确阻断，不能分批重置cap；普通到期超限也会明确阻断。退款按原allocation精确读取，历史已用/过期lot不会截断掉。

## 失败、修复及证据保留

1. **测试隔离事故。** 初始服务测试静态导入提前缓存开发DB配置，7项均失败，但已经产生7个合成公司、28个合成用户及14个人员。保留[首轮日志](service-sqlite-first.txt)。改为隔离fixture之后动态加载业务模块，并在共享fixture首次DB访问前校验精确临时URL/provider；root的[故意错序负例](isolation-guard-probe.txt)证明失败时不创建trap DB。root于2026-10-27 17:46:18 UTC按备份后的精确合成ID清理，记录外部引用0、FK0/integrity ok，且核对非目标数据原列；私有ID清单/备份不复制到公共报告，结果文件hash收在JSON中。
2. **迁移FK。** 最初重建有旧managed/ledger引用的balance在commit被FK拒绝，[失败日志](migration-sqlite-second.txt)保留。改为3条ALTER追加列，managed单独copy/rebuild；不关闭外键、不吞错误。最终迁移双库证据如上。
3. **D1超时。** 自动期间逐笔SQL在真实D1失败，已改为有界集合写并保留失败及修后metrics，不用重新发同一超大逐笔batch掩盖问题。
4. **旧M1错误归因。** 新closure guard与旧employment guard共用 `hrCompany.name` 失败标记，导致就业变更错误被错归类为已关账。只将closure标记改为独立的非空 `timezone` 列；成功路径该列保持原值，条件/业务数据均未改。原 `/Employment changed/` 断言保留且双库通过，直接closure失败同样已验证。

5. **真实手机入口覆盖遗漏。** Android C3在已批准请假详情发现缺少 `canRequestRevocation/revocation`，原生界面按服务端能力隐藏入口，因而无法发起撤销。此前直接调用撤销命令及root HTTP12项虽通过，却没有断言M1读模型入口，这是验收覆盖缺口。修复共享列表/精确读取投影，保留命令最终鉴权与非自审守卫；新增ED20双库，并在含修复candidate做真实HTTP GET读回，C4/3138真实GET5/5确认原Android approved单入口true、精确/分页一致、跨公司0、匿名401/finance403、已撤销历史link且false：[原始脚本](http-revocation-projection.mjs.txt)。不把此前HTTP结果补写成已覆盖。pending瞬时摘要由Android后续原生申请后的真实GET仪器断言，不将本轮只读5项冒称完成该UI链。

## 残余边界

- 管理授额数量、来源组件和适用说明是公司明确配置/确认；系统不把PH工作分钟自动变成法定权益，也不提供法律认证。
- PH个人替代日期与共享日型resolver未接入；不能将普通补休资金称为个人替代公假。
- 资金历史lot的 `sourceCurrent:null` 明确表示本次列表未重验；精确原始记录仍独立授权，授额确认才完整重验来源。
- 工资采用/精细源封账仍后续；本批撤销以相关已批准工资月份作保守冻结，不自动修改工资。
- 对历史遗留事实补录导致automatic due缺失、或全年相关lot超预算，服务明确阻断操作，不能自动重开已结周期或猜测补发。
- [人工安全审查](backend-security-review.md)覆盖本批服务端文件；不把通过测试等同于不存在所有攻击或生产并发问题。

# Web 授额未知结果恢复：C4失败保留、C5完整组合通过

此项是额外真实UI/传输/只读数据库证明，**不增加 ED01–ED20 或全HR的 Node 测试计数**。代理只匹配合成Web公司、指定人员/day政策和唯一manual reference；收到真实成功响应后才截断一次，不改请求内容、认证头、CSRF或服务器403。

- C4：授额成功体被截断；同原键成功receipt体被截断；真实会员撤权后的receipt403原样返回。Web随后丢失未知信封，恢复会员后不能原样恢复。该客户端缺陷保留为失败，不宣称双POST重放。[C4证据清单](web-entitlement-recovery-c4-results.json)记录单lot/source claim/event/receipt/audit各1，成功POST重放0。
- C5：独立reference与3118→3148代理重跑同一组合。真实撤权403清可见私密数据后，撤权中整页reload、恢复身份、再次reload仍保留原未知信封；直接Retry unchanged成功。两次POST的requestKey/body/result三哈希完全一致，只有一个lot/source claim/grant event/receipt/audit，1day=2ticks未重复授额。[C5证据清单](web-entitlement-recovery-c5-results.json)、[只读核对](web-entitlement-recovery-proof-c5-final.json)、[安全传输日志](web-entitlement-recovery-proxy-c5.ndjson)。页面实操47–51截图由Web报告归档，核对脚本不冒充独立UI检查。

两个QA代理都已在核对PID、监听端口和脚本命令行后停止，未停止应用服务。实际执行的代理和验证脚本按`.cjs.txt`/`.py.txt`原字节归档；日志不含Cookie、原始请求体或裸幂等键。验证使用SQLite URI `mode=ro` + `PRAGMA query_only=ON`，没有业务写入。最终元数据格式化后运行 `python work/m2c3d/refresh-backend-hashes.py` 会先刷新两份QA子清单，再刷新本报告总清单；不会改写原日志/脚本。
