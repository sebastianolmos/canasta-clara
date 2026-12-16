import { CalendarDays, MapPin, Store, ShoppingCart } from 'lucide-react'
import type { Catalog } from './api'

const pesos = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' })
const dates = new Intl.DateTimeFormat('es-CL', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
})

export function PriceTable({ catalog }: { catalog: Catalog }) {
  const { items, region, sector, week_start, week_end } = catalog
  return <>
    <div className="context">
      <span><MapPin />{region} · Sector {sector}</span>
      <span><CalendarDays />{dates.formatRange(new Date(week_start), new Date(week_end))}</span>
    </div>
    {items.length === 0 ? <p role="status">Sin precios comparables para esta semana.</p> :
      <section>
        <div className="summary">
          <h2>{items.length} presentaciones</h2>
          <span>Precios en CLP</span>
        </div>
        <table aria-label="Promedios semanales por presentación en pesos chilenos">
          <thead>
            <tr>
              <th>Producto</th>
              <th><Store />Feria libre</th>
              <th><ShoppingCart />Supermercado</th>
            </tr>
          </thead>
          <tbody>
            {items.map(item => {
              const [name, ...details] = item.description.split('|')
              const unit = item.unit.replace('$/', 'por ')
              return <tr key={item.id}>
                <th scope="row">
                  {name}
                  <small>{[...details.filter(d => d !== 'Sin especificar'), unit].join(' · ')}</small>
                </th>
                <td>{pesos.format(item.feria_clp)}</td>
                <td>{pesos.format(item.supermercado_clp)}</td>
              </tr>
            })}
          </tbody>
        </table>
        <p>Fuente oficial: {catalog.source}. Los promedios históricos pueden diferir del precio en cada local.</p>
      </section>}
  </>
}
