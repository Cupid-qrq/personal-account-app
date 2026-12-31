"""Revision-checked writes for imported and manually recorded entries."""

from datetime import date as CalendarDate
from datetime import time as ClockTime
from decimal import Decimal
from typing import Literal
from uuid import uuid4

import pandas as pd
from pydantic import BaseModel, ConfigDict, Field, field_validator

from . import history
from .config import EXPENSE_CATEGORY_MAP, INCOME_CATEGORIES, RAW_COLUMNS


class TransactionInput(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    revision: str = Field(min_length=1, max_length=100)
    date: CalendarDate = Field(ge=CalendarDate(1900, 1, 1), le=CalendarDate(2099, 12, 31))
    type: Literal['收入', '支出']
    amount: Decimal = Field(gt=0, le=10000000, max_digits=10, decimal_places=2)
    category: str = Field(min_length=1, max_length=50)
    subcategory: str = Field(default='', max_length=50)
    note: str = Field(default='', max_length=800)
    account: str = Field(default='', max_length=100)
    book: str = Field(default='', max_length=100)
    tags: str = Field(default='', max_length=200)
    custom_category: bool = False


class NewTransaction(TransactionInput):
    time: ClockTime = ClockTime(12)

    @field_validator("time")
    @classmethod
    def local_time_only(cls, value):
        if value.tzinfo is not None or value.microsecond:
            raise ValueError('请输入本地时间，精确到秒。')
        return value


class CategoryChange(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    revision: str = Field(min_length=1, max_length=100)
    ids: list[str] = Field(min_length=1)
    category: str = Field(min_length=1, max_length=50)
    subcategory: str = Field(min_length=1, max_length=50)


def classify_expenses(body: CategoryChange):
    """Validate the whole selection before writing one reversible change."""
    if not all(body.ids) or len(set(body.ids)) != len(body.ids):
        raise ValueError('存在空白或重复的账单编号。')
    with history.writer() as store:
        store.check(body.revision)
        frame = store.frame.copy()
        chosen = frame['ID'].isin(body.ids)
        if int(chosen.sum()) != len(body.ids):
            raise LookupError('部分账单已不存在，请刷新后重新选择。')
        if not frame.loc[chosen, '类型'].eq('支出').all():
            raise ValueError('只能批量整理支出账单。')
        options = category_options(frame)['expense']
        if body.subcategory not in options.get(body.category, ()):
            raise ValueError('请选择有效的一级和二级分类。')
        changed = chosen & (frame['分类'].ne(body.category) | frame['二级分类'].ne(body.subcategory))
        count = int(changed.sum())
        if not count:
            raise ValueError('选中账单已属于该分类，无需更新。')
        frame.loc[changed, '分类'] = body.category
        frame.loc[changed, '二级分类'] = body.subcategory
        result = store.commit(
            frame, 'classify', f'整理 {count} 笔支出 · {body.category} / {body.subcategory}'
        )
        return {'changed': count, 'revision': result['revision']}


def category_options(frame):
    expense = {k: list(dict.fromkeys([*v, '未分类'])) for k, v in EXPENSE_CATEGORY_MAP.items()}
    income = list(INCOME_CATEGORIES)
    for kind, category, sub in (
        frame[['类型', '分类', '二级分类']].drop_duplicates().itertuples(index=False, name=None)
    ):
        if kind == '支出':
            options = expense.setdefault(category, ['未分类'])
            if sub and sub not in options:
                options.append(sub)
        elif category not in income:
            income.append(category)
    return {'expense': expense, 'income': income}


def _fields(body, clock, frame):
    if not body.custom_category:
        options = category_options(frame)
        categories = options['expense'] if body.type == '支出' else options['income']
        if body.category not in categories:
            raise ValueError('请选择有效的一级分类。')
        if body.type == '支出' and body.subcategory not in categories[body.category]:
            raise ValueError('二级分类与一级分类不匹配。')
    elif body.category == 'all' or body.subcategory == 'all':
        raise ValueError('请为自定义分类使用其他名称。')
    return {
        '时间': pd.Timestamp.combine(body.date, clock),
        '日期': body.date.isoformat(),
        '月份': body.date.strftime('%Y-%m'),
        '年份': body.date.year,
        '类型': body.type,
        '金额': float(body.amount),
        '分类': body.category,
        '二级分类': (body.subcategory or '未分类') if body.type == '支出' else '',
        '备注': body.note,
        '账户1': body.account,
        '账本': body.book,
        '标签': body.tags,
    }


def edit_transaction(ident, body):
    with history.writer() as store:
        store.check(body.revision)
        frame = store.frame.copy()
        frame['金额'] = frame['金额'].astype(float)
        match = frame['ID'].astype(str) == ident
        if not match.any():
            raise LookupError('该账单已不存在，请刷新账本。')
        original = frame.loc[match].iloc[0]
        for field, value in _fields(body, original['时间'].time(), frame).items():
            frame.loc[match, field] = value
        return store.commit(frame, 'edit', f'编辑账单 {ident}')


def create_transaction(body):
    with history.writer() as store:
        store.check(body.revision)
        ident = 'local-' + uuid4().hex
        row = {
            **dict.fromkeys(RAW_COLUMNS, ''),
            'ID': ident,
            '币种': 'CNY',
            '记账者': 'Cupid',
            '手续费': 0.0,
            '优惠券': 0.0,
            **_fields(body, body.time, store.frame),
        }
        new = pd.DataFrame([row])
        combined = pd.concat([store.frame, new], ignore_index=True) if len(store.frame) else new
        result = store.commit(combined, 'create', f"手动记账 · {row['日期']} {body.category}")
        return {'revision': result['revision'], 'id': ident, 'month': row['月份']}


def remove_transaction(ident, revision):
    with history.writer() as store:
        store.check(revision)
        match = store.frame['ID'].eq(ident)
        if not match.any():
            raise LookupError('该账单已不存在，请刷新账本。')
        return store.commit(store.frame.loc[~match].copy(), 'remove', f'移除账单 {ident}')
