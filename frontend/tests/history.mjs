import { compareBasket, isolate } from './helpers.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const context = await browser.newContext({ viewport: { width: 360, height: 800 }, timezoneId: 'America/Santiago' })
  const page = await context.newPage()
  await isolate(page)
  page.setDefaultTimeout(10000)
  const button = name => page.getByRole('button', { name, exact: true })
  const list = page.locator('#lista')
  const history = page.getByRole('region', { name: 'Historial de ahorro e impacto' })
  const purchases = history.getByRole('region', { name: 'Compras confirmadas' })
  const simulations = history.getByRole('region', { name: 'Simulaciones y propuestas pendientes' })
  const stats = () => purchases.locator('dd').allTextContents()
  const budget = list.getByLabel('Presupuesto')
  const priority = list.getByLabel('Prioridad')
  const replaceFruit = list.getByRole('checkbox', { name: /Permitir cambio/ })
  const compare = async (amount, expected) => {
    await budget.fill(amount)
    await compareBasket(page)
    const proposal = list.getByText(`Propuesta · ${expected}`, { exact: true })
    const error = list.getByRole('alert')
    await proposal.or(error).waitFor()
    assert.equal(await error.count(), 0, (await error.allTextContents()).join(' '))
  }
  await page.clock.setFixedTime(new Date('2026-12-14T15:00:00Z'))
  await page.goto(process.env.E2E_URL || 'http://localhost:5173')
  await page.getByRole('link', { name: 'Historial', exact: true }).click()
  await purchases.getByText('Sin compras confirmadas en este período.').waitFor()
  await simulations.getByText('Sin simulaciones guardadas en este período.').waitFor()

  await button('Usar canasta de ejemplo').click()
  await replaceFruit.check()
  await priority.selectOption('Menor huella')
  await compare('4300', '$4.250')
  await button('Guardar simulación').click()
  await button('Guardar simulación').click()
  await simulations.getByText('Ahorro estimado $2.529 · 0 kg CO₂e · 3 de 3 líneas comparables').waitFor()
  assert.equal(await simulations.locator('article').count(), 1)
  assert.equal(await button('Confirmar compra').count(), 0)
  await button('Conservar original').click()

  // $6.779 − $4.050 = $2.729 saved; the fruit substitution adds 0,43 kg CO₂e.
  await compare('4100', '$4.050')
  await button('Guardar simulación').click()
  await button('Aceptar propuesta').click()
  assert.equal(await simulations.locator('article').count(), 2)
  await button('Modo supermercado').click()
  for (const checkbox of await list.getByRole('checkbox').all()) await checkbox.check()
  await list.getByText('Compra completa', { exact: true }).waitFor()
  await purchases.getByText('Sin compras confirmadas en este período.').waitFor()
  await page.reload()
  await list.getByText('$4.050', { exact: true }).waitFor()
  await page.clock.setFixedTime(new Date('2026-12-15T15:00:00Z'))
  await button('Confirmar compra').evaluate(element => { element.click(); element.click() })
  assert.deepEqual(await stats(), ['1', '$2.729', '+0,43 kg CO₂e', '3 de 3 líneas'])
  await page.reload()
  assert.deepEqual(await stats(), ['1', '$2.729', '+0,43 kg CO₂e', '3 de 3 líneas'])
  assert.equal(await button('Confirmar compra').count(), 0)

  // $4.550 − $4.750 = −$200; the reverse substitution cuts 0,43 kg CO₂e.
  // A personal item adds $500 to both baskets and has no comparable impact.
  await button('Ingreso manual').click()
  await page.locator('[name=name]').fill('Pan local')
  await page.locator('[name=unit]').fill('Bolsa')
  await page.locator('form [name=price]').fill('500')
  await button('Agregar a mi lista').click()
  await replaceFruit.check()
  await priority.selectOption('Menor huella')
  await compare('4750', '$4.750')
  await button('Aceptar propuesta').click()
  await page.clock.setFixedTime(new Date('2026-12-16T15:00:00Z'))
  await button('Confirmar compra').click()
  assert.deepEqual(await stats(), ['2', '$2.529', '0 kg CO₂e', '6 de 7 líneas'])
  const latest = purchases.locator('article').first()
  await latest.getByText('Costo adicional $200 · -0,43 kg CO₂e · 3 de 4 líneas comparables').waitFor()
  await latest.getByText('Ver referencias', { exact: true }).click()
  await latest.getByText('Precio personal · $500 · Sin estimación de huella').first().waitFor()
  await latest.getByText('ODEPA · Feria libre · Metropolitana de Santiago · Centro · 2026-12-07').first().waitFor()
  await simulations.locator('summary').first().click()
  for (const width of [1280, 1366, 360]) {
    await page.setViewportSize({ width, height: 800 })
    for (const mode of ['Modo supermercado', 'Editar lista']) {
      await button(mode).click()
      for (const article of [latest, simulations.locator('article').first()]) {
        const columns = article.locator('.history-baskets > div')
        const [a, b] = await columns.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect()))
        assert.equal(a.y === b.y, width > 360)
        for (const target of await article.locator('h4, li:last-child, button').all()) {
          assert.ok(await target.evaluate(el => {
            el.scrollIntoView({ block: 'center' })
            const rect = el.getBoundingClientRect()
            return [0.25, 0.75].every(x => el.contains(document.elementFromPoint(
              rect.left + rect.width * x, rect.top + rect.height / 2)))
          }), `Historial oculto a ${width}px en ${mode}`)
        }
      }
      await page.locator('.credit').scrollIntoViewIfNeeded()
      assert.ok(await page.evaluate(() => document.querySelector('aside').getBoundingClientRect().bottom <=
        document.querySelector('#historial').getBoundingClientRect().top))
    }
  }
  await list.getByRole('button', { name: 'Quitar Pan local' }).click()
  await page.reload()
  assert.deepEqual(await stats(), ['2', '$2.529', '0 kg CO₂e', '6 de 7 líneas'])
  assert.equal(await simulations.locator('article').count(), 1)
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await purchases.locator('article').first().getByText('Ver referencias', { exact: true }).click()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    await purchases.locator('article').first().getByText('Ver referencias', { exact: true }).click()
    console.log('Panel y referencias verificados a', width)
  }

  await history.getByLabel('Desde').fill('2026-12-16')
  await history.getByLabel('Hasta').fill('2026-12-16')
  assert.deepEqual(await stats(), ['1', '$200 de costo adicional', '-0,43 kg CO₂e', '3 de 4 líneas'])
  await simulations.getByText('Sin simulaciones guardadas en este período.').waitFor()
  await history.getByLabel('Hasta').fill('2026-12-15')
  await history.getByRole('alert').getByText(/La fecha de inicio/).waitFor()
  await history.getByLabel('Desde').fill('')
  await history.getByLabel('Hasta').fill('')
  for (const remove of await history.getByRole('button', { name: 'Borrar registro' }).all().then(items => items.reverse())) {
    page.once('dialog', dialog => dialog.accept())
    await remove.click()
  }
  await page.reload()
  await purchases.getByText('Sin compras confirmadas en este período.').waitFor()
  await simulations.getByText('Sin simulaciones guardadas en este período.').waitFor()

  for (const remove of await list.getByRole('button', { name: /Quitar/ }).all().then(items => items.reverse())) await remove.click()
  await page.getByLabel('Buscar alimento').fill('ajo chino')
  await page.getByRole('button', { name: /Ajo Chino/ }).click()
  await button('Agregar de Supermercado').click()
  await priority.selectOption('Menor precio')
  await compare('300', '$300')
  await button('Aceptar propuesta').click()
  await list.getByText(/Confirma la compra/).waitFor()
  const other = await page.context().newPage()
  await isolate(other)
  await other.clock.setFixedTime(new Date('2026-12-16T15:00:00Z'))
  await other.goto(page.url())
  await other.getByRole('button', { name: 'Confirmar compra' }).click()
  await list.getByText(/Compra registrada/).waitFor()
  assert.equal(await list.getByText(/Confirma la compra/).count(), 0)
  assert.deepEqual(await stats(), ['1', '$151', 'Sin cobertura comparable', '0 de 1 líneas'])
  other.once('dialog', dialog => dialog.accept())
  await other.getByRole('button', { name: 'Borrar registro' }).click()
  await list.getByText(/Compra registrada/).waitFor({ state: 'detached' })
  await compare('300', '$300')
  await button('Aceptar propuesta').click()
  await list.getByText(/Confirma la compra/).waitFor()
  other.once('dialog', dialog => dialog.accept())
  await other.getByRole('button', { name: 'Borrar registro' }).click()
  await list.getByText(/Confirma la compra/).waitFor({ state: 'detached' })
  console.log('Historial, totales, fechas y persistencia verificados.')
} finally {
  await browser.close()
}
