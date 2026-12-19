import json
from pathlib import Path
out=Path('docs/requirements-acceptance-2026-10-29/access-face-review.json')
log='docs/requirements-acceptance-2026-10-29/evidence/access-face-tests-20261029.tap'
def item(status,note,*paths):return {'status':status,'note':note,'evidence':[log,*paths]}
p='部分验证';g='存在缺口';u='待验证'
rows={
'ACC-001':item(p,'本轮服务测试覆盖 HR 为指定公司 person 发工号，越权角色和外公司 person 被拒绝；不依赖邮箱。各网页操作与真实发放仍须验。','tests/hr-employee-login.test.ts:131','tests/hr-employee-login.test.ts:524'),
'ACC-002':item(g,'当前独立员工工号为逐人发放；未找到批量邀请、跨页选择及失败处理的完整入口。','tests/hr-employee-login.test.ts:131'),
'ACC-003':item(g,'当前路径是公司+工号+初始密码，没有证据证明链接/二维码一次性消费、失效及撤销机制。','tests/hr-employee-login.test.ts:189'),
'ACC-004':item(p,'本轮隔离测试证明不需邮箱，使用公司、工号和单独初始密码，首登须改密；手机号核验激活及真实现场交付未验。','tests/hr-employee-login.test.ts:131','tests/hr-employee-login.test.ts:189'),
'ACC-005':item(p,'HR 发放随机初始密码且首次登录强制改密，密码不出现在审计；有效期、现场核验及交付流程尚无证据。','tests/hr-employee-login.test.ts:131','tests/hr-employee-login.test.ts:189'),
'ACC-006':item(p,'移动服务测试覆盖员工无权读取同事和财务管理数据及只能看本人已批准工资；报销缺失，其他模块所有 API/角色未逐一证明。','tests/hr-mobile.test.ts:165','tests/hr-mobile.test.ts:311'),
'ACC-007':item(g,'已有角色/权限及登录状态；按员工独立模块启停并与登录停用分离的配置尚无证据。','tests/hr-mobile.test.ts:165','src/config/hr/types.ts'),
'ACC-008':item(p,'本轮测试覆盖 HR 重置员工初始密码、撤销会话、旧密码失效及禁止重置自己；更换设备/手机号身份核验及重置原因流程待验。','tests/hr-employee-login.test.ts:371'),
'ACC-009':item(p,'测试覆盖人员停用后不能新登记或打卡且允许结束已有班次；雇佣结束、会话撤销和历史工资保留的完整离职编排尚未验收。','tests/hr-face.test.ts:376','tests/hr-employee-login.test.ts:371'),
'ACC-010':item(p,'人员绑定和按授权查看范围有服务测试；共享设备换人/登出后残留数据及无手机人工路径的完整用户验收仍待做。','tests/hr-mobile.test.ts:130','tests/hr-mobile.test.ts:232'),
'ACC-011':item(p,'工头与员工关联后可以读取自己的工时而不自动监督自己；双工作区切换与全部敏感数据界面需再验。','tests/hr-mobile.test.ts:426'),
'ACC-012':item(p,'Android 存在八种语言资源及系统/深浅外观；完整翻译、所有角色页面、低版本设备和触控区本轮未逐项验收。','mobile/android/README.md','mobile/android/app/src/main/res/values-zh/strings.xml'),
'BIO-001':item(p,'本轮本机响应 stub 测试覆盖员工身份与公司绑定、独立HR审批，登记资料和照片加密；真实人员与证件现场核验未验。','tests/hr-face.test.ts:499','tests/hr-face.test.ts:535','tests/hr-face.test.ts:571'),
'BIO-002':item(p,'stub 测试覆盖告知同意、撤回和模板删除；完整保留期、法律依据及非人脸替代路径的运营验收未完成。','tests/hr-face.test.ts:499','tests/hr-face.test.ts:1320'),
'BIO-003':item(p,'业务接口使用已登记员工1:1模板；本轮只用响应 stub 测试匹配、活体状态与打卡守卫，不能证明真人正确率。','tests/hr-face.test.ts:616','src/modules/hr/face/provider.ts'),
'BIO-004':item(u,'本轮没有真人、PPE、低光、多肤色及多设备误拒/误识评估；固定样例测试不能代替试点阈值。','services/face-verifier/README.md'),
'BIO-005':item(g,'测试覆盖会话过期、公司/员工绑定和相同字节跨会话重放拒绝；尚无可信多帧随机动作挑战或防图像注入的证明。','tests/hr-face.test.ts:711','tests/hr-face.test.ts:1388','services/face-verifier/README.md'),
'BIO-006':item(u,'单帧被动活体有能力，失败和识别不可用的业务复核有 stub 测试；真实打印/视频/屏幕攻击与不误扣薪未按完整链验收。','tests/hr-face.test.ts:1418','tests/hr-face.test.ts:1488','services/face-verifier/README.md'),
'BIO-007':item(u,'安卓相机及权限界面存在；本轮未在真实设备逐步测试拒绝权限、断网恢复及人工申请。','mobile/android/README.md'),
'BIO-008':item(p,'打卡采用围栏及位置证据，stub 测试覆盖省略定位不能绕过；真实工地、定位漂移及可信设备未验。','tests/hr-face.test.ts:292','src/blocks/hr/attendance-workspace/event-evidence.tsx:96'),
'BIO-009':item(u,'当前采用服务端 1:1 人脸识别；未以设备 Face ID/Touch ID作为员工身份比对的验收依据，也未验设备生物识别登录。','src/modules/hr/face/provider.ts','services/face-verifier/README.md'),
'BIO-010':item(p,'stub 测试覆盖重录新版本、旧参考清除、独立审批与撤销；真实员工现场更换和历史界面尚未验。','tests/hr-face.test.ts:1248','tests/hr-face.test.ts:1362'),
'BIO-011':item(p,'stub 测试证明模板/复核照片加密、撤回或停用清除参考；跨系统定期保留/删除任务与全系统删除证明未验。','tests/hr-face.test.ts:499','tests/hr-face.test.ts:1529'),
'BIO-012':item(p,'本轮 stub 测试识别服务故障保留待复核尝试；全部断网、队列恢复、人工登记和外部服务能力/额度场景未逐项验收。','tests/hr-face.test.ts:1488')}
assert len(rows)==24
for c in rows.values():
 for e in c['evidence']:
  path=e.rsplit(':',1)[0] if ':' in e and e.rsplit(':',1)[1].isdigit() else e
  assert Path(path).is_file(),e
out.write_text(json.dumps(rows,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print('Recorded 24 access/face checkpoints; biometric responses are stubs.')
