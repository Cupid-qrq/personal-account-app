"""Launch the desktop host in separate processes, using disposable ledgers."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]

# The normal OS window is the only part replaced. Requests go through the real
# one-time desktop URL, account cookies, loopback server and on-disk backend.
DRIVER = """
import http.cookiejar, json, os, sys, urllib.request
from urllib.parse import urlsplit
import desktop
def visit(url, *args):
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    host = 'http://' + urlsplit(url).netloc
    opener.open(url).close()
    def read(path, payload=None, method=None):
        body = None if payload is None else json.dumps(payload).encode()
        req = urllib.request.Request(host + path, data=body, method=method,
            headers={'Content-Type':'application/json', 'Origin':host})
        with opener.open(req) as response: return json.load(response)
    identity = read('/api/auth/session')
    if os.environ['VISIT'] == 'write':
        read('/api/auth/setup', {'password':'household-test'})
        read('/api/budgets/2026-10', {'amount':456}, 'PUT')
        row = read('/api/transactions/001')
        read('/api/transactions/001', {'revision':row['revision'], 'date':'2026-10-05',
             'amount':42, 'type':'支出', 'category':'餐饮', 'subcategory':'外卖'}, 'PUT')
    elif os.environ['VISIT'] == 'login':
        read('/api/auth/login', {'username':'Cupid','password':'household-test'})
    health = read('/api/health')
    result = {'identity':identity, 'rows':health['rows'],
              'budget':read('/api/summary?month=2026-10')['budget']}
    if os.environ['VISIT'] in ('write','login'):
        result['amount'] = read('/api/transactions/001')['amount']
        result['history'] = [v['kind'] for v in read('/api/history')['versions']]
    print('RESULT ' + json.dumps(result))
def checked_visit(*args):
    try:
        visit(*args)
    except Exception:
        import traceback
        traceback.print_exc()
        raise SystemExit(1)
desktop.open_desktop = checked_visit
sys.exit(desktop.main())
"""


@unittest.skipUnless(os.name == 'nt', 'Windows desktop host')
class DesktopStorageTests(unittest.TestCase):
    def setUp(self):
        scratch = ROOT / 'output' / 'verify-storage'
        if scratch.drive.casefold() == 'c:':
            self.skipTest('requires the project to be on a non-C drive')
        scratch.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.data = self.root / 'user' / 'data'
        self.old = self.root / 'AppData' / 'LedgerAtlas'

    def launch(self, release, *args, visit='read', default=False):
        location = self.root / release
        location.mkdir(exist_ok=True)
        shutil.copyfile(ROOT / 'desktop.py', location / 'desktop.py')
        # Redirect the default into the sandbox for migration tests.
        patches = (
            'from unittest.mock import patch\n'
            'patch("backend.desktop_storage.LEGACY_DATA_DIR", __import__("pathlib").Path(os.environ["OLD_D"])).start()\n'
        )
        if default:
            patches += 'patch("backend.desktop_storage.default_data_dir", return_value=__import__("pathlib").Path(os.environ["TEST_DATA"])).start()\n'
        driver = DRIVER.replace(
            'desktop.open_desktop = checked_visit', patches + 'desktop.open_desktop = checked_visit'
        )
        env = {
            **os.environ,
            'PYTHONPATH': str(ROOT),
            'PYTHONIOENCODING': 'utf-8',
            'LOCALAPPDATA': str(self.old.parent),
            'VISIT': visit,
            'TEST_DATA': str(self.data),
            'OLD_D': str(self.root / 'legacy-3.6' / 'data'),
            'TMP': str(self.root),
            'TEMP': str(self.root),
        }
        env.pop('LEDGER_DATA_DIR', None)
        if not default:
            env['LEDGER_DATA_DIR'] = str(self.data)
        return subprocess.run(
            [sys.executable, '-c', driver, *map(str, args)],
            cwd=location,
            env=env,
            capture_output=True,
            timeout=45,
        )

    def result(self, process):
        self.assertEqual(process.returncode, 0, process.stderr.decode(errors='replace'))
        return json.loads(
            next(line[7:] for line in process.stdout.splitlines() if line.startswith(b'RESULT '))
        )

    def seed(self, data):
        origin = data / 'origin'
        origin.mkdir(parents=True)
        (origin / 'initial.csv').write_text(
            'ID,时间,分类,二级分类,类型,金额\n001,2026-10-05,餐饮,外卖,支出,35\n', encoding='utf-8'
        )

    def test_moved_application_reopens_ledger_budget_and_password(self):
        self.seed(self.data)
        first = self.result(self.launch('release-a', visit='write'))
        self.assertEqual(first['rows'], 1)
        second = self.result(self.launch('release-b', visit='login'))
        self.assertEqual(second['identity'], {'role': 'family', 'name': '家人', 'needs_setup': False})
        self.assertEqual((second['rows'], second['budget']), (1, 456))
        self.assertEqual((second['amount'], second['history']), (42, ['edit', 'baseline']))
        self.assertFalse(self.old.exists())
        self.assertTrue((self.data.parent / '.runtime' / 'desktop.log').is_file())
        self.assertTrue((self.data.parent / '.runtime' / 'temp').is_dir())
        self.assertFalse((self.data.parent / 'temp').exists())
        account = self.data.with_name('data.accounts.json')
        account.rename(account.with_suffix('.saved'))
        self.assertNotEqual(self.launch('release-b').returncode, 0)
        self.assertFalse(account.exists())
        account.with_suffix('.saved').rename(account)
        self.data.rename(self.data.with_name('recoverable'))
        self.assertNotEqual(self.launch('release-a').returncode, 0)
        self.assertFalse(self.data.exists())

    def test_default_migrates_legacy_account_and_backups_once(self):
        source = self.old / 'data'
        self.seed(source)
        self.result(self.launch('old', '--data-dir', source, visit='write'))
        legacy_backup = self.old / 'backups' / 'previous.zip'
        from scripts.backup_atlas import create_backup

        create_backup(source, legacy_backup)
        old_credential = (self.old / 'data.accounts.json').read_bytes()
        first = self.result(self.launch('new-a', default=True, visit='login'))
        self.assertEqual((first['rows'], first['budget']), (1, 456))
        self.assertEqual((first['amount'], first['history']), (42, ['edit', 'baseline']))
        self.assertEqual((self.data.parent / 'data.accounts.json').read_bytes(), old_credential)
        self.assertEqual(
            (self.data.parent / 'backups' / 'previous.zip').read_bytes(), legacy_backup.read_bytes()
        )
        self.old.rename(self.old.with_name('retired'))
        second = self.result(self.launch('new-b', default=True, visit='login'))
        self.assertEqual(first, second)
        self.assertFalse(self.old.exists())

    def test_two_existing_unregistered_ledgers_require_explicit_selection(self):
        self.seed(self.old / 'data')
        self.seed(self.data)
        self.assertNotEqual(self.launch('release', default=True).returncode, 0)
        self.assertFalse((self.data / 'processed_atlas').exists())
        self.result(self.launch('release', '--data-dir', self.data))
        self.assertEqual(self.result(self.launch('release', default=True))['rows'], 1)

    def test_rejects_c_drive_before_opening_or_creating_files(self):
        uncreated = Path('C:/LedgerAtlas-refused-test') / self.root.name
        self.assertNotEqual(
            self.launch(
                'release', '--data-dir', uncreated, '--backup', self.root / 'unused.zip'
            ).returncode,
            0,
        )
        self.assertFalse(uncreated.exists())
        refused = self.launch('release', '--backup', uncreated / 'forbidden.zip')
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn('非 C 盘', refused.stderr.decode('utf-8'))
        self.assertFalse(uncreated.exists())

    def test_source_server_and_desktop_share_the_windows_default(self):
        env = os.environ.copy()
        env.pop('LEDGER_DATA_DIR', None)
        result = subprocess.check_output(
            [sys.executable, '-c', 'from backend.config import DATA_DIR; print(DATA_DIR)'],
            env=env,
            text=True,
        )
        self.assertEqual(Path(result.strip()), ROOT / 'data')

    def test_new_ledger_requires_an_explicit_choice(self):
        refused = self.launch('release', '--smoke-test', default=True)
        self.assertNotEqual(refused.returncode, 0)
        self.assertFalse(self.data.exists())
        first = self.result(self.launch('release', '--new-ledger', default=True))
        self.assertEqual(first['rows'], 0)
        self.assertTrue(first['identity']['needs_setup'])
        self.assertEqual(self.result(self.launch('moved', default=True)), first)

    def test_unreadable_history_does_not_fall_back_to_an_old_csv(self):
        self.seed(self.data)
        self.result(self.launch('release', visit='write'))
        db = self.data / 'processed_atlas' / 'ledger_atlas.sqlite3'
        db.write_bytes(b'')
        result = self.launch('moved')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(db.read_bytes(), b'')

    def test_migrates_36_storage_once_and_stops_on_two_legacy_sources(self):
        legacy = self.root / 'legacy-3.6' / 'data'
        self.seed(legacy)
        self.result(self.launch('old36', '--data-dir', legacy, visit='write'))
        self.seed(self.old / 'data')
        refused = self.launch('new', default=True)
        self.assertNotEqual(refused.returncode, 0)
        self.assertFalse(self.data.exists())
        self.old.rename(self.old.with_name('retired'))
        migrated = self.result(self.launch('new', default=True, visit='login'))
        self.assertEqual((migrated['rows'], migrated['amount'], migrated['budget']), (1, 42, 456))
        self.assertEqual(self.result(self.launch('moved', default=True, visit='login')), migrated)


class ProjectLocationTests(unittest.TestCase):
    def test_frozen_locations_follow_project_without_using_working_directory(self):
        from backend import storage_paths

        scratch = ROOT / 'output' / 'verify-storage'
        if os.name == 'nt' and scratch.drive.casefold() == 'c:':
            self.skipTest('requires the project to be on a non-C drive')
        scratch.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=scratch) as tmp:
            project = Path(tmp) / 'project'
            project.mkdir()
            (project / 'LedgerAtlas.spec').touch()
            (project / 'backend').mkdir()
            (project / 'frontend').mkdir()
            installed = project / 'release' / 'LedgerAtlas'
            # A simulated EXE outside the repository must not discover this
            # real checkout while walking its ancestors. No files are written there.
            moved = Path(ROOT.anchor) / ('LedgerAtlas-relocation-' + Path(tmp).name)
            installed.mkdir(parents=True)
            bundle = Path(tmp) / 'bundle'
            bundle.mkdir()
            marker = bundle / 'project-location.json'
            marker.write_text(
                json.dumps({'version': 1, 'project_root': str(project)}), encoding='utf-8'
            )
            with (
                patch.object(sys, 'frozen', True, create=True),
                patch.object(sys, '_MEIPASS', str(bundle), create=True),
            ):
                for folder in (installed, moved):
                    with patch.object(sys, 'executable', str(folder / 'LedgerAtlas.exe')):
                        self.assertEqual(storage_paths.default_data_dir(), project / 'data')
                project.rename(project.with_name('missing-project'))
                with patch.object(sys, 'executable', str(moved / 'LedgerAtlas.exe')):
                    with self.assertRaisesRegex(ValueError, '项目'):
                        storage_paths.default_data_dir()
                    self.assertFalse((moved / 'data').exists())
                    marker.unlink()
                    self.assertEqual(storage_paths.default_data_dir(), moved / 'data')
