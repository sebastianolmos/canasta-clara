import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, ShoppingBasket, History, ListChecks } from 'lucide-react'
import '@fontsource-variable/dm-sans/index.css'
import './styles.css'
import { apiUnreachable, pesos, get, initial, RateLimitError, regions, sampleCoverage, type Coverage, type Zone } from './api'
import { PriceTable } from './PriceTable'
import { Barcode, Manual } from './Personal'
import { listSummary, ShoppingList, useList } from './List'
import { HistoryPanel } from './HistoryPanel'
import { useHistory } from './history'
import { UpdateNotice } from './UpdateNotice'

function Introduction({ available }: { available: boolean }) {
  const guide = useRef<HTMLDialogElement>(null)
  const [demo, setDemo] = useState(false)
  const start = useRef<HTMLButtonElement>(null)
  function begin() {
    guide.current?.close()
    setDemo(true)
  }
  return <>
    <h1>Optimiza tu lista de compras</h1>
    <p>Compara precios de ferias y supermercados en Chile, encuentra alternativas dentro de tu presupuesto y descubre cómo cambia tu huella ambiental.</p>
    <small>Precios de referencia de ODEPA. No realizamos ventas ni pedidos.</small>
    <div className="intro">
      <button ref={start} onClick={begin}>Probar con un ejemplo</button>
      <button className="light" aria-haspopup="dialog" onClick={() => guide.current?.showModal()}>Cómo funciona</button>
    </div>
    <dialog ref={guide} aria-labelledby="help-title">
      <div className="row pinned">
        <h2 id="help-title">Prueba Canasta Clara en un minuto</h2>
        <button className="light" onClick={() => guide.current?.close()}>Cerrar</button>
      </div>
      <ol>
        <li>Abre el ejemplo de papa, tomate y manzana con $4.300.</li>
        <li>En las opciones de la manzana, permite el cambio a plátano y pulsa «Optimizar mi lista» con conexión.</li>
        <li>Compara Menor precio con Equilibrado. Aplica los cambios o mantén la lista y sal del ejemplo.</li>
      </ol>
      <button onClick={begin}>Probar con un ejemplo</button>
      <details><summary>Buscar y agregar productos</summary>
        ODEPA publica promedios por región, sector, semana y canal. Ajusta los filtros, busca un alimento y abre su fila para elegir dónde comprar.
        Con un código de barras, Open Food Facts identifica la etiqueta. Usa Ingreso manual para crear un producto privado.
      </details>
      <details><summary>Definir presupuesto y permisos</summary>
        Indica tu máximo en pesos. Los precios personales y colaborativos quedan fijos y se descuentan una vez.
        En Opciones puedes fijar producto y canal o permitir una sustitución compatible.
        Menor precio prioriza el costo, Menor huella las emisiones y Preferir feria libre el canal.
        Equilibrado combina economía (50 %), ambiente (30 %) y feria (20 %).
      </details>
      <details><summary>Leer la comparación y la huella</summary>
        La línea base es tu lista original. Pagar menos produce ahorro y pagar más, costo adicional.
        El saldo es lo que queda del presupuesto. El ranking ordena cada producto por prioridad, mientras la propuesta considera toda la lista.
        Los kg de CO₂ equivalente estiman emisiones por categoría sin transporte. La cobertura cuenta líneas con factor ambiental.
        Compara solo líneas con datos en ambas opciones.
      </details>
      <details><summary>Consultar evolución y estacionalidad</summary>
        Abre la evolución en la ficha para revisar el gráfico y la tabla. La mediana es el valor central de las observaciones ordenadas.
        La estacionalidad describe patrones históricos de semanas equivalentes. Los períodos sin datos no son precios cero ni predicciones.
      </details>
      <details><summary>Marcar productos y registrar una compra</summary>
        Guarda una comparación para revisarla o aplica los cambios. Marca los productos mientras compras.
        En Historial, revisa las referencias de la propuesta aplicada y registra la compra realizada, incluso si faltan marcas.
        Deshacer registro retira la compra de los totales y conserva la propuesta.
      </details>
      <details><summary>Privacidad y uso sin conexión</summary>
        La lista y el historial quedan en este navegador. Si hay aportes disponibles, compartir un precio regional requiere consentimiento separado.
        Tras la primera carga completa puedes editar, marcar y revisar el historial sin red. Comparar, consultar códigos y acceder al catálogo completo requiere conexión.
      </details>
    </dialog>
    {demo && <Example available={available} exit={() => { setDemo(false); start.current?.focus() }} />}
  </>
}

function Example({ available, exit }: { available: boolean; exit: () => void }) {
  const list = useList(true)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} aria-label="Simulación temporal" onClose={exit}>
    <div className="row pinned"><h2>Simulación temporal</h2>
      <button className="light" onClick={() => dialog.current?.close()}>Salir del ejemplo</button>
    </div>
    <p>RM Centro · 7 dic 2026. Prueba con $4.300 y permite el cambio de manzana a plátano para comparar Menor precio y Equilibrado. Al salir se descartan los cambios.</p>
    <ShoppingList {...list} demo available={available} records={[]} record={() => false} />
  </dialog>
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
    requestAnimationFrame(() => regionSelect.current?.focus())
  }
  const regionField = <label>Región
    <select ref={regionSelect} value={tab === 'Catálogo' ? catalogRegion : region} onChange={e => {
      const selected = Number(e.target.value)
      setAllRegions(selected === 0)
      if (selected) setRegion(selected)
      requestAnimationFrame(() => regionSelect.current?.focus())
      setTarget(prev => ({ revision: prev.revision + 1 }))
    }}>
      {tab === 'Catálogo' && <option value={0}>Todas las regiones</option>}
      {regions.map((name, id) => name && <option key={name} value={id}>{name}</option>)}
    </select>
  </label>
  const { subtotal, pending } = listSummary(list.lines)
  return <>
    <header id="catalogo" tabIndex={-1}>
      <div className="brand"><ShoppingBasket size={34} />Canasta Clara</div>
      <a href="#historial" className="history-link"><History size={18} />Historial</a>
    </header>
    <main>
      <div className="workspace">
        <section>
          <Introduction available={available} />
          {count > 0 && <a href="#lista" className="list-link" aria-live="polite">
            <ListChecks size={18} />{count} {count === 1 ? 'unidad' : 'unidades'} · {pending ? `${pending} sin precio` : pesos.format(subtotal)}
            <strong>Ver mi lista</strong>
          </a>}
          <UpdateNotice />
          <div role="status">{!connected ?
            'Sin conexión. Puedes editar y marcar tu lista. Consultar el catálogo completo, comparar canastas, buscar códigos y compartir precios requiere conexión al servidor.' :
            available ? null : error ?
            <>{error} <button className="light" onClick={() => {
              setAttempt(previous => previous + 1); setError('')
            }}>Reintentar</button></> : 'Conectando al catálogo… Puedes editar tu lista.'}</div>
          {tab !== 'Catálogo' && regionField}
          <nav aria-label="Agregar productos">
            {['Catálogo', 'Código de barras', 'Ingreso manual'].map(value =>
              <button key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>{value}</button>)}
          </nav>
          {tab === 'Catálogo' ?
            <PriceTable expanded={target.revision > 0}
              regionField={regionField} key={target.revision} region={catalogRegion} target={target.zone}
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
