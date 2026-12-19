# C3C 后端人工安全复核

依据仓库 `.claude/skills/security-scan/SKILL.md` 与 `references/checklist.md`，对本批后端新增文件和 C2 接点做人工审查。此记录不替代 root 的全差异自动扫描、Web/Android 独立复核或真实 HTTP 验收。

| 范围                         | 实际追踪的安全边界                                                                                                                            | 证据                                                 |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| API / facade / shared        | cookie 登录、写请求 CSRF、256 KiB JSON body、严格 action/data schema；所有管理动作要求当次 schedule.manage；回执绑定公司/用户/action/规范载荷 | 路由静态追踪；PS06/PS13权限负例；PS01重放            |
| sources / runs               | 同公司固定名单；精确发布班次；有效技能与派工窗；批准假期；source 集合计数+版本防 phantom；发布时独立验证和 C2 同一 atomic                     | PS03/04/08/12，双库                                  |
| plans / C2 commands / shared | planning-owned staged plan不能经普通 C2 edit/preview/publish/cancel绕过 review；计划、真实 assignment、日 CAS、审计、回执同批                 | PS02/08/12；既有 C2 12项 D1回归                      |
| access / reads / forecasts   | 精确公司/本人或完整主管日期与工地权限；跨夜次日不能用另一工地权限替代；先授权 COUNT/OFFSET；跨工地实际累计不完整则 withheld                   | PS09/11，双库；SQL人工追踪                           |
| published projection         | 仅目标人员的选择、冻结计划、当前独立 actual reference；无候选矩阵/技能资格/HR理由/他人诊断；历史不随撤下消失                                  | PS01/10/13；sourceCurrent与actual observedAt分别验证 |
| diagnostics / budget         | 仅管理详情包含拒配原因，代码到固定文案映射，不插入SQL/HTML；搜索拒选不伪装人数或最小无解证明；固定预算耗尽无部分发布                          | PS13/14/15；14类中文映射逐项断言                     |
| C2旧读取入口                 | 新planning来源的site×整个占用日期权限被旧source/day/history接点复用；无planning标记的旧资料保持原语义                                         | 原旁路已隔离复现，修后PS11双库及root独立桥接测试另列 |
| schema / migration           | 4新表、必要CHECK/唯一性；C2三列nullable，无旧JSON回填、无删除/伪造关联                                                                        | 增量迁移3项SQLite；root独立D1/旧数据保持证据另列     |
| audit / size limits          | 新审计sensitivity=schedule沿既有schedule.manage过滤；只写id/version/outcome与HR理由；1.9MB source/result字节限制；所有SQL值绑定/字面instr检索 | 静态逐路径；PX01实际SQL/绑定/值字节测量              |

人工审查发现并修复一处 MEDIUM：已知新planning跨夜plan_item ID，可经旧C2 source接口绕过原工地次日撤权（另工地仍有派工）。修复前隔离探针真实失败，修后source/day同入口及员工正向双库通过；同一predicate接入历史COUNT过滤，root负责月历/assignment/snapshot/calculation独立回归。覆盖路径中未发现其他可达的未修复HIGH/MEDIUM。没有新增网络请求、脚本执行、文件下载入口、生产凭据或新第三方依赖。已读根纯内核契约用于核对适配器，纯求解正确性/完整独立oracle由根报告负责，不能以本记录代替。

规划的明确HR review允许生成者本人执行，不继承工资、津贴或个人更正审批的自审限制；这是本批明确产品设计。仍须当前schedule.manage、完整来源重验与单事务发布，不能从生成结果直接暗中采用。

局限：读取由有界多次查询组成，返回前复核身份及请求日范围；不是数据库长事务历史快照或所有可能并发读取时序的形式化证明。写入则在 atomic 中重新验证完整来源。元数据版本变化可能保守要求重新生成；不放宽写入。最大容量证据是一个明确合成、完整可行问题，不代表所有1000槽问题都能在搜索预算内求出，也不代表生产CPU/免费套餐SLA。班间休息是公司本地时钟分钟，非DST实际elapsed/法律认证。没有默认法规或工资自动写入。

对应逐文件 SHA-256、测试和原始日志在 `backend-results.json`。最终自动扫描由 root 执行；本报告不提前写“自动扫描通过”。
