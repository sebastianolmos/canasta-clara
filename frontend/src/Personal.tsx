import { useState } from 'react'
import { get, type Label } from './api'
import { PriceInput, type Add } from './List'

interface Props { region: string; add: Add }

export function Manual({ region, add, label }: Props & { label?: Label }) {
  return <form className="panel" onSubmit={event => {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    add({
      name: String(data.get('name')).trim(), unit: String(data.get('unit')).trim(),
      code: label?.code, price: Number(data.get('price')) || undefined,
      origin: label ? `Open Food Facts · ${label.code} · ${region}` : `Personal · ${region}`,
    })
    form.reset()
  }}>
    <h2>{label ? 'Agregar a mi lista' : 'Producto personal'}</h2>
    <label>Nombre del producto
      <input name="name" required pattern=".*\S.*" maxLength={150} placeholder="Ej. Pan amasado"
        defaultValue={[label?.name, label?.brands].filter(Boolean).join(' · ')} />
    </label>
    <label>Presentación
      <input name="unit" required pattern=".*\S.*" maxLength={80} placeholder="Ej. Bolsa de 500 g"
        defaultValue={label?.quantity ?? ''} />
    </label>
    <PriceInput />
    <button>Agregar a mi lista</button>
  </form>
}

export function Barcode({ region, add }: Props) {
  const [code, setCode] = useState('')
  const [result, setResult] = useState<Label>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  return <>
    <form className="panel" onSubmit={async event => {
      event.preventDefault()
      setLoading(true)
      setError('')
      setResult(undefined)
      try {
        setResult(await get<Label>(`products/${code}`))
      } catch (error) {
        setError(error instanceof Error && error.name === 'Error' ? error.message :
          'No pudimos conectar. Intenta nuevamente o ingresa el producto manualmente.')
      } finally { setLoading(false) }
    }}>
      <label>Código de barras
        <input required inputMode="numeric" pattern="[0-9]{8}|[0-9]{12,14}" maxLength={14}
          title="Usa 8, 12, 13 o 14 dígitos" placeholder="7800159081409" value={code} disabled={loading}
          onChange={event => { setCode(event.target.value); setResult(undefined); setError('') }} />
      </label>
      <button disabled={loading}>{loading ? 'Consultando…' : 'Consultar código'}</button>
      <small>Se envía solo el código a Open Food Facts.</small>
      {error && <p role="alert">{error}</p>}
    </form>
    {result && <>
      <section className="panel">
        <h2>{result.name || 'Nombre no informado'}</h2>
        <p>{result.brands || 'Marca no informada'} · {result.quantity || 'Cantidad no informada'}</p>
        <p>Nutri-Score · {result.nutrition ?? 'Sin datos'}<br />
          Green-Score · {result.environment ?? 'Sin datos'}</p>
        <p>Esta ficha no incluye precio ni una huella de carbono verificada.</p>
        <a href={`https://world.openfoodfacts.org/product/${result.code}`}>Open Food Facts · ODbL</a>
      </section>
      <Manual region={region} add={add} label={result} />
    </>}
  </>
}
