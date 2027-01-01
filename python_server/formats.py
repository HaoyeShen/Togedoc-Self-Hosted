"""Office conversion for the native editors; uploaded originals stay available."""
import math
import base64
import csv
import io
import json
import re
import zipfile
from pathlib import Path
from uuid import uuid4

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches as DocInches, RGBColor as WordRGBColor
from openpyxl import Workbook, load_workbook
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.util import Inches, Pt
from pptx.enum.dml import MSO_COLOR_TYPE
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN

EXTENSIONS = {'word':'docx','sheet':'xlsx','slide':'pptx','mind':'json','board':'json','python':'py'}
IMPORT_EXTENSIONS = frozenset({'.py','.txt','.md','.docx','.xlsx','.csv','.xls','.pptx','.json'})
MIME = {'word':'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'sheet':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'slide':'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'mind':'application/json','board':'application/json','python':'text/plain'}


def para(text=''):
    return {'type':'paragraph', **({'content':[{'type':'text','text':text}]} if text else {})}


def hex_color(value):
    if not isinstance(value, str):
        return None
    if re.fullmatch(r'#[a-fA-F0-9]{6}', value):
        return value[1:].upper()
    if re.fullmatch(r'#[a-fA-F0-9]{3}', value):
        return ''.join(c * 2 for c in value[1:]).upper()
    rgb = re.fullmatch(r'rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)', value)
    if rgb and all(int(channel) <= 255 for channel in rgb.groups()):
        return ''.join(f'{int(channel):02X}' for channel in rgb.groups())
    return None


def image_bytes(src):
    match = re.fullmatch(r'data:image/(?:png|jpe?g|gif|webp|bmp);base64,([A-Za-z0-9+/=\r\n]+)', src or '')
    if not match:
        return None
    data = base64.b64decode(match[1], validate=False)
    if len(data) > 12*1024*1024:
        raise ValueError('Image is too large')
    return io.BytesIO(data)


def check_zip(data):
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        members = archive.infolist()
        if len(members) > 20000 or sum(m.file_size for m in members) > 150*1024*1024:
            raise ValueError('Archive is too large')


# The primary title and body stay separate from movable template objects.
# Stable shape names also allow the offline desktop client to reopen this PPTX.
_SLIDE_GEOMETRY = {
    'rect': MSO_SHAPE.RECTANGLE, 'roundRect': MSO_SHAPE.ROUNDED_RECTANGLE,
    'ellipse': MSO_SHAPE.OVAL, 'triangle': MSO_SHAPE.ISOSCELES_TRIANGLE,
    'diamond': MSO_SHAPE.DIAMOND, 'rightArrow': MSO_SHAPE.RIGHT_ARROW,
    'hexagon': MSO_SHAPE.HEXAGON, 'star5': MSO_SHAPE.STAR_5_POINT,
    'chevron': MSO_SHAPE.CHEVRON, 'heart': MSO_SHAPE.HEART,
}


def _slide_number(value, fallback, low=0, high=100):
    if isinstance(value, (int, float)) and math.isfinite(value):
        return max(low, min(high, value))
    return fallback


def _write_slide_objects(deck, slide, model, targets):
    objects = model.get('objects')
    if not isinstance(objects, list):
        return
    for index, obj in enumerate(objects[:50]):
        if not isinstance(obj, dict) or not isinstance(obj.get('type'), str):
            continue
        kind = obj['type']
        frame = (
            round(deck.slide_width * _slide_number(obj.get('x'), 0) / 100),
            round(deck.slide_height * _slide_number(obj.get('y'), 0) / 100),
            round(deck.slide_width * _slide_number(obj.get('width'), 25, .1) / 100),
            round(deck.slide_height * _slide_number(obj.get('height'), 15, .1) / 100),
        )
        if kind in ('text', 'wordart'):
            shape = slide.shapes.add_textbox(*frame)
            area = shape.text_frame
            area.margin_left = area.margin_right = area.margin_top = area.margin_bottom = 0
            area.word_wrap = True
            area.vertical_anchor = {'mid': MSO_ANCHOR.MIDDLE, 'bottom': MSO_ANCHOR.BOTTOM}.get(str(obj.get('valign')), MSO_ANCHOR.TOP)
            for line_no, line in enumerate(str(obj.get('text') or '').split('\n')):
                paragraph = area.add_paragraph() if line_no else area.paragraphs[0]
                prefix = '• ' if obj.get('listStyle') == 'bullet' else str(line_no + 1) + '. ' if obj.get('listStyle') == 'number' else ''
                paragraph.text = prefix + line
                paragraph.alignment = {'center': PP_ALIGN.CENTER, 'right': PP_ALIGN.RIGHT}.get(str(obj.get('align')), PP_ALIGN.LEFT)
                paragraph.font.size = Pt(_slide_number(obj.get('size'), 18, 6, 200))
                paragraph.font.name = str(obj.get('font') or 'Microsoft YaHei')[:100]
                paragraph.font.bold = bool(obj.get('bold'))
                paragraph.font.italic = bool(obj.get('italic'))
                paragraph.font.underline = bool(obj.get('underline'))
                paragraph.font.color.rgb = RGBColor.from_string(hex_color(obj.get('color')) or '0F172A')
        elif kind in _SLIDE_GEOMETRY:
            shape = slide.shapes.add_shape(_SLIDE_GEOMETRY[kind], *frame)
            shape.fill.solid()
            shape.fill.fore_color.rgb = RGBColor.from_string(hex_color(obj.get('fill')) or '95BAFF')
            shape.line.color.rgb = RGBColor.from_string(hex_color(obj.get('line')) or '355FA9')
        elif kind == 'picture' and isinstance(obj.get('data'), str):
            image = image_bytes(obj['data'])
            if not image:
                continue
            shape = slide.shapes.add_picture(image, *frame)
        else:
            continue
        shape.name = f'togedoc-object-{kind}-{index}'
        shape.rotation = _slide_number(obj.get('rotation'), 0, -360, 360)
        target = targets.get(str(obj.get('actionSlide')))
        if target is not None and target is not slide:
            shape.click_action.target_slide = target


def _read_slide_object(deck, shape, kind, targets):
    obj = {'id': str(uuid4()), 'type': kind, 'rotation': shape.rotation}
    for key, value, full in [('x', shape.left, deck.slide_width), ('y', shape.top, deck.slide_height),
                             ('width', shape.width, deck.slide_width), ('height', shape.height, deck.slide_height)]:
        obj[key] = _slide_number(100 * (value or 0) / max(1, full), 0, .1 if key in ('width', 'height') else 0)
    if kind in ('text', 'wordart') and shape.has_text_frame:
        frame = shape.text_frame
        first = frame.paragraphs[0]
        font = first.runs[0].font if first.runs and first.runs[0].font.size else first.font
        value = shape.text
        if value.startswith('• '):
            obj['listStyle'] = 'bullet'
            value = '\n'.join(line.removeprefix('• ') for line in value.split('\n'))
        obj.update(text=value, size=font.size.pt if font.size else 18, bold=bool(font.bold), italic=bool(font.italic),
                   underline=bool(font.underline), font=font.name or '',
                   align={PP_ALIGN.CENTER:'center', PP_ALIGN.RIGHT:'right'}.get(first.alignment, 'left'),
                   valign={MSO_ANCHOR.MIDDLE:'mid', MSO_ANCHOR.BOTTOM:'bottom'}.get(frame.vertical_anchor, 'top'))
        if font.color.type == MSO_COLOR_TYPE.RGB:
            obj['color'] = '#' + str(font.color.rgb)
    elif kind in _SLIDE_GEOMETRY:
        for key, get_color in [('fill', lambda: shape.fill.fore_color), ('line', lambda: shape.line.color)]:
            try:
                color = get_color()
                if color.type == MSO_COLOR_TYPE.RGB:
                    obj[key] = '#' + str(color.rgb)
            except (AttributeError, TypeError, ValueError):
                pass
    else:
        return None
    try:
        target = shape.click_action.target_slide
        if target is not None and target.slide_id in targets:
            obj['actionSlide'] = targets[target.slide_id]
    except (AttributeError, KeyError, ValueError, TypeError):
        pass
    return obj



def _sheet_range(value):
    from openpyxl.utils.cell import get_column_letter, range_boundaries
    value = str(value).replace('$', '').upper()
    if not re.fullmatch(r'[A-Z]{1,2}[1-9]\d{0,3}(?::[A-Z]{1,2}[1-9]\d{0,3})?', value):
        return None
    left, top, right, bottom = range_boundaries(value)
    if not (1 <= left <= right <= 100 and 1 <= top <= bottom <= 1000):
        return None
    return f'{get_column_letter(left)}{top}:{get_column_letter(right)}{bottom}', bottom, right


def _sheet_settings(book, source, result):
    """Read the frozen view and supported native rules omitted by read-only worksheets."""
    from defusedxml.ElementTree import iterparse
    styles = book._differential_styles.styles
    rules = []
    refs = []
    with book._archive.open(source._worksheet_path) as xml:
        for event, node in iterparse(xml, events=('start', 'end')):
            tag = node.tag.rsplit('}', 1)[-1]
            if event == 'start':
                if tag == 'pane' and node.get('state') in ('frozen', 'frozenSplit'):
                    for axis, key, limit in [('xSplit', 'freezeCols', 99), ('ySplit', 'freezeRows', 999)]:
                        count = node.get(axis, '')
                        if 0 < len(count) <= 3 and count.isdecimal() and 0 < int(count) <= limit:
                            result[key] = int(count)
                elif tag == 'conditionalFormatting':
                    refs = node.get('sqref', '')[:1024].split()[:24]
                continue
            if tag == 'conditionalFormatting':
                refs = []
            elif tag == 'cfRule' and refs:
                kind, op = node.get('type'), node.get('operator')
                value = ''
                if kind == 'duplicateValues':
                    mode = 'duplicate'
                elif kind == 'containsBlanks':
                    mode = 'blank'
                elif kind == 'containsText' and node.get('text'):
                    mode, value = 'contains', node.get('text')[:255]
                elif kind == 'cellIs' and op in ('greaterThan', 'lessThan'):
                    mode = 'above' if op == 'greaterThan' else 'below'
                    value = (node.findtext('{*}formula') or '').strip()
                    try:
                        if len(value) > 64 or not math.isfinite(float(value)):
                            continue
                    except ValueError:
                        continue
                else:
                    continue
                color, index = '#2563eb', node.get('dxfId', '')
                if 0 < len(index) < 8 and index.isdecimal() and int(index) < len(styles):
                    fill = styles[int(index)].fill
                    if fill is not None:
                        for item in (fill.bgColor, fill.fgColor):
                            if item.type == 'rgb' and item.rgb != '00000000':
                                color = '#' + item.rgb[-6:].lower()
                                break
                for ref in refs:
                    area = _sheet_range(ref)
                    if area is None:
                        continue
                    address, height, width = area
                    result['rows'] = max(height, result['rows'])
                    result['columns'] = max(width, result['columns'])
                    rules.append(dict(range=address, mode=mode, color=color, value=value))
                    if len(rules) == 24:
                        break
                if len(rules) == 24:
                    break
            if tag != 'formula':
                node.clear()
    if rules:
        result['conditional'] = rules


def export_file(kind, content):
    buf = io.BytesIO()
    if kind == 'python':
        return content['source'].encode('utf-8')
    if kind == 'board':
        return json.dumps({'app':'Togedoc','type':'board','content':content},ensure_ascii=False).encode('utf-8')
    if kind == 'mind':
        return json.dumps(content,ensure_ascii=False,indent=2).encode('utf-8')
    if kind == 'word':
        doc = Document()
        def inline(p, nodes):
            for node in nodes:
                typ = node.get('type')
                if typ == 'text':
                    run = p.add_run(node.get('text',''))
                    for mark in node.get('marks',[]):
                        mark_type = mark['type']
                        if mark_type == 'bold': run.bold = True
                        elif mark_type == 'italic': run.italic = True
                        elif mark_type == 'underline': run.underline = True
                        elif mark_type == 'strike': run.font.strike = True
                        elif mark_type == 'superscript': run.font.superscript = True
                        elif mark_type == 'subscript': run.font.subscript = True
                        elif mark_type == 'textStyle':
                            size = re.fullmatch(r'(\d+(?:\.\d+)?)pt', str(mark.get('attrs', {}).get('fontSize', '')))
                            if size and 1 <= float(size[1]) <= 1638:
                                run.font.size = Pt(float(size[1]))
                            color = hex_color(mark.get('attrs', {}).get('color'))
                            if color:
                                run.font.color.rgb = WordRGBColor.from_string(color)
                            font_family = mark.get('attrs', {}).get('fontFamily')
                            if isinstance(font_family, str) and font_family.strip():
                                run.font.name = font_family.strip().split(',')[0].strip('"\' ')
                            bg = hex_color(mark.get('attrs', {}).get('backgroundColor'))
                            if bg:
                                shd = OxmlElement('w:shd')
                                shd.set(qn('w:val'), 'clear')
                                shd.set(qn('w:fill'), bg)
                                run._r.get_or_add_rPr().append(shd)
                        elif mark_type == 'code': run.font.name = 'Consolas'
                        elif mark_type == 'link':
                            href = mark.get('attrs',{}).get('href','')
                            if re.match(r'^(https?://|mailto:)',href):
                                from docx.opc.constants import RELATIONSHIP_TYPE
                                relation = p.part.relate_to(href,RELATIONSHIP_TYPE.HYPERLINK,is_external=True)
                                link = OxmlElement('w:hyperlink'); link.set(qn('r:id'),relation)
                                link.append(run._r); p._p.append(link)
                elif typ == 'hardBreak': p.add_run().add_break()
                elif typ == 'mathInline':
                    run = p.add_run(str(node.get('attrs', {}).get('latex') or ''))
                    run.font.name = 'Cambria Math'
                elif typ in ('footnote', 'endnote'):
                    note = str(node.get('attrs', {}).get('text') or '').strip()
                    if note:
                        run = p.add_run(f'[{note}]')
                        run.font.superscript = True
                elif typ == 'image':
                    image = image_bytes(node.get('attrs',{}).get('src'))
                    if image: p.add_run().add_picture(image,width=DocInches(5.5))
        def blocks(parent, nodes, list_style=None):
            for node in nodes:
                typ = node['type']; attrs = node.get('attrs',{})
                if typ in ('bulletList','orderedList'):
                    for item in node.get('content',[]):
                        blocks(parent,item.get('content',[]),'List Bullet' if typ=='bulletList' else 'List Number')
                elif typ == 'taskList':
                    for item in node.get('content', []):
                        prefix = '☑ ' if item.get('attrs', {}).get('checked') else '☐ '
                        first = True
                        for child in item.get('content', []):
                            if child.get('type') == 'paragraph':
                                p = parent.add_paragraph()
                                if first:
                                    p.add_run(prefix)
                                    first = False
                                inline(p, child.get('content', []))
                            else:
                                blocks(parent, [child], list_style)
                elif typ in ('blockquote','listItem','callout'):
                    blocks(parent,node.get('content',[]),list_style)
                elif typ == 'pageBreak':
                    if parent is doc:
                        doc.add_page_break()
                    else:
                        parent.add_paragraph('—'*24)
                elif typ == 'mathBlock':
                    p = parent.add_paragraph()
                    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
                    run = p.add_run(str(attrs.get('latex') or ''))
                    run.font.name = 'Cambria Math'
                elif typ == 'codeBlock':
                    p = parent.add_paragraph()
                    code_text = ''.join(c.get('text', '') for c in node.get('content', []))
                    run = p.add_run(code_text)
                    run.font.name = 'Consolas'
                elif typ == 'table':
                    rows = node.get('content',[])
                    layout = []
                    occupied_until = {}
                    columns = 1
                    for ri, row in enumerate(rows):
                        ci = 0
                        for cell in row.get('content', []):
                            attrs = cell.get('attrs', {})
                            width = max(1, int(attrs.get('colspan') or 1))
                            height = min(len(rows)-ri, max(1, int(attrs.get('rowspan') or 1)))
                            while occupied_until.get(ci, 0) > ri:
                                ci += 1
                            if ci + width > 1024 or (ci+width)*len(rows)>100000:
                                raise ValueError('Table is too large')
                            for col in range(ci, ci + width):
                                occupied_until[col] = ri + height
                            layout.append((ri, ci, width, height, cell))
                            ci += width
                            columns = max(columns, ci)
                    table = parent.add_table(rows=max(1, len(rows)), cols=columns)
                    table.style = 'Table Grid'
                    for ri, ci, width, height, cell in layout:
                        target = table.cell(ri, ci)
                        if width > 1 or height > 1:
                            target = target.merge(table.cell(ri + height - 1, ci + width - 1))
                        cell_bg = hex_color(cell.get('attrs', {}).get('backgroundColor'))
                        if cell_bg:
                            shd = OxmlElement('w:shd')
                            shd.set(qn('w:val'), 'clear')
                            shd.set(qn('w:fill'), cell_bg)
                            target._tc.get_or_add_tcPr().append(shd)
                        blocks(target, cell.get('content', []))
                        if len(target.paragraphs)>1 and not target.paragraphs[0].text:
                            element=target.paragraphs[0]._p; element.getparent().remove(element)
                elif typ == 'image':
                    p=parent.add_paragraph(); inline(p,[node])
                elif typ == 'horizontalRule': parent.add_paragraph('—'*24)
                else:
                    style = list_style
                    if typ=='heading': style=f"Heading {max(1,min(6,int(attrs.get('level',1))))}"
                    p=parent.add_paragraph(style=style)
                    align=attrs.get('textAlign')
                    if align in ('left','center','right','justify'):
                        p.alignment={'left':WD_ALIGN_PARAGRAPH.LEFT,'center':WD_ALIGN_PARAGRAPH.CENTER,'right':WD_ALIGN_PARAGRAPH.RIGHT,'justify':WD_ALIGN_PARAGRAPH.JUSTIFY}[align]
                    inline(p,node.get('content',[]))
        blocks(doc,content.get('content',[]))
        doc.save(buf)
    elif kind == 'sheet':
        book=Workbook(); book.remove(book.active)
        used=set()
        for i,sheet in enumerate([content,*content.get('extraSheets',[])][:30]):
            name=re.sub(r'[\\/*?:\[\]]','',sheet.get('name') or f'Sheet{i+1}')[:31] or f'Sheet{i+1}'
            base = name
            suffix = 1
            while name.lower() in used:
                tail = '_' + str(suffix)
                name = base[:31-len(tail)] + tail
                suffix += 1
            used.add(name.lower()); ws=book.create_sheet(name)
            if sheet.get('freezeRows') or sheet.get('freezeCols'):
                from openpyxl.utils import get_column_letter
                try:
                    fc = max(0, min(99, int(sheet.get('freezeCols') or 0)))
                    fr = max(0, min(999, int(sheet.get('freezeRows') or 0)))
                except (TypeError, ValueError):
                    fc, fr = 0, 0
                if fc or fr:
                    ws.freeze_panes = get_column_letter(1 + fc) + str(1 + fr)
            for address,value in sheet.get('cells',{}).items():
                if re.fullmatch(r'[A-Z]{1,3}[1-9][0-9]{0,5}',address):
                    literal = sheet.get('kinds', {}).get(address) == 's' or sheet.get('styles', {}).get(address, {}).get('textNumber')
                    if not literal and isinstance(value,str) and re.fullmatch(r'-?(?:0|[1-9]\d{0,14})(?:\.\d+)?',value):
                        value=float(value) if '.' in value else int(value)
                    ws[address]=value
                    if literal and isinstance(value, str):
                        ws[address].data_type = 's'
                    number_format = sheet.get('numberFormats', {}).get(address)
                    if isinstance(number_format, str) and 0 < len(number_format) <= 128:
                        ws[address].number_format = number_format
            from openpyxl.styles import Alignment, Font, PatternFill
            for address,style in sheet.get('styles',{}).items():
                if not re.fullmatch(r'[A-Z]{1,3}[1-9][0-9]{0,5}',address): continue
                color=style.get('color','').lstrip('#')
                ws[address].font=Font(bold=bool(style.get('bold')),italic=bool(style.get('italic')),color=color if re.fullmatch('[0-9a-fA-F]{6}',color) else None)
                background=style.get('background','').lstrip('#')
                if re.fullmatch('[0-9a-fA-F]{6}',background): ws[address].fill=PatternFill('solid',fgColor=background)
                if style.get('align') in ('left','center','right'): ws[address].alignment=Alignment(horizontal=style['align'])
            from openpyxl.formatting.rule import Rule
            from openpyxl.styles.differential import DifferentialStyle
            for entry in (sheet.get('conditional') or [])[:24]:
                if not isinstance(entry, dict):
                    continue
                area = _sheet_range(entry.get('range'))
                if area is None:
                    continue
                ref = area[0]
                rgb = 'FF' + (hex_color(entry.get('color')) or '2563EB')
                style = DifferentialStyle(fill=PatternFill(bgColor=rgb))
                mode, first = entry.get('mode'), ref.split(':', 1)[0]
                value = str(entry.get('value', ''))[:255]
                if mode == 'duplicate':
                    rule = Rule(type='duplicateValues', dxf=style)
                elif mode == 'blank':
                    rule = Rule(type='containsBlanks', formula=[f'LEN(TRIM({first}))=0'], dxf=style)
                elif mode == 'contains' and value:
                    literal = value.replace('"', '""').replace('~', '~~').replace('*', '~*').replace('?', '~?')
                    rule = Rule(type='containsText', operator='containsText', text=value,
                                formula=[f'ISNUMBER(SEARCH("{literal}",{first}))'], dxf=style)
                elif mode in ('above', 'below'):
                    try:
                        threshold = float(value)
                    except ValueError:
                        continue
                    if not math.isfinite(threshold):
                        continue
                    rule = Rule(type='cellIs', operator='greaterThan' if mode == 'above' else 'lessThan',
                                formula=[str(threshold)], dxf=style)
                else:
                    continue
                ws.conditional_formatting.add(ref, rule)
        book.save(buf)
    elif kind == 'slide':
        deck=Presentation(); deck.slide_width=Inches(13.333); deck.slide_height=Inches(7.5)
        models = content.get('slides', [])[:200]
        pages = [deck.slides.add_slide(deck.slide_layouts[6]) for _ in models]
        targets = {model['id']: page for model, page in zip(models, pages) if isinstance(model.get('id'), str)}
        for model, slide in zip(models, pages):
            if model.get('hidden'):
                slide._element.set('show', '0')
            color=model.get('color','#eef4ff').lstrip('#')
            if re.fullmatch('[0-9a-fA-F]{6}',color):
                slide.background.fill.solid(); slide.background.fill.fore_color.rgb=RGBColor.from_string(color)
            cover=model.get('layout')=='cover'
            for field,color_field,x,y,w,h,size in [('title','titleColor',0.8,1.2 if cover else .6,11.7,2.4,40),('subtitle','bodyColor',0.85,4.1 if cover else 3.0,7.2 if model.get('image') else 11.5,3,22)]:
                shape=slide.shapes.add_textbox(Inches(x),Inches(y),Inches(w),Inches(h))
                shape.name = 'togedoc-' + field
                if field == 'title' and model.get('objects') and not cover:
                    shape.height = Inches(1.1)
                color = hex_color(model.get(color_field))
                shape.text_frame.word_wrap=True
                for index,line in enumerate(str(model.get(field, '')).split('\n')):
                    p=shape.text_frame.paragraphs[0] if index==0 else shape.text_frame.add_paragraph()
                    p.text=line; p.font.size=Pt(size); p.font.name='Microsoft YaHei'
                    if color: p.font.color.rgb = RGBColor.from_string(color)
            image=image_bytes(model.get('image'))
            if image:
                def _pct(val, default, lo, hi):
                    try:
                        n = float(val)
                        return n if math.isfinite(n) and lo <= n <= hi else default
                    except (TypeError, ValueError):
                        return default
                picture = slide.shapes.add_picture(image, 0, 0)
                # Match the browser's object-fit: contain inside the editable picture frame.
                frame_w = max(1, round(deck.slide_width * _pct(model.get('imageWidth', 30), 30, 1, 100) / 100))
                frame_h = max(1, round(deck.slide_height * _pct(model.get('imageHeight', 58), 58, 1, 100) / 100))
                iw, ih = picture.image.size
                scale = min(frame_w / max(1, iw), frame_h / max(1, ih))
                picture.width, picture.height = max(1, round(iw * scale)), max(1, round(ih * scale))
                picture.left = round(deck.slide_width * _pct(model.get('imageX', 65), 65, -100, 100) / 100 + (frame_w - picture.width) / 2)
                picture.top = round(deck.slide_height * _pct(model.get('imageY', 23), 23, -100, 100) / 100 + (frame_h - picture.height) / 2)
            _write_slide_objects(deck, slide, model, targets)
            if model.get('notes'): slide.notes_slide.notes_text_frame.text=model['notes']
        deck.save(buf)
    else: raise ValueError('Unsupported type')
    return buf.getvalue()


def import_word(data):
    document=Document(io.BytesIO(data))
    from docx.table import Table
    from docx.text.paragraph import Paragraph
    image_budget = [8 * 1024 * 1024]
    def paragraphs(p):
        result=[]; texts=[]
        def flush():
            if texts:
                style=p.style.name if p.style is not None else ''
                heading=re.search(r'Heading\s*(\d)',style,re.I)
                node={'type':'heading' if heading else 'paragraph','content':list(texts)}
                if heading: node['attrs']={'level':int(heading[1])}
                align={WD_ALIGN_PARAGRAPH.CENTER:'center',WD_ALIGN_PARAGRAPH.RIGHT:'right',WD_ALIGN_PARAGRAPH.JUSTIFY:'justify'}.get(p.alignment)
                if align: node.setdefault('attrs',{})['textAlign']=align
                result.append(node); texts.clear()
        for inline in p.iter_inner_content():
            runs=getattr(inline,'runs',[inline])
            raw_link=getattr(inline,'url',None)
            link=raw_link if isinstance(raw_link,str) and re.match(r'^(https?://|mailto:)',raw_link.strip(),re.I) else None
            for run in runs:
                marks=[]
                for key,enabled in [('bold',run.bold),('italic',run.italic),('underline',run.underline),('strike',run.font.strike)]:
                    if enabled: marks.append({'type':key})
                style = {}
                if run.font.color.rgb is not None:
                    style['color'] = '#' + str(run.font.color.rgb)
                if run.font.size is not None:
                    style['fontSize'] = f'{run.font.size.pt:g}pt'
                if style:
                    marks.append({'type': 'textStyle', 'attrs': style})
                if link: marks.append({'type':'link','attrs':{'href':link.strip()}})
                if run.text:
                    texts.append({'type':'text','text':run.text,**({'marks':marks} if marks else {})})
                for blip in run._r.xpath('.//a:blip'):
                    relation=blip.get(qn('r:embed'))
                    if relation and relation in document.part.related_parts:
                        image=document.part.related_parts[relation]
                        if image.content_type in ('image/png','image/jpeg','image/gif','image/webp','image/bmp') and len(image.blob) <= image_budget[0]:
                            image_budget[0] -= len(image.blob)
                            flush(); result.append({'type':'image','attrs':{'src':'data:'+image.content_type+';base64,'+base64.b64encode(image.blob).decode()}})
        flush()
        return result or [para()]
    def blocks(parent):
        items=[]
        element=parent.element.body if parent is document else parent._tc
        for child in element:
            if child.tag==qn('w:p'):
                p=Paragraph(child,parent); nodes=paragraphs(p)
                num=p._p.pPr.numPr if p._p.pPr is not None else None
                style=p.style.name if p.style is not None else ''
                if num is not None or 'List Bullet' in style or 'List Number' in style:
                    kind='bulletList' if 'Bullet' in style else 'orderedList'
                    entry={'type':'listItem','content':nodes}
                    if items and items[-1]['type']==kind: items[-1]['content'].append(entry)
                    else: items.append({'type':kind,'content':[entry]})
                else: items.extend(nodes)
            elif child.tag==qn('w:tbl'):
                table=Table(child,parent); rows=[]; origins={}
                for row in table.rows:
                    cells=[]; seen=set()
                    for cell in row.cells:
                        if cell._tc in seen: continue
                        seen.add(cell._tc)
                        if cell._tc in origins:
                            origins[cell._tc]['attrs']['rowspan'] += 1
                            continue
                        span=int(cell._tc.grid_span or 1)
                        new_cell={'type':'tableCell','attrs':{'colspan':span,'rowspan':1},'content':blocks(cell) or [para()]}
                        origins[cell._tc]=new_cell
                        cells.append(new_cell)
                    rows.append({'type':'tableRow','content':cells})
                items.append({'type':'table','content':rows})
        return items
    return {'type':'doc','content':blocks(document) or [para()]}


def import_file(data, filename):
    ext=Path(filename).suffix.lower()
    if ext == '.py':
        source = data.decode('utf-8-sig').replace('\r\n', '\n').replace('\r', '\n')
        if '\x00' in source: raise ValueError('Invalid Python text')
        return 'python', {'source': source}
    if ext in ('.docx','.xlsx','.pptx'): check_zip(data)
    if ext in ('.txt','.md'):
        return 'word', {'type':'doc','content':[para(line) for line in data.decode('utf-8-sig',errors='replace').splitlines()] or [para()]}
    if ext=='.docx': return 'word',import_word(data)
    if ext in ('.xlsx','.csv','.xls'):
        sheets=[]
        from openpyxl.utils import get_column_letter
        def add(rows,name,styled=False):
            styles={}
            kinds, number_formats = {}, {}
            cells={}; nrows=ncols=0
            for ri,row in enumerate(rows,1):
                if ri>1000: break
                nrows=ri
                for ci,value in enumerate(row,1):
                    if ci>100: break
                    ncols=max(ncols,ci)
                    if styled:
                        cell = value
                        value = cell.value
                        font = getattr(cell, 'font', None)
                        style = {}
                        if font:
                            if font.bold: style['bold'] = True
                            if font.italic: style['italic'] = True
                            if font.color and font.color.type == 'rgb': style['color'] = '#' + font.color.rgb[-6:]
                        fill = getattr(cell, 'fill', None)
                        if fill and fill.patternType == 'solid' and fill.fgColor.type == 'rgb':
                            style['background'] = '#' + fill.fgColor.rgb[-6:]
                        align = getattr(cell, 'alignment', None)
                        if align and align.horizontal in ('left', 'center', 'right'):
                            style['align'] = align.horizontal
                        if isinstance(value, str) and re.fullmatch(r'-?\d+(?:\.\d+)?', value):
                            style['textNumber'] = True
                            kinds[cell.coordinate] = 's'
                        if style: styles[cell.coordinate] = style
                        if isinstance(value, str) and value.startswith('=') and cell.data_type != 'f':
                            kinds[cell.coordinate] = 's'
                        code = getattr(cell, 'number_format', None)
                        if isinstance(code, str) and code != 'General' and 0 < len(code) <= 128:
                            number_formats[cell.coordinate] = code
                    if value is not None and value!='': cells[f'{get_column_letter(ci)}{ri}']=str(value)
            sheets.append({'name':name,'cells':cells,'rows':max(40,nrows),'columns':max(12,ncols), **({'styles':styles} if styles else {}),
                           **({'kinds': kinds} if kinds else {}), **({'numberFormats': number_formats} if number_formats else {})})
        if ext=='.csv': add(csv.reader(io.StringIO(data.decode('utf-8-sig',errors='replace'))),'Sheet1')
        elif ext=='.xls':
            import xlrd
            book=xlrd.open_workbook(file_contents=data)
            for sheet in book.sheets()[:30]: add((sheet.row_values(i) for i in range(min(sheet.nrows,1000))),sheet.name)
        else:
            book=load_workbook(io.BytesIO(data),read_only=True,data_only=False,keep_links=False)
            try:
                for sheet in book.worksheets[:30]:
                    add(sheet.iter_rows(max_row=min(sheet.max_row or 1,1000), max_col=min(sheet.max_column or 1,100)),sheet.title,styled=True)
                    _sheet_settings(book, sheet, sheets[-1])
            finally: book.close()
        main=sheets[0]
        if len(sheets)>1: main['extraSheets']=[{**sheet,'id':f'import-{i}'} for i,sheet in enumerate(sheets[1:])]
        return 'sheet',main
    if ext=='.pptx':
        from PIL.Image import DecompressionBombError
        from pptx.enum.shapes import MSO_SHAPE_TYPE
        deck=Presentation(io.BytesIO(data)); slides=[]
        picture_bytes = 0
        pages = list(deck.slides)[:200]
        targets = {page.slide_id: str(uuid4()) for page in pages}
        for slide in pages:
            shapes = [shape for shape in slide.shapes if shape.has_text_frame and
                      not shape.name.startswith('togedoc-object-') and
                      (shape.text.strip() or shape.name.startswith('togedoc-title') or shape.name in ('togedoc-body','togedoc-subtitle')) and
                      shape.name not in ('togedoc-brand', 'togedoc-footer')]
            texts = [shape.text for shape in shapes]
            color='#eef4ff'
            try: color='#'+str(slide.background.fill.fore_color.rgb)
            except (AttributeError,TypeError): pass
            model={'id':targets[slide.slide_id],'title':texts[0] if texts else '','subtitle':'\n'.join(texts[1:]),'color':color,'layout':'content'}
            if slide._element.get('show') == '0':
                model['hidden'] = True
            for shape in slide.shapes:
                match = re.fullmatch(r'togedoc-object-([a-zA-Z0-9]+)-\d+', shape.name)
                if match and len(model.get('objects', [])) < 50:
                    obj = _read_slide_object(deck, shape, match[1], targets)
                    if obj:
                        model.setdefault('objects', []).append(obj)
            for field, shape in zip(('titleColor', 'bodyColor'), shapes):
                for paragraph in shape.text_frame.paragraphs:
                    if not paragraph.text.strip(): continue
                    fonts = [run.font for run in paragraph.runs if run.text.strip()] + [paragraph.font]
                    for font in fonts:
                        if font.color.type == MSO_COLOR_TYPE.RGB:
                            model[field] = '#' + str(font.color.rgb)
                            break
                    break
            for shape in slide.shapes:
                if shape.shape_type != MSO_SHAPE_TYPE.PICTURE:
                    continue
                try:
                    image = shape.image
                    blob = image.blob
                    if not blob or picture_bytes + len(blob) > 6 * 1024 * 1024:
                        continue
                    mime = image.content_type
                    if mime not in ('image/png','image/jpeg','image/gif','image/bmp'):
                        continue
                except (KeyError, ValueError, AttributeError, OSError, DecompressionBombError):
                    continue  # Skip linked, damaged and unsupported picture parts.
                picture_bytes += len(blob)
                model['image'] = 'data:' + mime + ';base64,' + base64.b64encode(blob).decode()
                for key, length, total in [('imageX',shape.left,deck.slide_width), ('imageY',shape.top,deck.slide_height),
                                           ('imageWidth',shape.width,deck.slide_width), ('imageHeight',shape.height,deck.slide_height)]:
                    model[key] = round(100 * length / total, 5)
                break
            if slide.has_notes_slide and slide.notes_slide.notes_text_frame is not None:
                model['notes']=slide.notes_slide.notes_text_frame.text
            slides.append(model)
        return 'slide',{'slides':slides}
    if ext=='.json':
        content=json.loads(data)
        if isinstance(content,dict) and content.get('app')=='Togedoc' and content.get('type')=='board':
            from .board import validate
            return 'board',validate(content.get('content'))
        if isinstance(content,dict) and content.get('app')=='Togedoc': content=content.get('content',content)
        nodes=content.get('nodes')
        if not isinstance(nodes,list) or not nodes or len(nodes)>1000: raise ValueError('Invalid mind map')
        index={node['id']:node for node in nodes}
        if len(index)!=len(nodes): raise ValueError('Duplicate node')
        for node in nodes:
            if not isinstance(node.get('label'),str): raise ValueError('Invalid node label')
            seen={node['id']}; parent=node.get('parent')
            while parent:
                if parent in seen or parent not in index: raise ValueError('Invalid parent cycle')
                seen.add(parent); parent=index[parent].get('parent')
        return 'mind',content
    raise ValueError('Unsupported file type')
