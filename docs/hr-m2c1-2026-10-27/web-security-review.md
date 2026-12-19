# M2-C1 Web 手工安全与恢复审阅

2026-10-27，基线30947b1。按仓库security-scan技能及checklist逐文件检查本批拥有的Web变化。当前未发现未解决HIGH/MEDIUM；这是手工审查，不替代root最终工作树/暂存确定性扫描，也不代表后端或Android已审完成。

| 文件                                                                                                     | 实际覆盖路径                                                                                                                                                      | 结论                          |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| [src/blocks/hr/time-batches-workspace.tsx](../../src/blocks/hr/time-batches-workspace.tsx)               | session/current company boot；URL精确batchId；账号/公司身份闭包拒绝迟到跳转；无权限不自动回退别家公司                                                             | 静态已审，无未解决HIGH/MEDIUM |
| [src/blocks/hr/time-batches/company.tsx](../../src/blocks/hr/time-batches/company.tsx)                   | configuration当前能力先于所有操作；401/403/404清当前scope恢复信封；查询中不显示旧内容                                                                             | 静态已审，无未解决HIGH/MEDIUM |
| [src/blocks/hr/time-batches/common.tsx](../../src/blocks/hr/time-batches/common.tsx)                     | 加载/请求中隐藏数据；错误优先；分页真实total，越界可回最后页；React文本渲染                                                                                       | 静态已审，无未解决HIGH/MEDIUM |
| [src/blocks/hr/time-batches/create.tsx](../../src/blocks/hr/time-batches/create.tsx)                     | 20/页跨页ID集合；all_matching由服务端展开，排除Set去重；日期/工地/搜索换域清选择；无默认八小时/空值造零                                                           | 静态已审，无未解决HIGH/MEDIUM |
| [src/blocks/hr/time-batches/detail.tsx](../../src/blocks/hr/time-batches/detail.tsx)                     | 单次POST推进预览，GET只读；完整进度独立显示；模板只未生成项，取消需理由且不删已生成记录                                                                           | 静态已审，无未解决HIGH/MEDIUM |
| [src/blocks/hr/time-batches/items.tsx](../../src/blocks/hr/time-batches/items.tsx)                       | available=false先返回最小摘要，不显示旧姓名/输入/目标；canEdit/canExclude/current version；精确ID详情仍重新授权                                                   | 静态已审，无未解决HIGH/MEDIUM |
| [src/blocks/hr/time-batches/list.tsx](../../src/blocks/hr/time-batches/list.tsx)                         | 服务器分页与active/cancelled真实筛选；精确批次恢复；不读workspace前20人冒充完整范围                                                                               | 静态已审，无未解决HIGH/MEDIUM |
| [src/blocks/hr/time-batches/units.tsx](../../src/blocks/hr/time-batches/units.tsx)                       | 单元成员/revision/hash由服务端；previewComplete及can\*双重限制；保存与提交明确分开，无批量批准                                                                    | 静态已审，无未解决HIGH/MEDIUM |
| [src/blocks/hr/time-batches/time-input.tsx](../../src/blocks/hr/time-batches/time-input.tsx)             | 空白与明确0区分；整数边界/成对时段由前后端验证；覆盖字段独立开关，24:00明确选取；不渲染HTML                                                                       | 静态已审，无未解决HIGH/MEDIUM |
| [src/blocks/hr/time-batches/use-batches.tsx](../../src/blocks/hr/time-batches/use-batches.tsx)           | Query键含user/company/view/params、AbortSignal和gcTime0；原信封同key重试/receipt回读；blocked单元明确失败；401/403/404重新确认configuration；迟到回执不写新公司UI | 静态已审，无未解决HIGH/MEDIUM |
| [src/blocks/hr/time-batches/recovery.ts](../../src/blocks/hr/time-batches/recovery.ts)                   | 同源/user/company隔离、版本1/24h/512KiB限制；只存未确认请求，不存姓名/响应/附件/凭据；损坏过期不自动重发                                                          | 静态已审，无未解决HIGH/MEDIUM |
| [src/blocks/hr/time-batches/recovery-cleanup.tsx](../../src/blocks/hr/time-batches/recovery-cleanup.tsx) | 全局认证状态确认退出/换账号清旧信封；普通网络失败不伪装退出删除未知写入；无自动重试                                                                               | 静态已审，无未解决HIGH/MEDIUM |
| [src/blocks/hr/workspace/navigation.tsx](../../src/blocks/hr/workspace/navigation.tsx)                   | 入口按time.write，不给只读财务/员工批次能力；携带companyId                                                                                                        | 静态已审，无未解决HIGH/MEDIUM |
| [src/blocks/hr/foreman-workspace.tsx](../../src/blocks/hr/foreman-workspace.tsx)                         | 工头入口携带当前company；页面及服务端仍重验time.write，入口不作为授权                                                                                             | 静态已审，无未解决HIGH/MEDIUM |
| [src/routes/hr-time-batches.tsx](../../src/routes/hr-time-batches.tsx)                                   | 仅页面路由，不导入服务端模块或直接提供数据                                                                                                                        | 静态已审，无未解决HIGH/MEDIUM |
| [src/routes/\_\_root.tsx](../../src/routes/__root.tsx)                                                   | 只挂载认证信封清理组件，未增加业务后台执行或外部网络目标                                                                                                          | 静态已审，无未解决HIGH/MEDIUM |
| [messages/en.json](../../messages/en.json)                                                               | 仅hr.timeBatch新增双语；区分输入草稿、工时草稿、已提交；定位/工资无新声明                                                                                         | 静态已审，无未解决HIGH/MEDIUM |
| [messages/zh.json](../../messages/zh.json)                                                               | 同英文键配对；明确单元原子/整批部分、跨夜分日期、空值不等于0                                                                                                      | 静态已审，无未解决HIGH/MEDIUM |
| [tests/hr-time-batch-web.test.mjs](../../tests/hr-time-batch-web.test.mjs)                               | 4个独立纯浏览器存储替身案例；不声称真实网络/浏览器/服务端通过，无私人fixture                                                                                      | 静态已审，无未解决HIGH/MEDIUM |

恢复信封只为结果未知的已发送命令保留原key/载荷。普通草稿、完整名单与进度以服务器为准，不从信封还原撤权项目的姓名或输入。原公司切换后可回原公司重新授权并核对回执；注销/换账号清旧身份。信封只保存在同一浏览器标签页sessionStorage，不保证销毁标签页或清空存储后仍存在；此时必须从服务器批次列表核对。

[4项专项原始日志](web/recovery-tests.txt)全部通过：26个ID及null模板原样恢复；user/company/origin隔离；过期/未来时间/损坏/未知版本清理；512KiB边界。用例使用Node内存sessionStorage替身，不是实际浏览器、TCP故障或后端幂等测试。测试可通过`node --import tsx --test tests/hr-time-batch-web.test.mjs`单独运行，不包含在仅匹配`hr-*.test.ts`的test:hr中。

没有新增SQL、shell执行、HTML注入、文件上传、外部URL目标或依赖。用户文字用React文本显示；API经既有api-client/Cookie/CSRF机制。完整执行成员和权限最终由服务端guard控制，客户端按钮不是安全边界。

根任务已实际完成26人跨页、服务器草稿恢复、第二单元冲突零写入、25条另行提交及最终构建精确原单/刷新，见[Web实操](web-results.md)。本轮没有Web真实TCP回应截断、撤权显示与退出/切公司迟到响应的完整逐步浏览器验收；上述静态与辅助测试结论不扩大为实操通过。当前源hash及每文件覆盖见[清单](web-security-review.json)，最终格式化后由root刷新核对。
