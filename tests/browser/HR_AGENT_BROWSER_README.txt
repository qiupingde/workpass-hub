Opt-in HR Agent browser suite (not included in normal CI)

Scope: fresh local QA company only. No frontend mocks, no mocked HTTP confirmation/result responses, no transfers or MOM integrations.
The model routing is deterministic fixture data. createConversation and prepareAgentAction validate every card with real role/company context.
Authenticated QA users/sessions, business prerequisites and fixture messages are created by setup. Every target action is confirmed only by clicking the actual product confirmation button.

1. From the project root:
   pnpm exec tsx scripts/with-env.ts pnpm exec tsx tests/browser/hr-agent-all.setup.ts
   This writes private synthetic-session state to work/browser-all/state.json (0600), plus a public plan without cookies.
2. In a Playwright MCP session, load that private state through the orchestrator and set page.__qaAll = {state, pages:{}, contexts:[], results:[], errors:[]}.
3. Load hr-agent-all.driver.js as browser_run_code_unsafe callback source (copy to the caller's allowed tool root if necessary).
   Run batches until all 73 actor/action combinations have been attempted. The driver does not re-confirm already completed business actions after a source navigation failure.
4. Record source failures separately from business failures. The cross-person filter bug is fixed. Run hr-agent-all.context-regression.js after the matrix: it opens 23 time/financial results from a different dossier and verifies the original dossier remains selected after closing. Never re-confirm a completed action to retest its link.
5. Optional boundary fixture setup:
   pnpm exec tsx scripts/with-env.ts pnpm exec tsx tests/browser/hr-agent-all.negative-setup.ts
   The output lists cancelled, expired, stale, foreman-approved-time-void, role-binding and inactive-membership cases. Navigate to their QA NEG conversation title and use the actual confirmation/cancel buttons.
6. Scope fixtures (only these newly generated QA membership IDs):
   hr-agent-all.change-scope.ts demoteHR / revokeC / restore / newCompany
   Use read/confirm requests in the actor's browser to verify 404/403. Always restore roles and cancel remaining test cards.
7. Export browser evidence to work/browser-all/evidence.json, then:
   pnpm exec tsx scripts/with-env.ts pnpm exec tsx tests/browser/hr-agent-all.verify.ts
   Verify source-company binding, business statuses, exactly one confirmation audit, unchanged failed/cancelled target rows and false onboarding review flags.
8. Manual mobile attendance regression: run hr-manual-time.setup.ts with the same with-env.ts wrapper, load work/browser-all/manual-time.json into page.__qaAll.manual, then run hr-manual-time.driver.js. Use fresh fixtures once per run. It covers start/end entry, later checkout correction, two sites, overlap rejection, aggregate hours with both times blank, submission, HR approval and foreman edit lock. This is manual attendance recording, not a live open punch or device integration.

The source callbacks must remain JavaScript expressions without a trailing semicolon for Playwright MCP's wrapper.
No .env, schema, DB configuration or provider allowlist changes are needed. The new QA users are not automatically allowed to call the live subscription model; their validated stored confirmation cards remain testable.

Supply qa.outputDir for screenshots (create it first). HR_BROWSER_EVIDENCE and HR_BROWSER_VERIFICATION override verifier input/output paths. Keep state.json and all work/ files private and excluded from source packages. Verification checks 73 completed cards, 6 boundary cards, and zero pending cards.
