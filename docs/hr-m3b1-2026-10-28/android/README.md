# M3B1 Android 0.13.0 验收

最终候选06（versionCode14）完成真实本地服务的 **10个原生方法×中英文20/20阶段**，并在仅Web横幅文字不同的最终服务candidate2补做中英文读取/历史 **4/4**。所有运行来自Android36 x86_64模拟器和独立合成公司；不是实体手机、真实员工工资或生产发薪验收。

## 构建与交付

- 308个不同JVM用例（290既有＋3折叠状态＋13窗口契约/控制器＋2仅津贴模式），debug/release共616次执行，0失败；[结果](result.json)、[构建日志](build.txt)、两套JUnit XML保留。
- debug、release unsigned和instrumentation APK均构建成功。两套lint各0errors，35/36warnings，按ID分类与M3A完全一致；[差异](lint-comparison.json)。没有为减少警告而升级依赖。
- 最终06与05b各运行同一组4个Keystore方法，分别4/4，不计作8个不同测试。原请求加密、身份隔离、双实例竞争及错误清理不改变原信封。
- 最终debug SHA256：`81f51b4ade9d5941f7792399db2cb397eca4d41f1a734b5a857e9652da2795b5`。它使用开发签名，release产物未签名，不能当作商店发布包。3个APK、父outputs复制和旧0.12/0.11保留hash见[APK元数据](apk.json)。
- [106项运行输入](compiled-inputs.json)、[23项JVM文件输入](jvm-inputs.json)、[33项仪器文件输入](instrumentation-inputs.json)都在构建前捕获，构建后逐字节核对；这是文件数，不是测试数。

## 实际范围

逐项断言、真实日志与截图在[11组场景](ui-cases.json)，全部87张PNG在screenshots目录。

| 场景 | 实际检查 |
| --- | --- |
| M3B1-A01 | 覆盖日期、入账月、计划付款日分别展示；员工仅本单舍入份额，prior/cumulative为空；上半月固定津贴待采用、精确原单仅津贴说明、月末采用；金额不在客户端补算 |
| M3B1-A02 | 本人22条真实发布的一日窗口跨20条分页；31天跨三个自然月的精确单据保持自身日期 |
| M3B1-A03 | 旧人工月单不伪造发布、数量或费率；旧来源月单可读；已发布作废历史保留冻结金额但不应付、不新已阅；未发布/撤回/他人记录拒绝 |
| M3B1-A04 | 实际320dp、font1.3中英；依据默认收起，可展开完整日期/精确分/整日证据，刷新后重置；跨月未纳入切片仍可解释 |
| M3B1-A05 | 明确主动“已阅”，绑定固定发布内容版本；服务精确回读，不等于批准或同意金额 |
| M3B1-A06 | 真实服务完成写入后代理截断；强停重启、原键/body/target hashes一致；英文在恢复前真实撤回发布，仍能确认最小回执且不再显示金额 |
| M3B1-A07 | 真正关闭代理已有TCP连接，原生读取失败清敏感详情；恢复连接后重读同一精确记录 |
| M3B1-A08 | 管理员HTTP辅助只暂停/恢复本公司合成会员，原生清配置/金额/来源；最终原person绑定和active恢复 |
| M3B1-A09 | 财务原有finance.read范围能看完整舍入/月组件与付款；手机没有新增管理写入口 |
| M3B1-A10 | 实际安装不可修改的0.11与0.12，双语4/4：V1真实409升级门禁、UI错误且不伪整月金额。0.12只能显示原有泛化409文本，不能声称旧包有新升级文案 |
| M3B1-A11 | 实际0.12提交旧月单已阅、服务已提交后丢响应；不清数据原位升级05b，恢复原键成功。仅QA的hash证明文件名适配，应用加密信封未修改；最终06另有旧单已阅只读和Keystore复核 |

HTTP播种是准备数据，不算手机建单。22条分页记录通过真实命令创建且互不重叠；本批主样例的整月仅津贴单在半月批准前确认，只证明延后采用与手机读取，不代替根任务另测的“先半月批准、后新增月末来源”生命周期。所有金额、人员和日期均明确为合成资料。

## 版本与尝试归属

总计34次原生阶段尝试均通过：05b四次中文只读；旧包门禁四次；旧0.12丢回执和升级05b恢复两次；最终06/C1二十次；最终06/C2四次。重复读取不计成新的独立功能。

05b中文读取发现关联计量单的`confirmed`未翻译，虽然业务断言通过，仍修复为既有合法中文状态。06只改PayrollDetails的一处状态调用与import，105个其余运行文件及仪器源不变；[精确差异证明](status-label-only-proof.json)和[candidate05b原输入/源](candidates/candidate05b/)保留，不把05b执行改称06。05b大字运行时构建目录已经产出06，但日志独立记录的installedMainApkSha256仍为05b；所有归属以实际安装hash为准。

最终服务candidate2仅作四次只读复验，不能称20阶段全部在C2重跑。原始cases的nativeUiExecuted=false是播种时快照，正式运行事实在ui-cases中。未知恢复比较证据包含原键、原wire body与目标hash，不保存Cookie、密码或原请求正文。

## 复现与边界

构建使用JDK21、仓库Gradle wrapper、隔离Android SDK/Gradle cache：

```powershell
cd mobile/android
.\gradlew.bat testDebugUnitTest testReleaseUnitTest assembleDebug assembleRelease assembleDebugAndroidTest lintDebug lintRelease
```

真实UI使用[正式runner](../../../mobile/android/qa/run-m3b1-local.ps1)和ignored私有参数/合成cases，`-Phase`选择reads/paging/history/density/ack/management/network/revoke/lose/recover，`-Locale zh-CN|en-US`。C1实际主机3188、App3108经adb reverse；C2只读helper限定3198。凭据不在公共档案。辅助撤权及已提交后撤回都标为管理员HTTP，不伪称手机管理UI。

M6仅完成工资详情的默认折叠、展开和状态重置。大字英文底部导航仍可能多行断词，整体导航密度/更紧凑工资条、实体设备适配和无障碍全面审查尚未完成。补发、已付差额、更正应收与公司封账不属于B1；手机依旧只读工资并主动已阅，没有资金操作。详情与发布/权限变化以服务端当次投影为准。

逐文件安全复核见[记录](security-review-files.json)，未发现可达HIGH/MEDIUM；最终staged扫描由根任务另记录。源/证据校验入口是ignored`work/m3b1/android/refresh-manifests.py --verify`，只刷新current source/evidence元数据，不覆盖固定构建或执行输入。

另按根任务分工运行的[独立服务工作流回归](independent-server-workflows/workflow-review.json)为SQLite4/4及本地D1同4/4（考勤更正、批次原子提交、假额退款保护）。它们不计入Android308项；首轮错误import造成加载失败保留，修正后执行。测试使用临时合成数据库，未改服务运行源或主数据库；D1测到的28bindings是三项测量操作上限，不是完整HTTP预算认证。
