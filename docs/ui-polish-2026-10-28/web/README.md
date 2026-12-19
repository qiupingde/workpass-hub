# Desktop UI regression / 桌面视觉与交互复验

2026-10-28. Final visual runtime: **UI candidate3**, `http://127.0.0.1:3258`, artifact `ddc3059c540320f240b6095bd85abb38c3d4918176e23671d16d85e2c1898560`. This is a local acceptance server, not a production deployment. UI candidate names here are separate from the earlier M3B2 C1/C2/C3 financial candidates.

本轮已完成桌面构建、类型检查、相关 Web 测试及真实 Chrome 页面复验，修复了主管窄屏导航、审计实体缺译和更正应付的无意义作废说明。**不等于原 Word 的所有需求、所有弹窗、所有角色的全部业务流程都已交付。** 功能缺口见[功能覆盖表](../feature-coverage.md)，完整更正业务实操见[前一轮真实功能验收](../../full-acceptance-2026-10-28/web/README.md)，全部自动化测试的最后结果见[总验收索引](../../full-acceptance-2026-10-28/README.md)。

## Candidates and input integrity / 候选归属

| Candidate | Runtime / evidence | Result and limitation |
| --- | --- | --- |
| UI candidate1 | Port 3248; [build manifest](candidate1/execution/build-manifest.json); 1002 production inputs | Build and TSC exit 0; 28 focused tests passed. The first 136 layout captures and six supplements belong only to this build. It exposed the foreman narrow layout and missing payroll-adjustment audit label. |
| UI candidate2 | [Build manifest](candidate2/execution/build-manifest.json); 1003 inputs | Build exit 0 after the navigation repair, before the complete audit-label repair. Preserved as an intermediate artifact; **no server or browser acceptance is attributed to it**. |
| UI candidate3 | Port 3258; [build manifest](candidate3/execution/build-manifest.json); 1003 inputs | Final build, [TSC](candidate3/execution/tsc-execution.json), and [29 focused tests](candidate3/execution/web-tests.txt) passed. 1139 production/test/public inputs unchanged before and after TSC and tests. 37 browser captures cover the changed surfaces and supplementary checks. |

每次构建的前后输入与不可变产物都有独立清单；旧候选证据没有改归新版本。三个 UI 构建均基于 `535b65fbfa83ae889a7c6e087ceb1014551af150` 加本轮工作区修改。[C1→C3 生产差集](candidate1-to-candidate3-production-delta.json)仅包含两语言消息、主管导航新模块、主管工作台导航替换、管理主栏图标五个文件。其他页面的 candidate1 布局证据按这一明确差集沿用，**不是宣称已在 candidate3 重跑全部 136 点**。

Final server uses the same isolated acceptance database, without reset or migration. [Readonly schema/FK/integrity verification](candidate3/execution/database-reuse.json) passed; [anonymous readiness](candidate3/execution/readiness.json) returned page 200 and protected API 401. No previous server was stopped.

## Real browser coverage / 真实页面范围

Chrome used a separate agent-created tab and synthetic roles/company. Candidate1 covered **15 routes / 17 workspace variants × Chinese/English × desktop/narrow × light/dark = 136 layout points**. Desktop was 1920×1094; narrow was 390×844. These are entry/layout captures, with DOM, actual viewport/theme, image state, and screenshot SHA-256 in the [candidate1 journal](candidate1/ui-journal.json).

| Route or workspace | Candidate1 matrix | Final changed-surface verification |
| --- | --- | --- |
| `/hr`: administrator home | Eight combinations | C3 Chinese desktop light, English desktop/narrow dark, actual mobile menu opening and closing, new sidebar icons |
| `/hr`: employee home | Eight combinations | Unchanged component; retained C1 evidence |
| `/hr`: foreman home | Eight combinations; English narrow dark failed visual review | C3 repeated all eight, plus 768px tablet and 1440px desktop; all nine shortcuts clicked |
| `/hr-time-batches` | Eight combinations | Foreman shortcut target verified on C3 |
| `/hr-attendance` | Eight combinations; initial ZH desktop frame needed supplement | Stable empty query result supplemented; foreman shortcut verified on C3 |
| `/hr-work-limits` | Eight combinations | Foreman shortcut target verified on C3 |
| `/hr-work-quantities` | Eight combinations | Foreman shortcut target verified on C3 |
| `/hr-roster-planning` | Eight combinations | Foreman shortcut target verified on C3 |
| `/hr-leave-entitlements` | Eight combinations | Foreman shortcut target verified on C3 |
| `/hr-holiday-observances` | Eight combinations | Foreman shortcut target verified on C3 |
| `/hr-payroll-settlement` | Eight combinations | C1 actual adjustment-payable and original-payroll detail supplements; C3 production SSR tests |
| `/hr-roster` | Eight combinations | Unchanged route; retained C1 evidence |
| `/hr-payroll-adjustments` | Eight combinations | Unchanged route; preceding full business flow remains separately attributed |
| `/hr-scheduling` | Eight combinations | Foreman shortcut target verified on C3 |
| `/hr-leave` | Eight combinations | C1 real ZH→EN language clicks and stable supplement; foreman shortcut verified on C3 |
| `/hr-face` | Eight combinations; initial ZH desktop boot frame needed supplement | Stable loaded workspace and available service indicator; health is not recognition acceptance |
| `/hr/bank-exports` | Eight combinations | Unchanged route; no export submission or external banking action in this visual pass |

No whole-document horizontal overflow was measured in the 142 C1 captures or 37 C3 captures. This is a narrow layout assertion, not proof of every table cell, long-form field, dialog, keyboard path, or accessibility criterion. The [nine actual shortcut results](candidate3/foreman-link-results.json) all retain the expected path and company ID. The [final journal](candidate3/ui-journal.json) identifies each observation.

## Findings, repairs, and retained failures / 问题与复验

| Finding | Retained evidence | Repair and verification |
| --- | --- | --- |
| Foreman narrow shortcuts ran together and overlapping borders made links unclear | [Original English narrow dark](candidate1/foreman-en-narrow-dark.png) | Shared wrapping outline buttons; [final same scenario](candidate3/foreman-en-narrow-dark.png), all eight layouts, two extra breakpoints, nine actual links |
| `leaveManagement` and then `payroll_adjustment` appeared as raw source keys | [Observed payroll-adjustment failure](candidate1/audit-zh-desktop-light.png) | Full audit-writer inventory identified 16 remaining missing entity labels. [ZH](candidate3/audit-zh-desktop-light.png) and [EN](candidate3/audit-en-desktop-light.png) actual audit pages; compiled labels for 35 emitted types × two locales are asserted in the production-linked test. [Inventory](audit-entity-source-inventory.txt), [added labels](audit-label-additions.json) |
| Adjustment payable showed a blocker for an action that does not exist on that record | [Real payable after repair](candidate1/adjustment-payable-zh-desktop-light.txt) | Hide that explanation only for adjustment payable. [Original payroll](candidate1/original-payroll-blocker-zh-desktop-light.txt) still shows its real prohibition; SSR tests preserve ordinary authorized controls and blocked-original explanations. No backend authority was widened. |
| First targeted SSR test run failed when a shared illustration imported a PNG into Node | [Original failure log](failures/initial-ssr-png-import.txt) | Parent replaced direct PNG imports with local public URLs. Later C1 28/28 and C3 29/29 passed. |
| Some initial screenshots caught loading or a transition although subsequent DOM had settled | Original images remain, including `route02-zh-desktop-light`, `route13-zh-desktop-light`, and C3 initial menu frame | Use [stable attendance](candidate1/route02-zh-desktop-light-stable.png), [stable face](candidate1/route13-zh-desktop-light-stable.png), [stable language switch](candidate1/leave-language-en-narrow-dark-stable.png), and [stable menu](candidate3/admin-en-narrow-dark-menu-stable.png) for final visual conclusions. |

审计标签的一次性检查涵盖人脸、打卡、银行导出、休假权益、个人公假、工时批次、计量、排班、工时上限与工资更正。参数化断言检查实际编译后的翻译结果，不靠匹配源码字符串假装通过。

The two shared PNGs returned HTTP 200 with the exact source hashes and valid PNG dimensions: hero 1536×1024, empty state 1254×1254. [HTTP asset verification](candidate3/asset-http-verification.json) and the browser journal confirm successful decoding. [Final administrator dark view](candidate3/admin-en-desktop-dark.png) shows them in the rendered page. Images are intentionally absent from some forms and hidden in selected narrow layouts.

## Representative overlays and long form / 代表弹窗与长表单

Final candidate3 was also exercised at 390×844 in dark mode. No person field, acknowledgment, notification rule, or workflow was saved during these checks.

| Surface | Actual interaction and observed result |
| --- | --- |
| Person edit portal | Opened from an actual synthetic person. PageDown moved the dialog to scrollTop 571 of scrollHeight 1331, with clientHeight 760; [Cancel and Save are visible at the bottom](candidate3/dialog-person-bottom-narrow-dark.png). Escape closed it, and the [underlying Basic details tab was clicked](candidate3/dialog-person-escape-page-active.txt). |
| Notification portal | Opened two synthetic reminders, then PageDown. The complete list and [bottom pagination already fit](candidate3/dialog-notifications-bottom-narrow-dark.png), so there was no further content scroll; this does not prove a long notification list. Escape closed the portal, and the [timeline tab remained operable](candidate3/dialog-notifications-escape-page-active.txt). Company rules were opened read-only as well. |
| Workflow editor | Opened the actual New workflow form, scrolled and focused past the [visible Save draft action](candidate3/workflow-editor-bottom-narrow-dark.png) without submitting. This editor is inline, not a portal; Escape leaves it open by current design. Its explicit Close editor button closed it, and the [Leave policies tab was then clicked](candidate3/workflow-editor-closed-page-active.txt). |

All three representative bottom screenshots were visually inspected for dark colors, clipping, and reachable actions. This is a targeted regression after removing forced light styles, not certification of every dialog or keyboard interaction.

## Limits and handling notes / 边界与过程记录

- The earlier real Web functional run covers six roles and the create→independent approval→publish→acknowledge→withdraw/hide→republish flow; it belongs to the earlier financial C3 runtime. This visual pass uses administrator, employee, and foreman homes and does not repeat every mutation.
- Current release still has the requirements gaps listed in the feature matrix, including reimbursement/profile-change workflows, further configurable approval domains, complete supplementary payroll/batches/closing, and later M4–M6 scope. A passing automated suite does not make those delivered.
- The generic primitive dialog close label remains `Close` in some Chinese UI. It is recorded in the prior inventory; this pass did not modify prohibited shared UI primitives. Native browser date formatting can follow the local OS language even on an English page.
- This is not a Lighthouse/CWV benchmark, full screen-reader/keyboard audit, complete cross-browser/device certification, or a claim that every business list has populated data. Empty-state and entry checks are identified as such.
- One tester wait used an incorrect guessed English heading; the actual `Today’s time entries` was inspected and used for the retry. A stale browser tab/debugger binding was replaced with a fresh tab in the same browser. No alternate browser automation mechanism was used.
- The first explicit legacy PowerShell startup rejected its local script; [startup note](candidate3/execution/server-start-first-attempt.txt) retains that failure. The same script subsequently ran through the existing tool PowerShell session. No execution-policy setting changed.
- Temporary viewport and system-color emulation were reset again after the form checks; [restoration capture](candidate3/restored-after-dialogs.txt) records the default desktop/light environment. No user PULSE tab was used.

The [archive-source manifest](archive-source-manifest.json) records byte-preserving copied logs/proofs and checks all 179 screenshot hashes. The public manifest records every public file hash. Credential fixtures, databases, runtime bundles, APKs, and private keys are excluded.
