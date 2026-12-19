# EMP-001: linking an onboarding draft to an existing person

**Earlier baseline before the partial implementation below**, 2026-11-01; isolated synthetic data. The onboarding commit path in `src/modules/hr/onboarding.ts` always builds a new person, checks company-scoped passport/FIN and employee code, then atomically creates the person, application, records, checklist tasks, retained source documents and optional IPA snapshot. A same-company identifier match is rejected before commit and rechecked in the atomic guard. The draft remains available. The user is told to open the existing person; this operation does not provide a link or merge.

A separate `application.save` command can create an application for an existing company person. The targeted test `existing personnel can receive a separate application without creating a duplicate, but the onboarding draft remains unlinked` verifies that path and cross-company rejection on SQLite and local D1. This is a manual fallback, not a completed draft-to-person workflow: it does not transfer the reviewed onboarding draft, archived originals, its reviewed salary terms, checklists or draft submission snapshot.

Safe implementation needs an explicit, authorized same-company person selection, evidence-backed identity matching plus individual conflict resolution (names, passport, FIN, birth date and any other reviewed values); a rule for preserving existing profile values and which reviewed values become application-specific; version/identity and authorization revalidation within the commit; atomic document, terms and task creation; immutability of old application snapshots; concurrent and idempotent submit behavior; and an auditable explanation of the decision. Rehire versus a second application, identifier changes and no-longer-active persons also need clear treatment. No automatic match or silent field overwrite has been introduced: matching a single identifier or guessing between inconsistent values could attach sensitive original documents and wage data to the wrong person. The current requirement does not by itself prescribe these conflict and rehire decisions, and the separate-application test does not establish they are handled.

Evidence: `tests/hr-onboarding.test.ts`; `work/business-journey-20261029/existing-person-manual-application-sqlite.log`; `work/business-journey-20261029/existing-person-manual-application-d1.log`. This does not establish browser flow, real personal data behavior, or production migration readiness.

## 2026-11-01: explicit reviewed link, partial implementation

The reviewed draft can now be committed to an explicitly selected person in the same company. The operator must compare identity and affirm the selection, supply a reason and the person version, and have the onboarding write permissions. At least one passport or FIN must match; a conflicting populated value for the same identifier causes rejection, as does a conflicting personnel code. The existing person profile and its status are not changed. A new application, reviewed passport/salary records, tasks, source documents, IPA snapshot where applicable, timeline and audit are written in the same atomic batch; the draft and current person version are guarded. A repeated commit to a different explicitly selected person is rejected.

The HR Web review step provides selection, side-by-side identity fields, reason and confirmation; it uses the same-company workspace people returned under the current role. Confirmation is bound to the person ID and version and is cleared when the review step changes. The server remains authoritative. The current feature does not resolve changed identifiers such as a replaced passport when both old and new values are present; it deliberately rejects that case rather than silently merging. Existing inactive profiles are not automatically activated. Android does not provide this action. The Web path has not been exercised in a real browser.

Isolated SQLite and local D1 service tests each cover reviewed linking, attachment and salary retention, preserved profile, audit and snapshot, idempotency, foreign-tenant and role rejection, conflicting identifiers, and profile-version change after precheck. Results: `work/business-journey-20261029/existing-person-link-sqlite-final.log` and `work/business-journey-20261029/existing-person-link-d1-final.log`. `work/business-journey-20261029/existing-person-link-i18n-ui.log` covers the eight-language interface keys and actual error localization, plus confirmation invalidation logic; it is not a browser test. These tests do not verify every rehire, concurrent submission or production-data scenario.

## 入职草稿和原件读取期间撤权（2026-11-02）

隔离故障注入在数据库返回草稿或文件元数据后撤销 HR 的入职权限，修复前列表、详情和原件下载仍返回资料：[草稿复现](evidence/onboarding-read-revocation-before-20261102.log.txt)、[原件复现](evidence/onboarding-file-revocation-before-20261102.log.txt)。现于读取并组装响应后重新核验成员、角色和权限；原件在读取字节前后核验。保存和提交成功后也在返回个人资料前复核。若事务已提交而此时撤权，调用者收到错误但写入仍存在；有权限管理员应先查状态并可使用原有幂等重试，不能当成写入未发生。

[SQLite 定向与原件 HTTP](evidence/onboarding-read-http-final-sqlite-20261102.log.txt)和[本地 D1](evidence/onboarding-read-http-final-d1-20261102.log.txt)各 7 项：草稿、列表、保存/提交后撤权、原件 HTTP 未登录 401、正常 200、读取中撤权 409、撤权后 403，以及已有人员关联和冲突；[入职全套 SQLite](evidence/onboarding-read-full-final-sqlite-20261102.log.txt)、[D1](evidence/onboarding-read-full-final-d1-20261102.log.txt)各 28 项；[原件处理 SQLite](evidence/onboarding-file-full-sqlite-20261102.log.txt)和[D1](evidence/onboarding-file-full-d1-20261102.log.txt)各 4 项。原件测试的 PDF.js 提示缺少字体资源，合成用例仍通过。完整入职套件在最终增加 HTTP 断言前运行，最终断言由 7 项定向测试覆盖。

测试为合成数据及故障注入，不证明公开接口能在相同位置触发撤权，也不能消除最后一次校验和响应送达之间的窗口；真实浏览器、生产权限、外部存储和换证重雇规则仍未验收。

## 原件内容和槽位一致性（2026-11-02）

[修复前复现](evidence/onboarding-source-before-20261102.log.txt)表明，隔离测试修改存储字节后，下载仍返回文件；另一位 HR 在读取过程中分别替换主、第二槽位时，下载仍返回旧文件。现在入职原件下载与单/双原件提交先核对存储字节长度、上传时 SHA-256 和类型签名；提交事务重新核对每份原件元数据。IPA 预览解析完成后重新检查槽位和摘要及当前权限，发生变化返回冲突；取得文件内容需要原有文档权限。历史原件若损坏或缺失须核查并恢复，不能静默更新摘要。

[原件 SQLite](evidence/onboarding-source-release4-files-sqlite-20261102.log.txt)、[本地 D1](evidence/onboarding-source-release4-files-d1-20261102.log.txt)各 10 项，含同长度篡改、两个槽位真实替换竞争、单原件损坏阻止提交并恢复后重试、两份原件元数据竞争回滚、中文预览 HTTP 错误及解析期间替换；篡改或直接修改元数据由测试故障注入，不证明普通接口允许改写私有对象。[入职全套 SQLite](evidence/onboarding-source-release2-full-sqlite-20261102.log.txt)和[D1](evidence/onboarding-source-release2-full-d1-20261102.log.txt)各 28 项；[八语言错误资源](evidence/onboarding-source-release3-i18n-20261102.log.txt)只验证文案存在与映射，未做母语审校。PDF.js 对合成 PDF 输出字体资源提示，测试通过。

文件字节核验发生在数据库事务之前；私有存储若被系统外修改，校验后至提交之间仍有不可原子化窗口。校验、最终响应和实际接收之间也有并发窗口。只验证隔离本地文件与本地 D1，真实 R2、历史生产数据、真实扫描材料、浏览器和生产负载均未验收。

## 中文网页与合成人事账号复测（2026-11-03）

隔离 SQLite 使用真实合成人事账号登录；预先通过服务创建同公司已有人员和带合成原件的已核对草稿。中文网页选择已有人员，比较两侧身份；未勾选确认及填写原因时页面拒绝完成。填写原因、逐项确认后提交，返回原人员档案。独立只读数据库核对：匹配证件的人员仍仅一条，原姓名、护照到期日和版本不变；新申请与原件关联该人员及申请，快照保留草稿姓名和关联原因，并生成关联时间线。测试使用合成资料及直接准备的草稿、原件，未覆盖真实扫描、换证、重雇或生产。

实测发现历史关联事件在中文时间线显示英文；现为 `person_onboarding_linked` 添加八语言事件标签，重建后中文工作台和人员时间线复测均显示中文。静态测试验证八种资源存在且不同，其他语言尚未由母语者校对或进行视觉测试。重现可依次运行 `node --import tsx tests/manual/setup-onboarding-link-http.ts`、`node --import tsx tests/manual/seed-onboarding-link-http.ts`、`node tests/manual/run-onboarding-link-http.mjs`，人工以合成人事登录并完成草稿，随后运行 `node tests/manual/verify-onboarding-link-http.mjs` 并停止服务；隔离目录已存在时初始化拒绝覆盖。测试账号和文件均为合成内容。

完成提示修正：关联已有人员后不再提示新建了人员档案；当所选人员与返回人员一致时明确提示申请已关联，否则使用不推断人员新建与否的通用提示。提交前说明同步改成建立或关联人员。隔离中文网页分别通过已有人员关联和另一份护照草稿新建两条路径，观察不同成功提示；随后核对原合成已有人员仍未重复或覆盖。四项定向测试覆盖身份确认、结果不匹配回退和八语言文案资源，非中文翻译尚未经母语审校。
