import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'

const dist = new URL('../dist/', import.meta.url)
const worker = await readFile(new URL('sw.js', dist), 'utf8')
const html = await readFile(new URL('index.html', dist), 'utf8')
const files = new Set([
  ...await readdir(dist),
  ...(await readdir(new URL('assets/', dist))).map(file => `assets/${file}`),
])
const types = {
  js: 'text/javascript', html: 'text/html', css: 'text/css',
  webmanifest: 'application/manifest+json', png: 'image/png',
}
let updated = false
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname.slice(1) || 'index.html'
  if (!files.has(path)) return response.writeHead(404).end()
  try {
    let body = await readFile(new URL(path, dist))
    if (path === 'sw.js' && updated) body = worker.replace(/"version":"[^"]+"/, '"version":"test-update"')
    if (path === 'index.html' && updated) body = html.replace('</title>', ' · Actualizada</title>')
    response.writeHead(200, { 'Content-Type': types[path.split('.').at(-1)] ?? 'application/octet-stream' }).end(body)
  } catch {
    response.writeHead(404).end()
  }
})
await new Promise(resolve => server.listen(0, 'localhost', resolve))
const url = `http://localhost:${server.address().port}/`

try {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const context = await browser.newContext({ viewport: { width: 360, height: 800 } })
    let posts = 0
    let catalogReads = 0
    await context.route('**/api/**', route => {
      const { pathname } = new URL(route.request().url())
      if (route.request().method() === 'POST') posts++
      if (pathname === '/api/catalog') catalogReads++
      const data = {
        '/api/coverage': [{ region_id: 13, sector: 'Centro', channel: 'Feria libre', weeks: ['2026-12-07'] }],
        '/api/catalog': { total: 0, items: [] },
        '/api/products/7800159081409': { code: '7800159081409', name: 'Salsa de tomate' },
        '/api/products/7800159081409/price-summary': { status: 'no_reports', window_days: 30, formats: [] },
      }
      return route.fulfill({ json: data[pathname] ?? {}, headers: { 'Access-Control-Allow-Origin': '*' } })
    })
    let page = await context.newPage()
    const button = name => page.getByRole('button', { name, exact: true })
    const list = () => page.locator('#lista')
    const status = text => page.getByRole('status').filter({ hasText: text })

    await page.goto(url)
    await page.waitForFunction(() => navigator.serviceWorker.controller)
    await status('Servidor disponible.').waitFor()
    await page.getByText(/Sin resultados para estos filtros/).waitFor()
    await button('Usar canasta de ejemplo').click()
    await button('Código de barras').click()
    await page.getByLabel('Código de barras').fill('7800159081409')
    await button('Consultar código').click()
    await button('Compartir un precio observado').click()
    await page.getByRole('checkbox', { name: /Autorizo compartir/ }).check()
    const readsBeforeOffline = catalogReads

    await context.setOffline(true)
    await status(/^Sin conexión/).waitFor()
    await button('Consultar código').waitFor({ state: 'hidden' })
    await button('Catálogo').click()
    await status(/Muestra local/).waitFor()
    assert.ok(await button('Comparar canastas').isDisabled())
    await page.getByText(/El subtotal usa referencias guardadas/).waitFor()
    await page.reload()
    await status(/^Sin conexión/).waitFor()
    await button('Modo supermercado').click()
    await list().getByRole('checkbox').first().check()
    await page.reload()
    await button('Modo supermercado').click()
    assert.ok(await list().getByRole('checkbox').first().isChecked())
    assert.equal(catalogReads, readsBeforeOffline)
    assert.equal(posts, 0)

    await context.setOffline(false)
    await status('Servidor disponible.').waitFor()
    await page.getByText(/Sin resultados para estos filtros/).waitFor()
    assert.ok(catalogReads > readsBeforeOffline)
    assert.ok(await list().getByRole('checkbox').first().isChecked())
    assert.equal(posts, 0)

    const cachePaths = await page.evaluate(async () => {
      await caches.open('unrelated')
      const cache = await caches.open((await caches.keys()).find(name => name.startsWith('canasta-clara-site-')))
      return (await cache.keys()).map(request => new URL(request.url).pathname)
    })
    assert.ok(cachePaths.includes('/index.html'))
    assert.ok(cachePaths.includes('/manifest.webmanifest'))
    assert.ok(cachePaths.every(path => /^\/(index\.html|assets\/|manifest\.webmanifest|icon-)/.test(path)))

    updated = true
    await page.evaluate(async () => (await navigator.serviceWorker.ready).update())
    await status('Actualización lista.').waitFor()
    assert.doesNotMatch(await page.title(), /Actualizada/)
    assert.equal((await page.evaluate(() => caches.keys())).length, 3)
    await page.close()
    page = await context.newPage()
    await page.goto(url)
    await page.waitForFunction(async () => {
      const keys = await caches.keys()
      return keys.length === 2 && keys.includes('canasta-clara-site-test-update') && keys.includes('unrelated')
    })
    assert.match(await page.title(), /Actualizada/)
    await button('Modo supermercado').click()
    assert.ok(await list().getByRole('checkbox').first().isChecked())
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
    console.log('PWA: actualización, caché, checklist sin conexión y recuperación del catálogo verificados.')
  } finally {
    await browser.close()
  }
} finally {
  server.close()
}
