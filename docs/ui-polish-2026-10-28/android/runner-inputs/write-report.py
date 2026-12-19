from pathlib import Path
import json,collections,hashlib
r=Path(__file__).resolve().parents[3];o=r/'docs/ui-polish-2026-10-28/android';rows=json.loads((o/'native-results.json').read_text());s=json.loads((o/'summary.json').read_text());final='0b201f2522564b51a6f9dec4978aac53e8672c0d033a3db6801372df53360746';main3='988a56f3cb5af4d60de7ee4995b8854428d849f9596c0e253472582acdc13504'
f=[x for x in rows if x['apkSha256']==final];p=sum(x['passed'] for x in f);failed=sum(not x['passed'] and not x['skipped'] for x in f);skipped=sum(x['skipped'] for x in f)
readme=f'''# Android 0.14.1 视觉统一与实际联调验收

最终应用：**0.14.1 / versionCode 16 / main04**。这轮统一登录、今日工作台、全局主题与16处业务空列表，完成已列出的自动化和真实本机服务回归。下述矩阵标明最终包重跑、main03复用及尚未覆盖的真机范围，不能据此宣称所有HR需求和实体设备已全部验收。

- 最终 debug APK SHA-256：`{final}`。
- 本机路径：`work/ui-polish/android/main04/app-debug.apk`，开发签名包 `com.workpasshub.android.debug`。
- release 未签名 APK SHA-256：`ec3f7089dd3f1fa2cddc9ea87c76e1fe6ada7ace0b1d36621f73f66f1e75e6d4`。
- **最低 Android 8.0 / API26；target/compile API36**。Android16是一个测试系统，不是最低要求。ABI打包包含arm64-v8a、armeabi-v7a、x86、x86_64；运行测试只有x86_64模拟器，不能视作ARM真机验证。
- 本轮服务均为真实 C3 `127.0.0.1:3228`，不可变生产 manifest `4bb42519252fbe5982ada6ddabb8bd148cf68ca283d4fc3ad36367adf1e6ab45`。App使用稳定根地址 `127.0.0.1:3108`，ADB反向转发到3228；丢响应测试通过3230代理转发原请求。
- 0.14.0和旧M3B2档案保留，见[旧版本验收](../../hr-m3b2-2026-10-28/android/README.md)。

## 视觉结果

两张无文字透明PNG按原字节使用 `ContentScale.Fit`，没有裁切美术。登录保留可滚动表单和输入法避让，首页卡片统一圆角、边框、图标底色和间距；明暗主题使用相同组件。真实空列表以插画加说明表达，权限不足、错误、未知请求状态仍显示原业务信息，不伪装成空数据。材质图仅作为装饰，无多余朗读标签；业务图标沿用一致的Material图标和语义。

空状态覆盖：人员、工时、通知、请假申请/余额/月历、公假、计量、权益账户/撤销、排班计划/历史、工资/更正、工时例外/批次、考勤事件/离线队列/更正。实际条件未改变。main03实际320dp/1.3倍字体截图发现英文底部导航断词，因此main04增加短标签Time/Team/Leave/Pay/Me和单行约束，并限制欢迎长姓名的行数；完整姓名仍可在资料页读取。

代表最终包实际截图（原图，非设计稿）：

| 状态 | 中文 | 英文 |
|---|---|---|
| 登录/暗色 | [中文登录](native-evidence/evidence-20261028-164512-287/qa-visual-employee-20261028-164512-287-36-login.png) | [英文登录](native-evidence/evidence-20261028-164413-882/qa-visual-employee-20261028-164413-882-36-login.png) |
| 今日/暗色 | [中文今日](native-evidence/evidence-20261028-164512-287/qa-visual-employee-20261028-164512-287-36-today.png) | [英文今日](native-evidence/evidence-20261028-164413-882/qa-visual-employee-20261028-164413-882-36-today.png) |
| 空列表/浅色 | [中文空状态](native-evidence/evidence-20261028-164441-279/qa-visual-employee-20261028-164441-279-36-empty-timesheets.png) | [英文空状态](native-evidence/evidence-20261028-164346-213/qa-visual-employee-20261028-164346-213-36-empty-timesheets.png) |

## 实际执行及复用边界

main04构建运行输入113项、JVM输入27项；Debug与Release分别340个测试通过（共680次执行），没有失败/错误。Lint分别0错误、38/39警告，主要为现存依赖版本、资源、KTX、Compose配置读取建议，没有NewApi兼容错误；不把有警告写成零警告。[构建结果](builds/main04/result.json)、[运行源清单](builds/main04/compiled-inputs.json)、[完整构建日志](builds/main04-build.txt)。

本轮累计{s['nativeAttempts']}次原生调用：{s['passedAttempts']}通过、{s['failedAttempts']}失败、{s['skippedAttempts']}跳过，成功方法执行{s['passedTestExecutions']}次（包含同方法跨语言/系统重复）。其中最终main04：{len(f)}次调用，{p}通过、{failed}失败、{skipped}跳过。失败和跳过不计成功；**{s['screenshots']}张原始截图不是功能数**；其中{s['publishedScreenshots']}张代表图纳入本Git目录，其余保留work原始路径并列入[全图哈希索引](all-screenshots-index.json)，不会把未纳入Git的图片说成随仓库可查看。[逐次精确APK/测试APK/设备/时间/日志](native-results.json)、[原始未改记录](native-results-raw.ndjson)、[机器汇总](summary.json)。

| 验证项 | 实际范围与归属 |
|---|---|
| 六角色入口、真实读取、退出 | main03：API36中文6角色＋英文6角色，API29英文6角色，API26英文6角色，共24次矩阵；角色为admin/hr/foreman/employee/finance/caseworker。main04补跑API29员工/财务，以及API26工资员工/财务敏感读取。每个角色依实际服务权限呈现，不把缺少权限当失败或强行放开。 |
| UI模块覆盖 | 今日、工时、员工、请假申请/余额/月历、公假、计量、权益、考勤打卡/原始事件/考勤日/更正/本机队列、排班、批量工时、工时例外、工资/更正、通知、资料及退出；逐角色事实见[模块矩阵](module-matrix.md)。此矩阵是实际读取/导航，不代表每项管理写入重做。 |
| 窄屏/大字/明暗/双语 | main04在API36 320dp宽、字体1.3，中文/英文×浅色/暗色四组，登录→今日→真实空工时→资料→退出。保留main03发现断词的旧图，修后仅以main04截图作为视觉交付。 |
| 工时写入链 | main03/API29：主管新建草稿→提交→HR退回→主管编辑重提→HR批准→员工只读；main04只改导航短文本和欢迎行数，复用此业务证据，不冒充main04重新执行。 |
| 请假两级审批 | main04/API26英文与API36中文：三种单位政策预览、单位变化使旧预览失效、半日提交/撤回、小时申请、财务首审、HR终审、保留/已用余额、审批历史和不暴露申请理由的团队月历。真实API创建隔离公司的流程；手机不提供流程设计器。 |
| 排班与来源 | main03/API29：实际已发布排班、个人计划预测、指定来源及保存历史读取；main04继承同业务。 |
| 工资更正敏感读取 | main03和main04/API26：正向/追回/零影响、冻结事实与当前余额分开、不可披露状态金额全null、员工无管理原因/计算指纹/现金退回入口、财务仅只读。 |
| 未知已阅结果恢复 | main03/API26，main04/API36：服务成功提交后代理真实截断200响应，保留加密原信封；强停重启后回执恢复，原key/body/publication/contentVersion哈希一致。代理不伪造业务响应，记录见supporting/drop-*.ndjson及对应回执证明JSON。 |
| 离线考勤 | main03/API26：准备→真实断网→重启→恢复；4条事件固定编号/时间/载荷、被拒定位、offline_manual来源且faceVerified=false，服务回执读回、公司隔离、退出清理。首轮系统未断网明确失败，实际断网后重跑通过。 |
| Keystore与恢复 | main03/API26实际五类journal测试，覆盖工资/更正/权益/批量/工时例外。0.14.0→main02 0.14.1在API26/29通过`adb install -r`保留appdata并验证进程重启会话恢复、主动退出后不恢复；这是main02升级证据，main04后续仅视觉差异。 |
| 相机权限/预览 | main04：API26英文和API36中文实际拒绝权限；API26实际前摄STREAMING、拍照JPEG≤500KB、同意前提交禁用、重拍、返回清理会话/照片/缓存。AVD原front=none时正确报错，保留失败；仅本任务API26模拟器重启加emulated前摄后通过。没有提交虚拟相机图去冒充本人识别。 |

## 数据、脚本和历史失败

专用公司通过真实HTTP创建（[脱敏夹具身份](supporting/fixture-public.json)），六个现有QA账号只在新公司配置成员；请假、工资、离线事件是明确合成数据。没有生产银行付款或真实员工工资变更。M3B2只读用例另复用此前隔离公司，不跨公司混用凭据。

保留的测试问题包括：LazyColumn未组成的节点定位、Snackbar遮住按钮、财务403被旧测试误判、旧请假脚本等待列表而实际进入权益收据、两个语言共享额度并行导致断言干扰、AVD没有前摄、第一轮API26 shell没有真正断网。分别修正测试定位/串行执行/AVD参数/真实断网后复验。测试造成的四条未完成合成请假通过本人当前版本API撤回，[旧脚本清理](supporting/obsolete-leave-test-cleanup.json)与[后续清理](supporting/native10-leave-cleanup.json)保留；首轮清理多余字段被400拒绝，没有假称成功。工时旧失败留下的合成草稿保留为QA历史。

仪器候选native03和native06分别出现缺少扩展函数import、在非Composable中使用展示函数的编译失败，后续修正并构建通过；其日志保留，未包含在93次设备调用计数中。

另有一次手误方法名导致`OK (0 tests)`，记失败；一次phase参数`read`而非`reads`导致JUnit assumption -4跳过，旧v2脚本误将其`OK (1 test)`记成功。归档统计从原始日志纠正该项为跳过，不改原始记录；v3同时拒绝-3和-4，正确`reads`已实际重跑通过。

v1/v2中少数行的runnerSha256是执行结束采样值，运行中的脚本文件曾临时切换；原始值保留。规范记录的executedRunnerSha256依据是否含transportPort等版本固定布局确认执行体，不用事后字节冒充原执行体。所有调用的APK/测试APK哈希在执行前从设备读取，服务manifest固定。native10/11/12测试输入各有清单；native12仅清理末尾空行，主应用APK不变。

## 兼容与未验收项

[ADB设备清单](supporting/device-inventory.json)只有API26/29/36三台x86_64模拟器，无实体手机。JavaTime基于API26平台；AGP/D8处理Java17字节码，本项目没有额外core-library desugaring依赖；当前业务日期路径已在API26实际执行。客户端使用CameraX1.5.1并把识别交给服务器，没有把MLKit检测当身份识别，也没有新增MLKit依赖。

尚未验收：ARM实体机/不同厂商相机与Keystore、真实GPS精度/围栏、弱网长时间后台与厂商省电策略、TalkBack完整走查、真人本人识别及照片/视频攻击指标、正式签名与商店发布、真实银行批量支付。服务端识别联调由根任务单独记录，不能替代手机真人相机链路。API26/29本轮语言为英文，中文系统实测为API36。正式上线仍需这些外部条件。

原始PNG/JSON与脱敏日志经同一隐私扫描后另提供完整证据ZIP（本机outputs目录），避免约100MB图像全部进入Git。公开目录仅含代表合成数据证据和源码清单，不含密码、Cookie、原请求密钥、数据库、Keystore密文或APK。[隐私扫描](privacy-scan.json)与[文件哈希清单](evidence-manifest.json)用于复核归档；旧候选和失败记录不会被最后包重标归属。
'''
(o/'README.md').write_text(readme,encoding='utf8')
line=['# 六角色实际模块读取矩阵','', 'main03的API36中文六角色矩阵；同轮还执行API36英文及API26/29英文。这里的“无入口/403”是实际权限结果，不代表业务被新增。','']
selected={}
for x in rows:
 if x['passed'] and x['apkSha256']==main3 and x['sdk']==36 and x['locale']=='zh-CN' and x['class'].endswith('#liveRoleModuleNavigationAndVisualStates'):
  files=list((o/'native-evidence'/x['evidence']).glob('qa-visual-*.json'))
  if files:selected[x['role']]=(x,json.loads(files[0].read_text()))
roles=['admin','hr','foreman','employee','finance','caseworker'];modules=list(dict.fromkeys(m['module'] for _,d in selected.values() for m in d['modules']))
line+=['| 模块 | '+' | '.join(roles)+' |','|---|'+'---|'*len(roles)]
for module in modules:
 vals=[]
 for role in roles:
  v=next((m for m in selected[role][1]['modules'] if m['module']==module),None);vals.append(v['result'] if v else '未进入')
 line.append('| '+module+' | '+' | '.join(vals)+' |')
line+=['','逐角色原始模块记录：']
for role,(x,d) in selected.items():
 file=next((o/'native-evidence'/x['evidence']).glob('qa-visual-*.json'));line.append(f'- [{role}]({file.relative_to(o).as_posix()})')
(o/'module-matrix.md').write_text('\n'.join(line)+'\n',encoding='utf8')
print('report generated',len(rows))
