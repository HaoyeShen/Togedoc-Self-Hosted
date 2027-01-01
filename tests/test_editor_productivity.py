"""Office conversions should retain the editable structures used by the shared tools."""
import io
import unittest

from openpyxl import load_workbook
from pptx import Presentation

from python_server.formats import export_file, import_file


class EditorProductivityTest(unittest.TestCase):
    def test_workbook_round_trip(self):
        rules = [
            {'range': ref, 'mode': kind, 'color': '#c4d5ff', 'value': value}
            for ref, kind, value in [('A2:A4', 'duplicate', ''), ('A2:A3', 'contains', 'A" & *'),
                                     ('C2:C4', 'blank', ''), ('B2:B4', 'above', '0.2'), ('B2:B3', 'below', '0.1')]
        ]
        content = {
            'name': 'Visits', 'freezeRows': 1, 'freezeCols': 1,
            'cells': {'A1': 'ID', 'A2': '001', 'A3': '=1+1', 'B1': 'Amount', 'B2': '0.5', 'B3': '=B2*2'},
            'kinds': {'A2': 's', 'A3': 's'}, 'numberFormats': {'B3': '0.00%'}, 'conditional': rules,
            'styles': {'A1': {'bold': True, 'align': 'center', 'background': '#2563eb'}},
            'extraSheets': [{'name': 'Summary', 'cells': {'A1': 'Site', 'B2': '35'}}]
        }
        data = export_file('sheet', content)
        book = load_workbook(io.BytesIO(data))
        self.assertEqual(book.active.freeze_panes, 'B2')
        self.assertEqual(len(book.active.conditional_formatting), 5)
        self.assertEqual(book.active['A3'].data_type, 's')
        self.assertEqual(book.active['B3'].data_type, 'f')
        self.assertEqual(book.active['B3'].number_format, '0.00%')
        book.close()
        _, result = import_file(data, 'tracking.xlsx')
        self.assertTrue(result['styles']['A1']['bold'])
        self.assertEqual(result['styles']['A1']['align'], 'center')
        self.assertEqual(result['cells']['A2'], '001')
        self.assertEqual(result['kinds']['A2'], 's')
        self.assertEqual(result['kinds']['A3'], 's')
        self.assertEqual(result['numberFormats']['B3'], '0.00%')
        self.assertEqual(result['conditional'], rules)
        self.assertEqual(result['freezeCols'], 1)
        self.assertEqual(result['extraSheets'][0]['cells']['B2'], '35')

    def test_presentation_round_trip(self):
        content = {'slides': [
            {'id': 'intro', 'title': 'Contents', 'subtitle': '',
             'objects': [{'type': 'roundRect', 'x': 4, 'y': 38, 'width': 33, 'height': 20, 'fill': '#2563eb'},
                         {'type': 'text', 'x': 5, 'y': 42, 'text': 'Results', 'bold': True, 'color': '#ffffff',
                          'width': 29.75, 'height': 8, 'actionSlide': 'end', 'align': 'center'}]},
            {'id': 'draft', 'title': 'Draft', 'hidden': True},
            {'id': 'end', 'title': 'Results', 'notes': 'Speaker'}
        ]}
        data = export_file('slide', content)
        deck = Presentation(io.BytesIO(data))
        destination = deck.slides[0].shapes[-1].click_action.target_slide
        self.assertEqual(destination.slide_id, deck.slides[2].slide_id)
        _, result = import_file(data, 'quarter.pptx')
        front, draft, last = result['slides']
        self.assertEqual(front['subtitle'], '')
        self.assertTrue(draft['hidden'])
        shape, link = front['objects']
        self.assertEqual(shape['type'], 'roundRect')
        self.assertEqual(shape['fill'].lower(), '#2563eb')
        self.assertEqual(link['text'], 'Results')
        self.assertAlmostEqual(link['width'], 29.75, places=4)
        self.assertEqual(link['actionSlide'], last['id'])
        self.assertTrue(link['bold'])
        self.assertEqual(last['notes'], 'Speaker')

    def test_branch_state_round_trip(self):
        data = {'layout': 'timeline', 'nodes': [
            {'id': 'root', 'parent': None, 'label': 'Map'},
            {'id': 'start', 'parent': 'root', 'label': 'Plan', 'branchOrder': 1, 'task': 'doing'},
            {'id': 'check', 'parent': 'root', 'label': 'Review', 'branchOrder': 0, 'task': 'done'}]}
        payload = export_file('mind', data)
        self.assertEqual(import_file(payload, 'tasks.json'), ('mind', data))
