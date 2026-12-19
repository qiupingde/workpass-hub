# WorkPass Hub code checkpoint — 2026-10-29

The user requested that all saved code from the collaborating chats be committed and that testing stop. This checkpoint preserves that work. It is not a release, acceptance result, production deployment or declaration that the overall HR requirements are complete.

Tests, builds, browser/device acceptance and feature changes remain paused after this commit and push. Resume only when the user explicitly requests it. Do not automatically resume the former delivery goals.

## Included work

- Current Web/server and Android changes: eight-language catalogs and display formatting, visual resources, employee login, attendance site authority/discovery, company domains, tenant role/organization setup and leave workflow configuration.
- Isolated candidates under `work/next-business`: payroll supplements/batches/offsets/history/period close, claims, profile changes and lifecycle, medical evidence, personnel/statutory foundations, configuration text publication, notifications, and Web/Kotlin adapters.
- Authored tests, SQL/schema candidates, scoped configuration, authoring inputs, integration contracts and selected scripts from the participating chats. These scripts are preserved source, not instructions to run them now.

`work/next-business` remains excluded from the application TypeScript project and is not mounted as production routes or registered as production migrations. Candidate SQL numbering and schema differences must be reconciled before future integration. No migration or runtime switch was performed for this checkpoint.

Private fixtures, credentials, cookies, databases, browser profiles, runtime storage, compiled APK/JAR/bundles, test logs and screenshots are excluded. Required application font and illustration source assets remain included. The earlier banking implementation was already integrated into the primary repository; its old external checkout was not copied over current code.

## Verification boundary

Before the stop instruction, the current shipping-source Web build and full TypeScript check passed, and Node regression recorded 1,283 HR tests passed plus 67 other tests passed with two existing Windows/POSIX-mode skips. These checks excluded the isolated next-business candidates and do not establish full checkpoint acceptance. The corrected r3 runtime was not frozen or launched.

Android r21 production candidate checks had passed locally; subsequent QA-only r22 work and its historical checks do not establish the final live matrix. Eight-language browser/device matrices, same-record final evidence, printable payslip navigation, company-domain/attachment integration, the Web-to-Android leave workflow chain and dedicated nearby discovery remain incomplete. No tests were started to validate this checkpoint after the stop instruction.

## Known unfinished issues preserved

- Android QA cleanup session ownership (`ANDROID-QA-SESSION-001`): fixed on `claude/fix-g8` in source. The cleanup fallback now signs out only after positive identity proof (visible bootstrap or a fresh server bootstrap of the stored session matching the checkpoint); an unknown bootstrap no longer authorizes revocation. It was not compiled or run on a device in that pass (no Android SDK), so the matrix runner still needs a device rerun before resumed execution.
- Face-session location `expectedPersonId` comparison: fixed on `claude/fix-g8`. Session-start evidence must carry the current employee's `personId` (403 otherwise) for fenced and unfenced sites, matching final event validation; covered by `tests/hr-attendance-site-face.test.ts`.
- Task I offset: approved but never reserved offsets can now be released (candidate trigger allows approved → released), so they no longer block period close; the offset suite was rerun on `claude/fix-g8`. History corrections have untested late edits. Their `schema.ts`/latest generated SQL includes `approvedPersonId`, while the earlier `migration.sql` does not; both are deliberately preserved as candidates, not deployable migrations.
- Task J claims/profile client reports include stale-policy editing deadlock and locale-only uncertain-mutation key loss. Configuration-field malformed-value handling has a saved repair with incomplete D1 validation. Production integration and real client acceptance remain undone.
- Configuration-text server changes have two newly added regression cases that were not rerun; local D1 initialization failed before behavioral tests. Real owning-domain adapters and complete publication/permission/cache integration remain pending.
- Medical server/file/crypto work is provisional, with incomplete type checking, concurrency/D1 coverage and storage integration. The envelope crypto (`server/crypto.ts`) had an internal review and property tests on `claude/fix-g8` with no defect found; an independent security review, key-rotation re-encryption tooling and a production key-management decision are still outstanding. Configuration translation fragments currently include Bengali and Malay additions; the other requested fragments and complete integration remain unfinished.

The existing 103-requirement, 181-checkpoint and 32-reference mapping is a requirements inventory, not proof that every requirement is implemented. Real DNS/TLS, production migrations/signing, physical-device and live-person face/liveness acceptance are not claimed.
