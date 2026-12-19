# 请假改派安卓候选验证（2026-11-04）

> 更新至 2026-11-05：本文最初记录的是候选界面阶段，后续已完成隔离服务联调，详见下方补充和[完整改派记录](../requirements-acceptance-2026-10-29/leave-reassignment-design.md)。以下原始结论保留当时的验证范围。

改派能力仅在隔离测试门控下可用，安卓入口仅用于 debug 候选；不代表正式环境已启用或完整业务已验收。旧审批列表在候选环境中排除已改派申请，申请人仍可查看并取消自己的申请。

验证结果：SQLite 与 D1 的隔离 HTTP 改派定向测试通过；安卓 API 与状态控制器单元测试通过；Android 8.0（API 26）模拟器上的候选审批卡片 UI 测试通过；`pnpm build` 通过。卡片测试验证按钮交互与忙碌状态，不是安卓到真实服务的完整联调。网页候选界面此前因开发服务器启动未响应而未完成浏览器验证。翻译尚未经各语言母语者审校，申请人审批历史展示、完整流程和生产上线均仍待完成。

控制器在身份或租户切换时清除数据，审批请求结果不确定时清空待办并要求手动刷新，避免直接重复提交。上述验证不能代替全部需求截图、原始 Word 文档和多角色端到端验收。

## 后续隔离联调

- Android 8 模拟器通过本地服务以工号登录替代审批人，读取改派待办并批准；合成数据库确认原任务及改派历史保留、480 分钟额度结转一次。[记录](../requirements-acceptance-2026-10-29/evidence/leave-reassignment-android-live-20261104.json)
- 合成申请人在安卓读取已批准申请的改派历史；另分别验证替代审批人和申请人的站内提醒，以及从审批提醒定位对应申请并批准。[申请人历史](../requirements-acceptance-2026-10-29/evidence/leave-reassignment-owner-android-live-20261104.json)；[审批人提醒](../requirements-acceptance-2026-10-29/evidence/leave-reassignment-notice-android-20261104.json)；[申请人提醒](../requirements-acceptance-2026-10-29/evidence/leave-reassignment-owner-notice-android-20261104.json)；[定位审批](../requirements-acceptance-2026-10-29/evidence/leave-reassignment-exact-notice-android-20261104.json)。
- 网页也在隔离中文环境验证管理员改派、替代人审批和通知入口；SQLite 与本地 D1 定向测试覆盖部分权限、租户和两级审批情况。完整细节及各次测试限制见[完整改派记录](../requirements-acceptance-2026-10-29/leave-reassignment-design.md)。

这些联调使用合成数据，申请或改派等前置条件由测试准备；不能证明真实员工、真实设备、多租户全部组合或生产环境通过。改派仍受测试门禁限制，尚未正式启用；推送、通知分页和真实规模性能、其他语言视觉及母语审校等仍待验证。
