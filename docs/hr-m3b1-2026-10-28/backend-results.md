# M3B1 后端执行记录

本记录只涵盖本代理负责的窗口服务与受影响旧服务。主线程的迁移、纯数学 oracle、范围保护、容量、完整 HR 与构建，以及 Web/Android 原生验收分别记录，不重复累加。

## 已实现边界

新 `/api/hr/payroll-windows` 使用显式 V2 实际日期窗口、入账月与计划支付日。保存后定义固定；旧整月工资与新窗口通过共同月份协调及范围条件阻止重叠。实际自然月的经济组件使用精确累计舍入，批准写入不可变分配流水，逆转必须从尾部执行。新来源工资继续独立批准、显式发布和本人主动已阅，付款/银行占用沿既有独立账务状态。

旧 V1 对当前授权可见的窗口集合明确要求升级，原成功请求的回执优先按原载荷恢复。员工只得到本单金额和舍入调整，prior/cumulative 为 null，不能据 head 或后继阻断推断未发布工资。新窗口冻结量价或分配 JSON 损坏时拒读、拒逆转，不改用当前值。

固定月津贴在覆盖月末的窗口采用；前半月只有明确待采用来源。计量 `allowance_only` 目的由产品代理维护，工资 adapter 按保存目的重建且不把它当成调整权威。已采用完整业务日依赖仍跨出小窗口受保护。

## 执行结果

| 执行                       | 结果                                                                                                | 证据                                                                                                                                                                                                           |
| -------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 开发 SQLite 首轮           | WB01 通过，WB02 reopen 后由创建者 finance 批准被正确拒绝；测试改由另一 admin 审核                   | [service-sqlite-first.txt](backend/service-sqlite-first.txt)                                                                                                                                                   |
| 开发 SQLite 第二轮         | 7/7                                                                                                 | [service-sqlite-second.txt](backend/service-sqlite-second.txt)                                                                                                                                                 |
| 开发 SQLite 第三轮         | 10/10                                                                                               | [service-sqlite-third.txt](backend/service-sqlite-third.txt)                                                                                                                                                   |
| 开发真实 D1 第一轮         | 10/10                                                                                               | [service-d1-first.txt](backend/service-d1-first.txt)、[service-d1-first-metrics.json](backend/service-d1-first-metrics.json)                                                                                   |
| 加强读取 SQLite 第四轮     | 12/13；唯一 WB12 旧 regex 未包含实际正确 403 `Membership changed`，随后改为明确 HrError/status 断言 | [service-sqlite-fourth.txt](backend/service-sqlite-fourth.txt)                                                                                                                                                 |
| 加强绑定 SQLite 第五轮     | 13/14；唯一 WB14 准备数据误选已绑定人员，既有唯一绑定规则正确阻止                                   | [service-sqlite-fifth.txt](backend/service-sqlite-fifth.txt)                                                                                                                                                   |
| WB14 修正数据后定向 SQLite | 1/1；改用真实新建且未绑定人员，原回执/已阅/详情均受当前绑定限制                                     | [service-sqlite-wb14-final.txt](backend/service-sqlite-wb14-final.txt)                                                                                                                                         |
| 当前全部窗口主链真实 D1    | 14/14，0 skipped，100,852 ms                                                                        | [service-d1-second.txt](backend/service-d1-second.txt)、[service-d1-second-metrics.json](backend/service-d1-second-metrics.json)                                                                               |
| 旧工资与金融受影响真实 D1  | 55/56，0 skipped，184,394 ms。唯一固定旧消息 regex 失配；完整运行未截断                             | [backend-affected-d1-final.txt](backend/backend-affected-d1-final.txt)                                                                                                                                         |
| 受影响回归输入校验         | 1,087 文件 before/after 完全一致                                                                    | [backend-affected-d1-final-inputs-before.json](backend/backend-affected-d1-final-inputs-before.json)、[backend-affected-d1-final-inputs-verified.json](backend/backend-affected-d1-final-inputs-verified.json) |
| WB13 补充实际导出：SQLite  | 1/1，0 skipped，9,513 ms                                                                            | [bank-window-export-sqlite-final.txt](backend/bank-window-export-sqlite-final.txt)                                                                                                                             |
| WB13 补充实际导出：真实 D1 | 1/1，0 skipped，19,918 ms                                                                           | [bank-window-export-d1-final.txt](backend/bank-window-export-d1-final.txt)                                                                                                                                     |
| 构建前独立完整 TypeScript  | 唯一新 route 尚未生成；其他无诊断，最终由根构建生成复核                                             | [backend-tsc-third.txt](backend/backend-tsc-third.txt)                                                                                                                                                         |

受影响 D1 56 项分别为 M3A 20、operations 14、bank-export 16、consistency 6。失败精确为 `tests/hr-business-consistency.test.ts:248` 期待 `/Approved payroll freezes/`，服务返回正确 409 `Approved payroll protects these employee dates. Resolve payroll before changing time.`。该轮执行期间未修改断言，不能把原日志写成全部通过。冻结结束后主线程只修确切消息断言，另以真实 D1 执行受影响旧 consistency/time-batch 合计 32/32；该独立执行由根任务归档，不与此处 56 项或主 14 项相加。

## 主链范围

- WB01：实际 create/approve/publish、员工已阅、撤回及旧原键恢复。
- WB02：两半月累计一次舍入，首单批准使后单旧草稿 stale，refresh 后精确余量；逆序 void 与同窗口关联重开。
- WB03–04：实际范围跨模式互斥、同入账月非重叠独立、31 日跨三自然月分母、32 日拒绝、显式字段和不可变定义。
- WB05：V1 升级门禁仅在授权可见集合发生，不泄露未发布或他人员窗口；旧月 V2 无假新字段。
- WB06、09：真实竞争与最终 atomic 边界变化，零部分工资、claims、分配、审计回执。
- WB07、11：缺失分配、损坏 amount/month/prior/key/JSON、缺失 line rounding 等 fail closed，不能借作废释放累计 head。
- WB08、13：两窗口独立旧预支/付款/冲回；真实合成银行批次分别占用，阻止手工付款和作废旁路。WB13 后续补充实际 export/download：相同人员及入账月保留 2 条独立银行指令，合计 300,000 分（145,161 + 154,839）；ASCII/CRLF 字节、recordCount、checksum、同键及新键重复导出复用产物、第二次下载全部一致。原加密 batch snapshot/artifact 不变，实际 payment 行仍为 0。
- WB10：公共旧 workspace 升级要求不阻断已显式协商的内部通知和 agent；实际范围及精确 window 来源标识。
- WB12、14：旧路径原批准回执恢复、撤权拒绝、人员重绑定拒绝原已阅和明细，原已阅事实保持。

## 度量与隔离

当前主链 D1 对 preview/create/approve 的独立服务采样分别为 7/15/33 个 binding calls、17/59/110 SQL statements，最大单项绑定 21、SQL 1,865 bytes、绑定值 11,281 bytes。只抽样这些标签，不能当作所有端点或最大容量。初始化、认证与 UI/网络不在调用计数中；不是生产 CPU/延迟证明。独立最大容量由根任务记录，勿把其统计混入本表。

所有本次主测试数据库只在 `work/m3b1/isolated` 建立；旧回归运行时显式将 TMP/TEMP 指向同一目录，并沿已有安全 cleanup。数据库环境在应用导入前确定并核对，不连接既有 3178 或历史库。银行账户、用户、密码变量及模板均为隔离测试构造，不是生产凭证或银行兼容认证。

人工审查和逐文件哈希见 `backend-security-final.md`、`backend-security-source-hashes.json`（35 个本方增量文件、5 个测试输入）。此前执行日志保持原字节，不以当前元数据改写旧执行来源。提交前仓库统一安全扫描、最终整合结果由主线程补齐。

## 归档来源与局限

本页表格中的文件位于 [backend](backend/)。[人工安全审查](backend/backend-security-final.md)覆盖 35 个本方增量文件，当前哈希和 5 个测试输入见 [当前元数据](backend/backend-security-source-hashes.json)。[旧元数据](backend/backend-security-source-hashes-before-export.json)保留 WB13 补充前的测试哈希；[差异记录](backend/backend-review-metadata-changes.json)显示运行源 0 变化，只有 WB13 导出断言和主线程旧 consistency 消息断言改变。元数据不是执行前后捕获，不将它冒充缺失的开发期输入清单。

受影响 56 项具有完整 before/after 1,087 输入验证；主 14 项、WB13 定向补充保持各自日志及实际记录的测试哈希，不伪造额外 before 清单。所有原日志按原字节复制。[证据清单](backend/evidence-manifest.json)及验证脚本负责核对归档本身。未复制数据库、私有 fixture、认证 cookie、账号密码或原请求密文。Web 故障恢复单独归档，不计作后端 Node 测试。
