# M2-B 后端人工安全审阅

日期：2026-10-27。基线：`66afe34c3dddb3991a90b8ac49a9d55e6b4dded0`。范围是本批新增后端、DTO、迁移、既有人脸路径的变更；不替代根任务对 Web、Android 和自动扫描的审阅。依据仓库 `AGENTS.md`、`.claude/skills/security-scan/SKILL.md` 和 `references/checklist.md`。这是后端作者的逐文件核对，附带根任务与产品审阅代理发现问题后的修复核验，不冒充第三方渗透测试。

| 级别       | 位置                         | 结论                   | 后续                                   |
| ---------- | ---------------------------- | ---------------------- | -------------------------------------- |
| HIGH       | 本报告所列冻结后端           | 未发现仍可利用的阻断项 | 根任务继续整合自动扫描和实际端到端验收 |
| MEDIUM     | 本报告所列冻结后端           | 未发现仍可利用的阻断项 | 不把单元测试通过解释为生产防御验证     |
| LOW / 边界 | 历史投影、多查询读、设备信号 | 见下方明确限制         | 部署前按实际规模补容量与保留策略       |

## 逐文件覆盖

| 文件                                                                     | 实际核对内容                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/config/hr/attendance.ts`                                            | 客户端安全 DTO；原始/有效值、接收/采集时间、业务 disposition 与 HTTP 状态分开；不含存储路径、令牌或工资金额。基底与复合来源指纹分开。                                                                                                                                                               |
| `src/config/hr/permissions.ts`                                           | 新增 `attendance.manage/review`；HR/admin 管理，foreman 仅负责范围内审核。未给 finance/caseworker 泛化的原始考勤或定位读取。                                                                                                                                                                        |
| `src/config/db/hr-attendance-schema.ts`                                  | 9 张增量表；原始事件与可变 outcome 分离；用户/设备事件键、stream、source link、上传键唯一；附件大小/父关联、JSON、状态检查。                                                                                                                                                                        |
| `src/config/db/schema.sqlite.ts`                                         | 只增加 attendance schema 导出。                                                                                                                                                                                                                                                                     |
| `migrations/d1/0005_attendance.sql`                                      | 28 条新增 DDL；不改旧 clock/punch，不回填虚构定位/时区；SQLite 完整链和真实本地 D1 增量已验证。                                                                                                                                                                                                     |
| `src/modules/hr/attendance/access.ts`                                    | 每次 current membership 重验；本人或 HR/admin 或指定日期/工地主管；所有 ID 均公司隔离；公司锚点 guard 不因目标删除而空选放过；附件覆盖整个 session 的中间日期，父版本与集合在批次中重验。                                                                                                           |
| `src/modules/hr/attendance/shared.ts`                                    | 严格输入与数量边界；指纹稳定序列化；原子 receipt+审计；审计只记最小 ID，不复制补卡理由；legacy 投影只追加原有 face 时戳，唯一映射且单语句参数数受控。                                                                                                                                               |
| `src/modules/hr/attendance/events.ts`                                    | expectedPersonId 与当前绑定一致；同键异载荷冲突；混合已收/新事件可恢复；在线陈旧采集待核；离线固定 base version 可在同一真实会话续接；先读 stream 再装配来源；共享 clock 唯一占用与历史跨 key 重叠 guard；围栏 current CAS；照片只原子绑定本人 staged 文件。                                        |
| `src/modules/hr/attendance/reads.ts`                                     | 由产品审阅代理独立修复并验证；原始和有效范围共同过滤后分页/计数；完整组授权后配对，不删去无权事件再假造缺卡；month 对不可见日不暴露数量；daySource 前后 stream 比较；真实异常量不以缺数据伪造 0。                                                                                                   |
| `src/modules/hr/attendance/corrections.ts`                               | 新旧日期/工地完整范围；replace 目标工地公司校验；禁止申请人或同员工自审；申请/决定/撤回 CAS 与幂等；旧 source revision guard 在写前生效；原始事件不修改；批准后仅改变有效 outcome；已提交工时或核定工资阻止改源；派生草稿作废留存。审批列表 scope SQL 与详情范围一致。                              |
| `src/modules/hr/attendance/calculations.ts`                              | 只从服务端有效证据装配；同时复用已发布班次/日历/已批假 source guards，含 active person 与版本；保存仅 HR/admin；对外已有工时摘要按原 time scope 投影，内部全范围冲突检查不因隐私过滤漏掉冲突；存档快照只读；草稿按 source version+person 唯一、完整日期派工及重叠原子 guard；不自动提交/核定/算薪。 |
| `src/modules/hr/attendance/face.ts`                                      | 身份识别结果与考勤接受结果分开；人脸通过但定位待核时顶层 accepted=false；不离线重放照片；不同验证 session 不能重用同事件键；新路径共用 canonical clock。                                                                                                                                            |
| `src/modules/hr/attendance/index.ts`                                     | 固定 action/view 分派，没有任意表名或远程 URL 入口。                                                                                                                                                                                                                                                |
| `src/modules/hr/face/clock.ts`                                           | 旧客户端省略 evidence 时，任何已配置围栏均明确拒绝；无围栏兼容路径有“仍无围栏”原子 guard；共享 stream 与 break 收尾；保留旧无围栏 face 草稿行为但不重复生成。                                                                                                                                       |
| `src/modules/hr/face/service.ts`                                         | capture 的新证据由严格 parser 处理；既有人脸服务调用、模板加密和 session 生命周期不降级；旧 cancel 同步 stream/outcome，保留定位及旧 reason flags，并用 attendance 审计敏感级别。                                                                                                                   |
| `src/routes/api/hr/attendance.ts`                                        | cookie session + getContext；POST 使用既有写入/CSRF 检查，JSON 128 KiB 上限、action 白名单、data 严格模块校验；响应 no-store；未知运行错误不直返。                                                                                                                                                  |
| `src/routes/api/hr/attendance-files.ts`                                  | GET/POST 均鉴权和公司 context；POST 使用 CSRF 路径与有界 multipart 读取。                                                                                                                                                                                                                           |
| `src/server/hr/attendance-files.ts`                                      | 根任务独立实现并核对；3 MiB PNG/JPEG/PDF magic 校验、随机私有 storageKey、上传幂等、绑定版本保护、下载前后权限及哈希校验、attachment/no-store/nosniff/sandbox；不接受外部 URL。                                                                                                                     |
| `src/server/hr/attendance-errors.ts`、`error-localization.ts`            | 仅白名单业务错误可返客户端；中文说明不暴露 SQL/路径/堆栈。                                                                                                                                                                                                                                          |
| `src/modules/hr/core/workspace.ts`                                       | 根任务增加 attendance→attendance.manage；补卡理由不再经 application.read 回退泄漏给 caseworker。                                                                                                                                                                                                    |
| `attendance/geolocation.ts`、`pairing.ts`、`time-bridge.ts`、`fences.ts` | 根任务独立拥有实现与测试；核对接入点：定位身份恒 false；配对不猜缺失 out；UTC 与 civil 分开、DST 阻断；immutable 发布 fence 版本及 current guard。                                                                                                                                                  |

## 已修复的实际问题

- 省略 `attendanceEvidence` 可绕过 required fence 的旧人脸路径已堵住；服务层使用本地 HTTP 模型 stub 在 SQLite 与 D1 都验证无新 clock/punch。此测试不测模型准确率。
- 审批装配旧 events 后重新读取较新 stream 可能接受陈旧计划；现在以原 `daySource.revision` 守卫，daySource 自身也比较前后版本。
- 替换事件可指向其他公司的 site 已修复为读取与原子 scope 双层校验。
- 仅事件首尾日期授权会遗漏 32 小时时段的中间日；列表、计算、更正与直接附件路径都覆盖实际中间日期。
- 原先 scope 过滤后再配对会把真实完整班次拆成“缺签退”；现在先完整组授权，再分页和展示。
- 同起止更正休息后旧 source link 会永久阻止新草稿；key 已加入 person 与来源指纹，旧 link/作废草稿留存，非 void overlap guard 仍阻止重复计量。
- finance/caseworker 的通用审计或工时权限不再间接暴露补卡理由、精确定位或他人的余额；历史计算的工时摘要按当前范围重新投影。

## 证据与实际限制

用例与日志见 [backend-results.md](backend-results.md) 和 [backend-results.json](backend-results.json)。测试使用隔离 SQLite、本机 workerd/D1 与人脸 HTTP stub；未连接生产数据库或外发消息。

- GPS、mock 标记、设备时钟、单调时钟年龄都只是设备报告信号；不能证明真人现场，不能证明设备未 root/篡改。未验证位置欺骗攻击防御。
- 未在本批后台测试中运行真实人脸模型或 PAD 攻击集；不能以业务授权测试承诺活体防御。
- legacy GET 可触发受鉴权、幂等的旧证据投影；只追加原 face 记录，不接受客户端状态/时间，不开启会话、不批准或计薪。旧记录没有历史时区，明确标记使用当前公司时区，不声称恢复未知历史设置。
- 多语句读取在返回前复查 context/相关范围，写入和私有文件使用 atomic guard；没有承诺读响应在权限变更瞬间具备数据库线性一致性。
- 不可分配的取整差量、超出本次民用时间桥窗口、DST、未闭合事件和未审核证据仍要求人工处理，不能假装已生成正确工资。
- 新接口有单次大小/数量/查询边界，但本报告没有容量、长期配额/证据保留清理、负载或网络断电耐久性测试。生产运维验收仍需单独执行。

手工审阅通过本报告范围。自动 worktree/staged 扫描及最终提交门禁由根任务执行，本报告不声称已经代其完成。

## 最终日来源修复补充审阅

额外逐文件检查 `attendance/shared.ts`、`reads.ts`、`corrections.ts`、`calculations.ts` 及共享 DTO：业务指纹去掉全局 stream，但 before/after 读检查与原子 streamGuard 保留，未改范围授权、非自审或跨租户条件。hrAttendanceDay 的状态/版本加入 hash；旧格式兼容使用保存版本重算旧 hash，不修改原记录，申请后或同毫秒 day 更新保守拒绝。状态复原但版本递增仍不能重新满足旧请求。

工时源读取与 timesheetSourceGuard 共用实际覆盖自然日条件；普通日班不受无关次日工时影响，跨夜仍包含下一日。保存计算入口恢复历史可达性，并以 sourceCurrent 明确 freshness；canCreateDrafts 不因旧记录可见而放宽。sourceCurrent 仅是该已授权记录的来源一致性布尔值，不揭示隐藏工地、位置或其他人员。最终 SQLite/D1 各 36 项及六个新回归见后端报告；这不是并发读取线性一致性或设备防作弊保证。未发现本修复增加可达 HIGH/MEDIUM 权限放行。
