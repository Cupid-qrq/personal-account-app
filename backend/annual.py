"""Calendar-year rollups. Missing periods stay distinct from recorded zero spend."""

from __future__ import annotations

from calendar import monthrange

from .analytics import _category_rows, _money, coverage, default_month, transaction_rows
from .preferences import get_budgets


def _totals(rows):
    expense_rows = rows["类型"].eq("支出")
    expenses = int(rows.loc[expense_rows, "_cents"].sum())
    income = int(rows.loc[~expense_rows, "_cents"].sum())
    return {
        "income": income / 100,
        "expense": expenses / 100,
        "balance": (income - expenses) / 100,
        "saving_rate": round((income - expenses) / income * 100, 1) if income else None,
        "records": len(rows),
        "expense_count": int(expense_rows.sum()),
        "income_count": int((~expense_rows).sum()),
    }


def _details(expenses):
    total = int(expenses["_cents"].sum())
    rows = []
    for (category, subcategory), group in expenses.groupby(["分类", "二级分类"], sort=False):
        amount = int(group["_cents"].sum())
        rows.append(
            {
                "category": str(category),
                "subcategory": str(subcategory or "未分类"),
                "amount": amount / 100,
                "share": round(100 * amount / total, 1) if total else 0,
                "records": len(group),
                "months": int(group["月份"].nunique()),
                "average": _money(amount / (100 * len(group))),
            }
        )
    return sorted(rows, key=lambda r: (-r["amount"], -r["records"], r["category"]))


def _category_series(selected):
    """Sparse monthly cells; the month mask distinguishes absent data from zero."""
    groups = selected.groupby(['月份', '类型', '分类', '二级分类'])['_cents'].agg(['sum', 'size'])
    return [
        {
            'month': key[0],
            'type': key[1],
            'category': key[2],
            'subcategory': key[3],
            'amount': int(value['sum']) / 100,
            'records': int(value['size']),
        }
        for key, value in groups.iterrows()
    ]


def year_review(frame, year: int, reviews, revision):
    months = sorted(frame["月份"].unique().tolist())
    current = default_month(months)
    selected = frame.loc[frame["月份"].astype(str).str.startswith(f"{year:04d}-")].copy()
    if selected.empty:
        raise LookupError("该年度没有已记账流水。")
    selected["_cents"] = (selected["金额"] * 100).round().astype("int64")
    totals = _totals(selected)
    expenses = selected.loc[selected["类型"].eq("支出")]
    by_month = {m: g for m, g in selected.groupby("月份")}
    monthly = []
    observed = 0
    budgets = get_budgets()
    for i in range(1, 13):
        key = f"{year:04d}-{i:02d}"
        if key not in by_month:
            monthly.append({"month": key, "missing": True})
            continue
        group = by_month[key]
        days, _, partial = coverage(key, current, group["时间"].max().day, reviews)
        observed += days
        metrics = _totals(group)
        budget = budgets.get(key, 3000.0)
        monthly.append(
            {
                "month": key,
                "missing": False,
                **metrics,
                "days": days,
                "partial": partial,
                "budget": budget,
                "remaining": _money(budget - metrics["expense"]),
                "note": reviews.get(key, {}).get("note", ""),
            }
        )
    recorded = [m for m in monthly if not m["missing"]]
    complete = [m for m in recorded if not m["partial"]]
    quarters = []
    for q in range(4):
        start, end = q * 3 + 1, q * 3 + 3
        rows = selected[selected["时间"].dt.quarter.eq(q + 1)]
        present = [m for m in monthly[q * 3 : q * 3 + 3] if not m["missing"]]
        quarters.append(
            {
                "quarter": q + 1,
                "months": len(present),
                "complete": sum(not m["partial"] for m in present),
                "start": f"{year:04d}-{start:02d}-01",
                "end": f"{year:04d}-{end:02d}-{monthrange(year, end)[1]:02d}",
                **_totals(rows),
            }
        )
    daily = [
        {"date": key, "amount": int(g["_cents"].sum()) / 100, "records": len(g)}
        for key, g in expenses.groupby("日期")
    ]
    return {
        "year": year,
        "revision": revision,
        "months": monthly,
        "quarters": quarters,
        "metrics": {
            **totals,
            "recorded_months": len(recorded),
            "complete_months": len(complete),
            "monthly_average": _money(totals["expense"] / len(recorded)),
            "daily_average": _money(totals["expense"] / observed),
            "observed_days": observed,
            "expense_days": len(daily),
            "median": _money(expenses["_cents"].median() / 100) if len(expenses) else None,
            "budget": _money(sum(m["budget"] for m in recorded)),
            "within_budget": sum(m["remaining"] >= 0 for m in complete),
        },
        "categories": _category_rows(selected),
        "income_categories": _category_rows(selected, "收入"),
        "breakdown": _details(expenses),
        "daily": daily,
        "series": _category_series(selected),
        "largest": transaction_rows(expenses.nlargest(5, "_cents"), revision),
        "first_date": selected["日期"].min(),
        "last_date": selected["日期"].max(),
    }
