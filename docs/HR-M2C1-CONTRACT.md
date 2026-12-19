# M2-C1 批量手工工时契约

实施基线 `30947b1c4cb10d9e226e489278b5c65b8ea64c06`。类型源 `src/config/hr/time-batches.ts`。本文件是两端共同契约，不是验收报告；M2-B历史证据不追写。

## 范围与权限

一个批次固定一个公司、工地、自然日，每人一项。先存输入草稿，再按服务端固定单元创建工时draft，再提交submitted；不自动批准/计薪，不生成原始打卡。批量人工工时不依赖排班resolver。团队/工地排班、日例外/锁、约束求解、津贴和累计上限继续完整M2-C后续批。

调用者须当次有 `time.write`。仅创建者或HR/admin能访问批次；每项沿当前有效日期/工地派工，工头须本人负责。撤权项只返回itemId/ordinal/unitId/version、available=false/status=unavailable及操作标志，不返回人名、人员ID、输入、目标。创建者可排除该项，不能改写或提交。财务time.read不授权草稿，员工沿原本人工时接口看已生成记录。

批准假勤沿M1最终互斥：重叠预览warning，不阻止保留draft/submitted；最终time.approve和leave.final approve仍共用原子冲突判定。批准工资月份作保守历史冻结：time.save/submit/approve/reject/void、批次save/submit、attendance.drafts.create均阻断同人同月变更。不是精确工资来源采用/关账引擎。旧face原始采集仍保留，其兼容自动draft不能因此提交或批准。

## 端点

统一 `/api/hr/time-batches`，Cookie/CSRF/限流沿HR，所有响应private no-store与 `{code,message,data}`。每次均带companyId。GET精确ID不扩大权限。

GET：

- `view=configuration` → TimeBatchConfiguration。maxPeople=1000、unitSize=10（真实D1成本验收不满足时必须先同步修订）、pageSize上限50、previewPageSize=50、maxItemUpdates=50。
- `view=sites&date=YYYY-MM-DD&page=&pageSize=&search=&id?` → Page<TimeBatchSite>；有该日授权派工的工地，不默截前20条。
- `view=people&siteId=&date=&page=&pageSize=&search=` → Page<TimeBatchPerson>；日期工地精确授权的可选人员，不自动排除允许历史补记的已停用档案；personnelStatus明示。
- `view=batches&page=&pageSize=&status?` → Page<TimeBatchSummary>，仅当前可读批次；筛选值为active/cancelled，省略则全部。每行返回的draft/ready/partial/completed是派生进度，不作为此筛选参数。
- `view=batch&id=` → TimeBatchDetail，含所有有界units（最多100个），不含全部人员明细。
- `view=items&id=&page=&pageSize=&unitId?` → Page<TimeBatchItem>。不可用行仅最小标志，客户端不拿缺字段默认成0小时。
- `view=receipt&requestKey=` → TimeBatchReceipt；只查本actor当前授权批次回执，未找到found=false；权限变化时拒绝而非返回旧敏感内容。

POST `{companyId,action,data}`，严格字段：

- `batch.create`：TimeBatchCreateInput → `{id,version}`。explicit或all_matching服务端展开固定名单；排除ID须属于该候选集合；最多1000超出明确拒绝。固定planned UUID和ordinal；之后新加入派工不会混入名单。template=null可持久保存输入草稿。
- `batch.update`：TimeBatchUpdateInput → `{id,version}`。全模板仅影响未保存项；逐项override为完整替换的部分字段对象（{}清除覆盖），不合并旧override。excluded是显式开关。已生成目标不可在批次编辑，走原详情再refresh；更新使未执行项预览失效。
- `batch.preview`：TimeBatchPreviewInput → `{id,version}`。每次最多50项，从服务器保存游标继续；restart=true重新开始全批校验。每轮POST后GET batch读取最新version/progress；未complete时以新key和最新version继续POST，GET本身只读不推进。关闭重开从服务端游标续，用户可随时停止继续循环；不自行算游标。结束前不能save/submit。已失效/无权项目返回稳定issue，不泄露关联私密信息。
- `unit.save` / `unit.submit` / `unit.refresh`：TimeBatchUnitInput → TimeBatchUnitResult。使用GET batch的unit revision/hash和batch version；客户端不构造unit成员。blocked表示整个单元没有目标写入，HTTP200不当成功。fresh blocked结果和后续GET均给下一version；重试前刷新。
- `batch.cancel`：`{id,version,reason,idempotencyKey}` → `{id,version}`。取消未执行部分，已写工时/历史不删除。

所有写命令幂等键8–120字符，同key/action/actor/规范payload返回同一结果；异payload冲突。原请求丢响应后先查receipt或原payload重试，不能换key另建一份。手机可以加密保存隔离于server/user/company的原请求，但不离线执行本批，不靠本机列表当服务器草稿。

## 输入与状态

TimeBatchTemplate必须完整明确：startTime/endTime均null或合法HH:mm（结束允许24:00）、breakMinutes/normalMinutes/otMinutes整数0..1440、remark最多4000。正常+OT<=1440；有区间时必须等于跨度减休息；无区间break必须0。跨午夜模板不自动拆，分别按两日期登记。空模板不是零值工时；全字段覆盖后才可成为有效最终值。

Item.override优先于template；template后改不覆盖逐人字段。excluded保留槽位，不把后面的人员移进旧unit。所有单元最多10项；每个单元全成全败，整批明确可partial。预览要走完整份固定名单，再选择有效单元执行，不能拿第一页当全批通过。关闭后可从GET恢复，不承诺浏览器关闭后自动继续后续未发送unit。

单元首次成功生成工时后，该单元剩余excluded槽位也锁定，不能取消排除或修改覆盖，逐项canEdit/canExclude=false，服务端原子守卫同样拒绝；新增人员需另批。未生成工时的其他单元仍可编辑。这样不会产生部分人员已生成、另一些刚加入而无法整单元保存/提交的混合状态。

保存成功后的target保持原ID，单条外部编辑会使记录version不同；submit不能覆盖旧值。unit.refresh以当前授权目标重建提交manifest，外部已submitted/approved明确展示其状态，不再次生成工时。它不把外部修改当原payload的成功回放。cancel与成功执行竞争由batch CAS决定，不撤销先完成单元。

所有issues由后端稳定code与按X-HR-Locale本地化message返回。权限能力仅依can\*，不由客户端role猜；unavailable行禁止展示旧本地缓存姓名/输入。

## 文件所有权与实现约束

mobile_backend：DTO、两表schema/SQLite导出/0006迁移、time-plan抽取、time-adoption guard、批次模块/API/errors、主链测试和后端证据。product_audit：Web/UI/messages及需求映射。android_app：mobile/\*\*。root：跨模块集成测试、真实HTTP、D1容量探针、构建与总交付。

准备器不调用atomic，不写receipt；单条入口仍用原write封装，批次一次atomic组合多个计划、每目标审计/时间线、item link、batch进度和唯一receipt。工资/支付通用write不为本批大改。完整集合写入用参数化有界JSON集合或分批暂存，事务资源预算须真实D1验证。迁移只增两表，不改历史时间/工资/人脸数据。
