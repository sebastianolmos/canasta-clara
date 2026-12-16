import { useState } from 'react'
import { pesos } from './api'
import { lineCost, totals, type HistoryRecord, type useHistory } from './history'

const date = new Intl.DateTimeFormat('es-CL', { dateStyle: 'medium', timeStyle: 'short' })
const decimal = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 4, signDisplay: 'exceptZero' })
const savingsText = (value: number) => value < 0 ? `${pesos.format(-value)} de costo adicional` : pesos.format(value)
const impactText = (change: number | null) => change === null ? 'Sin cobertura comparable' :
  `${decimal.format(change)} kg CO₂e`

function localDay(timestamp: string) {
  const time = new Date(timestamp)
  return [time.getFullYear(), time.getMonth() + 1, time.getDate()].map(n => String(n).padStart(2, '0')).join('-')
}

function RecordCard({ record, confirm, undo, remove }: Pick<ReturnType<typeof useHistory>, 'confirm' | 'undo' | 'remove'> & {
  record: HistoryRecord
}) {
  const { baseline, cost, savings, comparable, lines, change } = totals(record)
  const timestamp = record.confirmedAt ?? record.comparedAt
  const label = record.confirmedAt ? 'Compra registrada' : record.acceptedAt ? 'Propuesta aceptada' : 'Simulación guardada'
  return <article id={`registro-${record.id}`} tabIndex={-1}>
    <strong>{label}</strong> · <time dateTime={timestamp}>{date.format(new Date(timestamp))}</time>
    <p>Línea base {pesos.format(baseline)} · {record.acceptedAt ? 'Opción aceptada' : 'Opción simulada'} {pesos.format(cost)}</p>
    <small>{savings < 0 ? 'Costo adicional' : 'Ahorro estimado'} {pesos.format(Math.abs(savings))} · {impactText(change)}
      {' · '}{comparable} de {lines} líneas comparables</small>
    <details className="alternatives">
      <summary>Ver referencias</summary>
      <small>Comparada el {date.format(new Date(record.comparedAt))} · {record.profile} · Presupuesto {pesos.format(record.budget)}</small>
      <div className="history-baskets">
        {([['Línea base', record.original], [record.acceptedAt ? 'Opción aceptada' : 'Opción simulada', record.selected]] as const)
          .map(([title, basket]) => <div key={title}>
            <h4>{title}</h4>
            <ul>{basket.map((line, i) => <li key={i}>
              <strong>{line.count} × {line.unit} · {line.name}</strong>
              <small>{line.origin}</small>
              <small>{line.price !== undefined ? 'Precio personal' : line.community ? 'Referencia colaborativa' : 'Referencia'} · {pesos.format(lineCost(line))} ·
                {' '}{line.impact === null ? 'Sin estimación de huella' : `${line.impact.toLocaleString('es-CL', { maximumFractionDigits: 4 })} kg CO₂e`}</small>
            </li>)}</ul>
          </div>)}
      </div>
    </details>
    <div className="history-actions">
      {record.acceptedAt && !record.confirmedAt && <button onClick={() => confirm(record.id)}>Registrar compra realizada</button>}
      {record.confirmedAt && <button onClick={() => undo(record.id)}>Deshacer registro</button>}
      <button className="light" onClick={() => {
        if (window.confirm('¿Borrar este registro del historial?')) remove(record.id)
      }}>Borrar registro</button>
    </div>
  </article>
}

function Monthly({ purchases, from, until }: { purchases: HistoryRecord[]; from: string; until: string }) {
  const groups = new Map<string, { saved: number; change: number; covered: number; count: number }>()
  let fair = 0
  let publicTotal = 0
  for (const purchase of purchases) {
    const month = localDay(purchase.confirmedAt!).slice(0, 7)
    const row = groups.get(month) ?? { saved: 0, change: 0, covered: 0, count: 0 }
    const result = totals(purchase)
    row.saved += result.savings
    row.change += result.change ?? 0
    row.covered += result.comparable
    row.count++
    groups.set(month, row)
    for (const line of purchase.selected) {
      if (!line.source || line.price !== undefined || line.community) continue
      publicTotal += lineCost(line)
      if (line.source.channel === 'Feria libre') fair += lineCost(line)
    }
  }
  const keys = [...groups.keys()].sort()
  const start = (from || keys[0]).slice(0, 7)
  const end = (until || keys[keys.length - 1]).slice(0, 7)
  const months: string[] = []
  const cursor = new Date(start + '-01T00:00:00Z')
  while (months.length < 120 && cursor.toISOString().slice(0, 7) <= end) {
    months.push(cursor.toISOString().slice(0, 7))
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  const peak = Math.max(1, ...Array.from(groups.values(), row => Math.abs(row.saved)))
  const cumulative = new Map<string, number>()
  let accumulated = 0
  for (const month of months[months.length - 1] === end ? months : keys) {
    accumulated += groups.get(month)?.saved ?? 0
    cumulative.set(month, accumulated)
  }
  return <>
    <p>{publicTotal ? `Feria · ${pesos.format(fair)} de ${pesos.format(publicTotal)} ODEPA (${(100 * fair / publicTotal).toLocaleString('es-CL', { maximumFractionDigits: 1 })} %)` : 'Sin gasto ODEPA comparable'}</p>
    <div style={{ overflowX: 'auto' }}>
      <table>
        <caption>Ahorro estimado y cambio de huella por mes</caption>
        <thead><tr><th>Mes</th><th>Neto</th><th>Acumulado</th><th>Variación</th></tr></thead>
        <tbody>{(months[months.length - 1] === end ? months : keys).map(month => {
          const row = groups.get(month)
          const total = cumulative.get(month)!
          return <tr key={month}><th scope="row">{month}</th>
            <td>{row ? pesos.format(row.saved) : 'Sin compras'}
              {row && <div style={{ height: 6, width: Math.abs(row.saved) / peak * 100 + '%',
                background: row.saved < 0 ? '#93411d' : '#166450' }} />}</td>
            <td>{pesos.format(total)}</td>
            <td>{row ? impactText(row.covered ? row.change : null) : '—'}</td></tr>
        })}</tbody>
      </table>
    </div>
  </>
}

export function HistoryPanel({ records, failed, confirm, undo, remove }: ReturnType<typeof useHistory>) {
  const [from, setFrom] = useState('')
  const [until, setUntil] = useState('')
  const invalid = !!(from && until && from > until)
  function inPeriod(timestamp: string) {
    const day = localDay(timestamp)
    return !invalid && (!from || day >= from) && (!until || day <= until)
  }
  const purchases = records.filter(record => record.confirmedAt && inPeriod(record.confirmedAt))
    .sort((a, b) => b.confirmedAt!.localeCompare(a.confirmedAt!))
  const simulations = records.filter(record => !record.confirmedAt && inPeriod(record.comparedAt))
    .sort((a, b) => b.comparedAt.localeCompare(a.comparedAt))
  let savings = 0
  let comparable = 0
  let lines = 0
  let change = 0
  for (const purchase of purchases) {
    const result = totals(purchase)
    savings += result.savings
    comparable += result.comparable
    lines += result.lines
    change += result.change ?? 0
  }

  return <section tabIndex={-1} id="historial" className="panel history" aria-labelledby="history-title">
    <a href="#catalogo">Volver al catálogo</a>
    <h2 id="history-title">Historial de ahorro e impacto</h2>
    <p>Los registros se guardan en este navegador. Registrar una compra usa la opción aceptada que ves aquí, aunque edites tu lista o queden productos sin marcar. Deshacer conserva la comparación.</p>
    <p>Se comparan instantáneas de precios de referencia. El pago efectivo no se verifica.</p>
    <div className="history-actions">
      {[30, 90].map(days => <button className="light" key={days} onClick={() => {
        const today = new Date()
        setUntil(localDay(today.toISOString()))
        today.setDate(today.getDate() - days + 1)
        setFrom(localDay(today.toISOString()))
      }}>Últimos {days} días</button>)}
      <button className="light" onClick={() => { setFrom(''); setUntil('') }}>Todo</button>
    </div>
    <fieldset className="history-period">
      <legend>Período</legend>
      <label>Desde<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label>
      <label>Hasta<input type="date" value={until} onChange={e => setUntil(e.target.value)} /></label>
    </fieldset>
    <small>Sin fechas se muestra todo el historial. Las compras se filtran por confirmación y las simulaciones por comparación.</small>
    {invalid && <p role="alert">La fecha de inicio debe ser anterior o igual a la fecha de término.</p>}
    {failed && <p role="alert">No pudimos acceder al historial local o guardar el cambio. Vuelve a intentar.</p>}
    <section aria-labelledby="purchases-title">
      <h3 id="purchases-title">Compras registradas</h3>
      {purchases.length ? <>
        <dl className="history-metrics">
          <div><dt>Compras</dt><dd>{purchases.length}</dd></div>
          <div><dt>Ahorro neto estimado</dt><dd>{savingsText(savings)}</dd></div>
          <div><dt>Variación comparable</dt><dd>{impactText(comparable ? change : null)}</dd></div>
          <div><dt>Cobertura ambiental</dt><dd>{comparable} de {lines} líneas</dd></div>
        </dl>
        <small>Se comparan los precios de referencia y los precios personales guardados con la línea base. Los importes son estimados.
          {' '}En CO₂e, un valor positivo indica aumento. La huella por categoría excluye transporte.</small>
        <Monthly {...{ purchases, from, until }} />
        {purchases.map(record => <RecordCard key={record.id} {...{ record, confirm, undo, remove }} />)}
      </> : <p>{invalid ? 'Revisa las fechas para ver tus compras.' : 'Sin compras registradas en este período.'}</p>}
    </section>
    <section aria-labelledby="simulations-title">
      <h3 id="simulations-title">Simulaciones y propuestas pendientes</h3>
      <small>Solo las compras registradas se incluyen en los totales.</small>
      <p>{simulations.filter(r => r.acceptedAt).length} pendientes · {simulations.filter(r => !r.acceptedAt).length} simulaciones</p>
      {simulations.length ? simulations.map(record => <RecordCard key={record.id} {...{ record, confirm, undo, remove }} />) :
        <p>{invalid ? 'Revisa las fechas para ver tus simulaciones.' : 'Sin simulaciones guardadas en este período.'}</p>}
    </section>
  </section>
}
