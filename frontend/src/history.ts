import { useEffect, useState } from 'react'
import type { Option, profiles } from './basket'
import type { Entry, Line } from './List'

interface SnapshotLine extends Entry {
  count: number
  impact: number | null
}

export interface Snapshot {
  id: string
  comparedAt: string
  budget: number
  profile: keyof typeof profiles
  original: SnapshotLine[]
  selected: SnapshotLine[]
}

export interface HistoryRecord extends Snapshot {
  acceptedAt?: string
  confirmedAt?: string
}

function copyBasket(lines: Line[], options: Option[]): SnapshotLine[] {
  let publicIndex = 0
  return lines.map(({ name, unit, origin, reference, price, code, source, community, count }) => {
    const impact = price === undefined && !community ? options[publicIndex++].impact : null
    return { name, unit, origin, reference, price, code, community, source: source && { ...source }, count,
      impact: impact === null ? null : Number(impact) }
  })
}

export function snapshot(budget: number, profile: Snapshot['profile'], original: Line[], selected: Line[],
  before: Option[], after: Option[]): Snapshot {
  return { id: crypto.randomUUID(), comparedAt: new Date().toISOString(), budget, profile,
    original: copyBasket(original, before), selected: copyBasket(selected, after) }
}

export function lineCost(line: SnapshotLine) {
  return (line.price ?? line.reference!) * line.count
}

export function totals({ original, selected }: Snapshot) {
  let comparable = 0
  let change = 0
  original.forEach((line, i) => {
    const after = selected[i].impact
    if (line.impact !== null && after !== null) {
      comparable++
      change += after - line.impact
    }
  })
  const baseline = original.reduce((sum, line) => sum + lineCost(line), 0)
  const cost = selected.reduce((sum, line) => sum + lineCost(line), 0)
  return { baseline, cost, savings: baseline - cost, comparable, lines: original.length,
    change: comparable ? change : null }
}

const prefix = 'canasta-clara.historial.v1.'

function readRecord(id: string): HistoryRecord | undefined {
  const raw = localStorage.getItem(prefix + id)
  return raw === null ? undefined : JSON.parse(raw)
}

function readHistory(): HistoryRecord[] {
  return Object.keys(localStorage).filter(key => key.startsWith(prefix)).flatMap(key => {
    const record = readRecord(key.slice(prefix.length))
    return record ? [record] : []
  })
}

export function useHistory() {
  const [state, setState] = useState(() => {
    try { return { records: readHistory(), failed: false } }
    catch { return { records: [] as HistoryRecord[], failed: true } }
  })

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.storageArea !== localStorage || (event.key && !event.key.startsWith(prefix))) return
      try { setState({ records: readHistory(), failed: false }) }
      catch { setState(prev => ({ ...prev, failed: true })) }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  function persist(id: string, update: (current?: HistoryRecord) => HistoryRecord | undefined) {
    try {
      const current = readRecord(id)
      const updated = update(current)
      if (updated !== current) {
        if (updated) localStorage.setItem(prefix + id, JSON.stringify(updated))
        else localStorage.removeItem(prefix + id)
      }
      setState({ records: readHistory(), failed: false })
      return true
    } catch {
      setState(prev => ({ ...prev, failed: true }))
      return false
    }
  }

  function save(value: Snapshot, accepted: boolean) {
    return persist(value.id, current => {
      const record = current ?? value
      return accepted && !current?.acceptedAt ? { ...record, acceptedAt: new Date().toISOString() } : record
    })
  }

  function confirm(id: string) {
    return persist(id, record => record?.acceptedAt && !record.confirmedAt ?
      { ...record, confirmedAt: new Date().toISOString() } : record)
  }

  function undo(id: string) {
    return persist(id, record => record?.confirmedAt ? { ...record, confirmedAt: undefined } : record)
  }

  function remove(id: string) { return persist(id, () => undefined) }

  return { ...state, save, confirm, undo, remove }
}
