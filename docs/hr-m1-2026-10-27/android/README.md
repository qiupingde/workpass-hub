# M1 原生 Android 验收证据

详细实现、逐条实际断言、可复现命令、构建哈希及未验收范围见 [M1 Android 验收记录](../../../mobile/android/qa/M1-RESULTS.md)。这是 Android 36 x86_64 headless 模拟器验收，不是实体手机验收。

## 真实本机 API 仪器执行

| 日志                                                    | 结果                                            | 样例日期       | 证据                                                      |
| ------------------------------------------------------- | ----------------------------------------------- | -------------- | --------------------------------------------------------- |
| [首轮中文](LiveManagedLeaveQaTest-zh-CN-112908.txt)     | FAIL：已通过审批/余额，月历 LazyColumn 定位失败 | 2026-11-02     | [5 张截图](LiveManagedLeaveQaTest-zh-CN-112908-evidence/) |
| [中文复测](LiveManagedLeaveQaTest-zh-CN-113423.txt)     | PASS：100.520 秒，完整 M1                       | 2026-11-03     | [7 张截图](LiveManagedLeaveQaTest-zh-CN-113423-evidence/) |
| [旧流程中文](LiveLeaveSmokeTest-zh-CN-113640.txt)       | PASS：57.357 秒，无政策公司整日撤回与单级批准   | 2026-12-08～09 | [3 张截图](LiveLeaveSmokeTest-zh-CN-113640-evidence/)     |
| [最终服务英文](LiveManagedLeaveQaTest-en-US-113914.txt) | PASS：87.635 秒，完整 M1                        | 2026-11-04     | [7 张截图](LiveManagedLeaveQaTest-en-US-113914-evidence/) |

4 次执行，3 次通过、1 次首轮失败；2 个不同方法。每次运行都重新读取服务器余额作为基线。最终 Android 专用样例公司：调整 4800 分钟、已用 180 分钟、预占 0、可用 4620。样例记录保留，不清理旧用户数据，不使用真实人员信息。

- [逐轮机器记录](results.ndjson)：runner 总耗时包括启动和收尾，与上表 JUnit 方法耗时不同。
- [最终构建日志](build-final.txt)：debug、仪器、R8 release、两变体 JVM 和 lint。
- [构建/测试计数与 APK SHA256](build-results.json)：33 个 JVM 测试各执行于两个变体，均通过；lint 各 0 error、26 warning。

截图和日志只含隔离本机学习样例。私有账号参数及密码保留于 ignored work 目录，没有纳入此证据目录。release APK 未签名、未发布；生产环境、实体手机、所有流程并发与撤权场景没有由这些 UI 结果证明。
