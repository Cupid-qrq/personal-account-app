"""Validate before writing any source or derived data."""

import hashlib
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

import pandas as pd

from .config import NUMERIC_COLUMNS, RAW_COLUMNS
from .ingest import _read_bytes, _rename_columns, normalize_records

MAX_UPLOAD_BYTES = 10 * 1024 * 1024


def _diff_value(value, field: str) -> str:
    if pd.isna(value) or value == "":
        return ""
    if field == "时间":
        return pd.Timestamp(value).strftime("%Y-%m-%d %H:%M:%S")
    if field in {"金额", "手续费", "优惠券"}:
        return f"{float(value):.2f}"
    return str(value).strip()


def _changes(cleaned: pd.DataFrame, existing: pd.DataFrame) -> tuple[int, list]:
    if existing.empty:
        return 0, []
    old = existing.set_index("ID")
    changes, count = [], 0
    for _, row in cleaned.iterrows():
        if row["ID"] not in old.index:
            continue
        before = old.loc[row["ID"]]
        fields = []
        for field in RAW_COLUMNS:
            if field == "ID":
                continue
            a, b = _diff_value(before.get(field, ""), field), _diff_value(row.get(field, ""), field)
            if a != b:
                fields.append({"field": field, "before": a, "after": b})
        if fields:
            count += 1
            if len(changes) < 20:
                changes.append({"id": str(row["ID"]), "fields": fields})
    return count, changes


def _record_digest(cleaned: pd.DataFrame) -> str:
    rows = cleaned[RAW_COLUMNS].sort_values('ID').copy()
    rows[NUMERIC_COLUMNS] = rows[NUMERIC_COLUMNS].astype(float)
    csv = rows.to_csv(
        index=False, lineterminator='\n', date_format='%Y-%m-%d %H:%M:%S.%f', float_format='%.17g'
    )
    return hashlib.sha256(csv.encode('utf-8')).hexdigest()


def _matching_source(sources: list, origin: Path | None, digest: str, records_digest: str, count: int):
    for source in sources:
        if source['sha256'] == digest or source.get('records_sha256') == records_digest:
            return source['name']
    # Older manifests stored only the original byte checksum. Derive equivalence
    # from the verified original, never from the ledger that may since have been edited.
    for source in sources:
        if not origin or 'records_sha256' in source or source.get('raw_rows', count) != count:
            continue
        name = source['name']
        path = origin / name
        if (
            name != Path(name).name
            or path.is_symlink()
            or not path.is_file()
            or path.stat().st_size > MAX_UPLOAD_BYTES
        ):
            continue
        content = path.read_bytes()
        if hashlib.sha256(content).hexdigest() == source['sha256']:
            previous = normalize_records(_read_bytes(content, path.suffix))
            if _record_digest(previous) == records_digest:
                return name
    return None


def preserve_tags(cleaned: pd.DataFrame, existing: pd.DataFrame) -> pd.DataFrame:
    """An empty tag cell in an export should not erase a local annotation."""
    if existing.empty or '标签' not in existing:
        return cleaned
    labels = existing.set_index('ID')['标签']
    previous = cleaned['ID'].map(labels).fillna('')
    return cleaned.assign(标签=cleaned['标签'].where(cleaned['标签'].ne(''), previous))


def preview_import(
    content: bytes, suffix: str, existing: pd.DataFrame, *, sources=(), origin=None
) -> dict:
    if suffix not in {".csv", ".xlsx", ".xls"}:
        raise ValueError("请选择 CSV、XLSX 或 XLS 账单。")
    if not content:
        raise ValueError("文件为空，请重新导出账单。")
    if len(content) > MAX_UPLOAD_BYTES:
        raise ValueError("文件超过 10 MB，请分批导入。")
    try:
        raw = _rename_columns(_read_bytes(content, suffix))
    except Exception as exc:
        raise ValueError("无法读取文件，请检查格式或重新导出。") from exc
    missing = [col for col in ["ID", "时间", "分类", "类型", "金额"] if col not in raw.columns]
    if missing:
        raise ValueError("缺少必要列：" + "、".join(missing))
    if raw.empty:
        raise ValueError("文件没有账单记录。")
    issues = []
    for idx, row in raw.iterrows():
        reasons = []
        if pd.isna(row["ID"]) or not str(row["ID"]).strip():
            reasons.append("ID 为空")
        stamp = pd.to_datetime(row["时间"], errors="coerce")
        if pd.isna(stamp) or not 1900 <= stamp.year <= 2099 or stamp.tzinfo is not None:
            reasons.append("请使用 1900–2099 年的本地时间")
        try:
            amount = Decimal(str(row["金额"]))
            if (
                not amount.is_finite()
                or abs(amount) > 10000000
                or amount != amount.quantize(Decimal('0.01'))
            ):
                raise ValueError()
        except (ValueError, TypeError, InvalidOperation):
            reasons.append("金额无效或超过两位小数")
        if str(row["类型"]).strip() not in {"收入", "支出"}:
            reasons.append("收支类型仅支持收入/支出")
        if (
            "币种" in raw
            and pd.notna(row.get("币种"))
            and str(row["币种"]).strip() not in {"", "CNY", "人民币", "RMB"}
        ):
            reasons.append("当前仅支持人民币账单")
        if reasons:
            issues.append({"row": int(idx) + 2, "reason": "、".join(reasons)})
    cleaned = normalize_records(raw.drop(index=[issue['row'] - 2 for issue in issues]))
    ids = set(existing["ID"].astype(str)) if not existing.empty else set()
    incoming = set(cleaned["ID"].astype(str))
    digest = hashlib.sha256(content).hexdigest()
    records_digest = _record_digest(cleaned)
    annotated = preserve_tags(cleaned, existing)
    kept_labels = int((annotated['标签'] != cleaned['标签']).sum())
    cleaned = annotated
    matched = (
        _matching_source(sources, origin, digest, records_digest, len(raw)) if not issues else None
    )
    updated_rows, changes = _changes(cleaned, existing) if not issues and not matched else (0, [])
    return {
        "valid": not issues,
        "retained_tags": kept_labels,
        "future_rows": int((cleaned['日期'] > date.today().isoformat()).sum()),
        "raw_rows": len(raw),
        "unique_rows": len(cleaned),
        "new_rows": 0 if matched else len(incoming - ids),
        "existing_rows": len(incoming & ids),
        "updated_rows": updated_rows,
        "unchanged_rows": len(incoming & ids) - updated_rows,
        "changes": changes,
        "changes_truncated": updated_rows > len(changes),
        "duplicate_rows": len(raw) - len(cleaned) if not issues else 0,
        "issues": issues[:20],
        "issue_count": len(issues),
        "months": sorted(cleaned["月份"].unique().tolist()),
        "sha256": digest,
        "records_sha256": records_digest,
        "matched_source": matched,
        "sample": [
            {
                "date": r["时间"].strftime("%Y-%m-%d"),
                "category": r["分类"],
                "type": r["类型"],
                "amount": float(r["金额"]),
            }
            for _, r in cleaned.head(5).iterrows()
        ],
    }
