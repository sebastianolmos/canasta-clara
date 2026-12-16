import sample from '../../data/sample.json'

export interface Quote {
  channel: string
  low: number
  high: number
  mean_clp: number
  week_end: string
}

export interface Product {
  id: number
  region_id: number
  sector: string
  description: string
  category: string
  unit: string
  measure: string
  amount: number
  pack: number
  kg_co2e_per_kg: number | null
  quotes: Quote[]
}

export interface Catalog {
  total: number
  items: Product[]
}

export interface Coverage {
  region_id: number
  sector: string
  channel: string
  weeks: string[]
}

export interface Label {
  code: string
  name: string | null
  brands: string | null
  quantity: string | null
  nutrition: string | null
  environment: string | null
}

export interface PlacePriceSummary {
  name: string
  reporters: number
  median_clp: number
  low_central_clp: number
  high_central_clp: number
  last_observed_on: string
  updated_at: string
}

export interface FormatPriceSummary {
  region_id: number
  presentation: string
  format_key: string
  reporters: number
  median_clp: number
  low_central_clp: number
  high_central_clp: number
  first_observed_on: string
  last_observed_on: string
  updated_at: string
  communes: PlacePriceSummary[]
  stores: PlacePriceSummary[]
}

export interface PriceSummary {
  source: string
  identity_note: string
  barcode: string
  region_id: number
  status: 'available' | 'insufficient_sample' | 'no_reports'
  window_days: number
  min_reporters: number
  period_start: string
  period_end: string
  total_reporters_in_region: number
  formats: FormatPriceSummary[]
}

export interface PriceReportInput {
  barcode: string
  presentation: string
  price_clp: number
  region_id: number
  commune: string
  store_name?: string
  observed_on: string
  consent: boolean
}

const baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:8000'

export class RateLimitError extends Error {}
export const apiUnreachable = 'canasta-api-unreachable'

async function request(path: string, options: RequestInit) {
  if (!navigator.onLine) throw new Error('Sin conexión. Vuelve a intentar cuando se restablezca.')
  try {
    return await fetch(`${baseUrl}/api/${path}`, options)
  } catch (error) {
    if (path !== 'coverage' && (error instanceof TypeError ||
      (error instanceof DOMException && error.name === 'TimeoutError'))) {
      window.dispatchEvent(new Event(apiUnreachable))
    }
    throw error
  }
}

export class CommunityDisabled extends Error {}

export async function responseError(response: Response, fallback: string): Promise<Error> {
  const { detail } = (await response.json().catch(() => null)) ?? {}
  if (detail?.code === 'community_disabled') return new CommunityDisabled(detail.message)
  if (response.status === 429) {
    const seconds = Number(response.headers.get('Retry-After'))
    const message = typeof detail === 'string' ? detail : 'Hay demasiadas solicitudes.'
    const wait = Number.isSafeInteger(seconds) && seconds > 0
      ? `Vuelve a intentar en ${seconds} ${seconds === 1 ? 'segundo' : 'segundos'}.`
      : 'Espera un momento y vuelve a intentar.'
    return new RateLimitError(`${message} ${wait}`)
  }
  return new Error(typeof detail === 'string' ? detail : fallback)
}

export async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(12000)
  const response = await request(path, {
    cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (!response.ok) throw await responseError(response, 'Consulta no disponible.')
  return response.json()
}

export async function post<T>(path: string, body: unknown, fallback = 'Operación no disponible.'): Promise<T> {
  const response = await request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  })
  if (!response.ok) throw await responseError(response, fallback)
  return response.json()
}

export const regions = [
  '', 'Tarapacá', 'Antofagasta', 'Atacama', 'Coquimbo', 'Valparaíso',
  'O’Higgins', 'Maule', 'Biobío', 'La Araucanía', 'Los Lagos', 'Aysén',
  'Magallanes', 'Metropolitana de Santiago', 'Los Ríos', 'Arica y Parinacota', 'Ñuble',
]

export const initial = { region_id: sample.region_id, sector: sample.sector, week: sample.week_start }
export type Zone = typeof initial
export const sameZone = (a: Zone, b: Zone) =>
  a.region_id === b.region_id && a.sector === b.sector && a.week === b.week

export const sampleCoverage = sample.markets.map(({ channel }) => ({
  region_id: sample.region_id, sector: sample.sector, weeks: [sample.week_start], channel,
}))
export const pageSize = 10

const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')

export function samplePage(q: string, channel: string, page: number): Catalog {
  const words = normalize(q).trim().split(/\s+/)
  const items = sample.items.filter(item =>
    words.every(word => normalize(item.description.replaceAll('|', ' ')).includes(word)))
  return {
    total: items.length,
    items: items.slice((page - 1) * pageSize, page * pageSize).map(item => ({
      ...item, id: Number(item.id), amount: Number(item.amount), pack: Number(item.pack),
      region_id: initial.region_id, sector: initial.sector,
      kg_co2e_per_kg: item.kg_co2e_per_kg ? Number(item.kg_co2e_per_kg) : null,
      quotes: Object.entries(item.prices).flatMap(([name, mean_clp]) => {
        if (channel && channel !== name) return []
        const [low, high] = item.ranges[name as keyof typeof item.ranges]
        return [{ channel: name, mean_clp, low, high, week_end: sample.week_end }]
      }),
    })),
  }
}

export const pesos = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' })
export const dates = new Intl.DateTimeFormat('es-CL', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
})
