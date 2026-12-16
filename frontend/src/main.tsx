import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { ArrowUpRight, ShoppingBasket } from 'lucide-react'
import '@fontsource-variable/dm-sans/index.css'
import './styles.css'
import { getCatalog, type Catalog } from './api'
import { PriceTable } from './PriceTable'

function App() {
  const [catalog, setCatalog] = useState<Catalog>()
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    getCatalog(controller.signal).then(setCatalog).catch(() => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => controller.abort()
  }, [attempt])

  return <>
    <header>
      <div className="brand"><ShoppingBasket size={34} />Canasta Clara</div>
      <a href="https://datos.odepa.gob.cl/dataset/precios-consumidor">
        Datos de ODEPA <ArrowUpRight size={17} />
      </a>
    </header>
    <main>
      <section className="intro">
        <h1>Precios semanales</h1>
        <p>Compara los precios promedio de feria libre y supermercado.</p>
      </section>
      {catalog ? <PriceTable catalog={catalog} /> : failed ?
        <div role="alert">
          <p>No pudimos consultar los precios. Si acabas de iniciar la aplicación, espera unos segundos.</p>
          <button onClick={() => { setFailed(false); setAttempt(attempt + 1) }}>Reintentar</button>
        </div>
        : <p role="status">Consultando precios…</p>}
    </main>
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
