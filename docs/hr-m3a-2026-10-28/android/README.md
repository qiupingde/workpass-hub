# M3A Android 0.12.0 验收

最终主包 **main04 / 0.12.0 / code13** 与服务端 **candidate3** 在 Android 36 x86_64 模拟器完成 **8 个方法×中英文，16/16 阶段通过**。本批总计22次业务尝试：20通过、2失败；包含旧 main01/C2 的4次通过，不能合并称22次都在最终候选通过。全部60张截图、逐阶段原始日志及输入hash见 [attempts.json](attempts.json)、[ui-cases.json](ui-cases.json)。未使用真实人员、工资或银行资料。

交付为 **debug 开发签名** APK，不是正式发行签名包。SHA256：`a2c52e029a23db30f15bff4307dd27cdf5f192f39d7693f2589dc4fbf3f97c50`。父输出目录文件名为 `WorkPassHub-Android-0.12.0-debug.apk`；release仅验证可编译，产物未签名。0.11.0和C3E历史证据保持原样。三个最终APK、旧候选hash及交付hash见 [apk.json](apk.json)。

## 实现范围

工资入口由独立控制器管理本人/授权财务月份分页、精确明细、来源/整日证据与实际日分段、预支分配、付款和批准时假额。新来源工资须发布后员工才可读；旧人工已批准工资保留兼容可见，不伪造发布、数量或费率。曾发布未撤回的作废单只保留历史金额，当前不应付，也不能新确认已阅。

手机唯一新增写操作为员工主动“已阅”，绑定固定发布内容版本，含义不是同意金额、确认收款或工资审批。源采用、批准、发布、付款仍在有权桌面端。finance/admin原management读取保留，HR/主管不会因此获得金额管理权限。

金额使用服务器整数分，精确数量使用整数分数；批准时金额/来源/假额与当前付款分开。day与minute各自显示，不互换。读取开始和403/404/网络错误清敏感值，完整身份与generation阻止迟到写回。未知已阅请求以Keystore保存原键和发布内容版本，恢复先查原回执，不重新生成键；发布撤回后仍可确认已知原结果，但不重新暴露金额。

## 最终实际场景

| ID      | 原生场景与实际断言                                                                                                                                                     | 中/英     |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| M3A-A01 | 已发布本人净额、24行工资/57来源分页、精确有权原单、可见91/12小时×SGD1.25/小时→SGD9.48、系统标题本地化、跨月整日证据、day/minute假额、当前付款/冲正/分配；GET不隐式已阅 | PASS/PASS |
| M3A-A02 | legacy无伪发布/数量/费率；已发布void保留原金额、当前0应付、无新已阅按钮；精确未发布/撤回/同事单403/404为API辅助                                                        | PASS/PASS |
| M3A-A03 | UI明确确认已阅，精确读回固定contentVersion和read_only结果                                                                                                              | PASS/PASS |
| M3A-A04 | 停本任务loopback TCP代理关闭已有连接，App观察真实错误并清金额；恢复后精确单据可读                                                                                      | PASS/PASS |
| M3A-A05 | host真实API暂停精确测试会员，UI清配置/列表/金额/可见pending；恢复原绑定后可重新读取                                                                                    | PASS/PASS |
| M3A-A06 | 上游真正提交成功后截断响应；App保持未知，原key/body/pub存入加密信封，金额清空                                                                                          | PASS/PASS |
| M3A-A07 | force-stop重启，原key/body/目标hash与上游提交证明一致；中文明细仍可读；英文期间host合法撤回发布，原最小回执成功且明细404/金额空                                        | PASS/PASS |
| M3A-A08 | finance授权management只读，金额/付款可读，不出现手机财务写入口或员工已阅按钮                                                                                           | PASS/PASS |

撤权helper只修改本批合成公司的固定会员/员工绑定，使用读取的CAS版本。两轮最终恢复active=true、version5，见 [会员证明](transport/membership-control-proof.json)。两语回执匹配和TCP过程记录在 [transport目录](transport/)；只记录hash，不含原key、Cookie、口令或请求body。代理已结束、adb reverse恢复3108→3178，设备已安装主/测试包hash与构建产物一致，见 [environment-final.json](environment-final.json)。未停止本机业务服务。

## 构建与测试分层

- 最终 debug/release/test APK 构建通过；**290不同JVM用例**（C3E既有260＋M3A契约/控制器20＋竞态6＋名称分类4），debug/release各290、共580执行，0失败/错误/跳过。原始JUnit在 `jvm/`，汇总在 [build-results.json](build-results.json)。
- 最终两套lint均0errors；debug35、release36warnings。既有基线29，加旧工资界面替换后6项未用资源；release另1项仅仪器使用资源。分类为依赖/工具新版本提示、未用资源、既有Ktx/复数提示；没有新增安全诊断。原始XML和构建日志在 `logs/`。未为消除提示擅自升级依赖。
- **4个不同真实Keystore测试**：加密重开、全部身份维度/AAD移植拒绝、损坏不覆盖、双实例竞争。候选01/02-test/04各执行4次，合计12执行；最后包对应4/4在 [keystore-final.txt](logs/keystore-final.txt)，不是12个不同用例。
- 构建前固定 **103运行输入、21JVM文件、31仪器文件**，构建后及UI后核对不变，分别见 [compiled-inputs.json](compiled-inputs.json)、[jvm-inputs.json](jvm-inputs.json)、[instrumentation-inputs.json](instrumentation-inputs.json)。源码清单刷新不代替这些固定输入证明。

## 候选、失败与数据边界

1. 合成公司/实际考勤来源通过candidate1 HTTP建立；工资采用/批准/发布通过candidate2 HTTP建立。实际来源包含9/30跨10/1夜段与10/15的95分钟；API建立数据不算原生UI创建。其余未来工资期仅用于独立合成发布/已阅测试，不声称未来实际考勤发生。
2. main01+C2第一次中文reads因本机trusted origin缺App的127.0.0.1:3108而在登录拒绝。根任务只给同一C2构建启动环境增加精确来源，保留失败日志；没有修改生产默认或放松CSRF。之后中文/英文reads通过。
3. 首次中文history仪器定位同时命中月份按钮与记录文本；test03限定可点击月份按钮，旧主包不变，之后双语history通过。test02此前另把来源定位由列表首项改为cases里的精确provenanceId，避免UUID排序假设。所有旧测试源码/hash在 `candidates/`。
4. main01早期名为“exact-fraction”截图实际位于月薪卡，不能据文件名声称分数可见。test03新增真实滚到津贴卡和精确可见断言，最终main04双语reads实证91/12与SGD9.48。
5. main04仅改系统工资标题/来源本地化和标题testTag，加入分类helper；自定义手工/津贴/legacy标签原样保留，说明只有与系统原label完全一致才跟随翻译。没有改变业务DTO、金额、状态或网络逻辑；新包重新构建并完成最终全部16阶段。生产差异与旧原文见 [runtime-display-change.json](runtime-display-change.json) 和 `candidates/candidate01/`。
6. 最终服务candidate3 artifact hash `e9f303c9a8c273313b6c7e06ecaaf7c6ed969c201aac330d0f92d8cce7142e38`。旧C2结果单列，未倒标为C3结果。App地址3108通过adb映射主机3178，未把旧3108服务当本批服务。

## 复现入口

JDK21、Android36 SDK、仓库固定Gradle/AGP组合。凭据参数必须由本地独立fixture提供，不能写入仓库/截图/日志。命令中的参数文件是私有文件路径，不是可公开账号。

```powershell
mobile/android/gradlew.bat -p mobile/android :app:assembleDebug :app:assembleRelease :app:assembleDebugAndroidTest :app:testDebugUnitTest :app:testReleaseUnitTest :app:lintDebug :app:lintRelease --console=plain

mobile/android/qa/run-m3a-local.ps1 -ParamsPath <private-args.json> -CasesPath <synthetic-cases.json> -AdbPath <adb.exe> -Phase reads -Locale zh-CN -HostPort 3178 -ServerCandidate candidate3
```

`history/ack/network/management`同一runner；`lose→recover`必须保留同一设备加密原请求，不能重新建ID。英文恢复前的合法撤回与会员撤权由独立host控制脚本协作，公开执行源在 `executed-qa/`。已执行的ack样例不能冒充新请求重跑，需依法重新发布独立合成样例。刷新/只读核验脚本为ignored `work/m3a/android/refresh-manifests.py [--verify]`，它只刷新当前公开metadata，固定构建/执行输入及APK只验证不重写。

## 未验收与后续

- **M6未满足：**明细默认展开全部日期与精确分数，信息密度较高；仍需默认折叠和紧凑摘要设计，不能宣称已达到竞品S04体验。
- 本批为Android36 x86_64模拟器，不是实体手机、低内存设备、完整可访问性或生产负载验收。
- 手机没有来源采用、政策编辑、批准/发布/撤回、付款/冲正或预支管理写UI；host HTTP辅助不得标为手机已实现。
- 显式费率与合成数据只验证软件规则，不默认代表任何法定工资标准、税务/CPF或银行转账已上线。
- 安全逐文件检查及hash见 [security-review.md](security-review.md)，最终工作区/暂存安全扫描由根任务另外保存。公开文本UTF-8与实际私有凭证值比对结果见 [credential-audit.json](credential-audit.json)。
