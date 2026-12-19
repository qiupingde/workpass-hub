# WorkPass Hub Android 0.16.0 真机回归报告

**结论为部分通过。** 打卡四步均获接纳且时段已闭合。考勤、报销的系统返回和工资列表去重通过。未来费用日期仍获得正向资格提示。收件箱、余额和团队月历按系统返回键会到桌面。定位、电话原值和请假重叠的验证边界见下表。

## 测试环境与证据

- 2026-12-12 18:16:54 至 18:30:54，手机时间 UTC+8。vivo X90 V2241A，<redacted-device-serial>，1260 × 2800。包 com.workpasshub.android.debug，dumpsys package 确认 versionName=0.16.0。
- WorkPass QA 演示公司，QA Mobile Test 01，员工 001。启动后沿用已有会话，重启后自动恢复登录。
- 目标 https://workpass-hub-qa-20261206.workpass-qa-20261206.workers.dev 。应用本地偏好中有 1 个文件命中目标主机名，仅统计匹配文件数。真机读取到了 QA 数据和本轮服务端回执，未逐请求抓包或核对部署版本。
- 使用指定 adb.exe 和序列号执行 monkey、shell input tap / swipe / keyevent 4、exec-out uiautomator dump /dev/tty 和 dumpsys window。用 shell screencap -p /sdcard/wphqa1212.png 后 pull 保存原图。表内数字对应[截图目录](phone-regression-20261212/)的文件名前缀，文末可直接打开。
- PASS 表示观察到预期结果，FAIL 表示指定交互未达到预期，PARTIAL 表示条件不足或仅验证一部分。空态通过只代表页面可读。返回到桌面按本次验收要求判定，不推断进程崩溃。

## 修复项

|编号|结论|操作与判据|
|---|---|---|
|BUG-AND-01 考勤|PASS|从打卡页和同步队列分别按系统返回，均回“今天”。mCurrentFocus 均为 com.workpasshub.android.debug/com.workpasshub.android.MainActivity。02、03、07|
|BUG-AND-01 报销|PASS|收起键盘后从报销页按系统返回，焦点同上，显示今天与三张入口卡。08、10|
|BUG-AND-02|PASS|工资列表转储只有 1 个“刷新”，中心 (1162,258)。截图确认在顶栏右侧，标题下没有文字刷新按钮。16|
|BUG-AND-03|PARTIAL|系统 cmd location is-location-enabled 返回 false，精确及粗略权限均 granted=true。签到显示“无可用定位”，位置评估“未知”“位置有提醒”“尚未配置已发布围栏”“缺少定位证据”，无坐标。保持系统设置不变，无法判断融合定位或缓存是否生效。04a、04b|
|BUG-AND-04|PASS|点击考勤日立即截屏，加载时显示月份及进度，随后出现每日记录。两次抽样及转储均未见“请选择人员以读取整月考勤”。未逐帧录屏。06、06a、06c|
|BUG-AND-05|PARTIAL|电话原值已是 ssjsj。清空重输 ssjsj，原因 test，无红字，提交禁用。改为 ssjsja 后红框及红字提示至少 6 位数字、总长不超过 30 个字符，提交仍禁用。改回 ssjsj 提示消失。转储未暴露 contact-submit 标识，按“提交申请”父控件核对 enabled=false。不能把原值时禁用归因于格式校验。19、19a|
|BUG-BIZ-03|FAIL|12 月 12 日将费用日期改为 2026-12-13，收起键盘并等待后两次读取仍为“该日期符合资格”，未见未来日期警告。仅判预览失败，未保存或提交，不能据此认定后端允许入账。09b|
|BUG-WEB-04|PARTIAL|Android 分类、日期、币种、金额分区可读，未见遮挡。Android 结果不覆盖浏览器端。08、09、09a|
|BUG-BIZ-06|PARTIAL|已批准年假覆盖 12 月 6 至 7 日。新年假起止均选 6 日，重复读取无重叠预警，原因留空，提交灰显。公司未配置假期政策，未测试提交端拦截。14、15a|

## 首页、考勤与报销

|功能|结论|实测结果|
|---|---|---|
|今天与身份|PASS|日期、员工、公司正确，首屏直接可见费用报销。01、18|
|人脸登记|PASS|首尾均为“人脸登记已提交，等待人事审核。”未操作撤回。01、21|
|常用功能 → 收件箱|PASS|入口提示 3 条未读，首次显示 0 条后加载出请假申请。未点消息或标记已读。|
|收件箱系统返回|FAIL|按一次 Back 到 com.bbk.launcher2.Launcher。重新启动恢复今天。|
|打开原始考勤|PASS|手工打卡，工地 A 已选，初始没有未闭合工作时段。02|
|签到|PASS|确认前台定位提示，工作中 / 未闭合时段。04、04b|
|开始休息|PASS|显示休息中和结束休息。04c|
|结束休息|PASS|恢复工作中，重新出现开始休息及签退。04d|
|签退|PASS|显示“当前没有未闭合工作时段”，签到入口恢复。05|
|考勤日|PASS|2026-12 月按天列出观察分钟及未观察说明。06c|
|原始证据|PASS|显示本人、工地、动作和接纳状态，详情区分设备时间与服务端时间。06b、04a|
|补卡申请|PASS|加载完成后显示“暂无匹配补卡申请”。06d|
|同步队列|PASS|点“查看本机队列与服务端回执”，签退和结束休息均有服务端回执。07|
|首页报销入口与新建表单|PASS|卡片直达新建区域。点选 QA 交通费 (SGD)，显示每次上限 SGD50.00。可见商户、收据编号、收据币种代码 SGD、原币金额、用途和确认框。08、09|
|金额即时校验|PARTIAL|输入 0 收起键盘，无行内错误，保存草稿按钮仍呈绿色。未勾选确认或点击保存。09a|
|退出报销|PASS|系统返回今天，未操作已有报销，未执行保存或提交。10|

### 工地 A 回执时间

四项均为在线手工证据，服务端均显示“证据已接纳”。工时审批不在本次操作范围内。等待定位条件确认期间先检查了考勤子页，证据按矩阵编号。

|事件|设备采集|服务端接收|
|---|---|---|
|签到|18:18:20|18:18:22|
|开始休息|18:19:58|18:20:00|
|结束休息|18:20:17|18:20:19|
|签退|18:20:37|18:20:39|


## 班次、工时、计量与津贴

|功能|结论|实测结果|
|---|---|---|
|班次日历|PASS|选 12 月 12 日，高亮和详情同步，未安排班次、未配置排班来源，日期未锁定。11、11a|
|指定日期历史|PASS|打开已保存历史，暂无可读记录，Back 回班次。11b|
|个人计划预测|PASS|当前期间 12 月 1 至 31 日，计划净分钟 0。11c|
|已发布历史|PASS|点历史标签，该期间暂无个人已发布投影，不能推定计划工时为零。11d|
|班次系统返回|PASS|预测页分层返回，班次主页 Back 到今天。|
|工时月份|PASS|12 月切至 11 月为空，再切回 12 月出现记录。12|
|工时全部 / 草稿|PASS|全部有记录，草稿为空，选中状态切换。|
|工时已提交 / 已批准|PASS|分别显示 12 月 6 日已提交、8 日已批准。|
|工时已退回|PASS|右侧标签首屏仅露出部分，点击可见区域后选中并显示空态，切回全部正常。|
|计量与津贴|PASS|尚未配置计量政策，暂无可读计量单，系统返回工时列表。13|

## 请假与工资

|功能|结论|实测结果|
|---|---|---|
|申请记录|PASS|全部首条为已撤回。选已批准后见 12 月 6 至 7 日年假。14f、14|
|我的公假安排|PASS|显示当前日历、曾确认历史及 2026-12 月份，Back 回申请记录。14b|
|权益、流水与撤销申请|PASS|本人权益及本人撤销申请入口可读，无可读权益账户，Back 回申请记录。14c|
|我的余额加载|PASS|2026 年无配置余额，显示政策未配置。14d|
|我的余额系统返回|FAIL|页内标签按 Back 到 vivo 桌面，未回申请记录。|
|团队月历加载|PASS|2026 年 12 月、假别和范围说明可读。14e|
|团队月历系统返回|FAIL|页内标签按 Back 到 vivo 桌面，未回申请记录。|
|申请请假|PASS|年假、开始和结束日期、必填原因及提交控件可见。更改日期后 Back 回申请记录，未提交。15、15a|
|工资列表与月份|PASS|12 月 → 11 月 → 12 月，均显示暂无可读工资单。16|
|工资状态|PASS|逐个点已批准、已作废历史、全部可读状态，转储确认选中位置变化，均为空态。|
|工资查看说明|PASS|展开后显示发布可见性与旧人工工资规则。16a|
|工资更正|PASS|本人 12 月暂无可读更正，Back 回工资列表。17|

## 我的

|功能|结论|实测结果|
|---|---|---|
|资料首页|PASS|显示演示公司、员工角色及编号 001。18|
|联系资料|PASS|打开申请变更，核对电话和原因后点取消、放弃，Back 回我的。格式校验单列于 BUG-AND-05。|
|部门、岗位和员工组|PASS|三项均为未设置，Back 正常。20|
|过往工作经历|PASS|暂无工作经历记录，Back 正常。|
|家庭成员|PASS|公司尚未启用家庭成员资料，Back 正常。|
|外观设置|PASS|可见跟随系统、浅色、深色，Back 关闭，未改动。|
|语言|PASS|可见跟随系统及多语言列表，Back 关闭，未应用更改。|
|公司与账号|PASS|显示演示公司和加入其他公司入口，Back 关闭，未切换。|
|账户与安全|PASS|页内折叠区，展开可见修改密码入口。首次按 Back 到桌面，重入后复核展开、收起，未进入修改流程或退出账号。|
|最终返回今天|PASS|点底栏今天，复查班次后再次回到今天，待审核状态保持。21|

## 日志审计

执行 adb -s <redacted-device-serial> logcat -d --pid=<PID>，并逐进程执行 logcat -b crash -d --pid=<PID>。另对 crash 缓冲区按包名复核。只统计设备时间 12-12 18:16:54 起至最后采样时仍可读取的记录，不清空日志，不保存原文。

|PID|普通日志行|FATAL EXCEPTION|AndroidRuntime|HTTP 5xx|crash 行|
|---|---:|---:|---:|---:|---:|
|25443|9|0|0|0|0|
|26389|208|0|0|0|0|
|29512|200|0|0|0|0|
|31276（结束时）|66|0|0|0|0|
|合计|483|0|0|0|0|

crash 缓冲区包名命中 0 行。HTTP 按 HTTP 版本或标记、响应箭头、status、statusCode、responseCode 后接 500–599 的行计数。客户端可能未记录响应码，日志也受环形缓冲区限制。未查 Cloudflare 服务端日志，不能据此保证全部请求均成功。

## 复测建议与操作边界

1. 优先复核报销未来日期的资格文案与实际保存规则，以及已批准请假的重叠预警。提交端拒绝行为需在允许产生测试记录的环境验证。
2. 确认收件箱、请假页内标签的返回预期。对电话原值已非法的账号，明确是否应显示历史数据提示。
3. 在允许开启系统定位的室内环境重测，分别记录位置来源、时间和精度。本轮未改变定位开关。
4. 未改动项目源码，未撤回或覆盖人脸登记，未操作 CLOUD-QA-001 的 SGD 12.50 / 13.20 报销，未发起付款、外部通知、请假提交或资料变更提交。主动写入的业务数据为指定的四次 QA 打卡。未通过后台审计自动存储或通知机制。

## 截图索引

- [01-home.png](phone-regression-20261212/01-home.png)
- [02-attendance-open.png](phone-regression-20261212/02-attendance-open.png)
- [03-after-sysback-home.png](phone-regression-20261212/03-after-sysback-home.png)
- [04-clock-in.png](phone-regression-20261212/04-clock-in.png)
- [04a-location.png](phone-regression-20261212/04a-location.png)
- [04b-working.png](phone-regression-20261212/04b-working.png)
- [04c-rest.png](phone-regression-20261212/04c-rest.png)
- [04d-resume.png](phone-regression-20261212/04d-resume.png)
- [05-clock-out.png](phone-regression-20261212/05-clock-out.png)
- [06-days-loading-or-loaded.png](phone-regression-20261212/06-days-loading-or-loaded.png)
- [06a-days.png](phone-regression-20261212/06a-days.png)
- [06b-evidence.png](phone-regression-20261212/06b-evidence.png)
- [06c-days-loaded.png](phone-regression-20261212/06c-days-loaded.png)
- [06d-corrections.png](phone-regression-20261212/06d-corrections.png)
- [07-queue-evidence.png](phone-regression-20261212/07-queue-evidence.png)
- [08-claims-home.png](phone-regression-20261212/08-claims-home.png)
- [09-claims-editor.png](phone-regression-20261212/09-claims-editor.png)
- [09a-zero.png](phone-regression-20261212/09a-zero.png)
- [09b-future.png](phone-regression-20261212/09b-future.png)
- [10-claims-sysback-home.png](phone-regression-20261212/10-claims-sysback-home.png)
- [11-schedule.png](phone-regression-20261212/11-schedule.png)
- [11a-day.png](phone-regression-20261212/11a-day.png)
- [11b-history.png](phone-regression-20261212/11b-history.png)
- [11c-forecast.png](phone-regression-20261212/11c-forecast.png)
- [11d-published.png](phone-regression-20261212/11d-published.png)
- [12-timesheets.png](phone-regression-20261212/12-timesheets.png)
- [13-quantities.png](phone-regression-20261212/13-quantities.png)
- [14-leave.png](phone-regression-20261212/14-leave.png)
- [14b-holiday.png](phone-regression-20261212/14b-holiday.png)
- [14c-rights.png](phone-regression-20261212/14c-rights.png)
- [14d-balance.png](phone-regression-20261212/14d-balance.png)
- [14e-team.png](phone-regression-20261212/14e-team.png)
- [14f-all.png](phone-regression-20261212/14f-all.png)
- [15-leave-form.png](phone-regression-20261212/15-leave-form.png)
- [15a-overlap.png](phone-regression-20261212/15a-overlap.png)
- [16-payroll-list.png](phone-regression-20261212/16-payroll-list.png)
- [16a-guide.png](phone-regression-20261212/16a-guide.png)
- [17-payroll-adjustments.png](phone-regression-20261212/17-payroll-adjustments.png)
- [18-profile.png](phone-regression-20261212/18-profile.png)
- [19-contact-phone-validation.png](phone-regression-20261212/19-contact-phone-validation.png)
- [19a-changed.png](phone-regression-20261212/19a-changed.png)
- [20-profile-subpages.png](phone-regression-20261212/20-profile-subpages.png)
- [21-final-home.png](phone-regression-20261212/21-final-home.png)
