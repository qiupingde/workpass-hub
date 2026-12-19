import json,re
from pathlib import Path
folder=Path('docs/requirements-acceptance-2026-10-29')
x=json.loads((folder/'matrix.json').read_text(encoding='utf-8'))
def linkpath(value):
    path,sep,line=value.rpartition(':')
    if not sep or not line.isdigit():path,line=value,''
    return f'[{value}](../../{path}{"#L"+line if line else ""})'
lines=[f"# {len(x['checkpoints'])} 项需求检查点：当前逐项审查",'',f"工作区基线：`{x['head']}`。当前证据分为本轮隔离服务测试、较早的业务实测与源码静态核对；每项均有局部限制，没有任何行被自动判定为完整动态验收通过。生产、真实银行与真人现场未作为本轮通过条件。",'']
for c in x['checkpoints']:
    lines += [f"<a id=\"{c['id'].lower()}\"></a>",'',f"## {c['id']} · {c['currentStatus']}",'',f"**要求：** {c['requirement']}", '', f"**角色入口：** {'；'.join(c['menu']) or '待补'}",'',f"**本轮结论与边界：** {c['currentNote']}",'']
    if c['currentEvidence']:lines += ['**证据：** '+'；'.join(linkpath(p) for p in c['currentEvidence']),'']
    if c.get('unavailableEvidence'):lines += ['**未随仓库提供的原证据（不可作为已核验原件）：** '+'；'.join('`'+p+'`' for p in c['unavailableEvidence']),'']
    source=c.get('supplementarySource')
    if source:
        verified=source.get('rowFound') and source.get('idMatches') and source.get('textMatchesIgnoringWhitespace')
        status='表行编号及要求文本一致（忽略空白）' if verified else '表行缺失或不一致，须人工复核'
        lines += [f"**补充检查表来源：** {c['sourceRef']}；{status}；表中来源：{source.get('documentSource') or '未提供'}。",'']
        lines += [f"**原始需求关联：** {', '.join(c['originalRequirementIds']) or '无直接对应的原始要求'}。",'']
    else:
        lines += [f"**原始需求来源：** {c['sourceRef']}；Word 对应项：{', '.join(c['originalRequirementIds']) or '待核对'}。",'']
(folder/'checkpoints.md').write_text('\n'.join(lines),encoding='utf-8')
idx={c['id']:c for c in x['checkpoints']}
lines=['# 103 条原始 Word 要求：来源与现况索引','','原始要求按行去重。每条逐项保留原文摘录、Word 的表行或段落位置，以及所关联检查点的当前局部结果；这些链接帮助追溯，不能自动认定整条原文已动态验收。','']
for c in x['originalRequirements']:
    lines += [f"## {c['id']}",'']
    for ex in c['sourceExcerpts']:
        lines += [f"- **{ex['ref']}**：{ex['currentText'].replace(chr(10),' / ')}"]
    if c.get('mappingCorrection'): lines += ['', '**追踪修正：** '+c['mappingCorrection']]
    lines += ['', '**对应检查点：** '+'；'.join(f"[{k} · {idx[k]['currentStatus']}](checkpoints.md#{k.lower()})" for k in c['checkpointIds']), '', '**本条状态：** 来源文本与历史摘录核对一致；需逐子条件核验上述证据及缺口，不能仅由关联项自动判定完全通过。','']
(folder/'originals.md').write_text('\n'.join(lines),encoding='utf-8')
print(f"Rendered {len(x['checkpoints'])} checkpoints and {len(x['originalRequirements'])} source requirements.")
