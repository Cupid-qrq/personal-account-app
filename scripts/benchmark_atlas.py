"""Reproducible analytics timings with synthetic records only; no personal writes."""

import json
import statistics
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import pandas as pd

from backend import ingest
from backend.analytics import summary
from backend.annual import year_review
from backend.comparison import compare_months
from tests.test_atlas import LedgerTests

fixture = LedgerTests()
fixture.setUp()
try:
    seed = ingest.load_master()
    results = []
    for count in (1000, 10000, 50000):
        frame = pd.concat([seed] * (count // len(seed)), ignore_index=True)
        dates = pd.date_range('2022-01-01', '2026-10-09', periods=len(frame))
        frame['时间'] = dates
        frame['日期'] = dates.strftime('%Y-%m-%d')
        frame['年份'] = dates.year
        frame['月份'] = dates.strftime('%Y-%m')
        frame['ID'] = [str(i) for i in range(len(frame))]
        for name, fn in (
            ('summary', lambda: summary(frame, '2026-10')),
            ('comparison', lambda: compare_months(frame, '2026-10', '2026-09', 'same_days', {}, False)),
            (
                'annual_history',
                lambda: compare_months(frame, '2026-10', '2026-09', 'same_days', {}, True),
            ),
            ('year_review', lambda: year_review(frame, 2025, {}, 'benchmark')),
        ):
            elapsed = []
            for _ in range(3):
                start = time.perf_counter()
                result = fn()
                elapsed.append((time.perf_counter() - start) * 1000)
            results.append(
                {
                    'rows': len(frame),
                    'months': frame['月份'].nunique(),
                    'operation': name,
                    'median_ms': round(statistics.median(elapsed), 2),
                    'samples_ms': [round(x, 2) for x in elapsed],
                }
            )
    output = Path(sys.argv[1] if len(sys.argv) > 1 else 'output/qa/benchmark.json')
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(results, indent=2), encoding='utf-8')
    print(json.dumps(results, indent=2))
finally:
    fixture.tearDown()
