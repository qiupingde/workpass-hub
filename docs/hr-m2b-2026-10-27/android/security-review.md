# M2-B Android 提交前人工审查（工作记录）

范围：本轮 `mobile/android/**` 修改和新增文件。依据 `.claude/skills/security-scan/SKILL.md` 与 `references/checklist.md`，逐项检查注入、权限、状态机、敏感数据、文件处理和固定依赖。此记录不代替根任务对服务端、网页和最终暂存区的审查，也不把尚未运行的真实服务 UI 用例记为通过。

## 已发现并处理

| 级别               | 位置                                             | 问题                                                                                                                | 处理与证据                                                                                                                                                                                                              |
| ------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MEDIUM，已修       | SessionStore / PersistentCookieJar / WorkPassApi | 仅取消请求不能保证迟到 Set-Cookie 不覆盖随后登录的账号；旧 jar 的 clear 也可能删除新 Cookie。                       | 每服务地址会话 epoch；旧 jar 不可读/写/清新会话；旧 HTTP 响应在消费前丢弃。`SessionEpochTest` 两项真实延迟响应/旧 jar 测试通过，见 `foundation-instrument-2.txt`。                                                      |
| 业务边界，联合修复 | 固化 transportMode 的 live 原始事件              | 先前 online 提交未到达服务端，离线多日后原 action 重发可能错误使用新接收时刻。                                      | 客户端不变更 ID、采集时间、载荷或 action；后端以 stale_live_capture 保留待复核。手机 loopback 仪器已验证无回执中断、重新打开加密 DB、相同 event.record 与原载荷重传，且待复核不显示成功。真实配对后端/UI 仍待后续验收。 |
| 业务边界，已修     | LocationEvidence → DTO                           | SDK 捕获成功内部状态为 captured，初版 DTO mapper 只识别 available，可能丢失有效定位；无效年龄时也需保留 mock 信号。 | 同时识别 captured/available；无效坐标/年龄不伪造有效定位，但保留已有 mockReported。JVM DTO 用例通过。                                                                                                                   |
| 协议缺陷，已修     | AttendanceEventInput.fields                      | Kotlin encodeDefaults=false 会省略有默认值但服务端必需的 device.platform，首轮真实服务拒收。                        | 明确输出 platform，新增真实 HTTP wire 对全部必需字段的断言；首轮 4 条原始载荷保持 BLOCKED，后续中英文新轮各 4 条收到真实回执，不重写旧 ID/时间/载荷。                                                                   |
| 业务边界，已修     | Outbox 查询 / 本机状态                           | 长期保留已收回执可能使最早 1000 条查询挡住新的待传记录；休息中不应提供服务端禁止的签退。                            | 查询优先纳入未收妥条目，再取近期回执；显示本机状态明确标为待同步推演，动作同时遵守 can\* 与休息状态。                                                                                                                   |

当前未发现未处理的 HIGH / MEDIUM 手机问题。最终构建、JVM、基础仪器和本批选定真实服务 UI 已通过；根任务仍负责最终暂存区扫描及提交。

## 逐文件覆盖

下列路径均相对于 `mobile/android/`；精确 SHA256 将与最终版本另存清单，避免把中间构建哈希当最终版本。

| 文件                                                             | 人工覆盖与结论                                                                                                                                                                     |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| app/build.gradle.kts                                             | 0.4.0/code5；WorkManager 2.10.5 和测试依赖固定版本，无新增付费 SDK、仓库地址或凭据。                                                                                               |
| app/src/main/AndroidManifest.xml                                 | 仅 INTERNET、网络状态、前台精确/粗略定位与相机；无后台定位授权；备份禁用，release 明文 HTTP 禁止。                                                                                 |
| app/src/main/res/xml/data_extraction_rules.xml                   | root/file/database/sharedpref/external 的云备份、设备迁移均排除，防止携带旧身份密文队列迁移。                                                                                      |
| app/src/main/java/com/workpasshub/android/WorkPassApplication.kt | 单实例队列/身份协调器；原相机 cache 清理仅固定前缀 JPG，不删其他文件。                                                                                                             |
| data/SessionStore.kt                                             | AES-GCM + Keystore；AAD 绑定偏好键；队列上下文 commit 持久化；会话 epoch 阻止旧 CookieJar 写/清新登录；无日志。                                                                    |
| data/WorkPassApi.kt                                              | 根地址校验复用；Origin 和中文/英文头保留；不跟随重定向；上传 3MiB/type 检查；下载有上限；旧会话响应丢弃；错误不会当成功。                                                          |
| data/CancellableTransport.kt                                     | 协程取消实际 Call.cancel；流读取限额，成功/失败均关闭 Response；不打印 body 或 Cookie。                                                                                            |
| data/Models.kt                                                   | 人脸响应把 identityVerification 与 attendance.receipt 分开；matched 不映射打卡成功。                                                                                               |
| data/attendance/AttendanceModels.kt                              | 缺失定位用 null；保留原时间、年龄、mock；显式必需 platform；回执 disposition 与本机状态独立；sourceCurrent 可空且不从 canCreateDrafts 推断；金额/计薪无客户端伪造。                |
| data/attendance/AttendanceApi.kt                                 | 固定同源 HR 路由；company 精确参数与授权 ID 请求；无任意 URL/全量列表绕行。                                                                                                        |
| data/attendance/AttendanceCrypto.kt                              | GCM 随机 IV；AAD 绑定 scope/event/part；认证失败不删除队列或当空成功。                                                                                                             |
| data/attendance/AttendanceOutbox.kt                              | SQL 值参数化；事务持久化后才显示已存本机；固定 ID+payload hash；每人作用域隔离；receipt 也加密；容量/损坏显式失败。                                                                |
| data/attendance/OutboxModels.kt                                  | 禁止脸图、核验会话、embedding、cookie/password/token 等字段递归进入离线载荷；payload 大小限制；401/4xx/5xx 分离。                                                                  |
| data/attendance/OfflineIdentityCache.kt                          | 只保存最后核验的本人、公司、站点/政策；加密保存；按服务器精确恢复；退出清除可恢复身份。                                                                                            |
| location/LocationEvidence.kt                                     | 原采集单调时钟年龄，跨重启不重新计算；非有限数/范围拒绝；不存在的定位不填 0 坐标。                                                                                                 |
| location/ForegroundLocationReader.kt                             | 仅用户动作前台单次读取；超时、有取消、权限撤回处理；不直接无条件复用 lastKnown；保留 Android mock 信号。                                                                           |
| sync/ActiveIdentityCoordinator.kt                                | server/user/company/person 四维 scope + 进程 epoch；切换先取消旧 Job，旧结果不能在新 lease 下发布。                                                                                |
| sync/AttendanceRuntime.kt                                        | WorkData 只有散列 scope，无凭据；每次上传先校验实际 bootstrap 四维身份；旧绑定阻止，401 等待原身份重登；固定 transportMode；逐项 receipt 不把 2xx 当 accepted；并发上传 Mutex。    |
| ui/WorkPassViewModel.kt                                          | 切公司/退出清页面、取消请求和旧控制器；登录代际校验；断网启动仅本人最小缓存；人脸图片仅在线提交失败后清除。                                                                        |
| ui/WorkPassApp.kt                                                | 原生路由及服务端 canRead 入口；无 WebView 或模拟数据分支。                                                                                                                         |
| ui/FaceCaptureScreen.kt                                          | 相机与定位权限明确分步；前台采集在 STOP 时取消；照片不持久化到队列；人脸匹配与考勤接纳文案分开。                                                                                   |
| ui/AttendanceController.kt                                       | 精确详情重新请求；403/404 清敏感详情、站点和动作，409 清旧计算；全局 generation 隔离；补卡 version/fingerprint/idempotency 保留；下载大小与 SHA256 复核后才写用户选择文件。        |
| ui/AttendanceScreen.kt                                           | 本机推演明确非服务端确认；拒绝定位仍可提交原始证据；本人四动作不复用团队身份；权限消失不显示审批动作；原始坐标只在精确授权详情。                                                   |
| ui/AttendanceDetails.kt                                          | 原始/有效值、时间依据和身份核验分开；文件仅用户显式保存，不自动执行或打开；计算显示服务端桶和来源，草稿不自动审批。                                                                |
| ui/SchedulePreviewCard.kt                                        | 依据明确 source.kind 区分真实考勤证据与手动模拟，保留审批边界；已批准人工更正的已知提示中英显示，不把历史 ready 当当前来源有效。                                                   |
| ui/AttendanceCorrections.kt                                      | 原生表单；原因/操作/附件上限；文件 picker 只读选定 URI、限流读取，未保存永久 URI grant；换公司/draft 后丢弃旧选择结果；批准和退回使用服务器 canReview。                            |
| ui/AttendanceLabels.kt                                           | 已知 reason code 中英对应；未知 code 保守提示；服务端错误仅纯 Text 渲染，不当 URL、HTML 或命令。                                                                                   |
| app/src/test/.../AttendanceFoundationTest.kt                     | 13 项 JVM：身份、撤销、最小缓存、时间年龄、不可变载荷、禁止脸图、错误分类和实际取消网络。                                                                                          |
| app/src/test/.../AttendanceContractTest.kt                       | 11 项 JVM：GPS/mock、空定位、四动作推演、版本保留、live 重传、2xx 逐条结果、精确 ID、face 待审、文件限额、完整 HTTP wire 必需字段和历史计算 freshness。                            |
| app/src/androidTest/.../AttendancePersistenceTest.kt             | 独立临时 DB，3 项真实 Keystore/SQLite 持久化、损坏、AAD 隔离；不使用真实业务 DB。                                                                                                  |
| app/src/androidTest/.../AttendanceSyncPersistenceTest.kt         | 6 项 loopback HTTP + 独立 DB，涵盖无回执重开、拒绝、改绑、退出、401、四动作；不是生产服务联调。                                                                                    |
| app/src/androidTest/.../SessionEpochTest.kt                      | 2 项旧 CookieJar / 迟到 HTTP 响应跨账号隔离，独立临时偏好存储。                                                                                                                    |
| app/src/androidTest/.../LiveAttendanceQaTest.kt                  | 必须 attendance=true 的专用本机参数；UI 产生事件，分段强停/断网/恢复；证明文件仅合成事件 ID/time/hash，无密码。中英文新轮均通过，旧失败原始载荷仍留存。                            |
| app/src/androidTest/.../LiveAttendanceCorrectionQaTest.kt        | 专用本机公司；真实 UI 表单与系统文件 picker；附件是 32×32 单色 PNG，非人物照片；独立 HR 审批和服务端读回。中英文通过，英文额外保存来源状态与生成草稿；仪器失败与后续复测分别归档。 |
| app/src/androidTest/.../LiveAttendanceGpsQaTest.kt               | 仅 qemu=1；Android test provider 显式注入合成位置，验证真实 SDK mock=true/age/accuracy 与服务端原始值，不采真实地点；finally 移除 test provider/恢复 shell mock appop。            |
| qa/run-m2b-local.ps1                                             | 固定 localhost3108、指定 emulator-5554 且 qemu 检查；私有参数不回显；shell 参数单引号封装且拒绝内嵌单引号；白名单键；每阶段日志保留失败。                                          |
| README.md                                                        | 区分原始考勤离线队列与工时表离线编辑；声明手机/模拟器/真实服务不同证据范围，无未验收完成承诺。                                                                                     |

## 已运行证据

- `security-scanner-first.txt`：首次 scanner 因 Windows GBK 解码异常失败，不作为通过。
- `security-scanner-utf8.txt`：设置 `PYTHONUTF8=1` 后退出 0，当前整个工作树 99 changed files，no findings；仅手机部分在此记录人工覆盖。
- `foundation-instrument-1.txt`：原始 9 项真实 Android 持久化/loopback 用例通过。
- `foundation-instrument-2.txt`：9 项复测 + 新会话代际 2 项，11/11 通过（Android 36 x86_64 headless emulator）。
- 最终 `m2b-frozen-build.txt`：debug/release APK、83 distinct JVM × 两变体 = 166 次通过、两套 lint 均 0 errors / 29 warnings。新增 4 warnings 相对 M2-A 25 项均是版本/风格提示；未以升级依赖扩本批范围。
- `foundation-instrument-final.txt`：最终业务 APK 的 11/11 通过，4.594 秒。原始失败和中间通过不覆盖、不混作最终证据。
