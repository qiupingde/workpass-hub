# 安卓本地单元测试与调试构建

2026-11-02，基线 `e2a7fa1` 的安卓源码执行 `gradlew.bat --no-daemon testDebugUnitTest assembleDebug`，结果为 60 个套件、470 项测试、0 失败、0 错误、0 跳过，Gradle 构建成功。该结果来自 JUnit XML 汇总；部分 Gradle 构建步骤使用已有缓存。

本机生成的调试 APK 大小为 24,624,058 字节（约 23.5 MiB），SHA-256 `8224FD37438AEFEE094E51628B0246716B061B1FFD34297BF0701E88F435307B`。调试包默认本机测试地址，不代表可用于员工手机的发布配置或正式签名版本；发行包大小和部署配置需要单独验证。

本次 adb 没有连接设备或模拟器；本地单元测试不能替代 Android 仪器测试、界面操作、摄像头、定位、与当前服务端的真实联调或实体手机验收。日志原件位于本机忽略目录 `work/business-journey-20261029/android-current-full-unit.log`，不含在提交内。

## 后续 Android 26 模拟器复测

随后在隔离测试目录创建并启动 Android 8.0/API 26 模拟器，首次运行主题及多语言底部导航的 9 项设备侧测试发现 3 项文字截断（泰米尔语、马来语以及大字号英语）；改为独立的八语言短导航标签，保留完整无障碍名称。测试期望也同步区分短标签与完整无障碍名称，最终设备侧 9/9 和本地单元测试 470/470 均通过。摘要见[模拟器测试记录](evidence/android-api26-navigation-20261102.txt)。模拟器测试结束后已停止。翻译未进行人工语言验收；这不是全部页面、真实设备、摄像头或服务端联调验收。

在提交 `e17d7e0` 后再次启动同一 API 26 隔离模拟器，运行 `PayrollReadabilityTest`、`LeavePolicyTranslationUiTest` 和 `FaceSitePickerTest`，12/12 通过；见[运行摘要](evidence/android-api26-payroll-leave-face-20261102.txt)。测试使用合成 UI 状态，没有连接真实用户、API、摄像头或定位服务，也不能证明所有工资和请假业务闭环。测试后已停止模拟器。

在安卓源码基线 `d0ed9db` 上再次运行 `AppLanguageSettingsTest`、`PayrollCalendarLocaleTest` 与 `LocalizedErrorContentTest`，API 26 模拟器 10/10 通过，覆盖八语言切换、原生日期时间选择和工资日期格式；见[运行摘要](evidence/android-api26-locales-20261102.txt)。这是隔离测试，不证明翻译经过母语审核、全部界面或真实设备均正确。
