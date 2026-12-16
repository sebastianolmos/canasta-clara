import { useEffect, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { get, pesos, regions } from './api'
import { footprint, example, type Source } from './basket'
import { Planner } from './Planner'
import type { useHistory } from './history'

export interface Entry {
  name: string
  unit: string
  origin: string
  reference?: number
  price?: number
  code?: string
  source?: Source
  community?: boolean
}
export type Add = (entry: Entry) => void
export interface Line extends Entry {
  id: string
  count: number
  locked?: boolean
  swap?: boolean
  targets?: string[]
  checked?: boolean
}

const key = 'canasta-clara.lista.v1'
const validPrice = (v: unknown) => v === undefined ||
  (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= 999999999)

function readList(): Line[] {
  const saved = JSON.parse(localStorage.getItem(key) ?? '[]')
  if (!Array.isArray(saved) || !saved.every(item => item &&
    typeof item.name === 'string' && typeof item.origin === 'string' && typeof item.unit === 'string' &&
    (item.community === undefined || typeof item.community === 'boolean') &&
    Number.isInteger(item.count) && item.count >= 1 && item.count <= 999 &&
    validPrice(item.reference) && validPrice(item.price))) throw new Error('Lista inválida')
  const lines = saved.map((line, index) => ({ ...line, id: line.id ?? `legacy-${index}` }))
  if (new Set(lines.map(line => line.id)).size !== lines.length) throw new Error('Identidad duplicada')
  return lines
}

export function useList(demo = false) {
  const [state, setState] = useState(() => {
    if (demo) return { lines: example(), failed: false }
    try { return { lines: readList(), failed: false } }
    catch { return { lines: [] as Line[], failed: true } }
  })

  const pending = useRef(0)
  const [conflict, setConflict] = useState<{ draft?: Line }>()

  useEffect(() => {
    if (demo) return
    function sync(event: Event) {
      if (event instanceof StorageEvent && event.key && event.key !== key) return
      if (pending.current) return
      try {
        const lines = readList()
        setState(prev => prev.failed ? prev : { lines, failed: false })
      } catch { setState(prev => ({ ...prev, failed: true })) }
    }
    window.addEventListener('storage', sync)
    window.addEventListener('pageshow', sync)
    window.addEventListener('online', sync)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('pageshow', sync)
      window.removeEventListener('online', sync)
    }
  }, [demo])

  function commit(change: (current: Line[]) => Line[] | undefined, draft?: Line) {
    // Keep controlled inputs responsive while another tab owns the write lock.
    const preview = change(state.lines) ?? state.lines
    setState({ ...state, lines: preview })
    if (demo) return Promise.resolve(true)
    pending.current++
    function write() {
      let lines = preview
      let failed = false
      let applied = true
      try {
        const current = readList()
        const next = change(current)
        if (state.failed) throw new Error('Sin sincronización')
        if (!next) {
          lines = current
          applied = false
          setConflict({ draft })
        } else {
          lines = next
          localStorage.setItem(key, JSON.stringify(lines))
        }
      } catch { failed = true }
      if (--pending.current === 0) setState({ lines, failed })
      return applied
    }
    return navigator.locks ? navigator.locks.request(key, write) : Promise.resolve(write())
  }

  function save(lines: Line[]) {
    return commit(current => JSON.stringify(current) === JSON.stringify(state.lines) ? lines : undefined)
  }

  function add(entry: Entry) {
    const id = crypto.randomUUID()
    void commit(current => {
      const lines = [...current]
      const index = lines.findIndex(line => line.name === entry.name && line.code === entry.code &&
        line.unit === entry.unit && line.origin === entry.origin && line.reference === entry.reference &&
        !!line.community === !!entry.community &&
        (entry.price === undefined || entry.price === line.price))
      if (index < 0 || lines[index].count === 999) lines.push({ ...entry, id, count: 1 })
      else lines[index] = { ...lines[index], source: entry.source, checked: false, count: lines[index].count + 1 }
      return lines
    })
  }

  function update(before: Line, changes?: Partial<Line>) {
    const draft = { ...before, ...changes }
    void commit(current => {
      const latest = current.find(line => line.id === before.id)
      if (!changes) {
        if (latest && JSON.stringify(latest) !== JSON.stringify(before)) return
        return current.filter(line => line.id !== before.id)
      }
      if (!latest || latest.name !== before.name || latest.origin !== before.origin) return
      for (const field of Object.keys(changes) as (keyof Line)[]) {
        if (field !== 'count' && JSON.stringify(latest[field]) !== JSON.stringify(before[field]) && latest[field] !== draft[field]) return
      }
      const count = latest.count + (draft.count - before.count)
      if (count < 1 || count > 999 || ((changes.swap || changes.targets?.length) && latest.locked)) return
      return current.map(line => line === latest ? { ...line, ...changes, count } : line)
    }, changes ? draft : undefined)
  }

  function recover() {
    if (conflict?.draft) {
      const copy = { ...conflict.draft, id: crypto.randomUUID() }
      void commit(current => [...current, copy])
    }
    setConflict(undefined)
  }

  return { ...state, add, save, update, conflict, recover, dismiss: () => setConflict(undefined) }
}

export function PriceInput({ price, onChange }: {
  price?: number
  onChange?: (price?: number) => void
}) {
  return <label>Precio personal por presentación (CLP)
    <input type="number" inputMode="numeric" name="price" min="1" max="999999999" step="1"
      placeholder="Opcional" value={onChange ? price ?? '' : undefined}
      onChange={event => {
        const input = event.currentTarget
        if (input.validity.valid) onChange?.(input.value ? input.valueAsNumber : undefined)
      }} />
  </label>
}

export function listSummary(lines: Line[]) {
  let subtotal = 0
  let pending = 0
  for (const line of lines) {
    const price = line.price ?? line.reference
    if (price === undefined) pending++
    else subtotal += price * line.count
  }
  return { subtotal, pending }
}

export function ShoppingList({ lines, demo, save, update, conflict, recover, dismiss, failed, record, records, available }: ReturnType<typeof useList> & {
  demo?: boolean
  records: ReturnType<typeof useHistory>['records']
  record: ReturnType<typeof useHistory>['save']
  available: boolean
}) {
  const [shopping, setShopping] = useState(false)
  const [notice, setNotice] = useState('')
  const checked = lines.filter(line => line.checked).length
  const { subtotal, pending } = listSummary(lines)
  const proposal = records.find(item => item.id === notice) ??
    records.find(item => item.acceptedAt && !item.confirmedAt)
  const context = lines.find(line => line.source && !line.price)?.source
  const params = context && new URLSearchParams({ region_id: String(context.region_id),
    sector: context.sector, week: context.week })
  const channels = new Set(['Feria libre', 'Supermercado', ...lines.flatMap(line =>
    line.source && !line.price ? [line.source.channel] : [])])
  channels.forEach(channel => params?.append('channels', channel))
  const query = params?.toString()
  type Rules = Record<string, Record<string, { reason: string; legacy: boolean }>>
  const [rules, setRules] = useState<{ query: string; data: Rules }>()
  useEffect(() => {
    if (!query || !available) return
    const controller = new AbortController()
    get<Rules>(`substitutions?${query}`, controller.signal)
      .then(data => setRules({ query, data })).catch(() => {})
    return () => controller.abort()
  }, [query, available])
  return <aside id={demo ? 'ejemplo' : 'lista'} tabIndex={-1}>
    <div className="row"><h2>{demo ? 'Lista de ejemplo' : 'Mi lista'}</h2>
      {!demo && <a href="#catalogo" onClick={event => {
        const product = document.querySelector<HTMLButtonElement>('.product[aria-expanded=true]')
        if (product) {
          event.preventDefault()
          product.focus()
          product.scrollIntoView({ block: 'center' })
        }
      }}>Volver al catálogo</a>}
    </div>
    {!demo && <small>{failed ? 'No pudimos acceder al almacenamiento. Los cambios podrían perderse.' :
      'Se guarda solo en este navegador.'}</small>}
    {context && <small>ODEPA · {regions[context.region_id]} · {context.sector} · {context.week}</small>}
    {!available && lines.some(line => line.reference !== undefined && line.price === undefined) &&
      <p>El subtotal usa referencias guardadas. Los precios pueden haber cambiado.</p>}
    {notice === 'failed' && <p role="alert">Propuesta aceptada. El navegador no pudo guardarla en el historial.</p>}
    {proposal?.acceptedAt && <a href={`#registro-${proposal.id}`} onClick={event => {
      if (!document.getElementById(`registro-${proposal.id}`)) {
        event.preventDefault()
        document.getElementById('historial')?.focus()
      }
    }}>
      {proposal.confirmedAt ? 'Compra registrada en el historial' : 'Revisar propuesta pendiente y registrar compra'}
    </a>}
    {conflict && <div role="alert">
      La lista cambió en otra pestaña. Revisa la versión actual y repite la acción si corresponde.
      {conflict.draft && <button onClick={recover}>Agregar mi versión de {conflict.draft.name} como copia</button>}
      <button onClick={dismiss}>Mantener lista actual</button>
    </div>}
    {!lines.length ? <>
      <p>Abre un producto para agregarlo o ingresa uno manualmente.</p>
    </> : <button className="action light" onClick={() => setShopping(!shopping)}>
      {shopping ? 'Volver a editar' : 'Marcar productos'}
    </button>}
    {shopping && !demo && <p>Marca los productos mientras compras. Al terminar, puedes registrar tu compra para seguir tu ahorro estimado. Canasta Clara no realiza pedidos ni pagos.</p>}
    {shopping && !demo && !proposal && <small>Para registrar una compra, primero aplica una propuesta desde la edición.</small>}
    {shopping && lines.length > 0 && <div className="row">
      <strong aria-live="polite">{checked === lines.length ? 'Todos los productos marcados' : `${checked} de ${lines.length} listos`}</strong>
      <button className="light" disabled={!checked}
        onClick={() => save(lines.map(line => ({ ...line, checked: false })))}>Desmarcar todo</button>
    </div>}
    {!!lines.length && <small>Huella estimable en {lines.filter(line => footprint(line) !== null).length} de {lines.length} líneas.
      {' '}kg CO₂e expresa gases de efecto invernadero en kilos de CO₂ equivalente. Factores globales por categoría, sin transporte.</small>}
    {lines.map(line => {
      const price = line.price ?? line.reference
      const swaps = Object.entries((line.source && rules && rules.query === query
        ? rules.data[line.source.description] : undefined) ?? {})
      const impact = footprint(line)
      if (shopping) return <article key={line.id}>
        <label className="check">
          <input type="checkbox" checked={!!line.checked} onChange={() => update(line, { checked: !line.checked })} />
          <span>{line.count} × {line.unit} · {line.name}
            <small>{line.origin}</small>
            <strong>{price ? pesos.format(price * line.count) : 'Sin precio'}</strong>
          </span>
        </label>
      </article>
      return <article key={line.id} aria-label={line.name}>
        <strong>{line.name}</strong>
        <small>{line.unit} · {line.source?.channel ?? line.origin}</small>
        <div className="row">
          <div className="counter">
            <button className="light" aria-label={`Restar una presentación de ${line.name}`} disabled={line.count === 1}
              onClick={() => update(line, { count: line.count - 1, checked: false })}>−</button>
            {line.count}
            <button className="light" aria-label={`Sumar una presentación de ${line.name}`} disabled={line.count === 999}
              onClick={() => update(line, { count: line.count + 1, checked: false })}>+</button>
          </div>
          <strong>{price ? pesos.format(price * line.count) : 'Sin precio'}</strong>
        </div>
        <small>{impact === null ? 'Sin estimación ambiental' : `${impact.toLocaleString('es-CL', { maximumFractionDigits: 4 })} kg CO₂e`}</small>
        <details open={demo && swaps.length > 0}>
          <summary aria-label={`Opciones de ${line.name}`}>Opciones
            {line.price && ' · Precio propio'}{!line.price && line.locked && ' · Fijado'}
            {!line.price && !!(line.swap || line.targets?.length) && ' · Cambio permitido'}
          </summary>
          {line.source && <small>{line.origin}
            {line.source.range && ' · Rango ODEPA ' + line.source.range.map(v => pesos.format(v)).join(' – ')}</small>}
          {line.reference && <small>
            {line.community ? 'Referencia colaborativa por presentación' : 'Referencia por presentación'}
            {' · '}{pesos.format(line.reference)}
            {line.community && line.price !== undefined && ' (reemplazada por tu precio personal)'}
          </small>}
          <PriceInput price={line.price} onChange={price => update(line, { price })} />
          {line.source && !line.price && <>
            <label className="check"><input type="checkbox" checked={!!line.locked}
              onChange={() => update(line, { locked: !line.locked, swap: false, targets: [] })} />Fijar producto y canal</label>
            {!line.locked && swaps.map(([target, rule]) => {
              const targets = line.targets ?? []
              const allowed = rule.legacy ? !!line.swap : targets.includes(target)
              return <label key={target} className="check"><input type="checkbox" checked={allowed}
                onChange={() => update(line, rule.legacy ? { swap: !allowed } :
                  { targets: allowed ? targets.filter(t => t !== target) : [...targets, target] })} />
                <span>{rule.legacy ? 'Permitir cambio a ' : 'Autorizar variedad '}{target.replaceAll('|', ' · ')}
                  <small>{rule.reason} Se conserva el peso.</small></span></label>
            })}
            {!swaps.length && !!(line.swap || line.targets?.length) &&
              <button onClick={() => update(line, { swap: false, targets: [] })}>Revocar cambios</button>}
          </>}
          <button className="light" aria-label={`Quitar ${line.name}`}
            onClick={() => update(line)}><Trash2 size={17} /> Quitar</button>
        </details>
      </article>
    })}
    {lines.length > 0 && <>
      <div className="row total"><strong>{shopping ? 'Total estimado' : 'Subtotal'}</strong>
        <strong>{subtotal ? pesos.format(subtotal) : 'Pendiente'}</strong>
      </div>
      {pending > 0 && <small>Sin incluir {pending} {pending === 1 ? 'producto sin precio' : 'productos sin precio'}.</small>}
    </>}
    <div hidden={shopping || !lines.length}>
      <Planner demo={demo} lines={lines} subtotal={subtotal} pending={pending} save={save} available={available} record={(value, accepted) => {
        const saved = record(value, accepted)
        if (accepted) setNotice(saved ? value.id : 'failed')
        return saved
      }} />
    </div>
  </aside>
}
