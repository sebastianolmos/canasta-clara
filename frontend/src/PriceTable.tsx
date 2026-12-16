import { useEffect, useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import { dates, get, initial, pageSize, pesos, RateLimitError, regions, samplePage,
  type Catalog, type Coverage, type Product } from './api'
import type { Add } from './List'
import { catalogEntry } from './basket'

const unique = (values: string[]) => [...new Set(values)]

function Details({ product, place, filters, add }: {
  product: Product; place: string; filters: Filters; add: Add
}) {
  const { region, sector, week } = filters
  return <div className="details">
    <strong>{product.category} · {product.amount} {product.measure === 'unit' ? 'unidades' : product.measure}</strong>
    <small>ODEPA · {place} · {dates.formatRange(new Date(week), new Date(product.quotes[0].week_end))}</small>
    <small>{product.kg_co2e_per_kg != null ?
      `Referencia global por categoría · ${product.kg_co2e_per_kg} kg CO₂e/kg (Poore y Nemecek, vía OWID)` :
      'Sin factor ambiental disponible'}</small>
    {product.quotes.map(quote => <div className="row quote" key={quote.channel}>
      <div><strong>{quote.channel} · {pesos.format(quote.mean_clp)}</strong>
        <small>Rango observado · {pesos.format(quote.low)} a {pesos.format(quote.high)}</small>
      </div>
      <button aria-label={`Agregar de ${quote.channel}`} onClick={() =>
        add(catalogEntry({ region_id: region, sector, week }, product, quote))}>Agregar</button>
    </div>)}
  </div>
}

interface Filters { region: number; sector: string; week: string; channel: string; q: string; page: number }

function Results({ filters, online, add, change }: {
  filters: Filters; online: boolean; add: Add; change: (page: number) => void
}) {
  const { region, sector, week, channel, q, page } = filters
  const [data, setData] = useState<Catalog>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [open, setOpen] = useState('')
  const params = new URLSearchParams({
    region_id: String(region), sector, week, channel, q, page: String(page), size: String(pageSize),
  }).toString()

  useEffect(() => {
    if (!online) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      get<Catalog>(`catalog?${params}`, controller.signal).then(setData).catch(err => {
        if (!controller.signal.aborted) {
          setError(err instanceof RateLimitError ? err.message : 'No pudimos actualizar los precios.')
        }
      })
    }, 200)
    return () => { clearTimeout(timer); controller.abort() }
  }, [online, params, retry])

  const isSample = region === initial.region_id && sector === initial.sector && week === initial.week &&
    ['', 'Feria libre', 'Supermercado'].includes(channel)
  const catalog = data ?? (isSample ? samplePage(q, channel, page) : undefined)
  const place = `${regions[region]} · ${sector}`
  const pages = Math.ceil((catalog?.total ?? 0) / pageSize)

  return <>
    {error && <div role="alert">{error}
      <button className="light" onClick={() => { setRetry(retry + 1); setError('') }}>Reintentar</button>
    </div>}
    {!data && isSample && <p role="status">Muestra local · RM Centro · 7–11 dic 2026</p>}
    {!catalog ? !error && <p role="status">Buscando…</p> : <>
      <div className="summary">
        <h2>{catalog.total} {catalog.total === 1 ? 'presentación' : 'presentaciones'}</h2>
        <span>ODEPA · CLP</span>
      </div>
      {!catalog.total && <p>Sin resultados. Prueba otro nombre o elige un solo canal.</p>}
      {catalog.total > 0 && <div className="prices">
        <div className="columns heading">
          <span>Producto</span>
          {channel ? <span>{channel}</span> : <><span>Feria libre</span><span>Supermercado</span></>}
        </div>
        {catalog.items.map(item => {
          const id = JSON.stringify([item.category, item.description, item.unit])
          const [name, ...details] = item.description.split('|')
          return <div key={id}>
            <button className="columns product" aria-expanded={open === id}
              onClick={() => setOpen(open === id ? '' : id)}>
              <span><ChevronDown size={16} /> {name}
                <small>{[...details.filter(d => d !== 'Sin especificar'), item.unit.replace('$/', 'por ')].join(' · ')}</small>
              </span>
              {item.quotes.map(quote => <span key={quote.channel}>{pesos.format(quote.mean_clp)}</span>)}
            </button>
            {open === id && <Details product={item} place={place} filters={filters} add={add} />}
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

export function PriceTable({ markets, online, add }: {
  markets: Coverage[]; online: boolean; add: Add
}) {
  const [selection, select] = useState({ sector: initial.sector, week: initial.week, channel: '' })
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const sectors = unique(markets.map(m => m.sector))
  if (!markets.length) return <p role="status">{online ?
    'Sin precios ODEPA en esta región para el catálogo cargado.' :
    'La muestra solo cubre RM Centro.'} Usa «Ingreso manual» o selecciona otra región.</p>
  const sector = sectors.includes(selection.sector) ? selection.sector : sectors[0]
  const sources = markets.filter(m => m.sector === sector)
  const weeks = unique(sources.flatMap(m => m.weeks)).sort().reverse()
  const week = weeks.includes(selection.week) ? selection.week : weeks[0]
  const channels = sources.filter(m => m.weeks.includes(week)).map(m => m.channel)
  if (channels.includes('Feria libre') && channels.includes('Supermercado')) channels.unshift('')
  const channel = channels.includes(selection.channel) ? selection.channel : channels[0]
  const filters = { region: markets[0].region_id, sector, week, channel, q, page }

  return <>
    <div className="filters">
      <label>Sector<select value={sector} onChange={e => {
        select({ sector: e.target.value, week: '', channel: '' }); setPage(1)
      }}>{sectors.map(value => <option key={value}>{value}</option>)}</select></label>
      <label>Semana del<select value={week} onChange={e => {
        select({ sector, week: e.target.value, channel }); setPage(1)
      }}>{weeks.map(value => <option value={value} key={value}>{dates.format(new Date(value))}</option>)}</select></label>
      <label>Canal<select value={channel} onChange={e => {
        select({ sector, week, channel: e.target.value }); setPage(1)
      }}>{channels.map(value => <option value={value} key={value}>{value || 'Feria y supermercado'}</option>)}</select></label>
    </div>
    <label className="search"><Search size={19} />
      <input type="search" aria-label="Buscar alimento" placeholder="Buscar alimento o variedad" maxLength={80}
        value={q} onChange={event => { setQ(event.target.value); setPage(1) }} />
    </label>
    <Results key={JSON.stringify(filters)} filters={filters} online={online} add={add} change={setPage} />
  </>
}
