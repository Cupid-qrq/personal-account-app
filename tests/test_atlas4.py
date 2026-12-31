"""End-to-end contracts for the calendar-year, search and manual entry workflows."""

import unittest
from datetime import date
from io import BytesIO

import pandas as pd
import pypdfium2 as pdfium
from PIL import Image

from backend import history, ingest
from backend.analytics import default_month, summary
from backend.comparison import compare_months
from tests import test_atlas as fixtures


class AtlasFour(unittest.TestCase):
    setUp = fixtures.LedgerTests.setUp
    tearDown = fixtures.LedgerTests.tearDown

    def body(self, **fields):
        return {
            "revision": history.revision(),
            "date": "2026-10-12",
            "type": "支出",
            "time": "14:08:00",
            "category": "餐饮",
            "subcategory": "咖啡",
            "amount": "18.29",
            "tags": "自己记的",
            **fields,
        }

    def create(self, **values):
        result = self.client.post("/api/transactions", json=self.body(**values))
        self.assertEqual(result.status_code, 201, result.text)
        return result.json()

    def test_open_month_does_not_jump_ahead(self):
        months = ["2026-11", "2026-12", "2027-01"]
        self.assertEqual(default_month(months, date(2026, 12, 31)), "2026-12")
        self.assertEqual(default_month(months, date(2027, 1, 1)), "2027-01")
        self.assertEqual(default_month(months, date(2025, 1, 1)), "2026-11")
        self.assertIsNone(default_month([]))

    def test_history_matches_individual_months_including_gaps_and_leap_day(self):
        rows = ingest.load_master()
        dates = pd.to_datetime(['2024-02-01', '2024-02-29', '2024-03-12', '2024-05-01'])
        rows['时间'] = dates
        rows['日期'] = dates.strftime('%Y-%m-%d')
        rows['月份'] = dates.strftime('%Y-%m')
        rows['金额'] = [13.10, 12.57, 88.13, 16.52]
        reviews = {'2024-03': {'status': 'in_progress'}}
        result = compare_months(rows, '2024-03', '2024-02', 'same_days', reviews)
        self.assertEqual(result['history'][0]['days'], 29)
        self.assertTrue(result['history'][2]['missing'])
        self.assertEqual(result['days'], 12)
        self.assertEqual(sum(round(100 * r['delta']) for r in result['changes']), 7503)
        for row in result['history']:
            if row['missing']:
                continue
            data = summary(rows, row['month'], reviews)
            for key, value in data['metrics'].items():
                self.assertEqual(row[key], value, (key, row['month']))

    def test_year_isolation_totals_drilldown_and_previous_curve(self):
        self.create(date="2098-01-01", amount="160.00")
        api = self.client
        view = api.get('/api/summary').json()
        self.assertEqual(view['month'], '2026-10')
        self.assertEqual(view['previous_daily'][-1]['cumulative'], 100)
        self.assertEqual(len(view['previous_daily']), 9)
        self.assertEqual(view['metrics']['median'], 200)
        self.assertEqual(view['income_categories'][0]['name'], '生活费')
        year = api.get('/api/annual?year=2026').json()
        metrics = year['metrics']
        self.assertEqual(
            (metrics['income'], metrics['expense'], metrics['balance']), (3000, 1200, 1800)
        )
        self.assertEqual(metrics['records'], 4)
        self.assertEqual(metrics['median'], 200)
        self.assertEqual(metrics['complete_months'], 1)
        self.assertEqual(metrics['observed_days'], 39)
        self.assertEqual(metrics['expense_days'], 3)
        self.assertEqual(metrics['within_budget'], 1)
        self.assertEqual(metrics['recorded_months'], 2)
        self.assertEqual(metrics['budget'], 6000)
        self.assertEqual(sum(m['amount'] for m in year['breakdown']), 1200)
        self.assertEqual(sum(m['amount'] for m in year['series'] if m['type'] == '支出'), 1200)
        self.assertEqual(sum(m['records'] for m in year['series']), 4)
        self.assertEqual(
            [r['month'] for r in year['series'] if r['subcategory'] == '外卖'], ['2026-09']
        )
        self.assertEqual(sum(q['balance'] for q in year['quarters']), 1800)
        self.assertTrue(year['months'][0]['missing'])
        self.assertNotIn('expense', year['months'][0])
        self.assertEqual(year['largest'][0]['id'], '002')
        for scope, n in [('month', 2), ('year', 4), ('all', 5)]:
            self.assertEqual(len(api.get('/api/transactions?scope=' + scope).json()['rows']), n)
        self.assertEqual(api.get('/api/transactions?scope=random').status_code, 422)
        self.assertEqual(api.get('/api/annual?year=2001').status_code, 404)
        self.assertIsNone(api.get('/api/annual?year=2098').json()['metrics']['saving_rate'])

    def test_manual_entry_stale_duplicate_remove_and_restore(self):
        first = self.body()
        created = self.create()
        self.assertEqual(self.client.post('/api/transactions', json=first).status_code, 409)
        remove = '/api/transactions/' + created['id'] + '/remove'
        row = self.client.get('/api/transactions/' + created['id']).json()
        self.assertEqual(row['date'], '2026-10-12 14:08:00')
        self.assertEqual(row['amount'], 18.29)
        self.assertEqual(self.client.get('/api/annual?year=2026').json()['metrics']['expense'], 1218.29)
        self.assertEqual(
            self.client.post(remove, json={'revision': first['revision']}).status_code, 409
        )
        self.assertEqual(
            self.client.post(remove, json={'revision': created['revision']}).status_code, 200
        )
        self.assertEqual(len(ingest.load_master()), 4)
        self.assertEqual(
            self.client.post(
                f"/api/history/{created['revision']}/restore", json={'revision': history.revision()}
            ).status_code,
            200,
        )
        self.assertEqual(len(ingest.load_master()), 5)
        self.assertEqual(len(pd.read_csv(ingest.ATLAS_ARCHIVE_DIR / '2026-10.csv')), 3)
        self.assertEqual(len(pd.read_csv(ingest.ATLAS_PROCESSED_DIR / 'ledger_atlas.csv')), 5)

    def test_custom_category_and_local_annotations(self):
        created = self.create(category="爱好", subcategory="陶艺", custom_category=True)
        self.assertIn('陶艺', self.client.get('/api/categories').json()['expense']['爱好'])
        raw = (
            'ID,时间,分类,二级分类,类型,金额,标签,记账者\n'
            f"{created['id']},2026-10-12 14:08:00,爱好,陶艺,支出,18.29,,Cupid\n"
            'a,2026-10-13,餐饮,COFFEE,支出,18,,\n'
            'b,2026-10-13,工资,,收入,500,,\n'
            'c,2026-10-13,通勤,地铁,支出,3,,\n'
        )
        files = {'file': ('new.csv', raw.encode())}
        preview = self.client.post('/api/import/preview', files=files).json()
        self.assertEqual(preview['retained_tags'], 1)
        self.assertEqual(preview['updated_rows'], 0)
        self.assertEqual(self.client.post('/api/import', files=files).status_code, 200)
        current = ingest.load_master().set_index('ID')
        self.assertEqual(current.loc[created['id'], '标签'], '自己记的')
        self.assertEqual(current.loc['a', '二级分类'], '咖啡')
        self.assertEqual(current.loc['b', '分类'], '工资')
        self.assertEqual(current.loc['c', '二级分类'], '地铁')

    def test_mutations_require_login_and_valid_input(self):
        for kw in [{'amount': '1.001'}, {'time': '25:00'}, {'time': '00:00:00Z'}]:
            self.assertEqual(
                self.client.post('/api/transactions', json=self.body(**kw)).status_code, 422
            )
        self.client.post('/api/auth/logout')
        self.assertEqual(self.client.post('/api/transactions', json=self.body()).status_code, 403)
        self.assertEqual(
            self.client.post(
                '/api/transactions/001/remove', json={'revision': history.revision()}
            ).status_code,
            403,
        )

    def test_annual_statement_is_readable_and_does_not_include_private_notes(self):
        self.create(note='这行备注不应该出现在年度报表', amount='11.50')
        self.client.post('/api/auth/logout')
        result = self.client.get('/api/export/annual/2026.pdf')
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.headers['content-type'], 'application/pdf')
        with pdfium.PdfDocument(result.content) as doc:
            self.assertEqual(len(doc), 2)
            pages = [p.get_textpage().get_text_bounded() for p in doc]
            self.assertIn('年度回顾', pages[0])
            self.assertIn('¥1,211.50', pages[0])
            self.assertIn('¥1,788.50', pages[1])
            self.assertIn('无记录', pages[1])
            self.assertIn('全年支出日历', pages[1])
            self.assertNotIn('这行备注', ''.join(pages))
        with Image.open(BytesIO(self.client.get('/api/export/annual/2026.png').content)) as png:
            self.assertGreater(png.height, png.width * 2)
            self.assertGreaterEqual(png.width, 1600)
            png.verify()
        self.assertEqual(self.client.get('/api/export/annual/2025.pdf').status_code, 404)
        self.assertEqual(self.client.get('/api/export/annual/2026.xls').status_code, 422)

    def test_import_preview_rejects_unsupported_values_before_changes(self):
        for value, stamp in [
            ('1.005', '2026-01-01'),
            ('Infinity', '2026-10-02'),
            ('3', '2120-02-15'),
            ('1.20', 'invalid'),
        ]:
            raw = f'ID,时间,分类,类型,金额\na,{stamp},其它,支出,{value}'
            files = {'file': ('source.csv', raw.encode())}
            preview = self.client.post('/api/import/preview', files=files).json()
            self.assertFalse(preview['valid'])
            self.assertEqual(preview['issue_count'], 1)
            self.assertEqual(self.client.post('/api/import', files=files).status_code, 400)
        self.assertEqual(len(ingest.load_master()), 4)

    def test_empty_ledger_reopens_with_first_entry(self):
        for idx in ['001', '002', '003', '004']:
            response = self.client.post(
                f'/api/transactions/{idx}/remove', json={'revision': history.revision()}
            )
            self.assertEqual(response.status_code, 200)
        self.assertIsNone(self.client.get('/api/summary').json()['month'])
        self.assertEqual(self.client.get('/api/annual?year=2026').status_code, 404)
        self.create()
        self.assertEqual(self.client.get('/api/summary').json()['metrics']['expense'], 18.29)
