import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, ShoppingBasket, ListChecks } from 'lucide-react'
import '@fontsource-variable/dm-sans/index.css'
import './styles.css'
import { apiUnreachable, get, initial, RateLimitError, regions, sampleCoverage, type Coverage, type Zone } from './api'
import { PriceTable } from './PriceTable'
import { Barcode, Manual } from './Personal'
import { ShoppingList, useList } from './List'
import { HistoryPanel } from './HistoryPanel'
import { useHistory } from './history'
import { UpdateNotice } from './UpdateNotice'

function Help() {
  const dialog = useRef<HTMLDialogElement>(null)
  return <>
    <button className="light help" aria-haspopup="dialog"
      onClick={() => dialog.current?.showModal()}>Cómo usar</button>
    <dialog ref={dialog} aria-labelledby="help-title">
      <div className="row">
        <h2 id="help-title">Cómo usar Canasta Clara</h2>
        <button className="light" onClick={() => dialog.current?.close()}>Cerrar</button>
      </div>
      <p>Compara precios y arma una lista que se ajuste a tu presupuesto.</p>
      <ol>
        <li>En <strong>Mi lista</strong>, elige <strong>Usar canasta de ejemplo</strong> para probar con papa, tomate y manzana. La opción aparece cuando la lista está vacía.</li>
        <li>Ingresa <strong>4300</strong> como presupuesto en pesos y pulsa <strong>Comparar canastas</strong>. Solo se cambian alimentos si lo autorizas.</li>
        <li>Revisa el total y el ahorro. Elige <strong>Aceptar propuesta</strong> para actualizar tu lista o <strong>Conservar original</strong> para dejarla como está.</li>
        <li>Activa <strong>Modo supermercado</strong> y marca cada producto a medida que compras.</li>
      </ol>
      <p>ODEPA informa promedios por semana, zona y canal de venta. El precio en tu local puede variar. Un precio ausente no equivale a $0.</p>
      <p>Open Food Facts ayuda a identificar productos por código de barras. Los precios que ingresas en tu lista se guardan solo en este navegador. Si el servidor admite aportes, puedes consultar referencias regionales y compartir un precio por separado con tu autorización.</p>
      <p>Guarda una simulación para revisarla después. Cuando hayas comprado una propuesta aceptada, confírmala en <strong>Historial</strong> para incluirla en tus totales.</p>
    </dialog>
  </>
}

function App() {
  const list = useList()
  const history = useHistory()
  const [region, setRegion] = useState(initial.region_id)
  const [allRegions, setAllRegions] = useState(false)
  const [target, setTarget] = useState<{ zone?: Zone; revision: number }>({ revision: 0 })
  const [tab, setTab] = useState('Catálogo')
  const [markets, setMarkets] = useState<Coverage[]>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [connected, setConnected] = useState(() => navigator.onLine)
  const regionSelect = useRef<HTMLSelectElement>(null)

  useEffect(() => {
    function retry() {
      setMarkets(undefined)
      setError('')
      setAttempt(previous => previous + 1)
    }
    function connectionChanged() {
      setConnected(navigator.onLine)
      retry()
    }
    const listeners = new AbortController()
    const { signal } = listeners
    window.addEventListener('online', connectionChanged, { signal })
    window.addEventListener('offline', connectionChanged, { signal })
    if (markets) window.addEventListener(apiUnreachable, retry, { signal })
    return () => listeners.abort()
  }, [markets])

  useEffect(() => {
    if (!connected) return
    const controller = new AbortController()
    let timer: number
    async function connect(remaining: number) {
      try {
        const data = await get<Coverage[]>('coverage', controller.signal)
        if (!controller.signal.aborted) setMarkets(data)
      } catch (err) {
        if (controller.signal.aborted) return
        if (err instanceof RateLimitError) setError(err.message)
        else if (remaining) timer = window.setTimeout(() => connect(remaining - 1), 3000)
        else setError('Servidor no disponible.')
      }
    }
    connect(5)
    return () => { clearTimeout(timer); controller.abort() }
  }, [attempt, connected])

  const count = list.lines.reduce((n, item) => n + item.count, 0)
  const available = connected && !!markets
  const catalogRegion = allRegions ? 0 : region
  const context = list.lines.find(line => line.source && line.price === undefined)?.source

  function returnToContext(zone: Zone) {
    setRegion(zone.region_id)
    setAllRegions(false)
    setTarget(prev => ({ zone, revision: prev.revision + 1 }))
    regionSelect.current?.focus()
  }
  return <>
    <header>
      <div className="brand"><ShoppingBasket size={34} />Canasta Clara</div>
      <a href="#historial" className="history-link">Historial</a>
      <Help />
      <a href="#lista" className="list-link" aria-live="polite"><ListChecks size={18} />Mi lista ({count})</a>
    </header>
    <main>
      <div className="workspace">
        <section>
          <h1>Precios semanales</h1>
          <p>Compara precios promedio y arma tu lista de compras.</p>
          <UpdateNotice />
          <div role="status">{!connected ?
            'Sin conexión. Puedes editar y marcar tu lista. Consultar el catálogo completo, comparar canastas, buscar códigos y compartir precios requiere conexión al servidor.' :
            available ? 'Servidor disponible.' : error ?
            <>{error} <button className="light" onClick={() => {
              setAttempt(previous => previous + 1); setError('')
            }}>Reintentar</button></> : 'Conectando al catálogo… Puedes editar tu lista.'}</div>
          <label>Región
            <select ref={regionSelect} value={tab === 'Catálogo' ? catalogRegion : region} onChange={e => {
              const selected = Number(e.target.value)
              setAllRegions(selected === 0)
              if (selected) setRegion(selected)
              setTarget(prev => ({ revision: prev.revision + 1 }))
            }}>
              {tab === 'Catálogo' && <option value={0}>Todas las regiones</option>}
              {regions.map((name, id) => name && <option key={name} value={id}>{name}</option>)}
            </select>
          </label>
          <nav aria-label="Agregar productos">
            {['Catálogo', 'Código de barras', 'Ingreso manual'].map(value =>
              <button key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>{value}</button>)}
          </nav>
          {tab === 'Catálogo' ?
            <PriceTable key={target.revision} region={catalogRegion} target={target.zone}
              markets={(markets ?? sampleCoverage).filter(m => allRegions || m.region_id === region)}
              online={available} add={list.add} context={context} back={returnToContext} /> :
            tab === 'Código de barras' ? available ?
              <Barcode regionId={region} region={regions[region]} add={list.add} /> : <>
                <p>Consultar códigos y compartir precios requiere conexión al servidor.</p>
                <Manual region={regions[region]} add={list.add} />
              </> :
              <Manual region={regions[region]} add={list.add} />}
          <footer>
            <a href="https://datos.odepa.gob.cl/dataset/precios-consumidor">Datos de ODEPA <ArrowUpRight size={15} /></a>
            <small>Los promedios históricos pueden diferir del precio en cada local.</small>
          </footer>
        </section>
        <ShoppingList {...list} available={available} record={history.save} records={history.records} />
      </div>
      <HistoryPanel {...history} />
    </main>
    <footer className="credit">Desarrollado por <a href="https://solmos.dev">Sebastian Olmos</a></footer>
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
