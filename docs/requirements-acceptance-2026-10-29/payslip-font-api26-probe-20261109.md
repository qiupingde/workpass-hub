# Android 8 泰米尔语 PDF 字体对照

结论：系统字体不能作为已验证的修复。独立 Android 8 / API 26 模拟器的 Chrome WebView 69.0.3497.100，以同一段合成英泰米尔文本经系统打印服务分别保存 PDF：一份使用系统默认字体，一份调用应用当前的离线字体注入。两个结果的英文标题及金额均可提取，但 pypdf 和 pdfplumber 均未能提取完整泰米尔标题，并各发现 3 个空字符。两份 PDF 渲染后标题可见，未做泰米尔语母语审校。

- [系统字体 PDF](evidence/synthetic-font-system-api26-20261109.pdf)，SHA-256 `E1A723770558ED7BC6F1777DF5C21ACE39A57CC1FACB14C493380E33B5D084BD`。
- [内嵌字体 PDF](evidence/synthetic-font-bundled-api26-20261109.pdf)，SHA-256 `09334E173E11407BC3E716C5E1065BD979F9F043CD3A2C8AB91CEF18D6FF1218`。
- [打印探针](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/PayslipFontPdfProbeTest.kt)以参数显式启用，测试本身只启动打印；测试运行期间通过 ADB 操作系统打印及保存对话框，再用 [PDF 核查脚本](../../tests/manual/check-payslip-tamil-pdf.py)分别验证保存文件。两次仪器测试完成，但不能将仪器测试成功当作文本提取通过。

第一次启动测试因打印服务上下文错误导致进程崩溃，修改探针使用 Activity 打印服务后重建；两次正式运行各完成一项仪器测试。Gradle 首次因本机 Java Unix 域套接字连接失败而中断，设置 `jdk.net.unixdomain.tmpdir` 后完成构建。探针是独立合成 HTML，不涉及真实账户，不是完整工资条打印链、实际打印机、真实手机或其他语言的验收，也不能确定根因或所有旧版系统的表现。旧版 PDF 文字提取问题仍待修复。

2026-11-10 可选连字对照：在独立 Android 8 模拟器的 Chrome WebView 69 中，合成英文／泰米尔标题使用内嵌 Lohit Tamil 并关闭 CSS 可选 `liga` 和 `clig` 连字，再通过系统打印保存 PDF。页面可见泰米尔标题和金额；pypdf 与 pdfplumber 均无法提取完整泰米尔标题，各发现 3 个空字符。因此不将该样式作为修复，也未修改正式工资条样式。[核对结果](evidence/payslip-font-ligatures-off-api26-20261110.json)、[合成 PDF](evidence/synthetic-font-ligatures-off-api26-20261110.pdf)、[渲染图](evidence/synthetic-font-ligatures-off-api26-20261110.png)。仪器测试仅启动打印，PDF 在测试运行时由模拟器系统界面保存；首次构建因 PowerShell 参数未正确引用而失败，正确引用后成功；系统 Python 缺少 pdfplumber，改用工作区依赖后完成提取。此实验不涉及真实工资，不覆盖完整工资条、其他字体、语言、物理打印或真机，不能确定缺陷根因。

后续使用开源 PDFKit 进行[五语言合成探针](payslip-pdfkit-multiscript-20261110.md)：泰米尔语标题可被两种解析器提取，但孟加拉语和印地语的字符顺序不正确，不能作为正式替代方案。
