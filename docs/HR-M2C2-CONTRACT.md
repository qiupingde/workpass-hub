# M2-C2 团队、工地与人员排班契约

2026-10-27；实施基线 `b8eb762`。本文件冻结接口及业务规则，不是完成或验收声明。客户端安全类型以 `src/config/hr/roster.ts` 为准。本批保留 M2-A/B/C1 能力，自动约束求解、津贴数量/跨工地周期上限、工资精确采用与封账仍属后续完整目标。

## 原需求与产品决策

ORI-057（W1:T09:R003、W2:T05:R003）要求手动班次起止/休息；SHR-009、SHR-012（W3:T10:R010、R013）补充人员/团队/工地、生效日期、周期复制、排除与锁定、冲突预览和历史保护。四层优先级、五实体与原子发布是本产品的实现决定，不称为已逆向证实的 INFOTECH 后台实现。S07 仅支持考勤/位置说明；截图及原 Word 不提供法定倍率、津贴数额或自动求解默认值。

## 权限与响应

`GET/POST /api/hr/roster`，统一 `{code,message,data}`；公司 ID 必填。当次请求重新验证账号、成员和公司；写操作保持现有 Cookie、CSRF、JSON 边界和私有无缓存响应。

- `schedule.manage`（HR/admin）维护团队、成员、计划、日锁。其他角色不能读取管理计划/名单/管理理由。
- 员工读取绑定本人；工头读取既有派工有效范围及完整跨夜跨度；团队成员关系本身不授予任何权限。财务的 `time.read` 不授予排班管理/团队名册。
- 精确来源与历史读取仅投影指定人员/业务日，不返回整计划。锁和保护不隐藏有权读取的排班，亦不阻止原始考勤采集。锁、成员、替换的理由仅 HR/admin 可读，其他读者收到泛化代码。
- `can*` 是当次服务端提示，写接口仍原子验证。回执 GET 和 POST 重放重新授权所有关联项目，包括失败 issues，不依赖历史权限缓存。

## 唯一解析规则

优先级固定：`day_override > person > team > site`。最高存在层恰好一个候选才选中；该层有多个候选即 conflict，即使内容相同也不按时间取胜。低层候选可被遮蔽；发布低层来源仍是真实候选变化，预览明确选中结果是否变化。

旧直接 assignment 属 person。C2 的 planItem 是生命周期权威；其一对一物化 assignment 不重复作为 person 候选。明确 unassigned 只能是最高层日例外，不等于休息/non_work，也不等于撤下来源。没有来源是 `unassigned/no_source`；明确不安排是 `unassigned/explicit`；均不制造 0 分钟已排班或缺勤。

当前/前后相邻业务日选中规则按完整占用窗口 `[start,end)` 检查跨夜重叠，包括窗口内休息；rest/non_work 只有存在明确起止时才占用。相接允许。发布、替换、撤下回落和旧 assignment 写入口都校验并 CAS 关联日。只有当前选中规则参与占用比较，不能因被遮蔽候选产生虚假重叠；未来撤下显露该来源时会重验。

团队/工地来源在草稿创建时捕获**完整固定人员及资格日期窗**，后续页不重新挑名单。团队未绑定工地，个人不要求虚构工地；site 来源才要求该工地派工。发布后退队、停用团队/人员不隐式撤下历史或未来安排；维护操作返回未来已发布人日影响数，由 HR 显式撤下/替换。草稿发布仍重验当前有效资格，不把失效人员静默移出名单。

## GET 参数

所有列表 `page=1&pageSize=20`，最大 50。字符串 search 是大小写不敏感的字面包含检索，不解释 `%` 等通配符，UTF-8 最大 160 字节。日期为 `YYYY-MM-DD`，范围 2000–2199。

| view          | 参数（除 companyId）                                                                                      | data                                                                                                                               |
| ------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| configuration | 无                                                                                                        | `RosterConfiguration`                                                                                                              |
| teams         | page,pageSize,search?,status?=active/inactive                                                             | `RosterPage<RosterTeam>`，管理权限                                                                                                 |
| members       | teamId,page,pageSize,personId?,status?=active/cancelled                                                   | `RosterPage<RosterMember>`，管理权限                                                                                               |
| sites         | page,pageSize,search?,id?                                                                                 | `RosterPage<RosterSite>`，公司活动工地，管理权限                                                                                   |
| candidates    | sourceKind,sourceId?,startOn,endOn,page,pageSize,search?；撤下改用 sourcePlanId，不传 sourceKind/sourceId | `RosterPage<RosterCandidate>`；资格窗覆盖选定范围，管理权限；sourcePlanId 仅列该已发布计划仍 active 项，含已停用人员，支持显式收尾 |
| plans         | page,pageSize,status?=draft/published/cancelled,search?                                                   | `RosterPage<RosterPlanSummary>`，管理权限                                                                                          |
| plan          | id                                                                                                        | `RosterPlan`，精确管理读取                                                                                                         |
| items         | planId,page,pageSize,personId?,date?,filter?=all/included/excluded/errors/changed                         | `RosterPage<RosterPlanItem>`，管理权限；计数与过滤同源                                                                             |
| day           | personId?,businessDate                                                                                    | `RosterDay`，本人或完整日期范围读取                                                                                                |
| source        | personId,businessDate,recordType=assignment/plan_item,id                                                  | `RosterSourceDetail`，精确来源的该人该日投影                                                                                       |
| history       | personId?,businessDate,page,pageSize                                                                      | `RosterPage<RosterHistoryEntry>`，模拟快照与实际计算的授权索引                                                                     |
| receipt       | requestKey                                                                                                | `RosterMutationResult`；仅原操作者，当前 scope 重新验证                                                                            |

管理 GET 不推进草稿。历史不要求当前仍有安排：旧模拟快照通过现有 `/api/hr/scheduling?view=snapshots&id=...` 精确读取，id 分支不要求 month；可选 personId 若提供必须一致。实际计算仍用既有 `/api/hr/attendance?view=calculation&id=...`。两者均重验保存时的完整实际日期范围。旧 JSON 不补当前来源、不改 hash，保存时内容与当前能力分开。

## POST 动作

请求 `{companyId,action,data}`；动作具体字段见 `RosterCommandData`。所有动作有 `idempotencyKey`（8–120 字符）；同 key 同原载荷返回同结果，异载荷 409。版本整数从 1 开始，尚不存在日控制版本为 0。JSON 最大 256 KiB。

### 团队与成员

- `team.save`：新增无 id/version；修改必须二者。code 1–40、name 1–120；同公司 code 唯一；停用不删除安排。
- `member.save`：新增或带 id/version 编辑有效日期窗/状态；teamId/personId 不能在已有行上改绑；reason 1–1000。相同团队/人员的 active 窗不重叠；允许一个人属于不同团队，同级冲突由排班解析决定。取消保留行与版本。响应未来已发布人日影响数。

### 固定捕获与编辑

- `plan.create`：`RosterPlanCreate`。范围最多 366 日；最多 1000 名人员、5000 人日（仍须完整应用 D1 验收，配置可如实降低）。`selection.mode=explicit` 使用完整 personIds；all_matching 在服务器跨所有分页固定符合 search/source 的人，扣除 excludedPersonIds。不把客户端当前页当全选。捕获仅展开当时资格窗中日期，人数、实际人日和 selectionHash 返回；后续失效保留项目并阻断发布。
- `sourceKind=team/site` 必须 sourceId，person/day_override 必须为空；非 site 不强加工地派工。template 为精确 published shift 或显式 unassigned。unassigned 自动要求 day_override，普通 rest/non_work 仍使用 shift。
- exclusions 中 dates/ISO weekdays 按目标日期判断，locked=true 在捕获时排除当时锁定日；排除项仍留在草稿以解释范围，发布时又锁定的项目不能静默跳过。
- `plan.copy`：`RosterPlanCopy`。目标仍为 startOn/endOn；来源 sourceStartOn..sourceEndOn 是同一固定人员的周期，按相对日重复并在目标尾部截断。weekly_rule 复制精确 shift，按**目标星期**取规则；day_pattern 冻结来源实际日规则并归一目标 weekday，**不自动提高来源层**。精确 shift 有效期仍必须覆盖目标日期。自然无来源默认排除；`missingSource=explicit_unassigned` 是显式选择，生成最高层 unassigned 并显示遮蔽影响。来源 conflict/outside_scope 不可当成未安排，须阻断或显式排除。复制不复制日历、公假、请假额度、锁、工时或审批；捕获后原周期变化不追改副本。
- `plan.withdraw`：建立新的 withdraw 草稿，引用 sourcePlanId 和范围/选择；捕获其当前 active 项的精确 id/version。发布才撤下它们并预览回落。已 published 头永远保留 published，active/replaced/withdrawn 数为派生；不删除原计划。
- `plan.update`：草稿 name/template/reason 或最多 50 项编辑。override=null 清个人覆盖而回到计划 template。显式 `isDayOverride` 必须理由；dayRuleOverride 自身不提高层。`replacementSources` 要精确 id/version；同层替换 C2 项在发布事务同时标旧 replaced。旧直接范围 assignment 不做偷偷拆段：若只改其部分日，使用显式日例外；旧整范围 replace/cancel 仍有原入口，但全部守锁/保护。被物化的 assignment 不允许绕过 planItem 生命周期从旧入口独立修改。

### 预览、发布与恢复

- `plan.preview` 每次 POST 推进最多 100 项，`restart=true` 清旧预览并从首项重新计算。每次读取新的 plan.version，再以新 key/新 version POST 下一页，直到 previewComplete。GET 不推进；关闭后从服务端游标继续。编辑使 preview 失效，不能沿用旧 manifest。
- 预览返回每项 before/after、日锁/历史保护、是否改变候选/选中结果及安全问题说明。errors/warnings 是项目数而非消息数量。changed 是候选真实变动数，包含被遮蔽的新增来源。
- `plan.publish` 必须完整预览、无 error、至少一个未排除且真实候选变化，并传 manifestHash/version。全排除或真正零变化不能发布假成功。发布重新读取/验证资格、所有来源、旧新真实跨度保护、日锁和相邻重叠。所有物化 assignment、候选生命周期、日 CAS、计划状态、审计、幂等回执为**同一 atomic batch**。任一末项失效全部回滚；不会产生 partially_published。冲突 409 后保留输入草稿，刷新/重预览；不把失败 HTTP 当已发布。
- 网络结果未知时保持原 key 和原载荷，查询 receipt 或原样重试；不可先改载荷/key 猜测未提交。成功回执不含全名单。已失权限返回 403，不能借旧 key 取回项目/问题资料。
- `plan.cancel` 仅取消 draft，不撤下 published 来源。
- `day.lock/day.unlock`：精确 person/businessDate/version/reason。锁限制该日候选编辑，包含当前未安排日；不会解除工资或工时保护，也不禁止看历史/原始打卡。锁定/解锁递增日 CAS，但锁的元数据不进入分钟计算语义 hash。

## 历史保护、语义指纹与 CAS

计划变更按旧、新选中规则实际跨度并集检查，未安排日也检查已有工时。submitted/approved 工时、approved 工资月份、non-void 的真实考勤派生工时草稿会阻断维护；普通手工 draft 提示且不自动改值。解锁不能绕过这些保护。旧单条 assignment.save/replace/cancel 同样遵守。原始人脸、离线事件和已批准假期/额度均不被排班写操作修改。

业务 fingerprint 包含选中来源身份/不可变语义修订、规则内容、必要时区、实际涉及日历日及批准假段；不包含公司/人员 metadata version、团队改名、shift.isCurrent 或未选中来源的纯显示变化。发布新 shift revision 不重指已发布安排。A→B→A 的替换仍有不同来源身份。权限/active、候选集合、日版本、具体 raw row/version 使用独立 atomic guards；业务 hash 稳定不是放松并发验证。

月历、手工模拟、实际考勤计算与异常使用同一个 resolver。旧 `ScheduleMonthDay.status` 保留 scheduled/unassigned/conflict/outside_scope；旧 `source.kind` 保留 manual_simulation/attendance_evidence，新增可选 `scheduleSource` 与 `dayControl`。历史旧记录缺字段就显示未提供，不补今日来源。历史列表独立于是否有当前选中来源；旧算法 snapshot 保守要求重算才可写，不回填旧 JSON。

## Schema 与迁移设计（0007）

本批新增五张真实表：`hr_schedule_team`、`hr_schedule_team_member`、`hr_schedule_plan`、`hr_schedule_plan_item`、`hr_schedule_day_control`。schema 独立文件 `hr-roster-schema.ts` 并从 canonical SQLite 导出。

- team：company/code/name/status/version；company+code 唯一。
- member：company/team/person/有效窗/status/version/reason；范围 CHECK，索引公司/团队/人员/日期；重叠由原子集合 guard 保证。
- plan：company/key/revision/version/kind/status/sourceKind/sourceId/name/范围/fixedCaptureJSON/template/exclusions/copy/reason/previewCursor/manifest/published元数据；company+key+revision 唯一。持久头状态只有 draft/published/cancelled，ready 派生。
- item：company/plan/person/date/ordinal/version/targetJSON/overrideJSON/资格快照/replacementRefs/排除/previewJSON/previewFingerprint/expectedDayVersion/lifecycle/assignmentId/替代者。unique(plan,person,date)、unique(plan,ordinal)、assignmentId unique；unassigned 无 assignment。发布时计划/项的输入内容冻结，生命周期只能经新计划事务变更。
- day_control：company/person/date/version/locked/理由和操作元数据；company+person+date 唯一，lock 0/1 CHECK。即使未安排也可持久化控制。
- 既有 `hr_schedule_assignment` 追加 nullable `originPlanItemId`（唯一索引，真实 FK 指向已先创建的 planItem）；旧行保持 null。item.assignmentId 仅链接真正创建的 assignment，不伪造无班次 FK。C2 resolver 不把此物化行再次当 personal。

增量迁移只建表/索引及追加 nullable 列，不改旧工资/考勤/快照 JSON，不部署生产/主 DB。先在隔离 SQLite 和本地真实 D1 验证原表内容 hash 不变、约束与 canonical 无差异。应用层 5000 人日整发布及末项失败回滚需独立容量实测；既有低级 D1 探针不是应用或免费生产 CPU 证明。

## 文件责任与验收

backend：DTO/schema/0007/API、roster DB服务、旧 scheduling 接点、权限/原子/迁移主链测试。root：纯 resolution/邻日算法及独立 source regression、集成/D1容量/最终构建。Web agent：界面和 en/zh messages。Android agent：移动读取/来源及历史入口、版本0.6.0。C1及更早证据冻结。

必须验证四层/同层冲突/回落、完整固定资格窗、跨页全选/排除、两个复制模式、同日及邻日锁竞争、旧入口守卫、旧新跨月历史保护、末项失败整批回滚、丢响应幂等、撤权回执、跨公司/绑定变更、公司/人改名与 shift 新版本不漂移、同日真正变化失效、历史无安排仍可读、SQLite/D1 5000 人日完整服务发布。实际测试标题/日志后续另报，不能仅以总通过数推断这些链路全部完成。

### 历史计算的工地与跨夜授权兼容

新保存的实际考勤计算在服务器内部来源 JSON 冻结逐日期、逐工地的读取范围；精确详情与历史分页使用相同范围检查。旧计算没有该字段时，按历史工地与保存的完整跨度组合进行保守授权，可能需要 HR 查看。不会回填或重写旧 JSON，也不会把次日在 B 工地的权限当作 A 工地跨夜记录的权限。该内部范围不作为移动 DTO 字段。
