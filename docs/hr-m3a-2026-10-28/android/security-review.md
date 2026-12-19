# M3A Android 提交前安全复核

依据仓库 `.claude/skills/security-scan/SKILL.md` 与 `references/checklist.md`，逐文件检查当前 Android 变更和两份实际 host 控制脚本。没有新增依赖、WebView、工资管理写按钮或隐藏权限回退。逐文件 SHA 与结论见 [security-review-files.json](security-review-files.json)。根任务另负责最终全工作区及暂存扫描。

| 级别 | 位置                 | 结论                                                                                 |
| ---- | -------------------- | ------------------------------------------------------------------------------------ |
| 通过 | 本批生产/测试/QA文件 | 未发现可达 HIGH/MEDIUM。旧工资列表迟到写回风险由完整身份与generation控制器接管修复。 |

## 核查边界

- 金额只读服务器整数分；精确分数不经过浮点计算，不客户端补净额。批准时来源、假额和发布内容固定，当前付款状态及读取时点分开。曾发布void保留历史但不可新确认；withdraw隐藏明细，成功原回执与后续404分开。
- 本人发布门禁和金额私有字段校验；finance/admin保留已授权management读取。HR/工头不因为“管理端”称谓获得财务权限。无接口失败后回退旧API或HTML工资条。
- 每次读开始即清金额；401退出，403/404/网络失败不保留私密页；server/user/company/member/person/role/permissions/capabilities与generation阻止迟到响应。原单只能从当前授权来源集合精确打开并重验权限。
- 原已阅请求使用Keystore AES-GCM、全身份AAD、AtomicFile与跨实例进程内锁。只存最小pub/contentVersion/key和身份，不存金额/人脸/口令。首次明确原子拒绝可清；未知请求查无回执或重放拒绝仍保留，同身份才能恢复。不声称跨进程文件锁；当前Manifest没有多进程。
- 既有Manifest禁云备份/设备迁移，新增journal受排除规则覆盖。生产HTTPS与debug本地例外沿用；未增加全局明文服务或凭据。
- 新名称修复只按系统category/严格source key翻译；自由文本保持Literal Compose文本，不做HTML/命令执行。非系统说明不能因碰名被改写。
- 代理只监听loopback，限制传输/解压大小，只记录hash；host撤权精确限定本批合成公司+会员+员工绑定，使用读取的版本与预写原信封。finally只有原active且尝试撤权后才恢复，结束只停自己进程并恢复adb映射。

## 证据与限制

真正的Keystore/业务UI断言、网络截断及撤权证据见本目录README与ui-cases；模拟器不等于实体设备安全认证。私有fixture/账号参数未归档；公开文本另做实际私有凭证值比对及UTF-8解码检查。旧候选与新包执行分层保存，没有用新hash覆盖早期执行证明。工资日期/精确量默认展开信息较密，M6视觉密度与折叠交互仍待优化，不属于已完成的竞品体验验收。
