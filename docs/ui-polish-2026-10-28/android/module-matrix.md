# 六角色实际模块读取矩阵

main03的API36中文六角色矩阵；同轮还执行API36英文及API26/29英文。这里的“无入口/403”是实际权限结果，不代表业务被新增。

| 模块 | admin | hr | foreman | employee | finance | caseworker |
|---|---|---|---|---|---|---|
| login-today | live-authorized | live-authorized | live-authorized | live-authorized | live-authorized | live-authorized |
| timesheets | read | read | read | read | read | no-entry-by-capability |
| people | read | read | read | no-entry-by-capability | read | read |
| leave-requests | read | read | read | read | no-entry-by-capability | no-entry-by-capability |
| work-quantities | read | read | read | read | unavailable-by-capability | unavailable-by-capability |
| entitlements | read | read | read | read | read | read |
| attendance | 未进入 | 未进入 | 未进入 | 未进入 | no-entry-by-capability | no-entry-by-capability |
| schedule | read | read | read | read | no-entry-by-capability | no-entry-by-capability |
| bulk-timesheets | read | read | read | no-entry-by-capability | no-entry-by-capability | no-entry-by-capability |
| payroll | read | no-entry-by-capability | no-entry-by-capability | read | read | no-entry-by-capability |
| payroll-adjustments | read | 未进入 | 未进入 | read | read | 未进入 |
| inbox | read | read | read | read | read | read |
| logout | session-cleared | session-cleared | session-cleared | session-cleared | session-cleared | session-cleared |
| attendance-clock | read | read | read | read | 未进入 | 未进入 |
| attendance-events | read | read | read | read | 未进入 | 未进入 |
| attendance-days | read | read | read | read | 未进入 | 未进入 |
| attendance-corrections | read | read | read | read | 未进入 | 未进入 |
| attendance-queue | read | read | read | read | 未进入 | 未进入 |
| work-limit-exceptions | read | read | read | 未进入 | 未进入 | 未进入 |
| leave-balances | 未进入 | 未进入 | 未进入 | read | 未进入 | 未进入 |
| leave-calendar | 未进入 | 未进入 | 未进入 | read | 未进入 | 未进入 |
| public-holidays | 未进入 | 未进入 | 未进入 | read | 未进入 | 未进入 |

逐角色原始模块记录：
- [finance](native-evidence/evidence-20261028-160632-682/qa-visual-20261028-160632-682.json)
- [caseworker](native-evidence/evidence-20261028-160844-129/qa-visual-20261028-160844-129.json)
- [admin](native-evidence/evidence-20261028-160915-784/qa-visual-20261028-160915-784.json)
- [employee](native-evidence/evidence-20261028-161000-484/qa-visual-20261028-161000-484.json)
- [foreman](native-evidence/evidence-20261028-161054-248/qa-visual-20261028-161054-248.json)
- [hr](native-evidence/evidence-20261028-161133-391/qa-visual-20261028-161133-391.json)
