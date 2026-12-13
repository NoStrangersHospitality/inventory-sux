'use client'

import { useEffect, useState } from 'react'
import { stockAlerts } from '../lib/stock'

const SEEN_KEY = 'isux-stock-seen'
export const NOTIFICATIONS_CHANGED = 'isux-notifications-changed'
const cache = { ownerId: null, alerts: [] }
const keyOf = (a) => `${a.id}:${a.level}`
const readSeen = () => { try { return JSON.parse(localStorage.getItem(SEEN_KEY)) || [] } catch { return [] } }

// Loads low-stock alerts for one owner. Pass a null ownerId to load nothing.
export function useStockAlerts(supabase, ownerId) {
  const [alerts, setAlerts] = useState([])
  const [seen, setSeen] = useState(readSeen)

  useEffect(() => {
    const refresh = () => setSeen(readSeen())
    window.addEventListener(NOTIFICATIONS_CHANGED, refresh)
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, refresh)
  }, [])

  useEffect(() => {
    if (!ownerId) return
    let current = true

    // Supabase returns at most 1000 rows per request, so read in pages
    const fetchAll = async (buildQuery) => {
      const rows = []
      for (let from = 0; ; from += 1000) {
        const { data, error } = await buildQuery().order('id').range(from, from + 999)
        if (error) throw error
        rows.push(...data)
        if (data.length < 1000) return rows
      }
    }

    const load = async () => {
      const [items, imports, counts, orders] = await Promise.all([
        fetchAll(() => supabase.from('inventory_items').select('*').eq('user_id', ownerId).eq('area', 'foh')),
        fetchAll(() => supabase.from('pmix_imports').select('*').eq('user_id', ownerId).eq('area', 'foh')),
        supabase.from('count_sessions').select('count_date').eq('user_id', ownerId).eq('area', 'foh').eq('status', 'submitted').order('count_date', { ascending: false }).limit(1),
        supabase.from('orders').select('order_lines(item_id, final_qty)').eq('user_id', ownerId).eq('area', 'foh').eq('status', 'submitted').eq('receiving_status', 'pending'),
      ])
      const usage = imports.length
        ? await fetchAll(() => supabase.from('pmix_usage').select('import_id, inventory_item_id, units').in('import_id', imports.map(i => i.id)))
        : []
      const onOrder = new Set((orders.data || []).flatMap(o => o.order_lines || []).filter(l => Number(l.final_qty) > 0).map(l => l.item_id))
      const now = new Date()
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
      return stockAlerts({ items, imports, usage, lastCount: counts.data?.[0]?.count_date || null, onOrder, today })
    }

    if (cache.ownerId === ownerId) setAlerts(cache.alerts) // eslint-disable-line react-hooks/set-state-in-effect
    load().then(a => { Object.assign(cache, { ownerId, alerts: a }); if (current) setAlerts(a) }).catch(e => console.error('stock alerts failed:', e))
    return () => { current = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId])

  // The badge only counts alerts that are new since the list was last opened on this device
  const unseen = alerts.filter(a => !a.onOrder && !seen.includes(keyOf(a))).length
  const markSeen = () => {
    if (!alerts.length) return
    const next = alerts.map(keyOf)
    setSeen(next)
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(next)) } catch { /* not remembered */ }
    window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED))
  }

  return { alerts, unseen, markSeen }
}

const amount = (n) => Number(n.toFixed(2))

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// One line for the bell
export function stockSummary(alerts) {
  const out = alerts.filter(a => a.level === 'out').length
  const soon = alerts.filter(a => a.level === 'soon').length
  if (soon === alerts.length) return `${plural(alerts.length, 'item')} running low`
  return `${plural(alerts.length, 'item')} low${out ? `, ${out} out` : ''}`
}

const GROUPS = [
  { level: 'out', label: 'Out', color: '#E24B4A' },
  { level: 'below', label: 'Below Par', color: '#b35c00' },
  { level: 'soon', label: 'Running Low', color: '#555' },
]

function detail(a) {
  const about = a.estimated ? '~' : ''
  if (a.level === 'out') return a.par > 0 ? `par ${amount(a.par)}` : ''
  if (a.level === 'below') return `${about}${amount(a.left)} of ${amount(a.par)}`
  return a.daysLeft < 1 ? 'under a day' : plural(a.daysLeft, 'day')
}

// Alerts grouped by how urgent they are, one line each
export function StockAlertList({ alerts, onSelect }) {
  return GROUPS.map(group => {
    const items = alerts.filter(a => a.level === group.level)
    if (!items.length) return null
    return (
      <div key={group.level} style={{ background: '#fff', border: '1px solid #e8e8e8', borderRadius: '12px', overflow: 'hidden', marginBottom: '10px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 14px', background: '#fafafa', borderBottom: '1px solid #f0f0f0', fontSize: '11px', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.5px', color: group.color }}>
          <span>{group.label}</span><span>{items.length}</span>
        </div>
        {items.map(a => (
          <div key={a.id} onClick={() => onSelect(a)} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '9px 14px', borderBottom: '1px solid #f5f5f5', cursor: 'pointer' }}>
            <span style={{ flex: 1, minWidth: 0, fontSize: '13px', color: a.onOrder ? '#999' : '#000', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{a.name}</span>
            {a.onOrder && <span style={{ fontSize: '10px', background: '#e8f4fd', color: '#185FA5', padding: '1px 6px', borderRadius: '8px', fontWeight: '600', whiteSpace: 'nowrap' }}>ON ORDER</span>}
            <span style={{ fontSize: '12px', color: '#777', whiteSpace: 'nowrap' }}>{detail(a)}</span>
          </div>
        ))}
      </div>
    )
  })
}