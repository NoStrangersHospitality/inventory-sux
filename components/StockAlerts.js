'use client'

import { useEffect, useState } from 'react'
import { stockAlerts } from '../lib/stock'

const SEEN_KEY = 'isux-stock-seen'
const keyOf = (a) => `${a.id}:${a.level}`
const readSeen = () => { try { return JSON.parse(localStorage.getItem(SEEN_KEY)) || [] } catch { return [] } }

// Loads low-stock alerts for one owner. Pass a null ownerId to load nothing.
export function useStockAlerts(supabase, ownerId) {
  const [alerts, setAlerts] = useState([])
  const [seen, setSeen] = useState(readSeen)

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

    load().then(a => current && setAlerts(a)).catch(e => console.error('stock alerts failed:', e))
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
  }

  return { alerts, unseen, markSeen }
}

const amount = (n) => Number(n.toFixed(2))

function describe(a) {
  const parts = []
  if (a.level === 'out') parts.push('Out')
  else parts.push(`${a.estimated ? 'About ' : ''}${amount(a.left)} ${a.unit} left${a.par > 0 ? `, par ${amount(a.par)}` : ''}`)
  if (a.level !== 'out' && a.daysLeft !== null && a.daysLeft <= 14) parts.push(a.daysLeft < 1 ? 'under a day of sales' : `about ${a.daysLeft} day${a.daysLeft === 1 ? '' : 's'} of sales`)
  return parts.join(' · ')
}

export function StockAlertRow({ alert, onClick }) {
  const color = alert.onOrder ? '#999' : alert.level === 'out' ? '#E24B4A' : alert.level === 'below' ? '#b35c00' : '#555'
  return (
    <div onClick={onClick} style={{ padding: '10px 16px', borderBottom: '1px solid #f5f5f5', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
      <div>
        <div style={{ fontSize: '13px', fontWeight: '500', color: '#000' }}>{alert.name}</div>
        <div style={{ fontSize: '12px', color }}>{describe(alert)}</div>
      </div>
      {alert.onOrder && <span style={{ fontSize: '10px', background: '#e8f4fd', color: '#185FA5', padding: '2px 7px', borderRadius: '8px', fontWeight: '600', whiteSpace: 'nowrap', textTransform: 'uppercase' }}>On order</span>}
    </div>
  )
}