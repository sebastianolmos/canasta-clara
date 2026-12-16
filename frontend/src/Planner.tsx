import { useState } from 'react'
import { pesos, RateLimitError } from './api'
import { compare, isFixedLine, profiles, type Choice } from './basket'
import { snapshot, type useHistory } from './history'
import type { Line } from './List'

interface Props {
  lines: Line[]
  subtotal: number
  pending: number
  save: (lines: Line[]) => Promise<boolean>
  record: ReturnType<typeof useHistory>['save']
}

export function Planner({ available, ...props }: Props & { available: boolean }) {
  const [amount, setAmount] = useState('')
  const [profile, setProfile] = useState<keyof typeof profiles>('Menor precio')
  const budget = Number(amount)
  const valid = amount !== '' && Number.isInteger(budget) && budget >= 0 && budget <= 100000000
  const balance = budget - props.subtotal
  const allFixed = props.lines.every(isFixedLine)
  const hasCommunityFixed = props.lines.some(line => line.community && line.price === undefined)
  return <div className="planner">
    <label>Presupuesto (CLP)
      <input type="number" inputMode="numeric" min="0" max="100000000" placeholder="Ej. 4300"
        value={amount} onChange={e => setAmount(e.target.value)} />
    </label>
    {amount && !valid && <small>Ingresa de 0 a 100 millones de pesos enteros.</small>}
    {props.pending ? <p>Completa los precios para calcular el saldo.</p> : <>
      {valid && <p>Lista actual · {balance < 0 ? 'Faltan' : 'Disponible'} <strong>{pesos.format(Math.abs(balance))}</strong></p>}
      {allFixed ? <small>{hasCommunityFixed
        ? 'Las referencias colaborativas y los precios personales son fijos. Puedes empezar la compra directamente.'
        : 'Los precios personales son fijos. Puedes empezar la compra directamente.'}</small> : <>
        <label>Prioridad
          <select value={profile} onChange={e => setProfile(e.target.value as keyof typeof profiles)}>
            {Object.keys(profiles).map(name => <option key={name}>{name}</option>)}
          </select>
        </label>
        <small>Compara feria libre, supermercado y canales originales. {hasCommunityFixed
          ? 'Las referencias colaborativas y los precios personales quedan fijos.'
          : 'Los precios personales quedan fijos.'}</small>
        {profile === 'Menor huella' && <small>Si faltan factores para comparar, se conserva la referencia original.</small>}
        {profile === 'Equilibrado' && <small>
          {profiles[profile].economy} % economía · {profiles[profile].environment} % ambiente · {profiles[profile].fair} % afinidad por feria.
          La afinidad favorece al canal Feria libre como preferencia de compra. Si falta un factor ambiental en alguna
          alternativa de una línea, el cálculo de esa línea redistribuye ese peso entre economía y afinidad por feria.
        </small>}
        {available ? <Comparison key={JSON.stringify([props.lines, amount, profile])}
          {...props} budget={budget} profile={profile} valid={valid} /> : <>
          <button disabled>Comparar canastas</button>
          <small>La comparación requiere conexión al servidor.</small>
        </>}
      </>}
    </>}
  </div>
}

const decimal = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 4 })
const signed = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 4, signDisplay: 'exceptZero' })
const balanceText = (value: number) => `${value < 0 ? 'Faltan' : 'Saldo'} ${pesos.format(Math.abs(value))}`
type ComparisonResult = Awaited<ReturnType<typeof compare>> & {
  simulation?: ReturnType<typeof snapshot>
  singleChange?: ReturnType<typeof snapshot>
}

function Comparison({ lines, subtotal, save, record, budget, profile, valid }: Props & {
  budget: number
  profile: keyof typeof profiles
  valid: boolean
}) {
  const [base, setBase] = useState<ComparisonResult>()
  const [draft, setDraft] = useState<{ choice: Choice, result: ComparisonResult }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [savedId, setSavedId] = useState('')
  async function calculate(choice?: Choice) {
    setBusy(true)
    setError('')
    try {
      const result: ComparisonResult = await compare(lines, budget, profile, choice)
      if (result.proposal) result.simulation = snapshot(budget, profile, lines, result.next,
        result.original.lines, result.proposal.lines)
      if (result.individual) result.singleChange = snapshot(budget, profile, lines, result.individual.lines,
        result.original.lines, result.individual.options)
      if (choice) setDraft({ choice, result })
      else setBase(result)
    } catch (err) {
      setError(err instanceof RateLimitError || (err instanceof Error && err.constructor === Error) ? err.message :
        'Sin respuesta del servidor. Vuelve a intentar.')
    } finally {
      setBusy(false)
    }
  }
  function close() {
    setBase(undefined)
    setDraft(undefined)
    setError('')
  }
  async function accept(lines: Line[], value: ReturnType<typeof snapshot>) {
    if (await save(lines)) record(value, true)
    close()
  }
  const result = draft?.result ?? base
  if (!result) return <>
    <button disabled={!valid || busy} onClick={() => calculate()}>{busy ? 'Comparando…' : 'Comparar canastas'}</button>
    {error && <p role="alert">{error}</p>}
  </>
  const { original, proposal, fixed, next, avoided_kg_co2e: avoided } = result
  const minimum = result.minimum_clp + fixed
  const total = proposal ? proposal.total_clp + fixed : null
  const savings = total === null ? 0 : subtotal - total
  const impact = (summary: typeof original) => summary.kg_co2e === null ? 'Sin estimación' :
    `${decimal.format(summary.kg_co2e)} kg CO₂e (${summary.covered_lines} de ${lines.length} líneas)`
  const hasCommunityFixed = lines.some(line => line.community && line.price === undefined)
  return <div className="comparison">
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
        <small>Saldo {pesos.format(budget - total)} · Gasto ODEPA en feria {original.fair_percent} % → {proposal.fair_percent} %</small>
        {avoided !== null && <p>{avoided === 0 ? 'Sin cambio de huella' :
          `${avoided < 0 ? 'Aumento' : 'Reducción'} de ${decimal.format(Math.abs(avoided))} kg CO₂e`}
          {' '}en {result.comparable_lines} líneas comparables.</p>}
      </>}
    </div>
    <p>El orden de cada línea sigue tu prioridad. La propuesta combina las líneas dentro del presupuesto.</p>
    <small>Huella estimada por categoría, sin transporte. Las diferencias se calculan sobre referencias comparables.</small>
    {busy && <p role="status">Recalculando con tu elección…</p>}
    {error && <p role="alert">{error}</p>}
    {original.lines.map((before, i) => {
      const option = proposal?.lines[i]
      const name = before.description.replaceAll('|', ' · ')
      return <div className="quote" key={i}>
        <strong>{name}</strong>
        <small>Original · {before.channel} · {pesos.format(before.cost)}
          {' · '}{before.impact === null ? 'Sin estimación de huella' : `${decimal.format(Number(before.impact))} kg CO₂e`}</small>
        {option && <small>Propuesta · {option.channel} · {pesos.format(option.cost)}
          {option.cost !== before.cost && ` · ${signed.format(option.cost - before.cost)} CLP`}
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
                  {active && draft.result.individual && draft.result.singleChange && <div className="choice">
                    <p>Si aceptas solo este cambio, tu lista queda en {pesos.format(budget - balance)}.
                      {' '}{balance < 0 ? `Faltan ${pesos.format(-balance)} para cubrirla.` : `Quedan ${pesos.format(balance)} disponibles.`}
                      {' '}Las demás líneas conservan su referencia actual.</p>
                    <button disabled={busy} onClick={() => accept(draft.result.individual!.lines, draft.result.singleChange!)}>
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
      <button disabled={busy} onClick={() => accept(next, result.simulation!)}>Aceptar propuesta</button>
      <button className="light" disabled={busy} onClick={() => {
        if (record(result.simulation!, false)) setSavedId(result.simulation!.id)
        else setError('No pudimos guardar la simulación en este navegador.')
      }}>Guardar simulación</button>
      {savedId === result.simulation.id && <small role="status">Simulación guardada en el historial.</small>}
    </>}
    <button className="light" disabled={busy} onClick={close}>Conservar original</button>
  </div>
}
