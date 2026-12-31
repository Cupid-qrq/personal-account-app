"""Explicit full-month / matched-day comparison, including missing-month gaps."""

from datetime import date

import pandas as pd

from .analytics import _money, _pct_change, coverage, default_month, period_metrics
from .preferences import get_budgets


def compare_months(frame, selected, against, mode, reviews, include_history=True):
    months = sorted(frame['月份'].unique().tolist()) if not frame.empty else []
    if selected not in months or against not in months:
        raise ValueError('请选择已有账单的两个月份。')
    newest = default_month(months)
    groups = {month: frame.loc[frame['月份'].eq(month)] for month in {selected, against}}

    def bounds(month):
        return coverage(month, newest, groups[month]['时间'].max().day, reviews)

    left, right = bounds(selected), bounds(against)
    days = min(left[0], right[0])

    def metrics(month, days_limit=None):
        rows = groups[month]
        if days_limit is not None:
            rows = rows[pd.to_datetime(rows['时间']).dt.day <= days_limit]
        income = _money(rows.loc[rows['类型'] == '收入', '金额'].sum())
        expense = _money(rows.loc[rows['类型'] == '支出', '金额'].sum())
        spending = rows.loc[rows['类型'] == '支出']
        cats = spending.groupby('分类')['金额'].sum()
        children = spending.groupby(['分类', '二级分类'])['金额'].agg(['sum', 'size']).to_dict('index')
        return (
            {
                'income': income,
                'expense': expense,
                'balance': _money(income - expense),
                'records': len(rows),
            },
            cats,
            children,
        )

    a, ac, a_sub = metrics(selected, days if mode == 'same_days' else None)
    b, bc, b_sub = metrics(against, days if mode == 'same_days' else None)
    comparable = mode == 'same_days' or not (left[2] or right[2])
    delta = {key: _money(a[key] - b[key]) for key in ['income', 'expense', 'balance']}
    delta['expense_percent'] = (
        round(delta['expense'] / b['expense'] * 100, 1) if comparable and b['expense'] else None
    )
    categories = [
        {
            'name': name,
            'current': _money(ac.get(name, 0)),
            'previous': _money(bc.get(name, 0)),
            'delta': _money(ac.get(name, 0) - bc.get(name, 0)),
        }
        for name in sorted(set(ac.index) | set(bc.index))
    ]
    # Rank actual changes, including categories present on just one side.
    changes = []
    for key in sorted(set(a_sub) | set(b_sub)):
        newer = a_sub.get(key, {'sum': 0, 'size': 0})
        older = b_sub.get(key, {'sum': 0, 'size': 0})
        changes.append(
            {
                'category': key[0],
                'subcategory': key[1],
                'current': _money(newer['sum']),
                'previous': _money(older['sum']),
                'current_count': int(newer['size']),
                'previous_count': int(older['size']),
                'delta': _money(newer['sum'] - older['sum']),
            }
        )
    changes.sort(key=lambda value: abs(value['delta']), reverse=True)
    history = _month_history(frame, months, newest, reviews) if include_history else []
    return {
        'month': selected,
        'against': against,
        'mode': mode,
        'days': days,
        'comparable': comparable,
        'current': a,
        'previous': b,
        'delta': delta,
        'categories': categories,
        'history': history,
        'changes': changes,
        'current_partial': left[2],
        'previous_partial': right[2],
    }


def _month_history(frame, months, newest, reviews):
    # Aggregate once by day. This also lets a partial month cut off the previous
    # one on a date with no expense without treating the latter as incomplete.
    budgets = get_budgets()
    today = date.today().strftime('%Y-%m')
    grouped = frame.groupby('月份', sort=False)
    last_days = grouped['时间'].max().dt.day.to_dict()
    counts = grouped.size().to_dict()
    bounds = {month: coverage(month, newest, last_days[month], reviews) for month in months}
    amounts = (frame['金额'] * 100).round().astype('int64')
    paid = frame['类型'].eq('支出')
    income = amounts[~paid].groupby(frame['月份']).sum().to_dict()
    spending = amounts[paid].groupby(frame['月份']).agg(['sum', 'count', 'median']).to_dict('index')
    daily = amounts[paid].groupby([frame['月份'], frame['时间'].dt.day]).sum()
    daily_map = {}
    for (month, day), value in daily.items():
        daily_map.setdefault(month, {})[day] = value
    result = []
    for period in pd.period_range(months[0], months[-1], freq='M'):
        month = str(period)
        if month not in bounds:
            result.append({'month': month, 'missing': True})
            continue
        days, _, partial = bounds[month]
        spent = spending.get(month)
        amount = spent['sum'] / 100 if spent else 0.0
        count = int(spent['count']) if spent else 0
        median = _money(spent['median'] / 100) if spent else None
        previous = str(period - 1)
        limit = min(days, (period - 1).days_in_month) if partial else (period - 1).days_in_month
        change = None
        if previous in bounds and bounds[previous][0] >= limit and month <= today:
            base = sum(v for day, v in daily_map.get(previous, {}).items() if day <= limit)
            if base:
                change = _pct_change(amount, base / 100)
        metrics = period_metrics(
            income.get(month, 0) / 100,
            amount,
            counts[month] - count,
            count,
            len(daily_map.get(month, {})),
            median,
            days,
            change,
        )
        budget = budgets.get(month, 3000.0)
        result.append(
            {
                'month': month,
                'missing': False,
                **metrics,
                'partial': partial,
                'days': days,
                'budget': budget,
                'budget_remaining': _money(budget - amount),
            }
        )
    return result
