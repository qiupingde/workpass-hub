# 员工本人工资单开关：部分验收

> 以下为分阶段记录；成员绑定策略与缺少实际服务联调的历史限制，已由文末“人员级策略”一节更新，其他未完成范围仍适用。

在当前公司成员上增加本人工资单开关，历史成员默认开启。公司管理员可在员工工号管理入口选择已关联成员，控制其本人查看工资单及更正；有已绑定账号但尚未发工号的员工也可设置。保存使用成员版本和租户授权的原子守卫，并记录审计；冲突或请求失败后网页重新读取当前状态。HR 不可修改开关。不同租户和不同成员独立；登录、自助资料与考勤权限不因该开关被直接取消。设置随成员记录保存，成员改绑人员或重建账号后不会自动按人员档案迁移，管理员必须复核；这不等于已实现独立于账号生命周期的人员级策略。

普通及日期窗口工资单、员工更正、打印、移动旧接口、确认及回执重试均应遵守关闭状态；管理员及财务的管理范围不因其本人的开关变更。服务在每次请求重新验证成员，写事务复核成员版本；不能撤回先前已返回或截屏的数据。安卓在重新获取服务能力后隐藏入口并更换工资会话标识。员工选择器依赖当前网页工作区已加载的人员范围，大规模公司跨页选择与性能尚未验证。

[SQLite 角色/租户与实际打卡](evidence/payslip-switch-final-sqlite-20261102.log.txt)、[本地 D1 同项](evidence/payslip-switch-final-d1-20261102.log.txt)验证管理员/HR、跨租户、版本冲突、并发更新、工资读取、打印拒绝、恢复、财务管理及一次合成工地上班事件；[SQLite HTTP/登录全套](evidence/payslip-access-http-final-sqlite-20261102.log.txt)、[本地 D1 HTTP/登录全套](evidence/payslip-access-http-final-d1-20261102.log.txt)各 19 项通过。[未发工号成员的最终 HTTP 定向 SQLite](evidence/payslip-switch-unissued-sqlite-20261102.log.txt)和[D1](evidence/payslip-switch-unissued-d1-20261102.log.txt)另行验证。

[工资结算 SQLite 全套](evidence/payslip-switch-payroll-full-sqlite-20261102.log.txt)与[本地 D1 全套](evidence/payslip-switch-payroll-full-d1-20261102.log.txt)各 35 项，含工资发布、员工确认、关闭后阻断回执重放及恢复；它们在最终网页错误恢复处理和目录成员列表变更前运行。

[迁移升级测试](evidence/payslip-switch-upgrade-20261102.log.txt)验证原成员数据和默认值；[完整迁移链](evidence/payslip-switch-migration-chain-20261102.log.txt)覆盖 SQLite 和本地 workerd D1，系统 sqlite3 CLI 因未安装跳过。

[安卓单元测试](evidence/payslip-switch-android-20261102.log.txt)与[Android 8 / API 26 模拟器测试](evidence/payslip-switch-android-api26-final-20261102.log.txt)使用合成能力数据，验证切换时工资入口隐藏/恢复和考勤入口可点；[仪器测试结果](evidence/payslip-switch-android-api26-20261102.xml)记录一项通过。这不是安卓连接实际服务、相机、人脸或真实手机联调。[八语言资源](evidence/payslip-switch-locale-20261102.log.txt)只核对完整性，未做母语审校。

该实现只覆盖工资单自助开关，不代表请假、报销、考勤等其他模块可按员工独立配置，也不提供批量配置；ACC-007 仍存在缺口。尚未完成真实浏览器操作、安卓与服务的开关联调、生产历史数据、跨页人员选择或生产升级验收。

[工资更正 SQLite 定向](evidence/payslip-switch-adjustment-final-sqlite-20261102.log.txt)及[本地 D1 定向](evidence/payslip-switch-adjustment-final-d1-20261102.log.txt)验证关闭时本人原工资和更正列表拒绝、财务管理仍可读、开启后本人可恢复读取；不覆盖所有更正与撤销时序。

[关闭工资单后完整请假流程 SQLite](evidence/payslip-switch-leave-final-sqlite-20261102.log.txt)和[本地 D1](evidence/payslip-switch-leave-final-d1-20261102.log.txt)验证实际申请与按申请人选择的分级审批、租户隔离及额度结算；[考勤工地服务 SQLite 回归](evidence/payslip-switch-attendance-sqlite-20261102.log.txt)和[日期窗口工资 SQLite 全套](evidence/payslip-switch-windows-sqlite-20261102.log.txt)分别为 10 项与 45 项。它们不等于全部考勤、请假和工资场景完成验收。

[日期窗口工资本地 D1 全套](evidence/payslip-switch-windows-d1-20261102.log.txt)45 项通过；[网页入口与八语言资源检查](evidence/payslip-switch-web-locale-20261102.log.txt)为静态逻辑与资源测试，不代表浏览器交互或母语校对。

## 安卓与真实本地服务的合成联调（2026-11-02）

[真实 HTTP 检查](evidence/payslip-switch-live-http-20261102.log.txt)使用独立 SQLite 和合成账号，验证员工工号登录、管理员关闭开关、员工工资查询 403、考勤能力仍开放，以及重新开启。随后[Android 8 / API 26 模拟器仪器测试](evidence/payslip-switch-live-android-api26-20261102.log.txt)连接同一本地服务：通过安卓界面登录；测试以合成管理员会话调用实际配置 HTTP 接口；员工接口返回工资单不可读且明细拒绝；测试通过 ViewModel 重新加载当前公司后，工资入口消失，考勤页面仍可进入并报告可打卡；再次开启、重新加载后入口恢复。

[数据库核对及 APK 哈希](evidence/payslip-switch-live-proof-20261102.json)记录两轮关闭/开启的四条管理员审计记录、员工仍启用和最终开关状态；[测试包构建](evidence/payslip-switch-live-android-build-20261102.log.txt)通过。首个新建模拟器的客体命令未响应，本次使用只读的既有 API 26 测试模拟器；测试明确要求无已登录会话。管理员配置并未经浏览器表单，重新加载公司和打开考勤由测试调用 ViewModel，未执行人脸拍照或实际打卡；本次为单租户、合成数据、未验证真实设备、生产历史、网络中断及所有语言。账号改绑或重建时设置仍随成员记录，需复核。

[隔离复现脚本](../../mobile/android/qa/payslip-switch-live/README.md)只创建本地合成账号，凭据保存在忽略提交的 `work/`；正式运行不得指向生产。其他业务模块的人员级开关和批量配置仍未实现，ACC-007 保持存在缺口。

## 已发工号账号的人员改绑保护（2026-11-02）

[修改前复现](evidence/employee-rebind-before-20261102.log.txt)证实，普通成员编辑可把已发工号账号改绑到另一人员，但工号仍指向原人员。服务现拒绝该改绑及解绑，保留原账号和工号；正常停用、恢复同一成员不受限制。同一全局账号在其他租户未发工号的成员关系可独立调整。若历史上成员记录已缺失，只允许按已发工号对应的原人员恢复；不会自动修复其他不一致数据。

[SQLite 全套](evidence/employee-rebind-full-sqlite-20261102.log.txt)与[本地 D1 全套](evidence/employee-rebind-full-d1-20261102.log.txt)各 21 项，覆盖原工号、正常停用/恢复、其他租户独立及成员缺失后的恢复；并通过故障注入在成员改绑事务开始前插入竞争的工号记录，验证事务拒绝改绑且不部分修改成员。[八语言错误资源](evidence/employee-rebind-i18n-20261102.log.txt)只验证资源与映射，不代表母语审校。竞争注入不代表生产所有并发时序或外部直接 SQL 可控。

此保护不改变未发工号成员的账号改绑规则，也不会将工资单开关转换成独立人员档案策略；成员记录丢失、重建或其他历史不一致仍需管理员核对工资单开关。未执行真实浏览器改绑操作或生产历史数据验收。

[SQLite 请假流程回归](evidence/employee-rebind-leave-sqlite-20261102.log.txt)与[本地 D1 回归](evidence/employee-rebind-leave-d1-20261102.log.txt)再次覆盖关闭工资单后的真实分级请假申请和审批；这不覆盖所有员工改绑或请假情形。

复现脚本的[独立目录初始化](evidence/payslip-live-setup-rehearsal-20261102.log.txt)和[合成管理员会话准备](evidence/payslip-live-prepare-rehearsal-20261102.log.txt)已分别执行；复现实验用副本仅替换了测试目录名。测试账号、密码、cookie 和数据库没有纳入证据。

## 人员级策略与升级后联调（2026-11-02）

工资单开关现在按公司和人员保存。成员记录重建、未发工号成员改绑、为原人员发放新账号后，分别沿用目标人员策略；已发工号的账号仍禁止改绑其他人。成员镜像与人员策略不一致时按关闭处理，管理员明确设置后同步。迁移从现有成员继承设置，旧的未绑定人员因历史未知而保守关闭；迁移后新建人员默认开启。请参阅 `UPGRADING.md` 的迁移和混合版本限制。

[修改前复现](evidence/person-payslip-before-20261102.log.txt)；[SQLite 定向测试](evidence/person-payslip-final3-sqlite-20261102.log.txt)和[本地 D1 定向测试](evidence/person-payslip-final3-d1-20261102.log.txt)各 5 项，覆盖人员重建、改绑、策略不一致及事务前竞争注入；[已发工号恢复 SQLite](evidence/person-payslip-issued-recovery-sqlite-20261102.log.txt)和[D1](evidence/person-payslip-issued-recovery-d1-20261102.log.txt)各 1 项。竞争注入不是所有实际并发时序的证明。[迁移测试](evidence/person-payslip-migration-final-20261102.log.txt)覆盖 SQLite 和本地 D1 旧数据；[迁移链](evidence/person-payslip-migration-chain-20261102.log.txt)4 项通过，系统 sqlite3 CLI 未安装而跳过 1 项。

[工资窗口 SQLite](evidence/person-payslip-windows-sqlite-20261102.log.txt)和[D1](evidence/person-payslip-windows-d1-20261102.log.txt)各 45 项通过；[工资结算 SQLite](evidence/person-payslip-settlement-sqlite-20261102.log.txt)和[D1](evidence/person-payslip-settlement-d1-20261102.log.txt)各 35 项通过。

[Android 8 模拟器连接迁移后服务](evidence/person-payslip-live-android-api26-20261102.log.txt)通过；[独立数据库核对](evidence/person-payslip-live-proof-20261102.json)确认管理员关闭、开启审计和最终人员与成员策略。使用复制的合成数据库；管理员操作通过测试 HTTP，手机刷新由测试调用 ViewModel，不代表浏览器操作、真实设备、人脸或生产联调。其他业务模块员工级开关、批量配置、真实历史迁移和完整需求验收仍未完成。

## 未绑定人员发号前配置（2026-11-02）

管理员可在员工工号管理入口选取已加载的活跃人员，在账号建立前查看并设置本人工资单开关；工资单设置不改变登录或考勤权限。服务端按公司、人员和策略版本校验，并在事务内拒绝与新建成员并发冲突的操作；已有成员继续使用原有成员设置路径。历史未绑定人员迁移后关闭，管理员可在发号前核查并开启。

[SQLite 权限与并发回归](evidence/unbound-policy-regression-sqlite-20261102.log.txt)、[本地 D1 权限与并发回归](evidence/unbound-policy-regression-d1-20261102.log.txt)，以及[SQLite HTTP](evidence/unbound-policy-http-sqlite-20261102.log.txt)、[D1 HTTP](evidence/unbound-policy-http-d1-20261102.log.txt)覆盖越权、跨租户、版本冲突、发号继承和模拟的成员创建竞争。完整登录回归见 [SQLite](evidence/unbound-policy-login-full-sqlite-20261102.log.txt) 和 [D1](evidence/unbound-policy-login-full-d1-20261102.log.txt)。竞争通过故障注入模拟，并非覆盖所有生产并发。网页入口只对当前加载的活跃人员可用；没有真实浏览器操作、生产数据或跨页验证。八种语言资源已添加，未由母语人员审校。其他模块和批量开关仍未完成。

## 工号管理人员搜索与分页（2026-11-02）

工号管理人员选择器现从服务端搜索活跃人员，按姓名或工号过滤并以每页最多 50 条浏览，支持前后翻页；选中人员后保留其名称、工号与版本。服务端要求管理员或 HR 的 `employee_access.issue` 和 `person.read` 权限，租户和状态在查询内过滤，返回最少字段并在读取后复核权限。当前角色模型中 HR 的人员读取权限固定保留，工号发放权限可撤销。新网页识别旧服务的不兼容响应并提示，而不是假装没有结果。

[SQLite](evidence/access-pages-http-sqlite-20261102.log.txt) 和 [本地 D1](evidence/access-pages-http-d1-20261102.log.txt) 测试 56 名合成人员的第二页和工号搜索、越权、跨租户、离职人员、私密字段不返回及发号权限撤销；[工号完整回归 SQLite](evidence/access-pages-full-sqlite-20261102.log.txt) 和 [D1](evidence/access-pages-full-d1-20261102.log.txt)各 23 项；[选择器静态渲染与旧响应测试](evidence/access-pages-panel-20261102.log.txt)不等于浏览器交互验收。分页不是跨请求固定快照，资料变化可能使结果重复或遗漏，搜索结果不代表大型租户性能达标。工作区与原有账号列表仍存在全集加载；批量操作、真实浏览器、生产负载及语言母语审校仍待验证。

## 按选中员工读取工号状态（2026-11-02）

新版工号管理面板不再读取整公司账号和成员列表，而是分别获取公司登录设置及所选员工的账号、成员与工资单策略；未选员工时不发出员工详情查询。旧版接口仍保留。新网页验证响应格式、公司及人员编号，加载或错误时阻止依据未知状态发号；切换账号或策略后重新读取。旧服务响应缺少新格式时显示错误。

[SQLite 定向测试](evidence/access-bounded-final-sqlite-20261102.log.txt)和[本地 D1](evidence/access-bounded-final-d1-20261102.log.txt)验证角色、跨公司、无成员、停用成员、已发号、工资单关闭、异常账号关联与读取中撤权，并与旧接口比较；[SQLite 完整回归](evidence/access-bounded-full-final-sqlite-20261102.log.txt)及[D1 完整回归](evidence/access-bounded-full-final-d1-20261102.log.txt)各 25 项；[网页响应解析与静态渲染](evidence/access-bounded-panel-final-20261102.log.txt)不等于浏览器交互。撤权与异常关联由故障注入模拟。其他工作区数据和旧接口仍可能全量读取，尚未验证生产负载、真实浏览器及母语翻译。
