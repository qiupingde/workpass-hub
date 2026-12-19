# C3B Android 提交前人工安全复核

2026-10-27，基线 f175c4a，范围为本批 mobile/android 改动及本目录公开证据。依据仓库 `.claude/skills/security-scan/SKILL.md` 与 `references/checklist.md`。安全复核与实际 UI 验收分开，后者见 [README](README.md)；根任务提交前仍需对最终暂存内容扫描。

| 级别  | 位置                       | 结果                   | 处理                                           |
| ----- | -------------------------- | ---------------------- | ---------------------------------------------- |
| clean | 本批 Android 运行代码及 QA | 未发现可达 HIGH/MEDIUM | 运行源码冻结；真实服务联调后的最终 diff 已复核 |

## 逐文件覆盖

- `app/build.gradle.kts`：仅 0.8.0 / code 9；无依赖新增、默认服务/密钥/签名变更。
- `app/src/main/java/com/workpasshub/android/data/workquantity/WorkQuantities.kt`：全新公开调用均 GET、固定内部端点、沿用既有认证与编码 URL 参数。必需数量字段无伪零默认，分数使用整数/BigInteger；费率只做币种格式化，不乘出金额。隐藏费率却仍携带 rate、伪造金额、canonicalTimeChanged 与错误目标均拒绝展示。可选冻结政策解释不读当前政策补值，坏分母不会进入 UI；没有新缓存/文件/图片上传路径。
- `.../ui/workquantity/WorkQuantityController.kt`：身份包含 server/user/company/membership(含 person)/permissions，generation、取消及返回前身份比较；401 清会话，403/404 清所有明细、费率、列表和来源并清父工时页。错误使用白名单文案，不转录服务器内部消息。分页缩减只纠正一次；详情按精确 ID，来源只接受已返回且可开的内部类型，不拼外部 URL。只读结果失败不会成为待执行写队列。
- `.../ui/workquantity/WorkQuantityScreen.kt`：全部原生 Compose Text，无 HTML/WebView/任意 URL。没有 create/confirm/cancel/replace/审批写按钮；管理 reason 不显示。provided/withheld/unavailable 分开，金额明确未计算。历史与当前来源标记分开，不重算或修改实际工时；源计算只读卡不借用有写能力页面。
- `.../ui/workquantity/QuantityLabels.kt`：未知 code 泛化，不泄露原错误文本。BigDecimal 仅格式化冻结 minorUnits；不推导工资金额。数量分数不转浮点。
- `.../ui/WorkPassViewModel.kt`：在登录/退出/公司切换/重新 bootstrap/导航清理路径接入新 controller；沿用 session generation 与传输取消，没有更改旧 journal 的写边界。
- `.../ui/WorkPassApp.kt`：首页/工时只读入口；真正配置与团队权以服务端读响应确认，不从 HR/工头角色或旧 time.read 扩张权限。旧服务缺端点只显示功能不可用。
- `app/src/test/java/com/workpasshub/android/WorkQuantityContractTest.kt`：纯 loopback 合成数据，无真实人员/照片/钱款/凭据；有 401/403/404、迟到响应/换公司/改绑/summary 越权及费率隐藏负例。测试不是实际后端权限保证的替代。
- `app/src/androidTest/java/com/workpasshub/android/LiveWorkQuantityQaTest.kt`：仅显式 workQuantities 参数开启，要求真实 HTTP seeded 合成 fixture；不含硬编码登录凭据。当前全部业务交互只读，restricted 精确 GET 单独说明为 API 辅助负例。截图从真实 UI 获取；网络场景实际等待 TCP 关闭后的错误与内容清空，不能仅以 adb reverse 命令成功算断网。
- `qa/run-c3b-local.ps1`：仅 emulator-5554 且 qemu=1、固定本机 127.0.0.1:3108、输入 fixture 公司一致；引用既有 `read-network-proxy.cjs`（loopback bind、固定目的 3108、不解析/记录请求 bytes）。只停止本脚本创建的代理/仪器进程，finally 恢复 adb reverse；不停止业务服务。凭据只读私有参数，不输出远端命令；日志、原始 pull 暂存在 ignored work，公共归档只能挑选脱敏材料。
- `README.md`：明确 0.8 候选与实际验收边界，未把编译或 mock API 当作实体设备或真实后端通过。

## 自动扫描及边界

第一次默认 Windows Python 编码扫描因 GBK 解码失败退出，不算通过；设置进程级 `PYTHONUTF8=1` 后同一仓库扫描通过，72 changed files，0 findings（`security-scan-utf8.txt`）。随后 optional allowance 元数据增量重扫通过，74 changed files、0 findings（`security-scan-candidate-2.txt`）。最终归档和 root 暂存后仍需重扫。

真实 UI 完成并加入公开材料后再次运行仓库扫描：245 changed files，0 findings（原始 scanner 输出留 ignored work，不进入本目录以免自引用）。公开文本另按私有fixture中的真实测试 password/email/cookie 值检查，公开材料不复制这些值；结果及链接/用例/截图校验见 [public-verification.json](public-verification.json)。最终 root 暂存扫描仍由根任务执行。

optional allowance 增量已人工复核：仅正式安全 Pick 字段，没有 rate、管理说明或算例；快照缺字段不重填，坏分母拒绝，未发任何政策读取请求。候选2完整 debug/release/test APK 构建通过，178 不同 JVM（152 既有+26 新增）两变体共356次，0 fail/error/skip；lint 两变体各 0 error/29 既有 warning。83 项运行输入构建前/后 SHA 一致，见固定 `runtime-before-build.json` 和 `build-candidate-2-results.json`。新增测试首次编译有一处括号语法错误，保留 `test-metadata.txt`；修复后26定向通过，再跑上述全量，不计失败尝试为通过。

本批未修改 Manifest、备份规则、session cookie、Keystore、离线考勤 outbox、C3A journal 或代理运行代码；没有新增本地敏感持久化，因此不将旧 Keystore 实测机械计入本批。现有 release 禁明文、debug 开发 HTTP 例外、allowBackup=false 沿用。随后最终服务 complete-scope 投影、真实撤权、双语 UI 与 TCP 恢复均通过，具体断言见 [ui-cases.json](ui-cases.json)，不将这些结果扩大为实体设备/生产网络保证。

历史 C3A 归档/0.7 APK 未被修改。任何新服务联调修复需更新本报告覆盖与重新构建，不用刷新 manifest 冒充编译时来源对应证明。

## 独立同伴复核

2026-10-27 `/root/mobile_backend` 只读检查 `WorkQuantities.kt` 与 `WorkQuantityController.kt`：确认 API/DTO、SQL confirmedOnly 分页、summary sourceCurrent=null、snapshot canCreate=false 与服务一致；identity/generation、401 清会话、403/404 清明细、当前来源 canOpen+精确 ID 读取均未发现可达 HIGH/MEDIUM。未修改文件、未替代真实 UI 验收。

随后新增仅测试的独立 revoke 阶段：管理者在外部受控操作同一 QA 公司 membership；App 只等待标记并刷新读取，APK/test APK 不获得管理者凭据。新增空 richDays 的用户提示保留规范事实分钟、明确详细桶未知，不制造警告或 0；此一行运行展示增量进入新的候选3完整构建，不沿用候选2哈希。

候选3再次全部通过：178×2、lint 各 0/29，83 项运行输入前后相同；主 APK SHA256 `67fca41397ff423ee4595c6e784a41582ab731c0312b1b26234d641e40d5bd4a`。固定证明见 [build-results.json](build-results.json) 和 [compiled-inputs.json](compiled-inputs.json)。之后仅测试代码调整可见公司选择/等待与精确范围断言，主 APK 不变。5个方法中英10阶段全部通过，成员最终恢复、代理清理；失败首轮保留。
