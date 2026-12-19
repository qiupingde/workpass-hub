# 请假资格提示多语言修复（2026-11-02）

服务端预览在政策不适用、雇佣期未覆盖和等待期未满时返回英文文本。网页和安卓现在对这三条已知原文使用八种语言资源；不认识的服务端消息仍原样显示。精确文本匹配仅用于兼容现有接口，服务端未来更改措辞时需要同步，长期宜使用稳定错误码。资格判定和提交保护未更改。

`tests/hr-leave-eligibility-labels.test.ts` 核对实际服务端文案、网页映射以及八种语言的安卓和网页资源一致，并验证未知消息保留。`LeaveEligibilityTextTest` 覆盖安卓映射。构建或资源一致不等于真实用户界面、母语译文或各语言排版验收；其他请假阻止原因仍可能显示英文。未在本次验证服务端与客户端的完整交互、真机及不同角色。

本次网页生产构建、TypeScript 检查及安卓 debug 构建通过；[安卓映射单元测试 1 项](evidence/leave-eligibility-label-unit.xml)、[跨端资源测试 1 项](evidence/leave-eligibility-label-resources.log.txt)通过。安卓构建最初因终端未配置 Java，随后仅有 JRE 缺少编译器而失败；配置本地 JDK 17 后通过。

基于 `4e8d6bd` 的隔离 [SQLite](evidence/leave-eligibility-current-sqlite.log.txt) 和 [D1](evidence/leave-eligibility-current-d1.log.txt) 服务测试各通过 1 项，检查范围、雇佣期、等待期与资格变更；不代表完整角色流程。[API 26 仪器测试](evidence/leave-eligibility-ui-api26.log.txt)在合成预览数据下检查三条中文、未知提示保留及提交禁用；[APK 哈希](evidence/leave-eligibility-ui-apk-hashes.json)。首次运行误写测试包名，启动失败且执行 0 项，修正后重复运行通过。此界面测试不访问服务端，不能证明真实网络联调或网页显示；其他语言未逐一视觉验证。

测试为覆盖显示逻辑，把三种互斥或不同条件的提示合成到同一个预览中；真实服务可能只返回其中一条，不能据此推断它们会同时出现。

后续服务端在原 `blockers` 数组之外新增可选的 `eligibilityBlockers` 位置与稳定代码；旧端仍可读取原文本，新端优先依据代码翻译，旧服务的原文回退仍保留。范围不适用、雇佣期和等待期在隔离 [SQLite](evidence/leave-code-sqlite.log.txt)、[D1](evidence/leave-code-d1.log.txt) 各 1 项验证代码与文本对应；[安卓单元测试](evidence/leave-code-unit.xml)检查新旧响应及未知代码，[API 26 界面测试](evidence/leave-code-ui.log.txt)使用合成响应验证文本变化后仍按代码显示中文。网页映射及资源测试、TypeScript 检查、网页生产构建、安卓 debug 和测试包构建通过。此次尚未通过真实 HTTP 和网页界面完成新字段端到端验证，也未完成其他语言视觉或母语验收。

随后在隔离测试中通过本地回环 HTTP 调用项目实际 GET 路由处理器，分别在 [SQLite](evidence/leave-code-http-sqlite.log.txt) 和 [本地 D1](evidence/leave-code-http-d1.log.txt) 各验证一项：中文等待期提示保留稳定代码，另一名不适用员工得到范围代码但不能读取政策名称，未登录为 401、非成员租户为 403，响应禁止缓存。HTTP 承载层是测试服务器而非生产 Vite；未验证客户端网络及网页实际交互。首次 [SQLite](evidence/leave-code-http-first-sqlite.log.txt) / [D1](evidence/leave-code-http-first-d1.log.txt) 断言失败：夹具将同一员工加入两个公司，预期 403 错误；改用该员工不是成员的独立公司后重跑通过。

API 26 安卓模拟器连接隔离 SQLite 数据库及本地生产构建服务（入口 SHA-256 `5c2d7961393b858a8b860955c83da982c2017ca1f3a6c10d3d3017119936e2ce`），虚构员工通过公司搜索和工号登录，打开已发布政策预览；日期通过 ViewModel 注入。实际响应含 `employment_required`，界面显示中文雇佣期提示和禁用的提交按钮，[仪器结果](evidence/leave-eligibility-live-instrument.log.txt)、[APK 哈希](evidence/leave-eligibility-live-apk-hashes.json)、[合成截图](evidence/leave-eligibility-live.png)。该预览还显示余额不足，不能单独将禁用归因于雇佣期；政策和流程名称是未配置翻译的英文合成数据。未提交申请，未验证原生日期选择、其他代码、网页、其他语言和真机。首次开发服务搜索失败，独立探测也超时，改用本地构建产物；[首次日志](evidence/leave-eligibility-live-first-failure.log.txt)。第二次测试因嵌套 UI 同步抛错，[日志](evidence/leave-eligibility-live-second-failure.log.txt)，修正测试后通过。

在独立副本上为虚构员工的 2000 和 2027 年各手工配置 960 分钟额度，入职日期为 2026-01-01；入职前年份设置额度仅为隔离资格规则测试，不是实际授额建议。API 26 中文安卓连接隔离本地生产构建（入口 SHA-256 `3587645a9c8b2bcaf2ff94429e6df69c1c5b4cb03718e4c49f2654c71dae7beb`），在 2000-01-03 预览中确认余额 960、唯一阻止原因是雇佣期并禁止提交；通过 ViewModel 改为 2027-01-04 后预览无阻止，实际点击提交并显示待审批。[仪器日志](evidence/leave-funded-android.log.txt)、[阻止截图](evidence/leave-funded-blocked.png)、[提交截图](evidence/leave-funded-submitted.png)、[APK 哈希](evidence/leave-funded-apk-hashes.json)。随后直接调用真实服务，员工本人审批被拒、独立 HR 批准，员工服务投影显示 approved，2027 年余额由预占 480 转为已用 480；[脱敏结果](evidence/leave-funded-approval-proof.json)、[脚本快照](evidence/leave-funded-approval-script.ts.txt)。脚本依赖未提交的隔离夹具。HR 非客户端操作，员工审批后页面、原生日期选择、真实人员、网页与真机未验；固定政策未使用真实班表。

另用独立合成数据库、API 26 安卓和本地生产构建服务（入口 SHA-256 `af2de3e3478bf51ea6d7098ef93993921d87cf667bba4d938313aa018745f5e2`）重跑同一政策：员工先在充足余额下看到入职前申请仅因雇佣期阻止，再改为符合条件的日期提交；退出后另一工号的 HR 在安卓审核页实际批准，员工重新登录在申请列表看到已批准。[仪器日志](evidence/leave-roles-android.log.txt)、[HR 截图](evidence/leave-roles-hr-approved.png)、[员工截图](evidence/leave-roles-worker-approved.png)、[APK 哈希](evidence/leave-roles-apk-hashes.json)。[只读数据库核对](evidence/leave-roles-db-proof.json)确认员工与审批人为不同身份、申请 approved、预占 0 和已用 480 分钟。日期与页面入口由 ViewModel 设置，退出亦通过 ViewModel；政策、流程和历史测试额度由服务预先配置，不代表网页配置、原生日期选择器、多租户切换或全部审批分支通过。合成政策与审核意见未配置中文，截图保留原英文；实体手机和其他语言未验。

2026-11-02 扩展请假预览提示：余额不足、所需年度余额不足、审批流程未发布的阻止原因附带与 `blockers` 下标对应的稳定 `blockerCodes`，原文本仍保留供旧客户端使用。网页与安卓优先使用代码翻译，旧服务可用已知英文原文回退；未知代码与文本继续显示原文。新增简体中文、英文、孟加拉语、马来语、泰语、印地语、缅甸语和泰米尔语资源。年余额代码对应尚未开放的跨年候选路径，不代表跨年功能开放。

隔离 SQLite 与本地 D1 测试验证普通余额不足、流程未发布及其代码和原始消息的下标；Web/Android 资源一致性与 Android 单元测试覆盖新旧响应及映射。API 26 安卓模拟器使用合成预览验证余额不足和流程未发布的中文显示、未知消息保留及提交禁用；[测试日志](evidence/leave-blocker-i18n-ui-20261102.log.txt)。该界面测试不访问服务端，真实浏览器、真机、其他语言视觉及母语校对尚未验；其他阻止原因仍可能需要翻译。代码不会改变余额、审批或提交条件。

本次合成界面测试 APK SHA-256：`C0B7B39BD27D00B87ED56D20E5D8CC155A22F1892D21735B72078A0462BA21F3`，测试 APK SHA-256：`D63CB83C069F87F19DBB002BB4657CE6CA3D69B3A26C6C7E0B9A5D79BD9B4177`；均为调试构建。

补充接口与业务联调：隔离 [SQLite](evidence/leave-blocker-http-sqlite-20261102.log.txt) 和 [本地 D1](evidence/leave-blocker-http-d1-20261102.log.txt) 使用认证 cookie、本地 HTTP 测试服务器和真实预览路由，以八种请求语言验证阻止代码与各自文案下标一致；未登录为 401，非成员公司为 403，响应禁止缓存。余额不足及无当前流程时真实服务拒绝提交；测试通过真实额度调整服务授额，但以测试数据库直接恢复已发布流程，随后 HTTP 预览可提交，员工服务提交、自审拒绝、独立 HR 服务批准，余额由预占转已用 480 分钟。审批和提交为直接调用业务服务，不是客户端或 HTTP 操作；假设数据、测试服务器和直接恢复流程不代表真实公司配置、浏览器或生产部署验收。

2026-11-02 补充安卓真实服务联调：在从已有合成测试库复制的隔离 SQLite 上补装缺失的 0054–0056 正式迁移（未操作生产库），API 26 安卓登录合成公司，预览两天需 960 分钟而仅余 480 分钟，实际服务返回 `insufficient_balance`，安卓显示中文且禁用提交；缩短到一天后提交，另一名 HR 在安卓审批，员工重新登录看到批准。[仪器日志](evidence/leave-balance-live-android-20261102.log.txt)、[截图](evidence/leave-balance-live-blocked-20261102.png)、[只读数据库核对](evidence/leave-balance-live-db-proof-20261102.json)确认两天申请未生成、一天申请已批准、审批人不同且额度从已用 480 变为 960 分钟、预占为 0。页面日期和部分导航由测试 ViewModel 设置；工作流和额度在测试前已配置，不代表网页配置、原生日期选择器、真实人员或真机测试。英文政策与流程名称来自未配置翻译的合成公司数据；此次未测其他语言或“流程未发布”的真实客户端动线。

本次隔离服务入口 SHA-256 `97F3068555BA8DBA850FFCC5090B3EF0016C3DE662EA65D1A6039D1A6CB3A7B8`；安卓调试包 `C0B7B39BD27D00B87ED56D20E5D8CC155A22F1892D21735B72078A0462BA21F3`、仪器包 `15CF64A98173ACA5782EE593B4EF1259ACCA7395D3C878879617B877D67FC06F`。首次运行将模拟器端口转发到错误地址，搜索失败；第二次在初始化失败，随后发现旧测试库缺少新表；补装迁移并重启后通过，未进一步定位唯一错误原因。两次失败均未提交申请。测试完成后已关闭隔离服务和模拟器。

同日进一步验证配置名称：上一张截图中的 `Default` 是合成公司保存的路线名，未填写中文译名时客户端按设计回退原文。对另一份隔离合成数据库，使用管理员真实服务保存并发布带中文译名的假期、流程、路线和审批阶段新版本。API 26 安卓连接本地生产构建服务后，预览实际显示中文假期、流程和路线名称，余额不足时禁用提交；员工缩短申请后提交，独立 HR 安卓批准，员工再次登录看到结果。[仪器日志](evidence/leave-configured-names-live-20261102.log.txt)、[预览截图](evidence/leave-configured-names-live-20261102.png)、[数据库核对](evidence/leave-configured-names-proof-20261102.json)。新申请快照保留了政策、流程和路线中文译名；较早已批准申请的快照没有被新配置追溯改写。审批阶段中文译名保存在新快照中，但这次未展开界面验证其显示。

本次采用合成公司、隔离 SQLite 和之前测试库副本，并仅在该副本安装缺失的 0054–0056 迁移；配置通过服务调用而非网页操作，日期及部分导航通过 ViewModel 设置。只验证中文、未验证实体手机或母语审校；缺少某语言译名时仍会回退公司原文。服务入口 SHA-256 `E0266ACB4C265A6EA23CD29B4A4AE7F9BF83B0B2A2D330B7ECBED921BD4C3B88`；调试 APK `C0B7B39BD27D00B87ED56D20E5D8CC155A22F1892D21735B72078A0462BA21F3`；测试 APK `0B393E7937BDB04B0C732E6C477AE6C89E24C6DA09AC78010C0E35F53C65913E`。这些不是正式发布包。隔离服务和模拟器已关闭。
