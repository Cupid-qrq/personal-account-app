from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import tempfile
import warnings
from contextlib import closing
from io import BytesIO
from pathlib import Path

import pandas as pd

from .config import (
    ATLAS_ARCHIVE_DIR,
    ATLAS_PROCESSED_DIR,
    CANONICAL_COLUMNS,
    COLUMN_ALIASES,
    DB_FILE,
    INCOME_ALIASES,
    INCOME_CATEGORIES,
    MANIFEST_FILE,
    NUMERIC_COLUMNS,
    ORIGIN_DIR,
    RAW_COLUMNS,
)

DEFAULT_CURRENCY = "CNY"
DEFAULT_EXPENSE_PRIMARY = "其它"
DEFAULT_EXPENSE_SECONDARY = "未分类"


def _read_bytes(content: bytes, suffix: str) -> pd.DataFrame:
    suffix = suffix.lower()
    if suffix in {".xlsx", ".xls"}:
        with warnings.catch_warnings():
            warnings.filterwarnings("ignore", message="Workbook contains no default style")
            return pd.read_excel(BytesIO(content), dtype=str)
    for encoding in ("utf-8-sig", "utf-8", "gbk", "gb18030"):
        try:
            return pd.read_csv(BytesIO(content), encoding=encoding, dtype=str)
        except UnicodeDecodeError:
            continue
    raise ValueError("无法识别 CSV 编码，请使用 UTF-8 或 GBK。")


def _rename_columns(frame: pd.DataFrame) -> pd.DataFrame:
    renamed = {col: COLUMN_ALIASES.get(str(col).strip(), str(col).strip()) for col in frame.columns}
    return frame.rename(columns=renamed)


def normalize_records(frame: pd.DataFrame) -> pd.DataFrame:
    """Normalize CSV/XLSX exports into the stable Atlas contract."""
    frame = _rename_columns(frame.copy())
    for col in RAW_COLUMNS:
        if col not in frame.columns:
            frame[col] = ""
    frame = frame[RAW_COLUMNS].copy()
    for col in RAW_COLUMNS:
        if col not in {"金额", "手续费", "优惠券", "时间"}:
            frame[col] = frame[col].fillna("").astype(str).str.strip()

    frame["时间"] = pd.to_datetime(frame["时间"], format="mixed", errors="coerce")
    frame = frame[frame["时间"].notna()].copy()
    frame["金额"] = pd.to_numeric(frame["金额"], errors="coerce").fillna(0.0).abs()
    for col in ["手续费", "优惠券"]:
        frame[col] = pd.to_numeric(frame[col], errors="coerce").fillna(0.0)
    frame["类型"] = frame["类型"].replace({"收入": "收入", "支出": "支出", "转账": "支出"})
    income_mask = frame["分类"].isin(INCOME_CATEGORIES + list(INCOME_ALIASES)) | (
        frame["类型"] == "收入"
    )
    frame.loc[~frame["类型"].isin(["收入", "支出"]) & income_mask, "类型"] = "收入"
    frame.loc[~frame["类型"].isin(["收入", "支出"]) & ~income_mask, "类型"] = "支出"

    frame.loc[frame["类型"] == "收入", "分类"] = frame.loc[frame["类型"] == "收入", "分类"].replace(
        INCOME_ALIASES
    )
    frame.loc[(frame["类型"] == "收入") & (frame["分类"] == ""), "分类"] = "其它"
    frame.loc[frame["类型"] == "收入", "二级分类"] = ""

    expense = frame["类型"] == "支出"
    # The built-in list seeds the editor. An export can contain new categories and
    # must keep them, including unknown children of a familiar parent.
    frame.loc[expense & (frame["分类"] == ""), "分类"] = DEFAULT_EXPENSE_PRIMARY
    frame.loc[expense & (frame["二级分类"] == ""), "二级分类"] = DEFAULT_EXPENSE_SECONDARY
    coffee = (frame["分类"] == "餐饮") & frame["二级分类"].str.casefold().eq("coffee")
    frame.loc[expense & coffee, "二级分类"] = "咖啡"

    frame["币种"] = frame["币种"].replace("", DEFAULT_CURRENCY).fillna(DEFAULT_CURRENCY)
    frame = frame[frame["ID"].astype(str).str.strip().ne("")].copy()
    frame["日期"] = frame["时间"].dt.strftime("%Y-%m-%d")
    frame["月份"] = frame["时间"].dt.to_period("M").astype(str)
    frame["年份"] = frame["时间"].dt.year.astype(int)
    # A correction may move a transaction to an earlier date. Last source row wins.
    frame = frame.drop_duplicates("ID", keep="last").sort_values("时间", kind="stable")
    return frame[CANONICAL_COLUMNS].reset_index(drop=True)


def _source_files(origin_dir: Path = ORIGIN_DIR) -> list[Path]:
    if not origin_dir.exists():
        return []
    files = [
        p
        for p in origin_dir.iterdir()
        if p.is_file()
        and not p.is_symlink()
        and p.suffix.lower() in {".csv", ".xlsx", ".xls"}
        and not p.name.startswith("~")
    ]
    # Manual exports are chronological by filename; confirmed uploads take precedence.
    return sorted(files, key=lambda p: (p.name.startswith("upload_"), p.name))


def _read_source(path: Path) -> pd.DataFrame:
    return normalize_records(_read_bytes(path.read_bytes(), path.suffix))


def _write_sqlite(frame: pd.DataFrame, db_file: Path) -> None:
    db_file.parent.mkdir(parents=True, exist_ok=True)
    sqlite_frame = frame.copy()
    sqlite_frame["时间"] = pd.to_datetime(sqlite_frame["时间"], errors="coerce").dt.strftime(
        "%Y-%m-%d %H:%M:%S"
    )
    for col in NUMERIC_COLUMNS:
        sqlite_frame[col] = pd.to_numeric(sqlite_frame[col], errors="coerce").fillna(0.0)
    with closing(sqlite3.connect(db_file)) as conn:
        sqlite_frame.to_sql("ledger_records", conn, if_exists="replace", index=False)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_ledger_month ON ledger_records(月份)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_ledger_type ON ledger_records(类型)")
        conn.commit()


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def seen_source_hashes(manifest: dict) -> dict:
    seen = {s['name']: s['sha256'] for s in manifest.get('source_files', [])}
    seen.update(manifest.get('seen_sources', {}))
    return seen


def pending_sources(origin: Path, manifest: dict) -> list[Path]:
    seen = seen_source_hashes(manifest)
    return [p for p in _source_files(origin) if p.name not in seen or _sha256(p) != seen[p.name]]


def _replace_export(path: Path, content: bytes) -> None:
    # Excel or an interrupted write must never leave a truncated previous export.
    stream = tempfile.NamedTemporaryFile(dir=path.parent, suffix='.tmp', delete=False)
    temporary = Path(stream.name)
    try:
        with stream:
            stream.write(content)
        temporary.replace(path)
    finally:
        temporary.unlink(missing_ok=True)


def refresh_exports() -> None:
    from . import history

    with history.writer() as store:
        # Serialize materialization with all other ledger writers, including a simultaneous rebuild.
        frame, manifest = store.frame, store.manifest
        ATLAS_ARCHIVE_DIR.mkdir(parents=True, exist_ok=True)
        for month, group in frame.groupby('月份'):
            _replace_export(ATLAS_ARCHIVE_DIR / f'{month}.csv', history.export_csv(group))
        months = set(frame['月份'])
        for path in ATLAS_ARCHIVE_DIR.glob('*.csv'):
            if re.fullmatch(r'\d{4}-(?:0[1-9]|1[0-2])', path.stem) and path.stem not in months:
                path.unlink()
        master = ATLAS_PROCESSED_DIR / 'ledger_atlas.csv'
        if not master.is_file() or _sha256(master) != manifest.get('master_sha256'):
            _replace_export(master, history.export_csv(frame))
        _replace_export(
            MANIFEST_FILE, json.dumps(manifest, ensure_ascii=False, indent=2).encode('utf-8')
        )


def rebuild(origin_dir: Path | None = None) -> dict[str, object]:
    from . import history

    if history.current_revision():
        # Previously imported files and browser edits must not be replayed away.
        with history.writer() as store:
            (origin_dir or ORIGIN_DIR).mkdir(parents=True, exist_ok=True)
            for name, content in store.conn.execute('SELECT name,content FROM atlas_sources'):
                path = (origin_dir or ORIGIN_DIR) / name
                if not path.exists():
                    path.write_bytes(content)
            pending = pending_sources(origin_dir or ORIGIN_DIR, store.manifest)
            if pending:
                frame = pd.concat([store.frame, *[_read_source(p) for p in pending]], ignore_index=True)
                frame = frame.drop_duplicates('ID', keep='last')
                sources = {s['name']: s for s in store.manifest.get('source_files', [])}
                sources.update(
                    {
                        p.name: {'name': p.name, 'bytes': p.stat().st_size, 'sha256': _sha256(p)}
                        for p in pending
                    }
                )
                result = store.commit(
                    frame,
                    'rebuild',
                    '读取新增或更新的来源文件',
                    sources=list(sources.values()),
                    seen_sources={p.name: _sha256(p) for p in pending},
                )
                manifest = result['manifest']
            else:
                frame, manifest = store.frame, store.manifest
        refresh_exports()
        return manifest
    files = _source_files(origin_dir or ORIGIN_DIR)
    frames: list[pd.DataFrame] = []
    raw_rows = 0
    for path in files:
        raw = _read_bytes(path.read_bytes(), path.suffix)
        raw_rows += len(raw)
        cleaned = normalize_records(raw)
        if not cleaned.empty:
            frames.append(cleaned)
    combined = (
        pd.concat(frames, ignore_index=True) if frames else pd.DataFrame(columns=CANONICAL_COLUMNS)
    )
    if not combined.empty:
        combined = (
            combined.drop_duplicates("ID", keep="last")
            .sort_values("时间", kind="stable")
            .reset_index(drop=True)
        )

    ATLAS_PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    ATLAS_ARCHIVE_DIR.mkdir(parents=True, exist_ok=True)
    combined.to_csv(ATLAS_PROCESSED_DIR / "ledger_atlas.csv", index=False, encoding="utf-8-sig")
    for month, group in combined.groupby("月份") if not combined.empty else []:
        group.to_csv(ATLAS_ARCHIVE_DIR / f"{month}.csv", index=False, encoding="utf-8-sig")
    _write_sqlite(combined, DB_FILE)
    master_path = ATLAS_PROCESSED_DIR / "ledger_atlas.csv"
    dates = (
        pd.to_datetime(combined["时间"], errors="coerce")
        if not combined.empty
        else pd.Series(dtype="datetime64[ns]")
    )
    manifest = {
        "version": "atlas-2",
        "generated_at": pd.Timestamp.utcnow().isoformat(),
        "source_files": [
            {"name": p.name, "bytes": p.stat().st_size, "sha256": _sha256(p)} for p in files
        ],
        "raw_rows": raw_rows,
        "rows": int(len(combined)),
        "columns": CANONICAL_COLUMNS,
        "date_min": dates.min().isoformat() if dates.notna().any() else None,
        "date_max": dates.max().isoformat() if dates.notna().any() else None,
        "months": sorted(combined["月份"].dropna().unique().tolist()) if not combined.empty else [],
        "month_counts": {
            str(k): int(v) for k, v in combined["月份"].value_counts().sort_index().items()
        }
        if not combined.empty
        else {},
        "types": {str(k): int(v) for k, v in combined["类型"].value_counts().items()}
        if not combined.empty
        else {},
        "master_sha256": _sha256(master_path),
    }
    MANIFEST_FILE.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return manifest


def load_master() -> pd.DataFrame:
    from . import history

    active = history.snapshot()
    if active is not None:
        return active[0]
    path = ATLAS_PROCESSED_DIR / "ledger_atlas.csv"
    if not path.exists():
        rebuild()
    frame = pd.read_csv(path, encoding="utf-8-sig", dtype=str)
    frame["时间"] = pd.to_datetime(frame["时间"], errors="coerce")
    for col in NUMERIC_COLUMNS:
        frame[col] = pd.to_numeric(frame[col], errors="coerce").fillna(0.0)
    frame['年份'] = pd.to_numeric(frame['年份'], errors='raise').astype(int)
    for col in frame.columns:
        if col not in NUMERIC_COLUMNS and col not in {"年份"}:
            frame[col] = frame[col].fillna("")
    return frame
