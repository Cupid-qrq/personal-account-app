"""Two fixed household identities; tests never use personal credentials/data."""

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend import api
from tests import test_atlas as fixtures


class AccountTests(unittest.TestCase):
    def setUp(self):
        self.fixture = fixtures.LedgerTests()
        self.fixture.setUp(login=False)
        self.client = TestClient(api.app)

    def tearDown(self):
        self.client.close()
        self.fixture.tearDown()

    def setup_admin(self):
        result = self.client.post('/api/auth/setup', json={'password': 'test-password'})
        self.assertEqual(result.status_code, 200)
        return result

    def test_default_family_and_restricted_management_routes(self):
        response = self.client.get('/api/auth/session')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['role'], 'family')
        for route in ('/api/summary', '/api/transactions', '/api/data-room'):
            self.assertEqual(self.client.get(route).status_code, 200)
        for route in (
            '/api/history',
            '/api/history/x/changes',
            '/api/history/x/preview',
            '/api/export/backup.zip',
            '/api/export/ledger.csv',
        ):
            self.assertEqual(self.client.get(route).status_code, 403, route)
        self.assertNotIn('source_files', self.client.get('/api/data-room').json()['manifest'])
        self.assertEqual(self.client.put('/api/budgets/2026-10', json={'amount': 1}).status_code, 403)
        self.assertEqual(self.client.put('/api/reviews/2026-10', json={'note': 'no'}).status_code, 403)
        self.assertEqual(self.client.put('/api/transactions/003', json={}).status_code, 403)
        self.assertEqual(
            self.client.post(
                '/api/import/preview', files={'file': ('seed.csv', fixtures.CSV.encode())}
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                '/api/import', files={'file': ('seed.csv', fixtures.CSV.encode())}
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post('/api/history/x/restore', json={'revision': 'x'}).status_code, 403
        )

    def test_setup_login_logout_and_hashed_storage(self):
        from backend import accounts

        self.setup_admin()
        self.assertEqual(self.client.get('/api/auth/session').json()['name'], 'Cupid')
        self.assertNotIn('test-password', accounts.ACCOUNT_FILE.read_text())
        self.assertEqual(
            self.client.post('/api/auth/setup', json={'password': 'different'}).status_code, 409
        )
        old_cookie = self.client.cookies.get('atlas_account')
        self.assertEqual(self.client.post('/api/auth/logout').status_code, 200)
        self.client.cookies.set('atlas_account', old_cookie)
        self.assertEqual(self.client.get('/api/auth/session').json()['role'], 'family')
        self.client.cookies.clear()
        self.assertEqual(
            self.client.post(
                '/api/auth/login', json={'username': 'Cupid', 'password': 'incorrect'}
            ).status_code,
            401,
        )
        self.assertEqual(
            self.client.post(
                '/api/auth/login', json={'username': 'Cupid', 'password': 'test-password'}
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.put('/api/budgets/2026-10', json={'amount': 1234}).status_code, 200
        )

    def test_password_change_revokes_other_sessions_and_expiry(self):
        from backend import accounts

        self.setup_admin()
        with TestClient(api.app) as other:
            self.assertEqual(
                other.post(
                    '/api/auth/login', json={'username': 'Cupid', 'password': 'test-password'}
                ).status_code,
                200,
            )
            self.assertEqual(
                self.client.put(
                    '/api/auth/password', json={'current_password': 'wrong', 'password': 'new-password'}
                ).status_code,
                401,
            )
            self.assertEqual(
                self.client.put(
                    '/api/auth/password',
                    json={'current_password': 'test-password', 'password': 'new-password'},
                ).status_code,
                200,
            )
            self.assertEqual(other.get('/api/auth/session').json()['role'], 'family')
        with patch.object(accounts.time, 'time', return_value=10**12):
            self.assertEqual(self.client.get('/api/auth/session').json()['role'], 'family')

    def test_empty_short_password_and_foreign_origin_do_not_create_account(self):
        self.assertEqual(self.client.post('/api/auth/setup', json={'password': '123'}).status_code, 422)
        response = self.client.post(
            '/api/auth/setup',
            json={'password': 'test-password'},
            headers={'Origin': 'https://outside.example'},
        )
        self.assertEqual(response.status_code, 403)
        self.assertTrue(self.client.get('/api/auth/session').json()['needs_setup'])
