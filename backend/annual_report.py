"""An A4 statement and a continuous image share the exact same year data."""

from __future__ import annotations

from math import floor, log10

from .monthly_report import (
    BORDER,
    CATEGORY_COLORS,
    DISPLAY,
    EDITORIAL,
    EXPENSE,
    INCOME,
    INK,
    MEDIUM,
    MUTED,
    NUMBER,
    L,
    R,
    Statement,
    money,
    render_report,
    text_lines,
)


class AnnualStatement(Statement):
    def __init__(self, data, poster):
        super().__init__({**data, 'month': str(data['year'])}, poster)
        self.c.setTitle(f"{self.month} 年度回顾 · Ledger Atlas")

    def section(self, title, remark=''):
        self.text(L, self.y + 15, title, 15, font=DISPLAY)
        if remark:
            self.text(R, self.y + 14, remark, 8.5, MUTED, align='right', limit=330)
        self.y += 31

    def opening(self):
        m = self.data['metrics']
        self.landscape('annual', R - 282, 55, 282)
        self.text(L, 105, self.month, 34, font=EDITORIAL)
        self.text(L + 84, 103, '年度回顾', 26, font=DISPLAY)
        self.text(
            L,
            130,
            f"{m['records']} 笔账单   ·   {m['recorded_months']} 个月有记录   ·   {m['complete_months']} 个整月",
            9,
            MUTED,
        )
        self.line(L, 162, R, 162)
        saving = f"结余率 {m['saving_rate']:.1f}%" if m['saving_rate'] is not None else '暂无收入'
        stats = [
            ('年度支出', m['expense'], EXPENSE, f"{m['expense_count']} 笔支出"),
            ('年度收入', m['income'], INCOME, f"{m['income_count']} 笔收入"),
            ('年度结余', m['balance'], INK, saving),
            ('月均支出', m['monthly_average'], INK, f"按 {m['recorded_months']} 个有记录月"),
        ]
        for i, (label, value, color, detail) in enumerate(stats):
            x = L + i * (R - L + 14) / 4
            if i:
                self.line(x - 13, 178, x - 13, 237)
            self.text(x, 187, label, 9.2, MUTED)
            self.text(x, 215, money(value), 21, color, font=EDITORIAL, limit=112)
            self.text(x, 236, detail, 8.3, MUTED)
        self.line(L, 253, R, 253)
        self.y = 272

    def month_chart(self):
        self.section('收支走势')
        for i, (label, color) in enumerate([('收入', INCOME), ('支出', EXPENSE)]):
            self.dot(R - 80 + 50 * i, self.y - 21, 2.7, color)
            self.text(R - 72 + 50 * i, self.y - 18, label, 8.5, MUTED)
        rows = self.data['months']
        peak = max(max(r['expense'], r['income']) for r in rows if not r['missing']) or 1
        magnitude = 10 ** floor(log10(peak / 4))
        step = next(
            t * magnitude
            for t in (1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10)
            if 4 * t * magnitude >= peak
        )
        limit = 4 * step
        x0, y0, width, height = L + 34, self.y + 7, R - L - 34, 111
        for i in range(5):
            y = y0 + height * i / 4
            self.line(x0, y, R, y, BORDER, 0.6, [2, 2] if i < 4 else None)
            self.text(
                x0 - 7,
                y + 3,
                f'{limit * (4 - i) / 4:,.2f}'.rstrip('0').rstrip('.'),
                7.7,
                MUTED,
                font=NUMBER,
                align='right',
                limit=32,
            )
        for i, row in enumerate(rows):
            x = x0 + (i + 0.5) * width / 12
            if row['missing']:
                self.text(x, y0 + height - 5, '—', 9, MUTED, align='center')
            else:
                for j, (key, color) in enumerate([('income', INCOME), ('expense', EXPENSE)]):
                    h = row[key] / limit * height
                    if h:
                        self.box(x - 10 + j * 11, y0 + height - h, 9, h, color, None, min(h / 2, 1.5))
            label = f'{i + 1} 月' + ('*' if row.get('partial') else '')
            self.text(x, y0 + height + 15, label, 8, MUTED, align='center')
        self.y = y0 + height + 33

    def mixes(self):
        left_width = (R - L - 34) / 2
        self.line(L, self.y, R, self.y)
        self.y += 19
        for j, (key, title) in enumerate(
            [('categories', '支出分类'), ('income_categories', '收入来源')]
        ):
            x = L + j * (left_width + 34)
            self.text(x, self.y + 14, title, 15, font=DISPLAY)
            groups = self.data[key]
            visible = list(groups[:4])
            if len(groups) > 4:
                rest = groups[3:]
                amount = sum(v['amount'] for v in rest)
                total = sum(v['amount'] for v in groups)
                visible[3] = dict(
                    name=f'其余 {len(rest)} 类',
                    amount=amount,
                    share=100 * amount / total if total else 0,
                )
            start = x
            total = sum(g['amount'] for g in groups)
            for index, row in enumerate(visible):
                color = CATEGORY_COLORS.get(row['name'], '#867366')
                length = row['amount'] / total * left_width if total else 0
                if length > 0:
                    self.box(start, self.y + 30, length, 6, color, None, 0)
                start += length
                y = self.y + 58 + index * 22
                self.dot(x + 3, y - 3, 2.4, color)
                lines = text_lines(row['name'], 82, 9.4)
                self.text(x + 12, y, lines[0] + ('…' if len(lines) > 1 else ''), 9.4)
                self.text(x + 134, y, f"{row['share']:.1f}%", 9, MUTED, font=NUMBER, align='right')
                self.text(
                    x + left_width, y, money(row['amount']), 10, font=MEDIUM, align='right', limit=96
                )
            if not visible:
                self.text(x, self.y + 58, '暂无记录', 9, MUTED)
        self.y += 144

    def quarters(self):
        self.line(L, self.y, R, self.y)
        self.y += 18
        partial = self.data['metrics']['complete_months'] != 12
        self.section('季度收支', '星号表示部分记录，空缺月份不补零' if partial else '按自然季度汇总')
        columns = (L, L + 100, L + 205, L + 312, L + 413, R)
        for i, label in enumerate(['季度', '账单笔数', '收入', '支出', '结余', '结余率']):
            self.text(columns[i], self.y + 8, label, 8.5, MUTED, align='right' if i else 'left')
        self.y += 17
        for row in self.data['quarters']:
            self.line(L, self.y, R, self.y)
            q = row['quarter']
            name = f"第{q}季度" + (' *' if row['months'] and row['complete'] < 3 else '')
            self.text(L, self.y + 16, name, 9)
            if row['months']:
                values = (
                    str(row['records']),
                    money(row['income']),
                    money(row['expense']),
                    money(row['balance']),
                    f"{row['saving_rate']:.1f}%" if row['saving_rate'] is not None else '—',
                )
                for x, value, color in zip(columns[1:], values, (INK, INCOME, EXPENSE, INK, MUTED)):
                    self.text(x, self.y + 16, value, 9.4, color, align='right', font=NUMBER, limit=88)
            else:
                self.text(columns[1], self.y + 16, '无记录', 8.5, MUTED, align='right')
            self.y += 24

    def table(self):
        m = self.data['metrics']
        self.section(
            '月度收支与预算',
            f"整月统计 {m['complete_months']} 个月，其中 {m['within_budget']} 个月没有超出预算",
        )
        cols = (L, L + 82, L + 165, L + 251, L + 338, L + 423, R - 5)
        self.box(L, self.y, R - L, 21, '#EEECE5', None, 2)
        for i, title in enumerate(('月份', '笔数', '收入', '支出', '结余', '月预算', '预算剩余')):
            self.text(
                cols[i] if i else L + 5, self.y + 14, title, 8.4, MUTED, align='right' if i else 'left'
            )
        self.y += 21
        for i, row in enumerate([*self.data['months'], {**m, 'remaining': m['budget'] - m['expense']}]):
            total = i == 12
            label = '合计' if total else f'{i + 1} 月'
            if row.get('partial'):
                label += f" · {row['days']} 天"
            if total:
                self.box(L, self.y, R - L, 22, '#F1E9E0', None, 1)
            self.text(L + 5, self.y + 14, label, 8.6, limit=60)
            if row.get('missing'):
                self.text(L + 82, self.y + 14, '无记录', 8, MUTED, align='right')
            else:
                values = [
                    str(row['records']),
                    *[money(row[k]) for k in ('income', 'expense', 'balance', 'budget', 'remaining')],
                ]
                colors = (MUTED, INCOME, EXPENSE, INK, MUTED, EXPENSE if row['remaining'] < 0 else INK)
                for x, value, color in zip(cols[1:], values, colors):
                    self.text(
                        x,
                        self.y + 14,
                        value,
                        9.2,
                        color,
                        font=MEDIUM if total else NUMBER,
                        align='right',
                        limit=76,
                    )
            self.y += 22
            self.line(L, self.y, R, self.y, '#E5E2DB', 0.45)
        self.y += 22

    def calendar(self):
        m = self.data['metrics']
        median = '单笔中位数 ' + money(m['median']) if m['median'] is not None else '没有支出'
        self.section(
            '全年支出日历',
            f"{m['expense_days']} 个支出日   ·   日均 {money(m['daily_average'])}   ·   {median}",
        )
        values = {r['date']: r['amount'] for r in self.data['daily']}
        maximum = max(values.values(), default=0) or 1
        colors = ['#EBE8E0', '#F1D5C2', '#E8B897', '#D78E68', '#BC6042', '#89402E']
        step = (R - L - 25) / 31
        for day in range(1, 32):
            self.text(
                L + 25 + (day - 0.5) * step, self.y + 7, day, 7.2, MUTED, font=NUMBER, align='center'
            )
        self.y += 12
        for i, row in enumerate(self.data['months']):
            self.text(L, self.y + 8, f'{i + 1} 月', 7.2, MUTED)
            for j in range(row.get('days', 0)):
                value = values.get(f"{row['month']}-{j + 1:02d}", 0)
                index = min(5, 1 + int(5 * (value / maximum) ** 0.5)) if value else 0
                self.box(L + 25 + j * step, self.y, step - 1.6, 8, colors[index], None, 1)
            self.y += 10
        self.y += 13
        self.text(
            L, self.y, '颜色越深，当日支出越高。浅灰为无支出记录，留白为无此日期或尚未收录。', 8, MUTED
        )
        self.y += 23

    def habits(self):
        rows = self.data['breakdown'][:10]
        if not rows:
            return
        self.section('细分类排行', '按支出金额排序   ·   前 ' + str(len(rows)) + ' 项')
        for index, row in enumerate(rows):
            x = L + (index // 5) * (R - L + 24) / 2
            y = self.y + (index % 5) * 24
            self.line(x, y, x + 245, y)
            self.text(x, y + 16, f'{index + 1:02d}', 9, EXPENSE, font=NUMBER)
            label = row['category'] + ' / ' + row['subcategory']
            parts = text_lines(label, 102, 9)
            self.text(x + 22, y + 16, parts[0] + ('…' if len(parts) > 1 else ''), 9, limit=110)
            self.text(x + 164, y + 16, f"{row['records']} 笔", 8.2, MUTED, align='right', limit=30)
            self.text(x + 245, y + 16, money(row['amount']), 9.8, font=MEDIUM, align='right', limit=75)
        self.y += min(len(rows), 5) * 24

    def make(self):
        self.opening()
        self.month_chart()
        self.mixes()
        self.quarters()
        if self.poster:
            self.y += 32
        else:
            self.footer()
            self.start_page()
        self.table()
        self.calendar()
        self.habits()
        self.footer()
        self.c.save()
        return self.file.getvalue()


def render_annual_report(data, fmt):
    return render_report(data, fmt, AnnualStatement)
