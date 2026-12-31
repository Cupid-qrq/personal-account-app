import fs from 'node:fs/promises'
import path from 'node:path'
import { browserChecks } from './qa-browser.mjs'
import { atlasFlows } from './atlas4-flows.mjs'
const {
  base,
  output,
  call,
  text,
  go,
  evaluate,
  ready,
  until,
  click,
  fill,
  assert,
  axe,
  selectPage,
  check,
  finish,
} = await browserChecks('experience')
try {
  const session = await (await fetch(base + '/api/auth/session')).json()
  const seed = await (await fetch(base + '/api/data-room')).json()
  assert(seed.manifest?.rows === 4, 'requires disposable four-row QA service')
  const credentials = { username: 'Cupid', password: 'test-password' }
  const auth = await fetch(base + '/api/auth/' + (session.needs_setup ? 'setup' : 'login'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials),
  })
  assert(auth.ok, 'QA admin login failed')
  const cookie = auth.headers.get('set-cookie').split(';')[0]
  const opened = text(await call('new_page', { url: base, isolatedContext: 'experience-suite' }))
  selectPage(opened)
  await ready('.money-summary')
  await evaluate(
    `async()=>{const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(credentials)})});if(!r.ok)throw Error('QA login failed');return true}`,
  )
  await go('', '.money-summary')
  await until(
    `()=>document.querySelector('.account-trigger.compact')?.textContent.includes('Cupid')`,
  )
  await check('income filter shows income total', async () => {
    await go('?view=ledger&type=' + encodeURIComponent('收入'), '.ledger-summary')
    assert(
      await evaluate(
        `()=>document.querySelector('.ledger-summary').innerText.includes('收入')&&document.querySelector('.ledger-summary').innerText.includes('3,000.00')`,
      ),
      'income total absent',
    )
  })
  await check('header search keeps filters and focuses input', async () => {
    await click('button', '搜索账单')
    await ready('input[name=search]')
    await until(`()=>document.activeElement===document.querySelector('input[name=search]')`)
    assert(
      await evaluate(
        `()=>new URLSearchParams(location.search).get('type')==='收入'&&document.activeElement===document.querySelector('input[name=search]')`,
      ),
      'filter cleared or input not focused',
    )
  })
  await check('search works after selecting active ledger navigation', async () => {
    const s = text(await call('take_snapshot'))
    const l = s.split('\n').find((l) => l.includes(' link "账单明细'))
    await call('click', { uid: l.match(/uid=(\S+)/)[1] })
    await click('button', '搜索账单')
    await until(`()=>document.activeElement===document.querySelector('input[name=search]')`)
  })
  await check('detail closing restores row focus', async () => {
    await go('?view=ledger', '.record-name')
    const snap = text(await call('take_snapshot'))
    const l = snap.split('\n').find((l) => l.includes(' button "') && l.includes('生活费'))
    await call('click', { uid: l.match(/uid=(\S+)/)[1] })
    await ready('[role=dialog]')
    await call('press_key', { key: 'Escape' })
    await until(
      `()=>!document.querySelector('[role=dialog]') && document.activeElement?.classList.contains('record-name')`,
    )
    assert(
      await evaluate(`()=>document.activeElement.textContent.includes('生活费')`),
      'focus not restored to record',
    )
  })
  await check('analysis opens monthly view before annual table', async () => {
    await go('?view=analysis', '.analysis-content')
    assert(
      await evaluate(
        `()=>!!document.querySelector('[role=tablist][aria-label="分析视图"]')&&!document.querySelector('.history-table')`,
      ),
      'analysis still begins with annual table',
    )
  })
  await call('emulate', { viewport: '390x844x1,mobile,touch' })
  await check('mobile overview keeps daily average', async () => {
    await go('', '.money-summary')
    assert(
      await evaluate(
        `()=>[...document.querySelectorAll('.short-facts>div')].some(d=>d.textContent.includes('日均支出')&&d.getBoundingClientRect().height>0)`,
      ),
      'daily average hidden',
    )
  })
  await check('mobile editor has visible actions and readable note', async () => {
    await go('?view=ledger', '.record-name')
    const snap = text(await call('take_snapshot'))
    const l = snap.split('\n').find((l) => l.includes(' button "') && l.includes('生活费'))
    await call('click', { uid: l.match(/uid=(\S+)/)[1] })
    await click('button', '编辑这笔账单')
    await ready('#edit-note')
    assert(
      await evaluate(
        `()=>document.querySelector('.editor-actions').getBoundingClientRect().bottom<=innerHeight&&parseFloat(getComputedStyle(document.querySelector('#edit-note')).fontSize)>=16`,
      ),
      'save actions below viewport or note below 16px',
    )
    await call('press_key', { key: 'Escape' })
    await call('press_key', { key: 'Escape' })
  })
  await check('date range and subcategory are applied to actual rows', async () => {
    await go(
      '?view=ledger&start=2026-10-08&end=2026-10-08&subcategory=' + encodeURIComponent('学习'),
      '.ledger-summary',
    )
    assert(
      await evaluate(
        `()=>document.querySelector('.ledger-summary').innerText.includes('200.00')&&document.querySelectorAll('.ledger-table tbody tr').length===1`,
      ),
      'date or subcategory filter failed',
    )
  })
  await check('analysis tabs, URL state and keyboard-accessible annual table', async () => {
    await go('?view=analysis', '.analysis-tabs')
    await click('tab', '月份对照')
    await ready('.comparison-scope')
    await click('button', '各月全部记录')
    await until(
      `()=>document.querySelector('.comparison-scope')?.textContent.includes('不计算涨跌')`,
    )
    assert(await evaluate(`()=>location.search.includes('mode=full')`), 'mode not preserved')
    await click('tab', '年度记录')
    await ready('.history-table')
    assert(
      await evaluate(`()=>document.querySelector('.history-table-wrap').tabIndex===0`),
      'annual table not keyboard focusable',
    )
  })
  if (process.env.LEDGER_QA_WRITES === '1') {
    // Callers must start scripts/qa_sandbox.py first. Never enable against a personal ledger.
    const room = await (
      await fetch(base + '/api/data-room', { headers: { Cookie: cookie } })
    ).json()
    assert(
      room.manifest?.source_files?.length === 1 &&
        room.manifest.source_files[0].name === 'seed.csv',
      'write checks require disposable seed ledger',
    )
    await check('month close invalidates cached comparison', async () => {
      await go('?view=analysis&panel=compare&mode=same_days', '.comparison-scope')
      await click('link', '月度总览')
      await ready('.note-link')
      await click('button', '编辑月度手记与月结状态')
      await click('combobox', '月结状态')
      await click('option', '已完成月结')
      await click('button', '保存月度手记')
      await until(`()=>!document.querySelector('[role=dialog]')`)
      await click('link', '消费分析')
      await ready('.comparison-scope')
      await until(`()=>document.querySelector('.comparison-scope')?.textContent.includes('1—30')`)
    })
    await check('conflict keeps draft and rebases only changed fields', async () => {
      await go('?view=ledger', '.record-name')
      await evaluate(
        `()=>{[...document.querySelectorAll('.record-name')].find(e=>e.textContent.includes('书')).scrollIntoView({block:'center',behavior:'instant'});return true}`,
      )
      const snap = text(await call('take_snapshot'))
      const l = snap.split('\n').find((l) => l.includes(' button "') && l.includes('书'))
      await call('click', { uid: l.match(/uid=(\S+)/)[1] })
      await click('button', '编辑这笔账单')
      await ready('#edit-note')
      await fill('备注', '核对草稿')
      const row = await (await fetch(base + '/api/transactions/003')).json()
      const body = Object.fromEntries(
        ['revision', 'type', 'category', 'subcategory', 'note', 'account', 'book', 'tags'].map(
          (k) => [k, row[k] || ''],
        ),
      )
      const write = await fetch(base + '/api/transactions/003', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ ...body, date: row.date.slice(0, 10), amount: '201.00' }),
      })
      assert(write.ok, 'concurrent write failed')
      await click('button', '保存修改')
      await ready('.conflict-panel')
      assert(
        await evaluate(`()=>document.querySelector('#edit-note').value==='核对草稿'`),
        'draft lost',
      )
      await click('button', '已核对，保留我的修改')
      await click('button', '保存修改')
      await until(`()=>!document.querySelector('[role=dialog]')`)
      const saved = await (await fetch(base + '/api/transactions/003')).json()
      assert(saved.note === '核对草稿' && saved.amount === 201, 'rebase overwrote unrelated update')
    })
    await check('history restore returns original record', async () => {
      await go('?view=data', '.version-list')
      const snap = text(await call('take_snapshot'))
      const l = snap
        .split('\n')
        .filter((l) => l.includes(' button "预览恢复"') && !l.includes('disabled'))
        .at(-1)
      await call('click', { uid: l.match(/uid=(\S+)/)[1] })
      await ready('.restore-preview')
      await click('button', '确认恢复账单')
      await until(`()=>!document.querySelector('[role=dialog]')`)
      const row = await (await fetch(base + '/api/transactions/003')).json()
      assert(row.amount === 200 && row.note === '书', 'restore not reflected')
    })
    await atlasFlows({ check, go, call, text, ready, until, click, fill, evaluate, assert, base })
  }

  for (const width of [1440, 390, 320]) {
    await call('emulate', {
      viewport: width === 1440 ? '1440x1080x1' : `${width}x844x1,mobile,touch`,
    })
    for (const [view, selector] of [
      ['overview', '.month-note-panel'],
      ['annual', '.year-table'],
      ['analysis', '.analysis-tabs'],
      ['analysis&panel=compare', '.comparison-scope'],
      ['analysis&panel=timeline', '.timeline-plot'],
      ['analysis&panel=annual', '.history-table'],
      ['ledger', '.ledger-summary'],
      ['data', '.source-list'],
    ]) {
      await check(`${width}px ${view}: layout, console and accessibility`, async () => {
        await go('?view=' + view, selector)
        await evaluate(
          `async()=>{await Promise.all(document.getAnimations().filter(a=>a.timeline===document.timeline&&a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})));return true}`,
        )
        assert(
          await evaluate(
            `()=>innerWidth===${width}&&document.documentElement.scrollWidth<=innerWidth&&!document.querySelector('vite-error-overlay')`,
          ),
          'overflow or framework overlay',
        )
        const logs = text(await call('list_console_messages', { types: ['error', 'warn'] }))
        assert(logs.includes('no console messages'), logs)
        if (width === 390) {
          const violations = await evaluate(
            `async()=>{${axe};const r=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return r.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))}`,
          )
          assert(!violations.length, JSON.stringify(violations))
        }
        const result = await call('take_screenshot')
        const im = result.content.find((c) => c.type === 'image')
        if (im)
          await fs.writeFile(
            path.join(output, `${view.replaceAll('&', '-')}-${width}.png`),
            Buffer.from(im.data, 'base64'),
          )
      })
    }
  }
} finally {
  await finish()
}
