# Android 多收据验收（API 26 模拟器）

固定调试 APK：`work/business-journey-20261029/claims-edit-android/app-multi-receipt-debug.apk`，SHA-256 `6AE831CCD0E806FE136281D79F1696F6CA7365FE6D7369F8DA3FA95A3DE9B578`；主包在后续其他源码变化前固定，测试包另行构建。使用 API 26 模拟器、单独合成数据库及本机服务，非实体手机与生产数据。

Kotlin 定向测试 `ClaimDraftEditTest` 与 `ClaimContractTest` 共 6/6 通过，调试主 APK 构建成功。`api26-multi-run4.log`：员工工号登录，经 App 创建手工报销、编辑增加第二张、保存、刷新后显示，测试通过 1/1；数据库只读核对同单两张 13.51 和 2.30 SGD，合计 15.81。截图 `work/business-journey-20261029/claims-edit-android/live/multi-refreshed.png` 来自后续尝试（13.54 + 2.30 = 15.84），与 run4 的 15.81 并非同一次运行；run4 结果以日志及数据库记录为准。旧的测试定位问题、服务中央地址不一致和首次仪器包非穷尽枚举编译失败已保留诊断记录；改进测试枚举及独立服务设置后完成上述复验。

附件分别关联尚未通过：首次系统选择器停在 Recent：截图可见多张图片，但目标 PDF 未出现在可见结果，后续通过系统菜单进入 Downloads 并尝试选择合成 PDF，等待应用显示“加入草稿”控件 90 秒超时；数据库没有该申请的新上传记录。`api26-attachments-run1.log`、`api26-picker-diagnostic.log`、`api26-picker-roots.log` 保存失败，`picker-failure.png` 保存初始系统选择器状态。不能断言文件完成选择、上传或关联，也不能据此判断根因为客户端还是测试定位。OCR 和外币数据的拒绝编辑覆盖 Kotlin 契约测试，未做模拟器实际样例。八语言资源 XML 结构和原生编译通过，未做八种语言视觉验收。

只读排查：`picker-failure.png` 明确显示 Recent 中有合成 PNG，所以不能称其为空。后续脚本的 `pickFile` 将触摸事件成功注入作为选择成功，并未像此前病假测试那样检查 DocumentsUI 是否退出、结果 URI 是否实际返回；也未保存第二次选择后的前台状态。该申请无新上传记录，无法区分未选择、返回 URI 为空、文件读取/MIME 不被接受、上传失败或后续按钮未进入可见语义树。当前无 URI、MIME、权限或针对本次请求的 HTTP 响应记录，不应声称已确定根因。

建议在固定 APK 和独立数据上分阶段复验：记录选择器 Downloads 中目标文件名称及触摸前后截图；仅在 DocumentsUI 确认退出并重新看到 App 后继续；记录脱敏的 URI 是否存在、scheme、MIME、读取字节数和错误类别，以及上传 HTTP 结果与申请 ID；按可见控件滚动并核对 uploadToken、绑定目标收据及刷新后的服务端详情；分别验证两个收据附件 ID 不同、无法复用。保持系统文件选择与 URI 权限流程，不替代或绕过它。

## 正常系统选择器与附件复验

前次 400 的诊断包 SHA-256 `81AFF1DBE67CA5201C795733C909BB13570E70BA95473C388CB440E49321B902` 与原固定包不同；DEBUG 脱敏日志显示选择器返回非空 `content` URI，MIME 为 image/png，读取 37,419 字节，上传收到 HTTP 400。只读文件头核对显示该测试文件实际是 JPEG 而扩展名及 MIME 为 PNG；服务端会检查文件签名，此事实与 400 一致，但本次未保存结构化错误码，故不把具体错误码当成已证明。另一个独立环境缺口是当时服务没有配置附件加密密钥；该缺口存在，但没有证据证明它导致本次 400。未记录完整 URI、文件名、文件内容、凭据或 provider authority。

修复测试夹具为真正 PNG，同时只为新的隔离服务配置测试用加密密钥；使用系统选择器正常选择，不绕过系统策略。移除临时 DEBUG 日志后重新构建最终包（SHA-256 `D10956EE68E3A88A060562B82962D63B1F00642A90DD5C5455707B03EBF50373`）和匹配仪器包，并在新隔离数据库 `synthetic-final.db` 上重新执行。API 26 模拟器最终日志 `api26-final-full-flow.log` 为 1/1 通过：创建、编辑第二条、刷新、选择两张合成 PNG、上传并分别关联。数据库只读核对共 1 单、合计 1588 最小单位，两条收据各关联 1 个文件且 ID 不同，上传分别为 116 和 68 字节、均为 image/png。截图 `multi-refreshed-final.png`、`multi-attachments-final.png` 与最终包一致。最终 Android 定向单元测试 6/6 通过，完整业务支付和实体手机均未纳入此轮。

## 多收据到独立主管审批与租户隔离

固定主 APK SHA-256 `D10956EE68E3A88A060562B82962D63B1F00642A90DD5C5455707B03EBF50373`。隔离 SQLite 库各自复制自合成库，包含员工、独立主管和该员工无成员身份的第二租户；未使用生产数据。

API 26 分两阶段完成：员工在 App 创建并编辑两条收据，通过系统选择器上传并分别关联两个合成文件，填写重复核对说明并提交。员工查询审批列表返回 403，访问非成员租户的详情被拒。初次测试在主管列表行定位失败，保留 `work/business-journey-20261029/claims-complete-android/api26-approval-run2.log`，不视为单次完整通过。修正测试定位后，主管重新登录并批准，`api26-approval-resume.log` 1/1 通过，截图 `api26-approved.png`。`synthetic2.db` 只读核验 approved，审批人为独立主管，两条收据各一个不同附件，金额 SGD 15.88，核对说明已保存。

API 36 使用同一主 APK、独立 `synthetic36v2.db`，单次仪器运行完成员工多收据、分别选取并关联两个文件、重复核对、提交、独立主管审批，并确认员工审批列表 403 和非成员租户拒绝。`api36-complete-v2.log` 1/1 通过，截图 `api36-submitted.png`、`api36-approved.png`。只读数据库核验为 approved、独立主管、两条收据各一个不同附件、金额 SGD 15.88、核对说明已保存。仪器 APK SHA-256 `EB1E576EF1741E6711915C0B00D060D2347CC3B80EF1CD8D1B6DBE13BD844DA9`。

初次 API 36 过早安装因系统尚未启动完成而失败；`api36-complete.log` 的另一次失败源于仪器脚本误判 DocumentsUI 包名。均不算业务通过或 App 缺陷，保留记录。未测实体手机、其他系统、全部语言和生产环境，也未执行真实付款。
