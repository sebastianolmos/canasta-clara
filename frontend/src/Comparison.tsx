import { useEffect, useRef, useState } from 'react'
import { pesos, RateLimitError } from './api'
import { compare, isFixedLine, fixedUnitPrice, profiles, type Profile, type Choice } from './basket'
import { snapshot, type useHistory } from './history'
import type { Line } from './List'

export interface Props {
  demo?: boolean
  lines: Line[]
  subtotal: number
  pending: number
  save: (lines: Line[]) => Promise<boolean>
  record: ReturnType<typeof useHistory>['save']
}

const decimal = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 4 })
const signed = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 4, signDisplay: 'exceptZero' })
const balanceText = (value: number) => `${value < 0 ? 'Faltan' : 'Saldo'} ${pesos.format(Math.abs(value))}`
type ComparisonResult = ReturnType<Awaited<ReturnType<typeof compare>>> & {
  simulation?: ReturnType<typeof snapshot>
  singleChange?: ReturnType<typeof snapshot>
}

export function Comparison({ lines, subtotal, save, record, budget, profile: initial, valid, demo }: Props & {
  budget: number
  profile: Profile
  valid: boolean
}) {
  const [profile, setProfile] = useState(initial)
  const [base, setBase] = useState<Map<Profile, ComparisonResult>>()
  const [draft, setDraft] = useState<{ choice: Choice, results: Map<Profile, ComparisonResult> }>()
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (base) {
      dialog.current?.showModal()
      heading.current?.focus()
    }
  }, [base])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [savedId, setSavedId] = useState('')
  async function calculate(choice?: Choice) {
    setBusy(true)
    setError('')
    try {
      const resolve = await compare(lines, budget, profile, choice)
      const results = new Map<Profile, ComparisonResult>()
      for (const name of Object.keys(profiles) as Profile[]) {
        const result: ComparisonResult = resolve(name)
        if (result.proposal) result.simulation = snapshot(budget, name, lines, result.next,
          result.original.lines, result.proposal.lines)
        if (result.individual) result.singleChange = snapshot(budget, name, lines, result.individual.lines,
          result.original.lines, result.individual.options)
        results.set(name, result)
      }
      if (choice) setDraft({ choice, results })
      else setBase(results)
    } catch (err) {
      setError(err instanceof RateLimitError || (err instanceof Error && err.constructor === Error) ? err.message :
        'Sin respuesta del servidor. Vuelve a intentar.')
    } finally {
      setBusy(false)
    }
  }
  function close() {
    dialog.current?.close()
    setProfile(initial)
    setBase(undefined)
    setDraft(undefined)
    setError('')
  }
  async function accept(lines: Line[], value: ReturnType<typeof snapshot>) {
    if (await save(lines) && !demo) record(value, true)
    close()
  }
  const results = draft?.results ?? base
  const result = results?.get(profile)
  const launch = <>
    <button disabled={!valid || busy} onClick={() => calculate()}>{busy ? 'Comparando…' : 'Optimizar mi lista'}</button>
    {!result && error && <p role="alert">{error}</p>}
  </>
  if (!result) return launch
  const { original, proposal, fixed, next, avoided_kg_co2e: avoided } = result
  const minimum = result.minimum_clp + fixed
  const total = proposal ? proposal.total_clp + fixed : null
  const savings = total === null ? 0 : subtotal - total
  const impact = (summary: typeof original) => summary.kg_co2e === null ? 'Sin estimación' :
    `${decimal.format(summary.kg_co2e)} kg CO₂e (${summary.covered_lines} de ${lines.length} líneas)`
  const fair = (summary: typeof original) => {
    const amount = summary.lines.reduce((sum, o) => sum + (o.channel === 'Feria libre' ? o.cost : 0), 0)
    return `${pesos.format(amount)} de ${pesos.format(summary.total_clp)} ODEPA (${summary.fair_percent} %)`
  }
  const cheap = results?.get('Menor precio')?.proposal
  const green = results?.get('Menor huella')?.proposal
  const extra = green && cheap ? green.total_clp - cheap.total_clp : 0
  const difference = green?.lines.flatMap((o, i) => {
    const other = cheap?.lines[i]
    if (!other || other.description === o.description) return []
    return [o.description.split('|')[0] + ' en vez de ' + other.description.split('|')[0]]
  })
  const missing = result.alternatives.flatMap((group, i) => group.filter(({ option, minimum_with_option_clp }) =>
    option.description === original.lines[i].description && cheap?.lines[i].description !== option.description &&
    minimum_with_option_clp + fixed > budget).sort((a,b) => a.minimum_with_option_clp - b.minimum_with_option_clp).slice(0, 1))
  const hasCommunityFixed = lines.some(line => line.community && line.price === undefined)
  return <>{launch}<dialog ref={dialog} className="comparison" aria-labelledby="comparison-title" onCancel={close}>
    <div className="row pinned">
      <h2 id="comparison-title" ref={heading} tabIndex={-1}>{demo && 'Ejemplo · '}{profile}</h2>
      <button className="light" onClick={close}>Mantener mi lista</button>
    </div>
    <strong>Original · {pesos.format(subtotal)}</strong>
    <small>{impact(original)}</small>
    {fixed > 0 && <small>Incluye {pesos.format(fixed)} en {hasCommunityFixed
      ? 'referencias colaborativas o precios personales'
      : 'precios personales'} sin estimación ambiental.</small>}
    <div aria-live="polite">
      {draft && <p>Propuesta con tu elección fijada.</p>}
      {!proposal || total === null ? <>
        <p>Mínimo {pesos.format(minimum)} · Faltan {pesos.format(minimum - budget)}</p>
        <small>Aumenta el presupuesto o revisa la elección, los bloqueos y la prioridad.</small>
      </> : <>
        <h3>Propuesta · {pesos.format(total)}</h3>
        <small>{impact(proposal)}</small>
        <p><strong>{savings < 0 ? 'Costo adicional' : 'Ahorro'} {pesos.format(Math.abs(savings))}</strong>
          {' '}({(Math.abs(savings) * 100 / subtotal).toLocaleString('es-CL', { maximumFractionDigits: 1 })} %)</p>
        <small>Saldo {pesos.format(budget - total)} · Gasto ODEPA en feria {fair(original)} → {fair(proposal)}</small>
        {avoided !== null && <p>{avoided === 0 ? 'Sin cambio de huella' :
          `${avoided < 0 ? 'Aumento' : 'Reducción'} de ${decimal.format(Math.abs(avoided))} kg CO₂e`}
          {' '}en {result.comparable_lines} líneas comparables.</p>}
      </>}
    </div>
    <h3>Elige un perfil para ver el detalle</h3>
    <div className="profiles">
      {Array.from(results!, ([name, item]) => {
        const plan = item.proposal
        const cost = (plan?.total_clp ?? item.minimum_clp) + fixed
        const swaps = plan?.lines.filter((o, i) => o.description !== original.lines[i].description).length
        return <button key={name} aria-pressed={name === profile} onClick={() => setProfile(name)}>
          {name}<strong>{!plan && 'Mínimo '}{pesos.format(cost)}</strong>
          {balanceText(budget - cost)}
          {plan && <>
            <span>{cost > subtotal ? 'Costo adicional' : 'Ahorro'} {pesos.format(Math.abs(subtotal - cost))}</span>
            <span>{impact(plan)}</span>
            <span>{item.avoided_kg_co2e === null ? 'Sin comparación ambiental' :
              `Variación ${signed.format(-item.avoided_kg_co2e)} kg CO₂e`}</span>
            <span>Sustituciones · {swaps}</span>
          </>}
        </button>
      })}
    </div>
    {cheap && green && extra > 0 && <p>Menor huella frente a Menor precio
      {difference?.length ? ` (${difference.join(', ')})` : ''} cuesta {pesos.format(extra)} más.
      {' '}{green.covered_lines === original.lines.length && cheap.covered_lines === original.lines.length
        ? `Variación estimada ${signed.format(green.kg_co2e! - cheap.kg_co2e!)} kg CO₂e en ${green.covered_lines} líneas ODEPA.`
        : 'Diferencia ambiental total desconocida por cobertura parcial.'}</p>}
    {cheap && missing.map(({ option, minimum_with_option_clp }, i) => <small key={i}>
      Para mantener {option.description.replaceAll('|', ' · ')} faltan {pesos.format(minimum_with_option_clp + fixed - budget)}.
    </small>)}
    <small>Equilibrado pondera precio 50 %, huella 30 % y preferencia por feria 20 %. Si falta un factor en la línea,
      se reparte entre precio y feria en proporción 5 a 2. El canal no acredita comercio justo, origen local ni condiciones laborales.</small>
    <p>El orden de cada línea sigue tu prioridad. La propuesta combina las líneas dentro del presupuesto.</p>
    <small>Huella estimada por categoría, sin transporte. Las diferencias se calculan sobre referencias comparables.</small>
    {busy && <p role="status">Recalculando con tu elección…</p>}
    {error && <p role="alert">{error}</p>}
    {lines.filter(isFixedLine).map(line => <div className="quote" key={line.id}>
      <strong>{line.count} × {line.unit} · {line.name}</strong>
      <small>{line.origin}</small>
      <small>Sin cambios · {pesos.format(fixedUnitPrice(line) * line.count)} · Sin estimación de huella</small>
    </div>)}
    {original.lines.map((before, i) => {
      const option = proposal?.lines[i]
      const name = before.description.replaceAll('|', ' · ')
      return <div className="quote" key={i}>
        <strong>{name}</strong>
        <small>Original · {before.channel} · {pesos.format(before.cost)}
          {' · '}{before.impact === null ? 'Sin estimación de huella' : `${decimal.format(Number(before.impact))} kg CO₂e`}</small>
        {option && <small>Propuesta · {option.channel} · {pesos.format(option.cost)}
          {` · ${signed.format(option.cost - before.cost)} CLP`}
          {option.impact !== null && ` · ${decimal.format(Number(option.impact))} kg CO₂e`}</small>}
        {option && option.description !== before.description &&
          <p>Cambio autorizado a {option.description.replaceAll('|', ' · ')}</p>}
        {result.environment_unavailable.includes(i + 1) && <small>Sin cobertura para priorizar huella.</small>}
        <details className="alternatives">
          <summary>Ver alternativas de {before.description.split('|')[0].toLowerCase()}</summary>
          <ol>
            {result.alternatives[i].map(candidate => {
              const { option: ranked, reasons, delta_clp, delta_kg_co2e } = candidate
              const isOriginal = before.description === ranked.description && before.channel === ranked.channel
              const active = draft?.choice.line === i + 1 && draft.choice.description === ranked.description &&
                draft.choice.channel === ranked.channel
              const label = ranked.description.replaceAll('|', ' · ')
              const balance = candidate.balance_if_only_change_clp - Math.max(0, fixed - budget)
              return <li key={JSON.stringify([ranked.description, ranked.channel])}>
                <strong>{label} · {ranked.channel}</strong>
                {isOriginal && <small>Referencia original</small>}
                <small>{pesos.format(ranked.cost)} · Cambio {signed.format(delta_clp)} CLP ·
                  {' '}{delta_kg_co2e === null ? 'Huella no comparable' : `${signed.format(Number(delta_kg_co2e))} kg CO₂e`}</small>
                <small>{reasons.join(' ')}</small>
                {!isOriginal && <>
                  <small>Si solo cambias esta línea · {balanceText(balance)}</small>
                  <small>Mínimo de la canasta con esta opción · {pesos.format(candidate.minimum_with_option_clp + fixed)}</small>
                  <button className="light" disabled={busy || active}
                    aria-label={`Probar ${label} de ${ranked.channel}`}
                    onClick={() => calculate({ line: i + 1, description: ranked.description, channel: ranked.channel })}>
                    {active ? 'Opción en la propuesta' : 'Probar esta opción'}
                  </button>
                  {active && result.individual && result.singleChange && <div className="choice">
                    <p role={balance < 0 ? "alert" : undefined}>Si aceptas solo este cambio, tu lista queda en {pesos.format(budget - balance)}.
                      {' '}{balance < 0 ? `Faltan ${pesos.format(-balance)} para cubrirla.` : `Quedan ${pesos.format(balance)} disponibles.`}
                      {' '}Las demás líneas conservan su referencia actual.</p>
                    <button disabled={busy} onClick={() => accept(result.individual!.lines, result.singleChange!)}>
                      Aceptar solo este cambio
                    </button>
                    <button className="light" disabled={busy} onClick={() => { setDraft(undefined); setError('') }}>
                      Quitar elección
                    </button>
                  </div>}
                </>}
              </li>
            })}
          </ol>
        </details>
      </div>
    })}
    {result.simulation && <>
      <button disabled={busy} onClick={() => accept(next, result.simulation!)}>Aplicar cambios a mi lista</button>
      {!demo && <button className="light" disabled={busy} onClick={() => {
        if (record(result.simulation!, false)) setSavedId(result.simulation!.id)
        else setError('No pudimos guardar la simulación en este navegador.')
      }}>Guardar comparación</button>}
      {savedId === result.simulation.id && <small role="status">Simulación guardada en el historial.</small>}
    </>}
  </dialog></>
}
