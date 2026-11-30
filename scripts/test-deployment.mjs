import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

let release = 1
const root = resolve('docs')
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname
    const file = resolve(root, `.${pathname === '/' ? '/index.html' : pathname.replace('/assets/release2-', '/assets/')}`)
    if (!file.startsWith(root + sep)) { response.writeHead(403).end(); return }
    let body = await readFile(file)
    if (file.endsWith('index.html')) body = Buffer.from(body.toString().replace('<body>', `<body data-release="${release}">`))
    if (file.endsWith('service.worker.js')) body = Buffer.concat([body, Buffer.from(`\n// Release ${release}`)])
    if (release === 2 && (file.endsWith('index.html') || file.endsWith('service.worker.js'))) {
      body = Buffer.from(body.toString().replaceAll(/assets\/main-([^"'\s]+\.js)/g, 'assets/release2-main-$1'))
    }
    response.setHeader('Content-Type', ({ '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png' })[extname(file)] || 'application/octet-stream')
    response.setHeader('Cache-Control', 'no-cache')
    response.end(body)
  } catch { response.writeHead(404).end() }
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const browser = await chromium.launch()
try {
  const context = await browser.newContext()
  const page = await context.newPage()
  const url = `http://127.0.0.1:${server.address().port}/`
  await page.goto(url)
  await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
  await page.waitForFunction(async () => !!(await (await caches.open('epigrams-pages')).match(location.href)))
  await page.locator('.ql-editor').fill('Keep my writing')
  await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
  await page.evaluate(() => { window.editorStillOpen = true })
  release = 2
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready
    await new Promise(async (done, reject) => {
      navigator.serviceWorker.addEventListener('controllerchange', done, { once: true })
      try { await registration.update() } catch (error) { reject(error) }
    })
  })
  assert.equal(await page.evaluate(() => window.editorStillOpen), true, 'Activating an update must not reload the editor')
  await context.setOffline(true)
  await page.reload()
  assert.equal(await page.locator('body').getAttribute('data-release'), '2')
  await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
  assert.match(await page.locator('.ql-editor').innerText(), /Keep my writing/)
  await context.setOffline(false)
  await page.reload()
  await page.getByRole('status').filter({ hasText: 'Saved' }).waitFor()
  assert.equal(await page.locator('body').getAttribute('data-release'), '2')
  assert.match(await page.locator('.ql-editor').innerText(), /Keep my writing/)
  console.log('PASS: update without forced reload, fresh HTML on refresh, offline fallback, and preserved document.')
} finally {
  await browser.close()
  await new Promise(done => server.close(done))
}
