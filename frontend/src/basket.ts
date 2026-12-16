import { initial, regions, responseError, sameZone, samplePage, type Product, type Quote, type Zone } from './api'
import type { Line } from './List'

export interface Source extends Zone {
  channel: string
  description: string
  unit: string
  measure: string
  amount: number
  factor?: number | null
  range?: number[]
}

export function entry(source: Source, reference: number) {
  const { description, unit, channel, region_id, sector, week } = source
  return {
    source, reference, name: description.replaceAll('|', ' · '), unit: unit.replace('$/', ''),
    origin: `ODEPA · ${channel} · ${regions[region_id]} · ${sector} · ${week}`,
  }
}

export function catalogEntry(week: string, product: Product, quote: Quote) {
  const { region_id, sector, description, unit, measure, amount } = product
  return entry({ region_id, sector, week, description, unit, measure, amount, factor: product.kg_co2e_per_kg,
    range: [quote.low, quote.high], channel: quote.channel }, quote.mean_clp)
}

export function example(): Line[] {
  return ['Papa Asterix Primera', 'Tomate Larga vida Primera', 'Manzana Fuji royal Primera']
    .map(query => {
      const product = samplePage(query, 'Supermercado', 1).items[0]
      return { id: crypto.randomUUID(), ...catalogEntry(initial.week, product, product.quotes[0]), count: 1 }
    })
}

export function footprint(line: Line) {
  const src = line.source
  if (isFixedLine(line) || src?.measure !== 'g' || src.factor == null) return null
  return src.factor * src.amount * line.count / 1000
}

export const profiles = {
  'Menor precio': { economy: 100, environment: 0, fair: 0 },
  'Equilibrado': { economy: 50, environment: 30, fair: 20 },
  'Menor huella': { economy: 0, environment: 100, fair: 0 },
  'Preferir feria libre': { economy: 0, environment: 0, fair: 100 },
}

export interface Option {
  description: string
  channel: string
  price_range?: number[]
  purchased: number
  cost: number
  impact: string | null
  score: number
}

export interface Choice {
  line: number
  description: string
  channel: string
}

interface RankedOption {
  option: Option
  reasons: string[]
  delta_clp: number
  delta_kg_co2e: string | null
  balance_if_only_change_clp: number
  minimum_with_option_clp: number
}

interface Summary {
  total_clp: number
  covered_lines: number
  kg_co2e: number | null
  fair_percent: number
  lines: Option[]
}

interface Result {
  original: Summary
  proposal: Summary | null
  minimum_clp: number
  avoided_kg_co2e: number | null
  comparable_lines: number
  environment_unavailable: number[]
  alternatives: RankedOption[][]
}

function applyOption(line: Line, option: Option) {
  const { description, channel } = option
  if (option.purchased !== line.source!.amount * line.count || option.cost % line.count !== 0)
    throw new Error(`La presentación de ${line.name} cambió. Vuelve a agregarla desde el catálogo.`)
  return { ...line, ...entry({ ...line.source!, description, channel,
    range: option.price_range, factor: option.impact == null ? null : Number(option.impact) * 1000 / option.purchased }, option.cost / line.count),
    checked: false, swap: false, targets: [] }
}

export const isFixedLine = (line: Pick<Line, 'price' | 'community'>) =>
  line.price !== undefined || !!line.community
export const fixedUnitPrice = (line: Pick<Line, 'price' | 'reference'>) =>
  line.price ?? line.reference ?? 0

export type Profile = keyof typeof profiles

export async function compare(lines: Line[], budget: number, profile: Profile, choice?: Choice) {
  const fixed = lines.reduce((sum, line) => sum + (isFixedLine(line) ? fixedUnitPrice(line) * line.count : 0), 0)
  const publicLines = lines.filter(line => !isFixedLine(line))
  const first = publicLines[0]?.source
  if (!first) throw new Error('Vuelve a agregar las referencias antiguas desde el catálogo.')
  const { region_id, sector, week } = first
  const channels = new Set(['Feria libre', 'Supermercado'])
  const requests = publicLines.map(line => {
    const source = line.source
    if (!source || !sameZone(source, first))
      throw new Error('Usa referencias de la misma región, sector y semana o asigna precios personales.')
    const { description, unit, measure, channel, amount } = source
    channels.add(channel)
    if (amount * line.count > 100000) throw new Error(`Reduce la cantidad de ${line.name}. Máximo 100.000 ${measure}.`)
    return { description, unit, measure, channel, quantity: amount * line.count,
      allowed_targets: line.locked ? [] : line.targets, locked: !!line.locked, allow_fruit_swap: !!line.swap && !line.locked }
  })
  if (channels.size > 6 || requests.length > 40)
    throw new Error('Compara hasta 40 referencias y 6 canales, incluidos feria y supermercado.')

  const response = await fetch(`${import.meta.env.VITE_API_URL || 'http://localhost:8000'}/api/optimizations/profiles`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(12000),
    body: JSON.stringify({ region_id, sector, week, channels: [...channels],
      budget_clp: Math.max(0, budget - fixed), ...profiles[profile], lines: requests, choice }),
  })
  if (!response.ok)
    throw await responseError(response, 'No se pudo comparar. Intenta nuevamente.')
  const results: Record<Profile, Result> = await response.json()
  return (profile: Profile) => {
    const result = results[profile]
    let index = 0
    let individual: { lines: Line[]; options: Option[] } | undefined
    const next = lines.map(line => {
      if (isFixedLine(line)) return line
      const original = result.original.lines[index]
      const option = result.proposal?.lines[index]
      const request = requests[index]
      if (original.description !== request.description || original.channel !== request.channel ||
          original.cost !== line.reference! * line.count || original.purchased !== request.quantity)
        throw new Error(`La referencia de ${line.name} cambió. Vuelve a agregarla desde el catálogo.`)
      index++
      return option ? applyOption(line, option) : line
    })
    if (choice) {
      const selected = result.alternatives[choice.line - 1].find(({ option }) =>
        option.description === choice.description && option.channel === choice.channel)!
      const previous = publicLines[choice.line - 1]
      const changed = applyOption(previous, selected.option)
      individual = {
        lines: lines.map(line => line === previous ? changed : line),
        options: result.original.lines.map((option, i) => i === choice.line - 1 ? selected.option : option),
      }
    }
    return { ...result, fixed, next, individual }
  }
}
