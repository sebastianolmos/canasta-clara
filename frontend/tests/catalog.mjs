import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } })
  page.setDefaultTimeout(10000)
  const button = name => page.getByRole('button', { name, exact: true })
  const list = page.locator('aside')
  const inList = text => list.getByText(text, { exact: true }).first().waitFor()

  // Keep the API asleep until the visitor has already edited the sample.
  const gate = Promise.withResolvers()
  await page.route('**/api/coverage', async route => {
    await gate.promise
    await route.continue()
  }, { times: 1 })
  await page.goto('http://localhost:5173')
  await page.getByText(/Muestra local/).waitFor()
  await page.getByLabel('Buscar alimento').fill('papa')
  await page.locator('.product').click()
  await button('Agregar de Feria libre').click()
  await button('Sumar una presentación').click()
  await inList('$2.200')
  gate.resolve()
  await page.getByText(/Muestra local/).waitFor({ state: 'hidden' })
  await inList('$2.200')
  await list.locator('input').fill('1250')
  await inList('$2.500')
  await page.reload()
  await inList('$2.500')
  await page.getByText(/Muestra local/).waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)

  await button('Siguiente').click()
  await page.getByText('2 de 5').waitFor()
  await page.getByLabel('Región').selectOption('1')
  await page.getByText(/Sin precios ODEPA/).waitFor()
  await button('Ingreso manual').click()
  await page.locator('[name=name]').fill('Pan local')
  await page.locator('[name=unit]').fill('1 kg')
  await button('Agregar a mi lista').click()
  await inList('Sin precio')

  // Never contact the external service in CI.
  await page.route('**/api/products/*', route => {
    const code = route.request().url().split('/').pop()
    if (code === '7800159081409') {
      return route.fulfill({ json: { code, name: 'Salsa', quantity: '200 g' } })
    }
    return route.fulfill({ status: 502, json: { detail: 'Proveedor sin conexión' } })
  })
  await button('Código de barras').click()
  const input = page.getByLabel('Código de barras')
  await input.fill('7800159081409')
  await button('Consultar código').click()
  await page.locator('form [name=price]').fill('990')
  await button('Agregar a mi lista').click()
  await input.fill('0000000000000')
  await button('Consultar código').click()
  await page.getByText('Proveedor sin conexión').waitFor()
  await page.reload()
  await inList('$3.490')
  await inList('Sin precio')
  console.log('Catálogo, lista local y recuperación verificados.')
} finally {
  await browser.close()
}
