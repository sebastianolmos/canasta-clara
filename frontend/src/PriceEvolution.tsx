import { useEffect, useState } from 'react'
import { dates, get, pesos, type Product } from './api'

interface SeasonalWeek {
  iso_week: number
  reference_monday: string
  median_clp: number
  below_annual_percent: number
  observations: number
  years: number[]
}

interface Seasonality {
  status: 'insufficient_data' | 'no_relevant_difference' | 'seasonal_pattern'
  min_comparable_weeks: number
  min_years_per_week: number
  observations: number
  comparable_weeks: number
  years: number[]
  annual_median_clp: number | null
  reference_iso_week: number
  reference_median_clp: number | null
  cheapest_weeks: SeasonalWeek[]
}

interface PriceSeries {
  source: string
  weeks: {
    week_start: string
    observation: { week_end: string; mean_clp: number } | null
  }[]
  seasonality?: Seasonality
}

const dayMonth = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const formatDate = (date: string) => dates.format(new Date(date))
const formatDayMonth = (date: string) => dayMonth.format(new Date(date))
const formatPeriod = (start: string, end: string) => dates.formatRange(new Date(start), new Date(end))

function SeasonalGuidance({ seasonality }: { seasonality: Seasonality }) {
  const {
    status, min_comparable_weeks, min_years_per_week, observations, comparable_weeks,
    years, annual_median_clp, reference_iso_week, reference_median_clp, cheapest_weeks,
  } = seasonality
  const yearsLabel = !years.length ? 'Sin años observados' :
    years.length === 1 ? `Año ${years[0]}` : `Años ${years.join(', ')}`

  return <div className="seasonality">
    <strong>Orientación estacional</strong>
    <small>{yearsLabel} · {observations} {observations === 1 ? 'observación' : 'observaciones'} ·
      {' '}{comparable_weeks} {comparable_weeks === 1 ? 'semana comparable' : 'semanas comparables'}</small>
    {status === 'insufficient_data' ? <>
      <p>Cobertura histórica insuficiente para comparar períodos equivalentes entre años.</p>
      <small>Se requieren al menos {min_comparable_weeks} semanas equivalentes con datos en {min_years_per_week} o
        {' '}más años. Sin evidencia suficiente para postergar la compra ni sugerir otra fecha.</small>
    </> : <>
      <p>Mediana anual {pesos.format(annual_median_clp!)}
        {reference_median_clp !== null &&
          ` · Semana consultada (semana ${reference_iso_week}): mediana ${pesos.format(reference_median_clp)}`}</p>
      {status === 'no_relevant_difference' ? <small>
        Sin diferencias estacionales relevantes entre semanas equivalentes. El historial no muestra un patrón
        {' '}repetido de ahorro para postergar la compra.
      </small> : <>
        <small>Semanas históricamente más económicas (patrón repetido):</small>
        <ul>
          {cheapest_weeks.map(week => <li key={week.iso_week}>
            <strong>Semana {week.iso_week} (ref. {formatDayMonth(week.reference_monday)}) ·
              {' '}Mediana {pesos.format(week.median_clp)}</strong>
            <small>{week.below_annual_percent} % bajo la mediana anual · {week.observations}
              {' '}{week.observations === 1 ? 'observación' : 'observaciones'} ({week.years.join(', ')})</small>
          </li>)}
        </ul>
      </>}
      <small>Orientación estacional con medianas nominales de ODEPA para esta presentación, zona y canal. Los ciclos
        {' '}pasados no garantizan precios ni disponibilidad futura.</small>
    </>}
  </div>
}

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
    <small>Gráfico de las últimas 52 semanas. La orientación estacional considera hasta cinco años.</small>
    <CoveredSeries series={result} caption={`${result.source} · ${channel} · ${unit.replace('$/', 'CLP por ')}`} />
    {result.seasonality && <SeasonalGuidance seasonality={result.seasonality} />}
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
    <small>Mínimo {pesos.format(Math.min(...included.map(w => w.mean_clp)))} · Máximo {pesos.format(Math.max(...included.map(w => w.mean_clp)))}
      {' '}· Promedio {pesos.format(included.reduce((sum,w) => sum + w.mean_clp, 0) / included.length)}</small>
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
  const [cursor, setCursor] = useState(0)
  const index = Math.min(cursor, weeks.length - 1)
  const point = weeks[index]
  const label = formatDate(point.week_start) + ' · ' + (point.observation ? pesos.format(point.observation.mean_clp) : 'Sin observación')
  return <>
    <label>Consultar semana · {label}
      <input type="range" min={0} max={weeks.length - 1} value={index} aria-valuetext={label}
        onChange={e => setCursor(Number(e.target.value))} />
    </label>
    <div aria-hidden="true">
      <small>{pesos.format(maxPrice)}</small>
      <div className="series-chart">
        {weeks.map(({ week_start, observation }, i) => <div key={week_start}
          style={{ background: i === index ? '#ffe7ab' : undefined }} onClick={() => setCursor(i)}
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
    <button aria-expanded={open} onClick={() => setOpen(!open)}>Evolución semanal</button>
    {open && (online ? <>
      {quotes.length > 1 && <small>Semana del {formatDate(week)} · {unit} · {quotes.filter(q => q.week_end === quotes[0].week_end)
        .map(q => q.channel + ' ' + pesos.format(q.mean_clp)).join(' · ')}</small>}
      {quotes.length > 1 && <label className="series-channel">Canal de la serie
        <select value={channel} onChange={e => setChannel(e.target.value)}>
          {quotes.map(quote => <option key={quote.channel}>{quote.channel}</option>)}
        </select>
      </label>}
      <SeriesResult key={query} query={query} unit={unit} channel={channel} />
    </> : <p role="status">Conéctate al catálogo para consultar la evolución de precios.</p>)}
  </div>
}
