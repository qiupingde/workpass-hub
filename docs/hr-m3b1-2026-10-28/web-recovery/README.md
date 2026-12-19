# M3B1 Web 发布未知结果恢复：后端辅助证据

本实验在固定本地 C1 构建 3188/PID98844 执行，仅合成 Web 公司、指定工资、`/api/hr/payroll-windows` 的 `publication.publish`。原生浏览器操作、截图和 UI 判断由 product_audit 负责；这里记录传输故障、真实会员控制和只读 SQL 事实，不能替代 UI 证据，也不代表生产部署。

代理 PID91224 仅监听 127.0.0.1:3129。原 Host/Origin/Cookie/CSRF 和请求 body 不修改、不生成业务代请求。真实上游 HTTP200/code0 提交成功后截断发布响应一次；只对捕获的同一个 requestKey 的成功 receipt 响应截断一次。随后真实会员暂停产生的 HTTP403 完整透传，没有伪造拒绝。

辅助会员控制只经真实 HTTP 对同公司的 finance 测试会员做 version CAS：active v1→inactive v2→active v3，role/person 绑定均未改变。请求在发出前保存至私有 journal，finally 在已验证原 active 且确实尝试暂停时恢复；最长暂停 300 秒。私有 journal、账号凭证、原 key/body 和 target 文件未复制到 evidence。

UI 操作顺序：原生发布→成功体丢失/未知→原 receipt 成功体截断/未知保留→真实暂停→receipt403/撤权 reload 清空内容→恢复同身份→reload 原未知请求→Retry unchanged 成功。后台只读核对证明：

- 两次目标 POST 的 key/body/result 三个 SHA256 完全相同。
- 只有 1 条 publication、1 条 publication receipt、1 条 publication audit。
- 原 payroll 冻结行、1 条 calculation 和 16 条 source claim 完整集合哈希不变。
- 没有辅助发起 publication、payment 或其他业务写；仅 UI 原请求与明确会员 pause/restore。
- 恢复后 finance 为 active，原角色与人员绑定保持。
- 最后按 PID 和 command line 核验停止自有代理；3188/PID98844 未停止或更改。

`before.json`、`after.json` 是精确公司/工资只读 SQL 汇总，不含原金额/来源/人员明细。`proxy.ndjson` 只记哈希及状态。`membership.ndjson` 只记哈希、版本及控制结果。原执行脚本以 `.txt` 原字节保存，避免格式工具改变被记录的脚本 SHA。`manifest.json` 核对 12 个原始文件；目录共 13 文件，允许单独公开，不可连父目录复制。
