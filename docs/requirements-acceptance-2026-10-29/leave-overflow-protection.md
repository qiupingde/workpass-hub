# 请假实际片段跨日期的防漏保护（未开放按班计假）

2026-11-01；仅使用隔离合成数据。当前公开请假创建仍只使用固定政策时段，同日单片段和父申请日期范围；本次通过测试直接修改测试数据来模拟未来跨午夜片段，不是从真实 UI 或公开 API 创建成功，也不是按班次计假验收。

- 受政策管理的请假提交在事务内以同公司、同人员的实际片段半开区间判重，不再依赖父申请起止日期先筛选；旧整日请假保留整日保守冲突语义，缺少本公司片段的受管理历史请求在其父日期范围内也保守阻断。同日相邻时段可以提交。旧整日创建同样检查已有实际片段日期。
- 月历按申请日期或实际片段日期发现记录；带团队过滤的日历按实际片段日期和当日有效的团队成员关系求交。工头审核权限在检查父日期所有日历日之外，还检查每个实际片段日均在其派工范围内。
- 排班预览按父日期或片段日期发现已批准请假；保存快照时复核请求版本以及实际片段和受管理标记集合，检测请求版本未变但片段被更改的情况。
- 在批准/取消请假之前，对父日期和每个实际片段日期均检查已批准工资的覆盖及来源占用。工资来源读取能发现片段日期落入工资期但父申请日期不落入的无薪假；当前工资计算明确把片段超出父申请日期视为无效来源并阻断，不尝试推算、计扣或修改已发布工资；复用八语言明确错误提示。

隔离测试：`work/business-journey-20261029/leave-payroll-overflow-final-sqlite.log`（请假、排班、工资结算三套共 71/71）；D1 分别为 `leave-overflow-final-d1.log`（33/33）、`schedule-overflow-final-d1.log`（12/12）、`payroll-overflow-final-d1.log`（26/26），均在该 work 目录。包含另一租户申请不受影响、父日期外片段判重、次月日历、团队归属、工头越权拒绝、片段并发变更守卫、既有正常跨月工资与异常范围阻断。`leave-overflow-payroll-i18n.log` 检查八语言字典键；未代替人工翻译验收。

这些服务测试使用合成数据；未证明跨午夜申请可合法提交、相同日期多段存储、班表来源冻结、换班保护、跨年额度、工资分摊、旧历史库、真实浏览器或 Android。既有 `hr_leave_segment_request_date` 唯一索引未放宽，0046 实验仍已撤回。参数均由 Drizzle 绑定而非拼接用户 SQL；公司/人员约束和既有请求、片段索引保留，但按实际片段查询可能遍历员工的活跃请假记录，未验证生产规模性能。并行工作期间工资读取文件可能变化，最终集成仍需对冻结工作树复测。

测试时核心源码 SHA-256：

- `src/modules/hr/leave-management/requests.ts`: `a0c8e4ae94dd09a07dcad5a39a6853a136fa8f74f409e58ee520b2b26ef4ac3d`
- `src/modules/hr/leave-management/calendar.ts`: `8c82eaa6dca2d74b9c4c607607a05136707c5daecda3bf8f0d438b33fc493974`
- `src/modules/hr/leave-management/scope.ts`: `1e363c2d7e629514c6097e4a2ae0e4b9262040f1cc8f762c51894340fd19de89`
- `src/modules/hr/leave.ts`: `ff0976183874c94004a7624bf21f6f2d9d63df901cafa61cb1938ed36a75d320`
- `src/modules/hr/scheduling/preview.ts`: `2c88a9e2a4d83340da99a7deca1a0ee6dae6ecd60ec29be1fd4eba89d15b09e4`
- `src/modules/hr/payroll-settlement/leave-adoption.ts`: `e6b71ce7db557c59ffc260384ff9b377ed4a89cf43cfa629e3d666d084396074`
- `src/modules/hr/payroll-settlement/source-data.ts`: `2f65aef369ce35be1d9634fceb697dcedc5158473a437c4f56351edd9444c964`
- `src/modules/hr/payroll-settlement/source-money.ts`: `08003728546f70eb9edca97b7a953175849b799c081c0f1862f8973e7bf7de8d`

后续保守边界：旧受管理请假缺失片段时，既检查新申请父日期，也检查每个计划片段日期是否落入旧父日期；当前仅合成缺片段请求可被公开测试，SQLite/D1 定向各 3/3，日志 `work/business-journey-20261029/leave-segment-missing-{sqlite,d1}.log`。未来跨午夜计划本身仍未接入，不能将该 SQL 防线视为端到端支持。

最后守卫微调后的完整请假回归：SQLite 34/34、当地 workerd D1 34/34，分别见 `work/business-journey-20261029/leave-missing-final-full-sqlite.log` 和 `work/business-journey-20261029/leave-missing-final-full-d1.log`。工资和排班代码未在该次 SQL 微调中改变，前述相应完整套件仍有单独日志。
