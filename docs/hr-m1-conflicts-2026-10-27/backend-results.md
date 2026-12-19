# M1 假勤冲突关联记录：后端验收

日期：2026-10-27。基线：`63cecdd88708d505572c758badf97f2d7affa228`。本报告仅涵盖本轮后端、共享 DTO 和隔离测试，不代替桌面、安卓或生产构建验收。

## 结果与实际运行环境

- SQLite 专项：12 个用例，12 通过，0 失败、0 跳过。
- 真实本地 D1 专项：同 12 个用例，12 通过，0 失败、0 跳过。通过 Wrangler 的本地 workerd/D1 binding 执行，不是用 SQLite mock 冒充 D1；未连接 Cloudflare 账号或远程数据库。
- 收尾补充第 11 例的源工时退回断言后，SQLite、D1 各定向复测 1 个用例，均通过。**共 12 个不同用例，26 次执行，不能算作 26 个不同用例。**
- 最终 `tsc --noEmit` 与本批 9 个文件的 Prettier check 均 exit 0。源码已冻结，生产构建及项目全量回归由根任务另行执行。
- Windows / Node.js v24.13.0；每轮使用临时目录、独立合成公司/用户、独立数据库及合成会话密钥。没有调用外部服务、发消息、改生产数据库或重启 3108。

原始日志及机器可读结果见 [backend-results.json](backend-results.json) 和 [backend/](backend/)。初轮整套日志在最后两处收尾之前产生：mobile 行投影补了显式类型，第 11 例补了源状态版本断言；最终类型检查和两种数据库定向日志对应终版。其余业务源码未发生后续改变。

## 已实现契约

`GET /api/hr/leave-management?view=conflicts&companyId=...&sourceType=leave|timesheet&sourceId=...&page=1&pageSize=20`

返回 `source`、`items`、`total`、`page`、`pageSize`、`pages`、`checkedAt`。每页默认 20、最多 50，页码 1–100000。稳定按业务日期、创建时间、ID 倒序。只列出与源记录冲突的**已批准**对方记录；源记录可以处于原权限可读取的任何状态。

源和条目共有 `recordType/id/personId/personName/status/version/startOn/endOn/intervals/canOpenRecord`。区间以分钟表示，未知时间为 null。完整类型在 [leave-management.ts](../../src/config/hr/leave-management.ts)。

- `canOpenRecord=true` 的请假记录另有 `detailScope=mine|review`、请假类型及适用的已冻结政策名、单位和分钟数。精确详情使用 `/api/hr/mobile/leave?companyId=...&scope=...&id=...`，保留原有 mine/review 权限与返回结构。
- `canOpenRecord=true` 的工时记录另有 normal/OT 分钟和工地字段。精确详情使用 `/api/hr/mobile/timesheets?companyId=...&id=...`，保留原权限和返回结构；有 id 且没有 month 参数时不隐式限定本月。显式 month/status/personId 仍参与过滤。
- 不可完整读取的工时只返回最小身份、日期、区间、状态及版本摘要，省略分钟总量和工地。不可完整读取的请假采用通用 leave 类型标识，不返回病假类别、政策名、单位、扣额、原因或整个长假范围；日期与区间限制为源工时的冲突当日。
- 任何冲突响应均无请假原因、审核理由、余额或工资。摘要能看到关联 ID 不代表能打开完整详情；详情接口每次重新授权，不能用这个 ID 绕过原权限。
- 工时逐行增加 `canEdit/canSubmit/canApprove/canReject/canVoid`，由现有角色权限、状态和对应日期/工地派工共同决定。既有 `time.void` 等写命令和事务守卫保持不变；这些前端提示不是写操作的授权替代品。

未授权、异租户、错误类型或不存在的源统一为 404；已失效成员为 403；查询过程中检测到源版本改变为 409。精确列表查询的合法 scope 内找不到记录则返回空列表；调用无权使用的 review scope 仍为 403。API 延续 `private, no-store`。

## 逐用例证据

测试源：[tests/hr-leave-conflicts.test.ts](../../tests/hr-leave-conflicts.test.ts)。每行均在 SQLite 与本地 D1 执行；精确英文标题、位置、日志和 SHA-256 在 JSON 中。

| ID  | 验证内容                        | 实际断言边界                                                                                                                                                                                                  |
| --- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C01 | 本人源与批准守卫一致            | 同一冲突使原批准预检拒绝；返回精确 ID；摘要不含原因、余额、私有工时备注；ID 查询可定位非本月工时。                                                                                                            |
| C02 | 指定 employee/caseworker 审批人 | 可以读取其已指派请假源；无工时权限时只有摘要；把对方工时当源仍拒绝；精确工时读取仍受原权限限制。                                                                                                              |
| C03 | 财务与长病假隐私                | 财务通过自己可读的工时看到冲突当日；不返回病假类别、政策或其余长假日期；无法把该请假当源或进入完整 review。                                                                                                   |
| C04 | 指定财务审批人                  | 同时保留既有工时读取范围；不因此获得工时审批/作废能力或无关请假的读取权限。                                                                                                                                   |
| C05 | 跨公司与身份变更                | 跨公司、未被指派的请假、停用成员、旧 ctx、员工绑定切换都不能继续读取原授权源。                                                                                                                                |
| C06 | 工头完整日期与工地范围          | 请假源需整个申请日期范围有其派工；其他工地工时仅摘要；精确读取仍不可达；缩短派工后源与 review 列表撤权。                                                                                                      |
| C07 | 半开区间与未知时间              | 09:00–13:00 与 13:00–17:00 不冲突；真实重叠冲突；正分钟、未知时段保守按全天；两个查询方向均验证。                                                                                                             |
| C08 | 零分钟与旧单                    | 零 normal/OT 分钟不冲突；旧整日假覆盖完整日期；23:00–24:00 的 OT 仍与旧整日假冲突。                                                                                                                           |
| C09 | 分页与精确 ID                   | 23 条实际批准工时跨两页 20+3，无重复、无遗漏；首 20 条之外记录可精确定位；显式错误月份/不存在 ID 返回空；越界页为空、pageSize 51 拒绝。                                                                       |
| C10 | 动作能力与实际写命令            | 状态、time.write/time.approve、有效日期派工共同限制动作；无权作废的真实命令拒绝；有效作废后刷新冲突消失；派工失效后读仍可用但写能力为 false，真实写也拒绝。                                                   |
| C11 | 状态与版本刷新                  | 对方请假 pending→approved 后重查由 0 变 1，版本更新；补测源工时 submitted→rejected 后重查显示新状态/version 3，同时仍列出已批准请假冲突。                                                                     |
| C12 | 真实认证路由处理器              | 用隔离 DB 中的有效 BetterAuth 会话和签名 cookie 直接调用真实 GET handler；匿名 401、授权 200、private/no-store、财务摘要脱敏、精确工时可读、无权请假 403、停用成员后 403。此用例不是浏览器或 TCP 端到端测试。 |

## 复用与安全复核

`leave-attendance.ts` 只导出既有 `conflictingLeave` / `conflictingAttendance` 谓词，冲突查询与批准守卫使用同一段 SQL；未另写第二套区间规则。请假读取范围提取到现有 scope 模块，工时读取/日期派工提取到 `time-access.ts`，同时由原列表和冲突服务复用，避免模块循环。

冲突服务在查询前后调用 `current(ctx)` 重验当前成员、角色及绑定，并再次检查源可读性和源版本。查询均参数化，不引入外部网络、密钥或写入。另一名代理独立只读复核未发现可触发的 HIGH/MEDIUM 权限旁路；这不是渗透测试或无限制安全保证。

## 明确未据此验收的内容

- 源版本在一次查询**中途**改变的 409 分支、目标授权在中途撤回的竞态未注入故障做确定性并发测试。已实际验证的是请求间撤权、绑定变更、目标状态变化及源状态版本刷新；中途重验仅静态核对实现。
- count 与分页数据使用多次只读查询，不承诺跨查询的数据库快照一致性；`checkedAt` 是响应检查时刻，不是快照标识。变化后应重新查询；后续操作继续使用原版本与事务守卫。
- 本批没有增加批准假期的撤销/额度回退、流程修复、M2 算薪或自动冲突消解。原来允许保存草稿/原始打卡，最终批准相互排斥的规则不变。
- 不以本批测试总数证明所有 HR 要求、安卓交互或桌面界面通过。UI、真实服务 HTTP 和最终生产构建另见根任务证据。

## 修改文件

业务/契约：`src/config/hr/leave-management.ts`、`src/modules/hr/leave-attendance.ts`、`src/modules/hr/leave-management/index.ts`、`src/modules/hr/leave-management/scope.ts`、新 `src/modules/hr/leave-management/conflicts.ts`、`src/modules/hr/leave.ts`、`src/modules/hr/mobile.ts`、新 `src/modules/hr/time-access.ts`。

测试：新 `tests/hr-leave-conflicts.test.ts`。本批无 schema/migration、UI、Android 或消息文件修改。上述文件均已格式化；最终文件哈希记录在 JSON。
