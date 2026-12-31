"""Create and verify a portable release ZIP without private ledger data."""

import hashlib
import json
import sys
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
folder = root / 'release/LedgerAtlas'
APP_VERSION = json.loads((root / 'frontend/package.json').read_text(encoding='utf-8'))['version']
archive = (
    Path(sys.argv[1]).resolve()
    if len(sys.argv) > 1
    else root / f'release/LedgerAtlas-{APP_VERSION}-Windows-x64.zip'
)
if not (folder / 'LedgerAtlas.exe').is_file():
    raise SystemExit('Build the desktop app first')
# The local build can follow a copy back to this project. A redistributable
# package must have no binding to the publisher's drive or project directory.
paths = sorted(p for p in folder.rglob('*') if p.is_file() and p.name != 'project-location.json')
for path in paths:
    if path.relative_to(folder).as_posix() == '_internal/base_library.zip':
        with zipfile.ZipFile(path) as standard_library:
            if standard_library.testzip() or not all(
                name.endswith('.pyc') for name in standard_library.namelist()
            ):
                raise SystemExit('Unexpected contents in PyInstaller base library')
        continue
    if (
        path.name.endswith(('.accounts.json', '.accounts.tmp', '.desktop-state.json'))
        or path.suffix in ('.sqlite3', '.csv', '.xlsx', '.xls', '.zip', '.log')
        or path.name in ('settings.json', 'backup-manifest.json')
    ):
        raise SystemExit(f'Unexpected data file in release: {path.relative_to(folder)}')
with zipfile.ZipFile(archive, 'x', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for path in paths:
        z.write(path, Path('LedgerAtlas') / path.relative_to(folder))
    z.write(root / 'docs/桌面版使用.md', '使用说明.md')
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    assert 'LedgerAtlas/LedgerAtlas.exe' in z.namelist()
    assert not any('project-location.json' in name for name in z.namelist())
digest = hashlib.sha256(archive.read_bytes()).hexdigest()
archive.with_suffix('.zip.sha256').write_text(f'{digest}  {archive.name}\n', encoding='ascii')
print(f'{archive}\n{archive.stat().st_size} bytes\nSHA256 {digest}')
