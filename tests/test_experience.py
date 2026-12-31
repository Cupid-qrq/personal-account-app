"""3.4 contracts; all writes use an isolated ledger."""

import unittest

from tests import test_atlas as fixtures


class ExperienceTests(unittest.TestCase):
    setUp = fixtures.LedgerTests.setUp
    tearDown = fixtures.LedgerTests.tearDown

    def test_lookup_current_transaction_by_id(self):
        result = self.client.get('/api/transactions/003')
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()['id'], '003')
        self.assertTrue(result.json()['revision'])
        self.assertEqual(self.client.get('/api/transactions/missing').status_code, 404)

    def test_history_pagination_and_search(self):
        for amount in ('201.00', '202.00', '203.00'):
            row = self.client.get('/api/transactions?month=2026-10').json()['rows'][-1]
            body = {
                key: row.get(key, '')
                for key in (
                    'revision',
                    'type',
                    'category',
                    'subcategory',
                    'note',
                    'account',
                    'book',
                    'tags',
                )
            }
            body.update(date=row['date'][:10], amount=amount)
            self.assertEqual(self.client.put('/api/transactions/003', json=body).status_code, 200)
        first = self.client.get('/api/history?limit=2&offset=0').json()
        self.assertEqual(len(first['versions']), 2)
        self.assertTrue(first['has_more'])
        second = self.client.get('/api/history?limit=2&offset=2').json()
        self.assertFalse(second['has_more'])
        self.assertFalse(
            set(v['revision'] for v in first['versions'])
            & set(v['revision'] for v in second['versions'])
        )
        self.assertEqual(self.client.get('/api/history?query=不存在').json()['versions'], [])

    def test_comparison_can_omit_annual_work(self):
        result = self.client.get(
            '/api/comparison?month=2026-10&against=2026-09&include_history=false'
        ).json()
        self.assertEqual(result['current']['expense'], 200)
        self.assertEqual(result['history'], [])

    def test_history_invalid_pagination_rejected(self):
        self.assertEqual(self.client.get('/api/history?offset=-1').status_code, 422)
        self.assertEqual(self.client.get('/api/history?limit=10000').status_code, 422)

    def test_comparison_skips_unused_charts_but_preserves_summary_metrics(self):
        from unittest.mock import patch

        expected = self.client.get('/api/summary?month=2026-10').json()
        with patch('backend.analytics._trend', side_effect=AssertionError('unused chart work')):
            result = self.client.get('/api/comparison?month=2026-10&against=2026-09').json()
        current = next(row for row in result['history'] if row['month'] == '2026-10')
        for key, value in expected['metrics'].items():
            self.assertEqual(current[key], value)
