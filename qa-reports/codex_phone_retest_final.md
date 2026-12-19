# vivo X90 真机定向复测

2026-12-12 18:56:59–18:59:03（UTC+8） · V2241A / <redacted-device-serial> · QA Mobile Test 01  
安装包 com.workpasshub.android.debug 0.16.0（18:55:59 更新）。已在安装包中核对 QA 域名 workpass-hub-qa-20261206.workpass-qa-20261206.workers.dev。Wrangler deployments status 显示版本 89234f94-1b61-4340-85e3-ce29dec11ebf 流量 100%。未逐请求追踪版本。

**4 PASS / 1 FAIL / 1 BLOCKED**（按六项计）

| 检查 | 结果 | 真机观察与证据 |
|---|---|---|
| 收件箱系统返回 | PASS | “今天”→ 常用功能 → [收件箱](phone-retest-final/r1-inbox.png)，系统返回至[今天](phone-retest-final/r2-inbox-back.png)。 |
| 请假子页系统返回 | PASS | [我的余额返回](phone-retest-final/r3-leave-balance-back.png)、[团队月历返回](phone-retest-final/r4-leave-calendar-back.png)均选中“申请记录”。 |
| BUG-BIZ-03 | PASS | QA 交通费 (SGD) 从 12 日改为 [2026-12-13](phone-retest-final/r5-claim-future-date.png)，收起键盘后红字“该日期不符合资格”。系统返回“今天”，未保存或提交。 |
| BUG-BIZ-06 | FAIL | 记录中已有 12 月 6–7 日已批准年假。新年假[起止均为 2026-12-06](phone-retest-final/r6-leave-overlap-preview.png)，等待超过 10 秒仍无重叠预警。 |
| BUG-AND-03 | BLOCKED | 两次 cmd location is-location-enabled 均为 false，全局定位关闭。未更改设置、未签到或签退，未新增打卡会话，无 r7，坐标、来源和精度未验证。 |
| 最终健康检查 | PASS | [今天](phone-retest-final/r8-today-health.png)显示“人脸登记已提交，等待人事审核。”应用日志三项均为 0。 |

**BUG-BIZ-06 页面提示原文**  
“公司尚未配置假期政策。整日申请沿用现有审批流程，不计算假期余额。”

选日期前后提示相同。申请原因留空，提交按钮灰显，已返回丢弃。此项仅判定页面未提示重叠，未确认是否发出预览请求，也未测试提交拦截。

**核验范围**  
三次导航均用 adb shell input keyevent 4，随后 dumpsys window 的 mCurrentFocus 均为 com.workpasshub.android.debug/com.workpasshub.android.MainActivity。adb logcat -d -v epoch --pid=7800 -T '12-12 18:56:59.000' 返回 61 行，FATAL EXCEPTION、AndroidRuntime、可识别的 HTTP 5xx 各 0 次。仅覆盖本次应用进程已输出的日志。

未操作人脸撤回或重新登记、CLOUD-QA-001 报销或联系方式。未修改项目源码。7 张原始 PNG 均已校验，尺寸 1260 × 2800。
