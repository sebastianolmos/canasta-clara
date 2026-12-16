import { addSample, compareBasket, isolate } from './helpers.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } })
  await isolate(page)
  page.setDefaultTimeout(10000)
  const button = name => page.getByRole('button', { name, exact: true })
  const list = page.locator('aside')
  const inList = text => list.getByText(text, { exact: true }).first().waitFor()
  const quota = detail => route => route.fulfill({
    status: 429, json: { detail },
    headers: { 'Retry-After': '7', 'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Retry-After' },
  })
  const waitMessage = /Vuelve a intentar en 7 segundos/
  const storageKey = 'canasta-clara.lista.v1'
  // Read after pending writes from the optimistic list editor.
  const savedList = () => page.evaluate(key =>
    navigator.locks.request(key, () => localStorage.getItem(key)), storageKey)

  // Edit the sample during an outage, then recover through the visible retry button.
  await page.route('**/api/coverage', route => route.abort())
  await page.goto(process.env.E2E_URL || 'http://localhost:5173')
  await page.getByText(/Muestra local/).waitFor()
  const filters = page.locator('.filter-panel:not([open]) summary')
  await filters.click()
  const region = page.getByLabel('Región')
  assert.equal(await region.inputValue(), '13')
  await region.selectOption({ label: 'Todas las regiones' })
  assert.ok(await page.getByLabel('Sector').isDisabled())
  await page.getByText(/Muestra local · RM Centro/).waitFor()
  await page.getByLabel('Buscar alimento').fill('papa asterix')
  await page.locator('.product').getByText('Metropolitana de Santiago · Centro', { exact: true }).click()
  await button('Agregar de Feria libre').click()
  await page.getByRole('button', { name: /Sumar una presentación/ }).click()
  await inList('$2.200')
  const { region_id, sector, week } = JSON.parse(await savedList())[0].source
  assert.deepEqual([region_id, sector, week], [13, 'Centro', '2026-12-07'])
  await region.selectOption('13')
  assert.ok(await page.getByLabel('Sector').isEnabled())
  await button('Reintentar').waitFor({ timeout: 30000 })
  await inList('$2.200')
  await page.unroute('**/api/coverage')
  await page.route('**/api/coverage', quota('Demasiadas solicitudes para consultar el catálogo.'), { times: 1 })
  await button('Reintentar').click()
  await page.getByRole('status').filter({ hasText: waitMessage }).waitFor()
  await inList('$2.200')
  await button('Reintentar').click()
  await page.getByText(/Muestra local/).waitFor({ state: 'hidden' })
  await inList('$2.200')
  await list.locator('article summary').first().click()
  await list.locator('[name=price]').fill('1250')
  await inList('$2.500')
  await page.reload()
  await inList('$2.500')
  await page.getByText(/Muestra local/).waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 360)
  await filters.click()
  await region.selectOption('0')
  await page.getByText('Cobertura ODEPA de esta semana · 1 región con observaciones').waitFor()
  const nationwide = page.waitForResponse(response => response.ok() &&
    new URL(response.url()).searchParams.get('region_id') === '0' &&
    new URL(response.url()).searchParams.get('q') === 'papa asterix')
  await page.getByLabel('Buscar alimento').fill('papa asterix')
  assert.equal((await (await nationwide).json()).total, 1)
  await page.locator('.product').getByText('Metropolitana de Santiago · Centro', { exact: true }).waitFor()
  await region.selectOption('13')

  await page.route('**/api/catalog?*', quota('Demasiadas solicitudes para consultar el catálogo.'), { times: 1 })
  const beforeSearch = await savedList()
  await page.getByLabel('Buscar alimento').fill('limon')
  await page.getByRole('alert').filter({ hasText: waitMessage }).waitFor()
  assert.equal(await savedList(), beforeSearch)
  await button('Reintentar').click()
  await page.getByText(/Muestra local/).waitFor({ state: 'hidden' })
  await page.getByLabel('Buscar alimento').fill('')
  await page.getByText('44 presentaciones').waitFor()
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
  const beforeBarcode = await savedList()
  await page.route('**/api/products/0000000000000', quota('Demasiadas solicitudes para consultar códigos.'), { times: 1 })
  await button('Consultar código').click()
  await page.getByRole('alert').filter({ hasText: waitMessage }).waitFor()
  assert.equal(await savedList(), beforeBarcode)
  await button('Consultar código').click()
  await page.getByText('Proveedor sin conexión').waitFor()
  await page.reload()
  await inList('$3.490')
  await inList('Sin precio')
  console.log('Catálogo, lista local y recuperación verificados.')
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.evaluate(() => localStorage.clear())
    await page.reload()
    await page.getByLabel('Buscar alimento').fill('papa asterix')
    const help = button('Cómo funciona')
    const guide = page.getByRole('dialog', { name: 'Prueba Canasta Clara en un minuto' })
    await help.press('Enter')
    await guide.getByText(/Probar con un ejemplo/).first().waitFor()
    await button('Cerrar').click()
    assert.ok(await help.evaluate(el => el.matches(':focus')))
    const credit = page.getByRole('contentinfo').getByRole('link')
    assert.equal(await credit.innerText(), 'Sebastian Olmos')
    assert.equal(await credit.getAttribute('href'), 'https://solmos.dev')
    await page.locator('.product').filter({ hasText: /Asterix/ }).first().click()
    await button('Agregar de Supermercado').click()
    const beforeSeries = await savedList()
    const evolution = button('Evolución semanal')
    await page.route('**/api/price-series?*', quota('Demasiadas solicitudes para consultar el catálogo.'), { times: 1 })
    await evolution.press('Enter')
    await page.getByRole('alert').filter({ hasText: waitMessage }).waitFor()
    await button('Reintentar evolución').click()
    await page.getByText(/ODEPA · Feria libre · Promedio semanal/).waitFor()
    const singleWeek = page.getByRole('status').filter({ hasText: 'Solo hay una semana disponible' })
    await singleWeek.getByText('$1.100', { exact: true }).waitFor()
    await page.getByText('Año 2026 · 1 observación · 0 semanas comparables').waitFor()
    await page.getByText(/Sin evidencia suficiente para postergar la compra/).waitFor()
    const from = page.getByLabel('Desde la semana del')
    const to = page.getByLabel('Hasta la semana del')
    assert.equal(await from.count(), 0)
    assert.equal(await to.count(), 0)
    assert.equal(await page.locator('.series-chart').count(), 0)
    const seriesChannel = page.getByLabel('Canal de la serie')
    await page.route('**/api/price-series?*', route => route.fulfill({ json: {
      source: 'ODEPA',
      weeks: [{ week_start: '2026-12-07', observation: { week_end: '2026-12-11', mean_clp: 2153 } }],
      seasonality: {
        status: 'no_relevant_difference', min_comparable_weeks: 12, min_years_per_week: 2,
        observations: 154, comparable_weeks: 52, years: [2024, 2025, 2026],
        annual_median_clp: 1967, reference_iso_week: 50, reference_median_clp: 1861, cheapest_weeks: [],
      },
    } }), { times: 1 })
    await seriesChannel.selectOption('Supermercado')
    await singleWeek.getByText('$2.153', { exact: true }).waitFor()
    await page.getByText('Mediana anual $1.967 · Semana consultada (semana 50): mediana $1.861').waitFor()
    await page.getByText(/Sin diferencias estacionales relevantes/).waitFor()

    // Model a historical channel with observations at both ends of an internal gap and a seasonal pattern.
    await page.route('**/api/price-series?*', async route => {
      const params = new URL(route.request().url()).searchParams
      assert.deepEqual([params.get('start'), params.get('end'), params.get('channel')],
        ['2025-12-15', '2026-12-07', 'Feria libre'])
      await route.fulfill({ json: {
        source: 'ODEPA',
        weeks: [
          { week_start: '2026-11-16', observation: null },
          { week_start: '2026-11-23', observation: { week_end: '2026-11-27', mean_clp: 1300 } },
          { week_start: '2026-11-30', observation: null },
          { week_start: '2026-12-07', observation: { week_end: '2026-12-11', mean_clp: 1100 } },
        ],
        seasonality: {
          status: 'seasonal_pattern', min_comparable_weeks: 12, min_years_per_week: 2,
          observations: 149, comparable_weeks: 51, years: [2024, 2025, 2026],
          annual_median_clp: 820, reference_iso_week: 50, reference_median_clp: 900,
          cheapest_weeks: [{
            iso_week: 32, reference_monday: '2026-08-03', median_clp: 533,
            below_annual_percent: 35, observations: 3, years: [2024, 2025, 2026],
          }],
        },
      } })
    }, { times: 1 })
    await seriesChannel.selectOption('Feria libre')
    await page.getByText('Años 2024, 2025, 2026 · 149 observaciones · 51 semanas comparables').waitFor()
    await page.getByText(/Semana 32 .* Mediana \$533/).waitFor()
    await page.getByText('35 % bajo la mediana anual · 3 observaciones (2024, 2025, 2026)').waitFor()
    await page.getByText(/Los ciclos pasados no garantizan precios ni disponibilidad futura/).waitFor()
    await page.getByText('Ver tabla semanal').press('Enter')
    const table = page.getByRole('table')
    assert.deepEqual(await table.getByRole('cell').allTextContents(), ['$1.300', 'Sin observación', '$1.100'])
    assert.deepEqual(await from.getByRole('option').evaluateAll(options => options.map(option => option.value)),
      ['2026-11-23', '2026-12-07'])
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    await to.selectOption('2026-11-23')
    await page.getByText('El período seleccionado contiene una semana.').waitFor()
    assert.equal(await page.locator('.series-chart').count(), 0)
    await to.selectOption('2026-12-07')
    await page.getByText('Ver tabla semanal').press('Enter')
    assert.deepEqual(await table.getByRole('cell').allTextContents(), ['$1.300', 'Sin observación', '$1.100'])
    assert.equal(await savedList(), beforeSeries)
    await evolution.press('Enter')
    const budget = list.getByLabel('Presupuesto')
    const calculate = button('Optimizar mi lista')
    await budget.fill('1100')
    const beforeComparison = await savedList()
    await page.route('**/api/optimizations/profiles', quota('Demasiadas solicitudes para comparar canastas.'), { times: 1 })
    await calculate.click()
    await list.getByRole('alert').filter({ hasText: waitMessage }).waitFor()
    assert.equal(await savedList(), beforeComparison)
    assert.equal(await budget.inputValue(), '1100')
    await page.route('**/api/optimizations/profiles', route => route.fulfill({
      status: 503, json: { detail: 'Catálogo temporalmente fuera de servicio' },
      headers: { 'Access-Control-Allow-Origin': '*' },
    }), { times: 1 })
    await calculate.click()
    await inList('Catálogo temporalmente fuera de servicio')
    await compareBasket(page)
    await inList('Propuesta · $1.100')
    await button('Aplicar cambios a mi lista').click()
    await button('Marcar productos').click()
    await list.getByRole('checkbox').press('Space')
    await inList('Todos los productos marcados')
    await page.reload()
    await button('Marcar productos').click()
    await inList('Todos los productos marcados')
    await button('Volver a editar').click()
    await list.locator('article summary').first().click()
    await list.getByRole('button', { name: /Quitar Papa/ }).click()
    await addSample(page)
    await inList('$6.779')
    await page.getByLabel('Buscar alimento').fill('papa asterix')
    await help.press('Space')
    await guide.waitFor()
    assert.ok(await guide.evaluate(el => el.scrollWidth <= el.clientWidth))
    await page.keyboard.press('Escape')
    assert.ok(await help.evaluate(el => el.matches(':focus')))
    assert.equal(await page.getByLabel('Buscar alimento').inputValue(), 'papa asterix')
    await inList('$6.779')
    await budget.fill('4300')
    await compareBasket(page)
    await inList('Propuesta · $4.250')
    const appleOptions = list.getByText('Ver alternativas de manzana', { exact: true })
    const bananaOption = list.getByRole('button', { name: /Probar Plátano.*Feria libre/ })
    await appleOptions.press('Enter')
    assert.equal(await bananaOption.count(), 0)
    await button('Mantener mi lista').click()
    await list.locator('article summary').last().click()
    await list.getByLabel(/Permitir cambio/).check()
    const priority = list.getByLabel('Prioridad')
    for (const [label, weights, total] of [
      ['Menor precio', [100, 0, 0], '$4.050'],
      ['Preferir feria libre', [0, 0, 100], '$4.050'],
      ['Equilibrado', [50, 30, 20], '$4.250'],
    ]) {
      await priority.selectOption({ label })
      if (label === 'Equilibrado') {
        await list.getByText(/50 % economía · 30 % ambiente · 20 % afinidad por feria/).waitFor()
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      }
      const request = page.waitForRequest(r =>
        r.method() === 'POST' && r.url().endsWith('/api/optimizations/profiles'))
      await compareBasket(page)
      const { economy, environment, fair } = (await request).postDataJSON()
      assert.deepEqual([economy, environment, fair], weights)
      await inList(`Propuesta · ${total}`)
      assert.equal(await list.getByText(/Cambio autorizado a Plátano/).count(), label === 'Equilibrado' ? 0 : 1)
      await button('Mantener mi lista').click()
    }
    await priority.selectOption({ label: 'Menor huella' })
    await budget.fill('4000')
    await compareBasket(page)
    await inList('Mínimo $4.050 · Faltan $50')
    await appleOptions.click()
    await bananaOption.waitFor()
    assert.equal(await button('Aplicar cambios a mi lista').count(), 0)
    await button('Mantener mi lista').click()
    await budget.fill('4100')
    await compareBasket(page)
    await inList('Propuesta · $4.050')
    await list.getByText(/Cambio autorizado a Plátano/).waitFor()
    await button('Mantener mi lista').click()
    await inList('$6.779')
    await budget.fill('4300')
    await compareBasket(page)
    await inList('Propuesta · $4.250')
    await list.locator('.comparison').getByText(/2,98 kg/).first().waitFor()
    const beforeChoices = await savedList()
    await appleOptions.click()
    await bananaOption.click()
    await inList('Propuesta · $4.050')
    await inList('Propuesta con tu elección fijada.')
    await button('Quitar elección').click()
    await inList('Propuesta · $4.250')
    assert.equal(await savedList(), beforeChoices)
    await button('Mantener mi lista').click()
    assert.equal(await savedList(), beforeChoices)

    await compareBasket(page)
    await list.getByText('Ver alternativas de papa', { exact: true }).click()
    await list.getByRole('button', { name: /Probar Papa.*Feria libre/ }).click()
    await list.getByText(/tu lista queda en \$5\.726\. Faltan \$1\.426/).waitFor()
    assert.equal(await savedList(), beforeChoices)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    await button('Aceptar solo este cambio').click()
    await page.getByRole('region', { name: 'Simulaciones y propuestas pendientes' })
      .getByText('Línea base $6.779 · Opción aceptada $5.726').waitFor()
    const [beforePotato, ...beforeRest] = JSON.parse(beforeChoices)
    const [potato, ...rest] = JSON.parse(await savedList())
    assert.equal(potato.name, beforePotato.name)
    assert.equal(potato.source.channel, 'Feria libre')
    assert.equal(potato.reference, 1100)
    assert.deepEqual(rest, beforeRest)
    await page.reload()
    await inList('$5.726')
    await budget.fill('4300')
    await priority.selectOption({ label: 'Menor huella' })
    await compareBasket(page)
    await inList('Propuesta · $4.250')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    await button('Mantener mi lista').click()
    await list.locator('article summary').last().click()
    await list.getByLabel(/Fijar producto/).last().check()
    assert.equal(await button('Aplicar cambios a mi lista').count(), 0)
    await list.locator('article summary').first().click()
    await list.locator('[name=price]').first().fill('1234')
    const request = page.waitForRequest(r => r.method() === 'POST')
    await compareBasket(page)
    const body = (await request).postDataJSON()
    assert.deepEqual([body.economy, body.environment, body.fair], [0, 100, 0])
    assert.equal(body.budget_clp, 3066)
    assert.equal(body.lines.length, 2)
    assert.equal(body.lines[1].locked, true)
    assert.equal(body.lines[1].allow_fruit_swap, false)
    assert.ok(!JSON.stringify(body).includes('1234'))
    await list.locator('p').filter({ hasText: /Mínimo .*Faltan/ }).waitFor()
    console.log('Compra, ranking y aceptación individual verificados a', width)
  }

  // A list stored before the context check could already contain mixed references.
  await page.evaluate(key => {
    const lines = JSON.parse(localStorage.getItem(key))
    lines[1].source.week = '2026-11-30'
    localStorage.setItem(key, JSON.stringify(lines))
  }, storageKey)
  const mixedList = await savedList()
  await page.reload()
  let comparisonRequests = 0
  page.on('request', request => {
    if (request.url().endsWith('/api/optimizations/profiles')) comparisonRequests++
  })
  await list.getByLabel('Presupuesto').fill('4300')
  await button('Optimizar mi lista').click()
  await list.getByText('Usa referencias de la misma región, sector y semana o asigna precios personales.').waitFor()
  assert.equal(comparisonRequests, 0)
  assert.equal(await savedList(), mixedList)
} finally {
  await browser.close()
}
