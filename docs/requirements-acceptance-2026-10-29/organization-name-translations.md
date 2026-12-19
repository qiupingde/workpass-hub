# 部门、岗位与组名多语言

公司管理员或有权 HR 可以为组织名称维护简体中文、英文、孟加拉语、马来语、泰语、印地语、缅甸语及泰米尔语；未填写的语言显示原名。公司配置列表、人员归属选择和请假流程条件与资格选择按当前语言展示。组织身份仍使用公司内的稳定 ID，翻译不会改变权限或审批路线的匹配条件。旧客户端更新名称时若没有发送翻译字段，会保留既有翻译；明确提交空翻译对象才会清除。新版配置界面仅在服务端声明能力时展示翻译编辑，连接旧服务时沿用原名编辑。

隔离 SQLite 和本地 D1 的组织及迁移测试各 [16 项](evidence/organization-i18n-sqlite.log.txt)、[16 项](evidence/organization-i18n-d1.log.txt)通过，覆盖原名回退、旧客户端保存、显式清空、无效语言、长度限制、版本冲突、权限及跨公司隔离。迁移测试保留旧名称和版本，旧写入仍可省略新增列。迁移链在本地 SQLite 和 workerd D1 通过；系统 sqlite3 CLI 未安装，该项[跳过](evidence/organization-i18n-chain.log.txt)。SQLite 请假/租户组合 [85 项](evidence/organization-i18n-integrated-sqlite.log.txt)、本地 D1 [68 项](evidence/organization-i18n-integrated-d1.log.txt)通过，覆盖范围不同；另有[网页服务端渲染及多语言资源测试](evidence/organization-i18n-ui.log.txt)。

本地生产构建服务使用隔离合成 SQLite 完成[真实 HTTP 联调](evidence/organization-i18n-http.json)：管理员创建和读取翻译、旧客户端编辑保留翻译、请假配置读取翻译；员工配置请求及跨公司修改分别被拒绝。测试未实测浏览器表单点击、Android 组织名称显示、全部八种语言的视觉和母语准确性、真实企业数据或生产数据库。

新增正式迁移 `migrations/d1/0054_organization_name_translations.sql`，只添加可空字段，不自动改写原有名称；生产未执行。部署新版服务前须先核对并执行已审阅的迁移，否则读取组织配置会因缺列失败。历史 0054 排班存储候选现位于 `migrations/candidates/0075_roster_storage_review.sql`，仅供隔离审阅，**不能以 0054 正式发布**；正式发布仍须核对当时的迁移链、重新分配编号并审查验证；此变更不启用排班计假。[候选隔离测试](evidence/organization-i18n-roster-candidate.log.txt)仍通过，不构成上线批准。

## 安卓本人组织资料

新版服务为已绑定员工提供只读本人组织资料，返回当前公司内的部门、岗位及员工组名称与翻译，不提供人员目录；未分配和已停用会明确提示。安卓仅在服务声明能力时显示入口，旧服务不会显示；切换公司或注销时清除已载入数据。API 26 模拟器通过合成账号连接隔离服务，验证个人资料入口、英文与中文切换、跨公司拒绝、空值和停用显示；其他六种语言的视觉和母语翻译质量、真实设备和真实企业仍未验收。详情见[测试记录](evidence/own-organization-android-20261103.log.txt)。
