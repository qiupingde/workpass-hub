# M2-B 后端验证结果

日期：2026-10-27。基线 `66afe34c3dddb3991a90b8ac49a9d55e6b4dded0`。本报告只陈述后端隔离验证，不代替 Web/Android 实机验收，不把原始采集或定位近似判定当作身份、活体或工资核定。

运行源码已冻结供根任务构建。最终日来源修复后的主链 23 项 + 读取专项 13 项，共 **36 个不同用例**，SQLite **36/36**、真实本地 workerd/D1 **36/36** 通过，均 0 失败/跳过。两库重复执行不等于 72 个需求。最终类型检查退出码 0。日志、逐例标题、命令与 SHA-256 在 [backend-results.json](backend-results.json)，人工安全核对在 [backend-security-review.md](backend-security-review.md)。

下表原主链 17 项及早期回归为日来源修复前保留证据；最终补充见本文末节。原 22 项本机 HTTP 也属于修复前构建，不作为新增指纹/历史入口已通过 HTTP 的证明。根任务另对最终构建执行网页与 HTTP 回读。

根任务切换最终 `build-acceptance` 后，已再次执行相同 22 项 HTTP 检查，**22 通过、0 失败**，见 [最终构建 HTTP 结果](backend/http-final-build.json)；旧 [http-final.json](backend/http-final.json) 原样保留。重跑仅查询、预期拒绝写请求与 Web 合成事件同载荷回放，没有改 fixture、没有新登录、没有改变 Android 测试中的数据。指纹/历史入口的新 HTTP 断言由根任务另记，不能拿这 22 项授权/回放断言替代。

| 验证                                                   | 结果                                                  | 证据                                                    |
| ------------------------------------------------------ | ----------------------------------------------------- | ------------------------------------------------------- |
| `tests/hr-attendance.test.ts`，SQLite                  | 17 通过，0 失败，0 跳过                               | [完整日志](backend/attendance-tests-sqlite-final-2.txt) |
| 同一主链，真实本地 D1                                  | 17 通过，0 失败，0 跳过                               | [完整日志](backend/attendance-tests-d1-final.txt)       |
| 0000→0005 迁移与 SQLite repeated push                  | 3 通过                                                | [迁移日志](backend/migration-tests-sqlite.txt)          |
| 真实 D1 原子应用 0005、保留旧 clock/punch、约束        | 1 通过                                                | [迁移日志](backend/migration-tests-d1.txt)              |
| 旧 face 省略定位不能绕围栏；身份通过但 GPS 缺失转待核  | SQLite 1 通过                                         | [兼容回归](backend/face-attendance-compatibility.txt)   |
| 同一兼容回归 + 同 session 并发 + 两次签到竞争 + 跨午夜 | D1 4 通过                                             | [关键人脸业务回归](backend/face-tests-d1-critical.txt)  |
| 较早的旧 face 完整业务套件与主链首版                   | 18 旧 face + 14 主链，32 通过；不重复计入最终主链数量 | [保留日志](backend/attendance-face-tests-sqlite-2.txt)  |
| `tsc --noEmit --pretty false`                          | 退出码 0，空诊断                                      | [日志](backend/backend-tsc-final.txt)                   |

人脸用例运行真实 Node 业务服务和本地 HTTP 响应 stub，**未运行人脸模型或 PAD 攻击集**。D1 使用隔离临时目录和本机 workerd，无真实 Cloudflare 数据库 ID、远程账户或生产部署。

## 主链逐项覆盖

1. 离线签到→休息开始→休息结束→签退：原采集与接收时间都保留，工作 span 和实际休息分开，共享唯一 closed clock。
2. 同键同载荷回执回放、已收事件混合追加新事件、同键异载荷冲突，不重复原事件。
3. 相同在线事件并发请求最终返回同一 durable event；不同签到 key 并发保留两份证据而只创建一个开放 clock。
4. 在线动作隔日才送达不会按当前时刻假建班次；明确 `stale_live_capture` 待核。
5. 已有在线 clock 的离线续传保持原 base version，分批休息/签退可继续；不要求客户端修改不可变 payload。
6. 不同离线 session key 的已闭区间重叠被保留为待核，不能绕过统一 clock 占用。
7. 开放休息不能直接签退；停用员工仍能结束既有休息和签退，但不因此新增正常签到。
8. 账号改绑使旧 context 与 expectedPersonId 失效，不把旧队列记到新员工。
9. required 围栏缺 GPS 产生待核证据；非本人批准后保留原位置 flags/原事件，只有有效 outcome 改变。
10. 真实事件与已发布班次装配：9–17、12–13 休息得到 420 分钟；保存仅管理权限；显式创建 draft，无自动 submit/approve。
11. 改休息但起止不变：旧派生草稿作废留存，新来源版本可以重新生成 450 分钟草稿，旧 source link 不删除。
12. 下游已有 submitted 工时阻止批准更正，原时戳及 outcome 版本不变。
13. 已准备计划在其他原始事件提交后被 stream CAS 拒绝。
14. 22 条旧 face punch 分批投影保留原值，跨午夜两端按原 clock 开始日归组；重复投影不复制事件。
15. 日期占位撤回不能删除后来到达的真实考勤。
16. 直接事件附件授权也检查 32 小时时段中间日的派工范围；撤权后的旧 guard 原子失败，本人与 HR 路径保留。

列表为规则归类，17 个实际 test 标题以 JSON/日志为准。最后一个 test 的历史标题含 “source collection changes”，其动态断言实际是完整中间日授权与派工撤权后的 guard；不据此宣称已故障注入附件集合变化。集合版本保护另有静态核对，主链 source CAS 与 reads 前后 stream 故障注入分别有独立测试。

## 并行组件证据

根任务和产品审阅代理分别拥有附件、围栏、纯函数、跨模块与 reads 测试。其用例包含附件真实父权限/绑定竞争、review/cancel 竞争、跨公司替换工地、已批单接续更正、旧 source 失效、财务/办证员审计隐私、完整 session 授权后分页、异常候选、无权摘要和多查询源变化。这些不从主链总数推断；最终整合报告引用各自具体日志。

已读取其完成日志：附件 SQLite/D1 各 12、围栏 SQLite/D1 各 12、integration SQLite/D1 各 9、reads SQLite/D1 各 13；纯定位 25、纯配对 24、UTC 时间桥 17。时间桥的 80 组采样 oracle 位于单个 test 内，不能算 80 个独立用例。根任务冻结后全套 HR 回归另行归档，不提前在此宣称通过。

## 迁移、版本与兼容语义

- 0005 增加 9 张表、28 条 DDL，不变更既有 `hr_face_punch/hr_clock_session`。本代理未操作主数据库；本机应用/备份证据由根任务维护。生产迁移没有执行。
- 所有新签到和旧 face 共用 `hrClockSession` 唯一开放约束。旧客户端省略 evidence 且工地已有任何当前围栏时，明确拒绝并要求升级；未配置围栏的旧 face 草稿行为保留，且“仍未配置围栏”在同一原子批次守卫。
- 原始事件只追加；更正审批保留原值、申请/理由和旧 outcome 的冻结 before。发布围栏不可变。计算快照保留输入与来源版本，之后变更会使创建草稿能力失效。
- `days.sourceFingerprint` / `calculation.attendanceSourceFingerprint` 用于补卡；`calculation.sourceFingerprint` 是包含班次、日历、已批假期和已有工时的复合指纹，用于保存/生成草稿。
- 更正最多 12 操作、3 附件，每附件 3 MiB；同步最多 20 事件、单会话 36 小时、自动接受离线采集最多 31 天。它们是实现上限，不是法定规则。

## 保留失败与边界

初轮主链 14 例中 12 通过、2 失败，原因是测试 fixture 把不受 calendar API 接受的 `workWeek` 字段发入严格 schema；已修 fixture 后两条计算/草稿链真实通过。原始失败日志保留在 [首次执行](backend/attendance-tests-sqlite-1.txt)，没有删掉失败或放松校验。

以下没有作为已验收能力：生产/远程部署、PostgreSQL/MySQL HR schema、M2-C 排班约束引擎、M3 自动算薪、GPS 防伪/设备完整性、真实人脸/PAD 攻击防御、长期队列/存储容量与清理政策。正式写入只创建待审工时草稿；取整差量无法守恒、未确认 OT、DST 或超时间桥窗口时仍需人工处理。

Web 与 Android 的实际 HTTP/设备流程由根任务继续验收，本报告没有用后台测试数量替代其操作证据。

## 冻结构建上的真实 HTTP 复核

根任务将最终本机生产构建运行于 `http://127.0.0.1:3108` 后，执行 `node work/m2b/http-verify.mjs`：**基础 19 项 + 实际 Web 结果 3 项，共 22 项断言通过，0 失败**。这是实际 cookie 会话与 HTTP 路由验证，使用本批合成公司和合成 JPEG，复用已有会话，不重新登录。

覆盖匿名 401、跨 Origin POST 的 CSRF 403、未绑定 finance 不能读取原始事件、员工跨人/跨公司/无 membership 拒绝、员工不可保存计算、HR 申请人不得自审。还实际读回已绑定的合成 JPEG：本人可读且 no-store，匿名 401、finance 403、换公司即使 admin 也 404。详细状态码在 [HTTP 报告](backend/http-final.json)，[可复核脚本](backend/http-verify.mjs) 仅从被忽略的本机 fixture 读取会话，不在交付中保存会话值。

同载荷重放返回原四个事件 ID 且 `replayed=true`；同键不同时间返回业务 `not_received/retryable=false`，即使 HTTP 为 200 也没有当成成功。请求前后四条原始采集时间、接收时间、设备与定位原值的哈希相同，精确日期列表仍为原四条。除同载荷回放，其余写请求均按预期拒绝；未修改正在进行的 Web 更正或 Android 离线状态。报告已逐值核对不含 fixture 密码或 Cookie。

这 22 项仍不能替代浏览器可操作性、Android 进程/离线持久化、真实定位硬件或人脸模型能力验收。

补充只读执行 `node work/m2b/http-verify-state.mjs`：根任务实际 Web 批准更正后，旧派生草稿为 void；新草稿正常 420 分钟、休息 60 分钟、OT 0，读取时为 submitted（允许后续 UI 变为 approved）；原采集签退仍为 10 月 26 日 18:00（新加坡），有效签退为 17:00 并关联批准更正。三项均通过，未替代或触发 UI 审批。

## 最终集成修复：当日来源与全局并发版本分离

根任务真实网页发现：前一天已保存计算/待审更正，会因为第二天打卡而被误判来源变化。修复前用真实服务层两日案例复现，失败日志保留为 [day-fingerprint-before.txt](backend/day-fingerprint-before.txt)，不是把发现问题后的旧通过记录改成通过新行为。

修复运行文件：`src/config/hr/attendance.ts`，`src/modules/hr/attendance/{shared,reads,corrections,calculations}.ts`；测试增加在 `tests/hr-attendance.test.ts`。没有新增迁移或改主数据库。日业务指纹包含当日原始事件 ID、有效版本及 day 的 ID/status/version/timezone；人员全局 stream 仍作读前后/提交 CAS。普通日班只依赖实际覆盖日期的工时；跨夜保留次日及所有中间日期，读取与 atomic 集合守卫共用条件。

历史 `latestCalculationId` 不再按当前指纹过滤掉旧记录。保存记录保留原值；`sourceCurrent` 明确表示当前源是否相符，生成草稿仍要求当前权限、fresh 和 ready。旧格式计算保持原 JSON/指纹，需要新计算才可创建草稿。旧待审更正用其保存的 streamVersion 校验旧格式；day 在申请创建同毫秒或之后有更新时保守拒绝，即使显示状态又改回，版本/更新时间仍阻止放行。没有重写原申请来源来伪装相符。

| 最终执行                        | 结果                 | 原始日志                                             |
| ------------------------------- | -------------------- | ---------------------------------------------------- |
| 主链 23 + reads 13，隔离 SQLite | 36 通过，0 失败/跳过 | [SQLite](backend/day-fingerprint-sqlite-final-2.txt) |
| 相同 36 例，真实本机 workerd/D1 | 36 通过，0 失败/跳过 | [D1](backend/day-fingerprint-d1-final.txt)           |
| 最终 `tsc --noEmit`             | exit 0，无诊断       | [类型检查](backend/day-fingerprint-tsc-final.txt)    |

新增六个用例实际覆盖：

1. 后一天真实 event.sync 后前一天业务指纹不变、待审更正仍可批准、已保存计算仍可生成草稿；持有旧全局 stream 的原子计划仍被拒绝。批准同日更正后旧计算仍可读，但源已变化且禁止生成草稿。
2. 同日新增真实证据使待审更正 stale；原始保存计算仍能从月入口查看，不能当成当前值。
3. placeholder 创建/撤回只使本日指纹变化，不影响另一日；申请后撤回使更正审批失败。
4. 旧格式 pending 在另一日事件变化后仍可审批；申请后的 placeholder 撤回，再模拟恢复原状态但 version/updatedAt 上升，仍拒绝。
5. 普通班次次日人工工时不影响本日复合指纹；跨夜班次实际覆盖次日时同一新工时仍使来源过期。读取与原子检查日期范围一致。
6. 旧格式已保存 calculation 可读取，原 fingerprint/sourceJson/resultJson 逐字未变；sourceCurrent=false，需重新计算才能生成草稿。

首次补测曾有两例 fixture 遗漏 `confirm_not_worked.businessDate` 必填字段，保留 [失败日志](backend/day-fingerprint-sqlite.txt)，修正后双库最终通过；[35 项中间通过日志](backend/day-fingerprint-sqlite-final.txt)为追加 sourceCurrent/旧计算兼容断言之前的证据，不冒充最终 36 项。无新增真人/GPS/PAD、容量或生产部署验证。M2-C 提案另存 work/m2c，仅为设计，不在本批通过数量内。
