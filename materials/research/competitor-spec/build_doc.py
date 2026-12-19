"""用工作区Python生成需求核对文档 原图不裁剪不重采样"""
from pathlib import Path
from collections import Counter
import hashlib,json
from docx import Document
from docx.shared import Cm,Pt,RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.section import WD_SECTION_START,WD_ORIENT
from docx.enum.table import WD_TABLE_ALIGNMENT,WD_CELL_VERTICAL_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from PIL import Image
from figures import FIGURES
from checks import make_checks
from bank_research import BANKS,SOURCES
from content import INTRO,SECTIONS,UOB_FIELDS,INTERNAL_FIELDS,CODE_EVIDENCE

BASE=Path(__file__).resolve().parent
ROOT=BASE.parents[2]
OUT=ROOT/'materials'/'reports'/'WorkPassHub_需求检查点与银行工资导出调研_2026-10-26.docx'
IMG=ROOT/'materials'/'competitor-screenshots'
doc=Document()
font='Source Han Sans SC'
def style_font(st,size,bold=False):
    st.font.name=font;st.font.size=Pt(size);st.font.bold=bold;st.font.color.rgb=RGBColor(0,0,0)
    st.element.get_or_add_rPr().rFonts.set(qn('w:eastAsia'),font)
style_font(doc.styles['Normal'],10.5)
doc.styles['Normal'].paragraph_format.line_spacing=1.17
doc.styles['Normal'].paragraph_format.space_after=Pt(6)
for st in doc.styles:
    for border in list(st.element.findall('.//'+qn('w:pBdr'))):
        border.getparent().remove(border)
    if st.type==1:
        style_font(st,10.5)
        rpr=st.element.get_or_add_rPr()
        for a in ['asciiTheme','hAnsiTheme','eastAsiaTheme','cstheme']:
            rpr.rFonts.attrib.pop(qn('w:'+a),None)
for name,size in [('Title',23),('Subtitle',12),('Heading 1',17),('Heading 2',12),('Heading 3',10.5)]:
    style_font(doc.styles[name],size,name!='Subtitle')
    doc.styles[name].paragraph_format.space_before=Pt(12 if name!='Title' else 0)
    doc.styles[name].paragraph_format.space_after=Pt(6)
    doc.styles[name].paragraph_format.keep_with_next=True
for n in ['Caption','Header','Footer']:
    style_font(doc.styles[n],8.5)
    doc.styles[n].paragraph_format.space_after=Pt(4)

def setup(sec,landscape=False):
    sec.orientation=WD_ORIENT.LANDSCAPE if landscape else WD_ORIENT.PORTRAIT
    sec.page_width=Cm(29.7 if landscape else 21)
    sec.page_height=Cm(21 if landscape else 29.7)
    sec.top_margin=Cm(1.8);sec.bottom_margin=Cm(1.7)
    sec.left_margin=Cm(1.7);sec.right_margin=Cm(1.7)
    sec.header_distance=Cm(.7);sec.footer_distance=Cm(.7)
setup(doc.sections[0])
header=doc.sections[0].header.paragraphs[0];header.text='WorkPass Hub 需求与验收基线';header.style='Header'
footer=doc.sections[0].footer.paragraphs[0];footer.alignment=WD_ALIGN_PARAGRAPH.RIGHT
footer.add_run('2026年10月26日  |  第 ')
field=OxmlElement('w:fldSimple');field.set(qn('w:instr'),'PAGE');footer._p.append(field);footer.add_run(' 页')
settings=doc.settings.element
nozip=OxmlElement('w:doNotAutoCompressPictures');settings.append(nozip)
doc.core_properties.title='WorkPass Hub 需求检查点与银行工资导出调研'
doc.core_properties.subject='32张截图完整归档 逐项检查点 11组新加坡银行渠道调研'
doc.core_properties.author='WorkPass Hub 项目组'
doc.core_properties.keywords='Singapore HR Payroll Bank Export Acceptance'

def para(text,style=None):return doc.add_paragraph(text,style)
def head(text,level=1):return doc.add_heading(text,level)
def table(headers,rows,widths,size=9):
    t=doc.add_table(rows=1, cols=len(headers));t.alignment=WD_TABLE_ALIGNMENT.CENTER;t.autofit=False
    for c,w in zip(t.columns,widths):c.width=Cm(w)
    pr=t._tbl.tblPr
    borders=OxmlElement('w:tblBorders')
    for edge in ['top','left','bottom','right','insideH','insideV']:
        x=OxmlElement('w:'+edge);x.set(qn('w:val'),'single');x.set(qn('w:sz'),'4');x.set(qn('w:color'),'D9D9D9');borders.append(x)
    pr.append(borders)
    for i,h in enumerate(headers):t.rows[0].cells[i].text=h
    rep=OxmlElement('w:tblHeader');t.rows[0]._tr.get_or_add_trPr().append(rep)
    for row in rows:
        cells=t.add_row().cells
        for c,s in zip(cells,row):c.text=str(s)
    for ri,row in enumerate(t.rows):
        trpr=row._tr.get_or_add_trPr();avoid=OxmlElement('w:cantSplit');trpr.append(avoid)
        for ci,c in enumerate(row.cells):
            c.width=Cm(widths[ci]);c.vertical_alignment=WD_CELL_VERTICAL_ALIGNMENT.CENTER
            tc=c._tc.get_or_add_tcPr();m=OxmlElement('w:tcMar')
            for side,v in [('top','80'),('bottom','80'),('left','90'),('right','90')]:
                e=OxmlElement('w:'+side);e.set(qn('w:w'),v);e.set(qn('w:type'),'dxa');m.append(e)
            tc.append(m)
            if ri==0:
                fill=OxmlElement('w:shd');fill.set(qn('w:fill'),'E9ECEF');tc.append(fill)
            for p in c.paragraphs:
                p.paragraph_format.space_after=Pt(1);p.paragraph_format.space_before=Pt(1);p.paragraph_format.line_spacing=1.12
                p.paragraph_format.keep_with_next=False
                if ci==0 or ri==0:p.alignment=WD_ALIGN_PARAGRAPH.CENTER
                for r in p.runs:r.font.size=Pt(size);r.font.bold=ri==0
    para('').paragraph_format.space_after=Pt(1)
    return t

def hyperlink(label,url):
    p=doc.add_paragraph();p.paragraph_format.space_after=Pt(3)
    h=OxmlElement('w:hyperlink');rel=p.part.relate_to(url,'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink',is_external=True);h.set(qn('r:id'),rel)
    r=OxmlElement('w:r');pr=OxmlElement('w:rPr');color=OxmlElement('w:color');color.set(qn('w:val'),'244D6D');pr.append(color);r.append(pr)
    text=OxmlElement('w:t');text.text=label; r.append(text);h.append(r);p._p.append(h)
    return p

para('WorkPass Hub 需求检查点与银行工资导出调研','Title')
para('竞品截图完整归档与后续功能验收基线','Subtitle')
para('版本 1  |  2026年10月26日  |  新加坡业务')
for p in INTRO:para(p)
groups=make_checks(BANKS)
total=sum(len(rows) for _,_,rows in groups)
para(f'本版收录32张原始截图、{total}个编号检查点、11组银行渠道和{len(SOURCES)}条官方或厂商官方来源。')
head('阅读导航',2)
table(['内容','用途'],[
('第1至6章','范围 现状 员工账号 人脸考勤 工时及财务对象'),
('第7至9章','付款导出设计 逐家银行调研 格式示例及验证'),
('第10至11章','官方申报边界 编号检查点和验收记录'),
('第12章','S01至S32原图与逐图解读 原图完整嵌入'),
('第13章','官方来源 代码核对入口和未取得材料清单'),
],[3,14.6])

for index,(title,parts) in enumerate(SECTIONS):
    if index==7:
        head('8 十一家银行逐项调研')
        para('以下逐家区分已确认事实、尚未取得的规范和建议适配方式。公开资料核查日期为2026年10月26日。历史PDF按文内版本日期标记，网页抓取时间不作为规范更新日期。未登录客户网银，也未做银行侧接收测试。')
        table(['银行','渠道和文件形态','当前证据范围'],[(b['name'],b['channel']+'\n'+b['form'],b['level']) for b in BANKS],[3.3,8.6,5.7],8.8)
        for i,b in enumerate(BANKS,1):
            head(f'8 {i} {b["name"]}',2)
            para('已确认  '+b['facts']+' ['+b['sources']+']')
            para('待取得  '+b['unknown'])
            para('设计建议  '+b['design'])
    if index>=7:title=str(index+2)+' '+title.split(' ',1)[1]
    head(title)
    for sub,txt in parts:
        head(sub,2);para(txt)
        if sub=='固定宽度的实际例子':
            table(['语义','固定位置','约束示意'],UOB_FIELDS,[3.1,4.2,10.3])
            para('上述仅适用于所引历史规范，不承诺客户当前Infinity采用此格式。金额还可能使用隐含小数；是否带小数点、空格和换行均是格式的一部分。')
        if sub=='统一内部数据的例子':table(['对象','内部引用','内容'],INTERNAL_FIELDS,[3.1,4.2,10.3])

head('11 功能检查点')
para('每行是一项可独立验证的结果。源为S编号截图、原需即HR系统.docx、用户即会话已明确的方向、B或R编号官方来源。A有相关实现、B部分、C待开发、X待外部；本轮全部未验收。测试负责人填写证据编号，并在独立测试记录中保存日期环境和复测结果。')
summary=[]
for prefix,title,rows in groups:
    counts=Counter(r['baseline'] for r in rows)
    summary.append((prefix,title,len(rows),f'A {counts["A"]}  B {counts["B"]}  C {counts["C"]}  X {counts["X"]}'))
table(['编号组','业务范围','数量','代码核对状态分布'],summary,[2,7.2,1.5,6.9],9)
for prefix,title,rows in groups:
    head(prefix+' '+title,2)
    table(['编号 阶段','操作和通过条件','来源','基线','验收'],[(r['id']+'\n'+r['phase'],r['expected'],r['source'],r['baseline'],'待验收\n证据____') for r in rows],[2.0,9.0,2.1,1.0,3.5],9)

head('12 截图原件与逐图解读')
para('以下32张图以原始文件嵌入，不裁剪、不删除重复或续接画面。Word中可放大查看，也可另存原图核验。原截图内样例姓名、账号和金额仅作为参考证据，不在需求正文中再次抄录；材料建议在项目评审范围内保存。')
table(['截图','内容','检查点编号组'],[(f'S{i:02}',r[1],r[2]) for i,r in enumerate(FIGURES,1)],[1.6,11,5],8.8)

manifest=[]
for i,(suffix,title,prefixes,notes) in enumerate(FIGURES,1):
    path=IMG/f'微信图片_{suffix}.png'
    with Image.open(path) as im:w,h=im.size
    # S14与S15是同一人员开通界面的主图和细节 在一张竖页并列保留
    if i!=15:
        landscape=(w/h>1.4) and i!=14
        sec=doc.add_section(WD_SECTION_START.NEW_PAGE);setup(sec,landscape)
    else:landscape=False
    head(f'S{i:02} {title}',2)
    p=para(path.name,'Caption');p.paragraph_format.keep_with_next=True
    maxw=25.4 if landscape else 17.3
    maxh=11.8 if landscape else (9.0 if i==14 else (1.4 if i==15 else 18.1))
    height=min(maxh,maxw*h/w);width=height*w/h
    p=doc.add_paragraph();p.alignment=WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_after=Pt(5);p.paragraph_format.keep_with_next=True
    p.add_run().add_picture(str(path),width=Cm(width),height=Cm(height))
    p=para('解读  '+notes);p.paragraph_format.line_spacing=1.1
    for r in p.runs:r.font.size=Pt(9)
    p=para('对应检查点组  '+prefixes,'Caption')
    digest=hashlib.sha256(path.read_bytes()).hexdigest()
    manifest.append(dict(id=f'S{i:02}',filename=path.name,width=w,height=h,sha256=digest,groups=prefixes))

sec=doc.add_section(WD_SECTION_START.NEW_PAGE);setup(sec)
head('13 来源和核对记录')
head('官方和厂商官方来源',2)
para('来源最后核查于2026年10月26日。产品宣传仅说明厂商公开主张，不是独立测试结果。银行完整规范有些仅在企业网银内提供；本文件不包含任何银行认证或真实付款结果。')
for id,title,url,note in SOURCES:
    p=para(f'{id}  {title}');p.paragraph_format.keep_with_next=True
    for r in p.runs:r.bold=True;r.font.size=Pt(9.5)
    p=hyperlink(url,url);p.paragraph_format.keep_with_next=True
    p=para(note);p.paragraph_format.space_after=Pt(7)
    for r in p.runs:r.font.size=Pt(9)
head('项目代码核对入口',2)
para('路径相对于outputs/workpass-hub，检查依据为本地代码存在情况及既有差距记录。此次未用模拟数据把新增功能标记为通过，也未重复运行已有测试套件。')
table(['范围','代码或文档','判断依据'],CODE_EVIDENCE,[2.4,8.6,6.6],8.5)
head('仍需取得的外部材料',2)
para('各银行客户当前获准的SG工资规范及原始模板、付款账户和渠道开通信息、银行允许的非执行验证方法、回执文件及拒单代码。另需选定活体人脸供应商与试点设备，并明确考勤和薪资规则审批。取得材料后逐条补全本文件的X项，保留原版本和差异记录。')
head('原件完整性记录',2)
para('程序已为32张原图建立文件名、像素及SHA256清单，并在生成后比对DOCX内媒体字节与原件。下表给出短摘要便于人工识别；完整摘要保存在工作目录中的构建记录，所有嵌入图均保留原始文件字节。')
table(['截图','原始像素','SHA256前16位'],[(r['id'],f'{r["width"]} × {r["height"]}',r['sha256'][:16]) for r in manifest],[2,5,10.6],8.5)
OUT.parent.mkdir(parents=True,exist_ok=True);doc.save(OUT)
(BASE/'manifest.json').write_text(json.dumps(dict(document=str(OUT),check_count=total,figures=manifest),ensure_ascii=False,indent=2))
(BASE/'checkpoints.json').write_text(json.dumps(groups,ensure_ascii=False,indent=2))
print(json.dumps(dict(document=str(OUT),checkpoints=total,screenshots=len(manifest),bytes=OUT.stat().st_size),ensure_ascii=False))
