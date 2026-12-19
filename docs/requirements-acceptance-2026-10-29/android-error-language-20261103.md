# Android 错误提示组件复测（2026-11-03）

在只读 API 26 模拟器上安装已有调试包和测试包，运行 `LocalizedErrorContentTest`，3 项通过（[输出](evidence/android-error-language-api26-20261103.log.txt)）。应用包 SHA-256 `9EDAD6293ED619612195FE07FE507E9D5B333DEFEF958B678622ED9332B15ADB`；测试包 SHA-256 `E27165F5AB6A53020611D062E55777ED564380630A51C93F0070753AEED644DF`。

覆盖 MockWebServer 409 回复在英转泰语言切换后折叠、展开及不重复请求；固定人脸回执代码切换中英文；长回复可滚动且确认按钮可见。测试直接设置组件内容，不能证明请假异常的真实服务、页面完整操作、其他语言、真机或翻译质量。

尝试构建加入请假错误场景的新测试时，Gradle 在 Windows Java 本地 Unix 域套接字建立回环连接阶段报 `Invalid argument: connect`，使用 JDK 17、JRE 21 和较短临时目录重试仍失败；未使用未构建的新测试，以上结果来自已有 APK，不能当作新代码构建成功。

## 构建恢复和请假提示补测

后续将 Java 的 `jdk.net.unixdomain.tmpdir` 指向 `C:\Windows\Temp`，离线构建 Android 调试包和测试包成功。此设置仅作用于测试命令；与 [Codex Windows Java 问题报告](https://github.com/openai/codex/issues/40902) 中的现象相符，不能由此断言本机根因。

新增测试调用真实 Android 客户端的请假 review API，MockWebServer 返回两种语言的 409；断言请求携带正确语言、解析冲突，并在错误组件显示英文及中文内容。API 26 模拟器运行本测试类 4/4 通过（[日志](evidence/android-leave-conflict-language-api26-20261103.log.txt)）；新测试包 SHA-256 `D3F62E4D3D33F45E375ABB25949A17669E7910EBE219272DB580A0AEF10004C7`，应用包与上文相同。测试手工渲染提示组件，使用模拟响应，未联接真实服务或操作完整请假页面，也未验证真机及其他语言。
