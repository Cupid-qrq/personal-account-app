"""A category change is scoped to selected expenses in one ledger revision."""

import unittest

from backend import history, preferences
from tests import test_atlas


class BulkCategoryTests(unittest.TestCase):
    def setUp(self):
        case = test_atlas.LedgerTests()
        case.setUp()
        self.addCleanup(case.tearDown)
        self.client = case.client
        self.version = history.revision()

    def change(self, ids, **kwargs):
        body = {
            'revision': self.version,
            'ids': ids,
            'category': '日常',
            'subcategory': '交通',
            **kwargs,
        }
        return self.client.post('/api/transactions/classify', json=body)

    def test_single_history_item_unchanged_totals_and_restore(self):
        preferences.set_budget('2026-09', 1234)
        before = self.client.get('/api/annual?year=2026').json()
        res = self.change(['001', '003'])
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()['changed'], 2)
        version = res.json()['revision']
        changes = self.client.get('/api/history/' + version + '/changes').json()['changes']
        self.assertEqual({c['id'] for c in changes}, {'001', '003'})
        self.assertEqual({f['field'] for c in changes for f in c['fields']}, {'分类', '二级分类'})
        after = self.client.get('/api/annual?year=2026').json()
        self.assertEqual(before['metrics'], after['metrics'])
        self.assertEqual(before['daily'], after['daily'])
        self.assertEqual(history.list_history()[0]['kind'], 'classify')
        self.assertEqual(self.change(['002']).status_code, 409)
        restored = self.client.post(
            '/api/history/' + self.version + '/restore', json={'revision': version}
        )
        self.assertEqual(restored.status_code, 200)
        self.assertEqual(self.client.get('/api/annual?year=2026').json()['series'], before['series'])

    def test_invalid_mixed_groups_noop_and_missing_records_are_atomic(self):
        for ids, fields in [
            ([], {}),
            (['001', '001'], {}),
            (['001', 'gone'], {}),
            (['001', '004'], {}),
            (['001'], {'subcategory': '外卖'}),
            (['001'], {'amount': 0}),
            (['001'], {'category': '餐饮', 'subcategory': '外卖'}),
        ]:
            with self.subTest(ids=ids, fields=fields):
                self.assertIn(self.change(ids, **fields).status_code, [400, 404, 422])
                self.assertEqual(history.revision(), self.version)

    def test_family_cannot_write(self):
        self.client.post('/api/auth/logout')
        self.assertEqual(self.change(['001', '002']).status_code, 403)
        self.assertEqual(history.revision(), self.version)

    def test_unclassified_and_tagged_counts_follow_current_revision(self):
        r = self.change(['001', '002'], category='餐饮', subcategory='未分类')
        self.assertEqual(r.status_code, 200)
        room = self.client.get('/api/data-room').json()
        self.assertEqual(room['uncategorized'], 2)
        self.assertEqual(room['tagged'], 0)
        self.assertEqual(self.client.get('/api/transactions/001').json()['subcategory'], '未分类')
