# Android 0.2.1 假勤冲突关联验收

范围：请假/工时原卡片进入分页冲突摘要，服务端授权后按精确 ID 打开详情；HR 经既有 `time.void` 提交原因、版本及稳定幂等键作废错误工时，然后刷新并按原审批流程处理。不能从冲突摘要推断原记录的读取或修改权限。

## 实现

- `/api/hr/leave-management?view=conflicts` 按公司、源类型、源 ID 和页码查询，不扫描前 20 条。
- 关联请假按服务端 `detailScope` 请求 `/mobile/leave?id=...`，工时请求 `/mobile/timesheets?id=...`；不附带默认月份，不用不相关记录回退。
- `canOpenRecord=false` 只展示最小摘要并提示联系 HR；客户端模型不保存摘要中的原因、医疗类别、政策名称或工时数量。
- 详情操作以逐条 `canReview/canCancel/canApprove/canReject/canVoid` 为准；不会给已批准假期增加撤销能力。
- 公司切换、退出、401 会话失效时取消正在读取的关联信息并清空状态。403/404 不继续展示缓存详情；版本冲突后重新读取精确记录。

## 验证状态

debug、仪器 APK 和 R8 release 未签名 APK 已构建通过。45 个不同 JVM 测试在 debug/release 各执行一次，合计 90 次，0 失败、0 错误；本批新增 12 个。两套 lint 各 0 错误、26 警告，与上一版数量一致。19 个新增资源键在中英文中一致。

12 个新增测试覆盖摘要敏感字段不保留、未知类型/范围关闭链接、公司/源/分页参数、精确工时读取无默认月份且拒绝错误 ID、精确请假 403 不回退、摘要权限不触发详情或写入、详情读取撤权清空、公司/会话清除取消迟到响应、动作权限默认关闭、写入撤权清空与禁止重试、409 重读新版本、最后一页缩减后只校正一次。

真实本机服务使用根任务 `work/m1-conflicts/build-final/server/index.mjs` 的 3108 服务，Android 独立样例公司；没有触碰 Web 样例公司。

| 执行                                            | 结果                            | 实际范围                                                                                                 |
| ----------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------- |
| [首次中文](LiveConflictQaTest-zh-CN-121740.txt) | FAIL，16.262 秒                 | 已登录，但绑定人员的 reviewer 首页列表较长，屏外审批入口未组合，直接定位失败；没有业务写入，也没有截图。 |
| [中文复测](LiveConflictQaTest-zh-CN-122036.txt) | PASS，41.375 秒，1 方法，无跳过 | 改用可见底部“申请”导航进入。以下完整 A/B 断言均通过，产品 APK 未修改。                                   |

只有 1 个不同仪器方法、2 次执行；不能当作 2 个独立测试。runner 总耗时包含启动/收尾，与上述 JUnit 用例耗时不同。[逐轮结果](results.ndjson) 保留首轮失败。

实际通过的 UI + HTTP 读回断言：

1. reviewer 能打开请假 A 的冲突摘要，能看到工时 A 的 ID、日期和时段；关联详情按钮不存在，显示联系 HR，API 返回 `canOpenRecord=false`。
2. reviewer 完成第一级审批；HR 尝试终审被已批准工时冲突阻止，原申请仍 pending/currentStep=2。
3. HR 从冲突列表精确打开工时 A，详情 ID 与请求一致。作废原因为空时确认不可点击；填原因后通过既有 `time.void` 作废，重新 GET 为 void，作废按钮消失。
4. 返回并刷新原冲突列表，API total=0、UI显示当前无冲突；精确打开源请假 A 后通过 HR 终审，GET 为 approved。
5. 从工时 B 卡片反向打开冲突假期 B，精确详情 ID 正确、状态 approved；没有审批和撤回按钮。该合法冲突没有被自动修改或删除。
6. 最后退出登录。A 为 2026-11-09、B 为 2026-11-10；所有变更均为明确合成学习样例，不修改真实记录。

[6 张过程截图](LiveConflictQaTest-zh-CN-122036-evidence/) 均已逐张目视检查：受限摘要、审批阻止、精确工时、冲突清除、请假批准和反向关联布局清晰。样例 ID/日期和关系仅用于复现，没有真实人员、银行或金融明细。

仪器用例：`LiveConflictQaTest#summaryPermissionExactRecordsVoidAndApprovalRecovery`。私有参数由 `work/m1-conflicts/private-fixture.json` 中的 Android 独立公司生成，运行入口是 `mobile/android/qa/run-conflicts-local.ps1`。不使用 Web 公司、不重新运行 fixture 初始化，不复制凭据到本目录。

本轮为 Android 36 x86_64 headless 模拟器，未代替实体设备或生产环境验收。旧版 0.2.0 报告和 APK 保留。

本批新增界面的英文资源经过键对应与 lint，但未另跑英文真实 UI；实体设备、并发人员在屏幕停留期间撤权的完整 UI、超过 20 条冲突的真实服务 UI 不在本轮仪器范围。撤权/并发响应清除与缩页使用上述 JVM HTTP/控制器测试，后端鉴权与分页另见服务端报告；不由单页 UI 推断全部通过。

## 构建与产物

```powershell
./mobile/android/gradlew.bat -p mobile/android assembleDebug assembleDebugAndroidTest assembleRelease testDebugUnitTest testReleaseUnitTest lintDebug lintRelease --no-daemon --console=plain --max-workers=3
./mobile/android/qa/run-conflicts-local.ps1 -ParamsPath work/m1-conflicts/android-args.json -AdbPath <SDK>/platform-tools/adb.exe
```

- Debug APK：`mobile/android/app/build/outputs/apk/debug/app-debug.apk`，SHA256 `759864EA1B5FF8FDC3AA9AC664C5920DA6374DDA1FC0DC867852ABDAFB3B2AA7`。
- Release 未签名：`mobile/android/app/build/outputs/apk/release/app-release-unsigned.apk`，SHA256 `EE9D8CB9A1F17FE87B78962C1F516363FB731376842A5077AAEB6CED4BC89D5D`。不能直接发布。

[完整构建日志](build-final.txt)、[仪器定位修订后的编译及 lint](instrument-build.txt)、[构建计数与哈希](build-results.json)。公共日志使用 `.txt`；私有参数仍在 ignored work 目录。没有覆盖历史交付 APK。
