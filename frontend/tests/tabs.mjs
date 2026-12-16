import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { addSample, compareBasket, isolate } from './helpers.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const context = await browser.newContext()
  context.setDefaultTimeout(10000)
  const [a, b] = await Promise.all([context.newPage(), context.newPage()])
  const pages = [a, b]
  const button = (page, name) => page.getByRole('button', { name, exact: true })
  const lines = page => page.locator('#lista article')
  const price = page => lines(page).first().locator('[name=price]')
  await Promise.all(pages.map(async page => {
    await isolate(page)
    await page.goto(process.env.E2E_URL || 'http://localhost:5173')
    await button(page, 'Probar con un ejemplo').waitFor()
  }))
  await button(b, 'Ingreso manual').click()
  await b.locator('[name=name]').fill('Pan')
  await b.locator('[name=unit]').fill('Bolsa')
  await b.locator('form [name=price]').fill('500')
  const holdWrites = () => a.evaluate(() => new Promise(ready => {
    navigator.locks.request('canasta-clara.lista.v1', () => new Promise(resolve => {
      window.releaseList = resolve
      ready()
    }))
  }))
  await holdWrites()
  await addSample(a)
  await button(b, 'Agregar a mi lista').click()
  await a.evaluate(() => {
    window.releaseList()
    return navigator.locks.request('canasta-clara.lista.v1', () => {})
  })
  for (const page of pages) {
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('canasta-clara.lista.v1')).length === 4)
    await page.reload()
    await lines(page).nth(3).waitFor()
    assert.equal(await lines(page).count(), 4)
  }
  await lines(b).last().locator('summary').click()
  await button(b, 'Quitar Pan').click()
  await button(a, 'Quitar Pan').waitFor({ state: 'detached' })
  await a.getByLabel('Presupuesto').fill('7000')
  await compareBasket(a)
  await button(a, 'Aplicar cambios a mi lista').waitFor()
  await b.getByRole('button', { name: /Sumar una presentación/ }).first().click()
  await button(a, 'Aplicar cambios a mi lista').waitFor({ state: 'detached' })
  await context.setOffline(true)
  await button(b, 'Marcar productos').click()
  await lines(b).first().getByRole('checkbox').check()
  await button(a, 'Marcar productos').click()
  await a.getByText('1 de 3 listos').waitFor()
  await context.setOffline(false)
  for (const page of pages) await button(page, 'Volver a editar').click()

  // Both editors start from the same revision before either can persist.
  await holdWrites()
  for (const page of pages) await lines(page).first().locator('summary').click()
  await price(a).fill('1000')
  await price(b).fill('2000')
  await a.evaluate(() => window.releaseList())
  await b.getByRole('button', { name: /como copia/ }).click()
  await lines(a).nth(3).waitFor()
  await a.reload()
  assert.equal(await price(a).inputValue(), '1000')
  assert.equal(await lines(a).last().locator('[name=price]').inputValue(), '2000')
  // Legacy arrays have no IDs. A failed write must keep the edit visible and warn.
  await b.close()
  await a.evaluate(() => {
    const key = 'canasta-clara.lista.v1'
    const saved = JSON.parse(localStorage.getItem(key))
    localStorage.setItem(key, JSON.stringify(saved.map(({ id, ...line }) => line)))
  })
  await a.reload()
  await lines(a).first().locator('summary').click()
  await price(a).fill('1500')
  await a.waitForFunction(() => {
    const saved = JSON.parse(localStorage.getItem('canasta-clara.lista.v1'))
    return saved[0].price === 1500 && new Set(saved.map(line => line.id)).size === 4
  })
  await a.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException('QuotaExceededError') }
  })
  await price(a).fill('1600')
  await a.getByText(/Los cambios podrían perderse/).waitFor()
  assert.equal(await price(a).inputValue(), '1600')
  await a.reload()
  assert.equal(await price(a).inputValue(), '1500')
  console.log('Sincronización, reconexión y recuperación entre pestañas verificadas.')
} finally {
  await browser.close()
}
