# C3-A Android 最终安全复核

日期：2026-10-27。基于仓库 `.claude/skills/security-scan/SKILL.md` 与 `references/checklist.md`，仅审查本代理拥有的 `mobile/**` 本批变更。服务端、Web 与最终 staging 扫描由根代理负责。

扫描通过。最终 mobile 变更逐文件手工复核未发现剩余可到达的 HIGH / MEDIUM。真实 UI 证据与版本边界见 [README](README.md)，不以扫描代替业务验收。

| 级别  | 位置                             | 问题                                                 | 修复建议                        |
| ----- | -------------------------------- | ---------------------------------------------------- | ------------------------------- |
| clean | 本批 22 个 Android 变更/新增文件 | 未见剩余 HIGH / MEDIUM；以下恢复与竞态问题已修并复测 | 可由根代理完成最终 staging 扫描 |

确定性 worktree 扫描日志留本机 ignored work；最终整批与 staging 扫描由根代理独立归档。本报告仅对 mobile 文件作手工判断，不声称其他代理代码已经由本代理逐行复核。

## 已核查边界

- 原始工时单、C1 原子单元、考勤生成草稿全部仍由服务端旧端点处理。手机不计算全公司总数、不批准例外、不通过未知代码绕过阻止。
- 线上已发送请求才写入独立 Keystore 加密信封；端点/动作有限白名单。账户、服务、公司、成员、员工绑定、角色和权限均参与身份摘要及 AES-GCM 关联数据；恢复只允许当前相同身份。
- 请求未知时不得换载荷、补授权后沿用旧键或从 consumed 推断本次成功。缺回执按原请求重放，401/403 隐藏但保留加密信封。确知原子未提交的 400/409/422 才清原信封，不自动替换意图。
- 生成工时与提交/批准保持不同结果；批量 HTTP 200 blocked 不作为成功，重新评估会读取服务端最新 header/unit/inputHash。成功 workLimitWarnings 显示已完成，不重复执行。
- 当前来源变化/撤权返回后清敏感内容；延迟响应经过 generation 和完整身份检查。本轮另修复累计刷新配置失败时仍留旧“当前累计”的显示：开始刷新即清旧值，有针对性回归。
- `AndroidManifest.xml`（未变）设置 allowBackup=false / fullBackupContent=false；`data_extraction_rules.xml`（未变）排除 cloud-backup 和 device-transfer 的 root/file/database/sharedpref/external。新 journal 在 app 私有 files 下自动受保护。没有新增文件分享或导出 provider。
- 新代码没有动态 SQL、HTML/WebView、shell、外部 URL 导航、上传或下载入口。HTTP 仍沿 WorkPassApi 的 HTTPS 发布限制、禁止重定向、Cookie/Origin 和 locale 头；不向外部域发送凭据。

## 逐文件覆盖

| 文件                                                                                           | 检查内容                                                                                                           | 结果       |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------- |
| `mobile/android/README.md`                                                                     | 本轮未实测与历史已实测分开，契约链接，不将编译称作实际 UI 通过。                                                   | 已读，通过 |
| `mobile/android/app/build.gradle.kts`                                                          | 仅版本升级 0.7.0/code8，无新增付费依赖或安装脚本。                                                                 | 已读，通过 |
| `mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveWorkLimitQaTest.kt`       | 仅显式启用本地合成 fixture；Keystore 测试只删 UUID 测试 cache；真实 UI 只输出结果/哈希，无账号正文。               | 已读，通过 |
| `mobile/android/app/src/androidTest/java/com/workpasshub/android/WorkLimitJournalTest.kt`      | 仅显式启用本地合成 fixture；Keystore 测试只删 UUID 测试 cache；真实 UI 只输出结果/哈希，无账号正文。               | 已读，通过 |
| `mobile/android/app/src/main/java/com/workpasshub/android/data/timebatch/TimeBatchModels.kt`   | 业务入口及原有权限 can\* 保留，固定内部调用，中文/英文纯文本；不添加外部网络、存储或授权能力。                     | 已读，通过 |
| `mobile/android/app/src/main/java/com/workpasshub/android/data/worklimit/LimitJournal.kt`      | 不可变信封、端点白名单、256 KiB 限制、AES-GCM AAD、AtomicFile 原子写和精确清理、身份分区；不保存凭据。             | 已读，通过 |
| `mobile/android/app/src/main/java/com/workpasshub/android/data/worklimit/WorkLimits.kt`        | 独立摘要 DTO、不从列表授予操作、精确详情与 action/data 映射、旧字段 optional 兼容、警告成功语义。                  | 已读，通过 |
| `mobile/android/app/src/main/java/com/workpasshub/android/ui/AttendanceController.kt`          | 业务入口及原有权限 can\* 保留，固定内部调用，中文/英文纯文本；不添加外部网络、存储或授权能力。                     | 已读，通过 |
| `mobile/android/app/src/main/java/com/workpasshub/android/ui/ConflictController.kt`            | 业务入口及原有权限 can\* 保留，固定内部调用，中文/英文纯文本；不添加外部网络、存储或授权能力。                     | 已读，通过 |
| `mobile/android/app/src/main/java/com/workpasshub/android/ui/TimeEditor.kt`                    | 业务入口及原有权限 can\* 保留，固定内部调用，中文/英文纯文本；不添加外部网络、存储或授权能力。                     | 已读，通过 |
| `mobile/android/app/src/main/java/com/workpasshub/android/ui/WorkPassApp.kt`                   | 业务入口及原有权限 can\* 保留，固定内部调用，中文/英文纯文本；不添加外部网络、存储或授权能力。                     | 已读，通过 |
| `mobile/android/app/src/main/java/com/workpasshub/android/ui/WorkPassViewModel.kt`             | 退出/公司切换清状态与取消请求、原动作精确输入及新执行键、保留旧 reject 流程、成功回调重读。                        | 已读，通过 |
| `mobile/android/app/src/main/java/com/workpasshub/android/ui/timebatch/BatchDetailScreen.kt`   | 业务入口及原有权限 can\* 保留，固定内部调用，中文/英文纯文本；不添加外部网络、存储或授权能力。                     | 已读，通过 |
| `mobile/android/app/src/main/java/com/workpasshub/android/ui/timebatch/TimeBatchController.kt` | 已知 blocked 结果后精确重读 header/unit/hash、只明确预览不执行、旧 encrypted journal 保留。                        | 已读，通过 |
| `mobile/android/app/src/main/java/com/workpasshub/android/ui/timebatch/TimeBatchScreen.kt`     | 业务入口及原有权限 can\* 保留，固定内部调用，中文/英文纯文本；不添加外部网络、存储或授权能力。                     | 已读，通过 |
| `mobile/android/app/src/main/java/com/workpasshub/android/ui/worklimit/WorkLimitController.kt` | generation/身份检查、撤权清理、401 会话失效、原请求重放、未找到回执不代表失败、原子单元授权、来源重查。            | 已读，通过 |
| `mobile/android/app/src/main/java/com/workpasshub/android/ui/worklimit/WorkLimitScreen.kt`     | Compose 纯文本、服务端 can\* 控制、只读累计不提供跨工地明细、申请与工时审批分开、已执行警告不重试。                | 已读，通过 |
| `mobile/android/app/src/test/java/com/workpasshub/android/TimeBatchTest.kt`                    | loopback MockWebServer 合成数据，覆盖篡改/撤权/未知结果/并发响应边界；没有线上账号。                               | 已读，通过 |
| `mobile/android/app/src/test/java/com/workpasshub/android/WorkLimitContractTest.kt`            | loopback MockWebServer 合成数据，覆盖篡改/撤权/未知结果/并发响应边界；没有线上账号。                               | 已读，通过 |
| `mobile/android/qa/c3-drop-response-proxy.cjs`                                                 | 只绑定 127.0.0.1、目的固定 3108、公司+动作+路径匹配后只截一次成功响应；请求/响应大小上限，仅记录哈希。             | 已读，通过 |
| `mobile/android/qa/run-c3-local.ps1`                                                           | 只本机 3108 和模拟器、私有参数不输出、空闲代理端口、仅结束本次创建 PID、finally 恢复 adb reverse；只拉本场景证据。 | 已读，通过 |

## 后续必要边界修复与脚本

- 解析失败的 HTTP 409 不再当明确业务拒绝删除 journal：保留原请求并提示未知，新增模拟传输测试通过；合法业务 400/409/422 的明确未提交处理不变。
- `LiveLegacyWorkLimitQaTest.kt` 仅使用旧 0.6.0 已存在的 UI/API 符号，实际包版本强断言 0.6.0，验证旧 APK 被服务端阻止且精确原单仍草稿；不调用 C3 控制器、不绕过服务端。

## 最终增补与证据

- `LiveLegacyWorkLimitQaTest.kt` 为第 22 个已覆盖文件：版本强断言 0.6.0，仅本机合成账号/精确单据，不使用新版控制器替旧 APK 执行；两语真实拒绝证据均已保存。
- `LimitJournal.kt` 改为 companion 中的进程共享锁，所有实例的 read/check/write/clear 串行；重入读取不会死锁，不同请求不能替换未知信封。`WorkLimitJournalTest.kt` 真实 Keystore 4/4，其中双实例 12 轮竞争恰一胜、错误 clear 不删胜者。另一 backend agent 独立只读复核未发现 HIGH/MEDIUM。它不提供跨进程文件锁；当前 Manifest 没有独立进程写入者。
- 解析失败的错误 body 不被当作明确业务拒绝清理信封；新增 JVM 用例通过。合法 400/409/422 的确定未提交处理保持原规则；401/403 保留但隐藏，未知回执不换载荷和 key。
- `run-c3-local.ps1` 与 `c3-drop-response-proxy.cjs` 的最终逻辑已复核：明确 127.0.0.1:3108、emulator 前置检查，空闲端口，隐藏启动，仅终止自己 PID，finally 恢复直连；不记录 cookie/password/body，仅动作与 SHA。旧 `read-network-proxy.cjs` 固定 loopback/upstream，本批只复用不修改。真实双语 TCP 测试后直连已恢复，代理端口无残留监听。
- 最终锁修复 APK 的独立恢复主链再次通过：请求 SHA、密钥编号 SHA、上游目标 SHA 与重启后结果一致。见 [最终恢复哈希](proofs/lost-response-proof-check-final-recover.json)。候选中文恢复另保留，不替代最终修复验证。
- 13 项最终只读 HTTP 辅助验证无权 site 和跨 company 精确 ID 均被拒，聚合不含隐藏来源 ID，员工不能打开批次管理。UI 的只读累计/未知配置/公司清空与 JVM 的 401/403、改绑和迟到响应均有独立证据。
- 公共归档已逐文件检查不包含私有 fixture 的实际密码、Cookie；不复制 params/private-fixture 或原请求正文。PNG 为合成公司/人员界面，非真实员工记录。该扫描不解释为承诺任何格式都绝无敏感内容，最终 staged 扫描仍由根代理执行。
- 已知低级显示边界：考勤派生备注沿用后端保存的结构化 JSON，结果卡纯文本展示，不可执行，未出现跨权限内容。未将其扩展为后端数据改写任务。

最终证据：152 个不同 JVM × 2、Keystore 4/4、真实业务阶段 28/28；最后 APK 的范围与 candidate1/2/4 配对分别记录在 [逐次结果](ui-attempts.json)。发布签名和实体设备未验收，不影响上述本机边界结论。
