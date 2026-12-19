# Android 报销草稿撤销：隔离联调

仅使用本机 Vite、独立合成 SQLite 和没有登录账号的安卓模拟器。脚本拒绝覆盖已有测试数据库，测试开始前也会检查模拟器无已登录会话。私有随机凭据与数据库写在忽略提交的 `work/business-journey-20261029/claim-withdraw-live/`，不得用于生产或提交。

从仓库根目录执行 `node --import tsx mobile/android/qa/claim-withdraw-live/setup.ts`，然后单独运行 `node mobile/android/qa/claim-withdraw-live/server.mjs`。服务固定监听 127.0.0.1:3488，确认端口空闲且模拟器 `tcp:3108` 无已有映射后，配置 `adb -s emulator-5554 reverse tcp:3108 tcp:3488`。构建并安装 debug 和 instrumentation 包；设置 `ADB` 与明确的 `ANDROID_SERIAL`，运行 `python mobile/android/qa/claim-withdraw-live/run.py`，然后运行 `python mobile/android/qa/claim-withdraw-live/proof.py` 只读核对。完成后仅删除本次建立的 reverse 映射并停止本次服务。

仪器测试使用工号登录、通过 ViewModel 打开报销、操作安卓撤销按钮并读取实际服务状态，最后退出合成账号。此测试不证明真机、真实公司、手机附件上传、网页操作或生产部署。

如要验证已关联附件，先设置 `QA_WITH_ATTACHMENT=1`，在所有上述进程中使用该设置；脚本会使用另一个独立目录 `claim-withdraw-attachment-v3-live`，在服务端预先上传并关联合成 PDF。模拟器在撤销前后通过实际接口读取并比较相同文件内容；这不验证手机系统选择器或上传交互。测试私有文件目录仅在 `NODE_ENV=test` 时通过 `HR_TEST_PRIVATE_FILES_DIR` 指定，生产环境忽略该变量。若首次公司搜索发生超时或限流，应先确认服务已完成冷启动、等待限流恢复并检查草稿尚未变更，才能重试；不要把失败的首次尝试记为通过。

该模式还会在安卓取消选择、解除关联并重新关联同一文件；执行只读核对时另设 `QA_VERIFY_UNLINK=1` 可验证完整审计动作序列。若仪器进程崩溃而留下会话，`SyntheticClaimQaCleanupTest` 必须接收此夹具的公司 ID，核对当前公司一致后才退出；不得对其他公司或个人设备执行清理。

重复运行前先保存当前仪器日志及只读核对结果，然后执行 `node --import tsx mobile/android/qa/claim-withdraw-live/prepare-next.ts`。该脚本只针对上述 v3 隔离附件库，在上一条合成草稿已撤销时创建新的合成草稿和附件；它不覆盖先前业务记录，并保留先前草稿标识。仪器测试与核对仍使用上述环境变量。

如要验证未关联上传的恢复，改为设置 `QA_WITH_PENDING=1`，不要同时设置 `QA_WITH_ATTACHMENT`；该模式使用 `claim-discard-upload-v2-live` 独立目录，在服务端预先上传但不关联文件。仪器测试检查撤销草稿被阻止、在安卓放弃上传、保留原输入的原因后撤销草稿；只读核对会检查审计和加密副本。此测试未操作手机文件选择器。

需要独立运行目录时，可在所有夹具脚本设置相同的 `QA_FIXTURE_NAME=claim-withdraw-ui-YYYYMMDD`（可追加短小写字母数字后缀）；目录已存在时 setup 会拒绝覆盖。设置独立测试应用包名时，通过 Gradle 的 `workpassDebugApplicationIdSuffix` 构建，并在运行脚本中设置对应的 `QA_TEST_APPLICATION_ID`；只在专用模拟器及本次应用上清理数据。附件模式的新目录同样可用 `prepare-next.ts` 在上一草稿撤销后追加新草稿。测试日志、截图与证明仅可包含合成数据，私有夹具和数据库不得提交。
