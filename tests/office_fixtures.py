"""Create independent Office fixtures and inspect downloads after browser edits."""
import io
import sys
from pathlib import Path

from docx import Document
from docx.shared import Pt, RGBColor
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from PIL import Image
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pptx.util import Inches


def create(path):
    if path.suffix == ".docx":
        doc = Document()
        doc.add_heading("项目周报", 1)
        run = doc.add_paragraph().add_run("本周进度")
        run.font.size = Pt(10.5)
        run.font.color.rgb = RGBColor.from_string("336699")
        doc.add_heading("交付清单", 2)
        doc.save(path)
    elif path.suffix == ".xlsx":
        book = Workbook()
        sheet = book.active
        sheet.title = "订单"
        for values in [("编号", "地区", "数量"), ("00123", "上海", 3), ("42", "深圳", 7)]:
            sheet.append(values)
        sheet["D2"] = "=SUM(C2:C3)"
        sheet["B1"].font = Font(bold=True, italic=True, color="336699")
        sheet["B1"].fill = PatternFill("solid", fgColor="DAE8EB")
        sheet["B1"].alignment = Alignment(horizontal="center")
        sheet.freeze_panes = "B2"
        book.create_sheet("明细")["A1"] = "保留"
        book.save(path)
    else:
        deck = Presentation()
        deck.slide_width, deck.slide_height = Inches(12), Inches(6.75)
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        for i, text in enumerate(["里程碑", "验收结果"]):
            slide.shapes.add_textbox(Inches(1), Inches(1 + i), Inches(5), Inches(1)).text = text
        blob = io.BytesIO()
        Image.new("RGB", (80, 40), "teal").save(blob, format="PNG")
        slide.shapes.add_picture(io.BytesIO(blob.getvalue()), Inches(6), Inches(2), Inches(3), Inches(1.5))
        slide.notes_slide.notes_text_frame.text = "展示进度"
        deck.save(path)


def verify(path):
    if path.suffix == ".docx":
        paragraphs = Document(path).paragraphs
        assert [(p.text, p.style.name) for p in (paragraphs[0], paragraphs[2])] == [("项目周报", "Heading 1"), ("交付清单", "Heading 2")]
        run = next(r for r in paragraphs[1].runs if r.text == "本周进度")
        assert run.font.size.pt == 18 and str(run.font.color.rgb) == "336699"
    elif path.suffix == ".xlsx":
        book = load_workbook(path)
        sheet = book["订单"]
        assert sheet.freeze_panes == "A2" and book["明细"]["A1"].value == "保留"
        assert sheet["A2"].value == "00123" and sheet["A3"].value == "42"
        assert sheet["D2"].value == "=SUM(C2:C3)" and sheet["C3"].value == 9
        cell = sheet["B1"]
        assert cell.font.bold and cell.font.italic and cell.font.color.rgb[-6:] == "336699"
        assert cell.fill.fgColor.rgb[-6:] == "DAE8EB" and cell.alignment.horizontal == "center"
    else:
        deck = Presentation(path)
        slide = deck.slides[0]
        picture, = (s for s in slide.shapes if s.shape_type == MSO_SHAPE_TYPE.PICTURE)
        assert abs(picture.left / deck.slide_width - .51) < .0001
        assert abs(picture.width / deck.slide_width - .25) < .0001
        assert Image.open(io.BytesIO(picture.image.blob)).size == (80, 40)
        assert slide.notes_slide.notes_text_frame.text == "演示完成"
        assert [shape.text for shape in slide.shapes if shape.has_text_frame] == ["里程碑", "验收结果"]


if __name__ == "__main__":
    {"create": create, "verify": verify}[sys.argv[1]](Path(sys.argv[2]))
