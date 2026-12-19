# WorkPass Hub 项目交接

本仓库保存新加坡外来务工人员管理系统的当前源代码和项目材料。

## 从哪里开始

- 产品功能与本地使用：`HR-README.md`。
- 项目材料总目录：`materials/README.md`。
- 完整截图、需求细节和功能检查点：`materials/reports/WorkPassHub_需求检查点与银行工资导出调研_2026-10-26.docx`。
- Cloudflare 运行说明：`docs/HR-CLOUDFLARE.md`。
- 开发规范与目录约定：`AGENTS.md`；保留上游授权文件 `LICENSE`。

## 本地恢复

```sh
pnpm install --frozen-lockfile
cp .env.example .env.development
# 在 .env.development 中设置独立随机 AUTH_SECRET 等本地配置。
pnpm db:setup
pnpm db:push
pnpm rbac:init
pnpm dev
```

本地使用 SQLite，默认文件 `data/local.db`。运行数据不在 Git 中；测试账号需要在新环境自行创建，不能从旧文档中的示例密码推断真实线上凭据。

```sh
pnpm test:hr
pnpm exec tsc --noEmit
pnpm build
```

## Cloudflare 恢复

线上预览使用 Workers + D1 SQLite + 私有 R2。保留 `migrations/d1/0000_lazy_sentinel.sql` 初始化迁移；本地生成的 `src/config/db/schema.ts` 由已提交的 SQLite 模板自动复制，不需要单独入库。

`wrangler.example.jsonc` 是通用模板；`materials/deployment/wrangler.preview.jsonc` 保存当前预览资源 ID、绑定和公开配置，可复制为本机 `wrangler.jsonc`。它不包含 Secret，不代表获得了对应 Cloudflare 账号的访问权限。

`AUTH_SECRET`、`CONFIG_ENCRYPTION_KEY`、`DEEPSEEK_API_KEY` 等必须通过 Cloudflare Secrets 或本机环境配置。现有云端 Secret 不因源码入库而改变。通知发送保持禁用；正式邮件和 WhatsApp 渠道尚未开通。

GitHub Actions 保留上游 Docker 构建流程，但改为手动触发，上传代码不会自动发布镜像或部署服务。
