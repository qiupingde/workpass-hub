# Android C2 提交前安全审查

遵循仓库 `.claude/skills/security-scan/SKILL.md` 及 `references/checklist.md`。本轮 Android 仅添加在线排班来源、日期控制及历史读取；保留既有考勤与批量工时能力。2026-10-27 确定性扫描当时的全部工作区 72 个变更文件，结果 clean。主任务仍须在所有文件冻结、证据格式化后重跑最终扫描。

| 级别 | 位置                              | 结论                                                                                                                  |
| ---- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 通过 | 以下 19 个 Android 新增或修改文件 | 扫描通过；未发现可达 HIGH / MEDIUM 问题。最终 candidate5 的六组中英文 UI、123 × 2 JVM 及 5 项 Keystore/会话仪器通过。 |

## 逐文件覆盖

| 文件（相对 mobile/android）                                                   | 核查内容                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| README.md                                                                     | 0.6.0 的实际通过、三次测试失败和模拟器限制分开；旧 APK 和证据不覆盖。                                                                                                                                                                                               |
| app/build.gradle.kts                                                          | 仅版本号 0.6.0 / 7；未增加付费依赖、权限或发行签名。                                                                                                                                                                                                                |
| app/src/main/java/com/workpasshub/android/data/Roster.kt                      | 所有新调用为既有 Cookie/HTTPS 客户端的 GET；公司、人员、日期、精确 ID 作为 URL 参数编码。只允许 assignment/plan_item 来源类型；精确快照查询不附当前月份；核验返回人员/日期/ID。历史解析不回填当前来源，实际证据标签与排班来源分开。                                 |
| app/src/main/java/com/workpasshub/android/data/Scheduling.kt                  | 新来源/日控字段均可选，旧 JSON 不生成不存在的当前事实。                                                                                                                                                                                                             |
| app/src/main/java/com/workpasshub/android/data/attendance/AttendanceModels.kt | 新日来源/日控字段可选；原始事件及离线队列结构未改变。                                                                                                                                                                                                               |
| app/src/main/java/com/workpasshub/android/ui/roster/RosterController.kt       | server/user/company/成员绑定/角色/权限 与 generation 双重检查；取消旧任务；403/404 清父子详情及历史，通知上层清班次/考勤父页缓存；401 仍全局退出。无权限来源不请求详情，unknown recordType 不成链接。分页缩水最多一次校正。来源、历史不写入本地持久缓存或考勤队列。 |
| app/src/main/java/com/workpasshub/android/ui/roster/RosterComponents.kt       | Compose Text 纯文本渲染；未知代码泛化提示，字段不能成为 HTML/命令/链接。锁说明不声称工时批准或阻止原始打卡；历史来源单独标为保存时。                                                                                                                                |
| app/src/main/java/com/workpasshub/android/ui/roster/RosterScreen.kt           | 只读人员/日来源，不显示团队管理入口；outside_scope 隐藏详情。历史不重放保存时的写权限，精确点击仍需服务端当次鉴权。                                                                                                                                                 |
| app/src/main/java/com/workpasshub/android/ui/AttendanceController.kt          | 新 latestCalculation 仅在线精确读取，先清旧结果，核验 id/person/date；403/404 沿既有清数据路径。                                                                                                                                                                    |
| app/src/main/java/com/workpasshub/android/ui/AttendanceDetails.kt             | 现有 canSave/canCreateDrafts 操作保持服务端能力控制；sourceCurrent 缺失不推断有效性。                                                                                                                                                                               |
| app/src/main/java/com/workpasshub/android/ui/AttendanceScreen.kt              | 只传递模型连接新入口；未改变原打卡、补卡、附件能力。                                                                                                                                                                                                                |
| app/src/main/java/com/workpasshub/android/ui/SchedulePreviewCard.kt           | 原始证据/手工模拟各自标识；优先保存的 effectiveRule，旧数据回退只能来自同份历史 JSON 的 shift；不重新算权威分钟。                                                                                                                                                   |
| app/src/main/java/com/workpasshub/android/ui/ScheduleScreen.kt                | 授权日才有当前来源入口，outside_scope 不渲染来源；独立历史入口按当次历史权限读取，旧模拟入口和查询范围保留。                                                                                                                                                        |
| app/src/main/java/com/workpasshub/android/ui/WorkPassApp.kt                   | 独立临时来源页只在有登录 bootstrap 时显示。                                                                                                                                                                                                                         |
| app/src/main/java/com/workpasshub/android/ui/WorkPassViewModel.kt             | 登录失效、换公司、退出、重新 bootstrap 和主导航均清来源状态；撤权回调同时清被覆盖的父页缓存。                                                                                                                                                                       |
| app/src/test/java/com/workpasshub/android/RosterContractTest.kt               | 新 23 项协议/隔离负测仅 loopback 合成响应；测试不含真实人员和凭据。                                                                                                                                                                                                 |
| app/src/androidTest/java/com/workpasshub/android/LiveRosterQaTest.kt          | 仪器仅显式 roster=true；合成案例 ID 文件不进入 release；业务阶段只 GET 与模拟/计算预览，不发布计划、写真实考勤或工资。                                                                                                                                              |
| qa/run-c2-local.ps1                                                           | 固定 localhost:3108 与本任务模拟器；私有账号参数不打印；network 使用自有 loopback TCP 代理，停止代理可关闭已有 keep-alive；finally 恢复直连并关闭自有代理。命令参数单引号封装且拒引号输入，未用用户输入拼接服务端 shell。                                           |

## 已修正的边界

审查时补充了来源详情撤权后清父页缓存，避免返回仍看到此前的班次或考勤详情；同时 outside_scope 即使带旧能力字段也禁止当前来源及自动 latest 请求；历史列表按人员/日期独立重新鉴权，不以当前跨夜规则不可读阻断旧白天记录，精确读取仍检查服务端当次授权。对应 JVM 负测纳入本批 23 项。没有弱化 401 或服务端权限检查。

最终六组真实 UI 已归档，主/测试 APK 哈希见 apk.json。50 张图片均为合成公司数据；公开文本对私有 fixture 中的密码、邮箱、Cookie 逐项扫描，无匹配。只有本机自有代理被关闭，adb reverse 已恢复 3108 直连。本报告不声称实体手机或生产环境通过。

## 本轮网络代理追加复核

| 文件                      | 直接检查结果                                                                                                                                                                                                                                                                 |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| qa/read-network-proxy.cjs | 只接受 3113–3199 数字端口；bind 固定 127.0.0.1，目的固定 127.0.0.1:3108；只 pipe 透明字节，不解析/持久化/打印 HTTP body、Cookie、认证参数；日志仅 ready 端口与 error.code；socket close/error 销毁对端。                                                                     |
| qa/run-c2-local.ps1       | 从空闲候选端口选择；若竞争占用且自身进程启动失败即报错，不终止未知进程。Start-Process Hidden；只持有自身代理/adb process 对象并据其 PID 结束；finally 恢复直接 adb reverse 与停止自有代理。网络通过判据来自 App 刷新错误与详情清空、恢复后同 ID 成功，而非仅主机命令退出码。 |

归档时确定性全工作区扫描 263 个变更文件，结果 clean，原始输出见 [security-scan-final.txt](logs/security-scan-final.txt)；主任务在最终统一格式化后仍会再执行提交扫描。当前移动范围 manual diff 共 19 文件均检查。Cookie、Keystore、禁备份配置未放宽，新来源与历史不写离线事件队列；历史保存时 can\* 不作为写入授权。外部服务/新依赖/付费 SDK 未增加。
