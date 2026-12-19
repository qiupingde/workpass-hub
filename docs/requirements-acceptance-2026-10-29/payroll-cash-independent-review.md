# 工资预支现金守卫独立验证

日期：2026-11-01。以下均为独立隔离 SQLite 与本地 D1 的真实业务服务测试；通过直接修改隔离库注入并发错误，不代表公开接口允许修改财务事实。

- 旧工资审批：各 8 项场景通过：无预支、模拟无审批快照的历史已付款预支、创建者不可审批、付款人/币种/日期/金额及预留金额在审批预读后变化、工资版本变化。失败时工资仍为草稿，分配未结算。日志 `work/business-journey-20261029/payroll-independent-approval-guard-{sqlite,d1}-final.log`；脚本 `work/business-journey-20261029/payroll-independent-approval-guard.mts`。直接删除工资行被外键阻止，未验证行删除后的守卫。
- 未来付款：各 5 项通过，包括受控时钟在新加坡午夜前后对同一笔付款的分配、未来付款不能预留、当天付款可预留和审批、预留及审批预读后日期变为未来均原子拒绝。日志 `work/business-journey-20261029/payroll-future-cash-independent-{sqlite,d1}-final.log`；脚本 `work/business-journey-20261029/payroll-future-cash-independent.mts`。测试时钟仅替换测试进程 Date，不修改业务源码。
- 现代来源工资：各 1 个测试包含四个真实服务场景：正常审批、刷新后付款金额改变、审批预读后金额改变、审批预读后付款及发放日期改为未来；异常均保留草稿和预留。日志 `work/business-journey-20261029/payroll-modern-independent-{sqlite,d1}-final.log`；脚本 `tests/payroll-independent-modern-audit.test.ts`。D1 日志中存在 TimeoutOverflowWarning，但测试正常退出并显示 1/1 通过。

测试后相关文件 SHA-256：

- `src/modules/hr/operations/advance-installment-staged.ts`: `6ce21bb9241a5a0559173a7b4564f12f43423b3a8920e7758d2323600b59a80a`
- `src/modules/hr/operations/payroll-commands.ts`: `cb28415b61185dce26e733fc53a031b4bce91dd82805b10e40c65d179d19cae8`
- `src/modules/hr/payroll-settlement/approval.ts`: `00cfc955f9f94deced0bfed930a70f629f14c3f5c9d19cfe9c0c78b637587113`
- `src/modules/hr/payroll-settlement/reads.ts`: `03a76d65df90b1fabba9b0a51b8f9d97c8bb46d86c97f8729310413b18dedbc3`

以上不证明线上 D1、真实银行付款或全产品验收完成；模拟历史记录亦不等同于生产数据库迁移验证。
