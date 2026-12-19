# C3D Android 最终人工安全复核

2026-10-28；基线 `ea6b37c`。按 `.claude/skills/security-scan/SKILL.md` 与 `references/checklist.md` 审查本批 Android 差异及新增文件。这是Android子范围人工差异审查；root另做最终全仓/staged门禁。不是后端资金事务证明。

开发期 deterministic scanner：`python -X utf8 .claude/skills/security-scan/scripts/scan_staged.py --worktree`，记录 `security-scan-development.txt`，当次 84 个全工作区改动文件 clean。该自动扫描会包含其他代理并行文件；下面的人工复核仅覆盖 Android。后续新增仪器/QA文件已审读，最终提交前还需统一重扫。

| 级别           | 位置                         | 问题                                                   | 结果                                                                                       |
| -------------- | ---------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| 已修复接入风险 | 旧 M1 列表/余额及写入失败    | 非401失败原来只报错，可能留下已撤权的旧资金/动作       | 本批相关读写清敏感状态，完整身份和generation拒绝迟到响应；配置失效不回落成可提交legacy表单 |
| 已修复接入风险 | 新 receipt404恢复            | 404不能证明未执行，也不能继续保留旧敏感详情/配置       | 清详情与配置，原加密信封保留，只提供原回执查询/原载荷重放                                  |
| 已修复结果语义 | 已成功写入后的详情读取失败   | 后续网络失败不能把已知提交变成失败或让用户另发同一请求 | 明确保留“服务已记录”提示，journal仅在确认结果后清除                                        |
| 已修复审核边界 | 撤销审核的资金/工资 blockers | 有权审核不等于能批准退款；资金阻止项不能隐藏拒绝通道   | approved 对话框与控制器阻止非空 blockers；rejected 仍可按原权限执行，新增真实 wire 回归    |
| 通过           | 下列22个文件                 | 未发现当前可达的未解决 HIGH/MEDIUM                     | 真实原生正向、撤权与回执恢复已验证；复杂资金原子事务仍以根/后端证据为准                    |

## 逐文件覆盖

路径前缀为 `mobile/android/`。

| 文件                                                                         | 核对点                                                                                                                                                                                  |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/build.gradle.kts`                                                       | 仅0.10.0/code11；未加付费SDK、未加依赖、未改变release签名或网络默认策略                                                                                                                 |
| `app/src/main/java/com/workpasshub/android/data/Leave.kt`                    | optional funding/revocation保持旧读取；提交只追加服务器fingerprint，不送自算数量/lot余额；固定key进入新journal                                                                          |
| `.../data/LeaveManagement.kt`                                                | 旧分钟字段与新typed funding分离；不把day塞进minutes；无默认法律额度                                                                                                                     |
| `.../data/entitlement/Entitlements.kt`                                       | 固定相对端点与参数，复用Cookie/Origin/locale；数量安全整数/量纲校验；真实lot引用和已保存sum；精确查询，不扫描首20条                                                                     |
| `.../data/entitlement/EntitlementJournal.kt`                                 | 独立Keystore alias和AAD；server/user/company/member/person/role/permissions身份；SHA文件名无路径输入；AtomicFile、有界大小、跨实例同进程锁；原信封不可覆盖；不存密码/Cookie/照片        |
| `.../ui/entitlement/EntitlementController.kt`                                | 服务can\*限制动作；user明确在线命令，非离线审批队列；原payload/key回执恢复；403/404/网络清详情；401清session；generation含身份及finally防迟到；未知/5xx不当success；实际来源再次精确GET |
| `.../ui/entitlement/EntitlementScreen.kt`                                    | 本人账户及HR允许撤销审核；来源链接canOpen；拒绝把主管审批扩展为全年余额；manager-only依据只在授权config展示；没有授额/维护/关账管理按钮；原批准与撤销历史分开                           |
| `.../ui/entitlement/EntitlementLabels.kt`                                    | 明确day/minute及有符号差额；未知reason code泛化，不显示内部诊断；退款过期与可用分开                                                                                                     |
| `.../ui/entitlement/FundingCard.kt`                                          | coverage与required ticks双列；due无伪lot ID；M1摘要不给隐含来源权限；saved值不被当前余额重算                                                                                            |
| `.../ui/LeaveDetails.kt`                                                     | 原审批意见保留，独立资金组件；旧dailyMinutes解释仅legacy；固定entitlement code本地化                                                                                                    |
| `.../ui/LeaveEditor.kt`                                                      | 新funding不按dailyMinutes换算；预览原指纹；配置读取失败禁提交，不把未知配置当legacy无政策                                                                                               |
| `.../ui/LeaveOverview.kt`                                                    | 新账户独立单位；旧年余额与新账户不相加；真实精确账户/分页入口                                                                                                                           |
| `.../ui/LeaveScreen.kt`                                                      | 原pending cancel不混作approved撤销；每行canRequestRevocation/summary.canOpen服务判定；实际精确详情再次鉴权                                                                              |
| `.../ui/WorkPassApp.kt`                                                      | 独立原生入口；未增加WebView/任意URL打开，未改变旧工资/人脸/工时权限                                                                                                                     |
| `.../ui/WorkPassViewModel.kt`                                                | 新controller在登录/退出/换公司/换页清理；M1身份和generation保护；funded submit走原固定信封，不编辑未知请求；旧敏感列表403/404与网络失败清理                                             |
| `app/src/test/java/com/workpasshub/android/EntitlementContractTest.kt`       | 只有loopback与合成固定身份；覆盖单位、数据缺失、404/503/401、精确ID、未知请求、同键异载荷、配置改绑与迟到响应；不输出凭据                                                               |
| `app/src/androidTest/java/com/workpasshub/android/EntitlementJournalTest.kt` | 本任务cache UUID目录，真实Keystore；测试结束只删除该测试目录；加密/破坏/重绑定/12轮双实例竞争                                                                                           |
| `app/src/androidTest/java/com/workpasshub/android/LiveEntitlementQaTest.kt`  | 私有instrument参数仅本机；合成case文件；截图不含密码；只读API辅助与实际原生写操作分开；外部恢复proof仅hash，不输出reason/body                                                           |
| `qa/c3d-drop-response-proxy.cjs`                                             | 只listen127.0.0.1，upstream仅允许本机3108/3128/3138；公司/action双限制，成功上游才截断一次；请求256KiB/响应4MiB界限，日志只有hash/状态；无headers/body凭据日志                          |
| `qa/c3d-read-network-proxy.cjs`                                              | 本批独立透明TCP代理，upstream仅允许本机3108/3128/3138；不解析、不记录请求数据；关闭本进程socket集合，未触碰旧C3C代理文件                                                                |
| `qa/run-c3d-local.ps1`                                                       | 仅明确loopback QA+emulator；凭据不echo；Start-Process Hidden；仅停止自身Process对象；空闲端口竞争失败不杀未知进程；finally恢复adb reverse；复核body/key/result-ID hash后才称恢复通过    |
| `README.md`                                                                  | 当前0.10接入明确标记验收中，不以构建代替真实业务验收；未改0.9历史报告或APK                                                                                                              |

## 非问题与边界

- Android不是资金权威。lot/账户CAS、旧账关闭映射、来源组件去重、工资锁和禁止自审最终必须由后端同原子事务实现并验收；本次客户端复核没有替它们签字。
- 真实Keystore4项已在本任务Android36模拟器通过（`keystore-01.txt`）；这是进程内跨实例锁，不宣称跨进程锁。当前Manifest没有新增android:process。
- 既有Manifest禁备份，data_extraction_rules对file/root/sharedpref/database/external全部排除，覆盖新journal目录；没有另写明文恢复缓存。
- 未纳入个人替代PH日期、HR授额配置、手机年度维护或工资金额计算，不伪造入口。minute/day独立也不自动证明法定资格。
- 真实C4两语业务阶段已完成；main09的16阶段与main14最终恢复4阶段分列，未把旧候选全部声称在最终包重跑。实体设备未验收，0.9证据未改。
- 服务端确认 blockers 有两类：`entitlement_*` 稳定代码由本地安全文案映射；其他值是服务端按 X-HR-Locale 投影的可展示文本，客户端不从英文字符串推断权限/是否能批准。结构化 canReview 与 blockers 只作界面预防，服务端仍是权威。
- QA截图增加每次attempt前缀，仅采本次图片而不拉取模拟器旧文件；新runner在启动前固定case副本、校验设备sha256，避免宿主文件后续编辑影响本次证据。C3中文minute阶段旧runner的case哈希漂移有单独明示修正，保存了设备原始字节和原日志，不覆盖旧记录。

最终更新条件：真实服务反馈后若runtime/QA脚本变化，补审相关文件，并保存最后构建输入及APK证据、重新运行扫描。本稿没有提交或推送代码。

## 最后补审

- **已修恢复语义问题**：旧候选未知重放收到400/409/422时清journal，无法证明第一次未提交。最终仅first=true的明确拒绝可清除；first=false保留原信封。新增三个独立loopback wire测试各覆盖一个状态，既有首次409清除仍通过。
- 最终主包两语真实证明：服务成功commit后截断响应→重启→会员暂停→恢复回执403清可见信息但独立真实Keystore仍读到原信封→恢复同person→原键/载荷/指纹不变→精确receipt与上游target hash一致→确认后删除journal。
- 最终4项Keystore通过（logs/keystore-06.txt）；同进程跨实例互斥，不声称多进程文件锁。当前Manifest无新增android:process，既有全域备份排除覆盖新目录。
- host helper硬锁本批合成公司与employee用户/会员/person/role；读取当前version，原key/body先保存私有journal。只将ID/key/body/result哈希和版本写公开proof，不日志凭据。
- helper finally仅在初始active已验证且本轮确实尝试暂停时恢复，避免启用原本停用的fixture。Origin误配与旧marker提前暂停均保留失败；已修同源Origin3138与启动前waiting标记。最终active=true/version15/person绑定保留。
- QA代理仅127.0.0.1，3138等固定loopback目标枚举；只截断一次上游成功响应，不记录请求body/header。最终自身代理退出，reverse3108→3138恢复，不停止其他服务/未知进程。
- 所有本批生产、测试、QA、build/README路径和复核字节见security-review-files.json。主包生产输入另由不可变compiled-inputs与runtime-delta证明，不用刷新source-manifest代替编译来源。
- 未发现当前未处理的可达HIGH/MEDIUM；根仍负责最终全仓/staged扫描及提交。本代理不提交或推送。
- 提交hook仅格式化两份QA代理；[格式化证明](qa-proxy-formatting-proof.json)验证仓库Prettier对旧执行源的输出逐字节等于当前源。原执行脚本及原source/security清单按字节归档，当前逐文件清单仅更新格式化后的哈希，不冒称新版本已重跑故障测试。
