import { setTimeout as delay } from 'node:timers/promises'

export async function isolate(page) {
  if (!process.env.TEST_API) return
  await page.route('**/api/**', route => {
    const { pathname, search } = new URL(route.request().url())
    return route.continue({ url: process.env.TEST_API + pathname + search })
  })
}

export async function compareBasket(page) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = page.waitForResponse(r =>
      r.request().method() === 'POST' && r.url().endsWith('/api/optimizations'))
    await page.getByRole('button', { name: 'Comparar canastas', exact: true }).click()
    const res = await response
    if (res.ok()) return res.request().postDataJSON()
    const alert = page.locator('#lista [role=alert]').first()
    await alert.waitFor({ timeout: 3000 }).catch(() => {})
    const seconds = Number(res.headers()['retry-after'])
    if (res.status() !== 429 || attempt || !(seconds > 0 && seconds <= 60)) {
      throw new Error(`HTTP ${res.status()} · ${(await alert.allTextContents()).join(' ') || await res.text()}`)
    }
    await delay(seconds * 1000)
  }
}
