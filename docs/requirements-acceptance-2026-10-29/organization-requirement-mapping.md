# 部门与岗位：来源关联修正

原始 Word `W2:T03:R003` 是“Department / Job Category 部门与岗位 | 手动录入”。历史台账把它关联到 EMP-016，但 EMP-016 的内容是家庭、子女、教育及自定义字段，不能证明部门和岗位已验收。现保留历史关联供追溯，将当前 ORI-033 改关联新增的 EMP-018；EMP-016 继续保留为尚有缺口的扩充检查点。其他来源关联不能仅因这一处修正而视为全部正确。

当前代码已有公司范围的部门、岗位和人员归属：[组织配置界面](../../src/blocks/hr/tenant-templates/organization-editor.tsx)、[接口](../../src/routes/api/hr/tenant-templates.ts)和[服务端写入](../../src/modules/hr/organization/writes.ts)。隔离组织测试检查建立、停用、人员关联、跨公司拒绝、角色权限、版本并发及审计失败回滚；另有请假流程测试使用部门、岗位和组合作为路由条件。后续已增加[组织名称多语言配置](organization-name-translations.md)，网页实际点击配置、组织层级、历史生效日期及其他业务联动仍需验证，因此状态为部分验证。

组织测试首次执行时，测试数据库只执行到 0021，当前人员模型已依赖后续字段，14 项均因缺少字段失败。测试现在先验证 0021 可从旧结构升级，再按顺序执行其后的现有迁移，供当前代码使用；本地 D1 回归以迁移后的 SQLite 结构初始化。这是隔离测试夹具修复，不是生产数据库迁移。[首次失败摘要](evidence/organization-mapping-first-failure.txt)、[SQLite 结果](evidence/organization-mapping-sqlite.log.txt)、[本地 D1 结果](evidence/organization-mapping-d1.log.txt)和[本地 D1 请假路由结果](evidence/organization-mapping-workflow-d1.log.txt)记录复测范围。
