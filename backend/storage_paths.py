"""Project-owned storage shared by source and packaged entrypoints."""

import json
import os
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

DATABASE = Path('processed_atlas/ledger_atlas.sqlite3')


def _is_project(folder: Path) -> bool:
    return (
        (folder / 'LedgerAtlas.spec').is_file()
        and (folder / 'backend').is_dir()
        and (folder / 'frontend').is_dir()
    )


def default_data_dir() -> Path:
    if not getattr(sys, 'frozen', False):
        return Path(__file__).resolve().parents[1] / 'data'
    executable = Path(sys.executable).resolve()
    project = next((folder for folder in executable.parents if _is_project(folder)), None)
    if project:
        return project / 'data'
    bundle = Path(getattr(sys, '_MEIPASS', executable.parent / '_internal'))
    marker = bundle / 'project-location.json'
    if marker.exists():
        try:
            location = json.loads(marker.read_text(encoding='utf-8'))
            project = Path(location['project_root'])
            if location['version'] != 1 or not project.is_absolute() or not _is_project(project):
                raise ValueError()
            return project.resolve() / 'data'
        except (ValueError, KeyError, TypeError, OSError) as exc:
            raise ValueError(
                '找不到此程序绑定的账本项目。请恢复项目目录，或使用 --data-dir 明确指定已恢复的账本。'
            ) from exc
    return executable.parent / 'data'


def writable_path(path: Path) -> Path:
    if not path.is_absolute():
        raise ValueError(f'请指定非 C 盘的绝对路径：{path}')
    path = path.resolve()
    if os.name == 'nt':
        drive = path.drive.removeprefix('\\\\?\\').upper()
        if len(drive) != 2 or drive[1] != ':' or drive == 'C:':
            raise ValueError(f'账本和备份须保存在本机非 C 盘：{path}')
        if not Path(path.anchor).is_dir():
            raise ValueError(f'找不到 {path.anchor}，请接回数据盘或用 --data-dir 指定已有账本。')
    return path


def account_file(data: Path) -> Path:
    return data.with_name(data.name + '.accounts.json')


def _state_file(data: Path) -> Path:
    return data.with_name(data.name + '.desktop-state.json')


def registered_state(data: Path) -> dict | None:
    path = _state_file(data)
    if not path.exists():
        return None
    try:
        record = json.loads(path.read_text(encoding='utf-8'))
        if record['version'] != 1 or type(record['has_account']) is not bool:
            raise ValueError()
        return record
    except (ValueError, KeyError, TypeError) as exc:
        raise ValueError(f'账本启动记录损坏，请恢复该文件：{path}') from exc


def _check_database(data: Path) -> None:
    database = data / DATABASE
    if not database.is_file():
        raise ValueError(f'原账本数据库缺失，请从备份恢复后再打开：{database}')
    try:
        with closing(sqlite3.connect(database.as_uri() + '?mode=ro', uri=True)) as db:
            db.execute('SELECT 1 FROM ledger_records LIMIT 1').fetchone()
            version_tables = {
                row[0]
                for row in db.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('atlas_state','atlas_versions')"
                )
            }
            if version_tables:
                head = db.execute(
                    'SELECT 1 FROM atlas_state s JOIN atlas_versions v '
                    'ON s.revision=v.revision WHERE s.id=1'
                ).fetchone()
                if not head:
                    raise ValueError(f'当前账单版本缺失，请从完整备份恢复：{database}')
            elif not (database.parent / 'ledger_atlas.csv').is_file():
                raise ValueError(f'原账本的明细文件缺失，请从完整备份恢复：{data}')
    except sqlite3.DatabaseError as exc:
        raise ValueError(f'无法读取账本数据库，请从完整备份恢复：{database}') from exc


def check_registered(data: Path) -> dict | None:
    state = registered_state(data)
    if state:
        _check_database(data)
        if state['has_account'] and not account_file(data).is_file():
            raise ValueError(f'原 Cupid 账号文件缺失，请恢复：{account_file(data)}')
    return state


def register(data: Path) -> None:
    previous = check_registered(data)
    if previous is None:
        _check_database(data)
    record = {'version': 1, 'has_account': account_file(data).is_file()}
    if previous != record:
        path = _state_file(data)
        temporary = path.with_suffix('.tmp')
        temporary.write_text(json.dumps(record), encoding='utf-8')
        temporary.replace(path)
