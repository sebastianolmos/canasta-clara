import { addSample, compareBasket, isolate } from './helpers.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const baseUrl = process.env.E2E_URL || 'http://localhost:5173'
  const uniqueSuffix = String(Date.now()).slice(-10)
  const realBarcode = `299${uniqueSuffix}` // 13 digits, fresh per run against local PostgreSQL
  const outageBarcode = '7802200365759'

  // 1. Real backend flow: private personal entry never posts, consent is enforced,
  //    valid report stores 1 origin -> insufficient_sample (1 of 5), duplicate retry returns 409,
  //    and a second independent browser context on the same connection still counts as 1 origin.
  const contextA = await browser.newContext({
    viewport: { width: 360, height: 800 },
    timezoneId: 'America/Santiago',
  })
  const page = await contextA.newPage()
  await isolate(page)
  page.setDefaultTimeout(10000)

  let reportPosts = 0
  page.on('request', req => {
    if (req.method() === 'POST' && req.url().endsWith('/api/price-reports')) reportPosts++
  })

  await page.route(`**/api/products/${realBarcode}`, route => route.fulfill({
    json: {
      code: realBarcode,
      name: 'Salsa de Tomate',
      brands: 'Marca Local',
      quantity: '200 g',
      nutrition: 'A',
      environment: 'B',
    },
  }))

  await page.goto(baseUrl)
  const button = name => page.getByRole('button', { name, exact: true })
  const list = page.locator('#lista')
  const inList = text => list.getByText(text, { exact: true }).first().waitFor()

  await button('Código de barras').click()
  await page.getByLabel('Código de barras').fill(realBarcode)
  await button('Consultar código').click()
  await page.getByText(/Sin precios colaborativos vigentes en Metropolitana de Santiago/).waitFor()
  const summary = `**/api/products/${realBarcode}/price-summary*`
  await page.route(summary, route => route.fulfill({
    status: 503, json: { detail: { code: 'community_disabled', message: 'Disabled' } },
  }), { times: 1 })
  await button('Consultar código').click()
  await page.getByText(/aportes están deshabilitados/).waitFor()
  await page.getByRole('heading', { name: 'Salsa de Tomate' }).waitFor()
  await page.locator('form [name=price]').waitFor()
  assert.equal(await button('Compartir un precio observado').count(), 0)
  await page.route(summary, route => route.fulfill({
    status: 503, json: { detail: 'Intenta más tarde' },
  }), { times: 1 })
  await button('Consultar código').click()
  await page.getByText(/Referencia temporalmente no disponible/).waitFor()
  await button('Reintentar referencia').click()
  await page.getByText(/Sin precios colaborativos vigentes en Metropolitana de Santiago/).waitFor()

  // Private personal add and personal price edit in list must NEVER send a price report.
  await page.locator('form [name=price]').fill('1590')
  await button('Agregar a mi lista').click()
  await inList('$1.590')
  await list.locator('article summary').first().click()
  await list.locator('[name=price]').fill('1490')
  await inList('$1.490')
  assert.equal(reportPosts, 0)

  // Voluntary report requires explicit consent.
  await button('Compartir un precio observado').click()
  await page.locator('[name=report_price_clp]').fill('1890')
  await page.locator('[name=report_commune]').fill('Providencia')
  await page.locator('[name=report_store]').fill('Supermercado Centro')
  await button('Enviar precio observado').click()
  await page.getByRole('alert').filter({ hasText: /consentimiento explícito/ }).waitFor()
  assert.equal(reportPosts, 0)

  await page.locator('[name=report_consent]').check()
  await button('Enviar precio observado').click()
  await page.getByRole('status').filter({ hasText: /Precio observado registrado en Metropolitana de Santiago/ }).waitFor()
  assert.equal(reportPosts, 1)
  await page.getByText(/Muestra colaborativa insuficiente en Metropolitana de Santiago: 1 de 5 orígenes distintos/).waitFor()
  assert.equal(await button('Usar referencia colaborativa').count(), 0)
  // Private list item remained untouched at $1.490.
  await inList('$1.490')

  // Duplicate retry on the same day returns 409 from PostgreSQL dedup index.
  await button('Compartir un precio observado').click()
  await page.locator('[name=report_presentation]').fill('0,2 kg')
  await page.locator('[name=report_price_clp]').fill('1950')
  await page.locator('[name=report_commune]').fill('providencia')
  await page.locator('[name=report_store]').fill('supermercado centro')
  await page.locator('[name=report_consent]').check()
  await button('Enviar precio observado').click()
  await page.getByRole('alert').filter({ hasText: /Ya se registró un aporte desde esta conexión/ }).waitFor()

  // A separate browser context on the same network origin does not create a 2nd contributor.
  const contextB = await browser.newContext({
    viewport: { width: 360, height: 800 },
    timezoneId: 'America/Santiago',
  })
  const pageB = await contextB.newPage()
  await isolate(pageB)
  await pageB.route(`**/api/products/${realBarcode}`, route => route.fulfill({
    json: { code: realBarcode, name: 'Salsa de Tomate', quantity: '200 g' },
  }))
  await pageB.goto(baseUrl)
  await pageB.getByRole('button', { name: 'Código de barras', exact: true }).click()
  await pageB.getByLabel('Código de barras').fill(realBarcode)
  await pageB.getByRole('button', { name: 'Consultar código', exact: true }).click()
  await pageB.getByRole('button', { name: 'Compartir un precio observado', exact: true }).click()
  const yesterday = new Date(Date.now() - 86400000)
  const yIso = [yesterday.getFullYear(), yesterday.getMonth() + 1, yesterday.getDate()]
    .map(n => String(n).padStart(2, '0'))
    .join('-')
  await pageB.locator('[name=report_price_clp]').fill('1990')
  await pageB.locator('[name=report_commune]').fill('Santiago')
  await pageB.locator('[name=report_observed_on]').fill(yIso)
  await pageB.locator('[name=report_consent]').check()
  await pageB.getByRole('button', { name: 'Enviar precio observado', exact: true }).click()
  await pageB.getByText(/1 de 5 orígenes distintos/).waitFor()
  await contextB.close()

  // 2. Full collaborative coverage ($2.000 median from 7 origins), Open Food Facts outage (502),
  //    fixed reference distinction, single budget deduction alongside ODEPA, and personal replacement
  //    verified at both 360 px and 1280 px without horizontal overflow.
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    await page.evaluate(() => localStorage.clear())
    await page.unrouteAll({ behavior: 'ignoreErrors' })

    let cycleReportPosts = 0
    const countPosts = req => {
      if (req.method() === 'POST' && req.url().endsWith('/api/price-reports')) cycleReportPosts++
    }
    page.on('request', countPosts)

    await page.route(`**/api/products/${outageBarcode}`, route => route.fulfill({
      status: 502,
      json: { detail: 'Open Food Facts no está disponible.' },
    }))
    await page.route(`**/api/products/${outageBarcode}/price-summary*`, route => route.fulfill({
      json: {
        source: 'Aportes comunitarios no verificados',
        identity_note: 'Agrupado por orígenes de red seudónimos (sin cuentas personales); se considera un único aporte vigente por origen en cada grupo.',
        barcode: outageBarcode,
        region_id: 13,
        status: 'available',
        window_days: 30,
        min_reporters: 5,
        period_start: '2026-11-16',
        period_end: '2026-12-16',
        total_reporters_in_region: 7,
        formats: [{
          region_id: 13,
          presentation: '1 L',
          format_key: 'ml:1000',
          reporters: 7,
          median_clp: 2000,
          low_central_clp: 1990,
          high_central_clp: 2190,
          first_observed_on: '2026-12-01',
          last_observed_on: '2026-12-15',
          updated_at: '2026-12-15T18:00:00Z',
          communes: [],
          stores: [{
            name: 'Supermercado Uno',
            reporters: 5,
            median_clp: 1990,
            low_central_clp: 1990,
            high_central_clp: 2090,
            last_observed_on: '2026-12-15',
            updated_at: '2026-12-15T18:00:00Z',
          }],
        }],
      },
    }))

    await page.reload()
    // Start with the 3-item ODEPA sample basket ($6.779 in Supermercado, $4.250 optimal in Feria libre).
    await addSample(page)
    await inList('$6.779')

    await button('Código de barras').click()
    await page.getByLabel('Código de barras').fill(outageBarcode)
    await button('Consultar código').click()

    // Provider is down (502), yet collaborative median and manual fallback remain usable.
    await page.getByRole('alert').filter({ hasText: 'Open Food Facts no está disponible.' }).waitFor()
    await page.getByText('1 L · Mediana $2.000').waitFor()
    await page.getByText(/Rango central \$1\.990 – \$2\.190 · Muestra: 7 orígenes distintos/).waitFor()
    await page.getByText(/Supermercado Uno · Mediana \$1\.990/).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)

    await page.locator('form [name=name]').fill('Leche entera')
    await button('Usar referencia colaborativa').click()
    // $6.779 + $2.000 = $8.779
    await list.locator('article summary').last().click()
    await inList('$8.779')
    await list.getByText('Referencia colaborativa por presentación · $2.000', { exact: true }).waitFor()
    await list.getByText(/Referencia colaborativa · 7802200365759 · Metropolitana de Santiago · 7 orígenes/).first().waitFor()
    assert.equal(cycleReportPosts, 0)

    // Budget $6.250 discounts the $2.000 collaborative reference ONCE -> sends budget_clp = 4250 to ODEPA optimizer.
    const budget = list.getByLabel('Presupuesto')
    await budget.fill('6250')
    const optBody = await compareBasket(page)
    assert.equal(optBody.budget_clp, 4250)
    assert.equal(optBody.lines.length, 3)
    await inList('Propuesta · $6.250')
    await list.getByText('Incluye $2.000 en referencias colaborativas o precios personales sin estimación ambiental.').waitFor()

    // Replace the collaborative reference ($2.000) with a personal price ($1.850): counted ONCE ($6.779 + $1.850 = $8.629).
    await button('Mantener mi lista').click()
    await list.locator('[name=price]').nth(3).fill('1850')
    await inList('$8.629')
    await list.getByText('Referencia colaborativa por presentación · $2.000 (reemplazada por tu precio personal)', { exact: true }).waitFor()
    await budget.fill('6100')
    const replacedBody = await compareBasket(page)
    assert.equal(replacedBody.budget_clp, 4250)
    await inList('Propuesta · $6.100')

    // Clear personal replacement to restore the collaborative reference ($2.000) and accept into history.
    await button('Mantener mi lista').click()
    await list.locator('[name=price]').nth(3).fill('')
    await inList('$8.779')
    await budget.fill('6250')
    await compareBasket(page)
    await inList('Propuesta · $6.250')
    await button('Aplicar cambios a mi lista').click()
    const history = page.getByRole('region', { name: 'Historial de ahorro e impacto' })
    await history.getByText('Ver referencias', { exact: true }).first().click()
    await history.getByText('Referencia colaborativa · $2.000 · Sin estimación de huella').first().waitFor()
    assert.equal(cycleReportPosts, 0)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)

    page.off('request', countPosts)
    console.log('Precios colaborativos, caída de proveedor y presupuesto verificados a', width)
  }

  await contextA.close()
} finally {
  await browser.close()
}
