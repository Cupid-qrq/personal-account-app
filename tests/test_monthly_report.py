"""PDF and PNG regression checks against temporary family data."""

import re
import unittest
from copy import deepcopy
from io import BytesIO

import pypdfium2 as pdfium
from PIL import Image
from reportlab.pdfbase import pdfmetrics

from backend.monthly_report import (
    HEADING,
    MONTHS,
    SERIF,
    monotone_segments,
    render_monthly_report,
)
from tests import test_atlas


def read_pdf(blob):
    with pdfium.PdfDocument(blob) as document:
        return [(page.get_size(), page.get_textpage().get_text_bounded()) for page in document]


def compact(text):
    return re.sub(r'\s+', '', text)


class MonthlyReportTests(unittest.TestCase):
    def setUp(self):
        fixture = test_atlas.LedgerTests()
        fixture.setUp(login=False)
        self.addCleanup(fixture.tearDown)
        self.client = fixture.client
        self.data = self.client.get('/api/summary?month=2026-10').json()

    def test_family_downloads_and_wrong_month(self):
        response = self.client.get('/api/export/monthly/2026-10.pdf')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers['content-type'], 'application/pdf')
        self.assertIn('attachment;', response.headers['content-disposition'])
        [(size, text)] = read_pdf(response.content)
        self.assertAlmostEqual(size[0], 595.3, places=0)
        self.assertAlmostEqual(size[1], 841.9, places=0)
        for detail in (
            '十月的生活账本',
            '本月收入',
            '¥3,000.00',
            '¥200.00',
            '最高支出日',
            '近月收支',
            '账本里的小发现',
        ):
            self.assertIn(detail, compact(text))
        image = self.client.get('/api/export/monthly/2026-10.png')
        self.assertEqual(image.headers['content-type'], 'image/png')
        with Image.open(BytesIO(image.content)) as png:
            png.verify()
            self.assertGreaterEqual(png.width, 1600)
        with Image.open(BytesIO(image.content)) as png:
            self.assertEqual(png.convert('RGB').getpixel((0, 0)), (250, 249, 246))
        self.assertEqual(self.client.get('/api/export/monthly/2001-05.pdf').status_code, 404)
        self.assertEqual(self.client.get('/api/export/monthly/2026-10.jpg').status_code, 422)

    def test_pagination_and_no_missing_categories_or_note(self):
        data = deepcopy(self.data)
        names = ['分类' + str(i) + '消费与生活记录' * (8 if i == 0 else 1) for i in range(16)]
        data['categories'] = [dict(name=n, share=6.25, amount=12.5, records=1) for n in names]
        data['review'] = {'note': ('第一个段落。\n' + '家庭生活与旅行记录。' * 70 + '\n最后一行。')}
        pages = read_pdf(render_monthly_report(data, 'pdf'))
        self.assertGreater(len(pages), 1)
        content = compact(''.join(text for _, text in pages))
        for item in [*names, '第一个段落。', '最后一行。', '其余12类']:
            self.assertIn(compact(item), content)
        for _, text in pages:
            self.assertIn('Ledger Atlas', text)
        with Image.open(BytesIO(render_monthly_report(data, 'png'))) as png:
            self.assertGreater(png.height, 2 * png.width)
            self.assertLessEqual(png.height, 14001)

    def test_no_spend_no_budget_and_large_whitespace(self):
        self.data.update(
            categories=[], daily=[], budget=None, trend=[], review={'note': '\n' * 798 + '完'}
        )
        self.data['metrics'].update(expense=0, expense_change=None, balance=3000, daily_average=0)
        pages = read_pdf(render_monthly_report(self.data, 'pdf'))
        self.assertEqual(len(pages), 1)
        text = compact(pages[0][1])
        for expected in ('本期没有支出记录', '未设置预算', '本月手记', '完'):
            self.assertIn(expected, text)
        self.assertNotIn('最高支出日', text)

    def test_daily_curve_preserves_points_without_overshooting(self):
        points = [(0, 0), (1, 20), (2, 3), (3, 3), (4, 90), (5, 0)]
        curves = monotone_segments(points)
        self.assertEqual(len(curves), len(points) - 1)
        for start, end, curve in zip(points, points[1:], curves):
            self.assertEqual(curve[-2:], end)
            self.assertLessEqual(start[0], curve[0])
            self.assertLessEqual(curve[0], curve[2])
            self.assertLessEqual(curve[2], end[0])
            for i in range(21):
                t = i / 20
                y = (
                    (1 - t) ** 3 * start[1]
                    + 3 * (1 - t) ** 2 * t * curve[1]
                    + 3 * (1 - t) * t * t * curve[3]
                    + t**3 * end[1]
                )
                self.assertGreaterEqual(y, min(start[1], end[1]) - 1e-10)
                self.assertLessEqual(y, max(start[1], end[1]) + 1e-10)

    def test_embedded_heading_glyphs_cover_every_month_and_section(self):
        render_monthly_report(self.data, 'pdf')
        texts = {
            SERIF: ''.join(f'{month}月的生活账本' for month in MONTHS),
            HEADING: '消费的日常节奏钱花在了哪里账本里的小发现近月收支本月手记分类明细（续）',
        }
        for font, text in texts.items():
            cmap = pdfmetrics.getFont(font).face.charToGlyph
            missing = [char for char in set(text) if not cmap.get(ord(char))]
            self.assertFalse(missing, f'{font} is missing {missing}')
