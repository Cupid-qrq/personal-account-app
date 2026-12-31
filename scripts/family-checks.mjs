import fs from 'node:fs/promises'
import path from 'node:path'
import { browserChecks } from './qa-browser.mjs'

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
} = await browserChecks('family')
const password = 'family-qa-2026'

async function shot(name) {
  const r = await call('take_screenshot')
  const im = r.content.find((c) => c.type === 'image')
  if (im) await fs.writeFile(path.join(output, name + '.png'), Buffer.from(im.data, 'base64'))
}
async function account(name = '家人') {
  await until(
    `()=>!document.querySelector('[role=menu],[role=dialog]')&&!!document.querySelector('.account-trigger.compact:not(:disabled)')`,
  )
  const where = await evaluate(
    `()=>document.querySelector('.account-trigger.compact').getBoundingClientRect().width?'右上角':'左下角'`,
  )
  await click(
    'button',
    where + (name === '家人' ? '账号：家人，默认身份 · 家人' : '账号：Cupid，管理员'),
  )
  await ready('[role=menu]')
}
async function login() {
  await account()
  await click('menuitem', '登录 Cupid')
  await fill('密码', password)
  await click('button', '登录')
  await until(
    `()=>!document.querySelector('[role=dialog]')&&document.querySelector('.account-trigger.compact').textContent.includes('Cupid')`,
  )
}
async function logout() {
  await account('Cupid')
  await click('menuitem', '切换为家人身份')
  await until(`()=>document.querySelector('.account-trigger.compact').textContent.includes('家人')`)
}
async function a11y() {
  const v = await evaluate(
    `async()=>{${axe};const r=await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return r.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))}`,
  )
  assert(!v.length, JSON.stringify(v))
}
try {
  const room = await (await fetch(base + '/api/data-room')).json()
  assert(room.manifest?.rows === 4, 'requires disposable four-row QA service')
  const opened = text(await call('new_page', { url: base, isolatedContext: 'family-suite' }))
  selectPage(opened)
  await ready('.money-summary')
  await check('family defaults consistently at both profile entries', async () => {
    await until(`()=>!!document.querySelector('.account-trigger.compact:not(:disabled)')`)
    assert(
      await evaluate(
        `()=>[...document.querySelectorAll('.account-trigger')].every(e=>e.textContent.includes('家人'))&&!document.body.textContent.includes('调整预算')`,
      ),
      'family identity/readonly controls wrong',
    )
  })
  await check(
    'family import opens Cupid login and cancel leaves the ledger read-only',
    async () => {
      await go('?view=data', '.data-metrics')
      assert(
        await evaluate(
          `()=>!document.querySelector('.version-panel,.backup-panel,.source-panel,.data-bottom')&&!document.querySelector('.page-actions button')`,
        ),
        'restricted sections visible',
      )
      await click('button', '登录 Cupid 并导入')
      await ready('#account-password')
      assert(
        await evaluate(`()=>!document.querySelector('input[type=file]')`),
        'upload control exposed',
      )
      await click('button', '继续以家人身份浏览')
      await until(`()=>!document.querySelector('[role=dialog]')`)
      await shot('family-data')
    },
  )
  await check('family detail and monthly note are read-only', async () => {
    await go('?view=ledger', '.record-name')
    const s = text(await call('take_snapshot'))
    const l = s.split('\n').find((l) => l.includes(' button "') && l.includes('生活费'))
    await call('click', { uid: l.match(/uid=(\S+)/)[1] })
    await ready('[role=dialog]')
    assert(
      await evaluate(
        `()=>!document.querySelector('[role=dialog]').textContent.includes('编辑这笔账单')`,
      ),
      'edit exposed',
    )
    await call('press_key', { key: 'Escape' })
    await go('', '.note-link')
    await click('button', '查看月度手记与月结状态')
    await ready('.review-readonly')
    assert(await evaluate(`()=>!document.querySelector('textarea')`), 'editable note exposed')
    await click('button', '关闭手记')
  })
  await check('first setup validates confirmation and logs in Cupid', async () => {
    await account()
    await click('menuitem', '登录 Cupid')
    await ready('#account-password')
    await fill('新密码', password)
    await fill('确认密码', 'different-value')
    await click('button', '设置并登录')
    await until(`()=>document.body.textContent.includes('两次输入的密码不一致')`)
    await fill('确认密码', password)
    await click('button', '设置并登录')
    await until(`()=>!document.querySelector('[role=dialog]')`)
    assert(
      await evaluate(
        `()=>[...document.querySelectorAll('.account-trigger')].every(e=>e.textContent.includes('Cupid'))`,
      ),
      'identity not updated',
    )
  })
  await check('admin sees management without duplicate heading import', async () => {
    await go('?view=data', '.backup-panel')
    assert(
      await evaluate(
        `()=>!!document.querySelector('.source-panel')&&!document.querySelector('.page-actions button')`,
      ),
      'admin sections or duplicate header wrong',
    )
    await a11y()
    await shot('admin-data')
  })
  await check('logout immediately removes management and stale session', async () => {
    await logout()
    await ready('.data-metrics')
    assert(
      await evaluate(`()=>!document.querySelector('.backup-panel,.source-panel,.data-bottom')`),
      'management retained',
    )
    assert(
      await evaluate(`async()=>(await fetch('/api/history')).status===403`),
      'history not protected',
    )
  })
  await check('wrong password errors then normal login succeeds', async () => {
    await account()
    await click('menuitem', '登录 Cupid')
    await fill('密码', 'wrong-password')
    await click('button', '登录')
    await until(`()=>document.body.textContent.includes('账号或密码不正确')`)
    await fill('密码', password)
    await click('button', '登录')
    await until(`()=>!document.querySelector('[role=dialog]')`)
  })
  await check(
    'expired session keeps note draft and permits re-login without saving early',
    async () => {
      await go('', '.note-link')
      await click('button', '编辑月度手记与月结状态')
      await fill('本月手记', '会话失效仍需保留的草稿')
      await evaluate(
        `async()=>{await fetch('/api/auth/logout',{method:'POST'});window.dispatchEvent(new Event('atlas-permission-changed'));return true}`,
      )
      await ready('.session-notice')
      assert(
        await evaluate(
          `()=>document.querySelector('#month-note')?.value==='会话失效仍需保留的草稿'&&document.querySelector('.review-dialog button[type=submit]').disabled`,
        ),
        'draft discarded or save still enabled',
      )
      await click('button', '重新登录 Cupid')
      await fill('密码', password)
      await click('button', '登录')
      await until(
        `()=>!document.querySelector('.account-dialog')&&!document.querySelector('.session-notice')`,
      )
      assert(
        await evaluate(
          `()=>document.querySelector('#month-note')?.value==='会话失效仍需保留的草稿'`,
        ),
        're-login submitted or discarded draft',
      )
      await click('button', '保存月度手记')
      await until(`()=>!document.querySelector('[role=dialog]')`)
      assert(
        await evaluate(`()=>document.body.textContent.includes('会话失效仍需保留的草稿')`),
        'draft did not save after login',
      )
    },
  )
  await check('delayed session refresh cannot undo explicit logout', async () => {
    await evaluate(
      `()=>{delete window.__releaseIdentity;window.__originalFetch=window.fetch;window.fetch=async(...args)=>{const r=await window.__originalFetch(...args);if(args[0]==='/api/auth/session'&&!window.__releaseIdentity)return await new Promise(resolve=>{window.__releaseIdentity=()=>resolve(r)});return r};window.dispatchEvent(new Event('atlas-permission-changed'));return true}`,
    )
    await until(`()=>!!window.__releaseIdentity`)
    await logout()
    await evaluate(
      `async()=>{window.__releaseIdentity();window.fetch=window.__originalFetch;await new Promise(r=>setTimeout(r,150));return true}`,
    )
    assert(
      await evaluate(
        `()=>document.querySelector('.account-trigger.compact').textContent.includes('家人')`,
      ),
      'stale admin response overwrote logout',
    )
    await login()
  })
  await check('expanded filters have spacing and independent reset/count regions', async () => {
    await go(
      '?view=ledger&start=2026-10-08&end=2026-10-08&subcategory=' + encodeURIComponent('学习'),
      '.ledger-summary',
    )
    const geometry = await evaluate(
      `()=>{const p=document.querySelector('.ledger-content').getBoundingClientRect(),f=document.querySelector('.filter-fields').getBoundingClientRect(),a=document.querySelector('.filter-applied').getBoundingClientRect(),r=document.querySelector('.ledger-summary').getBoundingClientRect();return {left:f.left-p.left,right:p.right-f.right,overlap:a.bottom>r.top,total:document.querySelector('.ledger-summary').textContent}}`,
    )
    assert(
      geometry.left >= 16 &&
        geometry.right >= 16 &&
        !geometry.overlap &&
        geometry.total.includes('200.00'),
      JSON.stringify(geometry),
    )
    await click('button', '重置筛选')
    await until(`()=>!document.querySelector('.filter-applied')`)
    assert(
      await evaluate(
        `()=>!new URLSearchParams(location.search).has('start')&&document.querySelectorAll('.ledger-table tbody tr').length===2`,
      ),
      'reset incomplete',
    )
  })
  await check('date range error and no-match state are readable', async () => {
    await go('?view=ledger&start=2026-10-09&end=2026-10-01', '.ledger-summary')
    assert(
      await evaluate(
        `()=>!!document.querySelector('#date-range-error')&&document.querySelector('#filter-start').getAttribute('aria-invalid')==='true'`,
      ),
      'range error missing',
    )
    await click('button', '重置筛选')
    await fill('搜索账单', '不存在的备注')
    await until(`()=>document.body.textContent.includes('没有找到匹配的账单')`)
    await click('button', '清除筛选')
    await ready('.ledger-table')
  })
  await check('curve pointer focus has no black ring and keyboard focus remains', async () => {
    await go('', '.recharts-surface')
    const snap = text(await call('take_snapshot'))
    const app = snap.split('\n').find((l) => l.includes(' application'))
    assert(app, 'chart application role missing')
    await call('click', { uid: app.match(/uid=(\S+)/)[1] })
    const pointer = await evaluate(
      `()=>{const e=document.activeElement,s=getComputedStyle(e);return {tag:e.tagName,outline:s.outlineStyle,color:s.outlineColor,width:s.outlineWidth}}`,
    )
    assert(
      pointer.outline === 'none' || pointer.color === 'rgb(173, 81, 54)',
      JSON.stringify(pointer),
    )
    await click('tab', '累计')
    await call('press_key', { key: 'Tab' })
    const keyboard = await evaluate(
      `()=>({tag:document.activeElement.tagName,outline:getComputedStyle(document.activeElement).outlineStyle,color:getComputedStyle(document.activeElement).outlineColor})`,
    )
    assert(keyboard.outline !== 'none', JSON.stringify(keyboard))
    await shot('chart-keyboard-focus')
  })
  for (const width of [1440, 1024, 390, 320]) {
    await call('emulate', {
      viewport: width >= 1024 ? `${width}x1000x1` : `${width}x844x1,mobile,touch`,
    })
    for (const [name, query, selector] of [
      ['ledger', '?view=ledger&start=2026-10-01&end=2026-10-09', '.filter-fields'],
      ['overview', '', '.money-summary'],
      ['year', '?view=annual', '.year-table'],
      ['analysis', '?view=analysis', '.analysis-tabs'],
      ['timeline', '?view=analysis&panel=timeline', '.timeline-plot'],
      ['compare', '?view=analysis&panel=compare', '.comparison-scope'],
      ['annual', '?view=analysis&panel=annual', '.history-table'],
      ['data', '?view=data', '.backup-panel'],
    ]) {
      await check(`${width}px ${name}: layout, console and accessibility`, async () => {
        await go(query, selector)
        await evaluate(
          `async()=>{await Promise.all(document.getAnimations().filter(a=>a.timeline===document.timeline&&a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})));return true}`,
        )
        assert(
          await evaluate(
            `()=>innerWidth===${width}&&document.documentElement.scrollWidth<=innerWidth&&!document.querySelector('vite-error-overlay')`,
          ),
          'overflow or overlay',
        )
        assert(
          text(await call('list_console_messages', { types: ['error', 'warn'] })).includes(
            'no console messages',
          ),
          'console errors',
        )
        if (width === 390) await a11y()
        await shot(name + '-' + width)
      })
    }
  }
  await check('mobile password dialog fits, is accessible and cancels safely', async () => {
    await account('Cupid')
    await click('menuitem', '修改管理员密码')
    await ready('#current-password')
    await a11y()
    assert(
      await evaluate(
        `()=>document.querySelector('[role=dialog]').getBoundingClientRect().right<=innerWidth`,
      ),
      'dialog overflow',
    )
    await shot('account-mobile')
    await click('button', '取消')
  })
  await check('password change invalidates previous credential', async () => {
    await account('Cupid')
    await click('menuitem', '修改管理员密码')
    await fill('当前密码', password)
    await fill('新密码', password + '-new')
    await fill('确认密码', password + '-new')
    await click('button', '保存新密码')
    await until(`()=>!document.querySelector('[role=dialog]')`)
    await logout()
    await account()
    await click('menuitem', '登录 Cupid')
    await fill('密码', password)
    await click('button', '登录')
    await until(`()=>document.body.textContent.includes('账号或密码不正确')`)
    await fill('密码', password + '-new')
    await click('button', '登录')
    await until(`()=>!document.querySelector('[role=dialog]')`)
  })
  await check('new browser context defaults to family', async () => {
    const p = text(await call('new_page', { url: base, isolatedContext: 'household-fresh' }))
    selectPage(p)
    await ready('.money-summary')
    await until(`()=>!!document.querySelector('.account-trigger.compact:not(:disabled)')`)
    assert(
      await evaluate(
        `()=>document.querySelector('.account-trigger.compact').textContent.includes('家人')`,
      ),
      'new context not family',
    )
  })
} finally {
  await finish()
}
