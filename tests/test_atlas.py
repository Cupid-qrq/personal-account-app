"""Business/API regression tests. All writes use a temporary ledger."""

import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import pandas as pd
from fastapi.testclient import TestClient

from backend import accounts, api, ingest, preferences
from backend.analytics import summary
from backend.imports import preview_import

CSV = 'ID,时间,分类,二级分类,类型,金额,备注\n001,2026-09-08 12:00:00,餐饮,外卖,支出,100,午饭\n002,2026-09-20 12:00:00,餐饮,外卖,支出,900,聚会\n003,2026-10-08 12:00:00,日常,学习,支出,200,书\n004,2026-10-09 12:00:00,生活费,,收入,3000,生活费\n'


class LedgerTests(unittest.TestCase):
    def setUp(self, login=True):
        scratch = Path(__file__).resolve().parents[1] / 'output' / 'test-ledgers'
        if scratch.drive.casefold() == 'c:':
            self.skipTest('requires the project to be on a non-C drive')
        scratch.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=scratch)
        root = Path(self.temp.name)
        self.stack = ExitStack()
        origin = root / 'origin'
        origin.mkdir()
        (origin / 'seed.csv').write_text(CSV, encoding='utf-8')
        for module, key, value in [
            (ingest, 'ORIGIN_DIR', origin),
            (api, 'ORIGIN_DIR', origin),
            (ingest, 'ATLAS_PROCESSED_DIR', root / 'processed_atlas'),
            (ingest, 'ATLAS_ARCHIVE_DIR', root / 'archive_atlas'),
            (ingest, 'DB_FILE', root / 'processed_atlas' / 'ledger_atlas.sqlite3'),
            (ingest, 'MANIFEST_FILE', root / 'processed_atlas' / 'dataset_manifest.json'),
            (preferences, 'SETTINGS_FILE', root / 'settings.json'),
            (accounts, 'ACCOUNT_FILE', root / 'test.accounts.json'),
            (accounts, '_sessions', {}),
            (api, 'ADMIN_TOKEN', ''),
            (api, '_frame', None),
            (api, '_stamp', None),
        ]:
            self.stack.enter_context(patch.object(module, key, value))
        ingest.rebuild()
        self.client = TestClient(api.app)
        if login:
            self.assertEqual(
                self.client.post('/api/auth/setup', json={'password': 'test-password'}).status_code, 200
            )

    def tearDown(self):
        self.client.close()
        self.stack.close()
        self.temp.cleanup()

    def test_partial_comparison_uses_same_calendar_days(self):
        data = self.client.get('/api/summary?month=2026-10').json()
        self.assertEqual(data['metrics']['expense_change'], 100)
        self.assertEqual(data['comparison']['expense'], 100)
        self.assertEqual(data['coverage']['observed_days'], 9)
        self.assertEqual(len(data['daily']), 9)
        self.assertEqual(data['daily'][0]['amount'], 0)

    def test_missing_previous_month_has_no_fake_percentage(self):
        frame = ingest.load_master()
        frame = frame[frame['月份'] == '2026-10']
        self.assertIsNone(summary(frame)['metrics']['expense_change'])

    def test_empty_summary_has_stable_metrics(self):
        data = summary(ingest.load_master().iloc[0:0])
        self.assertIsNone(data['month'])
        self.assertEqual(data['metrics']['expense'], 0)

    def test_preview_does_not_write_and_preserves_leading_zero_id(self):
        before = list(api.ORIGIN_DIR.iterdir())
        response = self.client.post(
            '/api/import/preview', files={'file': ('test.csv', CSV.encode(), 'text/csv')}
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['existing_rows'], 4)
        self.assertEqual(response.json()['new_rows'], 0)
        self.assertEqual(list(api.ORIGIN_DIR.iterdir()), before)
        self.assertEqual(ingest.load_master().iloc[0]['ID'], '001')

    def test_reimport_is_idempotent_and_updates_matching_id(self):
        updated = CSV.replace('支出,200,书', '支出,250,书')
        for _ in range(2):
            response = self.client.post(
                '/api/import', files={'file': ('update.csv', updated.encode(), 'text/csv')}
            )
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()['manifest']['rows'], 4)
        self.assertEqual(
            self.client.get('/api/summary?month=2026-10').json()['metrics']['expense'], 250
        )

    def test_invalid_file_never_enters_sources(self):
        before = list(api.ORIGIN_DIR.iterdir())
        invalid = CSV.replace('支出,200', '支出,not-money')
        preview = self.client.post('/api/import/preview', files={'file': ('bad.csv', invalid.encode())})
        self.assertFalse(preview.json()['valid'])
        response = self.client.post('/api/import', files={'file': ('bad.csv', invalid.encode())})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(list(api.ORIGIN_DIR.iterdir()), before)

    def test_import_correction_can_move_date_backwards(self):
        updated = CSV.replace('2026-10-08 12:00:00', '2026-10-02 12:00:00').replace(
            '支出,200,书', '支出,275,改正日期'
        )
        response = self.client.post('/api/import', files={'file': ('correction.csv', updated.encode())})
        self.assertEqual(response.status_code, 200)
        row = ingest.load_master().set_index('ID').loc['003']
        self.assertEqual(row['时间'].day, 2)
        self.assertEqual(row['金额'], 275)

    def test_successive_imports_keep_latest_correction(self):
        for amount in [250, 230, 210]:
            updated = CSV.replace('支出,200,书', f'支出,{amount},书')
            self.assertEqual(
                self.client.post(
                    '/api/import', files={'file': ('update.csv', updated.encode())}
                ).status_code,
                200,
            )
        self.assertEqual(
            self.client.get('/api/summary?month=2026-10').json()['metrics']['expense'], 210
        )

    def test_missing_columns_and_unsupported_extension(self):
        for name, value in [('missing.csv', b'x,y\n1,2'), ('bad.txt', CSV.encode())]:
            self.assertEqual(
                self.client.post('/api/import/preview', files={'file': (name, value)}).status_code, 400
            )

    def test_confirm_writes_current_master_month_archives_and_original_filename(self):
        updated = CSV.replace('2026-10-', '2026-11-')
        files = {'file': ('十一月补充.csv', updated.encode('utf-8-sig'))}
        before = self.client.post('/api/import/preview', files=files).json()
        self.assertEqual(before['months'], ['2026-09', '2026-11'])
        self.assertFalse((ingest.ATLAS_ARCHIVE_DIR / '2026-11.csv').exists())
        result = self.client.post(
            '/api/import', files=files, headers={'X-Ledger-Revision': before['revision']}
        ).json()
        self.assertEqual(result['updated_rows'], 2)
        self.assertEqual(result['unchanged_rows'], 2)
        self.assertEqual(result['manifest']['source_files'][-1]['display_name'], '十一月补充.csv')
        self.assertEqual(
            (ingest.ORIGIN_DIR / result['stored_as']).read_bytes(), updated.encode('utf-8-sig')
        )
        month = pd.read_csv(ingest.ATLAS_ARCHIVE_DIR / '2026-11.csv', dtype=str)
        self.assertEqual(list(month['ID']), ['003', '004'])
        self.assertFalse((ingest.ATLAS_ARCHIVE_DIR / '2026-10.csv').exists())
        self.assertEqual(
            ingest._sha256(ingest.ATLAS_PROCESSED_DIR / 'ledger_atlas.csv'),
            result['manifest']['master_sha256'],
        )
        self.assertEqual(
            self.client.post('/api/import', files=files).json()['revision'], result['revision']
        )

    def test_pending_source_requires_previewed_bytes_and_consumes_it_only_once(self):
        source = ingest.ORIGIN_DIR / '十月补充.csv'
        source.write_bytes(CSV.replace('支出,200', '支出,245').encode())
        room = self.client.get('/api/data-room').json()
        self.assertEqual([f['name'] for f in room['pending_sources']], [source.name])
        form = {'source': source.name}
        preview = self.client.post('/api/import/preview', data=form).json()
        self.assertEqual(preview['updated_rows'], 1)
        self.assertEqual(ingest.load_master().set_index('ID').loc['003', '金额'], 200)
        form['sha256'] = preview['sha256']
        source.write_bytes(source.read_bytes().replace(b'245', b'246'))
        self.assertEqual(self.client.post('/api/import', data=form).status_code, 409)
        form['sha256'] = self.client.post('/api/import/preview', data={'source': source.name}).json()[
            'sha256'
        ]
        response = self.client.post('/api/import', data=form)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.client.get('/api/data-room').json()['pending_sources'], [])
        self.assertEqual(sorted(p.name for p in ingest.ORIGIN_DIR.iterdir()), ['seed.csv', source.name])
        self.assertEqual(ingest.load_master().set_index('ID').loc['003', '金额'], 246)
        self.assertEqual(
            self.client.post('/api/import/preview', data={'source': '../seed.csv'}).status_code, 400
        )
        self.client.post('/api/auth/logout')
        self.assertNotIn('pending_sources', self.client.get('/api/data-room').json())
        self.assertEqual(
            self.client.post('/api/import/preview', data={'source': source.name}).status_code, 403
        )

    def test_mixed_valid_date_formats_all_survive_preview_and_import(self):
        content = CSV.replace('2026-10-08 12:00:00', '2026-10-08')
        preview = self.client.post(
            '/api/import/preview', files={'file': ('export.csv', content.encode())}
        ).json()
        self.assertTrue(preview['valid'])
        self.assertEqual(preview['unique_rows'], 4)
        self.assertEqual(preview['duplicate_rows'], 0)

    def test_reimport_of_baseline_keeps_matching_master_checksum(self):
        master = ingest.ATLAS_PROCESSED_DIR / 'ledger_atlas.csv'
        baseline_bytes = master.read_bytes()
        response = self.client.post('/api/import', files={'file': ('seed.csv', CSV.encode())}).json()
        self.assertEqual(response['unchanged_rows'], 4)
        self.assertEqual(master.read_bytes(), baseline_bytes)
        self.assertEqual(ingest._sha256(master), response['manifest']['master_sha256'])

    def test_old_source_cannot_revert_later_manual_amount_and_note(self):
        edited = self.client.put(
            '/api/transactions/003',
            json={
                'revision': self.client.get('/api/summary').json()['revision'],
                'date': '2026-10-08',
                'amount': '207.25',
                'category': '日常',
                'subcategory': '学习',
                'type': '支出',
                'note': '人工核对',
            },
        )
        self.assertEqual(edited.status_code, 200, edited.text)
        files = [
            (ingest.ORIGIN_DIR / 'seed.csv').read_bytes(),
            CSV.replace(',200,', ',200.00,').encode(),
        ]
        for content in files:
            upload = {'file': ('重新导出.csv', content)}
            preview = self.client.post('/api/import/preview', files=upload).json()
            self.assertEqual(preview['updated_rows'], 0)
            result = self.client.post('/api/import', files=upload).json()
            self.assertEqual(result['revision'], edited.json()['revision'])
            row = ingest.load_master().set_index('ID').loc['003']
            self.assertEqual((row['金额'], row['备注']), (207.25, '人工核对'))

    def test_budget_persistence_bounds_and_removal(self):
        self.assertEqual(
            self.client.put('/api/budgets/2026-10', json={'amount': 2500}).status_code, 200
        )
        self.assertEqual(self.client.get('/api/summary?month=2026-10').json()['budget'], 2500)
        self.assertEqual(self.client.put('/api/budgets/2026-10', json={'amount': -1}).status_code, 422)
        self.assertEqual(self.client.put('/api/budgets/2026-13', json={'amount': 10}).status_code, 400)
        self.client.put('/api/budgets/2026-10', json={'amount': None})
        self.assertEqual(preferences.get_budget('2026-10'), 3000)

    def test_token_guards_preview_import_and_budget(self):
        with patch.object(api, 'ADMIN_TOKEN', 'test-token'):
            self.assertTrue(self.client.get('/api/health').json()['auth_required'])
            self.assertEqual(
                self.client.post(
                    '/api/import/preview', files={'file': ('test.csv', CSV.encode())}
                ).status_code,
                401,
            )
            self.assertEqual(
                self.client.post('/api/import', files={'file': ('test.csv', CSV.encode())}).status_code,
                401,
            )
            self.assertEqual(
                self.client.put('/api/budgets/2026-10', json={'amount': 100}).status_code, 401
            )
            self.assertEqual(
                self.client.put(
                    '/api/budgets/2026-10',
                    json={'amount': 100},
                    headers={'X-Admin-Token': 'test-token'},
                ).status_code,
                200,
            )

    def test_transfer_or_non_finite_amount_is_rejected(self):
        frame = ingest.load_master()
        for bad in [CSV.replace('支出,200', '转账,200'), CSV.replace('支出,200', '支出,inf')]:
            self.assertFalse(preview_import(bad.encode(), '.csv', frame)['valid'])

    def test_month_review_persists_without_overwriting_budget(self):
        preferences.set_budget('2026-10', 3000)
        response = self.client.put(
            '/api/reviews/2026-10', json={'note': '  添置了书本。\n一起打球。  ', 'status': 'auto'}
        )
        self.assertEqual(response.status_code, 200)
        result = self.client.get('/api/summary?month=2026-10').json()
        self.assertEqual(result['review']['note'], '添置了书本。\n一起打球。')
        self.assertEqual(result['budget'], 3000)
        preferences.set_budget('2026-10', 2800)
        self.assertEqual(preferences.get_reviews()['2026-10']['note'], result['review']['note'])

    def test_explicit_month_close_changes_statistics(self):
        self.client.put('/api/reviews/2026-10', json={'note': '', 'status': 'closed'})
        result = self.client.get('/api/summary?month=2026-10').json()
        self.assertFalse(result['coverage']['is_partial'])
        self.assertEqual(result['coverage']['observed_days'], 31)
        self.assertEqual(result['comparison']['expense'], 1000)
        self.assertEqual(result['metrics']['expense_change'], -80)
        self.assertEqual(len(self.client.get('/api/patterns?month=2026-10').json()['daily']), 31)
        self.client.put('/api/reviews/2026-10', json={'note': '', 'status': 'auto'})
        self.assertEqual(
            self.client.get('/api/summary?month=2026-10').json()['coverage']['observed_days'], 9
        )

    def test_historical_month_can_be_marked_in_progress(self):
        self.client.put('/api/reviews/2026-09', json={'status': 'in_progress'})
        result = self.client.get('/api/summary?month=2026-09').json()
        self.assertTrue(result['coverage']['is_partial'])
        self.assertEqual(result['coverage']['observed_days'], 20)

    def test_incomplete_comparison_month_suppresses_percentage(self):
        self.client.put('/api/reviews/2026-09', json={'status': 'in_progress'})
        self.client.put('/api/reviews/2026-10', json={'status': 'closed'})
        result = self.client.get('/api/summary?month=2026-10').json()
        self.assertFalse(result['comparison']['available'])
        self.assertIsNone(result['metrics']['expense_change'])

    def test_in_progress_comparison_uses_coverage_before_date_filter(self):
        self.client.put('/api/reviews/2026-09', json={'status': 'in_progress'})
        result = self.client.get('/api/summary?month=2026-10').json()
        # September is recorded through day 20, even if its first-nine-day
        # window contains no transaction exactly on day 9.
        self.assertTrue(result['comparison']['available'])
        self.assertEqual(result['comparison']['expense'], 100)
        self.assertEqual(result['metrics']['expense_change'], 100)

    def test_review_validation_and_write_protection(self):
        self.assertEqual(
            self.client.put('/api/reviews/2026-10', json={'note': '字' * 801}).status_code, 422
        )
        self.assertEqual(
            self.client.put('/api/reviews/2026-10', json={'status': 'invalid'}).status_code, 422
        )
        self.assertEqual(self.client.put('/api/reviews/2099-01', json={'note': ''}).status_code, 404)
        with patch.object(api, 'ADMIN_TOKEN', 'test-token'):
            self.assertEqual(
                self.client.put('/api/reviews/2026-10', json={'note': ''}).status_code, 401
            )

    def test_import_preview_reports_actual_field_changes(self):
        updated = CSV.replace('支出,200,书', '支出,250,新书')
        result = preview_import(updated.encode(), '.csv', ingest.load_master())
        self.assertEqual(result['updated_rows'], 1)
        self.assertEqual(result['unchanged_rows'], 3)
        fields = {item['field']: item for item in result['changes'][0]['fields']}
        self.assertEqual(fields['金额'], {'field': '金额', 'before': '200.00', 'after': '250.00'})
        self.assertEqual(fields['备注']['after'], '新书')
        self.assertEqual(ingest.load_master().set_index('ID').loc['003']['金额'], 200)

    def test_unchanged_import_has_no_false_changes(self):
        result = preview_import(CSV.encode(), '.csv', ingest.load_master())
        self.assertEqual(result['updated_rows'], 0)
        self.assertEqual(result['unchanged_rows'], 4)
        self.assertEqual(result['changes'], [])


if __name__ == '__main__':
    unittest.main()
