import hashlib, json, os, re, subprocess, xml.etree.ElementTree as ET, zipfile
from collections import Counter
from datetime import date
from pathlib import Path
from w3_provenance import supplementary_source, match_supplementary_images

ROOT = Path.cwd()
OUT = ROOT / 'docs/requirements-acceptance-2026-10-29'
OUT.mkdir(parents=True, exist_ok=True)
def read(path): return json.loads((ROOT / path).read_text(encoding='utf-8'))
def sha(path): return hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
prior = read('docs/full-acceptance-2026-10-28/web-checkpoints-181.json')
sources = read('docs/full-acceptance-2026-10-28/web-requirements-source-check.json')
registry = read('docs/qa-2026-10-26/traceability.json')
head = subprocess.check_output(['git','rev-parse','HEAD'], text=True).strip()
W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
textmap = {}
docs = []
for doc in sources['documents']:
    with zipfile.ZipFile(ROOT / doc['path']) as z: root = ET.fromstring(z.read('word/document.xml'))
    body = root.find(W+'body'); para = table = 0
    for child in body:
        if child.tag == W+'p':
            para += 1
            textmap[f"{doc['id']}:P{para:03}"] = ''.join(child.itertext())
        elif child.tag == W+'tbl':
            table += 1
            for rowno,row in enumerate(child.findall(W+'tr'),1):
                cells=[]
                for cell in row.findall(W+'tc'):
                    cells.append('\n'.join(''.join(p.itertext()) for p in cell.findall('.//'+W+'p')))
                textmap[f"{doc['id']}:T{table:02}:R{rowno:03}"] = ' | '.join(cells)
    digest=sha(doc['path'])
    docs.append({'id':doc['id'],'path':doc['path'],'sha256':digest,'matchesPrior':digest==doc['sha256'],'paragraphs':para,'tables':table})
normalize=lambda s: re.sub(r'\s+','',s or '')
# W3 is a later compiled checklist, not either of the two original requirement
# documents. Verify its row references independently instead of implying its
# wording was copied from W1/W2.
w3path='materials/reports/WorkPassHub_需求检查点与银行工资导出调研_2026-10-26.docx'
with zipfile.ZipFile(ROOT / w3path) as z:
    w3xml=z.read('word/document.xml')
w3root=ET.fromstring(w3xml)
w3body=w3root.find(W+'body')
w3tables=w3body.findall(W+'tbl')
w3={'id':'W3','kind':'后续整理的检查表，并非原始需求文档','path':w3path,
    'sha256':sha(w3path),'documentXmlSha256':hashlib.sha256(w3xml).hexdigest(),
    'tables':len(w3tables),'drawings':len(w3root.findall('.//'+W+'drawing')),
    'trackedInsertions':len(w3root.findall('.//'+W+'ins')),
    'trackedDeletions':len(w3root.findall('.//'+W+'del'))}
try:
    head_blob=subprocess.check_output(['git','rev-parse','HEAD:'+w3path],text=True,stderr=subprocess.DEVNULL).strip()
    current_blob=subprocess.check_output(['git','hash-object','--',w3path],text=True).strip()
    w3.update({'headBlob':head_blob,'currentBlob':current_blob,'matchesHead':head_blob==current_blob})
except subprocess.CalledProcessError:
    w3.update({'headBlob':None,'currentBlob':None,'matchesHead':False})
originals=[]
oldreviews={v['id']:v for v in sources['originalReviews']}
for item in registry['originalRequirements']:
    excerpts=[]
    for e in item['sourceExcerpts']:
        actual=textmap.get(e['ref'])
        excerpts.append({'ref':e['ref'],'historicalText':e['text'],'currentText':actual,'matchIgnoringWhitespace':normalize(actual)==normalize(e['text']) if actual is not None else False})
    record={'id':item['id'],'sourceExcerpts':excerpts,'checkpointIds':item['checkpointIds'],'historicalReview':oldreviews.get(item['id']),'status':'待当前版本逐项复验'}
    if item['id']=='ORI-033':
        if item['checkpointIds']!=['EMP-016'] or len(excerpts)!=1 or excerpts[0]['ref']!='W2:T03:R003' or not excerpts[0]['matchIgnoringWhitespace'] or 'Department / Job Category' not in (excerpts[0]['currentText'] or ''):
            raise ValueError('Review ORI-033 mapping: historical mapping or source changed')
        record['historicalCheckpointIds']=item['checkpointIds']
        record['checkpointIds']=['EMP-018']
        record['mappingCorrection']='历史 EMP-016 讨论家庭资料，不覆盖部门或岗位；当前新增 EMP-018，历史记录保留。'
    originals.append(record)
hashes={c['path']:c['sha256'] for b in prior['bindings'].values() for c in b.get('currentCode',[])}
http='docs/business-journey-2026-10-29/evidence/http-journey-result.json'
browser='docs/business-journey-2026-10-29/evidence/browser-journey-result.json'
policy='docs/business-journey-2026-10-29/evidence/policy-default-observation-1793259775945.json'
leave_observations={
 'LEV-001':('存在缺口','隔离服务观察显示政策人群资格及等待期未实现；legacy annual 在无雇佣及入职首日均显示全年额度；病假材料未接入。不得将审批路线分流视作政策资格。',[policy,'src/config/hr/leave-management.ts','src/modules/hr/leave-management/requests.ts']),
 'LEV-002':('部分验证','本轮浏览器验证一次手工调整、审批占用转已使用、余额；不证明比例、结转、过期的全部组合或法定资格。',[browser,http]),
 'LEV-003':('部分验证','HR浏览器月历中批准日期可见，非工作日无记录且不展示事由；普通员工的其他人可见范围、类别组合筛选未由本轮浏览器复验。',[browser]),
 'LEV-004':('存在缺口','隔离 SQLite 和本地 D1 验证充足余额下重叠小时申请并发仅成功一笔，相邻不重叠可申请；此前 HTTP 验证整日排除公司非工作日。当前预览按假期政策固定工作周、日开始和日时长计算，未结合员工实际排班、跨夜班次或休息段；这些不能视为已支持。真实浏览器和其他时间组合尚待验收。',[http,'src/modules/hr/leave-management/preview.ts','tests/hr-leave-management.test.ts','work/business-journey-20261029/leave-overlap-sqlite.log','work/business-journey-20261029/leave-overlap-d1.log']),
 'LEV-005':('部分验证','实际HTTP验证申请预占、二级审批、撤回、驳回、重复请求；不以此证明并发超额或全部已批撤销场景。',[http]),
 'LEV-006':('存在缺口','请求契约和客户端缺少专用请假证明关联与补交状态；人员医疗文件不自动等于请假证明。',['src/modules/hr/leave-management/requests.ts','mobile/android/app/src/main/java/com/workpasshub/android/data/Leave.kt']),
 'LEV-007':('部分验证','既有来源工资逻辑与历史测试有证据；本轮晚补假在已支付状态被阻断，尚无跨期更正闭环。',['work/business-journey-20261029/finance/late-leave-1793258853725.json','src/modules/hr/payroll-settlement/approval-leave.ts']),
 'LEV-008':('部分验证','网页显示申请审批历史与当前余额；批准时工资快照有历史代码及测试证据，但本轮未以浏览器逐项核对工资单快照。',[browser,'src/modules/hr/payroll-settlement/approval-leave.ts'])}
current_review={}
for review_file in ('current-review.json','bank-review.json','payroll-review.json',
                    'access-face-review.json','attendance-review.json','experience-review.json'):
    entries=read('docs/requirements-acceptance-2026-10-29/'+review_file)
    duplicates=set(current_review).intersection(entries)
    if duplicates:
        raise ValueError(f'Duplicate acceptance reviews in {review_file}: {sorted(duplicates)}')
    current_review.update(entries)
for key,entry in current_review.items():
    leave_observations[key]=(entry['status'],entry['note'],entry['evidence'])
portable_evidence=read('docs/requirements-acceptance-2026-10-29/portable-evidence.json')
checks=[]
for c in prior['checkpoints']:
    paths=[]
    for p in c['currentCodePaths']:
        f=ROOT / p
        digest=sha(p) if f.is_file() else None
        old=hashes.get(p)
        paths.append({'path':p,'currentSha256':digest,'priorSnapshotSha256':old,'unchangedFromPrior':digest==old if digest and old else None})
    state,note,evidence=leave_observations.get(c['id'],('待逐项复验','历史结论需结合当前代码和本轮针对性证据重新验证。',[]))
    unavailable = [p for p in evidence if p.startswith('work/') and p not in portable_evidence]
    evidence = [portable_evidence[p]['path'] if p in portable_evidence else p for p in evidence if not p.startswith('work/') or p in portable_evidence]
    menu = ['/hr → 费用报销：类别配置、员工申请与主管审批（部分能力）；Android 报销待动态验收'] if c['id'].startswith('CLM-') else c['currentMenus']
    api, entity = c['currentServiceOrApi'], c['currentEntityOrProjection']
    if c['id'] == 'PAY-018':
        menu = ['财务：工资结算 → 工资比较 → 工资详情（范围受限）']
        api = ['/api/hr/payroll-windows（comparison，范围受限）']
        entity = ['冻结工资与受支持更正的受限比较；完整成本报表尚未实现']
    ids=c['originalRequirementIds']
    if c['id']=='EMP-016':
        if ids!=['ORI-033']: raise ValueError('Review EMP-016 historical mapping')
        ids=[]
    checks.append({'id':c['id'],'requirement':c['originalRequirement'],'sourceRef':c['originalSourceRef'],'originalRequirementIds':ids,'menu':menu,'api':api,'entity':entity,'historicalStatus':c['status'],'historicalImplemented':c['implementedSubconditions'],'historicalGap':c['specificGapOrAcceptance'],'evidenceFocus':c['evidenceFocus'],'historicalEvidence':c['evidence'],'sourceFiles':paths,'currentStatus':state,'currentNote':note,'currentEvidence':evidence,'unavailableEvidence':unavailable,'priorReviewDate':'2026-10-28'})
    checks[-1]['supplementarySource']=supplementary_source(c,w3tables)
    if checks[-1]['supplementarySource'] is not None and (w3['trackedInsertions'] or w3['trackedDeletions']):
        checks[-1]['supplementarySource']['textMatchesIgnoringWhitespace']=False
        checks[-1]['supplementarySource']['reviewReason']='补充检查表存在修订，须人工复核接受或拒绝状态。'
    if c['id']=='EMP-016':
        checks[-1]['historicalOriginalRequirementIds']=c['originalRequirementIds']
        state,note,evidence=leave_observations['EMP-018']
        paths=[{'path':p,'currentSha256':sha(p) if (ROOT/p).is_file() else None,'priorSnapshotSha256':None,'unchangedFromPrior':None} for p in ['src/modules/hr/organization/writes.ts','src/modules/hr/organization/reads.ts','src/blocks/hr/tenant-templates/organization-editor.tsx','src/routes/api/hr/tenant-templates.ts']]
        checks.append({'id':'EMP-018','requirement':'每家公司可手动配置部门与岗位，并将员工关联到本公司有效的部门和岗位。','sourceRef':'W2:T03:R003','originalRequirementIds':['ORI-033'],'menu':['公司配置 → 组织与人员归属'],'api':['/api/hr/tenant-templates'],'entity':['hr_organization_unit','hr_person_organization'],'historicalStatus':'未单独追踪','historicalImplemented':[],'historicalGap':'历史 ORI-033 错误关联到家庭资料检查点。','evidenceFocus':'部门、岗位、员工归属、租户及权限','historicalEvidence':[],'sourceFiles':paths,'currentStatus':state,'currentNote':note,'currentEvidence':evidence,'unavailableEvidence':[],'priorReviewDate':None})
original_ids=[o['id'] for o in originals]
check_ids=[c['id'] for c in checks]
if len(set(original_ids))!=len(original_ids) or len(set(check_ids))!=len(check_ids):
    raise ValueError('Duplicate acceptance IDs')
forward={(o['id'],check) for o in originals for check in o['checkpointIds']}
backward={(original,c['id']) for c in checks for original in c['originalRequirementIds']}
if forward!=backward or any(o not in original_ids or c not in check_ids for o,c in forward):
    raise ValueError('Acceptance mapping must refer to existing IDs and agree in both directions')
review=(ROOT/'docs/full-acceptance-2026-10-28/web-requirements-review.md').read_text(encoding='utf-8')
shotrows={}
for line in review.splitlines():
    m=re.match(r'^\| \[(S\d{2})\]\(([^)]+)\) \| (.*?) \| (.*?) \| (.*?) \|$',line)
    if m: shotrows[m.group(1)]={'visible':m.group(3),'historicalMapping':m.group(4),'historicalGap':m.group(5)}
shots=[]
for s in sources['screenshots']:
    digest=sha(s['path']); shots.append({'id':s['id'],'path':s['path'],'sha256':digest,'matchesPrior':digest==s['sha256'],'historicalVisualReview':shotrows.get(s['id']),'currentAcceptance':'原图与当前代码静态复核已记录；业务动态验收仍待各项验证','currentReview':'docs/requirements-acceptance-2026-10-29/screenshots-review.md#'+s['id'].lower()})
# Match embedded checklist images against independently tracked screenshot bytes.
# This proves identity of input files, not visual interpretation or feature behavior.
with zipfile.ZipFile(ROOT / w3path) as z:
    raw_media=[{'path':name,'sha256':hashlib.sha256(z.read(name)).hexdigest()}
        for name in sorted(n for n in z.namelist() if n.startswith('word/media/') and not n.endswith('/'))]
media,missing_images,unmatched_media=match_supplementary_images(raw_media,shots)
out={'title':'原始需求与截图验收追踪台账','generatedAt':date.today().isoformat(),'head':head,'scope':'保留历史逐项结论；当前文件哈希与原材料文本做本轮核对。待复验不等于已通过；检查点文件变化不自动等于功能改变。32张原图已独立逐张目视并对照当前源码，见 screenshots-review.md；其所需实际业务、平台和外部验收仍未全部完成。','documents':docs,'supplementaryDocument':w3,'supplementaryImages':media,'originalRequirements':originals,'checkpoints':checks,'screenshots':shots}
(OUT/'matrix.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
mismatch=[(o['id'],e['ref']) for o in originals for e in o['sourceExcerpts'] if not e['matchIgnoringWhitespace']]
changed=[c['id'] for c in checks if any(p['unchangedFromPrior'] is False for p in c['sourceFiles'])]
missing=[(c['id'],p['path']) for c in checks for p in c['sourceFiles'] if p['currentSha256'] is None]
w3checks=[c for c in checks if c.get('supplementarySource') is not None]
w3mismatch=[c['id'] for c in w3checks if not c['supplementarySource'].get('rowFound') or not c['supplementarySource'].get('idMatches') or not c['supplementarySource'].get('textMatchesIgnoringWhitespace')]
summary={'supplementaryDocument':w3,'supplementaryImageCount':len(media),'supplementaryImageMissingOrRepeated':missing_images,'supplementaryImageUnmatchedOrAmbiguous':unmatched_media,'supplementaryCheckCount':len(w3checks),'supplementaryMismatches':w3mismatch,'head':head,'documents':len(docs),'originals':len(originals),'checkpoints':len(checks),'screenshots':len(shots),'documentHashesMatch':all(d['matchesPrior'] for d in docs),'screenshotHashesMatch':all(s['matchesPrior'] for s in shots),'sourceExcerptMismatches':mismatch,'checkpointWithPriorSourceHashDifference':changed,'missingCodePaths':missing,'screenshotsWithPriorMapping':len(shotrows)}
(OUT/'audit-summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(summary,ensure_ascii=True,indent=2))
