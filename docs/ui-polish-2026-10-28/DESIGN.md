# Web 与 Android 统一视觉

本轮覆盖现有产品的颜色、字体层级、形状、图标语义和公共状态组件。功能对照以原始 Word 与截图为准，不能用装饰图片代替缺失业务。

| 元素 | 浅色 | 深色 |
|---|---|---|
| 主色 | `#08756B` | `#75D8C7` |
| 主色容器 | `#D3F4EC` | `#005048` |
| 页面底色 | `#F5F8F7` | `#101C24` |
| 卡片 | 白色 | `#182630` |
| 正文 | `#192A38` | `#E5EDF2` |
| 次要文字 | `#4C6268` | `#B9CCC9` |
| 分隔线 | `#D9E5E1` | `#3B504F` |

网页由 `src/styles/globals.css` 提供全站共享 token，包括登录、独立 HR 模块及弹窗；`hr.css` 不再强制覆盖为浅色。中文采用系统无衬线字体回退。Android 由 `WorkPassTheme.kt` 统一 Material3 色彩和圆角。状态同时保留文字，不能只用红绿区分。

图标沿用 Web 的 Lucide 和 Android 的 Material 线性图标，不混用表情、商业截图或图片按钮。人员、日历、考勤、工资、文档、通知、配置等入口按业务语义使用图标，图标旁保留可读标签；资源与详情的操作仍以现有权限为准。

窄屏实测发现主管入口连续挤在一起，本轮抽为 `foreman-navigation.tsx`，9个原入口统一成可换行按钮，保留原公司参数与路由；主侧栏工资、计量、人脸分别采用钱包、金额和人脸图标。这个修复在后续 Web 候选单独构建复验，首次136个布局点不倒填为后续版本执行。

两幅原创透明 PNG 的原始提示词见 [asset-prompts.json](asset-prompts.json)。青绿日历/时钟工作场景用于欢迎和工作台；中性文件托盘用于真实空列表，不暗示操作成功。来源生成结果按原字节分别复制至：

- Web：`public/illustrations/hr/workday-hero.png`、`workspace-empty.png`，通过 `WorkspaceIllustration` / `WorkspaceEmpty` 引用。
- Android：`mobile/android/app/src/main/res/drawable-nodpi/workday_hero.png`、`workspace_empty.png`，通过 `WorkPassVisuals.kt` 引用。

Web 共享 Empty 覆盖主工作台和复用 leave/common 的请假、权益、排班、工资等模块。图片有固定尺寸、延迟解码、按需加载、空 alt；不读取外部图床。所有错误、未知请求、无权限与未知金额仍保留原文和恢复操作。Android 的紧凑导航与放大字体另按最终 APK 实图验收。

实际采用范围、截图与未完成项分别见 [Web 盘点](web-ui-inventory.md)、[功能对照](../full-acceptance-2026-10-28/web-requirements-review.md)与后续候选实测报告。此次公共主题统一不表示全部独立模块已共用同一个侧栏页面壳，也不表示每一个错误/弹窗组合都已经验收。
