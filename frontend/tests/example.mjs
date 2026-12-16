import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { compareBasket, isolate } from './helpers.mjs'

const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const width of [320, 360, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } })
    await isolate(page)
    page.setDefaultTimeout(10000)
    const button = name => page.getByRole('button', { name, exact: true })
    const saved = () => page.evaluate(() => JSON.stringify(localStorage))
    let requests = 0
    page.on('request', req => {
      if (req.method() === 'POST' && req.url().endsWith('/optimizations/profiles')) requests++
    })
    await page.goto(process.env.E2E_URL || 'http://localhost:5173')
    await page.getByText('44 presentaciones').waitFor()
    await page.getByText(/Muestra local/).waitFor({ state: 'hidden' })
    await page.evaluate(() => document.fonts.ready)
    const first = await page.locator('.product').first().boundingBox()
    assert.ok(first.y + first.height <= 800)
    const search = page.getByLabel('Buscar alimento')
    await search.fill('Asterix')
    await page.getByText(/Muestra local/).waitFor({ state: 'hidden' })
    if (width !== 320) {
      await page.locator('.product').first().click()
      await button('Agregar de Feria libre').click()
      await page.getByLabel('Presupuesto').fill('9000')
      await button('Marcar productos').click()
      await page.locator('#lista').getByRole('checkbox').check()
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('canasta-clara.lista.v1'))[0].checked)
    }
    const before = await saved()
    if (width === 360) {
      await button('Cómo funciona').click()
      const guide = page.getByRole('dialog')
      await guide.locator('summary').first().press('Enter')
      assert.ok(await guide.locator('details').first().evaluate(el => el.open))
      await guide.getByRole('button', { name: 'Probar con un ejemplo' }).click()
    } else await button('Probar con un ejemplo').click()
    const demo = page.locator('#ejemplo')
    await demo.getByText('$6.779', { exact: true }).waitFor()
    const swap = demo.getByLabel(/Permitir cambio/)
    assert.ok(!await swap.isChecked())
    await swap.check()
    await compareBasket(page)
    const comparison = demo.locator('.comparison')
    await comparison.getByText('Propuesta · $4.050').waitFor()
    assert.ok(await comparison.locator('h2').evaluate(el => el === document.activeElement))
    await comparison.getByRole('button', { name: /Equilibrado/ }).click()
    await comparison.getByText('Propuesta · $4.250').waitFor()
    assert.equal(requests, 1)
    assert.ok(await comparison.evaluate(el => el.scrollWidth <= el.clientWidth))
    await button('Aplicar cambios a mi lista').click()
    await button('Salir del ejemplo').click()
    await demo.waitFor({ state: 'detached' })
    assert.equal(await saved(), before)
    assert.equal(await search.inputValue(), 'Asterix')
    if (width !== 320) {
      assert.ok(await page.locator('#lista').getByRole('checkbox').isChecked())
      await button('Volver a editar').click()
      assert.equal(await page.getByLabel('Presupuesto').inputValue(), '9000')
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    if (width === 320) {
      await page.evaluate(() => {
        localStorage.setItem('canasta-clara.lista.v1', JSON.stringify(Array.from({ length: 10 }, (_, i) => ({
          name: 'Pan artesanal ' + i, unit: 'Bolsa familiar', origin: 'Ingreso manual',
          count: 999, price: i ? 999999999 : undefined,
        }))))
      })
      await page.reload()
      const list = page.locator('#lista')
      await list.getByText('Sin incluir 1 producto sin precio.').waitFor()
      assert.equal(await list.locator('article').count(), 10)
      await list.locator('summary').last().click()
      await list.locator('[name=price]').last().focus()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      await button('Marcar productos').click()
      await list.getByRole('checkbox').last().check()
      await list.getByText('1 de 10 listos').waitFor()
    }
    await page.close()
    console.log('Ejemplo aislado y perfiles verificados a', width)
  }
} finally {
  await browser.close()
}
