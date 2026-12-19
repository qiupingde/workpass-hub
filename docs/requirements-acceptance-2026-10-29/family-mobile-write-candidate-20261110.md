# Android family correction: candidate write path, 2026-11-10

This is incremental evidence, not production acceptance. The family-correction HTTP route remains available only with `NODE_ENV=test` and `HR_FAMILY_CORRECTION_TEST_GATE=1`; Android checks a separate self-bound write capability before offering the action. No production route was enabled.

The Android candidate provides an in-memory edit or withdrawal draft, persists only an encrypted operation type and random request key before submission, and checks the server receipt when the result is uncertain. Same-process retries retain the original payload and idempotency key. An unresolved receipt remains unresolved. Deleting the local reminder is explicitly described as not cancelling the server request. Personal draft fields are not persisted in the recovery marker.

Verification on this working tree:

- SQLite and D1: `tests/hr-family.test.ts`, targeted HTTP test `test-gated family correction HTTP connects employee submission and independent review`, passed independently on both databases. It includes self-bound capability, gate-off and production denial, and cross-tenant denial.
- Android: isolated debug build succeeded; `FamilyCorrectionHistoryTest` and `FamilyCorrectionWriteTest` each passed. The latter uses a mock HTTP server that drops the connection after receiving the submission, and a fake preference store; it verifies the same retry payload, recovery after controller restart, an unresolved response remaining locked, a confirmed receipt, and no personal draft text in the marker. It is not an Android Keystore or device test.
- `pnpm build` passed. Build and tests do not establish a real phone, emulator UI, production deployment, accessibility, translated-copy review, or a complete Android-to-service approval/withdrawal journey.

Outstanding before considering this journey accepted: emulator UI and live isolated service tests for submission, withdrawal, independent review, relaunch/recovery and tenant/session changes; broader authorization and concurrency checks; native-language review; source requirements and screenshot mapping. Do not treat this candidate as a completed production feature.
