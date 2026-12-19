# M2-B Web 手工安全复核

日期：2026-10-27，基线 `66afe34`。按仓库 [security-scan skill](../../.claude/skills/security-scan/SKILL.md)及[核对清单](../../.claude/skills/security-scan/references/checklist.md)逐文件检查本批新增 Web、路由、导航diff与考勤翻译。**本责任范围没有未修复的 HIGH/MEDIUM。**这只是手工层；根任务负责最终确定性扫描/构建/真实网页，后端和 Android 另有审阅。本报告不以静态审阅冒充真实操作。

| 级别                      | 位置                                                                     | 问题与已实施修复                                                                                                                                                     | 验证边界                                                  |
| ------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| MEDIUM，已修复 WEB-SEC-01 | [company.tsx](../../src/blocks/hr/attendance-workspace/company.tsx)      | 同账号同公司改绑人员/权限后组件未卸载，旧收执、pending、表单或详情可能驻留。现在以当前personId和能力键重挂载Panels，清除旧局部状态。服务expectedPersonId校验仍保留。 | 静态分支+tsc；实际浏览器改绑待根任务验证，未预填通过。    |
| 正确性，已修复            | days.tsx / calculation.tsx / location.tsx / fences.tsx / time-detail.tsx | 移除无法命中的异常筛选；定位记录版与发布修订区分；真实来源使用取整后分钟；精确工时显示服务端正常/OT/休息分钟；已批准更正不再误显示待处理。                           | 展示修复不改变计算或审批授权；根任务统一最终build后复核。 |

## 每文件覆盖

| 文件                                                                                  | 实际检查内容                                                                                                                                                               | 结果               |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| [attendance-workspace.tsx](../../src/blocks/hr/attendance-workspace.tsx)              | 会话门控、companyId URL优先、user/company query key、切公司卸载、返回URL固定本地路由；bootstrap错误不保留旧内容。                                                          | 无遗留 HIGH/MEDIUM |
| [attachments.tsx](../../src/blocks/hr/attendance-workspace/attachments.tsx)           | 只构造固定同源私有下载路径，URLSearchParams编码；文件名React文本；上传company/person/date/purpose固定上下文，体积/MIME客户端检查及后端再次判定；晚响应只触达原已卸载表单。 | 无遗留 HIGH/MEDIUM |
| [calculation.tsx](../../src/blocks/hr/attendance-workspace/calculation.tsx)           | 真实来源POST查询按user/company/person/date/flags键隔离；禁止客户端提交observed；按钮依当前结果canSave/canCreateDrafts；旧数据refetch时隐藏；金额不在客户端计算。           | 无遗留 HIGH/MEDIUM |
| [clock.tsx](../../src/blocks/hr/attendance-workspace/clock.tsx)                       | 原事件payload固定重试；expectedPersonId/serverClock/version明确；区分accepted/review/rejected；localStorage仅随机安装ID，无GPS/照片/凭据；无Web持久离线成功假象。          | 无遗留 HIGH/MEDIUM |
| [common.tsx](../../src/blocks/hr/attendance-workspace/common.tsx)                     | QueryBody在pending/refetch/error隐藏旧数据，错误不继续显示详情；代码只映射静态翻译并通用兜底；React节点输出无HTML解释。                                                    | 无遗留 HIGH/MEDIUM |
| [company.tsx](../../src/blocks/hr/attendance-workspace/company.tsx)                   | 按服务capability展示本人/团队/维护入口；公司卸载清状态；本轮修复personId/能力变化key重挂载，清旧receipt/pending/forms/details/location。                                   | 无遗留 HIGH/MEDIUM |
| [correction-form.tsx](../../src/blocks/hr/attendance-workspace/correction-form.tsx)   | 冻结base指纹、原操作与目标版本；指纹变化禁提交；附件尚未上传/进行中禁提交；supersedesId仅跟随已有批准更正；原因文本且限长。                                                | 无遗留 HIGH/MEDIUM |
| [corrections.tsx](../../src/blocks/hr/attendance-workspace/corrections.tsx)           | 精确id重新读，canReview/canCancel能力与pending状态由后端；理由版本必填；同源固定命令，403等使查询重验并清旧显示。                                                          | 无遗留 HIGH/MEDIUM |
| [days.tsx](../../src/blocks/hr/attendance-workspace/days.tsx)                         | 按授权month/date读取，outside_scope无动作；逐行占位/更正capability；source事件与工时精确导航；筛选改为后端实际具体码及综合待核，移除永远空的类别。                         | 无遗留 HIGH/MEDIUM |
| [event-evidence.tsx](../../src/blocks/hr/attendance-workspace/event-evidence.tsx)     | 原始/有效分别展示，位置仅canReadPreciseLocation允许；文本/数字React输出；附件不隐式加载；人脸与活体状态单列不等于GPS证明。                                                 | 无遗留 HIGH/MEDIUM |
| [events.tsx](../../src/blocks/hr/attendance-workspace/events.tsx)                     | 服务分页/total与精确id；month/date/person/site/disposition固定字段，变筛选回页1；只canOpen展示详情，授权重验。                                                             | 无遗留 HIGH/MEDIUM |
| [fences.tsx](../../src/blocks/hr/attendance-workspace/fences.tsx)                     | 管理入口由父capability控制，服务再次授权；草稿/发布采用id+CAS，站点在链内固定；明确数字范围，0坐标有效，版本与发布修订文案不混同。                                         | 无遗留 HIGH/MEDIUM |
| [location.tsx](../../src/blocks/hr/attendance-workspace/location.tsx)                 | 仅用户点击调用前台geolocation；卸载/generation拒晚回调；monotonic年龄增加；无第三方位置请求，精确坐标仅授权详情；记录版本与发布修订区分。                                  | 无遗留 HIGH/MEDIUM |
| [operation-editor.tsx](../../src/blocks/hr/attendance-workspace/operation-editor.tsx) | 分页选择真实原事件/组，保存outcomeVersion和固定clientRef；不传客户端before；公司本地时区唯一映射，DST gap/fold拒猜；服务重验日期工地。                                     | 无遗留 HIGH/MEDIUM |
| [person-picker.tsx](../../src/blocks/hr/attendance-workspace/person-picker.tsx)       | 人员候选服务器按月份范围分页，query key含上下文；选择只使用返回id；字符串文本显示。                                                                                        | 无遗留 HIGH/MEDIUM |
| [site-picker.tsx](../../src/blocks/hr/attendance-workspace/site-picker.tsx)           | 工地候选服务器按人员/日期分页，已选id精确加载，不扫描首20条；参数固定与编码，关闭旧范围错误时不加载详情。                                                                  | 无遗留 HIGH/MEDIUM |
| [time-detail.tsx](../../src/blocks/hr/attendance-workspace/time-detail.tsx)           | mobile/timesheets?id精确读取现有鉴权，user/company/id键，无权空态；既有can\*决定更正/审批/作废，变版本后重验考勤；正常/OT/休息取服务字段。                                 | 无遗留 HIGH/MEDIUM |
| [time.ts](../../src/blocks/hr/attendance-workspace/time.ts)                           | 严格日期分钟形状，公司时区offset候选唯一才接受；无shell/URL/HTML；8项日期边界测试为独立算法证据。                                                                          | 无遗留 HIGH/MEDIUM |
| [use-attendance.ts](../../src/blocks/hr/attendance-workspace/use-attendance.ts)       | 所有query按user/company/view/params隔离+AbortSignal+gcTime0；写固定同源API和payload幂等；卸载不刷新别的上下文；权限/版本错误重验当前prefix。                               | 无遗留 HIGH/MEDIUM |
| [hr-attendance.tsx](../../src/routes/hr-attendance.tsx)                               | 只挂载固定工作台，不信URL公司为权限；认证由UI入口/后端共同实施，无重定向拼接任意域。                                                                                       | 无遗留 HIGH/MEDIUM |
| [employee-workspace.tsx](../../src/blocks/hr/employee-workspace.tsx)                  | 仅本批导航diff：固定/hr-attendance且编码当前companyId；实际访问权限由目的页API决定。                                                                                       | 无遗留 HIGH/MEDIUM |
| [foreman-workspace.tsx](../../src/blocks/hr/foreman-workspace.tsx)                    | 仅本批导航diff：存在当前company才展示，固定本地route和编码companyId；不授予额外团队范围。                                                                                  | 无遗留 HIGH/MEDIUM |
| [navigation.tsx](../../src/blocks/hr/workspace/navigation.tsx)                        | 仅本批导航diff：固定本地route及当前companyId；finance点入仍由configuration/API拒绝无绑定考勤数据。                                                                         | 无遗留 HIGH/MEDIUM |
| [en.json](../../messages/en.json)                                                     | 仅本批hr.attendance.\*新增/更新键；纯静态提示，无凭据、外部URL或HTML执行；人工/GPS/识别/模拟状态区分。                                                                     | 无遗留 HIGH/MEDIUM |
| [zh.json](../../messages/zh.json)                                                     | 与en考勤键成对；状态/用途/版本/未知值均有中文，说明非现场身份与非自动扣薪；翻译键数不作为UI验收数。                                                                        | 无遗留 HIGH/MEDIUM |

共 25 个文件；[JSON清单](web-security-review.json)逐文件记录SHA-256。导航只审本批新增hunk，其他组件逐文件查看；翻译仅考勤键，共 369 对，双语缺键检查为0；85个后端实际原因/计算说明码均有中英文，unknown兜底保留。固定同源API与URLSearchParams避免任意URL/脚本拼接；未新增dangerouslySetInnerHTML、第三方位置上传、客户端密钥或照片日志。

React Query按user/company及具体查询参数隔离，gcTime=0且读取提供AbortSignal；未绑定/权限错误不继续展示旧详情。尚在飞行中的POST可在服务端完成，因此按钮结果只能回到原组件/上下文，不声称取消网络就回滚业务。所有写入仍需服务端当前身份、scope、版本和幂等验证。

私有附件通过固定同源授权GET下载，没有storageKey/publicURL；文件名、原因、人员/工地名均按React文本显示，无HTML注入。客户端MIME/体积提示仅改善交互，服务器签名、尺寸与父对象权限是实际安全边界。原有TimeConflictActions的通用toast不是新业务授权，精确记录读取仍逐次鉴权。

实际前台定位、剪断响应/切公司、改绑重绘、私有下载及中英业务操作由根Web/Android证据补齐；本报告不声称这些已经由浏览器执行。

## 历史来源入口修复后的补充复核

后端新增可选 `sourceCurrent` 后，保存结果顶部单独显示“来源仍有效”或“来源已变化，请重新计算”；缺字段采用原兼容说明。客户端不从 `canCreateDrafts` 推断新鲜度，不改授权逻辑，不覆盖历史数值。此处仅复核 `calculation.tsx` 与双语键；TypeScript 退出码 0。更新三文件 SHA-256，实际最终浏览器回读见 [Web 报告](web-results.md)。后端跨日业务指纹、旧格式兼容及两库测试由后端报告单独确认，不纳入此静态复核的已通过范围。
