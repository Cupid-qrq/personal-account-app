"""Run a browser suite with a fresh disposable ledger on a private loopback port."""

import argparse
import os
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path

import uvicorn

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend import api
from tests.test_atlas import LedgerTests


def run_suite(suite: str, port: int) -> int:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', port))
        server = uvicorn.Server(uvicorn.Config(api.app, log_level='warning', access_log=False))
        worker = threading.Thread(target=server.run, kwargs={'sockets': [sock]}, daemon=True)
        worker.start()
        try:
            deadline = time.monotonic() + 30
            while not server.started:
                if not worker.is_alive() or time.monotonic() > deadline:
                    raise RuntimeError('The isolated test server did not start')
                time.sleep(0.05)
            env = {
                **os.environ,
                'LEDGER_QA_URL': f'http://127.0.0.1:{sock.getsockname()[1]}',
                'LEDGER_QA_WRITES': '1',
                'NO_PROXY': 'localhost,127.0.0.1',
            }
            return subprocess.run(
                ['node', f'scripts/{suite}-checks.mjs'], cwd=ROOT, env=env, timeout=600, check=False
            ).returncode
        finally:
            server.should_exit = True
            worker.join(timeout=15)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('port', type=int, nargs='?')
    parser.add_argument('--suite', choices=['family', 'experience'])
    args = parser.parse_args()
    fixture = LedgerTests()
    fixture.setUp(login=False)
    try:

        @api.app.get('/__qa/fixture', include_in_schema=False)
        def disposable_ledger():
            return {'fixture': 'ledger-disposable-v1'}

        if args.suite:
            return run_suite(args.suite, args.port or 0)
        print(f'Disposable QA ledger: {fixture.temp.name}', flush=True)
        uvicorn.run(api.app, host='127.0.0.1', port=args.port or 8002)
        return 0
    finally:
        fixture.tearDown()


if __name__ == '__main__':
    raise SystemExit(main())
