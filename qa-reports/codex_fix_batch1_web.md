# WorkPass Hub 第一批 Web 与后端修复记录

2026-12-12 · 工作目录 `D:\项目Cloudflare部署\workpass-hub-main`

## 验收结论

两批涉及文件的 TypeScript 错误为 **0**。全项目仍有 **1** 个未改动测试文件的类型错误。按用例去重并计入容量补跑后，**760 项中 758 项通过，2 项失败，0 项未执行**。详细失败原因见末节。

本次仅处理用户指定的 Batch 1B 清单及相关回归。没有修改 Android、银行导出业务、自定义域名、Face Tunnel 或 BUG-CF-01。银行导出入口沿用公共导航组件。没有部署、执行 QA 或生产数据库操作，也没有修改数据库结构。数据库类测试使用本地隔离夹具。

## Batch 1A 核对

当前目录没有 Git 元数据，无法逐行还原上一批差异。以下 19 个源码文件依据用户给出的批次范围、同一时段的文件修改记录和现有实现核对。另列 4 个同期测试文件。个别文件在 1B 继续修改，两批文件数不可直接相加。

| 问题 | 已有实现及边界 |
| --- | --- |
| BUG-BIZ-01 | 报销列表和详情显示疑似重复收据警示，详情保留提交人的说明。列表依据草稿中的重复确认标记提示，不展示其他人的报销内容。 |
| BUG-BIZ-02 | 报销表单、服务端错误响应和上传接口区分金额、额度、必需凭证、日期、文件大小及类型等错误。文件提示说明 3 MiB 上限与 PDF、PNG、JPEG 格式。 |
| BUG-BIZ-04 | 配置、额度、详情和列表等读取设置 20 秒超时，写入和上传设置 45 秒超时。登录回跳保留报销路径和查询参数，减少长时间等待和刷新后语言丢失。 |
| BUG-WEB-01 | 报销列表和详情展示单号前 12 位，完整 ID 放在标题属性中。有收据号时在收据明细展示。 |
| BUG-WEB-04 | 尚未确定币种时，原币金额标签省略空括号。 |
| BUG-BIZ-03 | 按新加坡日期限制未来费用日期，覆盖新建、草稿、里程及后端校验。 |
| BUG-BIZ-05 | 班内休息时长达到或超过班次跨度时，单独提示休息时长必须小于工作总时长。 |
| BUG-BIZ-06 | 请假预览检查待审批和已批准申请的重叠。提交错误交由表单显示，列表不再重复显示。1B 修正该条件表达式的类型。 |
| BUG-AND-05 | 仅核对 Web 和服务端部分。本人电话和紧急联系电话可留空，非空要求至少 6 位数字、最多 30 个字符，并限制允许的符号。 |
| BUG-AND-06 | 服务端将 face_cropped 映射为退远、完整入框并重拍的提示，并提供中文文案。 |

### 1A 文件

```text
src/blocks/hr/claims-workspace.tsx
src/blocks/hr/claims/draft-editor.tsx
src/blocks/hr/claims/duplicate-copy.ts
src/blocks/hr/claims/eligibility.tsx
src/blocks/hr/claims/error-copy.ts
src/blocks/hr/claims/mileage-editor.tsx
src/blocks/hr/leave-workspace/requests.tsx
src/blocks/hr/profile-change/employee.tsx
src/lib/hr-claim-date.ts
src/lib/hr-contact-phone.ts
src/modules/hr/claims/service.ts
src/modules/hr/claims/validation.ts
src/modules/hr/face/provider.ts
src/modules/hr/leave-management/preview.ts
src/modules/hr/operations/time-plan.ts
src/modules/hr/profile-change/service.ts
src/routes/api/hr/claim-receipts.ts
src/server/hr/claim-error-response.ts
src/server/hr/error-localization.ts
```

同期测试为 `tests/hr-batch1-validation.test.ts`、`tests/hr-claims-date-validation.test.ts`、`tests/hr-leave-attendance.test.ts`、`tests/hr-profile-change.test.ts`。

## Batch 1B 修复

| 项目 | 改动与验证 |
| --- | --- |
| 1 · TS2322 | `requests.tsx:224` 使用三元表达式。提交分支返回 null，避免把 false 传给 ErrorNotice。 |
| 2 · BUG-BIZ-07 | 单笔与批量工时共用 prepareTimeSubmit。保留进入本批时已有的重叠预检和原子写入保护，修正成功回执重放被后来批准的假期误拦的问题。批量预警文案改为提交前处理。 |
| 3 · BUG-WEB-05 | 公共 Link 对 HR 路径和登录链接分开传递路径、查询参数和片段，保留路由语言重写。HR 登录回跳路径也做本地化。工作台退出成功后跳到当前语言的登录页，保留来源路径和查询参数，包括 setup 的公司参数。报销页增加服务端渲染保护。 |
| 4 · BUG-WEB-06 | 工头顶部快捷入口复用侧栏权限判断。无对应权限且未绑定可自助访问的员工时，不显示休假权益和公假入口。 |
| 5 · BUG-WEB-02 | 工作台头部允许换行，公司名或选择器最小宽度 180px，小屏独占一行。窄屏隐藏桌面侧栏并限制横向溢出，抽屉退出时隐藏内容。 |
| 6 · BUG-WEB-03 | 登录页面的默认落点改为 /hr，中文为 /zh/hr。沿用现有回跳校验和显式目标优先级，未改变通用重定向工具的默认值。 |
| 7 · BUG-WEB-07 | 补入 hr.source.profileChange 的“资料变更”和“Profile change”，以及另 22 个缺失的审计来源名称。对后端直接声明的 50 种 entityType 检查中英文键，均存在。 |
| 8 · BUG-WEB-08 | 公司代码输入框将连字符转义。用实际 TSX 属性值建立 v 模式正则，验证 COMPANY-01 合法，首字符为连字符、纯小写、过短和过长样例均被拒绝。 |
| 9 · BUG-WEB-09 | 账号页改用 WorkPass Hub 资料、安全和工作台文案。排班计划、团队、自动排班与休假权益增加搜索提示。查看全部提醒与侧栏一致要求 application.read。公司尚未确定且引导查询仍在进行时显示加载状态，保留已加载公司的页面状态。 |
| 10 · BUG-WEB-10、11 | 人员分类表单使用“状态 / Status”作为字段名，原归档值和选项保持不变。主内容底部留出 6rem，让最后一行操作可滚动到悬浮助手上方。 |

### 请假冲突与计薪边界

工时保存只生成可修正的草稿。已批假期与正工时重叠时，单笔和批量提交返回 409，草稿和版本保持原状。提交预检后、写入前发生的批假也会触发原子保护。批量入口在预览时仍给出警示。

如果工时先提交、假期后批准，历史工时可保留在已提交状态，不能继续审批通过。已有成功请求的相同回执重试不重复写入，仍由 previousOperation 校验操作者、请求内容、动作和当前成员身份。相邻且不重叠的分段不按整天一律禁止。

`payroll-settlement/source-data.ts` 只把已批准工时交给 `source-time.ts`，上日跨夜记录只用于冲突检查。年假不会作为无薪假扣款来源。回归实际读取结算来源，验证已批年假对应的已提交工时数为 0，也验证了审批互斥。此结论针对正常业务流程和反馈中的状态组合，未对绕过业务流程写入的异常双批准历史数据做清理。

### 1B 文件

共 37 个手工维护文件，含 6 个测试文件。另有 src/paraglide/ 编译产物。

```text
messages/en.json
messages/zh.json
src/blocks/hr/attendance-workspace.tsx
src/blocks/hr/claims-workspace.tsx
src/blocks/hr/expiry-list.tsx
src/blocks/hr/foreman-navigation.tsx
src/blocks/hr/foreman-workspace.tsx
src/blocks/hr/hr-shared-shell.tsx
src/blocks/hr/leave-entitlements-workspace.tsx
src/blocks/hr/leave-entitlements/common.tsx
src/blocks/hr/leave-entitlements/pickers.tsx
src/blocks/hr/leave-workspace.tsx
src/blocks/hr/leave-workspace/requests.tsx
src/blocks/hr/roster-planning-workspace.tsx
src/blocks/hr/roster-planning/pickers.tsx
src/blocks/hr/roster-workspace.tsx
src/blocks/hr/roster/pickers.tsx
src/blocks/hr/roster/plans.tsx
src/blocks/hr/roster/teams.tsx
src/blocks/hr/scheduling-workspace.tsx
src/blocks/hr/time-batches-workspace.tsx
src/blocks/hr/work-limits-workspace.tsx
src/blocks/hr/work-quantities-workspace.tsx
src/blocks/hr/workspace.tsx
src/blocks/hr/workspace/employee-access.tsx
src/blocks/hr/workspace/overview.tsx
src/blocks/hr/workspace/TeamForms.tsx
src/core/i18n/navigation.tsx
src/modules/hr/operations/time-commands.ts
src/modules/hr/operations/time-plan.ts
src/routes/(auth)/sign-in.tsx
tests/hr-leave-attendance.test.ts
tests/hr-leave-conflicts.test.ts
tests/hr-profile-change-employee-web.test.tsx
tests/hr-roster-payroll-e2e.test.ts
tests/hr-sidebar-access.test.tsx
tests/hr-time-batch-integration.test.ts
```

测试调整保留审批、权限、隐私、跨日和重试断言。部分旧夹具改为先提交再批假，用来构造可读的历史冲突。批量和跨夜用例将原来“允许冲突提交、审批时拒绝”的预期提前到提交时拒绝。联系方式交互测试把原有三位电话样本换成满足 1A 规则的六位数字，使测试能进入原本要验证的请求恢复流程。没有删除、禁用测试或降低业务校验。

## 验证明细

### 编译与类型检查

包管理器为 pnpm 10.20.0。package.json 提供 @inlang/paraglide-js 依赖，未定义独立的 compile 脚本。已执行以下命令，前两条均退出 0。第二条用项目 Vite 配置中的 localeUrlPatterns 重新生成，保留 API 路由不加语言前缀的行为。

```powershell
corepack pnpm exec paraglide-js compile --project ./project.inlang --outdir ./src/paraglide --strategy url cookie baseLocale --output-structure message-modules
corepack pnpm exec tsx -e "import { compile } from '@inlang/paraglide-js'; import { localeUrlPatterns } from './src/core/i18n/url-patterns'; compile({project:'./project.inlang',outdir:'./src/paraglide',strategy:['url','cookie','baseLocale'],cookieName:'PARAGLIDE_LOCALE',outputStructure:'message-modules',urlPatterns:localeUrlPatterns})"
18593
```

- 开始时 tsc 报 2 个错误。最终 tsc 退出 2，仅余 1 个 TS2345。两批改动涉及的文件均无类型错误。
- `tests/hr-leave-management.test.ts:4309:48` 把带有可选 undefined 字段的场景联合类型传给 URLSearchParams，与其接受的字符串字典类型不匹配。基线已复现，按要求未改动该文件。
- Context7 查询遇到月度配额限制，使用本机 Paraglide 2.18.2 的 CLI 帮助和运行时代码，以及 [Paraglide 语言策略](https://paraglidejs.com/strategy) 和 [TanStack Router 导航文档](https://tanstack.com/router/latest/docs/framework/react/guide/navigation) 核对。

### 单元和集成测试

按 Node TAP 的 tests、pass、fail、skipped 统计，重跑不重复计数。指定组覆盖 hr-claim、hr-face、hr-leave、hr-profile-change、hr-operations、hr-time、hr-sidebar、redirect 八个前缀。补充组覆盖同类 TSX 和 MJS 交互测试，以及身份验证、排班、结算、工时和 1A 校验测试。

| 范围 | 用例 | 通过 | 失败 | 跳过 | 退出码 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 指定 84 个 .test.ts 文件 | 546 | 543 | 2 | 1 | 1 |
| 补充 32 个文件 | 214 | 214 | 0 | 0 | 0 |
| 单独启用 EDCAP01 容量测试，补跑上表跳过项 | 1 | 1 | 0 | 0 | 0 |
| 去重合计 | 760 | 758 | 2 | 0 | — |

EDCAP01 默认需要 HR_ENTITLEMENT_CAPACITY=1。单独补跑覆盖 2,399 个完整月份的原子发放与幂等重试。各组取消数和待办数均为 0。

测试进程使用测试环境和本地 SQLite。以下为复跑命令，第二组的文件匹配范围与第一组不重叠。

```powershell
$env:NODE_ENV='test'
$env:DATABASE_PROVIDER='sqlite'
$env:DATABASE_URL='file::memory:'
$env:HR_CONFLICT_D1='0'
$env:NO_COLOR='1'
$files = @(Get-ChildItem tests -File | Where-Object Name -Match '^(hr-(claim|face|leave|profile-change|operations|time|sidebar)|redirect).*\.test\.ts
 | Sort-Object Name | ForEach-Object { 'tests/' + $_.Name })
node --import tsx --test --test-concurrency=4 --test-reporter=tap $files
$files = @(Get-ChildItem tests -File | Where-Object Name -Match '^(hr-(claim|face|leave|profile-change|operations|time|sidebar|roster-web|work-limits-web)|redirect).*\.test\.(tsx|mjs)
 | Sort-Object Name | ForEach-Object { 'tests/' + $_.Name })
node --import tsx --test --test-concurrency=2 --test-reporter=tap $files tests/hr-central-auth-entry.test.ts tests/hr-employee-access-identity.test.tsx tests/hr-employee-access-panel.test.tsx tests/hr-employee-login-ui.test.ts tests/hr-employee-login.test.ts tests/hr-expiry-snooze-matching.test.ts tests/hr-holiday-consumers.test.ts tests/hr-holiday-time-adoption.test.ts tests/hr-work-quantities-web.test.ts tests/hr-batch1-validation.test.ts tests/hr-roster-planning-web.test.ts tests/hr-payroll-settlement.test.ts tests/hr-roster-payroll-e2e.test.ts
92461
```

### 未通过与未覆盖项

1. `tests/hr-leave-entitlements-invariants.test.ts:403` 的 EDI05 permanent legacy closure removes phantom next-year accrual in read projections and retains old used values，预期 1080 分钟，实际 0。夹具创建年度政策时未指定年度发放策略，现有实现默认要求全年雇佣覆盖。未改动该测试或旧额度迁移和发放规则。
2. `tests/hr-leave-fixed-policy-notice.test.ts:36` 的 notice is limited to policy-based previews in each client，Web 源码正则限定两段文本相距不超过 150 个字符，当前实测 174 个字符。未改动的 request-form.tsx 中仍有 policyId 且非 roster 的条件。该测试在 Web 断言处失败，没有据此判断 Android 功能。

上述两项在两次完整运行中重复出现。没有 Git 基线可独立证明它们在 Batch 1A 之前的结果。没有通过修改无关业务、放宽断言或更改 Android 来消除它们。

另以本地 Node 脚本检查了 8 种语言的默认落点、显式回跳、setup 回跳和 API 路径，检查了中英文人员分类字段、审计来源键及浏览器 v 模式正则。路由和权限使用内存路由与 React 渲染验证。按本批范围未执行生产构建、真实账号登录、真机窄屏视觉验收或线上工资核算。
