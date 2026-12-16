import { useEffect, useState } from 'react'
import { dates, get, pesos, type Product } from './api'

interface PriceSeries {
  source: string
  weeks: {
    week_start: string
    observation: { week_end: string; mean_clp: number } | null
  }[]
}

const formatDate = (date: string) => dates.format(new Date(date))
const formatPeriod = (start: string, end: string) => dates.formatRange(new Date(start), new Date(end))

function SeriesResult({ query, unit, channel }: { query: string; unit: string; channel: string }) {
  const [result, setResult] = useState<PriceSeries>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    get<PriceSeries>(`price-series?${query}`, controller.signal).then(setResult).catch(err => {
      if (!controller.signal.aborted) {
        setError(err instanceof Error && !(err instanceof DOMException || err instanceof TypeError)
          ? err.message : 'No pudimos consultar la evolución de precios.')
      }
    })
    return () => controller.abort()
  }, [query, retry])

  if (error) return <div role="alert">{error}
    <button className="light" onClick={() => { setError(''); setRetry(retry + 1) }}>Reintentar evolución</button>
  </div>
  if (!result) return <p role="status">Consultando evolución…</p>

  return <div className="series-result">
    <p>{result.source} · {channel} · Promedio semanal ({unit.replace('$/', 'CLP por ')})</p>
    <CoveredSeries series={result} caption={`${result.source} · ${channel} · ${unit.replace('$/', 'CLP por ')}`} />
  </div>
}

function CoveredSeries({ series, caption }: { series: PriceSeries; caption: string }) {
  const [range, setRange] = useState<{ start: string; end: string }>()
  const observed = series.weeks.flatMap(({ week_start, observation }) =>
    observation ? [{ week_start, ...observation }] : [])
  if (!observed.length) return <p role="status">Sin observaciones en las últimas 52 semanas de este canal.</p>

  const start = range?.start ?? observed[0].week_start
  const end = range?.end ?? observed[observed.length - 1].week_start
  const included = observed.filter(week => week.week_start >= start && week.week_start <= end)
  const first = included[0]
  return <>
    {observed.length > 1 && <div className="series-filters">
      <label>Desde la semana del<select value={start} onChange={e => setRange({ start: e.target.value, end })}>
        {observed.filter(week => week.week_start <= end).map(({ week_start }) =>
          <option key={week_start} value={week_start}>{formatDate(week_start)}</option>)}
      </select></label>
      <label>Hasta la semana del<select value={end} onChange={e => setRange({ start, end: e.target.value })}>
        {observed.filter(week => week.week_start >= start).map(({ week_start }) =>
          <option key={week_start} value={week_start}>{formatDate(week_start)}</option>)}
      </select></label>
    </div>}
    {included.length === 1 ? <div role="status">
      <strong>{pesos.format(first.mean_clp)}</strong> · {formatPeriod(first.week_start, first.week_end)}
      <small>{observed.length === 1 ? 'Solo hay una semana disponible para este canal.' :
        'El período seleccionado contiene una semana.'}</small>
    </div> : <SeriesChart caption={caption} maxPrice={Math.max(...included.map(week => week.mean_clp))}
      weeks={series.weeks.filter(week => week.week_start >= start && week.week_start <= end)} />}
  </>
}

function SeriesChart({ weeks, maxPrice, caption }: {
  weeks: PriceSeries['weeks']; maxPrice: number; caption: string
}) {
  return <>
    <div aria-hidden="true">
      <small>{pesos.format(maxPrice)}</small>
      <div className="series-chart">
        {weeks.map(({ week_start, observation }) => <div key={week_start}
          title={`${formatDate(week_start)} · ${observation ? pesos.format(observation.mean_clp) : 'Sin observación'}`}>
          {observation && <span style={{ height: `${observation.mean_clp / maxPrice * 100}%` }} />}
        </div>)}
      </div>
      <div className="row series-dates"><small>{formatDate(weeks[0].week_start)}</small>
        <small>{formatDate(weeks[weeks.length - 1].week_start)}</small>
      </div>
      {weeks.some(week => !week.observation) && <small>Columnas vacías · Sin observación</small>}
    </div>
    <details className="series-table">
      <summary>Ver tabla semanal</summary>
      <table>
        <caption>{caption}</caption>
        <thead><tr><th scope="col">Período</th><th scope="col">Promedio</th></tr></thead>
        <tbody>{weeks.map(({ week_start, observation }) => <tr key={week_start}>
          <th scope="row">{observation ? formatPeriod(week_start, observation.week_end) :
            formatDate(week_start)}</th>
          <td>{observation ? pesos.format(observation.mean_clp) : 'Sin observación'}</td>
        </tr>)}</tbody>
      </table>
    </details>
  </>
}

export function PriceEvolution({ product, week, online }: { product: Product; week: string; online: boolean }) {
  const [open, setOpen] = useState(false)
  const [channel, setChannel] = useState(product.quotes[0].channel)
  const { region_id, sector, category, description, unit, quotes } = product
  const start = new Date(week)
  start.setUTCDate(start.getUTCDate() - 51 * 7)
  const query = new URLSearchParams({
    region_id: String(region_id), sector, category, description, unit, channel,
    start: start.toISOString().slice(0, 10), end: week,
  }).toString()

  return <div className="price-evolution">
    <button className="light" aria-expanded={open} onClick={() => setOpen(!open)}>Evolución semanal</button>
    {open && (online ? <>
      {quotes.length > 1 && <label className="series-channel">Canal de la serie
        <select value={channel} onChange={e => setChannel(e.target.value)}>
          {quotes.map(quote => <option key={quote.channel}>{quote.channel}</option>)}
        </select>
      </label>}
      <SeriesResult key={query} query={query} unit={unit} channel={channel} />
    </> : <p role="status">Conéctate al catálogo para consultar la evolución de precios.</p>)}
  </div>
}
