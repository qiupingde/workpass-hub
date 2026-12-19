# 员工本人工资单开关联调（隔离环境）

本目录的脚本只用于合成数据：创建独立 SQLite 数据库、启动本机服务、让 Android 测试账号登录，并通过管理员 HTTP 接口关闭及恢复工资单访问。测试不会操作生产数据库、真实账号或银行服务。不要将 `work/business-journey-20261029/payslip-switch-live/` 下的数据库、凭据文件或 cookie 提交到版本库。

在仓库根目录执行，先确认测试目录不存在；`setup.ts` 遇到已有数据库会拒绝覆盖：

```powershell
node --import tsx mobile/android/qa/payslip-switch-live/setup.ts
node --import tsx mobile/android/qa/payslip-switch-live/prepare.ts
node mobile/android/qa/payslip-switch-live/server.mjs
```

服务固定监听本机 3487，模拟器通过 `adb reverse tcp:3108 tcp:3487` 访问。保持服务窗口运行。使用独立、无真实账号的 Android 模拟器，指定 `ANDROID_SERIAL`，编译并安装 debug 包及测试包；确保 debug 平台地址为 `http://127.0.0.1:3108/`。这些步骤会修改所选模拟器中的测试应用，请勿选择个人设备或含真实账号的模拟器。

```powershell
adb -s $env:ANDROID_SERIAL reverse tcp:3108 tcp:3487
python mobile/android/qa/payslip-switch-live/http-check.py
node --import tsx mobile/android/qa/payslip-switch-live/prepare.ts
python mobile/android/qa/payslip-switch-live/run.py
```

`prepare.ts` 生成短期合成管理员会话并捕获当前成员版本；执行 HTTP 检查后必须再次运行它。`run.py` 要求 `ANDROID_SERIAL` 为 `emulator-*`，从忽略提交的本地文件读取合成凭据并清理输出；测试代码只有收到显式 `payslipLive=true` 才执行。若测试在关闭与恢复之间中断，先检查隔离数据库中的成员状态与版本，再决定如何恢复或创建新的隔离测试目录；不要对生产数据照搬操作。

该测试的管理员操作通过真实 HTTP 接口进行，员工通过安卓界面登录、重新加载公司和打开考勤；它不验证浏览器表单、真实设备、人脸相机、生产部署或真实工资数据。
