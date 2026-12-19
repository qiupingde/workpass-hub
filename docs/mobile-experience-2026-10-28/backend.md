# 公司搜索与工号登录：后端契约及证据

本批把手机登录接到真实的 HR 人员档案、公司成员和 Better Auth 会话。员工首次搜索公司，使用 HR 发放的工号和密码；后续可记住公司。平台服务地址由 Android 构建配置提供，员工无需输入。本文只记录本批后端及其证据边界，完整 Android、网页操作和全量测试结果由本目录的其他交付记录负责。

所有联调使用隔离的本地 SQLite 副本。没有更新原始 C3 数据库、执行生产迁移或上线。最终 HTTP 验证对应 3298 的不可变 `runtime-r4`；格式整理后的构建称为 r5，两者的精确关系见下文。

## 接口与账号生命周期

以下业务接口成功返回 `{code:0,message:"ok",data:...}`，使用 `Cache-Control: private, no-store`。写入接口要求 JSON。会话使用标准 Better Auth 签名 Cookie；登录 JSON 不包含会话令牌。

| 方法与路径 | 请求 | `data` / 行为 |
| --- | --- | --- |
| `GET /api/hr/mobile/companies` | `search` | `{items:[{id,name,code}]}`；不足 2 字符返回空数组，最长 80 字符，最多 10 个结果 |
| `POST /api/hr/mobile/sign-in` | `{companyId,employeeNumber,password}` | `{companyId,requiresPasswordChange}`，并设置标准会话 Cookie |
| `POST /api/hr/mobile/change-password` | Cookie + `{currentPassword,newPassword}` | `{companyId}`；保留当前会话、撤销该用户其他会话 |
| `GET /api/hr/employee-access` | Cookie + `companyId` | `{settings,accounts}`，仅本公司管理员/HR 可读；不返回密码 |
| `POST /api/hr/employee-access` | Cookie + `{companyId,action:"configure",data:{publicCode,enabled,version}}` | 公司登录入口配置；仅本公司管理员 |
| `POST /api/hr/employee-access` | Cookie + `{companyId,action:"issue",data:{personId,version}}` | `{personId,employeeNumber,initialPassword,requiresPasswordChange,alreadyIssued}`；HR 可发普通员工账号，已有特权角色须管理员发号 |

`/api/auth/sign-in/employee-number` 是 Better Auth 插件的底层入口；手机使用上表的业务包装接口。二者走同一密码校验、身份检查及登录限流。现有网页管理员邮箱登录保留。

公司搜索仅公开管理员**显式启用**的公司名称和公开代码，不暴露成员、人员、内部雇主资料。旧公司默认不公开。关闭入口会阻止通过该公司进行新的工号登录；它不等同于撤销所有现存会话，如需停用员工应同时处理公司成员/人员状态。

工号就是人员档案中的 `personnelCode`，没有第二套业务工号。发号时去首尾空格并转大写，要求 3–32 个 ASCII 字母、数字、连字符或下划线，首字符为字母或数字。空工号由服务生成 `EMP-` 加 8 位十六进制随机字符，并由公司内唯一约束和原子写入防止并发重复。已有非空工号被复用；非法旧工号或大小写归一后重复必须先由 HR 修正，系统不会默默覆盖。

已绑定账号沿用原账号、密码和人员身份，不重建、不重置其全局密码。已有账号必须有密码凭证，已有人工账号的邮箱验证要求继续生效。未绑定的在职人员，由一次原子操作创建用户、密码凭证、普通员工成员关系、工号映射和审计，同时更新人员版本。已发号工号不能通过普通人员编辑任意更换或移给另一人。

新受控账号的内部 `.invalid` 地址只满足现有用户表约束，`emailVerified=false`，不作为员工输入、外部可用邮箱或身份验证证明。HR 界面用本地化“工号登录”显示此类账号。初始密码只在发号响应展示一次；重复发号返回 `initialPassword:null`。密码不写审计。HR 面板清理已关闭的凭证结果，并拒绝把旧公司异步响应显示在新公司面板。

初次登录可获得会话，但服务端 `authenticatedUser` 在任何 HR 业务访问前检查必须改密标记，返回 403 及 `employee_password_change_required`，并非仅靠手机页面阻挡。新密码为 12–128 字符、必须不同于当前密码。密码哈希更新、清除必须改密标记与撤销其他会话在同一个原子操作中完成。首次改密要求按全局用户执行；关联多个公司不提供绕过入口。丢失初始密码/账号恢复流程不属于本批完成范围。

## 公司记忆和授权边界

手机成功登录后记住公司；退出或会话过期后可继续显示该公司。工号也是输入便利信息，密码不应作为普通偏好保存。公司入口移到“我的”页，搜索或选择另一家公司只改变当前目标，不会自动加入公司。

Cookie 表示已认证用户，记住的 `companyId` 不代表权限。服务器继续以目标公司的有效成员角色、人员绑定和业务范围判定每次请求。发号、登录都拒绝停用成员、非在职人员、跨公司人员 ID 以及不一致的工号/人员/用户绑定；不同公司允许相同工号，各自只对应本公司的身份。直接修改客户端公司 ID 或跳过首次改密 UI 均不能取得相应业务权限。

| 入口 | 最小间隔 | 数据库持久计数 |
| --- | --- | --- |
| 公司搜索 | 每 IP 250 ms | 每 IP 120 次/分钟 |
| 工号登录（包装与底层入口共用） | 每 IP 1000 ms | 每 IP 60 次/分钟；每公司+归一工号 10 次/15 分钟 |
| 改密 | 认证前 IP 500 ms；认证后用户 500 ms | 每用户 10 次/15 分钟 |

错误公司、未知工号、错误密码或失效身份使用统一登录错误，不向匿名调用方披露账号详情。限流计数原子更新；部署入口必须清理客户端伪造的代理 IP 头，只信任受控反向代理/平台提供的客户端地址。

## 密码更改与并发登录的修复

安全复核发现过真实时序问题：旧密码验证成功后请求暂停，另一个会话完成改密并撤销旧会话，暂停请求恢复后又创建会话。仅检查人员身份无法拒绝这个旧密码请求。

最终实现先创建会话，再重新读取密码凭证，要求凭证 ID 和密码哈希仍与本次验证时完全一致；不一致即删除刚建会话、返回 401、不发 Cookie。随后还会重新验证公司/人员/成员绑定。若改密发生在这一后置校验之后，新会话已存在，会被改密的会话撤销操作覆盖。

回归测试在 Better Auth `internalAdapter.createSession` 注入明确的暂停点，而非依靠 sleep 碰运气：建立会话 A → 请求 B 通过旧密码验证后暂停 → A 完成改密 → 释放 B → 断言 B 返回 401、没有 `Set-Cookie`、数据库仅剩 A 且 A 仍可访问业务。该测试是最终认证 12 项中的第 12 项，见 [原始认证结果](backend/auth-race-r4.txt) 和 [测试源码](../../tests/hr-employee-login.test.ts)。

## 迁移、备份与历史数据

最终 [0016 SQL](../../migrations/d1/0016_employee_login.sql) 为 8 条语句：新增 3 张表和 5 个索引，不修改旧列或旧业务行。新增表为 `hr_company_login`、`hr_employee_login`、`hr_login_throttle`。工号映射分别约束公司+工号、公司+人员、公司+用户唯一，另有用户查询索引；公开公司代码使用明确命名的唯一索引。

最初全量回归发现迁移集成测试未列入 0016。补入后，原有 `No changes detected` 断言继续暴露了第二个问题：SQL 内联唯一约束与 Drizzle 所要求的 `hr_company_login_public_code_unique` 命名索引不一致。最终改为显式创建该索引，原断言保留，定向 15 项全部通过。保留 [修复前 14/15 日志](backend/regression-r2.txt) 与 [修复后 15/15 日志](backend/regression-r3.txt)，不把失败覆盖成成功。

原始 C3 数据库以只读连接备份到隔离库，原库 SHA-256 在操作前后相同，包含 137 张旧表。隔离副本应用**初始版本**迁移前后，旧表数据摘要相同：

`da4e64c05c64e269409b6f38d6926fd47750728cc00ab6b558948b65c2144760`

[备份核验](backend/backup-verification.json) 和 [初始变体旧表核验](backend/migration-verification.json) 是当时原始生成记录；这份 137 表摘要不能冒充最终 SQL 字节版本的执行证据。最终 SQL 另由迁移回归验证：先执行 0000–0015 并加入旧公司及中文旧工号，哈希所有旧表；在 0016 最后一条后注入故意失败，验证整批回滚、旧数据不变；成功应用后仍不变；再次执行必须拒绝。规范 schema push 也要求无变化。见 [迁移测试源码](../../tests/hr-employee-login-migration.test.ts)。本批这些新增迁移测试在隔离 SQLite 上运行，没有新增生产或远程 D1 运行证明。

部署须先备份数据库及私有附件，并验证备份可恢复；按顺序完成此前迁移，然后将审核后的 0016 作为一次原子批次应用并登记完成，再启动匹配服务和客户端。不要向有业务数据的目标执行 `db:push`、重放增量迁移，或直接让缺少新表的旧库运行本版认证。回滚应用时保留新增账号/审计/会话数据，先审查恢复策略，不能把删除新表当成无损回退。

历史资料接入及任何后续回填的最低条件是：保留原人员 ID、真实公司/用户/成员绑定及旧记录；人工确认在职和成员有效状态；先解决重复或非法旧工号；有密码的已有账号走绑定复用，无密码账号由本人完成原账号的密码设置。管理员明确公开入口，HR 逐人发号并保留审计。迁移本身不批量猜测关联、不伪造邮箱验证、不补写工资审批/发布或已阅历史。历史工资若缺少原始审批快照、冻结来源等必要证据，须按既有工资契约显式修复或保持受限，不能从当前档案倒造历史；参见 [M3B2 契约](../HR-M3B2-CONTRACT.md)。

## 构建、联调及候选归属

| 证据 | 结果与适用范围 |
| --- | --- |
| [最终认证日志](backend/auth-race-r4.txt) | 12/12，含可控改密并发回归 |
| [迁移/schema 定向日志](backend/regression-r3.txt) | 15/15：3 个 schema/incremental、1 个迁移、11 个认证；其中 11 个与最终 12 个重叠，不能相加声称 27 个独立测试 |
| [r4 build](backend/build-r4.txt)、[r4 TSC](backend/typecheck-r4.txt) | 当轮命令观察为 exit 0；TSC stdout 为空，单独空文件不证明成功，配套 [执行说明](backend/execution-summary.json) |
| [r4 复制校验](backend/build-copy-r4.json) | 构建产物复制为不可变 runtime-r4 时，448 个文件逐字节匹配；仅证明复制一致，未构成完整输入源码时间线清单 |
| [r5 格式证明](backend/format-proof-r5.json) | 仅 `employee-login.ts` 格式整理，TS token/kind 结构排除位置和 trivia 后完全相同；保留整理前后源码文本 |
| [r5 build](backend/build-r5.txt)、[r5 最终 TSC](backend/typecheck-r5-final.txt) | exit 0；首轮 TSC 被工作目录中的证据 `.ts` 副本相对 import 影响，6 个错误保留于 [失败日志](backend/typecheck-r5-initial-failed.txt)，改用 `.ts.txt` 后通过，未修改业务代码来屏蔽错误 |
| [r5 与运行中 r4 比较](backend/build-runtime-r5-comparison.json) | 448 个中 446 个字节相同；`nitro.json`、`server/index.mjs` 不同，`matched:false` 如实保留 |
| [两处差异结构化核验](backend/build-runtime-r5-metadata-proof.json) | `nitro.json` 仅构建日期不同；server index 除资产对象外字节一致；192 项资产对象仅 mtime 和键排列不同，内容 hash、路径、类型、大小保持 |

因此 3298 继续运行 r4，不为格式整理中断 Android 联调。r5 是同一业务代码的格式整理候选，但不是逐字节相同的运行包；不能把 r4 HTTP/原生结果写成重新部署 r5 后的测试。本归档不重复运行测试，全量最终回归以根交付记录为准。

最终本地 Android ADB 配置为：

```dotenv
VITE_APP_URL=http://127.0.0.1:3108
AUTH_URL=http://127.0.0.1:3298
AUTH_TRUSTED_ORIGINS=http://127.0.0.1:3298,http://127.0.0.1:3108
PORT=3298
```

3108 是手机通过 adb reverse 访问的实际入口，3298 是本轮隔离服务。密钥和数据库位置留在私有环境中，未归档。生产必须替换为实际 HTTPS 域名和精确允许的 Origin，不能照搬本地地址或扩大为任意来源。

初轮 Android 退出曾遇到 403；随后在 3298 的第一次完整 HTTP 验证中，仍以 3298 作为 `VITE_APP_URL`，导致来自 3108 的业务登录包装接口也被拒绝。保留 [3298 首轮失败原始结果](backend/origin-http-r4-initial-failed.json)。最终仅修正本地配置，没有放松生产来源校验，得到 [5/5 完整 HTTP 链](backend/origin-http-r4.json)：登录 200、读取会话 200、退出 200、旧 Cookie 再查返回 200 且 JSON 为 null、未列入来源返回 403。结果 JSON 仅记状态，脚本另断言会话存在、退出后为 null；不包含 Cookie。

较早的 [3268 HTTP 7 项结果](backend/http-results.json) 包括搜索、普通登录、移动 bootstrap、工资列表请求、请假工作区、首次登录及服务端强制改密 403。该轮工资列表仅证明接口响应成功，不能把空列表称作工资详情阅读验收。3268 网页真实 HR 发号和 3278 内部邮箱显示修正由根任务另行操作及归档，不在本后端日志中冒充浏览器覆盖。

## 证据公开范围

`backend/` 中标为原始副本的文件按字节复制，来源相对路径、大小、SHA-256 见 [清单](backend/evidence-manifest.json)。执行说明和隐私检查为事后审核摘要，明确不冒充原始运行日志。

复制前检查所选内容是否包含本轮私有 fixture 中的实际密码、密钥、Cookie、令牌以及明显凭证结构；仅输出命中数量，不输出候选值。公开文件未包含数据库、私有 fixture、密码、Cookie 或认证密钥值，见 [隐私核验摘要](backend/privacy-review.json)。该检查是归档范围核验，不等同于生产安全认证。
