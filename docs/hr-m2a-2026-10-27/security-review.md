# M2-A 提交前人工安全审查

日期：2026-10-27。基线：`b3046c6f756f64c6116ffcb420a6af6454f004c3`。范围是 `git diff HEAD` 以及本批未跟踪的 Web、服务端、迁移、测试和 Android 源码；本轮只读源文件，仅新增本报告。

按仓库 [security-scan 技能](../../.claude/skills/security-scan/SKILL.md) 与 [漏洞检查清单](../../.claude/skills/security-scan/references/checklist.md) 完成人工 diff 审查。**人工审查通过：未发现已追踪到可利用路径的 HIGH 或 MEDIUM。** 自动 secrets/ignore 扫描由根任务独立执行，本报告不替代其结果，也未运行提交操作。

| 级别       | 位置                                                                     | 问题或结论                                                                                                                                                                                                                               | 建议                                                                                                                |
| ---------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| HIGH       | 本批审查范围                                                             | 0 项确认发现                                                                                                                                                                                                                             | 无本级提交阻断项                                                                                                    |
| MEDIUM     | 本批审查范围                                                             | 0 项确认发现                                                                                                                                                                                                                             | 未把理论竞态、缺少全覆盖测试直接升级为漏洞                                                                          |
| LOW / 边界 | `src/modules/hr/scheduling/reads.ts:140`、`:226`、`:255`、`:350`、`:392` | 列表多次读取不是统一事务读快照。请求开始时已获派工授权，若 HR 恰在查询之间改变派工，同一在途响应可能保留先前读取的范围；末尾 `current()` 重验成员/绑定而不重读全部派工集合。未复现撤权完成后新请求仍越权，亦无跨公司或写入授权旁路证据。 | 若产品以后要求在途撤权也立即失效，可统一读取快照或在返回前重新过滤派工；当前保留为并发可见性边界，不据此判 MEDIUM。 |

## 已追踪的授权与写入路径

- `/api/hr/scheduling` GET 必经 `authenticatedUser()`、`getContext()`；POST 使用 `authenticatedUser(request, true)`，复用 Origin / Sec-Fetch-Site 检查及每用户写限流，要求 JSON，流式读取限制 128 KiB。没有通过 GET 改状态的入口。原生客户端允许无 Origin，并不等于浏览器跨站表单可绕过 JSON 和 Origin 检查。
- `schedule.manage` 仅加入 admin / HR。维护命令与快照保存均在服务端重验当前成员，再检查该权限；客户端按钮和 `canSaveSnapshot` 不是授权依据。人员、班次、安排、快照均带公司条件；外公司 ID 不进入后续写入。
- 员工以当前绑定 `personId` 为范围；工头读取用本人负责的日期派工，月中人员不会靠月初规则误放宽。跨夜预览按计划、观察、实际休息的最晚结束分钟检查第二天，快照列表按业务日到 `lastDate` 检查完整范围。
- `persist()` 将 `permissionGuard`、幂等收据、业务写入和审计放在同一 `atomic()` 中。收据按公司保存，并核对 actor / action / payload；不能凭他人的 key 取回结果。安排重叠、替换原版本和人员有效性均在原子执行中守卫，失败不会留下半条替换或孤立收据。
- 发布班次只允许草稿状态和版本匹配；已发布定义的编辑创建新修订，不覆写旧安排引用。取消/替换必须给理由和原版本，不能通过客户端直接指定任意最终状态。
- 快照保存重新计算 fingerprint，并在同一 atomic 中检查安排、班次、人员状态/版本、公司、日历和批准假期集合。调用方不能提交自己的计算桶冒充服务器结果；快照保持 `preview`，没有转为批准工时或工资的路径。

## 数据最小化、注入与输入边界

- 批准假期仅投影 `id/version/date/startMinute/endMinute`，不返回病假类别、政策、余额、原因或审批备注。非维护者的安排理由为空；排班审计 sensitivity 对应 `schedule.manage`，未通过财务 audit.read 放大范围。
- 历史快照响应覆盖 `preview.canSaveSnapshot=false`；没有把保存者当时的管理能力当成读取者的能力。快照中的手动观察时段属于该授权人员/日期的模拟数据，不含会话、密钥或工资金额。
- SQL 使用 Drizzle 参数绑定。`like` 搜索最长 100 字符且范围为授权公司/人员；分页上限 50、页码有界，安排最大 366 日，观察/实际休息各最多 16 段，分钟为有界正长度整数；假期 ID 分批 80，集合守卫通过绑定 JSON 输入，不拼接用户 SQL。
- 新增代码没有用户输入到 shell、文件路径、服务端 URL 抓取、动态 import 或 AI 提示词执行的通路。Web 姓名、班次名、理由、解释均按 React 文本输出，没有新增 `dangerouslySetInnerHTML`。未知解释 code 使用通用文案。
- `errorResponse()` 仍只投影已知应用错误，无数据库错误栈或输入正文回显；成功和失败都使用私有 no-store。新增 DTO 没有服务端配置/密钥导入。

## Web 与 Android 状态隔离

- Web query key 含 userId / companyId；切换用户、公司及人员/月页签会重建相应状态。请求使用可取消 signal，错误及重新拉取时不继续展示旧列表。预览要求返回对应当前完整输入；保存带 fingerprint 和稳定重试 key。403/404 写错误使配置重新鉴权；未发现把旧公司操作重定向到新公司的路径。
- Android `ScheduleController` 同时校验 generation、当前 companyId、返回 personId/month/date；清屏会取消旧 job。403/404 清除人员、月份、草稿和预览，401 沿全局会话退出处理。切公司、退出、导航、修改预览输入都会清除相应状态，迟到响应不能恢复旧公司内容。
- Android 本批只读配置/人员/月安排并调用 `preview`。DTO 刻意不保留快照保存能力，也没有新增 snapshot.save、排班维护或工时/工资写入方法。界面使用 Compose Text，无 WebView/HTML 注入面。现有 Cookie/HTTPS/备份策略未在本批放宽；Gradle 仅更新版本号，没有新依赖或新增权限。
- 已经成功加载的内容不是实时撤回协议：客户端仍需下一次请求发现服务端撤权。这不被描述成“权限一撤销，所有已发送字节立即消失”。

## 迁移、测试与交付证据

- `0004_scheduling.sql` 仅增加三张表及索引/约束，没有修改历史业务行或删除旧表。数据库外键不是跨租户授权的替代品；跨公司拒绝由服务端公司条件和 scoped 读取承担，已追踪该路径。
- 读取了 `tests/hr-scheduling.test.ts`、`tests/hr-scheduling-calculation.test.ts`、本批 `hr-db-push.test.ts` diff、Android `SchedulingContractTest.kt` 和 `LiveSchedulingQaTest.kt`。后端使用临时 SQLite / 本地 workerd；会话签名使用显式合成测试 secret，没有生产认证材料。真实 Android 脚本只允许显式启用的本机 `127.0.0.1:3108` fixture，私有参数从 ignored work 文件读取，不在脚本内硬编码或打印命令。
- QA PowerShell 传入 adb 的参数用单引号包裹并拒绝含单引号的值，未见可由参数打破远程 shell 引号的路径；该脚本是开发机 opt-in 测试工具，不是运行时远程命令接口。
- [后端证据](backend-results.json) 的 19 个最终源文件 SHA-256 已在此次审查中再次全部核对一致。初轮正则大小写测试失败、路由尚未生成的类型检查记录均保留，未将它们删除后宣称首轮全通过。本次审查没有重新跑业务 suite，也不把报告中的测试数代替安全路径追踪。
- 本批没有远端部署、生产迁移、外发通知或新支付行为。没有据模拟排班测试宣称设备考勤、法定工资、DST 真实持续时间或生物识别攻击防御已验收。

## 覆盖文件

服务端/共享配置：`src/modules/hr/scheduling/{index,shared,commands,reads,preview,calculation}.ts`，`src/routes/api/hr/scheduling.ts`，`src/config/hr/{scheduling,permissions}.ts`，`src/modules/hr/core/workspace.ts` 的 sensitivity diff，`src/server/hr/error-localization.ts` 的新增错误映射；依赖调用链追踪至现有 HTTP、context、leave-management/shared 和 atomic helper。

Schema/迁移：`src/config/db/hr-scheduling-schema.ts`，`src/config/db/schema.sqlite.ts` 的导出，`migrations/d1/0004_scheduling.sql`，`UPGRADING.md` 的本批说明。

Web：`src/blocks/hr/scheduling-workspace.tsx`，其目录下全部 13 个组件/查询文件，`src/routes/hr-scheduling.tsx`，员工/工头/HR navigation 的链接 diff，`messages/en.json` / `messages/zh.json` 的本批静态翻译。

Android：`data/Scheduling.kt`、`data/WorkPassApi.kt` diff、`ui/Schedule{Controller,Screen,Simulation,PreviewCard}.kt`、`ui/WorkPassApp.kt` / `ui/WorkPassViewModel.kt` diff、两个 scheduling.xml、build.gradle.kts、上述两个新增测试和 `mobile/android/qa/run-m2a-local.ps1`。

残余结论限于本次 diff 和当前可达路径；没有进行生产渗透或高并发负载攻击测试。自动 scanner 完成后，根任务应将其实际结果与本报告一起作为提交检查依据。
