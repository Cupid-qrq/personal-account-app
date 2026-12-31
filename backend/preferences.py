"""Atomic local settings shared across household sessions."""

import json
import threading
from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

from .config import SETTINGS_FILE

_settings_lock = threading.RLock()
DEFAULT_BUDGET = 3000.0


class PlanConflict(ValueError):
    """Another window has changed a plan since the form was opened."""


def _read() -> dict:
    return json.loads(SETTINGS_FILE.read_text(encoding="utf-8")) if SETTINGS_FILE.exists() else {}


def _save(data: dict) -> None:
    SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    temp = SETTINGS_FILE.with_suffix(".tmp")
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(SETTINGS_FILE)


def get_budgets() -> dict[str, float]:
    with _settings_lock:
        return {
            month: value for month, value in _read().get('budgets', {}).items() if value is not None
        }


def get_budget(month: str) -> float:
    return get_budgets().get(month, DEFAULT_BUDGET)


def _plan(data, month):
    return {
        'amount': data.get('budgets', {}).get(month) or DEFAULT_BUDGET,
        'limits': data.get('budget_limits', {}).get(month, {}),
    }


def budget_details(month: str, previous: str | None = None) -> dict:
    with _settings_lock:
        data = _read()
        plan = _plan(data, month)
        return {
            'budget': plan['amount'],
            'budget_limits': plan['limits'],
            'budget_version': data.get('budget_versions', {}).get(month, 'initial'),
            'previous_plan': _plan(data, previous) if previous else None,
        }


def _cents(value: float) -> int:
    scaled = Decimal(str(value)) * 100
    if not scaled.is_finite() or scaled <= 0 or scaled > 1_000_000_000 or scaled != int(scaled):
        raise ValueError('金额须大于零、不超过 1000 万元，最多两位小数。')
    return int(scaled)


def set_budget(
    month: str,
    amount: float | None,
    limits: dict | None = None,
    version: str | None = None,
    categories: set[str] | None = None,
) -> dict:
    with _settings_lock:
        data = _read()
        versions = data.setdefault('budget_versions', {})
        if version is not None and version != versions.get(month, 'initial'):
            raise PlanConflict('这份预算已在其他窗口更新，请重新读取后核对。')
        old = _plan(data, month)['limits']
        if limits is None:
            limits = old
        if categories is not None and set(limits).difference(categories, old):
            raise ValueError('请使用账本已有的支出分类。')
        total = _cents(DEFAULT_BUDGET if amount is None else amount)
        parts = {name: _cents(value) for name, value in limits.items()}
        if sum(parts.values()) > total:
            raise ValueError('各分类预算之和超出本月总预算。')
        data.setdefault('budgets', {})[month] = total / 100 if amount is not None else None
        data.setdefault('budget_limits', {})[month] = {key: value / 100 for key, value in parts.items()}
        versions[month] = uuid4().hex
        _save(data)
        return {
            'month': month,
            'budget': total / 100,
            'budget_limits': data['budget_limits'][month],
            'budget_version': versions[month],
        }


def get_reviews() -> dict:
    with _settings_lock:
        return _read().get('reviews', {})


def set_review(month: str, note: str, status: str) -> dict:
    review = {
        'note': note.strip(),
        'status': status,
        'updated_at': datetime.now(timezone.utc).isoformat(),
    }
    with _settings_lock:
        data = _read()
        data.setdefault('reviews', {})[month] = review
        _save(data)
    return review
