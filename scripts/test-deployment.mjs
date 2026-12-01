import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve, extname, sep } from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

let release = 1
let workerRelease = 1
let pageRequests = 0
const root = resolve('docs')
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://localhost').pathname
    const file = resolve(root, `.${pathname === '/' ? '/index.html' : pathname.replace('/assets/release2-', '/assets/')}`)
    if (!file.startsWith(root + sep)) { response.writeHead(403).end(); return }
    let body = await readFile(file)
    if (file.endsWith('index.html')) {
      pageRequests++
      body = Buffer.from(body.toString().replace('<body>', `<body data-release="${release}">`))
    }
    if (file.endsWith('service.worker.js')) body = Buffer.concat([body, Buffer.from(`\n// Release ${workerRelease}`)])
    if ((release === 2 && file.endsWith('index.html')) || (workerRelease === 2 && file.endsWith('service.worker.js'))) {
      body = Buffer.from(body.toString().replaceAll(/assets\/main-([^"'\s]+\.js)/g, 'assets/release2-main-$1'))
    }
    response.setHeader('Content-Type', ({ '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.png': 'image/png' })[extname(file)] || 'application/octet-stream')
    response.setHeader('Cache-Control', file.endsWith('index.html') ? 'public, max-age=3600' : 'no-cache')
    response.end(body)
  } catch { response.writeHead(404).end() }
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const browser = await chromium.launch()
try {
  const url = `http://127.0.0.1:${server.address().port}/`
  const cachedContext = await browser.newContext()
  const cachedPage = await cachedContext.newPage()
  await cachedPage.goto(url)
  await cachedPage.getByRole('status').filter({ hasText: /^Saved$/ }).waitFor()
  await cachedPage.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  await cachedPage.evaluate(async () => { await (await fetch('./', { cache: 'reload' })).text() })
  const beforeCachedFetch = pageRequests
  await cachedPage.evaluate(async () => { await (await fetch('./', { cache: 'force-cache' })).text() })
  assert.equal(pageRequests, beforeCachedFetch, 'The old HTML must actually be in the HTTP cache')
  release = 2
  // Keep the old worker active: fresh navigation must not depend on an update installing first.
  const newTab = await cachedContext.newPage()
  await newTab.goto(url)
  assert.equal(await newTab.locator('body').getAttribute('data-release'), '2', 'First navigation must bypass stale HTTP HTML')
  await newTab.getByRole('status').filter({ hasText: /^Saved$/ }).waitFor()
  release = 1
  const staleHTML = await cachedPage.evaluate(async () => (await fetch('./', { cache: 'reload' })).text())
  assert.match(staleHTML, /data-release="1"/, 'Seed old HTTP HTML again before testing refresh')
  release = 2
  await cachedPage.reload()
  assert.equal(await cachedPage.locator('body').getAttribute('data-release'), '2', 'First refresh must load the deployed page')
  await cachedContext.close()

  release = 1
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto(url)
  await page.getByRole('status').filter({ hasText: /^Saved$/ }).waitFor()
  await page.waitForFunction(async () => !!(await (await caches.open('epigrams-pages')).match(location.href)))
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  await page.locator('.ql-editor').fill('Keep my writing')
  await page.getByRole('status').filter({ hasText: /^Saved$/ }).waitFor()
  await page.getByRole('button', { name: 'Open document menu' }).click()
  await page.getByRole('button', { name: 'Document security', exact: true }).click()
  const security = page.getByRole('dialog', { name: 'Document security', exact: true })
  await security.getByLabel('Choose a passphrase', { exact: true }).fill('offline release protected writing')
  await security.getByLabel('Confirm passphrase', { exact: true }).fill('offline release protected writing')
  await security.getByRole('checkbox').check()
  await security.getByRole('button', { name: 'Encrypt document', exact: true }).click()
  await page.getByRole('button', { name: 'Lock document', exact: true }).waitFor()
  await page.evaluate(() => { window.editorStillOpen = true })
  release = 2
  workerRelease = 2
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
  await page.getByRole('status').filter({ hasText: /^Locked$/ }).waitFor()
  assert.equal(await page.locator('.ql-editor').innerText(), '', 'Reload must forget the key and clear decrypted content')
  await page.locator('.locked-document').getByRole('button', { name: 'Unlock document', exact: true }).click()
  const unlocking = page.getByRole('dialog', { name: 'Unlock document', exact: true })
  await unlocking.getByLabel('Passphrase', { exact: true }).fill('offline release protected writing')
  await unlocking.getByRole('button', { name: 'Unlock', exact: true }).click()
  await page.getByRole('status').filter({ hasText: /^Saved$/ }).waitFor()
  assert.match(await page.locator('.ql-editor').innerText(), /Keep my writing/)
  await context.setOffline(false)
  await page.reload()
  await page.getByRole('status').filter({ hasText: /^Locked$/ }).waitFor()
  assert.equal(await page.locator('body').getAttribute('data-release'), '2')
  console.log('PASS: first navigation/refresh bypass cached HTML without waiting for worker installation; update without forced reload; offline changed assets; preserved encrypted document and offline unlock.')
} finally {
  await browser.close()
  await new Promise(done => server.close(done))
}
