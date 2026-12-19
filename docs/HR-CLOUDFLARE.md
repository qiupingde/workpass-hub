# Cloudflare 临时测试环境

2026-10-21 部署：<https://workpass-hub-preview.kify.workers.dev/zh/hr>。

## 资源与配置

- Worker：`workpass-hub-preview`，使用 Nitro `cloudflare_module` 构建。
- D1：`workpass-hub-preview-db`，位于 APAC，绑定 `DB`。
- 私有 R2：`workpass-hub-preview-files`，绑定 `HR_FILES`；r2.dev 公开访问关闭。
- `AUTH_SECRET`、`CONFIG_ENCRYPTION_KEY` 使用独立随机值并通过 Worker Secrets 保存。
- `NOTIFY_SEND_MODE=disabled`，不配置邮件或 WhatsApp 渠道凭据，不启用发送定时任务。
- AI 生产适配器为 DeepSeek；2026-10-21 已将用户提供的密钥存入 `DEEPSEEK_API_KEY` Worker Secret，并通过真实聊天测试。密钥不保存在公开配置、源码或前端中。

本地 `.env.development` 仍使用 SQLite；云端使用独立的 D1 数据库。
未上传本地数据库、真实护照或用户提供的 IPA 样本。云端只创建了虚构的演示公司、
管理员及工头账号、一个工人、一份虚构 PDF 草稿，以及演示工时、预支和工资记录。
演示付款只是账面测试记录，没有向银行或外部收款渠道发送指令。

账号与密码另存于项目目录以外的本地交付文件，未打包进网站静态资源或源码。

## 部署适配

`src/server/hr/private-files.ts` 集中处理附件字节的读写：本地沿用私有文件夹，
Workers 通过 R2 binding 保存原件。所有下载继续先经过公司、角色及来源记录权限检查。
数据库写入失败时清理对应新上传对象；禁止覆盖已存在的对象。

`src/server/hr/pdf.ts` 使用 unpdf 的 serverless PDF.js，保留原有页数、文字长度、
文件签名和人工复核限制，不再依赖 Workers 不支持的本地 Node 模块路径解析。

`worker-configuration.d.ts` 由 `pnpm cf:types` 从 Wrangler 配置生成。
该脚本只移除影响独立 Node 测试环境的必填 `process.env` 声明；R2/D1 binding 类型
来自生成结果和 `@cloudflare/workers-types`，不全局替换 DOM 的 fetch 类型。

## 后续发布

真实资源配置保存在 gitignored 的 `wrangler.jsonc`；模板为 `wrangler.example.jsonc`。
公开站点 URL 同时保存在 `.env.production` 及 Wrangler vars 中。

```sh
pnpm cf:types
pnpm exec tsc --noEmit
pnpm test:hr
pnpm run cf:deploy
```

Cloudflare 构建也会准备完整的浏览器 OCR WASM 资源。
初始建表脚本保存在 `migrations/d1/0000_lazy_sentinel.sql`，包含 57 张应用表。
该迁移已经在本地及远端 D1 执行；D1 另维护自己的迁移记录表。
增量修改时生成并审查新的 SQL 迁移，保留已执行文件的名称和内容，禁止在云端运行 `db:push`。
不要重复导入初始化 RBAC SQL，避免给已存在的角色重复插入关系。

迁移编号说明：

- `0018` 从未发布，编号永久空缺；已发布文件不重新编号。新增迁移一律使用当前最大编号 +1，
  不得补用 `0018`（新库会在 0019–0021 之前执行它，已部署库却在其之后执行，两者顺序不一致）。
  `tests/hr-d1-migration-chain.test.ts` 会拒绝新的编号空缺或补入 `0018`。
- `0011_leave_entitlements.sql` 重建 `hr_leave_managed_request` 时，原 CHECK 用临时表名
  `__new_hr_leave_managed_request` 限定列名；部分 SQLite 构建（已确认 macOS `sqlite3` 3.54.0）在 RENAME 时不改写该限定，整个迁移回滚，另一些引擎（libsql、node:sqlite 3.53.4、本地 workerd D1）会改写并成功。
  现改为不限定列名（约束名称和语义不变），Drizzle schema 写法与之一致。该修改只影响尚未执行
  0011 的数据库：D1 按文件名记录已执行迁移，已成功执行 0011 的库不会重跑，其约束语义相同。
- 迁移链测试分别在 libsql、本机 `sqlite3`（如已安装）和本地 workerd D1 上从空库完整执行
  `migrations/d1`，并逐表比对其结构与 Drizzle schema push 结果。表重建时 CHECK 不得引用 `__new_` 临时表名。

## 本次验证

- TypeScript 检查及 Workers 生产构建通过；189 项 HR 自动化测试通过。
- 云端注册、登录、公司成员与工头角色、人员、工地、分配及人工起止工时写入通过。
- 工头越权修改人员返回 403。
- Workers 解析虚构 IPA PDF 并自动识别雇主版；原件经私有 R2 上传、下载后字节一致。
- 匿名访问原件返回 401，工头访问无权查看的原件返回 403。
- D1 实际执行预支、发放登记、两期工资、抵扣、审核和付款；同一预支关联两期工资。
- 预支及付款请求重试返回相同结果，付款明细只有一笔。
- 通知查询可用；D1 核实消息投递及绑定记录均为 0；没有发送真实消息。
- Chromium 手机工头工作台与管理员页面可用；320/390/844/1440 像素下工资页和通知中心
  无横向溢出或页面脚本错误。此为浏览器模拟，未声明真实 iOS 或大规模并发验证。

2026-10-21 已验证 6 轮真实 DeepSeek 聊天：管理员查询人员/工资、通知提醒/绑定/发送历史，变更只产生待确认卡，文字“确认”不能执行；随后取消该卡。工头可查询授权工地/工时，不能查询工资预支。

修复 Workers 不支持 `redirect: "error"` 导致请求发送前抛出 TypeError 的问题，改用 `manual` 并拒绝重定向；覆盖 301/302/307/308，密钥不会跟随跳转。189 项 HR 测试、TypeScript 及 Workers 构建通过。

未配置正式发送域名、Meta 企业账号或正式 WhatsApp 号码，没有发送真实消息。当前浏览器工具报告本地浏览器使用关闭，故此次新增验证通过真实线上 API 完成，尚未录制操作视频。

## 0052 请假片段完整性升级

0052 不开放班表计假或同日多片段。升级前的历史数据预检、原子执行、备份和回滚要求，以及尚未开放的多片段候选边界，见[0052 升级说明](requirements-acceptance-2026-10-29/leave-segment-0052.md)。

0053 的存储准备、客户端能力发现及直接 SQL 兼容阻塞，见[0053 升级说明](requirements-acceptance-2026-10-29/leave-segment-0053.md)。0050 的 roster 关闭约束仍保留。
