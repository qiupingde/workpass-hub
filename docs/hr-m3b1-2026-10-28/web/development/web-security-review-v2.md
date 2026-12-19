# M3B1 Web v2 与计量保护独立审查

2026-10-28。v1静态报告与20运行源原执行哈希保留，v2仅对其中两份messages追加4个用途键；旧原字节重建后与v1 SHA完全相同，另存只读证据。Web27、数量服务/DTO6、测试5共38文件清单在web-source-v2.json，原v1不刷新。root另外维护workspace兼容桥接与后端工资适配，不在本38文件的owner范围。

按仓库security-scan SKILL与checklist逐文件检查SQL/权限/逻辑/泄露/XSS/跳转/原子性。没有发现遗留可达HIGH/MEDIUM；本次修正旧计量恢复的MEDIUM逻辑缺口：原写响应未知后，重复POST当前403/409不能证明最初未提交，现保留原信封。确定性全工作区扫描由root提交前执行；本报告不声称已扫描尚未完成的他人diff。

## 本次新增或扩展逐文件检查

| 文件 | 检查结论 | SHA256 |
| --- | --- | --- |
| `src/blocks/hr/work-quantities/preview.tsx` | 原生用途选择，改值失效当前预览；替代用途disabled且服务也拒改；读取epoch和AbortSignal继续；create冻结已预览mode/fingerprint。 | `7e9c9169d8e5438bb6f5cc5591ed1cc27eaa1966a353882d1cab31868c39c547` |
| `src/blocks/hr/work-quantities/result.tsx` | 安全React文本显示用途；旧缺省all，不查当前政策补旧历史。 | `2922a18b0832eb77c75f055e0cb0ee94752f45be347d85324abb1970e10160e7` |
| `src/blocks/hr/work-quantities/recovery.ts` | 首次validated拒绝可判定；未知原写重试的拒绝不证明原请求未执行。 | `5ee6432d4c79c566659983fd3e19ad60fb257845b92233c858f2fb35525b6e39` |
| `src/blocks/hr/work-quantities/use-quantities.tsx` | run仅true、retry仅false；未知失败保留原origin/user/company隔离信封；成功完整receipt才清；权限错误使配置/详情失效而不伪造成功。 | `a28c0ee28c4be60fd138b0132c19a98d683d21eac609f3be69cafdb2f7ec7b5b` |
| `src/blocks/hr/assistant.tsx` | 仅新payroll_window专用来源桥接，固定本地URL+locale；精确目标接口再次鉴权，旧reference原路径保留。 | `95d4bd2d717b45f9819cbd9439093c5457271e81fbed4ac0d5f3048cfe2c36b5` |
| `src/blocks/hr/notification-center/state.tsx` | 源GET仍权威授权；异步等待身份+generation+卸载校验后再跳转；标读非工资写，旧公司迟到结果不导航。 | `5b76ac3b6c8720a97468d96949a2bd53cdfc4503432808e87c9a16099ea02a73` |
| `src/lib/hr-source-navigation.ts` | 严格payroll_window与UUID集合，只构造站内精确company/id管理读路由；旧payroll不劫持，不信任外部链接。 | `2b2194b5cdc36c569591f03d6658737faf5e91093d510c8b15dc8cb657856a8b` |
| `src/config/hr/work-quantities.ts` | 仅新增可选mode；旧缺省all；不增加金额权限或任意动作。 | `76bf9d05e5c070e73e91af122ef6a1b296d6d60e6984a5c4ad2a2c84b11d29d1` |
| `src/modules/hr/work-quantities/shared.ts` | 严格all/allowance_only枚举；读取冻结sourceJson；旧省略不加哈希字段。 | `0476f4229f7573c2bb26e45ebfe30e1f70c33053a1515fb47a7791f4e2b0945c` |
| `src/modules/hr/work-quantities/preview.ts` | only仍遵守适用津贴公式；不输出调整、不占调整claim；mode绑定指纹和冻结源；完整来源集合与CAS保留。 | `0150b82e707ec92d5347f71aaed994fd0bfab52e620442bf77777fa2531c4a76` |
| `src/modules/hr/work-quantities/payroll-protection.ts` | 所有SQL参数绑定并限定company/person；active approved直接quantity claim及timesheet snapshot引用同查；完整调整业务/实际/计划依赖日；返回atomic同谓词。 | `06ab124f33a95f6b114130c3f5f37fdbbe38e46475c46b56fb4d958459f8a049` |
| `src/modules/hr/work-quantities/statements.ts` | replace不收mode且继承旧purpose；新旧调整均保护；采用/claim/权限/版本在同atomic事务复核；旧receipt重放不二次执行。 | `271df73fc05c07bd7bec92d24ce7468353ab206ac9783bfa25536c6d7b97152b` |
| `src/modules/hr/work-quantities/reads.ts` | 管理canConfirm/cancel/replace与写入同一保护；旧已确认历史仍精确授权，员工/主管费率边界不扩大。 | `56c4b816017d078562ef4050f0ac52137815925f160e11cd443f3e9073a851f6` |

原v1的其它18运行文件未变，逐项复核结论沿web-security-review-v1.md；messages只有中英用途与解释，采用React文本，没有HTML/执行指令。

## 已执行验证及边界

- 新QP01–QP06 SQLite 6/6，真实本地workerd D1 6/6；最后冻结字节D1复跑6/6，前后38/38哈希相同。QP03/04是在真实服务批准采用后执行之前准备的atomic guard，证实collection phantom不会放行；不是声称已做TCP并发故障注入。
- 既有SQLite service16 + math19=35/35；既有invariants3通过。既有真实D1 service16 + invariants3 + canonical1000/2000行capacity1 + 31rich真实命令链capacity1=21/21，0跳过。1000canonical为明确SQL合成seed，生命周期真服务；不冒充1000次HTTP审批。
- 最终focused29/29：既有工资10 + 新窗口9 + 既有数量8 + 数量恢复负测1 + 新精确导航1。最后运行日志web-focused-frozen-v2.txt；freeze前同29执行保留。
- 独立ignored QP07真实SQLite 1/1，另验证先deferred未采用→半月核定→新增后期来源→替代未采用only单→月末采用。该probe未加入正式Node suite总数。
- tsc本轮仅新路由树未生成1项；root候选构建/完整tsc另证，不把本次不完整tsc记为通过。
- 首轮QP测试4失败为测试政策publish误传result多余字段（strict schema拒绝）；改为id/version后通过，原日志保留。
- 真实浏览器、截断回包、公司撤权及native后半月时序仍需新3188候选实操；本报告不将服务测试或代码存在当作UI验收。

核验：`node work/m3b1/capture-web-v2.mjs verify` 仅校验，不改历史清单。不得用当前哈希覆盖v1。
