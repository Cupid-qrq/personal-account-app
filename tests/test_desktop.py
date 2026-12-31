import unittest

from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route
from starlette.testclient import TestClient


class DesktopSecurityTests(unittest.TestCase):
    def test_download_dialog_defaults_to_exports_and_preserves_choice_or_cancel(self):
        import os
        import sys
        import tempfile
        from pathlib import Path
        from types import SimpleNamespace
        from unittest.mock import patch

        import desktop

        class Hook(list):
            def __iadd__(self, handler):
                self.append(handler)
                return self

        scratch = Path(__file__).resolve().parents[1] / 'output' / 'verify-storage'
        if os.name == 'nt' and scratch.drive.casefold() == 'c:':
            self.skipTest('requires the project to be on a non-C drive')
        scratch.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=scratch) as tmp:
            root = Path(tmp)
            events = SimpleNamespace(before_show=Hook(), closing=Hook())
            browser = SimpleNamespace(on_download_starting=lambda sender, args: None)
            window = SimpleNamespace(native=SimpleNamespace(browser=browser), events=events)
            dialogs = []
            selections = iter([(str(root / 'chosen.pdf'),), None])

            def choose(dialog_type, *, directory, save_filename):
                dialogs.append((dialog_type, Path(directory), save_filename, Path(directory).is_dir()))
                return next(selections)

            window.create_file_dialog = choose
            outcomes = []

            def start(*_, **__):
                for hook in events.before_show:
                    hook()
                for name in ('本月月报.pdf', '本月长图.png'):
                    args = SimpleNamespace(
                        ResultFilePath=str(root / 'OS Downloads' / name), Cancel=False
                    )
                    browser.on_download_starting(None, args)
                    outcomes.append((args.ResultFilePath, args.Cancel))

            webview = SimpleNamespace(
                settings={},
                FileDialog=SimpleNamespace(SAVE=30),
                create_window=lambda *_, **__: window,
                start=start,
            )
            gui = SimpleNamespace(initialize=lambda _: SimpleNamespace(renderer='edgechromium'))
            with (
                patch.dict(sys.modules, {'webview': webview, 'webview.guilib': gui}),
                patch.dict(os.environ, {'LEDGER_DATA_DIR': str(root / 'ledger')}),
            ):
                desktop.open_desktop('http://localhost/')
            self.assertEqual(
                dialogs,
                [
                    (30, root / '导出月报', '本月月报.pdf', True),
                    (30, root / '导出月报', '本月长图.png', True),
                ],
            )
            self.assertEqual(
                outcomes,
                [
                    (str(root / 'chosen.pdf'), False),
                    (str(root / 'OS Downloads' / '本月长图.png'), True),
                ],
            )

    def test_legacy_webview_engine_is_not_used_for_modern_app(self):
        from types import SimpleNamespace

        import desktop

        with self.assertRaises(RuntimeError):
            desktop.require_modern_renderer(SimpleNamespace(renderer='mshtml'))
        desktop.require_modern_renderer(SimpleNamespace(renderer='edgechromium'))

    def test_desktop_requires_session_and_rejects_external_origin(self):
        from backend.desktop_session import DesktopSession

        async def endpoint(request):
            return JSONResponse({'ok': True})

        wrapped = DesktopSession(
            Starlette(routes=[Route('/api/test', endpoint, methods=['GET', 'POST'])]),
            'secret',
            'testserver',
        )
        with TestClient(wrapped) as client:
            self.assertEqual(client.get('/api/test').status_code, 401)
            self.assertEqual(client.get('/__desktop/open/wrong').status_code, 401)
            self.assertEqual(
                client.get('/__desktop/open/secret', follow_redirects=False).status_code, 303
            )
            self.assertEqual(client.get('/api/test').status_code, 200)
            self.assertEqual(
                client.post('/api/test', headers={'Origin': 'https://evil.example'}).status_code, 403
            )
            self.assertEqual(
                client.post('/api/test', headers={'Origin': 'http://testserver'}).status_code, 200
            )
            self.assertEqual(client.get('/api/test', headers={'Host': 'evil.example'}).status_code, 403)
