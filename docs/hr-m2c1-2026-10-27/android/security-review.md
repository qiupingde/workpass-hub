# M2-C1 Android 提交前审查

按 `.claude/skills/security-scan/SKILL.md` 和 `references/checklist.md` 审查本批 mobile 变更。范围是新增批次客户端与触及的既有代码；后端事务和权限实现由独立后端审查覆盖。结果：没有发现本批可复现的 HIGH / MEDIUM 问题。

| 级别  | 位置                                | 结论                                                                          | 处理                                 |
| ----- | ----------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------ |
| clean | 本批 mobile 代码、QA 脚本和公开证据 | 未发现凭据泄露、任意外部 URL、越权执行入口或将 unknown/blocked 当成成功的路径 | 扫描通过；最终统一扫描由根任务再运行 |

## 逐文件覆盖

以下路径均相对于 `mobile/android/`，包括所有本批新增文件和已有文件变更。

| 文件                                                                              | 实际检查                                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `README.md`                                                                       | 区分输入草稿、已生成工时、提交、批准；未知请求不是离线审批；私有参数不提交                                                                                                                                                            |
| `app/build.gradle.kts`                                                            | 仅版本变为 0.5.0 / 6；未引入新依赖或生产签名秘密                                                                                                                                                                                      |
| `app/src/main/java/com/workpasshub/android/data/attendance/AttendanceCrypto.kt`   | 允许独立 alias，默认仍保持原考勤 alias；AES-GCM 及 Android Keystore 行为不变                                                                                                                                                          |
| `app/src/main/java/com/workpasshub/android/data/timebatch/BatchCommandJournal.kt` | server/user/company 分隔哈希命名；AAD 与身份校验；原请求 256 KiB 上限；AtomicFile 写入；原请求未确认不能覆盖；损坏不静默删除；清除需原信封相等                                                                                        |
| `app/src/main/java/com/workpasshub/android/data/timebatch/TimeBatchApi.kt`        | 固定同源端点，统一认证/Origin/超时与取消；参数编码，无任意 URL 或原生 shell                                                                                                                                                           |
| `app/src/main/java/com/workpasshub/android/data/timebatch/TimeBatchModels.kt`     | 不可读条目不补造姓名或输入；空模板与显式 0 分开；完整时段分钟校验；结果必须同批次/单元/阶段且 outcome 已知；blocked 不可含成功目标                                                                                                    |
| `app/src/main/java/com/workpasshub/android/ui/timebatch/TimeBatchController.kt`   | 入口 time.write + 服务端配置；每轮 preview POST 新版本/新键，GET 不推进；原请求先持久再传输；未知网络/5xx 保留；明确 400/409/422按契约清尝试并刷新；401 清会话、403/404 清敏感视图；公司/账号变化 generation 隔离和取消；精确 ID 重读 |
| `app/src/main/java/com/workpasshub/android/ui/timebatch/TimeBatchScreen.kt`       | 状态与能力决定入口；当前公司清楚展示；server draft 不冒充本机批次；恢复按钮不显示原敏感载荷；Compose Text 不解释 HTML                                                                                                                 |
| `app/src/main/java/com/workpasshub/android/ui/timebatch/BatchDetailScreen.kt`     | 只依逐项 can\*；未授权行隐藏资料；确认单元原子性和整批部分成功；纵向操作按钮；取消保留已生成工时，无批准或工资动作                                                                                                                    |
| `app/src/main/java/com/workpasshub/android/ui/timebatch/BatchEditors.kt`          | 未提交编辑明确提示；只选字段覆盖，空对象恢复继承；保存原单经既有表单，修改后显式刷新目标版本                                                                                                                                          |
| `app/src/main/java/com/workpasshub/android/ui/timebatch/BatchLabels.kt`           | 中英业务状态、错误与结果语义，无秘密、动态 HTML 或外链                                                                                                                                                                                |
| `app/src/main/java/com/workpasshub/android/ui/TimeEditor.kt`                      | 备注长度上限与后端 4000 对齐；原版本与幂等提交路径不变                                                                                                                                                                                |
| `app/src/main/java/com/workpasshub/android/ui/WorkPassApp.kt`                     | 首页与工时入口仅 time.write；批次与既有原单编辑路由配合，不加员工写权限                                                                                                                                                               |
| `app/src/main/java/com/workpasshub/android/ui/WorkPassViewModel.kt`               | 注销、公司切换、会话过期、导航和 bootstrap 更新清控制器并取消旧请求；不跨身份应用旧结果                                                                                                                                               |
| `app/src/test/java/com/workpasshub/android/TimeBatchTest.kt`                      | 17 项测试，覆盖选择/空值/DTO/结果校验、106 人游标、丢响应/无回执、账号/公司隔离、401/403、409刷新；MockWebServer 明确 loopback                                                                                                        |
| `app/src/androidTest/java/com/workpasshub/android/BatchJournalPersistenceTest.kt` | 真 Keystore 加密、重开、异账号/公司/server 不可读取；复制 ciphertext AAD失败；损坏文件不覆盖；只删除自身随机 cache 子目录                                                                                                             |
| `app/src/androidTest/java/com/workpasshub/android/LiveTimeBatchQaTest.kt`         | 显式启用专用 fixture；无硬编码密码；真实业务写入仅 QA 公司；故障准备通过正常 API；原 ID 保留；无批量批准                                                                                                                              |
| `qa/drop-response-proxy.cjs`                                                      | 只绑定 127.0.0.1:3112、上游固定 127.0.0.1:3108；原请求不变；只记录哈希/计数/合成 ID；不落 Cookie/body；真实 committed 后才截断                                                                                                        |
| `qa/run-c1-local.ps1`                                                             | 仅指定 emulator 与本地地址；不打印带凭据命令；引号校验；隐藏进程；占用端口不替换；finally 关闭自身 PID、恢复 adb reverse；不清 App 数据、不操作后端                                                                                   |

## 验证与边界

真实服务恢复两轮各比较原键、原 body 和目标 ID/版本三个 SHA256；均一致。实际 blocked 单元没有目标，其他单元结果保留。401/403 后原未知请求保留但不向另一身份重放；公司切换在途取消和其他账号拒读由 JVM 与真实 Keystore 测试分别覆盖。

基线 manifest 的 `allowBackup=false`、`fullBackupContent=false` 和 data-extraction-rules 对 cloud/device transfer 全域排除继续生效；新信封在私有 filesDir，不写外部存储。公开截图只来自合成 QA 屏幕；公开文本已与私有 fixture 中 email/password/cookie/token 值作精确泄露检查，未发现命中。

首次脚本安全扫描因 Windows GBK 解码失败，保留日志；设置该 Python 进程 UTF-8 后通过（`logs/security-scan-worktree-utf8.txt`）。没有降低 App HTTPS 限制、服务端权限或限流来通过测试。扫描运行时共享仓库仍有其他代理的变更，因此扫描文件数是当时全仓工作树，不等于本表的 19 个 mobile 文件。
