# 隔离输出构建与启动检查（2026-11-03）

代码基线 `571268df`。常规 `pnpm build` 的预构建步骤完成，但构建初始清理 `.output` 时，Windows 对正在使用的 `@libsql/win32-x64-msvc/index.node` 返回 `EPERM`，因此常规构建未完成；未停止其他会话的服务。

随后从同一工作树的 `vite.config.ts` 复制一份临时配置，调整相对导入以适应临时配置位置，并把 Nitro 输出目录改为 `work/business-journey-20261029/isolated-build-output`。使用 `pnpm exec vite build --config work/business-journey-20261029/vite-isolated-build.config.ts` 完成客户端、SSR 和 Node Nitro 生产构建，退出码为 0。此结果验证该隔离输出配置下可构建，不声称原默认目录构建成功。构建报告存在大于 500 kB 的前端分块和动态导入未产生独立分块的警告。

用仅含合成测试数据的 SQLite 副本、测试密钥及本机回环端口启动新产物；未认证请求 `/sign-in` 与 `/zh/sign-in` 均返回 HTTP 200 HTML，未认证工资条接口返回 HTTP 401 JSON。随后停止本轮启动的隔离进程。该检查只验证启动、两条登录页面响应及工资条未登录拒绝；没有验证登录、已授权工资条、多租户、手机、生产配置或真实数据。
