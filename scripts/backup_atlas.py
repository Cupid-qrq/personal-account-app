"""Verified data backups. Restore always targets a NEW directory."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sqlite3
import sys
import tempfile
import zipfile
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath

MANIFEST = 'backup-manifest.json'


def create_backup(data_dir: Path, archive: Path) -> dict:
    data_dir, archive = Path(data_dir).resolve(), Path(archive).resolve()
    if not data_dir.is_dir():
        raise ValueError('Data directory does not exist')
    if archive.is_relative_to(data_dir):
        raise ValueError('Backups must be outside the data directory')
    archive.parent.mkdir(parents=True, exist_ok=True)
    files = {}
    with tempfile.TemporaryDirectory(dir=archive.parent) as temporary:
        staged = Path(temporary) / 'backup.zip'
        with zipfile.ZipFile(staged, 'w', zipfile.ZIP_DEFLATED) as z:
            for source in sorted(data_dir.rglob('*')):
                if source.is_symlink():
                    raise ValueError('Symbolic links are not allowed in ledger backups')
                if not source.is_file() or source.name.endswith(
                    ('.tmp', '-wal', '-shm', '-journal', '.accounts.json')
                ):
                    continue
                name = source.relative_to(data_dir).as_posix()
                if name == MANIFEST:
                    raise ValueError('Reserved manifest filename in data directory')
                if source.suffix == '.sqlite3':
                    snapshot = Path(temporary) / 'snapshot.sqlite3'
                    with closing(sqlite3.connect(source.as_uri() + '?mode=ro', uri=True)) as read:
                        with closing(sqlite3.connect(snapshot)) as write:
                            read.backup(write)
                            if write.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                                raise ValueError('SQLite integrity check failed')
                    content = snapshot.read_bytes()
                    snapshot.unlink()
                else:
                    content = source.read_bytes()
                z.writestr(name, content)
                files[name] = hashlib.sha256(content).hexdigest()
            manifest = {
                'version': 1,
                'created_at': datetime.now(timezone.utc).isoformat(),
                'files': files,
            }
            z.writestr(MANIFEST, json.dumps(manifest, ensure_ascii=False, indent=2))
        verify_backup(staged)
        if os.name == 'nt':
            # Same-volume rename publishes the verified ZIP without overwriting.
            staged.rename(archive)
            return manifest
        # Exclusive creation: never overwrite an earlier backup.
        with archive.open('xb') as output, staged.open('rb') as source:
            import shutil

            shutil.copyfileobj(source, output)
    return manifest


def verify_backup(archive: Path) -> dict:
    try:
        with zipfile.ZipFile(archive) as z:
            names = z.namelist()
            if len(names) != len(set(names)) or MANIFEST not in names:
                raise ValueError('Duplicate names or missing manifest')
            if sum(item.file_size for item in z.infolist()) > 5 * 1024**3:
                raise ValueError('Backup exceeds 5 GiB safety limit')
            for name in names:
                parts = PurePosixPath(name).parts
                if not parts or '\\' in name or ':' in name or name.startswith('/') or '..' in parts:
                    raise ValueError('Unsafe archive path')
                if PurePosixPath(name).as_posix() != name:
                    raise ValueError('Noncanonical archive path')
                reserved = {
                    'CON',
                    'PRN',
                    'AUX',
                    'NUL',
                    *(f'COM{i}' for i in range(1, 10)),
                    *(f'LPT{i}' for i in range(1, 10)),
                }
                if any(
                    part.split('.')[0].upper() in reserved or any(c in part for c in '<>"|?*')
                    for part in parts
                ):
                    raise ValueError('Invalid Windows archive path')
                if any(part.rstrip(' .') != part for part in parts):
                    raise ValueError('Ambiguous Windows archive path')
            if len({name.casefold() for name in names}) != len(names):
                raise ValueError('Case-insensitive filename collision')
            manifest = json.loads(z.read(MANIFEST))
            if manifest.get('version') != 1 or not isinstance(manifest.get('files'), dict):
                raise ValueError('Unsupported backup manifest')
            if set(manifest['files']) != set(names) - {MANIFEST}:
                raise ValueError('Backup contents differ from manifest')
            for name, digest in manifest['files'].items():
                if hashlib.sha256(z.read(name)).hexdigest() != digest:
                    raise ValueError(f'Checksum mismatch: {name}')
            return manifest
    except (zipfile.BadZipFile, json.JSONDecodeError, KeyError, OSError) as exc:
        raise ValueError(f'Invalid backup: {exc}') from exc


def restore_backup(archive: Path, destination: Path) -> dict:
    destination = Path(destination).resolve()
    if destination.exists():
        raise ValueError('Restore destination must not exist')
    manifest = verify_backup(archive)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as temporary:
        staged = Path(temporary) / 'data'
        staged.mkdir()
        with zipfile.ZipFile(archive) as z:
            for name in manifest['files']:
                target = staged / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(z.read(name))
                if target.suffix == '.sqlite3':
                    with closing(sqlite3.connect(target.as_uri() + '?mode=ro', uri=True)) as db:
                        if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                            raise ValueError('Restored database failed integrity check')
        staged.rename(destination)
    return manifest


def main():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from backend.storage_paths import default_data_dir, writable_path

    default = default_data_dir()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['create', 'verify', 'restore'])
    parser.add_argument('archive', type=Path)
    parser.add_argument(
        '--data-dir', type=Path, default=Path(os.environ.get('LEDGER_DATA_DIR') or default)
    )
    parser.add_argument('--destination', type=Path)
    args = parser.parse_args()
    if args.action == 'create':
        result = create_backup(args.data_dir, writable_path(args.archive.resolve()))
    elif args.action == 'verify':
        result = verify_backup(args.archive)
    else:
        if not args.destination:
            parser.error('--destination is required for restore')
        result = restore_backup(args.archive, writable_path(args.destination.resolve()))
    print(
        json.dumps(
            {'ok': True, 'files': len(result['files']), 'archive': str(args.archive)}, ensure_ascii=True
        )
    )


if __name__ == '__main__':
    main()
