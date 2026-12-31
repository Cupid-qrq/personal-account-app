"""Monthly envelopes are independent from ledger versions, reviews and adjacent months."""

import json
import unittest

from backend import preferences
from tests import test_atlas


class BudgetPlanTests(unittest.TestCase):
    def setUp(self):
        case = test_atlas.LedgerTests()
        case.setUp()
        self.addCleanup(case.tearDown)
        self.client = case.client

    def plan(self, month='2026-10'):
        return self.client.get('/api/summary', params={'month': month}).json()

    def put(self, amount, limits, month='2026-10', **extra):
        return self.client.put(
            '/api/budgets/' + month, json={'amount': amount, 'limits': limits, **extra}
        )

    def test_default_state_and_no_writes_on_read(self):
        self.assertEqual(self.plan()['budget'], 3000)
        self.assertEqual(self.plan()['budget_limits'], {})
        self.assertEqual(self.plan()['budget_version'], 'initial')
        self.assertFalse(preferences.SETTINGS_FILE.exists())

    def test_keeps_notes_and_other_months(self):
        preferences.set_review('2026-10', '记录', 'closed')
        self.assertEqual(self.put(800, {'餐饮': 258.5}, '2026-09').status_code, 200)
        result = self.put(1000, {'日常': 67, '餐饮': 333.1})
        self.assertEqual(result.status_code, 200)
        current = self.plan()
        self.assertEqual(current['budget_limits'], {'餐饮': 333.1, '日常': 67})
        self.assertEqual(current['previous_plan'], {'amount': 800, 'limits': {'餐饮': 258.5}})
        self.assertEqual(current['review']['note'], '记录')
        self.assertEqual(self.plan('2026-09')['budget'], 800)
        self.assertEqual(self.client.get('/api/annual?year=2026').json()['metrics']['budget'], 1800)
        self.assertEqual(self.put(None, {}).status_code, 200)
        self.assertEqual(self.plan()['budget_limits'], {})
        self.assertEqual(self.plan()['budget'], 3000)

    def test_exact_cents_bad_inputs_and_no_partial_write(self):
        self.assertEqual(self.put(0.3, {'餐饮': 0.1, '日常': 0.2}).status_code, 200)
        before = preferences.SETTINGS_FILE.read_bytes()
        for amount, limits in [
            (99, {'餐饮': 90, '购物': 9.01}),
            (1, {'': 0.5}),
            (3, {'未存在的分类': 1}),
            (2, {'餐饮': -1}),
            (3.123, {}),
            (2, {'餐饮': 0.001}),
            (5, {'餐饮': 0}),
        ]:
            with self.subTest(amount=amount, limits=limits):
                self.assertIn(self.put(amount, limits).status_code, (400, 422))
                self.assertEqual(preferences.SETTINGS_FILE.read_bytes(), before)

    def test_stale_window_cannot_overwrite_new_plan(self):
        version = self.plan()['budget_version']
        self.assertEqual(self.put(500, {'日常': 125}, version=version).status_code, 200)
        self.assertEqual(self.put(300, {}, version=version).status_code, 409)
        self.assertEqual(self.plan()['budget_limits'], {'日常': 125})
        self.assertEqual(self.plan()['budget'], 500)

    def test_existing_client_keeps_limits_and_family_is_read_only(self):
        self.assertEqual(self.put(500, {'餐饮': 220}).status_code, 200)
        self.assertEqual(self.client.put('/api/budgets/2026-10', json={'amount': 300}).status_code, 200)
        self.assertEqual(self.plan()['budget_limits'], {'餐饮': 220})
        self.assertEqual(self.client.put('/api/budgets/2026-10', json={'amount': 120}).status_code, 400)
        self.client.post('/api/auth/logout')
        self.assertEqual(self.put(600, {}).status_code, 403)
        self.assertEqual(self.plan()['budget_limits'], {'餐饮': 220})
        saved = json.loads(preferences.SETTINGS_FILE.read_text(encoding='utf-8'))
        self.assertEqual(saved['budgets']['2026-10'], 300)
