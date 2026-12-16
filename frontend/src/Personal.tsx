import { useEffect, useState } from 'react'
import {
  dates,
  get,
  pesos,
  post,
  CommunityDisabled,
  type Label,
  type PriceReportInput,
  type PriceSummary,
} from './api'
import { PriceInput, type Add } from './List'

interface Props {
  region: string
  add: Add
}

function localIsoDay(offsetDays = 0) {
  const time = new Date()
  if (offsetDays) time.setDate(time.getDate() + offsetDays)
  return [time.getFullYear(), time.getMonth() + 1, time.getDate()]
    .map(n => String(n).padStart(2, '0'))
    .join('-')
}

const formatIsoDate = (iso: string) => dates.format(new Date(`${iso}T00:00:00Z`))

export function Manual({
  region,
  add,
  label,
  barcode,
  nameValue,
  onNameChange,
}: Props & {
  label?: Label
  barcode?: string
  nameValue?: string
  onNameChange?: (value: string) => void
}) {
  const defaultName = [label?.name, label?.brands].filter(Boolean).join(' · ')
  const code = label?.code ?? barcode
  return <form className="panel" onSubmit={event => {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    add({
      name: String(data.get('name')).trim(),
      unit: String(data.get('unit')).trim(),
      code,
      price: Number(data.get('price')) || undefined,
      origin: label
        ? `Open Food Facts · ${label.code} · ${region}`
        : code ? `Personal · ${code} · ${region}` : `Personal · ${region}`,
    })
    form.reset()
    onNameChange?.(defaultName)
  }}>
    <h2>{code ? 'Agregar a mi lista (privado)' : 'Producto personal'}</h2>
    {code && <small>Tu lista y tu precio personal se guardan solo en este navegador.</small>}
    <label>Nombre del producto
      <input name="name" required pattern=".*\S.*" maxLength={150} placeholder="Ej. Pan amasado"
        {...(onNameChange
          ? { value: nameValue ?? '', onChange: e => onNameChange(e.currentTarget.value) }
          : { defaultValue: defaultName })} />
    </label>
    <label>Presentación
      <input name="unit" required pattern=".*\S.*" maxLength={80} placeholder="Ej. Bolsa de 500 g"
        defaultValue={label?.quantity ?? ''} />
    </label>
    <PriceInput />
    <button>Agregar a mi lista</button>
  </form>
}

interface QueriedState {
  code: string
  label?: Label
  summary?: PriceSummary
  summaryRegionId?: number
  summaryError: string
  communityDisabled: boolean
}

function BarcodeDetails({
  queried,
  regionId,
  region,
  add,
}: Props & { regionId: number; queried: QueriedState }) {
  const { code, label } = queried
  const initialName = [label?.name, label?.brands].filter(Boolean).join(' · ')
  const [productName, setProductName] = useState(initialName)
  const [remote, setRemote] = useState(() => ({
    summary: queried.summary,
    regionId: queried.summaryRegionId,
    error: queried.summaryError,
    disabled: queried.communityDisabled,
  }))
  const [refreshRevision, setRefreshRevision] = useState(0)
  const [addedNotice, setAddedNotice] = useState('')
  const [reporting, setReporting] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [consent, setConsent] = useState(false)
  const [reportError, setReportError] = useState('')
  const [reportNotice, setReportNotice] = useState('')

  useEffect(() => {
    if (remote.disabled || (remote.regionId === regionId && refreshRevision === 0)) return
    const controller = new AbortController()
    get<PriceSummary>(`products/${code}/price-summary?region_id=${regionId}`, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) {
          setRemote({ summary: data, regionId, error: '', disabled: false })
        }
      })
      .catch(err => {
        if (controller.signal.aborted) return
        const message = err instanceof Error ? err.message : ''
        if (err instanceof CommunityDisabled) {
          setRemote({ summary: undefined, regionId, error: '', disabled: true })
        } else {
          setRemote({
            summary: undefined,
            regionId,
            error: message || 'No pudimos consultar las referencias colaborativas.',
            disabled: false,
          })
        }
      })
    return () => controller.abort()
  }, [code, regionId, refreshRevision, remote.disabled, remote.regionId])

  const activeSummary = remote.regionId === regionId ? remote.summary : undefined
  const defaultPresentation = label?.quantity ?? activeSummary?.formats[0]?.presentation ?? ''

  return <>
    {label && <section className="panel">
      <h2>{label.name || 'Nombre no informado'}</h2>
      <p>{label.brands || 'Marca no informada'} · {label.quantity || 'Cantidad no informada'}</p>
      <p>Nutri-Score · {label.nutrition ?? 'Sin datos'}<br />
        Green-Score · {label.environment ?? 'Sin datos'}</p>
      <small>Estos indicadores de Open Food Facts no verifican la huella de la marca.</small>
      <p>Esta ficha no incluye precio ni una huella de carbono verificada.</p>
      <a href={`https://world.openfoodfacts.org/product/${label.code}`}>Open Food Facts · ODbL</a>
    </section>}

    {remote.disabled && <p role="status">Los aportes están deshabilitados. Puedes ingresar tu precio privado.</p>}
    {!remote.disabled && <section className="panel community-panel" aria-labelledby="community-heading">
      <h2 id="community-heading">Referencia colaborativa · {region}</h2>
      <small>Aportes comunitarios no verificados · Distinta de ODEPA y de tu precio personal.</small>
      {remote.error ? <>
        <p role="alert">Referencia temporalmente no disponible. {remote.error}</p>
        <button onClick={() => setRefreshRevision(value => value + 1)}>Reintentar referencia</button>
      </> : !activeSummary ? <p role="status">Consultando cobertura colaborativa…</p> :
        activeSummary.status === 'available' ? <>
          {activeSummary.formats.map(fmt => <div className="community-format" key={fmt.format_key}>
            <strong>{fmt.presentation} · Mediana {pesos.format(fmt.median_clp)}</strong>
            <small>Rango central {pesos.format(fmt.low_central_clp)} – {pesos.format(fmt.high_central_clp)}
              {' · '}Muestra: {fmt.reporters} orígenes distintos</small>
            <small>Período: {formatIsoDate(activeSummary.period_start)} al {formatIsoDate(activeSummary.period_end)}
              {' '}({activeSummary.window_days} días) · Última observación: {formatIsoDate(fmt.last_observed_on)}</small>
            {fmt.stores.length > 0 && <ul className="community-places">
              {fmt.stores.map(store => <li key={store.name}>
                {store.name} · Mediana {pesos.format(store.median_clp)} ({store.reporters} orígenes, rango central {pesos.format(store.low_central_clp)} – {pesos.format(store.high_central_clp)})
              </li>)}
            </ul>}
            <button type="button" onClick={() => {
              const chosenName = productName.trim() || initialName || `Producto ${code}`
              add({
                name: chosenName,
                unit: fmt.presentation,
                code,
                reference: fmt.median_clp,
                community: true,
                origin: `Referencia colaborativa · ${code} · ${region} · ${fmt.reporters} orígenes (${activeSummary.window_days} días)`,
              })
              setAddedNotice(`Referencia colaborativa (${pesos.format(fmt.median_clp)}) agregada a tu lista como valor fijo.`)
            }}>
              {activeSummary.formats.length === 1
                ? 'Usar referencia colaborativa'
                : `Usar referencia colaborativa (${fmt.presentation})`}
            </button>
          </div>)}
          <small>{activeSummary.identity_note}</small>
        </> : activeSummary.status === 'insufficient_sample' ? <>
          <p>Muestra colaborativa insuficiente en {region}: {activeSummary.total_reporters_in_region} de {activeSummary.min_reporters} orígenes distintos en los últimos {activeSummary.window_days} días.</p>
          <small>No se calcula mediana con menos de {activeSummary.min_reporters} orígenes distintos vigentes.</small>
        </> : <>
          <p>Sin precios colaborativos vigentes en {region} durante los últimos {activeSummary.window_days} días.</p>
          <small>Se requieren al menos {activeSummary.min_reporters} orígenes distintos para mostrar una mediana.</small>
        </>}
      {addedNotice && <p role="status">{addedNotice}</p>}
    </section>}

    <Manual region={region} add={add} label={label} barcode={code}
      nameValue={productName} onNameChange={setProductName} />

    {!remote.disabled && <section className="panel" aria-labelledby="share-price-heading">
      <h2 id="share-price-heading">Compartir precio observado</h2>
      <p>Opcional y separado de tu lista privada. Tu precio personal nunca se publica automáticamente.</p>
      {reportNotice && <p role="status">{reportNotice}</p>}
      {!reporting ? <button type="button" className="light" onClick={() => {
        setReporting(true)
        setConsent(false)
        setReportError('')
        setReportNotice('')
      }}>Compartir un precio observado</button> : <form onSubmit={async event => {
        event.preventDefault()
        setReportError('')
        if (!consent) {
          setReportError('Debes confirmar tu consentimiento explícito para compartir el precio observado.')
          return
        }
        const form = event.currentTarget
        const data = new FormData(form)
        const storeRaw = String(data.get('report_store') ?? '').trim()
        const payload: PriceReportInput = {
          barcode: code,
          presentation: String(data.get('report_presentation') ?? '').trim(),
          price_clp: Number(data.get('report_price_clp')),
          region_id: regionId,
          commune: String(data.get('report_commune') ?? '').trim(),
          ...(storeRaw ? { store_name: storeRaw } : {}),
          observed_on: String(data.get('report_observed_on') ?? ''),
          consent: true,
        }
        setSubmitting(true)
        try {
          await post('price-reports', payload, 'No se pudo registrar el precio observado.')
          form.reset()
          setConsent(false)
          setReporting(false)
          setReportNotice(`Precio observado registrado en ${region}. Tu lista privada no cambió.`)
          setRefreshRevision(prev => prev + 1)
        } catch (err) {
          setReportError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.')
        } finally {
          setSubmitting(false)
        }
      }}>
        <small>Región seleccionada: {region}. No se guardan cuentas ni tu lista de compras.</small>
        <label>Presentación observada
          <input name="report_presentation" required pattern=".*\S.*" maxLength={80}
            placeholder="Ej. 200 g" defaultValue={defaultPresentation} disabled={submitting} />
        </label>
        <label>Precio observado en local (CLP)
          <input type="number" inputMode="numeric" name="report_price_clp" required
            min="50" max="500000" step="1" placeholder="Ej. 1990" disabled={submitting} />
        </label>
        <label>Comuna
          <input name="report_commune" required pattern=".*\S.*" minLength={2} maxLength={80}
            placeholder="Ej. Providencia" disabled={submitting} />
        </label>
        <label>Establecimiento (opcional)
          <input name="report_store" maxLength={120}
            placeholder="Ej. Supermercado o almacén" disabled={submitting} />
        </label>
        <label>Fecha observada
          <input type="date" name="report_observed_on" required
            defaultValue={localIsoDay(0)} min={localIsoDay(-30)} max={localIsoDay(0)} disabled={submitting} />
        </label>
        <label className="check consent-check">
          <input type="checkbox" name="report_consent" checked={consent} disabled={submitting}
            onChange={event => setConsent(event.currentTarget.checked)} />
          <span>Autorizo compartir voluntariamente este precio observado (código, presentación, región, comuna, local opcional y fecha) asociado a un seudónimo de red para calcular medianas públicas.</span>
        </label>
        {reportError && <p role="alert">{reportError}</p>}
        <div className="report-actions">
          <button disabled={submitting}>{submitting ? 'Enviando…' : 'Enviar precio observado'}</button>
          <button type="button" className="light" disabled={submitting}
            onClick={() => { setReporting(false); setReportError('') }}>Cancelar</button>
        </div>
      </form>}
    </section>}
  </>
}

function CommunityExample() {
  const [demo, setDemo] = useState<{ prices: number[]; minimum: number; result: PriceSummary['formats'][number] }>()
  const [failed, setFailed] = useState(false)
  return <div className="panel">
    <button className="light" onClick={async () => {
      if (demo) return setDemo(undefined)
      try {
        setFailed(false)
        setDemo(await get('community-example'))
      } catch { setFailed(true) }
    }}>{demo ? 'Cerrar ejemplo' : 'Ver ejemplo de precios colaborativos'}</button>
    {failed && <small>Conéctate para consultar el ejemplo.</small>}
    {demo && <>
      <h3>Demostración ficticia · Salsa de tomate de 200 g</h3>
      <p>Siete orígenes simulados · {demo.prices.map(v => pesos.format(v)).join(', ')}</p>
      <strong>Mediana {pesos.format(demo.result.median_clp)} · Rango central {pesos.format(demo.result.low_central_clp)}–{pesos.format(demo.result.high_central_clp)}</strong>
      <p>El precio extremo eleva el promedio a {pesos.format(demo.prices.reduce((a,b) => a+b) / demo.prices.length)}.
        La mediana usa el valor central y resiste ese extremo.</p>
      <small>Con cuatro orígenes no se publica. Se necesitan {demo.minimum} por región, código y formato compatible (200 g o 0,2 kg).
        Se usa el último por origen en la ventana de 30 días. Los vencidos se excluyen y los multipacks se separan.
        Tu precio queda en el dispositivo. Solo los aportes voluntarios alimentan la referencia agregada.</small>
    </>}
  </div>
}

export function Barcode({ regionId, region, add }: Props & { regionId: number }) {
  const [code, setCode] = useState('')
  const [queried, setQueried] = useState<QueriedState>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  return <>
    <CommunityExample />
    <form className="panel" onSubmit={async event => {
      event.preventDefault()
      const cleanCode = code.trim()
      setLoading(true)
      setError('')
      setQueried(undefined)
      const [offRes, sumRes] = await Promise.allSettled([
        get<Label>(`products/${cleanCode}`),
        get<PriceSummary>(`products/${cleanCode}/price-summary?region_id=${regionId}`),
      ])
      setLoading(false)

      let label: Label | undefined
      if (offRes.status === 'fulfilled') {
        label = offRes.value
      } else {
        const err = offRes.reason
        setError(err instanceof Error && err.name === 'Error'
          ? err.message
          : 'No pudimos conectar. Intenta nuevamente o ingresa el producto manualmente.')
      }

      let summary: PriceSummary | undefined
      let summaryError = ''
      let communityDisabled = false
      if (sumRes.status === 'fulfilled') {
        summary = sumRes.value
      } else {
        const msg = sumRes.reason instanceof Error ? sumRes.reason.message : ''
        if (sumRes.reason instanceof CommunityDisabled) communityDisabled = true
        else summaryError = msg || 'No pudimos consultar las referencias colaborativas.'
      }

      setQueried({
        code: cleanCode,
        label,
        summary,
        summaryRegionId: regionId,
        summaryError,
        communityDisabled,
      })
    }}>
      <label>Código de barras
        <input required inputMode="numeric" pattern="[0-9]{8}|[0-9]{12,14}" maxLength={14}
          title="Usa 8, 12, 13 o 14 dígitos" placeholder="7800159081409" value={code} disabled={loading}
          onChange={event => {
            setCode(event.target.value)
            setQueried(undefined)
            setError('')
          }} />
      </label>
      <button disabled={loading}>{loading ? 'Consultando…' : 'Consultar código'}</button>
      <small>Consultamos Open Food Facts y, si hay aportes habilitados, la referencia de tu región.</small>
      {error && <p role="alert">{error}</p>}
    </form>
    {queried && <BarcodeDetails
      key={`${queried.code}-${queried.label ? 'off' : 'fallback'}`}
      queried={queried}
      regionId={regionId}
      region={region}
      add={add}
    />}
  </>
}
