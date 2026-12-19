# 工资条 PDF 生成器多语言可提取性探针

2026-11-10：独立合成样例使用 PDFKit 0.20.2 和 fontkit 2.0.4 在本机生成 PDF；未将依赖加入产品，也没有接触真实工资数据。每页只有英文标题、一个翻译后的标题和合成金额，并非完整工资条。PDF 标记内容包含 `ActualText`；本次实验没有确认所有阅读器如何处理该标记。

| 标题语言 | pypdf 精确匹配 | pdfplumber 精确匹配 | 两者空字符数 | 两者金额可提取 |
| -------- | -------------- | ------------------- | ------------ | -------------- |
| 孟加拉语 | 否             | 否                  | 0            | 是             |
| 泰语     | 是             | 是                  | 0            | 是             |
| 印地语   | 否             | 否                  | 0            | 是             |
| 缅甸语   | 是             | 是                  | 0            | 是             |
| 泰米尔语 | 是             | 是                  | 0            | 是             |

两种提取器的孟加拉语和印地语结果存在组合字符顺序错误；PDF 中可以检查到 `ActualText`，但本次两种提取器均未因此返回完整原文。泰米尔语短样例虽可提取，但不足以证明换行、长文本或所有工资字段正确。此前试用应用现有孟加拉 WOFF2 在字体子集阶段报 `RangeError`；本次改用另行下载的 Noto Sans Bengali TTF 才能完成五种语言样例。中文、马来语、完整工资条、屏幕阅读器、Android 系统打印、真实打印机及真实设备均未覆盖；这些结果不能认定为正式修复或可访问性验收。由于其他语言回归，不应直接替换当前工资条实现。

复现时从仓库根目录运行 [生成脚本](../../tests/manual/payslip-pdfkit-multiscript.cjs)，将 PDFKit 0.20.2 安装在仓库外或忽略的临时目录，并传入其 `package.json`、孟加拉 TTF 及合成输出路径；再用安装了 pypdf 和 pdfplumber 的 Python 运行 [检查脚本](../../tests/manual/check-payslip-pdfkit-multiscript.py)并传入 PDF 路径。脚本故意输出逐语言结果而非将这些已知失败伪装成通过。

孟加拉字体来自 [Noto 官方仓库](https://github.com/notofonts/noto-fonts/blob/main/hinted/ttf/NotoSansBengali/NotoSansBengali-Regular.ttf)，本次文件 SHA-256 为 `6300C5370CD688B0641343DE4C786DE6D412BB6C578D129DAE75E93A0322DCAB`，SIL OFL 1.1；其余字体来自安卓应用资源。[PDFKit](https://github.com/foliojs/pdfkit) 使用 MIT 许可证。字体、外部依赖与生成 PDF 均未加入生产包。
