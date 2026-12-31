from __future__ import annotations

import json
import os
import threading
from datetime import datetime
from pathlib import Path
from typing import Literal
from uuid import uuid4

import pandas as pd
from fastapi import FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool

from . import accounts, history, ingest
from .analytics import default_month, patterns, summary, transaction_rows
from .annual import year_review
from .comparison import compare_months
from .config import ADMIN_TOKEN, APP_NAME, APP_VERSION, FRONTEND_DIR, ORIGIN_DIR
from .editing import (
    CategoryChange,
    NewTransaction,
    TransactionInput,
    category_options,
    classify_expenses,
    create_transaction,
    edit_transaction,
    remove_transaction,
)
from .imports import MAX_UPLOAD_BYTES, preserve_tags, preview_import
from .ingest import (
    _read_bytes,
    _replace_export,
    _sha256,
    _source_files,
    load_master,
    normalize_records,
    pending_sources,
    refresh_exports,
    seen_source_hashes,
)
from .preferences import PlanConflict, budget_details, get_reviews, set_budget, set_review

app = FastAPI(title=APP_NAME, version=APP_VERSION)
app.include_router(accounts.router)


@app.middleware('http')
async def household_permissions(request: Request, call_next):
    path = request.url.path
    if path.startswith('/api/'):
        write = request.method not in ('GET', 'HEAD', 'OPTIONS')
        origin = request.headers.get('origin')
        allowed_origins = {
            str(request.base_url).rstrip('/'),
            'http://localhost:5173',
            'http://127.0.0.1:5173',
        }
        if write and origin and origin not in allowed_origins:
            return JSONResponse({'detail': '无法从其他网站修改家庭账本。'}, status_code=403)
        protected = (
            (write and not path.startswith('/api/auth/'))
            or path.startswith('/api/history')
            or path in ('/api/export/ledger.csv', '/api/export/backup.zip')
        )
        if protected and not accounts.is_admin(request):
            return JSONResponse(
                {'detail': '当前为家人身份，没有此操作权限。请登录 Cupid 管理员。'}, status_code=403
            )
    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST", "PUT"],
    allow_headers=["*"],
)

_lock = threading.RLock()
_frame = None
_stamp: str | None = None


def _snapshot_data():
    global _frame, _stamp
    with _lock:
        head = history.current_revision()
        if head and head == _stamp and _frame is not None:
            return _frame, _stamp
        active = history.snapshot()
        if active:
            _frame, _, _stamp = active
        else:
            _frame = load_master()
            _stamp = history.revision()
        return _frame, _stamp


def _data():
    return _snapshot_data()[0]


def _require_admin(token: str | None) -> None:
    if ADMIN_TOKEN and token != ADMIN_TOKEN:
        raise HTTPException(status_code=401, detail="需要有效的管理令牌。")


@app.get("/api/health")
def health() -> dict[str, object]:
    frame = _data()
    return {
        "ok": True,
        "app": APP_NAME,
        "version": APP_VERSION,
        "rows": int(len(frame)),
        "auth_required": bool(ADMIN_TOKEN),
    }


@app.get("/api/summary")
def get_summary(month: str | None = None) -> dict[str, object]:
    frame, revision = _snapshot_data()
    result = summary(frame, month, get_reviews())
    if result["month"]:
        previous = (result.get("comparison") or {}).get("month")
        result.update(
            budget_details(result["month"], previous if previous in result["months"] else None)
        )
    else:
        result.update(budget=None, budget_limits={}, previous_plan=None, budget_version="initial")
    result['revision'] = revision
    for row in result['recent']:
        row['revision'] = revision
    return result


@app.get("/api/patterns")
def get_patterns(month: str | None = None) -> dict[str, object]:
    return patterns(_data(), month, get_reviews())


@app.get("/api/annual")
def annual(year: int = Query(ge=1900, le=2099)):
    frame, revision = _snapshot_data()
    try:
        return year_review(frame, year, get_reviews(), revision)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc


@app.get("/api/transactions")
def transactions(month: str | None = None, scope: Literal["month", "year", "all"] = "month"):
    frame, revision = _snapshot_data()
    months = sorted(frame["月份"].dropna().astype(str).unique())
    selected = month if month in months else default_month(months)
    if scope == "year" and selected:
        frame = frame.loc[frame["月份"].str.startswith(selected[:4] + "-")]
    elif scope == "month":
        frame = frame.loc[frame["月份"].eq(selected)]
    view = frame.sort_values("时间", ascending=False, kind="stable")
    return {
        "month": selected,
        "scope": scope,
        "rows": transaction_rows(view, revision),
        "revision": revision,
    }


@app.get("/api/data-room")
def data_room(request: Request) -> dict[str, object]:
    active = history.snapshot()
    if active:
        frame, manifest, revision = active
    else:
        frame = _data()
        path = ORIGIN_DIR.parent / 'processed_atlas' / 'dataset_manifest.json'
        manifest = json.loads(path.read_text(encoding='utf-8')) if path.exists() else {}
        revision = history.revision()
    review_counts = {
        'uncategorized': int(
            (frame['类型'].eq('支出') & frame['二级分类'].fillna('').isin(['', '未分类'])).sum()
        )
        if not frame.empty
        else 0,
        'tagged': int(frame['标签'].fillna('').astype(str).str.strip().ne('').sum())
        if not frame.empty
        else 0,
        'duplicate_ids': int(frame['ID'].duplicated().sum()) if not frame.empty else 0,
    }
    if not accounts.is_admin(request):
        return {
            'manifest': {
                key: manifest.get(key)
                for key in ('rows', 'months', 'date_min', 'date_max', 'month_counts')
            }
            | {'source_count': len(manifest.get('source_files', []))},
            **review_counts,
        }
    return {
        "manifest": manifest,
        "pending_sources": [
            {"name": p.name, "bytes": p.stat().st_size} for p in pending_sources(ORIGIN_DIR, manifest)
        ],
        **(
            {
                "storage": {
                    "data_dir": str(ORIGIN_DIR.parent),
                    "backup_dir": str(ORIGIN_DIR.parent.parent / 'backups'),
                }
            }
            if os.environ.get('LEDGER_DESKTOP') == '1'
            else {}
        ),
        "null_counts": {
            str(k): int(v) for k, v in frame.isna().sum().sort_values(ascending=False).head(8).items()
        },
        **review_counts,
        "columns": list(frame.columns),
        "revision": revision,
    }


async def _upload_bytes(file: UploadFile | None, source: str | None) -> tuple[bytes, str]:
    if file is not None and source is None:
        return await file.read(MAX_UPLOAD_BYTES + 1), Path(file.filename or "").name
    if source and file is None:

        def read_local():
            path = next((p for p in _source_files(ORIGIN_DIR) if p.name == source), None)
            if path is None:
                raise HTTPException(400, '来源文件已移除或名称无效，请重新选择。')
            with path.open('rb') as stream:
                return stream.read(MAX_UPLOAD_BYTES + 1), path.name

        return await run_in_threadpool(read_local)
    raise HTTPException(400, '请一次选择一份账单文件。')


@app.post("/api/import/preview")
async def preview_file(
    file: UploadFile | None = File(None),
    source: str | None = Form(None),
    x_admin_token: str | None = Header(default=None),
) -> dict:
    _require_admin(x_admin_token)
    content, name = await _upload_bytes(file, source)
    try:

        def preview():
            with _lock:
                active = history.snapshot()
                if active:
                    frame, manifest, revision = active
                else:
                    frame, revision = _snapshot_data()
                    manifest = json.loads(ingest.MANIFEST_FILE.read_text(encoding='utf-8'))
                result = preview_import(
                    content,
                    Path(name).suffix.lower(),
                    frame,
                    sources=manifest.get('source_files', []),
                    origin=ORIGIN_DIR,
                )
                result['revision'] = revision
                return result

        return await run_in_threadpool(preview)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def _commit_import(
    content: bytes, name: str, expected: str | None, local: bool, digest: str | None
) -> dict:
    global _stamp
    suffix = Path(name).suffix.lower()
    with _lock:
        with history.writer() as store:
            store.check(expected)
            sources = store.manifest.get('source_files', [])
            preview = preview_import(content, suffix, store.frame, sources=sources, origin=ORIGIN_DIR)
            if local and preview['sha256'] != digest:
                raise history.ConflictError('来源文件已变化，请重新预览后确认。')
            if not preview['valid']:
                raise ValueError('账单含无效行，请修正预览中的问题后重新导入。')
            ORIGIN_DIR.mkdir(parents=True, exist_ok=True)
            stored = next((s for s in sources if s['name'] == preview['matched_source']), None)
            local_pending = local and seen_source_hashes(store.manifest).get(name) != preview['sha256']
            original_bytes = content
            if stored and not local_pending:
                safe_name = stored['name']
                if stored['sha256'] != preview['sha256']:
                    blob = store.conn.execute(
                        'SELECT content FROM atlas_sources WHERE name=?', (safe_name,)
                    ).fetchone()
                    original_bytes = blob[0] if blob else None
                result = {'manifest': store.manifest, 'revision': store.revision}
            else:
                # Keep every accepted original in the transaction with its snapshot.
                # Existing source files are never overwritten with different bytes.
                safe_name = (
                    f"upload_{datetime.now().strftime('%Y%m%d_%H%M%S_%f')}_{uuid4().hex[:8]}{suffix}"
                )
                same_local = next(
                    (
                        p
                        for p in _source_files(ORIGIN_DIR)
                        if p.name == name and _sha256(p) == preview['sha256']
                    ),
                    None,
                )
                if (
                    same_local
                    and not any(s['name'] == name for s in sources)
                    and not store.conn.execute(
                        'SELECT 1 FROM atlas_sources WHERE name=?', (name,)
                    ).fetchone()
                ):
                    safe_name = name
                store.conn.execute(
                    'INSERT INTO atlas_sources VALUES (?,?,?)', (safe_name, content, preview['sha256'])
                )
                combined = store.frame
                if not stored:
                    incoming = preserve_tags(
                        normalize_records(_read_bytes(content, suffix)), store.frame
                    )
                    combined = pd.concat([store.frame, incoming], ignore_index=True).drop_duplicates(
                        'ID', keep='last'
                    )
                source_info = {
                    'name': safe_name,
                    'display_name': name,
                    'bytes': len(content),
                    'sha256': preview['sha256'],
                    'records_sha256': preview['records_sha256'],
                    'raw_rows': preview['raw_rows'],
                }
                seen = {safe_name: preview['sha256']}
                if same_local:
                    seen[name] = preview['sha256']
                result = store.commit(
                    combined,
                    'import',
                    f"导入账单 · 新增 {preview['new_rows']} / 修改 {preview['updated_rows']}",
                    sources=[*sources, source_info],
                    seen_sources=seen,
                    raw_rows=store.manifest.get('raw_rows', len(store.frame)) + preview['raw_rows'],
                )
        _stamp = None
        warning = None
        try:
            original = ORIGIN_DIR / safe_name
            if not original.exists() and original_bytes is not None:
                _replace_export(original, original_bytes)
            refresh_exports()
        except OSError:
            warning = (
                '账本已保存，部分磁盘副本未更新。请关闭打开的 CSV、检查目录可写，再重新导入同一文件。'
            )
        return {
            "ok": True,
            "stored_as": safe_name,
            **result,
            **{k: preview[k] for k in ('new_rows', 'updated_rows', 'unchanged_rows')},
            'warning': warning,
        }


@app.post("/api/import")
async def import_file(
    file: UploadFile | None = File(None),
    source: str | None = Form(None),
    sha256: str | None = Form(None),
    x_admin_token: str | None = Header(default=None),
    x_ledger_revision: str | None = Header(default=None),
) -> dict:
    _require_admin(x_admin_token)
    content, name = await _upload_bytes(file, source)
    try:
        return await run_in_threadpool(
            _commit_import, content, name, x_ledger_revision, source is not None, sha256
        )
    except history.ConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get('/api/categories')
def categories():
    return category_options(_data())


def _save_change(operation, *args):
    try:
        result = operation(*args)
    except history.ConflictError as exc:
        raise HTTPException(409, str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(404 if operation is history.restore else 400, str(exc)) from exc
    try:
        refresh_exports()
    except OSError:
        result['warning'] = '账本已保存。部分导出文件被占用，请关闭文件后重新生成归档。'
    return result


@app.post('/api/transactions', status_code=201)
def add_transaction(body: NewTransaction, x_admin_token: str | None = Header(default=None)):
    _require_admin(x_admin_token)
    return _save_change(create_transaction, body)


@app.post('/api/transactions/classify')
def classify_transactions(body: CategoryChange, x_admin_token: str | None = Header(default=None)):
    _require_admin(x_admin_token)
    return _save_change(classify_expenses, body)


@app.put('/api/transactions/{ident}')
def update_transaction(
    ident: str, body: TransactionInput, x_admin_token: str | None = Header(default=None)
):
    _require_admin(x_admin_token)
    return _save_change(edit_transaction, ident, body)


class RestoreInput(BaseModel):
    revision: str = Field(min_length=1, max_length=100)


@app.post('/api/transactions/{ident}/remove')
def delete_transaction(
    ident: str, body: RestoreInput, x_admin_token: str | None = Header(default=None)
):
    _require_admin(x_admin_token)
    return _save_change(remove_transaction, ident, body.revision)


@app.get('/api/transactions/{ident}')
def current_transaction(ident: str):
    frame, revision = _snapshot_data()
    found = frame[frame['ID'].astype(str) == ident]
    if found.empty:
        raise HTTPException(404, '该账单已不存在。你的草稿仍保留，请核对后返回账单列表。')
    row = found.iloc[0]
    return {
        'id': ident,
        'revision': revision,
        'date': str(row['时间']),
        'category': str(row['分类']),
        'subcategory': str(row.get('二级分类') or '未分类'),
        'type': str(row['类型']),
        'amount': round(float(row['金额']), 2),
        'note': str(row.get('备注') or ''),
        'account': str(row.get('账户1') or ''),
        'book': str(row.get('账本') or ''),
        'tags': str(row.get('标签') or ''),
        'currency': str(row.get('币种') or 'CNY'),
    }


@app.get('/api/history')
def ledger_history(
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    query: str = Query('', max_length=100),
):
    versions = history.list_history(limit + 1, offset, query)
    return {
        'revision': history.revision(),
        'versions': versions[:limit],
        'has_more': len(versions) > limit,
    }


@app.get('/api/history/{revision}/changes')
def history_changes(revision: str):
    diff = history.version_changes(revision)
    if diff is None:
        raise HTTPException(404, '找不到该账单快照。')
    return {'changes': diff}


@app.get('/api/history/{revision}/preview')
def restore_preview(revision: str):
    target = history.snapshot(revision)
    if target is None:
        raise HTTPException(404, '找不到该账单快照。')
    current = history.snapshot()
    return {
        'revision': current[2],
        'changes': history.changes(current[0], target[0]),
        'rows': len(target[0]),
    }


@app.post('/api/history/{revision}/restore')
def restore_history(
    revision: str, body: RestoreInput, x_admin_token: str | None = Header(default=None)
):
    _require_admin(x_admin_token)
    return _save_change(history.restore, revision, body.revision)


@app.get('/api/export/annual/{year}.{fmt}')
def export_annual_report(year: int, fmt: Literal['pdf', 'png']):
    from .annual_report import render_annual_report

    if not 1900 <= year <= 2099:
        raise HTTPException(404, '没有该年度的账单。')
    body = render_annual_report(annual(year), fmt)
    return Response(
        body,
        media_type='application/pdf' if fmt == 'pdf' else 'image/png',
        headers={
            'Content-Disposition': f'attachment; filename="Ledger-Atlas-{year}.{fmt}"',
            'Cache-Control': 'no-store',
        },
    )


@app.get('/api/export/monthly/{month}.{fmt}')
def export_monthly_report(month: str, fmt: Literal['pdf', 'png']):
    from .monthly_report import render_monthly_report

    data = get_summary(month)
    if data['month'] != month:
        raise HTTPException(404, '该月份没有已记账流水。')
    body = render_monthly_report(data, fmt)
    return Response(
        body,
        media_type='application/pdf' if fmt == 'pdf' else 'image/png',
        headers={
            'Content-Disposition': f'attachment; filename="Ledger-Atlas-{month}.{fmt}"',
            'Cache-Control': 'no-store',
        },
    )


@app.get('/api/export/ledger.csv')
def export_ledger():
    return Response(
        history.export_csv(_data()),
        media_type='text/csv; charset=utf-8',
        headers={'Content-Disposition': 'attachment; filename="Ledger-Atlas-backup.csv"'},
    )


@app.get('/api/export/backup.zip')
def export_backup():
    import tempfile

    from scripts.backup_atlas import create_backup

    scratch = ORIGIN_DIR.parent.parent / '.runtime' / 'temp'
    scratch.mkdir(parents=True, exist_ok=True)
    temporary = tempfile.TemporaryDirectory(prefix='ledger-backup-', dir=scratch)
    archive = Path(temporary.name) / 'Ledger-Atlas-backup.zip'
    try:
        with _lock:
            create_backup(ORIGIN_DIR.parent, archive)
        return FileResponse(
            archive,
            filename=f'Ledger-Atlas-{datetime.now():%Y%m%d-%H%M%S}-backup.zip',
            media_type='application/zip',
            background=BackgroundTask(temporary.cleanup),
        )
    except BaseException:
        temporary.cleanup()
        raise


@app.post('/api/desktop/backup')
def backup_on_disk():
    if os.environ.get('LEDGER_DESKTOP') != '1':
        raise HTTPException(404)
    from scripts.backup_atlas import create_backup

    root = ORIGIN_DIR.parent
    archive = root.parent / 'backups' / f'Ledger-Atlas-{datetime.now():%Y%m%d-%H%M%S-%f}.zip'
    try:
        with _lock:
            create_backup(root, archive)
    except (OSError, ValueError) as exc:
        raise HTTPException(
            500, detail=f'备份未能保存，请检查目录和剩余空间：{archive.parent}'
        ) from exc
    return {'path': str(archive)}


@app.get('/api/comparison')
def comparison(
    month: str,
    against: str,
    mode: Literal['same_days', 'full'] = 'same_days',
    include_history: bool = True,
):
    try:
        return compare_months(_data(), month, against, mode, get_reviews(), include_history)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


class BudgetInput(BaseModel):
    amount: float | None = Field(default=None, ge=0.01, le=10000000, allow_inf_nan=False)
    limits: dict[str, float] | None = None
    version: str | None = Field(default=None, max_length=64)


class ReviewInput(BaseModel):
    note: str = Field(default="", max_length=800)
    status: Literal["auto", "in_progress", "closed"] = "auto"


@app.put("/api/reviews/{month}")
def update_review(
    month: str, body: ReviewInput, x_admin_token: str | None = Header(default=None)
) -> dict:
    _require_admin(x_admin_token)
    if month not in set(_data()["月份"].astype(str)):
        raise HTTPException(status_code=404, detail="该月份没有账单，请先导入记录。")
    return set_review(month, body.note, body.status)


@app.put("/api/budgets/{month}")
def update_budget(
    month: str, body: BudgetInput, x_admin_token: str | None = Header(default=None)
) -> dict:
    _require_admin(x_admin_token)
    import re

    if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
        raise HTTPException(status_code=400, detail="月份格式应为 YYYY-MM。")
    try:
        available = set(category_options(_data())["expense"]) if body.limits else None
        return set_budget(month, body.amount, body.limits, body.version, available)
    except PlanConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.get("/")
def index() -> FileResponse:
    if not (FRONTEND_DIR / "index.html").exists():
        raise HTTPException(
            status_code=503, detail="前端尚未构建，请在 frontend 目录运行 npm ci 和 npm run build。"
        )
    return FileResponse(FRONTEND_DIR / "index.html")


app.mount("/assets", StaticFiles(directory=FRONTEND_DIR / "assets", check_dir=False), name="assets")
