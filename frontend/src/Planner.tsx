import { useState } from 'react'
import { pesos, RateLimitError } from './api'
import { compare, profiles } from './basket'
import type { Line } from './List'

interface Props {
  lines: Line[]
  subtotal: number
  pending: number
  save: (lines: Line[]) => void
}

export function Planner(props: Props) {
  const [amount, setAmount] = useState('')
  const [profile, setProfile] = useState<keyof typeof profiles>('Menor precio')
  const budget = Number(amount)
  const valid = amount !== '' && Number.isInteger(budget) && budget >= 0 && budget <= 100000000
  const balance = budget - props.subtotal
  const personal = props.lines.every(line => line.price !== undefined)
  return <div className="planner">
    <label>Presupuesto (CLP)
      <input type="number" inputMode="numeric" min="0" max="100000000" placeholder="Ej. 4300"
        value={amount} onChange={e => setAmount(e.target.value)} />
    </label>
    {amount && !valid && <small>Ingresa de 0 a 100 millones de pesos enteros.</small>}
    {props.pending ? <p>Completa los precios para calcular el saldo.</p> : <>
      {valid && <p>Lista actual · {balance < 0 ? 'Faltan' : 'Disponible'} <strong>{pesos.format(Math.abs(balance))}</strong></p>}
      {personal ? <small>Los precios personales son fijos. Puedes empezar la compra directamente.</small> : <>
        <label>Prioridad
          <select value={profile} onChange={e => setProfile(e.target.value as keyof typeof profiles)}>
            {Object.keys(profiles).map(name => <option key={name}>{name}</option>)}
          </select>
        </label>
        <small>Compara feria libre, supermercado y canales originales. Los precios personales quedan fijos.</small>
        {profile === 'Menor huella' && <small>Si faltan factores para comparar, se conserva la referencia original.</small>}
        {profile === 'Equilibrado' && <small>
          {profiles[profile].economy} % economía · {profiles[profile].environment} % ambiente · {profiles[profile].fair} % afinidad por feria.
          La afinidad favorece al canal Feria libre como preferencia de compra. Si falta un factor ambiental en alguna
          alternativa de una línea, el cálculo de esa línea redistribuye ese peso entre economía y afinidad por feria.
        </small>}
        <Comparison key={JSON.stringify([props.lines, amount, profile])}
          {...props} budget={budget} profile={profile} valid={valid} />
      </>}
    </>}
  </div>
}

const decimal = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 4 })

function Comparison({ lines, subtotal, save, budget, profile, valid }: Props & {
  budget: number
  profile: keyof typeof profiles
  valid: boolean
}) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof compare>>>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function calculate() {
    setBusy(true)
    setError('')
    try {
      setResult(await compare(lines, budget, profile))
    } catch (err) {
      setError(err instanceof RateLimitError || (err instanceof Error && err.constructor === Error) ? err.message :
        'Sin respuesta del servidor. Vuelve a intentar.')
    } finally {
      setBusy(false)
    }
  }
  if (!result) return <>
    <button disabled={!valid || busy} onClick={calculate}>{busy ? 'Comparando…' : 'Comparar canastas'}</button>
    {error && <p role="alert">{error}</p>}
  </>
  const { original, proposal, fixed, next, avoided_kg_co2e: avoided } = result
  const minimum = result.minimum_clp + fixed
  const total = proposal ? proposal.total_clp + fixed : null
  const savings = total === null ? 0 : subtotal - total
  const impact = (summary: typeof original) => summary.kg_co2e === null ? 'Sin estimación' :
    `${decimal.format(summary.kg_co2e)} kg CO₂e (${summary.covered_lines} de ${lines.length} líneas)`
  return <div className="comparison" role="status">
    <strong>Original · {pesos.format(subtotal)}</strong>
    <small>{impact(original)}</small>
    {fixed > 0 && <small>Incluye {pesos.format(fixed)} en precios personales sin estimación ambiental.</small>}
    {!proposal || total === null ? <>
      <p>Mínimo {pesos.format(minimum)} · Faltan {pesos.format(minimum - budget)}</p>
      <small>Aumenta el presupuesto o revisa los bloqueos y la prioridad.</small>
    </> : <>
      <h3>Propuesta · {pesos.format(total)}</h3>
      <small>{impact(proposal)}</small>
      <p><strong>{savings < 0 ? 'Costo adicional' : 'Ahorro'} {pesos.format(Math.abs(savings))}</strong>
        {' '}({(Math.abs(savings) * 100 / subtotal).toLocaleString('es-CL', { maximumFractionDigits: 1 })} %)</p>
      <small>Saldo {pesos.format(budget - total)} · Gasto ODEPA en feria {original.fair_percent} % → {proposal.fair_percent} %</small>
      {avoided !== null && <p>{avoided === 0 ? 'Sin cambio de huella' :
        `${avoided < 0 ? 'Aumento' : 'Reducción'} de ${decimal.format(Math.abs(avoided))} kg CO₂e`}
        {' '}en {result.comparable_lines} líneas comparables.</p>}
      <small>Estimación por categoría, sin transporte. La prioridad se aplica a la canasta completa dentro del presupuesto.</small>
      {proposal.lines.map((option, i) => {
        const before = original.lines[i]
        const swap = option.description !== before.description
        return <div className="quote" key={i}>
          <strong>{before.description.replaceAll('|', ' · ')}</strong>
          {swap && <p>Cambio autorizado a {option.description.replaceAll('|', ' · ')}</p>}
          <small>{before.channel} {pesos.format(before.cost)} → {option.channel} {pesos.format(option.cost)}</small>
          {before.cost !== option.cost && <small>{option.cost < before.cost ? 'Ahorras' : 'Pagas adicionalmente'}
            {' '}{pesos.format(Math.abs(before.cost - option.cost))}</small>}
          {swap && before.impact !== null && option.impact !== null &&
            <small>Huella · {decimal.format(Number(before.impact))} → {decimal.format(Number(option.impact))} kg CO₂e</small>}
          {result.environment_unavailable.includes(i + 1) && <small>Sin cobertura para priorizar huella.</small>}
        </div>
      })}
      <button onClick={() => { save(next); setResult(undefined) }}>Aceptar propuesta</button>
    </>}
    <button className="light" onClick={() => setResult(undefined)}>Conservar original</button>
  </div>
}
