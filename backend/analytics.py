from __future__ import annotations

from calendar import monthrange
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

import pandas as pd

WEEKDAYS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"]


def _money(value: Any) -> float:
    return float(Decimal(str(value or 0)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def default_month(months: list[str], today: date | None = None) -> str | None:
    """A dated entry for next month should not take over the opening screen."""
    limit = (today or date.today()).strftime("%Y-%m")
    return max((m for m in months if m <= limit), default=min(months, default=None))


def coverage(month, newest, last_day, reviews):
    days = monthrange(int(month[:4]), int(month[5:]))[1]
    status = reviews.get(month, {}).get("status", "auto")
    partial = (status == "in_progress" or (status == "auto" and month >= newest)) and last_day < days
    return (last_day if partial else days), days, partial


def _text(value: Any, fallback: str = "") -> str:
    if value is None or pd.isna(value):
        return fallback
    text = str(value).strip()
    return text or fallback


def _month_frame(df: pd.DataFrame, month: str | None) -> pd.DataFrame:
    if month and month in set(df["月份"].astype(str)):
        return df[df["月份"].astype(str) == month].copy()
    latest = default_month(df["月份"].dropna().astype(str).unique().tolist())
    return df[df["月份"].astype(str) == latest].copy() if latest else df.iloc[0:0].copy()


def _pct_change(current: float, previous: float) -> float:
    if previous == 0:
        return 0.0 if current == 0 else 100.0
    return round((current - previous) / abs(previous) * 100, 1)


def _trend(df: pd.DataFrame) -> list[dict[str, Any]]:
    if df.empty:
        return []
    grouped = df.groupby(["月份", "类型"], as_index=False)["金额"].sum()
    pivot = grouped.pivot(index="月份", columns="类型", values="金额").fillna(0.0)
    rows: list[dict[str, Any]] = []
    running = 0.0
    year = None
    for month in sorted(pivot.index.astype(str)):
        if year != month[:4]:
            year, running = month[:4], 0.0
        income = _money(pivot.loc[month].get("收入", 0.0))
        expense = _money(pivot.loc[month].get("支出", 0.0))
        running += income - expense
        rows.append(
            {
                "month": month,
                "income": income,
                "expense": expense,
                "balance": _money(income - expense),
                "running_balance": _money(running),
            }
        )
    return rows


def _category_rows(month_df: pd.DataFrame, kind="支出") -> list[dict[str, Any]]:
    exp = month_df[month_df["类型"] == kind]
    if exp.empty:
        return []
    grouped = exp.groupby("分类", as_index=False).agg(amount=("金额", "sum"), records=("ID", "count"))
    total = grouped["amount"].sum() or 1
    grouped["share"] = grouped["amount"] / total * 100
    grouped = grouped.sort_values("amount", ascending=False)
    return [
        {
            "name": str(row["分类"]),
            "amount": _money(row["amount"]),
            "records": int(row["records"]),
            "share": round(float(row["share"]), 1),
        }
        for _, row in grouped.iterrows()
    ]


def transaction_rows(month_df: pd.DataFrame, revision: str | None = None) -> list[dict[str, Any]]:
    if month_df.empty:
        return []
    rows = []
    for row in month_df.to_dict(orient="records"):
        rows.append(
            {
                "id": str(row.get("ID", "")),
                "date": row["时间"].strftime("%Y-%m-%d %H:%M:%S"),
                "category": str(row.get("分类", "其它")),
                "subcategory": _text(row.get("二级分类"), "未分类"),
                "type": str(row.get("类型", "支出")),
                "amount": _money(row.get("金额", 0)),
                "note": _text(row.get("备注"), "无备注"),
                "account": _text(row.get("账户1")),
                "book": _text(row.get("账本")),
                "currency": _text(row.get("币种"), "CNY"),
                "tags": _text(row.get("标签")),
                **({"revision": revision} if revision else {}),
            }
        )
    return rows


def _recent(month_df: pd.DataFrame, limit: int = 8) -> list[dict[str, Any]]:
    return transaction_rows(month_df.nlargest(limit, "时间"))


def _daily(month_df: pd.DataFrame) -> list[dict[str, Any]]:
    exp = month_df[month_df["类型"] == "支出"].copy()
    if exp.empty:
        return []
    exp["date_key"] = pd.to_datetime(exp["时间"]).dt.strftime("%Y-%m-%d")
    grouped = exp.groupby("date_key", as_index=False)["金额"].sum().sort_values("date_key")
    running = 0.0
    rows = []
    for _, row in grouped.iterrows():
        running += float(row["金额"])
        rows.append(
            {"date": row["date_key"], "amount": _money(row["金额"]), "cumulative": _money(running)}
        )
    return rows


def daily_series(month_df, month, days):
    totals = {item["date"]: item["amount"] for item in _daily(month_df)}
    rows, running = [], 0
    for day in range(1, days + 1):
        key = f"{month}-{day:02d}"
        amount = totals.get(key, 0.0)
        running += round(amount * 100)
        rows.append({"date": key, "amount": amount, "cumulative": running / 100})
    return rows


def _weekday(month_df: pd.DataFrame) -> list[dict[str, Any]]:
    exp = month_df[month_df["类型"] == "支出"].copy()
    if exp.empty:
        return []
    exp["weekday_index"] = pd.to_datetime(exp["时间"]).dt.dayofweek
    grouped = exp.groupby("weekday_index", as_index=False).agg(
        amount=("金额", "sum"), records=("ID", "count")
    )
    mapping = {int(r["weekday_index"]): r for _, r in grouped.iterrows()}
    return [
        {
            "name": WEEKDAYS[i],
            "amount": _money(mapping[i]["amount"]) if i in mapping else 0.0,
            "records": int(mapping[i]["records"]) if i in mapping else 0,
        }
        for i in range(7)
    ]


def _insights(month_df: pd.DataFrame, categories: list[dict[str, Any]]) -> list[dict[str, str]]:
    insights: list[dict[str, str]] = []
    if categories:
        lead = categories[0]
        insights.append(
            {
                "tone": "signal",
                "title": f"{lead['name']}支出最多",
                "body": f"占本月支出的 {lead['share']:.1f}%，共 {lead['records']} 笔。",
            }
        )
    exp = month_df[month_df["类型"] == "支出"]
    if not exp.empty:
        daily = (
            exp.assign(day=pd.to_datetime(exp["时间"]).dt.strftime("%Y-%m-%d"))
            .groupby("day")["金额"]
            .sum()
        )
        peak_day = str(daily.idxmax())
        peak_amount = _money(daily.max())
        insights.append(
            {
                "tone": "amber",
                "title": f"最高消费日是 {peak_day}",
                "body": f"当天支出合计 ¥{peak_amount:,.2f}。",
            }
        )
    return insights[:3]


def period_metrics(income, expense, received, spent, expense_days, median, observed_days, change):
    """Single definition shared by the monthly view and the historical table."""
    balance = _money(income - expense)
    return {
        "income": income,
        "expense": expense,
        "balance": balance,
        "saving_rate": round(balance / income * 100, 1) if income else 0.0,
        "records": received + spent,
        "expense_count": spent,
        "income_count": received,
        "expense_days": expense_days,
        "median": median,
        "expense_change": change,
        "daily_average": _money(expense / observed_days),
    }


def summary(
    df: pd.DataFrame,
    month: str | None = None,
    reviews: dict | None = None,
    *,
    include_details: bool = True,
) -> dict[str, Any]:
    if df.empty:
        return {
            "month": None,
            "months": [],
            "metrics": {
                "income": 0,
                "expense": 0,
                "balance": 0,
                "saving_rate": 0,
                "records": 0,
                "expense_change": None,
                "daily_average": 0,
                "expense_days": 0,
                "expense_count": 0,
                "income_count": 0,
                "median": None,
            },
            "coverage": None,
            "comparison": None,
            "trend": [],
            "categories": [],
            "daily": [],
            "income_categories": [],
            "previous_daily": [],
            "weekday": [],
            "recent": [],
            "insights": [],
        }
    months = sorted(df["月份"].dropna().astype(str).unique())
    newest = default_month(months)
    month = month if month in months else newest
    month_df = _month_frame(df, month)
    income = _money(month_df.loc[month_df["类型"] == "收入", "金额"].sum())
    expense = _money(month_df.loc[month_df["类型"] == "支出", "金额"].sum())
    trend = _trend(df) if include_details else []
    last_date = pd.to_datetime(month_df["时间"]).max()
    period = pd.Period(month, freq="M")
    reviews = reviews or {}
    review = reviews.get(month, {"note": "", "status": "auto", "updated_at": None})
    observed_days, _, is_partial = coverage(month, newest, last_date.day, reviews)
    previous_month = str(period - 1)
    previous = df[df["月份"].astype(str) == previous_month]
    previous_last_day = pd.to_datetime(previous["时间"]).max().day if not previous.empty else 0
    previous_days = (
        coverage(previous_month, newest, previous_last_day, reviews)[0] if previous_last_day else 0
    )
    previous_daily = (
        daily_series(previous, previous_month, min(observed_days, previous_days))
        if include_details
        else []
    )
    if is_partial:
        previous = previous[pd.to_datetime(previous["时间"]).dt.day <= observed_days]
    previous_expense = _money(previous.loc[previous["类型"] == "支出", "金额"].sum())
    comparison_days = (
        min(observed_days, (period - 1).days_in_month) if is_partial else (period - 1).days_in_month
    )
    previous_complete = (
        not previous.empty
        and previous_days >= comparison_days
        and month <= date.today().strftime("%Y-%m")
    )
    change = (
        _pct_change(expense, previous_expense) if previous_complete and previous_expense > 0 else None
    )
    categories = _category_rows(month_df) if include_details else []
    insights = _insights(month_df, categories) if include_details else []
    if change is not None:
        insights.insert(
            0,
            {
                "tone": "calm" if change <= 0 else "watch",
                "title": f"较上月{'同期' if is_partial else ''}{'减少' if change < 0 else '增加'} {abs(change):.1f}%",
                "body": f"比较范围：{previous_month} 1–{comparison_days} 日，支出 ¥{previous_expense:,.2f}。",
            },
        )
    daily = daily_series(month_df, month, observed_days) if include_details else []
    expenses = month_df[month_df["类型"] == "支出"]
    return {
        "month": month,
        "review": review,
        "months": months,
        "default_month": newest,
        "future_months": [m for m in months if m > date.today().strftime("%Y-%m")],
        "metrics": period_metrics(
            income,
            expense,
            len(month_df) - len(expenses),
            len(expenses),
            int(expenses["日期"].nunique()),
            _money((expenses["金额"] * 100).round().median() / 100) if len(expenses) else None,
            observed_days,
            change,
        ),
        "coverage": {
            "last_date": last_date.strftime("%Y-%m-%d"),
            "is_partial": is_partial,
            "observed_days": observed_days,
            "month_days": period.days_in_month,
        },
        "comparison": {
            "month": previous_month,
            "expense": previous_expense,
            "partial": is_partial,
            "available": previous_complete,
        },
        "trend": trend,
        "categories": categories,
        "income_categories": _category_rows(month_df, "收入") if include_details else [],
        "daily": daily,
        "previous_daily": previous_daily,
        "weekday": _weekday(month_df) if include_details else [],
        "recent": _recent(month_df) if include_details else [],
        "insights": insights[:3],
    }


def patterns(df: pd.DataFrame, month: str | None = None, reviews: dict | None = None) -> dict[str, Any]:
    data = summary(df, month, reviews)
    categories = data["categories"]
    sub = _month_frame(df, data["month"])
    sub = sub[sub["类型"] == "支出"]
    sub_rows = []
    if not sub.empty:
        grouped = sub.groupby(["分类", "二级分类"], as_index=False).agg(
            amount=("金额", "sum"), records=("ID", "count")
        )
        for _, row in grouped.sort_values("amount", ascending=False).iterrows():
            sub_rows.append(
                {
                    "category": _text(row["分类"]),
                    "subcategory": _text(row["二级分类"], "未分类"),
                    "amount": _money(row["amount"]),
                    "records": int(row["records"]),
                }
            )
    return {
        "month": data["month"],
        "categories": categories,
        "subcategories": sub_rows,
        "daily": data["daily"],
        "weekday": data["weekday"],
    }
