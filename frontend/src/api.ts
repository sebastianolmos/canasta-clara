export interface Product {
  id: number
  description: string
  category: string
  unit: string
  feria_clp: number
  supermercado_clp: number
}

export interface Catalog {
  source: string
  region: string
  sector: string
  week_start: string
  week_end: string
  items: Product[]
}

const baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:8000'

export async function getCatalog(signal: AbortSignal): Promise<Catalog> {
  const response = await fetch(`${baseUrl}/api/catalog`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  })
  if (!response.ok) throw new Error('Catálogo no disponible')
  return response.json()
}
