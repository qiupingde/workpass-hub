# 外币收据的网页审核信息

2026-11-02：报销服务已有原币、原金额、确认标志、汇率依据和整数比例字段；网页详情此前只显示原金额和整单金额，审核人不能在详情中看到比例和依据。现为包含这些字段的收据增加依据、确认状态、原始比例和逐笔折算金额。比例的单位是**原币最小单位到报销币种最小单位**；页面明确标明该单位，不把它误写成通常的主货币单位汇率。折算使用整数和服务端相同的逐笔四舍五入方式。未确认或无法计算的记录不显示折算金额。

定向测试将网页计算与服务端计算对照，包括日元和三位小数币种，检查八种语言标签、依据文本转义及未确认状态：[输出](evidence/claim-fx-review-ui.log.txt)。隔离 [SQLite](evidence/claim-fx-review-sqlite.log.txt) 和[本机 D1](evidence/claim-fx-review-d1.log.txt) 分别以合成记录覆盖员工提交、独立审核、本人审批及跨租户拒绝；不连接真实银行或生产数据。

首次完整回归中，新建的已批准样本影响了后续测试依赖的共享数据，导致 [SQLite](evidence/claim-fx-review-order-failure-sqlite.log.txt) 和 [D1](evidence/claim-fx-review-order-failure-d1.log.txt) 各 6 项失败。将新测试移到既有共享数据测试之后重新执行，两种数据库[各通过 25 项](evidence/claim-fx-review-full-sqlite.log.txt)，[D1 输出](evidence/claim-fx-review-full-d1.log.txt)另存。这解决测试顺序干扰，不代表新样本已独立隔离。

后续安卓报销详情接入同样的依据、确认状态、最小单位比例及折算金额；无效数据显示不可用，未确认数据不显示折算额。Kotlin 定向测试 [2/2](evidence/claim-fx-android-unit.xml)；Android 8/API 26 隔离模拟器的中文合成组件测试 [1/1](evidence/claim-fx-android-api26.xml)，未连接服务端。八种语言资源编译通过，但除中文外没有视觉验收。仪器测试首次因 PowerShell 参数拆分而未执行，第二次因测试代码导入错误编译失败，修正后[重新运行通过](evidence/claim-fx-android-api26.log.txt)；[参数错误](evidence/claim-fx-android-command-failure.log.txt)和[编译错误](evidence/claim-fx-android-compile-failure.log.txt)保留。

网页新建和编辑手工收据现支持选择原币，输入两笔等值金额及汇率依据，并分别确认收据和汇率；切换币种或修改汇率会清除相关确认。金额使用各币种小数位转成整数，服务端保存目标最小单位与原币最小单位的整数比例；已有外币记录按保存的比例恢复，避免转换为浮点数。定向[组件及计算测试](evidence/claim-fx-entry-unit.log.txt)覆盖 JPY、KWD、无确认、无依据、非法小数位和历史比例往返；由网页转换函数生成的数据在隔离 [SQLite](evidence/claim-fx-entry-sqlite.log.txt) 和 [D1](evidence/claim-fx-entry-d1.log.txt) 完成创建、提交和独立审批。该测试不等于网页点击验收。

安卓新建及编辑手工收据现允许输入原币代码、等值金额和汇率依据，并要求分别确认；切换币种或更改汇率会清除确认。已有外币草稿保留精确比例和附件；不能安全解释的旧数据及 OCR 草稿仍拒绝编辑。Kotlin [外币输入](evidence/claim-fx-entry-android-unit.xml)、[草稿编辑](evidence/claim-fx-entry-android-edit-unit.xml)和[汇率查看](evidence/claim-fx-entry-android-review-unit.xml)共 7 项通过。Android 8/API 26 合成[组件测试](evidence/claim-fx-entry-android-api26.xml)实际输入日元和新元，验证未确认拒绝、确认后比例 90/100、修改后须重新确认；[最终运行日志](evidence/claim-fx-entry-android-api26.log.txt)。首次仪器代码[编译失败](evidence/claim-fx-entry-android-compile-failure.log.txt)，修正后首次实际运行因测试断言使用完整文本匹配而[失败](evidence/claim-fx-entry-android-assertion-failure.xml)，修正后通过。仪器测试只覆盖组件，不连接服务端或真实人员。

2026-11-02 使用独立合成 SQLite 库、实际本地 Vite 服务及 API 26 模拟器进行完整操作：[仪器测试 1/1](evidence/claim-fx-live-instrument.log.txt)，[APK 哈希](evidence/claim-fx-live-apk-hashes.json)。测试政策由服务端事先配置，不代表 HR 网页配置已验收。员工在安卓填写 JPY 1,500，人工输入 JPY 100 对 SGD 0.90 和合成依据；未确认汇率时被拒绝且没有新草稿，确认后创建、提交。另一个主管在安卓看到依据并批准；员工审核列表和跨公司详情请求被拒。[数据库只读回查](evidence/claim-fx-live-db-proof.json)核对 SGD 13.50、已批准状态及不同的提交/审批人。独立财务通过真实服务读取[工资来源快照](evidence/claim-fx-live-payroll-proof.json)，金额和版本一致；员工及另一租户财务被拒。该环节未计算或支付工资。旧仪器测试的金额字段定位已随标签变化更新并[重新编译](evidence/claim-fx-live-regression-compile.log.txt)，但未逐条重新运行。

在上述安卓测试数据库的独立副本中，显式启用 `HR_PAYROLL_CLAIM_SOURCES_ENABLED=true`，使用同一笔已批准外币报销，调用实际工资服务完成政策发布、财务预览及建草稿、独立财务审批、工资发布、员工服务读取和一笔合成现金付款登记。报销项目在员工读取的工资行中恰好出现一次；审批后重复选入被拒绝，发布前员工读取被拒绝；付款后报销的已付金额为 SGD 13.50，只有一条已付分配。[结果](evidence/claim-fx-payroll-journey-proof.json)、[运行日志](evidence/claim-fx-payroll-journey.log.txt)及[脚本快照](evidence/claim-fx-payroll-journey-script.ts.txt)。脚本依赖本机被忽略的合成夹具，并非可直接复用的生产操作脚本。首次运行因测试脚本错误地从详情读取工资行而[失败](evidence/claim-fx-payroll-journey-first-failure.log.txt)；新副本改为调用独立的工资行读取接口后通过。

独立自动回归还以真实报销服务创建外币申请并走同一受限工资路径，覆盖审批独立性、重复选入、发布权限、员工工资行、付款及幂等；[SQLite](evidence/claim-fx-payroll-final-sqlite.log.txt) 和 [D1](evidence/claim-fx-payroll-final-d1.log.txt) 定向通过，整套报销服务测试两种数据库各通过 25 项（[SQLite](evidence/claim-fx-payroll-full-sqlite.log.txt)、[D1](evidence/claim-fx-payroll-full-d1.log.txt)）。首次新增测试遗漏 `eq` 导入，分别在 [SQLite](evidence/claim-fx-payroll-first-failure-sqlite.log.txt) 和 [D1](evidence/claim-fx-payroll-first-failure-d1.log.txt) 失败，补齐后重跑。

随后使用已发布工资的独立数据库副本、实际本地服务和 Android 8/API 26 模拟器，合成员工从工资列表打开该工资，在工资行中看到 SGD 13.50 报销，且没有管理备注；另一租户请求同一工资详情被拒。[数据库只读检查](evidence/claim-fx-payslip-line-proof.json)确认该发布计算只有一条报销工资行。[仪器测试 1/1](evidence/claim-fx-payslip-instrument.log.txt)、[测试包哈希](evidence/claim-fx-payslip-apk-hashes.json)、[虚构数据截图](evidence/claim-fx-payslip-employee.png)。首次[测试包编译](evidence/claim-fx-payslip-compile-failure.log.txt)缺少 API 导入，随后首次[仪器运行](evidence/claim-fx-payslip-instrument-first-failure.log.txt)因测试代码嵌套线程同步失败；修正后重新构建和运行通过。发布前不可见由前述服务测试验证，本次安卓界面只测发布后；仅验证英语界面一条记录，不代表真实支付、完整工资单或全部语言验收。

随后核查发现安卓原先忽略服务端工资行的 `systemLabel`，中文界面因此可能显示英文“Approved reimbursement”。现保留并识别系统标记，翻译报销行标题、相同的系统说明及符合固定格式的报销来源，同时保留自定义文字和没有标记的旧记录。Kotlin [5 项测试](evidence/claim-fx-payroll-text-unit.xml)覆盖标记解码、旧响应及自定义文字；[八语言资源测试](evidence/claim-fx-payroll-locale-test.log.txt)核对安卓与网页对应文案一致。API 26 中文模拟器连接隔离本地服务，[1 项仪器测试](evidence/claim-fx-payslip-zh-instrument.log.txt)实际检查工资标题、展开说明、报销来源、SGD 13.50 和跨租户拒绝；[测试截图](evidence/claim-fx-payslip-zh.png)、[APK 哈希](evidence/claim-fx-payslip-zh-apk-hashes.json)。这不是其他七种语言的视觉或母语验收，也不自动翻译未带标记的历史数据。

上述工资路径依赖显式开关，不能据此认定默认生产配置已开放；现金付款只是测试账本登记，没有转账或现金交付。网页实际交互、其他安卓机型和实体手机、真实历史数据及其他语言视觉效果未验。网页币种列表取自运行环境的国际化数据，旧浏览器使用有限的后备列表；安卓使用系统货币数据并限制小数位为 0–3。币种精度依赖运行环境，历史合同未冻结精度元数据。折算展示不核验汇率来源或真实性，测试比例不是推荐汇率。上线前仍需确认适用汇率制度、不同币种精度、人工审核及真实付款的完整业务规则。CLM-009 保持存在缺口。

2026-11-05 审核展示修正：此前比例虽然标注最小单位，仍显示如“10 JPY → 9 SGD”，容易误读成 9 新元。网页与安卓现按各币种小数位显示等值金额，例如“JPY 10 → SGD 0.09”；保存的整数比例、折算和审批规则不变。网页定向测试覆盖日元和三位小数科威特第纳尔；安卓遇到无效或不支持的小数位时显示不可用。当前代码下隔离 [SQLite](evidence/claim-fx-current-sqlite-20261105.log.txt) 与[本地 D1](evidence/claim-fx-current-d1-20261105.log.txt)各一项合成服务动线从外币申请、独立审批走到工资发布和模拟现金登记，无真实资金流动。Android 8/API 26 独立测试包的中文界面使用应用实际金额格式化函数验证 JPY 与 SGD 的等值及折算金额，[仪器结果](evidence/claim-fx-equivalent-android-20261105.xml)、[APK 哈希与范围](evidence/claim-fx-equivalent-android-20261105.json)。首次 Gradle 因 Windows 回环连接失败，改短 Unix 域套接字目录后成功；一次补验准备因运行目录错误未修改代码，随后修正并复跑通过。未进行审核人网页交互、Android 真机、其他语言视觉或母语审校、真实汇率核验和生产付款。

同日网页补验：复制既有合成数据库，开发结构同步后以合成员工邮箱备用登录本地生产构建；员工打开先前已登记为已付款的虚构外币报销，实际页面显示“JP¥100 → SGD 0.90”及折算 SGD 13.50。[记录](evidence/claim-fx-equivalent-browser-20261105.json)保存组件和服务入口哈希。本轮仅查看员工详情，没有执行付款，也未验证审核人网页、正常工号登录、生产迁移、真实汇率或其他语言。首次工作空间读取失败，测试副本同步当前开发结构后恢复；此同步不证明正式迁移正确。

2026-11-05 主管网页审批补验：在上述开发结构同步的合成数据库副本中，由服务创建并提交 JPY 1,500 的人工确认申请；独立合成主管使用邮箱备用登录中文网页，在待审批列表查看“JP¥100 → SGD 0.90”、折算 SGD 13.50、合成汇率依据，填写意见并批准。页面显示已批准；只读数据库核对审核人与申请人不同、金额 SGD 13.50、已付和预留均为零。[记录](evidence/claim-fx-reviewer-web-20261105.json)。员工提交由服务创建，没有网页上传附件；单公司、合成数据，未验证实际工号登录、银行付款、其他语言、安卓或生产迁移。

2026-11-10 隔离中文网页中，合成员工手工填写 JPY 1,500 和 JPY 100 等值 SGD 0.90，上传并关联一张合成 PNG 后提交；独立合成主管查看汇率、附件并批准。隔离 SQLite 只读回查为 SGD 13.50、申请人与审核人不同，附件一份且未付款。未勾选汇率确认时原页面只给通用错误；修复后中文网页复测显示具体提示，勾选确认后消失。八语言文案有程序检查但未母语审校。该次采用邮箱备用登录，未验工号登录、附件下载、网络异常、真实汇率、付款及生产迁移。[证据](evidence/claim-fx-employee-web-20261110.json)。
