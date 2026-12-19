# 报销模块隔离验收（2026-10-29）

范围：生产源码中的报销规则、附件和 HTTP 路由处理器。所有测试使用合成账户和临时数据库；没有运行生产迁移或实际付款。

- `sqlite.log`：`node --import tsx --test tests/hr-claims-live.test.ts`，规则、私有凭证、提交审批、真实会话与 HTTP 处理器。
- `d1.log`：同一命令设置 `HR_CLAIMS_D1=1`，使用本地 workerd D1。
- `migration.log`：`node --import tsx --test tests/hr-claims-migration.test.ts`，SQLite 历史迁移和附件去重约束。
- `pnpm exec tsc --noEmit --pretty false` 通过；`pnpm exec vite build` 于约 17:05 通过（跳过 prebuild，Windows Node 构建）。并行工作可能改变其他源文件，需在稳定快照上重新验证。

限制：HTTP 测试直接调用实际路由处理器和真实会话，并非网络监听或浏览器测试；没有生产 R2、文件病毒扫描、凭证保留与清理、Android 报销界面、OCR 与真实支付来源。支付适配未连接，不能标记为已付款。类别名称仅对实际录入语言提供翻译，其余回退；用户自定义内容翻译覆盖率取决于配置。使用现有人员/请假/财务权限，尚需业务确认与独立报销权限配置。额度和并发扩展场景、工作流、全截图和 Word 逐项验收仍需继续。

## Web 初步接入

`/hr-claims` 已提供 HR 创建/修订收据类别规则、员工手工单据草稿、私有收据上传与关联、提交及独立主管审批。支持八种语言的静态文案；类别名称仅有填写的语言，其他语言按服务端回退。`sqlite-web.log` 与 `d1-web.log` 是服务端与文案测试，不能证明浏览器操作完成。浏览器与真实网络交互验收另行记录。

范围限制：尚无多条收据录入、里程、OCR、真实支付、已保存单据字段编辑、类别停用、重复凭证解释与跨刷新恢复未知结果；主管姓名权限、额度竞争、翻译质量和无障碍仍需进一步测试。类别配置面向收据模式，未设置与不限额是不同选项。未知网络结果在当前页面内需按原操作重试，刷新或退出将丢失本地重试上下文。

## 真实浏览器业务链（隔离环境）

主任务在 `127.0.0.1:3260` 和 `work/business-journey-20261029/leave/live/synthetic.db` 中验证：HR 在网页发布并重新查看收据类别规则；员工保存草稿，未附收据时提交被拒；使用真实员工会话通过本地 HTTP 上传并关联合成 PDF 后，员工在网页提交；主管在网页查看详情及附件并批准，页面显示已批准。附件通过 HTTP 上传，**网页系统文件选择器和上传交互未验收**。拒绝缺收据的初次浏览器测试发生于明确本地化提示改动之前；新提示有代码和文案测试，尚未完成浏览器复验。未调用 OCR、支付或外部转账。

2026-10-29 在该隔离数据库单独执行了 0028 的 27 条迁移语句；数据库原有请假测试数据保留，生产数据库未迁移。HR 类别页面支持多语言名称输入、币种、单次/月/年限额、未设置/不限额/有限额、收据要求及年限额按任职比例折算。员工金额采用币种常用单位和准确的小数转换。

- `node --import tsx --test tests/hr-claims-money.test.ts tests/hr-claims-copy.test.ts`：金额精度、八语言标签和已知错误码安全映射，见 `web-contract.log`。
- `node --import tsx --test tests/hr-claims-live.test.ts tests/hr-claims-copy.test.ts`：SQLite 隔离服务和真实路由处理器会话测试，见 `sqlite-web.log`。
- 同上设置 `HR_CLAIMS_D1=1`：本地 workerd D1 测试，见 `d1-web.log`。
- `node --import tsx --test tests/hr-claims-migration.test.ts`：增量迁移和唯一约束，见 `migration.log`。

剩余：需真实网页文件选择与上传测试、其他语言人工校对和无障碍验收；多收据、类别停用、已保存单据字段编辑、重复收据解释、跨刷新未知结果恢复、OCR 和真实支付均未完成。报销独立权限、病毒扫描与附件保留/清理和生产 R2 仍需补齐；不得将审批或额度账本视为实际付款。上述业务链仅为单个合成场景，不代表原 Word 与所有截图均已验收。

## 重复单据检查

服务端隔离 SQLite 和本地 D1 实际测试覆盖：同租户已提交或批准的相同商户与单据号（也可命中日期、币种、金额组合）触发提示；员工不能读取另一人的申请，返回结果只包含当前草稿自身的命中索引，缺少核对说明时阻止提交。Web 员工端新增提示、核对说明保存和审批人查看说明；网页用合成同号单据实际看到提示并保存说明。截图为 `work/business-journey-20261029/leave/live/web-claim-duplicate-review.png`。这不是所有重复组合或跨租户并发的完整验收；网页文件上传和重复情况下的整条审批仍待独立复验。

测试日志：`work/business-journey-20261029/claims-duplicates-sqlite.tap`、`claims-duplicates-d1.tap`。

## Android 报销初步实现

Android 8（API 26）起支持：从首页进入、读取租户类别与自身/待审核列表、手工创建一条收据草稿、系统文件选择后上传并加入草稿及关联、提交和主管独立审批；发现疑似重复可保存核对说明。类别规则、权限和操作结果均来自服务端，UI 不提供虚构的付款状态。应用运行期间未知操作结果可用同一操作键重试并暂锁租户切换；进程退出、配置重建之后的待处理操作持久恢复尚未实现。

`android-build.log` 为 `:app:assembleDebug :app:testDebugUnitTest --no-daemon`；结果 BUILD SUCCESSFUL，报销专属 `ClaimContractTest` 2/2，覆盖精确金额、小数位、租户请求参数、操作键、上传绑定和 403；该 MockWebServer 契约测试不等于真实服务验收。固定合成验收 APK 的 SHA-256 为 `8BEC017DEC55CCD8E13DB30DDCE6F553B359D918ED8998998AC78C97B53984CE`。API 26 模拟器和真实服务交互由安卓验收组另行测试，完成前不得声称通过。

此前报销主管批准的浏览器截图 `web-claim-approved.png` 受到页面截图压缩，不能作为可靠视觉证据；主管批准状态来自当时的浏览器无障碍树和业务记录。网页提交截图另存可用。

Android 模拟器验收指出旧版在未选类别时误报金额无效。已修改为唯一收据类别自动选中，类别缺失有八语言独立提示，金额格式错误仍独立提示；新增单元断言验证优先级。合并无薪假 Android 修改后的新快照 `app-claims-updated-debug.apk` SHA-256 `4E03CBBA4FCF7FF7EADC29CC9A95EFC7C8B24BA3385C5CF890336582630293C1`，`android-build-final.log` 记录完整 assembleDebug 和 testDebugUnitTest 通过；报销契约 3/3、无额度假期契约 4/4。旧版模拟器结果不能自动推断新版交互通过，新版已交验收组复验。

Android 隔离模拟器补验：固定 APK `8BEC017D…53984CE` 在 API 26 完成真实员工工号登录、草稿、系统选图上传和主管审批；API 36 验证重复图片提示、说明、提交、主管审批和下载字节一致。API 36 首次保存遇到隔离 Vite 的 HTTP 500/模块加载超时，随后使用同一数据库和项目真实认证、报销 HTTP 处理器重试成功，未经过 Vite 路由；失败证据保留。新版固定 APK `4E03CBBA…30293C1` 在 API 36 仅复验唯一类别自动选中并创建草稿，不能把旧包完整流程视作新版完整回归。实体手机与生产存储仍未验收。原始截图和日志位于 `work/business-journey-20261029/claims-mobile/`。
