# Android 验收脚本通过判定修复

这是0.14.1验收完成后的独立测试工具修复，**没有重新编译或更换main04 APK，没有修改旧输入/执行归档**。此前JUnit的assumption skip会输出`OK (1 test)`，仅匹配该文本或只排除status -3均可能假通过。

15个正式`mobile/android/qa/run-*.ps1`入口现在使用同一个解析器，保持各自原class/method选择、参数和业务检查。它要求预期class/method实际出现开始status 1与完成status 0、每个用例唯一、报告数量与成功数量一致，并具有正常instrumentation结束标记；拒绝-1/-2失败、-3忽略、-4条件跳过、零用例、缺少开始/完成、错类/方法及中止。单独的`OK`或ADB退出码不能证明通过。M3B2入口另转发可选expectedVersion，使现有0.14.1测试按显式版本断言，未放宽断言。

- [17个合成输出用例](synthetic-results.json)全部通过，含成功单方法/整类、多种失败和跳过；同文件还验证15个入口的实际instrumentation selector与判定器selector相同，每个接口均接受正常执行并拒绝assumption skip。
- [17个PowerShell源文件语法检查](syntax-results.json)无错误，[源清单](source-manifest.json)执行前后哈希一致。
- [既有93份冻结日志重解析](frozen-log-reparse.json)与归档规范结论全部一致；这是读取已有日志，没有重跑设备或改写历史结果。
- [真实正式入口执行](live-result.json)：`run-m3b2-local.ps1 -Phase reads -HostPort 3228 -ServerCandidate C3-3228-harness-hardening`，API36英文/C3真实服务、最终main04 APK，实际运行`positiveNegativeZeroAndUnavailableSettlementKeepFrozenFactsSeparate`并严格判定通过。只读正向/追回/零影响、冻结/当前分离、不可披露金额null、员工来源字段限制；没有新增财务写入。原始[仪器输出](live-output.txt)和6张实际截图在evidence目录。

本次新增真实执行1次，与原[93次业务/视觉归档](../android/README.md)分别统计，不将原有失败或跳过改计成功。新helper和QA脚本不属于main04运行输入/JVM构建输入。最终APK仍为`0b201f2522564b51a6f9dec4978aac53e8672c0d033a3db6801372df53360746`，测试APK为`86f9e3ff6da4eb7ad850fd919d413b546b104e954a1f482462638b2acba16fed`。

复现纯脚本检查：`./mobile/android/qa/test-instrumentation-result.ps1`。真实用例需私有的本地QA参数与已种子公司，不能对生产数据重放旧写入测试。此目录不含账号密码、Cookie或原请求密钥；[隐私扫描](privacy-scan.json)与[文件哈希](evidence-manifest.json)独立于旧Android归档。
