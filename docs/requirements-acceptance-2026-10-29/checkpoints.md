# 182 项需求检查点：当前逐项审查

工作区基线：`bd9006f33d9de48fb4172e19dc04d0b6cfdd5ff0`。当前证据分为本轮隔离服务测试、较早的业务实测与源码静态核对；每项均有局部限制，没有任何行被自动判定为完整动态验收通过。生产、真实银行与真人现场未作为本轮通过条件。

<a id="emp-001"></a>

## EMP-001 · 部分验证

**要求：** 在同一公司通过手录、护照及任一IPA版本建档，后续补充资料继续维护同一personId，不重复创建人员。

**角色入口：** /hr → 新建入职/入职草稿

**本轮结论与边界：** 现可在网页复核阶段明确选择本公司已有人员，核对身份、确认并填写关联原因后建立新申请；原人员档案不覆盖，草稿资料和文件保留归档。SQLite/D1 定向验证跨租户、证件冲突、版本竞争、幂等和回滚。双方均有不同证件时保守拒绝，换证、重雇或激活流程未完成；网页真实交互和 Android 未验。 隔离合成 HTTP 联调验证同人重试、换人拒绝及原档案不覆盖；这是复制的上一轮构建，不是网页视觉验收。 入职草稿及原件在返回前复核角色和成员，读取期间撤权及保存/提交后撤权在 SQLite/D1 隔离测试覆盖；已提交但响应被阻断时须由管理员核对状态。 入职原件下载、预览和提交增加摘要、槽位及事务元数据核对；隔离 SQLite/D1 验证篡改、文件替换和恢复重试，外部存储与生产仍待验。 隔离中文网页以真实合成人事登录，将已核对草稿关联已有人员；未确认身份时禁止提交。数据库核实人员未重复、原姓名和护照到期日不变，申请、原件及审核快照关联同一人员。修复发现的关联事件英文显示，中文工作台及时间线复测通过。换证、重雇、所有角色、其他语言、安卓及生产数据仍未完整验收。 修复完成提示及提交前说明，区分已选已有人员的成功提示并避免暗示必然新建档案；隔离中文浏览器分别复测关联和新建两条路径，原已有档案仍未重复或覆盖。其他语言未作母语审校。

**证据：** [tests/hr-onboarding.test.ts:222](../../tests/hr-onboarding.test.ts#L222)；[tests/hr-onboarding.test.ts:353](../../tests/hr-onboarding.test.ts#L353)；[docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap)；[src/modules/hr/core/identity-normalization.ts](../../src/modules/hr/core/identity-normalization.ts)；[docs/requirements-acceptance-2026-10-29/existing-person-onboarding-gap.md](../../docs/requirements-acceptance-2026-10-29/existing-person-onboarding-gap.md)；[docs/requirements-acceptance-2026-10-29/existing-person-onboarding-gap.md](../../docs/requirements-acceptance-2026-10-29/existing-person-onboarding-gap.md)；[tests/manual/setup-onboarding-link-http.ts](../../tests/manual/setup-onboarding-link-http.ts)；[tests/manual/seed-onboarding-link-http.ts](../../tests/manual/seed-onboarding-link-http.ts)；[tests/manual/run-onboarding-link-http.mjs](../../tests/manual/run-onboarding-link-http.mjs)；[tests/manual/verify-onboarding-link-http.mjs](../../tests/manual/verify-onboarding-link-http.mjs)；[tests/hr-onboarding-link-event-locales.test.ts](../../tests/hr-onboarding-link-event-locales.test.ts)；[tests/hr-onboarding-existing-person-review.test.ts](../../tests/hr-onboarding-existing-person-review.test.ts)；[tests/hr-onboarding-link-event-locales.test.ts](../../tests/hr-onboarding-link-event-locales.test.ts)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/person-identity-unicode-sqlite.log`；`work/business-journey-20261029/person-identity-unicode-d1.log`；`work/business-journey-20261029/existing-person-link-sqlite-final.log`；`work/business-journey-20261029/existing-person-link-d1-final.log`；`work/business-journey-20261029/existing-person-link-i18n-ui.log`；`work/business-journey-20261029/http-onboard-approval/result.json`

**补充检查表来源：** W3:T06:R002；表行编号及要求文本一致（忽略空白）；表中来源：原需。

**原始需求关联：** 无直接对应的原始要求。

<a id="emp-002"></a>

## EMP-002 · 部分验证

**要求：** 拖入雇主版或工人版IPA后自动识别类型；显示提取来源与待核对字段，无法识别时仍可手动建档。

**角色入口：** /hr → 新建入职/入职草稿

**本轮结论与边界：** 本轮隔离测试覆盖未识别IPA保留原件供人工处理及重新分类；真实扫描质量、两版式和浏览器拖放逐类待验。

**证据：** [tests/hr-onboarding-files.test.ts:116](../../tests/hr-onboarding-files.test.ts#L116)；[tests/hr-onboarding-files.test.ts:137](../../tests/hr-onboarding-files.test.ts#L137)；[docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap)

**补充检查表来源：** W3:T06:R003；表行编号及要求文本一致（忽略空白）；表中来源：原需。

**原始需求关联：** ORI-002。

<a id="emp-003"></a>

## EMP-003 · 部分验证

**要求：** 同一人的两版IPA合并核对，姓名、护照、FIN、工资冲突逐项提示；不以低置信度值静默覆盖已核对资料。

**角色入口：** /hr → 新建入职/入职草稿

**本轮结论与边界：** 双原件可分别保存；身份、工资及周工时、工作日、住宿、行业和 SB 共 16 项支持逐项来源核对，身份冲突需确认和理由。新版冻结服务的隔离 HTTP 24 项检查覆盖旧 11 项 API 保存、未完成拒绝、第二来源/手工值、住宿否和空、完整 16 项及双文档归档；SQLite/D1 测试另覆盖回滚。真实扫描件、网页普通保存及完整交互仍待验。

**证据：** [docs/requirements-acceptance-2026-10-29/dual-ipa-http-evidence.md](../../docs/requirements-acceptance-2026-10-29/dual-ipa-http-evidence.md)；[tests/hr-onboarding-files.test.ts](../../tests/hr-onboarding-files.test.ts)；[tests/hr-dual-ipa-ui.test.ts](../../tests/hr-dual-ipa-ui.test.ts)；[migrations/d1/0035_onboarding_ipa_second_source.sql](../../migrations/d1/0035_onboarding_ipa_second_source.sql)；[docs/requirements-acceptance-2026-10-29/dual-ipa-terms.md](../../docs/requirements-acceptance-2026-10-29/dual-ipa-terms.md)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/dual-ipa-16-http/evidence.md`

**补充检查表来源：** W3:T06:R004；表行编号及要求文本一致（忽略空白）；表中来源：原需。

**原始需求关联：** 无直接对应的原始要求。

<a id="emp-004"></a>

## EMP-004 · 部分验证

**要求：** 向导未完成可暂存、关闭并继续；未完成状态和缺失资料可见，完成前不冒充资料齐全。

**角色入口：** /hr → 新建入职/入职草稿

**本轮结论与边界：** 隔离中文网页以管理员和合成公司从 IPA 新建草稿，仅填写姓名及原籍地区后保存退出；重新打开草稿恢复人员信息和已填字段。完整性核对列出护照号码、国籍等缺项，尝试完成时提示仍有缺失并拒绝；只读数据库确认仍为草稿、未创建人员或申请。仅覆盖此路径，其他角色与语言、Android、真实数据和生产仍待验。 隔离中文网页补验：保存草稿修改后关闭整个浏览器并重启服务，重新登录后姓名、地区及未填护照状态恢复；只读核对草稿仍未关联人员或申请，人员及申请数量未增加。使用合成数据和独立 SQLite 副本，未验证崩溃中断、真实资料、其他角色或语言及安卓。 后续合成人事网页接手并保存管理员草稿，重启后管理员读回；员工和主管 HTTP 读取被拒，同一人事作为第二公司管理员也无法列出或指定读取第一公司草稿。其他角色组合、员工和主管网页入口及真实数据仍未验。 隔离中文网页复现点击当前步骤无修改也递增版本；修复后不触发保存，切换其他步骤仍保存。合成管理员与人事并发编辑时旧版本收到 409，页面保留输入且数据库保留先保存的内容；未覆盖自动合并、页面退出后的恢复或全部并发。 入职草稿新增未保存离开提示；隔离中文 Chrome 取消刷新、工作区导航事件及程序触发的路由导航后保留输入，保存后解除；实际冲突后取消刷新也保留输入。侧栏可见点击、强制结束、崩溃和其他语言仍未验，确认离开仍会丢失未保存内容。

**证据：** [tests/hr-onboarding.test.ts:119](../../tests/hr-onboarding.test.ts#L119)；[docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap)；[docs/requirements-acceptance-2026-10-29/onboarding-draft-resume-web-20261109.md](../../docs/requirements-acceptance-2026-10-29/onboarding-draft-resume-web-20261109.md)；[tests/manual/onboarding-draft-restart-browser.mjs](../../tests/manual/onboarding-draft-restart-browser.mjs)；[docs/requirements-acceptance-2026-10-29/evidence/onboarding-draft-restart-20261110.png](../../docs/requirements-acceptance-2026-10-29/evidence/onboarding-draft-restart-20261110.png)；[tests/manual/onboarding-concurrent-browser.mjs](../../tests/manual/onboarding-concurrent-browser.mjs)；[docs/requirements-acceptance-2026-10-29/evidence/onboarding-concurrent-20261110.png](../../docs/requirements-acceptance-2026-10-29/evidence/onboarding-concurrent-20261110.png)；[tests/manual/onboarding-navigation-browser.mjs](../../tests/manual/onboarding-navigation-browser.mjs)

**补充检查表来源：** W3:T06:R005；表行编号及要求文本一致（忽略空白）；表中来源：S24。

**原始需求关联：** 无直接对应的原始要求。

<a id="emp-005"></a>

## EMP-005 · 部分验证

**要求：** 按公司与阶段设置必填、选填和延期补件理由；历史档案不因新增必填项被无提示阻断。

**角色入口：** /hr → 新建入职/入职草稿

**本轮结论与边界：** 管理员/HR 可为十项人员字段配置正式建档时选填、必填或允许延期；新草稿固定规则，升级前草稿保留旧行为。隔离 SQLite/D1 测试覆盖权限、版本并发、延期理由与不可伪造的结构化任务，以及资料为空时不得完成、已完成后清空须先重开的并发守卫。其他阶段、配偶/教育/银行/自定义字段及真实网页验收仍待完成；生产未迁移。

**证据：** [tests/hr-onboarding.test.ts:183](../../tests/hr-onboarding.test.ts#L183)；[src/modules/hr/onboarding.ts:211](../../src/modules/hr/onboarding.ts#L211)；[src/blocks/hr/onboarding/PolicySettings.tsx](../../src/blocks/hr/onboarding/PolicySettings.tsx)；[migrations/d1/0033_onboarding_policy.sql](../../migrations/d1/0033_onboarding_policy.sql)；[migrations/d1/0034_onboarding_task_origin.sql](../../migrations/d1/0034_onboarding_task_origin.sql)；[tests/hr-onboarding.test.ts](../../tests/hr-onboarding.test.ts)

**补充检查表来源：** W3:T06:R006；表行编号及要求文本一致（忽略空白）；表中来源：S24。

**原始需求关联：** 无直接对应的原始要求。

<a id="emp-006"></a>

## EMP-006 · 部分验证

**要求：** 保存编号、英文及中文名、生日性别、国籍、婚姻、母国地址、国际手机号、紧急联系人和转工原雇主；保留护照核验来源。

**角色入口：** /hr → 人员 → 档案/雇佣/资料

**本轮结论与边界：** 新增可选中文名、档案邮箱、两类地址、紧急联系人、父母姓名及原雇主，接入人员编辑及入职向导。隔离 SQLite/D1 覆盖保存、草稿恢复与提交、本人读取、角色脱敏及跨租户拒绝；管理员网页编辑回读通过，新向导浏览器测试因工具超时及 URL 策略中止而未完成。婚姻、地址分级、护照来源等仍待验收；生产库未迁移。

**证据：** [src/config/db/hr-core-schema.ts:87](../../src/config/db/hr-core-schema.ts#L87)；[src/blocks/hr/workspace/PersonnelForms.tsx:53](../../src/blocks/hr/workspace/PersonnelForms.tsx#L53)；[migrations/d1/0032_person_profile_fields.sql](../../migrations/d1/0032_person_profile_fields.sql)；[tests/hr-person-profile-fields.test.ts](../../tests/hr-person-profile-fields.test.ts)；[tests/hr-person-profile-migration.test.ts](../../tests/hr-person-profile-migration.test.ts)；[tests/hr-onboarding.test.ts](../../tests/hr-onboarding.test.ts)；[src/blocks/hr/onboarding/shared.tsx](../../src/blocks/hr/onboarding/shared.tsx)；[docs/requirements-acceptance-2026-10-29/person-profile-browser-evidence.md](../../docs/requirements-acceptance-2026-10-29/person-profile-browser-evidence.md)

**补充检查表来源：** W3:T06:R007；表行编号及要求文本一致（忽略空白）；表中来源：S14 原需。

**原始需求关联：** ORI-001, ORI-002, ORI-003, ORI-004, ORI-005, ORI-006, ORI-007, ORI-008, ORI-009, ORI-010, ORI-011, ORI-012, ORI-013, ORI-025。

<a id="emp-007"></a>

## EMP-007 · 部分验证

**要求：** 孟加拉等国护照可保存父母姓名；按国家文档差异扩展字段，缺少该字段不影响其他国籍建档。

**角色入口：** /hr → 人员 → 档案/雇佣/资料

**本轮结论与边界：** 新增可选父母姓名字段，不按国籍强制；隔离测试覆盖草稿恢复、提交、编辑与读取权限，管理员网页编辑回读通过。按国籍扩展规则、真实护照来源及新版入职向导网页流程尚未验证。

**证据：** [src/config/db/hr-core-schema.ts:87](../../src/config/db/hr-core-schema.ts#L87)；[src/blocks/hr/workspace/PersonnelForms.tsx:53](../../src/blocks/hr/workspace/PersonnelForms.tsx#L53)；[migrations/d1/0032_person_profile_fields.sql](../../migrations/d1/0032_person_profile_fields.sql)；[tests/hr-person-profile-fields.test.ts](../../tests/hr-person-profile-fields.test.ts)；[tests/hr-person-profile-migration.test.ts](../../tests/hr-person-profile-migration.test.ts)；[tests/hr-onboarding.test.ts](../../tests/hr-onboarding.test.ts)；[src/blocks/hr/onboarding/shared.tsx](../../src/blocks/hr/onboarding/shared.tsx)；[docs/requirements-acceptance-2026-10-29/person-profile-browser-evidence.md](../../docs/requirements-acceptance-2026-10-29/person-profile-browser-evidence.md)

**补充检查表来源：** W3:T06:R008；表行编号及要求文本一致（忽略空白）；表中来源：原需。

**原始需求关联：** ORI-098。

<a id="emp-008"></a>

## EMP-008 · 存在缺口

**要求：** 人员编号、护照及FIN重复受到公司范围校验；相同人员跨公司归属采用明确授权，不自动共享资料。

**角色入口：** /hr → 人员 → 档案/雇佣/资料；/hr → 团队 → 账号/派工

**本轮结论与边界：** 普通建档、入职和工号签发按公司检查重复，新增统一处理历史工号首尾 ECMAScript 空白字符，预检查与事务内守卫一致；不相关编辑保留历史工号原格式。SQLite/D1 合成测试覆盖非断空格、全角空格、跨公司同号、预检查后竞争、回滚与未签发账号。SQLite 的 upper 对非 ASCII 字母大小写及兼容字符的处理仍不完整，真实历史库、网页和全部竞争组合未验。 工作区遇到已选公司无法访问时新增清除选择并重试入口；隔离中文浏览器实测无效链接、成员权限撤销后恢复到另一授权公司及无可访问公司时显示空工作区，旧公司内容未显示。只验证合成人事账号和本地 SQLite，非所有租户域名或安卓场景。 工作区与侧栏的公司偏好访问增加本页内按账号隔离的存储失败回退；单元测试模拟读写不可用和删除失败，避免页面内复活旧选择。未在真实浏览器禁用存储或验证多标签同步；刷新后内存回退不持久，仍须服务端授权。 2026-11-05: the real onboarding wizard was missing home region and payslip preference. Added both to the wizard and draft schema. Synthetic SQLite browser registration retained India, Tamil Nadu and automatic preference; SQLite and D1 focused tests cover persistence and legacy defaults. SQLite onboarding suite passed 32; D1 suite had one unrelated work-history test fail with ECONNRESET again on retry. Actual printing, Android, real users and production migration remain unverified. After loading the test UI module before the local D1 bridge starts, the complete D1 onboarding suite passed 32 tests, including the previously reset work-history case. This is not a production D1 reliability test. Existing-person linking preserves that profile's region and language in focused SQLite/D1 tests. 2026-11-05: Android 8 synthetic two-company test confirmed a signed-out user sees the last authenticated company, can use profile settings to sign out and log into another, and can directly switch between existing memberships; an opened payroll detail is cleared after switching. The two memberships were pre-created. Process death, all cached features, races, real devices and production remain unverified. Subsequent Android 8 staged tests force-stopped the isolated app after sign-out and confirmed the last company was still selected for login; after signing in and force-stopping again, the active company and employee identity restored without a company chooser. One synthetic account, not an expired session, offline, race, real-device or production test. Subsequent Android 8 fault injection held an already-successful old-company payroll response while the test switched companies via ViewModel; the old connection closed before release and the new company showed no old detail. It covers one cancellation timing, not a delivered late response, other features, real devices or production. 2026-11-05 合成英语／泰米尔工资条的 Chrome PDF 曾出现泰米尔提取空字符；更换随包字体后两种工具可提取完整样例标题，Android 8 离线字体和系统预览通过。未验证安卓 PDF 提取、真实打印、其他语言、真机及生产。 2026-11-05: Android 8 Chrome WebView 69 synthetic actual saved PDF renders Tamil visibly, but both pypdf and pdfplumber fail to extract the Tamil heading and find 139 NUL characters. Unresolved compatibility defect; not a pass. Android 10 API 29 WebView 74 synthetic saved PDF independently shows the same Tamil extraction failure (139 NULs); 35 ToUnicode glyph mappings point to U+0000. Still unresolved; modern WebView and real devices untested. Android 16 emulator WebView 133: synthetic saved PDF Tamil heading and amount extracted in both tools without NULs; PDF tools reported font bounding-box warnings. One sample only, first preview failed, old WebViews remain unresolved. Fixed free-text nationality prototype-property edge case: unknown constructor and **proto** now default to English while explicit language remains authoritative; synthetic published payslip HTTP targeted tests passed on SQLite and local D1. No browser, Android or production validation. 2026-11-10 隔离 SQLite 复现两个新档案分别保存 ß123 和 SS123；JavaScript 登录规范化把前者转换成后者，人员查重未阻止，账号签发可能冲突。后续建档、入职和签发采用 JavaScript 规范化及事务内公司工号快照，原反例回归已通过；隔离 SQLite 和本地 D1 覆盖指定反例及并发。尚未验证生产、大规模性能、NFKC 和历史重复处置，其他无关工号并发变化可能要求重试。 2026-11-10 空工号不再触发无关并发冲突；空号变为冲突工号时仍拒绝。隔离 SQLite／本地 D1 各完成 5000 条合成工号单次读取和保存测试，不代表生产容量或并发性能。 2026-11-10 隔离中文网页以预置合成草稿复现等价工号冲突；修复错误提示不在滚动视口内后，重测错误获得焦点并可见，再更正工号提交并核对人员与申请。SQLite／本地 D1 路由处理器覆盖角色、租户及草稿保留；真实设备、其他语言和生产未验。 2026-11-10 Android 8 合成打印试验关闭可选连字后，泰米尔标题仍不可由 pypdf 或 pdfplumber 完整提取，各出现 3 个空字符；不作为修复，完整工资条、其他语言及真机未验。

**证据：** [tests/hr-personnel-commands.test.ts:74](../../tests/hr-personnel-commands.test.ts#L74)；[tests/hr-core.test.ts:83](../../tests/hr-core.test.ts#L83)；[src/modules/hr/core/personnel-commands.ts:267](../../src/modules/hr/core/personnel-commands.ts#L267)；[docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap)；[src/modules/hr/onboarding.ts](../../src/modules/hr/onboarding.ts)；[tests/hr-onboarding.test.ts](../../tests/hr-onboarding.test.ts)；[docs/requirements-acceptance-2026-10-29/personnel-code-unicode.md](../../docs/requirements-acceptance-2026-10-29/personnel-code-unicode.md)；[docs/requirements-acceptance-2026-10-29/evidence/person-code-unicode-guard-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/person-code-unicode-guard-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/person-code-unicode-guard-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/person-code-unicode-guard-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/workspace-company-recovery-20261103.md](../../docs/requirements-acceptance-2026-10-29/workspace-company-recovery-20261103.md)；[tests/hr-workspace-tenant-gate.test.ts](../../tests/hr-workspace-tenant-gate.test.ts)；[tests/hr-sidebar-recovery.test.ts](../../tests/hr-sidebar-recovery.test.ts)；[tests/hr-company-preference.test.ts](../../tests/hr-company-preference.test.ts)；[docs/requirements-acceptance-2026-10-29/payslip-native-country-20261105.md](../../docs/requirements-acceptance-2026-10-29/payslip-native-country-20261105.md)；[docs/requirements-acceptance-2026-10-29/android-tenant-remember-20261105.md](../../docs/requirements-acceptance-2026-10-29/android-tenant-remember-20261105.md)；[docs/requirements-acceptance-2026-10-29/evidence/tenant-remember-android-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/tenant-remember-android-20261105.log.txt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveTenantRememberQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveTenantRememberQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/tenant-remember-restart-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/tenant-remember-restart-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/tenant-session-restart-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/tenant-session-restart-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/tenant-delay-payroll-android-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/tenant-delay-payroll-android-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/tenant-delay-payroll-proxy-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/tenant-delay-payroll-proxy-20261105.json)；[mobile/android/qa/tenant-delay-proxy.mjs](../../mobile/android/qa/tenant-delay-proxy.mjs)；[tests/hr-payslip-font-bundle.test.ts](../../tests/hr-payslip-font-bundle.test.ts)；[tests/manual/check-payslip-tamil-pdf.py](../../tests/manual/check-payslip-tamil-pdf.py)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-pdf-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-pdf-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-android-saved-pdf-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-android-saved-pdf-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-android-api29-pdf-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-android-api29-pdf-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-android-api36-pdf-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-android-api36-pdf-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-language-inherited-key-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-language-inherited-key-20261105.json)；[docs/requirements-acceptance-2026-10-29/personnel-code-conflict-web-20261110.md](../../docs/requirements-acceptance-2026-10-29/personnel-code-conflict-web-20261110.md)；[docs/requirements-acceptance-2026-10-29/payslip-font-api26-probe-20261109.md](../../docs/requirements-acceptance-2026-10-29/payslip-font-api26-probe-20261109.md)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-font-ligatures-off-api26-20261110.json](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-font-ligatures-off-api26-20261110.json)

**补充检查表来源：** W3:T06:R009；表行编号及要求文本一致（忽略空白）；表中来源：原需。

**原始需求关联：** ORI-001, ORI-015, ORI-097。

<a id="emp-009"></a>

## EMP-009 · 部分验证

**要求：** 从护照起建时可创建WP申请，记录申请日、WP号、工种、主承包商、经办人与回执原件。

**角色入口：** /hr → 申请/人员申请历史

**本轮结论与边界：** 申请级主承包商字段已接入申请及入职草稿，当前值与提交快照分别展示；隔离 SQLite/D1 测试覆盖权限、后补审计和原快照不变。0000–0041 完整合成迁移验证旧申请及快照保留、回滚及重复拒绝；真实网页、生产历史库及完整主承包商流程仍待验。

**证据：** [tests/hr-onboarding.test.ts:222](../../tests/hr-onboarding.test.ts#L222)；[src/modules/hr/onboarding.ts:70](../../src/modules/hr/onboarding.ts#L70)；[migrations/d1/0041_application_main_contractor.sql](../../migrations/d1/0041_application_main_contractor.sql)；[tests/hr-onboarding.test.ts](../../tests/hr-onboarding.test.ts)；[tests/hr-contractor-snapshot-ui.test.ts](../../tests/hr-contractor-snapshot-ui.test.ts)；[tests/hr-application-contractor-migration.test.ts](../../tests/hr-application-contractor-migration.test.ts)；[docs/requirements-acceptance-2026-10-29/migration-0041-evidence.md](../../docs/requirements-acceptance-2026-10-29/migration-0041-evidence.md)

**补充检查表来源：** W3:T06:R010；表行编号及要求文本一致（忽略空白）；表中来源：原需。

**原始需求关联：** ORI-015, ORI-017, ORI-019, ORI-032, ORI-039。

<a id="emp-010"></a>

## EMP-010 · 部分验证

**要求：** IPA批准记录FIN、行业、签发截止、征费、保证金传送编号和薪资结构；能辨别每项来自雇主版还是工人版。

**角色入口：** /hr → 新建入职/入职草稿；/hr → 人员 → 档案/雇佣/资料

**本轮结论与边界：** 两版 IPA 的 16 项身份、工资、工作时间、住房、行业及 SB 字段来源核对已在隔离服务和 HTTP 合成文件测试；CPF Submission No 入职来源和申请快照已在 SQLite/D1 定向测试，不覆盖公司设置。真实扫描、网页交互、征费/保证金等所有项目来源与提交后 CPF 更正仍待验。 已修复后补薪资原位改写提交快照的路径；先前已被改写的历史快照不能自动复原。

**证据：** [docs/requirements-acceptance-2026-10-29/dual-ipa-terms.md](../../docs/requirements-acceptance-2026-10-29/dual-ipa-terms.md)；[docs/requirements-acceptance-2026-10-29/ipa-cpf-source.md](../../docs/requirements-acceptance-2026-10-29/ipa-cpf-source.md)；[tests/hr-onboarding.test.ts](../../tests/hr-onboarding.test.ts)；[tests/hr-onboarding-files.test.ts](../../tests/hr-onboarding-files.test.ts)；[docs/requirements-acceptance-2026-10-29/application-snapshot-immutability.md](../../docs/requirements-acceptance-2026-10-29/application-snapshot-immutability.md)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/dual-ipa-16-http/evidence.md`

**补充检查表来源：** W3:T06:R011；表行编号及要求文本一致（忽略空白）；表中来源：原需。

**原始需求关联：** ORI-014, ORI-020, ORI-022, ORI-023, ORI-024, ORI-028, ORI-029, ORI-082。

<a id="emp-011"></a>

## EMP-011 · 部分验证

**要求：** 薪资资料保存基本工资、固定津贴、宿舍及其他扣款、每周工时、工作天数、日薪时薪和OT单价，并记录生效日期。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情；/hr → 人员 → 档案/雇佣/资料

**本轮结论与边界：** 本轮测试覆盖声明薪资明细整数金额、金额一致性、5.5天周及上界；IPA字段到所有薪资费率的自动推导和全字段联动未证。

**证据：** [tests/hr-personnel-commands.test.ts:318](../../tests/hr-personnel-commands.test.ts#L318)；[tests/hr-onboarding.test.ts:412](../../tests/hr-onboarding.test.ts#L412)

**补充检查表来源：** W3:T06:R012；表行编号及要求文本一致（忽略空白）；表中来源：原需。

**原始需求关联：** ORI-028, ORI-041, ORI-042, ORI-043, ORI-044, ORI-045, ORI-046, ORI-047, ORI-048, ORI-049, ORI-050。

<a id="emp-012"></a>

## EMP-012 · 部分验证

**要求：** 申请阶段可追踪新申请、IPA批准、签发前准备、准证签发及实体卡签收；缺少必需信息时给出可理解的阻断原因。

**角色入口：** /hr → 申请/人员申请历史

**本轮结论与边界：** 本轮测试覆盖申请阶段日期顺序、提交快照不可绕过、准证续签独立事件；全部现场办理步骤与每类阻断提示待验。

**证据：** [tests/hr-core.test.ts:238](../../tests/hr-core.test.ts#L238)；[tests/hr-core.test.ts:367](../../tests/hr-core.test.ts#L367)；[tests/hr-core.test.ts:740](../../tests/hr-core.test.ts#L740)

**补充检查表来源：** W3:T06:R013；表行编号及要求文本一致（忽略空白）；表中来源：原需。

**原始需求关联：** ORI-018, ORI-100, ORI-101, ORI-103。

<a id="emp-013"></a>

## EMP-013 · 部分验证

**要求：** 签发前可登记保证金、医疗保险、PCP、体检结果、Onboard预订、入境日期、CSOC及宿舍床位，并关联附件。

**角色入口：** /hr → 人员 → 档案/雇佣/资料；/hr → 文件/到期；人员 → 资料

**本轮结论与边界：** 申请及入职草稿新增可选人工入境日期，SQLite/D1 隔离测试覆盖日期验证、版本、权限、后补审计及原提交快照不变；隔离 SQLite/D1 完整迁移链保留合成旧申请及提交快照，尚未验证真实历史库。此字段不代表官方入境核验；保证金、保险、PCP、6ME、预订和床位的阶段与附件链、网页及真实历史库仍待验。

**证据：** [src/modules/hr/onboarding.ts:127](../../src/modules/hr/onboarding.ts#L127)；[tests/hr-documents.test.ts:100](../../tests/hr-documents.test.ts#L100)；[migrations/d1/0043_application_arrival.sql](../../migrations/d1/0043_application_arrival.sql)；[tests/hr-application-arrival-migration.test.ts](../../tests/hr-application-arrival-migration.test.ts)；[tests/hr-onboarding.test.ts](../../tests/hr-onboarding.test.ts)；[docs/requirements-acceptance-2026-10-29/migration-0043-evidence.md](../../docs/requirements-acceptance-2026-10-29/migration-0043-evidence.md)

**补充检查表来源：** W3:T06:R014；表行编号及要求文本一致（忽略空白）；表中来源：原需。

**原始需求关联：** ORI-026, ORI-030, ORI-031, ORI-073, ORI-074, ORI-075, ORI-076, ORI-077, ORI-078, ORI-079, ORI-080, ORI-081, ORI-083, ORI-084, ORI-086, ORI-087, ORI-099。

<a id="emp-014"></a>

## EMP-014 · 部分验证

**要求：** 签发后保存WP签发到期、入职、合同、雇佣类型、主管、收款账号；转正、鞋码和其他技能证书可后补。

**角色入口：** /hr → 人员 → 档案/雇佣/资料；银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 雇佣记录增加可选转正日期，人员档案和入职草稿支持可选带尺码体系的鞋码；隔离 SQLite/D1 服务测试覆盖保存、清空、版本、角色脱敏和跨公司拒绝。0000–0040 合成迁移链验证旧人员数据保留、新鞋码为空、原子回滚与重放拒绝；真实历史库迁移、网页操作及签发后完整流程仍待验。

**证据：** [src/blocks/hr/workspace/PersonnelForms.tsx:437](../../src/blocks/hr/workspace/PersonnelForms.tsx#L437)；[src/modules/hr/bank-export/service.ts:278](../../src/modules/hr/bank-export/service.ts#L278)；[tests/hr-core.test.ts:806](../../tests/hr-core.test.ts#L806)；[migrations/d1/0038_employment_confirmation.sql](../../migrations/d1/0038_employment_confirmation.sql)；[tests/hr-employment-confirmation-migration.test.ts](../../tests/hr-employment-confirmation-migration.test.ts)；[tests/hr-onboarding.test.ts](../../tests/hr-onboarding.test.ts)；[docs/requirements-acceptance-2026-10-29/migrations-0038-0039-evidence.md](../../docs/requirements-acceptance-2026-10-29/migrations-0038-0039-evidence.md)；[migrations/d1/0040_person_shoe_size.sql](../../migrations/d1/0040_person_shoe_size.sql)；[tests/hr-person-profile-fields.test.ts](../../tests/hr-person-profile-fields.test.ts)；[docs/requirements-acceptance-2026-10-29/migration-0040-evidence.md](../../docs/requirements-acceptance-2026-10-29/migration-0040-evidence.md)

**补充检查表来源：** W3:T06:R015；表行编号及要求文本一致（忽略空白）；表中来源：S14 原需。

**原始需求关联：** ORI-021, ORI-027, ORI-034, ORI-035, ORI-036, ORI-037, ORI-040, ORI-102。

<a id="emp-015"></a>

## EMP-015 · 部分验证

**要求：** 宿舍入住退宿和适用人员的6ME体检形成独立日期记录；查询历史不被当前地址或最新体检覆盖。

**角色入口：** /hr → 人员 → 档案/雇佣/资料；/hr → 文件/到期；人员 → 资料

**本轮结论与边界：** 本轮隔离测试验证同一人的住宿期间不重叠；床位迁移及6ME专用周期状态不能由通用记录推断。

**证据：** [tests/hr-personnel-commands.test.ts:366](../../tests/hr-personnel-commands.test.ts#L366)；[docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap)

**补充检查表来源：** W3:T06:R016；表行编号及要求文本一致（忽略空白）；表中来源：原需。

**原始需求关联：** ORI-071, ORI-072, ORI-085。

<a id="emp-016"></a>

## EMP-016 · 存在缺口

**要求：** 家庭子女、教育、工作经历、自定义字段可按需要启用，资料敏感性、附件和最少必填说明明确。

**角色入口：** /hr → 人员 → 档案/雇佣/资料

**本轮结论与边界：** 网页现可通过人员资料明细记录多段过往工作经历，保存职位、原雇主及可选起止日期，复用公司范围和资料读写权限；SQLite/D1 服务测试覆盖多条记录、日期、版本及跨租户和无权拒绝。尚未进行真实网页或 Android 真机验收，八语言需母语审核；记录级附件及各公司自定义字段仍未完成。 人员资料页增设简洁的工作经历专用入口，服务端要求新记录填写雇主，旧空值可在网页保留并编辑其他字段；新记录和原有雇主不可清空。SQLite/D1 回归包含缺失雇主及兼容验证，表单构造测试不等于浏览器交互。 安卓现可只读本人工作经历，服务端不返回明细备注；SQLite/D1 权限与会话测试及 API 26 合成数据本地服务联调通过，真实手机、其他语言视觉与工作经历纠错申请未验。 人员档案新增公司默认关闭的家庭成员资料，支持配偶、子女、父母及其他关系、姓名和可选出生日期；采用独立读写权限、加密与审计。仅覆盖部分家庭资料需求；员工本人查看、记录附件、自定义字段、永久删除、密钥轮换和真实浏览器及安卓验收仍未完成。 有家庭资料读写权限的 HR 或管理员可查看归档并恢复；该流程仍待真实浏览器验收。 隔离网页已验证管理员编辑虚构家庭成员并刷新后读回、财务页无家庭面板；本次未操作归档恢复，也未验证所有角色或安卓。 隔离中文网页使用合成管理员会话，对虚构家庭成员完成归档、查看已归档、恢复并刷新读回；数据库状态为有效、版本由 2 增至 4，归档和恢复审计未包含合成姓名或出生日期。该测试未覆盖真实登录、其他角色或公司、移动端与生产数据。 隔离中文网页已从员工资料明细新建及编辑虚构工作经历，验证日期倒置被拒；切换合成员工会话通过 HTTP 读取本人更正结果且不含内部说明，附加人员参数被拒。其他角色、语言、真机和家庭资料自助仍待验。 网页工作经历列表现直接显示职位及原雇主；合成中文网页复核，八语言静态渲染测试通过，其他语言视觉和母语审校未验。 工作经历列表和详情不再把人工填写、恰与系统词条同名的职位／雇主／备注自动翻译；详情对职位及雇主使用正确标签。八语言静态渲染通过，隔离中文网页以管理员合成会话确认职位 Education 原样显示和雇主标签；其他语言真实浏览器、角色和母语审校未验。建档地区预填由表单测试验证，未验证真实护照或 IPA 提取地区。 2026-11-04 增加员工本人家庭资料只读：仍受公司默认关闭的家庭资料开关控制，只读取当前员工有效记录，分页、不接受指定人员或已归档范围；解密后原子复核公司策略、员工、成员权限、会话和资料版本，并记录不含姓名或出生日期的审计。SQLite/D1 各 12 项家庭服务回归通过，新增本人分页、跨租户与 HTTP 限制，以及会话、成员、开关、记录在读取中变化的定向测试；Android 8 独立调试包经工号登录隔离服务显示本人有效合成记录、不显示已归档记录，合成数据库核对密文与无明文审计。仅只读，记录由管理员预置；未覆盖自助更正、Web 员工入口、其他语言人工审校、真机、真实数据及生产部署。 2026-11-04 网页员工自助增加家庭资料只读入口，默认折叠，按需读取且查询按用户、会话、公司和员工绑定；返回身份、分页和日期需校验，读取失败或重取时隐藏旧资料。HR 设置的八语言说明更正为授权人事及员工本人可查看。隔离中文网页以合成员工工号登录：折叠时审计计数不变，点击查看后读取本人有效记录并新增审计，归档项未显示；收起后页面隐藏内容。初次发现只读日期沿用选填标签，调整后重建复验。其他语言仅静态检查、未做母语审校，真实切换公司/会话竞态、关闭功能网页场景、员工更正申请、真机及生产仍待验。 2026-11-04 家庭资料更正新增未对外开放的加密存储及内部候选：提交不修改现值，独立人事审批时复核原资料版本和密文；过期资料不能批准但可撤回再提交。隔离 SQLite/D1 检查幂等、跨租户、拒绝自审、并发审批、原资料及公司策略变更；迁移检查旧记录保留、原子回滚、跨租户外键和密文约束。申请/审核列表、审核内容快照绑定、HTTP、Web/Android、通知、进程恢复、全并发及生产迁移均未完成，不可用于生产。 家庭更正候选补测：申请密文损坏不能批准，但申请人可撤回；员工绑定到其他人员后，不能用旧幂等键取回原申请。两种场景在隔离 SQLite/D1 单独通过。 2026-11-04 内部家庭更正候选新增待审队列和详情，审核指纹绑定审核人、会话、申请密文、员工身份和家庭记录；SQLite/D1 合成测试覆盖分页、跨租户、令牌复用拒绝及读取中撤权或篡改。仍无历史列表、HTTP、Web/Android、通知与生产迁移，不能视作已交付。 2026-11-04 内部候选补充已处理历史及审核结果读取，审核密文绑定原申请、版本和决定时间，篡改则列表和详情拒绝返回；隔离 SQLite/D1 覆盖批准、驳回、撤回与证据损坏。旧隔离候选密文与新格式不兼容；没有生产数据迁移。HTTP、Web/Android 及通知仍未实现。 2026-11-04 隔离中文网页补验合成员工及人事：员工重读时只见有效家庭资料，归档后不见、恢复后再次可见；人事在网页完成归档和恢复。仅单租户 SQLite 合成数据，未验证本轮工号登录、Android 或真实数据。 2026-11-05 新增仅测试环境可用的家庭更正 HTTP 接口，员工提交、人事读取审核快照及独立批准、同键重试、跨租户和跨审核会话拒绝在 SQLite 与本地 D1 的合成数据中验证；生产模式始终拒绝该接口。网页及 Android 提交审核入口、通知、恢复及生产迁移仍未完成。 2026-11-05 隔离开发环境增加员工家庭更正表单；组件测试覆盖丢失响应后同键重试、权限拒绝时隐藏表单和八语言文案存在。申请草稿及不确定结果未持久化，应用内切页或关闭仍可能丢失；人事审核网页、Android、真实浏览器、通知和生产均未完成。 后续增加隔离开发环境的人事待审列表和审核详情候选，展示原资料、申请内容与员工可见的审核说明；组件测试覆盖驳回响应丢失后的同键重试、跨租户数据拒绝及八语言文案存在，SQLite/D1 合成 HTTP 返回值通过界面格式校验。仍未真实浏览器联调、实现 Android、通知和结果持久恢复，也未上线。 2026-11-05 隔离中文网页完成合成员工提交、独立人事查看并批准；发现批准后家庭列表仍显示旧值，修复后用内部服务创建第二条合成申请，网页批准后列表自动显示新值。SQLite 只读核对两单批准、家庭记录密文第 3 版；第二条未从员工网页提交，不代表真实公司、安卓或生产验收。 同日补充隔离员工网页待审及已处理记录、审核说明和撤回候选；合成员工实际查看批准理由、两次提交并撤回，修复撤回后仍显示等待审核的旧提示。SQLite 核对两条批准、两条撤回及家庭密文第 3 版；未验证真实数据、工号登录、安卓或中断恢复。 后续为员工隔离候选增加应用内导航、工作区切换与退出保护，编辑或结果未确认时禁用公司切换并提示先处理；模拟路由测试验证拦截与解除。页面关闭、会话失效、崩溃及重启后的原请求仍不持久，未完成自动恢复。 隔离中文网页补验：填写虚构草稿后侧栏考勤和退出均未离开、输入保留，公司选择禁用；取消后考勤跳转成功。未注入网络故障，也未验浏览器关闭、真实数据或安卓。 后续隔离候选在发送前保存身份哈希范围、随机操作编号和操作类型；无家庭姓名、生日或原因。新标签页可向服务端核对本人提交/撤回回执；未找到只显示未确认。代理分别丢弃合成成功响应后，两个新标签页核对成功并通过历史查看状态；同一请求各产生一次回执。真实浏览器重启、存储清除、安卓及生产未验；原内容不保存、未确认结果不会自动重发。 2026-11-10 隔离网页候选更正表单修复：复现成员资料更新后表单打开仍沿用旧内容，以及编辑中更新导致旧内容配新版本提交。现打开表单时读取当前成员并绑定公司、成员和版本；成员或公司变化时隐藏旧表单，不能发送；取消后重开重置输入。React 模拟交互回归 10 项通过；SQLite 定向服务测试拒绝旧版本且保留 HR 新值。本地 D1 两次在创建合成数据阶段连接重置；将测试模块加载移至启动本地 D1 代理之前后，定向测试通过，具体连接重置根因未确定；真实浏览器、真实网络、生产与安卓未由本轮验证，候选仍只在测试环境开放。 2026-11-10 隔离中文网页复测：合成员工打开家庭更正草稿后，独立 HR 身份通过内部服务更新同一成员；旧草稿提交被拒，取消并重新读取后显示新值。原提示笼统，现对已确认的 409 冲突提示先取消、重新查看资料及申请；复测新资料版本显示明确提示，只读数据库核对无新增申请及资料仍加密。React 组件回归 10 项通过，包含八语言文案存在与结果不确定时的同键重试。首次助手地址错误及冷请求超时，开发热更新又打断一次中间尝试，稳定新标签及新合成更新后通过；使用注入合成会话与 HR 内部服务，未验证真实登录、HR 网页、所有语言母语、安卓、D1 网页或生产。 2026-11-10 双角色隔离中文网页动线：合成员工打开草稿后，不同合成人事在网页编辑同一家庭成员；员工旧申请收到冲突提示，重新读取新资料后提交新申请；人事网页核对原值和申请值并批准，员工网页读到新资料、已批准状态和审核说明。只读 SQLite 核对申请人与审核人不同、只新增一条申请、家庭与申请内容加密。使用共享浏览器的临时合成会话切换、单公司和测试门禁；最初误入资料明细而非基本资料后找到家庭面板。未验证真实登录、多设备、D1 网页、安卓、其他语言母语或生产。 2026-11-10 安卓家庭更正候选增加只读申请历史与详情：仅测试门禁开放时通过绑定公司、用户、员工的能力声明显示；旧服务或正式模式不显示。员工可查看待审和已处理列表、原值、申请值与审核说明，待审来源已变时提示不可批准。SQLite/D1 合成 HTTP 覆盖能力门禁、身份及跨租户，安卓控制器模拟测试验证错误身份、权限拒绝和会话切换；Android 8 模拟器与隔离 SQLite 实际服务以合成工号登录读取已批准申请及审核说明，只读核对记录数不变、密文和查看审计。首次控制器测试因身份切换等待与后续能力请求时序失败，新增请求前身份复核并改为按状态等待；首次实网断言因列表与弹窗同名重复匹配失败，限定弹窗后通过。未实现安卓提交或撤回、真实设备、其他语言母语审校、生产与跨租户实机；调试 APK SHA-256 97E84ECE03BA936C82E04268458A5C16E284337DF1CC41F33A58F9888AE47E89。

**证据：** [src/config/db/hr-core-schema.ts:87](../../src/config/db/hr-core-schema.ts#L87)；[src/blocks/hr/workspace/PersonnelForms.tsx:53](../../src/blocks/hr/workspace/PersonnelForms.tsx#L53)；[docs/requirements-acceptance-2026-10-29/person-work-history.md](../../docs/requirements-acceptance-2026-10-29/person-work-history.md)；[docs/requirements-acceptance-2026-10-29/evidence/work-history-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/work-history-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/work-history-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/work-history-d1-20261102.log.txt)；[tests/hr-work-history-i18n.test.ts](../../tests/hr-work-history-i18n.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/work-history-form-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/work-history-form-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/work-history-form-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/work-history-form-d1-20261102.log.txt)；[tests/hr-work-history-form.test.ts](../../tests/hr-work-history-form.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/work-history-self-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/work-history-self-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/work-history-self-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/work-history-self-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/work-history-self-android-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/work-history-self-android-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/work-history-controller-20261102.xml](../../docs/requirements-acceptance-2026-10-29/evidence/work-history-controller-20261102.xml)；[docs/requirements-acceptance-2026-10-29/person-family.md](../../docs/requirements-acceptance-2026-10-29/person-family.md)；[tests/hr-family.test.ts](../../tests/hr-family.test.ts)；[tests/hr-family-migration.test.ts](../../tests/hr-family-migration.test.ts)；[tests/hr-family-ui.test.tsx](../../tests/hr-family-ui.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/work-history-legacy-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/work-history-legacy-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/work-history-legacy-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/work-history-legacy-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/family-edit-web-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/family-edit-web-20261102.json)；[docs/requirements-acceptance-2026-10-29/evidence/family-edit-web-20261102.png](../../docs/requirements-acceptance-2026-10-29/evidence/family-edit-web-20261102.png)；[docs/requirements-acceptance-2026-10-29/evidence/family-finance-web-20261102.png](../../docs/requirements-acceptance-2026-10-29/evidence/family-finance-web-20261102.png)；[docs/requirements-acceptance-2026-10-29/evidence/family-archive-restore-web-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/family-archive-restore-web-20261103.log.txt)；[tests/hr-work-history-list.test.tsx](../../tests/hr-work-history-list.test.tsx)；[docs/requirements-acceptance-2026-10-29/work-history-title-20261103.md](../../docs/requirements-acceptance-2026-10-29/work-history-title-20261103.md)；[src/modules/hr/family/service.ts](../../src/modules/hr/family/service.ts)；[src/routes/api/hr/family.ts](../../src/routes/api/hr/family.ts)；[src/routes/api/hr/family-correction-candidate.ts](../../src/routes/api/hr/family-correction-candidate.ts)；[src/blocks/hr/profile-change/family-correction-candidate.tsx](../../src/blocks/hr/profile-change/family-correction-candidate.tsx)；[tests/hr-family-correction-candidate-ui.test.tsx](../../tests/hr-family-correction-candidate-ui.test.tsx)；[src/blocks/hr/workspace/family-correction-review-candidate.tsx](../../src/blocks/hr/workspace/family-correction-review-candidate.tsx)；[tests/hr-family-correction-review-ui.test.tsx](../../tests/hr-family-correction-review-ui.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/family-correction-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/family-correction-web-20261105.json)；[src/blocks/hr/profile-change/family-correction-history-candidate.tsx](../../src/blocks/hr/profile-change/family-correction-history-candidate.tsx)；[tests/hr-family-correction-history-ui.test.tsx](../../tests/hr-family-correction-history-ui.test.tsx)；[src/blocks/hr/profile-change/family-navigation-guard.ts](../../src/blocks/hr/profile-change/family-navigation-guard.ts)；[tests/hr-family-navigation.test.tsx](../../tests/hr-family-navigation.test.tsx)；[src/blocks/hr/profile-change/family-recovery-storage.ts](../../src/blocks/hr/profile-change/family-recovery-storage.ts)；[src/blocks/hr/profile-change/family-recovery-candidate.tsx](../../src/blocks/hr/profile-change/family-recovery-candidate.tsx)；[tests/hr-family-recovery-storage.test.ts](../../tests/hr-family-recovery-storage.test.ts)；[tests/hr-family-recovery-ui.test.tsx](../../tests/hr-family-recovery-ui.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/family-correction-recovery-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/family-correction-recovery-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/family-correction-navigation-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/family-correction-navigation-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/family-correction-owner-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/family-correction-owner-web-20261105.json)；[mobile/android/app/src/test/java/com/workpasshub/android/FamilyControllerTest.kt](../../mobile/android/app/src/test/java/com/workpasshub/android/FamilyControllerTest.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFamilySelfQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFamilySelfQaTest.kt)；[src/blocks/hr/profile-change/employee-family.tsx](../../src/blocks/hr/profile-change/employee-family.tsx)；[tests/hr-employee-family-web.test.tsx](../../tests/hr-employee-family-web.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/employee-family-web-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/employee-family-web-20261104.png)；[migrations/d1/0073_family_correction.sql](../../migrations/d1/0073_family_correction.sql)；[src/modules/hr/family/correction-candidate.ts](../../src/modules/hr/family/correction-candidate.ts)；[tests/hr-family-correction-migration.test.ts](../../tests/hr-family-correction-migration.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/family-employee-restored-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/family-employee-restored-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/family-hr-restored-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/family-hr-restored-20261104.png)；[tests/hr-family-correction-candidate-ui.test.tsx](../../tests/hr-family-correction-candidate-ui.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/family-snapshot-ui-before-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/family-snapshot-ui-before-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/family-snapshot-ui-final-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/family-snapshot-ui-final-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/family-snapshot-sqlite-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/family-snapshot-sqlite-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/family-snapshot-d1-first-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/family-snapshot-d1-first-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/family-snapshot-d1-retry-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/family-snapshot-d1-retry-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/family-snapshot-d1-final-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/family-snapshot-d1-final-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/family-stale-browser-20261110.json](../../docs/requirements-acceptance-2026-10-29/evidence/family-stale-browser-20261110.json)；[docs/requirements-acceptance-2026-10-29/evidence/family-conflict-ui-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/family-conflict-ui-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/family-two-role-browser-20261110.json](../../docs/requirements-acceptance-2026-10-29/evidence/family-two-role-browser-20261110.json)；[src/routes/api/hr/family-correction-candidate.ts](../../src/routes/api/hr/family-correction-candidate.ts)；[mobile/android/app/src/test/java/com/workpasshub/android/FamilyCorrectionHistoryTest.kt](../../mobile/android/app/src/test/java/com/workpasshub/android/FamilyCorrectionHistoryTest.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/FamilyCorrectionHistoryUiTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/FamilyCorrectionHistoryUiTest.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFamilyCorrectionHistoryQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFamilyCorrectionHistoryQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/family-mobile-capability-sqlite-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/family-mobile-capability-sqlite-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/family-mobile-capability-d1-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/family-mobile-capability-d1-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/family-history-identity-before-20261110.xml](../../docs/requirements-acceptance-2026-10-29/evidence/family-history-identity-before-20261110.xml)；[docs/requirements-acceptance-2026-10-29/evidence/family-controller-unit-20261110.xml](../../docs/requirements-acceptance-2026-10-29/evidence/family-controller-unit-20261110.xml)；[docs/requirements-acceptance-2026-10-29/evidence/family-history-unit-20261110.xml](../../docs/requirements-acceptance-2026-10-29/evidence/family-history-unit-20261110.xml)；[docs/requirements-acceptance-2026-10-29/evidence/family-history-ui-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/family-history-ui-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/family-history-live-first-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/family-history-live-first-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/family-history-live-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/family-history-live-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/family-history-live-20261110.json](../../docs/requirements-acceptance-2026-10-29/evidence/family-history-live-20261110.json)；[docs/requirements-acceptance-2026-10-29/evidence/family-history-live-20261110.png](../../docs/requirements-acceptance-2026-10-29/evidence/family-history-live-20261110.png)

**补充检查表来源：** W3:T06:R017；表行编号及要求文本一致（忽略空白）；表中来源：S14 S24。

**原始需求关联：** 无直接对应的原始要求。

<a id="emp-018"></a>

## EMP-018 · 部分验证

**要求：** 每家公司可手动配置部门与岗位，并将员工关联到本公司有效的部门和岗位。

**角色入口：** 公司配置 → 组织与人员归属

**本轮结论与边界：** 原始 Word 要求手动录入部门与岗位；现有公司配置支持新建、停用部门及岗位，并将人员关联到同公司有效组织单元。隔离服务测试覆盖租户、角色、重名、类型、停用与版本守卫；部门岗位可参与请假流程条件。历史原文误关联家庭资料检查点，现单独追踪。组织名称可维护八种语言，未填写时回退原名；SQLite/D1 服务及隔离 HTTP 验证翻译、旧客户端保留和权限隔离。其他语言视觉、翻译质量和其他业务联动仍待验，不能把组织配置视为完整人事资料或全部组织层级。 隔离网页实际配置两家合成租户的同名部门与岗位、中文译名和员工归属，刷新后读回；普通员工写入和跨租户修改分别被拒绝。管理员以部门作为请假条件配置并发布流程，目标员工命中部门分支、另一员工预览命中兜底，员工提交后由独立 HR 批准；同一流程的可复用浏览器驱动再次通过。排班、账户和额度预置，真实企业及其余语言视觉与译文仍待验，排班生产功能继续关闭。 该配置页在中英文桌面视口的侧栏可见，HR 链接保留所选公司；移动端侧栏未在本轮验收。 Android API 26 模拟器以合成账号连接隔离服务，经个人资料进入本人组织页面，验证中英文切换、未分配与停用提示及跨公司拒绝；真机和其他六种语言的视觉、母语质量仍待验。

**证据：** [docs/requirements-acceptance-2026-10-29/organization-requirement-mapping.md](../../docs/requirements-acceptance-2026-10-29/organization-requirement-mapping.md)；[docs/requirements-acceptance-2026-10-29/organization-name-translations.md](../../docs/requirements-acceptance-2026-10-29/organization-name-translations.md)；[src/blocks/hr/tenant-templates/organization-editor.tsx](../../src/blocks/hr/tenant-templates/organization-editor.tsx)；[src/routes/api/hr/tenant-templates.ts](../../src/routes/api/hr/tenant-templates.ts)；[src/modules/hr/organization/writes.ts](../../src/modules/hr/organization/writes.ts)；[tests/hr-tenant-organization.test.ts](../../tests/hr-tenant-organization.test.ts)；[tests/hr-tenant-workflows.test.ts](../../tests/hr-tenant-workflows.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/organization-ui-workflow-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/organization-ui-workflow-20261103.log.txt)；[tests/browser/hr-organization-configuration.driver.js](../../tests/browser/hr-organization-configuration.driver.js)；[tests/browser/hr-organization-leave.driver.js](../../tests/browser/hr-organization-leave.driver.js)；[src/routes/api/hr/profile-change.ts](../../src/routes/api/hr/profile-change.ts)；[mobile/android/app/src/main/java/com/workpasshub/android/ui/profile/OwnOrganizationScreen.kt](../../mobile/android/app/src/main/java/com/workpasshub/android/ui/profile/OwnOrganizationScreen.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/ui/profile/LiveOwnOrganizationNavigationQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/ui/profile/LiveOwnOrganizationNavigationQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/own-organization-android-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/own-organization-android-20261103.log.txt)

**原始需求来源：** W2:T03:R003；Word 对应项：ORI-033。

<a id="emp-017"></a>

## EMP-017 · 部分验证

**要求：** 日周年度标准工时、假期日历、兼职、职位组和人员类别独立配置，并按生效日期影响后续计算。

**角色入口：** 班次与排班 → 班次/安排/模拟；计量与津贴 → 策略/算例/计量单

**本轮结论与边界：** 班次、日历和工时计算具有版本；兼职、职位组与全年标准工时按生效日期跨模块联动未验证。

**证据：** [src/config/hr/scheduling.ts:16](../../src/config/hr/scheduling.ts#L16)；[src/modules/hr/scheduling/commands.ts:113](../../src/modules/hr/scheduling/commands.ts#L113)

**补充检查表来源：** W3:T06:R018；表行编号及要求文本一致（忽略空白）；表中来源：S14。

**原始需求关联：** 无直接对应的原始要求。

<a id="acc-001"></a>

## ACC-001 · 部分验证

**要求：** HR从已有人员档案单独开通员工账号，员工身份绑定personId与companyId，无法凭员工编号自行认领他人资料。

**角色入口：** /hr → 团队 → 账号/派工

**本轮结论与边界：** 本轮服务测试覆盖 HR 为指定公司 person 发工号，越权角色和外公司 person 被拒绝；不依赖邮箱。各网页操作与真实发放仍须验。 2026-11-05 员工账号管理 HTTP 写入新增事务内登录会话检查，隔离 SQLite/D1 覆盖发号、重置、配置与工资单权限，撤销时回滚；新合成会话可发号。GET 查询尚未增加同样的最终会话复核，真实登录、多设备和生产未验。 2026-11-05 补充：账号管理 GET 准备响应后原子复核会话和成员权限；SQLite/D1 合成测试覆盖五种查询的会话撤销、过期、归属变化及并发撤权。隔离中文网页管理员正常搜索并读取人员详情；真实重登、跨账号缓存、其他角色网页和生产尚未验。此前 GET 无最终会话复核的记载已过时。 2026-11-05 账号面板缓存按公司、用户及会话隔离，切换时重挂载；组件模拟迟到密码响应、切换会话及 403 时隐藏敏感信息。隔离中文网页验证管理员正常读操作；真实账号切换、多标签与网络未验。已成功发号但切换时丢失初始密码仍需授权重置，不能自动恢复。 补充：隔离中文浏览器使用代理注入人员搜索 403 后，面板隐藏；这是模拟错误而非真实撤权。 2026-11-05 隔离中文网页真实操作：管理员发放合成工号并退出，同一标签页以合成 HR 账号实际登录，旧密码与选人不再显示；只读库核对旧会话结束与单条工号。HR 登录含完整页面跳转，未验证单页面直接切换、多标签、迟到响应或生产。 2026-11-05 新版网页发号采用按租户与操作人绑定的无密码回执及安全取消，操作编号保存在本浏览器；丢响应后可核查，确认已发号但没收到密码需授权重置。隔离 SQLite/D1 和中文浏览器分别验证丢失成功响应及取消后迟到请求。清除存储或换设备无法自行找回编号；旧客户端和密码重置不具备相同恢复保证，真实断网、多设备和生产未验。 2026-11-05 补充：新版网页重置增加按操作者绑定的无密码回执，重复请求不再次重置；隔离 SQLite/D1 服务及中文网页模拟成功后丢响应，刷新可确认。旧客户端不使用编号不受保护；浏览器取消竞态、真实断网、多设备、Android 和生产尚未验收。 补充：隔离 SQLite/D1 受控交错覆盖取消先提交、重置先提交及同键重置竞争；中文网页模拟延迟并取消，迟到请求返回 409，只读库无重置审计。非真实断网或生产并发。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-employee-login.test.ts:131](../../tests/hr-employee-login.test.ts#L131)；[tests/hr-employee-login.test.ts:524](../../tests/hr-employee-login.test.ts#L524)；[docs/requirements-acceptance-2026-10-29/employee-access-session-20261105.md](../../docs/requirements-acceptance-2026-10-29/employee-access-session-20261105.md)；[tests/hr-employee-login.test.ts](../../tests/hr-employee-login.test.ts)；[src/routes/api/hr/employee-access.ts](../../src/routes/api/hr/employee-access.ts)；[src/modules/hr/core/employee-login.ts](../../src/modules/hr/core/employee-login.ts)；[docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-sqlite-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-sqlite-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-d1-20261105.log.txt)；[tests/browser/hr-employee-access-read.driver.js](../../tests/browser/hr-employee-access-read.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-web-20261105.json)；[tests/hr-employee-access-identity.test.tsx](../../tests/hr-employee-access-identity.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/employee-ui-identity-component-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-ui-identity-component-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/employee-ui-identity-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-ui-identity-web-20261105.json)；[tests/browser/hr-employee-access-denied.driver.js](../../tests/browser/hr-employee-access-denied.driver.js)；[tests/browser/hr-employee-real-switch.driver.js](../../tests/browser/hr-employee-real-switch.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-real-switch-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-real-switch-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/employee-issue-recovery-20261105.md](../../docs/requirements-acceptance-2026-10-29/employee-issue-recovery-20261105.md)；[src/modules/hr/core/employee-issue-recovery.ts](../../src/modules/hr/core/employee-issue-recovery.ts)；[src/blocks/hr/workspace/employee-issue-recovery-panel.tsx](../../src/blocks/hr/workspace/employee-issue-recovery-panel.tsx)；[tests/hr-employee-issue-recovery-ui.test.tsx](../../tests/hr-employee-issue-recovery-ui.test.tsx)；[tests/browser/hr-employee-issue-recovery.driver.js](../../tests/browser/hr-employee-issue-recovery.driver.js)；[tests/browser/hr-employee-issue-cancel.driver.js](../../tests/browser/hr-employee-issue-cancel.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-issue-recovery-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-issue-recovery-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/employee-issue-cancel-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-issue-cancel-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/employee-reset-recovery-20261105.md](../../docs/requirements-acceptance-2026-10-29/employee-reset-recovery-20261105.md)；[tests/hr-employee-reset-recovery-ui.test.tsx](../../tests/hr-employee-reset-recovery-ui.test.tsx)；[tests/browser/hr-employee-reset-recovery.driver.js](../../tests/browser/hr-employee-reset-recovery.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-reset-recovery-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-reset-recovery-web-20261105.json)；[tests/browser/hr-employee-reset-cancel.driver.js](../../tests/browser/hr-employee-reset-cancel.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-reset-cancel-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-reset-cancel-web-20261105.json)

**补充检查表来源：** W3:T07:R002；表行编号及要求文本一致（忽略空白）；表中来源：S14 S15。

**原始需求关联：** 无直接对应的原始要求。

<a id="acc-002"></a>

## ACC-002 · 存在缺口

**要求：** 单人及批量发邀请前显示选中人数、公司和缺失联系方式；跨页选人不误选未授权人员。

**角色入口：** /hr → 团队 → 账号/派工

**本轮结论与边界：** 工号管理已支持按姓名或工号搜索、分页和按选中人员读取状态；逐人发号的权限和跨租户服务测试通过。批量邀请、批量失败处理、真实浏览器及生产大租户验收仍有缺口。 2026-11-05 补充：账号管理 GET 准备响应后原子复核会话和成员权限；SQLite/D1 合成测试覆盖五种查询的会话撤销、过期、归属变化及并发撤权。隔离中文网页管理员正常搜索并读取人员详情；真实重登、跨账号缓存、其他角色网页和生产尚未验。此前 GET 无最终会话复核的记载已过时。 2026-11-09：重复开通已有工号时，在写入回执前原子核对员工版本、有效状态及工号关联和密码修改状态。隔离 SQLite 和本地 D1 合成竞态测试覆盖读取后密码修改状态变化、拒绝过期回执及同键重试读取新状态；真实网页登录、实际密码修改并发及生产未验证。 2026-11-09：网页公司的登录目录设置、员工工资条开关和未绑定员工开关请求均带页面登录会话标识，服务端在客户端提供该标识时拒绝与当前会话不一致的请求；隔离 SQLite/D1 HTTP 合成测试覆盖错误会话无写入和事务中撤销会话。为兼容旧客户端，未提供会话标识的旧请求仍走原有当前会话检查，不具备此跨页面会话绑定；真实浏览器切换账号及生产环境未验。 组件模拟请求补测：实际触发公司设置及绑定、未绑定员工的工资条开关，三种请求均携带对应公司和页面会话；不代表真实浏览器或生产场景已验。 2026-11-09 当前构建在隔离中文浏览器以合成管理员实际登录，进入团队成员并保存未启用的合成公司代码；页面显示保存成功，隔离数据库读回代码、关闭状态及版本。未注入旧会话提交，也未验证工资条开关、真实多标签、其他角色或生产。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/employee-session-settings-browser-20261109.png](../../docs/requirements-acceptance-2026-10-29/evidence/employee-session-settings-browser-20261109.png)；[tests/hr-employee-access-identity.test.tsx](../../tests/hr-employee-access-identity.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-employee-login.test.ts:131](../../tests/hr-employee-login.test.ts#L131)；[docs/requirements-acceptance-2026-10-29/employee-access-session-20261105.md](../../docs/requirements-acceptance-2026-10-29/employee-access-session-20261105.md)；[docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-sqlite-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-sqlite-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-d1-20261105.log.txt)；[tests/browser/hr-employee-access-read.driver.js](../../tests/browser/hr-employee-access-read.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-web-20261105.json)

**补充检查表来源：** W3:T07:R003；表行编号及要求文本一致（忽略空白）；表中来源：S15。

**原始需求关联：** 无直接对应的原始要求。

<a id="acc-003"></a>

## ACC-003 · 存在缺口

**要求：** 邀请链接或二维码有失效时间、单次消费和撤销；重复使用、篡改公司或人员参数均失败且保留日志。

**角色入口：** /hr → 团队 → 账号/派工

**本轮结论与边界：** 当前路径是公司+工号+初始密码，没有证据证明链接/二维码一次性消费、失效及撤销机制。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-employee-login.test.ts:189](../../tests/hr-employee-login.test.ts#L189)

**补充检查表来源：** W3:T07:R004；表行编号及要求文本一致（忽略空白）；表中来源：S15。

**原始需求关联：** 无直接对应的原始要求。

<a id="acc-004"></a>

## ACC-004 · 部分验证

**要求：** 员工没有邮箱仍可用经核验手机号或公司代码加员工号激活；不把普通工号当作密码。

**角色入口：** /hr → 团队 → 账号/派工

**本轮结论与边界：** 本轮隔离测试证明不需邮箱，使用公司、工号和单独初始密码，首登须改密；手机号核验激活及真实现场交付未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-employee-login.test.ts:131](../../tests/hr-employee-login.test.ts#L131)；[tests/hr-employee-login.test.ts:189](../../tests/hr-employee-login.test.ts#L189)

**补充检查表来源：** W3:T07:R005；表行编号及要求文本一致（忽略空白）；表中来源：S15。

**原始需求关联：** 无直接对应的原始要求。

<a id="acc-005"></a>

## ACC-005 · 部分验证

**要求：** 短信或其他激活渠道未开通时可由HR现场发放一次性激活信息；默认公共密码及全员共用账号不可用。

**角色入口：** /hr → 团队 → 账号/派工

**本轮结论与边界：** HR 发放随机初始密码且首次登录强制改密，密码不出现在审计；有效期、现场核验及交付流程尚无证据。 跨公司共享账号不得由单一公司重置全局密码；SQLite/D1 覆盖已关联和读取后并发关联，原密码与会话保留。共享账号遗失密码的自助或经核验恢复流程尚未实现，需人工支持。 最新隔离全套登录服务 SQLite 和 D1 各 17 项通过；未经支持核验前不能由单个租户恢复共享账号。 独立隔离竞态覆盖重置前成员或凭据删除、人员删除、账号映射变化及密码变化：阻断后会话保留；不代表普通用户接口能删除这些记录。 其他公司成员即使已停用仍保守阻断公司单方重置；当前没有不依赖邮箱的共享账号自助找回，提示联系支持不等于该流程已实现。 Android 新增已登录员工主动修改密码入口；隔离 API 26 模拟器和既有服务验证错误旧密码、成功修改及新旧密码重新登录。跨公司角色切换后，未开通工号的公司显示通用引导，返回已开通公司可改密；API 26 英文隔离联调通过。改密提交前现原子复验当前会话，SQLite/D1 覆盖撤销、过期及归属变化，成功时撤销其他会话的服务测试通过；真实多设备、断网、真机与翻译质量未实测。 2026-11-05 员工账号管理 HTTP 写入新增事务内登录会话检查，隔离 SQLite/D1 覆盖发号、重置、配置与工资单权限，撤销时回滚；新合成会话可发号。GET 查询尚未增加同样的最终会话复核，真实登录、多设备和生产未验。 2026-11-05 补充：账号管理 GET 准备响应后原子复核会话和成员权限；SQLite/D1 合成测试覆盖五种查询的会话撤销、过期、归属变化及并发撤权。隔离中文网页管理员正常搜索并读取人员详情；真实重登、跨账号缓存、其他角色网页和生产尚未验。此前 GET 无最终会话复核的记载已过时。 2026-11-05 账号面板缓存按公司、用户及会话隔离，切换时重挂载；组件模拟迟到密码响应、切换会话及 403 时隐藏敏感信息。隔离中文网页验证管理员正常读操作；真实账号切换、多标签与网络未验。已成功发号但切换时丢失初始密码仍需授权重置，不能自动恢复。 补充：隔离中文浏览器使用代理注入人员搜索 403 后，面板隐藏；这是模拟错误而非真实撤权。 2026-11-05 隔离中文网页真实操作：管理员发放合成工号并退出，同一标签页以合成 HR 账号实际登录，旧密码与选人不再显示；只读库核对旧会话结束与单条工号。HR 登录含完整页面跳转，未验证单页面直接切换、多标签、迟到响应或生产。 2026-11-05 新版网页发号采用按租户与操作人绑定的无密码回执及安全取消，操作编号保存在本浏览器；丢响应后可核查，确认已发号但没收到密码需授权重置。隔离 SQLite/D1 和中文浏览器分别验证丢失成功响应及取消后迟到请求。清除存储或换设备无法自行找回编号；旧客户端和密码重置不具备相同恢复保证，真实断网、多设备和生产未验。 2026-11-05 补充：新版网页重置增加按操作者绑定的无密码回执，重复请求不再次重置；隔离 SQLite/D1 服务及中文网页模拟成功后丢响应，刷新可确认。旧客户端不使用编号不受保护；浏览器取消竞态、真实断网、多设备、Android 和生产尚未验收。 补充：隔离 SQLite/D1 受控交错覆盖取消先提交、重置先提交及同键重置竞争；中文网页模拟延迟并取消，迟到请求返回 409，只读库无重置审计。非真实断网或生产并发。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[docs/requirements-acceptance-2026-10-29/password-session-race.md](../../docs/requirements-acceptance-2026-10-29/password-session-race.md)；[tests/hr-employee-login.test.ts:131](../../tests/hr-employee-login.test.ts#L131)；[tests/hr-employee-login.test.ts:189](../../tests/hr-employee-login.test.ts#L189)；[docs/requirements-acceptance-2026-10-29/shared-account-reset-independent-audit.md](../../docs/requirements-acceptance-2026-10-29/shared-account-reset-independent-audit.md)；[docs/requirements-acceptance-2026-10-29/employee-access-session-20261105.md](../../docs/requirements-acceptance-2026-10-29/employee-access-session-20261105.md)；[tests/hr-employee-login.test.ts](../../tests/hr-employee-login.test.ts)；[src/routes/api/hr/employee-access.ts](../../src/routes/api/hr/employee-access.ts)；[src/modules/hr/core/employee-login.ts](../../src/modules/hr/core/employee-login.ts)；[docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-sqlite-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-sqlite-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-d1-20261105.log.txt)；[tests/browser/hr-employee-access-read.driver.js](../../tests/browser/hr-employee-access-read.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-web-20261105.json)；[tests/hr-employee-access-identity.test.tsx](../../tests/hr-employee-access-identity.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/employee-ui-identity-component-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-ui-identity-component-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/employee-ui-identity-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-ui-identity-web-20261105.json)；[tests/browser/hr-employee-access-denied.driver.js](../../tests/browser/hr-employee-access-denied.driver.js)；[tests/browser/hr-employee-real-switch.driver.js](../../tests/browser/hr-employee-real-switch.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-real-switch-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-real-switch-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/employee-issue-recovery-20261105.md](../../docs/requirements-acceptance-2026-10-29/employee-issue-recovery-20261105.md)；[src/modules/hr/core/employee-issue-recovery.ts](../../src/modules/hr/core/employee-issue-recovery.ts)；[src/blocks/hr/workspace/employee-issue-recovery-panel.tsx](../../src/blocks/hr/workspace/employee-issue-recovery-panel.tsx)；[tests/hr-employee-issue-recovery-ui.test.tsx](../../tests/hr-employee-issue-recovery-ui.test.tsx)；[tests/browser/hr-employee-issue-recovery.driver.js](../../tests/browser/hr-employee-issue-recovery.driver.js)；[tests/browser/hr-employee-issue-cancel.driver.js](../../tests/browser/hr-employee-issue-cancel.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-issue-recovery-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-issue-recovery-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/employee-issue-cancel-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-issue-cancel-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/employee-reset-recovery-20261105.md](../../docs/requirements-acceptance-2026-10-29/employee-reset-recovery-20261105.md)；[tests/hr-employee-reset-recovery-ui.test.tsx](../../tests/hr-employee-reset-recovery-ui.test.tsx)；[tests/browser/hr-employee-reset-recovery.driver.js](../../tests/browser/hr-employee-reset-recovery.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-reset-recovery-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-reset-recovery-web-20261105.json)；[tests/browser/hr-employee-reset-cancel.driver.js](../../tests/browser/hr-employee-reset-cancel.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-reset-cancel-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-reset-cancel-web-20261105.json)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/shared-account-reset-sqlite-final2.log`；`work/business-journey-20261029/shared-account-reset-d1-final2.log`；`work/business-journey-20261029/shared-account-login-full-sqlite.log`；`work/business-journey-20261029/shared-account-login-full-d1.log`；`work/business-journey-20261029/shared-account-leave-i18n-final.log`；`work/business-journey-20261029/shared-account-reset-sqlite-final3.log`；`work/business-journey-20261029/shared-account-reset-d1-final3.log`；`work/business-journey-20261029/shared-account-leave-i18n-final2.log`；`work/business-journey-20261029/shared-reset-independent/sqlite-after.log`；`work/business-journey-20261029/shared-reset-independent/d1-after.log`；`work/business-journey-20261029/shared-account-login-anchor-sqlite.log`；`work/business-journey-20261029/shared-account-login-anchor-d1.log`；`work/business-journey-20261029/shared-reset-independent/sqlite-after-final.log`；`work/business-journey-20261029/shared-reset-independent/d1-after-final.log`；`work/business-journey-20261029/android-payroll-theme-live/own-password-evidence.md`；`work/business-journey-20261029/android-payroll-theme-live/instrument-own-password.log`；`work/business-journey-20261029/android-payroll-theme-live/shared-tenant-password-evidence.md`

**补充检查表来源：** W3:T07:R006；表行编号及要求文本一致（忽略空白）；表中来源：S15。

**原始需求关联：** 无直接对应的原始要求。

<a id="acc-006"></a>

## ACC-006 · 部分验证

**要求：** 员工只看自己已开放的考勤、假期、报销、工资单及通知，直接改URL或调用API也不能读同事记录。

**角色入口：** /hr → 团队 → 账号/派工；请假 → 配置/申请/审批/月历；工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** 移动服务测试覆盖员工无权读取同事及财务管理数据、仅查看本人已批准工资；隔离报销服务测试覆盖本人收据、其他员工及跨租户拒绝。全部模块、角色与生产环境仍未逐一验证。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-mobile.test.ts](../../tests/hr-mobile.test.ts)；[tests/hr-claims-live.test.ts](../../tests/hr-claims-live.test.ts)；[docs/claims-acceptance-2026-10-29/README.md](../../docs/claims-acceptance-2026-10-29/README.md)

**补充检查表来源：** W3:T07:R007；表行编号及要求文本一致（忽略空白）；表中来源：S15。

**原始需求关联：** ORI-097。

<a id="acc-007"></a>

## ACC-007 · 存在缺口

**要求：** 模块开关、登录停用和业务数据范围分别执行；关闭工资单模块不影响必要的打卡权限。

**角色入口：** /hr → 团队 → 账号/派工

**本轮结论与边界：** 员工本人工资单配置按公司和人员保存，管理员可在发号前通过搜索和分页选择未绑定人员并核查设置；历史未绑定人员迁移后需核查。Android 8 模拟器曾与合成服务联调；其他业务模块开关、批量配置、浏览器操作及生产验收仍有缺口。 2026-11-04 模板及角色配置受控并发测试修复公司版本冲突误报成员权限变化；SQLite 和本地 D1 验证冲突回滚及真实权限撤销仍被阻止。该证据不代表各业务模块开关、生产或浏览器并发验收。 2026-11-04 受控交错复现未绑定人员工资单设置与新账号创建、发号与权限设置同时发生时，数据安全回滚但误报管理员成员权限变化；现返回记录变化提示，且真正撤权仍阻止写入。SQLite 与本地 D1 测试覆盖；未验证真实浏览器并发及生产数据。 2026-11-05 员工账号管理 HTTP 写入新增事务内登录会话检查，隔离 SQLite/D1 覆盖发号、重置、配置与工资单权限，撤销时回滚；新合成会话可发号。GET 查询尚未增加同样的最终会话复核，真实登录、多设备和生产未验。 2026-11-05 补充：账号管理 GET 准备响应后原子复核会话和成员权限；SQLite/D1 合成测试覆盖五种查询的会话撤销、过期、归属变化及并发撤权。隔离中文网页管理员正常搜索并读取人员详情；真实重登、跨账号缓存、其他角色网页和生产尚未验。此前 GET 无最终会话复核的记载已过时。

**证据：** [tests/hr-employee-login.test.ts](../../tests/hr-employee-login.test.ts)；[tests/hr-employee-rebind-i18n.test.ts](../../tests/hr-employee-rebind-i18n.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/employee-rebind-before-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-rebind-before-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/employee-rebind-full-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-rebind-full-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/employee-rebind-full-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-rebind-full-d1-20261102.log.txt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LivePayslipAccessQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LivePayslipAccessQaTest.kt)；[mobile/android/qa/payslip-switch-live/README.md](../../mobile/android/qa/payslip-switch-live/README.md)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-switch-live-http-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-switch-live-http-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-switch-live-android-api26-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-switch-live-android-api26-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-switch-live-proof-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-switch-live-proof-20261102.json)；[docs/requirements-acceptance-2026-10-29/employee-self-payslip-access.md](../../docs/requirements-acceptance-2026-10-29/employee-self-payslip-access.md)；[tests/hr-payroll-legacy-access.test.ts](../../tests/hr-payroll-legacy-access.test.ts)；[tests/hr-member-self-payslip-migration.test.ts](../../tests/hr-member-self-payslip-migration.test.ts)；[docs/requirements-acceptance-2026-10-29/employee-access-directory-permissions.md](../../docs/requirements-acceptance-2026-10-29/employee-access-directory-permissions.md)；[tests/hr-employee-access-panel.test.tsx](../../tests/hr-employee-access-panel.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-mobile.test.ts:165](../../tests/hr-mobile.test.ts#L165)；[src/config/hr/types.ts](../../src/config/hr/types.ts)；[src/modules/hr/tenant-templates/service.ts](../../src/modules/hr/tenant-templates/service.ts)；[tests/hr-tenant-templates.test.ts](../../tests/hr-tenant-templates.test.ts)；[docs/requirements-acceptance-2026-10-29/tenant-template-concurrency-20261104.md](../../docs/requirements-acceptance-2026-10-29/tenant-template-concurrency-20261104.md)；[docs/requirements-acceptance-2026-10-29/employee-access-session-20261105.md](../../docs/requirements-acceptance-2026-10-29/employee-access-session-20261105.md)；[src/routes/api/hr/employee-access.ts](../../src/routes/api/hr/employee-access.ts)；[src/modules/hr/core/employee-login.ts](../../src/modules/hr/core/employee-login.ts)；[docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-sqlite-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-sqlite-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-session-d1-20261105.log.txt)；[tests/browser/hr-employee-access-read.driver.js](../../tests/browser/hr-employee-access-read.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-access-read-web-20261105.json)

**补充检查表来源：** W3:T07:R008；表行编号及要求文本一致（忽略空白）；表中来源：S15。

**原始需求关联：** 无直接对应的原始要求。

<a id="acc-008"></a>

## ACC-008 · 部分验证

**要求：** 换手机、手机号变更及密码重置需重新验证；HR强制重置和人工找回带原因与审计，不能改掉他人的绑定。

**角色入口：** /hr → 团队 → 账号/派工

**本轮结论与边界：** HR 重置员工密码现必须提供非空原因，服务端将其写入审计，且不记录初始密码；隔离 SQLite/D1 服务测试覆盖空原因拒绝、密码和会话保留、正常重置、权限与跨租户保护。网页有八种语言的原因输入，但真实网页交互和翻译质量未验；旧版重置请求若不带原因会被拒绝。更换设备、手机号身份核验和人工核验流程仍未完成。 2026-11-05 补充：新版网页重置增加按操作者绑定的无密码回执，重复请求不再次重置；隔离 SQLite/D1 服务及中文网页模拟成功后丢响应，刷新可确认。旧客户端不使用编号不受保护；浏览器取消竞态、真实断网、多设备、Android 和生产尚未验收。 补充：隔离 SQLite/D1 受控交错覆盖取消先提交、重置先提交及同键重置竞争；中文网页模拟延迟并取消，迟到请求返回 409，只读库无重置审计。非真实断网或生产并发。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-employee-login.test.ts](../../tests/hr-employee-login.test.ts)；[src/blocks/hr/workspace/employee-access.tsx](../../src/blocks/hr/workspace/employee-access.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/reset-reason-sqlite.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/reset-reason-sqlite.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/reset-reason-d1.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/reset-reason-d1.log.txt)；[docs/requirements-acceptance-2026-10-29/employee-reset-recovery-20261105.md](../../docs/requirements-acceptance-2026-10-29/employee-reset-recovery-20261105.md)；[tests/hr-employee-reset-recovery-ui.test.tsx](../../tests/hr-employee-reset-recovery-ui.test.tsx)；[tests/browser/hr-employee-reset-recovery.driver.js](../../tests/browser/hr-employee-reset-recovery.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-reset-recovery-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-reset-recovery-web-20261105.json)；[tests/browser/hr-employee-reset-cancel.driver.js](../../tests/browser/hr-employee-reset-cancel.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-reset-cancel-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-reset-cancel-web-20261105.json)

**补充检查表来源：** W3:T07:R009；表行编号及要求文本一致（忽略空白）；表中来源：S15。

**原始需求关联：** 无直接对应的原始要求。

<a id="acc-009"></a>

## ACC-009 · 部分验证

**要求：** 离职或停用会撤销会话和新打卡权限；历史工资单访问是否保留按政策配置，不删除财务证据。

**角色入口：** /hr → 团队 → 账号/派工

**本轮结论与边界：** 隔离测试覆盖按公司时区检查新工号登录、离职后离线上传不得新开班、自助人脸录入开始和最终写入的雇佣复核；已有班次可关闭并可撤销模板。现有全局会话、HR 代录、其他模块写入和重新登录关班仍未完整限制；无雇佣记录保留旧行为。

**证据：** [tests/hr-employee-login.test.ts](../../tests/hr-employee-login.test.ts)；[tests/hr-attendance-employment.test.ts](../../tests/hr-attendance-employment.test.ts)；[tests/hr-face.test.ts](../../tests/hr-face.test.ts)；[docs/business-journey-2026-10-29/offboarding-scope.md](../../docs/business-journey-2026-10-29/offboarding-scope.md)

**补充检查表来源：** W3:T07:R010；表行编号及要求文本一致（忽略空白）；表中来源：S14 S15。

**原始需求关联：** 无直接对应的原始要求。

<a id="acc-010"></a>

## ACC-010 · 部分验证

**要求：** 无手机人员仍可由工头人工录工时或在共享设备签到签退；共享设备不暴露上一人的工资和档案。

**角色入口：** 考勤 → 事件/异常/更正/计算；/hr → 团队 → 账号/派工

**本轮结论与边界：** 人员绑定和按授权查看范围有服务测试；共享设备换人/登出后残留数据及无手机人工路径的完整用户验收仍待做。 2026-11-05 账号面板缓存按公司、用户及会话隔离，切换时重挂载；组件模拟迟到密码响应、切换会话及 403 时隐藏敏感信息。隔离中文网页验证管理员正常读操作；真实账号切换、多标签与网络未验。已成功发号但切换时丢失初始密码仍需授权重置，不能自动恢复。 补充：隔离中文浏览器使用代理注入人员搜索 403 后，面板隐藏；这是模拟错误而非真实撤权。 2026-11-05 隔离中文网页真实操作：管理员发放合成工号并退出，同一标签页以合成 HR 账号实际登录，旧密码与选人不再显示；只读库核对旧会话结束与单条工号。HR 登录含完整页面跳转，未验证单页面直接切换、多标签、迟到响应或生产。 2026-11-05 新版网页发号采用按租户与操作人绑定的无密码回执及安全取消，操作编号保存在本浏览器；丢响应后可核查，确认已发号但没收到密码需授权重置。隔离 SQLite/D1 和中文浏览器分别验证丢失成功响应及取消后迟到请求。清除存储或换设备无法自行找回编号；旧客户端和密码重置不具备相同恢复保证，真实断网、多设备和生产未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-mobile.test.ts:130](../../tests/hr-mobile.test.ts#L130)；[tests/hr-mobile.test.ts:232](../../tests/hr-mobile.test.ts#L232)；[docs/requirements-acceptance-2026-10-29/employee-access-session-20261105.md](../../docs/requirements-acceptance-2026-10-29/employee-access-session-20261105.md)；[tests/hr-employee-access-identity.test.tsx](../../tests/hr-employee-access-identity.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/employee-ui-identity-component-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/employee-ui-identity-component-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/employee-ui-identity-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-ui-identity-web-20261105.json)；[tests/browser/hr-employee-access-denied.driver.js](../../tests/browser/hr-employee-access-denied.driver.js)；[tests/browser/hr-employee-real-switch.driver.js](../../tests/browser/hr-employee-real-switch.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-real-switch-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-real-switch-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/employee-issue-recovery-20261105.md](../../docs/requirements-acceptance-2026-10-29/employee-issue-recovery-20261105.md)；[src/modules/hr/core/employee-issue-recovery.ts](../../src/modules/hr/core/employee-issue-recovery.ts)；[src/blocks/hr/workspace/employee-issue-recovery-panel.tsx](../../src/blocks/hr/workspace/employee-issue-recovery-panel.tsx)；[tests/hr-employee-issue-recovery-ui.test.tsx](../../tests/hr-employee-issue-recovery-ui.test.tsx)；[tests/browser/hr-employee-issue-recovery.driver.js](../../tests/browser/hr-employee-issue-recovery.driver.js)；[tests/browser/hr-employee-issue-cancel.driver.js](../../tests/browser/hr-employee-issue-cancel.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/employee-issue-recovery-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-issue-recovery-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/employee-issue-cancel-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/employee-issue-cancel-web-20261105.json)

**补充检查表来源：** W3:T07:R011；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="acc-011"></a>

## ACC-011 · 部分验证

**要求：** 同一账号兼任工头与员工时可切换个人和管理工作区；个人操作不继承全组敏感工资权限。

**角色入口：** /hr → 团队 → 账号/派工；考勤 → 事件/异常/更正/计算

**本轮结论与边界：** 工头与员工关联后可以读取自己的工时而不自动监督自己；双工作区切换与全部敏感数据界面需再验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-mobile.test.ts:426](../../tests/hr-mobile.test.ts#L426)

**补充检查表来源：** W3:T07:R012；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="acc-012"></a>

## ACC-012 · 部分验证

**要求：** 员工端按实际人员语言提供清晰文案和大触控区；第一期中英文完整，后续东南亚语言可扩展。

**角色入口：** /hr及各专业工作台；Android原生界面

**本轮结论与边界：** Android 存在八种语言资源及系统/深浅外观；完整翻译、所有角色页面、低版本设备和触控区本轮未逐项验收。 最新八语目录键、占位符、请求语言与错误信封等隔离检查 13 项通过；这不证明每条翻译质量或各页面视觉通过。 API 26 员工工资详情合成真实 HTTP 测试覆盖中、英、缅语各深浅主题；修复深色系统导航键对比度，其他页面、语言及真机未验证。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[mobile/android/README.md](../../mobile/android/README.md)；[mobile/android/app/src/main/res/values-zh/strings.xml](../../mobile/android/app/src/main/res/values-zh/strings.xml)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/i18n-current-regression.log`；`work/business-journey-20261029/android-payroll-theme-live/evidence.md`

**补充检查表来源：** W3:T07:R013；表行编号及要求文本一致（忽略空白）；表中来源：S06 用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="bio-001"></a>

## BIO-001 · 部分验证

**要求：** HR核验真人后登记人脸参考及人员绑定；录入头像或指纹参考号不自动标记为通过人脸注册。

**角色入口：** 人脸 → 登记/审核；员工打卡

**本轮结论与边界：** 本轮本机响应 stub 测试覆盖员工身份与公司绑定、独立HR审批，登记资料和照片加密；真实人员与证件现场核验未验。 2026-11-04 修复人脸重新采集时旧资料比对提示：模型版本、活体状态、匹配标志和分数、接受标志或同一照片指纹不一致时显示无法确认，而非匹配；明确一致的不匹配仍显示不匹配，新资料仍待独立审核。SQLite 和本地 D1 使用模拟识别服务回归；不证明真实身份、防翻拍或模型准确率。 2026-11-04 人脸档案事务守卫改为以公司记录为锚点，并检查人员、操作人、模板、审核照片、模型、授权及比较结果等；模拟读取后删除或无版本变更篡改时拒绝后续事务，审核交错样例核对无批准审计。测试为合成异常数据库变动，不能推断普通接口允许删除或篡改；未覆盖其他数据库方言和所有竞态。 2026-11-04 档案守卫修复后，以公开静态图和模拟地点的真实 YuNet/SFace/MiniFASNet、临时 SQLite 重新验证登记及独立审核与考勤业务链通过；该测试不含真实手机或现场。网页审核和重新采集页面对无法比较结果采用醒目提示及无障碍 alert；中文审核卡静态组件测试覆盖未知、不匹配和批准前身份确认禁用，真实浏览器及其他语言尚未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-face.test.ts:499](../../tests/hr-face.test.ts#L499)；[tests/hr-face.test.ts:535](../../tests/hr-face.test.ts#L535)；[tests/hr-face.test.ts:571](../../tests/hr-face.test.ts#L571)；[src/modules/hr/face/service.ts](../../src/modules/hr/face/service.ts)；[tests/hr-face.test.ts](../../tests/hr-face.test.ts)；[src/modules/hr/face/retention.ts](../../src/modules/hr/face/retention.ts)；[docs/requirements-acceptance-2026-10-29/evidence/face-profile-guard-model-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-profile-guard-model-20261104.log.txt)；[tests/hr-face-review-alert.test.tsx](../../tests/hr-face-review-alert.test.tsx)

**补充检查表来源：** W3:T08:R002；表行编号及要求文本一致（忽略空白）；表中来源：S07 S14。

**原始需求关联：** 无直接对应的原始要求。

<a id="bio-002"></a>

## BIO-002 · 部分验证

**要求：** 登记界面说明采集用途、保存及替代方式，记录告知版本和适用处理依据；未启用人脸仍能走人工流程。

**角色入口：** 人脸 → 登记/审核；员工打卡

**本轮结论与边界：** stub 测试覆盖告知同意、撤回和模板删除；完整保留期、法律依据及非人脸替代路径的运营验收未完成。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-face.test.ts:499](../../tests/hr-face.test.ts#L499)；[tests/hr-face.test.ts:1320](../../tests/hr-face.test.ts#L1320)

**补充检查表来源：** W3:T08:R003；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="bio-003"></a>

## BIO-003 · 部分验证

**要求：** 打卡时1比1校验当前登录员工与登记参考；活体检测和人脸匹配结果分别保存，不在全体人员中猜测身份。

**角色入口：** 人脸 → 登记/审核；员工打卡

**本轮结论与边界：** 业务接口使用已登记员工1:1模板；2026-11-02 隔离 SQLite 与本地 D1 业务守卫各 36 项通过，使用模拟识别服务。本机真实模型与公开样例的 Python 服务测试 24 项通过，但该次复测没有经过安卓或完整 HR 业务，不能证明真人正确率或防攻击能力。 已修复活体通过标记与分数不一致仍可登记：拒绝缺失、越界或不达阈值的通过结果，以及越界人脸分数；SQLite/D1 各 37 项桩业务测试和真实模型公开样例联调通过，但不证明真人准确率或抗重放能力。 人脸服务响应改为按字节流限量，防止超限内容在校验前被完整缓冲；SQLite/D1 各 43 项组合回归及公开样例真实模型联调通过，不改变活体抗重放能力。 服务端将人脸上班雇佣资格检查前置至会话及照片提交前；SQLite/D1 桩测试覆盖雇佣已结束和既有班次下班，真人和真实数据未验。 API 26 合成账号在选择地点后模拟雇佣结束，界面显示英文联系 HR 提示且不创建人脸会话；真实手机和其他语言未验。 当前基线真实模型与隔离业务复测：公开重编码静态样例通过身份及单帧活体；默认复核产生待审结果，不证明真人识别准确率。 2026-11-03 现行协议重新联调真实模型：默认复核暂扣重编码静态图；隔离公司显式启用自动模式后，该图通过识别和模拟围栏并产生打卡。真实相机、真实定位及攻击防护仍未验。 当前代码基线 b76c3c4e 补充复测：公开样本的真实模型测试 24 项、本地 SQLite 真实模型与业务联调通过；经 JPEG 重编码的静态照片在显式自动模式和模拟有效位置下仍被接受。业务桩及响应限流组合 49 项通过；未覆盖真人、手机摄像头、真实 GPS 或抗攻击指标。 2026-11-04 基线 82700e7d 再以公开静态样例、模拟定位、本地真实 YuNet/SFace/MiniFASNet 和隔离 SQLite 复测：未授权及围栏外拒绝，位置缺失和授权撤销待复核，显式自动模式在模拟有效位置接受重编码静态样例；异常签退经独立管理员更正。脚本以临时数据库推送当前 schema，不验证正式迁移、HR HTTP、安卓、真人、真实 GPS 或防攻击指标。模型服务测试另 24 项通过。 2026-11-05 修复识别服务繁忙、模型不可用或推理异常时提示重拍照片的问题；现返回服务暂不可用、稍后重试。真实本地模型服务持锁测试验证 BUSY 503、隐私输入不回显及释放后恢复；HR 代理模拟三个错误码验证提示。未验证实际高并发容量、手机 UI、真人或防翻拍。 2026-11-05 基线 c1872fdf：真实模型公开样例 25 项，响应桩的 HR 业务 SQLite / 本地 D1 各 49 项；经认证 HR HTTP 处理器与真实模型隔离联调，模拟位置有效且显式开启自动模式时重编码静态图仍可打卡。未验真人、真实网络/GPS、安卓、生产、正式迁移或防攻击准确率。 2026-11-09 用户确认无历史兼容包袱：未保存策略的公司默认改为人工复核，已明确保存的策略不变；SQLite/D1 合成服务验证复核及独立审批，隔离中文网页验证提示和自动模式风险确认。单帧识别仍可能接受静态照片，真人、安卓、生产及真实攻击未验。 2026-11-09 Android 8 模拟器连接隔离服务，在无策略记录的合成公司验证默认复核提示、合成照片待审、独立服务审核及手机读回；识别服务为桩、定位模拟，未验真人或防攻击。

**证据：** [docs/requirements-acceptance-2026-10-29/face-provider-response-limit.md](../../docs/requirements-acceptance-2026-10-29/face-provider-response-limit.md)；[docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-face.test.ts:616](../../tests/hr-face.test.ts#L616)；[docs/requirements-acceptance-2026-10-29/evidence/face-service-20261102.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-service-20261102.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-business-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-business-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-business-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-business-d1-20261102.log.txt)；[src/modules/hr/face/provider.ts](../../src/modules/hr/face/provider.ts)；[docs/requirements-acceptance-2026-10-29/face-score-integrity.md](../../docs/requirements-acceptance-2026-10-29/face-score-integrity.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-clockin-employment-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-clockin-employment-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-clockin-employment-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-clockin-employment-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-employment-ui-api26-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-employment-ui-api26-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-employment-ui-api26-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/face-employment-ui-api26-20261102.json)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFaceEmploymentQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFaceEmploymentQaTest.kt)；[docs/requirements-acceptance-2026-10-29/face-real-current-review-2026-11-02.md](../../docs/requirements-acceptance-2026-10-29/face-real-current-review-2026-11-02.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-review-current-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-review-current-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261103.log.txt)；[tests/manual/hr-face-site-real.mts](../../tests/manual/hr-face-site-real.mts)；[docs/requirements-acceptance-2026-10-29/face-current-architecture-20261103.md](../../docs/requirements-acceptance-2026-10-29/face-current-architecture-20261103.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-current-retest-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/face-current-retest-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261104.log.txt)；[services/face-verifier/tests/test_service.py](../../services/face-verifier/tests/test_service.py)；[tests/hr-face-provider-stream.test.ts](../../tests/hr-face-provider-stream.test.ts)；[docs/HR-FACE-RESEARCH.md](../../docs/HR-FACE-RESEARCH.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-model-baseline-c1872fdf-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-model-baseline-c1872fdf-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-business-sqlite-baseline-c1872fdf-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-business-sqlite-baseline-c1872fdf-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-business-d1-baseline-c1872fdf-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-business-d1-baseline-c1872fdf-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-model-hr-http-baseline-c1872fdf-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-model-hr-http-baseline-c1872fdf-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/face-policy.md](../../docs/requirements-acceptance-2026-10-29/face-policy.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-default-review-browser-20261109.json](../../docs/requirements-acceptance-2026-10-29/evidence/face-default-review-browser-20261109.json)；[tests/hr-attendance-site-face.test.ts](../../tests/hr-attendance-site-face.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/face-default-review-android-20261109.json](../../docs/requirements-acceptance-2026-10-29/evidence/face-default-review-android-20261109.json)；[docs/requirements-acceptance-2026-10-29/evidence/face-default-review-android-notice-20261109.png](../../docs/requirements-acceptance-2026-10-29/evidence/face-default-review-android-notice-20261109.png)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFaceSubmitReviewQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFaceSubmitReviewQaTest.kt)

**补充检查表来源：** W3:T08:R004；表行编号及要求文本一致（忽略空白）；表中来源：S07。

**原始需求关联：** 无直接对应的原始要求。

<a id="bio-004"></a>

## BIO-004 · 待验证

**要求：** 遮挡、低光、施工安全装备及不同肤色设备实测通过率、误拒和人工回退；阈值由试点确定并留版本。

**角色入口：** 人脸 → 登记/审核；员工打卡

**本轮结论与边界：** 本轮没有真人、PPE、低光、多肤色及多设备误拒/误识评估；固定样例测试不能代替试点阈值。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[services/face-verifier/README.md](../../services/face-verifier/README.md)

**补充检查表来源：** W3:T08:R005；表行编号及要求文本一致（忽略空白）；表中来源：R12 R13。

**原始需求关联：** 无直接对应的原始要求。

<a id="bio-005"></a>

## BIO-005 · 存在缺口

**要求：** 服务端验证检测会话、有效期、随机挑战与人员绑定；伪造浏览器success、重复提交照片或回放会话不能直接成功。

**角色入口：** 人脸 → 登记/审核；员工打卡

**本轮结论与边界：** 真实 YuNet/SFace/MiniFASNet 与隔离 HR 服务联调证明：同图追加字节后解码像素不变的重放会被拒绝；同一静态图 JPEG 重编码后仍能被接受。新增 0047 仅对新采集记录像素 HMAC，旧记录无法回填；旧识别服务缺少协议时失败关闭。单帧模型不证明真人、可信采集、防屏幕重拍或注入，准确率及实际手机/工地未验。 修复相同字节并发重放被误分类为会话过期的问题，隔离 SQLite/D1 各 41 项业务桩回归包含注册及上班打卡的冲突注入、待复核和事务回滚；不改善重新编码绕过或证明真人活体。 当前基线复测：新公司默认复核模式下旧协议被拒；自动模式需显式风险确认，确认后重编码静态样例仍可产生打卡，故重放缺口仍存在。 基线 1780371 真实模型隔离复测再次复现默认复核下考勤暂不生效，而显式自动模式接受重编码静态图；旧公司网页提示与保存前确认交互已用合成公司验证，不能证明真人活体或真实管理员已配置。 2026-11-03 现行协议重新联调真实模型：默认复核暂扣重编码静态图；隔离公司显式启用自动模式后，该图通过识别和模拟围栏并产生打卡。真实相机、真实定位及攻击防护仍未验。 当前代码基线 b76c3c4e 补充复测：公开样本的真实模型测试 24 项、本地 SQLite 真实模型与业务联调通过；经 JPEG 重编码的静态照片在显式自动模式和模拟有效位置下仍被接受。业务桩及响应限流组合 49 项通过；未覆盖真人、手机摄像头、真实 GPS 或抗攻击指标。 2026-11-04 基线 82700e7d 再以公开静态样例、模拟定位、本地真实 YuNet/SFace/MiniFASNet 和隔离 SQLite 复测：未授权及围栏外拒绝，位置缺失和授权撤销待复核，显式自动模式在模拟有效位置接受重编码静态样例；异常签退经独立管理员更正。脚本以临时数据库推送当前 schema，不验证正式迁移、HR HTTP、安卓、真人、真实 GPS 或防攻击指标。模型服务测试另 24 项通过。 2026-11-05 当前基线本机真实模型及隔离 SQLite 复测：单张重编码公开静态图在显式自动模式及模拟有效定位下仍被接受；地点越权和围栏外拒绝，定位缺失或授权撤销待复核。25 项模型服务测试通过，不能视为真人、真实 GPS、安卓、生产或抗攻击验收。 2026-11-05 新增 SQLite 只读盘点工具：可统计历史缺失策略和明确自动策略，发现自动模式或异常时返回需关注；五项合成测试通过。该工具不更改历史默认、不证明打卡真实性，也未检查生产或 D1 数据。 2026-11-05 基线 c1872fdf：真实模型公开样例 25 项，响应桩的 HR 业务 SQLite / 本地 D1 各 49 项；经认证 HR HTTP 处理器与真实模型隔离联调，模拟位置有效且显式开启自动模式时重编码静态图仍可打卡。未验真人、真实网络/GPS、安卓、生产、正式迁移或防攻击准确率。 2026-11-09 用户确认无历史兼容包袱：未保存策略的公司默认改为人工复核，已明确保存的策略不变；SQLite/D1 合成服务验证复核及独立审批，隔离中文网页验证提示和自动模式风险确认。单帧识别仍可能接受静态照片，真人、安卓、生产及真实攻击未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-face.test.ts:711](../../tests/hr-face.test.ts#L711)；[tests/hr-face.test.ts:1388](../../tests/hr-face.test.ts#L1388)；[services/face-verifier/README.md](../../services/face-verifier/README.md)；[docs/requirements-acceptance-2026-10-29/face-canonical-replay-2026-11-01.md](../../docs/requirements-acceptance-2026-10-29/face-canonical-replay-2026-11-01.md)；[migrations/d1/0047_face_canonical_fingerprint.sql](../../migrations/d1/0047_face_canonical_fingerprint.sql)；[docs/requirements-acceptance-2026-10-29/evidence/face-byte-race-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-byte-race-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-byte-race-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-byte-race-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/face-real-current-review-2026-11-02.md](../../docs/requirements-acceptance-2026-10-29/face-real-current-review-2026-11-02.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-current-model-policy-web-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/face-current-model-policy-web-20261102.json)；[docs/requirements-acceptance-2026-10-29/evidence/face-legacy-warning-web-20261102.png](../../docs/requirements-acceptance-2026-10-29/evidence/face-legacy-warning-web-20261102.png)；[docs/requirements-acceptance-2026-10-29/evidence/face-review-current-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-review-current-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261103.log.txt)；[tests/manual/hr-face-site-real.mts](../../tests/manual/hr-face-site-real.mts)；[docs/requirements-acceptance-2026-10-29/face-current-architecture-20261103.md](../../docs/requirements-acceptance-2026-10-29/face-current-architecture-20261103.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-current-retest-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/face-current-retest-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-model-current-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-model-current-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261105.log.txt)；[scripts/audit_face_policy_sqlite.py](../../scripts/audit_face_policy_sqlite.py)；[tests/test_face_policy_preflight.py](../../tests/test_face_policy_preflight.py)；[docs/requirements-acceptance-2026-10-29/face-policy.md](../../docs/requirements-acceptance-2026-10-29/face-policy.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-policy-preflight-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-policy-preflight-20261105.log.txt)；[docs/HR-FACE-RESEARCH.md](../../docs/HR-FACE-RESEARCH.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-model-baseline-c1872fdf-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-model-baseline-c1872fdf-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-business-sqlite-baseline-c1872fdf-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-business-sqlite-baseline-c1872fdf-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-business-d1-baseline-c1872fdf-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-business-d1-baseline-c1872fdf-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-model-hr-http-baseline-c1872fdf-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-model-hr-http-baseline-c1872fdf-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-default-review-browser-20261109.json](../../docs/requirements-acceptance-2026-10-29/evidence/face-default-review-browser-20261109.json)；[tests/hr-attendance-site-face.test.ts](../../tests/hr-attendance-site-face.test.ts)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/face-current-regression.log`；`work/business-journey-20261029/face-canonical-real-business.log`

**补充检查表来源：** W3:T08:R006；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="bio-006"></a>

## BIO-006 · 待验证

**要求：** 照片、视频或屏幕翻拍攻击有活体策略；无法判断时进入复核，不能自动扣工资或标记旷工。

**角色入口：** 人脸 → 登记/审核；员工打卡；考勤 → 事件/异常/更正/计算

**本轮结论与边界：** 单帧被动活体有能力，失败和识别不可用的业务复核有 stub 测试；真实打印/视频/屏幕攻击与不误扣薪未按完整链验收。 安卓与网页代录现区分活体必需不可用、未要求和未知；不可用/未知禁用采集，安卓 API 26 合成界面及服务端 SQLite/D1 桩测试通过。旧响应缺要求字段会保守禁用；网页实际交互、真人攻击和其他语言视觉仍未验。 管理后台状态摘要与采集入口统一判断，未知不再误称已关闭，必需活体不可用不显示整体可用；逻辑测试通过，真实浏览器动态验收待做。 已修复活体通过标记与分数不一致仍可登记：拒绝缺失、越界或不达阈值的通过结果，以及越界人脸分数；SQLite/D1 各 37 项桩业务测试和真实模型公开样例联调通过，但不证明真人准确率或抗重放能力。 修复可选活体模式下供应商同时返回接受与明确失败时登记仍保存的问题；SQLite/D1 各 38 项桩业务通过，未请求活体的原配置语义保留，真实活体/攻击未验。 定位异常记录的独立更正审批已在 SQLite/D1 桩服务和真实模型本地样例中验证，原始定位异常保留；这是考勤更正，不证明身份或抗重放。已增加公司级人脸待复核配置，隔离 SQLite/D1 覆盖角色、租户、独立考勤更正与配置竞态；人工和离线考勤不受此设置限制，不证明身份，也不抵御照片重放。旧客户端需升级；真实 Web、Android、真人、部署迁移和翻译质量仍待验证。 Android 26 模拟器在合成待复核事件上验证员工申请、独立管理员服务端审批及手机读取批准结果；未测试摄像头、真实人脸或管理员网页。 Android 26 新增实际客户端会话与人脸验证请求联调，使用合成字节、桩识别服务和模拟定位，不代表摄像头、真实模型、真人或反欺骗验收。 安卓按本公司配置提示需独立审批；唯一待复核人脸上班可先采集下班并合并申请，两条记录审批前不生效，多条歧义要求人工处理。隔离 SQLite/D1 和 API 26 合成联调覆盖，旧客户端仍可能产生重复待复核记录；真实设备、摄像头和主管网页未验。 人脸策略新增自动生效的显式风险确认及审计原因，SQLite/D1 合成服务测试覆盖拒绝未确认、权限撤销和历史回执；未配置的历史公司仍默认为自动，新公司默认为复核，无法防止照片重放，真实网页、活体和多语言母语仍未验。 进程内 SQLite/D1 HTTP 路由覆盖未登录、角色/跨公司、跨站来源、中文缺失确认和成功保存；这不是浏览器实操或真实模型攻击测试。 新建公司在创建事务中默认写入人脸复核，旧公司无记录仍自动；SQLite/D1 合成测试覆盖新旧差异、旧协议拒绝、待审、并发幂等和策略写入失败回滚。部署前需先应用已有 0055 迁移；真实浏览器、实体设备及抗攻击仍未验。 SQLite 人脸、地点及模板合计 90 项、D1 地点 35 项和人脸 38 项合成回归通过；两个创建入口八语言静态提示通过，仍非真实摄像头或网页操作。 Android 26 对新建公司默认复核补充合成请求、员工更正及独立管理员服务端审批；修正后复验位置判断和历史原因显示。识别是固定通过的桩，定位为模拟，未验证实际相机、真人或管理员网页；首次提交与修正后读取使用不同候选包。 真实模型加隔离业务复测：模拟可用定位、无围栏时重编码静态图的识别通过，但默认策略给出 face_review_required 且无已接受打卡；自动模式可直接接受，不构成照片或视频攻击防护验收。 2026-11-03 现行协议重新联调真实模型：默认复核暂扣重编码静态图；隔离公司显式启用自动模式后，该图通过识别和模拟围栏并产生打卡。真实相机、真实定位及攻击防护仍未验。 2026-11-05 当前基线本机真实模型及隔离 SQLite 复测：单张重编码公开静态图在显式自动模式及模拟有效定位下仍被接受；地点越权和围栏外拒绝，定位缺失或授权撤销待复核。25 项模型服务测试通过，不能视为真人、真实 GPS、安卓、生产或抗攻击验收。 2026-11-05 人脸考勤策略 HTTP 写入及回执、策略读取增加会话与权限复核，读取另核对策略版本；模拟识别服务与合成 HTTP 故障注入在 SQLite/D1 套件各 46 项通过。该修复不改变静态照片可通过的风险、历史公司默认自动模式或真实活体能力；真机和生产未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-face.test.ts:1418](../../tests/hr-face.test.ts#L1418)；[tests/hr-face.test.ts:1488](../../tests/hr-face.test.ts#L1488)；[services/face-verifier/README.md](../../services/face-verifier/README.md)；[docs/requirements-acceptance-2026-10-29/face-capture-availability.md](../../docs/requirements-acceptance-2026-10-29/face-capture-availability.md)；[docs/requirements-acceptance-2026-10-29/face-score-integrity.md](../../docs/requirements-acceptance-2026-10-29/face-score-integrity.md)；[docs/requirements-acceptance-2026-10-29/face-held-correction.md](../../docs/requirements-acceptance-2026-10-29/face-held-correction.md)；[docs/requirements-acceptance-2026-10-29/face-policy.md](../../docs/requirements-acceptance-2026-10-29/face-policy.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-policy-risk-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-policy-risk-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-policy-risk-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-policy-risk-d1-20261102.log.txt)；[tests/hr-face-policy-risk-ui.test.tsx](../../tests/hr-face-policy-risk-ui.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/face-policy-risk-http-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-policy-risk-http-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-policy-risk-http-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-policy-risk-http-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-policy-risk-ui-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-policy-risk-ui-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-default-new-company-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-default-new-company-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-default-new-company-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-default-new-company-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-default-create-http-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-default-create-http-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-default-create-http-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-default-create-http-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-default-related-full-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-default-related-full-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-default-site-full-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-default-site-full-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-default-service-full-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-default-service-full-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-default-new-company-ui-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-default-new-company-ui-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/face-new-company-android-20261102.md](../../docs/requirements-acceptance-2026-10-29/face-new-company-android-20261102.md)；[docs/requirements-acceptance-2026-10-29/face-real-current-review-2026-11-02.md](../../docs/requirements-acceptance-2026-10-29/face-real-current-review-2026-11-02.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-review-current-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-review-current-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261103.log.txt)；[tests/manual/hr-face-site-real.mts](../../tests/manual/hr-face-site-real.mts)；[docs/requirements-acceptance-2026-10-29/evidence/face-model-current-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-model-current-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/face-current-architecture-20261103.md](../../docs/requirements-acceptance-2026-10-29/face-current-architecture-20261103.md)

**补充检查表来源：** W3:T08:R007；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="bio-007"></a>

## BIO-007 · 待验证

**要求：** 相机或定位拒绝、网络失败给出下一步和人工申请入口；不通过反复弹权限窗形成死循环。

**角色入口：** 人脸 → 登记/审核；员工打卡；考勤 → 事件/异常/更正/计算

**本轮结论与边界：** 安卓地点页对定位权限拒绝提供应用设置入口，定位服务关闭提供系统定位设置入口；API 26 模拟器组件测试及本地服务联调验证拒绝权限、打开设置、工具授权后返回刷新并重新查询虚构地点。系统授权由测试命令执行，实体设备、永久拒绝、断网恢复和人工考勤未完整验收；多语言提示需人工校对。 2026-11-05 安卓人脸页记录是否请求过定位，拒绝后重入不自动重复请求，仍可主动刷新或打开设置；已授权时自动查找。隔离 API 26 组件及真实系统权限框测试通过；测试界面模拟旧版未保存标记，借助系统解释状态识别此前拒绝。真实升级、永久拒绝、真实手机、全部系统版本、实际 GPS 和生产未验。 2026-11-05 Android 8 合成工号连接隔离实际服务：拒绝定位后关闭并重入未观察到第二次系统提示，测试工具授权后刷新得到地点；未拍照或写入考勤，入口由测试控制器触发，使用开发 schema push、模拟器位置，真机、真实升级及永久拒绝未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[mobile/android/README.md](../../mobile/android/README.md)；[docs/requirements-acceptance-2026-10-29/face-site-page-consistency.md](../../docs/requirements-acceptance-2026-10-29/face-site-page-consistency.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-location-permission-ui-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-location-permission-ui-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-location-recovery-live-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-location-recovery-live-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-location-recovery-proof-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/face-location-recovery-proof-20261102.json)；[docs/requirements-acceptance-2026-10-29/face-capture-availability.md](../../docs/requirements-acceptance-2026-10-29/face-capture-availability.md)

**补充检查表来源：** W3:T08:R008；表行编号及要求文本一致（忽略空白）；表中来源：S07。

**原始需求关联：** 无直接对应的原始要求。

<a id="bio-008"></a>

## BIO-008 · 部分验证

**要求：** 记录定位坐标、精度、时间、工地围栏版本与偏差；仅坐标接近不等于证明真人在现场。

**角色入口：** 考勤 → 事件/异常/更正/计算

**本轮结论与边界：** 打卡采用围栏及位置证据，stub 测试覆盖省略定位不能绕过；API 26 合成模拟器验证默认全公司授权、单点限制、空授权、附近排序、位置权限拒绝与定位关闭。新增整份授权地点结果的跨页快照校验，SQLite/D1 与 Android 单元测试通过；API 26 连接本地服务验证 53 个虚构地点稳定合页与注入变化后清除选择。模拟旧协议缺少快照时，安卓提示联系 HR 更新服务、阻止加载后续页并保留首屏选择；真正旧服务、翻译和现场未验。上述安卓测试未采集人脸或实际打卡。新增 SQLite/D1 各 18 项模拟识别服务业务回归；另以本机真实 YuNet/SFace/MiniFASNet、公开静态图片及模拟坐标验证授权、围栏、复核和一条合成打卡。静态图重新编码仍可通过，不证明真人活体或设备可信；真实工地及定位漂移仍未验证。 人脸上班前置雇佣资格检查后，地点、围栏及待复核关联回归 SQLite/D1 各 36 项通过；合成定位和识别桩不代表实际现场验收。 新版服务声明支持时安卓可手动选择无围栏授权地点，提示提交考勤更正；新版证据签到在自动和复核策略下均待复核，独立审批后可生效。证据会话不能在提交时省略证据，旧服务无能力声明时安卓仍禁用。API 26 合成安卓连接隔离服务完成选择、提交更正及审批后回读；使用识别桩和服务端管理员审批。默认拒绝无证据的旧协议新上班会话及未完成签到；已完成回执恢复及既有班次签退保留原规则。显式启用临时兼容开关后历史自动策略仍存在无围栏接受风险；真实旧 APK 升级、定位、人脸、网页审批和生产迁移仍待验。 人脸管理页显示旧协议兼容开启风险，旧服务器未提供状态时提示待确认；隔离 HTTP 和八语言组件渲染通过，实际浏览器视觉未验。 已修复独立审批后的新版无围栏班次被旧协议直接签退，以及新版无围栏签退被自动接受的缺口；SQLite/本地 D1 合成服务回归各 40 项，真实相机和 GPS 未验。 Android 8 模拟器及隔离真实服务复测无围栏签到审批后签退，员工提交待复核，独立管理员服务批准后关班且无工时；初次测试在表单滚动处失败，收起输入法后新库通过。模型为固定通过的桩，真实相机、GPS 和网页审批未验。 2026-11-04 基线 82700e7d 再以公开静态样例、模拟定位、本地真实 YuNet/SFace/MiniFASNet 和隔离 SQLite 复测：未授权及围栏外拒绝，位置缺失和授权撤销待复核，显式自动模式在模拟有效位置接受重编码静态样例；异常签退经独立管理员更正。脚本以临时数据库推送当前 schema，不验证正式迁移、HR HTTP、安卓、真人、真实 GPS 或防攻击指标。模型服务测试另 24 项通过。 2026-11-04 地点发现 HTTP 返回前增加登录会话及成员权限原子复核；隔离 SQLite 和本地 D1 测试在读取后撤销会话，不返回合成地点。受控交错并非真实网络竞态，其他考勤接口未因此覆盖，不证明 GPS 或活体。 后续受控交错复现列表读取后权限收紧仍返回旧地点；最终原子检查现同时复核地点授权版本、当前页和推荐地点仍可访问及启用。检查后仍可能变化，地点名称和围栏快照未在此处重算；仍须最终打卡服务校验。 Android 8 模拟器连接隔离服务读取 53 个虚构地点，代理模拟第二页 409 后验证列表与选中项清除、继续按钮禁用及提示；未拍照、未模拟真正权限撤销，真实网络及真机仍待验。 2026-11-05 当前基线本机真实模型及隔离 SQLite 复测：单张重编码公开静态图在显式自动模式及模拟有效定位下仍被接受；地点越权和围栏外拒绝，定位缺失或授权撤销待复核。25 项模型服务测试通过，不能视为真人、真实 GPS、安卓、生产或抗攻击验收。 2026-11-05 员工可打卡地点 HTTP 配置写入、回执重试及授权读取增加会话与权限复核，读取复核授权版本；SQLite/D1 合成测试覆盖新增、修改时撤销会话和读取中授权变化。名称/状态在单人配置读取期间可能变化，发现和打卡各自重验；真实 GPS、防定位伪造、真机和生产未验。 2026-11-05 Android 8 合成员工连接隔离服务，公司两个启用地点中仅允许一个；返回及界面均只显示授权地点，未拍照或打卡。真实位置、附近距离、实体机和全部权限组合未验。 2026-11-05 基线 c1872fdf：真实模型公开样例 25 项，响应桩的 HR 业务 SQLite / 本地 D1 各 49 项；经认证 HR HTTP 处理器与真实模型隔离联调，模拟位置有效且显式开启自动模式时重编码静态图仍可打卡。未验真人、真实网络/GPS、安卓、生产、正式迁移或防攻击准确率。 2026-11-05 地点发现 HTTP 在返回前核对全量授权地点和围栏快照；SQLite/D1 受控变化及 251 个合成地点通过。最终检查后仍可变化，真实 GPS、真机和生产规模未验。 2026-11-05 Android 8 隔离模拟器连接当前服务，53 个合成地点跨页变化后旧选择清除；未使用相机或真实 GPS，非生产验收。 2026-11-10 修复旧的无效宽松围栏在安卓地点列表中可能被误当作普通警告选择：只有服务声明支持无有效围栏待复核时才允许选择，并显示复核说明。SQLite/D1 隔离服务各验证一例在显式自动模式下仍待复核、不创建班次；Android 单元测试 18 项通过，Android 8 模拟器合成界面验证旧服务禁用和新服务选择提示。模型为桩，未联机测试此页面、真实 GPS、人脸或现场；八语言新文案未母语审校。

**证据：** [mobile/android/app/src/androidTest/java/com/workpasshub/android/FaceSitePickerTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/FaceSitePickerTest.kt)；[mobile/android/app/src/test/java/com/workpasshub/android/FaceSiteDiscoveryTest.kt](../../mobile/android/app/src/test/java/com/workpasshub/android/FaceSiteDiscoveryTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/face-unfenced-clockout-android-first-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-unfenced-clockout-android-first-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-unfenced-clockout-android-final-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-unfenced-clockout-android-final-20261103.log.txt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LivePendingFaceClockQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LivePendingFaceClockQaTest.kt)；[docs/requirements-acceptance-2026-10-29/face-site-page-consistency.md](../../docs/requirements-acceptance-2026-10-29/face-site-page-consistency.md)；[tests/hr-attendance-site-face.test.ts](../../tests/hr-attendance-site-face.test.ts)；[docs/requirements-acceptance-2026-10-29/face-site-real-journey.md](../../docs/requirements-acceptance-2026-10-29/face-site-real-journey.md)；[docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-face.test.ts:292](../../tests/hr-face.test.ts#L292)；[src/blocks/hr/attendance-workspace/event-evidence.tsx:96](../../src/blocks/hr/attendance-workspace/event-evidence.tsx#L96)；[docs/requirements-acceptance-2026-10-29/android-unit-20261102.md](../../docs/requirements-acceptance-2026-10-29/android-unit-20261102.md)；[docs/requirements-acceptance-2026-10-29/face-site-page-consistency.md](../../docs/requirements-acceptance-2026-10-29/face-site-page-consistency.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-clockin-employment-site-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-clockin-employment-site-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-clockin-employment-site-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-clockin-employment-site-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-setup-ui-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-setup-ui-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-setup-ui-first-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-setup-ui-first-20261103.log.txt)；[tests/hr-face-evidence-migration.test.ts](../../tests/hr-face-evidence-migration.test.ts)；[tests/hr-attendance-site-face.test.ts](../../tests/hr-attendance-site-face.test.ts)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFaceSubmitReviewQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFaceSubmitReviewQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-live-submit-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-live-submit-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-live-approved-first-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-live-approved-first-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-live-approved-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-live-approved-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-ui-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-ui-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-live-verification.mts.txt](../../docs/requirements-acceptance-2026-10-29/evidence/unfenced-face-live-verification.mts.txt)；[docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-http-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-http-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-http-20261103.mts.txt](../../docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-http-20261103.mts.txt)；[docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-android-submit-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-android-submit-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-android-approved-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-android-approved-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-approval-20261103.mts.txt](../../docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-approval-20261103.mts.txt)；[docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/legacy-face-cutoff-d1-20261103.log.txt)；[tests/hr-face-legacy-notice.test.tsx](../../tests/hr-face-legacy-notice.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/face-legacy-warning-http-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/face-legacy-warning-http-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/face-legacy-warning-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-legacy-warning-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-legacy-warning-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-legacy-warning-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261104.log.txt)；[src/routes/api/hr/attendance.ts](../../src/routes/api/hr/attendance.ts)；[src/modules/hr/attendance/site-access.ts](../../src/modules/hr/attendance/site-access.ts)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-409-android-api26-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-409-android-api26-20261104.json)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-409-android-api26-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-409-android-api26-20261104.log.txt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFaceSitePaginationQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFaceSitePaginationQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/face-model-current-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-model-current-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-current-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-site-selected-android-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/face-site-selected-android-20261105.json)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFaceSiteAuthorizationQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveFaceSiteAuthorizationQaTest.kt)；[docs/HR-FACE-RESEARCH.md](../../docs/HR-FACE-RESEARCH.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-model-baseline-c1872fdf-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-model-baseline-c1872fdf-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-business-sqlite-baseline-c1872fdf-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-business-sqlite-baseline-c1872fdf-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-business-d1-baseline-c1872fdf-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-business-d1-baseline-c1872fdf-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-model-hr-http-baseline-c1872fdf-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-model-hr-http-baseline-c1872fdf-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-discovery-proof-sqlite-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-discovery-proof-sqlite-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-discovery-proof-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-discovery-proof-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/face-discovery-android-current-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/face-discovery-android-current-20261105.json)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/android-face-sites/evidence.md`

**补充检查表来源：** W3:T08:R009；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** ORI-058, ORI-095。

<a id="bio-009"></a>

## BIO-009 · 待验证

**要求：** 设备Face ID或Touch ID仅作为账号设备验证，不冒充工人与档案人脸的比对证据。

**角色入口：** 人脸 → 登记/审核；员工打卡

**本轮结论与边界：** 当前采用服务端 1:1 人脸识别；未以设备 Face ID/Touch ID作为员工身份比对的验收依据，也未验设备生物识别登录。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[src/modules/hr/face/provider.ts](../../src/modules/hr/face/provider.ts)；[services/face-verifier/README.md](../../services/face-verifier/README.md)

**补充检查表来源：** W3:T08:R010；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="bio-010"></a>

## BIO-010 · 部分验证

**要求：** 参考脸重录要HR审批或现场核验，撤销旧参考；新旧版本、原因、操作人和时间可调查。

**角色入口：** 人脸 → 登记/审核；员工打卡

**本轮结论与边界：** stub 测试覆盖重录新版本、旧参考清除、独立审批与撤销；真实员工现场更换和历史界面尚未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-face.test.ts:1248](../../tests/hr-face.test.ts#L1248)；[tests/hr-face.test.ts:1362](../../tests/hr-face.test.ts#L1362)

**补充检查表来源：** W3:T08:R011；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="bio-011"></a>

## BIO-011 · 部分验证

**要求：** 生物数据和照片私有存储、按权限访问、设置保留与删除任务；删除模板不删掉必要的考勤业务结果。

**角色入口：** 人脸 → 登记/审核；员工打卡；/hr → 文件/到期；人员 → 资料

**本轮结论与边界：** stub 测试证明模板/复核照片加密、撤回或停用清除参考；跨系统定期保留/删除任务与全系统删除证明未验。 安卓启动时尽力清理遗留人脸拍照临时文件，异常拍照启动时亦尝试删除；JVM 和 API 26 合成缓存文件验证有效且未删除无关文件。未测试真实相机、系统备份或安全擦除，进程不重启及删除失败时仍可能残留。 2026-11-10 Android 8 模拟器虚拟前置相机实际运行当前 CameraX 组件，验证拍照、组件卸载重建后再次拍照、图片大小、首次照片无 GPS 和原始时间 EXIF 标签、缓存临时文件清除。未测试实体摄像头、真人、完整应用交互、上传、识别、系统备份或安全擦除。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-face.test.ts:499](../../tests/hr-face.test.ts#L499)；[tests/hr-face.test.ts:1529](../../tests/hr-face.test.ts#L1529)；[docs/requirements-acceptance-2026-10-29/face-current-architecture-20261103.md](../../docs/requirements-acceptance-2026-10-29/face-current-architecture-20261103.md)；[docs/requirements-acceptance-2026-10-29/evidence/face-camera-api26-current-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/face-camera-api26-current-20261110.log.txt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/FaceCameraPreviewApi26Test.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/FaceCameraPreviewApi26Test.kt)

**补充检查表来源：** W3:T08:R012；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="bio-012"></a>

## BIO-012 · 部分验证

**要求：** 识别供应商停用、额度不足或超时不拖垮考勤；显示待复核且保留工头人工登记，试点数据不上公共模型。

**角色入口：** 人脸 → 登记/审核；员工打卡；考勤 → 事件/异常/更正/计算

**本轮结论与边界：** 本轮 stub 测试识别服务故障保留待复核尝试；全部断网、队列恢复、人工登记和外部服务能力/额度场景未逐项验收。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap)；[tests/hr-face.test.ts:1488](../../tests/hr-face.test.ts#L1488)

**补充检查表来源：** W3:T08:R013；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="att-001"></a>

## ATT-001 · 部分验证

**要求：** 工头可对责任工地人员手工录入起止及工时、提交审核；用户不使用人脸或手机时仍可完成结算来源登记。

**角色入口：** /hr → 工时；主管工作台 → 工时

**本轮结论与边界：** 隔离服务测试覆盖工头范围、工时审核及金额上限；实际工地人工录入至工资完整用户动线待验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap)；[tests/hr-operations.test.ts:649](../../tests/hr-operations.test.ts#L649)

**补充检查表来源：** W3:T09:R002；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="att-002"></a>

## ATT-002 · 部分验证

**要求：** 手工签到和手工签退保留独立入口及来源标记；不能用已填总工时冒充实时原始签到签退事件。

**角色入口：** 考勤 → 事件/异常/更正/计算

**本轮结论与边界：** 原始事件模型区分类型和来源并验证手工签到竞争；实时手工两个入口及所有界面流程未逐项验收。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-attendance.test.ts:434](../../tests/hr-attendance.test.ts#L434)；[src/blocks/hr/attendance-workspace/events.tsx](../../src/blocks/hr/attendance-workspace/events.tsx)

**补充检查表来源：** W3:T09:R003；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="att-003"></a>

## ATT-003 · 部分验证

**要求：** 本人手机签到及签退产生唯一原始事件，包含人员、公司、工地、设备、采集及接收时间和证据状态。

**角色入口：** 考勤 → 事件/异常/更正/计算

**本轮结论与边界：** 服务测试覆盖事件幂等、采集/接收和状态；真实手机端设备时间及可用性尚未验证。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-attendance.test.ts:370](../../tests/hr-attendance.test.ts#L370)；[src/blocks/hr/attendance-workspace/event-evidence.tsx:21](../../src/blocks/hr/attendance-workspace/event-evidence.tsx#L21)

**补充检查表来源：** W3:T09:R004；表行编号及要求文本一致（忽略空白）；表中来源：S07。

**原始需求关联：** ORI-058。

<a id="att-004"></a>

## ATT-004 · 部分验证

**要求：** 同一人同日可在多个工地工作并保存多段工时；明确时间段跨工地重叠时服务端阻止提交。

**角色入口：** 考勤 → 事件/异常/更正/计算；/hr → 工时；主管工作台 → 工时

**本轮结论与边界：** 隔离服务测试同日跨工地工作、返回及重叠阻止；真实现场切换页面待验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap)；[tests/hr-operations.test.ts:751](../../tests/hr-operations.test.ts#L751)

**补充检查表来源：** W3:T09:R005；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="att-005"></a>

## ATT-005 · 部分验证

**要求：** 跨夜22时到次日06时明确所属业务日和假期归属；现有拆两日方案可用，新增单段跨夜须独立验收。

**角色入口：** 考勤 → 事件/异常/更正/计算；班次与排班 → 班次/安排/模拟；工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** 隔离服务的合成 22:00–06:00 夜班与跨午夜休息已验证打卡同步、排班计算、分日工时草稿、角色审批及工资预览来源；本次日期跨月。未验证真实设备、网络客户端、真实场所或其他时区，仍为部分验证。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-scheduling-calculation.test.ts:428](../../tests/hr-scheduling-calculation.test.ts#L428)；[tests/hr-attendance.test.ts](../../tests/hr-attendance.test.ts)；[docs/requirements-acceptance-2026-10-29/overnight-payroll-journey.md](../../docs/requirements-acceptance-2026-10-29/overnight-payroll-journey.md)；[docs/requirements-acceptance-2026-10-29/evidence/overnight-payroll-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/overnight-payroll-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/overnight-payroll-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/overnight-payroll-d1-20261102.log.txt)

**补充检查表来源：** W3:T09:R006；表行编号及要求文本一致（忽略空白）；表中来源：S08。

**原始需求关联：** ORI-060, ORI-095。

<a id="att-006"></a>

## ATT-006 · 部分验证

**要求：** 支持一日多次签到签退及休息配对，不限制为仅一组；漏签、重复签、顺序异常给出人工处理入口。

**角色入口：** 考勤 → 事件/异常/更正/计算

**本轮结论与边界：** 模拟四事件考勤保留签到、休息、签退并处理顺序；任意多段、所有餐卡硬件与异常用户流程待验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-attendance.test.ts:301](../../tests/hr-attendance.test.ts#L301)；[tests/hr-attendance.test.ts:491](../../tests/hr-attendance.test.ts#L491)

**补充检查表来源：** W3:T09:R007；表行编号及要求文本一致（忽略空白）；表中来源：S08。

**原始需求关联：** 无直接对应的原始要求。

<a id="att-007"></a>

## ATT-007 · 部分验证

**要求：** 原始打卡与修正工时分别显示；修正留原值、改后值、原因、附件和审批，不改写原始设备证据。

**角色入口：** 考勤 → 事件/异常/更正/计算

**本轮结论与边界：** 测试覆盖修正后重算和下游已提交时阻止修正，原始证据独立；真实附件及多角色实际操作待验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-attendance.test.ts:663](../../tests/hr-attendance.test.ts#L663)；[tests/hr-attendance.test.ts:717](../../tests/hr-attendance.test.ts#L717)

**补充检查表来源：** W3:T09:R008；表行编号及要求文本一致（忽略空白）；表中来源：S07 S08。

**原始需求关联：** 无直接对应的原始要求。

<a id="att-008"></a>

## ATT-008 · 部分验证

**要求：** 日月视图可筛缺卡、迟到、早退、工时不足、缺勤和待复核，点击能查看触发规则和关联原始记录。

**角色入口：** 考勤 → 事件/异常/更正/计算

**本轮结论与边界：** 事件列表日期/人员/工地筛选和证据详情存在；缺卡、迟到、早退、缺勤等全部筛选及日月大规模界面需单独验。已修复员工雇佣期外依据排班误推断缺勤等异常；SQLite/D1 定向各 3 项及 Android 合同测试通过，原打卡证据保留。无雇佣记录沿用旧推断；实际客户端界面、生产数据与全部派工并发仍待验。 API 26 隔离真实服务已验证入离职边界、雇佣间隔、原始证据保留与员工/主管权限；月份及主管选人通过控制器设置，选择器、Web 与真机仍待验。

**证据：** [src/blocks/hr/attendance-workspace/events.tsx](../../src/blocks/hr/attendance-workspace/events.tsx)；[src/blocks/hr/attendance-workspace/days.tsx](../../src/blocks/hr/attendance-workspace/days.tsx)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/attendance-employment-absence-evidence.md`；`work/business-journey-20261029/attendance-employment-live/evidence.md`

**补充检查表来源：** W3:T09:R009；表行编号及要求文本一致（忽略空白）；表中来源：S08。

**原始需求关联：** ORI-063。

<a id="att-009"></a>

## ATT-009 · 部分验证

**要求：** 补建缺失日期只生成待处理占位，不自动制造已出勤或缺勤结论；撤回补建不删除原始事件。

**角色入口：** 考勤 → 事件/异常/更正/计算；排班计划 → 团队/计划/日例外

**本轮结论与边界：** 隔离测试验证补建占位取消时保留原始状态、撤回后可再建；月度批处理实际操作未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-attendance.test.ts:843](../../tests/hr-attendance.test.ts#L843)；[tests/hr-attendance.test.ts:1704](../../tests/hr-attendance.test.ts#L1704)

**补充检查表来源：** W3:T09:R010；表行编号及要求文本一致（忽略空白）；表中来源：S08。

**原始需求关联：** 无直接对应的原始要求。

<a id="att-010"></a>

## ATT-010 · 部分验证

**要求：** 工头只能录入和提交负责范围内人员；调工地后旧记录仍保留原归属，HR审核范围由服务端控制。

**角色入口：** 考勤 → 事件/异常/更正/计算；/hr → 团队 → 账号/派工

**本轮结论与边界：** 服务测试覆盖工头有效日期和工地权限；真实派工变更与历史访问的完整界面未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap)；[tests/hr-operations.test.ts:649](../../tests/hr-operations.test.ts#L649)

**补充检查表来源：** W3:T09:R011；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** ORI-038。

<a id="att-011"></a>

## ATT-011 · 部分验证

**要求：** 批量录工时先选公司工地日期和人员，再统一填模板、逐人例外和预览；保存草稿及提交失败均可恢复。

**角色入口：** 批量工时 → 名单/模板/例外/预览/保存/提交

**本轮结论与边界：** 存在工时批量模块；本轮未从页面验证模板、逐人例外及断线恢复全流程。

**证据：** [tests/hr-time-batch-integration.test.ts](../../tests/hr-time-batch-integration.test.ts)；[src/modules/hr/operations/time-commands.ts](../../src/modules/hr/operations/time-commands.ts)

**补充检查表来源：** W3:T09:R012；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="att-012"></a>

## ATT-012 · 部分验证

**要求：** 批量提交验证整批冲突并返回具体人员原因；重复点击和网络重试不重复建工时，原子性策略明确。

**角色入口：** 批量工时 → 名单/模板/例外/预览/保存/提交

**本轮结论与边界：** 隔离 SQLite 与本地 D1 复测分单元冲突、重复回执、保存及提交时并发更改：单元内最多十人原子处理，冲突可定位人员且无重复工时或提交审计；已完成的其他单元保留，整批可能部分完成。仅覆盖受测时序，网页、客户端断网、完整全批预检及生产仍待验。 批量工时 HTTP 写入现于最终事务和回执重放前复核会话；合成 SQLite/D1 处理器测试验证撤销后无工时及回执，重新登录可安全重试。GET 返回前也复核会话与成员权限，并核对本页实际披露人员的当前工地范围；合成 HTTP 处理器在 SQLite/D1 测试响应前撤销会话、人员分配及回执重放。各页并非统一历史快照，真实网络及生产未验。 Android 8 合成工号登录隔离业务服务后完成 26 人跨页建批、响应截断后重启回执恢复、冲突阻断、25 人分单元提交及 HR/员工回读；原恢复阶段在完成提交后因旧登录页等待失败，修正测试脚本后在同批继续完成角色和重启回读。数据库核对无重复目标；本机模拟响应丢失，真实网络、跨租户、实体机及生产仍未验。

**证据：** [tests/hr-time-batch-integration.test.ts](../../tests/hr-time-batch-integration.test.ts)；[docs/requirements-acceptance-2026-10-29/time-batch-conflict-20261109.md](../../docs/requirements-acceptance-2026-10-29/time-batch-conflict-20261109.md)；[docs/requirements-acceptance-2026-10-29/android-api26-attendance-batch-20261109.md](../../docs/requirements-acceptance-2026-10-29/android-api26-attendance-batch-20261109.md)；[docs/requirements-acceptance-2026-10-29/time-batch-android-live-20261109.md](../../docs/requirements-acceptance-2026-10-29/time-batch-android-live-20261109.md)

**补充检查表来源：** W3:T09:R013；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="att-013"></a>

## ATT-013 · 部分验证

**要求：** 已批准工时不可直接覆盖；作废需理由及审计，有结算来源时给出调整路径。

**角色入口：** /hr → 工时；主管工作台 → 工时；工资更正 → 原单/预览/独立批准/发布/资金历史

**本轮结论与边界：** 服务测试验证只有审核人可作废已提交/批准工时，并保护工资已采用来源；所有已结算工时变动调整链仍不足。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap)；[tests/hr-operations.test.ts:885](../../tests/hr-operations.test.ts#L885)；[tests/hr-payroll-settlement.test.ts:1235](../../tests/hr-payroll-settlement.test.ts#L1235)

**补充检查表来源：** W3:T09:R014；表行编号及要求文本一致（忽略空白）；表中来源：S08。

**原始需求关联：** 无直接对应的原始要求。

<a id="att-014"></a>

## ATT-014 · 部分验证

**要求：** 工资组成引用具体批准工时版本；工时更正不会默改已批准工资，调整后能追溯原记录。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情；工资更正 → 原单/预览/独立批准/发布/资金历史

**本轮结论与边界：** 工资来源快照与变更保护在隔离测试通过；已采用数量变化的所有跨期调整仍未完成。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap)；[tests/hr-payroll-settlement.test.ts:241](../../tests/hr-payroll-settlement.test.ts#L241)；[tests/hr-payroll-settlement.test.ts:1235](../../tests/hr-payroll-settlement.test.ts#L1235)

**补充检查表来源：** W3:T09:R015；表行编号及要求文本一致（忽略空白）；表中来源：S08 S18。

**原始需求关联：** 无直接对应的原始要求。

<a id="att-015"></a>

## ATT-015 · 部分验证

**要求：** 日明细按日期、人员、工地和异常筛选，可查看所选工地与实际位置、照片权限、备注及分页。

**角色入口：** 考勤 → 事件/异常/更正/计算；/hr → 文件/到期；人员 → 资料

**本轮结论与边界：** 代码有日期/工地查询及事件位置与附件详情；部门职位、多月组合、照片列表和规模尚需用户端验证。

**证据：** [src/blocks/hr/attendance-workspace/events.tsx:86](../../src/blocks/hr/attendance-workspace/events.tsx#L86)；[src/blocks/hr/attendance-workspace/event-evidence.tsx:96](../../src/blocks/hr/attendance-workspace/event-evidence.tsx#L96)

**补充检查表来源：** W3:T09:R016；表行编号及要求文本一致（忽略空白）；表中来源：S07。

**原始需求关联：** 无直接对应的原始要求。

<a id="att-016"></a>

## ATT-016 · 部分验证

**要求：** 离线事件保留设备时间与服务器接收时间，恢复后按幂等键补传；未经服务端验证不显示为验证成功。

**角色入口：** 考勤 → 事件/异常/更正/计算

**本轮结论与边界：** 服务模拟离线重放、事件时间和幂等；真实手机长休眠/重启及Web离线持久采集未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-attendance.test.ts:301](../../tests/hr-attendance.test.ts#L301)；[tests/hr-attendance.test.ts:338](../../tests/hr-attendance.test.ts#L338)

**补充检查表来源：** W3:T09:R017；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="att-017"></a>

## ATT-017 · 存在缺口

**要求：** 工地切换先结束前一工作段或明确转场流程；交通和休息时间是否计费由规则解释，避免重复计算。

**角色入口：** 考勤 → 事件/异常/更正/计算；计量与津贴 → 策略/算例/计量单

**本轮结论与边界：** 同日跨工地时间重叠有服务守卫；独立交通段及带薪休息资格/计费未找到完整模型。 2026-11-09 隔离 SQLite 与本地 D1 服务定向测试：默认公司打卡权限下，同一合成员工依次上传两个工地各 60 分钟的离线人工考勤，中间 30 分钟未并入工作段；原工地未结束时另一工地开始事件不能开启第二工作段。无项目分配时未自动创建工资工时。该测试不使用真人、人脸或实际手机，不证明转场、交通或休息计费配置已经实现。

**证据：** [tests/hr-attendance-site-face.test.ts](../../tests/hr-attendance-site-face.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap)；[tests/hr-operations.test.ts:751](../../tests/hr-operations.test.ts#L751)

**补充检查表来源：** W3:T09:R018；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="shr-001"></a>

## SHR-001 · 部分验证

**要求：** 班次有编号名称、启用、生效日期及复制，复制后生成独立版本，不能改变旧工时已采用的规则。

**角色入口：** 班次与排班 → 班次/安排/模拟

**本轮结论与边界：** 隔离测试覆盖班次发布与历史版本冻结；复制、停用的所有用户入口未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-scheduling.test.ts:212](../../tests/hr-scheduling.test.ts#L212)

**补充检查表来源：** W3:T10:R002；表行编号及要求文本一致（忽略空白）；表中来源：S05 S10。

**原始需求关联：** ORI-057。

<a id="shr-002"></a>

## SHR-002 · 部分验证

**要求：** 每周各日配置上班下班、跨夜、半天、休息日和多段休息，预览至少包含正常工作日、休息日和公共假期。

**角色入口：** 班次与排班 → 班次/安排/模拟；考勤 → 事件/异常/更正/计算

**本轮结论与边界：** 计算覆盖休息、跨夜及公假分类；图示独立半天类型和所有每餐组合未逐一验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-scheduling-calculation.test.ts:389](../../tests/hr-scheduling-calculation.test.ts#L389)；[tests/hr-scheduling-calculation.test.ts:428](../../tests/hr-scheduling-calculation.test.ts#L428)

**补充检查表来源：** W3:T10:R003；表行编号及要求文本一致（忽略空白）；表中来源：S10 S11。

**原始需求关联：** ORI-057。

<a id="shr-003"></a>

## SHR-003 · 部分验证

**要求：** 迟到早退可配置宽限、计量单位及取整；展示扣减解释，启用前经过适用性核验，不能默认惩罚性扣款。

**角色入口：** 班次与排班 → 班次/安排/模拟；计量与津贴 → 策略/算例/计量单

**本轮结论与边界：** 计算测试验证宽限仅改异常标识且不直接扣工资；客户实际政策资格和合法性仍需确定。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-scheduling-calculation.test.ts:299](../../tests/hr-scheduling-calculation.test.ts#L299)

**补充检查表来源：** W3:T10:R004；表行编号及要求文本一致（忽略空白）；表中来源：S10。

**原始需求关联：** 无直接对应的原始要求。

<a id="shr-004"></a>

## SHR-004 · 部分验证

**要求：** 普通及提前加班分别配置最短时长、取整单位和方向；15分钟边界前后各测一次，未授权提前到岗不自动计薪。

**角色入口：** 班次与排班 → 班次/安排/模拟；计量与津贴 → 策略/算例/计量单

**本轮结论与边界：** 隔离计算覆盖早/晚加班独立规则、最短时间和取整；客户加班授权规则与所有边界条件未全部验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-scheduling-calculation.test.ts:216](../../tests/hr-scheduling-calculation.test.ts#L216)；[tests/hr-scheduling-calculation.test.ts:257](../../tests/hr-scheduling-calculation.test.ts#L257)；[tests/hr-scheduling-calculation.test.ts:272](../../tests/hr-scheduling-calculation.test.ts#L272)

**补充检查表来源：** W3:T10:R005；表行编号及要求文本一致（忽略空白）；表中来源：S10。

**原始需求关联：** ORI-061, ORI-095。

<a id="shr-005"></a>

## SHR-005 · 部分验证

**要求：** 午晚餐可按实际打卡配对或固定规则扣休息，缺餐卡进入异常；同一休息不被重复扣除。

**角色入口：** 考勤 → 事件/异常/更正/计算；班次与排班 → 班次/安排/模拟

**本轮结论与边界：** 计算测试覆盖固定/实际休息组合和避免重叠重复扣除；指定餐卡编号及每餐缺卡策略未全面配置。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-scheduling-calculation.test.ts:100](../../tests/hr-scheduling-calculation.test.ts#L100)；[tests/hr-scheduling-calculation.test.ts:115](../../tests/hr-scheduling-calculation.test.ts#L115)

**补充检查表来源：** W3:T10:R006；表行编号及要求文本一致（忽略空白）；表中来源：S10 S11。

**原始需求关联：** ORI-059。

<a id="shr-006"></a>

## SHR-006 · 部分验证

**要求：** 正常、休息日、公共假期和多种加班档位分开计算；1.0到3.0及固定金额均有条件和法定适用说明。

**角色入口：** 计量与津贴 → 策略/算例/计量单；工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** 计算区分正常、休息日和公假；任意加班档别名、固定金额及法定适用引擎未完整证明。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-scheduling-calculation.test.ts:389](../../tests/hr-scheduling-calculation.test.ts#L389)；[tests/hr-scheduling-calculation.test.ts:416](../../tests/hr-scheduling-calculation.test.ts#L416)

**补充检查表来源：** W3:T10:R007；表行编号及要求文本一致（忽略空白）；表中来源：S09 S11。

**原始需求关联：** ORI-060, ORI-061, ORI-062, ORI-095。

<a id="shr-007"></a>

## SHR-007 · 待验证

**要求：** 迟到抵消加班、公共假期抵消等竞品选项默认不直接照搬；规则获确认且提供合法计算例子后才能启用。

**角色入口：** 计量与津贴 → 策略/算例/计量单

**本轮结论与边界：** 宽限不直接自动扣薪有测试；迟到抵加班、公假抵消的公司授权及合法示例尚无本轮验收。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-scheduling-calculation.test.ts:299](../../tests/hr-scheduling-calculation.test.ts#L299)

**补充检查表来源：** W3:T10:R008；表行编号及要求文本一致（忽略空白）；表中来源：S10。

**原始需求关联：** 无直接对应的原始要求。

<a id="shr-008"></a>

## SHR-008 · 部分验证

**要求：** 最大工时、加班上限及分段扣减的单位明确；超限仅提示或阻止哪一步可配置并有审批记录。

**角色入口：** 工时上限 → 策略/评估/例外；计量与津贴 → 策略/算例/计量单；约束排班 → 技能/约束/需求/建议/预测

**本轮结论与边界：** 计算测试覆盖最大工时警告不截断与考勤工时上限；提示/阻止策略和各审批规则仍待客户验收。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-scheduling-calculation.test.ts:541](../../tests/hr-scheduling-calculation.test.ts#L541)；[tests/hr-attendance.test.ts:1340](../../tests/hr-attendance.test.ts#L1340)

**补充检查表来源：** W3:T10:R009；表行编号及要求文本一致（忽略空白）；表中来源：S11。

**原始需求关联：** 无直接对应的原始要求。

<a id="shr-009"></a>

## SHR-009 · 部分验证

**要求：** 员工、团队及工地排班支持生效区间、复制周期、停用和冲突检测；临时安排优先级清晰且可追溯。

**角色入口：** 排班计划 → 团队/计划/日例外；班次与排班 → 班次/安排/模拟

**本轮结论与边界：** 隔离服务覆盖发布版本、重叠竞争及范围；团队/工地全部优先级、复制周期和客户冲突策略仍待验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-scheduling.test.ts:274](../../tests/hr-scheduling.test.ts#L274)；[tests/hr-roster.test.ts:231](../../tests/hr-roster.test.ts#L231)

**补充检查表来源：** W3:T10:R010；表行编号及要求文本一致（忽略空白）；表中来源：S05。

**原始需求关联：** 无直接对应的原始要求。

<a id="shr-010"></a>

## SHR-010 · 部分验证

**要求：** 自动排班需明确技能、工地、休息及人数约束；无可行结果时列出冲突，不任意覆盖人工排班。

**角色入口：** 约束排班 → 技能/约束/需求/建议/预测

**本轮结论与边界：** 隔离排班测试覆盖生成、审核发布、技能撤销、休息冲突和不覆盖人工锁定；受求解规模及预算约束，并非无限优化。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-roster-planning.test.ts:128](../../tests/hr-roster-planning.test.ts#L128)；[tests/hr-roster-planning.test.ts:267](../../tests/hr-roster-planning.test.ts#L267)；[tests/hr-roster-planning.test.ts:722](../../tests/hr-roster-planning.test.ts#L722)

**补充检查表来源：** W3:T10:R011；表行编号及要求文本一致（忽略空白）；表中来源：S05。

**原始需求关联：** 无直接对应的原始要求。

<a id="shr-011"></a>

## SHR-011 · 部分验证

**要求：** 轮班餐费交通健康等津贴按次数、天数、小时或固定额配置，来源工时和生效费率能查到。

**角色入口：** 计量与津贴 → 策略/算例/计量单；工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** 工时数量和津贴政策代码存在；次数、日、小时、固定四类客户费率生效及截图每项资格未在本次用例全覆盖。

**证据：** [src/modules/hr/work-quantities/math-allowances.ts](../../src/modules/hr/work-quantities/math-allowances.ts)；[src/modules/hr/work-quantities/policies.ts](../../src/modules/hr/work-quantities/policies.ts)

**补充检查表来源：** W3:T10:R012；表行编号及要求文本一致（忽略空白）；表中来源：S09 S11。

**原始需求关联：** 无直接对应的原始要求。

<a id="shr-012"></a>

## SHR-012 · 部分验证

**要求：** 批量更新可排除日期和锁定记录；更新前显示影响人数天数，不能触及已结算历史。

**角色入口：** 排班计划 → 团队/计划/日例外；约束排班 → 技能/约束/需求/建议/预测

**本轮结论与边界：** 计划测试覆盖锁定及失效预览、人工占用保护；批量更新排除日期、影响人数日展示及所有已结算历史情形需专项验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-roster-planning.test.ts:267](../../tests/hr-roster-planning.test.ts#L267)；[tests/hr-roster.test.ts:429](../../tests/hr-roster.test.ts#L429)

**补充检查表来源：** W3:T10:R013；表行编号及要求文本一致（忽略空白）；表中来源：S10。

**原始需求关联：** 无直接对应的原始要求。

<a id="lev-001"></a>

## LEV-001 · 部分验证

**要求：** 年假、病假、住院假和其他假期定义适用人员、资格起日、计量单位和附件要求。

**角色入口：** 请假 → 配置/申请/审批/月历；假期权益 → 账户/授予/到期/结转/撤销

**本轮结论与边界：** 可按员工、部门、职位和等待期设置资格；启用雇佣覆盖规则会校验整个申请期间。隔离网页验证旧规则下跨已知结束日期的提示、确认、改日期、切公司与查询失败重试；这只约束新版客户端，旧客户端或直接 API 可绕过提示，旧政策不会自动启用严格规则。年度离职折算及法定资格仍未完成。 Android API 26 合成模拟器实测旧无警告响应晚于新警告返回时，警告保持且提交禁用；未在真机及全部网络条件验证。 API 26 合成模拟器验证旧流程预览 503 重试、雇佣结束警告确认、员工提交及独立主管审批；客户端提示并非服务端强制，且未覆盖真实手机。 API 26 合成模拟器另完成显式不限额无薪假预览、员工提交、独立主管批准和余额回读；兼容零值未显示成零额度，英文界面中的政策名称因夹具仅中文而回退。真机、撤销和其他语言仍待验。 网页与安卓现对政策不适用、雇佣期不覆盖、等待期未满三条已知预览提示提供八语言文字；资源一致性、安卓映射及构建通过，实际界面、母语翻译和其他阻止原因未验。 API 26 合成预览界面验证三条中文资格提示、未知信息保留和提交禁用；SQLite/D1 各一项服务规则回归通过，界面未连接真实服务，网页及其他语言视觉未验。 请假资格预览增加兼容旧端的稳定原因代码，Web/Android 优先按代码本地化；SQLite/D1 服务各 1 项、安卓单元及 API 26 合成界面通过，真实网络和网页界面仍待验。 本地 HTTP 测试服务器承载真实路由，在 SQLite/D1 验证中文等待期稳定代码、非适用员工不见政策名称、未登录 401 与非成员租户 403；非生产 Vite，客户端网络与网页实际交互仍待验。 API 26 虚构员工登录隔离本地生产构建服务，实际预览获得雇佣期代码及中文提示；同时余额不足且未提交，其他代码、网页、真机及原生日期选择未验。 API 26 连接隔离实际服务，人工充足额度下验证雇佣期单一阻止；改日期后提交待审，服务调用验证本人审批拒绝、独立 HR 批准及预占转已用。日期由控制器设置，HR 客户端、真实人员、网页与真机未验。 独立 API 26 实际服务动线追加 HR 安卓批准及员工重新登录后回看，数据库核对独立审批和 480 分钟已用；配置、日期和退出未经网页或原生控件验证。 2026-11-04 当前代码的隔离 Android 8 模拟器重新完成显式不限额无薪假预览、员工提交、独立主管审批及员工余额回读；仅单租户、全天合成申请，真机及生产仍未验。 2026-11-09 当前代码补测指定员工、部门、岗位与等待期：满足条件后提交申请，本人审批被拒，独立人事批准后预占 480 分钟转为已用；隔离 SQLite 和本地 D1 服务测试通过。只涵盖一条合成固定日规则，不证明法定资格、所有政策组合、真实客户端或生产迁移。 2026-11-10 旧请假管理 HTTP 的政策保存/发布及日历保存增加事务内会话复核；SQLite／本地 D1 合成受控撤销及同键恢复测试通过。流程试算、实际网络与生产未在本轮验证。

**证据：** [tests/hr-leave-management.test.ts](../../tests/hr-leave-management.test.ts)；[tests/hr-leave-eligibility-kernel.test.ts](../../tests/hr-leave-eligibility-kernel.test.ts)；[docs/business-journey-2026-10-29/offboarding-scope.md](../../docs/business-journey-2026-10-29/offboarding-scope.md)；[docs/requirements-acceptance-2026-10-29/leave-evidence-implementation.md](../../docs/requirements-acceptance-2026-10-29/leave-evidence-implementation.md)；[docs/business-journey-2026-10-29/unpaid-leave-quota.md](../../docs/business-journey-2026-10-29/unpaid-leave-quota.md)；[docs/requirements-acceptance-2026-10-29/leave-eligibility-i18n.md](../../docs/requirements-acceptance-2026-10-29/leave-eligibility-i18n.md)；[docs/requirements-acceptance-2026-10-29/evidence/unlimited-current-journey-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/unlimited-current-journey-20261104.json)；[docs/requirements-acceptance-2026-10-29/evidence/unlimited-current-revocation-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/unlimited-current-revocation-20261104.png)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveUnlimitedLeaveQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveUnlimitedLeaveQaTest.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveUnlimitedRevocationQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveUnlimitedRevocationQaTest.kt)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/android-leave-preview/evidence.md`；`work/business-journey-20261029/android-leave-warning-final/evidence.md`；`work/business-journey-20261029/android-unlimited-journey/evidence.md`

**补充检查表来源：** W3:T11:R002；表行编号及要求文本一致（忽略空白）；表中来源：S01 原需。

**原始需求关联：** ORI-064, ORI-065, ORI-066, ORI-067, ORI-068。

<a id="lev-002"></a>

## LEV-002 · 部分验证

**要求：** 余额显示已获、已用、预占、剩余和到期；按比例、结转、过期及人工调整都有来源流水。

**角色入口：** 假期权益 → 账户/授予/到期/结转/撤销

**本轮结论与边界：** 本轮浏览器验证一次手工调整、审批占用转已使用、余额；不证明比例、结转、过期的全部组合或法定资格。 2026-11-05 修复额度命令的 HTTP 会话竞争：登录会话在写入前撤销时，事务阻止发放及回执、账户、流水和审计；重新登录以同键重试只创建一次。SQLite 与本地 D1 的合成 HTTP 受控交错还覆盖已提交命令重试和回执读取前撤销会话。仅针对统一额度写事务及额度回执；其他额度查询、预览、请假申请和所有并发未覆盖，内部调用无 HTTP 会话，非生产或真机验收。 后续在额度 HTTP 查询和预览返回前复核会话与成员权限；合成账户详情、自动额度预览的受控读取中撤销会话后拒绝返回，正常会话可读取。SQLite 与本地 D1 定向通过；不证明每种数据源、所有并发、生产或其他数据库方言。 2026-11-10 旧额度调整增加事务内会话复核，旧回执读取与同键重放复核会话；SQLite／本地 D1 合成测试通过。该入口与新版额度不同，不代表所有读取和生产并发均已验收。

**证据：** [docs/business-journey-2026-10-29/evidence/browser-journey-result.json](../../docs/business-journey-2026-10-29/evidence/browser-journey-result.json)；[docs/business-journey-2026-10-29/evidence/http-journey-result.json](../../docs/business-journey-2026-10-29/evidence/http-journey-result.json)；[tests/hr-leave-entitlements.test.ts](../../tests/hr-leave-entitlements.test.ts)；[docs/requirements-acceptance-2026-10-29/leave-tenant-workflow-journey.md](../../docs/requirements-acceptance-2026-10-29/leave-tenant-workflow-journey.md)

**补充检查表来源：** W3:T11:R003；表行编号及要求文本一致（忽略空白）；表中来源：S01。

**原始需求关联：** ORI-065, ORI-069。

<a id="lev-003"></a>

## LEV-003 · 部分验证

**要求：** 月历可切换公司月份和类别；按权限显示团队休假，不向普通员工公开同事病因或医疗附件。

**角色入口：** 请假 → 配置/申请/审批/月历

**本轮结论与边界：** 网页和服务端支持月历月份、假别和排班团队组合筛选；团队按日与成员有效区间求交，隔离 SQLite/D1 测试覆盖跨组、权限、跨租户及已取消成员，受限条目不会通过类别筛选泄露。安卓代码已接入假别与经授权团队筛选，按服务端可见日期显示并在身份切换时清理；定向合同测试 10 项和仪器测试编译通过。API 26 模拟器连接隔离真实服务，HR 实际点击类别和团队筛选并核对跨三天记录仅在团队成员日可见；实际点击公司菜单切换两个租户及退出并切换员工，筛选重置，员工团队请求被 403 拒绝；中英文三日格描述和截图显示 0/1/0。月份通过状态方法设置；浏览器新筛选、其他语言和其他部门/主管层级仍待验。安卓月历月份、选中日期和无障碍日期改用既有本地化格式器；单位测试及编译通过；独立 API 26 模拟器上的日期格式器仪器测试 3 项通过。首次仪器测试因现有设备签名冲突未安装、执行 0 项，改用新隔离设备后通过；实际月历页面仍需多语言视觉和真机复验。 排班团队支持八语言名称，Web 配置列表及 Web/Android 月历读取，SQLite/D1 定向测试通过；新计划来源可冻结当时翻译，旧计划保留原名；SQLite/D1 测试通过，实际来源页面仍待验，部署依赖 0048 和 0049 迁移。 API 26 隔离服务中实际验证团队名英文、中文和未配置马来语时原名回退；团队翻译通过服务命令配置，网页表单仍未验。 排班来源快照 API 26 验证团队改名后英文/中文仍显示冻结翻译，模拟旧计划回退原名；日期由控制器打开，网页和日历入口待验。 修复团队日历返回团队可见日期以外片段的隐私问题：fixed 结果按可见日裁剪，roster 局部快照返回 409；SQLite/D1 测试包含读取期间成员变化与权限撤销。末次检查到响应送达仍存在并发窗口。 2026-11-10 请假 HTTP 余额、月历、预览、能力发现和考勤冲突查询在返回前增加会话及当前成员权限原子复核。隔离 SQLite 和本地 D1 受控测试分别覆盖合成员工的四种读取及财务人员的冲突查询：正常读取成功，最终守卫前撤销会话时不返回数据。D1 日志关闭了 Node 警告输出；未覆盖所有会话撤销时序、读取中数据变更、真实网络、浏览器、安卓或生产。

**证据：** [src/modules/hr/leave-management/calendar.ts](../../src/modules/hr/leave-management/calendar.ts)；[src/blocks/hr/leave-workspace/calendar.tsx](../../src/blocks/hr/leave-workspace/calendar.tsx)；[tests/hr-leave-management.test.ts](../../tests/hr-leave-management.test.ts)；[docs/business-journey-2026-10-29/evidence/browser-journey-result.json](../../docs/business-journey-2026-10-29/evidence/browser-journey-result.json)；[tests/hr-leave-team-calendar-ui.test.ts](../../tests/hr-leave-team-calendar-ui.test.ts)；[mobile/android/app/src/main/java/com/workpasshub/android/ui/LeaveOverview.kt](../../mobile/android/app/src/main/java/com/workpasshub/android/ui/LeaveOverview.kt)；[docs/business-journey-2026-10-29/team-calendar-privacy/README.md](../../docs/business-journey-2026-10-29/team-calendar-privacy/README.md)；[tests/hr-leave-conflicts.test.ts](../../tests/hr-leave-conflicts.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/leave-read-session-sqlite-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-read-session-sqlite-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-read-session-d1-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-read-session-d1-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-conflicts-session-sqlite-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-conflicts-session-sqlite-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-conflicts-session-d1-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-conflicts-session-d1-20261110.log.txt)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/leave-filter-sqlite.log`；`work/business-journey-20261029/leave-calendar-date-gradle.log`；`work/business-journey-20261029/leave-calendar-date-api26.log`；`work/business-journey-20261029/leave-calendar-date-api26-isolated.log`；`work/business-journey-20261029/android-calendar-filter-gradle.log`；`work/business-journey-20261029/android-calendar-filter/evidence.md`；`work/business-journey-20261029/team-translations-evidence.md`；`work/business-journey-20261029/team-i18n-live/evidence.md`；`work/business-journey-20261029/roster-source-i18n-evidence.md`；`work/business-journey-20261029/roster-i18n-live/evidence.md`

**补充检查表来源：** W3:T11:R004；表行编号及要求文本一致（忽略空白）；表中来源：S01。

**原始需求关联：** 无直接对应的原始要求。

<a id="lev-004"></a>

## LEV-004 · 存在缺口

**要求：** 按整天、半天或小时申请时检查重叠和班次，休息日及公共假期是否占额由规则确定。

**角色入口：** 请假 → 配置/申请/审批/月历；个人公假 → 政策/权益/替代日

**本轮结论与边界：** 公开产品仍按固定政策计假，按实际排班计假未开放。隔离 SQLite/D1 中以测试门禁调用真实路由处理器，覆盖 v2 跨夜预览、申请、审批、日历、收件箱、销假和余额返还，旧端遇班表数据拒绝；另验证考勤模拟快照及工资审批和跨月不重复。API 26 安卓在隔离服务和测试门禁下已实际完成跨夜申请、独立 HR 审批、销假与审批，并验证切换租户；公开服务与生产迁移仍关闭。正式租户开关、跨年政策、完整客户端入口及生产迁移仍未闭环，0050 生产约束与能力发现维持关闭。0053 部分索引可能破坏外部直接 SQL 的 ON CONFLICT(request_id,date)，部署前必须排查。 跨年聚合分钟额度在隔离测试门禁下覆盖真实申请、两年预留、审批、撤回及销假；批次额度、过期/结转及正式迁移仍缺。管理员租户设置和 0054 存储重建仅为审阅候选，生产始终关闭。安卓在隔离服务验证分钟余额和账户/批次/流水，网页表单与安卓实际计提仍待验。 两种跨年归属规则及次年余额不足拒绝提交已在隔离 SQLite/D1 的真实服务动线复测；仅覆盖单个夜班样例，不代表可开放生产。 基于 9242485 的当前代码重新运行单一跨夜申请审批隔离样例，SQLite/D1 各 1 项通过；测试使用临时放宽的候选数据库结构，生产仍未开放。 注意：排班审阅候选的历史编号 0054 已由正式组织名称迁移占用；候选未来发布前必须重新编号并复验。 候选存储重建已与正式迁移到 0059 的隔离库复验，包含资料变更及工资单访问配置的记录和约束；两种跨年归属在独立临时 schema 中 SQLite/D1 各 2 项复测通过。正式部署、真实历史库和完整客户端仍未验，生产功能继续关闭。

2026-11-03 补充：当前正式迁移至 0062 后，旧候选 0054 对跨年夜班的同年限制阻断服务申请；隔离候选 0056 修正后，两种日期归属下的申请、审批及销假服务用例在 SQLite/D1 各 2 项通过，额度生命周期各 3 项通过。前置表检查、防篡改及人员资料保留也经隔离测试。详见[审阅记录](roster-tenant-setting/README.md)。候选编号冲突、迁移指纹、真实历史库、HTTP 与完整客户端仍须处理；不得据此开放生产。

同日后续：候选迁移增加依赖对象精确指纹，缺失、伪造同名表及篡改触发器均拒绝；跨年预览、申请、撤回、审批和销假已通过隔离路由处理器复测，SQLite/D1 各 2 项。仍需正式迁移设计与部署审查、真实历史库和 Web/Android 完整动线验证，生产仍关闭。[证据](roster-tenant-setting/README.md)

同日安卓修复：原校验错误地要求班次业务日与自然日同年，导致跨年夜班的预览、申请校验及列表等被拒；现允许同日或次日并保留其他验证。JVM 定向测试 1 项通过，覆盖预览、列表、销假数据和非法日期；API 26 隔离模拟器的跨年时段展示仪器测试 1 项通过（[日志](evidence/roster-cross-year-android-api26-ui-20261103.log.txt)），调试 APK 构建通过。这是模拟数据的展示测试，不是跨年联网申请或网页端到端测试，功能保持关闭。

同日发现新的展示缺口：隔离的自然日跨年夜班预览 450 分钟，涉及 2026 和 2027 年；响应只给出首年可用分钟数 900，没有逐年扣减及可用余额明细（[合成数据复现](evidence/roster-year-preview-shape-20261103.log.txt)，计算见 `src/modules/hr/leave-management/preview.ts`）。网页及安卓均以单一“可用余额”呈现，可能使员工误解跨年扣减；启用功能前需在服务端输出经校验的逐年明细，并在两端本地化展示和验证。此时尚未修复。

同日后续修复：候选预览返回逐年申请分钟及申请前可用额度，网页和安卓按年展示并校验明细合计；旧客户端保留原字段兼容。网页原有的同年限制也已修复。两种归属规则在隔离 [SQLite](evidence/roster-year-breakdown-sqlite-20261103.log.txt) 和[本地 D1](evidence/roster-year-breakdown-d1-20261103.log.txt)接口测试各 2 项通过；[网页校验和服务端渲染](evidence/roster-year-breakdown-web-20261103.log.txt) 3 项通过，[API 26 安卓明细展示](evidence/roster-year-breakdown-android-api26-20261103.log.txt) 1 项通过。网页尚未做浏览器视觉测试。

API 26 模拟器连接隔离 SQLite 服务，以自然日归属完成跨年预览、员工提交、独立 HR 审批、员工申请销假和 HR 批准销假（[仪器日志](evidence/roster-cross-year-android-live-20261103.log.txt)）；只读数据核对显示 2026 年 90 分钟、2027 年 360 分钟，销假后两年预留和已用均为零（[核对结果](evidence/roster-cross-year-android-balances-20261103.log.txt)）。使用合成账号与数据、测试门禁和候选迁移，覆盖一个自然日归属夜班，不代表其他规则、真机或生产部署验收。旧版 roster-v2 客户端不会展示新增逐年字段；正式开放跨年前还需客户端能力协商或升级方案，避免旧端误读。

后续兼容修复：跨年预览要求客户端声明逐年明细格式，提交要求与预览对应的格式标记；没有标记的旧端被拒，旧有未知结果恢复不会自动补写标记。标记是客户端格式声明，不是证明员工已经阅读的安全凭证。隔离 [SQLite](evidence/roster-year-compat-sqlite-20261103.log.txt)、[D1](evidence/roster-year-compat-d1-20261103.log.txt) 分别复测两种归属，检查旧端拒绝且不预留、新端申请、审批和销假；[网页恢复数据测试](evidence/roster-year-compat-web-20261103.log.txt)及安卓请求和恢复单元测试通过。普通跨夜申请在 SQLite 和本地 D1 均通过回归；上述 API 26 联网日志先于本次兼容变更，需要以当前版本重新联调。生产功能仍关闭。

同日当前版本复验：API 26 在新建合成租户和隔离 SQLite 服务上，完成跨年预览、员工提交、独立 HR 审批、员工销假和 HR 审批（[仪器日志](evidence/roster-year-compat-android-live-20261103.log.txt)）；[只读余额核对](evidence/roster-year-compat-android-balances-20261103.log.txt)确认分年扣减 90/360 分钟及销假后余额返还。完整请假管理套件在 SQLite 和本地 D1 各 48 项通过；本次实际安卓联网仅覆盖自然日归属、一个测试租户和模拟器，网页浏览器、真机及生产迁移仍待验。

同日网页复验：在新的合成租户中，使用测试门禁及预先通过服务端创建的政策和工作流，员工与独立 HR 通过实际浏览器完成自然日跨年预览、提交、审批、销假申请及审批（[测试输出](evidence/roster-year-browser-journey-20261103.log.txt)）；[只读数据核对](evidence/roster-year-browser-balances-20261103.log.txt)确认按年扣减 90/360 分钟及退款。用同一员工的两个合成公司验证页面切换和跨公司销假记录拒绝（[日志](evidence/roster-web-cross-tenant-20261103.log.txt)）。请假和权益页原本在首屏公司链接上存在服务端与浏览器水合不一致；修复后分别验证返回链接与未登录深链接保留租户和记录（[日志](evidence/roster-web-tenant-hydration-20261103.log.txt)）。一次自动化输入过早落在导航前页面，不能作为销假表单丢失输入的证据；另一次审批脚本未切换“团队审批”而超时，已改正后完成。

网页 HR 可保存排班政策草稿，但排班政策发布按钮仍被禁用；一项自动化检查曾使用错误的按钮名称而超时，随后只读复核证实草稿存在且发布按钮禁用（[日志](evidence/roster-web-draft-policy-20261103.log.txt)）。因此此次业务链的政策并非从网页发布，“网页配置至发布”的闭环仍未完成，不能以此开放生产。

同日配置闭环补充：在新建的隔离 SQLite 合成租户中，HR 已通过真实浏览器启用测试开关、保存并发布排班政策；员工和独立 HR 随后完成跨年预览、申请、审批、销假及销假审批，预览核对 2026 年 90 分钟、2027 年 360 分钟及各年可用额度。排班与审批流由服务预先建立，两年额度由服务端准备，因此尚未覆盖这些设置页面。[测试记录](evidence/roster-web-policy-config-20261103.log.txt)。网页发布能力只在测试门禁和租户设置测试开关同时生效时提供，生产仍禁用；门禁关闭回归通过。此结果不能证明生产迁移、薪资联动或其他规则已完成。

进一步网页验证：HR 在合成租户创建按指定员工匹配的单级 HR 路线及两级 HR 兜底路线，分别为两名员工预览并发布；指定员工完成跨年申请、审批和销假，数据库确认冻结指定分支及返还余额。HR 另通过网页将该员工 2028 年额度调整为 900 分钟；该申请仍使用服务端预置的 2026、2027 年额度。兜底路线仅预览，尚未发起真实申请；排班仍由服务端预置。设置接口失败的浏览器模拟检查通过：显示错误、禁用开关，不再同时显示加载中。[记录](evidence/roster-workflow-ui-20261103.log.txt)

同日兜底路线复验：另一名合成员工的两个年度额度由 HR 网页录入，排班和雇佣由服务端预置；该员工在网页预览并提交跨年申请，由独立 HR 连续完成两个节点，数据库确认兜底路线和两条审批决定，最终 2026/2027 年已用分别为 90/360 分钟。两节点由同一名 HR 审批，不代表不同审批人、驳回或并发均已覆盖。发现安卓曾在已结束节点把未操作候选审批人显示为“待审批”；现与网页一致显示“无需继续审批”，API 26 英文合成 Compose 测试和八语言资源一致性检查通过。[记录](evidence/roster-fallback-two-stage-android-status-20261103.log.txt)

安卓联调补充：API 26 模拟器通过真实 Android 客户端从隔离服务读取上述网页批准的两级兜底申请，实际 `LeaveStages` 组件对两名未操作候选人显示“无需继续审批”；另一管理员读取时 `canReview=false`，按待审批状态和该申请 ID 查询无结果。[测试记录](evidence/roster-android-live-approver-status-20261103.log.txt)。测试注入临时会话，未经过完整登录或页面导航；待审批查询也不能代表所有通知渠道。

通知闭环补充：隔离环境发现拥有排班请假结果的员工打开网页通知中心会因旧格式收到 409，导致整个通知列表不可用；现网页先按用户、会话及租户协商格式，读取、刷新、确认和来源跳转使用协商结果，旧客户端继续失败关闭。合成租户真实浏览器完成提醒列表、刷新、确认及跳转；SQLite/本地 D1 验证新旧格式、跨用户/跨租户、已读及生产门禁，常规通知和手机收件箱回归 46 项通过。[记录](evidence/roster-web-notifications-20261103.log.txt)。生产排班功能仍关闭，通知调度及外部通道的排班数据未验。

后台刷新补充：隔离测试中，原定时刷新以旧格式读取排班请假会使该员工的刷新失败并跳过后续处理；现内部任务仅在已有隔离门禁开启时识别排班格式。关闭外部发送的合成测试中四名成员刷新无错误；SQLite/D1 定向测试通过，留假未加入外部通知类型。[记录](evidence/roster-sweep-profile-projection-20261103.log.txt)。真实渠道投递、生产排班发布及生产调度仍未验。

正式迁移链至 0064 的隔离候选重建复测：加入合成工资导入预留记录和要求证据的人脸会话，SQLite 与本地 D1 均保留完整行，重建后相关约束仍拒绝非法值；保留回滚及外键检查。仅为合成数据和候选迁移测试，不代表真实历史数据库或生产部署可用。 正式迁移链至 0067 的隔离复测增加双银行账户、工资分配规则和草稿，候选迁移后完整行及约束在 SQLite/D1 保留；仅合成数据，生产功能仍关闭。 历史候选文件已按当前正式链后重新编号为 0068–0070，并增加编号冲突检测；SQL 执行内容未变，SQLite/D1 在合成库复测迁移、两种跨年流程与额度生命周期通过。编号未预留，正式迁移、真实历史库和生产开关仍待完成。

当前代码隔离服务复测：跨月夜班 22:00–06:00 扣除 23:00–23:30 休息，实际冻结 60、30、360 分钟三个片段，共 450 分钟；考勤和工资链对同一来源不跨月重复扣减。SQLite 与本地 D1 各通过 1 项。另在同两种数据库的路由处理器测试中，先启用测试租户、保留两个测试开关，再将进程环境切为 production，配置接口不可用且旧格式能力未开放；这不是实际生产部署验证。按班表请假仍被生产门禁关闭，迁移、政策和更多真实链路未完成。

2026-11-04：正式迁移 0070、0071 占用原排班候选编号，候选重新编号为 0072–0074，SQL 内容不变，仍未进入正式链。完整正式迁移链加候选在隔离 SQLite 和本地 D1 复测历史数据与约束、跨年额度生命周期，以及自然日和业务日归属的申请、审批、销假；编号未预留，生产迁移、部署和功能仍未完成。 2026-11-04 网页待审批撤回新增影响说明及确认；隔离中文网页验证保留后申请不变、确认撤回后 480 分钟预占等额释放。组件交互、SQLite/D1 并发定向测试通过；工号登录、安卓确认和真实数据未在本轮验收。 2026-11-04 更正：安卓原有撤回确认弹窗；现补充重新审批与余额说明，以及当前版本、权限和忙碌状态检查。JVM 定向测试与 Android 8 模拟器组件测试通过；未测试安卓真实服务撤回或真机。 2026-11-04 安卓 8 模拟器使用工号连接隔离本机服务：保留申请后状态和预占不变，确认撤回后预占释放 480 分钟、可用增加 480、已用不变；数据库账本核对一致。仅单租户合成数据，真机、离线与撤权竞争未验。 2026-11-04 安卓撤回成功响应丢失时，修复前自动重发导致 409；现关闭撤回自动重发，提示待核实并可刷新原申请。Android 8 模拟器连接隔离本机代理和 SQLite，验证成功后丢响应、单次撤回及精准刷新；进程退出和刷新再次失败未验。 2026-11-04 安卓待核实状态可在首次刷新遇合成 503 后继续保留原申请编号，第二次读取成功才结束；Android 8 模拟器连本地故障代理及 SQLite 验证，不显示旧记录且余额只释放一次。进程重启、真实离线和撤权竞争仍未验收。 2026-11-04 服务端撤回支持可选幂等键，按员工和公司绑定原申请与版本；隔离 SQLite/D1 验证规则化及旧版记录的并发重放、身份变化和单次释放，HTTP 处理器验证重放。当时安卓尚未接入持久化请求键和重启恢复。 2026-11-04 后续安卓按服务、用户、公司、成员及员工身份加密保存原撤回请求；新服务能力验证后，响应丢失可重启并重试同一请求，旧服务不提供持久恢复。隔离 Android 8 模拟器两阶段验证服务成功后丢弃响应、强制停止并重启后恢复；数据库仅一次撤回回执、一次预占和一次释放。加密存储和旧服务兼容测试通过；真实断网、真机、生产、卸载、密钥丢失、全部权限竞争及译文母语审校仍未验收。 2026-11-04 修复待核实时切换全部申请后列表错误隐藏恢复入口：Android 8 模拟器注入 503 时入口保留，注入 403 时隐藏；服务恢复后重启并重发原键，两单各有一次回执、预占及释放。403 为代理模拟，实际撤权竞态、真机、真实断网及生产仍未验收。 2026-11-10 排班候选与正式 0073/0074 迁移编号冲突，已在审阅候选顺延为 0075–0077；完整链隔离 SQLite 和本地 D1 验证包含家庭更正及项目工资归属的数据保留、约束及跨年申请审批销假。编号未预留，不代表部署许可，生产功能仍关闭。 2026-11-10 后续：完整正式链和候选迁移下，隔离 SQLite 与本地 D1 以合成跨月夜班验证无薪假、考勤、工资计算及独立审批，扣减未在次月重复；迁移约束拒绝篡改已批准时段。测试门禁仍开启，真实客户端、真实迁移和生产未验。 2026-11-10 排班计假租户开关候选增加 HTTP 会话防护：读取在返回前复核会话、权限和设置版本，保存事务中复核会话。隔离 SQLite 与本地 D1 受控交错测试在最终读取守卫或保存事务前撤销管理员会话，拒绝返回数据或写入，并验证新会话重试；D1 运行时出现大量计时器溢出警告，测试结果通过。该功能仍仅测试门禁、生产关闭，未验真实网络、真实历史库、所有竞争或客户端完整流程。 2026-11-10 请假 HTTP 余额、月历、预览、能力发现和考勤冲突查询在返回前增加会话及当前成员权限原子复核。隔离 SQLite 和本地 D1 受控测试分别覆盖合成员工的四种读取及财务人员的冲突查询：正常读取成功，最终守卫前撤销会话时不返回数据。D1 日志关闭了 Node 警告输出；未覆盖所有会话撤销时序、读取中数据变更、真实网络、浏览器、安卓或生产。

**证据：** [tests/hr-roster-payroll-e2e.test.ts](../../tests/hr-roster-payroll-e2e.test.ts)；[docs/business-journey-2026-10-29/evidence/http-journey-result.json](../../docs/business-journey-2026-10-29/evidence/http-journey-result.json)；[src/modules/hr/leave-management/preview.ts](../../src/modules/hr/leave-management/preview.ts)；[tests/hr-leave-management.test.ts](../../tests/hr-leave-management.test.ts)；[docs/requirements-acceptance-2026-10-29/portable-evidence/leave-overlap-sqlite.log.txt](../../docs/requirements-acceptance-2026-10-29/portable-evidence/leave-overlap-sqlite.log.txt)；[docs/requirements-acceptance-2026-10-29/portable-evidence/leave-overlap-d1.log.txt](../../docs/requirements-acceptance-2026-10-29/portable-evidence/leave-overlap-d1.log.txt)；[tests/hr-leave-fixed-policy-notice.test.ts](../../tests/hr-leave-fixed-policy-notice.test.ts)；[mobile/android/app/src/main/java/com/workpasshub/android/ui/LeaveDetails.kt](../../mobile/android/app/src/main/java/com/workpasshub/android/ui/LeaveDetails.kt)；[docs/requirements-acceptance-2026-10-29/roster-leave-integration-gap.md](../../docs/requirements-acceptance-2026-10-29/roster-leave-integration-gap.md)；[docs/requirements-acceptance-2026-10-29/migration-0046-evidence.md](../../docs/requirements-acceptance-2026-10-29/migration-0046-evidence.md)；[docs/requirements-acceptance-2026-10-29/leave-segment-independent-audit.md](../../docs/requirements-acceptance-2026-10-29/leave-segment-independent-audit.md)；[docs/requirements-acceptance-2026-10-29/leave-overflow-protection.md](../../docs/requirements-acceptance-2026-10-29/leave-overflow-protection.md)；[docs/requirements-acceptance-2026-10-29/managed-segment-safety.md](../../docs/requirements-acceptance-2026-10-29/managed-segment-safety.md)；[docs/requirements-acceptance-2026-10-29/quantity-leave-overflow-guard.md](../../docs/requirements-acceptance-2026-10-29/quantity-leave-overflow-guard.md)；[src/modules/hr/leave-management/roster-source-candidate.ts](../../src/modules/hr/leave-management/roster-source-candidate.ts)；[docs/requirements-acceptance-2026-10-29/roster-leave-integration-gap.md](../../docs/requirements-acceptance-2026-10-29/roster-leave-integration-gap.md)；[docs/requirements-acceptance-2026-10-29/leave-segment-0052.md](../../docs/requirements-acceptance-2026-10-29/leave-segment-0052.md)；[docs/requirements-acceptance-2026-10-29/leave-segment-0053.md](../../docs/requirements-acceptance-2026-10-29/leave-segment-0053.md)；[docs/requirements-acceptance-2026-10-29/roster-inbox-android-evidence.md](../../docs/requirements-acceptance-2026-10-29/roster-inbox-android-evidence.md)；[docs/requirements-acceptance-2026-10-29/roster-v2-funded-http.md](../../docs/requirements-acceptance-2026-10-29/roster-v2-funded-http.md)；[docs/requirements-acceptance-2026-10-29/roster-cross-year-design.md](../../docs/requirements-acceptance-2026-10-29/roster-cross-year-design.md)；[docs/requirements-acceptance-2026-10-29/roster-tenant-setting/README.md](../../docs/requirements-acceptance-2026-10-29/roster-tenant-setting/README.md)；[docs/requirements-acceptance-2026-10-29/roster-balances-entitlements-evidence.md](../../docs/requirements-acceptance-2026-10-29/roster-balances-entitlements-evidence.md)；[docs/requirements-acceptance-2026-10-29/leave-roster-current.md](../../docs/requirements-acceptance-2026-10-29/leave-roster-current.md)；[docs/requirements-acceptance-2026-10-29/evidence/roster-candidate-chain-0059-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-candidate-chain-0059-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-candidate-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-candidate-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-candidate-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-candidate-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-cross-year-android-api26-ui-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-cross-year-android-api26-ui-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-preview-shape-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-preview-shape-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-breakdown-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-breakdown-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-breakdown-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-breakdown-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-breakdown-web-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-breakdown-web-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-breakdown-android-api26-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-breakdown-android-api26-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-cross-year-android-live-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-cross-year-android-live-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-cross-year-android-balances-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-cross-year-android-balances-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-compat-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-compat-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-compat-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-compat-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-compat-web-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-compat-web-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-compat-android-live-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-compat-android-live-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-compat-android-balances-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-compat-android-balances-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-browser-journey-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-browser-journey-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-year-browser-balances-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-year-browser-balances-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-web-cross-tenant-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-web-cross-tenant-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-web-tenant-hydration-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-web-tenant-hydration-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-web-draft-policy-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-web-draft-policy-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-web-policy-config-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-web-policy-config-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-workflow-ui-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-workflow-ui-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-fallback-two-stage-android-status-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-fallback-two-stage-android-status-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-android-live-approver-status-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-android-live-approver-status-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-web-notifications-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-web-notifications-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-sweep-profile-projection-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-sweep-profile-projection-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-candidate-chain-0064-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-candidate-chain-0064-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-candidate-chain-0067-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-candidate-chain-0067-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-renumber-migration-final-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-renumber-migration-final-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-payroll-segments-20261103-sqlite.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-payroll-segments-20261103-sqlite.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-payroll-segments-20261103-d1.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-payroll-segments-20261103-d1.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-prod-gate-20261103-sqlite.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-prod-gate-20261103-sqlite.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-prod-gate-20261103-d1.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-prod-gate-20261103-d1.log.txt)；[tests/hr-roster-release-storage-candidate.test.ts](../../tests/hr-roster-release-storage-candidate.test.ts)；[tests/hr-roster-year-lifecycle-candidate.test.ts](../../tests/hr-roster-year-lifecycle-candidate.test.ts)；[tests/hr-scheduling.test.ts](../../tests/hr-scheduling.test.ts)；[docs/requirements-acceptance-2026-10-29/leave-tenant-workflow-journey.md](../../docs/requirements-acceptance-2026-10-29/leave-tenant-workflow-journey.md)；[docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-confirm-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-confirm-20261104.png)；[tests/hr-leave-withdraw-confirmation.test.tsx](../../tests/hr-leave-withdraw-confirmation.test.tsx)；[mobile/android/app/src/test/java/com/workpasshub/android/LeaveActionGuardTest.kt](../../mobile/android/app/src/test/java/com/workpasshub/android/LeaveActionGuardTest.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LeaveWithdrawalDialogUiTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LeaveWithdrawalDialogUiTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-android-live-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-android-live-20261104.json)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveWithdrawalConfirmationQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveWithdrawalConfirmationQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-android-loss-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-android-loss-20261104.json)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveWithdrawalLossQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveWithdrawalLossQaTest.kt)；[mobile/android/app/src/test/java/com/workpasshub/android/LeaveWithdrawalOutcomeTest.kt](../../mobile/android/app/src/test/java/com/workpasshub/android/LeaveWithdrawalOutcomeTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-double-failure-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-double-failure-20261104.json)；[tests/hr-leave.test.ts](../../tests/hr-leave.test.ts)；[UPGRADING.md](../../UPGRADING.md)；[docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-restart-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-restart-20261104.json)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveWithdrawalRestartQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveWithdrawalRestartQaTest.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LeaveWithdrawalJournalKeystoreTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LeaveWithdrawalJournalKeystoreTest.kt)；[mobile/android/app/src/test/java/com/workpasshub/android/LeaveWithdrawalJournalTest.kt](../../mobile/android/app/src/test/java/com/workpasshub/android/LeaveWithdrawalJournalTest.kt)；[mobile/android/app/src/test/java/com/workpasshub/android/LeaveWithdrawalCapabilityTest.kt](../../mobile/android/app/src/test/java/com/workpasshub/android/LeaveWithdrawalCapabilityTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-list-failure-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-list-failure-20261104.json)；[tests/hr-roster-tenant-setting.test.ts](../../tests/hr-roster-tenant-setting.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/roster-setting-session-sqlite-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-setting-session-sqlite-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-setting-session-d1-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-setting-session-d1-20261110.log.txt)；[tests/hr-leave-conflicts.test.ts](../../tests/hr-leave-conflicts.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/leave-read-session-sqlite-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-read-session-sqlite-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-read-session-d1-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-read-session-d1-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-conflicts-session-sqlite-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-conflicts-session-sqlite-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-conflicts-session-d1-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-conflicts-session-d1-20261110.log.txt)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/leave-policy-notice-android.log`；`work/business-journey-20261029/android-leave-policy-ui-evidence.md`；`work/business-journey-20261029/roster-leave-arithmetic.log`；`work/business-journey-20261029/leave-preparation-final.log`；`work/business-journey-20261029/leave-missing-final-full-sqlite.log`；`work/business-journey-20261029/leave-missing-final-full-d1.log`；`work/business-journey-20261029/advance-cash-payroll-full-d1.log`；`work/business-journey-20261029/leave-independent-audit/sqlite-final.log`；`work/business-journey-20261029/leave-independent-audit/d1-final.log`；`work/business-journey-20261029/managed-orphan-full-final-sqlite.log`；`work/business-journey-20261029/managed-orphan-full-final-d1.log`；`work/business-journey-20261029/leave-corrupt-overflow-full-sqlite-final.log`；`work/business-journey-20261029/leave-corrupt-overflow-full-d1-final.log`；`work/business-journey-20261029/scheduling-final-sqlite.log`；`work/business-journey-20261029/scheduling-final-d1.log`；`work/business-journey-20261029/leave-segment-integrity-sqlite.log`；`work/business-journey-20261029/leave-segment-integrity-d1.log`；`work/business-journey-20261029/leave-calendar-integrity-sqlite.log`；`work/business-journey-20261029/leave-calendar-integrity-d1.log`；`work/business-journey-20261029/roster-leave-source-sqlite.log`；`work/business-journey-20261029/roster-leave-source-d1.log`；`work/business-journey-20261029/roster-policy-comparison-sqlite.log`；`work/business-journey-20261029/roster-policy-comparison-d1.log`；`work/business-journey-20261029/roster-planning-leave-sqlite.log`；`work/business-journey-20261029/roster-planning-leave-d1.log`；`work/business-journey-20261029/quantity-leave-history-sqlite.log`；`work/business-journey-20261029/quantity-leave-history-d1.log`；`work/business-journey-20261029/payroll-multisegment-rehearsal-sqlite.log`；`work/business-journey-20261029/payroll-multisegment-rehearsal-d1.log`；`work/business-journey-20261029/roster-funding-lifecycle-sqlite.log`；`work/business-journey-20261029/roster-funding-lifecycle-d1.log`；`work/business-journey-20261029/leave-frozen-segments-sqlite.log`；`work/business-journey-20261029/leave-frozen-segments-d1.log`；`work/business-journey-20261029/leave-multisegment-group-sqlite.log`；`work/business-journey-20261029/leave-multisegment-candidate-final-d1.log`；`work/business-journey-20261029/leave-multisegment-migration-d1.log`；`work/business-journey-20261029/migration-check-equivalence/evidence.md`；`work/business-journey-20261029/leave-roster-journey-conservative-sqlite.log`；`work/business-journey-20261029/leave-roster-journey-conservative-d1.log`；`work/business-journey-20261029/payroll-roster-consumer-sqlite.log`；`work/business-journey-20261029/payroll-roster-consumer-d1.log`；`work/business-journey-20261029/leave-roster-split-relevant-sqlite.log`；`work/business-journey-20261029/leave-roster-split-relevant-d1.log`；`work/business-journey-20261029/payroll-roster-coverage-final-sqlite.log`；`work/business-journey-20261029/payroll-roster-coverage-final-d1.log`；`work/business-journey-20261029/leave-segment-0053/evidence.md`；`work/business-journey-20261029/leave-roster-policy-final-sqlite.log`；`work/business-journey-20261029/leave-roster-policy-final-d1.log`；`work/business-journey-20261029/leave-roster-verified-final-sqlite.log`；`work/business-journey-20261029/leave-roster-verified-final-d1.log`；`work/business-journey-20261029/roster-payroll-attendance-final-sqlite.log`；`work/business-journey-20261029/roster-payroll-attendance-final-d1.log`；`work/business-journey-20261029/leave-client-guard/evidence.md`

**补充检查表来源：** W3:T11:R005；表行编号及要求文本一致（忽略空白）；表中来源：S01。

**原始需求关联：** ORI-068。

<a id="lev-005"></a>

## LEV-005 · 部分验证

**要求：** 提交、批准、驳回、取消和撤回分别处理额度占用；并发申请不会让可用余额穿透。

**角色入口：** 请假 → 配置/申请/审批/月历；假期权益 → 账户/授予/到期/结转/撤销

**本轮结论与边界：** API 26 隔离模拟器完成员工申请、独立主管一审、HR 终审及结果回读；另一个模拟器负向测试使用原生日期与事由输入，验证非当前 HR 无审批入口、主管 UI 驳回及员工理由/额度回读。服务端另以真实 HTTP 验证越级 403、驳回后额度释放及再审批 409。真机、全部并发/撤销组合与退出界面仍待验。 显式不限额无薪假在 API 26 合成模拟器另验证员工整单销假、独立 HR 批准、已用分钟回退及无额度退款；仅一次批准，不证明拒绝、工资锁或真机。 已增加有权限且非本人审核的销假站内待办，以及申请人批准/驳回结果；SQLite/D1 与真实 HTTP 验证权限、撤回、审批及租户隔离，客户端提醒点击仍待验。 API 26 隔离服务下完成员工申请、独立 HR 从待办批准及员工从结果提醒打开同一销假单；另一员工与其他租户隔离，本次未覆盖驳回和真机。 销假日期与时间已本地化，API 26 隔离服务复测英文及中文提醒和详情；普通请假通知、其他语言与真机仍待验。 API 26 合成单级规则动线验证员工提交、独立 HR 安卓审批和员工重新登录回看，数据库核对预占转已用；规则预配置、日期与入口由 ViewModel 设置，网页、真机和其他审批分支未验。 多租户不同发起人命中不同节点、在途发布变更冻结、越级拒绝、批准和驳回余额结转，隔离 SQLite/D1 完整服务测试通过；网页实际配置及多租户跨客户端动线仍待验。 另在 API 26 隔离真实服务通过 HTTP 发布按人员匹配的两级流程及一级兜底，两名合成员工分别预览、提交并由主管/HR 安卓审批，数据库核对冻结节点和额度流水；日期与退出通过 ViewModel，网页配置及真机仍待验。 普通请假通知在 API 26 隔离洛杉矶时区服务中验证员工提交、主管标读并从通知进入审批、员工从结果通知回看；仅英语、无政策单级流程，日期由测试设置，不代表生产或其他语言验收。 2026-11-03 修复冻结会签任务缺失导致可提前完成审批的问题，SQLite/D1 各通过 51 项请假回归及 12 项附件回归，中文 409 路由测试单独通过；历史异常记录修复、审批人重新指派和网页/Android 对应场景尚未验收。 审批人离职后，SQLite/D1 合成测试验证更新流程、员工撤回释放额度、重新申请并由新审批人批准；这不是原申请重新指派，网页及 Android 该场景仍未验。 两级流程第一阶段批准后审批人离职，SQLite/D1 合成服务测试验证撤回及新单从头审批，网页和 Android 未验。 冻结流程损坏时审批与撤回安全返回冲突、额度不变；SQLite/D1 针对性服务测试通过，历史修复及客户端场景未验。 API 26 Android 客户端使用临时会话调用真实隔离服务，对损坏快照收到中英文 409 并渲染提示，数据库确认额度未变；未覆盖登录和完整审批页面。 请假列表遇到无法解析或缺失必要阶段的快照时改为 409 提示；当前整页请求受影响，非逐条隔离，其他审批人选择器和历史数据未全面验证。 后续固定工时流程已逐条隔离无法解析或缺失必要阶段的快照并关闭操作；角色/职位选择无法核实权限时异常项保守隐藏，排班制及全部损坏形式仍待处理。 岗位选择流程新增 SQLite/D1 隔离测试：损坏记录不泄露给无法核实岗位的审批人，不阻挡正常申请和另一租户；岗位异常网页与安卓未验。 隔离中文网页现已实际创建并发布按员工分流的两级流程和固定工时政策，调整额度后由员工提交、独立财务及管理员依次审批，预占转已用；另一员工仅试算命中兜底。使用一个租户、虚构临时会话，第二租户网页、驳回及真机仍待验。 隔离中文网页进一步验证第二名虚构员工实际命中单级兜底、提交并被管理员驳回，员工回看原因且预占释放；仅一个租户、临时会话，跨租户网页和真机仍待验。 隔离中文网页验证在途两级申请保留旧版且不允许管理员越级，新版发布后由财务和管理员按旧版依次批准；另一员工新申请使用新版单级并撤回释放预占。仅一个合成租户及临时会话。 隔离中文网页以同一管理员在两家虚构公司发布同名不同流程及同代码不同时长政策，来回切换核对配置和申请/员工列表；第二公司无员工，未提交申请。对应跨租户服务回归 SQLite/D1 各 2 项通过。 后续同一虚构员工账号通过网页切换两公司，在第二公司按 360 分钟政策提交并获独立管理员批准；两公司余额与申请分离，无第二公司成员资格的员工直接访问被网页拒绝。成员关联由服务准备，真实登录、Android及生产数据未验。

2026-11-04 安卓提交保护：原控制器开始第二笔受管理请假时会重置控制器并取消正在处理的第一笔请求，且调用方可能关闭第二笔草稿。现在同一控制器中的请求处理期间拒绝第二次提交，已有未知结果的恢复记录也先阻止新提交；错误映射到本地化提示，调用方保留草稿。MockWebServer 单元回归验证处理中第一笔不被取消、第二笔不发送，以及未知结果在重建控制器后仍阻止新请求；安卓单元套件及调试包构建通过。未验证真实界面或服务、母语翻译、多个控制器同时提交时预检查与写入之间的竞态；恢复记录仍由原有写入检查保护，不能据此认定全部重复提交情形已解决。

后续同进程并发保护：安卓在关闭草稿前先以加密恢复记录的原子写入占位；两个控制器都通过初读时，竞争写入失败的一方立即拒绝，不发送新请求。MockWebServer 单元测试覆盖预读后写入冲突，Android 8 模拟器上的加密记录测试覆盖两实例并发写入、持久化及损坏拒绝。由于记录在网络能力检查之前保存，即使检查时尚未发出请求而失败，仍可能要求按原请求恢复；这是保守处理，不证明服务器已提交。真实界面、联网恢复、跨进程及真实设备仍未验。

发送前故障补测：安卓控制器配合本地模拟 HTTP 服务，模拟排班格式能力查询返回 503；确认请求已保存在本机但未发送，查询原回执为 404 后保留原记录，服务能力恢复后以相同请求键和格式重试，模拟服务接收一次并清除恢复记录。测试不覆盖真实服务、手机界面、真实网络及多设备，不能证明生产端幂等或申请已提交。

2026-11-04 安卓实网联调：Android 8 模拟器使用独立应用标识和新建合成 SQLite 数据库，经真实本地服务提交受管理请假；代理在确认服务端成功后截断响应。员工返回后填写第二份草稿并尝试提交，客户端提示原请求结果未知且保留第二份草稿；随后主动离开草稿、查询原回执并找回第一份待审申请。两套独立合成数据均通过，只读数据库各确认第一份待审、第二份未创建、代理只截断一次。首次两次尝试因测试代理来源配置和旧测试库缺少迁移在登录阶段失败；新库按完整正式迁移链创建。策略和审批流预置，日期通过 ViewModel 设置；未覆盖真机、跨进程、全部语言或真实生产网络。

后续修复恢复后草稿丢失：结果未知提示增加直接查看原请求的入口，恢复成功时保留另一份尚未提交的草稿并清除旧预览，返回后必须重新预览。Android 8 模拟器连接合成 SQLite 服务：第一份申请成功但响应被截断，第二份被阻止并保留；通过新入口恢复第一份，返回后第二份仍在、提交禁用，重新预览并主动提交后两份均待审。只读数据库确认两份不同日期且共预留 960 分钟；这是一个合成公司、一次模拟断响应，日期由 ViewModel 设置，真机、其他语言及生产环境仍未验。

独立审批补测：在新建合成公司及完整迁移链的隔离 SQLite 服务中，Android 8 员工完成断响应恢复并提交两笔不同日期申请，随后独立 HR 在手机上逐笔批准；数据库确认两笔均由该 HR 审批，2027 年额度预留 0、已用 960 分钟。首次测试未定位到列表虚拟项，后两次第一笔批准后未能打开第二笔审核框；单独重新进入可批准第二笔。最终增加列表滚动定位并等待第一笔成功提示消失后，同一流程通过；提示遮挡是否为前次失败根因未证实。审批流和额度预置、两笔由同一 HR 审批；真机、拒绝、并发、其他语言与生产环境未在本次覆盖。 2026-11-04 仅测试门禁下合成中文网页验证：管理员改派不可用审批人，独立 HR 审批，申请人看到批准及部分历史；数据库确认一次改派和一次 480 分钟使用。申请人历史未展示改派操作者及原因，通知、安卓联网、其他审批模式和生产迁移仍未完成。修正管理员误用请假事由标签为改派原因，八语言资源及静态组件测试覆盖。 2026-11-04 测试门禁下增加申请人改派历史：隔离中文网页的申请人查看已批准申请时看到原审批人、替代人、操作者当前姓名、原因及时间；此界面回看发生于文案最后调整前。隔离 SQLite 和本地 D1 通过申请人权限、其他员工及跨租户拒绝、匿名拒绝、改派链损坏拒绝和批准后读取测试。服务仅在测试门禁可用；其他角色历史、通知、安卓界面、不同审批模式的网页、真实登录与生产迁移仍待验。 2026-11-04 补充隔离 SQLite 和本地 D1 两级审批候选测试：未来节点不可提前改派；一级批准保留且额度仍预占，二级不可用时改派独立审批人，批准后额度结转一次，重复审批拒绝且账本不变。首轮测试脚本语法错误修正后通过；仅调用合成服务，测试门禁仍关闭，未覆盖网页、安卓、通知和生产。 2026-11-04 修复安卓候选改派首次查询功能状态失败时错误与重试入口被隐藏：已关闭时仍隐藏，查询失败时显示重试。安卓控制器单元测试 4 项及 API 26 模拟器组件测试 2 项通过；首次仪器测试导入错误未编译，修正后通过。界面测试使用合成状态，未连接真实服务；该功能仍受测试门禁限制，通知与生产验收未完成。 2026-11-04 测试门禁下 Android 8 模拟器通过实际本地 Vite 服务，以工号登录替代审批人，查看改派待办并批准；只读合成数据库确认申请人与审批人不同、原任务及单条改派历史保留，480 分钟由预占结转已用一次。申请与改派由服务预置，单租户单节点，通知、其他语言、真机与生产迁移未验，生产门禁仍关闭。 2026-11-04 安卓申请人改派历史候选：在测试门禁及调试构建下，申请人可展开已批准请假记录读取原审批人、替代人、操作人、原因与本地化时间；接口响应校验、账号/公司切换丢弃旧结果，八语言资源已提供。MockWebServer 单元测试及 Android 8 合成员工连接隔离 SQLite 实际服务的界面测试通过；历史与审批预置，仅默认语言视觉，其他账号切换实际设备、通知、母语审校、真机及生产门禁仍未验。 2026-11-04 安卓通知日期修复：普通请假通知、销假和证明提醒统一按应用语言显示日历日期，不按设备时区移动；无效日期保留原文。改派历史时间改为应用语言及公司时区，时区无效显示不可用，并将已加载的候选历史绑定完整身份（含角色与权限）。日期单元测试 3 项、API 单元测试 2 项和 Android 8 日期组件测试 2 项通过；组件为合成数据，身份变化真实设备时序、其他语言视觉及改派主动通知未验。 2026-11-04 测试门禁与调试客户端声明下新增替代审批人的站内待办，内容不含请假及改派原因，已读不代表审批，批准后消失。SQLite/D1 定向验证其他员工、跨租户及撤销审批权限后不可见或标记已读；普通通知 SQLite 回归 10 项、Android 8 隔离实际服务通过读取、标记已读、进入审批列表及批准。首次撤权测试误以为财务角色无审批权，改用实际移除租户权限后通过。候选最多 200 项，入口打开列表而非定位单条；申请人改派通知、网页、推送、真机、其他语言和生产启用仍待完成。 2026-11-04 测试门禁下新增申请人改派站内提醒：只展示本人待审申请的安全摘要，打开对应申请后可查看经授权的改派历史；同一改派的后续节点审批不会重置已读。SQLite/D1 验证其他员工、跨租户、停用成员拒绝、隐私、已读及终审后消失；Android 8 隔离服务验证员工读取、标记已读、打开原申请和历史，合成库确认仍待审且额度仅预占。第一次安卓在服务冷启动时公司搜索超时，预热后通过；初次撤权测试误以为自助读取可配置移除，改用停用成员后通过。当前最多 200 项，生产门禁关闭，网页、推送、真机及并发性能仍待验。 2026-11-04 测试候选改派待办支持按申请编号直接打开：SQLite/D1 用 51 条合成申请验证定位第二页、其他员工与其他租户不可见、同时传编号和游标拒绝；Android 8 模拟器连接隔离服务从站内提醒定位单条并批准，数据库核对已读、独立审批和额度结转。审批进行时禁用页内范围切换；该并发界面保护未做设备时序测试。设备用一条预置申请，提醒投影仍最多 200 项，网页通知、推送、真机和生产启用未验。 2026-11-04 测试门禁下网页通知中心接入改派提醒，申请人与替代审批人可分别打开对应请假单，旧格式客户端不显示；中文隔离网页使用两个预置合成申请验证审批人从提醒定位并批准、申请人从提醒定位另一单并展开改派历史，数据库确认各自已读、480 分钟已用及另一单 480 分钟预占。首次导航冷编译超时后恢复，开发服务另记录 hydration 属性不一致警告；单租户、非生产和非其他语言视觉，推送及正式启用未验。 2026-11-04 改派通知上限提示：隔离 SQLite/D1 用 201 条合成记录验证审批人和申请人分别报告可能不完整，超限时保留已存通知的已读状态，旧格式响应保持兼容；网页八语言静态渲染及安卓组件验证提示和入口。超限提示采用保守检测，尚未实现完整通知分页，未读数量可能不完整；真实大规模性能、各语言人工审校、真机和生产启用仍未验。 2026-11-04 当前代码隔离 Android 8 模拟器完成员工整单销假、独立 HR 批准及余额回读；数据库核对 480 分钟预占、使用及撤销使用各一次，销假后已用和预占为零、无额度退款。驳回、部分销假、工资锁、跨租户、真机与生产未在此次覆盖。 2026-11-04 服务层补验不设额度无薪假：无论合成已付工资记录在销假申请之前还是之后写入，批准销假均被拒，原请假及已用分钟不变；待处理销假可被管理员拒绝。SQLite 和本地 D1 定向各两项通过。工资付款由测试直接插入，未测试实际工资结算、并发竞态、网页或 Android。 后续 SQLite 和本地 D1 受控交错测试各 1 项：销假审批预检后、批处理前直接插入已批准工资，审批回滚且原请假、使用量及流水不变；这不是两条真实服务请求并行，也未覆盖所有竞态或实际付款。 测试门禁下的网页改派在结果不确定时保留原请求与幂等编号，并提供原请求重试和离开提醒；组件测试覆盖响应丢失、队列消失、冲突、异常回执及权限丧失。请求仅保存在当前页面内存，强制关闭或失权后不能恢复；主动停止重试后原请求仍可能完成，须核查历史。生产门禁仍关闭。 隔离合成网页注入首次成功响应丢失，原任务消失后重试显示保存；两次请求仅一条改派和匹配回执，代理未记录请求体，单租户单节点，不代表生产验收。 2026-11-05 修复移动请假 HTTP 提交、审批及撤回事务中的会话撤销竞争；合成已发布流程和额度下，员工会话在提交写入前撤销时不新增申请、占用及回执，重新登录同键仅提交一次；重放期间撤销会话被拒。独立审批人会话在批准前撤销时申请和额度不变，重新登录可批准。SQLite 与本地 D1 定向通过；申请撤回、旧版流程、网页、安卓、所有并发及生产未在本次实测。 2026-11-05 继续补验撤回：SQLite 与本地 D1 的合成 HTTP 受控交错中，会话在撤回写入前失效，申请维持待审、预占额度和流水不变且无回执；重新登录原键重试两次只产生一次释放及回执。已完成撤回的重放期间失效会话也被拒；移动接口现将此类会话失效返回 401，普通版本冲突仍返回 409；实际安卓失效会话交互未验证。 权限冲突分类补验：会话失效与成员停用在隔离 HTTP 写入交错中分别返回 401 和 409；二者均不撤回申请或释放额度。首次修改状态码因两类守卫复用约束字段而仍返回 409，改为独立字段后复测。 Android 8 隔离实际服务补验：代理在撤回请求到达服务认证前撤销合成员工会话，应用收到真实 401 后要求重新登录并保留原请求；登录后以同键恢复，合成库只有一次撤回回执及各一次 480 分钟预占和释放。这不是事务中途撤权、真机、真实断网或生产验收。 2026-11-05 服务端发布流程前检查前置无条件分支，避免遮蔽后续路线；隔离 SQLite/D1 验证旧格式拒绝、保持原已发布流程、修复后预览和历史已发布配置继续处理申请。更宽泛但非无条件的覆盖、真实历史库、网页与安卓仍待验。 2026-11-05 显式勾选四种假别且不限制人员和时长的前置分支也被识别为无条件，Web 和服务端禁止发布；编辑器对单一前置分支可明确证明的假别与时长完全覆盖显示分支编号，不限制有意重叠。SQLite/D1、纯函数与八语言静态渲染测试通过；申请人规则和多个前置分支联合覆盖不在检测范围，实际浏览器、母语审校及生产历史库未验。 2026-11-05 员工可在网页和安卓手动检查当前申请的冻结审批人资格；服务按任签、会签、当前角色、岗位及主管有效期判断，异常或改派链返回无法确认，结果仅反映检查时点。隔离网页和 Android 8 模拟器连接合成服务验证单租户单审批人停用与恢复两种状态；SQLite 与本地 D1 服务测试覆盖更多资格条件。正式审批改派仍未开放，撤回重提会重新审批；真机、真实公司、生产及全部并发未验收。 2026-11-09 网页编辑器增加多个前置分支联合覆盖提示；纯逻辑与八语言静态渲染测试通过，隔离中文网页验证提示出现和条件调整后消失。只提示可证明的覆盖，部分申请人条件联合覆盖可能漏报；未保存发布，母语审校、安卓及生产未验。 2026-11-09 当前代码重新运行多租户流程完整测试，隔离 SQLite 和本地 D1 各 53 项通过，覆盖申请人分流、在途流程冻结、审批及余额结转；改派和相关提醒仍为测试门禁候选，不代表生产开放或真实设备验收。 2026-11-09 当前代码 API 26 模拟器通过工号登录隔离服务，指定员工提交后由独立主管和人事依次批准，另一员工走人事兜底审批；员工重新登录读回结果。隔离库核对两单各 480 分钟、不同审批人、各一次预占和使用。规则及余额预置、日期由测试控制器设置，首次因模拟器主机名被租户校验返回 421，改用端口转发后通过；开发结构同步不证明生产迁移，真机、其他语言及全部条件仍未验。 2026-11-10 请假流程、试算、资格与余额人员选项显示姓名及工号，便于区分同名员工；隔离 SQLite/D1 各 59 项服务回归通过，读取过程中撤销会话被拒。隔离英文网页按工号选择同名员工并分别试算指定与兜底分支；未保存流程，真实账号、其他语言和大规模人员列表未验。 2026-11-10 后续：指定审批人及流程试算显示同公司工号，同名同角色且无工号时显示唯一账号前缀；隔离 SQLite/D1 各 60 项请假回归通过。英文网页以合成管理员试算，服务返回所选同名 HR 的正确账号且界面显示其工号；没有保存流程，真实登录、改派、其他语言和生产仍待验。 2026-11-10 后续：同一隔离 SQLite 合成公司中，管理员在英文网页配置并发布同名员工的分流流程，两名员工分别通过网页预览和提交，独立 HR 分别批准；数据库核对冻结分支、审批人及各 480 分钟使用和零预留。政策和额度由服务预先创建，使用临时会话；跨租户、真实登录、Android 和生产未由此场景证明。 2026-11-10 隔离 HTTP 复现流程保存和发布前撤销管理员会话仍写入；现在事务内复核会话，已保存回执重放也复核。SQLite／本地 D1 合成测试验证拒绝失效会话、流程及回执不变、重新登录同键恢复；其他配置接口、真实网络及生产未在本次验收。 2026-11-10 管理员流程草稿试算返回前，原子复核登录会话、管理权限、申请人资料与组织版本及审批候选集合；隔离 SQLite 受控交错在试算中改变申请人角色、停用候选审批人或撤销管理员会话时拒绝旧结果。重新试算分别显示兜底分支、不可提交或恢复原分支，并核对无业务记录变化。首次本地 D1 测试在创建合成用户前连接重置；调整测试启动顺序后，扩展后的变化及重试定向测试通过。新增重试断言前，采用相同业务代码的 D1 流程回归 54 项通过，其中包含测试开关下的候选功能；D1 日志关闭 Node 警告输出。非真实网络、网页交互、所有组织变更时序或生产验收；实际提交仍独立重新校验。 2026-11-10 审批候选守卫补充姓名快照：隔离 SQLite 与本地 D1 在流程草稿试算读取后修改候选人姓名，旧结果被拒，重试显示新姓名；申请提交事务前改名的受控交错也在两种数据库通过：旧事务回滚申请、预占和回执，重新试算提交后冻结新姓名；审批候选守卫使用独立的非空列以返回正确的审批人变化提示。SQLite 定向 2 项、本地 D1 定向 4 项通过，D1 还包括候选集合变化及在途流程冻结。初版测试注入过早及错误预期状态导致失败，校准注入后还发现并修正了守卫错误提示；未覆盖真实网络、全部并发、生产或大候选集合性能。D1 日志关闭 Node 警告输出。

**证据：** [tests/browser/hr-leave-same-name-approver.driver.js](../../tests/browser/hr-leave-same-name-approver.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/leave-same-approver-preview-20261110.png](../../docs/requirements-acceptance-2026-10-29/evidence/leave-same-approver-preview-20261110.png)；[docs/requirements-acceptance-2026-10-29/leave-workflow-person-code-20261110.md](../../docs/requirements-acceptance-2026-10-29/leave-workflow-person-code-20261110.md)；[tests/browser/hr-leave-same-name-workflow.driver.js](../../tests/browser/hr-leave-same-name-workflow.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/leave-conditional-android-current-20261109.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-conditional-android-current-20261109.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-conditional-android-current-20261109.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-conditional-android-current-20261109.log.txt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveConditionalLeaveWorkflowQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveConditionalLeaveWorkflowQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-recovery-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-recovery-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-workflow-shared-employee-web-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-workflow-shared-employee-web-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-workflow-two-tenants-web-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-workflow-two-tenants-web-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-workflow-web-revision-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-workflow-web-revision-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-workflow-web-rejection-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-workflow-web-rejection-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-workflow-web-journey-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-workflow-web-journey-20261103.json)；[docs/requirements-acceptance-2026-10-29/leave-tenant-workflow-journey.md](../../docs/requirements-acceptance-2026-10-29/leave-tenant-workflow-journey.md)；[docs/business-journey-2026-10-29/evidence/http-journey-result.json](../../docs/business-journey-2026-10-29/evidence/http-journey-result.json)；[docs/requirements-acceptance-2026-10-29/leave-eligibility-i18n.md](../../docs/requirements-acceptance-2026-10-29/leave-eligibility-i18n.md)；[docs/requirements-acceptance-2026-10-29/leave-date-display.md](../../docs/requirements-acceptance-2026-10-29/leave-date-display.md)；[docs/requirements-acceptance-2026-10-29/leave-approval-task-integrity-20261103.md](../../docs/requirements-acceptance-2026-10-29/leave-approval-task-integrity-20261103.md)；[tests/hr-tenant-workflows.test.ts](../../tests/hr-tenant-workflows.test.ts)；[mobile/android/app/src/main/java/com/workpasshub/android/ui/entitlement/EntitlementController.kt](../../mobile/android/app/src/main/java/com/workpasshub/android/ui/entitlement/EntitlementController.kt)；[mobile/android/app/src/test/java/com/workpasshub/android/EntitlementContractTest.kt](../../mobile/android/app/src/test/java/com/workpasshub/android/EntitlementContractTest.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/EntitlementJournalTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/EntitlementJournalTest.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveRecoveryDraftQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveRecoveryDraftQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-recovery-draft-live-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-recovery-draft-live-20261104.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-recovery-draft-continuation-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-recovery-draft-continuation-20261104.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-recovery-two-approvals-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-recovery-two-approvals-20261104.json)；[docs/requirements-acceptance-2026-10-29/leave-reassignment-design.md](../../docs/requirements-acceptance-2026-10-29/leave-reassignment-design.md)；[tests/hr-leave-reassignment-manager-ui.test.ts](../../tests/hr-leave-reassignment-manager-ui.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-web-review-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-web-review-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-web-db-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-web-db-20261104.json)；[src/modules/hr/leave-management/reassignment-owner-history-candidate.ts](../../src/modules/hr/leave-management/reassignment-owner-history-candidate.ts)；[tests/hr-leave-reassignment-owner-ui.test.ts](../../tests/hr-leave-reassignment-owner-ui.test.ts)；[tests/hr-leave-reassignment-integrity.test.ts](../../tests/hr-leave-reassignment-integrity.test.ts)；[mobile/android/app/src/test/java/com/workpasshub/android/ReassignedLeaveControllerTest.kt](../../mobile/android/app/src/test/java/com/workpasshub/android/ReassignedLeaveControllerTest.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/ui/ReassignedLeaveCardTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/ui/ReassignedLeaveCardTest.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveReassignedLeaveReviewQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveReassignedLeaveReviewQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-android-live-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-android-live-20261104.json)；[mobile/android/app/src/main/java/com/workpasshub/android/ui/ReassignmentOwnerHistory.kt](../../mobile/android/app/src/main/java/com/workpasshub/android/ui/ReassignmentOwnerHistory.kt)；[mobile/android/app/src/test/java/com/workpasshub/android/ReassignedLeaveApiTest.kt](../../mobile/android/app/src/test/java/com/workpasshub/android/ReassignedLeaveApiTest.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveReassignmentOwnerHistoryQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveReassignmentOwnerHistoryQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-owner-android-live-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-owner-android-live-20261104.json)；[mobile/android/app/src/test/java/com/workpasshub/android/InboxTimestampTest.kt](../../mobile/android/app/src/test/java/com/workpasshub/android/InboxTimestampTest.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/InboxTimestampUiTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/InboxTimestampUiTest.kt)；[src/server/hr/mobile-inbox.ts](../../src/server/hr/mobile-inbox.ts)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveReassignmentNoticeQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveReassignmentNoticeQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-notice-android-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-notice-android-20261104.json)；[src/server/hr/reassignment-owner-notices-candidate.ts](../../src/server/hr/reassignment-owner-notices-candidate.ts)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveReassignmentOwnerNoticeQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveReassignmentOwnerNoticeQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-owner-notice-android-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-owner-notice-android-20261104.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-exact-notice-android-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-exact-notice-android-20261104.json)；[src/blocks/hr/notification-center/InboxPanel.tsx](../../src/blocks/hr/notification-center/InboxPanel.tsx)；[tests/hr-leave-reassignment-inbox-ui.test.ts](../../tests/hr-leave-reassignment-inbox-ui.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-web-notice-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-reassignment-web-notice-20261104.json)；[tests/hr-profile-change-web.test.tsx](../../tests/hr-profile-change-web.test.tsx)；[docs/business-journey-2026-10-29/unpaid-leave-quota.md](../../docs/business-journey-2026-10-29/unpaid-leave-quota.md)；[docs/requirements-acceptance-2026-10-29/evidence/unlimited-current-journey-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/unlimited-current-journey-20261104.json)；[docs/requirements-acceptance-2026-10-29/evidence/unlimited-current-revocation-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/unlimited-current-revocation-20261104.png)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveUnlimitedLeaveQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveUnlimitedLeaveQaTest.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveUnlimitedRevocationQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveUnlimitedRevocationQaTest.kt)；[tests/hr-leave-unlimited-quota.test.ts](../../tests/hr-leave-unlimited-quota.test.ts)；[tests/hr-leave-reassignment-recovery-ui.test.tsx](../../tests/hr-leave-reassignment-recovery-ui.test.tsx)；[tests/hr-leave-entitlements.test.ts](../../tests/hr-leave-entitlements.test.ts)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveWithdrawalSessionQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveWithdrawalSessionQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-session-android-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-session-android-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-session-android-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-withdraw-session-android-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/leave-workflow-route-publication-20261105.md](../../docs/requirements-acceptance-2026-10-29/leave-workflow-route-publication-20261105.md)；[tests/hr-leave-workflow-shadow.test.ts](../../tests/hr-leave-workflow-shadow.test.ts)；[tests/hr-leave-workflow-shadow-ui.test.tsx](../../tests/hr-leave-workflow-shadow-ui.test.tsx)；[src/modules/hr/leave-management/approval-availability.ts](../../src/modules/hr/leave-management/approval-availability.ts)；[tests/browser/hr-leave-approval-availability.driver.js](../../tests/browser/hr-leave-approval-availability.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/leave-approval-web-live-20261105.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-approval-web-live-20261105.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-approval-android-blocked-live-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-approval-android-blocked-live-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-approval-android-ready-live-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-approval-android-ready-live-20261105.log.txt)；[tests/browser/hr-leave-same-name-journey.driver.js](../../tests/browser/hr-leave-same-name-journey.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/leave-same-name-publish-journey-20261110.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-same-name-publish-journey-20261110.json)；[docs/requirements-acceptance-2026-10-29/evidence/workflow-preview-guard-sqlite-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/workflow-preview-guard-sqlite-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/workflow-preview-guard-d1-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/workflow-preview-guard-d1-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/workflow-preview-full-d1-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/workflow-preview-full-d1-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/workflow-approver-name-sqlite-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/workflow-approver-name-sqlite-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/workflow-approver-name-d1-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/workflow-approver-name-d1-20261110.log.txt)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/android-leave-journey/evidence.md`；`work/business-journey-20261029/android-multistage/evidence.md`；`work/business-journey-20261029/android-multistage-negative/evidence.md`；`work/business-journey-20261029/android-managed-rejection/evidence.md`；`work/business-journey-20261029/android-unlimited-revocation/evidence.md`；`work/business-journey-20261029/leave-revocation-inbox-http/evidence.md`；`work/business-journey-20261029/android-revocation-inbox/evidence.md`

**补充检查表来源：** W3:T11:R006；表行编号及要求文本一致（忽略空白）；表中来源：S01。

**原始需求关联：** 无直接对应的原始要求。

<a id="lev-006"></a>

## LEV-006 · 部分验证

**要求：** 病假单MC可私有上传和授权查看；补件和逾期有状态，普通工头仅见必要出勤信息。

**角色入口：** 请假 → 配置/申请/审批/月历；/hr → 文件/到期；人员 → 资料

**本轮结论与边界：** 员工可补交加密证明并填写日期、天数和诊所；隔离 SQLite/D1 覆盖旧附件、权限、幂等和篡改。API 26 合成模拟器验证员工上传、资料及文件回读和独立主管查看；旧响应格式通过代理模拟，非真实旧服务。资料不等于医疗真实性核验，已增加仅申请人可见的站内待补证明提醒，SQLite/D1 各 1 项覆盖补齐、撤回、已读、到期及租户隔离；到期重要程度按租户时区判断，SQLite/D1 与隔离 HTTP 已测跨日；网页提醒界面、外部催办、真机与保留清理仍待验。 API 26 隔离真实服务下，目标员工从提醒打开申请并通过系统选择器上传证明，返回后提醒消失；另一员工界面无提醒，非成员租户请求 403。真机与其他语言未验。 申请列表现在对申请人及当前审核人显示待补/逾期/已收到未核验；隔离 SQLite/D1 及 API 26 验证上传前后状态，Web 操作与其他语言仍待验。 附件列表解密后再次核对当前成员及审批权限，并记录不含医疗详情的查看审计；隔离 SQLite/D1 覆盖解密时撤权及审计脱敏，未验证全部并发或实际浏览器。 证明上传及幂等重试在返回前重新校验成员和申请状态；SQLite/D1 覆盖解密时状态变化及满额同键重试，真实对象存储与真机未验。 安卓页面内结果不确定时保留原键，允许刷新核对并主动放弃重试；应用退出后的恢复、网络中断与网页同类动线仍待验。 网页同一申请卡片在上传出错后保留原键及资料，提供刷新核对后主动放弃；仅规则与资源测试，真实浏览器、退出页面及断网恢复仍未验。 API 26 合成账号连接隔离服务，代理在首次保存成功后返回模拟 503；安卓界面重选同一文件后服务端确认同键且仅新增一份附件。物理断网、应用退出及真实设备仍未验。 安卓新增加密上传键及指纹记录，API 26 隔离模拟服务端保存后 503、强制结束进程和恢复同键，数据库仅新增一份；不保存文件或医疗字段，真实断网、设备与卸载后恢复仍未验。 网页上传成功但证明资料未完整回显时现提示无法确认；合成中文网页用代理模拟旧响应并验证正常响应不误报，SQLite/D1 附件服务各 12 项通过。提示标记按账号、公司和申请保存在当前标签页，刷新后可恢复，主动关闭后清除；关闭标签页或禁用存储时无法保证恢复，响应丢失后当前标签页刷新可重选原文件和重填原资料，用原标识重试；隔离中文网页模拟保存后 503 并重试，合成库仅一份，存储不可用及关闭标签页不保证恢复，跨标签页并发和真实网络仍待验证，真实旧服务和其他语言视觉未验。 网页对上传成功回执核对申请及文件信息；模拟成功但缺失回执后刷新重试，合成库只新增一份；真实旧服务及实际断网仍未验。 2026-11-04 隔离中文网页验证申请人通知跳转、选择合成 PNG 上传及提醒消失；同公司另一员工看不到新待补提醒。发现员工工作台缺通知入口，已新增入口并实测可打开提醒、编辑联系方式时禁用及取消后恢复；原生文件对话框、真实存储及其他语言仍未验。 2026-11-04 独立合成人事网页验证：缺证明最终批准被拒且无使用账目；补交合成附件后可批准，账本记录预留与使用各 480 分钟。不证明医疗真实性或生产环境。

2026-11-05 列表实际返回病假证明状态时再次复核本人或当前审批权限。SQLite 与本地 D1 合成 HTTP 定向测试通过正常审批命令推进两级流程，旧审批人重新读取历史申请时不再见证明状态；SQLite 证明附件完整回归 13 项通过。范围校验后仍可能发生变化，测试不证明所有敏感字段、真实浏览器、安卓、生产并发或完整附件验收。 2026-11-05 网页审批资格检查遇到 409 时可直接刷新列表并重查；隔离英文浏览器以改写查询版本触发真实 409 并验证刷新，原申请未改变。非真实审批并发、其他语言、真机或生产验收。

**证据：** [docs/requirements-acceptance-2026-10-29/leave-evidence-implementation.md](../../docs/requirements-acceptance-2026-10-29/leave-evidence-implementation.md)；[docs/requirements-acceptance-2026-10-29/evidence/leave-medical-list-sqlite.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-medical-list-sqlite.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-medical-list-d1.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-medical-list-d1.log.txt)；[tests/hr-leave-attachments.test.ts](../../tests/hr-leave-attachments.test.ts)；[tests/hr-leave-medical-migration.test.ts](../../tests/hr-leave-medical-migration.test.ts)；[migrations/d1/0036_leave_attachment_medical_metadata.sql](../../migrations/d1/0036_leave_attachment_medical_metadata.sql)；[docs/requirements-acceptance-2026-10-29/evidence/leave-upload-recheck-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-upload-recheck-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-upload-recheck-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-upload-recheck-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-upload-client-unit-20261102.xml](../../docs/requirements-acceptance-2026-10-29/evidence/leave-upload-client-unit-20261102.xml)；[docs/requirements-acceptance-2026-10-29/evidence/leave-upload-client-build-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-upload-client-build-20261102.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-upload-web-unit-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-upload-web-unit-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-retry-api26-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-retry-api26-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-retry-api26-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-retry-api26-20261102.json)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveProofRetryQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveProofRetryQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-restart-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-restart-20261102.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-restart-prepare-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-restart-prepare-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-restart-recover-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-restart-recover-20261102.log.txt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveProofRestartQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveProofRestartQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-journal-unit-20261102.xml](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-journal-unit-20261102.xml)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-journal-build-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-journal-build-20261102.json)；[docs/requirements-acceptance-2026-10-29/leave-medical-web-compat.md](../../docs/requirements-acceptance-2026-10-29/leave-medical-web-compat.md)；[tests/hr-leave-proof-journal.test.ts](../../tests/hr-leave-proof-journal.test.ts)；[src/blocks/hr/employee-workspace.tsx](../../src/blocks/hr/employee-workspace.tsx)；[src/blocks/hr/workspace.tsx](../../src/blocks/hr/workspace.tsx)；[docs/requirements-acceptance-2026-10-29/leave-proof-web-notice-20261104.md](../../docs/requirements-acceptance-2026-10-29/leave-proof-web-notice-20261104.md)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-inbox-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-inbox-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-entry-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-entry-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-inbox-db-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-inbox-db-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-attachment-sqlite-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-attachment-sqlite-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-attachment-d1-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-attachment-d1-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-missing-approval-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-missing-approval-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-approved-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-approved-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-approval-db-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-proof-web-approval-db-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/leave-tenant-workflow-journey.md](../../docs/requirements-acceptance-2026-10-29/leave-tenant-workflow-journey.md)；[src/modules/hr/leave.ts](../../src/modules/hr/leave.ts)；[tests/browser/hr-leave-approval-refresh.driver.js](../../tests/browser/hr-leave-approval-refresh.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/leave-approval-web-refresh-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-approval-web-refresh-20261105.json)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/leave/live/web-medical-result.json`；`work/business-journey-20261029/android-api26-picker-touch.log`；`work/business-journey-20261029/android-medical-metadata/evidence.md`；`work/business-journey-20261029/leave-proof-reminder-final4-sqlite.log`；`work/business-journey-20261029/leave-proof-reminder-final4-d1.log`；`work/business-journey-20261029/leave-proof-reminder-final-android.log`；`work/business-journey-20261029/android-proof-reminder/evidence.md`；`work/business-journey-20261029/leave-proof-timezone-http/evidence.md`；`work/business-journey-20261029/android-proof-status/evidence.md`

**补充检查表来源：** W3:T11:R007；表行编号及要求文本一致（忽略空白）；表中来源：原需。

**原始需求关联：** ORI-064, ORI-066, ORI-070。

<a id="lev-007"></a>

## LEV-007 · 部分验证

**要求：** 批准无薪假与工资扣款关联；同一假期不同时按缺勤和无薪假重复扣减。

**角色入口：** 请假 → 配置/申请/审批/月历；工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** 受限单窗口已付工资的无薪补假支持独立审核、财务显式公开/撤回及 as-of 快照；SQLite/D1 覆盖权限、幂等、跨租户、并发公开与读取时撤回。API 26 合成模拟器验证员工看到公开补假更正金额和批准时间；待审批请假为预置，后续审批/公开走真实服务。多期、销假、银行预留、真实银行、真机及其他语言仍待验；回执撤权防御基于隔离模拟，当前 finance.read 为锁定权限。 单来源补假记账月支持手工归属、独立审核和撤销重归属；未自动校验公司封账，多来源或后续谱系及网页操作尚未验收。 线下期间确认的归属审批与撤销提议、审批负向检查在隔离 SQLite/D1 通过；确认不代表公司会计期间已自动核验。 补假工资更正网页在重新预览或切换申请时丢弃过期金额；React 交互模拟异步乱序、请求失败和切换公司，未替代真实浏览器及财务闭环验证。 补假更正详情切换立即隐藏旧内容，并拒绝迟到或编号不符的响应；React 交互覆盖请求乱序、失败及重试。当前版本已在合成公司中文网页复测制单员无批准权限、独立终审、虚构部分退回与冲回；只读数据库核对原付款不变及应收恢复。另一套合成数据完成网页预览、制单和独立审核，数据库确认只有一条更正及原付款不变；另一合成公司验证员工网页申请、普通终审被工资保护阻断、不同制单员网页建更正草稿及指定终审人审批，原付款不变；政策及原工资通过服务准备，跨租户、安卓和真实银行仍待验。 员工预览关于已付款工资的过时绝对化提示已在网页和安卓八语源码修正，中文网页实测；绕过本地 Java NIO 启动问题后，安卓调试包构建与保护标记单元测试通过；API 26 独立包的合成预览验证中英文提示及无保护时不显示，随后在 API 26、独立包及隔离 SQLite 下，通过公司搜索与工号登录并请求真实服务预览，核对覆盖及不覆盖工资日期的英文提示；日期由测试设置，未提交请假，其他语言、真机和生产仍待验。 请假卡片按当前用户工资写入和财务读取权限显示更正入口，保留申请编号供交接；合成公司中文网页验证主管无入口且直接访问被拒，财务可跳转并预览，SQLite/D1 覆盖权限撤销及租户隔离。 独立合成租户中安卓员工通过日期选择器提交被已付工资覆盖的无薪假，指定财务审批人普通终审明确收到工资保护错误；数据库确认申请待审、原工资付款不变且无自动更正。更正仍由其他网页场景验证，非本次安卓闭环。 同一安卓申请继续以服务命令完成制单、拒绝自审及不同财务人员批准；员工重新登录安卓可看到该申请已批准。数据库核对一条 -6,000 分更正与原付款不变。更正未通过网页操作，也未在此次验证员工工资更正明细。 同一案例由服务命令显式公开更正与财务快照后，员工在安卓工资详情读取 −SGD 60 更正及目标净额；公开前为空和员工无公开权限在服务层检查，公开动作非网页操作，不代表真实付款。

**证据：** [docs/business-journey-2026-10-29/paid-leave-correction-design.md](../../docs/business-journey-2026-10-29/paid-leave-correction-design.md)；[tests/hr-leave-source-approval-candidate.test.ts](../../tests/hr-leave-source-approval-candidate.test.ts)；[migrations/d1/0039_leave_source_publication.sql](../../migrations/d1/0039_leave_source_publication.sql)；[tests/hr-leave-source-receipt-authorization.test.ts](../../tests/hr-leave-source-receipt-authorization.test.ts)；[docs/requirements-acceptance-2026-10-29/migrations-0038-0039-evidence.md](../../docs/requirements-acceptance-2026-10-29/migrations-0038-0039-evidence.md)；[migrations/d1/0042_leave_source_month_assignment.sql](../../migrations/d1/0042_leave_source_month_assignment.sql)；[docs/business-journey-2026-10-29/leave-source-month-d1-frozen.log](../../docs/business-journey-2026-10-29/leave-source-month-d1-frozen.log)；[docs/requirements-acceptance-2026-10-29/migration-0043-evidence.md](../../docs/requirements-acceptance-2026-10-29/migration-0043-evidence.md)；[docs/requirements-acceptance-2026-10-29/leave-accounting-period-confirmation.md](../../docs/requirements-acceptance-2026-10-29/leave-accounting-period-confirmation.md)；[tests/hr-leave-source-preview-race.test.tsx](../../tests/hr-leave-source-preview-race.test.tsx)；[tests/hr-leave-source-detail-race.test.tsx](../../tests/hr-leave-source-detail-race.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/leave-correction-browser-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-correction-browser-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-correction-browser-draft-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-correction-browser-draft-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/leave-correction-employee-web-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-correction-employee-web-20261103.json)；[tests/hr-leave-payroll-warning-copy.test.ts](../../tests/hr-leave-payroll-warning-copy.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/leave-correction-entry-role-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-correction-entry-role-20261103.json)；[tests/hr-leave-correction-capability.test.ts](../../tests/hr-leave-correction-capability.test.ts)；[tests/hr-leave-correction-entry-ui.test.tsx](../../tests/hr-leave-correction-entry-ui.test.tsx)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LeavePayrollWarningUiTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LeavePayrollWarningUiTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-payroll-warning-android-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-payroll-warning-android-20261103.json)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeavePayrollWarningQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeavePayrollWarningQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-payroll-approval-android-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-payroll-approval-android-20261103.json)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeavePayrollApprovalQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeavePayrollApprovalQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-payroll-resolution-android-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-payroll-resolution-android-20261103.json)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeavePayrollResolutionQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeavePayrollResolutionQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-payroll-disclosure-android-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/leave-payroll-disclosure-android-20261103.json)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LivePublishedFinancialQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LivePublishedFinancialQaTest.kt)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/finance-browser/run-d358d8f7-ea23-424a-8f42-602d564e2052/browser-posting-readonly-evidence.json`；`work/business-journey-20261029/android-payroll-asof/acceptance.md`

**补充检查表来源：** W3:T11:R008；表行编号及要求文本一致（忽略空白）；表中来源：S16 S18。

**原始需求关联：** 无直接对应的原始要求。

<a id="lev-008"></a>

## LEV-008 · 部分验证

**要求：** 员工能查申请历史、审批意见及当期余额快照；工资单上的假期余额口径与页面相符。

**角色入口：** 请假 → 配置/申请/审批/月历；假期权益 → 账户/授予/到期/结转/撤销；工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** 网页显示申请审批历史与当前余额；新版已发布工资条现显示审核时已入账可用余额与日期，隔离服务及员工网页在合成 500 分钟记录上与详情一致，后续账本变化不改历史工资条；历史名称缺失时回退政策标识。SQLite/D1 覆盖权限、冻结、旧快照与转义；Android 名称回退仅单元测试。实际打印、真实设备、政策审批到入账全流程、假别名称译文和母语审校仍待验。 后续合成服务通过规则、额度、员工申请、独立 HR 审批和工资发布贯通，快照及假别译文不受后续政策与余额变化影响；网页通过临时会话核对中孟显示，当时安卓译名仅有单元测试，真实打印和母语审校仍未验证。 Android 8 模拟器分别连接新旧合成工资，实际显示中孟译名及缺译回退，旧快照仍可读取；实体手机及安卓打印未验。

2026-11-05 移动请假列表返回前复核：会话、成员权限、已返回申请及总数的可见范围发生变化时拒绝旧响应。SQLite 与本地 D1 的合成 HTTP 定向测试覆盖会话失效及审批任务被测试注入移除；SQLite 请假额度完整回归 37 项通过。范围校验后仍可能发生变化，测试不证明真实改派、浏览器、安卓、生产并发、其他数据库或完整业务验收。 2026-11-10 Android 8 独立调试包与隔离合成服务重测双租户工号登录、切换及进程恢复（3 项）；工资/请假/地点选择/考勤存储/语言设备侧 35 项复测通过。两项旧系统测试关闭方式修复，另一项首次因未退出登录超时；真机、真人、人脸防伪及生产未验。

**证据：** [docs/requirements-acceptance-2026-10-29/payslip-leave-snapshot-20261102.md](../../docs/requirements-acceptance-2026-10-29/payslip-leave-snapshot-20261102.md)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-leave-snapshot-web-20261102.png](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-leave-snapshot-web-20261102.png)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-leave-final-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-leave-final-d1-20261102.log.txt)；[tests/hr-payroll-windows.test.ts](../../tests/hr-payroll-windows.test.ts)；[tests/hr-payslip-leave-view.test.tsx](../../tests/hr-payslip-leave-view.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/leave-to-payslip-full-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-to-payslip-full-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-to-payslip-web-20261102.png](../../docs/requirements-acceptance-2026-10-29/evidence/leave-to-payslip-web-20261102.png)；[docs/requirements-acceptance-2026-10-29/evidence/leave-snapshot-android-new-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-snapshot-android-new-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/leave-snapshot-android-old-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/leave-snapshot-android-old-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/leave-tenant-workflow-journey.md](../../docs/requirements-acceptance-2026-10-29/leave-tenant-workflow-journey.md)；[src/routes/api/hr/mobile/leave.ts](../../src/routes/api/hr/mobile/leave.ts)；[src/modules/hr/leave.ts](../../src/modules/hr/leave.ts)；[tests/hr-leave-entitlements.test.ts](../../tests/hr-leave-entitlements.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/tenant-current-live-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/tenant-current-live-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/android-api26-components-final-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/android-api26-components-final-20261110.log.txt)

**补充检查表来源：** W3:T11:R009；表行编号及要求文本一致（忽略空白）；表中来源：S01 S04。

**原始需求关联：** ORI-069。

<a id="clm-001"></a>

## CLM-001 · 部分验证

**要求：** 分类保存每年、每月、每次额度及不限额标志；不限额、零额度和未配置三个状态不混淆。

**角色入口：** /hr → 费用报销：类别配置、员工申请与主管审批（部分能力）；Android 报销待动态验收

**本轮结论与边界：** HR 在隔离网页发布并重新查看每次、每月、每年不限额的报销类别；规则还支持指定金额。另在隔离生产构建网页验证每次及每月 SGD 0、每年 SGD 50 的规则展示，并拒绝 SGD 1 草稿；未配置和全部限制组合仍须逐项验收，该构建未证明与整个当前工作树一致。

修复代员工报销归属：合成测试先复现 HR 代建草稿后重绑员工账号，旧草稿仍可提交；现提交时核对草稿记录的申请账号与当前人员绑定，账号不一致则拒绝。提交期间账号变化时原子守卫也会拒绝，即使旧写入方没有递增版本也会检查账号。SQLite 和本地 D1 完整报销服务各 28 项通过，包含草稿状态和无额度流水；网页八语言提示检查及网页构建通过。安卓错误映射已增加代码及单元测试，但本机 Gradle 因 Java 回环连接错误未能启动，安卓编译和界面未验证。已有错误提交记录不会自动修复，需人工核查；不代表全部账号变更流程已验收。

账号变更后的草稿处理：新增带原因及审计的草稿撤销，保留已有附件和名称快照，不创建额度流水；有未处理上传或异常财务证据时原子拒绝。隔离 SQLite/D1 服务测试覆盖重绑、未关联文件拒绝与清理、跨人员/跨租户拒绝、幂等撤销、基于旧草稿由 HR 重新建立并由独立 HR 批准；两库报销完整套件各 28 项通过。首次复测发现撤销后缺少配置名称历史快照，已修复并重测。网页新增入口及八语言文案；未做浏览器交互，基于旧草稿重新建立仅验证服务调用，安卓未添加入口，其他账号留下的未关联上传可能需要原账号处理。真实附件保留策略及生产数据尚待验收。

安卓新增草稿撤销入口，要求输入原因和二次确认，并对上传处理中、未关联文件、加载/编辑及请求不确定状态禁用；Android 8.0 模拟器合成组件验证按钮和确认，JVM 定向 3 项通过。Java 临时套接字调整短路径后编译成功，先前账号变更错误映射单元测试也通过。组件不连接服务；安卓真实账号、服务联调、真机、母语审校及其他账号留下的上传仍待验。

安卓实际服务补验：API 26 模拟器在独立合成 SQLite 与本机 Vite 上以工号登录，通过安卓按钮填写原因并确认撤销；真实服务读回 withdrawn，独立数据库核对草稿从未提交、申请人绑定不变、审计原因正确且额度流水为零。测试通过 ViewModel 导航到报销页；仅一名员工、无附件、单租户和模拟器，不覆盖网页、账号重绑、真机或生产数据。测试结束退出合成账号并清除本次网络映射。

带附件安卓服务补验：服务端预先上传并关联一份合成 PDF，Android 8 模拟器工号登录后在撤销前后分别通过服务下载并核对原始字节；只读数据库检查附件仍有效且与收据关联、审计和额度流水正确。首次测试在公司搜索失败且尚未撤销，服务冷启动完成后重试通过；单次搜索限流响应可见但不足以确定首轮失败原因。SQLite/D1 报销服务完整回归各 28 项通过。测试使用独立文件目录，未覆盖手机选择器、真实设备、其他租户及生产数据。

并发冲突恢复修复：报销原子守卫回滚过去经通用响应返回本地化文字，安卓无法识别时会误以为操作结果未知。报销 HTTP 响应现将已确认回滚统一为不泄露内部细节的 409 稳定代码；保留额度和草稿异常等专用代码。SQLite/D1 合成服务测试在账号并发改绑时核对实际回滚及响应适配器；两库报销回归各 28 项通过。安卓 JVM 单测验证首次明确 409 可解除等待、先前已发生不确定结果仍要求重试同一操作；Web/安卓八语言资源一致性和网页构建通过。真实网络竞态、端到端界面和旧安卓版本仍待验收。

**证据：** [src/modules/hr/claims/service.ts](../../src/modules/hr/claims/service.ts)；[tests/hr-claims-live.test.ts](../../tests/hr-claims-live.test.ts)；[docs/claims-acceptance-2026-10-29/README.md](../../docs/claims-acceptance-2026-10-29/README.md)；[docs/requirements-acceptance-2026-10-29/claim-eligibility-web.md](../../docs/requirements-acceptance-2026-10-29/claim-eligibility-web.md)；[docs/requirements-acceptance-2026-10-29/evidence/claim-rebind-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-rebind-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-rebind-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-rebind-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-discard-draft-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-discard-draft-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-discard-draft-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-discard-draft-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-withdraw-android-api26-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-withdraw-android-api26-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-withdraw-android-live-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-withdraw-android-live-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-withdraw-android-live-proof-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-withdraw-android-live-proof-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-withdraw-attachment-android-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-withdraw-attachment-android-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-withdraw-attachment-proof-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-withdraw-attachment-proof-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-attachment-withdraw-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-attachment-withdraw-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-attachment-withdraw-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-attachment-withdraw-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-conflict-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-conflict-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-conflict-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-conflict-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-conflict-android-unit-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-conflict-android-unit-20261103.log.txt)

**补充检查表来源：** W3:T12:R002；表行编号及要求文本一致（忽略空白）；表中来源：S02。

**原始需求关联：** 无直接对应的原始要求。

<a id="clm-002"></a>

## CLM-002 · 部分验证

**要求：** 按入职等规则产生比例额度，并区分已报、待批占用和已支付；跨年度申请按归属日期计算。

**角色入口：** /hr → 费用报销：类别配置、员工申请与主管审批（部分能力）；Android 报销待动态验收

**本轮结论与边界：** 新增报销申请、额度及审批相关服务；单一测试覆盖申请和审批，不能证明入职比例、跨年度及支付分账的全部组合。

**证据：** [src/modules/hr/claims/service.ts](../../src/modules/hr/claims/service.ts)；[tests/hr-claims-live.test.ts](../../tests/hr-claims-live.test.ts)；[docs/claims-acceptance-2026-10-29/README.md](../../docs/claims-acceptance-2026-10-29/README.md)

**补充检查表来源：** W3:T12:R003；表行编号及要求文本一致（忽略空白）；表中来源：S02。

**原始需求关联：** 无直接对应的原始要求。

<a id="clm-003"></a>

## CLM-003 · 部分验证

**要求：** 两步申请可存草稿继续填写；种类、名称、单据号码日期、金额和附件按类型校验。

**角色入口：** /hr → 费用报销：类别配置、员工申请与主管审批（部分能力）；Android 报销待动态验收

**本轮结论与边界：** Web 隔离验证两条同币种手工收据创建、编辑和刷新。Android 固定 APK 在 API 26 分阶段及 API 36 单次通过两条收据分别选图、上传关联、重复核对、提交与独立主管审批；并检查员工越权和非成员租户拒绝。网页文件选择受浏览器限制，多币种/OCR 编辑及实体手机仍未验。API 26 模拟器验证取消文件选择、上传响应丢失后同键重试、两份 PDF 关联提交及移除未关联附件；移除仅标记 removed，加密文件仍保留。新增草稿未关联上传恢复接口，SQLite/D1 各 2 项；API 26 已在完整同版冻结服务及同一 APK 上完成三阶段恢复复测（3/3），覆盖上传响应丢失、两次强制停止和恢复关联；运行脚本滚动后检查屏外提示。服务提交前断网续传、物理清理和保留期限尚未完成；旧服务缺接口时阻止上传和提交。 网页已接入未关联上传恢复及未绑定附件提交保护，失败和旧服务缺接口时禁止上传与提交；6 项定向测试、TS 和冻结源码生产构建通过。浏览器文件选择、刷新恢复及跨账号实操尚未验证。 已修复活动附件达上限时无法处理待恢复上传：可弃置并保留上传记录及密文，SQLite/D1 各 4 项覆盖权限、幂等和并发；网页实际操作与物理清理仍待验。 员工本人报销历史现支持身份限定分页；SQLite/D1 全量回归、Android 8 本地服务三页与主管待审回归通过；网页实际交互、真机、旧服务及客户端换绑竞态未验。 2026-11-10 安卓报销详情将收据日期及编号、金额、商户分层展示，里程日期与路线分行，日期复用工资页本地化公历格式且无效值原样回退，不修改提交值。Android 8 API 26 模拟器组件测试覆盖中文闰日、独立商户和金额、无效日期及附件归属，共 2 项；没有连接服务、实际里程界面、所有语言视觉、真实手机或生产。测试应用 APK SHA-256 CD0D19E45BFAC7F753156ECF9A07CC362CDB8E04E103184FB190D59866A64D74；非发布包。 2026-11-10 Android 8 隔离实际服务补验：合成员工用工号登录，读取预置草稿，核对日期、金额及商户，解除并重新关联预置 PDF 后撤销；只读数据库核对附件关联、审计及零额度流水。首次公司搜索失败，服务冷启动较慢，根因未确认；预热后通过，但截图发现 PDF 类型在窄屏被按钮挤压。调整为附件信息独占一行、操作按钮自动换行后，用新合成草稿完整复测通过，且附件说明宽度断言及两个组件测试通过。未验证手机选择器、真实设备、主管审批、所有语言或生产。调试 APK SHA-256 45475B8501896AEFB45B27EECB0375A73B78A0EEE14A973FA99FD7E2E846DFFE。

**证据：** [docs/claims-acceptance-2026-10-29/multi-receipt-browser.md](../../docs/claims-acceptance-2026-10-29/multi-receipt-browser.md)；[docs/claims-acceptance-2026-10-29/android-multi-receipt.md](../../docs/claims-acceptance-2026-10-29/android-multi-receipt.md)；[tests/hr-claims-live.test.ts](../../tests/hr-claims-live.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/claim-own-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-own-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-own-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-own-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-own-android-api26-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-own-android-api26-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md](../../docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/ClaimReceiptSummaryUiTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/ClaimReceiptSummaryUiTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-summary-ui-api26-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-summary-ui-api26-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-summary-android-live-20261110.png](../../docs/requirements-acceptance-2026-10-29/evidence/claim-summary-android-live-20261110.png)；[docs/requirements-acceptance-2026-10-29/evidence/claim-summary-android-live-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-summary-android-live-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-summary-android-first-failed-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-summary-android-first-failed-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-summary-proof-20261110.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-summary-proof-20261110.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-summary-ui-final-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-summary-ui-final-20261110.log.txt)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/claim-upload-recovery/evidence.md`；`work/business-journey-20261029/claim-process-recovery/evidence.md`；`work/business-journey-20261029/claim-web-live/evidence.md`；`work/business-journey-20261029/claim-discard-upload-d1.log`

**补充检查表来源：** W3:T12:R004；表行编号及要求文本一致（忽略空白）；表中来源：S03。

**原始需求关联：** 无直接对应的原始要求。

<a id="clm-004"></a>

## CLM-004 · 存在缺口

**要求：** 收据识别仅填建议值并提示需核对；无法OCR或多张附件时可手动填写，不自动提交或批准。

**角色入口：** /hr → 费用报销：类别配置、员工申请与主管审批（部分能力）；Android 报销待动态验收

**本轮结论与边界：** 手工收据及多附件关联已有实现；历史 Android 模拟器覆盖两条收据各关联附件、提交和独立主管审批，当时网页两条手工收据已验，后续多附件复测见下文。网页草稿编辑器已提供已关联图片的本地识别辅助，候选需人工选择并重新确认，按手工录入保存；单张虚构英文收据的离线识别及网页静态渲染测试通过，Android 草稿编辑器也接入 Google ML Kit 本地识别，API 26 模拟器使用虚构图片及模拟附件读取验证候选和重新确认；另在 API 26、合成数据库和隔离实际服务单次完成系统选图上传、关联、读取识别、重新确认、保存及提交；在复制的合成申请及附件上，API 26 另验证切换申请人、另一员工和主管，拒绝自审、无关员工及跨租户读取，并由独立主管批准；合成员工已在隔离中文浏览器实际读取关联图片并识别，选用编号后必须重新确认才能保存；修正了缺少确认的提示，保存仍为手工草稿，未提交或付款。浏览器上传、多附件、安卓识别中账号切换或离屏、真机及可审计 OCR 服务端绑定仍未验证，OCR 适配器仍关闭，不能视为完整交付。真机及生产端到端流程仍待验。修复无效日期引发运行时异常，收据和里程日期定向校验及 SQLite/D1 报销服务回归通过。 安卓收据及里程编辑会话移到页面层：API 26 合成界面验证显式销毁重建与长列表滚动；滚动未能制造销毁，活动重建、识别中切换账号、真机及本版生产联调仍未验。 当前安卓版本另在 API 26 和隔离本机服务、合成数据库副本上从登录、上传、识别、确认至提交单次跑通；此前两次测试失败，调整等待后在新副本通过，根因未单独证明。 另以已提交合成申请的数据库与附件副本复测当前安卓版本：申请人自审、无关员工及跨租户读取被拒，独立主管实际批准；两阶段使用不同隔离实例，真实数据、付款和真机未验。

多收据附件服务复测：隔离 SQLite 与本地 D1 分别验证两张合成收据上传并关联各自 PDF、员工提交、本人审批被拒、独立管理员批准、员工读回原附件及其他员工和跨租户下载拒绝。直接调用上传与业务服务，未覆盖真实 HTTP、网页或安卓多附件交互、真机和生产存储。 调整合成金额避免与其他测试的重复收据碰撞后，整套报销服务回归 SQLite 和本地 D1 各 27 项通过。

安卓现可直接放弃未关联上传并二次确认，服务端按权限及草稿版本保留审计和加密副本；新入口依据服务端能力声明，旧服务不显示。API 26 模拟器与独立 SQLite 服务验证放弃预置上传后撤销草稿、审计及加密副本保留；文件由服务预先上传，手机选择器、真机及母语翻译仍未验。首次完整联调发现操作后界面丢失已输入撤销原因，修复为页面持有输入后通过组件重建及完整联调复测。SQLite/D1 报销回归各 28 项通过。

关联附件修复：安卓不再把已关联文件标为未关联可移除，并允许取消选择；网页和安卓新增解除关联并保留文件的操作，修改清除旧重复核对，冲突有八语言提示。SQLite/D1 服务定向用例验证关联时拒绝删除、解除后可移除及加密副本保留；安卓 8 模拟器连接合成服务验证取消选择、解除关联、重新关联、撤销草稿并再次下载，审计和文件关联经只读核对。首次仪器运行在 Compose SlotWriter 崩溃，未查明原因；其后尝试因残留合成会话被保护性拒绝，经核对公司并退出合成会话后重试通过。网页仅逻辑/构建测试，真实浏览器、真实设备、母语审校和上传选择器仍待验。

崩溃复查：模拟器 AndroidRuntime 日志显示异常在销毁 MainActivity 时的 Compose SlotWriter，未见足以确定根因的证据。随后同一 API 26 模拟器、同一合成账号及隔离服务分别使用三条新草稿完成取消选择、解除及重新关联、撤销和下载；各自审计、关联及零额度流水核对通过。三次未复现不证明崩溃已修复，其他设备、语言、系统状态和网络环境未覆盖。 网页操作成功后的刷新原会清除已选草稿，导致上传结果无法连续加入和关联；现保留草稿并重新读取服务端。React 组件与模拟 HTTP 测试覆盖上传、加入、关联，旧代码下该测试失败；未验证真实浏览器、文件选择器及实际服务。 新建隔离 SQLite 和合成账号通过实际 HTTP 完成上传、加入、关联、下载核对、员工提交和独立主管审批；数据库核对状态、附件哈希和审计。电脑操作工具被 Windows 拒绝访问，网页实际点击仍未验证。

隔离中文网页补验：虚构员工在真实本地服务中通过浏览器文件选择接口选取一张合成 PNG，点击上传、加入草稿并关联收据；关联前提交不可用，刷新后重新打开草稿仍有附件，再提交。独立主管登录网页查看并批准，只读数据库核对申请人和审批人不同、图片哈希一致、关联及审计存在且已付金额为零。政策和草稿由服务预置，使用合成邮箱账号；系统原生文件选择对话框、多附件、其他语言、真实存储和真实付款未验。

中文网页双收据补验：合成员工对两条预置收据分别选择、上传并关联两张不同 PNG，刷新后均保留；附件修改会清除先前重复核对说明，未重新说明时提交被拒，重新核对后提交。独立主管网页看到两张附件和核对说明并批准；只读数据库核对两条收据分别对应各自文件的哈希、审核人不同及已付金额为零。使用浏览器文件选择接口而非原生对话框；仅单租户、两个合成文件和中文，真实存储、其他语言、物理设备与付款未验。

Android 8 隔离联调复现刷新后草稿详情丢失：原刷新动作清除当前选择；现保留选择、立即清除旧详情并重新从服务端读取。新的模拟器和合成公司复测：员工用工号创建两条收据、刷新后继续、通过系统文件选择器分别关联两张图片并提交，独立主管在 Android 查看并批准；数据库核对附件哈希和归属、审批人与申请人不同、已付为零。最初域名配置失败一次，另三次在主管页面异步加载期间测试过早查找控件，调整等待后完整复测通过。仅 API 26、英文、单合成公司及虚构文件，跨租户只测不存在公司，真机、其他语言和真实存储付款未验。 2026-11-04 扩展多附件服务样例：两条合成收据各上传并关联两份不同 PDF，提交后由独立管理员批准，逐份核对原文及关联，其他员工和其他租户逐份下载被拒。测试调用上传和业务服务，不代表真实浏览器多附件选择、HTTP 全链、Android、真实存储或付款已验。 2026-11-04 隔离中文网页补验：虚构员工以浏览器文件选择接口上传四张不同合成图片并分别关联两条收据，每条两张；刷新后编辑器各显示 2 个文件，员工提交，独立主管网页看到四份附件并批准。只读核对合成数据库确认每条收据对应的文件哈希正确、审批人与申请人不同且已付金额为零。规则和初始草稿预置，使用合成邮箱账号及临时 SQLite schema push；原生系统选图、其他语言、真实存储、真实付款和生产迁移未验。 2026-11-04 网页详情显示收据编号及每个附件所属收据，未关联文件明确标记；合成中文网页读取上次批准的两条收据、四份附件，按编号显示 1、2、2、1，与此前文件哈希及数据库关联一致。模拟 HTTP 组件测试覆盖加入时未关联和关联后标签；其他语言真实浏览器、原生系统选图及真实生产数据未验。 2026-11-04 安卓详情显示每条收据编号和每份附件对应的收据编号，未关联文件另行标记；合成数据单元测试 5 项、Android 8 模拟器 Compose 显示测试 1 项及独立调试包构建通过。首次 Java 因长临时路径回环失败，换短路径后又因 JRE 缺少编译器及测试导入错误失败，修正后通过。测试未连接真实服务，不代表真机或所有语言视觉验收。 2026-11-04 安卓实网补验：Android 8 模拟器使用独立测试应用，经工号分别登录合成员工和独立主管，在同一隔离 SQLite 服务读取预置待审批申请；两条收据各两份附件的编号均出现在实际详情页。只读数据库核对四份合成图片的哈希及归属，已付金额为零。前两次测试因列表异步加载及滚动定位超时，调整等待后通过；数据由服务端预置，单租户、设备默认语言，未覆盖真实手机、生产存储、付款或所有语言。 2026-11-04 安卓审批补验：API 26 模拟器在同一隔离服务中先由员工读取两条收据各两份附件，再由独立主管在安卓批准，员工重新登录后读到已批准状态及附件编号；只读数据库核对四份合成图片哈希、不同申请人与审批人及已付为零。收据和文件预置，单租户、设备默认语言；真机、生产存储和付款未验。 2026-11-09 网页本地收据识别按公司、报销单、附件状态和编辑可用状态隔离：上下文变化会丢弃候选并取消未完成读取。React 组件模拟请求测试覆盖切换公司、报销单、图片及禁用编辑；未覆盖真实浏览器中识别完成后的切换、手机或生产环境。 2026-11-10 Android 8 模拟器的 OCR 组件受控测试：合成旧身份的附件读取被延迟且暂时不可取消，组件卸载并切换到合成新身份后才释放；新组件未显示旧结果，随后以合成收据完成本地 OCR。身份切换由测试重建组件模拟，未登录或访问服务，未验证真实账号切换、迟到的实际网络响应、真机或生产。

**证据：** [tests/hr-receipt-ocr-assistant.test.tsx](../../tests/hr-receipt-ocr-assistant.test.tsx)；[docs/requirements-acceptance-2026-10-29/claim-attachment-http-20261103.md](../../docs/requirements-acceptance-2026-10-29/claim-attachment-http-20261103.md)；[tests/browser/hr-claim-attachment-http.driver.mjs](../../tests/browser/hr-claim-attachment-http.driver.mjs)；[tests/hr-claim-attachment-web-interaction.test.tsx](../../tests/hr-claim-attachment-web-interaction.test.tsx)；[src/modules/hr/ipa-parser.ts:1](../../src/modules/hr/ipa-parser.ts#L1)；[src/server/hr/pdf.ts](../../src/server/hr/pdf.ts)；[docs/requirements-acceptance-2026-10-29/receipt-ocr-foundation.md](../../docs/requirements-acceptance-2026-10-29/receipt-ocr-foundation.md)；[docs/requirements-acceptance-2026-10-29/claim-date-validation.md](../../docs/requirements-acceptance-2026-10-29/claim-date-validation.md)；[docs/claims-acceptance-2026-10-29/android-multi-receipt.md](../../docs/claims-acceptance-2026-10-29/android-multi-receipt.md)；[docs/claims-acceptance-2026-10-29/multi-receipt-browser.md](../../docs/claims-acceptance-2026-10-29/multi-receipt-browser.md)；[docs/requirements-acceptance-2026-10-29/evidence/claim-editor-lifecycle-api26.xml](../../docs/requirements-acceptance-2026-10-29/evidence/claim-editor-lifecycle-api26.xml)；[docs/requirements-acceptance-2026-10-29/evidence/claim-ocr-current-live.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-ocr-current-live.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-ocr-current-live-db.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-ocr-current-live-db.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-ocr-approval-current.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-ocr-approval-current.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-ocr-approval-current-db.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-ocr-approval-current-db.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-multi-full-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-multi-full-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-multi-full-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-multi-full-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-discard-upload-android-live-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-discard-upload-android-live-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-discard-upload-proof-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-discard-upload-proof-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-draft-recomposition-android-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-draft-recomposition-android-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-discard-upload-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-discard-upload-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-discard-upload-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-discard-upload-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-android-unit-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-android-unit-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-android-first-crash-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-android-first-crash-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-android-live-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-android-live-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-android-proof-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-android-proof-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-crash-repeat-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-unlink-crash-repeat-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-web-upload-ui-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-web-upload-ui-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-web-multireceipt-ui-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-web-multireceipt-ui-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-mobile-refresh-api26-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-mobile-refresh-api26-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-mobile-refresh-api26-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-mobile-refresh-api26-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-four-attachments-web-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-four-attachments-web-20261104.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-four-attachments-approved-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/claim-four-attachments-approved-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/claim-receipt-associations-web-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/claim-receipt-associations-web-20261104.png)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/ClaimAttachmentAssociationUiTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/ClaimAttachmentAssociationUiTest.kt)；[mobile/android/app/src/test/java/com/workpasshub/android/ClaimDraftEditTest.kt](../../mobile/android/app/src/test/java/com/workpasshub/android/ClaimDraftEditTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-attachment-association-android-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-attachment-association-android-20261104.json)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/ClaimAttachmentAssociationLiveQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/ClaimAttachmentAssociationLiveQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-attachment-association-android-live-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-attachment-association-android-live-20261104.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-four-attachments-android-approved-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-four-attachments-android-approved-20261104.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-ocr-dispose-android-api26-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-ocr-dispose-android-api26-20261110.log.txt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/ClaimReceiptOcrUiTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/ClaimReceiptOcrUiTest.kt)

**补充检查表来源：** W3:T12:R005；表行编号及要求文本一致（忽略空白）；表中来源：S03。

**原始需求关联：** 无直接对应的原始要求。

<a id="clm-005"></a>

## CLM-005 · 部分验证

**要求：** 重复单据号、日期金额组合及相同附件提示核查；跨公司不泄露他人报销内容。

**角色入口：** /hr → 费用报销：类别配置、员工申请与主管审批（部分能力）；Android 报销待动态验收

**本轮结论与边界：** 隔离 SQLite 和 D1 覆盖同租户疑似重复、缺核对说明拒绝提交、其他用户及租户无权读取该草稿；结果只提供本单命中索引。Web 实际显示同号提示并保存核对说明，完整重复组合、并发及网页附件上传审批仍待验收。 若修改收据号码、日期、币种、金额或附件，旧重复核对说明不再沿用；隔离 SQLite/D1 各 9 项服务回归。合成员工在当前开发源码网页验证修改金额、旧说明清除、无新说明拒绝及重新说明后提交；同公司其他员工读取 403、跨租户 404。附件由本地 API 关联，网页文件选择器未验。Android API 26 隔离测试在 18:23 冻结生产构建副本覆盖一张收据修改、旧说明失效、系统选择器上传 PDF、重新核对和提交；多文件、上传失败及真机未验。 已修复历史已移除或未被收据引用的附件造成的重复误报；已提交记录损坏时保守提示，隔离 SQLite/D1 测试覆盖预检及提交时数据变化。 API 26 隔离实际 UI 验证历史已移除/未关联文件不提示并提交、真实关联重复须说明后提交，数据库回读三单 submitted；本次上传由服务预置，不覆盖真实文件选择及真机。

**证据：** [tests/hr-claims-live.test.ts](../../tests/hr-claims-live.test.ts)；[docs/claims-acceptance-2026-10-29/README.md](../../docs/claims-acceptance-2026-10-29/README.md)；[src/blocks/hr/claims-workspace.tsx](../../src/blocks/hr/claims-workspace.tsx)；[docs/requirements-acceptance-2026-10-29/claim-duplicate-review-change.md](../../docs/requirements-acceptance-2026-10-29/claim-duplicate-review-change.md)；[docs/requirements-acceptance-2026-10-29/claim-duplicate-web-journey.md](../../docs/requirements-acceptance-2026-10-29/claim-duplicate-web-journey.md)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/claim-android-recheck/evidence.md`；`work/business-journey-20261029/claims-recheck-live/permission-result.json`；`work/business-journey-20261029/claim-duplicate-review-final-sqlite.log`；`work/business-journey-20261029/claim-duplicate-review-final-d1.log`；`work/business-journey-20261029/claim-removed-duplicate-evidence.md`；`work/business-journey-20261029/claim-duplicate-android/evidence.md`

**补充检查表来源：** W3:T12:R006；表行编号及要求文本一致（忽略空白）；表中来源：S03。

**原始需求关联：** 无直接对应的原始要求。

<a id="clm-006"></a>

## CLM-006 · 部分验证

**要求：** 员工查看资格、近期和历史，审批人看到授权待办及数量；代申请与本人申请区分操作者。

**角色入口：** /hr → 费用报销：类别配置、员工申请与主管审批（部分能力）；Android 报销待动态验收

**本轮结论与边界：** 已具备报销服务端申请与审批；员工网页新建时可按类别及费用日期查看资格、每次上限和月年已占用、已批准与剩余额度。隔离网页曾验证月份切换，后续修复了畸形响应及身份缓存；SQLite/D1 各 13 项、独立组件和服务检查通过，隔离生产构建网页另验证每次及月额度 0、年额度 50，并拒绝超过上限的 SGD 1 草稿；产物包含该组件但未证明与整个当前工作树一致。安卓已接入资格面板；API 26 隔离真实服务验证零额度、月年占用/已批/可用、月份切换、503 失败关闭、重试、切公司及恢复后创建草稿。切公司与退出通过 ViewModel，真实乱序、多语言视觉、代申请和真机仍未验。 后续 API 26 实测政策更新后旧额度隐藏、重试刷新配置并显示新上限；类别不再支持时禁止保存。新安卓需服务端先支持资格接口。 已修复额度预览读取期间政策或额度变化可返回旧数据：最终检查发现变化返回 409，SQLite/D1 各 26 项服务测试通过；最终检查后仍可能变化，提交须重新校验，客户端并发错误界面未动态验收。 API 26 英文安卓连接隔离实际服务并由代理注入 409，已验证确认后的完整表单隐藏旧额度并禁用保存，恢复后重试读取新月份；注入不等于客户端真实并发，网页和真机仍未验。

**证据：** [src/modules/hr/claims/service.ts](../../src/modules/hr/claims/service.ts)；[docs/claims-acceptance-2026-10-29/README.md](../../docs/claims-acceptance-2026-10-29/README.md)；[docs/requirements-acceptance-2026-10-29/claim-eligibility-web.md](../../docs/requirements-acceptance-2026-10-29/claim-eligibility-web.md)；[docs/requirements-acceptance-2026-10-29/claim-eligibility-race.md](../../docs/requirements-acceptance-2026-10-29/claim-eligibility-race.md)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/claim-eligibility-independent.md`；`work/business-journey-20261029/claims-recheck-live/eligibility-zero-http.json`；`work/business-journey-20261029/claim-eligibility-safe-final-sqlite.log`；`work/business-journey-20261029/claim-eligibility-safe-final-d1.log`；`work/business-journey-20261029/claim-eligibility-android/evidence.md`

**补充检查表来源：** W3:T12:R007；表行编号及要求文本一致（忽略空白）；表中来源：S02 S03。

**原始需求关联：** 无直接对应的原始要求。

<a id="clm-007"></a>

## CLM-007 · 部分验证

**要求：** 批准驳回撤销时更新预占及实用额度，并发多单超限要拦截；批准后编辑通过版本或调整单处理。

**角色入口：** /hr → 费用报销：类别配置、员工申请与主管审批（部分能力）；Android 报销待动态验收

**本轮结论与边界：** 隔离网页验证缺收据拒绝和主管批准；服务测试覆盖独立审批。额度预占释放、并发超限、批准后调整及全部状态组合尚待验证。 网页修改收据、重新核对并提交的合成申请，在数据库副本上由安卓 API 26 独立主管审批通过；员工审核列表返回 403。安卓修改、上传、驳回、跨租户和真机未在此动线验证。 另有同一原测试库的真实 HTTP 独立主管审批及幂等重试、员工与财务状态回读，申请人及另一员工审批均 403；另一张 SGD 17.63 合成待办已由独立主管通过网页填写意见并点击批准，服务回读员工与财务状态均 approved；财务网页和付款未验。 修复缺失额度账户仍可批准：审批、驳回、撤回与批准后作废在原子事务中核对快照、账户及台账，不一致返回 409 且不改原状态；SQLite/D1 定向各 7 项、服务全套各 23 项通过。历史缺失凭证将被阻止并需人工核查；实际错误界面、历史库和生产性能仍待验。 API 26 隔离联调已验证员工越权返回 403，主管遇额度缺损有可读提示且申请保持 submitted；其后恢复隔离额度记录并批准。 修复 320dp 筛选行换行后用第二合成库重复三阶段通过；最右按钮需横向滚动。 已将报销主管范围和员工资格按租户时区判断，并在事务中复核时区与本地日边界；SQLite/D1 时区及夏令时定向测试通过，跨时区付款完整端到端仍待验。 普通待审列表现先按权限和主管派工筛选再分页，隔离 SQLite/D1 验证旧列表遗漏、逐人守卫、查询中撤销派工及进程内 HTTP；旧服务和客户端仍有原列表限制，实际网页、安卓和生产规模未验。 安卓 API 26 在隔离本地服务上以主管角色点击三页并返回首页，旧服务回退仅单元测试，真机、其他语言、网络故障和全部角色未验。

**证据：** [tests/hr-claims-live.test.ts](../../tests/hr-claims-live.test.ts)；[docs/claims-acceptance-2026-10-29/README.md](../../docs/claims-acceptance-2026-10-29/README.md)；[docs/requirements-acceptance-2026-10-29/claim-approval-journey.md](../../docs/requirements-acceptance-2026-10-29/claim-approval-journey.md)；[docs/requirements-acceptance-2026-10-29/portable-evidence/claim-tenant-clock-sqlite.log.txt](../../docs/requirements-acceptance-2026-10-29/portable-evidence/claim-tenant-clock-sqlite.log.txt)；[docs/requirements-acceptance-2026-10-29/portable-evidence/claim-tenant-clock-d1.log.txt](../../docs/requirements-acceptance-2026-10-29/portable-evidence/claim-tenant-clock-d1.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-pending-page-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-pending-page-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-pending-page-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-pending-page-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-pending-page-ui-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-pending-page-ui-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md](../../docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md)；[docs/requirements-acceptance-2026-10-29/evidence/claim-page-android-api26-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-page-android-api26-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-page-android-unit-20261102.xml](../../docs/requirements-acceptance-2026-10-29/evidence/claim-page-android-unit-20261102.xml)；[docs/requirements-acceptance-2026-10-29/evidence/claim-page-android-build-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-page-android-build-20261102.json)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveClaimPendingPageQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveClaimPendingPageQaTest.kt)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/claim-cross-client-qa/evidence.md`；`work/business-journey-20261029/claims-recheck-live/approval-result.json`；`work/business-journey-20261029/claims-recheck-live/ui-approval-result.json`；`work/business-journey-20261029/claim-quota-integrity-evidence.md`；`work/business-journey-20261029/claim-quota-android-recheck/evidence.md`

**补充检查表来源：** W3:T12:R008；表行编号及要求文本一致（忽略空白）；表中来源：S03。

**原始需求关联：** 无直接对应的原始要求。

<a id="clm-008"></a>

## CLM-008 · 部分验证

**要求：** 报销选择随工资支付或单独付款，一笔不可两边重复发；工资与报销之间保留金额来源分配。

**角色入口：** /hr → 费用报销：类别配置、员工申请与主管审批（部分能力）；Android 报销待动态验收

**本轮结论与边界：** 隔离网页已验证两笔报销随月工资选择、独立审批、虚构银行提交、人工登记全额付款和退回，工资及报销状态与隔离数据库一致。SQLite 和本地 D1 定向测试覆盖来源预留与银行回盘；真实银行未连接，网页越权、开关关闭、重复请求及八语言未全面验收。开关为进程级，跨工资历史手工报销不能自动去重。 财务已批准及付款历史网页现支持权限限定分页，SQLite/D1 隔离回归覆盖 43 条与权限撤销；旧服务及客户端、真实浏览器和生产数据仍待验。 安卓新增财务历史只读分页，Android 8 模拟器使用合成账号联调；付款操作、真实银行和生产数据仍未验收。 创建人自助权限失效后，财务可按独立读取权限查看详情与附件，SQLite/D1 服务回归通过；客户端实际权限切换未验。 旧财务列表服务权限与分页接口对齐，隔离 SQLite/D1 覆盖缺权及撤销成员；真实旧客户端未验。 2026-11-04 双租户隔离 SQLite 和本地 D1 定向测试确认该开关为进程级：开启时两家公司可预览自己的来源，跨公司来源被拒；租户独立配置及竞态保护尚未实现。 已添加公司设置存储、审计与版本事务守卫基础，隔离 SQLite/D1 测试租户、角色及回滚；没有公开配置入口，工资与付款仍未接入，不能据此称为租户独立开关。 2026-11-04 后续：工资来源、新付款及新银行文件现按平台与公司设置双重控制，含写入版本守卫；隔离 SQLite/D1 定向覆盖两公司、关闭后拒绝新草稿与新文件、已提交批次登记及冲回。此前仅进程开关的描述已过时。尚无配置网页或真实浏览器及银行验收，历史公司默认关闭，迁移未在生产执行。 隔离会话 HTTP 测试覆盖匿名、员工、财务、跨公司和跨站拒绝以及管理员重复保存；不代表真实浏览器操作或会话撤销竞态已验收。 2026-11-04 隔离 SQLite 测试公司管理员在真实浏览器英文页启用、刷新确认并在中文页关闭，数据库审计记录两次变更及原因；网页组件覆盖保存结果未知重试与版本冲突刷新。此前没有网页入口的说明已过时；其他语言仅检查文案存在，真实银行及生产迁移未验收。 2026-11-04 新增隔离浏览器跨角色链路：管理员开启后财务将两笔报销加入草稿；关闭后独立审核员见到禁用说明且无批准按钮；恢复后独立审核员批准，数据库显示工资未付款、报销已预留。SQLite/D1 服务测试确认关闭拒绝审批。仅中文浏览器复测，不代表真实银行或全部语言已验。 设置页现将未知结果请求保存在同一标签页会话存储，组件测试覆盖刷新恢复同键、缺失回执、存储不可用及租户隔离；真实浏览器断网、关标签页或清存储后的恢复未验收。 隔离中文浏览器现经本地代理验证：服务端保存后丢失响应，刷新同标签页并用同键重试，数据库仍只有一条设置、回执和审计。此前该场景未做真实浏览器验证的记录已更新；物理断网、关标签和多标签并发未验。

**证据：** [docs/claims-acceptance-2026-10-29/multi-receipt-browser.md](../../docs/claims-acceptance-2026-10-29/multi-receipt-browser.md)；[tests/hr-claims-live.test.ts](../../tests/hr-claims-live.test.ts)；[migrations/d1/0030_claim_expense_payment.sql](../../migrations/d1/0030_claim_expense_payment.sql)；[docs/claims-acceptance-2026-10-29/payroll-bank/README.md](../../docs/claims-acceptance-2026-10-29/payroll-bank/README.md)；[docs/claims-acceptance-2026-10-29/payroll-bank/selector-browser-plan.md](../../docs/claims-acceptance-2026-10-29/payroll-bank/selector-browser-plan.md)；[docs/claims-acceptance-2026-10-29/payroll-bank/selector-browser-result.md](../../docs/claims-acceptance-2026-10-29/payroll-bank/selector-browser-result.md)；[docs/requirements-acceptance-2026-10-29/evidence/claim-finance-full-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-finance-full-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-finance-full-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-finance-full-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-finance-web-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-finance-web-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md](../../docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md)；[docs/requirements-acceptance-2026-10-29/evidence/claim-finance-android-api26-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-finance-android-api26-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-finance-android-unit-20261102.xml](../../docs/requirements-acceptance-2026-10-29/evidence/claim-finance-android-unit-20261102.xml)；[docs/requirements-acceptance-2026-10-29/evidence/claim-owner-read-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-owner-read-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-owner-read-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-owner-read-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-legacy-finance-rights-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-legacy-finance-rights-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-legacy-finance-rights-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-legacy-finance-rights-d1-20261102.log.txt)；[tests/hr-payroll-settlement.test.ts](../../tests/hr-payroll-settlement.test.ts)；[docs/claims-acceptance-2026-10-29/payroll-bank/tenant-control-design.md](../../docs/claims-acceptance-2026-10-29/payroll-bank/tenant-control-design.md)；[docs/requirements-acceptance-2026-10-29/evidence/claim-tenant-capability-sqlite-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-tenant-capability-sqlite-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-tenant-capability-d1-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-tenant-capability-d1-20261104.log.txt)；[src/modules/hr/payroll-settlement/claim-tenant-setting.ts](../../src/modules/hr/payroll-settlement/claim-tenant-setting.ts)；[migrations/d1/0072_payroll_claim_setting.sql](../../migrations/d1/0072_payroll_claim_setting.sql)；[tests/hr-roster-release-storage-candidate.test.ts](../../tests/hr-roster-release-storage-candidate.test.ts)；[src/modules/hr/payroll-settlement/sources.ts](../../src/modules/hr/payroll-settlement/sources.ts)；[src/modules/hr/payroll-settlement/claim-payroll-cash.ts](../../src/modules/hr/payroll-settlement/claim-payroll-cash.ts)；[src/modules/hr/bank-export/service.ts](../../src/modules/hr/bank-export/service.ts)；[src/routes/api/hr/payroll-settlement.ts](../../src/routes/api/hr/payroll-settlement.ts)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-tenant-wiring-sqlite-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tenant-wiring-sqlite-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-tenant-wiring-d1-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tenant-wiring-d1-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-tenant-claims-sqlite-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tenant-claims-sqlite-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-tenant-claims-d1-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tenant-claims-d1-20261104.log.txt)；[src/blocks/hr/tenant-templates/payroll-claim-setting.tsx](../../src/blocks/hr/tenant-templates/payroll-claim-setting.tsx)；[tests/hr-payroll-claim-setting-ui.test.tsx](../../tests/hr-payroll-claim-setting-ui.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-setting-ui-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-setting-ui-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-setting-browser-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-setting-browser-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-setting-browser-audit-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-setting-browser-audit-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/payroll-claim-tenant-journey-20261104.md](../../docs/requirements-acceptance-2026-10-29/payroll-claim-tenant-journey-20261104.md)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-tenant-journey-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-tenant-journey-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-disabled-explanation-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-disabled-explanation-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-restored-approved-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-restored-approved-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-disabled-message-sqlite-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-disabled-message-sqlite-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-disabled-message-d1-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-disabled-message-d1-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-disabled-message-web-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-disabled-message-web-20261104.log.txt)；[tests/hr-payroll-settlement-web.test.ts](../../tests/hr-payroll-settlement-web.test.ts)；[src/blocks/hr/tenant-templates/payroll-claim-recovery.ts](../../src/blocks/hr/tenant-templates/payroll-claim-recovery.ts)；[docs/requirements-acceptance-2026-10-29/payroll-claim-setting-recovery-20261104.md](../../docs/requirements-acceptance-2026-10-29/payroll-claim-setting-recovery-20261104.md)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-setting-recovery-ui-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-claim-setting-recovery-ui-20261104.log.txt)；[tests/manual/hr-payroll-claim-recovery-fixture.ts](../../tests/manual/hr-payroll-claim-recovery-fixture.ts)；[tests/manual/hr-payroll-claim-recovery-proxy.mjs](../../tests/manual/hr-payroll-claim-recovery-proxy.mjs)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-setting-loss-proxy-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-setting-loss-proxy-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-setting-loss-database-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-setting-loss-database-20261104.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-setting-loss-recovery-before-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-setting-loss-recovery-before-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-setting-loss-recovery-after-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-setting-loss-recovery-after-20261104.png)

**补充检查表来源：** W3:T12:R009；表行编号及要求文本一致（忽略空白）；表中来源：S16 S18。

**原始需求关联：** 无直接对应的原始要求。

<a id="clm-009"></a>

## CLM-009 · 存在缺口

**要求：** 里程报销保留单位、里程、单价与计算依据；外币收据保留原币和确认汇率，支付仍遵循公司SGD口径。

**角色入口：** /hr → 费用报销：类别配置、员工申请与主管审批（部分能力）；Android 报销待动态验收

**本轮结论与边界：** 已接入 HR 里程费率配置及 Web/Android 申请、编辑和详情；服务端按整数米计算金额，隔离 SQLite/D1 验证舍入、政策版本、提交冻结与工资来源，API 26 实际创建 12.5 公里草稿。API 26 员工实际提交、独立主管审批，独立财务读取同金额版本工资来源，权限越界被拒；完整工资、支付与网页实际操作仍待验；工资政策目前限定 SGD，外币收据的服务端已保存原币及确认比例；网页详情新增依据、最小单位比例和逐笔折算，合成 SQLite/D1 服务动线及组件测试通过。Android 详情新增依据、比例及折算，API 26 中文合成组件 1 项及 Kotlin 2 项通过。Web 新建及编辑支持手工录入原币、等值金额和汇率依据并分别确认；网页转换函数至服务审批的合成 SQLite/D1 动线通过。Android 新建和编辑增加外币及人工汇率输入；Kotlin 定向 7 项和 API 26 合成组件 1 项通过。API 26 在隔离实际服务中验证员工提交 JPY 1,500、主管独立批准、跨租户拒绝及财务工资来源 SGD 13.50；同一合成报销在显式测试开关下经真实工资服务独立审批、发布、员工读取及模拟现金入账，重复选入被拒；SQLite/D1 定向回归通过。API 26 合成员工从工资列表打开已发布工资，在安卓页面看到一次 SGD 13.50 报销并验证跨租户拒绝；默认生产启用、网页交互、真机、真实汇率核验及真实付款仍是缺口。

2026-11-05 外币审核展示改成按币种小数位的等值金额，避免把最小单位误读为整元；原有整数比例和计算不变。网页测试覆盖日元和三位小数币种；Android 8 中文合成组件使用应用金额格式化函数通过。隔离 SQLite/D1 各一项合成申请至工资发布及现金登记服务动线通过，没有真实资金转移。其他语言视觉、母语质量、真实设备、生产及汇率真实性仍未验。 同日隔离中文浏览器以合成员工查看已有外币记录，页面显示 JP¥100 等值 SGD 0.90、折算 SGD 13.50；测试副本同步开发结构，没有执行付款，审核人网页、正常工号登录与生产仍待验。 同日补验独立合成主管网页审批：服务创建并提交 JPY 1,500 申请，主管网页展示 JP¥100 等值 SGD 0.90、SGD 13.50 后批准；SQLite 核对审核人与申请人不同、未付款。仅单公司合成数据，员工网页上传、工号登录、真实汇率与生产仍待验。 2026-11-10 隔离中文网页以合成员工录入日元收据、确认人工汇率、上传并关联合成图片后提交；独立合成主管看到汇率与文件并批准。SQLite 只读核对 SGD 13.50、审核人不同、未付款及一个关联附件。首次未确认时提示过于笼统，修复后网页复测显示具体提示，勾选后提示消失；八语言文案仅程序检查，未做母语审校。邮箱备用登录、单公司及合成数据，未验真实汇率、工号登录、下载、网络异常、真实支付及生产。

**证据：** [src/modules/hr/payroll-settlement/policy-validation.ts:17](../../src/modules/hr/payroll-settlement/policy-validation.ts#L17)；[src/modules/hr/payroll-settlement/validation.ts:50](../../src/modules/hr/payroll-settlement/validation.ts#L50)；[docs/requirements-acceptance-2026-10-29/claim-fx-review.md](../../docs/requirements-acceptance-2026-10-29/claim-fx-review.md)；[src/blocks/hr/claims/fx-details.tsx](../../src/blocks/hr/claims/fx-details.tsx)；[tests/hr-claim-fx-details.test.tsx](../../tests/hr-claim-fx-details.test.tsx)；[mobile/android/app/src/main/java/com/workpasshub/android/ui/ClaimFxDetails.kt](../../mobile/android/app/src/main/java/com/workpasshub/android/ui/ClaimFxDetails.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/ClaimFxReviewUiTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/ClaimFxReviewUiTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-fx-current-sqlite-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-fx-current-sqlite-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-fx-current-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-fx-current-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-fx-equivalent-android-20261105.xml](../../docs/requirements-acceptance-2026-10-29/evidence/claim-fx-equivalent-android-20261105.xml)；[docs/requirements-acceptance-2026-10-29/evidence/claim-fx-equivalent-android-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-fx-equivalent-android-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-fx-equivalent-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-fx-equivalent-browser-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-fx-reviewer-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-fx-reviewer-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/claim-fx-employee-web-20261110.json](../../docs/requirements-acceptance-2026-10-29/evidence/claim-fx-employee-web-20261110.json)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/claim-mileage-android/evidence.md`；`work/business-journey-20261029/claim-mileage-flow-android/evidence.md`

**补充检查表来源：** W3:T12:R010；表行编号及要求文本一致（忽略空白）；表中来源：S02 S03。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-001"></a>

## PAY-001 · 部分验证

**要求：** 每笔预支有人员、金额、日期、用途、状态、经办和凭证；余额能展开查看每笔抵扣及退款。

**角色入口：** /hr → 财务 → 工资/预支/付款

**本轮结论与边界：** 预支服务和付款/退款历史有隔离测试；每类客户凭证与网页余额展开需验。 预支归还日期不得早于发放日，缺发放日期的旧记录需先核对；隔离 SQLite/D1 还覆盖同日、幂等及退款与冲正并发。 现有全额模式在归还或工资抵扣时按原子守卫核对实际过账付款的金额、人员、币种和日期；不一致的历史数据需人工核对，网页尚未提前显示缺凭据状态。分次发放仍未开放，未来需逐笔资金账本。 全额模式进一步校验归还、工资分配和历史发放冲正配对；损坏记录待核对并阻止相关写入。隔离 SQLite/D1 各 43 项组合回归通过，独立复验覆盖孤儿冲正及归还冲正后重发；同日多笔历史发放不支持通过旧接口单笔冲正，真实历史迁移仍需核对。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap)；[tests/hr-operations.test.ts:189](../../tests/hr-operations.test.ts#L189)；[docs/requirements-acceptance-2026-10-29/advance-cash-guard-independent-audit.md](../../docs/requirements-acceptance-2026-10-29/advance-cash-guard-independent-audit.md)；[docs/requirements-acceptance-2026-10-29/advance-partial-integration-gap.md](../../docs/requirements-acceptance-2026-10-29/advance-partial-integration-gap.md)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/advance-dates-sqlite-final.log`；`work/business-journey-20261029/advance-dates-d1-final.log`；`work/business-journey-20261029/advance-operations-full-final.log`；`work/business-journey-20261029/advance-cash-date-operations-sqlite.log`；`work/business-journey-20261029/advance-cash-date-operations-d1.log`；`work/business-journey-20261029/pay004-reissue-final-sqlite-20261101.log`；`work/business-journey-20261029/pay004-reissue-final-d1-20261101.log`；`work/business-journey-20261029/advance-independent-initial.md`

**补充检查表来源：** W3:T13:R002；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** ORI-051。

<a id="pay-002"></a>

## PAY-002 · 部分验证

**要求：** 一笔预支可分配到多张工资，多笔预支也可抵扣同一工资；从任一端均可反查关联和金额。

**角色入口：** /hr → 财务 → 工资/预支/付款

**本轮结论与边界：** 隔离测试覆盖多笔预支、多个工资及部分付款反查关联；两端网页逐笔反查尚未复验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap)；[tests/hr-operations.test.ts:189](../../tests/hr-operations.test.ts#L189)

**补充检查表来源：** W3:T13:R003；表行编号及要求文本一致（忽略空白）；表中来源：用户 S04。

**原始需求关联：** ORI-051。

<a id="pay-003"></a>

## PAY-003 · 部分验证

**要求：** 草稿预占与正式抵扣分开，批准时原子转入；并发批准、撤销及重复请求不能超出可用本金。

**角色入口：** /hr → 财务 → 工资/预支/付款

**本轮结论与边界：** 隔离测试覆盖分配并发、重试及冲正余额；不同数据库及所有撤销交叉组合待验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap)；[tests/hr-operations.test.ts:303](../../tests/hr-operations.test.ts#L303)；[tests/hr-payroll-settlement.test.ts:501](../../tests/hr-payroll-settlement.test.ts#L501)

**补充检查表来源：** W3:T13:R004；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** ORI-051。

<a id="pay-004"></a>

## PAY-004 · 存在缺口

**要求：** 预支申请、批准额度与实际付款分开；若需分次发放，只有有效实付额进入可抵扣本金。

**角色入口：** /hr → 财务 → 工资/预支/付款

**本轮结论与边界：** 新增独立预支审核：草稿由有权且非制单人、编辑人及受益人的审核人批准，冻结审核依据后方能全额发放；冲正新记录回已审核，历史无审核凭据回草稿再审核。SQLite/D1 隔离运营回归覆盖角色、租户、并发、权限及历史路径；历史审计缺失时无法证明排除所有历史编辑人。尚不支持分次发放，真实历史库迁移、网页和 Android 动线仍待验。 0044 完整迁移链在两种隔离数据库验证了少量合成旧预支保留；审核独立性由服务守卫执行，数据库不可变触发器需实际执行迁移。 发放日期不得早于预支业务日期，同日可发放；SQLite/D1 运营回归验证日期拒绝、无付款和修正后幂等重试，但未专门注入预读后日期变化的竞态。 财务预支详情新增审核事实读取和展示，隔离 SQLite/D1 验证 finance.read、成员停用和跨租户；实际登录态 HTTP 和浏览器交互未验。 网页暂不预先隐藏本人不可审核的按钮，服务端会拒绝；异常损坏的审批事实尚无自助修复流程。 上轮冻结构建的隔离 HTTP 联调验证独立财务审核与审核详情权限；尚未验证浏览器和本轮后续修改。 现有全额模式在归还或工资抵扣时按原子守卫核对实际过账付款的金额、人员、币种和日期；不一致的历史数据需人工核对，网页尚未提前显示缺凭据状态。分次发放仍未开放，未来需逐笔资金账本。 新版财务视图对缺失/不一致的现金凭据显示需核对并禁用相关操作；verified_v1 能力门控确保旧客户端异常时收到 409，而不是无法处理的空值。 冻结构建的隔离 HTTP 测试覆盖正常旧版数字、异常旧版 409、新版不可选及角色租户边界；非浏览器或 Android 验收。 API 26 合成真实服务动线覆盖管理员制单、独立财务审核、全额发放、工资发布及员工查看抵扣；没有测试安卓审批界面或分次发放。 分次发放、归还和逐笔冲正仅在隔离内部事务测试中运行，未接 API、工资分配或客户端；旧视图遇该内部状态失败关闭，不代表分次功能已交付。 未来日期的预支付款在新加坡业务日期到来前不能预留；旧式及现代工资批准事务复核付款和预留快照，SQLite/D1 独立故障注入验证。 分次实际发放、归还、旧式工资预留及普通现代 source 工资草稿预留只在隔离内部服务验证；SQLite/D1 各 16 项，内部普通月工资预览及刷新可携带分次付款快照并复核事实，SQLite/D1 组合各 18 项；审查发现查询间付款被改可能使预览失真，常规两库测试验证修复后拒绝，修复后的独立复验被自动安全审核中止，尚未获得结果。普通月工资的分次预支审批现仅在 NODE_ENV=test 的内部合成服务试验；SQLite/D1 验证独立审批、现金并发变更回滚和公开审批回执拒绝。公开发布、作废重开、更正、登记付款及新建银行批次现对内部试验状态失败关闭；SQLite/D1 合成测试验证抵扣保持及关键写入竞态拒绝。公开分次入口、客户端、工资窗口、员工投影、实际银行及迁移仍未接入，不能开放给客户。 网页预支审核入口现依据服务端独立性提示显示，制单人、编辑人和受益人不能看到按钮；SQLite/D1 运营回归及合成中文网页独立审核通过。提示非授权，提交仍重验；分次预支、真实历史和安卓审核仍未完成。 分次预支五个内部试验写入口增加仅测试环境门禁，生产和开发模式拒绝；隔离 SQLite/D1 验证无付款、预留或预支变动，正式部分发放仍被拒绝。环境标记不能证明数据库隔离；分次功能、生产历史与跨端业务闭环仍未完成。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap)；[tests/hr-operations.test.ts:979](../../tests/hr-operations.test.ts#L979)；[migrations/d1/0044_advance_approval.sql](../../migrations/d1/0044_advance_approval.sql)；[tests/hr-advance-approval-migration.test.ts](../../tests/hr-advance-approval-migration.test.ts)；[docs/requirements-acceptance-2026-10-29/migration-0044-evidence.md](../../docs/requirements-acceptance-2026-10-29/migration-0044-evidence.md)；[src/modules/hr/advance-approval-read.ts](../../src/modules/hr/advance-approval-read.ts)；[src/routes/api/hr/advance-approval.ts](../../src/routes/api/hr/advance-approval.ts)；[docs/requirements-acceptance-2026-10-29/advance-cash-guard-independent-audit.md](../../docs/requirements-acceptance-2026-10-29/advance-cash-guard-independent-audit.md)；[docs/requirements-acceptance-2026-10-29/advance-partial-integration-gap.md](../../docs/requirements-acceptance-2026-10-29/advance-partial-integration-gap.md)；[docs/requirements-acceptance-2026-10-29/advance-partial-integration-gap.md](../../docs/requirements-acceptance-2026-10-29/advance-partial-integration-gap.md)；[docs/requirements-acceptance-2026-10-29/payroll-cash-independent-review.md](../../docs/requirements-acceptance-2026-10-29/payroll-cash-independent-review.md)；[docs/requirements-acceptance-2026-10-29/advance-partial-integration-gap.md](../../docs/requirements-acceptance-2026-10-29/advance-partial-integration-gap.md)；[docs/requirements-acceptance-2026-10-29/advance-approval-eligibility.md](../../docs/requirements-acceptance-2026-10-29/advance-approval-eligibility.md)；[docs/requirements-acceptance-2026-10-29/evidence/advance-staged-prod-gate-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/advance-staged-prod-gate-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/advance-staged-prod-gate-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/advance-staged-prod-gate-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/advance-staged-only-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/advance-staged-only-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/advance-source-gate-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/advance-source-gate-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/advance-public-gate-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/advance-public-gate-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/advance-public-gate-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/advance-public-gate-d1-20261103.log.txt)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/advance-approval-operations-sqlite-final2.log`；`work/business-journey-20261029/advance-approval-operations-d1-final2.log`；`work/business-journey-20261029/advance-approval-date-sqlite.log`；`work/business-journey-20261029/advance-approval-date-d1.log`；`work/business-journey-20261029/advance-approval-date-i18n.log`；`work/business-journey-20261029/advance-approval-agent-sqlite-final2.log`；`work/business-journey-20261029/advance-approval-payroll-full-sqlite-final.log`；`work/business-journey-20261029/advance-approval-read-sqlite-final.log`；`work/business-journey-20261029/advance-approval-read-d1-final.log`；`work/business-journey-20261029/http-onboard-approval/result.json`；`work/business-journey-20261029/advance-cash-date-operations-sqlite.log`；`work/business-journey-20261029/advance-cash-date-operations-d1.log`；`work/business-journey-20261029/advance-cash-projection-sqlite-final.log`；`work/business-journey-20261029/advance-cash-projection-d1-final.log`；`work/business-journey-20261029/advance-cash-http/evidence.md`；`work/business-journey-20261029/advance-cash-payroll-full-d1.log`；`work/business-journey-20261029/android-advance-independent-approval/evidence.md`；`work/business-journey-20261029/pay004-source-preview-recheck-sqlite.log`；`work/business-journey-20261029/pay004-source-preview-recheck-d1.log`；`work/business-journey-20261029/staged-advance-independent/sqlite-final3.log`；`work/business-journey-20261029/staged-advance-independent/d1-final3.log`；`work/business-journey-20261029/future-cash-modern-regression-sqlite.log`；`work/business-journey-20261029/future-cash-modern-regression-d1.log`

**补充检查表来源：** W3:T13:R005；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** ORI-051。

<a id="pay-005"></a>

## PAY-005 · 部分验证

**要求：** 工资有基本工资、津贴、其他收入、扣减和预支抵扣明细，金额以整数分保存并统一显示S$。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情；/hr → 财务 → 工资/预支/付款

**本轮结论与边界：** 工资按整数分处理收入、扣减、预支等；不代表 CPF 等法定项目已具备。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap)；[tests/hr-operations.test.ts:922](../../tests/hr-operations.test.ts#L922)

**补充检查表来源：** W3:T13:R006；表行编号及要求文本一致（忽略空白）；表中来源：S18。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-006"></a>

## PAY-006 · 部分验证

**要求：** 工资期间支持明确起止及月中月末或补发类型；同一来源不在多个正式批次重复结算。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情；工资更正 → 原单/预览/独立批准/发布/资金历史

**本轮结论与边界：** 来源窗口及跨月来源保护已有实现；多人多原单补发和所有月中月末组合未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap)；[tests/hr-payroll-source-bridge.test.ts:92](../../tests/hr-payroll-source-bridge.test.ts#L92)；[tests/hr-payroll-settlement.test.ts:890](../../tests/hr-payroll-settlement.test.ts#L890)

**补充检查表来源：** W3:T13:R007；表行编号及要求文本一致（忽略空白）；表中来源：S12 S16。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-007"></a>

## PAY-007 · 存在缺口

**要求：** 工资批次初始化前预览人员、未批准来源和排除原因；复制上一期不会复制实付或已完成抵扣。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** W3:T13:R008 是扩充检查点，不是 Word 原文。网页可对最多 10 人逐项预览并逐人复核创建工资草稿；个人预览出现已验证冲突时，复核权限后显示服务端本地化原因；合成财务在隔离中文浏览器验证冲突员工阻止建批次、排除后另一人经逐项复核创建草稿，付款记录为零；其他语言、真实数据及断网恢复未验；新增当前用户可见待审请假及涉及月份待审报销的查询时提示，但不保证覆盖全部来源、不自动计入工资且不锁定状态。完整名单与逐项排除原因、全部待审来源、复制上一期和实际付款事实隔离仍未完成；真实网页操作、Android 管理端、母语与生产负载未验。 财务可通过工资提示进入权限限定的只读待审报销列表，不获得审批权；工资入口可按员工及涉及自然月分页查询；新版普通待审列表也先按权限分页；旧服务及客户端仍有限量和过滤顺序限制，分页读取不是完整来源快照。 批次读取和逐项重试现核对回执、员工、窗口与初始计算指纹；支持能力声明的新客户端可隔离单项异常回执；旧客户端及非回执元数据异常仍可能阻止整批读取，完整批次及真实数据未验。 可见待审数量及记录编号、版本在返回前随授权一起原子复核；同数量替换或版本变化会拒绝旧结果并要求重新预览，SQLite/D1 故障注入已验证。不锁定后续变化或工资保存，也不是全部来源核对，生产性能和浏览器尚未验证。

隔离中文网页补验：财务选择两名合成员工预览，创建两项批次，重新核对第一人来源后创建工资草稿，再填写原因取消批次。页面及只读数据库核对首人草稿保留、第二项取消、新期间只有一份草稿且付款为零；既有政策和人员预置。未验证本次预览后来源并发变化、其他租户、断网或真实付款。

隔离网页发现创建草稿后仍显示操作前的无重叠预览；现开始创建草稿或取消批次时清除旧人员预检查、选择及多人预览，即使请求结果不确定也需重新查询。合成网页复测：创建第一人草稿后旧结果消失，重查显示该员工重叠工资从零变为一；取消剩余项目再次清除预检查。只读数据库核对草稿保留、另一人未创建且未付款；本次未模拟网页断网及其他用户并发变化。

隔离中文网页响应丢失演练：一次性本地代理等待单人草稿保存成功后断开响应；页面显示结果无法确认并清除旧预览，重新加载批次后显示该草稿已创建，只读数据库核对期间内仅一份草稿且未付款。仅覆盖一个合成租户和成功后丢响应的时序，不代表真实网络、重启或并发变更均已验收。 2026-11-10 工资候选名单在隔离 HTTP 测试中复现读取时撤销会话后仍返回员工数据；旧工资结算和新版工资窗口两个入口返回前新增会话及权限原子复核，SQLite 和本地 D1 受控测试拒绝旧响应。名单仍是可变化的参考信息，其他工资接口、真实网络及完整批次闭环未因此验收。 2026-11-10 候选列表、多人预览和批次恢复现显示工号及完整人员档案编号以辅助区分同名员工；SQLite／本地 D1 合成服务测试覆盖同名人员跨页和无工号，八语言组件静态渲染及预览逻辑通过。未验真实浏览器交互、真实员工、生产与母语译文，完整批次仍有缺口。 2026-11-10 隔离中文浏览器以合成财务账号选择两名同名员工，预览及既有批次恢复均可区分工号和人员档案编号；两人工资预览均提示重叠且未创建工资。当时发现工资记录主列表只显示姓名，同名同期间和金额难以区分；随后管理端列表增加工号和档案编号，SQLite／本地 D1 测试验证批准后改号仍显示冻结工号、员工自助响应不新增工号及跨租户隔离，静态渲染覆盖同名同金额。此项记录时主列表尚未浏览器复测，后续复测见下；无工号浏览器、真实人员及生产仍未验。 2026-11-10 隔离中文浏览器补验同名同期间同金额工资列表，两人工号及编号可区分，点击进入不同工资并由隔离库核对员工归属。发现草稿详情标题仍仅显示姓名；现管理详情标题也显示标识，SQLite／本地 D1 服务测试覆盖冻结工号及员工本人响应不新增工号，八语言静态渲染通过。此项记录时详情修复后尚未浏览器复测，后续复测见下；真实员工及生产未验。 2026-11-10 隔离中文浏览器从同名工资列表分别打开两条草稿，标题均显示正确工号及档案编号且侧边栏存在；合成 SQLite／本地 D1 补测其他员工、员工管理范围及其他租户均不能读取该工资。未在浏览器实测本人视图、无工号或冻结工号，也未验证真实员工及生产。 2026-11-10 合成 SQLite／本地 D1 复现工资预览后新增待审请假与报销，来源指纹不变；内部批次服务仍可按旧指纹创建并保存草稿，重新预览的可见待审数量已变化。测试不经过公开 HTTP 或网页，待审项目未被证明计入工资；允许继续的业务规则尚待确定，PAY-007 仍存在缺口。 2026-11-10 隔离 SQLite 复现批次创建及取消提交前撤销会话仍写入；现创建、取消和逐项保存事务复核会话，回执及批次读取、逐项预览返回前复核。SQLite／本地 D1 各 9 项受控会话撤销及重试测试通过；真实网络、所有错误响应时序及完整批次未验，待审来源规则仍待确认。

**证据：** [src/blocks/hr/payroll-settlement/batch-candidates.tsx](../../src/blocks/hr/payroll-settlement/batch-candidates.tsx)；[src/blocks/hr/payroll-settlement/batch-recovery.tsx](../../src/blocks/hr/payroll-settlement/batch-recovery.tsx)；[src/modules/hr/payroll-windows/batch-staged.ts](../../src/modules/hr/payroll-windows/batch-staged.ts)；[src/routes/api/hr/payroll-batches.ts](../../src/routes/api/hr/payroll-batches.ts)；[tests/hr-payroll-windows.test.ts](../../tests/hr-payroll-windows.test.ts)；[tests/hr-payroll-batch-create.test.ts](../../tests/hr-payroll-batch-create.test.ts)；[tests/hr-payroll-batch-cancel.test.ts](../../tests/hr-payroll-batch-cancel.test.ts)；[tests/hr-payroll-batch-web.test.tsx](../../tests/hr-payroll-batch-web.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-journey-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-journey-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-journey-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-journey-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-partial-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-partial-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-partial-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-partial-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md](../../docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md)；[src/modules/hr/payroll-settlement/pending-sources.ts](../../src/modules/hr/payroll-settlement/pending-sources.ts)；[tests/hr-payroll-pending-real.test.ts](../../tests/hr-payroll-pending-real.test.ts)；[docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md](../../docs/requirements-acceptance-2026-10-29/payroll-batch-gap.md)；[tests/hr-claim-view-selection.test.ts](../../tests/hr-claim-view-selection.test.ts)；[tests/hr-claims-live.test.ts](../../tests/hr-claims-live.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/claim-pending-read-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-pending-read-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-pending-read-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-pending-read-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-pending-view-web-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-pending-view-web-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-focus-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-focus-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-focus-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-focus-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/claim-focus-ui-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/claim-focus-ui-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/batch-receipt-target-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/batch-receipt-target-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/batch-receipt-target-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/batch-receipt-target-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/batch-receipt-i18n-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/batch-receipt-i18n-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/batch-isolation-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/batch-isolation-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/batch-isolation-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/batch-isolation-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/batch-isolation-http-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/batch-isolation-http-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/batch-isolation-http-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/batch-isolation-http-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/batch-isolation-web-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/batch-isolation-web-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-before-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-before-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-final-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-final-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-final-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-final-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-reopen-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-reopen-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-reopen-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-reopen-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-batch-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-batch-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-batch-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/receipt-shape-batch-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-pending-race-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-pending-race-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-browser-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-browser-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-snapshot-refresh-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-snapshot-refresh-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-response-loss-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-batch-response-loss-20261103.json)；[src/modules/hr/payroll-settlement/batch-candidates.ts](../../src/modules/hr/payroll-settlement/batch-candidates.ts)；[tests/hr-payroll-settlement.test.ts](../../tests/hr-payroll-settlement.test.ts)；[src/blocks/hr/payroll-settlement/batch-person-identity.tsx](../../src/blocks/hr/payroll-settlement/batch-person-identity.tsx)；[src/blocks/hr/payroll-settlement/list.tsx](../../src/blocks/hr/payroll-settlement/list.tsx)；[src/modules/hr/payroll-settlement/read-model.ts](../../src/modules/hr/payroll-settlement/read-model.ts)；[src/modules/hr/payroll-settlement/read-payrolls.ts](../../src/modules/hr/payroll-settlement/read-payrolls.ts)；[src/blocks/hr/payroll-settlement/detail-heading.tsx](../../src/blocks/hr/payroll-settlement/detail-heading.tsx)；[tests/hr-payroll-legacy-window-summary.test.tsx](../../tests/hr-payroll-legacy-window-summary.test.tsx)

**补充检查表来源：** W3:T13:R008；表行编号及要求文本一致（忽略空白）；表中来源：S12 S16。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-008"></a>

## PAY-008 · 部分验证

**要求：** 批准考勤、无薪假及报销可按明确规则生成工资组成；保存来源版本和计算说明，无法自动算时允许有权人工调整。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** 测试验证无薪假、缺勤与来源工资去重及来源保护；没有报销业务来源，人工调整覆盖范围亦需单独验。 新增跨月手工缺勤与历史跨午夜工时的保守重叠保护，SQLite/D1 隔离预览测试通过；休息位置或工时钟点未知时要求人工核对，可能阻止实际不冲突的旧记录，真实页面和生产并发未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap)；[tests/hr-payroll-settlement.test.ts:656](../../tests/hr-payroll-settlement.test.ts#L656)；[src/modules/hr/payroll-settlement/validation.ts:50](../../src/modules/hr/payroll-settlement/validation.ts#L50)；[docs/requirements-acceptance-2026-10-29/payroll-absence-cross-window-2026-11-01.md](../../docs/requirements-acceptance-2026-10-29/payroll-absence-cross-window-2026-11-01.md)

**补充检查表来源：** W3:T13:R009；表行编号及要求文本一致（忽略空白）；表中来源：S16 S18。

**原始需求关联：** ORI-044, ORI-096。

<a id="pay-009"></a>

## PAY-009 · 存在缺口

**要求：** 工资项目采用稳定ID及版本，定义收入扣款、单位、计税与CPF工资类别；改名称不改变历史含义。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** 工资政策版本和工资类型存在；计税及 CPF 工资类别未见完整引擎，不能以版本字段代替。

**证据：** [src/modules/hr/payroll-settlement/policy-validation.ts:31](../../src/modules/hr/payroll-settlement/policy-validation.ts#L31)；[src/config/hr/payroll-settlement.ts](../../src/config/hr/payroll-settlement.ts)

**补充检查表来源：** W3:T13:R010；表行编号及要求文本一致（忽略空白）；表中来源：S17。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-010"></a>

## PAY-010 · 部分验证

**要求：** 加薪补发保留生效日期、原工资标准、差额期间和原结算引用；重复重算不多产生补发。

**角色入口：** 工资更正 → 原单/预览/独立批准/发布/资金历史

**本轮结论与边界：** 已有原结算重新估值及防重复计算测试；未采用来源补发、多原单/任意差额与所有生效期间尚未覆盖。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap)；[tests/hr-payroll-adjustment-sources.test.ts:523](../../tests/hr-payroll-adjustment-sources.test.ts#L523)

**补充检查表来源：** W3:T13:R011；表行编号及要求文本一致（忽略空白）；表中来源：S18。

**原始需求关联：** ORI-055。

<a id="pay-011"></a>

## PAY-011 · 部分验证

**要求：** 工资批准与实际支付分开，已批准未付款、部分付款、全部付款可明确区分。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情；/hr → 财务 → 工资/预支/付款

**本轮结论与边界：** 服务区分批准、支付与余额；仅隔离账本验证，真实银行回盘尚无证据。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap)；[tests/hr-operations.test.ts:189](../../tests/hr-operations.test.ts#L189)

**补充检查表来源：** W3:T13:R012；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-012"></a>

## PAY-012 · 部分验证

**要求：** 一张工资可分次付款，付款可冲正并关联原记录；阻止超付，已付款工资不可直接作废。

**角色入口：** /hr → 财务 → 工资/预支/付款；工资更正 → 原单/预览/独立批准/发布/资金历史

**本轮结论与边界：** 隔离测试覆盖分次付款、反向记录及并发超付保护；真实支付凭证与银行回盘未验。人工付款与冲正在事务中复核公司、人员、原付款及父记录关系、币种和日期；SQLite/D1 注入删除、跨租户转移、错绑和读取后修改并验证回滚。非 SGD 或关联异常的历史账务失败关闭，需人工核对，不能据此称支持多币种。未来日期的预支付款在新加坡业务日期到来前不能预留；旧式及现代工资批准事务复核付款和预留快照。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap)；[docs/requirements-acceptance-2026-10-29/evidence/payment-reversal-date-race-sqlite.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payment-reversal-date-race-sqlite.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payment-reversal-date-race-d1.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payment-reversal-date-race-d1.log.txt)；[docs/requirements-acceptance-2026-10-29/payment-currency-guard.md](../../docs/requirements-acceptance-2026-10-29/payment-currency-guard.md)；[tests/hr-operations.test.ts:189](../../tests/hr-operations.test.ts#L189)；[tests/hr-operations.test.ts:402](../../tests/hr-operations.test.ts#L402)；[docs/requirements-acceptance-2026-10-29/payroll-cash-independent-review.md](../../docs/requirements-acceptance-2026-10-29/payroll-cash-independent-review.md)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/advance-dates-sqlite-final.log`；`work/business-journey-20261029/advance-dates-d1-final.log`；`work/business-journey-20261029/advance-operations-full-final.log`；`work/business-journey-20261029/future-cash-modern-regression-sqlite.log`；`work/business-journey-20261029/future-cash-modern-regression-d1.log`

**补充检查表来源：** W3:T13:R013；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-013"></a>

## PAY-013 · 存在缺口

**要求：** 付款登记可按公司要求增加草稿与复核；现有登记即入账行为不能宣称已支持双人复核。

**角色入口：** /hr → 财务 → 工资/预支/付款

**本轮结论与边界：** 隔离测试候选支持租户设置、付款草稿、队列、取消、驳回和独立复核原子入账；已提供仅测试开发环境可用的网页候选。银行路径提供冻结在途工件和双人记录人工结果的内部候选；已导出文件无法收回、真实银行证据不可自动验证，银行候选尚无公开入口及事务级会话防护。候选尚无正式迁移或生产开关，旧生产入口仍直接登记，不能称已有强制双人复核。人工工资付款和银行实际事件按租户时区拒绝未来日期并在写入时复核配置；历史记录不自动修改。 2026-11-10 隔离中文网页的测试候选中，管理员提交付款草稿后未登记付款，独立财务勾选确认并登记，数据库核对一条合成记录；工资通过服务独立审核。错误的直接预置旧工资因审批依据缺失被拒。仅测试候选，未实际转账、上线或验收断网恢复。 原 14 项候选回归曾因伪造已批准旧工资而有 9 项被新审批证据保护拦截；改为通过服务独立审核的工资后，SQLite／本地 D1 各 14 项通过，审批依据损坏后的拒绝和恢复重试另作定向测试。 2026-11-10 测试门禁下在途银行恢复制单和取消现传递可信会话到原子写入，制单、取消和终审的并发回执恢复重验会话；SQLite/D1 合成测试覆盖写前撤销、同键重试和另一请求先成功后的撤权。HTTP 路由仍拒绝候选动作，未连接真实银行或开放生产。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/operations-tests-20261029.tap)；[src/modules/hr/operations/payment-commands.ts:79](../../src/modules/hr/operations/payment-commands.ts#L79)；[docs/requirements-acceptance-2026-10-29/payment-review-candidate.md](../../docs/requirements-acceptance-2026-10-29/payment-review-candidate.md)；[docs/requirements-acceptance-2026-10-29/payment-review-bank-gate-candidate.md](../../docs/requirements-acceptance-2026-10-29/payment-review-bank-gate-candidate.md)；[docs/requirements-acceptance-2026-10-29/payment-review-bank-inflight-candidate.md](../../docs/requirements-acceptance-2026-10-29/payment-review-bank-inflight-candidate.md)；[docs/requirements-acceptance-2026-10-29/payment-date-regression.md](../../docs/requirements-acceptance-2026-10-29/payment-date-regression.md)；[docs/requirements-acceptance-2026-10-29/payroll-payment-tenant-clock.md](../../docs/requirements-acceptance-2026-10-29/payroll-payment-tenant-clock.md)；[docs/requirements-acceptance-2026-10-29/bank-event-tenant-clock.md](../../docs/requirements-acceptance-2026-10-29/bank-event-tenant-clock.md)；[docs/requirements-acceptance-2026-10-29/evidence/payment-review-candidate-sqlite.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payment-review-candidate-sqlite.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payment-review-candidate-d1.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payment-review-candidate-d1.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payment-review-mode-sqlite.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payment-review-mode-sqlite.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payment-review-mode-d1.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payment-review-mode-d1.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-future-guard-sqlite.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-future-guard-sqlite.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-future-guard-d1.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-future-guard-d1.log.txt)；[docs/requirements-acceptance-2026-10-29/payment-review-browser-candidate-20261110.md](../../docs/requirements-acceptance-2026-10-29/payment-review-browser-candidate-20261110.md)；[tests/hr-bank-export.test.ts](../../tests/hr-bank-export.test.ts)

**补充检查表来源：** W3:T13:R014；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-014"></a>

## PAY-014 · 部分验证

**要求：** 锁定及解锁工资需权限和原因；批准后重算生成更正版本，已付历史及银行文件快照保持不变。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情；工资更正 → 原单/预览/独立批准/发布/资金历史

**本轮结论与边界：** 测试覆盖发布撤回与原工资不可修改，调整记录有原单重估；公司封账及任意已批来源重算未齐。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap)；[tests/hr-payroll-settlement.test.ts:315](../../tests/hr-payroll-settlement.test.ts#L315)；[tests/hr-payroll-settlement.test.ts:350](../../tests/hr-payroll-settlement.test.ts#L350)；[tests/hr-payroll-adjustment-sources.test.ts:426](../../tests/hr-payroll-adjustment-sources.test.ts#L426)

**补充检查表来源：** W3:T13:R015；表行编号及要求文本一致（忽略空白）；表中来源：S16 S19。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-015"></a>

## PAY-015 · 存在缺口

**要求：** 生成符合MOM要求的工资条，包含工资及加班期间、单价工时、各项收入扣减、实付日期及净薪。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** 员工已发布 source 工资提供浏览器打印或另存 PDF；经财务明确公开的资金快照可显示登记付款和冲正日期、快照时间，未公开或已撤回的记录不显示；登记不等于银行确认。SQLite/D1 及独立竞态测试覆盖公开与撤回；当前冻结构建另用合成员工在隔离网页验证登录、工资明细和打印页正向显示，样本的历史工资在工号生成前发布；现显示“未记录”，不会回填后来生成的工号。SQLite/D1 各 1 项服务测试通过；新文案未复验多语言视觉，未保存 PDF。工资单查看改为嵌入工资详情，隔离中文网页及 Chrome 验证左侧导航仍可见；退出后内置浏览器不再显示工资内容。两个浏览器的打印点击自动化均超时，无法判断实际打印结果，预览和保存 PDF 未验。对照 MOM 的 12 项要求，真实付款确认、适用的独立加班期间及实付合计等仍有缺口；冻结身份、工资行分类和特殊窗口仍待验证，不能据此认定合规。 旧管理打印接口仍只支持旧版工资；新增普通工资窗口的管理打印入口，要求 finance.read，采用员工可见的已发布历史版本及公开财务快照。隔离 SQLite/D1 测试覆盖管理员、财务、员工、跨租户、撤回及读取中撤回；未验证真实浏览器打印、全部撤权竞态或生产环境。特殊窗口、未发布工资与可复用的公司项目及其他来源名称翻译仍未覆盖。 更新后的工资窗口完整回归在 SQLite 和本地 D1 各通过 46 项，不等于生产或网页打印验收。 管理员合成数据的隔离浏览器中已展开工资条并观察侧边栏、英文和孟加拉语及公开付款；本次通过测试会话而非正常登录，点击打印超时，PDF 和真实打印仍未验证。 另在最后一次工资条守卫查询前停用财务成员，SQLite/D1 均拒绝返回；该测试不覆盖全部角色政策变更或最终检查后到响应抵达之间的时序。 发现公司自定义项目名称碰巧与系统项目相同时会被误译：修复前合成奖金被错误翻译，修复后系统翻译仅用于类别及系统标识匹配的项目；缺类别的历史行保留原文。SQLite/D1 针对性测试通过；当时尚无自定义名称的翻译配置。 新版普通工资窗口的人工项目可逐次录入八语译名并随计算版本保留；旧编辑器遗漏译文时预览及保存被拒绝。隔离 SQLite/D1 各 50 项窗口回归、旧版 SQLite 35 项及表单静态检查通过；人工译文由公司填写，非自动翻译；当时津贴等其他来源、公司复用配置、旧工资补译、多语言母语审校和 Android 仍待验收。 合成数据库隔离网页验证管理员新建和保存中孟译文、重新打开草稿、独立财务审核发布及员工与财务查看英孟工资条；国籍通过直接修改隔离副本设置，使用测试会话且未验证实际打印或正常登录。 网页工资明细和预览按当前界面语言展示人工项目名称，缺译文回退原文；隔离员工网页在同一合成工资检查中文和孟加拉语名称及金额。员工说明仍为原文；津贴译名现随政策版本和计量结果冻结，同码汇总的名称或译名不一致时回退原名；SQLite/D1 合成测试和中文管理草稿回读已验证，实际打印、安卓页面及母语审校仍待验证。 安卓现在读取人工项目译名并按应用语言显示；API 26 模拟器以合成账号登录本地服务，检查一个已发布奖金的中文、孟加拉语和泰米尔语回退及金额；真机、其他语言和母语审校未验。 安卓 debug JVM 单元测试 507 项通过，不能视为设备或业务全面验收。 已补测合成管理员在人员档案保存 Malaysia 国籍和自动语言，再从员工工资打开英语/马来语工资条；未验证新员工建档、实际打印、正常登录或母语质量。 后续津贴政策已支持配置名称译文，其他来源与公司复用配置仍未覆盖。 Android 8 模拟器已读取合成已发布津贴并验证中孟译名、泰米尔语回退；真实设备、其他语言和母语审校待验。 隔离网页新增验证：HR 保存印度 Tamil Nadu、自动语言后员工工资条显示英泰米尔语，再由 HR 显式设为印地语，员工端显示英印地语；仍未验正常登录、实际打印或母语质量。 Android 8 模拟器用合成员工登录并打开系统打印预览，可见英泰米尔语两页；未保存 PDF 或验证实际打印、真机及母语质量。 补充基本资料页的原籍地区展示，隔离管理员网页已验证；旧服务及受限角色的浏览器显示仍需复验。

同码汇总译名后续修复：政策版本的某种语言译名冲突或缺失时，只移除该语言，其他所有来源一致的译名仍保留；合成 SQLite/D1 分别验证一致、冲突、缺失及汇总金额一致，并验证发布后的英孟工资条保留一致译名、冲突中文回退原名。仅影响重新计算，不改写已发布历史；未验证真实打印、母语质量及全部多版本组合。

工资项目原名称非英语时的补充：隔离 SQLite 与本地 D1 均验证人工项目配置英文及孟加拉译名后，工资发布打印 HTML 展示英孟、英中与英文名称；缺少中文译名时中文回退原名称。测试首次误把项目放入相邻样例，第二次使用了不支持的人工项目类别，修正测试数据后通过。实际打印、母语审校及未提供英文译名的其他来源仍需验收。 2026-11-05: automatic payslip language recognizes selected native country names; explicit employee choice wins. Synthetic SQLite/D1 payslip HTTP tests cover Bengali and Burmese names; unknown spellings fall back to English. Not a real printing, Android or translation review. 2026-11-05: new-person service registration with Indian Tamil Nadu and automatic preference followed by payroll publication and employee payslip HTTP returned English and Tamil; an HR override returned English and Hindi. Synthetic SQLite/D1; form forwarding checked separately, no real browser registration or actual printing. 2026-11-05: the real onboarding wizard was missing home region and payslip preference. Added both to the wizard and draft schema. Synthetic SQLite browser registration retained India, Tamil Nadu and automatic preference; SQLite and D1 focused tests cover persistence and legacy defaults. SQLite onboarding suite passed 32; D1 suite had one unrelated work-history test fail with ECONNRESET again on retry. Actual printing, Android, real users and production migration remain unverified. After loading the test UI module before the local D1 bridge starts, the complete D1 onboarding suite passed 32 tests, including the previously reset work-history case. This is not a production D1 reliability test. Existing-person linking preserves that profile's region and language in focused SQLite/D1 tests. 2026-11-05: the person created in the isolated browser onboarding journey received a synthetic payroll created and approved by service commands. Finance and the linked employee viewed the same English/Tamil payslip in the browser using temporary sessions; print action timed out, so PDF and physical printing remain unverified. Synthetic SQLite with development schema synchronization, not normal login, Android or production. 2026-11-05: Android 8 emulator used the same synthetic person and published payroll, signed in by employee number, and opened the system print preview showing English/Tamil. Initial login failed because fixture employment began in 2030; it was directly adjusted in the isolated database before retry, after payroll publication. No PDF saved, printer, real device or production validation. A second synthetic payroll was created, independently approved and published after the fixture employment adjustment; the same employee logged in on Android 8 and viewed the English/Tamil print preview. The database confirmed approved status and separate reviewer. The employment setup is still directly modified synthetic data, and PDF saving, physical printing, real devices and production remain unverified. 2026-11-05 Android 离线打印嵌入五种文字的本地 Noto 字体及许可；API 26 测试 WebView 禁网并以测试专用 JavaScript 检查五种文字的两种字重均能加载，未发起 HTTP 请求。首次把本地页面请求也计入外部请求导致断言失败，改为只计 HTTP(S) 后通过。未验实际工资单打印、PDF、真机、旧 WebView 字形视觉或打印机。 后续使用带离线字体的独立 Android 8 测试包，合成员工通过工号登录隔离服务，打开已发布工资的系统打印预览；画面可见英语与泰米尔语、工资期间和净额。该预览不能证明字体实际选用、所有字形正确、保存 PDF、真实打印机、其他语言、真机或生产环境。 2026-11-05 Android 8 合成员工实际工资打印预览补测英语与孟加拉语、缅甸语、泰语和印地语；个人语言设置由隔离数据库直接修改。缅甸语两页预览发现假期余额标题孤立在第一页，单独设置标题分页未生效；将标题与首段组合后复测，标题与说明同在第二页。其他语言截图为修改前，未验证 PDF、真实打印机、翻译母语质量、真实员工或真机。 2026-11-05 合成英语／泰米尔工资条的 Chrome PDF 曾出现泰米尔提取空字符；更换随包字体后两种工具可提取完整样例标题，Android 8 离线字体和系统预览通过。未验证安卓 PDF 提取、真实打印、其他语言、真机及生产。 2026-11-05: Android 8 Chrome WebView 69 synthetic actual saved PDF renders Tamil visibly, but both pypdf and pdfplumber fail to extract the Tamil heading and find 139 NUL characters. Unresolved compatibility defect; not a pass. Android 10 API 29 WebView 74 synthetic saved PDF independently shows the same Tamil extraction failure (139 NULs); 35 ToUnicode glyph mappings point to U+0000. Still unresolved; modern WebView and real devices untested. Android 16 emulator WebView 133: synthetic saved PDF Tamil heading and amount extracted in both tools without NULs; PDF tools reported font bounding-box warnings. One sample only, first preview failed, old WebViews remain unresolved. Fixed free-text nationality prototype-property edge case: unknown constructor and **proto** now default to English while explicit language remains authoritative; synthetic published payslip HTTP targeted tests passed on SQLite and local D1. No browser, Android or production validation. 2026-11-10 后续：旧版管理打印页改善月份、付款日期、缺失身份字段和审核时间；允许 HR 为手工工资行配置多语言名称，审核后冻结，旧编辑器不可悄悄覆盖。隔离 SQLite/D1、英文网页与英孟打印页的合成场景通过；旧工资不会自动翻译，旧手工工资员工端发布、真实打印及旧安卓 PDF 提取仍未完成。 2026-11-10 修复已公开付款事件的网页与员工打印工资条：原付款显示正数、冲正显示负数，与安卓现有展示一致；只改变展示，未改变账本。隔离 SQLite 通过工资审核发布、现金登记、冲正及公开，再验证打印 HTML 和英文网页组件；实际银行转账、浏览器打印、真机及生产未验。本地 D1 两次均在创建合成用户夹具时 ECONNRESET，未运行到业务断言，D1 未通过。 后续将工资测试所需应用模块移到本地 D1 桥启动前加载，并在加载前选择 D1 提供方、保留隔离库和提供方断言；同一合成工资的审核、发布、付款、冲正、公开、英文网页组件及八语言打印符号定向测试在本地 D1 通过。日志关闭 Node 警告输出。先前两次连接重置是失败记录，重排后通过不证明生产 D1 或真实网络稳定，也未验证实际银行、浏览器打印或真机。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap)；[src/blocks/hr/payroll-settlement/detail.tsx](../../src/blocks/hr/payroll-settlement/detail.tsx)；[docs/requirements-acceptance-2026-10-29/payroll-itemised-audit-2026-11-01.md](../../docs/requirements-acceptance-2026-10-29/payroll-itemised-audit-2026-11-01.md)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-management-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-management-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-management-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-management-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-window-management-gap-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-window-management-gap-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-window-management-gap-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-window-management-gap-d1-20261102.log.txt)；[src/server/hr/payslip-read.ts](../../src/server/hr/payslip-read.ts)；[src/modules/hr/payroll-windows/compatibility.ts](../../src/modules/hr/payroll-windows/compatibility.ts)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-window-manager-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-window-manager-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-window-manager-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-window-manager-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-window-manager-full-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-window-manager-full-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-window-manager-full-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-window-manager-full-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/payslip-manager-browser-2026-11-02.md](../../docs/requirements-acceptance-2026-10-29/payslip-manager-browser-2026-11-02.md)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-manager-revocation-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-manager-revocation-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-manager-revocation-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-manager-revocation-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-label-collision-before-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-label-collision-before-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-label-collision-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-label-collision-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-label-collision-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-label-collision-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-label-full-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-label-full-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-label-full-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-label-full-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-label-boundary-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-label-boundary-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-label-boundary-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-label-boundary-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-label-form-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-label-form-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-label-legacy-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-label-legacy-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/manual-payslip-label-browser-2026-11-02.md](../../docs/requirements-acceptance-2026-10-29/manual-payslip-label-browser-2026-11-02.md)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-detail-label-i18n-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-detail-label-i18n-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/payroll-detail-i18n-browser-2026-11-02.md](../../docs/requirements-acceptance-2026-10-29/payroll-detail-i18n-browser-2026-11-02.md)；[docs/requirements-acceptance-2026-10-29/android-payroll-label-i18n-2026-11-02.md](../../docs/requirements-acceptance-2026-10-29/android-payroll-label-i18n-2026-11-02.md)；[docs/requirements-acceptance-2026-10-29/evidence/android-payroll-label-unit-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/android-payroll-label-unit-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/android-payroll-label-live-first-failed-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/android-payroll-label-live-first-failed-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/android-payroll-label-live-api26-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/android-payroll-label-live-api26-20261102.log.txt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LivePayrollTranslatedLabelQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LivePayrollTranslatedLabelQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/android-payroll-label-full-unit-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/android-payroll-label-full-unit-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-nationality-registration-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-nationality-registration-20261102.json)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-malaysia-registration-20261102.png](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-malaysia-registration-20261102.png)；[docs/requirements-acceptance-2026-10-29/evidence/allowance-i18n-window-d1-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/allowance-i18n-window-d1-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/allowance-i18n-android-api26-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/allowance-i18n-android-api26-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/payslip-region-browser-2026-11-02.md](../../docs/requirements-acceptance-2026-10-29/payslip-region-browser-2026-11-02.md)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-region-android-api26-20261102.png](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-region-android-api26-20261102.png)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-region-android-api26-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-region-android-api26-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-region-android-first-failed-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-region-android-first-failed-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/person-region-profile-20261102.png](../../docs/requirements-acceptance-2026-10-29/evidence/person-region-profile-20261102.png)；[docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-nonenglish-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-nonenglish-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-nonenglish-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/manual-payslip-nonenglish-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/payslip-native-country-20261105.md](../../docs/requirements-acceptance-2026-10-29/payslip-native-country-20261105.md)；[src/config/hr/payslip-language.ts](../../src/config/hr/payslip-language.ts)；[tests/hr-payslip-language.test.ts](../../tests/hr-payslip-language.test.ts)；[tests/hr-work-history-form.test.ts](../../tests/hr-work-history-form.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/onboarding-payslip-android-20261105.png](../../docs/requirements-acceptance-2026-10-29/evidence/onboarding-payslip-android-20261105.png)；[docs/requirements-acceptance-2026-10-29/evidence/onboarding-payslip-android-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/onboarding-payslip-android-20261105.log.txt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveEmployeePayslipPrintQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveEmployeePayslipPrintQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/onboarding-payslip-current-android-20261105.png](../../docs/requirements-acceptance-2026-10-29/evidence/onboarding-payslip-current-android-20261105.png)；[docs/requirements-acceptance-2026-10-29/evidence/onboarding-payslip-current-android-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/onboarding-payslip-current-android-20261105.log.txt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/ui/payroll/PayslipOfflineFontsTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/ui/payroll/PayslipOfflineFontsTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-offline-font-live-20261105.png](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-offline-font-live-20261105.png)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-offline-font-live-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-offline-font-live-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-print-bn-20261105.png](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-print-bn-20261105.png)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-print-my-before-20261105.png](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-print-my-before-20261105.png)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-print-my-20261105.png](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-print-my-20261105.png)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-print-th-20261105.png](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-print-th-20261105.png)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-print-hi-20261105.png](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-print-hi-20261105.png)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-print-bn-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-print-bn-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-print-my-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-print-my-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-print-th-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-print-th-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-print-hi-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-print-hi-20261105.log.txt)；[tests/hr-payslip-font-bundle.test.ts](../../tests/hr-payslip-font-bundle.test.ts)；[tests/manual/check-payslip-tamil-pdf.py](../../tests/manual/check-payslip-tamil-pdf.py)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-pdf-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-pdf-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-android-saved-pdf-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-android-saved-pdf-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-android-api29-pdf-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-android-api29-pdf-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-android-api36-pdf-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-tamil-android-api36-pdf-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-language-inherited-key-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-language-inherited-key-20261105.json)；[tests/browser/hr-legacy-payroll-translation.driver.js](../../tests/browser/hr-legacy-payroll-translation.driver.js)；[tests/hr-payslip.test.ts](../../tests/hr-payslip.test.ts)；[tests/hr-payroll-windows.test.ts](../../tests/hr-payroll-windows.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-reversal-sqlite-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-reversal-sqlite-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-reversal-d1-failure-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-reversal-d1-failure-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payslip-reversal-d1-preload-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payslip-reversal-d1-preload-20261110.log.txt)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/payslip-web-live/evidence.md`；`work/business-journey-20261029/payslip-historical-id-sqlite.log`；`work/business-journey-20261029/payslip-historical-id-d1.log`；`work/business-journey-20261029/print-atomic-sqlite.log`；`work/business-journey-20261029/print-atomic-d1.log`；`work/business-journey-20261029/payslip-adjustment-race-fixed-sqlite.log`；`work/business-journey-20261029/payslip-adjustment-race-fixed-d1.log`

**补充检查表来源：** W3:T13:R016；表行编号及要求文本一致（忽略空白）；表中来源：S04 S22。

**原始需求关联：** ORI-056, ORI-096。

<a id="pay-016"></a>

## PAY-016 · 部分验证

**要求：** 生成、发布到员工、撤回、打印PDF和邮件投递分别有状态；员工只看已发布且获授权的版本。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情；工资更正 → 原单/预览/独立批准/发布/资金历史

**本轮结论与边界：** 员工 V4 使用已公开发布版本和 as-of 历史财务快照，不返回实时付款计数；旧员工移动/V3 协议须升级，管理 V3 保留。SQLite/D1 覆盖跨租户、未公开付款等价及原发布/关联更正撤回和成员停用竞态；API 26 合成模拟器已在最终服务构建验证快照、非空历史预支及打印预览，未在该版本重存 PDF。真机、真实旧服务、多语言及完整网页仍待验；旧手工工资、补假来源和部分规模边界不支持，其他接口需继续审查。 Android 8 模拟器以合成员工工号登录独立本地服务，通过工资界面打开工资构成和历史预支分配，并检查工资行和历史分配说明可见；舍入和延期津贴仅通过客户端控制器完成读取，月工资样本没有对应入口或非空记录。未验证生产、真机、并发时的设备界面或所有角色。 后续在 Android 8 模拟器上使用升级后的合成窗口工资副本，通过界面打开非空舍入和延期津贴，并进入该津贴的原始计量记录；仅覆盖员工、单租户及正向链路，不代表真机、全部窗口组合或生产迁移验收。

**证据：** [src/server/hr/employee-payslip.ts](../../src/server/hr/employee-payslip.ts)；[src/routes/api/hr/payslip.ts](../../src/routes/api/hr/payslip.ts)；[tests/hr-payroll-windows.test.ts](../../tests/hr-payroll-windows.test.ts)；[migrations/d1/0037_payroll_public_financial_snapshot.sql](../../migrations/d1/0037_payroll_public_financial_snapshot.sql)；[docs/requirements-acceptance-2026-10-29/android-unit-20261102.md](../../docs/requirements-acceptance-2026-10-29/android-unit-20261102.md)；[tests/hr-payroll-adjustment-sources.test.ts](../../tests/hr-payroll-adjustment-sources.test.ts)；[docs/business-journey-2026-10-29/payroll-section-emulator-2026-11-03.md](../../docs/business-journey-2026-10-29/payroll-section-emulator-2026-11-03.md)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LivePayrollSectionBindingQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LivePayrollSectionBindingQaTest.kt)；[docs/business-journey-2026-10-29/payroll-window-emulator-2026-11-03.md](../../docs/business-journey-2026-10-29/payroll-window-emulator-2026-11-03.md)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/android-payroll-print/design.md`；`work/business-journey-20261029/android-payroll-asof/acceptance.md`

**补充检查表来源：** W3:T13:R017；表行编号及要求文本一致（忽略空白）；表中来源：S22。

**原始需求关联：** ORI-056。

<a id="pay-017"></a>

## PAY-017 · 部分验证

**要求：** 工资条显示预支分期标记和来源、假期余额及脱敏账号；分享或下载链接有权限和过期限制。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情；/hr → 财务 → 工资/预支/付款

**本轮结论与边界：** 本轮测试核对批准时假额快照状态及来源；分期标记、脱敏账户完整组合、限时分享和下载未全面验证。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap)；[tests/hr-payroll-leave-snapshot.test.ts:213](../../tests/hr-payroll-leave-snapshot.test.ts#L213)；[src/blocks/hr/payroll-settlement/detail.tsx:235](../../src/blocks/hr/payroll-settlement/detail.tsx#L235)

**补充检查表来源：** W3:T13:R018；表行编号及要求文本一致（忽略空白）；表中来源：S04。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-018"></a>

## PAY-018 · 部分验证

**要求：** 工资工作台可比较本期上期人数、工资项目及净额；零基数不显示无意义增长率，金额可下钻来源。

**角色入口：** 财务：工资结算 → 工资比较 → 工资详情（范围受限）

**本轮结论与边界：** 财务按记账月比较冻结原工资，在限定条件下支持单笔普通费率重估及单个无薪补假来源的权益变动，不把应付或付款当作工资差额。财务须手工提出来源记账月，由不同且非原补假制单人的授权财务人员审核；可经独立审核撤销并重新归属，原记录及已公开快照保留。隔离 SQLite/D1 覆盖归属、撤销、权限、并发及比较；系统不自动检查会计期间封账。2026-11-09 隔离中文网页验证了一笔合成工资和前月无工资的比较、工资详情下钻；客户端拒绝不兼容或金额不一致的响应。多来源或后续谱系、旧工资等仍受阻断，更多网页场景及完整汇总尚未验收。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/payroll-comparison-browser-20261109.png](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-comparison-browser-20261109.png)；[tests/hr-payroll-comparison-contract.test.ts](../../tests/hr-payroll-comparison-contract.test.ts)；[docs/business-journey-2026-10-29/payroll-comparison.md](../../docs/business-journey-2026-10-29/payroll-comparison.md)；[src/modules/hr/payroll-windows/comparison.ts](../../src/modules/hr/payroll-windows/comparison.ts)；[tests/hr-payroll-comparison.test.ts](../../tests/hr-payroll-comparison.test.ts)；[src/modules/hr/payroll-windows/packed-select.ts](../../src/modules/hr/payroll-windows/packed-select.ts)；[docs/business-journey-2026-10-29/payroll-comparison-d1-test.log](../../docs/business-journey-2026-10-29/payroll-comparison-d1-test.log)；[migrations/d1/0042_leave_source_month_assignment.sql](../../migrations/d1/0042_leave_source_month_assignment.sql)；[tests/hr-leave-source-month-migration.test.ts](../../tests/hr-leave-source-month-migration.test.ts)；[tests/hr-leave-source-approval-candidate.test.ts](../../tests/hr-leave-source-approval-candidate.test.ts)；[docs/business-journey-2026-10-29/leave-source-month-sqlite-frozen.log](../../docs/business-journey-2026-10-29/leave-source-month-sqlite-frozen.log)；[docs/business-journey-2026-10-29/leave-source-month-d1-frozen.log](../../docs/business-journey-2026-10-29/leave-source-month-d1-frozen.log)；[docs/requirements-acceptance-2026-10-29/migration-0043-evidence.md](../../docs/requirements-acceptance-2026-10-29/migration-0043-evidence.md)

**补充检查表来源：** W3:T13:R019；表行编号及要求文本一致（忽略空白）；表中来源：S12。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-019"></a>

## PAY-019 · 存在缺口

**要求：** CPF按当期SC或PR身份及适用规则计算，保留OW AW TW基数和舍入；外籍非PR不照抄截图CPF扣款。

**角色入口：** 无法定算薪/申报专用入口

**本轮结论与边界：** 未发现根据SC/PR身份、年龄、OW/AW/TW和生效版本自动计算的完整 CPF 引擎；不将工资普通扣减冒充该功能。

**证据：** [src/modules/hr/payroll-settlement/math.ts](../../src/modules/hr/payroll-settlement/math.ts)；[src/modules/hr/core/company.ts:59](../../src/modules/hr/core/company.ts#L59)

**补充检查表来源：** W3:T13:R020；表行编号及要求文本一致（忽略空白）；表中来源：S20 S21。

**原始需求关联：** ORI-053, ORI-096。

<a id="pay-020"></a>

## PAY-020 · 存在缺口

**要求：** SDL按适用范围包含外国员工，保留单人计算及公司汇总舍入；不能沿用原需求只限本地人的描述。

**角色入口：** 无法定算薪/申报专用入口

**本轮结论与边界：** 未发现 SDL 适用范围、上下限、舍入与来源版本的完整法定计算引擎；本条不作法律结论。

**证据：** [src/modules/hr/payroll-settlement/math.ts](../../src/modules/hr/payroll-settlement/math.ts)

**补充检查表来源：** W3:T13:R021；表行编号及要求文本一致（忽略空白）；表中来源：原需 S19。

**原始需求关联：** ORI-054, ORI-096。

<a id="pay-021"></a>

## PAY-021 · 存在缺口

**要求：** FWL及其他法定雇主成本与员工扣款分账；不能用任意工资项目把禁止转嫁的费用扣给工人。

**角色入口：** 无法定算薪/申报专用入口

**本轮结论与边界：** 未找到完整 FWL 雇主成本独立账本及禁止向员工转嫁的专门守卫；普通扣款检查不足以证明。

**证据：** [src/modules/hr/payroll-settlement/policy-validation.ts](../../src/modules/hr/payroll-settlement/policy-validation.ts)

**补充检查表来源：** W3:T13:R022；表行编号及要求文本一致（忽略空白）；表中来源：S19。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-022"></a>

## PAY-022 · 存在缺口

**要求：** 宿舍及其他扣款记录依据、适用限制、同意和必要通知；不能简单用所有扣款不超过50%代替完整规则。

**角色入口：** 无法定算薪/申报专用入口；/hr → 人员 → 档案/雇佣/资料

**本轮结论与边界：** 普通扣款配置不等于按类别记录适用依据、同意、通知和限制；未找到完整闭环。

**证据：** [src/modules/hr/payroll-settlement/policy-validation.ts](../../src/modules/hr/payroll-settlement/policy-validation.ts)

**补充检查表来源：** W3:T13:R023；表行编号及要求文本一致（忽略空白）；表中来源：S18。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-023"></a>

## PAY-023 · 存在缺口

**要求：** 多次发薪及两账户现金支票分配有规则、生效期和舍入处理；所有分配之和等于该次应付，余额不漏发或超发。

**角色入口：** /hr → 财务 → 工资/预支/付款；银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 正式预支接口只允许按批准金额一次全额发放，即使已经审批也拒绝部分发放；分次预支为未公开的测试候选。手工登记工资支持多次付款，但银行批次按当前未预留的全部应付余额生成单一账户指令；两银行账户/现金/支票的规则分摊、生效期及尾差处理尚未实现和验收。 新增无副作用的分摊计算候选，按整数分和显式尾差优先级计算并校验有效期；尚无公开接口、账户核验、余额预留或付款闭环，不能用于实际发薪。 新增内部真实工资余额与已确认账户的只读预览候选，SQLite/D1 测试权限、租户、余额和并发预留；未接入公开 API、页面或付款，预览可能在返回后过期。 银行付款网页现提供单次只读分配试算（一个确认银行账户、现金与支票），隔离浏览器与 SQLite/D1 路由测试通过；不保存规则、不预留或付款，双账户及完整执行对账仍未实现。 新增每名员工两个独立复核的收款账户及双账户只读试算；隔离 SQLite/D1 回归、迁移和工资批准快照测试通过，网页合成数据试算不产生付款或预留。正式银行批次仍只预留全部余额到主账户，不支持保存规则或实际多渠道分配；旧版本及生产迁移须按升级说明停机切换。 新网页制单时固定勾选时的工资和主账户版本，服务端复核后才建立批次；隔离 SQLite/D1 验证账户变更并重确认后的旧请求被拒。旧客户端仍可省略版本，必须停用旧页面，强制版本门控未完成。 后续公开银行批次 HTTP 入口现强制收款版本，旧客户端请求被拒；内部直接服务仍兼容旧参数，其他入口若新增须强制校验。 隔离中文网页补验已选工资的账户变更并复核：刷新后提交清除旧选择、无预留；重新核对选择后可创建未导出测试批次。实际多渠道执行仍未完成。 现新增已确认账户的单笔部分银行指令，可分别预留、导出、登记银行结果和取消；隔离 SQLite/D1 覆盖两账户、现金混用、余额并发及租户权限。网页提供单笔入口，但不保存或自动执行规则，不保证多渠道原子分配；含报销工资仍受整笔限制，真实银行和 Android 未验。 新增按租户员工保存分配规则及生效日期，修改保留版本并校验账户版本及日期重叠；隔离数据库覆盖并发、权限、历史、损坏和迁移。规则暂不能自动加载试算或执行付款，不能认定完整闭环。 现可按已保存规则的当前版本进行只读试算，按保存的尾差优先级计算并核查规则、日期、账户、工资和权限；返回后仍可能过期，尚无规则审批或多渠道原子执行。 新增不占款的分配草稿及取消历史，隔离 SQLite/D1 和中文网页验证未产生付款或预留；规则审批、多渠道原子执行、实际银行与 Android 仍未验。工资不再批准时网页不能选择该工资取消草稿，需补入口。 现有独立未取消草稿列表，工资作废后仍可在网页取消；隔离数据库与中文网页验证，网页使用直接修改测试状态模拟作废；超过 100 条未取消草稿需补分页。 已在隔离 SQLite/D1 通过真实工资作废服务测试草稿可见、取消、作废后拒绝重建及并发；网页实际发起作废尚未端到端复验。 隔离中文网页已补测管理员从工作台正常作废未付款工资，返回银行页面查看并取消草稿；发现并修复同一浏览器页面切换旧缓存。其他设备实时同步、规则审批和多渠道执行仍未验。 新增未取消草稿分页，SQLite/D1 以 101 条同时间记录验证稳定翻页、取消与租户隔离；隔离中文网页翻至第三页取消后可返回上一页。旧接口和单笔工资取消历史仍有 100 条上限。 单笔工资的取消历史新增分页，当前草稿单独读取；101 条合成历史在隔离 SQLite/D1 和中文网页跨三页验证并取消当前草稿，未产生付款或改变预留。旧接口仍有限额，实际多渠道执行仍未实现。 银行导出完整回归在隔离 SQLite 与 D1 各 55 项通过、8 项默认关闭试验测试跳过；单独启用测试开关后所选试验测试各 10 项通过，不代表真实银行或开放试验功能。 2026-11-04 修复单员工付款分配草稿读取失败仍显示缓存金额：模拟 HTTP 的组件测试验证重新读取中、403 后隐藏当前及历史草稿，并可重试成功；缓存仍在浏览器内存，不代表真实撤权竞态、其他页面或生产已验收。 2026-11-04 规则重新读取中或失败时现隐藏并作废旧付款分配试算，重新读取成功后须重新试算；模拟组件测试覆盖 403、重试及迟到的旧试算响应，未验证真实浏览器或多会话撤权。 2026-11-04 隔离中文网页对合成工资完成分配试算、重新进入页面后遇代理注入规则 403、重试及重新试算；数据库确认无预留、付款或草稿。页签切换未触发同页后台刷新，已有预览遇 403 仍仅组件模拟，真实撤权和生产未验。

**证据：** [src/blocks/hr/bank-export-workspace/open-split-plans.tsx](../../src/blocks/hr/bank-export-workspace/open-split-plans.tsx)；[src/modules/hr/bank-export/split-plan-draft.ts](../../src/modules/hr/bank-export/split-plan-draft.ts)；[src/blocks/hr/bank-export-workspace/split-plan-drafts.tsx](../../src/blocks/hr/bank-export-workspace/split-plan-drafts.tsx)；[migrations/d1/0067_payroll_split_plan_drafts.sql](../../migrations/d1/0067_payroll_split_plan_drafts.sql)；[tests/hr-payroll-split-plan-draft-migration.test.ts](../../tests/hr-payroll-split-plan-draft-migration.test.ts)；[tests/hr-operations.test.ts](../../tests/hr-operations.test.ts)；[src/modules/hr/operations/advance-commands.ts](../../src/modules/hr/operations/advance-commands.ts)；[src/modules/hr/bank-export/service.ts](../../src/modules/hr/bank-export/service.ts)；[src/config/db/hr-bank-export-schema.ts](../../src/config/db/hr-bank-export-schema.ts)；[docs/requirements-acceptance-2026-10-29/advance-partial-integration-gap.md](../../docs/requirements-acceptance-2026-10-29/advance-partial-integration-gap.md)；[docs/requirements-acceptance-2026-10-29/payroll-payment-split-candidate-20261103.md](../../docs/requirements-acceptance-2026-10-29/payroll-payment-split-candidate-20261103.md)；[src/modules/hr/operations/payment-split-preview.ts](../../src/modules/hr/operations/payment-split-preview.ts)；[tests/hr-payroll-payment-split-preview.test.ts](../../tests/hr-payroll-payment-split-preview.test.ts)；[src/modules/hr/bank-export/payment-split-candidate.ts](../../src/modules/hr/bank-export/payment-split-candidate.ts)；[tests/hr-bank-export.test.ts](../../tests/hr-bank-export.test.ts)；[src/blocks/hr/bank-export-workspace/split-preview.tsx](../../src/blocks/hr/bank-export-workspace/split-preview.tsx)；[src/routes/api/hr/bank-exports.ts](../../src/routes/api/hr/bank-exports.ts)；[migrations/d1/0065_bank_beneficiary_slots.sql](../../migrations/d1/0065_bank_beneficiary_slots.sql)；[tests/hr-bank-beneficiary-slots-migration.test.ts](../../tests/hr-bank-beneficiary-slots-migration.test.ts)；[tests/hr-payroll-settlement.test.ts](../../tests/hr-payroll-settlement.test.ts)；[src/modules/hr/bank-export/split-rule.ts](../../src/modules/hr/bank-export/split-rule.ts)；[src/blocks/hr/bank-export-workspace/split-rule-editor.tsx](../../src/blocks/hr/bank-export-workspace/split-rule-editor.tsx)；[migrations/d1/0066_payroll_split_rules.sql](../../migrations/d1/0066_payroll_split_rules.sql)；[tests/hr-payroll-split-rule-migration.test.ts](../../tests/hr-payroll-split-rule-migration.test.ts)；[src/modules/hr/bank-export/saved-split-preview.ts](../../src/modules/hr/bank-export/saved-split-preview.ts)；[src/blocks/hr/bank-export-workspace/saved-split-preview.tsx](../../src/blocks/hr/bank-export-workspace/saved-split-preview.tsx)；[docs/requirements-acceptance-2026-10-29/split-plan-history-pagination.md](../../docs/requirements-acceptance-2026-10-29/split-plan-history-pagination.md)；[docs/requirements-acceptance-2026-10-29/split-plan-history-pagination.md](../../docs/requirements-acceptance-2026-10-29/split-plan-history-pagination.md)；[tests/hr-split-plan-access-refresh.test.tsx](../../tests/hr-split-plan-access-refresh.test.tsx)；[tests/hr-saved-split-preview-access.test.tsx](../../tests/hr-saved-split-preview-access.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/split-rule-refresh-web-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/split-rule-refresh-web-20261104.json)；[docs/requirements-acceptance-2026-10-29/evidence/split-rule-refresh-web-20261104.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/split-rule-refresh-web-20261104.log.txt)

**补充检查表来源：** W3:T13:R024；表行编号及要求文本一致（忽略空白）；表中来源：S25。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-024"></a>

## PAY-024 · 存在缺口

**要求：** 工资Excel导入先映射预览及逐行报错，确认后写入；相同批次重复导入不重复工资或覆盖已锁定记录。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** 已提供需工资写入与财务查看权限的 XLSX 只读预览、字段映射、逐行问题和员工匹配；日期检查区分已登记窗口重叠与无可靠窗口的未知覆盖，旧客户端带日期请求拒绝。虚构 SQLite、本地 D1、模拟页面及部分桌面浏览器流程已测；确认写入、写入时重检与冲突保护、合同和币种校验、跨批去重及并发保护仍未实现，不能作为完整工资导入验收。 修正检查工作表时隐藏行值仍返回的问题，合成 XLSX 的接口测试在 SQLite 和本地 D1 验证隐藏值清空、可见表头保留；未覆盖全部 Excel 特性及真实浏览器。 候选预览也不再使用隐藏行、列或工作表的值；隐藏行接口测试确认金额为空且不匹配员工。 2026-11-10 隔离 HTTP 处理器复现上传期间会话被撤销后仍返回检查结果；现返回前原子检查会话与权限。SQLite 和本地 D1 各 9 项相关测试通过，包括文件检查及员工匹配两种模式的会话撤销注入；真实网络、浏览器和生产并发未验。此修复不补齐实际导入写入。 2026-11-10 重新查看 S16，只能确认存在 Excel 导入入口，无法据截图推断导入语义。SQLite／本地 D1 合成工资预览证明将已含月薪的收入总额作为额外收入会从 SGD 3,000 增至 SGD 6,000；未创建工资。导入用途与项目口径待确认，写入仍未实现。

**证据：** [docs/requirements-acceptance-2026-10-29/payroll-import-candidates.md](../../docs/requirements-acceptance-2026-10-29/payroll-import-candidates.md)；[src/modules/hr/payroll-import/company-preview.ts](../../src/modules/hr/payroll-import/company-preview.ts)；[src/server/hr/payroll-import-http.ts](../../src/server/hr/payroll-import-http.ts)；[src/blocks/hr/payroll-settlement/import-preview.tsx](../../src/blocks/hr/payroll-settlement/import-preview.tsx)；[tests/hr-payroll-import-company-preview.test.ts](../../tests/hr-payroll-import-company-preview.test.ts)；[tests/hr-payroll-import-web-interaction.test.tsx](../../tests/hr-payroll-import-web-interaction.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-import-inherited-styles-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-import-inherited-styles-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-import-web-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-import-web-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-import-browser-20261102.jpg](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-import-browser-20261102.jpg)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-import-revoked-20261102.jpg](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-import-revoked-20261102.jpg)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-import-history-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-import-history-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-import-history-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-import-history-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-import-history-20261103.jpg](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-import-history-20261103.jpg)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-import-history-detail-20261103.jpg](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-import-history-detail-20261103.jpg)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-import-coverage-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-import-coverage-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-import-coverage-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-import-coverage-d1-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-import-unknown-coverage-sqlite-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-import-unknown-coverage-sqlite-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-import-unknown-coverage-d1-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-import-unknown-coverage-d1-20261103.log.txt)；[tests/hr-payroll-settlement.test.ts](../../tests/hr-payroll-settlement.test.ts)

**补充检查表来源：** W3:T13:R025；表行编号及要求文本一致（忽略空白）；表中来源：S16。

**原始需求关联：** 无直接对应的原始要求。

<a id="pay-025"></a>

## PAY-025 · 部分验证

**要求：** 工资计算可展开输入、费率、规则版本、来源和人工调整理由；当前金额快照不等于已有完整法定算薪引擎。

**角色入口：** 工资结算 → 政策/来源/预览/批准/发布/详情；工资更正 → 原单/预览/独立批准/发布/资金历史

**本轮结论与边界：** 来源工资的输入/费率快照、独立审批和来源变化保护经隔离服务测试；不是完整法定引擎或客户数据验收。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-tests-20261029.tap)；[tests/hr-payroll-settlement.test.ts:170](../../tests/hr-payroll-settlement.test.ts#L170)；[tests/hr-payroll-settlement.test.ts:241](../../tests/hr-payroll-settlement.test.ts#L241)

**补充检查表来源：** W3:T13:R026；表行编号及要求文本一致（忽略空白）；表中来源：S18 S19。

**原始需求关联：** ORI-055。

<a id="cost-001"></a>

## COST-001 · 存在缺口

**要求：** 按项目、工作组、工作、人员和日期汇总正常及各档加班小时，支持逐层展开与小计。

**角色入口：** 无完整成本/工资比较报表；仅/hr概览和明细

**本轮结论与边界：** 当前工时数量可按日期和工地组织；未找到项目→工作组→工作→人员逐级小计报表，原图 S30/S31 提供对照。 对照 S30/S31 后确认现有工地及合并加班并非项目层级和倍率档；工资舍入反例表明按工地独立重算可能导致小计不等于冻结工资。 新增未接入业务的分摊算法审阅候选，针对完整且已验证的冻结来源按精确比例分配并保持金额合计；缺失归属或来源总额不一致会拒绝。并非项目报表，业务尾差规则、来源可靠性和实际产品流程仍待确定。 审阅候选现可与独立工资计算行核对金额、费率及完整来源键，包括零金额来源；不核验实际数据库快照、项目历史归属、月度累计舍入或更正链，仍未接入报表。 独立项目、工作组和工作层级的未部署存储候选在 SQLite/本地 D1 隔离库检查跨租户外键、不可改父级、禁止删除替换及版本递增；人员/工时归属、有效期、权限、审计和界面仍未实现。 当前暂按工作组可在同公司多个项目复用调整候选模型；独立关联及各项目工作在 SQLite/本地 D1 验证跨公司约束和防替换，业务规则仍待确认，尚未接入产品。 新增独立项目目录及公司配置页，支持工作组复用、八语言名称、版本、权限与审计；隔离 SQLite/D1 服务、迁移及合成 HTTP 验证通过。生产未迁移，网页真实交互、人员与工时归属、成本报表及导出仍未完成。 已接入已批准工时的人工分钟归属，尚未形成项目成本报表或工资分摊；浏览器真实流程和 Android 尚未验收。

2026-11-04：用户确认工作组可由同公司多个项目共用，先前规则待确认的说明已过时。编辑共享组时网页提示已加载的关联项目及修改影响，组件测试通过；隔离 SQLite HTTP 样例验证两个项目共用、归档后保留关联及旧工作、阻止新增启用工作，员工和跨公司写入拒绝。真实网页交互、完整成本报表与生产数据仍未验收。 2026-11-04 隔离中文网页以管理员创建两个项目并关联同一工作组，编辑时提示两个受影响项目，改名并刷新后两条关联显示更新。重复关联曾误报成员权限变化；已区分数据库守卫并增加明确重复提示，SQLite/本地 D1 与本地化资源测试通过。完整成本报表及真实公司数据仍未验收。 修复后使用新生产构建在同一隔离中文网页重试，明确提示已关联且未新增记录；查询合成库确认同一工作组版本 2 关联两个不同项目。其他语言的真实浏览器视觉尚未验收。 2026-11-04 隔离实际 HTTP 补验跨项目共用工作组：主管提交工时、人事审批后，人事将同一工时 180/120 分钟归属到共用工作组下的两个项目工作；更名后历史分配快照不变，员工和主管越权拒绝。合成 SQLite 数据，不代表工资金额、网页/安卓完整交互或生产验收。 2026-11-04 隔离简体中文网页补验：两个项目共用工作组的 180/120 分钟调整为 170/130 并保存、关闭重读；归档共享组后发现历史选项只显示工作名，现改为显示历史项目/组/工作并提示移除或替换。网页归档组后确认两个项目可区分、保存被阻止；移除两项后保存 300 分钟未分配，合成数据库保留上一修订的 170/130 快照。未覆盖真实公司、其他语言视觉、安卓或工资成本金额。 2026-11-04 隔离简体中文网页补验替换：为两个项目配置同一个备用工作组及各自的工作，归档原共享组后逐项替换；180/120 分钟不变，保存并重开一致。合成 SQLite 核对新修订和原修订分别保存新、旧项目层级。仅管理员、单租户、合成数据；非真实成本金额或 Android 验收。 2026-11-04 工作组编辑提示关联清单可能过期，当前无已加载关联时也提示；隔离中文网页验证两个项目共用及第三个项目关联后刷新显示。编辑表单仍保留刷新前的值和版本，依赖服务端版本检查；非事务快照，真实公司、安卓及其他语言未验。 2026-11-04 目录编辑刷新后若记录版本变化或消失，保留草稿、提示并禁用保存；隔离组件测试和中文网页验证工作组由第 4 版变第 5 版后旧输入保留、取消重开读取最新值。测试使用同一合成管理员的独立服务命令；最终并发仍由服务端版本检查，真实多用户、其他语言和生产未验。 2026-11-04 目录的新建或编辑草稿切换记录类型、编辑其他记录及取消编辑前增加放弃确认；模拟组件测试覆盖拒绝后保留、确认后切换及无修改直接切换。后续增加应用内导航、工作区切换事件及关闭网页的草稿离开保护；模拟组件和路由测试覆盖取消、确认、保存不确定及 beforeunload。隔离 Chrome 侧栏跳转检测到确认框，取消后仍处于设置页，但控制通道超时，未确认草稿内容，也未完成确认离开、公司切换或关闭网页的真实浏览器验收。草稿未持久化，浏览器可能抑制关闭提示；其他语言待母语审校。 2026-11-05 项目目录 HTTP 读取、保存及幂等回执增加会话事务守卫；SQLite 和本地 D1 合成 HTTP 受控交错验证共享组保存前撤销会话时无变更、审计或回执，重新登录同键重试一次生效，读取及回执也拒绝失效会话。该验证不覆盖真实公司、所有并发、安卓或成本报表。 2026-11-05 项目目录保存增加同步防重，组件测试验证同一轮快速重复提交只发一次请求；隔离网页显示共享组关联三个项目及离开提示，但确认框后控制通道超时，未验证取消后草稿保留。完整成本报表与真实数据未验。 2026-11-05 项目工时归属保存增加同步防重；React 钩子测试验证同一轮重复触发仅执行一次，首个模拟请求结束后可继续操作。未做浏览器双击或真实网络验证，金额及报表仍未实现。 2026-11-05 工时管理新增只读项目数量汇总，按项目、共享工作组、工作、人员和日期显示已批准分钟及小计，单列未分配、排除过期归属；超过 500 条拒绝并要求缩小范围。SQLite/D1 测试及隔离中文网页的 180/120 分钟两项目样例通过；不包含倍率档、金额、工资成本、跨页导出及真实生产数据。 2026-11-05 修复同页归属保存后汇总保留旧值：隔离中文网页复测保存后自动刷新，服务已提交但代理返回 502 时隐藏旧汇总、重试原请求后刷新；只读库确认未产生重复修订。状态仅在当前浏览器内存，跨标签、重启、真实网络及生产未验。 汇总显示带本地时区偏移的读取时间；八语言格式单元测试通过，其他语言视觉和母语审校仍待完成。 2026-11-05 项目归属新增本机回执核对：保存前仅存身份哈希及随机编号；隔离中文网页中保存后模拟 502，新标签核对已提交回执，原页面重试后无重复修订。此前仅存页面内存的限制已部分缓解；存储清理、换设备、真实断网和生产仍未验，缺失回执不等于失败。 2026-11-05 项目工时汇总显示同租户人员档案中的当前姓名和工号，并标明并非历史身份；SQLite 与本地 D1 回归覆盖人员读取和读取期间身份变化，隔离中文网页核对两个项目各 150 分钟。新版网页模拟旧接口缺少身份及异常字段时提示身份未经核实；真实旧服务升级、其他语言视觉、生产及金额口径仍未验证。 2026-11-05 用户已明确项目成本金额的目标口径为员工工资成本；截图本身不能证明此口径。固定月薪、其他工资项目及扣款的具体归属、舍入、更正与缺失来源处理尚待明确或实现，不能把确认口径视为已有金额报表。 用户另确认无法直接归属项目的固定工资先列为未分配，再由 HR 手工指定项目；不自动按工时比例分摊。手工分配尚未实现。 2026-11-05 固定工资网页新版保存可在回执未确认时安全取消；隔离管理员和授权 HR 中文网页模拟迟到请求，取消后服务拒绝且未产生分配；保存先成功时同键重试仅一条分配。旧提醒不能安全取消，真实断网、多设备、混合版本、安卓及生产未验。 2026-11-05: saved zero normal-minute allocation is correctly classified unallocated, not partial; SQLite/D1 synthetic service test covers saved empty allocation and full allocation, overtime-only is unit tested. No project pay allocation or browser/production acceptance. Chinese synthetic SQLite browser: saved empty allocation displayed unallocated; browser-injected contradictory old-style state rejected; finance, employee and foreign-tenant admin received 403. Allocation was saved via HTTP; actual old server, Android, production and project wage cost remain unverified. 2026-11-05: SQLite/D1 actual services and a Chinese synthetic browser also confirm assigning overtime alone leaves all normal minutes unallocated; allocation saved by HTTP. No real employees, Android or project wage cost acceptance. 2026-11-05: internal candidate binds an approved current regular payroll window and excludes adjustment lineage; SQLite/D1 synthetic tests exercise changed head, dates, version and correction. Not connected to allocation, summary, Web, Android or production. 2026-11-05: scoped HR can manually allocate fixed salary for current approved uncorrected regular windows; versioned picker distinguishes date ranges. Synthetic SQLite/D1 and Chinese browser tested. Fixed summary explicitly excludes windows; corrections, replacement payrolls, other currencies, full wage cost and production remain incomplete. 2026-11-05: versioned partial summary includes eligible approved SGD regular windows by posting month, with assigned/unassigned conservation; corrected windows excluded. Synthetic SQLite/D1 and Chinese HR browser tests cover two windows and injected changes. Other pay, corrections, production and full wage costs remain incomplete. 2026-11-05: real approved revaluations exclude original standalone and window fixed salaries from current project allocation and summary; retained allocations are not currently viewable there. SQLite/D1 real-service controlled races and synthetic Chinese browser verified; corrected allocation and complete wage cost remain unsupported. 2026-11-05 最新：用户确认项目金额以员工工资成本为口径；固定工资先列未分配，由获专项权限的 HR 手工指定。已审核独立工资及符合条件的常规工资窗口，可按单张工资单预览普通工时和标准加班的项目金额，按冻结工资行分配并核对未分配；窗口显示月度累计舍入调整。工资更正前最后一次固定工资归属可只读查看，已更正工资排除当前预览。此前“不可查看”“未计算普通工时工资”和“窗口未纳入”的叙述是更早状态。预览依赖当前工时归属，不是关账或完整成本报表；复杂加班、其他工资项目、更正后项目归属、跨员工和层级汇总、跨页导出、真实生产及 Android 仍未验收。项目余数相同时按编号排序；与未分配余数相同时暂按未分配优先，用户尚未确认此细节。 2026-11-05 后续：已审核独立或常规窗口工资的单条普通工时／标准加班工资行，可按项目展开工作组、工作和日期，并核对各级金额及未分配；共用工作组在不同项目下分别计算。SQLite/D1 合成真实服务及中文网页有定向证据。此为单员工、单工资行的当前归属快照，不是跨员工多级成本报表；固定工资仍仅手工分配到项目，复杂加班、更正后归属、分页导出、关账、Android 和生产验收仍有缺口。 2026-11-10 未接入业务的工资分摊候选修复按来源先舍入造成项目合计随来源拆分变化：现先按项目精确比例及编号分配，再分配项目内来源；合成反例、负数及独立模型通过。此候选仍非生产报表，不处理未分配同余数或完整工资成本。 2026-11-10 项目工时筛选从 SQLite ASCII 大小写转换改为 JavaScript 小写匹配，最终事务校验包含未命中者的相关身份集合；隔离 SQLite／本地 D1 及合成 HTTP 覆盖重音字符与读取中变更。超过 10,000 个相关人员或工地拒绝截断；不是完整 Unicode 区域搜索，也未验真实浏览器、安卓和生产容量。 2026-11-10 隔离中文网页验证重音姓名和工地组合筛选、变更隐藏旧结果及普通员工入口和接口拒绝；工时由夹具直接写入为已批准，非登记审批动线。修正过时的八语言说明，重新构建后在中文网页复测；真实数据、安卓、其他语言与生产未验。

**证据：** [src/blocks/hr/tenant-templates/project-cost-catalog.tsx](../../src/blocks/hr/tenant-templates/project-cost-catalog.tsx)；[src/modules/hr/project-cost/catalog.ts](../../src/modules/hr/project-cost/catalog.ts)；[src/routes/api/hr/project-cost-catalog.ts](../../src/routes/api/hr/project-cost-catalog.ts)；[migrations/d1/0068_project_cost_catalog.sql](../../migrations/d1/0068_project_cost_catalog.sql)；[tests/hr-project-cost-catalog.test.ts](../../tests/hr-project-cost-catalog.test.ts)；[tests/hr-project-cost-catalog-migration.test.ts](../../tests/hr-project-cost-catalog-migration.test.ts)；[tests/hr-project-cost-catalog-ui.test.tsx](../../tests/hr-project-cost-catalog-ui.test.tsx)；[tests/manual/hr-project-cost-catalog-http.mjs](../../tests/manual/hr-project-cost-catalog-http.mjs)；[src/modules/hr/work-quantities/source-data.ts:332](../../src/modules/hr/work-quantities/source-data.ts#L332)；[docs/requirements-acceptance-2026-10-29/screenshots-review.md](../../docs/requirements-acceptance-2026-10-29/screenshots-review.md)；[docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md](../../docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md)；[src/modules/hr/project-cost/candidate-allocation.ts](../../src/modules/hr/project-cost/candidate-allocation.ts)；[tests/hr-project-cost-candidate-allocation.test.ts](../../tests/hr-project-cost-candidate-allocation.test.ts)；[src/modules/hr/project-cost/candidate-payroll-line.ts](../../src/modules/hr/project-cost/candidate-payroll-line.ts)；[tests/hr-project-cost-candidate-payroll-line.test.ts](../../tests/hr-project-cost-candidate-payroll-line.test.ts)；[migrations/candidates/project_cost_catalog_review.sql](../../migrations/candidates/project_cost_catalog_review.sql)；[tests/hr-project-cost-catalog-candidate.test.ts](../../tests/hr-project-cost-catalog-candidate.test.ts)；[tests/manual/hr-project-cost-shared-http.mjs](../../tests/manual/hr-project-cost-shared-http.mjs)；[docs/requirements-acceptance-2026-10-29/evidence/project-cost-shared-web-impact-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/project-cost-shared-web-impact-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/project-cost-shared-web-duplicate-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/project-cost-shared-web-duplicate-20261104.png)；[tests/manual/hr-project-time-allocation-http.mjs](../../tests/manual/hr-project-time-allocation-http.mjs)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-shared-two-projects-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-shared-two-projects-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-archived-shared-group-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-archived-shared-group-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-unassigned-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-unassigned-20261104.png)；[tests/hr-project-time-dirty.test.ts](../../tests/hr-project-time-dirty.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-replace-archived-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-replace-archived-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/shared-group-warning-web-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/shared-group-warning-web-20261104.json)；[tests/hr-project-cost-stale-edit.test.tsx](../../tests/hr-project-cost-stale-edit.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/shared-group-stale-edit-web-20261104.json](../../docs/requirements-acceptance-2026-10-29/evidence/shared-group-stale-edit-web-20261104.json)；[tests/hr-project-cost-draft-switch.test.tsx](../../tests/hr-project-cost-draft-switch.test.tsx)；[tests/hr-project-cost-navigation.test.tsx](../../tests/hr-project-cost-navigation.test.tsx)；[tests/hr-project-cost-double-submit.test.tsx](../../tests/hr-project-cost-double-submit.test.tsx)；[tests/hr-project-time-single-flight.test.tsx](../../tests/hr-project-time-single-flight.test.tsx)；[src/routes/api/hr/project-time-quantities.ts](../../src/routes/api/hr/project-time-quantities.ts)；[src/modules/hr/project-cost/time-allocation.ts](../../src/modules/hr/project-cost/time-allocation.ts)；[src/blocks/hr/workspace/project-time-quantities.tsx](../../src/blocks/hr/workspace/project-time-quantities.tsx)；[tests/hr-project-time-subtotals.test.ts](../../tests/hr-project-time-subtotals.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-quantities-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-quantities-web-20261105.json)；[tests/hr-project-time-report-cache.test.tsx](../../tests/hr-project-time-report-cache.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-report-refresh-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-report-refresh-20261105.json)；[tests/hr-project-time-report-date.test.ts](../../tests/hr-project-time-report-date.test.ts)；[src/routes/api/hr/project-time-receipt.ts](../../src/routes/api/hr/project-time-receipt.ts)；[tests/hr-project-time-recovery-storage.test.ts](../../tests/hr-project-time-recovery-storage.test.ts)；[tests/hr-project-time-recovery-ui.test.tsx](../../tests/hr-project-time-recovery-ui.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-receipt-recovery-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-receipt-recovery-20261105.json)；[src/blocks/hr/workspace/project-time-person-identity.ts](../../src/blocks/hr/workspace/project-time-person-identity.ts)；[tests/hr-project-time-allocation.test.ts](../../tests/hr-project-time-allocation.test.ts)；[tests/hr-project-time-person-label.test.tsx](../../tests/hr-project-time-person-label.test.tsx)；[tests/browser/hr-project-time-person.driver.js](../../tests/browser/hr-project-time-person.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-person-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-person-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-identity-legacy-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-identity-legacy-web-20261105.json)；[tests/browser/hr-project-salary-v2-cancel.driver.js](../../tests/browser/hr-project-salary-v2-cancel.driver.js)；[tests/browser/hr-project-salary-v2-hr-cancel.driver.js](../../tests/browser/hr-project-salary-v2-hr-cancel.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-v2-cancel-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-v2-cancel-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-v2-hr-cancel-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-v2-hr-cancel-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-v2-commit-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-v2-commit-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-unallocated-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-unallocated-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-ui-guard-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-ui-guard-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-overtime-only-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-overtime-only-web-20261105.json)；[src/modules/hr/project-cost/salary-window-source.ts](../../src/modules/hr/project-cost/salary-window-source.ts)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-browser-release-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-browser-release-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-summary-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-summary-browser-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-summary-final2-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-summary-final2-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-real-correction-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-real-correction-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-real-correction-browser-retry-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-real-correction-browser-retry-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-history-final-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-history-final-browser-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-wage-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-wage-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-window-wage-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-window-wage-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-overtime-wage-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-overtime-wage-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-overtime-window-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-overtime-window-browser-20261105.json)；[src/modules/hr/project-cost/canonical-time-readiness.ts](../../src/modules/hr/project-cost/canonical-time-readiness.ts)；[src/blocks/hr/payroll-settlement/normal-project-wage.tsx](../../src/blocks/hr/payroll-settlement/normal-project-wage.tsx)；[src/modules/hr/project-cost/hierarchical-wage.ts](../../src/modules/hr/project-cost/hierarchical-wage.ts)；[src/lib/hr-project-wage-hierarchy.ts](../../src/lib/hr-project-wage-hierarchy.ts)；[docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-window-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-window-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-unicode-web-20261110.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-unicode-web-20261110.json)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/cost-rounding-safety.log`

**补充检查表来源：** W3:T14:R002；表行编号及要求文本一致（忽略空白）；表中来源：S30 S31。

**原始需求关联：** 无直接对应的原始要求。

<a id="cost-002"></a>

## COST-002 · 部分验证

**要求：** 同一人跨工地工时计入实际工作段所在项目；按历史生效费率计价，不依当前工地回填。

**角色入口：** 无完整成本/工资比较报表；仅/hr概览和明细；/hr → 工时；主管工作台 → 工时；工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** 数量来源按日期工地聚合、工资源有费率；尚无证据证明跨工地工作段按项目及历史费率汇总为成本。 工时数量来源现覆盖父日期外实际请假片段并在写入时重验集合；这不是项目成本和历史费率验收。 工时片段归属审阅候选使用现有工资时间分配结果，验证区间与扣减、标记缺失分配及跨月实际日期；它未验证数据库快照完整性、租户或项目归属，也不能推断倍率及金额，未接入产品。 隔离 SQLite 与本地 D1 中从真实批准工资按页读取跨月夜班冻结片段，经虚构项目归属候选后核对正常分钟与合成政策工资，员工管理范围及跨租户读取被拒。归属未持久化，也不证明生产项目成本报表。 修复工资明细读取期间撤回并重发仍可能返回旧读取结果的并发缺口；员工读取末尾核对发布版本、工资快照和访问资格，管理端校验工资版本。SQLite/本地 D1 受控交错回归通过；不同分页请求并非单一事务，报表仍须固定和核验快照。 新增已批准工时人工归属和不可变历史：按项目工作记录正常/加班分钟，余量明确未分配，来源变化标记过期。隔离 SQLite 与本地 D1 验证租户、权限撤销、并发及迁移；此功能不记录精确时段、不自动计算金额，也未接入工资冻结或成本报表。 在新建隔离库使用实际 HTTP：主管录入并提交，HR 审批，管理员归属并读回未分配余量；重复请求、旧版本及员工权限拒绝已检查。未验证网页实际点击或 Android。 使用独立新测试库复跑，HR 可更新归属，主管读取被拒绝。 管理员在隔离浏览器实测读取已审批工时、修改归属、重开读回及超额禁用；修复超额说明和保存成功提示，并验证继续编辑会清除旧提示。仅简体中文管理员视图，其他角色网页、语言和安卓仍未完整验收。 隔离浏览器简体中文角色实测：HR 可修改保存并显示余量；主管在负责工地的已审核工时卡片不显示项目归属入口，与其服务端读取被拒一致。其他角色网页、语言和安卓仍未完整验收。 项目归属弹窗关闭前检测未保存修改；隔离中文浏览器确认无修改可关闭、修改后弹出确认；测试通道处理确认框时超时，取消后保留和确认后关闭尚未完成浏览器复测。 修复项目归属读取中另一人新建或修改归属时可能返回旧值的问题；SQLite 与本地 D1 交错测试验证返回冲突及重读最新版本。此检查不保证最终校验后数据不再变化，也未建立跨页项目报表快照。 补充反例：人工归属允许一条工时分给两个工作，但现有冻结片段候选只允许一个片段对应一个工作；使用工资分片函数验证两种分配对同一片段会被拒，缺失归属不会显示为完整。仍需真实时段拆分、冻结来源和更正链。 增加未接入产品的片段拆分核对候选：人工声明区间和扣减后类别分钟，检测越界、重叠、超额、缺失及跨期，并与冻结数量对账；数量相符不能证明区间、类别、身份或项目真实。未实现持久化、权限、金额、报表或端到端流程。 2026-11-04 隔离中文网页验证修改项目分配后关闭确认：取消保留 220 分钟草稿，确认放弃后重新打开为已保存的 210 分钟；合成库当前修订仍为 5。新增未保存时的 beforeunload 请求及组件监听启停测试；刷新确认在自动化通道中未能可靠观察，应用内切页、公司切换和草稿持久化仍未覆盖。 2026-11-04 用户确认共享工作组后，在隔离 SQLite 和本地 D1 补测同一已批准工时分配到两个项目下同一工作组的不同工作：正常及加班分钟分别保留，工作组改名后历史归属快照不变，其他租户不得读取。此为服务层合成数据，不是金额报表、精确时段、网页或安卓验收。 2026-11-04 项目归属弹窗补充应用路由离开保护：有未保存修改时确认是否放弃；保存中或结果未知时阻止应用路由跳转，页面卸载也请求浏览器提醒。使用 React 测试渲染器和 TanStack 内存历史验证取消、确认、保存锁及清洁状态；首次测试因无 document 跳过路由拦截、补上模拟 document 后因缺少位置对象失败，模拟语言环境后通过。未验证真实浏览器后退、公司状态切换、刷新确认、进程退出或未知结果跨刷新恢复。 2026-11-04 补充公司选择、首页菜单状态切换与共享侧栏退出的草稿检查；取消时阻止操作，保存中或结果未知时不允许这些操作。组件测试通过事件分发覆盖取消、确认和锁定，尚未验证真实网页完整交互、其他非路由状态切换、强制会话变化及浏览器后退。 2026-11-04 使用最新生产构建和隔离合成数据库的网页复查：管理员打开已审核工时，把未保存草稿从 210 改为 220 分钟；点击关闭时通道报告出现放弃确认。确认框处理后浏览器自动化连接超时，取消操作和后退保护未能验证。只读查询隔离数据库显示当前仍为第 5 次已保存修订；不代表生产数据或其他导航方式已验收。 2026-11-04 隔离实际 HTTP 补验跨项目共用工作组：主管提交工时、人事审批后，人事将同一工时 180/120 分钟归属到共用工作组下的两个项目工作；更名后历史分配快照不变，员工和主管越权拒绝。合成 SQLite 数据，不代表工资金额、网页/安卓完整交互或生产验收。 2026-11-04 隔离简体中文网页补验：两个项目共用工作组的 180/120 分钟调整为 170/130 并保存、关闭重读；归档共享组后发现历史选项只显示工作名，现改为显示历史项目/组/工作并提示移除或替换。网页归档组后确认两个项目可区分、保存被阻止；移除两项后保存 300 分钟未分配，合成数据库保留上一修订的 170/130 快照。未覆盖真实公司、其他语言视觉、安卓或工资成本金额。 2026-11-04 隔离简体中文网页补验替换：为两个项目配置同一个备用工作组及各自的工作，归档原共享组后逐项替换；180/120 分钟不变，保存并重开一致。合成 SQLite 核对新修订和原修订分别保存新、旧项目层级。仅管理员、单租户、合成数据；非真实成本金额或 Android 验收。 2026-11-05: project time allocation HTTP reads, writes and receipt replays now recheck the server-derived session in the atomic guard. Synthetic SQLite and local D1 HTTP tests revoke sessions before that guard; writes leave no allocation, audit or receipt, and retry after login commits once. This does not establish real-user, all-concurrency, Android or monetary cost reporting acceptance. 2026-11-05 固定工资网页新版保存可在回执未确认时安全取消；隔离管理员和授权 HR 中文网页模拟迟到请求，取消后服务拒绝且未产生分配；保存先成功时同键重试仅一条分配。旧提醒不能安全取消，真实断网、多设备、混合版本、安卓及生产未验。

**证据：** [src/modules/hr/work-quantities/source-data.ts:332](../../src/modules/hr/work-quantities/source-data.ts#L332)；[src/modules/hr/payroll-settlement/source-quantities.ts](../../src/modules/hr/payroll-settlement/source-quantities.ts)；[docs/requirements-acceptance-2026-10-29/quantity-leave-overflow-guard.md](../../docs/requirements-acceptance-2026-10-29/quantity-leave-overflow-guard.md)；[src/modules/hr/project-cost/candidate-time-attribution.ts](../../src/modules/hr/project-cost/candidate-time-attribution.ts)；[tests/hr-project-cost-candidate-time-attribution.test.ts](../../tests/hr-project-cost-candidate-time-attribution.test.ts)；[tests/hr-payroll-settlement.test.ts](../../tests/hr-payroll-settlement.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/payroll-section-publication-race-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/payroll-section-publication-race-20261103.json)；[src/modules/hr/payroll-settlement/read-sections.ts](../../src/modules/hr/payroll-settlement/read-sections.ts)；[tests/hr-payroll-windows.test.ts](../../tests/hr-payroll-windows.test.ts)；[src/modules/hr/project-cost/time-allocation.ts](../../src/modules/hr/project-cost/time-allocation.ts)；[src/blocks/hr/workspace/project-time-allocation.tsx](../../src/blocks/hr/workspace/project-time-allocation.tsx)；[src/routes/api/hr/project-time-allocation.ts](../../src/routes/api/hr/project-time-allocation.ts)；[migrations/d1/0069_project_time_allocation.sql](../../migrations/d1/0069_project_time_allocation.sql)；[tests/hr-project-time-allocation.test.ts](../../tests/hr-project-time-allocation.test.ts)；[tests/hr-project-time-migration.test.ts](../../tests/hr-project-time-migration.test.ts)；[tests/manual/setup-project-time-http.ts](../../tests/manual/setup-project-time-http.ts)；[tests/manual/run-project-time-http.mjs](../../tests/manual/run-project-time-http.mjs)；[tests/manual/hr-project-time-allocation-http.mjs](../../tests/manual/hr-project-time-allocation-http.mjs)；[tests/hr-project-time-dirty.test.ts](../../tests/hr-project-time-dirty.test.ts)；[tests/hr-project-cost-split-source-gap.test.ts](../../tests/hr-project-cost-split-source-gap.test.ts)；[src/modules/hr/project-cost/candidate-split-time.ts](../../src/modules/hr/project-cost/candidate-split-time.ts)；[tests/hr-project-cost-candidate-split-time.test.ts](../../tests/hr-project-cost-candidate-split-time.test.ts)；[tests/hr-project-time-before-unload.test.tsx](../../tests/hr-project-time-before-unload.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-cancel-close-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-cancel-close-20261104.png)；[tests/hr-project-time-navigation.test.tsx](../../tests/hr-project-time-navigation.test.tsx)；[src/blocks/hr/workspace/draft-navigation.ts](../../src/blocks/hr/workspace/draft-navigation.ts)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-shared-two-projects-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-shared-two-projects-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-archived-shared-group-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-archived-shared-group-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-unassigned-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-unassigned-20261104.png)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-replace-archived-20261104.png](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-replace-archived-20261104.png)；[tests/browser/hr-project-salary-v2-cancel.driver.js](../../tests/browser/hr-project-salary-v2-cancel.driver.js)；[tests/browser/hr-project-salary-v2-hr-cancel.driver.js](../../tests/browser/hr-project-salary-v2-hr-cancel.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-v2-cancel-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-v2-cancel-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-v2-hr-cancel-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-v2-hr-cancel-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-v2-commit-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-v2-commit-web-20261105.json)

**补充检查表来源：** W3:T14:R003；表行编号及要求文本一致（忽略空白）；表中来源：S30 S31。

**原始需求关联：** 无直接对应的原始要求。

<a id="cost-003"></a>

## COST-003 · 存在缺口

**要求：** 正常及加班小时乘对应单价可追溯，每人工作组项目小计与公司合计一致；明确小数小时和时分的换算。

**角色入口：** 无完整成本/工资比较报表；仅/hr概览和明细；工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** 工资计算可处理来源及金额；项目/工作组/公司逐级成本小计报表与一致性证据缺失。 对照 S30/S31 后确认现有工地及合并加班并非项目层级和倍率档；工资舍入反例表明按工地独立重算可能导致小计不等于冻结工资。 新增未接入业务的分摊算法审阅候选，针对完整且已验证的冻结来源按精确比例分配并保持金额合计；缺失归属或来源总额不一致会拒绝。并非项目报表，业务尾差规则、来源可靠性和实际产品流程仍待确定。 审阅候选现可与独立工资计算行核对金额、费率及完整来源键，包括零金额来源；不核验实际数据库快照、项目历史归属、月度累计舍入或更正链，仍未接入报表。 2026-11-05 合成 canonical 汇总工时工资经独立审核后，实际服务保存工时来源及非零月薪，但无冻结时间片；候选标记无时间片及未完整归属，而非宣称零成本。SQLite/D1 定向测试通过；固定月薪、缺失来源和更正的业务分摊尚未确定，不是正式项目报表。 2026-11-05 用户已明确项目成本金额的目标口径为员工工资成本；截图本身不能证明此口径。固定月薪、其他工资项目及扣款的具体归属、舍入、更正与缺失来源处理尚待明确或实现，不能把确认口径视为已有金额报表。 用户另确认无法直接归属项目的固定工资先列为未分配，再由 HR 手工指定项目；不自动按工时比例分摊。手工分配尚未实现。 2026-11-05 补充：固定月薪人工归属现已覆盖独立已审核来源工资的网页及服务端，默认未分配，允许分配至同公司多个项目；隔离中文浏览器和 SQLite/D1 定向测试通过。先前“手工分配尚未实现”仅为历史状态。工资窗口、更正链、其他工资组成、完整成本汇总及生产仍未完成。 2026-11-05 权限纠正：默认 HR 缺少固定工资分配要求的 finance.read 和 payroll.write，现有租户角色设置不能把角色范围外权限加给 HR；隔离浏览器验证财务可操作、HR 和员工及另一租户被拒绝，同公司管理员不能核对他人回执。此前“HR 可获授权”的表述不成立；按用户要求让 HR 操作仍是缺口。 2026-11-05 补充：默认关闭的 HR 固定工资项目分配专项权限已实现，管理员网页可开启和撤销，HR 接口访问不包含普通工资管理；隔离 SQLite/D1 及合成中文浏览器通过。HR 查找工资和操作分配的网页入口仍未实现，完整成本报表及生产未验收。 2026-11-05 HR 网页可按月份与姓名或工号查找已审核独立新元工资并分配固定工资；合成中文网页验证搜索、保存及撤权清除，SQLite/D1 验证分页与名称变化。此前缺少 HR 入口的说明已过时；其他货币、工资窗口、调整链、其他工资组成和完整成本汇总仍未完成。 2026-11-05 新增固定月薪项目部分汇总：新元独立已审核工资按项目、已分配及未分配核对；隔离 SQLite/D1 和合成中文网页通过，并对待确认保存、撤权及结果变更作保护。该功能不包括其他工资、调整、工资窗口及其他货币，单月超过 200 张已审核工资单拒绝，完整工资成本报表仍未完成。 2026-11-05 普通工时工资的内部来源核对候选可识别正常分钟的已分配、未分配、过期及复杂时间片；SQLite/D1 用已审核合成按小时工资和人工归属验证，但未验证权限与原子读取、可复核冻结工资行金额，未接入报表或计算项目工资成本金额。跨项目尾差、历史冻结、加班和调整仍待解决。 2026-11-05：普通工时来源核对已接入受限工资详情，服务复核冻结声明、当前工时和项目归属；SQLite/D1 定向测试及隔离中文网页验证，复杂调整仍不支持。查询时快照不证明人工填报真实性，也不产生项目工资金额。固定工资先全部未分配，由有专项授权的 HR 人工指定项目，不按工时自动分摊；完整项目工资成本仍有缺口。 2026-11-05: saved zero normal-minute allocation is correctly classified unallocated, not partial; SQLite/D1 synthetic service test covers saved empty allocation and full allocation, overtime-only is unit tested. No project pay allocation or browser/production acceptance. Chinese synthetic SQLite browser: saved empty allocation displayed unallocated; browser-injected contradictory old-style state rejected; finance, employee and foreign-tenant admin received 403. Allocation was saved via HTTP; actual old server, Android, production and project wage cost remain unverified. 2026-11-05: SQLite/D1 actual services and a Chinese synthetic browser also confirm assigning overtime alone leaves all normal minutes unallocated; allocation saved by HTTP. No real employees, Android or project wage cost acceptance. 2026-11-05: internal candidate binds an approved current regular payroll window and excludes adjustment lineage; SQLite/D1 synthetic tests exercise changed head, dates, version and correction. Not connected to allocation, summary, Web, Android or production. 2026-11-05: scoped HR can manually allocate fixed salary for current approved uncorrected regular windows; versioned picker distinguishes date ranges. Synthetic SQLite/D1 and Chinese browser tested. Fixed summary explicitly excludes windows; corrections, replacement payrolls, other currencies, full wage cost and production remain incomplete. 2026-11-05: versioned partial summary includes eligible approved SGD regular windows by posting month, with assigned/unassigned conservation; corrected windows excluded. Synthetic SQLite/D1 and Chinese HR browser tests cover two windows and injected changes. Other pay, corrections, production and full wage costs remain incomplete. 2026-11-05: real approved revaluations exclude original standalone and window fixed salaries from current project allocation and summary; retained allocations are not currently viewable there. SQLite/D1 real-service controlled races and synthetic Chinese browser verified; corrected allocation and complete wage cost remain unsupported. 2026-11-05 最新：用户确认项目金额以员工工资成本为口径；固定工资先列未分配，由获专项权限的 HR 手工指定。已审核独立工资及符合条件的常规工资窗口，可按单张工资单预览普通工时和标准加班的项目金额，按冻结工资行分配并核对未分配；窗口显示月度累计舍入调整。工资更正前最后一次固定工资归属可只读查看，已更正工资排除当前预览。此前“不可查看”“未计算普通工时工资”和“窗口未纳入”的叙述是更早状态。预览依赖当前工时归属，不是关账或完整成本报表；复杂加班、其他工资项目、更正后项目归属、跨员工和层级汇总、跨页导出、真实生产及 Android 仍未验收。项目余数相同时按编号排序；与未分配余数相同时暂按未分配优先，用户尚未确认此细节。 2026-11-05 后续：已审核独立或常规窗口工资的单条普通工时／标准加班工资行，可按项目展开工作组、工作和日期，并核对各级金额及未分配；共用工作组在不同项目下分别计算。SQLite/D1 合成真实服务及中文网页有定向证据。此为单员工、单工资行的当前归属快照，不是跨员工多级成本报表；固定工资仍仅手工分配到项目，复杂加班、更正后归属、分页导出、关账、Android 和生产验收仍有缺口。 2026-11-09 新增普通工时及标准加班跨工资部分汇总和网页预览，SQLite/D1 合成测试及中文网页验证金额、权限和篡改响应拒绝；固定工资是独立查询，不支持的工资会令整个预览不可用。真实企业、多语言视觉、Android、完整成本与关账仍未验收。 同日新增固定工资与普通工时、标准加班的内部联合预览候选，两个部分在返回前一并复核；SQLite/D1 以两名员工及20张工资验证部分金额和容量边界。候选后续已接入网页和只读HTTP，隔离中文浏览器验证合成固定及工时工资、金额篡改和角色边界；其他收入、更正、复杂加班及完整关账仍未完成。 2026-11-09 本地D1绑定计数发现20张无加班工资的联合预览原需469次调用；增加无加班行的最终守卫并跳过重复读取后样例为249次，仍高于官方免费套餐单请求额度。两张混合工资的进程内HTTP样例为44次；线上环境及更大规模仍待验证。 后续增加按工资记录编号分段查看联合部分预览，隔离测试覆盖21张工资、跨段导航和所选集合变化；每段为独立查询，不能相加作为最终月报，完整月度快照仍未完成。 2026-11-09：普通工时工资的独立整数模型补测 140 组金额与两项目/未分配分钟组合，验证最大余数、项目编号顺序、当前未分配优先口径及分配总额；SQLite 与本地 D1 另复测两人固定工资和工时工资联合预览、权限与来源变化拒绝。未分配与项目等余数的最终口径仍待确认；测试不代表完整成本或关账。 2026-11-10 隔离 SQLite 和本地 D1 以三张合成已审核工资、同一三页测试候选链同时核对固定工资、普通工时及加班的项目和未分配金额；候选仍仅供测试，不是完整月报或生产功能。 后续本地 D1 三页测试记录约 100 次绑定调用；运行时观察到的 HR 来源表均至少有候选版本触发器，但 SQL 表名提取是启发式、只覆盖此合成路径，不证明全部依赖或生产限额。 2026-11-10 隔离项目工资汇总候选新增逐段及累计应发对账，单独保留未纳入固定、普通工时及标准加班口径的其他应发金额；合成 SQLite/D1 样例包含报销，验证部分工资与排除金额合计等于工资单应发。该功能仍仅在测试门禁下，无生产报表或关账，不将报销自动当作工资成本。 2026-11-10 固定工资及联合预览会显示同一项目已保存的全部不同名称快照，避免只提示名称变化却无法核对；组件渲染验证中文翻译、缺失翻译回退及特殊字符转义。工时部分目前仍只有项目编号，真实浏览器、其他语言视觉和完整成本报告未验。 2026-11-10 后续：工时工资和联合预览支持显式请求项目名称快照，保存时的名称及翻译随工时归属返回；旧请求仍为原格式，新网页拒绝缺少版本声明的响应。隔离 SQLite/D1 验证金额与历史名称，隔离中文网页在项目更名后显示已保存的旧名称及金额。使用合成数据及临时会话，其他语言视觉、母语、真实公司、生产容量和完整成本报告仍未验。此前“工时部分只有项目编号”为历史状态。 2026-11-10 未接入业务的工资分摊候选修复按来源先舍入造成项目合计随来源拆分变化：现先按项目精确比例及编号分配，再分配项目内来源；合成反例、负数及独立模型通过。此候选仍非生产报表，不处理未分配同余数或完整工资成本。 2026-11-10 跨页测试候选保留工时项目历史名称及翻译并校验编号；隔离 SQLite/D1 两页真实工资服务样例与三工资合成场景通过。候选令牌升级，旧测试令牌须重开；仍未开放正式月报、生产关账或安卓。 2026-11-10 修复测试候选版本触发器对已删除公司孤立工地的清理和重新归属阻断；完整迁移结构的隔离 SQLite/D1 验证删除、转入有效公司及拒绝无效目标，同时保持普通修改版本守卫。仍未制定历史孤立数据修复策略或生产迁移。 2026-11-10 后续：隔离测试发现跨租户替换工资计算行可能绕过旧公司测试候选的版本标记；候选增加跨租户冲突拒绝，SQLite/D1 及实际工资服务跨页故障注入通过。正式月报仍未开放，触发器覆盖、生产迁移与规模未完成。另修复固定、工时和联合预览数据相关错误在会话撤销后的信息暴露，隔离 SQLite/D1 和 HTTP 交错测试通过；新增权限核查的生产性能仍未验。

**证据：** [tests/browser/hr-project-time-labels.driver.js](../../tests/browser/hr-project-time-labels.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-labels-web-20261110.png](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-labels-web-20261110.png)；[docs/requirements-acceptance-2026-10-29/evidence/project-combined-time-labels-web-20261110.png](../../docs/requirements-acceptance-2026-10-29/evidence/project-combined-time-labels-web-20261110.png)；[tests/hr-project-time-wage-summary-ui.test.ts](../../tests/hr-project-time-wage-summary-ui.test.ts)；[src/blocks/hr/workspace/project-snapshot-labels.tsx](../../src/blocks/hr/workspace/project-snapshot-labels.tsx)；[tests/hr-project-salary-ui.test.tsx](../../tests/hr-project-salary-ui.test.tsx)；[tests/hr-project-canonical-time-evidence.test.ts](../../tests/hr-project-canonical-time-evidence.test.ts)；[src/modules/hr/payroll-settlement/math.ts](../../src/modules/hr/payroll-settlement/math.ts)；[src/modules/hr/work-quantities/source-data.ts:332](../../src/modules/hr/work-quantities/source-data.ts#L332)；[docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md](../../docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md)；[src/modules/hr/project-cost/candidate-allocation.ts](../../src/modules/hr/project-cost/candidate-allocation.ts)；[tests/hr-project-cost-candidate-allocation.test.ts](../../tests/hr-project-cost-candidate-allocation.test.ts)；[src/modules/hr/project-cost/candidate-payroll-line.ts](../../src/modules/hr/project-cost/candidate-payroll-line.ts)；[tests/hr-project-cost-candidate-payroll-line.test.ts](../../tests/hr-project-cost-candidate-payroll-line.test.ts)；[tests/hr-payroll-settlement.test.ts](../../tests/hr-payroll-settlement.test.ts)；[src/modules/hr/project-cost/canonical-time-readiness.ts](../../src/modules/hr/project-cost/canonical-time-readiness.ts)；[src/routes/api/hr/project-normal-time-readiness.ts](../../src/routes/api/hr/project-normal-time-readiness.ts)；[src/blocks/hr/payroll-settlement/normal-time-readiness.tsx](../../src/blocks/hr/payroll-settlement/normal-time-readiness.tsx)；[tests/browser/hr-normal-time-readiness.driver.js](../../tests/browser/hr-normal-time-readiness.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-readiness-sqlite-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-readiness-sqlite-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-readiness-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-readiness-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-readiness-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-readiness-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-unallocated-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-unallocated-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-ui-guard-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-ui-guard-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-overtime-only-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-overtime-only-web-20261105.json)；[src/modules/hr/project-cost/salary-window-source.ts](../../src/modules/hr/project-cost/salary-window-source.ts)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-browser-release-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-browser-release-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-summary-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-summary-browser-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-summary-final2-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-summary-final2-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-real-correction-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-real-correction-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-real-correction-browser-retry-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-real-correction-browser-retry-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-history-final-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-history-final-browser-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-wage-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-wage-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-window-wage-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-window-wage-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-overtime-wage-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-overtime-wage-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-overtime-window-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-overtime-window-browser-20261105.json)；[src/blocks/hr/payroll-settlement/normal-project-wage.tsx](../../src/blocks/hr/payroll-settlement/normal-project-wage.tsx)；[src/modules/hr/project-cost/hierarchical-wage.ts](../../src/modules/hr/project-cost/hierarchical-wage.ts)；[src/lib/hr-project-wage-hierarchy.ts](../../src/lib/hr-project-wage-hierarchy.ts)；[docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-window-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-window-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-20261105.json)；[docs/requirements-acceptance-2026-10-29/project-time-wage-summary-candidate-20261109.md](../../docs/requirements-acceptance-2026-10-29/project-time-wage-summary-candidate-20261109.md)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-summary-web-20261109.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-summary-web-20261109.json)；[docs/requirements-acceptance-2026-10-29/project-combined-wage-candidate-20261109.md](../../docs/requirements-acceptance-2026-10-29/project-combined-wage-candidate-20261109.md)；[docs/requirements-acceptance-2026-10-29/evidence/project-combined-web-20261109.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-combined-web-20261109.json)；[docs/requirements-acceptance-2026-10-29/project-wage-d1-capacity-20261109.md](../../docs/requirements-acceptance-2026-10-29/project-wage-d1-capacity-20261109.md)；[docs/requirements-acceptance-2026-10-29/project-wage-pages-20261109.md](../../docs/requirements-acceptance-2026-10-29/project-wage-pages-20261109.md)；[docs/requirements-acceptance-2026-10-29/project-wage-revision-candidate-20261109.md](../../docs/requirements-acceptance-2026-10-29/project-wage-revision-candidate-20261109.md)；[tests/hr-project-chain-projects.test.ts](../../tests/hr-project-chain-projects.test.ts)；[tests/hr-project-wage-revision-candidate.test.ts](../../tests/hr-project-wage-revision-candidate.test.ts)；[tests/hr-project-trigger-manifest.test.ts](../../tests/hr-project-trigger-manifest.test.ts)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/cost-rounding-safety.log`

**补充检查表来源：** W3:T14:R004；表行编号及要求文本一致（忽略空白）；表中来源：S30。

**原始需求关联：** 无直接对应的原始要求。

<a id="cost-004"></a>

## COST-004 · 存在缺口

**要求：** 工资成本、雇主法定成本、其他分摊和客户收费分别保存；不能用客户收费单价改掉员工工资。

**角色入口：** 无完整成本/工资比较报表；仅/hr概览和明细；无法定算薪/申报专用入口

**本轮结论与边界：** 未找到工资、雇主法定成本、其他分摊和客户收费独立成本账本及避免客户价影响员工工资的完整业务。 对照 S30/S31 后确认现有工地及合并加班并非项目层级和倍率档；工资舍入反例表明按工地独立重算可能导致小计不等于冻结工资。 2026-11-05 用户已明确项目成本金额的目标口径为员工工资成本；截图本身不能证明此口径。固定月薪、其他工资项目及扣款的具体归属、舍入、更正与缺失来源处理尚待明确或实现，不能把确认口径视为已有金额报表。 用户另确认无法直接归属项目的固定工资先列为未分配，再由 HR 手工指定项目；不自动按工时比例分摊。手工分配尚未实现。 2026-11-05 补充：固定月薪人工归属现已覆盖独立已审核来源工资的网页及服务端，默认未分配，允许分配至同公司多个项目；隔离中文浏览器和 SQLite/D1 定向测试通过。先前“手工分配尚未实现”仅为历史状态。工资窗口、更正链、其他工资组成、完整成本汇总及生产仍未完成。 2026-11-05 权限纠正：默认 HR 缺少固定工资分配要求的 finance.read 和 payroll.write，现有租户角色设置不能把角色范围外权限加给 HR；隔离浏览器验证财务可操作、HR 和员工及另一租户被拒绝，同公司管理员不能核对他人回执。此前“HR 可获授权”的表述不成立；按用户要求让 HR 操作仍是缺口。 2026-11-05 补充：默认关闭的 HR 固定工资项目分配专项权限已实现，管理员网页可开启和撤销，HR 接口访问不包含普通工资管理；隔离 SQLite/D1 及合成中文浏览器通过。HR 查找工资和操作分配的网页入口仍未实现，完整成本报表及生产未验收。 2026-11-05 HR 网页可按月份与姓名或工号查找已审核独立新元工资并分配固定工资；合成中文网页验证搜索、保存及撤权清除，SQLite/D1 验证分页与名称变化。此前缺少 HR 入口的说明已过时；其他货币、工资窗口、调整链、其他工资组成和完整成本汇总仍未完成。 2026-11-05 新增固定月薪项目部分汇总：新元独立已审核工资按项目、已分配及未分配核对；隔离 SQLite/D1 和合成中文网页通过，并对待确认保存、撤权及结果变更作保护。该功能不包括其他工资、调整、工资窗口及其他货币，单月超过 200 张已审核工资单拒绝，完整工资成本报表仍未完成。 2026-11-05 普通工时工资的内部来源核对候选可识别正常分钟的已分配、未分配、过期及复杂时间片；SQLite/D1 用已审核合成按小时工资和人工归属验证，但未验证权限与原子读取、可复核冻结工资行金额，未接入报表或计算项目工资成本金额。跨项目尾差、历史冻结、加班和调整仍待解决。 2026-11-05：普通工时来源核对已接入受限工资详情，服务复核冻结声明、当前工时和项目归属；SQLite/D1 定向测试及隔离中文网页验证，复杂调整仍不支持。查询时快照不证明人工填报真实性，也不产生项目工资金额。固定工资先全部未分配，由有专项授权的 HR 人工指定项目，不按工时自动分摊；完整项目工资成本仍有缺口。 2026-11-05 最新：用户确认项目金额以员工工资成本为口径；固定工资先列未分配，由获专项权限的 HR 手工指定。已审核独立工资及符合条件的常规工资窗口，可按单张工资单预览普通工时和标准加班的项目金额，按冻结工资行分配并核对未分配；窗口显示月度累计舍入调整。工资更正前最后一次固定工资归属可只读查看，已更正工资排除当前预览。此前“不可查看”“未计算普通工时工资”和“窗口未纳入”的叙述是更早状态。预览依赖当前工时归属，不是关账或完整成本报表；复杂加班、其他工资项目、更正后项目归属、跨员工和层级汇总、跨页导出、真实生产及 Android 仍未验收。项目余数相同时按编号排序；与未分配余数相同时暂按未分配优先，用户尚未确认此细节。 2026-11-05 后续：已审核独立或常规窗口工资的单条普通工时／标准加班工资行，可按项目展开工作组、工作和日期，并核对各级金额及未分配；共用工作组在不同项目下分别计算。SQLite/D1 合成真实服务及中文网页有定向证据。此为单员工、单工资行的当前归属快照，不是跨员工多级成本报表；固定工资仍仅手工分配到项目，复杂加班、更正后归属、分页导出、关账、Android 和生产验收仍有缺口。

**证据：** [src/modules/hr/payroll-settlement/math.ts](../../src/modules/hr/payroll-settlement/math.ts)；[src/modules/hr/work-quantities/source-data.ts:332](../../src/modules/hr/work-quantities/source-data.ts#L332)；[docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md](../../docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md)；[src/modules/hr/project-cost/canonical-time-readiness.ts](../../src/modules/hr/project-cost/canonical-time-readiness.ts)；[src/routes/api/hr/project-normal-time-readiness.ts](../../src/routes/api/hr/project-normal-time-readiness.ts)；[src/blocks/hr/payroll-settlement/normal-time-readiness.tsx](../../src/blocks/hr/payroll-settlement/normal-time-readiness.tsx)；[tests/browser/hr-normal-time-readiness.driver.js](../../tests/browser/hr-normal-time-readiness.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-readiness-sqlite-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-readiness-sqlite-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-readiness-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-readiness-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-readiness-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-readiness-web-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-history-final-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-history-final-browser-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-wage-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-wage-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-window-wage-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-window-wage-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-overtime-wage-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-overtime-wage-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-overtime-window-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-overtime-window-browser-20261105.json)；[src/blocks/hr/payroll-settlement/normal-project-wage.tsx](../../src/blocks/hr/payroll-settlement/normal-project-wage.tsx)；[src/modules/hr/project-cost/hierarchical-wage.ts](../../src/modules/hr/project-cost/hierarchical-wage.ts)；[src/lib/hr-project-wage-hierarchy.ts](../../src/lib/hr-project-wage-hierarchy.ts)；[docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-window-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-window-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-20261105.json)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/cost-rounding-safety.log`

**补充检查表来源：** W3:T14:R005；表行编号及要求文本一致（忽略空白）；表中来源：S31。

**原始需求关联：** 无直接对应的原始要求。

<a id="cost-005"></a>

## COST-005 · 存在缺口

**要求：** 长报表支持期间、人员、工地筛选，导出带生成时间、口径、版本和连续页码，跨页不遗漏小计。

**角色入口：** 无完整成本/工资比较报表；仅/hr概览和明细

**本轮结论与边界：** 当前代码有日期工地来源；未找到专用成本报表的完整筛选、版本、分页和跨页小计导出。 2026-11-05 项目工时数量汇总新增员工姓名/工号和工地当前名称的包含筛选，并保留日期筛选与 500 条上限；SQLite/D1 定向及单租户合成中文网页验证。名称匹配遵循 SQLite 大小写规则，历史名称、完整成本金额、跨页小计、导出和历史版本仍缺失。 2026-11-05 工时数量汇总可导出当前有界查询的 CSV，含筛选、时间、小计、明细、未分配和过期来源；单元及隔离中文浏览器样例通过。它不是工资成本或关账报表，没有跨页打印页码，Excel 和生产未验。 2026-11-05: scoped HR can manually allocate fixed salary for current approved uncorrected regular windows; versioned picker distinguishes date ranges. Synthetic SQLite/D1 and Chinese browser tested. Fixed summary explicitly excludes windows; corrections, replacement payrolls, other currencies, full wage cost and production remain incomplete. 2026-11-05: versioned partial summary includes eligible approved SGD regular windows by posting month, with assigned/unassigned conservation; corrected windows excluded. Synthetic SQLite/D1 and Chinese HR browser tests cover two windows and injected changes. Other pay, corrections, production and full wage costs remain incomplete. 2026-11-05: real approved revaluations exclude original standalone and window fixed salaries from current project allocation and summary; retained allocations are not currently viewable there. SQLite/D1 real-service controlled races and synthetic Chinese browser verified; corrected allocation and complete wage cost remain unsupported. 2026-11-05 最新：用户确认项目金额以员工工资成本为口径；固定工资先列未分配，由获专项权限的 HR 手工指定。已审核独立工资及符合条件的常规工资窗口，可按单张工资单预览普通工时和标准加班的项目金额，按冻结工资行分配并核对未分配；窗口显示月度累计舍入调整。工资更正前最后一次固定工资归属可只读查看，已更正工资排除当前预览。此前“不可查看”“未计算普通工时工资”和“窗口未纳入”的叙述是更早状态。预览依赖当前工时归属，不是关账或完整成本报表；复杂加班、其他工资项目、更正后项目归属、跨员工和层级汇总、跨页导出、真实生产及 Android 仍未验收。项目余数相同时按编号排序；与未分配余数相同时暂按未分配优先，用户尚未确认此细节。 2026-11-05 后续：已审核独立或常规窗口工资的单条普通工时／标准加班工资行，可按项目展开工作组、工作和日期，并核对各级金额及未分配；共用工作组在不同项目下分别计算。SQLite/D1 合成真实服务及中文网页有定向证据。此为单员工、单工资行的当前归属快照，不是跨员工多级成本报表；固定工资仍仅手工分配到项目，复杂加班、更正后归属、分页导出、关账、Android 和生产验收仍有缺口。 2026-11-10 项目工时筛选从 SQLite ASCII 大小写转换改为 JavaScript 小写匹配，最终事务校验包含未命中者的相关身份集合；隔离 SQLite／本地 D1 及合成 HTTP 覆盖重音字符与读取中变更。超过 10,000 个相关人员或工地拒绝截断；不是完整 Unicode 区域搜索，也未验真实浏览器、安卓和生产容量。 2026-11-10 隔离中文网页验证重音姓名和工地组合筛选、变更隐藏旧结果及普通员工入口和接口拒绝；工时由夹具直接写入为已批准，非登记审批动线。修正过时的八语言说明，重新构建后在中文网页复测；真实数据、安卓、其他语言与生产未验。 2026-11-10 项目工时查询的员工姓名、工号及地点筛选在匹配前对输入与候选值做 NFKC 和小写转换，兼容组合重音与全角字符，不修改档案；隔离 SQLite 和本地 D1 各 5 项测试通过，覆盖筛选、租户范围及查询中名字变化。首次 D1 测试在准备合成公司时连接重置，调整测试加载顺序后通过；D1 日志关闭 Node 警告。NFKC 不是完整 Unicode case folding、音译或去重音；未测真实浏览器、安卓、真实数据及生产性能。

**证据：** [src/modules/hr/work-quantities/source-data.ts:332](../../src/modules/hr/work-quantities/source-data.ts#L332)；[docs/requirements-acceptance-2026-10-29/screenshots-review.md](../../docs/requirements-acceptance-2026-10-29/screenshots-review.md)；[src/modules/hr/project-cost/time-allocation.ts](../../src/modules/hr/project-cost/time-allocation.ts)；[src/routes/api/hr/project-time-quantities.ts](../../src/routes/api/hr/project-time-quantities.ts)；[src/blocks/hr/workspace/project-time-quantities.tsx](../../src/blocks/hr/workspace/project-time-quantities.tsx)；[tests/hr-project-time-allocation.test.ts](../../tests/hr-project-time-allocation.test.ts)；[tests/browser/hr-project-time-filters.driver.js](../../tests/browser/hr-project-time-filters.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-filters-sqlite-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-filters-sqlite-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-filters-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-filters-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-filters-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-filters-web-20261105.json)；[src/blocks/hr/workspace/project-time-csv.ts](../../src/blocks/hr/workspace/project-time-csv.ts)；[tests/hr-project-time-csv.test.ts](../../tests/hr-project-time-csv.test.ts)；[tests/browser/hr-project-time-csv.driver.js](../../tests/browser/hr-project-time-csv.driver.js)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-csv-unit-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-csv-unit-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-csv-web-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-csv-web-20261105.json)；[src/modules/hr/project-cost/salary-window-source.ts](../../src/modules/hr/project-cost/salary-window-source.ts)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-browser-release-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-browser-release-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-summary-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-summary-browser-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-summary-final2-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-salary-window-summary-final2-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-real-correction-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-real-correction-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-real-correction-browser-retry-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-real-correction-browser-retry-20261105.json)；[docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md](../../docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md)；[docs/requirements-acceptance-2026-10-29/evidence/project-history-final-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-history-final-browser-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-normal-wage-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-normal-wage-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-window-wage-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-window-wage-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-overtime-wage-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-overtime-wage-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-overtime-window-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-overtime-window-browser-20261105.json)；[src/modules/hr/project-cost/canonical-time-readiness.ts](../../src/modules/hr/project-cost/canonical-time-readiness.ts)；[src/blocks/hr/payroll-settlement/normal-project-wage.tsx](../../src/blocks/hr/payroll-settlement/normal-project-wage.tsx)；[src/modules/hr/project-cost/hierarchical-wage.ts](../../src/modules/hr/project-cost/hierarchical-wage.ts)；[src/lib/hr-project-wage-hierarchy.ts](../../src/lib/hr-project-wage-hierarchy.ts)；[docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-window-final-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-window-final-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-wage-hierarchy-final-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-time-unicode-web-20261110.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-time-unicode-web-20261110.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-search-nfkc-sqlite-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-search-nfkc-sqlite-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/project-search-nfkc-d1-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-search-nfkc-d1-20261110.log.txt)

**补充检查表来源：** W3:T14:R006；表行编号及要求文本一致（忽略空白）；表中来源：S30。

**原始需求关联：** 无直接对应的原始要求。

<a id="cost-006"></a>

## COST-006 · 存在缺口

**要求：** 批准数据和未批准估算可分开查询；工资冲正后用调整链反映成本变化，不把旧报表改成无法复核的结果。

**角色入口：** 无完整成本/工资比较报表；仅/hr概览和明细；工资更正 → 原单/预览/独立批准/发布/资金历史

**本轮结论与边界：** 工资更正服务存在，但没有证据证明批准/估算分离的项目成本投影及历史报告版本。 2026-11-05 最新：工资经独立审批更正后，原固定工资归属不计入当前汇总；授权人员可只读查看更正前最后一次保存的项目、金额和未分配，原记录保留。SQLite/D1 真实更正服务及隔离中文网页有定向证据。这只是原工资分配快照，不是更正后的项目成本投影、完整历史报告版本或关账结果；这些仍未实现。

**证据：** [src/modules/hr/payroll-adjustments/commands.ts](../../src/modules/hr/payroll-adjustments/commands.ts)；[src/modules/hr/work-quantities/source-data.ts:332](../../src/modules/hr/work-quantities/source-data.ts#L332)；[docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md](../../docs/requirements-acceptance-2026-10-29/project-cost-source-audit.md)；[src/modules/hr/project-cost/salary-allocation.ts](../../src/modules/hr/project-cost/salary-allocation.ts)；[docs/requirements-acceptance-2026-10-29/evidence/project-history-final-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/project-history-final-browser-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/project-history-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/project-history-d1-20261105.log.txt)

**补充检查表来源：** W3:T14:R007；表行编号及要求文本一致（忽略空白）；表中来源：S30 S31。

**原始需求关联：** 无直接对应的原始要求。

<a id="doc-001"></a>

## DOC-001 · 部分验证

**要求：** 雇主版工人版IPA、护照、WP正反面、合同、保险、证书及MC等按人员和业务关联保存私有原件。

**角色入口：** /hr → 文件/到期；人员 → 资料

**本轮结论与边界：** 本轮测试证明私有文件租户/角色限制、医疗材料跨人员隔离；原图所列全部证件类型及请假MC专用关联未逐一验收。

**证据：** [tests/hr-documents.test.ts:100](../../tests/hr-documents.test.ts#L100)；[tests/hr-documents.test.ts:175](../../tests/hr-documents.test.ts#L175)；[docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap)

**补充检查表来源：** W3:T15:R002；表行编号及要求文本一致（忽略空白）；表中来源：原需。

**原始需求关联：** ORI-088, ORI-089, ORI-090, ORI-091, ORI-092, ORI-093。

<a id="doc-002"></a>

## DOC-002 · 部分验证

**要求：** 任一阶段可补传新版本并查看旧版和提取来源；替换扫描件不删除原审计和已核对值的依据。

**角色入口：** /hr → 文件/到期；人员 → 资料；/hr → 新建入职/入职草稿

**本轮结论与边界：** 本轮隔离测试覆盖原件替换版本线性链、并发冲突和草稿重分类保留原件；全部阶段的网页历史查看和所有已核对值来源待验。

**证据：** [tests/hr-documents.test.ts:197](../../tests/hr-documents.test.ts#L197)；[tests/hr-onboarding-files.test.ts:137](../../tests/hr-onboarding-files.test.ts#L137)

**补充检查表来源：** W3:T15:R003；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** ORI-088, ORI-089, ORI-090, ORI-091, ORI-092, ORI-093。

<a id="doc-003"></a>

## DOC-003 · 部分验证

**要求：** 准证签发后以有效WP到期提醒为主，历史IPA签发截止不再作为未完成任务重复催办。

**角色入口：** /hr → 文件/到期；人员 → 资料

**本轮结论与边界：** 隔离 SQLite 合成服务测试从 IPA 建档和已有提醒开始，通过业务命令签发工作准证；旧提醒在刷新前不可见，刷新后显示准证到期提醒。随后建立续签，验证旧准证和新 IPA 同时提醒，续签签发后只保留新准证提醒；另验证无申请读取权限角色和其他租户不可见。测试未覆盖真实网页或安卓交互、本地 D1、外部消息送达、并发和生产环境，不能视为全部提醒流程验收。

**证据：** [src/lib/hr-deadlines.ts](../../src/lib/hr-deadlines.ts)；[src/server/hr/notifications/candidates.ts:34](../../src/server/hr/notifications/candidates.ts#L34)；[tests/hr-notifications.test.ts](../../tests/hr-notifications.test.ts)；[tests/hr-deadlines.test.ts](../../tests/hr-deadlines.test.ts)

**补充检查表来源：** W3:T15:R004；表行编号及要求文本一致（忽略空白）；表中来源：S13。

**原始需求关联：** ORI-018, ORI-094。

<a id="doc-004"></a>

## DOC-004 · 部分验证

**要求：** 到期列表支持类型、紧急程度、负责人与分页，成百条也能搜索；同一事项不反复生成未区分的重复提醒。

**角色入口：** /hr → 文件/到期；人员 → 资料

**本轮结论与边界：** 本轮代码核对有到期来源及通知类别；负责人组合筛选、分页和百条数据性能未针对本项验证。

**证据：** [src/server/hr/notifications/candidates.ts:34](../../src/server/hr/notifications/candidates.ts#L34)；[src/blocks/hr/expiry-list.tsx](../../src/blocks/hr/expiry-list.tsx)

**补充检查表来源：** W3:T15:R005；表行编号及要求文本一致（忽略空白）；表中来源：S13。

**原始需求关联：** ORI-094。

<a id="doc-005"></a>

## DOC-005 · 部分验证

**要求：** 公司可设提醒窗口，隐藏或稍后提醒需理由及恢复时间；已过期项目不因误点而永久消失。

**角色入口：** /hr → 文件/到期；人员 → 资料；/hr → 通知中心 → 渠道/绑定/规则/历史

**本轮结论与边界：** 公司管理员现可设置资料到期通知提前 0–365 天，旧规则默认 30 天，旧客户端保存其他设置不会清除已有窗口；已过期事项在窗口为 0 时仍触发。SQLite/D1 合成服务测试覆盖租户隔离、角色拒绝和兼容；隔离中文网页用合成管理员把 30 改为 60 天并回读，52 天后到期的保险进入通知，再改回 30 天后退出通知。此设置控制通知中心及其外发候选，独立到期列表仍按自身筛选；未验证真实外发、其他语言视觉或母语审校。后续兼容修复将窗口保存于独立公司规则记录，主规则保持旧服务可解析格式；SQLite/D1 覆盖旧解析、模拟旧服务编辑、旧格式内嵌字段重新保存转换和并发更新。旧服务运行时仍按 30 天规则，混合版本行为不同；若早期测试版本已将字段写入主规则，回滚旧服务前必须先确认并转换这些记录，未验证生产升级或真实回滚。只读本地 SQLite 审计工具可检查四类主规则中的早期内嵌字段、格式异常及冲突；合成数据库先检出一条早期规则，通过管理员保存转换并保留窗口，再审计为零；未检查生产或远程 D1。已添加按公司、操作人及来源日期隔离的暂缓存储与纯匹配函数，SQLite/D1 合成迁移及身份和到期匹配测试通过；未应用生产迁移；内部保存及恢复服务现检查租户、成员、原因、期限、来源版本和关键字段并写审计，SQLite/D1 合成测试覆盖申请、护照、资料记录和文件来源的保存，以及申请来源跨租户、跨用户、并发、旧式日期修改、关联记录新增及成员撤权的提交回滚；内部服务新增幂等回执，SQLite/D1 合成测试覆盖相同与不同请求并发、恢复重试、键误用、权限撤销和回执篡改；回执是历史结果，须重新读取当前状态。跨密钥轮换重试、其他关联字段竞态和大数据量性能仍待验证；未接入 HTTP、页面、通知或安卓，功能不能启用。带理由的稍后提醒、恢复期限及误隐藏恢复仍未实现，设计与跨端门控另见记录。

补充：SQLite 和本地 D1 注入护照、资料记录和附件的旧式到期日期修改，暂缓写入均回滚；本人内部清单支持分页并在返回前复核权限和来源，失效项不显示，分页并非固定快照。模拟通知队列修复了当天取消后恢复的重新排队和发送前候选变化遗漏；SQLite 通知全套与 D1 定向回归通过，真实外发未验。清单及暂缓仍未接入网页、安卓或通知过滤，不代表已交付。

**证据：** [src/server/hr/notifications/shared.ts](../../src/server/hr/notifications/shared.ts)；[src/server/hr/notifications/commands.ts](../../src/server/hr/notifications/commands.ts)；[src/server/hr/notifications/candidates.ts](../../src/server/hr/notifications/candidates.ts)；[src/server/hr/notifications/delivery.ts](../../src/server/hr/notifications/delivery.ts)；[src/blocks/hr/notification-center/RuleDialog.tsx](../../src/blocks/hr/notification-center/RuleDialog.tsx)；[tests/hr-notifications.test.ts](../../tests/hr-notifications.test.ts)；[docs/requirements-acceptance-2026-10-29/evidence/expiry-window-60-web-20261103.png](../../docs/requirements-acceptance-2026-10-29/evidence/expiry-window-60-web-20261103.png)；[docs/requirements-acceptance-2026-10-29/expiry-snooze-design.md](../../docs/requirements-acceptance-2026-10-29/expiry-snooze-design.md)；[scripts/audit-expiry-rule-compat.py](../../scripts/audit-expiry-rule-compat.py)；[tests/hr-expiry-compat-audit.test.py](../../tests/hr-expiry-compat-audit.test.py)；[migrations/d1/0070_expiry_snooze_foundation.sql](../../migrations/d1/0070_expiry_snooze_foundation.sql)；[src/config/db/hr-notification-schema.ts](../../src/config/db/hr-notification-schema.ts)；[src/lib/hr-expiry-snooze.ts](../../src/lib/hr-expiry-snooze.ts)；[src/server/hr/expiry-snooze.ts](../../src/server/hr/expiry-snooze.ts)；[tests/hr-expiry-snooze-migration.test.ts](../../tests/hr-expiry-snooze-migration.test.ts)；[tests/hr-expiry-snooze-matching.test.ts](../../tests/hr-expiry-snooze-matching.test.ts)

**补充检查表来源：** W3:T15:R006；表行编号及要求文本一致（忽略空白）；表中来源：S13。

**原始需求关联：** 无直接对应的原始要求。

<a id="doc-006"></a>

## DOC-006 · 部分验证

**要求：** 个人时间线能筛选工资、预支、申请、续签、证件、工时和变更，点击事件回到有权访问的关联明细。

**角色入口：** /hr → 人员 → 时间线/审计

**本轮结论与边界：** 人员时间线可展示事件；逐类链接、权限及工资/预支/续签全部组合尚未在本轮动态验证。

**证据：** [src/blocks/hr/workspace/timeline.tsx](../../src/blocks/hr/workspace/timeline.tsx)；[tests/hr-core.test.ts:301](../../tests/hr-core.test.ts#L301)

**补充检查表来源：** W3:T15:R007；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="doc-007"></a>

## DOC-007 · 部分验证

**要求：** 变更日志保存操作者、公司、对象、时间、前后值、原因和关联请求；敏感信息按角色过滤。

**角色入口：** /hr → 团队 → 账号/派工；/hr → 人员 → 时间线/审计

**本轮结论与边界：** 本轮隔离测试覆盖审计操作者、编辑前后及敏感范围；所有模块、关联请求、生产保留和导出策略仍待验。

**证据：** [tests/hr-core.test.ts:480](../../tests/hr-core.test.ts#L480)；[docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/personnel-tests-20261029.tap)

**补充检查表来源：** W3:T15:R008；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="doc-008"></a>

## DOC-008 · 存在缺口

**要求：** 员工自身资料更新可提交审核；批准前当前资料不被替换，银行卡或人脸改动有更严格核验。

**角色入口：** /hr → 人员 → 档案/雇佣/资料；人脸 → 登记/审核；员工打卡；银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 联系方式已接入安卓申请、清除、独立 HR 审核、历史、撤回和站内提醒；消息可在当前权限范围内定位申请，Android 8 合成数据联调已覆盖。其他网页资料变更情形、可靠外部通知、更多设备和语言、银行卡等敏感变更及数据保留策略仍未完成，不能视为完整自助资料变更验收。 隔离中文网页已验证独立 HR 查看合成联系方式申请、填写说明并批准，档案更新且刷新后审核历史保留；申请通过服务创建、HR 使用临时会话，当时员工网页提交、断网、真实登录和敏感资料变更仍未验。 后续同一隔离服务上，Android 8 员工提交电话变更、独立 HR 在网页批准，员工重新登录安卓读回批准和新值；HR 使用临时会话，真机、断网、其他字段及敏感变更仍待验。

后台刷新补充：旧格式刷新曾把其未评估的资料变更提醒错误标为失效；现保留不在本次读取范围内的提醒，同时在可评估来源结束或人员绑定变更时撤销相应旧记录。SQLite/D1 定向回归通过；未验证所有浏览器或生产调度。[记录](evidence/roster-sweep-profile-projection-20261103.log.txt)。 隔离中文网页补验：员工以工号实际登录，申请修改虚构电话，批准前档案不变；不同管理员以账号登录后审核，员工重新登录看到已审核及说明，只读核对申请人和审核人不同、新电话已写入。仅覆盖一个公司和电话字段，断网、真实生产数据、敏感资料和其他语言仍待验。 隔离中文网页注入一次服务端成功保存后的响应丢失，员工看到未确认提示并重试；前后只读检查均为一条待审申请且原电话未变化。仅验证该种丢包时序，未覆盖保存前断线、进程重启和生产网络。 2026-11-04 员工网页在请求结果不确定及离开、切换公司提示中补充八语言风险说明：历史暂空不能排除请求稍后到达，停止重试不等于撤销，再次提交前需与 HR 核实。组件和资源测试通过；真实延迟网络、母语及生产未验，网页待重试命令仍不跨页面保存。

2026-11-05 当前基线 09f2e027 复测：合成 SQLite 与本地 D1 服务及 HTTP 各 23 项、员工与审核网页组件 8 项通过；本轮未重测真实浏览器、正常登录、安卓、真机、真实网络或生产数据，结果不确定时离开页面后的恢复仍有缺口。

2026-11-05 网页加入联系方式提交与撤回的本机回执核对：仅保存哈希身份范围、随机请求键与操作类型，无法保存时不发送。组件模拟响应丢失后重新挂载，验证未确认提示、原键核对及不存联系方式；SQLite/D1 服务端定向测试验证本人、租户与会话边界。存储可能丢失，不支持跨设备或自动重发；真实浏览器断网、重启、服务联调、安卓与生产未验。

2026-11-05 隔离浏览器联调：合成员工提交后由本地代理丢弃成功响应，新标签页用原操作编号确认回执，原标签页点击重试；SQLite 只读核对一条待审申请、一条提交回执及档案原值未变。使用邮箱备用登录、单租户和合成数据；物理断网、浏览器进程重启、工号登录、跨设备、安卓与生产未验。

2026-11-05 补验撤回：隔离本地代理丢弃成功响应后，新标签页显示相同操作编号前缀并确认撤回回执，原标签页点击重试；SQLite 只读核对一条版本 2 已撤回申请及各一条提交和撤回回执，原电话未改变。仅为模拟响应丢失和合成数据，物理断网、浏览器进程重启、工号登录、安卓和生产未验。 2026-11-05 员工网页联系方式表单取消前检查未提交输入，已修改字段或理由时请求确认；组件测试验证保留、放弃、无修改不提示及不发请求。使用现有八语言提示，未验真实浏览器确认框、真机或译文母语质量；该保护不持久化草稿。 2026-11-05 真实内置浏览器使用隔离 SQLite 副本和合成会话，修改理由后点击取消，观察到“放弃未保存修改？”确认提示；控制通道在确认框出现后超时，未验证选择后的页面状态。此前在测试数据库中直接把两条预置待审记录改为撤回以开放表单，不代表完整真实业务撤回流程。撤回申请的理由输入也增加放弃确认；组件测试验证拒绝放弃保留理由且不发请求，确认放弃后仍可重新打开并提交。浏览器实际撤回取消交互、真机、其他语言视觉和生产尚未验。 2026-11-10 安卓修改联系方式及撤回弹窗增加未保存内容的放弃确认；本地持久化失败时保留输入并提示，请求不会发出。Android 8 合成测试以真实界面、控制器、加密存储和本机模拟 HTTP 验证两种操作的注入故障与恢复重试；这不是自然存储故障、真实服务、真机或全部语言验收。进程结束后未提交草稿不持久化，DOC-008 仍有缺口。 2026-11-10 Android 8 受控活动重建复现联系方式编辑窗口与未提交输入丢失；现把编辑及撤回草稿保留在当前控制器内存，关闭或身份失效时清除，不写入系统保存状态或本地存储。模拟 HTTP 与实际控制器的重建测试验证编辑内容保留并可提交、撤回原因保留且清除不发送；资料版本更新后旧草稿不能提交。原放弃确认与本地存储故障恢复回归共 10 项通过。测试在重建后手动重新注入同一控制器，未验证完整登录页面的旋转、系统杀进程、真实服务、真机或所有语言；进程终止后未提交草稿仍会丢失。 2026-11-10 补充撤权边界：上一版内存草稿在刷新返回 403 或 404 后仍显示，Android 8 合成模拟服务复现编辑和撤回各一次。现拒绝时清除两类内存草稿，503 暂时故障仍保留输入；模拟界面与控制器共 13 项回归通过。仅使用受控响应，真实服务撤权竞争、所有拒绝时序、真实设备及进程恢复未验。

**证据：** [src/modules/hr/bank-export/service.ts:278](../../src/modules/hr/bank-export/service.ts#L278)；[src/modules/hr/face/service.ts](../../src/modules/hr/face/service.ts)；[docs/requirements-acceptance-2026-10-29/profile-change-internal.md](../../docs/requirements-acceptance-2026-10-29/profile-change-internal.md)；[src/modules/hr/profile-change/service.ts](../../src/modules/hr/profile-change/service.ts)；[src/config/db/hr-profile-change-schema.ts](../../src/config/db/hr-profile-change-schema.ts)；[migrations/d1/0057_profile_change.sql](../../migrations/d1/0057_profile_change.sql)；[tests/hr-profile-change.test.ts](../../tests/hr-profile-change.test.ts)；[tests/hr-profile-change-migration.test.ts](../../tests/hr-profile-change-migration.test.ts)；[src/routes/api/hr/profile-change.ts](../../src/routes/api/hr/profile-change.ts)；[src/blocks/hr/profile-change/review.tsx](../../src/blocks/hr/profile-change/review.tsx)；[mobile/android/app/src/main/java/com/workpasshub/android/ui/profile/ContactScreen.kt](../../mobile/android/app/src/main/java/com/workpasshub/android/ui/profile/ContactScreen.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveContactChangeQaTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveContactChangeQaTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/profile-contact-android-api26-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/profile-contact-android-api26-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/profile-contact-android-db-proof-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/profile-contact-android-db-proof-20261102.json)；[docs/requirements-acceptance-2026-10-29/evidence/profile-clear-android-api26-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/profile-clear-android-api26-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/profile-clear-android-db-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/profile-clear-android-db-20261102.json)；[docs/requirements-acceptance-2026-10-29/evidence/profile-notices-android-api26-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/profile-notices-android-api26-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/profile-notices-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/profile-notices-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/profile-focus-android-api26-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/profile-focus-android-api26-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/profile-focus-sqlite-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/profile-focus-sqlite-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/profile-review-web-db-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/profile-review-web-db-20261102.json)；[docs/requirements-acceptance-2026-10-29/evidence/profile-review-history-web-20261102.png](../../docs/requirements-acceptance-2026-10-29/evidence/profile-review-history-web-20261102.png)；[docs/requirements-acceptance-2026-10-29/evidence/contact-android-web-db-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/contact-android-web-db-20261102.json)；[docs/requirements-acceptance-2026-10-29/evidence/contact-android-web-submit-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/contact-android-web-submit-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/contact-android-web-approved-20261102.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/contact-android-web-approved-20261102.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/roster-sweep-profile-projection-20261103.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/roster-sweep-profile-projection-20261103.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/contact-web-login-journey-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/contact-web-login-journey-20261103.json)；[docs/requirements-acceptance-2026-10-29/evidence/contact-web-response-loss-20261103.json](../../docs/requirements-acceptance-2026-10-29/evidence/contact-web-response-loss-20261103.json)；[tests/hr-profile-change-employee-web.test.tsx](../../tests/hr-profile-change-employee-web.test.tsx)；[docs/requirements-acceptance-2026-10-29/profile-change-employee-web-gap.md](../../docs/requirements-acceptance-2026-10-29/profile-change-employee-web-gap.md)；[docs/requirements-acceptance-2026-10-29/evidence/profile-current-sqlite-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/profile-current-sqlite-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/profile-current-d1-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/profile-current-d1-20261105.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/profile-current-ui-20261105.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/profile-current-ui-20261105.log.txt)；[src/blocks/hr/profile-change/contact-recovery-storage.ts](../../src/blocks/hr/profile-change/contact-recovery-storage.ts)；[src/blocks/hr/profile-change/contact-recovery.tsx](../../src/blocks/hr/profile-change/contact-recovery.tsx)；[src/blocks/hr/profile-change/employee.tsx](../../src/blocks/hr/profile-change/employee.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/contact-recovery-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/contact-recovery-browser-20261105.json)；[docs/requirements-acceptance-2026-10-29/evidence/contact-withdraw-recovery-browser-20261105.json](../../docs/requirements-acceptance-2026-10-29/evidence/contact-withdraw-recovery-browser-20261105.json)；[mobile/android/app/src/main/java/com/workpasshub/android/ui/profile/ContactController.kt](../../mobile/android/app/src/main/java/com/workpasshub/android/ui/profile/ContactController.kt)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/ContactStorageFaultIntegrationTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/ContactStorageFaultIntegrationTest.kt)；[docs/requirements-acceptance-2026-10-29/contact-unsaved-android-20261110.md](../../docs/requirements-acceptance-2026-10-29/contact-unsaved-android-20261110.md)；[mobile/android/app/src/androidTest/java/com/workpasshub/android/ContactStorageFaultIntegrationTest.kt](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/ContactStorageFaultIntegrationTest.kt)；[docs/requirements-acceptance-2026-10-29/evidence/contact-recreation-before-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/contact-recreation-before-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/contact-recreation-final-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/contact-recreation-final-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/contact-denied-before-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/contact-denied-before-20261110.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/contact-denied-final-20261110.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/contact-denied-final-20261110.log.txt)

**补充检查表来源：** W3:T15:R009；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="doc-009"></a>

## DOC-009 · 部分验证

**要求：** 护照保险保证金PCP证书合同与适用体检各有日期和提醒，结束或作废版本不继续误报。

**角色入口：** /hr → 文件/到期；人员 → 资料；/hr → 人员 → 档案/雇佣/资料

**本轮结论与边界：** 本轮测试覆盖护照文件续期后人员到期日期更新；保险、保证金、PCP、合同、6ME及作废版本逐类提醒尚未全部复测。 修复同一员工不同保险或证书仅因类别相同而隐藏上传文件到期提醒：仅同人员、同类别且明确关联档案记录时去重；定向测试覆盖独立保单和关联文件。保险、保证金、PCP、合同、6ME 各类真实业务及作废状态仍未全面验收。 新增事务内续期链防循环校验，SQLite/D1 覆盖三条记录成环时拒绝并保留原始记录、最新到期提醒；历史已存在的异常循环未自动修复。 对历史已存在的非护照资料循环引用，到期投影保留循环成员的提醒；跨员工或跨类型的错误关联不再压掉他人提醒，原始历史并未自动修复。 修复续期记录对应旧附件的过期提醒：明确关联且新记录有到期日时停止旧附件提醒；新记录无到期日时保留原提醒。 网页上传增加关联同公司、同人员、同类型档案记录的入口，隔离 SQLite/D1 验证上传和续期提醒及跨人、跨公司拒绝；实际浏览器交互尚未验收。 关联上传新增事务内源记录存在性与版本守卫，SQLite/D1 注入源记录删除或变更后均拒绝并清理隔离文件；未验远程对象存储。 付款、工资、预支凭证附件的来源删除和版本变化也由事务内公司锚点校验；SQLite/D1 合成竞态各 9 项通过。 修复上传无效月份时服务器异常：非法到期日期返回 400；SQLite/D1 文档全套各 7 项通过。 上传时人员、关联申请及被替换文件在同一事务中复核存在性和版本；独立 SQLite/D1 注入删除、修改和撤权均回滚并清理本地文件，未验证 R2。 修复并发上传较晚护照时旧版本可能回写更早档案日期：同步前与同一事务内检查当前有效附件，竞争后拒绝并可重试。隔离 SQLite/D1 验证，未验远程 R2。 上传文件新版本未填到期日时不再隐藏旧提醒；后续有效版本补齐日期才替代旧提醒，异常跨人员、类型、公司、来源或循环关联不会隐藏原提醒。隔离 SQLite/D1 覆盖服务上传及到期投影；合成数据的中文网页验证无日期时保留旧日期、补日期后切换新日期。发现旧文件仍显示上传新版本按钮，但服务端会拒绝；现仅最新版本显示该按钮，旧版本可通过后续版本链接返回。新构建网页已复核该导航与按钮；文件由隔离服务准备，网页上传表单、外部通知和生产历史数据仍未验证。隔离 SQLite/D1 实际上传服务与通知中心联测：无日期版本保留旧通知，补日期后旧通知和来源链接立即失效，刷新后生成指向新文件的通知；财务受限角色及其他公司不可见。首次测试误用通知列表未提供的人员 ID，修正为文件来源 ID 后通过；未发送实际外部消息。

**证据：** [tests/hr-documents.test.ts:245](../../tests/hr-documents.test.ts#L245)；[src/lib/hr-deadlines.ts](../../src/lib/hr-deadlines.ts)；[tests/hr-deadlines.test.ts](../../tests/hr-deadlines.test.ts)；[tests/hr-document-version-actions.test.tsx](../../tests/hr-document-version-actions.test.tsx)；[docs/requirements-acceptance-2026-10-29/evidence/document-expiry-web-20261103.png](../../docs/requirements-acceptance-2026-10-29/evidence/document-expiry-web-20261103.png)；[docs/requirements-acceptance-2026-10-29/evidence/document-version-old-web-20261103.png](../../docs/requirements-acceptance-2026-10-29/evidence/document-version-old-web-20261103.png)；[tests/hr-application-lifecycle.test.ts](../../tests/hr-application-lifecycle.test.ts)；[docs/requirements-acceptance-2026-10-29/document-upload-independent-review.md](../../docs/requirements-acceptance-2026-10-29/document-upload-independent-review.md)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/renewal-cycle-sqlite.log`；`work/business-journey-20261029/renewal-cycle-d1.log`；`work/business-journey-20261029/legacy-renewal-cycles.log`；`work/business-journey-20261029/deadline-crosslink-final.log`；`work/business-journey-20261029/renewal-attachment-expiry.log`；`work/business-journey-20261029/record-attachment-link-sqlite.log`；`work/business-journey-20261029/record-attachment-link-d1-final.log`；`work/business-journey-20261029/document-record-race-audit-sqlite-final2.log`；`work/business-journey-20261029/document-record-race-audit-d1-final2.log`；`work/business-journey-20261029/document-record-finance-race-sqlite-final.log`；`work/business-journey-20261029/document-record-finance-race-d1-final.log`；`work/business-journey-20261029/document-record-finance-race-sqlite-final2.log`；`work/business-journey-20261029/document-record-finance-race-d1-final2.log`；`work/business-journey-20261029/document-link-independent-sqlite-final2.log`；`work/business-journey-20261029/document-link-independent-d1-final2.log`；`work/business-journey-20261029/documents-date-sqlite-final.log`；`work/business-journey-20261029/documents-date-d1-final.log`；`work/business-journey-20261029/doc-independent-source-races-sqlite-final.log`；`work/business-journey-20261029/doc-independent-source-races-d1-final.log`；`work/business-journey-20261029/doc-full-after-reference-sqlite.log`；`work/business-journey-20261029/doc-full-after-reference-d1.log`；`work/business-journey-20261029/doc-independent-review-sqlite-final.log`；`work/business-journey-20261029/doc-independent-review-d1-final.log`；`work/business-journey-20261029/passport-independent-concurrent-expiry-sqlite-final.log`；`work/business-journey-20261029/passport-independent-concurrent-expiry-d1-final.log`；`work/business-journey-20261029/passport-concurrency-doc-full-sqlite.log`；`work/business-journey-20261029/passport-concurrency-doc-full-d1.log`

**补充检查表来源：** W3:T15:R010；表行编号及要求文本一致（忽略空白）；表中来源：S13。

**原始需求关联：** ORI-016, ORI-036, ORI-072, ORI-094。

<a id="bnk-001"></a>

## BNK-001 · 部分验证

**要求：** 公司配置付款银行、SG渠道、产品、格式版本与付款账户；不能只选银行名称后套一个通用CSV。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 有按公司保存并审核格式配置；七家银行默认需确认，真实渠道版本及银行接受未验。 2026-11-05 HTTP 公司付款配置、员工收款账户新增修改和独立确认加入会话及角色版本事务守卫；合成 SQLite/D1 受控交错测试验证撤权时原资料及审计不变，重新登录同键重试仅执行一次。真实账户、银行和其他未列写入未因此验收。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)；[docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md](../../docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md)；[tests/hr-bank-export.test.ts](../../tests/hr-bank-export.test.ts)；[src/routes/api/hr/bank-exports.ts](../../src/routes/api/hr/bank-exports.ts)

**补充检查表来源：** W3:T16:R002；表行编号及要求文本一致（忽略空白）；表中来源：S23。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-002"></a>

## BNK-002 · 部分验证

**要求：** 收款银行账号及必要分行代码保持字符串和前导零，修改带生效日期及复核，历史批次保留原值。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 更新原账户需另一用户确认、账号保留前导零且批次冻结；独立账户生效日期及历史迁移全情形待验。更正旧报告中双人复核未实现的过期结论。 银行导出完整回归在隔离 SQLite 与 D1 各 55 项通过、8 项默认关闭试验测试跳过；单独启用测试开关后所选试验测试各 10 项通过，不代表真实银行或开放试验功能。 2026-11-05 HTTP 公司付款配置、员工收款账户新增修改和独立确认加入会话及角色版本事务守卫；合成 SQLite/D1 受控交错测试验证撤权时原资料及审计不变，重新登录同键重试仅执行一次。真实账户、银行和其他未列写入未因此验收。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-export.test.ts:1247](../../tests/hr-bank-export.test.ts#L1247)；[tests/hr-bank-formats.test.ts:194](../../tests/hr-bank-formats.test.ts#L194)；[docs/requirements-acceptance-2026-10-29/split-plan-history-pagination.md](../../docs/requirements-acceptance-2026-10-29/split-plan-history-pagination.md)；[docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md](../../docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md)；[tests/hr-bank-export.test.ts](../../tests/hr-bank-export.test.ts)；[src/routes/api/hr/bank-exports.ts](../../src/routes/api/hr/bank-exports.ts)

**补充检查表来源：** W3:T16:R003；表行编号及要求文本一致（忽略空白）；表中来源：S25 S26。

**原始需求关联：** ORI-052。

<a id="bnk-003"></a>

## BNK-003 · 部分验证

**要求：** 付款批次只选择已批准可付款工资，显示应付、已付、其他活动批次预留和本次付款，不能重复占用。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账；工资更正 → 原单/预览/独立批准/发布/资金历史

**本轮结论与边界：** 隔离服务实测仅批准 SGD 工资、预留余额及禁止人工付款超付；建批、核销、拒付、退回和更正在读取及事务中核验 SGD，异常历史币种失败关闭。真实银行结算和多币种付款未验。 2026-11-05 工资拆分规则保存、方案草稿及取消 HTTP 操作增加事务内会话检查；SQLite/D1 合成测试覆盖写入和同键回执读取前会话撤销、有效会话重试，失败时无相关配置、审计、回执或付款变动。2026-11-09 网页组件合成测试覆盖同一用户切换会话重新取数、规则重新加载遭拒时隐藏并清理旧比例和日期，以及恢复后须重新选择规则；并非真实浏览器或完整权限撤销验收。拆分草稿不是银行付款，未证明真实银行结算或全部付款流程。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[docs/requirements-acceptance-2026-10-29/bank-currency-integrity.md](../../docs/requirements-acceptance-2026-10-29/bank-currency-integrity.md)；[tests/hr-bank-export.test.ts:392](../../tests/hr-bank-export.test.ts#L392)；[tests/hr-bank-export.test.ts:465](../../tests/hr-bank-export.test.ts#L465)；[docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md](../../docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md)；[tests/hr-bank-export-session-isolation.test.tsx](../../tests/hr-bank-export-session-isolation.test.tsx)；[tests/hr-split-rule-editor-access-refresh.test.tsx](../../tests/hr-split-rule-editor-access-refresh.test.tsx)

**补充检查表来源：** W3:T16:R004；表行编号及要求文本一致（忽略空白）；表中来源：S23。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-004"></a>

## BNK-004 · 部分验证

**要求：** 按个人公司工地组分类筛选并跨页选择；冻结时保存选中ID集合，不让后续筛选变化增加收款人。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 批次可冻结已选工资；人员/工地/类别组合筛选、跨页选择与大规模完整行为未验证。 2026-11-04 HTTP 完整及部分建批增加提交事务内会话与角色版本检查；受控交错下撤销会话或更改角色不会创建批次、预留或回执，重新登录后可用同键重试。已提交回执的读取也需当前会话；仅合成数据，不覆盖银行提交及其他财务写入。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-export.test.ts:543](../../tests/hr-bank-export.test.ts#L543)；[src/blocks/hr/bank-export-workspace/batch-creator.tsx](../../src/blocks/hr/bank-export-workspace/batch-creator.tsx)；[docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md](../../docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md)；[tests/hr-bank-export.test.ts](../../tests/hr-bank-export.test.ts)；[src/routes/api/hr/bank-exports.ts](../../src/routes/api/hr/bank-exports.ts)

**补充检查表来源：** W3:T16:R005；表行编号及要求文本一致（忽略空白）；表中来源：S23。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-005"></a>

## BNK-005 · 部分验证

**要求：** 文件生成前检查公司账户、收款人、银行代码、用途、日期、币种、金额、单笔限额及银行允许字符。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 格式测试覆盖账户、金额、日期、BIC及字符校验；各银行真实限额、用途和本行渠道规范未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-formats.test.ts:251](../../tests/hr-bank-formats.test.ts#L251)；[tests/hr-bank-formats.test.ts:317](../../tests/hr-bank-formats.test.ts#L317)

**补充检查表来源：** W3:T16:R006；表行编号及要求文本一致（忽略空白）；表中来源：S23。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-006"></a>

## BNK-006 · 部分验证

**要求：** 内部复核Excel与银行上传文件使用不同入口和标记；未验证格式不能下载带银行可上传承诺的文件。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 无银行格式配置时可从独立入口导出标记为内部核对的只读工资清单，不生成银行文件或改变工资、付款状态；隔离 SQLite/D1 覆盖权限、租户、未批准工资筛除和不写入，生成器检查文本转义、行数上限和八语言文案。现改为原生 XLSX，独立 openpyxl 打开合成文件并验证文本和金额；浏览器和 Excel 实际打开、适配器异常对其他流程的完整影响及大数据量性能仍待验证，报告只是读取时快照。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)；[src/blocks/hr/bank-export-workspace.tsx](../../src/blocks/hr/bank-export-workspace.tsx)；[src/blocks/hr/bank-export-workspace/internal-review.tsx](../../src/blocks/hr/bank-export-workspace/internal-review.tsx)；[src/blocks/hr/bank-export-workspace/internal-review-xml.ts](../../src/blocks/hr/bank-export-workspace/internal-review-xml.ts)；[tests/hr-bank-internal-review.test.ts](../../tests/hr-bank-internal-review.test.ts)；[tests/hr-bank-export.test.ts:261](../../tests/hr-bank-export.test.ts#L261)；[src/blocks/hr/bank-export-workspace/internal-review-xlsx.ts](../../src/blocks/hr/bank-export-workspace/internal-review-xlsx.ts)；[tests/hr-bank-internal-review-xlsx.test.ts](../../tests/hr-bank-internal-review-xlsx.test.ts)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/internal-review-openpyxl.log`；`work/bank-xlsx-tests.log`

**补充检查表来源：** W3:T16:R007；表行编号及要求文本一致（忽略空白）；表中来源：S23。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-007"></a>

## BNK-007 · 部分验证

**要求：** 每种格式验证字段顺序或固定位置、长度、必填、枚举、编码、字节、分隔、换行、头尾和控制合计。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 测试验证通用模板字段、编码/字节及UOB旧格式校验；不能证明所有银行现行规范已覆盖。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-formats.test.ts:404](../../tests/hr-bank-formats.test.ts#L404)；[tests/hr-bank-formats.test.ts:550](../../tests/hr-bank-formats.test.ts#L550)

**补充检查表来源：** W3:T16:R008；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-008"></a>

## BNK-008 · 部分验证

**要求：** 金额按银行规范输出十进制或隐含小数，不含S$、千位分隔和公式；0.01及最大金额边界通过。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 合成模板验证整数分、十进制输出与边界拒绝；每家实际模板最大金额及规则待验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-formats.test.ts:194](../../tests/hr-bank-formats.test.ts#L194)；[tests/hr-bank-formats.test.ts:282](../../tests/hr-bank-formats.test.ts#L282)

**补充检查表来源：** W3:T16:R009；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-009"></a>

## BNK-009 · 部分验证

**要求：** 长姓名、中文、逗号引号、换行及不允许字符明确报错或按已确认规则转换；原文和实际导出值可复核。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 测试验证字符、CSV注入、Unicode与超长不能静默修复；客户银行允许字符、现场冻结文件对照未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-formats.test.ts:317](../../tests/hr-bank-formats.test.ts#L317)；[tests/hr-bank-formats.test.ts:453](../../tests/hr-bank-formats.test.ts#L453)

**补充检查表来源：** W3:T16:R010；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-010"></a>

## BNK-010 · 存在缺口

**要求：** 值日、预计到账日、工作日和银行截止时间分开；已过时或公共假期不被静默改成另一天。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 配置可以校验日期/假日；预计到账及不同银行实时截止、全面日历未证明已建模。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-formats.test.ts:352](../../tests/hr-bank-formats.test.ts#L352)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)

**补充检查表来源：** W3:T16:R011；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-011"></a>

## BNK-011 · 部分验证

**要求：** 同批次重复下载返回同一内容和摘要；修改金额日期人员需作废旧草稿并创建有版本的新文件。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账；工资更正 → 原单/预览/独立批准/发布/资金历史

**本轮结论与边界：** 隔离测试验证并发生成一个不可变工件及重下载冻结账户；实际银行上传及交接尚未验。 2026-11-04 HTTP 文件生成、复用及银行提交登记增加会话和角色版本事务守卫，包含并发生成后的恢复分支及同键回执；隔离 SQLite/D1 受控交错测试通过。提交登记不等于银行接收或付款；其他财务写入、真实银行与网络未因此验收。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-export.test.ts:543](../../tests/hr-bank-export.test.ts#L543)；[docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md](../../docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md)；[tests/hr-bank-export.test.ts](../../tests/hr-bank-export.test.ts)；[src/routes/api/hr/bank-exports.ts](../../src/routes/api/hr/bank-exports.ts)

**补充检查表来源：** W3:T16:R012；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-012"></a>

## BNK-012 · 部分验证

**要求：** 冻结明细含工资及账号版本、模板版本、总笔数总金额、文件摘要和操作者；下载审计独立记录。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 冻结导出及审计具有实现与服务测试；公司审核和保留策略、实际交接及该条所列每个字段仍需单独核对。 2026-11-04 补充银行列表及下载 HTTP 会话保护：下载审计事务中复核登录会话与权限版本，列表返回前复核；合成 SQLite/D1 受控交错验证会话或角色配置变化时不披露文件或人员，失败下载不记审计。此结果不覆盖银行写入接口、真实网络或银行验收。 2026-11-04 HTTP 文件生成、复用及银行提交登记增加会话和角色版本事务守卫，包含并发生成后的恢复分支及同键回执；隔离 SQLite/D1 受控交错测试通过。提交登记不等于银行接收或付款；其他财务写入、真实银行与网络未因此验收。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-export.test.ts:543](../../tests/hr-bank-export.test.ts#L543)；[src/modules/hr/bank-export/service.ts](../../src/modules/hr/bank-export/service.ts)；[docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md](../../docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md)；[tests/hr-bank-export.test.ts](../../tests/hr-bank-export.test.ts)；[src/routes/api/hr/bank-exports.ts](../../src/routes/api/hr/bank-exports.ts)

**补充检查表来源：** W3:T16:R013；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-013"></a>

## BNK-013 · 存在缺口

**要求：** 银行上传、待授权、已授权、处理中和逐笔成功失败可分别记录，导出或上传均不能直接生成实付。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 本轮测试明确导出/记录提交不等于付款；实际网银待授权、已授权、处理中、在线同步未具备完整证据。 内部在途恢复候选只在测试开关下存在；通用银行 HTTP 路由现明确拒绝该候选的三个动作，SQLite/D1 路由处理器测试通过。该候选尚缺可信会话撤销保护和生产接入，不代表银行真实提交或回执已实现。 2026-11-04 人工逐笔核销 HTTP 事务补充会话和角色版本守卫；SQLite/D1 合成受控测试验证撤权时无付款写入、预留不释放，重新登录同键重试仅记一次。它不读取或验证真实银行回执，银行实际付款仍须独立核实；其他写入不因此覆盖。 2026-11-10 测试门禁下在途银行恢复制单和取消现传递可信会话到原子写入，制单、取消和终审的并发回执恢复重验会话；SQLite/D1 合成测试覆盖写前撤销、同键重试和另一请求先成功后的撤权。HTTP 路由仍拒绝候选动作，未连接真实银行或开放生产。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-export.test.ts:607](../../tests/hr-bank-export.test.ts#L607)；[docs/requirements-acceptance-2026-10-29/payment-review-bank-inflight-candidate.md](../../docs/requirements-acceptance-2026-10-29/payment-review-bank-inflight-candidate.md)；[docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md](../../docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md)；[tests/hr-bank-export.test.ts](../../tests/hr-bank-export.test.ts)；[src/routes/api/hr/bank-exports.ts](../../src/routes/api/hr/bank-exports.ts)

**补充检查表来源：** W3:T16:R014；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-014"></a>

## BNK-014 · 存在缺口

**要求：** 银行结果导入校验银行批号、逐笔引用、金额币种账号与付款批次，重复回执不能重复核销。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 新增内部标准化 CSV 只读核对及按需查看冻结指令号、遮罩账号和金额，比较已提交批次与冻结指令、账号、币种和金额，不保存原文件或改变付款状态；SQLite/D1 及隔离 HTTP 测试覆盖权限、跨租户、重复和撤权竞态。须人工整理固定列，部分银行回单不提供所需指令号；真实银行原始格式解析、重复回执自动核销及浏览器实操仍未完成。 隔离合成数据网页已验证指令号的显示与隐藏、账号遮罩及只读查看后数据库仍为预留；尚未通过浏览器选择 CSV。 2026-11-04 人工逐笔核销 HTTP 事务补充会话和角色版本守卫；SQLite/D1 合成受控测试验证撤权时无付款写入、预留不释放，重新登录同键重试仅记一次。它不读取或验证真实银行回执，银行实际付款仍须独立核实；其他写入不因此覆盖。 2026-11-09：标准化结果预览和冻结指令查看返回前，增加同一事务中的成员权限、HTTP 会话、批次版本/总额及付款条目快照复核。隔离 SQLite/D1 合成 HTTP 故障注入覆盖会话撤销、成员停用、未更新版本的批次总额变化和条目姓名变化；两类读取均拒绝返回旧数据，不产生付款。本次是只读比较，不验证真实银行回执、生产迁移或大批量性能。

**证据：** [src/modules/hr/bank-export/receipt-preview.ts](../../src/modules/hr/bank-export/receipt-preview.ts)；[docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[docs/requirements-acceptance-2026-10-29/bank-comparison-preview.md](../../docs/requirements-acceptance-2026-10-29/bank-comparison-preview.md)；[docs/requirements-acceptance-2026-10-29/evidence/bank-comparison-sqlite.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/bank-comparison-sqlite.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/bank-comparison-d1.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/bank-comparison-d1.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/bank-comparison-references-sqlite.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/bank-comparison-references-sqlite.log.txt)；[docs/requirements-acceptance-2026-10-29/evidence/bank-comparison-references-d1.log.txt](../../docs/requirements-acceptance-2026-10-29/evidence/bank-comparison-references-d1.log.txt)；[tests/hr-bank-export.test.ts:663](../../tests/hr-bank-export.test.ts#L663)；[src/modules/hr/bank-export/reconciliation.ts](../../src/modules/hr/bank-export/reconciliation.ts)；[docs/requirements-acceptance-2026-10-29/evidence/bank-reference-web-20261102.png](../../docs/requirements-acceptance-2026-10-29/evidence/bank-reference-web-20261102.png)；[docs/requirements-acceptance-2026-10-29/evidence/bank-reference-web-state-20261102.json](../../docs/requirements-acceptance-2026-10-29/evidence/bank-reference-web-state-20261102.json)；[docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md](../../docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md)；[tests/hr-bank-export.test.ts](../../tests/hr-bank-export.test.ts)；[src/routes/api/hr/bank-exports.ts](../../src/routes/api/hr/bank-exports.ts)

**补充检查表来源：** W3:T16:R015；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-015"></a>

## BNK-015 · 部分验证

**要求：** 部分成功只将成功明细关联正式付款；失败重试创建关联新指令，处理中或结果未知先对账不盲目重发。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 本轮测试验证单笔拒付释放、已支付不受影响以及退回冲正；银行已发生事件按租户时区校验，退回与账务更正不能早于原付款日期，SQLite/D1 覆盖时区及日期竞争。失败重试指令与实际银行处理中结果需进一步验收。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[docs/requirements-acceptance-2026-10-29/bank-event-tenant-clock.md](../../docs/requirements-acceptance-2026-10-29/bank-event-tenant-clock.md)；[tests/hr-bank-export.test.ts:1361](../../tests/hr-bank-export.test.ts#L1361)；[tests/hr-bank-export.test.ts:1419](../../tests/hr-bank-export.test.ts#L1419)

**补充检查表来源：** W3:T16:R016；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-016"></a>

## BNK-016 · 部分验证

**要求：** 取消文件、网银撤回、银行止付及实付冲正分开处理；本地取消不宣称已阻止银行出款。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 服务区分取消未提交、银行取消证据、回账和冲正；不执行实际网银撤回/止付，真实银行状态未验。 2026-11-04 HTTP 银行取消、拒付、退回和核销更正增加会话及角色版本事务守卫；SQLite/D1 受控测试验证撤权时原账务状态不变，重新登录同键重试只执行一次。系统回滚不等于银行资金撤回，真实银行与其他写入仍待验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-export.test.ts:607](../../tests/hr-bank-export.test.ts#L607)；[tests/hr-bank-export.test.ts:1419](../../tests/hr-bank-export.test.ts#L1419)；[docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md](../../docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md)；[tests/hr-bank-export.test.ts](../../tests/hr-bank-export.test.ts)；[src/routes/api/hr/bank-exports.ts](../../src/routes/api/hr/bank-exports.ts)

**补充检查表来源：** W3:T16:R017；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-017"></a>

## BNK-017 · 部分验证

**要求：** 导出、复核、下载和回执权限独立；工头和普通员工不能访问公司工资文件或他人完整账号。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账；/hr → 团队 → 账号/派工

**本轮结论与边界：** 公司作用域、权限检查、账号加密遮罩和撤权阻止下载有测试；银行文件全独立复核状态与任意分权待验。 2026-11-04 补充银行列表及下载 HTTP 会话保护：下载审计事务中复核登录会话与权限版本，列表返回前复核；合成 SQLite/D1 受控交错验证会话或角色配置变化时不披露文件或人员，失败下载不记审计。此结果不覆盖银行写入接口、真实网络或银行验收。 2026-11-04 HTTP 完整及部分建批增加提交事务内会话与角色版本检查；受控交错下撤销会话或更改角色不会创建批次、预留或回执，重新登录后可用同键重试。已提交回执的读取也需当前会话；仅合成数据，不覆盖银行提交及其他财务写入。 2026-11-04 HTTP 文件生成、复用及银行提交登记增加会话和角色版本事务守卫，包含并发生成后的恢复分支及同键回执；隔离 SQLite/D1 受控交错测试通过。提交登记不等于银行接收或付款；其他财务写入、真实银行与网络未因此验收。 2026-11-04 人工逐笔核销 HTTP 事务补充会话和角色版本守卫；SQLite/D1 合成受控测试验证撤权时无付款写入、预留不释放，重新登录同键重试仅记一次。它不读取或验证真实银行回执，银行实际付款仍须独立核实；其他写入不因此覆盖。 2026-11-04 HTTP 银行取消、拒付、退回和核销更正增加会话及角色版本事务守卫；SQLite/D1 受控测试验证撤权时原账务状态不变，重新登录同键重试只执行一次。系统回滚不等于银行资金撤回，真实银行与其他写入仍待验。 2026-11-05 HTTP 公司付款配置、员工收款账户新增修改和独立确认加入会话及角色版本事务守卫；合成 SQLite/D1 受控交错测试验证撤权时原资料及审计不变，重新登录同键重试仅执行一次。真实账户、银行和其他未列写入未因此验收。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-export.test.ts:278](../../tests/hr-bank-export.test.ts#L278)；[tests/hr-bank-export.test.ts:1118](../../tests/hr-bank-export.test.ts#L1118)；[docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md](../../docs/requirements-acceptance-2026-10-29/bank-download-session-20261104.md)；[tests/hr-bank-export.test.ts](../../tests/hr-bank-export.test.ts)；[src/routes/api/hr/bank-exports.ts](../../src/routes/api/hr/bank-exports.ts)

**补充检查表来源：** W3:T16:R018；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-018"></a>

## BNK-018 · 部分验证

**要求：** 批量付款冻结及预留并发安全，同一工资在人工付款和银行批次之间不得超付；冲正只释放实际可释放余额。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账；工资更正 → 原单/预览/独立批准/发布/资金历史

**本轮结论与边界：** 隔离SQLite测试验证并发预留、手工付款互斥及幂等对账；不能推及生产D1或真实银行。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-export.test.ts:519](../../tests/hr-bank-export.test.ts#L519)；[tests/hr-bank-export.test.ts:1155](../../tests/hr-bank-export.test.ts#L1155)

**补充检查表来源：** W3:T16:R019；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-019"></a>

## BNK-019 · 待外部验收

**要求：** 银行提供非执行测试模式时使用测试模式并留截图或校验回执；没有安全测试方式时止于离线校验，不发起真实付款。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** 本轮只做合成模板和服务测试，未使用任何真实银行非执行测试模式，未有银行校验回执。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)

**补充检查表来源：** W3:T16:R020；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-020"></a>

## BNK-020 · 部分验证

**要求：** 单个适配器异常不影响工资审核或人工付款，未配置银行时可导出明确标为内部核对的付款清单。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账；/hr → 财务 → 工资/预支/付款

**本轮结论与边界：** 无银行格式配置时可从独立入口导出标记为内部核对的只读工资清单，不生成银行文件或改变工资、付款状态；隔离 SQLite/D1 覆盖权限、租户、未批准工资筛除和不写入，生成器检查文本转义、行数上限和八语言文案。现改为原生 XLSX，独立 openpyxl 打开合成文件并验证文本和金额；浏览器和 Excel 实际打开、适配器异常对其他流程的完整影响及大数据量性能仍待验证，报告只是读取时快照。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)；[src/blocks/hr/bank-export-workspace.tsx](../../src/blocks/hr/bank-export-workspace.tsx)；[src/blocks/hr/bank-export-workspace/internal-review.tsx](../../src/blocks/hr/bank-export-workspace/internal-review.tsx)；[src/blocks/hr/bank-export-workspace/internal-review-xml.ts](../../src/blocks/hr/bank-export-workspace/internal-review-xml.ts)；[tests/hr-bank-internal-review.test.ts](../../tests/hr-bank-internal-review.test.ts)；[tests/hr-bank-export.test.ts:261](../../tests/hr-bank-export.test.ts#L261)；[src/blocks/hr/bank-export-workspace/internal-review-xlsx.ts](../../src/blocks/hr/bank-export-workspace/internal-review-xlsx.ts)；[tests/hr-bank-internal-review-xlsx.test.ts](../../tests/hr-bank-internal-review-xlsx.test.ts)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/internal-review-openpyxl.log`；`work/bank-xlsx-tests.log`

**补充检查表来源：** W3:T16:R021；表行编号及要求文本一致（忽略空白）；表中来源：银行调研。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-021"></a>

## BNK-021 · 待外部验收

**要求：** DBS 和 POSB单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** DBS/POSB：尚无该客户当前渠道的完整规格、银行校验回执与接受证明。本轮没有真实银行上传、支付或官方验收；银行目录/合成CSV测试不能作为银行可用证明。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)

**补充检查表来源：** W3:T16:R022；表行编号及要求文本一致（忽略空白）；表中来源：B01 B02。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-022"></a>

## BNK-022 · 待外部验收

**要求：** OCBC单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** OCBC：尚无该客户当前渠道的完整规格、银行校验回执与接受证明。本轮没有真实银行上传、支付或官方验收；银行目录/合成CSV测试不能作为银行可用证明。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)

**补充检查表来源：** W3:T16:R023；表行编号及要求文本一致（忽略空白）；表中来源：B03 B04。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-023"></a>

## BNK-023 · 待外部验收

**要求：** UOB单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** UOB：UOB有旧版格式和校验和的离线测试，但要求确认当前渠道及填充。本轮没有真实银行上传、支付或官方验收；银行目录/合成CSV测试不能作为银行可用证明。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)

**补充检查表来源：** W3:T16:R024；表行编号及要求文本一致（忽略空白）；表中来源：B05 B06 B07。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-024"></a>

## BNK-024 · 待外部验收

**要求：** Standard Chartered 渣打单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** Standard Chartered：尚无该客户当前渠道的完整规格、银行校验回执与接受证明。本轮没有真实银行上传、支付或官方验收；银行目录/合成CSV测试不能作为银行可用证明。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)

**补充检查表来源：** W3:T16:R025；表行编号及要求文本一致（忽略空白）；表中来源：B08 B09。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-025"></a>

## BNK-025 · 待外部验收

**要求：** HSBC 汇丰单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** HSBC：尚无该客户当前渠道的完整规格、银行校验回执与接受证明。本轮没有真实银行上传、支付或官方验收；银行目录/合成CSV测试不能作为银行可用证明。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)

**补充检查表来源：** W3:T16:R026；表行编号及要求文本一致（忽略空白）；表中来源：B10 B11。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-026"></a>

## BNK-026 · 待外部验收

**要求：** Maybank单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** Maybank：Maybank有旧标准ASCII子集离线测试，但不覆盖增强版且要求客户确认。本轮没有真实银行上传、支付或官方验收；银行目录/合成CSV测试不能作为银行可用证明。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)

**补充检查表来源：** W3:T16:R027；表行编号及要求文本一致（忽略空白）；表中来源：B12 B13。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-027"></a>

## BNK-027 · 待外部验收

**要求：** CIMB单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** CIMB：尚无该客户当前渠道的完整规格、银行校验回执与接受证明。本轮没有真实银行上传、支付或官方验收；银行目录/合成CSV测试不能作为银行可用证明。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)

**补充检查表来源：** W3:T16:R028；表行编号及要求文本一致（忽略空白）；表中来源：B14。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-028"></a>

## BNK-028 · 待外部验收

**要求：** Citibank 花旗单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** Citibank：尚无该客户当前渠道的完整规格、银行校验回执与接受证明。本轮没有真实银行上传、支付或官方验收；银行目录/合成CSV测试不能作为银行可用证明。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)

**补充检查表来源：** W3:T16:R029；表行编号及要求文本一致（忽略空白）；表中来源：B15。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-029"></a>

## BNK-029 · 待外部验收

**要求：** Bank of China 中国银行单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** Bank of China：尚无该客户当前渠道的完整规格、银行校验回执与接受证明。本轮没有真实银行上传、支付或官方验收；银行目录/合成CSV测试不能作为银行可用证明。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)

**补充检查表来源：** W3:T16:R030；表行编号及要求文本一致（忽略空白）；表中来源：B16 B17。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-030"></a>

## BNK-030 · 待外部验收

**要求：** ICBC 工商银行单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** ICBC：尚无该客户当前渠道的完整规格、银行校验回执与接受证明。本轮没有真实银行上传、支付或官方验收；银行目录/合成CSV测试不能作为银行可用证明。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)

**补充检查表来源：** W3:T16:R031；表行编号及要求文本一致（忽略空白）；表中来源：B18 B19。

**原始需求关联：** 无直接对应的原始要求。

<a id="bnk-031"></a>

## BNK-031 · 待外部验收

**要求：** HL Bank单独验收：取得客户SG渠道现行规范、原始模板和版本，校验样例通过且留证；未通过前不标为银行可用。

**角色入口：** 银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** HL Bank：尚无该客户当前渠道的完整规格、银行校验回执与接受证明。本轮没有真实银行上传、支付或官方验收；银行目录/合成CSV测试不能作为银行可用证明。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/bank-tests-20261029.tap)；[src/modules/hr/bank-export/formats/README.md](../../src/modules/hr/bank-export/formats/README.md)；[tests/hr-bank-formats.test.ts:182](../../tests/hr-bank-formats.test.ts#L182)

**补充检查表来源：** W3:T16:R032；表行编号及要求文本一致（忽略空白）；表中来源：B20。

**原始需求关联：** 无直接对应的原始要求。

<a id="int-001"></a>

## INT-001 · 存在缺口

**要求：** CPF申报与工资银行转账独立，记录雇主编号、申报期间、文件版本、提交授权、受理回执及实际缴款结果。

**角色入口：** 集成状态说明；无已开通官方业务页；无法定算薪/申报专用入口

**本轮结论与边界：** 公司字段保存 CPF 编号，银行工资付款有独立账本；未找到 CPF 申报文件、授权、回执与缴款状态链。

**证据：** [src/modules/hr/core/company.ts:59](../../src/modules/hr/core/company.ts#L59)；[src/modules/hr/bank-export/service.ts:278](../../src/modules/hr/bank-export/service.ts#L278)

**补充检查表来源：** W3:T17:R002；表行编号及要求文本一致（忽略空白）；表中来源：S27。

**原始需求关联：** 无直接对应的原始要求。

<a id="int-002"></a>

## INT-002 · 待验证

**要求：** 先确认截图为哪项MOM服务；OED字段验证和提交记录不冒充IPA或WP Online申请步骤。

**角色入口：** 集成状态说明；无已开通官方业务页

**本轮结论与边界：** S28 是 MOM 在线提交画面；集成入口明确 officialStatus.live=false、POST 501。具体服务身份和字段需再依官方资料确认，不能认作 WP Online。

**证据：** [src/routes/api/hr/integrations.ts:26](../../src/routes/api/hr/integrations.ts#L26)；[docs/requirements-acceptance-2026-10-29/screenshots-review.md](../../docs/requirements-acceptance-2026-10-29/screenshots-review.md)

**补充检查表来源：** W3:T17:R003；表行编号及要求文本一致（忽略空白）；表中来源：S28。

**原始需求关联：** 无直接对应的原始要求。

<a id="int-003"></a>

## INT-003 · 部分验证

**要求：** WP Online浏览器插件仅预留协议；未来按用户授权填表和回传申请回执，不宣称已获得MOM接口权限。

**角色入口：** 集成状态说明；无已开通官方业务页

**本轮结论与边界：** 静态代码将浏览器插件标记 disabled/planned，接入 POST 返回 501；本次未操作官方服务。

**证据：** [src/routes/api/hr/integrations.ts:18](../../src/routes/api/hr/integrations.ts#L18)；[src/routes/api/hr/integrations.ts:41](../../src/routes/api/hr/integrations.ts#L41)

**补充检查表来源：** W3:T17:R004；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="int-004"></a>

## INT-004 · 待验证

**要求：** 会计、IRAS或Aspire等集成分别说明凭证映射、资质、环境和失败补偿，不因菜单存在就标已完成。

**角色入口：** 集成状态说明；无已开通官方业务页

**本轮结论与边界：** 未找到会计、IRAS 或 Aspire 的交付连接及失败补偿证据；不得将菜单、通用数据或工资转账等同已集成。

**证据：** [src/routes/api/hr/integrations.ts:18](../../src/routes/api/hr/integrations.ts#L18)

**补充检查表来源：** W3:T17:R005；表行编号及要求文本一致（忽略空白）；表中来源：S16。

**原始需求关联：** 无直接对应的原始要求。

<a id="int-005"></a>

## INT-005 · 部分验证

**要求：** AI查询提醒、绑定进度、发送历史及其他获授权记录无需额外确认，仍执行服务端角色及公司范围检查。

**角色入口：** /hr → AI助手；/hr → 通知中心 → 渠道/绑定/规则/历史

**本轮结论与边界：** 本轮隔离SQLite测试验证现有只读工具的范围查询及多角色外国ID限制；只覆盖现有工具和测试构造的身份，未验证新模块与真实模型。

**证据：** [tests/hr-agent-matrix.test.ts:416](../../tests/hr-agent-matrix.test.ts#L416)；[tests/hr-agent-matrix.test.ts:1265](../../tests/hr-agent-matrix.test.ts#L1265)；[docs/requirements-acceptance-2026-10-29/evidence/agent-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/agent-tests-20261029.tap)

**补充检查表来源：** W3:T17:R006；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="int-006"></a>

## INT-006 · 部分验证

**要求：** AI修改、绑定、发消息及其他写操作先形成具体提案；未确认、文字声称已确认或篡改提案均不能执行。

**角色入口：** /hr → AI助手；/hr → 通知中心 → 渠道/绑定/规则/历史

**本轮结论与边界：** 本轮测试验证已注册写操作生成确认卡、准备时不写入以及模型文本声称批准也不能确认；不表示所有可能业务动作均已接入。

**证据：** [tests/hr-agent.test.ts:354](../../tests/hr-agent.test.ts#L354)；[tests/hr-agent.test.ts:545](../../tests/hr-agent.test.ts#L545)；[docs/requirements-acceptance-2026-10-29/evidence/agent-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/agent-tests-20261029.tap)

**补充检查表来源：** W3:T17:R007；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="int-007"></a>

## INT-007 · 部分验证

**要求：** 取消或过期提案不能重放；确认时重新校验权限与版本，绑定变更影响和发送对象内容明确可审阅。

**角色入口：** /hr → AI助手；/hr → 通知中心 → 渠道/绑定/规则/历史

**本轮结论与边界：** 本轮隔离测试覆盖取消/过期/陈旧提案和确认时重新检查角色、成员状态；真实员工绑定和外发消息未执行。

**证据：** [tests/hr-agent.test.ts:271](../../tests/hr-agent.test.ts#L271)；[tests/hr-agent-matrix.test.ts:1076](../../tests/hr-agent-matrix.test.ts#L1076)；[docs/requirements-acceptance-2026-10-29/evidence/agent-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/agent-tests-20261029.tap)

**补充检查表来源：** W3:T17:R008；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="int-008"></a>

## INT-008 · 部分验证

**要求：** AI表单可在聊天中完成有类型输入和预览；字段校验及提交权限与手工页面一致，附件内容不能成为系统命令。

**角色入口：** /hr → AI助手

**本轮结论与边界：** 本轮测试覆盖现有动作类型化参数、确认卡、权限和 PDF 输入边界；并非所有表单或所有附件指令攻击均已验证。

**证据：** [tests/hr-agent-matrix.test.ts:416](../../tests/hr-agent-matrix.test.ts#L416)；[tests/hr-agent-matrix.test.ts:1346](../../tests/hr-agent-matrix.test.ts#L1346)；[docs/requirements-acceptance-2026-10-29/evidence/agent-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/agent-tests-20261029.tap)

**补充检查表来源：** W3:T17:R009；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="int-009"></a>

## INT-009 · 部分验证

**要求：** PDF附件提取后保留原件和来源，提交资料变更前逐项确认；API密钥仅服务端保存，不出现在页面或导出资料。

**角色入口：** /hr → AI助手；/hr → 文件/到期；人员 → 资料

**本轮结论与边界：** 本轮隔离测试覆盖 PDF 原件字节保存、人工复核范围及管理员密钥加密/页面状态脱敏；真实扫描、生产密钥管理及其他资料类型待验。

**证据：** [tests/hr-agent.test.ts:165](../../tests/hr-agent.test.ts#L165)；[tests/hr-agent-matrix.test.ts:1346](../../tests/hr-agent-matrix.test.ts#L1346)；[docs/requirements-acceptance-2026-10-29/evidence/agent-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/agent-tests-20261029.tap)

**补充检查表来源：** W3:T17:R010；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="int-010"></a>

## INT-010 · 部分验证

**要求：** 邮件和WhatsApp没开通时站内通知继续可用；未配置渠道显示待开通或不可发送，不把模拟记录当作真实送达。

**角色入口：** /hr → 通知中心 → 渠道/绑定/规则/历史

**本轮结论与边界：** 隔离服务测试覆盖外部发送关闭时站内收件箱可用；API 26 合成模拟器验证员工请假、主管站内通知已读并审批、员工从结果通知直达申请。此模拟器仅覆盖英文旧政策单阶段，并未验证推送、真实邮件/WhatsApp、多级通知或真机。 财务人员可从现代未付工资消息按服务提供的结算月打开对应工资详情；API 26 合成账号验证一个财务角色及另一个员工消息隔离，旧工资直达、其他语言及直接越权详情请求未在此动线验证。 工时待审批消息可按记录 ID 打开并审批；API 26 最终版与隔离的 17:47 生产构建副本完成独立管理员审批；开发服务正确搜索请求超时，原因未知，构建与全部并行源码变更的对应关系未核实。API 26 英文隔离测试在记录仍待审批时验证同公司其他员工精确读取为空、其他租户读取 403，注入一次 503 后旧记录清除；真实撤权、全部角色、真机及生产规模未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/notifications-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/notifications-tests-20261029.tap)；[tests/hr-notifications.test.ts:251](../../tests/hr-notifications.test.ts#L251)

**未随仓库提供的原证据（不可作为已核验原件）：** `work/business-journey-20261029/android-notification-journey/evidence.md`；`work/business-journey-20261029/android-payroll-theme-live/inbox-payroll-evidence.md`；`work/business-journey-20261029/android-payroll-theme-live/inbox-time-evidence.md`；`work/business-journey-20261029/inbox-time-isolation/evidence.md`

**补充检查表来源：** W3:T17:R011；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="int-011"></a>

## INT-011 · 部分验证

**要求：** WhatsApp从零开通及员工绑定有分步引导、状态与失败重试，确认授权后才修改或发送；本轮不发真实消息。

**角色入口：** /hr → 通知中心 → 渠道/绑定/规则/历史；/hr → AI助手

**本轮结论与边界：** 测试覆盖模拟 WhatsApp 双阶段绑定、发送方验证、状态及失败场景；客户从零正式开通、模板审批与真实送达未验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/notifications-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/notifications-tests-20261029.tap)；[tests/hr-notifications.test.ts:428](../../tests/hr-notifications.test.ts#L428)；[tests/hr-notifications.test.ts:567](../../tests/hr-notifications.test.ts#L567)

**补充检查表来源：** W3:T17:R012；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="ux-001"></a>

## UX-001 · 部分验证

**要求：** 500人及更多记录用搜索与分页选择，保留姓名编号及工地消歧，不要求在普通长下拉框中翻找。

**角色入口：** /hr及各专业工作台；Android原生界面；/hr → 人员 → 档案/雇佣/资料

**本轮结论与边界：** 服务测试覆盖排班候选真实分页与固定选择边界；所有旧工作台和银行选择器的500人体验尚未逐页验证。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-scheduling.test.ts:612](../../tests/hr-scheduling.test.ts#L612)；[tests/hr-roster.test.ts:862](../../tests/hr-roster.test.ts#L862)

**补充检查表来源：** W3:T18:R002；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="ux-002"></a>

## UX-002 · 待验证

**要求：** 用5000人员和至少10万条工时压测查询与筛选，服务端分页和索引生效，手机不一次下载整公司敏感列表。

**角色入口：** /hr及各专业工作台；Android原生界面

**本轮结论与边界：** 未在本轮运行全产品5000人员与10万工时规模压力验收；排班单项分页测试不能替代全系统SLA。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-roster.test.ts:862](../../tests/hr-roster.test.ts#L862)

**补充检查表来源：** W3:T18:R003；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="ux-003"></a>

## UX-003 · 部分验证

**要求：** 工资区按结算、预支、付款及报表分栏，团队工地区用二级菜单；关键操作不被同页大量卡片埋没。

**角色入口：** /hr及各专业工作台；Android原生界面；工资结算 → 政策/来源/预览/批准/发布/详情

**本轮结论与边界：** 代码有分开的财务、工资、排班和工地入口；全部关键操作的用户可用性和业务报表完整性仍需实际测试。

**证据：** [src/blocks/hr/workspace/navigation.tsx](../../src/blocks/hr/workspace/navigation.tsx)；[src/blocks/hr/payroll-settlement-workspace.tsx](../../src/blocks/hr/payroll-settlement-workspace.tsx)；[src/blocks/hr/scheduling-workspace.tsx](../../src/blocks/hr/scheduling-workspace.tsx)

**补充检查表来源：** W3:T18:R004；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="ux-004"></a>

## UX-004 · 待验证

**要求：** 320到430像素宽手机检验菜单表单聊天抽屉和表格，页面无整体横溢；必要宽表只在自身区域横向查看。

**角色入口：** /hr及各专业工作台；Android原生界面

**本轮结论与边界：** 本轮没有逐页面执行320–430像素宽度、字体、抽屉及表格横向溢出测试。

**证据：** [src/blocks/hr/workspace.tsx](../../src/blocks/hr/workspace.tsx)

**补充检查表来源：** W3:T18:R005；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="ux-005"></a>

## UX-005 · 待验证

**要求：** 日期时间使用手机可操作控件、大点击区和可输入替代，少量选项直显，不滥用多次点击的下拉框。

**角色入口：** /hr及各专业工作台；Android原生界面

**本轮结论与边界：** 日期输入与控件已有页面代码；全后台在手机下可输入替代和触控区尺寸未逐项验。

**证据：** [src/blocks/hr/leave-workspace/calendar.tsx:22](../../src/blocks/hr/leave-workspace/calendar.tsx#L22)；[src/blocks/hr/workspace/PersonnelForms.tsx](../../src/blocks/hr/workspace/PersonnelForms.tsx)

**补充检查表来源：** W3:T18:R006；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="ux-006"></a>

## UX-006 · 部分验证

**要求：** 中英菜单验证错误空状态和AI提案无漏译；新加坡时区统一，界面金额使用S$，文件按银行规范输出纯金额。

**角色入口：** /hr及各专业工作台；Android原生界面；银行批量付款 → 配置/收款账户/批次/文件/对账

**本轮结论与边界：** Android资源支持多语言、页面使用日期格式化；本轮未全覆盖所有中英菜单、错误/空状态、AI和不同工资格式。 安卓已识别报销工资行系统标记；Kotlin 5 项、八语言网页资源一致性及 API 26 中文隔离服务界面测试通过，未标记旧数据保留原文，其他语言视觉和母语验收未完成。 安卓请假列表、审批确认、日期按钮和冲突详情改用本地化日期；单元测试覆盖八语言和日期边界，API 26 隔离服务验证中文员工及 HR 单日显示，其他语言视觉、多日页面及真机未验。 API 26 既有测试包的错误组件三项通过，含语言切换和长内容滚动；使用模拟服务，非请假页面端到端测试，本机无法重新构建测试包。 调整 Java Unix 域套接字临时目录后 Android 测试包构建成功；API 26 新增请假 review 模拟 409 的中英文提示组件测试通过，未联调真实服务或完整页面。

**证据：** [mobile/android/README.md](../../mobile/android/README.md)；[mobile/android/app/src/main/java/com/workpasshub/android/ui/payroll/PayrollComponents.kt:17](../../mobile/android/app/src/main/java/com/workpasshub/android/ui/payroll/PayrollComponents.kt#L17)；[src/blocks/hr/payroll-settlement/common.tsx:157](../../src/blocks/hr/payroll-settlement/common.tsx#L157)；[docs/requirements-acceptance-2026-10-29/claim-fx-review.md](../../docs/requirements-acceptance-2026-10-29/claim-fx-review.md)；[docs/requirements-acceptance-2026-10-29/leave-date-display.md](../../docs/requirements-acceptance-2026-10-29/leave-date-display.md)；[docs/requirements-acceptance-2026-10-29/android-error-language-20261103.md](../../docs/requirements-acceptance-2026-10-29/android-error-language-20261103.md)

**补充检查表来源：** W3:T18:R007；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="ux-007"></a>

## UX-007 · 部分验证

**要求：** 筛选和翻页保留上下文，空数据、加载、失败和部分结果明确；重复点击不重复提交财务或考勤。

**角色入口：** /hr及各专业工作台；Android原生界面；批量工时 → 名单/模板/例外/预览/保存/提交；工资更正 → 原单/预览/独立批准/发布/资金历史

**本轮结论与边界：** 隔离服务测试覆盖考勤事件与工资申请重复请求；所有页面筛选/分页恢复、部分结果和加载状态仍需逐页用户验收。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/attendance-scheduling-tests-20261029.tap)；[tests/hr-attendance.test.ts:338](../../tests/hr-attendance.test.ts#L338)；[tests/hr-roster.test.ts:429](../../tests/hr-roster.test.ts#L429)

**补充检查表来源：** W3:T18:R008；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="ux-008"></a>

## UX-008 · 部分验证

**要求：** 跨人员档案从AI跳转携带正确身份与公司上下文；有权者可打开，无权者不泄露档案是否存在。

**角色入口：** /hr → AI助手；/hr → 团队 → 账号/派工

**本轮结论与边界：** 隔离服务测试覆盖所有角色的允许实体、跨公司ID与现有动作来源链接；真实多公司网页跳转和所有不存在性防泄漏组合未全验。

**证据：** [docs/requirements-acceptance-2026-10-29/evidence/agent-tests-20261029.tap](../../docs/requirements-acceptance-2026-10-29/evidence/agent-tests-20261029.tap)；[tests/hr-agent-matrix.test.ts:416](../../tests/hr-agent-matrix.test.ts#L416)

**补充检查表来源：** W3:T18:R009；表行编号及要求文本一致（忽略空白）；表中来源：用户。

**原始需求关联：** 无直接对应的原始要求。

<a id="ops-001"></a>

## OPS-001 · 待外部验收

**要求：** 实施前确认公司工地人员、旧工时和余额的迁移模板，试导后对笔数金额附件抽样核对并留签收。

**角色入口：** 运维/培训/客户验收文档；非HR业务菜单

**本轮结论与边界：** 本轮未获得客户公司/工地/工时/余额迁移模板、试导抽样或签收；既有恢复演练不能代替客户迁移验收。

**证据：** [docs/full-acceptance-2026-10-28/backend/restore/README.md](../../docs/full-acceptance-2026-10-28/backend/restore/README.md)

**补充检查表来源：** W3:T19:R002；表行编号及要求文本一致（忽略空白）；表中来源：S29。

**原始需求关联：** 无直接对应的原始要求。

<a id="ops-002"></a>

## OPS-002 · 待外部验收

**要求：** HR财务工头和员工分角色培训，覆盖无手机、漏卡、拒识、工资抵扣和银行拒单等例外。

**角色入口：** 运维/培训/客户验收文档；非HR业务菜单

**本轮结论与边界：** 本轮未执行客户HR、财务、工头、员工分角色培训或异常场景签收；自动化测试不等于培训完成。

**证据：** [docs/requirements-acceptance-2026-10-29/screenshots-review.md](../../docs/requirements-acceptance-2026-10-29/screenshots-review.md)

**补充检查表来源：** W3:T19:R003；表行编号及要求文本一致（忽略空白）；表中来源：S29。

**原始需求关联：** 无直接对应的原始要求。

<a id="ops-003"></a>

## OPS-003 · 待外部验收

**要求：** 上线前备份迁移演练、权限校验、运维监控、支持联系人和数据恢复责任明确，培训与交接记录可查。

**角色入口：** 运维/培训/客户验收文档；非HR业务菜单；/hr → 团队 → 账号/派工

**本轮结论与边界：** 历史隔离恢复演练有记录；生产D1/R2、权限、监控、责任和客户交接未在本轮验收。

**证据：** [docs/full-acceptance-2026-10-28/backend/restore/README.md](../../docs/full-acceptance-2026-10-28/backend/restore/README.md)

**补充检查表来源：** W3:T19:R004；表行编号及要求文本一致（忽略空白）；表中来源：S29。

**原始需求关联：** 无直接对应的原始要求。

<a id="ops-004"></a>

## OPS-004 · 待验证

**要求：** 奖励或补助商业说明单独维护并定期核对，不能承诺仅满足旧PSG门槛即可获得当前补助。

**角色入口：** 运维/培训/客户验收文档；非HR业务菜单

**本轮结论与边界：** 截图S32是历史商业补助说明，不是功能完成或当前资格证明；本轮未开展现行政策和客户资格核验。

**证据：** [docs/requirements-acceptance-2026-10-29/screenshots-review.md](../../docs/requirements-acceptance-2026-10-29/screenshots-review.md)

**补充检查表来源：** W3:T19:R005；表行编号及要求文本一致（忽略空白）；表中来源：S32。

**原始需求关联：** 无直接对应的原始要求。
