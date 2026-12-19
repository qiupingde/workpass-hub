# 代码/API 与逐用例证据索引

此文件为静态测试定义与实际日志的交叉索引。没有运行记录的用例不标通过。测试内 HTTP stub 验证业务授权/并发，不能代表真实识别；real-model 条目才使用真实模型。通过子条件不自动升级为 Word 整项通过。

## 代码 / API

| 键           | 源文件锚点                                                                                            | API 或检查边界                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| ONB          | [ONB](../../src/modules/hr/onboarding.ts#L65)                                                         | POST /api/hr/command → onboarding.\*                                                                      |
| ONBUI        | [ONBUI](../../src/blocks/hr/onboarding/editor.tsx#L20)                                                | 桌面入职向导                                                                                              |
| IPA          | [IPA](../../src/modules/hr/ipa-parser.ts#L2)                                                          | POST /api/hr/ipa/preview                                                                                  |
| PERS         | [PERS](../../src/config/db/hr-core-schema.ts#L41)                                                     | POST /api/hr/command → person.save                                                                        |
| PERSUI       | [PERSUI](../../src/blocks/hr/workspace/PersonnelForms.tsx#L24)                                        | 桌面人员表单                                                                                              |
| APP          | [APP](../../src/modules/hr/core/applications-commands.ts#L75)                                         | POST /api/hr/command → application.\*                                                                     |
| TRANS        | [TRANS](../../src/modules/hr/core/transitions.ts#L40)                                                 | POST /api/hr/command → application.transition                                                             |
| SALARY       | [SALARY](../../src/blocks/hr/workspace/PersonnelForms.tsx#L237)                                       | POST /api/hr/command → record.save；onboarding.commit                                                     |
| REC          | [REC](../../src/config/hr/types.ts#L59)                                                               | POST /api/hr/command → record.save；现有类型检查边界                                                      |
| RECUI        | [RECUI](../../src/blocks/hr/workspace/PersonnelForms.tsx#L234)                                        | 通用分类记录表单；不能推断任意专用字段存在                                                                |
| EMPLOY       | [EMPLOY](../../src/config/db/hr-core-schema.ts#L140)                                                  | POST /api/hr/command → employment.save                                                                    |
| BIND         | [BIND](../../src/modules/hr/core/administration-commands.ts#L185)                                     | POST /api/hr/command → member.save                                                                        |
| MOBILE       | [MOBILE](../../src/modules/hr/mobile.ts#L98)                                                          | GET /api/hr/mobile；GET /api/hr/mobile/{people,sites,timesheets,payrolls}；POST /api/hr/command → time.\* |
| ANDROID      | [ANDROID](../../mobile/android/app/src/main/java/com/workpasshub/android/ui/WorkPassViewModel.kt#L35) | Android 原生界面及服务调用                                                                                |
| I18N         | [I18N](../../src/server/hr/error-localization.ts#L9)                                                  | 服务端业务错误中文映射；messages/{zh,en}.json                                                             |
| FACE         | [FACE](../../src/modules/hr/face/service.ts#L112)                                                     | GET/POST /api/hr/face                                                                                     |
| PYFACE       | [PYFACE](../../services/face-verifier/engine.py#L46)                                                  | 后端专用 /v1/templates、/v1/verify；services/face-verifier/app.py、pad.py                                 |
| FACECLOCK    | [FACECLOCK](../../src/modules/hr/face/clock.ts#L20)                                                   | POST /api/hr/face → verify（session purpose决定签到/签退）                                                |
| FACEADMIN    | [FACEADMIN](../../src/blocks/hr/face-workspace.tsx#L248)                                              | GET /api/hr/face：状态筛选和分页                                                                          |
| TIME         | [TIME](../../src/modules/hr/operations/time-commands.ts#L63)                                          | POST /api/hr/command → time.\*；GET /api/hr/mobile/timesheets                                             |
| TIMEUI       | [TIMEUI](../../src/blocks/hr/foreman-workspace.tsx#L46)                                               | 工头工时界面；workspace/TimeForms.tsx                                                                     |
| SCHEMAOPS    | [SCHEMAOPS](../../src/config/db/hr-operations-schema.ts#L20)                                          | 相邻现有模型检查边界；未实现项无对应 API                                                                  |
| ASSIGN       | [ASSIGN](../../src/modules/hr/core/personnel-commands.ts#L276)                                        | POST /api/hr/command → assignment.save                                                                    |
| LEAVE        | [LEAVE](../../src/modules/hr/leave.ts#L76)                                                            | GET/POST /api/hr/mobile/leave → submit/review/cancel；hr-leave-schema.ts                                  |
| LEAVEUI      | [LEAVEUI](../../src/blocks/hr/leave-workspace.tsx#L118)                                               | 桌面/Android 请假页                                                                                       |
| INBOX        | [INBOX](../../src/server/hr/mobile-inbox.ts#L72)                                                      | GET/POST /api/hr/mobile/inbox；仅站内投影/本人标读                                                        |
| ADVANCE      | [ADVANCE](../../src/modules/hr/operations/advance-commands.ts#L63)                                    | POST /api/hr/command → advance.\*                                                                         |
| FINUI        | [FINUI](../../src/blocks/hr/workspace/finance.tsx#L41)                                                | 桌面工资/预支/付款页                                                                                      |
| ALLOCATION   | [ALLOCATION](../../src/modules/hr/operations/payroll-commands.ts#L63)                                 | POST /api/hr/command → payroll.allocate / payroll.unallocate / payroll.\*                                 |
| PAYROLL      | [PAYROLL](../../src/modules/hr/operations/payroll-commands.ts#L63)                                    | POST /api/hr/command → payroll.\*                                                                         |
| PAYMENT      | [PAYMENT](../../src/modules/hr/operations/payment-commands.ts#L63)                                    | POST /api/hr/command → payment.\*                                                                         |
| PAYSLIP      | [PAYSLIP](../../src/server/hr/payslip.ts#L46)                                                         | GET /api/hr/payslip                                                                                       |
| DOC          | [DOC](../../src/server/hr/documents.ts#L2)                                                            | GET/POST /api/hr/documents                                                                                |
| DOCUI        | [DOCUI](../../src/blocks/hr/workspace/upload-dialog.tsx#L31)                                          | 桌面附件上传                                                                                              |
| DEADLINE     | [DEADLINE](../../src/lib/hr-deadlines.ts#L23)                                                         | GET /api/hr/workspace；GET /api/hr/notifications                                                          |
| NOTICE       | [NOTICE](../../src/server/hr/notifications/candidates.ts#L9)                                          | GET/POST /api/hr/notifications；commands.ts/delivery.ts                                                   |
| NOTICEUI     | [NOTICEUI](../../src/blocks/hr/notification-center.tsx#L16)                                           | 桌面通知中心                                                                                              |
| TIMELINE     | [TIMELINE](../../src/blocks/hr/workspace/timeline.tsx#L28)                                            | GET /api/hr/workspace；人员时间线                                                                         |
| AUDIT        | [AUDIT](../../src/modules/hr/core/audit.ts#L43)                                                       | POST /api/hr/command 审计追加                                                                             |
| AGENT        | [AGENT](../../src/server/hr/agent.ts#L85)                                                             | POST /api/hr/agent；agent-tools/confirm.ts                                                                |
| AGENTUI      | [AGENTUI](../../src/blocks/hr/assistant.tsx#L55)                                                      | 桌面 AI 提案/确认页                                                                                       |
| INTEGRATIONS | [INTEGRATIONS](../../src/routes/api/hr/integrations.ts#L47)                                           | GET /api/hr/integrations；POST 明确未启用                                                                 |
| CHOICE       | [CHOICE](../../src/components/hr/person-combobox.tsx#L7)                                              | 人员选择控件                                                                                              |
| NAV          | [NAV](../../src/blocks/hr/workspace/navigation.tsx#L24)                                               | 桌面二级导航                                                                                              |
| DEPLOY       | [DEPLOY](../../migrations/d1/0001_mobile_face.sql#L1)                                                 | 增量 D1 迁移；docs/HR-CLOUDFLARE.md                                                                       |

## 用例

状态为当前收集日志的逐标题结果；失败基线日志保留但不用于冒充最终通过。精确执行时间/最终集合见 backend-results.json 等各运行器报告。

### T028

**all catalog actions execute through immutable confirmation cards with resolving source links**

- 定义：[tests/hr-agent-matrix.test.ts:495](../../tests/hr-agent-matrix.test.ts#L495)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T030

**different Agent proposals compete for real payroll and advance balances**

- 定义：[tests/hr-agent-matrix.test.ts:1001](../../tests/hr-agent-matrix.test.ts#L1001)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T031

**confirmation binds fresh role and active membership, including stale contexts and role change during model completion**

- 定义：[tests/hr-agent-matrix.test.ts:1063](../../tests/hr-agent-matrix.test.ts#L1063)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T033

**read dispatch executes query/get/open/deadlines/describe with real scoped data and source references**

- 定义：[tests/hr-agent-matrix.test.ts:1252](../../tests/hr-agent-matrix.test.ts#L1252)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T034

**PDF originals are byte preserved; actor/company/role/expiry isolation and manual review injection hold**

- 定义：[tests/hr-agent-matrix.test.ts:1333](../../tests/hr-agent-matrix.test.ts#L1333)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T041

**actual API handlers use authenticated sessions for every role, reject CSRF, impersonation and foreign confirmations**

- 定义：[tests/hr-agent-matrix.test.ts:1824](../../tests/hr-agent-matrix.test.ts#L1824)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T048

**settings are company-admin only, encrypt keys and never expose them in status or history**

- 定义：[tests/hr-agent.test.ts:165](../../tests/hr-agent.test.ts#L165)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T049

**read tools are automatic, scoped and paginated; foreman cannot query finance or another worker**

- 定义：[tests/hr-agent.test.ts:195](../../tests/hr-agent.test.ts#L195)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T050

**preparing never changes business records; one concurrent confirmation executes and replay is harmless**

- 定义：[tests/hr-agent.test.ts:217](../../tests/hr-agent.test.ts#L217)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T052

**cancelled, expired and stale business proposals do not write; changed role loses the conversation**

- 定义：[tests/hr-agent.test.ts:271](../../tests/hr-agent.test.ts#L271)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T054

**PDF attachments are conversation/actor scoped and are preserved only in an approved onboarding draft**

- 定义：[tests/hr-agent.test.ts:399](../../tests/hr-agent.test.ts#L399)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T057

**model cannot confirm by inventing a tool, even when the user text says approved**

- 定义：[tests/hr-agent.test.ts:536](../../tests/hr-agent.test.ts#L536)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T064

**explicit company membership; a company administrator cannot access another tenant**

- 定义：[tests/hr-core.test.ts:83](../../tests/hr-core.test.ts#L83)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T067

**submitted application preserves a snapshot and status cannot be edited through generic save**

- 定义：[tests/hr-core.test.ts:196](../../tests/hr-core.test.ts#L196)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T068

**optimistic concurrent edits commit once and timeline is in the same atomic batch**

- 定义：[tests/hr-core.test.ts:259](../../tests/hr-core.test.ts#L259)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T069

**documents and medical histories are role-filtered; storage keys never enter workspace DTOs**

- 定义：[tests/hr-core.test.ts:287](../../tests/hr-core.test.ts#L287)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T071

**closing an assignment preserves recorded responsibilities, including a concurrent time entry**

- 定义：[tests/hr-core.test.ts:373](../../tests/hr-core.test.ts#L373)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T072

**dedicated audit rows reconstruct edits, identify actors and respect sensitive scopes**

- 定义：[tests/hr-core.test.ts:437](../../tests/hr-core.test.ts#L437)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T076

**mobile/face incremental migration preserves existing data and enforces identity and open-clock uniqueness**

- 定义：[tests/hr-db-push.test.ts:14](../../tests/hr-db-push.test.ts#L14)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T077

**repeated SQLite push preserves the complete HR schema, CHECKs and existing records**

- 定义：[tests/hr-db-push.test.ts:118](../../tests/hr-db-push.test.ts#L118)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T079

**issued and administratively closed permits suppress IPA reminders; newer issuance replaces old permit**

- 定义：[tests/hr-deadlines.test.ts:28](../../tests/hr-deadlines.test.ts#L28)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T080

**same-day deadline is upcoming; grouping preserves distinct materials and source links**

- 定义：[tests/hr-deadlines.test.ts:54](../../tests/hr-deadlines.test.ts#L54)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T082

**private documents enforce tenant and role checks; client responses never contain storage keys**

- 定义：[tests/hr-documents.test.ts:100](../../tests/hr-documents.test.ts#L100)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T084

**medical attachments and cross-person versions stay private**

- 定义：[tests/hr-documents.test.ts:175](../../tests/hr-documents.test.ts#L175)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T085

**document replacement is a linear atomic chain even for concurrent uploads**

- 定义：[tests/hr-documents.test.ts:197](../../tests/hr-documents.test.ts#L197)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T087

**consent precedes provider calls; templates and review images are encrypted and absent from self/audit payloads**

- 定义：[tests/hr-face.test.ts:269](../../tests/hr-face.test.ts#L269)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T088

**HR must confirm identity; employees cannot review and HR cannot approve their own face**

- 定义：[tests/hr-face.test.ts:304](../../tests/hr-face.test.ts#L304)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T089

**sessions and reviews are bound to company, account and employee identity**

- 定义：[tests/hr-face.test.ts:340](../../tests/hr-face.test.ts#L340)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T090

**disabled or unavailable liveness fails before capture sessions are created**

- 定义：[tests/hr-face.test.ts:372](../../tests/hr-face.test.ts#L372)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T091

**failed identity or PAD never creates a punch, even if the provider accepted flag is inconsistent**

- 定义：[tests/hr-face.test.ts:385](../../tests/hr-face.test.ts#L385)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T092

**same-session concurrent verification commits once and completed replay returns the original result**

- 定义：[tests/hr-face.test.ts:403](../../tests/hr-face.test.ts#L403)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T093

**competing independent clock-in sessions create only one open clock and one punch**

- 定义：[tests/hr-face.test.ts:422](../../tests/hr-face.test.ts#L422)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T094

**revocation during inference invalidates the prepared result and erases stored face material**

- 定义：[tests/hr-face.test.ts:447](../../tests/hr-face.test.ts#L447)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T095

**expired sessions and changed employee bindings cannot write attendance**

- 定义：[tests/hr-face.test.ts:480](../../tests/hr-face.test.ts#L480)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T096

**cross-midnight clock-out preserves raw times and creates separate unapproved daily drafts**

- 定义：[tests/hr-face.test.ts:502](../../tests/hr-face.test.ts#L502)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T097

**cross-midnight day without assignment keeps the clock-out but creates no draft for that day**

- 定义：[tests/hr-face.test.ts:542](../../tests/hr-face.test.ts#L542)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T098

**clock-out never overwrites or duplicates existing manually entered time**

- 定义：[tests/hr-face.test.ts:566](../../tests/hr-face.test.ts#L566)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T100

**admin pages reach old pending registrations and open clocks beyond 100 records without leaking templates or foreign records**

- 定义：[tests/hr-face.test.ts:628](../../tests/hr-face.test.ts#L628)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T101

**worker IPA returns proposed identity and distinct base and net monthly salary**

- 定义：[tests/hr-ipa.test.ts:33](../../tests/hr-ipa.test.ts#L33)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T102

**employer body mentioning employee copy does not misclassify document or invent salary**

- 定义：[tests/hr-ipa.test.ts:50](../../tests/hr-ipa.test.ts#L50)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T105

**submit binds the caller, paginates and handles concurrent retries with one audit**

- 定义：[tests/hr-leave.test.ts:149](../../tests/hr-leave.test.ts#L149)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl; work/qa-2026-10-26/d1-cases.jsonl

### T106

**overlap races, inclusive endpoints, invalid dates and date-range limit are enforced**

- 定义：[tests/hr-leave.test.ts:203](../../tests/hr-leave.test.ts#L203)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl; work/qa-2026-10-26/d1-cases.jsonl

### T107

**withdrawal and rejection release dates; approval is final and creates no payroll or time**

- 定义：[tests/hr-leave.test.ts:232](../../tests/hr-leave.test.ts#L232)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl; work/qa-2026-10-26/d1-cases.jsonl

### T108

**review requires every assignment date, rejects gaps and foreign IDs, and forbids self approval**

- 定义：[tests/hr-leave.test.ts:295](../../tests/hr-leave.test.ts#L295)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl; work/qa-2026-10-26/d1-cases.jsonl

### T109

**competing review and withdrawal commit one final state and transition audit**

- 定义：[tests/hr-leave.test.ts:342](../../tests/hr-leave.test.ts#L342)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl; work/qa-2026-10-26/d1-cases.jsonl

### T110

**revoked membership and changed employee binding cannot commit a request or receipt**

- 定义：[tests/hr-leave.test.ts:375](../../tests/hr-leave.test.ts#L375)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl; work/qa-2026-10-26/d1-cases.jsonl

### T118

**business conflicts retain actionable details in each language and preserve HTTP status/envelope**

- 定义：[tests/hr-localization.test.ts:57](../../tests/hr-localization.test.ts#L57)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T124

**HR catalogs have matching locales and no generated module collisions**

- 定义：[tests/hr-message-catalog.test.ts:49](../../tests/hr-message-catalog.test.ts#L49)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T125

**fresh Paraglide generation exports and renders every HR key in both languages**

- 定义：[tests/hr-message-catalog.test.ts:67](../../tests/hr-message-catalog.test.ts#L67)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T126

**inbox exposes a bounded safe projection, stable pagination and current unread count without dispatch**

- 定义：[tests/hr-mobile-inbox.test.ts:142](../../tests/hr-mobile-inbox.test.ts#L142)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T127

**mark-read persists only the caller notice, clears its unread count and never approves a timesheet**

- 定义：[tests/hr-mobile-inbox.test.ts:211](../../tests/hr-mobile-inbox.test.ts#L211)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T128

**another user or company cannot mark someone else notice read**

- 定义：[tests/hr-mobile-inbox.test.ts:250](../../tests/hr-mobile-inbox.test.ts#L250)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T132

**real leave submission produces reviewer inbox work and approved results for only the employee; reading is never approval**

- 定义：[tests/hr-mobile-inbox.test.ts:338](../../tests/hr-mobile-inbox.test.ts#L338)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T133

**leave result window is 30 days and old result/changed employee bindings cannot be marked read**

- 定义：[tests/hr-mobile-inbox.test.ts:420](../../tests/hr-mobile-inbox.test.ts#L420)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T136

**employee binding is explicit, tenant scoped, unique, and unavailable to employees**

- 定义：[tests/hr-mobile.test.ts:130](../../tests/hr-mobile.test.ts#L130)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T137

**employee cannot use legacy workspace or person APIs to read coworkers or financial admin data**

- 定义：[tests/hr-mobile.test.ts:165](../../tests/hr-mobile.test.ts#L165)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T138

**mobile roster is minimal and obeys dated foreman assignments, with bounded stable pages**

- 定义：[tests/hr-mobile.test.ts:199](../../tests/hr-mobile.test.ts#L199)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T139

**mobile time command retries are idempotent and approval preserves role and version checks**

- 定义：[tests/hr-mobile.test.ts:232](../../tests/hr-mobile.test.ts#L232)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T140

**employees receive only their approved payroll amounts, not drafts or snapshots**

- 定义：[tests/hr-mobile.test.ts:311](../../tests/hr-mobile.test.ts#L311)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T141

**competing account bindings cannot attach one person twice**

- 定义：[tests/hr-mobile.test.ts:350](../../tests/hr-mobile.test.ts#L350)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T142

**binding changes invalidate stale write context and bootstrap reports scoped identity**

- 定义：[tests/hr-mobile.test.ts:376](../../tests/hr-mobile.test.ts#L376)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T143

**disabled / placeholders make no external request while inbox and progress work**

- 定义：[tests/hr-notifications.test.ts:251](../../tests/hr-notifications.test.ts#L251)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T144

**refresh deduplicates, paginates, filters and acknowledge preserves source task**

- 定义：[tests/hr-notifications.test.ts:276](../../tests/hr-notifications.test.ts#L276)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T149

**WhatsApp binding is two-phase, exact sender only; signed receipts cannot regress**

- 定义：[tests/hr-notifications.test.ts:428](../../tests/hr-notifications.test.ts#L428)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T152

**preferences version conflict prevents stale overwrite**

- 定义：[tests/hr-notifications.test.ts:496](../../tests/hr-notifications.test.ts#L496)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T155

**revoked membership version invalidates previously queued events even after restore**

- 定义：[tests/hr-notifications.test.ts:549](../../tests/hr-notifications.test.ts#L549)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T161

**quiet hours defer normal delivery, 429 retries are capped, rule withdrawal cancels**

- 定义：[tests/hr-notifications.test.ts:774](../../tests/hr-notifications.test.ts#L774)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T163

**agent notification queries are fresh, paginated, strictly read-only and never disclose credentials or binding tokens**

- 定义：[tests/hr-notifications.test.ts:885](../../tests/hr-notifications.test.ts#L885)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T164

**all five roles: every notification action requires immutable confirmation, own scope, and executes only once**

- 定义：[tests/hr-notifications.test.ts:937](../../tests/hr-notifications.test.ts#L937)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T165

**cancelled, expired, stale and tampered notification cards cannot change settings or rebind**

- 定义：[tests/hr-notifications.test.ts:1109](../../tests/hr-notifications.test.ts#L1109)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T167

**unconfigured channel and unverified or unconsented addresses cannot prepare an agent send**

- 定义：[tests/hr-notifications.test.ts:1200](../../tests/hr-notifications.test.ts#L1200)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T169

**changed receiver and revoked membership reject approved send cards before any provider request**

- 定义：[tests/hr-notifications.test.ts:1347](../../tests/hr-notifications.test.ts#L1347)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T179

**saved draft keeps private original across resume; replacement resets review and conflicts clean up**

- 定义：[tests/hr-onboarding-files.test.ts:71](../../tests/hr-onboarding-files.test.ts#L71)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T180

**unclassified IPA stays unclassified and remains available for manual review**

- 定义：[tests/hr-onboarding-files.test.ts:116](../../tests/hr-onboarding-files.test.ts#L116)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T182

**incomplete onboarding persists without a person and resumes across requests with authoritative readiness**

- 定义：[tests/hr-onboarding.test.ts:119](../../tests/hr-onboarding.test.ts#L119)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T184

**explicit deferred fields produce follow-up tasks; missing or pending checklist cannot bypass commit**

- 定义：[tests/hr-onboarding.test.ts:183](../../tests/hr-onboarding.test.ts#L183)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T185

**atomic commit and concurrent repeat create exactly one complete passport-first record set**

- 定义：[tests/hr-onboarding.test.ts:222](../../tests/hr-onboarding.test.ts#L222)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T187

**duplicate imports race safely and failed commits leave their draft intact without partial application data**

- 定义：[tests/hr-onboarding.test.ts:344](../../tests/hr-onboarding.test.ts#L344)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T189

**many advances across many payrolls retain reversals and actual partial payments**

- 定义：[tests/hr-operations.test.ts:175](../../tests/hr-operations.test.ts#L175)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T190

**concurrent allocation, payment retries and reversals cannot overspend**

- 定义：[tests/hr-operations.test.ts:289](../../tests/hr-operations.test.ts#L289)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T191

**competing payments with different request keys cannot overpay a settlement**

- 定义：[tests/hr-operations.test.ts:388](../../tests/hr-operations.test.ts#L388)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T193

**refund, release and void restore balances without deleting history**

- 定义：[tests/hr-operations.test.ts:488](../../tests/hr-operations.test.ts#L488)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T194

**company, person, role and revoked membership boundaries are enforced**

- 定义：[tests/hr-operations.test.ts:561](../../tests/hr-operations.test.ts#L561)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T195

**foreman date/site scope, audit history, HR review and daily cap are enforced**

- 定义：[tests/hr-operations.test.ts:635](../../tests/hr-operations.test.ts#L635)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T196

**concurrent cross-site time entries cannot exceed one day**

- 定义：[tests/hr-operations.test.ts:720](../../tests/hr-operations.test.ts#L720)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T197

**one worker can move between sites and return the same day; overlapping slots are rejected**

- 定义：[tests/hr-operations.test.ts:737](../../tests/hr-operations.test.ts#L737)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T198

**manual mobile forms may leave both clock times empty, but cannot save a half-filled interval**

- 定义：[tests/hr-operations.test.ts:801](../../tests/hr-operations.test.ts#L801)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T199

**concurrent overlapping slots at different sites cannot both commit**

- 定义：[tests/hr-operations.test.ts:852](../../tests/hr-operations.test.ts#L852)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T200

**only reviewers can void submitted or approved time, and corrections retain audit**

- 定义：[tests/hr-operations.test.ts:871](../../tests/hr-operations.test.ts#L871)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T201

**salary lines derive totals, edits are draft-only and approval snapshots remain immutable**

- 定义：[tests/hr-operations.test.ts:908](../../tests/hr-operations.test.ts#L908)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T202

**advance disbursement rejects a partial amount instead of silently posting the whole advance**

- 定义：[tests/hr-operations.test.ts:965](../../tests/hr-operations.test.ts#L965)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T203

**published ICAO sample has valid individual/composite checks and no guessed dates**

- 定义：[tests/hr-passport.test.ts:26](../../tests/hr-passport.test.ts#L26)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T212

**approved print uses frozen identities, lines and amounts while payments remain live**

- 定义：[tests/hr-payslip.test.ts:105](../../tests/hr-payslip.test.ts#L105)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T221

**onboarding keeps every reviewed IPA term, with housing and other deductions separate**

- 定义：[tests/hr-verification-fixes.test.ts:102](../../tests/hr-verification-fixes.test.ts#L102)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T223

**an issued WP supersedes an older IPA reminder but not a later application**

- 定义：[tests/hr-verification-fixes.test.ts:185](../../tests/hr-verification-fixes.test.ts#L185)
- 层次：backend；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/backend-cases.jsonl

### T262

**test_actual_identity_match_and_mismatch**

- 定义：[services/face-verifier/tests/test_service.py:122](../../services/face-verifier/tests/test_service.py#L122)
- 层次：real-model；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/face-model-tests.xml

### T265

**test_actual_pad_public_reference_examples**

- 定义：[services/face-verifier/tests/test_service.py:172](../../services/face-verifier/tests/test_service.py#L172)
- 层次：real-model；记录状态：实际通过（仅该用例断言）
- 日志：work/qa-2026-10-26/face-model-tests.xml

### WEB-001

**新账号真实登录与无公司空态**

- 定义：[docs/qa-2026-10-26/web-results.json:7](../../docs/qa-2026-10-26/web-results.json#L7)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：显示创建公司入口，通知中心禁用，没有其他公司的人员/财务数据

### WEB-002

**公司必填字段校验**

- 定义：[docs/qa-2026-10-26/web-results.json:14](../../docs/qa-2026-10-26/web-results.json#L14)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：浏览器提示请填写此字段，表单保持打开

### WEB-003

**公司创建与管理入口**

- 定义：[docs/qa-2026-10-26/web-results.json:21](../../docs/qa-2026-10-26/web-results.json#L21)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：新公司QA WEB mvp3rmip创建成功，管理员完整菜单出现，人员/申请/工时计数为0

### WEB-004

**护照建档草稿保存与恢复**

- 定义：[docs/qa-2026-10-26/web-results.json:28](../../docs/qa-2026-10-26/web-results.json#L28)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：草稿保存退出不创建正式人员；从草稿列表恢复身份字段。日期使用键盘真实变更后保存，最终1990-01-02/2028-10-26持久化正确。

### WEB-005

**完整性未核对阻止正式建档**

- 定义：[docs/qa-2026-10-26/web-results.json:34](../../docs/qa-2026-10-26/web-results.json#L34)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：未核对来源/学历/日期及确认项时，完成建档返回明确错误且保留草稿。

### WEB-006

**建档提交及待补任务**

- 定义：[docs/qa-2026-10-26/web-results.json:40](../../docs/qa-2026-10-26/web-results.json#L40)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：确认两项日期，学历和来源标后续补充并填写原因后，生成1人员、1草稿申请、2已完成+2待处理事项。人员时间线记录2事件。

### WEB-007

**申请阶段提交与快照**

- 定义：[docs/qa-2026-10-26/web-results.json:47](../../docs/qa-2026-10-26/web-results.json#L47)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：草稿→已提交，保存实际发生日期与原因；明细可展开提交时身份/雇主/资料快照。未在本用例验证后续编辑不改变快照。

### WEB-008

**人工工资草稿与分值精度**

- 定义：[docs/qa-2026-10-26/web-results.json:53](../../docs/qa-2026-10-26/web-results.json#L53)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：收入1234.56减扣款34.56，实发1200.00，保存后显示一致。

### WEB-009

**工资审核必填与状态控制**

- 定义：[docs/qa-2026-10-26/web-results.json:59](../../docs/qa-2026-10-26/web-results.json#L59)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：空审核依据被阻止；填写审核依据后草稿→已审核，编辑入口消失，付款入口出现。

### WEB-010

**超额付款拦截**

- 定义：[docs/qa-2026-10-26/web-results.json:65](../../docs/qa-2026-10-26/web-results.json#L65)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：初测1200.01超1200应付由后端拒绝但提示泛化。修复付款表单min0.01/max未付后，最终构建实测1200.01提示≤1200、0提示≥0.01；0.01记账成功后余额1199.99，重新打开表单max1199.99。并发余额仍由服务端守卫。

### WEB-011

**分次付款与余额**

- 定义：[docs/qa-2026-10-26/web-results.json:72](../../docs/qa-2026-10-26/web-results.json#L72)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：模拟记账100.01后已付100.01、未付1099.99。没有外部资金交易。

### WEB-012

**付款冲正与历史保留**

- 定义：[docs/qa-2026-10-26/web-results.json:79](../../docs/qa-2026-10-26/web-results.json#L79)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：填写原因后原付款已冲正，新增冲正记录，未付恢复1200.00，原付款历史保留。

### WEB-013

**桌面请假批准/驳回及必填说明**

- 定义：[docs/qa-2026-10-26/web-results.json:85](../../docs/qa-2026-10-26/web-results.json#L85)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：以员工API创建两条模拟请求作前置数据；管理员网页空说明禁用批准/驳回；分别填写说明后已批准/已驳回，操作按钮消失，结果与说明持久显示。

### WEB-014

**请假状态筛选及工作台事件**

- 定义：[docs/qa-2026-10-26/web-results.json:92](../../docs/qa-2026-10-26/web-results.json#L92)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：筛选已批准仅保留批准记录；返回工作台最新动态包含批准/驳回事件。未关联person的管理员我的申请禁用。

### WEB-015

**中英文切换**

- 定义：[docs/qa-2026-10-26/web-results.json:98](../../docs/qa-2026-10-26/web-results.json#L98)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：EN导航到/hr显示英文菜单、动态和待办；中文返回/zh/hr，当前公司保持。仅覆盖工作台，不声称全站翻译完整。

### WEB-016

**文件类型一致性与上传**

- 定义：[docs/qa-2026-10-26/web-results.json:104](../../docs/qa-2026-10-26/web-results.json#L104)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：JPEG内容误命名PNG被明确拦截；正确JPG上传成功，保留人员、类型、有效期、私有查看URL。测试截图只有合成QA资料。HTTP回读管理员200与上传SHA256一致，员工403、匿名401，均private,no-store。

### WEB-017

**人员编号搜索**

- 定义：[docs/qa-2026-10-26/web-results.json:110](../../docs/qa-2026-10-26/web-results.json#L110)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：QA-WEB-001从2人过滤到员工甲1人，可打开档案。

### WEB-018

**资料到期提醒**

- 定义：[docs/qa-2026-10-26/web-results.json:116](../../docs/qa-2026-10-26/web-results.json#L116)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：保险资料明细endOn=2026-11-10后提示1人1项、剩余15天；仅文件上传有效期不进入提醒，提醒来源为人员/申请/选定资料明细，记录GAP-WEB-001。

### WEB-019

**时段净工时校验**

- 定义：[docs/qa-2026-10-26/web-results.json:122](../../docs/qa-2026-10-26/web-results.json#L122)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：08:00–17:00、8小时、0休息不一致被拦截；60分钟休息后保存草稿成功。日期/时间使用原生键盘事件确认。

### WEB-020

**工时退回、修改重提与批准**

- 定义：[docs/qa-2026-10-26/web-results.json:128](../../docs/qa-2026-10-26/web-results.json#L128)
- 层次：real-browser；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/web-results.json
- 实际观察：提交后退回填写原因；退回行显示原因且重提禁用；编辑保存后重提并审核，通过后无编辑入口。此网页用例用admin角色，不代表工头自审允许；工头权限另见Android/后端。

### FACE-HTTP-01

**real-python-health**

- 定义：[docs/qa-2026-10-26/face-http-chain.json:18](../../docs/qa-2026-10-26/face-http-chain.json#L18)
- 层次：real-http-real-model-static-fixtures；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/face-http-chain.json
- 实际观察：固定公开样例、真实Node→Python链路；不是实时真人采集/抗攻击准确率验收。

### FACE-HTTP-02

**new-isolated-fixture**

- 定义：[docs/qa-2026-10-26/face-http-chain.json:26](../../docs/qa-2026-10-26/face-http-chain.json#L26)
- 层次：real-http-real-model-static-fixtures；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/face-http-chain.json
- 实际观察：固定公开样例、真实Node→Python链路；不是实时真人采集/抗攻击准确率验收。

### FACE-HTTP-03

**enroll-awaits-independent-review**

- 定义：[docs/qa-2026-10-26/face-http-chain.json:35](../../docs/qa-2026-10-26/face-http-chain.json#L35)
- 层次：real-http-real-model-static-fixtures；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/face-http-chain.json
- 实际观察：固定公开样例、真实Node→Python链路；不是实时真人采集/抗攻击准确率验收。

### FACE-HTTP-04

**independent-hr-approval**

- 定义：[docs/qa-2026-10-26/face-http-chain.json:49](../../docs/qa-2026-10-26/face-http-chain.json#L49)
- 层次：real-http-real-model-static-fixtures；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/face-http-chain.json
- 实际观察：固定公开样例、真实Node→Python链路；不是实时真人采集/抗攻击准确率验收。

### FACE-HTTP-05

**F1-fixture-rejected**

- 定义：[docs/qa-2026-10-26/face-http-chain.json:56](../../docs/qa-2026-10-26/face-http-chain.json#L56)
- 层次：real-http-real-model-static-fixtures；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/face-http-chain.json
- 实际观察：固定公开样例、真实Node→Python链路；不是实时真人采集/抗攻击准确率验收。

### FACE-HTTP-06

**clock-in-and-completed-session-retry**

- 定义：[docs/qa-2026-10-26/face-http-chain.json:71](../../docs/qa-2026-10-26/face-http-chain.json#L71)
- 层次：real-http-real-model-static-fixtures；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/face-http-chain.json
- 实际观察：固定公开样例、真实Node→Python链路；不是实时真人采集/抗攻击准确率验收。

### FACE-HTTP-07

**clock-out-draft-and-completed-session-retry**

- 定义：[docs/qa-2026-10-26/face-http-chain.json:87](../../docs/qa-2026-10-26/face-http-chain.json#L87)
- 层次：real-http-real-model-static-fixtures；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/face-http-chain.json
- 实际观察：固定公开样例、真实Node→Python链路；不是实时真人采集/抗攻击准确率验收。

### A01

**LiveRolesQaTest**

- 定义：[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveRolesQaTest.kt:20](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveRolesQaTest.kt#L20)
- 层次：android-emulator-real-http；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/android-evidence/logs/A01.txt
- 实际观察：6角色登录退出；员工无人员/录工时管理入口；仅本人批准工资，五项金额逐一断言；切另一公司列表为空且无旧净额，Activity重建保留公司。 执行阶段：Business flows before narrow startup fix

### A02

**LiveTimeQaTest**

- 定义：[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveTimeQaTest.kt:18](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveTimeQaTest.kt#L18)
- 层次：android-emulator-real-http；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/android-evidence/logs/A02.txt
- 实际观察：工头草稿正常480分钟→提交→HR填原因退回→工头编辑重提→HR批准；员工能读且没有编辑/审批按钮。 执行阶段：Business flows before narrow startup fix

### A03

**LiveLeaveSmokeTest**

- 定义：[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveSmokeTest.kt:73](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveLeaveSmokeTest.kt#L73)
- 层次：android-emulator-real-http；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/android-evidence/logs/A03.txt
- 实际观察：原生日期与原因提交；撤回后API为cancelled；另一申请HR独立批准后员工可见approved。 执行阶段：Business flows before narrow startup fix

### A04

**LiveInboxQaTest**

- 定义：[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveInboxQaTest.kt:19](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveInboxQaTest.kt#L19)
- 层次：android-emulator-real-http；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/android-evidence/logs/A04.txt
- 实际观察：API前置创建本人申请；工头原生标读只改变通知readAt和未读数，不审批；原单入口到请假页并驳回；员工收到结果无批准按钮。 执行阶段：Business flows before narrow startup fix

### A05

**LiveCameraSmokeTest**

- 定义：[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveCameraSmokeTest.kt:24](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveCameraSmokeTest.kt#L24)
- 层次：android-emulator-real-http；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/android-evidence/logs/A05.txt
- 实际观察：真实系统相机拒绝后不可拍；授权后STREAMING可拍照预览；未勾同意提交禁用；重拍与返回。没有上传真人照片验证。 执行阶段：Business flows before narrow startup fix

### A06

**ConnectionErrorSmokeTest**

- 定义：[mobile/android/app/src/androidTest/java/com/workpasshub/android/ConnectionErrorSmokeTest.kt:13](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/ConnectionErrorSmokeTest.kt#L13)
- 层次：android-emulator-real-http；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/android-evidence/logs/A06.txt
- 实际观察：不可达地址产生request_failed，关闭后改有效地址可真实登录退出。 执行阶段：Business flows before narrow startup fix

### A07

**LiveSessionPersistenceQaTest#prepareSession**

- 定义：[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveSessionPersistenceQaTest.kt:24](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveSessionPersistenceQaTest.kt#L24)
- 层次：android-emulator-real-http；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/android-evidence/logs/A07.txt
- 实际观察：恢复场景前置：建立持久会话并选择公司；不是独立证明进程恢复。 执行阶段：Retested on final startup fix

### A08

**LiveSessionPersistenceQaTest#restoreAfterProcessRestart**

- 定义：[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveSessionPersistenceQaTest.kt:31](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveSessionPersistenceQaTest.kt#L31)
- 层次：android-emulator-real-http；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/android-evidence/logs/A08.txt
- 实际观察：强杀进程后恢复原会话、公司B和本人邮箱。 执行阶段：Retested on final startup fix

### A09

**LiveSessionPersistenceQaTest#signedOutAfterProcessRestart**

- 定义：[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveSessionPersistenceQaTest.kt:38](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveSessionPersistenceQaTest.kt#L38)
- 层次：android-emulator-real-http；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/android-evidence/logs/A09.txt
- 实际观察：主动退出后强杀并重启，停在登录页且没有错误弹窗；最终启动修复后重测。 执行阶段：Retested on final startup fix

### A10

**LiveSessionPersistenceQaTest#prepareServerRevokedSession**

- 定义：[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveSessionPersistenceQaTest.kt:43](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveSessionPersistenceQaTest.kt#L43)
- 层次：android-emulator-real-http；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/android-evidence/logs/A10.txt
- 实际观察：会话撤销前置：服务端注销复制的Cookie，原App保留旧Cookie；不是单独证明界面处理正确。 执行阶段：Retested on final startup fix

### A11

**LiveSessionPersistenceQaTest#revokedCookieAfterProcessRestartShowsExpiryAndClearsSession**

- 定义：[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveSessionPersistenceQaTest.kt:57](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveSessionPersistenceQaTest.kt#L57)
- 层次：android-emulator-real-http；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/android-evidence/logs/A11.txt
- 实际观察：服务端撤销后强杀重启，显示session_expired并清Cookie；最终启动修复后重测。 执行阶段：Retested on final startup fix

### A12

**LiveEmployeeSmokeTest**

- 定义：[mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveEmployeeSmokeTest.kt:20](../../mobile/android/app/src/androidTest/java/com/workpasshub/android/LiveEmployeeSmokeTest.kt#L20)
- 层次：android-emulator-real-http；记录状态：实际通过（仅该用例断言）
- 日志：docs/qa-2026-10-26/android-evidence/logs/A12.txt
- 实际观察：英文环境员工首页/考勤/工资/本人页读取与退出；不是全站所有语言或所有屏宽验收。 执行阶段：Retested on final startup fix
