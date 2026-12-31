/** Exercise writes only from the verified, disposable seed ledger in experience-checks. */
export async function atlasFlows({
  check,
  go,
  call,
  text,
  ready,
  until,
  click,
  fill,
  evaluate,
  assert,
  base,
}) {
  const read = async (path) => (await fetch(base + path)).json()
  const row = async (part) => {
    const state = text(await call('take_snapshot'))
    const target = state
      .split('\n')
      .find((line) => line.includes(' button "') && line.includes(part))
    if (!target) throw Error('Missing ledger row: ' + part)
    await call('click', { uid: target.match(/uid=(\S+)/)[1] })
  }
  await call('emulate', { viewport: '1280x900x1' })
  await check('motion preference persists and chart remains interactive', async () => {
    await go('?month=2026-10', '.flow-canvas')
    await click('button', '减少动态效果')
    await until("()=>document.documentElement.dataset.motion==='reduce'")
    await go('?month=2026-09', '.flow-canvas')
    assert(
      await evaluate(
        "()=>document.documentElement.dataset.motion==='reduce'&&getComputedStyle(document.querySelector('.etching-in')).animationName==='none'",
      ),
      'motion override not retained',
    )
    await click('tab', '每日')
    await ready('.recharts-bar-rectangle')
    await click('button', '查看数据表')
    await ready('.plot-data tbody')
    assert(
      await evaluate("()=>document.querySelectorAll('.plot-data tbody tr').length===30"),
      'daily rows not available with reduced motion',
    )
    await click('button', '开启动效')
    await until("()=>document.documentElement.dataset.motion==='full'")
    await click('button', '收起侧栏')
    await until("()=>document.querySelector('.atlas-sidebar').inert")
    await click('button', '展开侧栏')
    await until("()=>!document.querySelector('.atlas-sidebar').inert")
  })
  await check('annual totals, quarterly drill-down and return', async () => {
    await go('?view=annual&month=2026-10', '.year-table')
    assert(
      await evaluate(
        "()=>document.querySelector('.money-summary').innerText.includes('1,200.00')&&document.querySelectorAll('.year-table tbody tr').length===12",
      ),
      'missing annual totals',
    )
    await click('tab', '按季')
    await ready('.quarter-buttons')
    await row('第3季度')
    await ready('.ledger-summary')
    assert(
      await evaluate(
        "()=>document.querySelector('.ledger-summary').textContent.includes('1,000.00')&&document.querySelectorAll('.ledger-table tbody tr').length===2",
      ),
      'Q3 amount or rows differ',
    )
    await click('button', '返回年度回顾')
    await ready('.year-table')
    await ready('.quarter-buttons')
    assert(
      await evaluate(
        "()=>document.querySelector('.quarter-buttons').textContent.includes('第3季度')",
      ),
      'quarter setting lost on return',
    )
  })
  await check('annual income chart filters the whole year', async () => {
    await click('tab', '收入')
    await row('查看生活费明细')
    await ready('.ledger-summary')
    assert(
      await evaluate(
        "()=>location.search.includes('scope=year')&&document.querySelector('.ledger-summary').textContent.includes('3,000.00')&&document.querySelectorAll('.ledger-table tbody tr').length===1",
      ),
      'income scope incorrect',
    )
  })
  await check(
    'category timeline switches count, opens the exact month and returns to the selection',
    async () => {
      await go('?view=analysis&panel=timeline&month=2026-10', '.timeline-plot')
      await click('button', '笔数')
      await click('combobox', '选择趋势二级分类')
      await click('option', '外卖')
      await until("()=>document.querySelector('.timeline-title')?.textContent.includes('外卖')")
      await row('2026-09 ¥1,000.00')
      await ready('.ledger-summary')
      assert(
        await evaluate(
          "()=>document.querySelectorAll('.ledger-table tbody tr').length===2&&new URLSearchParams(location.search).get('subcategory')==='外卖'",
        ),
        'filtered category rows incorrect',
      )
      await click('button', '返回消费分析')
      await ready('.timeline-plot')
      assert(
        await evaluate(
          "()=>new URLSearchParams(location.search).get('measure')==='count'&&document.querySelector('.timeline-title').innerText.includes('外卖')",
        ),
        'selection lost',
      )
    },
  )
  await check('annual preview and export', async () => {
    await go('?view=annual&month=2026-10', '.year-table')
    await click('button', '导出年报')
    await click('menuitem', '预览与下载年报图片')
    await ready('.report-preview img')
    await until("()=>document.querySelector('.report-preview img')?.naturalWidth>=1600")
    assert(
      await evaluate("()=>[...document.links].some(a=>a.href.endsWith('/annual/2026.pdf'))"),
      'annual PDF URL incorrect',
    )
    await call('press_key', { key: 'Escape' })
  })
  await check('global search, amount range and filtering', async () => {
    await go('?month=2026-10', '.money-summary')
    await call('press_key', { key: 'Control+k' })
    await ready('.ledger-summary')
    await until("()=>document.activeElement===document.querySelector('input[name=search]')")
    await fill('搜索账单', '餐饮 外卖')
    await until("()=>document.querySelector('.ledger-summary').innerText.includes('1,000.00')")
    await click('button', '日期、金额与二级分类 展开')
    await ready('#filter-max')
    await call('fill', {
      uid: await (async () => {
        const tree = text(await call('take_snapshot'))
        return tree
          .split('\n')
          .find((l) => l.includes('spinbutton "最高金额'))
          .match(/uid=(\S+)/)[1]
      })(),
      value: '300',
    })
    await until(
      "()=>document.querySelectorAll('.ledger-table tbody tr').length===1&&document.querySelector('.ledger-summary').textContent.includes('100.00')",
    )
  })
  await check('matched-day comparison link preserves the cutoff', async () => {
    await go(
      '?view=analysis&panel=compare&month=2026-10&against=2026-09&mode=same_days',
      '.change-list',
    )
    await row('2026-09 餐饮 外卖')
    await ready('.ledger-summary')
    assert(
      await evaluate(
        "()=>new URLSearchParams(location.search).get('end')==='2026-09-30'&&document.querySelectorAll('.ledger-table tbody tr').length===2",
      ),
      'incorrect previous-month query',
    )
  })
  await check('new custom record, archived amount, confirmation and removal', async () => {
    await go('?month=2026-10', '.money-summary')
    await click('button', '记一笔')
    await ready('.add-sheet #edit-amount')
    await fill('金额（元）', '21.80')
    await click('button', '自定义分类')
    await fill('自定义一级分类', '摄影')
    await fill('自定义二级分类', '冲印')
    await fill('备注', '测试底片')
    await click('button', '保存账单')
    await until(
      "()=>!document.querySelector('[role=dialog]')&&document.querySelector('.recent-transactions')?.textContent.includes('测试底片')",
    )
    const created = (await read('/api/transactions?scope=all')).rows.find(
      (r) => r.note === '测试底片',
    )
    assert(
      created?.amount === 21.8 && created.category === '摄影' && created.subcategory === '冲印',
      'new transaction was not persisted',
    )
    await row('测试底片')
    await ready('.detail-body')
    await click('button', '移除账单')
    await click('button', '保留账单')
    assert((await read('/api/health')).rows === 5, 'cancelled removal changed data')
    await click('button', '移除账单')
    await click('button', '确认移除')
    await until("()=>!document.querySelector('[role=dialog]')")
    assert((await read('/api/health')).rows === 4, 'confirmed removal did not restore seed count')
  })
  await check('art index changes month and keyboard moves between real periods', async () => {
    await go('?month=2026-10', '.landscape')
    await row('翻阅四季画册')
    await ready('.print-view')
    await call('press_key', { key: '[' })
    assert(
      await evaluate("()=>document.querySelector('#page-title').textContent==='十月的生活账本'"),
      'an open gallery must consume background shortcuts',
    )
    await click('button', '上一幅')
    await until("()=>document.querySelector('.print-plate strong')?.textContent==='灯塔与帆'")
    await click('button', '山间列车')
    await row('九月')
    await until("()=>document.querySelector('#page-title')?.textContent==='九月的生活账本'")
    await call('press_key', { key: ']' })
    await until("()=>document.querySelector('#page-title')?.textContent==='十月的生活账本'")
  })
  await check('the keyboard opens the exact date shown by the chart tooltip', async () => {
    await go('?month=2026-09', '.flow-canvas .recharts-surface')
    await evaluate(
      "()=>{document.querySelector('.flow-canvas .recharts-surface').focus();return true}",
    )
    await call('press_key', { key: 'ArrowRight' })
    await ready('.flow-canvas .chart-tooltip strong')
    const selected = await evaluate(
      "()=>document.querySelector('.flow-canvas .chart-tooltip strong').textContent",
    )
    const day = selected.match(/9月(\d+)日/)?.[1]
    assert(day, 'chart did not expose a date')
    await call('press_key', { key: 'Enter' })
    await ready('.ledger-summary')
    assert(
      (await evaluate("()=>new URLSearchParams(location.search).get('date')")) ===
        '2026-09-' + day.padStart(2, '0'),
      'chart date did not match the applied filter',
    )
  })
  await check(
    'switching to reduced motion during dismissal releases the gallery overlay',
    async () => {
      await go('?month=2026-10', 'button.landscape')
      await row('翻阅四季画册')
      await ready('.print-view')
      // Exercise the same CSS state as MotionProvider at the start of the real
      // exit animation, independently of the speed of the browser driver.
      await evaluate(`() => {
      const gallery = document.querySelector('.season-dialog')
      gallery.addEventListener('animationstart', event => {
        if (event.target === gallery && gallery.dataset.state === 'closed')
          document.documentElement.dataset.motion = 'reduce'
      })
      return true
    }`)
      try {
        await call('press_key', { key: 'Escape' })
        await until("()=>document.documentElement.dataset.motion==='reduce'")
        await until("()=>!document.querySelector('.season-dialog,[data-slot=dialog-overlay]')")
        assert(
          await evaluate(
            "()=>getComputedStyle(document.body).pointerEvents!=='none' && !document.querySelector('.atlas-shell')?.closest('[aria-hidden=true]')",
          ),
          'an invisible overlay is still blocking the ledger',
        )
      } finally {
        await evaluate("()=>{document.documentElement.dataset.motion='full';return true}")
      }
    },
  )
  await check('weekday drill-down matches the filtered sum and day groups can fold', async () => {
    await go('?month=2026-09&view=analysis', '.weekday-plot')
    await click('button', '日均')
    await row('周二，日均')
    await ready('.ledger-summary')
    assert(
      await evaluate(
        "()=>new URLSearchParams(location.search).get('weekday')==='周二'&&document.querySelector('.ledger-summary').textContent.includes('100.00')",
      ),
      'weekday mismatch',
    )
    await click('button', '按日')
    await ready('.day-divider')
    await row('9月8日')
    await until("()=>document.querySelector('.day-contents').inert")
    await click('button', '返回消费分析')
    await ready('.weekday-plot')
    await until(
      "()=>document.querySelector('.weekday-summary [aria-pressed=true]').textContent==='日均'",
    )
  })
  await check(
    'amount calculator fills a draft and cancel leaves the ledger unchanged',
    async () => {
      await go('?month=2026-10', '.money-summary')
      await click('button', '记一笔')
      await ready('.add-sheet #edit-amount')
      await click('button', '计算器')
      await fill('金额算式', '18.50 + 6 × 2')
      await click('button', '使用结果')
      assert(
        await evaluate("()=>document.querySelector('#edit-amount').value==='30.50'"),
        'calculator value incorrect',
      )
      await call('press_key', { key: 'Escape' })
      await click('button', '放弃修改')
      assert((await read('/api/health')).rows === 4, 'draft was unexpectedly saved')
    },
  )
  await check(
    'batch preview validates the category and does not write until confirmed',
    async () => {
      await go('?month=2026-09&view=ledger', '.record-name')
      await click('button', '批量分类')
      await ready('.bulk-list')
      await click('button', '全选全部 2 笔支出')
      await click('combobox', '目标二级分类')
      await click('option', '咖啡')
      await until(
        "()=>document.querySelector('[aria-label=目标二级分类]')?.textContent.includes('咖啡')",
      )
      await click('button', '预览变更')
      await ready('.bulk-list>div')
      assert(
        (await read('/api/transactions/001')).subcategory === '外卖',
        'preview wrote to the ledger',
      )
      await click('button', '返回修改')
      await call('press_key', { key: 'Escape' })
    },
  )
  await check('entry drawer steps and can repeat an expense without submitting it', async () => {
    await go('?month=2026-09&view=ledger', '.record-name')
    await row('聚会')
    await ready('.detail-pager')
    await click('button', '下一笔账单')
    await until("()=>document.querySelector('.detail-amount').textContent.includes('100.00')")
    await click('button', '再记一笔')
    await ready('.add-sheet #edit-amount')
    assert(
      await evaluate("()=>document.querySelector('#edit-amount').value==='100'"),
      'repeat did not keep amount',
    )
    await call('press_key', { key: 'Escape' })
    assert((await read('/api/health')).rows === 4, 'repeat wrote before save')
  })
  await check('year budget table filters by overspend and comparison swaps periods', async () => {
    await go('?view=analysis&month=2026-10&panel=annual', '.history-table')
    await row('超预算 ·')
    await until("()=>!!document.querySelector('.month-comparison .quiet-note')")
    await click('tab', '月份对照')
    await ready('.comparison-scope')
    await click('button', '交换对比月份')
    await until(
      "()=>new URLSearchParams(location.search).get('month')==='2026-09'&&new URLSearchParams(location.search).get('against')==='2026-10'",
    )
  })
  await check(
    'budget enforces allocation, saves cents and can copy the previous month',
    async () => {
      await go('?month=2026-09', '.budget-progress')
      await click('button', '调整预算')
      await ready('.plan-field input')
      await fill('月度总预算（元）', '1400', 'spinbutton')
      await fill('餐饮预算（元）', '1400.01', 'spinbutton')
      await click('button', '保存预算')
      await ready('.plan-dialog .form-error')
      assert(
        (await read('/api/summary?month=2026-09')).budget === 3000,
        'invalid plan was accepted',
      )
      await fill('餐饮预算（元）', '899.95', 'spinbutton')
      await click('button', '保存预算')
      await ready('.budget-progress .limit-lines')
      const plan = await read('/api/summary?month=2026-09')
      assert(plan.budget === 1400 && plan.budget_limits.餐饮 === 899.95, 'budget cents lost')
      await go('?month=2026-10', '.budget-progress')
      await click('button', '调整预算')
      await ready('.plan-field input')
      await click('button', '沿用上月')
      await until("()=>document.querySelector('#budget-amount').value==='1400'")
      await call('press_key', { key: 'Escape' })
      await click('button', '放弃修改')
      assert((await read('/api/summary?month=2026-10')).budget === 3000, 'discarded copy was saved')
    },
  )
}
