"""Use disposable ledgers for edits, rollback, concurrency and fault injection."""

import subprocess
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from backend import api, history, ingest, preferences
from tests import test_atlas as fixtures

CSV = fixtures.CSV


class ReliabilityTests(unittest.TestCase):
    setUp = fixtures.LedgerTests.setUp
    tearDown = fixtures.LedgerTests.tearDown

    def body(self, **changes):
        row = next(
            r
            for r in self.client.get('/api/transactions?month=2026-10').json()['rows']
            if r['id'] == '003'
        )
        value = {
            k: row.get(k, '')
            for k in ['revision', 'type', 'category', 'subcategory', 'note', 'account', 'book', 'tags']
        }
        value.update(date=row['date'][:10], amount=str(row['amount']))
        value.update(changes)
        return value

    def test_edit_preserves_source_id_hidden_fields_and_time(self):
        origin_before = (ingest.ORIGIN_DIR / 'seed.csv').read_bytes()
        response = self.client.put(
            '/api/transactions/003',
            json=self.body(
                amount='201.25', note='修改备注', category='其它', subcategory='医疗', book='生活'
            ),
        )
        self.assertEqual(response.status_code, 200, response.text)
        row = ingest.load_master().set_index('ID').loc['003']
        self.assertEqual(row['金额'], 201.25)
        self.assertEqual(row['备注'], '修改备注')
        self.assertEqual(row['账本'], '生活')
        self.assertEqual(row['时间'].hour, 12)
        self.assertEqual((ingest.ORIGIN_DIR / 'seed.csv').read_bytes(), origin_before)
        self.assertEqual(len(history.list_history()), 2)
        self.assertEqual(
            self.client.get('/api/summary?month=2026-10').json()['metrics']['expense'], 201.25
        )

    def test_stale_edit_and_stale_import_are_rejected(self):
        stale = self.body()
        self.client.put('/api/transactions/003', json={**stale, 'amount': '230.15'})
        self.assertEqual(
            self.client.put('/api/transactions/003', json={**stale, 'amount': '245.25'}).status_code,
            409,
        )
        result = self.client.post(
            '/api/import',
            files={'file': ('update.csv', CSV.encode())},
            headers={'X-Ledger-Revision': stale['revision']},
        )
        self.assertEqual(result.status_code, 409)
        self.assertEqual(ingest.load_master().set_index('ID').loc['003']['金额'], 230.15)

    def test_write_protection_on_edit_and_restore(self):
        body = self.body()
        with patch.object(api, 'ADMIN_TOKEN', 'secret'):
            self.assertEqual(self.client.put('/api/transactions/003', json=body).status_code, 401)
            self.assertEqual(
                self.client.post('/api/history/x/restore', json={'revision': 'x'}).status_code, 401
            )

    def test_cent_precision_and_category_mismatch_rejected(self):
        for changes in [
            {'amount': '0'},
            {'amount': 'NaN'},
            {'amount': '1.001'},
            {'amount': '-1'},
            {'amount': '10000001'},
            {'date': '2026-02-30'},
        ]:
            self.assertEqual(
                self.client.put('/api/transactions/003', json=self.body(**changes)).status_code, 422
            )
        self.assertEqual(
            self.client.put(
                '/api/transactions/003', json=self.body(category='餐饮', subcategory='学习')
            ).status_code,
            400,
        )
        self.assertIsNone(history.current_revision())

    def test_edit_move_month_and_change_type(self):
        result = self.client.put(
            '/api/transactions/003',
            json=self.body(date='2025-12-31', type='收入', category='红包', subcategory='', note=''),
        )
        self.assertEqual(result.status_code, 200, result.text)
        row = ingest.load_master().set_index('ID').loc['003']
        self.assertEqual(row['月份'], '2025-12')
        self.assertEqual(row['年份'], 2025)
        self.assertEqual(row['二级分类'], '')
        self.assertEqual(self.client.get('/api/summary?month=2026-10').json()['metrics']['expense'], 0)

    def test_failed_transaction_keeps_head_rows_and_history(self):
        self.client.put('/api/transactions/003', json=self.body(amount='201.25'))
        before = history.snapshot()
        original = history.Writer._insert

        def fail_after_insert(store, *args, **kwargs):
            original(store, *args, **kwargs)
            raise OSError('simulated disk failure')

        with patch.object(history.Writer, '_insert', fail_after_insert):
            with self.assertRaises(OSError):
                self.client.put('/api/transactions/003', json=self.body(amount='999.99'))
        after = history.snapshot()
        self.assertEqual(before[2], after[2])
        self.assertTrue(before[0].equals(after[0]))
        self.assertEqual(len(history.list_history()), 2)

    def test_failed_import_has_no_raw_or_ledger_commit(self):
        original = history.Writer.commit

        def fail_after_commit(store, *args, **kwargs):
            original(store, *args, **kwargs)
            raise OSError('simulated commit interruption')

        source_before = list(ingest.ORIGIN_DIR.iterdir())
        with patch.object(history.Writer, 'commit', fail_after_commit):
            with self.assertRaises(OSError):
                self.client.post(
                    '/api/import',
                    files={'file': ('new.csv', CSV.replace('支出,200', '支出,299').encode())},
                )
        self.assertEqual(list(ingest.ORIGIN_DIR.iterdir()), source_before)
        self.assertIsNone(history.current_revision())
        self.assertEqual(ingest.load_master().set_index('ID').loc['003']['金额'], 200)

    def test_concurrent_edits_have_one_winner(self):
        body = self.body()

        def save(amount):
            return self.client.put('/api/transactions/003', json={**body, 'amount': amount}).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = list(pool.map(save, ['210.11', '220.22']))
        self.assertEqual(sorted(statuses), [200, 409])
        self.assertEqual(len(history.list_history()), 2)

    def test_restore_preview_restore_and_rebuild_preserve_recovery(self):
        self.client.put('/api/transactions/003', json=self.body(amount='255.55'))
        baseline = history.list_history()[-1]['revision']
        current = history.revision()
        preview = self.client.get(f'/api/history/{baseline}/preview').json()
        self.assertEqual(preview['revision'], current)
        self.assertEqual(len(preview['changes']), 1)
        result = self.client.post(f'/api/history/{baseline}/restore', json={'revision': current})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(ingest.load_master().set_index('ID').loc['003']['金额'], 200)
        ingest.rebuild()
        self.assertEqual(ingest.load_master().set_index('ID').loc['003']['金额'], 200)
        self.assertEqual(len(history.list_history()), 3)
        self.assertEqual(
            self.client.post(
                f'/api/history/{baseline}/restore', json={'revision': current}
            ).status_code,
            409,
        )

    def test_import_undo_does_not_resurrect_on_rebuild(self):
        self.client.post(
            '/api/import', files={'file': ('update.csv', CSV.replace('支出,200', '支出,255').encode())}
        )
        baseline = history.list_history()[-1]['revision']
        history.restore(baseline, history.revision())
        ingest.rebuild()
        self.assertEqual(ingest.load_master().set_index('ID').loc['003']['金额'], 200)
        self.assertEqual(len(history.list_history()), 3)

    def test_rebuild_preserves_browser_edits_and_csv_exports_current_version(self):
        self.client.put('/api/transactions/003', json=self.body(amount='233.33', note='保留编辑'))
        ingest.rebuild()
        self.assertEqual(ingest.load_master().set_index('ID').loc['003']['备注'], '保留编辑')
        result = self.client.get('/api/export/ledger.csv')
        self.assertIn('保留编辑', result.content.decode('utf-8-sig'))
        self.assertIn('账本', result.content.decode('utf-8-sig').splitlines()[0])
        self.assertIn('233.33', result.text)

    def test_raw_upload_recoverable_if_file_export_is_missing(self):
        content = CSV.replace('支出,200', '支出,244').encode()
        result = self.client.post('/api/import', files={'file': ('update.csv', content)}).json()
        path = ingest.ORIGIN_DIR / result['stored_as']
        path.unlink()
        ingest.rebuild()
        self.assertEqual(path.read_bytes(), content)

    def test_full_change_export_is_not_limited_to_twenty(self):
        content = 'ID,时间,分类,二级分类,类型,金额,备注\n' + ''.join(
            f'N{i},2026-09-01,其它,医疗,支出,{i + 1},新增\n' for i in range(30)
        )
        result = self.client.post('/api/import', files={'file': ('new.csv', content.encode())}).json()
        diff = self.client.get(f"/api/history/{result['revision']}/changes").json()['changes']
        self.assertEqual(len(diff), 30)
        self.assertTrue(all(c['action'] == '新增' for c in diff))

    def test_comparison_matches_days_and_flags_incomplete_full_month(self):
        same = self.client.get('/api/comparison?month=2026-10&against=2026-09').json()
        self.assertEqual(same['days'], 9)
        self.assertEqual(same['previous']['expense'], 100)
        self.assertEqual(same['delta']['expense_percent'], 100)
        full = self.client.get('/api/comparison?month=2026-10&against=2026-09&mode=full').json()
        self.assertFalse(full['comparable'])
        self.assertIsNone(full['delta']['expense_percent'])
        self.assertEqual(full['previous']['expense'], 1000)
        self.client.put('/api/reviews/2026-10', json={'status': 'closed'})
        full = self.client.get('/api/comparison?month=2026-10&against=2026-09&mode=full').json()
        self.assertEqual(full['delta']['expense_percent'], -80)

    def test_comparison_cross_year_gaps_and_budget_history(self):
        self.client.put('/api/transactions/003', json=self.body(date='2025-12-31'))
        preferences.set_budget('2025-12', 1000)
        data = self.client.get('/api/comparison?month=2026-10&against=2025-12').json()
        self.assertTrue(next(r for r in data['history'] if r['month'] == '2026-01')['missing'])
        dec = next(r for r in data['history'] if r['month'] == '2025-12')
        self.assertEqual(dec['budget_remaining'], 800)
        oct_row = next(r for r in data['history'] if r['month'] == '2026-10')
        self.assertEqual(oct_row['budget'], 3000)
        self.assertEqual(
            self.client.get('/api/comparison?month=2099-01&against=2025-12').status_code, 400
        )

    def test_revision_and_snapshot_are_consistent(self):
        self.client.put('/api/transactions/003', json=self.body(amount='211.22'))
        data = self.client.get('/api/summary?month=2026-10').json()
        stored = history.snapshot(data['revision'])
        self.assertEqual(stored[0].set_index('ID').loc['003']['金额'], data['metrics']['expense'])
        self.assertTrue(all(r['revision'] == data['revision'] for r in data['recent']))

    def test_process_exit_before_commit_recovers_previous_snapshot(self):
        self.client.put('/api/transactions/003', json=self.body(amount='210.10'))
        revision = history.revision()
        code = '''
import os, sys
from pathlib import Path
from backend import ingest, history
root = Path(sys.argv[1])
ingest.DB_FILE = root / 'processed_atlas' / 'ledger_atlas.sqlite3'
ingest.ATLAS_PROCESSED_DIR = root / 'processed_atlas'
with history.writer() as store:
    frame = store.frame.copy()
    frame.loc[frame['ID']=='003', '金额'] = 999
    store.commit(frame, 'edit', 'interrupted write')
    os._exit(17)
'''
        result = subprocess.run(
            [sys.executable, '-c', code, str(ingest.ORIGIN_DIR.parent)], capture_output=True, timeout=20
        )
        self.assertEqual(result.returncode, 17, result.stderr)
        self.assertEqual(history.revision(), revision)
        self.assertEqual(ingest.load_master().set_index('ID').loc['003']['金额'], 210.10)
        self.assertEqual(len(history.list_history()), 2)

    def test_short_month_compares_full_previous_month(self):
        body = self.body(date='2026-08-31')
        self.client.put('/api/transactions/003', json=body)
        data = self.client.get('/api/summary?month=2026-09').json()
        self.assertIn('1–31 日', data['insights'][0]['body'])
        self.client.put('/api/reviews/2026-08', json={'status': 'in_progress'})
        self.client.put(
            '/api/transactions/003', json={**body, 'date': '2026-08-30', 'revision': history.revision()}
        )
        self.assertIsNone(
            self.client.get('/api/summary?month=2026-09').json()['metrics']['expense_change']
        )

    def test_edit_preserves_noneditable_raw_columns(self):
        path = ingest.ORIGIN_DIR / 'seed.csv'
        raw = ingest._read_bytes(path.read_bytes(), '.csv')
        extra = {
            '账户2': '原账户',
            '已报销': '否',
            '手续费': 1.25,
            '优惠券': 2.50,
            '记账者': '本人',
            '账单标记': '原标记',
            '账单图片': 'image-ref',
            '关联账单': '001',
        }
        for key, value in extra.items():
            raw[key] = value
        raw.to_csv(path, index=False, encoding='utf-8-sig')
        ingest.rebuild()
        self.client.put('/api/transactions/003', json=self.body(amount='210.25'))
        after = ingest.load_master().set_index('ID').loc['003']
        for key, value in extra.items():
            self.assertEqual(after[key], value)
