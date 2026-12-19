# M3B1 Web v1 人工安全与交互边界审查

日期：2026-10-28。范围是本批桌面 UI、typed client、双语字典与两个 focused test 文件。依 `.claude/skills/security-scan/SKILL.md` 及 `references/checklist.md` 逐文件检查；不替代 root 提交前的全工作区确定性扫描或服务端权限测试。

本报告是静态检查和本地 focused 验证。尚未运行 M3B1 候选服务、HTTP 或浏览器验收；不以源码存在推断功能已经实际通过。源文件字节清单见同目录 `web-source-v1.json`，测试前后核对见 `web-focused-frozen-v1.json`；脚本 `capture-web-v1.mjs verify` 只验证、不刷新历史 hash。

## 结果

| 级别 | 位置 | 结论 | 处理 |
| --- | --- | --- | --- |
| clean | 下列变更 Web 文件 | 未发现本次新增可达 HIGH/MEDIUM | 保持候选运行前静态结论，真实撤权与未知恢复仍待新服务 |
| 已修正 | `preview.tsx`、`quantity-picker.tsx` | 改实际日期不静默丢弃已选计量，但原范围之外的旧选择需能移除 | 保留提示，提供显式清空计量选择；缺勤明细仍可逐项编辑 |
| 已修正 | `detail.tsx` | 简明折叠不能遮住来源已变化、权限错误、未知写恢复 | 关键状态与错误留在折叠外，计算/发布内容版本变化重置折叠内容 |

## 逐文件覆盖

| 文件 | 检查与结论 |
| --- | --- |
| `src/blocks/hr/employee-workspace.tsx` | 原工资列表明确的、已验证 `payroll_upgrade_required` 才展示 V2 入口；错误分支不显示旧金额或假零，固定站内路由且携带当前公司 |
| `src/blocks/hr/payroll-settlement/actions.tsx` | 显示安全的作废阻断码；所有写仍依服务端 `can*`、版本与指纹，未增加绕过后继分配的入口 |
| `src/blocks/hr/payroll-settlement/advance-allocation.tsx` | 只调整 detail 类型；真实分页与选择能力保留，旧 finance 命令不改载荷/端点 |
| `src/blocks/hr/payroll-settlement/calculation-history.tsx` | 新待采用来源按不可变 calculationId 精确分页，不用今天来源填历史；权限失败由 QueryBody 隐藏旧数据 |
| `src/blocks/hr/payroll-settlement/detail.tsx` | 窗口日期与入账月分列；金额来自服务端；权限错误和来源状态不折叠；页内来源入口仍精确再授权 |
| `src/blocks/hr/payroll-settlement/finance-actions.tsx` | 只调整 detail 类型；付款仍是原精确工资/版本命令，计划支付日不参与已付推断 |
| `src/blocks/hr/payroll-settlement/intent-fields.tsx` | 通用输入类型兼容新旧意图；人工值不是 HTML、JSON 执行或任意服务动作 |
| `src/blocks/hr/payroll-settlement/list.tsx` | postingMonth/coverageMonth 分别传输且 AND；切筛选重置页码；以工资 ID 为键不按人/月合并，加载/错误不保留金额 |
| `src/blocks/hr/payroll-settlement/preview.tsx` | 新窗口显式必填、日期修改使预览失效；完整 epoch/abort 隔离迟到只读响应；保存固定已预览指纹；旧 source_month 保持 V1 |
| `src/blocks/hr/payroll-settlement/quantity-picker.tsx` | V2 真实 start/end 范围与分页；新旧接口不混；不可选仅可移除已有项，不授予新选择能力；可显式清空隐藏旧选择 |
| `src/blocks/hr/payroll-settlement/recovery.ts` | 原信封新增可选白名单 endpoint 元数据；缺失始终原 V1；只允许已知 action，V2 不接 policy 或旧 finance；不改恢复请求的 body/key |
| `src/blocks/hr/payroll-settlement/results.tsx` | React 文本转义；用户 label 原样保留；本单量×费率/金额先展示，技术证据可展开；来源权限和错误不被折叠 |
| `src/blocks/hr/payroll-settlement/use-payroll.tsx` | Query 按用户/公司/表示分离，旧回执按原 endpoint；写信封不把 endpoint 元数据发服务端；未知重试拒绝不证明首次未执行；撤权隐藏详情但保留原隔离恢复 |
| `src/blocks/hr/payroll-settlement/window-fields.tsx` | 不提供法定费率或默认 15 日截止；模板必须显式应用；posting/payplan 不由范围推导；没有任何 GET 写入 |
| `src/blocks/hr/payroll-settlement/window-results.tsx` | current_only 即使异常带 prior/cumulative 也不渲染；3.1b 累计仅展示，未套单单输入上限；待月末来源不伪零收入，canOpenRecord 才生成精确内部链接 |
| `src/blocks/hr/payroll-settlement/window-validation.ts` | 严格 ISO 往返、首尾 1–31 日、最多三月；人工缺勤按实际范围，绝不按 postingMonth；日期循环有31上界 |
| `src/lib/api-client.ts` | 只扩稳定 upgrade reasonCode 白名单，不信任错误返回任意执行指令；原 responseValidated 行为不改 |
| `src/lib/hr-payroll-windows-client.ts` | 固定 API 路径、URLSearchParams 与 typed DTO；只读带 AbortSignal；无裸外部 fetch、文件或 shell 入口 |
| `messages/en.json` | 人工复核入账/覆盖/计划支付、月末待采用、舍入差与逆序作废语义；不存在默认法律数值；真实可读性待浏览器 |
| `messages/zh.json` | 与英文相同边界；用户自定义 label 不被本地化覆盖；真实窄屏/大字待验收 |
| `tests/hr-payroll-settlement-web.test.ts` | 既有 M3A focused 10 项未改，包含原恢复/输入/系统标签边界；合成值，无私人 fixture |
| `tests/hr-payroll-windows-web.test.ts` | 新9项测试日期、覆盖、原信封、AND query、current_only 渲染及稳定 upgrade。新增逐键文案镜像测试已删，旧18/20次执行日志不回写 |

## 共同边界

- 不新增 SQL、shell、文件上传、富文本 HTML、外部地址或依赖，故本批无新的 SQL/命令/路径/SSRF 执行入口。
- 恢复存储沿原 origin/user/company 键、24小时 TTL 与512KiB上界；显式登出/换人清除。当前公司临时撤权只隐藏详情与操作，不将未知提交误判失败。旧信封不补窗口字段，不换 key。
- 员工不会由 UI 得到累计 head、前单 ID 或前单个数；服务端必须实际裁剪，UI 隐藏不是服务端数据泄露的替代防线。
- 会计规则、余额守恒、来源锁定、后继分配反向和跨公司权限仍由后端真实原子校验；这里的客户端输入校验不代表后端已完成。
- 本批真实浏览器至少应检查：同月两单、覆盖/入账 AND、半月截止、月末待采用、跨月份额、后继作废拒绝及合法逆序、本人公开/已阅/恢复和旧入口升级。M3B2补发、M3B3封账、完整M6视觉对标继续保留。
