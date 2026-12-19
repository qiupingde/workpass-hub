# API 26 roster leave and inbox: isolated integration evidence

2026-11-02, Singapore. This is synthetic data on local SQLite, a local Vite HTTP server, and a dedicated API 26 emulator. The test-only roster gate was enabled; production remains disabled. No browser operation was retried.

The tested Android app is the actual source with the inbox fix, built as a debug APK. It used loopback `127.0.0.1:3471`, forwarded to the host through the emulator. No debug exception logging was present in the passing APK. The HR and employee were separate synthetic accounts.

- The main instrumentation run passed 1/1: logged in with a historical roster notification, read the inbox, marked that item read, opened its original request, filtered to unread, previewed a cross-midnight shift, expanded the business-date intervals, and submitted 450 minutes. An independent HR account approved it. The employee requested revocation and HR approved that request. Read-only database inspection found one approved revocation and the corresponding leave in cancelled state with roster mode, 450 minutes and three immutable segments. The earlier original request used for inbox testing was a separate synthetic record submitted and cancelled directly by the service.
- A second instrumentation run passed 1/1: switched the same employee to an independent company with no roster policy; roster capability was absent and the first company's request was not readable through the second company's API. Switching back restored access and the roster capability.
- The two inbox format/transport unit tests passed, covering fixed legacy data, explicit roster data, malformed or unexpected formats, v2 header on filtered/paged reads and mark-read, and rejection of a roster response when v2 was not selected. A previously executed negotiation suite covers old-server 400/404 fallback; these two tests alone do not establish all session race behavior.
- Candidate SQLite setup relaxed the two 0050 checks only in an isolated schema copy. All actual 0051/0052/0053 migration triggers were installed: 6/6, 11/11 and 3/3 respectively, with the real 0053 fixed-mode partial unique index and date/start unique index. Actual attempts to change a proof, delete a roster segment and insert a segment without a parent were rejected. This is not an applied production migration or proof that roster may be enabled in production.
- The first run failed at company search while the Vite server was cold; a second failed because the test harness nested Compose synchronization. A later run confirmed the 450-minute preview but the harness did not expand its collapsed detail section. A further 400 on submission was traced to the _test fixture_ having accidentally widened the fixed-only index while replacing the candidate check. Installing the actual migration indexes and triggers corrected the isolated fixture. Another run exposed the real Android issue fixed here: without negotiated v2 on inbox, a historical roster notification caused 409 on the home screen. These failed logs are retained locally alongside the passing logs; the run affected by concurrent server hot reload was not treated as single-version evidence.

Passing source and artifact SHA-256:

- App APK (both passing runs): `79FB433ACDCB852FDFC9B82C5C45CB687ED118D57983D9060FFA6C30C609B968`.
- Full-journey instrumentation APK: `A06410995CB36E7007CBC2FB1A1CF48572762D587058DD41E13DDE2A2FD1BD0E`.
- Tenant-switch instrumentation APK: `AC615F78AFF6FB1B349E267100D7634EC70C6F911C85FF9FB6962AB25CCAFBCA`.
- Android `WorkPassViewModel.kt`: `32CFB133477CE3431211C7D9F3C4B27838B88662E6A336D0824BDCA463276B79`.
- Android `Inbox.kt`: `B87A84339F1061C360BDAAEB3AE3BC2B2601935C821E3C005ADE65C71078F683`.
- Android `WorkPassApi.kt`: `9A048ECDA41D99967A6F6A5281728B8C8AE49C69441A72FB69ABD6AD6D159BD0`.
- Android `InboxScreen.kt`: `4CEEEC8BAE171C03168AD9E58C83ED8D55E9EE27B0E42A24C50D49808863AC49`.
- Service `capabilities.ts`: `589A1FC3CE8DBD8ED5B6E9EA8CB09E2CD5EBFE54B96DA8B30F5DB9578682D583`.
- Service mobile leave route: `9205D1E3B277D4F93CEAA466F303562639E46CB85C506FCEFF759C0F476C415E`.

Local evidence (not committed, includes private synthetic fixture): `work/business-journey-20261029/roster-leave-e2e-android/` holds logs, images, app/test builds and hashes. The dedicated emulator was stopped and port 3471 is closed. This test does not cover every Android version, browser workflow, production database, real deployment, every role or a network response arriving exactly during a tenant switch.

The two passing instrumentation outputs were inspected line by line: they contain only the test class name, elapsed time and result, without names, credentials, session tokens or company IDs. Byte-for-byte copies are included as [`roster-android-full-pass.log.txt`](evidence/roster-android-full-pass.log.txt) and [`roster-android-tenant-pass.log.txt`](evidence/roster-android-tenant-pass.log.txt). Their original SHA-256 hashes are respectively `675C529D59E71AF249177B2462B606746922C77E22024A6BCB2F4B13BD27661D` and `C90E69F57315643B9D4BFBFD9569FDF6E31C5EDD4CC2E6C24CBEC7CFC32DB8D6`; the copies match. They are runner summaries, not independent recordings of each UI action.
