import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { pesos } from './api'
import { alternative, example, type Source } from './basket'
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
  count: number
  locked?: boolean
  swap?: boolean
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
  return saved
}

export function useList() {
  const [state, setState] = useState(() => {
    try { return { lines: readList(), failed: false } }
    catch { return { lines: [] as Line[], failed: true } }
  })

  function save(lines: Line[]) {
    try {
      localStorage.setItem(key, JSON.stringify(lines))
      setState({ lines, failed: false })
    } catch {
      setState({ lines, failed: true })
    }
  }

  function add(entry: Entry) {
    const lines = [...state.lines]
    const index = lines.findIndex(line => line.name === entry.name && line.code === entry.code &&
      line.unit === entry.unit && line.origin === entry.origin && line.reference === entry.reference &&
      !!line.community === !!entry.community &&
      (entry.price === undefined || entry.price === line.price))
    if (index < 0 || lines[index].count === 999) lines.push({ ...entry, count: 1 })
    else lines[index] = { ...lines[index], source: entry.source, checked: false, count: lines[index].count + 1 }
    save(lines)
  }

  return { ...state, add, save }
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

export function ShoppingList({ lines, save, failed, record, available }: ReturnType<typeof useList> & {
  record: ReturnType<typeof useHistory>['save']
  available: boolean
}) {
  const [shopping, setShopping] = useState(false)
  const [notice, setNotice] = useState('')
  const checked = lines.filter(line => line.checked).length
  let subtotal = 0
  let pending = 0
  for (const line of lines) {
    const price = line.price ?? line.reference
    if (price === undefined) pending++
    else subtotal += price * line.count
  }

  function update(index: number, changes: Partial<Line>) {
    save(lines.map((line, i) => index === i ? { ...line, ...changes } : line))
  }

  return <aside id="lista">
    <h2>Mi lista</h2>
    <p>{failed ? 'No pudimos acceder al almacenamiento. Los cambios podrían perderse.' :
      'Se guarda solo en este navegador.'}</p>
    {!available && lines.some(line => line.reference !== undefined && line.price === undefined) &&
      <p>El subtotal usa referencias guardadas. Los precios pueden haber cambiado.</p>}
    {notice && <p role="status">{notice}</p>}
    {!lines.length ? <>
      <p>Abre un producto para agregarlo o ingresa uno manualmente.</p>
      <button className="action" onClick={() => save(example())}>Usar canasta de ejemplo</button>
      <small>Papa, tomate y manzana · RM Centro · 7–11 dic 2026</small>
    </> : <button className="action" onClick={() => setShopping(!shopping)}>
      {shopping ? 'Editar lista' : 'Modo supermercado'}
    </button>}
    {shopping && <div className="row">
      <strong aria-live="polite">{checked === lines.length ? 'Compra completa' : `${checked} de ${lines.length} listos`}</strong>
      <button className="light" disabled={!checked}
        onClick={() => save(lines.map(line => ({ ...line, checked: false })))}>Desmarcar todo</button>
    </div>}
    {lines.map((line, i) => {
      const price = line.price ?? line.reference
      const swap = line.source && alternative(line.source)
      if (shopping) return <article key={i}>
        <label className="check">
          <input type="checkbox" checked={!!line.checked} onChange={() => update(i, { checked: !line.checked })} />
          <span>{line.count} × {line.unit} · {line.name}
            <small>{line.origin}</small>
            <strong>{price ? pesos.format(price * line.count) : 'Sin precio'}</strong>
          </span>
        </label>
      </article>
      return <article key={i}>
        <div className="row">
          <strong>{line.name}</strong>
          <button className="light" aria-label={`Quitar ${line.name}`}
            onClick={() => save(lines.filter((_, j) => j !== i))}><Trash2 size={17} /></button>
        </div>
        <small>{line.unit} · {line.origin}</small>
        {line.reference && <small>
          {line.community ? 'Referencia colaborativa por presentación' : 'Referencia por presentación'}
          {' · '}{pesos.format(line.reference)}
          {line.community && line.price !== undefined && ' (reemplazada por tu precio personal)'}
        </small>}
        <PriceInput price={line.price} onChange={price => update(i, { price })} />
        {line.source && !line.price && <>
          <label className="check"><input type="checkbox" checked={!!line.locked}
            onChange={() => update(i, { locked: !line.locked, swap: false })} />Fijar producto y canal</label>
          {swap && !line.locked && <label className="check"><input type="checkbox" checked={!!line.swap}
            onChange={() => update(i, { swap: !line.swap })} />Permitir cambio a {swap}</label>}
        </>}
        <div className="row">
          <div className="counter">
            <button className="light" aria-label="Restar una presentación" disabled={line.count === 1}
              onClick={() => update(i, { count: line.count - 1, checked: false })}>−</button>
            {line.count}
            <button className="light" aria-label="Sumar una presentación" disabled={line.count === 999}
              onClick={() => update(i, { count: line.count + 1, checked: false })}>+</button>
          </div>
          <strong>{price ? pesos.format(price * line.count) : 'Sin precio'}</strong>
        </div>
      </article>
    })}
    {lines.length > 0 && <>
      <div className="row total"><strong>Subtotal</strong>
        <strong>{subtotal ? pesos.format(subtotal) : 'Pendiente'}</strong>
      </div>
      {pending > 0 && <small>Sin incluir {pending} {pending === 1 ? 'producto sin precio' : 'productos sin precio'}.</small>}
    </>}
    <div hidden={shopping || !lines.length}>
      <Planner lines={lines} subtotal={subtotal} pending={pending} save={save} available={available} record={(value, accepted) => {
        const saved = record(value, accepted)
        if (accepted) setNotice(saved ? 'Propuesta aceptada. Confirma la compra desde el historial cuando la hagas.' :
          'Propuesta aceptada. El navegador no pudo guardarla en el historial.')
        return saved
      }} />
    </div>
  </aside>
}
