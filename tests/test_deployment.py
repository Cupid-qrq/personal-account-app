import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
import zipfile
from contextlib import closing
from pathlib import Path

from tests import test_atlas as fixtures


class DeploymentTests(unittest.TestCase):
    setUp = fixtures.LedgerTests.setUp
    tearDown = fixtures.LedgerTests.tearDown

    def backup_tool(self):
        path = Path(__file__).parents[1] / 'scripts/backup_atlas.py'
        self.assertTrue(path.exists(), 'backup utility missing')
        spec = importlib.util.spec_from_file_location('backup_atlas', path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    def test_independent_data_directory(self):
        env = {**os.environ, 'LEDGER_DATA_DIR': self.temp.name, 'PYTHONIOENCODING': 'utf-8'}
        output = subprocess.check_output(
            [sys.executable, '-c', 'from backend.config import DATA_DIR;print(DATA_DIR)'],
            env=env,
            encoding='utf-8',
        )
        self.assertEqual(Path(output.strip()), Path(self.temp.name))

    def test_backup_restore_includes_settings_and_database(self):
        tool = self.backup_tool()
        root = Path(self.temp.name)
        self.client.put('/api/reviews/2026-10', json={'note': '备份手记', 'status': 'closed'})
        with tempfile.TemporaryDirectory(dir=Path(self.temp.name).parent) as destination:
            archive = Path(destination) / 'backup.zip'
            tool.create_backup(root, archive)
            info = tool.verify_backup(archive)
            self.assertIn('settings.json', info['files'])
            restored = Path(destination) / 'restored'
            tool.restore_backup(archive, restored)
            self.assertEqual(
                json.loads((restored / 'settings.json').read_text(encoding='utf-8'))['reviews'][
                    '2026-10'
                ]['note'],
                '备份手记',
            )
            import sqlite3

            with closing(sqlite3.connect(restored / 'processed_atlas/ledger_atlas.sqlite3')) as db:
                self.assertEqual(db.execute('PRAGMA integrity_check').fetchone()[0], 'ok')
                self.assertEqual(db.execute('SELECT COUNT(*) FROM ledger_records').fetchone()[0], 4)
            with self.assertRaises(ValueError):
                tool.restore_backup(archive, restored)

    def test_corrupt_or_traversing_backup_is_rejected_before_restore(self):
        tool = self.backup_tool()
        with tempfile.TemporaryDirectory(dir=Path(self.temp.name).parent) as destination:
            archive = Path(destination) / 'bad.zip'
            for name in ('../escape.txt', '/absolute.txt', 'C:/escape.txt', 'data.txt'):
                payload = b'bad'
                with zipfile.ZipFile(archive, 'w') as z:
                    z.writestr(name, payload)
                    z.writestr(
                        'backup-manifest.json',
                        json.dumps(
                            {'version': 1, 'files': {name: hashlib.sha256(b'other').hexdigest()}}
                        ),
                    )
                target = Path(destination) / 'target'
                with self.assertRaises(ValueError):
                    tool.restore_backup(archive, target)
                self.assertFalse(target.exists())

    def test_full_backup_download(self):
        result = self.client.get('/api/export/backup.zip')
        self.assertEqual(result.status_code, 200)
        import io

        with zipfile.ZipFile(io.BytesIO(result.content)) as z:
            self.assertIn('backup-manifest.json', z.namelist())
            self.assertIn('origin/seed.csv', z.namelist())

    def test_desktop_backup_is_saved_next_to_ledger(self):
        from unittest.mock import patch

        from backend import api

        with (
            tempfile.TemporaryDirectory(dir=Path(self.temp.name).parent) as folder,
            patch.dict(os.environ, LEDGER_DESKTOP='1'),
        ):
            root = Path(folder) / 'data'
            root.mkdir()
            (root / 'settings.json').write_text('{}')
            with patch.object(api, 'ORIGIN_DIR', root / 'origin'):
                info = self.client.get('/api/data-room').json()
                self.assertEqual(info['storage']['data_dir'], str(root))
                result = self.client.post('/api/desktop/backup')
                self.assertEqual(result.status_code, 200, result.text)
                saved = Path(result.json()['path'])
                self.assertEqual(saved.parent, root.parent / 'backups')
                self.assertEqual(
                    self.backup_tool().verify_backup(saved)['files'].keys(), {'settings.json'}
                )
                self.client.post('/api/auth/logout')
                self.assertEqual(self.client.post('/api/desktop/backup').status_code, 403)
                self.assertNotIn('storage', self.client.get('/api/data-room').json())

    def test_server_mode_does_not_expose_local_backup_action(self):
        self.assertEqual(self.client.post('/api/desktop/backup').status_code, 404)

    def test_backup_rejects_aliases_and_windows_device_paths(self):
        tool = self.backup_tool()
        with tempfile.TemporaryDirectory(dir=Path(self.temp.name).parent) as destination:
            archive = Path(destination) / 'alias.zip'
            for name in ('a/./b', 'a//b', 'CON.txt', 'a/NUL', 'a?/file'):
                with zipfile.ZipFile(archive, 'w') as z:
                    z.writestr(name, b'x')
                    z.writestr(
                        'backup-manifest.json',
                        json.dumps({'version': 1, 'files': {name: hashlib.sha256(b'x').hexdigest()}}),
                    )
                with self.assertRaises(ValueError):
                    tool.verify_backup(archive)
