"""Transactional ledger snapshots. Source files are never edited in place.

SQLite is the authority after the first write. CSV/month archives are reproducible
exports; a failed export cannot expose a partially committed ledger to readers.
"""

import hashlib
import json
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime, timezone
from uuid import uuid4

import pandas as pd

from . import ingest
from .config import CANONICAL_COLUMNS, NUMERIC_COLUMNS, RAW_COLUMNS
from .imports import _diff_value


class ConflictError(ValueError):
    pass


def _pack(frame):
    records = frame.copy()
    records['时间'] = pd.to_datetime(records['时间']).dt.strftime('%Y-%m-%d %H:%M:%S')
    return records.to_json(orient='records', force_ascii=False, double_precision=10)


def _unpack(payload):
    frame = pd.DataFrame(json.loads(payload), columns=CANONICAL_COLUMNS)
    frame['时间'] = pd.to_datetime(frame['时间'])
    for column in NUMERIC_COLUMNS:
        frame[column] = pd.to_numeric(frame[column])
    return frame


def current_revision():
    if not ingest.DB_FILE.exists():
        return None
    with closing(sqlite3.connect(ingest.DB_FILE)) as conn:
        if not conn.execute("SELECT 1 FROM sqlite_master WHERE name='atlas_state'").fetchone():
            return None
        row = conn.execute('SELECT revision FROM atlas_state WHERE id=1').fetchone()
        return row[0] if row else None


def snapshot(revision=None):
    if not ingest.DB_FILE.exists():
        return None
    with closing(sqlite3.connect(ingest.DB_FILE)) as conn:
        if not conn.execute("SELECT 1 FROM sqlite_master WHERE name='atlas_versions'").fetchone():
            return None
        row = conn.execute(
            'SELECT payload, manifest, revision FROM atlas_versions WHERE revision=COALESCE(?, (SELECT revision FROM atlas_state WHERE id=1))',
            (revision,),
        ).fetchone()
        return (_unpack(row[0]), json.loads(row[1]), row[2]) if row else None


def revision():
    current = current_revision()
    if current:
        return current
    path = ingest.ATLAS_PROCESSED_DIR / 'ledger_atlas.csv'
    return 'baseline-' + ingest._sha256(path) if path.exists() else 'empty'


def changes(before, after):
    old = {str(r['ID']): r for _, r in before.iterrows()}
    new = {str(r['ID']): r for _, r in after.iterrows()}
    result = []
    for ident in sorted(old.keys() | new.keys()):
        a, b = old.get(ident, {}), new.get(ident, {})
        fields = []
        for field in RAW_COLUMNS:
            if field == 'ID':
                continue
            av, bv = _diff_value(a.get(field, ''), field), _diff_value(b.get(field, ''), field)
            if av != bv:
                fields.append({'field': field, 'before': av, 'after': bv})
        if fields:
            result.append(
                {
                    'id': ident,
                    'action': '新增' if ident not in old else '移除' if ident not in new else '修改',
                    'fields': fields,
                }
            )
    return result


def _manifest(frame, sources, seen_sources, raw_rows):
    # The master checksum describes the bytes exported from the persisted snapshot.
    csv = export_csv(_unpack(_pack(frame)))
    dates = pd.to_datetime(frame['时间'])
    return {
        'version': 'atlas-3',
        'generated_at': datetime.now(timezone.utc).isoformat(),
        'source_files': sources,
        'seen_sources': seen_sources,
        'raw_rows': raw_rows,
        'rows': len(frame),
        'columns': CANONICAL_COLUMNS,
        'date_min': dates.min().isoformat() if len(frame) else None,
        'date_max': dates.max().isoformat() if len(frame) else None,
        'months': sorted(frame['月份'].unique().tolist()) if len(frame) else [],
        'month_counts': {str(k): int(v) for k, v in frame['月份'].value_counts().sort_index().items()},
        'types': {str(k): int(v) for k, v in frame['类型'].value_counts().items()},
        'master_sha256': hashlib.sha256(csv).hexdigest(),
    }


class Writer:
    def __init__(self, conn):
        self.conn = conn
        head = conn.execute('SELECT revision FROM atlas_state WHERE id=1').fetchone()
        if head:
            self.revision = head[0]
            payload, manifest = conn.execute(
                'SELECT payload,manifest FROM atlas_versions WHERE revision=?', head
            ).fetchone()
            self.frame, self.manifest = _unpack(payload), json.loads(manifest)
        else:
            self.frame = ingest.load_master()
            self.manifest = (
                json.loads(ingest.MANIFEST_FILE.read_text(encoding='utf-8'))
                if ingest.MANIFEST_FILE.exists()
                else {}
            )
            self.revision = revision()
            self._insert(self.revision, None, 'baseline', '初始账单快照', self.frame, self.manifest, [])

    def _insert(self, rev, parent, kind, label, frame, manifest, diff):
        self.conn.execute(
            'INSERT INTO atlas_versions VALUES (?,?,?,?,?,?,?,?)',
            (
                rev,
                parent,
                datetime.now(timezone.utc).isoformat(),
                kind,
                label,
                _pack(frame),
                json.dumps(manifest, ensure_ascii=False),
                json.dumps(diff, ensure_ascii=False),
            ),
        )
        self.conn.execute('INSERT OR REPLACE INTO atlas_state VALUES (1,?)', (rev,))

    def check(self, expected):
        if expected is not None and expected != self.revision:
            raise ConflictError('账本已被其他操作更新。请重新读取最新数据后再保存。')

    def commit(self, frame, kind, label, sources=None, seen_sources=None, raw_rows=None):
        frame = frame[CANONICAL_COLUMNS].sort_values('时间', kind='stable').reset_index(drop=True)
        diff = changes(self.frame, frame)
        if not diff and kind == 'edit':
            return {'revision': self.revision, 'manifest': self.manifest, 'changes': []}
        sources = self.manifest.get('source_files', []) if sources is None else sources
        seen = self.manifest.get(
            'seen_sources', {s['name']: s['sha256'] for s in self.manifest.get('source_files', [])}
        )
        seen.update(seen_sources or {})
        manifest = _manifest(
            frame,
            sources,
            seen,
            self.manifest.get('raw_rows', len(frame)) if raw_rows is None else raw_rows,
        )
        rev = uuid4().hex
        self._insert(rev, self.revision, kind, label, frame, manifest, diff)
        # Keep the SQL table and snapshot head in the same SQLite transaction.
        self.conn.execute('DELETE FROM ledger_records')
        columns = ','.join('"' + c + '"' for c in CANONICAL_COLUMNS)
        values = json.loads(_pack(frame))
        self.conn.executemany(
            f'INSERT INTO ledger_records ({columns}) VALUES ({",".join("?" for _ in CANONICAL_COLUMNS)})',
            [tuple(row[c] for c in CANONICAL_COLUMNS) for row in values],
        )
        return {'revision': rev, 'manifest': manifest, 'changes': diff}


@contextmanager
def writer():
    # BEGIN IMMEDIATE serializes writers across threads AND processes. Readers
    # see either the old transaction or the complete new transaction.
    ingest.load_master()
    with closing(sqlite3.connect(ingest.DB_FILE, timeout=30)) as conn:
        conn.execute('PRAGMA synchronous=FULL')
        conn.execute('BEGIN IMMEDIATE')
        try:
            conn.execute(
                'CREATE TABLE IF NOT EXISTS atlas_versions (revision TEXT PRIMARY KEY,parent TEXT,created_at TEXT,kind TEXT,label TEXT,payload TEXT,manifest TEXT,changes TEXT)'
            )
            conn.execute(
                'CREATE TABLE IF NOT EXISTS atlas_state (id INTEGER PRIMARY KEY,revision TEXT)'
            )
            conn.execute(
                'CREATE TABLE IF NOT EXISTS atlas_sources (name TEXT PRIMARY KEY,content BLOB,sha256 TEXT)'
            )
            yield Writer(conn)
            conn.commit()
        except BaseException:
            conn.rollback()
            raise


def list_history(limit=50, offset=0, query=''):
    if not current_revision():
        return []
    with closing(sqlite3.connect(ingest.DB_FILE)) as conn:
        rows = conn.execute(
            'SELECT revision,parent,created_at,kind,label,changes FROM atlas_versions WHERE instr(label, ?) > 0 OR instr(created_at, ?) > 0 ORDER BY rowid DESC LIMIT ? OFFSET ?',
            (query, query, limit, offset),
        ).fetchall()
    return [
        {
            'revision': r[0],
            'parent': r[1],
            'created_at': r[2],
            'kind': r[3],
            'label': r[4],
            'changed_rows': len(json.loads(r[5])),
        }
        for r in rows
    ]


def version_changes(rev):
    if not current_revision():
        return None
    with closing(sqlite3.connect(ingest.DB_FILE)) as conn:
        row = conn.execute('SELECT changes FROM atlas_versions WHERE revision=?', (rev,)).fetchone()
        return json.loads(row[0]) if row else None


def restore(target, expected):
    with writer() as store:
        store.check(expected)
        row = store.conn.execute(
            'SELECT payload,manifest FROM atlas_versions WHERE revision=?', (target,)
        ).fetchone()
        if not row:
            raise ValueError('找不到该账单快照。')
        frame, manifest = _unpack(row[0]), json.loads(row[1])
        return store.commit(
            frame,
            'restore',
            '恢复账单快照 ' + target[:8],
            sources=manifest.get('source_files', []),
            raw_rows=manifest.get('raw_rows', len(frame)),
        )


def export_csv(frame):
    return frame.to_csv(index=False).encode('utf-8-sig')
