"""Resolve and register one desktop ledger independently of the installed EXE."""

from __future__ import annotations

import filecmp
import os
import shutil
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path

from scripts.backup_atlas import create_backup, restore_backup

from .storage_paths import DATABASE, account_file, check_registered, writable_path
from .storage_paths import default_data_dir as default_data_dir
from .storage_paths import register as register

LEGACY_DATA_DIR = Path('D:/LedgerAtlas/data')


@contextmanager
def _legacy_idle(source: Path):
    # 3.4/3.5 keep this byte locked as long as the old host is running.
    # Open read-only: migration never creates a file in the old location.
    lock = source.parent / '.runtime' / (source.name + '.desktop.lock')
    if not lock.is_file():
        lock = source.with_name(source.name + '.desktop.lock')
    if os.name != 'nt' or not lock.is_file():
        yield
        return
    import msvcrt

    with lock.open('rb') as handle:
        try:
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBRLCK, 1)
        except OSError as exc:
            raise ValueError('旧账本仍在使用，请关闭旧版 Ledger Atlas 后重新打开新版。') from exc
        try:
            yield
        finally:
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)


def _preserve_file(source: Path, target: Path) -> None:
    if source == target:
        return
    if target.exists():
        if filecmp.cmp(source, target, shallow=False):
            return
        raise ValueError(f'两个位置有不同的同名文件，请先分别保留并确认：{source} 和 {target}')
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        staged = Path(temp) / 'copy'
        shutil.copyfile(source, staged)
        if not filecmp.cmp(source, staged, shallow=False):
            raise ValueError(f'迁移副本校验失败：{source}')
        staged.rename(target)


def _migrate(source: Path, data: Path, *, old_backups: bool) -> None:
    if (
        not source.is_dir()
        or source == data
        or data.is_relative_to(source)
        or source.is_relative_to(data)
    ):
        raise ValueError(f'迁移需要独立的来源与新目录：{source} → {data}')
    if not (source / DATABASE).is_file() and not any((source / 'origin').glob('*')):
        raise ValueError(f'来源缺少账本数据：{source}')
    backups = writable_path(data.parent / 'backups')
    with _legacy_idle(source):
        check_registered(source)
        credential = account_file(source)
        if account_file(data).exists() and not credential.is_file():
            raise ValueError(f'目标已有独立账号，请先确认：{account_file(data)}')
        archive = backups / f'migration-{time.time_ns()}.zip'
        create_backup(source, archive)
        if old_backups:
            for prior in (source.parent / 'backups').glob('*.zip'):
                _preserve_file(prior, backups / prior.name)
        if credential.is_file():
            _preserve_file(credential, account_file(data))
        # Only publish the data directory after all sidecars are safe.
        restore_backup(archive, data)


def _legacy_sources(data: Path) -> list[Path]:
    candidates = [LEGACY_DATA_DIR]
    if os.environ.get('LOCALAPPDATA'):
        candidates.append(Path(os.environ['LOCALAPPDATA']) / 'LedgerAtlas' / 'data')
    return [
        candidate.resolve()
        for candidate in candidates
        if candidate.resolve() != data
        and (
            candidate.exists()
            or account_file(candidate).exists()
            or any((candidate.parent / 'backups').glob('*.zip'))
        )
    ]


def prepare(data: Path, *, explicit: bool, source: Path | None, new: bool, confirm_new) -> None:
    """Run under the destination lock. A registered ledger is never re-seeded."""
    state = check_registered(data)
    if state:
        if source or new:
            raise ValueError(f'目标已登记为正式账本：{data}。请选择全新的目标目录。')
        return

    legacy = _legacy_sources(data) if not explicit and not source else []
    if data.exists():
        if source or new or not data.is_dir():
            raise ValueError(f'目标已经存在，请保留原账本并选择新目录：{data}')
        if legacy:
            raise ValueError(
                f'发现两份未确认的账本：{legacy} 和 {data}。请分别备份；'
                f'确认使用后者后，以 --data-dir "{data}" 打开一次。'
            )
        if not (data / DATABASE).is_file():
            if (
                (data / 'processed_atlas').exists()
                or account_file(data).exists()
                or not any((data / 'origin').glob('*'))
            ):
                raise ValueError(f'目标目录已有内容但缺少有效账本，请先核对或恢复：{data}')
        return

    if source:
        _migrate(source.resolve(), data, old_backups=False)
        return
    if legacy and not new:
        if len(legacy) > 1:
            raise ValueError(f'发现多份旧账本，请先分别备份并用 --import-data 明确选择来源：{legacy}')
        if not (legacy[0] / DATABASE).is_file():
            raise ValueError(f'旧账本数据库缺失，请先恢复：{legacy[0]}')
        _migrate(legacy[0], data, old_backups=True)
        return
    backups_exist = any((data.parent / 'backups').glob('*.zip'))
    if account_file(data).exists() or (not new and backups_exist):
        raise ValueError(f'发现已有账号或旧备份，但没有对应账本。请先恢复数据：{data}')
    if not new:
        if not confirm_new(
            f'没有找到桌面账本。要在 {data} 新建空账本吗？\n如需使用已有账本，请选择“否”并从备份恢复。'
        ):
            raise SystemExit(0)
    data.mkdir(parents=True)
