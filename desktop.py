"""Ledger Atlas desktop host. Personal data lives outside the application bundle."""

from __future__ import annotations

import argparse
import ctypes
import json
import logging
import os
import secrets
import socket
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path


def require_modern_renderer(gui) -> None:
    if getattr(gui, 'renderer', None) != 'edgechromium':
        raise RuntimeError('Microsoft Edge WebView2 Runtime is unavailable')


def open_desktop(url: str) -> None:
    logging.info('Loading desktop window runtime')
    import webview
    from webview.guilib import initialize

    logging.info('Selecting Edge WebView2')
    require_modern_renderer(initialize('edgechromium'))
    logging.info('Creating desktop window')
    webview.settings['ALLOW_DOWNLOADS'] = True
    window = webview.create_window(
        'Ledger Atlas',
        url,
        width=1280,
        height=900,
        min_size=(780, 620),
        background_color='#fcfbf9',
        confirm_close=True,
    )
    from backend.storage_paths import writable_path

    exports = Path(os.environ['LEDGER_DATA_DIR']).parent / '导出月报'

    def save_download(_sender, args):
        args.Cancel = True
        try:
            directory = writable_path(exports)
            directory.mkdir(parents=True, exist_ok=True)
            selected = window.create_file_dialog(
                webview.FileDialog.SAVE,
                directory=str(directory),
                save_filename=Path(str(args.ResultFilePath)).name,
            )
            if selected:
                args.ResultFilePath = selected[0]
                args.Cancel = False
        except (OSError, ValueError) as exc:
            logging.exception('Could not open report export folder')
            ctypes.windll.user32.MessageBoxW(0, str(exc), 'Ledger Atlas · 无法保存文件', 16)

    def configure_downloads():
        # pywebview 6.2.1 binds this method when WebView2 becomes ready. Its
        # default handler always opens Downloads; replace it on this window only.
        window.native.browser.on_download_starting = save_download

    window.events.before_show += configure_downloads
    failed = threading.Event()
    closing_allowed = threading.Event()
    confirming = threading.Event()

    def closing():
        # Return immediately: evaluating JS on WinForms' UI thread deadlocks.
        if closing_allowed.is_set():
            return True
        if confirming.is_set():
            return False
        confirming.set()

        def confirm():
            try:
                busy = False
                try:
                    if window.events.loaded.is_set():
                        busy = window.evaluate_js("!!document.querySelector('[aria-busy=\"true\"]')")
                except Exception:
                    logging.exception('Could not inspect desktop save state')
                if busy:
                    ctypes.windll.user32.MessageBoxW(0, '正在保存，请稍候再关闭。', 'Ledger Atlas', 0)
                elif (
                    ctypes.windll.user32.MessageBoxW(
                        0, '关闭账本？请确认编辑内容已经保存。', 'Ledger Atlas', 0x101
                    )
                    == 1
                ):
                    closing_allowed.set()
                    window.confirm_close = False
                    window.destroy()
            finally:
                confirming.clear()

        threading.Thread(target=confirm, daemon=True).start()
        return False

    def check_startup():
        deadline = time.monotonic() + 30
        while not window.events.loaded.is_set():
            if window.events.closed.is_set():
                return
            if time.monotonic() >= deadline:
                failed.set()
                closing_allowed.set()
                window.confirm_close = False
                window.destroy()
                return
            window.events.loaded.wait(0.2)

    window.events.closing += closing
    logging.info('Starting desktop event loop')
    webview.start(
        check_startup,
        gui='edgechromium',
        private_mode=True,
        localization={
            'global.quitConfirmation': '关闭账本？请确认编辑内容已经保存。',
            'global.quit': '退出账本',
            'global.ok': '退出',
            'global.cancel': '继续使用',
        },
    )
    if failed.is_set():
        raise RuntimeError('WebView2 did not finish loading')


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir', type=Path)
    parser.add_argument('--smoke-test', action='store_true')
    parser.add_argument('--browser', action='store_true')
    action = parser.add_mutually_exclusive_group()
    action.add_argument('--import-data', type=Path)
    action.add_argument(
        '--new-ledger', action='store_true', help='Create an explicitly new desktop ledger'
    )
    action.add_argument('--backup', type=Path, help='Create a full verified ZIP and exit')
    action.add_argument('--restore', type=Path, help='Restore ZIP into a NEW --data-dir and exit')
    args = parser.parse_args()
    from backend import desktop_storage as storage

    override = args.data_dir or os.environ.get('LEDGER_DATA_DIR')
    data = storage.writable_path(Path(override) if override else storage.default_data_dir())
    home = data.parent
    archive = storage.writable_path(args.backup) if args.backup else None
    home.mkdir(parents=True, exist_ok=True)
    # Upload spools, database snapshots and the private WebView2 profile all
    # follow this writable drive, even when Windows TEMP points to C:.
    runtime = storage.writable_path(home / '.runtime')
    scratch = storage.writable_path(runtime / 'temp')
    scratch.mkdir(parents=True, exist_ok=True)
    for key in ('TEMP', 'TMP', 'TMPDIR'):
        os.environ[key] = str(scratch)
    tempfile.tempdir = str(scratch)
    from scripts.backup_atlas import create_backup, restore_backup

    if args.restore:
        if not args.data_dir:
            raise ValueError('Restoring requires an explicit NEW --data-dir')
        restore_backup(args.restore, data)
        return 0
    if archive:
        create_backup(data, archive)
        return 0
    lock_path = runtime / (data.name + '.desktop.lock')
    lock = lock_path.open('a+b')
    lock.seek(0)
    import msvcrt

    try:
        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
    except OSError:
        lock.close()
        if args.smoke_test or args.import_data or args.new_ledger:
            raise ValueError(f'账本正在使用，请先退出已打开的 Ledger Atlas：{data}')
        handle = ctypes.windll.user32.FindWindowW(None, 'Ledger Atlas')
        if handle:
            ctypes.windll.user32.ShowWindow(handle, 9)
            ctypes.windll.user32.SetForegroundWindow(handle)
        return 0
    try:

        def confirm_new(message):
            if args.smoke_test:
                raise ValueError(message + ' 确认新建时可使用 --new-ledger。')
            return ctypes.windll.user32.MessageBoxW(0, message, 'Ledger Atlas · 首次使用', 0x124) == 6

        storage.prepare(
            data,
            explicit=bool(override),
            source=args.import_data,
            new=args.new_ledger,
            confirm_new=confirm_new,
        )
        os.environ['LEDGER_DATA_DIR'] = str(data)
        os.environ['LEDGER_ADMIN_TOKEN'] = ''  # the per-launch session protects every desktop route
        os.environ['LEDGER_DESKTOP'] = '1'
        logging.basicConfig(filename=str(runtime / 'desktop.log'), level=logging.INFO, encoding='utf-8')
        from backend import accounts, ingest

        if not ingest.DB_FILE.exists():
            ingest.rebuild()
        accounts._read()
        storage.register(data)
        import uvicorn

        from backend.api import app
        from backend.desktop_session import DesktopSession

        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
        host = f'127.0.0.1:{port}'
        token = secrets.token_urlsafe(32)
        url = f'http://{host}/__desktop/open/{token}'
        server = uvicorn.Server(
            uvicorn.Config(
                DesktopSession(app, token, host),
                log_config=None,
                access_log=False,
                loop='asyncio',
                http='h11',
                ws='none',
                lifespan='on',
            )
        )
        worker = threading.Thread(target=lambda: server.run(sockets=[sock]), daemon=True)
        worker.start()
        try:
            deadline = time.monotonic() + 30
            while not server.started:
                if not worker.is_alive() or time.monotonic() > deadline:
                    raise RuntimeError('Local service did not start; see desktop.log')
                time.sleep(0.05)
            if args.smoke_test:
                import http.cookiejar

                opener = urllib.request.build_opener(
                    urllib.request.ProxyHandler({}),
                    urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),
                )
                with opener.open(url, timeout=10) as response:
                    assert response.status == 200 and b'<div id="root">' in response.read()
                with opener.open(f'http://{host}/api/health', timeout=10) as response:
                    health = json.load(response)
                    assert health['ok']
                with opener.open(f'http://{host}/api/auth/session', timeout=10) as response:
                    identity = json.load(response)
                    assert identity['role'] == 'family'
                try:
                    opener.open(f'http://{host}/api/history', timeout=10)
                except urllib.error.HTTPError as error:
                    assert error.code == 403
                else:
                    raise AssertionError('Family must not access management history')
                with opener.open(f'http://{host}/api/summary', timeout=10) as response:
                    summary = json.load(response)
                assets = [
                    'winter.webp',
                    'spring.webp',
                    'summer.webp',
                    'autumn.webp',
                    'annual.webp',
                    'AtlasSerif.woff',
                ]
                for name in assets:
                    with opener.open(f'http://{host}/assets/editions/{name}', timeout=10) as response:
                        assert response.read(4) == (b'wOFF' if name.endswith('woff') else b'RIFF')
                checks = {
                    'ok': True,
                    'version': health['version'],
                    'rows': health['rows'],
                    'loopback': True,
                    'identity': identity,
                    'family_history_denied': True,
                    'assets': len(assets),
                    'month': summary['month'],
                    'exports': [],
                }
                if summary['month']:
                    month = summary['month']
                    with opener.open(
                        f'http://{host}/api/annual?year={month[:4]}', timeout=15
                    ) as response:
                        annual = json.load(response)
                        checks['annual_rows'] = annual['metrics']['records']
                        assert annual['revision'] == summary['revision']
                    for period in ('monthly/' + month, 'annual/' + month[:4]):
                        for extension, signature in [('pdf', b'%PDF-'), ('png', b'\x89PNG\r\n\x1a\n')]:
                            with opener.open(
                                f'http://{host}/api/export/{period}.{extension}', timeout=40
                            ) as response:
                                assert response.read(len(signature)) == signature
                                checks['exports'].append(period + '.' + extension)
                (runtime / 'desktop-smoke.json').write_text(json.dumps(checks), encoding='utf-8')
                return 0
            if args.browser:
                import webbrowser

                webbrowser.open(url)
                ctypes.windll.user32.MessageBoxW(
                    0, '账本已在浏览器打开。使用完毕后点击“确定”退出本机服务。', 'Ledger Atlas', 0
                )
            else:
                try:
                    open_desktop(url)
                except Exception:
                    logging.exception('Desktop window failed')
                    import webbrowser

                    webbrowser.open(url)
                    ctypes.windll.user32.MessageBoxW(
                        0,
                        '未能打开桌面窗口，已尝试在浏览器打开。使用完毕后点击“确定”退出。可安装 Microsoft Edge WebView2 Runtime 后重试。',
                        'Ledger Atlas',
                        0,
                    )
        finally:
            server.should_exit = True
            worker.join(timeout=10)
            sock.close()
        return 0
    finally:
        lock.seek(0)
        msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
        lock.close()


if __name__ == '__main__':
    import multiprocessing

    multiprocessing.freeze_support()
    try:
        sys.exit(main())
    except Exception as exc:
        logging.exception('Ledger Atlas could not start')
        if getattr(sys, 'frozen', False) and '--smoke-test' not in sys.argv:
            ctypes.windll.user32.MessageBoxW(0, str(exc), 'Ledger Atlas 启动失败', 16)
        raise
