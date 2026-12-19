# C3D Android 0.10.0 验收

原生 Kotlin / Compose，`versionCode=11`。交付 **debug 开发签名 APK**，不是正式发布签名；release 产物只证明 unsigned 版本可编译。独立合成公司通过真实 HTTP 建档，业务写操作由 Android 原生界面触发，没有真实人员照片、银行信息或外部通知。

- 最终主 APK SHA256：`f03680917a712f39c8f2a4dbe681da7fef86aa4c054db1030664d3914e18e509`。
- 最后 test APK SHA256：`a67ff96a057311516633e721b494877ea4414b7e3a1e0b1916089cc2df09ce27`。
- [APK 元数据](apk.json)、[包内版本](logs/apk-metadata.txt)、[构建与测试统计](validation.json)、[逐场景](ui-cases.json)、[完整尝试](ui-attempts.json)。父 outputs 的 `WorkPassHub-Android-0.10.0-debug.apk` 与最终构建产物相同；0.9.0 保留。

## 计数与版本边界

| 层次                           | 实际结果                                                                           | 边界                                                                  |
| ------------------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 最终 JVM                       | **240 distinct = 206 既有 + 34 新增；debug/release 各240，共480执行，0失败/0跳过** | loopback 契约/控制器测试，不冒充真实后端                              |
| 构建                           | debug/release/test APK 校验通过                                                    | release unsigned，未做商店发布                                        |
| lint                           | debug/release 各0错误、29警告                                                      | 与C3C按id/级别/信息比较无新增/移除；既有警告未为计数扩大修改          |
| 真实 Keystore                  | **4 distinct，最终一轮4/4**                                                        | 历史6轮各4/4共24执行，不称24不同用例；Android36模拟器                 |
| main09 / `3e8b…` 业务覆盖      | **8种方法×中英 = 16通过阶段**                                                      | C4服务；中文日假为原批准单续链，见下文                                |
| 最终 main14 / `f036…` 重点复验 | **两语丢回执+撤权恢复，共4通过阶段**                                               | 新独立日期；没有把其余12阶段声称在最终包重跑                          |
| 全部有结果仪器尝试             | **26次：22通过、4失败，75张截图**                                                  | C3为2通过/1部分失败；C4为20通过/3失败，所有失败保留                   |
| 额外 host 编排                 | **1次中止**                                                                        | 未成为完成的仪器结果；与26次分列，见[编排说明](qa-orchestration.json) |

C3 服务为 host3128，旧主APK `20c18a…48eb1`；C4为 host3138，主APK先为 `3e8b…2e24`，最后为 `f036…e509`。App地址保持127.0.0.1:3108，通过adb reverse连接对应主机端口。C4配对构建manifest为 `c5cf286664144a3343ae149f46a4cc359767e58b8b70cf80e2e77e4ba701b26b`。根随后C5只修Web恢复逻辑与测试，后端/DTO不变；本报告实操仍标C4，不宣称在C5重跑。

中文日假在C3已完成原生540分钟覆盖/1天扣额提交和HR批准，但服务漏掉M1撤销入口投影，故该次**不是完整通过**。C4使用同一批准单续验撤销申请、撤回、再申请、HR批准、原单取消和退额，不重复建重叠单。英文独立日期从预览到退款全在C4完成。

main09完成16阶段后，最终审查发现未知请求重试收到400/409/422时会清journal。main14将清除限定为首次明确请求；未知重放拒绝仍保留原信封。93项生产编译输入中92项相同，仅控制器这一条件和解释注释变化，详见[字节差异证明](runtime-delta.json)。新增3个独立JVM负例分别覆盖400/409/422，保留首次409清除的原测试。最终包在新日期重新验证两语丢回执、进程重启和撤权恢复；其余既有流程引用main09的真实覆盖与上述窄差异，未声称全部重跑。

## 实际观察

| ID      | 断言与原生操作                                                                                                                                                                                                                            |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C3D-A01 | 本人day/minute账户分开，逐笔流水第二页，精确lot最小来源且无HR管理理由；2027周期冻结政策版本、50%/2天上限/6个月/1代规则；尚未结算的累计保持null                                                                                            |
| C3D-A02 | 540分钟休假覆盖与1天假额分列；提交冻结真实lot分配并预占，HR原生批准；批准后整单撤销申请→撤回（原单仍approved）→再申请→HR批准退款；原单cancelled、used退回原量                                                                             |
| C3D-A03 | 小时申请以分钟账户扣量；服务端冻结所需分钟；旧pending取消释放原预占，used不改变                                                                                                                                                           |
| C3D-A04 | 中文/英文各用独立annual账户，due预览不入账；用户确认后granted增加服务端preview量，due=0                                                                                                                                                   |
| C3D-A05 | 关闭本任务TCP代理同时断开已有keep-alive；真实读取报错且旧lot/account清空；恢复代理后精确原ID重新鉴权读取                                                                                                                                  |
| C3D-A06 | 本公司员工会员暂停后，刷新清除lot/account/config/列表及M1余额、配置、请假列表；保持原person绑定恢复后精确读取成功                                                                                                                         |
| C3D-A07 | submit成功落库后，代理只截断一次响应；UI明确未知，原键/载荷/预览指纹保存在Keystore，没有另造ID；最终包用另两日期重验                                                                                                                      |
| C3D-A08 | force-stop重开后核对原key/fingerprint；再暂停会员，点击回执得403，UI隐藏pending与敏感信息，但**独立真实Keystore实例仍读到完全相同原信封**；恢复同身份后重新显示原请求，精确receipt结果与上游body/key/target-ID哈希匹配；确认后journal删除 |

截图、日志和尝试ID见 [ui-cases.json](ui-cases.json) / [ui-attempts.json](ui-attempts.json)。其中 `finalApkAttempts` 精确指出最终包直接验收的阶段。[会员控制证明](transport/membership-control-proof.json)只保留合成身份哈希、版本和状态；最终 [active=true/version15](logs/membership-final-readback.txt)，[reverse回到3138](logs/reverse-final.txt)，故障代理已退出。合成公司的请求/账本历史保留用于核验。

## 失败与修复保留

1. 首次构建lint发现新控制器缩进问题，修后debug/release lint通过；见 logs/build-validation-01.txt 与09/14。
2. C3中文day：服务端漏M1 `canRequestRevocation` / `revocation` 投影。前半提交/批准真实成功，最终入口失败；后台修复后C4续原单，未覆盖失败截图。
3. C4中文resume首轮：旧批准卡在Lazy列表屏外未组合，仪器直接找子节点失败；改为真实滚动列表再点击，该次未修改原单。
4. C4英文day首轮：仪器盲用预览非空断言失败，未提交；同参数真实GET返回正确。关闭软键盘并明确等待preview/error后完整通过，未改主APK，也未声称单独隔离了最初的UI时序竞争。
5. host首轮直接3138请求却带3108 Origin，正常CSRF403拒绝，会员不变；这是额外中止编排。次轮旧ready标记让host在选公司前暂停会员，UI按权限不再列公司，失败后finally恢复同person。修同源Origin并启动前重置marker后，两语独立撤权和回执撤权均通过。
6. C3中文minute旧runner在阶段结束后才计算host case哈希，恰遇增加resume字段；原日志保留，[单独更正](case-hash-correction-minute-zh.json)附设备原始字节，业务字段未变。新runner启动前冻结副本并验证设备SHA。
7. 最终审查发现未知请求重试的400/409/422错误清理边界，已修并新增3个回归；原main09包及16阶段证据保留，新包另跑4阶段恢复重点验收。

## 构建与源码对应

[compiled-inputs.json](compiled-inputs.json)冻结93项生产输入，[jvm-inputs.json](jvm-inputs.json)冻结16项JVM源码，[instrumentation-inputs.json](instrumentation-inputs.json)冻结28项仪器源码。final main14生产/JVM输入在实际全量构建前捕获；test APK源码与test13一致，full build14复用其已编译产物，APK哈希也相同。

main09的生产输入是在build09实际编译后、build10 `--info`核验前捕获；build10明确compile/package debug/release为UP-TO-DATE。此旧证据在 [prior-candidate](prior-candidate/validation-main09.json)，不伪称构建前hash。最终主包则具有新的构建前冻结输入与独立构建日志。

[source-manifest.json](source-manifest.json)是最终当前源码字节清单，不能替代固定编译输入；[manifest.json](manifest.json)覆盖公开证据（自身除外）。[人工安全复核](security-review.md)及[逐文件hash](security-review-files.json)覆盖全部本批生产/测试/QA改动；根另执行最终全仓/staged门禁。

提交 `7e34ae09` 的 lint-staged hook 又格式化了两份本机 QA 代理，未改变93项应用输入、16项JVM输入或28项仪器输入。已从 hook 备份 `ad39e20^2` 提取执行时脚本；两份 index blob 的字节直接匹配原执行清单哈希，无需CRLF重构。原脚本分别归档为 [丢回执代理执行源](executed-qa/c3d-drop-response-proxy.cjs.txt) 与 [断网代理执行源](executed-qa/c3d-read-network-proxy.cjs.txt)，`.txt` 后缀避免再次成为 formatter 输入；原source/security清单也按原字节保留。以仓库配置运行 Prettier 3.8.4 后，旧脚本的格式化输出与当前文件逐字节一致，两版均通过CommonJS语法解析，详见 [格式化证明](qa-proxy-formatting-proof.json)。当前source/security清单记录格式化后的字节；实际测试仍引用这些归档的原执行源，没有重写执行证明或宣称重新测试。

## 复现与限制

在仓库根配置JDK21、本工作区Android36 SDK和本地Gradle缓存。私有账号/fixture不提交；先准备独立本机合成公司与case文件。

```powershell
mobile/android/gradlew.bat -p mobile/android assembleDebug assembleRelease testDebugUnitTest testReleaseUnitTest lintDebug lintRelease assembleDebugAndroidTest
mobile/android/qa/run-c3d-local.ps1 -ParamsPath work/m2c3d/android/private-args.json -CasesPath work/m2c3d/android-cases.json -AdbPath <SDK>/platform-tools/adb.exe -Phase reads -Locale zh-CN -HostPort 3138 -ServerCandidate candidate4
# Phase: reads/day-flow/resume-day/minute-flow/accrual/network/revoke/lose-submit/recover-submit
# 中文续原单使用cases-with-resume；最后恢复复验使用android-cases-final-recovery.json。
work/m2c3d/android/run-revoke-local.ps1 -Locale zh-CN
# lose-submit后，验证撤权中保留原请求，再恢复原回执：
work/m2c3d/android/run-revoke-local.ps1 -Locale zh-CN -Recovery -CasesPath work/m2c3d/android/android-cases-final-recovery.json
python work/m2c3d/android/refresh-manifests.py --verify
```

设备是 **Android36 x86_64 模拟器**，不是实体手机。未声称API26实体兼容、Play发布或生产负载验收。手机不做HR政策/授额配置、年度维护/关账、个人替代PH日期或工资金额计算；这里只读冻结年度规则。工资冻结时拒绝批准但允许拒绝撤销、权限迟到响应与改绑隔离由契约/控制器测试覆盖，不冒充本轮原生操作。lot第二页和大规模revocation分页未以本轮UI逐页实测；流水第二页已真实验证。复杂余额原子性、结转过期与双库容量见后端/根报告，不由截图推断。
