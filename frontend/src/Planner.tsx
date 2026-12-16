import { useState } from 'react'
import { pesos } from './api'
import { isFixedLine, profiles } from './basket'
import { Comparison, type Props } from './Comparison'

export function Planner({ available, ...props }: Props & { available: boolean }) {
  const [amount, setAmount] = useState(props.demo ? '4300' : '')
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
          <button disabled>Optimizar mi lista</button>
          <small>La comparación requiere conexión al servidor.</small>
        </>}
      </>}
    </>}
  </div>
}
