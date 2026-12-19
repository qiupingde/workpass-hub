# M3A Android 候选 01：待真实服务验收

版本 0.12.0 / versionCode 13。尚未复制为最终父 outputs 交付；旧 0.11.0 交付 SHA 保持不变。

- debug / release / instrumentation APK 构建成功，实际哈希见 candidate-results.json。
- 286 不同 JVM 用例分别在 debug 与 release 各执行一次，合计 572 次，均 0 failure/error/skip。构成是既有 260 + 新 settlement 20 + 新非合作竞态 6。临时旧列表安全 Controller 的 12 项中间测试已迁移/删除，不重复计入当前 286。
- debug/release lint 0 error，分别 35/36 warning。既有 29；本批新 UI 替换旧工资显示后 6 个旧 string 尚未使用，release 另有只被旧仪器引用的 no_payroll 资源。无新增权限/传输/金额安全 warning。保留原文案避免为告警数做无关变更。
- Android 36 x86_64 模拟器上的 4 项 Keystore 用例实际全部通过：密文重开、全身份/AAD隔离、损坏不覆写、双实例12轮竞争。它们不连接工资服务，不能替代真实业务验收。
- runtime 102、JVM 20、instrumentation 31 个输入在构建前捕获，结束后 SHA 与 bytes 全部相等。捕获脚本 ../../android/capture-build-inputs.py candidate01 --verify 只核验不重写。
- 8 个原生业务方法及双语 runner 已编译，等待根任务的新候选服务与独立合成数据。reads/history/ack/lose/recover/network/revoke/management 尚未执行，不能标 PASS。
- 本批逐文件人工安全审查清单见 security-reviewed-files.json；未发现当前可达 HIGH/MEDIUM。初步 worktree scanner 在 UTF8 模式扫描 102 个当时变更文件 clean，日志在上一层。第一次 Python 默认 GBK 解码失败保留，不作为扫描通过，也没有修改扫描器。

release 产物未签名；此处仅验证可编译。生产签名、实体手机、真实员工/财务数据、生产发布均不是当前候选验收范围。
