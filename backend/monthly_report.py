"""Paper-style monthly reports, matching the application overview in PDF and PNG."""

from __future__ import annotations

from io import BytesIO
from math import ceil, cos, floor, log10, pi, sin, sqrt
from pathlib import Path
from threading import Lock

from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

W, H = A4
L, R = 38, W - 38
BACKGROUND, INK, MUTED = "#FAF9F6", "#292824", "#625F57"
EXPENSE, INCOME = "#AD563D", "#496F68"
BORDER, PAPER, CARD = "#E3E0D8", "#FFFEFA", "#F5F2EB"
TEXT, NUMBER, MEDIUM = "Atlas-Noto-SC", "Atlas-DM-Sans", "Atlas-DM-Medium"
SERIF, EDITORIAL = "Atlas-Noto-Serif", "Atlas-Newsreader"
HEADING = "Atlas-Noto-Heading"
DISPLAY = "Atlas-Print"
CATEGORY_COLORS = {
    "日常": "#C66D4C",
    "餐饮": "#D3AB67",
    "购物": "#729486",
    "其它": "#939AA4",
    "工资": "#BC904B",
    "生活费": "#537F70",
    "红包": "#C66D4C",
}
MONTHS = ("一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二")
_render_lock = Lock()


def money(value):
    return f"{'-' if value < 0 else ''}¥{abs(value):,.2f}"


def text_lines(value, width, size, font=TEXT):
    """Wrap real glyph advances while retaining user text and paragraph breaks."""
    result = []
    for paragraph in value.replace('\r\n', '\n').replace('\r', '\n').strip().split('\n'):
        if not paragraph.strip():
            if result and result[-1]:
                result.append('')
            continue
        part, used = '', 0
        for char in paragraph:
            advance = pdfmetrics.stringWidth(char, font, size)
            if part and used + advance > width:
                result.append(part)
                part, used = '', 0
            part += char
            used += advance
        result.append(part)
    return result


def chart_ceiling(amount):
    if not amount:
        return 1
    raw_step = amount / 3
    magnitude = 10 ** floor(log10(raw_step))
    step = next(n for n in (1, 1.5, 2, 2.5, 5, 10) if n * magnitude >= raw_step) * magnitude
    return step * 3


def monotone_segments(points):
    """Shape-preserving cubic Hermite curves through every recorded daily value."""
    if len(points) < 2:
        return []
    slopes = [(b[1] - a[1]) / (b[0] - a[0]) for a, b in zip(points, points[1:])]
    tangents = [slopes[0]]
    for before, after in zip(slopes, slopes[1:]):
        tangents.append(2 * before * after / (before + after) if before * after > 0 else 0)
    tangents.append(slopes[-1])
    segments = []
    for i, (a, b) in enumerate(zip(points, points[1:])):
        third = (b[0] - a[0]) / 3
        segments.append(
            (
                a[0] + third,
                a[1] + tangents[i] * third,
                b[0] - third,
                b[1] - tangents[i + 1] * third,
                b[0],
                b[1],
            )
        )
    return segments


class Statement:
    def __init__(self, data, poster):
        self.data, self.poster = data, poster
        self.file = BytesIO()
        self.c = Canvas(self.file, pagesize=A4, bottomup=0, pageCompression=1)
        self.month = data['month']
        self.c.setTitle(f"{self.month} · 生活账本")
        self.c.setAuthor('Ledger Atlas')
        self.y = 0
        self.start_page()

    def text(self, x, y, value, size=10, color=INK, *, font=TEXT, align='left', limit=None):
        value = str(value)
        if limit:
            width = pdfmetrics.stringWidth(value, font, size)
            if width > limit:
                size *= limit / width
        self.c.setFont(font, size)
        self.c.setFillColor(color)
        draw = {
            'left': self.c.drawString,
            'right': self.c.drawRightString,
            'center': self.c.drawCentredString,
        }[align]
        draw(x, y, value)

    def line(self, x, y, x2, y2, color=BORDER, width=0.6, dash=None):
        self.c.setStrokeColor(color)
        self.c.setLineWidth(width)
        self.c.setDash(dash or [])
        self.c.line(x, y, x2, y2)
        self.c.setDash([])

    def box(self, x, y, width, height, fill=PAPER, border=BORDER, radius=5):
        self.c.setFillColor(fill)
        self.c.setStrokeColor(border or fill)
        self.c.setLineWidth(0.65)
        self.c.roundRect(x, y, width, height, radius, stroke=bool(border), fill=1)

    def dot(self, x, y, radius=2, color=EXPENSE):
        self.c.setFillColor(color)
        self.c.circle(x, y, radius, fill=1, stroke=0)

    def flower(self, x, y, radius, color=EXPENSE):
        for i in range(4):
            angle = i * pi / 4
            dx, dy = radius * cos(angle), radius * sin(angle)
            self.line(x - dx, y - dy, x + dx, y + dy, color, 0.8)

    def start_page(self):
        self.box(0, 0, W, 20000 if self.poster else H, BACKGROUND, None, 0)
        self.text(L, 35, 'Ledger Atlas', 18, font=EDITORIAL)
        self.text(R, 33, f"生活账本   /   {self.month.replace('-', '.')}", 8.5, MUTED, align='right')
        self.line(L, 47, R, 47)
        self.y = 66

    def footer(self):
        height = max(280, self.y + 52) if self.poster else H
        self.c.setPageSize((W, height))
        self.line(L, height - 35, R, height - 35)
        self.text(L, height - 19, '人民币 / 元   ·   根据已记账流水统计', 8, MUTED)
        folio = self.month if self.poster else f"{self.month}  /  {self.c.getPageNumber():02d}"
        self.text(R, height - 19, folio, 8.5, MUTED, font=NUMBER, align='right')
        self.c.showPage()

    def room(self, needed, continuation=None):
        if self.poster or self.y + needed <= H - 57:
            return
        self.footer()
        self.start_page()
        if continuation:
            self.text(L, self.y + 14, continuation, 14, font=HEADING)
            self.y += 31

    def heading(self, title, detail=''):
        self.text(L, self.y + 14, title, 14, font=HEADING)
        if detail:
            self.text(R, self.y + 13, detail, 8.5, MUTED, align='right')
        self.y += 29

    def landscape(self, name, x, y, width):
        from reportlab.lib.utils import ImageReader

        root = Path(__file__).resolve().parents[1] / 'frontend'
        asset = Path('assets') / 'editions' / f'{name}.webp'
        path = next(
            (
                root / folder / asset
                for folder in ('dist', 'public')
                if (root / folder / asset).exists()
            ),
            None,
        )
        if not path:
            return
        image = ImageReader(str(path))
        w, h = image.getSize()
        height = width * h / w
        self.c.saveState()
        self.c.setBlendMode('Multiply')
        self.c.translate(x, y + height)
        self.c.scale(1, -1)
        self.c.drawImage(image, 0, 0, width=width, height=height)
        self.c.restoreState()

    def hero(self):
        year, month = map(int, self.month.split('-'))
        season = ('winter', 'spring', 'summer', 'autumn')[month % 12 // 3]
        self.landscape(season, R - 282, 69, 282)
        self.text(L, 111, f"{MONTHS[month - 1]}月的生活账本", 26, font=DISPLAY, limit=228)
        cov = self.data.get('coverage')
        days = cov['observed_days'] if cov else 0
        state = (
            '已完成月结'
            if self.data.get('review', {}).get('status') == 'closed'
            else ('月内记录' if cov and cov['is_partial'] else '整月记录')
        )
        self.text(
            L,
            139,
            f"{year} 年 {month} 月   ·   {state}   ·   {self.data['metrics']['records']} 笔账单",
            9.5,
            MUTED,
        )
        self.text(
            L, 159, f"统计区间  {month} 月 1 日至 {days} 日" if days else '暂无账单记录', 8.5, MUTED
        )

    def metrics(self):
        m = self.data['metrics']
        change = m['expense_change']
        partial = (self.data.get('coverage') or {}).get('is_partial')
        period = '上月同期' if partial else '上月'
        compared = f"较{period} {change:+.1f}%" if change is not None else '暂无可比的上月记录'
        rate = f"结余率 {m['saving_rate']}%" if m['income'] else '收入减去支出'
        days = (self.data.get('coverage') or {}).get('observed_days', 0)
        records = [
            ('本月支出', m['expense'], compared, EXPENSE),
            ('本月收入', m['income'], f"{m.get('income_count', 0)} 笔收入", INCOME),
            ('本月结余', m['balance'], rate, INK if m['balance'] >= 0 else EXPENSE),
            ('日均支出', m['daily_average'], f'按 {days} 个自然日计算', INK),
        ]
        self.line(L, 180, R, 180)
        for i, (label, value, note, color) in enumerate(records):
            x = L + i * (R - L + 14) / 4
            if i:
                self.line(x - 14, 197, x - 14, 253)
            self.text(x, 203, label, 9.2, MUTED)
            self.text(x, 231, money(value), 21.5, color, font=EDITORIAL, limit=112)
            self.text(x, 251, note, 8.3, MUTED, limit=112)
        self.line(L, 268, R, 268)

    def budget(self):
        budget, expense = self.data.get('budget'), self.data['metrics']['expense']
        self.text(L, 293, '月度预算', 10)
        self.text(L + 56, 293, money(budget) if budget else '未设置预算', 9.5, MUTED)
        if budget and budget > 0:
            over = expense > budget
            x, width = L + 135, 192
            used = min(1, expense / budget)
            self.box(x, 287, width, 4, '#E5E0D6', None, 2)
            if used:
                self.box(x, 287, width * used, 4, EXPENSE, None, min(2, width * used / 2))
            self.text(
                x + width + 8, 293, f'{expense / budget * 100:.1f}%', 9, MUTED, font=NUMBER, limit=48
            )
            self.text(
                R,
                293,
                f"{'超出' if over else '剩余'} {money(abs(budget - expense))}",
                9.5,
                EXPENSE if over else INK,
                align='right',
                limit=124,
            )
        self.y = 315

    def category_rows(self):
        categories = self.data['categories']
        visible = categories[:4] if len(categories) > 5 else categories
        rows, extra = [], []
        for index, item in enumerate(visible):
            parts = text_lines(item['name'], 54, 9)
            label = parts[0] + '…' if len(parts) > 1 else item['name']
            if len(parts) > 1:
                extra.append((index + 1, item))
            rows.append({**item, 'label': label, 'color': CATEGORY_COLORS.get(item['name'], '#74746C')})
        rest = categories[len(visible) :]
        if rest:
            total = sum(c['amount'] for c in rest)
            expense = self.data['metrics']['expense']
            rows.append(
                dict(
                    label=f'其余 {len(rest)} 类',
                    amount=total,
                    share=100 * total / expense if expense else 0,
                    color='#74746C',
                )
            )
            extra.extend(enumerate(rest, len(visible) + 1))
        return rows, extra

    def charts(self):
        top = self.y
        rows, extra = self.category_rows()
        height = 225 + max(0, len(rows) - 3) * 19
        split = L + 305
        self.box(L, top, R - L, height, PAPER)
        self.line(split, top, split, top + height)
        x, right = L + 14, split - 14
        self.text(x, top + 25, '消费的日常节奏', 13, font=HEADING)
        self.text(x, top + 42, '每日支出 · 人民币 / 元', 8, MUTED)
        self.text(x, top + 65, money(self.data['metrics']['expense']), 17, font=MEDIUM)
        days = (self.data.get('coverage') or {}).get('observed_days', 0)
        self.text(right, top + 64, f'已记录 {days} 天', 8, MUTED, align='right')
        daily = self.data['daily']
        peak = max(daily, key=lambda d: d['amount']) if daily else None
        chart_x, chart_y, chart_w, chart_h = x + 25, top + 88, right - x - 26, 88
        if peak and peak['amount'] > 0:
            maximum = chart_ceiling(peak['amount'])
            for i in range(4):
                value = maximum * (3 - i) / 3
                yy = chart_y + i * chart_h / 3
                self.line(chart_x, yy, chart_x + chart_w, yy, '#E7E4DD', 0.5, [1.5, 3])
                self.text(
                    chart_x - 7,
                    yy + 3,
                    f'{value:,.2f}'.rstrip('0').rstrip('.'),
                    7,
                    MUTED,
                    font=NUMBER,
                    align='right',
                    limit=27,
                )
            coordinates = [
                (
                    chart_x + (int(row['date'][-2:]) - 1) * chart_w / max(days - 1, 1),
                    chart_y + chart_h - chart_h * row['amount'] / maximum,
                )
                for row in daily
            ]
            path = self.c.beginPath()
            path.moveTo(coordinates[0][0], chart_y + chart_h)
            path.lineTo(*coordinates[0])
            curves = monotone_segments(coordinates)
            for segment in curves:
                path.curveTo(*segment)
            path.lineTo(coordinates[-1][0], chart_y + chart_h)
            path.close()
            self.c.setFillColor('#F3E6DE')
            self.c.drawPath(path, stroke=0, fill=1)
            path = self.c.beginPath()
            path.moveTo(*coordinates[0])
            for segment in curves:
                path.curveTo(*segment)
            self.c.setStrokeColor(EXPENSE)
            self.c.setLineWidth(1.3)
            self.c.drawPath(path, stroke=1, fill=0)
            if len(coordinates) == 1:
                self.dot(*coordinates[0], 2, EXPENSE)
            ticks = sorted({1, days, *(t for t in (5, 10, 15, 20, 25, 30) if t < days - 2)})
            for day in ticks:
                xx = chart_x + (day - 1) * chart_w / max(days - 1, 1)
                self.text(xx, chart_y + chart_h + 13, f'{day}日', 7, MUTED, align='center')
            self.dot(x + 2, top + height - 17, 1.5)
            self.text(x + 9, top + height - 14, '支出', 7.8, MUTED)
            self.text(
                right,
                top + height - 14,
                f"最高支出日 {int(peak['date'][-2:])} 日 · {money(peak['amount'])}",
                7.8,
                MUTED,
                align='right',
                limit=211,
            )
        else:
            self.text(x, top + 122, '本期没有支出记录。', 10, MUTED)

        cat_x, cat_r = split + 14, R - 14
        self.text(cat_x, top + 25, '钱花在了哪里', 13, font=HEADING)
        self.text(cat_x, top + 42, '支出构成', 8, MUTED)
        cx, cy, radius = (cat_x + cat_r) / 2, top + 102, 34
        self.c.setLineWidth(10)
        if not rows:
            self.c.setStrokeColor(BORDER)
            self.c.circle(cx, cy, radius, stroke=1, fill=0)
        total = sum(row['amount'] for row in rows)
        angle = 0
        for row in rows:
            sweep = row['amount'] / total * 2 * pi if total else 0
            if sweep > 0:
                gap = min(0.03, sweep * 0.14) if len(rows) > 1 else 0
                curve = self.c.beginPath()
                steps = max(2, ceil(sweep * 24))
                for i in range(steps + 1):
                    a = angle - gap - (sweep - 2 * gap) * i / steps
                    xx, yy = cx + radius * cos(a), cy + radius * sin(a)
                    (curve.moveTo if i == 0 else curve.lineTo)(xx, yy)
                self.c.setStrokeColor(row['color'])
                self.c.drawPath(curve, stroke=1, fill=0)
            angle -= sweep
        self.text(cx, cy - 6, '支出分类', 7.8, MUTED, align='center')
        self.text(cx, cy + 16, str(len(self.data['categories'])), 22, font=NUMBER, align='center')
        for i, row in enumerate(rows):
            yy = top + 161 + i * 19
            self.box(cat_x, yy - 5, 3, 3, row['color'], None, 0.6)
            self.text(cat_x + 9, yy, row['label'], 9, limit=63)
            self.text(cat_r - 65, yy, f"{row['share']:.1f}%", 8, MUTED, font=NUMBER, align='right')
            self.text(cat_r, yy, money(row['amount']), 9, font=MEDIUM, align='right', limit=59)
        self.y = top + height + 18
        return extra

    def observations(self):
        insights = self.data.get('insights', [])[:2]
        if not insights:
            return
        width = (R - L - 30) / 2
        content = []
        for insight in insights:
            content.append(
                (text_lines(insight['title'], width, 9.5), text_lines(insight['body'], width, 8.5))
            )
        height = 42 + max(len(title) * 14 + len(body) * 13 for title, body in content)
        self.room(height + 14)
        self.box(L, self.y, R - L, height, '#F3F0E8', '#E9E3D6')
        self.text(L + 14, self.y + 23, '账本里的小发现', 13, font=HEADING)
        self.flower(R - 19, self.y + 17, 6, '#AB664C')
        for i, (title, body) in enumerate(content):
            x = L + 14 + i * (width + 4)
            yy = self.y + 45
            for line in title:
                self.text(x, yy, line, 9.5)
                yy += 14
            for line in body:
                self.text(x, yy, line, 8.5, MUTED)
                yy += 13
        self.y += height + 16

    def history(self):
        months = [row for row in self.data.get('trend', []) if row['month'] <= self.month][-4:]
        if len(months) < 2:
            return
        self.room(83)
        self.heading('近月收支', '各月已记账金额')
        column = (R - L - 65) / len(months)
        self.text(L, self.y + 7, '月份', 8, MUTED)
        self.text(L, self.y + 24, '收入', 8.5, INCOME)
        self.text(L, self.y + 41, '支出', 8.5, EXPENSE)
        for i, row in enumerate(months):
            x = L + 65 + (i + 1) * column - 4
            self.text(
                x, self.y + 7, row['month'].replace('-', '.'), 8, MUTED, font=NUMBER, align='right'
            )
            self.text(
                x, self.y + 24, money(row['income']), 9.5, font=NUMBER, align='right', limit=column - 10
            )
            self.text(
                x,
                self.y + 41,
                money(row['expense']),
                9.5,
                font=NUMBER,
                align='right',
                limit=column - 10,
            )
        self.line(L, self.y + 12, R, self.y + 12)
        self.y += 49

    def note(self):
        value = (self.data.get('review') or {}).get('note') or ''
        paragraphs = text_lines(value, R - L - 30, 11)
        if not paragraphs:
            return
        self.y += 16
        self.room(29 + min(len(paragraphs), 3) * 18)
        self.heading('本月手记')
        for line in paragraphs:
            self.room(18, '本月手记（续）')
            self.line(L, self.y - 2, L, self.y + 16, '#B76B50', 1.5)
            self.text(L + 14, self.y + 11, line, 11, '#494137')
            self.y += 18 if line else 10

    def details(self, extra):
        if not extra:
            return
        self.y += 18
        self.room(64)
        self.heading('分类明细', '完整分类名称与金额')
        for rank, item in extra:
            names = text_lines(item['name'], R - L - 20, 10)
            self.room(44, '分类明细（续）')
            for i, name in enumerate(names):
                self.room(16, '分类明细（续）')
                if i == 0:
                    self.text(L, self.y + 10, f'{rank:02d}', 10, EXPENSE, font=EDITORIAL)
                self.text(L + 20, self.y + 10, name)
                self.y += 16
            self.room(22, '分类明细（续）')
            self.text(
                L + 20,
                self.y + 10,
                f"{money(item['amount'])}    ·    {item['share']:.1f}%    ·    {item['records']} 笔",
                9,
                MUTED,
            )
            self.y += 23

    def make(self):
        self.hero()
        self.metrics()
        self.budget()
        extra = self.charts()
        self.observations()
        self.history()
        self.note()
        self.details(extra)
        self.footer()
        self.c.save()
        return self.file.getvalue()


def render_report(data, fmt, factory):
    if fmt not in ('pdf', 'png'):
        raise ValueError('请选择 PDF 或 PNG 格式。')
    with _render_lock:
        assets = Path(__file__).parent / 'assets'
        for name, filename in (
            (TEXT, 'NotoSansSC-Regular.ttf'),
            (NUMBER, 'DMSans-Regular.ttf'),
            (MEDIUM, 'DMSans-Medium.ttf'),
            (EDITORIAL, 'Newsreader-Regular.ttf'),
            (SERIF, 'NotoSerifSC-Report.ttf'),
            (HEADING, 'NotoSansSC-Heading.ttf'),
            (DISPLAY, 'AtlasPrint.ttf'),
        ):
            if name not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont(name, assets / filename))
        pdf = factory(data, poster=fmt == 'png').make()
        if fmt == 'pdf':
            return pdf
        import pypdfium2 as pdfium

        with pdfium.PdfDocument(pdf) as document:
            page = document[0]
            width, height = page.get_size()
            scale = min(3, 14000 / height, sqrt(18000000 / (width * height)))
            bitmap = page.render(scale=scale)
            try:
                output = BytesIO()
                bitmap.to_pil().save(output, 'PNG', dpi=(round(72 * scale),) * 2)
                return output.getvalue()
            finally:
                bitmap.close()
                page.close()


def render_monthly_report(data, fmt):
    if not data.get('month'):
        raise ValueError('需要选择有记录的月份。')
    return render_report(data, fmt, Statement)
