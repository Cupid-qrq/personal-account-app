/** Real browser regression checks against the disposable QA service. */
import { createRequire } from 'node:module'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs/promises'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'frontend/package.json'))
const { Client } = await import(
  pathToFileURL(require.resolve('@modelcontextprotocol/sdk/client/index.js'))
)
const { StdioClientTransport } = await import(
  pathToFileURL(require.resolve('@modelcontextprotocol/sdk/client/stdio.js'))
)
const base = process.env.LEDGER_QA_URL || 'http://127.0.0.1:8002'
export async function browserChecks(suite) {
  const endpoint = new URL(base)
  if (
    !['127.0.0.1', 'localhost'].includes(endpoint.hostname) ||
    endpoint.protocol !== 'http:' ||
    base !== endpoint.origin
  )
    throw Error('Browser checks require a loopback HTTP origin')
  const marker = await fetch(base + '/__qa/fixture', { redirect: 'error' })
  if (!marker.ok || (await marker.json()).fixture !== 'ledger-disposable-v1')
    throw Error('Start an isolated scripts/qa_sandbox.py server first')
  const output = path.resolve(process.env.LEDGER_QA_OUTPUT || path.join(root, 'output/qa', suite))
  await fs.mkdir(output, { recursive: true })
  const client = new Client({ name: 'ledger-' + suite + '-checks', version: '4.1' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [
        path.join(
          root,
          'frontend/node_modules/chrome-devtools-mcp/build/src/bin/chrome-devtools-mcp.js',
        ),
        '--headless',
        '--isolated',
        '--no-usage-statistics',
        '--no-performance-crux',
        '--viewport=1440x1080',
      ],
      stderr: 'pipe',
    }),
  )
  const results = []
  let pageId
  const text = (r) =>
    r.content
      ?.filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('\n') || ''
  async function call(name, args = {}) {
    const result = await client.callTool({
      name,
      arguments: { ...(pageId && name !== 'new_page' ? { pageId } : {}), ...args },
    })
    if (result.isError) throw Error(text(result))
    return result
  }
  async function evaluate(fn) {
    const t = text(await call('evaluate_script', { function: fn, waitForStableDom: false }))
    const m = t.match(/```json\n([\s\S]*?)\n```/)
    if (!m) throw Error(t)
    return JSON.parse(m[1])
  }
  async function ready(selector) {
    await evaluate(
      `async()=>{for(let i=0;i<150;i++){if(document.querySelector(${JSON.stringify(selector)}))return true;await new Promise(r=>setTimeout(r,30))}throw Error('Missing ${selector}')}`,
    )
  }
  async function uid(role, name) {
    const s = text(await call('take_snapshot'))
    const l = s.split('\n').find((l) => l.includes(` ${role} "${name}"`))
    if (!l) throw Error(`Missing ${role}: ${name}`)
    return l.match(/uid=(\S+)/)[1]
  }
  async function click(role, name) {
    await call('click', { uid: await uid(role, name) })
  }
  async function fill(name, value, role = 'textbox') {
    await call('fill', { uid: await uid(role, name), value })
  }
  async function until(fn) {
    await evaluate(
      `async()=>{for(let i=0;i<150;i++){if((${fn})())return true;await new Promise(r=>setTimeout(r,40))}throw Error('Expected state did not appear')}`,
    )
  }
  async function go(query, selector) {
    await call('navigate_page', { url: base + '/' + query })
    await ready(selector)
    if (suite === 'experience')
      await until(
        `(()=>document.querySelector('.account-trigger.compact')?.textContent.includes('Cupid'))`,
      )
    await evaluate('async()=>{await document.fonts.ready;return true}')
  }
  async function check(name, fn) {
    try {
      await fn()
      results.push({ name, pass: true })
      console.log('PASS ' + name)
    } catch (e) {
      results.push({ name, pass: false, error: e.message })
      console.log('FAIL ' + name + ': ' + e.message)
      if (process.env.GITHUB_ACTIONS === 'true') {
        const message = String(e.message)
          .slice(0, 1200)
          .replaceAll('%', '%25')
          .replaceAll('\r', '%0D')
          .replaceAll('\n', '%0A')
        console.log(`::error title=${suite} browser check::${name} — ${message}`)
      }
    }
  }
  function assert(value, message) {
    if (!value) throw Error(message)
  }
  const axe = await fs.readFile(require.resolve('axe-core/axe.min.js'), 'utf8')
  function selectPage(result) {
    const match = result.match(/(\d+): .+\[selected\]/)
    if (!match) throw Error('No selected browser page')
    pageId = Number(match[1])
  }
  async function finish() {
    try {
      await fs.writeFile(
        path.join(output, suite + '-checks.json'),
        JSON.stringify(results, null, 2),
      )
    } finally {
      await client.close()
    }
    if (results.some((r) => !r.pass)) process.exitCode = 1
  }
  return {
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
  }
}
