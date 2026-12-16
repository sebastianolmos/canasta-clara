import { useEffect, useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import { dates, get, initial, pageSize, pesos, RateLimitError, regions, sameZone, samplePage,
  type Catalog, type Coverage, type Product, type Zone } from './api'
import type { Add } from './List'
import { catalogEntry } from './basket'
import { PriceEvolution } from './PriceEvolution'

const unique = (values: string[]) => [...new Set(values)]

interface CatalogActions { add: Add; context?: Zone; back: (zone: Zone) => void }
const place = ({ region_id, sector }: Pick<Zone, 'region_id' | 'sector'>) => `${regions[region_id]} · ${sector}`

function Details({ product, week, online, add, context, back }: CatalogActions & {
  product: Product; week: string; online: boolean
}) {
  const [added, setAdded] = useState('')
  const conflict = context && !sameZone({ ...product, week }, context)
  return <div className="details">
    <strong>{product.category} · {product.amount} {product.measure === 'unit' ? 'unidades' : product.measure}</strong>
    <small>ODEPA · {place(product)} · {dates.formatRange(new Date(week), new Date(product.quotes[0].week_end))}</small>
    <small>{product.kg_co2e_per_kg != null ?
      `Referencia global por categoría · ${product.kg_co2e_per_kg} kg CO₂e/kg (Poore y Nemecek, vía OWID)` :
      'Sin factor ambiental disponible'}</small>
    {product.measure === 'g' && product.kg_co2e_per_kg != null && <small>
      {(product.amount * product.kg_co2e_per_kg / 1000).toLocaleString('es-CL', { maximumFractionDigits: 4 })} kg CO₂e por presentación, sin transporte</small>}
    {conflict && <div className="choice">
      <p>Para agregar una referencia ODEPA, usa la misma región, sector y semana de tu lista.</p>
      <small>{place(context)} · Semana del {dates.format(new Date(context.week))}</small>
      <button className="light" onClick={() => back(context)}>Volver al contexto de mi lista</button>
    </div>}
    {product.quotes.map(quote => <div className="row quote" key={quote.channel}>
      <div><strong>{quote.channel} · {pesos.format(quote.mean_clp)}</strong>
        <small>Rango observado · {pesos.format(quote.low)} a {pesos.format(quote.high)}</small>
      </div>
      <button aria-label={`Agregar de ${quote.channel}`} disabled={conflict}
        onClick={() => {
          add(catalogEntry(week, product, quote))
          setAdded(quote.channel)
        }}>Agregar</button>
    </div>)}
    {added && <small role="status">Agregado a tu lista · {added}</small>}
    <PriceEvolution product={product} week={week} online={online} />
  </div>
}

interface Filters { region: number; sector: string; week: string; channel: string; q: string; page: number }

function Results({ filters, online, change, ...actions }: CatalogActions & {
  filters: Filters; online: boolean; change: (page: number) => void
}) {
  const { region, sector, week, channel, q, page } = filters
  const [data, setData] = useState<Catalog>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [open, setOpen] = useState('')
  const allRegions = region === 0
  const params = new URLSearchParams({
    region_id: String(region), week, channel, q, page: String(page), size: String(pageSize),
  }).toString()
  const query = allRegions ? params : `${params}&${new URLSearchParams({ sector })}`

  useEffect(() => {
    if (!online) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      get<Catalog>(`catalog?${query}`, controller.signal).then(setData).catch(err => {
        if (!controller.signal.aborted) {
          setError(err instanceof RateLimitError ? err.message : 'No pudimos actualizar los precios.')
        }
      })
    }, 200)
    return () => { clearTimeout(timer); controller.abort() }
  }, [online, query, retry])

  const isSample = (allRegions || (region === initial.region_id && sector === initial.sector)) && week === initial.week &&
    ['', 'Feria libre', 'Supermercado'].includes(channel)
  const catalog = data ?? (isSample ? samplePage(q, channel, page) : undefined)
  const pages = Math.ceil((catalog?.total ?? 0) / pageSize)

  return <>
    {error && <div role="alert">{error}
      <button className="light" onClick={() => { setRetry(retry + 1); setError('') }}>Reintentar</button>
    </div>}
    {!data && isSample && <p role="status">Muestra local · RM Centro · 7–11 dic 2026</p>}
    {!catalog ? !error && <p role="status">{online ? 'Buscando…' : 'La muestra solo cubre RM Centro.'}</p> : <>
      <div className="summary">
        <h2>{catalog.total} {catalog.total === 1 ? 'presentación' : 'presentaciones'}</h2>
        <span>ODEPA · CLP</span>
      </div>
      {!catalog.total && <p>Sin resultados para estos filtros. {channel ? 'Prueba otro nombre, semana o canal.' :
        'Prueba otro nombre, semana o elige un solo canal.'}</p>}
      {catalog.total > 0 && <div className="prices">
        <div className="columns heading">
          <span>Producto</span>
          {channel ? <span>{channel}</span> : <><span>Feria libre</span><span>Supermercado</span></>}
        </div>
        {catalog.items.map(item => {
          const id = JSON.stringify([item.region_id, item.sector, item.id])
          const [name, ...details] = item.description.split('|')
          return <div key={id}>
            <button className="columns product" aria-expanded={open === id}
              onClick={() => setOpen(open === id ? '' : id)}>
              <span><ChevronDown size={16} /> {name}
                <small>{[...details.filter(d => d !== 'Sin especificar'), item.unit.replace('$/', 'por ')].join(' · ')}</small>
                <small>{item.measure === 'g' && item.kg_co2e_per_kg != null ? 'Con factor ambiental' : 'Sin factor ambiental'}</small>
                {allRegions && <small>{place(item)}</small>}
              </span>
              {item.quotes.map(quote => <span key={quote.channel}>{pesos.format(quote.mean_clp)}</span>)}
            </button>
            {open === id && <Details product={item} week={week} online={online} {...actions} />}
          </div>
        })}
      </div>}
      {pages > 1 && <div className="row pagination">
        <button className="light" disabled={page === 1} onClick={() => change(page - 1)}>Anterior</button>
        {page} de {pages}
        <button className="light" disabled={page === pages} onClick={() => change(page + 1)}>Siguiente</button>
      </div>}
    </>}
  </>
}

export function PriceTable({ expanded, regionField, markets, online, region, target, ...actions }: CatalogActions & {
  expanded: boolean; regionField: React.ReactNode; markets: Coverage[]; online: boolean; region: number; target?: Zone
}) {
  const [selection, select] = useState({ sector: target?.sector ?? initial.sector, week: target?.week ?? initial.week, channel: '' })
  const [q, setQ] = useState('')
  const [pagination, setPagination] = useState({ online, page: 1 })
  const page = pagination.online === online ? pagination.page : 1
  const setPage = (page: number) => setPagination({ online, page })
  const allRegions = region === 0
  if (!markets.length) return <>{regionField}<p role="status">{online ?
    `Sin precios ODEPA ${allRegions ? 'para el catálogo cargado.' : 'en esta región para el catálogo cargado.'}` :
    'La muestra solo cubre RM Centro.'} Usa «Ingreso manual» o selecciona otra región.</p></>
  const sectors = unique([...markets.map(m => m.sector), ...(target ? [target.sector] : [])])
  const sector = allRegions ? '' : sectors.includes(selection.sector) ? selection.sector : sectors[0]
  const sources = allRegions ? markets : markets.filter(m => m.sector === sector)
  const weeks = unique(sources.flatMap(m => m.weeks)).sort().reverse()
  if (target?.sector === sector && !weeks.includes(target.week)) weeks.push(target.week)
  const week = weeks.includes(selection.week) ? selection.week : weeks[0]
  const weeklyMarkets = sources.filter(m => m.weeks.includes(week))
  const channels = unique(weeklyMarkets.map(m => m.channel))
  const supermarketZones = new Set(weeklyMarkets.filter(m => m.channel === 'Supermercado').map(place))
  if (weeklyMarkets.some(m => m.channel === 'Feria libre' && supermarketZones.has(place(m)))) channels.unshift('')
  const channel = channels.includes(selection.channel) ? selection.channel : channels[0] ?? ''
  const filters = { region, sector, week, channel, q, page }
  const regionCount = new Set(weeklyMarkets.map(m => m.region_id)).size

  return <>
    <details className="filter-panel" open={expanded}>
      <summary>Ajustar filtros
        <small>{allRegions ? 'Todas las regiones' : `${region === 13 ? 'RM' : regions[region]} ${sector}`} · {dates.format(new Date(week))} · {channel || 'Feria y supermercado'}</small>
      </summary>
      {regionField}
      <div className="filters">
        <label>Sector<select value={sector} disabled={allRegions} onChange={e => {
          select({ sector: e.target.value, week: '', channel: '' }); setPage(1)
        }}>{allRegions ? <option value="">Todos los sectores</option> :
          sectors.map(value => <option key={value}>{value}</option>)}</select></label>
        <label>Semana del<select value={week} onChange={e => {
          select({ sector, week: e.target.value, channel }); setPage(1)
        }}>{weeks.map(value => <option value={value} key={value}>{dates.format(new Date(value))}</option>)}</select></label>
        <label>Canal<select value={channel} disabled={!channels.length} onChange={e => {
          select({ sector, week, channel: e.target.value }); setPage(1)
        }}>{channels.map(value => <option value={value} key={value}>{value || 'Feria y supermercado'}</option>)}</select></label>
      </div>
      {allRegions && online && <small>Cobertura ODEPA de esta semana · {regionCount} {regionCount === 1 ? 'región' : 'regiones'} con observaciones</small>}
    </details>
    <label className="search"><Search size={19} />
      <input type="search" aria-label="Buscar alimento" placeholder="Buscar alimento o variedad" maxLength={80}
        value={q} onChange={event => { setQ(event.target.value); setPage(1) }} />
    </label>
    {channels.length ? <Results key={JSON.stringify([filters, online])} filters={filters} online={online} change={setPage} {...actions} /> :
      <p role="status">Sin observaciones en este sector y semana.</p>}
  </>
}
