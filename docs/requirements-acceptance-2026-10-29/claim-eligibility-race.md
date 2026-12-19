# 报销额度预览并发一致性（2026-11-02）

报销资格预览原本分别读取类别政策、月额度和年额度，读取期间政策发布或另一笔申请占用额度时可能返回过时或混合数据。隔离测试先复现政策更新后仍返回旧预览，[修复前失败](evidence/claim-eligibility-race-first.log.txt)。提交报销时原有服务仍会重新检查政策和额度，因此本次发现不等于已经造成超额付款。

服务现在在返回前以单条数据库查询重新核对类别版本、政策及两个额度桶的预占和已用数；变化时返回 409 `CLAIM_ELIGIBILITY_CHANGED`，调用方可刷新重试。文本快照与金额来自同一政策，并使用最后一次权限确认的显示上下文。[SQLite](evidence/claim-eligibility-race-sqlite.log.txt) 与 [本地 D1](evidence/claim-eligibility-race-d1.log.txt) 报销服务全套各 26 项通过，包括在读取期间发布新政策、另一笔申请预占额度、拒绝旧结果并重试读取新值。TypeScript 和网页生产构建通过。

这是读取时的一致性检查，不是额度锁定；最终检查之后到响应送达或提交之间仍可能变化，提交时仍须以服务端事务校验为准。此轮未在真实浏览器、安卓、真实人员或生产数据库注入竞态；网页和安卓错误重试代码已有实现，但本次未动态验证本错误的显示。

随后使用 API 26 模拟器、独立 SQLite 和本地生产构建服务（入口 SHA-256 `46fe9893333f71d8c0b57845ff8ccee2a63ab7ab173da61060ca31af63c4b11e`）验证安卓错误处理。员工登录并填写虚构表单，确认旧月份额度显示且保存按钮可用；测试代理对额度查询注入一次持续的 409 `CLAIM_ELIGIBILITY_CHANGED`，改变日期后旧额度隐藏、确认收据后保存按钮不可用；恢复代理并点击重试后显示新月份额度且按钮可用。[仪器日志](evidence/claim-conflict-android.log.txt)、[请求状态](evidence/claim-conflict-events.ndjson.txt)、[错误截图](evidence/claim-conflict-error.png)、[恢复截图](evidence/claim-conflict-recovered.png)、[APK 哈希](evidence/claim-conflict-apk-hashes.json)。此轮未点击保存，不创建报销。409 是代理注入，不能视为安卓端真实并发复现；真实服务竞态由上述独立测试覆盖。英文界面中的中文公司名来自虚构夹具。首次两次运行在旧数据库上登录后收件箱返回 400，未进入测试场景（[旧夹具请求状态](evidence/claim-conflict-old-fixture-events.ndjson.txt)、[首次](evidence/claim-conflict-android-first-failure.log.txt)、[再次](evidence/claim-conflict-android-second-failure.log.txt)）；换用较新的合成数据库副本后通过；旧库原因及后续复测见下文。网页交互、其他语言及真机仍未验证。

## 旧夹具收件箱升级复测

旧合成库缺少 `hr_leave_managed_request.calculation_mode`，当前收件箱查询因此发生 SQLite 错误，并被现有 HTTP 错误处理转换成 400。该夹具没有迁移记录，不能推断任何真实环境的版本或迁移状态。对其独立副本依次执行 0050–0053 后，SQLite 完整性检查通过，收件箱服务直接调用成功。0050 的约束仍只允许 `fixed` 模式，未启用排班计算。该夹具的请假管理记录和请假分段均为零，因此这不是带历史请假数据的升级安全验证，也不是生产 D1 的升级验证。

API 26 模拟器使用此升级副本和本地服务再次登录：收件箱请求返回 200，报销额度冲突及恢复仪器测试通过（[仪器日志](evidence/inbox-old-schema-android.log.txt)、[请求状态](evidence/inbox-old-schema-events.ndjson.txt)）。409 仍由测试代理注入。仪器测试完成后的截图收集步骤因测试脚本使用了错误路径而失败，此次不以截图作为验证证据。未对生产数据库执行迁移；部署前仍须确认真实迁移历史、备份和带历史数据的升级检查。

补充连续升级回归：[测试代码](../../tests/hr-leave-upgrade-history.test.ts) 从完整迁移链构造 0050 之前的隔离数据库，写入虚构受管申请、政策、预占余额和请假时段，再依次执行 0050–0053。SQLite 与本地 workerd D1 各通过：申请快照、时长、余额关联、预占数及原时段保留；损坏时段阻止 0052 并回滚，修复后可继续；排班模式仍受约束禁止。这只覆盖一个合成待审批样例和指定损坏类型，不代表全部历史状态、并发升级或真实生产数据已验收。

## 数据库异常的 HTTP 分类

HR 通用错误处理现将 Drizzle 包装的数据库查询异常返回为 500，而不是默认的 400；继续返回本地化通用文字，不向客户端暴露 SQL、表名或参数。业务 HTTP 错误与原子冲突分别维持原有状态。使用旧合成夹具和已升级副本的隔离 SQLite、本地生产构建服务进行真实 HTTP 登录及收件箱请求：登录均为 200，旧结构返回脱敏 500，升级副本返回 200。SQLite 与本地 D1 的实际查询异常测试检查状态及隐私；类型检查、构建和 HR 国际化回归通过。此变更不自动迁移数据库，也不覆盖未由 Drizzle 包装的所有基础设施异常；未测生产部署。
