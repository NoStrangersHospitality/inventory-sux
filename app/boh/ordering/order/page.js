'use client'

import { useEffect, useState, useRef, Suspense } from 'react'
import { createBrowserClient } from '@supabase/ssr'
import { useRouter, useSearchParams } from 'next/navigation'
import { useRole } from '@/hooks/useRole'
import AppHeader from '@/components/AppHeader'
import PrintOrderSheet from '@/components/PrintOrderSheet'

function BOHOrder() {
  const [items, setItems] = useState([])
  const [vendors, setVendors] = useState([])
  const [loading, setLoading] = useState(true)
  const [step, setStep] = useState('select')
  const [selectedCats, setSelectedCats] = useState(new Set(['proteins', 'produce', 'dairy', 'dry_goods', 'dry_spices', 'oils_fats', 'sauces', 'misc']))
  const [orderRows, setOrderRows] = useState({})
  const [recapRows, setRecapRows] = useState({})
  const [submitting, setSubmitting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [draftOrder, setDraftOrder] = useState(null)
  const [readyOrder, setReadyOrder] = useState(null)
  const [isMobile, setIsMobile] = useState(false)
  const [orderHistory, setOrderHistory] = useState({})
  const [showAddItemModal, setShowAddItemModal] = useState(false)
  const [addItemSearchTerm, setAddItemSearchTerm] = useState('')
  const [availableToAdd, setAvailableToAdd] = useState([])
  const [addItemStep, setAddItemStep] = useState('search')
  const [newItemForm, setNewItemForm] = useState({ name: '', category: 'proteins', unit: 'lb', on_menu: true })
  const router = useRouter()
  const searchParams = useSearchParams()
  const { can, ownerId } = useRole()
  const initRan = useRef(false)

  const supabase = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )

  const CATEGORIES = [
    { key: 'proteins', label: 'Proteins', icon: '🥩' },
    { key: 'produce', label: 'Produce', icon: '🥦' },
    { key: 'dairy', label: 'Dairy', icon: '🧀' },
    { key: 'dry_goods', label: 'Dry Goods', icon: '🌾' },
    { key: 'dry_spices', label: 'Dry Spices', icon: '🧂' },
    { key: 'oils_fats', label: 'Oils & Fats', icon: '🫙' },
    { key: 'sauces', label: 'Sauces', icon: '🥫' },
    { key: 'misc', label: 'Misc', icon: '📦' },
  ]

  const getDefaultUnit = (item) => {
    if (item.item_type === 'case') return 'case'
    return item.unit || 'unit'
  }

  const canSwitchUnit = (item) => {
    if (item.item_type === 'case') return false
    return true
  }

  const getUnitOptions = (item) => {
    const base = item.unit || 'unit'
    if (item.item_type === 'case') return ['case']
    return [base, 'case']
  }

  // Par, on hand and "suggested" are all in counting units. These convert to cases.
  const countsBelowCase = (item) => !['case', 'keg'].includes(item.item_type) && (item.unit || '').toLowerCase() !== 'case'
  const packSize = (item) => countsBelowCase(item) ? (parseFloat(item.units_per_case) || 0) : 0
  const qtyInUnit = (item, unit) => (unit === 'case' && packSize(item) > 0) ? Math.ceil(item.suggested / packSize(item)) : item.suggested
  const recapRow = (item) => {
    let unit = getDefaultUnit(item)
    // No pack size yet: order in counting units rather than guess at cases
    if (unit === 'case' && countsBelowCase(item) && !packSize(item)) unit = item.unit || 'bottle'
    const qty = qtyInUnit(item, unit)
    return { ...item, overrideQty: qty, finalQty: qty, orderUnit: unit }
  }
  const caseNote = (row) => {
    if (row.orderUnit !== 'case' || !countsBelowCase(row)) return null
    const size = packSize(row)
    return (
      <div style={{ fontSize: '11px', fontWeight: '400', color: size ? '#aaa' : '#E24B4A' }}>
        {size ? `= ${Number(((parseFloat(row.finalQty) || 0) * size).toFixed(2))} ${row.unit || 'units'}` : 'No case size set, check qty'}
      </div>
    )
  }

  const getItemHistory = (itemId) => orderHistory[itemId] || []

  const getItemHistoryAvg = (itemId) => {
    const hist = getItemHistory(itemId)
    if (!hist.length) return null
    return hist.reduce((sum, h) => sum + (h.qty || 0), 0) / hist.length
  }

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  useEffect(() => {
    if (!ownerId) return
    if (initRan.current) return
    initRan.current = true

    const init = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { router.push('/auth/login'); return }

      const ownerIdToUse = ownerId || session.user.id

      const { data: prof } = await supabase.from('profiles').select('*').eq('id', session.user.id).single()
      if (!prof?.boh_access && !prof?.owner_user_id) { router.push('/dashboard'); return }

      const [{ data: itemData }, { data: vendorData }] = await Promise.all([
        supabase.from('inventory_items').select('*').eq('user_id', ownerIdToUse).eq('area', 'boh').eq('on_menu', true).order('name'),
        supabase.from('vendors').select('*').eq('user_id', ownerIdToUse).order('name')
      ])
      const fetchedItems = itemData || []
      const fetchedVendors = vendorData || []
      setItems(fetchedItems)
      setVendors(fetchedVendors)

      // Build 4-week order history per item from the last 4 submitted BOH orders.
      const { data: recentOrders } = await supabase
        .from('orders')
        .select('id, submitted_at')
        .eq('user_id', ownerIdToUse)
        .eq('area', 'boh')
        .eq('status', 'submitted')
        .order('submitted_at', { ascending: false })
        .limit(4)

      if (recentOrders && recentOrders.length > 0) {
        const orderIds = recentOrders.map(o => o.id)
        const { data: historyLines } = await supabase
          .from('order_lines')
          .select('item_id, final_qty, order_id')
          .in('order_id', orderIds)

        const qtyByItemAndOrder = {}
        ;(historyLines || []).forEach(line => {
          if (!line.item_id) return
          if (!qtyByItemAndOrder[line.item_id]) qtyByItemAndOrder[line.item_id] = {}
          qtyByItemAndOrder[line.item_id][line.order_id] = line.final_qty
        })

        const history = {}
        const itemIdsWithAnyHistory = new Set(Object.keys(qtyByItemAndOrder))
        itemIdsWithAnyHistory.forEach(itemId => {
          history[itemId] = recentOrders.map(o => ({
            qty: qtyByItemAndOrder[itemId]?.[o.id] ?? 0,
            date: o.submitted_at,
            orderId: o.id,
          }))
        })
        setOrderHistory(history)
      }

      const buildByVendorFromLines = (lineData) => {
        const byVendor = {}
        lineData.forEach(line => {
          const key = line.distributor_name || 'Unassigned'
          if (!byVendor[key]) byVendor[key] = []
          const item = fetchedItems.find(i => i.id === line.item_id)
          if (!item) return
          const vendor = fetchedVendors.find(v => v.id === line.distributor_id)
          const catLabel = CATEGORIES.find(c => c.key === item.category)?.label || item.category
          byVendor[key].push({
            ...item, catLabel, vendorName: key, vendorObj: vendor,
            par: parseFloat(item.par) || 0,
            on_hand_count: line.shelf_count || 0,
            suggested: line.suggested_qty || 0,
            line_id: line.id,
          })
        })
        return byVendor
      }

      const buildByVendorFromItems = () => {
        const byVendor = {}
        CATEGORIES.forEach(c => {
          fetchedItems.filter(i => i.category === c.key).forEach(item => {
            const vendor = fetchedVendors.find(v => v.id === item.distributor_id)
            const key = vendor ? vendor.name : 'Unassigned'
            if (!byVendor[key]) byVendor[key] = []
            byVendor[key].push({
              ...item, catLabel: c.label, vendorName: key, vendorObj: vendor,
              par: parseFloat(item.par) || 0,
              on_hand_count: 0,
              suggested: Math.max(0, Math.ceil(parseFloat(item.par) || 0))
            })
          })
        })
        return byVendor
      }

      const resumeId = searchParams.get('resume')
      if (resumeId) {
        const { data: existingOrder } = await supabase
          .from('orders').select('*').eq('id', resumeId).eq('user_id', ownerIdToUse).single()

        if (existingOrder) {
          const { data: lines } = await supabase
            .from('order_lines').select('*').eq('order_id', existingOrder.id)

          if (existingOrder.status === 'draft') {
            setDraftOrder(existingOrder)
            const byVendor = lines && lines.length > 0 ? buildByVendorFromLines(lines) : buildByVendorFromItems()
            setOrderRows(byVendor)
            setStep('sheet')
          } else if (existingOrder.status === 'ready' && lines && lines.length > 0) {
            setReadyOrder(existingOrder)
            const byVendor = buildByVendorFromLines(lines)
            const rd = {}
            Object.keys(byVendor).forEach(vn => {
              const needed = byVendor[vn].filter(r => r.suggested > 0)
              if (needed.length) rd[vn] = needed.map(recapRow)
            })
            if (Object.keys(rd).length === 0) {
              alert('All items on this order are now at or above par — nothing left to order.')
              router.push('/boh/ordering')
            } else {
              setOrderRows(byVendor)
              setRecapRows(rd)
              setStep('recap')
            }
          }
        }
      }

      setLoading(false)
    }
    init()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId, searchParams])

  const toggleCat = (cat) => {
    setSelectedCats(prev => {
      const next = new Set(prev)
      if (next.has(cat)) { next.delete(cat) } else { next.add(cat) }
      return next
    })
  }

  const buildOrderSheet = () => {
    const allItems = []
    CATEGORIES.filter(c => selectedCats.has(c.key)).forEach(c => {
      items.filter(i => i.category === c.key).forEach(item => allItems.push({ ...item, catLabel: c.label }))
    })
    if (!allItems.length) { alert('No items in selected categories.'); return }
    const byVendor = {}
    allItems.forEach(item => {
      const vendor = vendors.find(v => v.id === item.distributor_id)
      const key = vendor ? vendor.name : 'Unassigned'
      if (!byVendor[key]) byVendor[key] = []
      byVendor[key].push({
        ...item, vendorName: key, vendorObj: vendor,
        par: parseFloat(item.par) || 0,
        on_hand_count: 0,
        suggested: Math.max(0, Math.ceil(parseFloat(item.par) || 0))
      })
    })
    setOrderRows(byVendor)
    setStep('sheet')
  }

  const updateRow = (vendorName, idx, field, val) => {
    let currentRow = null
    setOrderRows(prev => {
      const next = { ...prev }
      const rows = [...next[vendorName]]
      rows[idx] = { ...rows[idx], [field]: val }
      const row = rows[idx]
      currentRow = row
      const par = field === 'par' ? val : (row.par || 0)
      const onHand = field === 'on_hand_count' ? val : (row.on_hand_count || 0)
      rows[idx].suggested = Math.max(0, Math.ceil(par - onHand))
      next[vendorName] = rows
      return next
    })
    if (field === 'par') {
      // NOTE: a Supabase query only runs when it is awaited or .then()'d. Without the .then() below the update is never sent.
      supabase.auth.getSession().then(({ data: { session } }) => {
        if (currentRow?.id) {
          supabase.from('inventory_items').update({ par: parseFloat(val) || 0 }).eq('id', currentRow.id).eq('user_id', ownerId || session.user.id)
            .then(({ error }) => { if (error) console.error('par save failed:', error) })
        }
      })
    }
    if (draftOrder && currentRow?.line_id) {
      const updateData = {}
      if (field === 'on_hand_count') updateData.shelf_count = parseFloat(val) || 0
      if (field === 'par') updateData.par = parseFloat(val) || 0
      if (Object.keys(updateData).length) {
        supabase.from('order_lines').update(updateData).eq('id', currentRow.line_id)
          .then(({ error }) => { if (error) console.error('draft line save failed:', error) })
      }
    }
  }

  // Inserts the NEW lines first and only then removes the previous ones, so a failed insert can never
  // leave an order without lines. oldLineIds is null for a brand-new order, otherwise the ids of the
  // order's existing lines. Returns { ok, inserted }. Keep identical in FOH and BOH.
  const replaceOrderLines = async (lines, oldLineIds) => {
    // Never replace an existing order's lines with an empty set (that is how orders used to lose their lines).
    if (lines.length === 0 && oldLineIds && oldLineIds.length > 0) {
      console.error('replaceOrderLines: refusing to replace ' + oldLineIds.length + ' existing line(s) with nothing')
      return { ok: false, inserted: [] }
    }
    let inserted = []
    if (lines.length > 0) {
      const { data, error } = await supabase.from('order_lines').insert(lines).select()
      inserted = data || []
      if (error || inserted.length !== lines.length) {
        console.error('order_lines insert error (rows returned: ' + inserted.length + ' of ' + lines.length + '):', error)
        if (inserted.length > 0) await supabase.from('order_lines').delete().in('id', inserted.map(l => l.id))
        return { ok: false, inserted: [] }
      }
    }
    if (oldLineIds && oldLineIds.length > 0) {
      const { error: deleteError } = await supabase.from('order_lines').delete().in('id', oldLineIds)
      if (deleteError) {
        console.error('order_lines cleanup error — rolling back new lines:', deleteError)
        if (inserted.length > 0) await supabase.from('order_lines').delete().in('id', inserted.map(l => l.id))
        return { ok: false, inserted: [] }
      }
    }
    return { ok: true, inserted }
  }

  const saveDraft = async () => {
    setSaving(true)
    const { data: { session } } = await supabase.auth.getSession()
    const ownerIdToUse = ownerId || session.user.id
    let order = draftOrder
    let oldLineIds = null

    if (!order) {
      const { data: newOrder, error: orderError } = await supabase.from('orders').insert({
        user_id: ownerIdToUse, status: 'draft', area: 'boh',
        receiving_status: 'pending', created_at: new Date().toISOString()
      }).select().single()
      if (orderError || !newOrder) {
        console.error('saveDraft order insert error:', orderError)
        setSaving(false)
        alert('Failed to create draft order. Please try again.')
        return
      }
      order = newOrder
      setDraftOrder(order)
    } else {
      const { data: oldLines, error: oldLinesError } = await supabase.from('order_lines').select('id').eq('order_id', order.id)
      if (oldLinesError) {
        console.error('saveDraft old lines read error:', oldLinesError)
        setSaving(false)
        alert('Failed to save. Nothing was changed — please try again.')
        return
      }
      oldLineIds = (oldLines || []).map(l => l.id)
    }

    const lines = []
    Object.keys(orderRows).forEach(vn => {
      orderRows[vn].forEach(row => {
        lines.push({
          order_id: order.id, user_id: ownerIdToUse, item_id: row.id, item_name: row.name,
          distributor_id: row.distributor_id || null, distributor_name: vn,
          par: row.par || 0, shelf_count: row.on_hand_count || 0, well_count: 0,
          suggested_qty: row.suggested, final_qty: row.suggested,
        })
      })
    })

    const { ok, inserted: insertedLines } = await replaceOrderLines(lines, oldLineIds)
    if (!ok) {
      if (!oldLineIds) { await supabase.from('orders').delete().eq('id', order.id); setDraftOrder(null) }
      setSaving(false)
      alert('Failed to save the order lines. Your previous draft was left as it was — please try again.')
      return
    }
    if (oldLineIds) {
      const { error: statusError } = await supabase.from('orders').update({ status: 'draft' }).eq('id', order.id)
      if (statusError) console.error('saveDraft status update error:', statusError)
    }

    const updatedRows = { ...orderRows }
    insertedLines?.forEach(line => {
      const vendorRows = updatedRows[line.distributor_name]
      if (!vendorRows) return
      const idx = vendorRows.findIndex(r => r.id === line.item_id)
      if (idx >= 0) updatedRows[line.distributor_name][idx].line_id = line.id
    })
    setOrderRows(updatedRows)
    setSaving(false)
    router.push('/boh/ordering')
  }

  const buildRecap = () => {
    const rd = {}
    Object.keys(orderRows).forEach(vn => {
      const needed = orderRows[vn].filter(r => r.suggested > 0)
      if (needed.length) rd[vn] = needed.map(recapRow)
    })
    if (!Object.keys(rd).length) { alert('No items need ordering.'); return }
    setRecapRows(rd)
    setStep('recap')
  }

  const updateRecapQty = (vendorName, idx, qty) => {
    setRecapRows(prev => {
      const next = { ...prev }
      const rows = [...next[vendorName]]
      rows[idx] = { ...rows[idx], overrideQty: qty, finalQty: qty }
      next[vendorName] = rows
      return next
    })
  }

  const updateRecapUnit = (vendorName, idx, unit) => {
    setRecapRows(prev => {
      const next = { ...prev }
      const rows = [...next[vendorName]]
      const qty = qtyInUnit(rows[idx], unit)
      rows[idx] = { ...rows[idx], orderUnit: unit, overrideQty: qty, finalQty: qty }
      next[vendorName] = rows
      return next
    })
  }

  const openAddItemModal = () => {
    setAddItemStep('search')
    setAddItemSearchTerm('')
    setAvailableToAdd([])
    setNewItemForm({ name: '', category: 'proteins', unit: 'lb', on_menu: true })
    setShowAddItemModal(true)
  }

  const searchItemsToAdd = async (term) => {
    setAddItemSearchTerm(term)
    if (!term.trim()) { setAvailableToAdd([]); return }
    const { data: { session } } = await supabase.auth.getSession()
    const ownerIdToUse = ownerId || session.user.id
    const { data: allItems } = await supabase
      .from('inventory_items').select('*').eq('user_id', ownerIdToUse).eq('area', 'boh').ilike('name', `%${term}%`).limit(10)
    const itemsInOrder = new Set()
    Object.keys(orderRows).forEach(vn => { orderRows[vn].forEach(row => { itemsInOrder.add(row.id) }) })
    setAvailableToAdd((allItems || []).filter(item => !itemsInOrder.has(item.id)))
  }

  const addExistingItem = async (item) => {
    const { data: { session } } = await supabase.auth.getSession()
    const ownerIdToUse = ownerId || session.user.id
    if (!item.on_menu) {
      await supabase.from('inventory_items').update({ on_menu: true }).eq('id', item.id).eq('user_id', ownerIdToUse)
      item = { ...item, on_menu: true }
    }
    const vendorName = item.distributor_id
      ? (vendors.find(v => v.id === item.distributor_id)?.name || 'Unassigned') : 'Unassigned'
    setOrderRows(prev => {
      const next = { ...prev }
      if (!next[vendorName]) next[vendorName] = []
      const catLabel = CATEGORIES.find(c => c.key === item.category)?.label || item.category
      next[vendorName].push({ ...item, catLabel, vendorName, par: parseFloat(item.par) || 0, on_hand_count: 0, suggested: Math.max(0, Math.ceil(parseFloat(item.par) || 0)) })
      return next
    })
    setShowAddItemModal(false)
  }

  const createNewItem = async () => {
    const { data: { session } } = await supabase.auth.getSession()
    const ownerIdToUse = ownerId || session.user.id
    if (!newItemForm.name.trim()) { alert('Please enter an item name.'); return }
    const { data: createdItem, error: createError } = await supabase
      .from('inventory_items').insert({
        user_id: ownerIdToUse, area: 'boh',
        name: newItemForm.name.trim(), category: newItemForm.category,
        unit: newItemForm.unit, on_menu: newItemForm.on_menu,
        on_hand: 0, par: 0, unit_cost: 0, distributor_id: null,
        item_type: newItemForm.unit === 'case' ? 'case' : 'unit'
      }).select().single()
    if (createError || !createdItem) { console.error('Create item error:', createError); alert('Failed to create item. Please try again.'); return }
    const vendorName = 'Unassigned'
    setOrderRows(prev => {
      const next = { ...prev }
      if (!next[vendorName]) next[vendorName] = []
      const catLabel = CATEGORIES.find(c => c.key === createdItem.category)?.label || createdItem.category
      next[vendorName].push({ ...createdItem, catLabel, vendorName, par: 0, on_hand_count: 0, suggested: 0 })
      return next
    })
    setShowAddItemModal(false)
  }

  const removeItemFromOrder = async (vendorName, idx) => {
    const { data: { session } } = await supabase.auth.getSession()
    const ownerIdToUse = ownerId || session.user.id
    const row = orderRows[vendorName][idx]
    await supabase.from('inventory_items').update({ on_menu: false }).eq('id', row.id).eq('user_id', ownerIdToUse)
    setOrderRows(prev => {
      const next = { ...prev }
      const rows = [...next[vendorName]]
      rows.splice(idx, 1)
      if (rows.length === 0) { delete next[vendorName] } else { next[vendorName] = rows }
      return next
    })
    setRecapRows(prev => {
      const next = { ...prev }
      if (next[vendorName]) {
        const recapIdx = next[vendorName].findIndex(r => r.id === row.id)
        if (recapIdx >= 0) {
          next[vendorName].splice(recapIdx, 1)
          if (next[vendorName].length === 0) { delete next[vendorName] }
        }
      }
      return next
    })
  }

  const markAsReady = async () => {
    if (Object.keys(recapRows).length === 0) { alert('No items to order — nothing to mark as ready.'); return }
    setSaving(true)
    const { data: { session } } = await supabase.auth.getSession()
    const ownerIdToUse = ownerId || session.user.id
    let order = draftOrder || readyOrder
    let oldLineIds = null
    if (!order) {
      const { data: newOrder, error: orderError } = await supabase.from('orders').insert({
        user_id: ownerIdToUse, status: 'ready', area: 'boh',
        receiving_status: 'pending', created_at: new Date().toISOString()
      }).select().single()
      if (orderError || !newOrder) {
        console.error('markAsReady order insert error:', orderError)
        setSaving(false)
        alert('Failed to save the order. Nothing was changed — please try again.')
        return
      }
      order = newOrder
    } else {
      const { data: oldLines, error: oldLinesError } = await supabase.from('order_lines').select('id').eq('order_id', order.id)
      if (oldLinesError) {
        console.error('markAsReady old lines read error:', oldLinesError)
        setSaving(false)
        alert('Failed to save. Nothing was changed — please try again.')
        return
      }
      oldLineIds = (oldLines || []).map(l => l.id)
    }
    const lines = []
    Object.keys(recapRows).forEach(vn => {
      recapRows[vn].forEach(row => {
        lines.push({
          order_id: order.id, user_id: ownerIdToUse, item_id: row.id, item_name: row.name,
          distributor_id: row.distributor_id || null, distributor_name: vn,
          par: row.par || 0, shelf_count: row.on_hand_count || 0, well_count: 0,
          suggested_qty: row.suggested, final_qty: row.finalQty, unit: row.orderUnit || row.unit || null,
        })
      })
    })
    const { ok } = await replaceOrderLines(lines, oldLineIds)
    if (!ok) {
      if (!oldLineIds) await supabase.from('orders').delete().eq('id', order.id)
      setSaving(false)
      alert('Failed to save the order lines. Your previous order was left as it was — please try again.')
      return
    }
    if (oldLineIds) {
      const { error: statusError } = await supabase.from('orders').update({ status: 'ready' }).eq('id', order.id)
      if (statusError) console.error('markAsReady status update error:', statusError)
    }
    setReadyOrder(order)
    setSaving(false)
    router.push('/boh/ordering')
  }

  const submitOrder = async () => {
    if (Object.keys(recapRows).length === 0) { alert('No items to order — nothing to submit.'); return }
    setSubmitting(true)
    const { data: { session } } = await supabase.auth.getSession()
    const ownerIdToUse = ownerId || session.user.id
    const { data: profile } = await supabase.from('profiles').select('first_name, last_name, bar_name').eq('id', session.user.id).single()
    const managerName = `${profile?.first_name || ''} ${profile?.last_name || ''}`.trim()
    const barName = profile?.bar_name || 'Your Bar'
    const orderDate = new Date().toLocaleDateString()

    let order = draftOrder || readyOrder
    let oldLineIds = null
    if (!order) {
      const { data: newOrder, error: orderError } = await supabase.from('orders').insert({
        user_id: ownerIdToUse, status: 'submitted', area: 'boh',
        receiving_status: 'pending', submitted_at: new Date().toISOString()
      }).select().single()
      if (orderError || !newOrder) {
        console.error('submitOrder order insert error:', orderError)
        setSubmitting(false)
        alert('Failed to save the order. Nothing was sent — please try again.')
        return
      }
      order = newOrder
    } else {
      const { data: oldLines, error: oldLinesError } = await supabase.from('order_lines').select('id').eq('order_id', order.id)
      if (oldLinesError) {
        console.error('submitOrder old lines read error:', oldLinesError)
        setSubmitting(false)
        alert('Failed to save. Nothing was changed — please try again.')
        return
      }
      oldLineIds = (oldLines || []).map(l => l.id)
    }

    const lines = []
    Object.keys(recapRows).forEach(vn => {
      recapRows[vn].forEach(row => {
        lines.push({
          order_id: order.id, user_id: ownerIdToUse, item_id: row.id, item_name: row.name,
          distributor_id: row.distributor_id || null, distributor_name: vn,
          par: row.par || 0, shelf_count: row.on_hand_count || 0, well_count: 0,
          suggested_qty: row.suggested, final_qty: row.finalQty, unit: row.orderUnit || row.unit || null,
        })
      })
    })

    const { ok } = await replaceOrderLines(lines, oldLineIds)
    if (!ok) {
      if (!oldLineIds) await supabase.from('orders').delete().eq('id', order.id)
      setSubmitting(false)
      alert('Failed to save the order, so it was NOT sent to your distributors. Your previous order was left as it was — please try again.')
      return
    }
    if (oldLineIds) {
      const { error: statusError } = await supabase.from('orders').update({ status: 'submitted', submitted_at: new Date().toISOString() }).eq('id', order.id)
      if (statusError) console.error('submitOrder status update error:', statusError)
    }

    const vendorGroups = {}
    lines.forEach(line => {
      if (!vendorGroups[line.distributor_name]) vendorGroups[line.distributor_name] = { name: line.distributor_name, id: line.distributor_id, lines: [] }
      vendorGroups[line.distributor_name].lines.push(line)
    })

    const distIds = [...new Set(lines.map(l => l.distributor_id).filter(Boolean))]
    const { data: distContacts } = await supabase.from('vendors').select('id, name, email, phone, order_method').in('id', distIds)

    for (const [, group] of Object.entries(vendorGroups)) {
      const contact = distContacts?.find(d => d.id === group.id)
      if (!contact) continue
      const orderLines = group.lines.filter(l => l.final_qty > 0)
      if (orderLines.length === 0) continue
      if (contact.email && (contact.order_method?.toLowerCase() === 'email' || contact.order_method?.toLowerCase() === 'both')) {
        try { await fetch('/api/email/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ distributorName: contact.name, distributorEmail: contact.email, barName, managerName, orderLines, orderId: order.id, orderDate }) }) } catch (err) { console.error('Order email failed for', contact.name, err) }
      }
      // BOH vendors use 'Text' (capitalized) as the SMS order method value
      if (contact.phone && (contact.order_method === 'Text' || contact.order_method?.toLowerCase() === 'sms' || contact.order_method?.toLowerCase() === 'both')) {
        try { await fetch('/api/sms/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ distributorPhone: contact.phone, barName, managerName, orderLines, orderId: order.id, orderDate }) }) } catch (err) { console.error('Order SMS failed for', contact.name, err) }
      }
    }

    try {
      const distGroupsForPDF = Object.entries(vendorGroups).map(([name, group]) => {
        const contact = distContacts?.find(d => d.id === group.id)
        return { name, email: contact?.email || null, lines: group.lines.filter(l => l.final_qty > 0) }
      }).filter(g => g.lines.length > 0)
      const totalItems = distGroupsForPDF.reduce((sum, g) => sum + g.lines.length, 0)
      const pdfRes = await fetch('/api/orders/generate-pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orderId: order.id, userId: session.user.id, barName, managerName, orderDate, distributorGroups: distGroupsForPDF, totalItems }) })
      const pdfData = await pdfRes.json()
      if (pdfData.pdfUrl) {
        await fetch('/api/email/order-confirmation', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: session.user.email, barName, managerName, orderDate, orderId: order.id, pdfUrl: pdfData.pdfUrl, distributorGroups: distGroupsForPDF, totalItems }) })
      }
    } catch (err) { console.error('PDF/email confirmation error:', err) }

    setSubmitting(false)
    setSubmitted(true)
  }

  if (loading) return (
    <div style={{ minHeight: '100vh', background: '#f5f5f3', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ color: '#aaa', fontSize: '14px' }}>Loading...</div>
    </div>
  )

  if (submitted) return (
    <div style={{ minHeight: '100vh', background: '#f5f5f3', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif', padding: '20px' }}>
      <div style={{ background: '#fff', border: '1px solid #e8e8e8', borderRadius: '16px', padding: '48px 32px', textAlign: 'center', maxWidth: '400px', width: '100%' }}>
        <div style={{ fontSize: '52px', marginBottom: '16px' }}>✅</div>
        <h2 style={{ fontSize: '20px', fontWeight: '500', color: '#000', marginBottom: '8px' }}>Order submitted!</h2>
        <p style={{ fontSize: '14px', color: '#aaa', marginBottom: '28px' }}>Your BOH order has been sent to your vendors.</p>
        <button onClick={() => router.push('/boh/ordering')} style={{ background: '#F5B800', color: '#000', border: 'none', padding: '12px 28px', borderRadius: '8px', fontSize: '14px', fontWeight: '700', cursor: 'pointer', width: '100%' }}>← Back to BOH Ordering</button>
      </div>
    </div>
  )

  const inputStyle = { width: '100%', background: '#fafafa', border: '1px solid #e8e8e8', borderRadius: '8px', padding: '9px 12px', fontSize: '14px', color: '#000', boxSizing: 'border-box' }
  const labelStyle = { display: 'block', fontSize: '11px', color: '#999', marginBottom: '5px', textTransform: 'uppercase', letterSpacing: '0.5px' }

  return (
    <div style={{ minHeight: '100vh', background: '#f5f5f3', fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif' }}>
      <AppHeader>
        <button onClick={() => step === 'select' ? router.push('/boh/ordering') : setStep(step === 'recap' ? 'sheet' : 'select')}
          style={{ background: '#333', border: 'none', color: '#fff', padding: '6px 12px', borderRadius: '6px', fontSize: '12px', cursor: 'pointer' }}>
          ← {step === 'select' ? 'BOH Ordering' : step === 'sheet' ? 'Categories' : 'Order Sheet'}
        </button>
      </AppHeader>

      <div style={{ padding: isMobile ? '16px' : '28px 24px', maxWidth: '1100px', margin: '0 auto' }}>

        {step === 'select' && (
          <>
            <h1 style={{ fontSize: isMobile ? '17px' : '20px', fontWeight: '500', color: '#000', marginBottom: '6px' }}>Build BOH Order</h1>
            <p style={{ color: '#999', fontSize: '13px', marginBottom: '20px' }}>Select which categories to include.</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: '10px', marginBottom: '20px' }}>
              {CATEGORIES.map(c => {
                const count = items.filter(i => i.category === c.key).length
                const selected = selectedCats.has(c.key)
                return (
                  <div key={c.key} onClick={() => toggleCat(c.key)}
                    style={{ background: '#fff', border: `2px solid ${selected ? '#F5B800' : '#e8e8e8'}`, borderRadius: '12px', padding: isMobile ? '12px' : '16px', cursor: 'pointer', textAlign: 'center', transition: 'border-color .15s', boxShadow: selected ? '0 2px 12px rgba(245,184,0,.12)' : 'none' }}>
                    <div style={{ fontSize: isMobile ? '24px' : '28px', marginBottom: '4px' }}>{c.icon}</div>
                    <div style={{ fontSize: isMobile ? '12px' : '13px', fontWeight: '600', color: '#000', marginBottom: '2px' }}>{c.label}</div>
                    <div style={{ fontSize: '11px', color: '#aaa' }}>{count} item{count !== 1 ? 's' : ''}</div>
                  </div>
                )
              })}
            </div>
            <button onClick={buildOrderSheet} style={{ width: '100%', background: '#F5B800', color: '#000', border: 'none', padding: '14px', borderRadius: '10px', fontSize: '15px', fontWeight: '700', cursor: 'pointer' }}>
              Build Order Sheet →
            </button>
          </>
        )}

        {step === 'sheet' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '6px' }}>
              <h1 style={{ fontSize: isMobile ? '17px' : '20px', fontWeight: '500', color: '#000' }}>BOH Order Sheet</h1>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {draftOrder && <span style={{ background: '#FAEEDA', color: '#854F0B', border: '1px solid #f0c080', borderRadius: '10px', fontSize: '11px', padding: '3px 10px', fontWeight: '500' }}>Draft saved</span>}
                <button onClick={() => window.print()} style={{ background: '#fff', color: '#555', border: '1px solid #e8e8e8', borderRadius: '8px', padding: '6px 12px', fontSize: '12px', fontWeight: '600', cursor: 'pointer' }}>
                  🖨️ Print
                </button>
              </div>
            </div>
            <div style={{ background: '#fffbe6', border: '1px solid #f0d060', borderRadius: '8px', padding: '10px 14px', marginBottom: '16px', fontSize: '12px', color: '#a07800' }}>
              💡 Enter what you have on hand — suggested qty calculates automatically.
            </div>
            <PrintOrderSheet title="BOH Order Sheet" itemLabel="Item" groups={orderRows}
              getMethod={name => vendors.find(d => d.name === name)?.order_method}
              getHistory={getItemHistory} getAverage={getItemHistoryAvg} />
            {Object.keys(orderRows).map(vn => {
              const vendor = vendors.find(v => v.name === vn)
              return (
                <div key={vn} style={{ marginBottom: '20px' }}>
                  <div style={{ background: '#111', borderRadius: '10px 10px 0 0', padding: '10px 16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '14px' }}>🚚</span>
                    <span style={{ fontWeight: '600', color: '#fff', fontSize: '13px' }}>{vn}</span>
                    {vendor?.order_method && <span style={{ marginLeft: 'auto', background: '#F5B800', color: '#000', borderRadius: '10px', fontSize: '10px', padding: '2px 8px', fontWeight: '600' }}>{vendor.order_method}</span>}
                  </div>
                  <div style={{ background: '#fff', border: '1px solid #e8e8e8', borderTop: 'none', borderRadius: '0 0 10px 10px', overflow: 'hidden' }}>
                    {isMobile ? (
                      orderRows[vn].map((row, ri) => {
                        const hist = getItemHistory(row.id)
                        const avg = getItemHistoryAvg(row.id)
                        return (
                          <div key={row.id} style={{ padding: '12px 14px', borderBottom: '1px solid #f5f5f5' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '4px' }}>
                              <div style={{ fontSize: '13px', fontWeight: '500', color: '#000' }}>
                                {row.name}<span style={{ marginLeft: '8px', fontSize: '11px', color: '#aaa', fontWeight: '400' }}>{row.unit || ''}</span>
                              </div>
                              <button onClick={() => removeItemFromOrder(vn, ri)} style={{ background: '#ff4444', color: '#fff', border: 'none', borderRadius: '4px', width: '24px', height: '24px', cursor: 'pointer', fontSize: '14px', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>✕</button>
                            </div>
                            <div style={{ fontSize: '10px', color: '#aaa', marginBottom: '8px' }}>
                              {hist.length > 0 ? (
                                <>Last 4: {hist.map(h => h.qty).join(' · ')} <span style={{ color: '#888', fontWeight: '600' }}>(avg {avg.toFixed(1)})</span></>
                              ) : (
                                <span style={{ color: '#ccc' }}>No order history yet</span>
                              )}
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                              <div>
                                <div style={{ fontSize: '10px', color: '#aaa', marginBottom: '4px', textTransform: 'uppercase' }}>Par</div>
                                <input type="number" min="0" step="0.01" value={parseFloat(row.par) || 0} onChange={e => updateRow(vn, ri, 'par', parseFloat(e.target.value) || 0)}
                                  style={{ width: '100%', textAlign: 'center', border: '1px solid #e8e8e8', borderRadius: '6px', padding: '6px', fontSize: '16px', background: '#fafafa' }} />
                              </div>
                              <div>
                                <div style={{ fontSize: '10px', color: '#aaa', marginBottom: '4px', textTransform: 'uppercase' }}>On Hand</div>
                                <input type="number" min="0" step="0.01" value={row.on_hand_count === 0 ? '' : row.on_hand_count} onChange={e => updateRow(vn, ri, 'on_hand_count', parseFloat(e.target.value) || 0)}
                                  style={{ width: '100%', textAlign: 'center', border: '1px solid #F5B800', borderRadius: '6px', padding: '6px', fontSize: '16px', background: '#fffbe6', fontWeight: '600' }} />
                              </div>
                              <div>
                                <div style={{ fontSize: '10px', color: '#aaa', marginBottom: '4px', textTransform: 'uppercase' }}>Suggested</div>
                                <div style={{ textAlign: 'center', padding: '6px', fontSize: '16px', fontWeight: '700', color: row.suggested > 0 ? '#3B6D11' : '#ccc' }}>{row.suggested}</div>
                              </div>
                            </div>
                          </div>
                        )
                      })
                    ) : (
                      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                        <thead>
                          <tr>{['Item', 'Category', 'Unit', 'Last 4 Orders', 'Avg', 'Par', 'On Hand', 'Suggested', ''].map((h, i) => (
                            <th key={i} style={{ textAlign: i > 2 && i < 8 ? 'center' : 'left', fontSize: '10px', color: '#aaa', textTransform: 'uppercase', letterSpacing: '.4px', padding: '8px 10px', borderBottom: '1px solid #f0f0f0', background: '#fafafa', width: i === 8 ? '40px' : 'auto' }}>{h}</th>
                          ))}</tr>
                        </thead>
                        <tbody>
                          {orderRows[vn].map((row, ri) => {
                            const hist = getItemHistory(row.id)
                            const avg = getItemHistoryAvg(row.id)
                            return (
                              <tr key={row.id} style={{ borderBottom: '1px solid #f8f8f8' }}>
                                <td style={{ padding: '8px 10px', fontSize: '12px' }}><div style={{ fontWeight: '500', color: '#000' }}>{row.name}</div>{row.notes && <div style={{ fontSize: '10px', color: '#aaa', marginTop: '1px' }}>{row.notes}</div>}</td>
                                <td style={{ padding: '8px 10px', fontSize: '11px', color: '#888' }}>{row.catLabel}</td>
                                <td style={{ padding: '8px 10px', fontSize: '11px', color: '#888' }}>{row.unit || '--'}</td>
                                <td style={{ padding: '8px 10px', textAlign: 'center', fontSize: '11px', color: '#888' }}>
                                  {hist.length > 0 ? hist.map(h => h.qty).join(' · ') : <span style={{ color: '#ccc' }}>--</span>}
                                </td>
                                <td style={{ padding: '8px 10px', textAlign: 'center', fontSize: '12px', fontWeight: '600', color: avg !== null ? '#555' : '#ccc' }}>
                                  {avg !== null ? avg.toFixed(1) : '--'}
                                </td>
                                <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                                  <input type="number" min="0" step="0.01" value={parseFloat(row.par) || 0} onChange={e => updateRow(vn, ri, 'par', parseFloat(e.target.value) || 0)}
                                    style={{ width: '60px', textAlign: 'center', border: '1px solid #e8e8e8', borderRadius: '6px', padding: '4px', fontSize: '12px', background: '#fafafa' }} />
                                </td>
                                <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                                  <input type="number" min="0" step="0.01" value={row.on_hand_count === 0 ? '' : row.on_hand_count} onChange={e => updateRow(vn, ri, 'on_hand_count', parseFloat(e.target.value) || 0)}
                                    style={{ width: '64px', textAlign: 'center', border: '1px solid #F5B800', borderRadius: '6px', padding: '4px', fontSize: '12px', background: '#fffbe6', fontWeight: '500' }} />
                                </td>
                                <td style={{ padding: '8px 10px', textAlign: 'center', fontWeight: '600', color: row.suggested > 0 ? '#3B6D11' : '#ccc', fontSize: '12px' }}>{row.suggested}</td>
                                <td style={{ padding: '6px 8px', textAlign: 'center' }}>
                                  <button onClick={() => removeItemFromOrder(vn, ri)} style={{ background: '#ff4444', color: '#fff', border: 'none', borderRadius: '4px', width: '28px', height: '28px', cursor: 'pointer', fontSize: '14px', fontWeight: 'bold', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )
            })}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 2fr', gap: '10px', marginTop: '8px' }}>
              <button onClick={openAddItemModal} style={{ background: '#e8f5e9', color: '#2e7d32', border: '1px solid #a5d6a7', padding: '14px', borderRadius: '10px', fontSize: '14px', fontWeight: '600', cursor: 'pointer' }}>
                ➕ Add Item
              </button>
              <button onClick={saveDraft} disabled={saving} style={{ background: '#fff', color: '#555', border: '1px solid #e8e8e8', padding: '14px', borderRadius: '10px', fontSize: '14px', fontWeight: '600', cursor: saving ? 'not-allowed' : 'pointer' }}>
                {saving ? 'Saving...' : '💾 Save Draft'}
              </button>
              <button onClick={buildRecap} style={{ background: '#F5B800', color: '#000', border: 'none', padding: '14px', borderRadius: '10px', fontSize: '15px', fontWeight: '700', cursor: 'pointer' }}>
                Review Order →
              </button>
            </div>
          </>
        )}

        {step === 'recap' && (
          <>
            <h1 style={{ fontSize: isMobile ? '17px' : '20px', fontWeight: '500', color: '#000', marginBottom: '6px' }}>BOH Order Recap</h1>
            <p style={{ color: '#999', fontSize: '13px', marginBottom: '16px' }}>Adjust quantities and units if needed.</p>
            {Object.keys(recapRows).map(vn => {
              const vendor = vendors.find(v => v.name === vn)
              return (
                <div key={vn} style={{ marginBottom: '20px' }}>
                  <div style={{ background: '#111', borderRadius: '10px 10px 0 0', padding: '10px 16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ fontSize: '14px' }}>🚚</span>
                    <span style={{ fontWeight: '600', color: '#fff', fontSize: '13px' }}>{vn}</span>
                    {vendor?.email && !isMobile && <span style={{ fontSize: '11px', color: '#aaa', marginLeft: '8px' }}>{vendor.email}</span>}
                  </div>
                  <div style={{ background: '#fff', border: '1px solid #e8e8e8', borderTop: 'none', borderRadius: '0 0 10px 10px', overflow: 'hidden' }}>
                    {isMobile ? (
                      recapRows[vn].map((row, ri) => {
                        const unitOptions = getUnitOptions(row)
                        const canSwitch = canSwitchUnit(row)
                        return (
                          <div key={row.id} style={{ padding: '14px', borderBottom: '1px solid #f5f5f5' }}>
                            <div style={{ fontSize: '14px', fontWeight: '500', color: '#000', marginBottom: '10px' }}>{row.name}</div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                              <div style={{ background: '#fafafa', borderRadius: '8px', padding: '8px 12px' }}>
                                <div style={{ fontSize: '10px', color: '#aaa', marginBottom: '2px', textTransform: 'uppercase' }}>On Hand</div>
                                <div style={{ fontSize: '15px', fontWeight: '600', color: '#000' }}>{Number(row.on_hand_count || 0).toFixed(2)}</div>
                              </div>
                              <div style={{ background: '#fafafa', borderRadius: '8px', padding: '8px 12px' }}>
                                <div style={{ fontSize: '10px', color: '#aaa', marginBottom: '2px', textTransform: 'uppercase' }}>Suggested</div>
                                <div style={{ fontSize: '15px', fontWeight: '700', color: '#3B6D11' }}>{row.suggested}</div>
                              </div>
                            </div>
                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                              <div>
                                <div style={{ fontSize: '10px', color: '#aaa', marginBottom: '4px', textTransform: 'uppercase' }}>Order Qty</div>
                                <input type="number" min="0" step="0.01" value={row.overrideQty === 0 ? '' : row.overrideQty} onChange={e => updateRecapQty(vn, ri, parseFloat(e.target.value) || 0)}
                                  style={{ width: '100%', border: '1px solid #e8e8e8', borderRadius: '8px', padding: '8px 12px', fontSize: '16px', background: '#fafafa', fontWeight: '600' }} />
                              </div>
                              <div>
                                <div style={{ fontSize: '10px', color: '#aaa', marginBottom: '4px', textTransform: 'uppercase' }}>Unit</div>
                                {canSwitch && unitOptions.length > 1 ? (
                                  <select value={row.orderUnit} onChange={e => updateRecapUnit(vn, ri, e.target.value)} style={{ width: '100%', border: '1px solid #e8e8e8', borderRadius: '8px', padding: '8px 12px', fontSize: '14px', background: '#fafafa', color: '#000' }}>
                                    {unitOptions.map(u => <option key={u} value={u}>{u}</option>)}
                                  </select>
                                ) : (
                                  <div style={{ padding: '8px 12px', fontSize: '14px', fontWeight: '500', color: '#555', background: '#fafafa', borderRadius: '8px', border: '1px solid #e8e8e8' }}>{row.orderUnit}</div>
                                )}
                              </div>
                            </div>
                            <div style={{ marginTop: '8px', fontSize: '13px', fontWeight: '700', color: '#3B6D11', textAlign: 'right' }}>Final: {row.finalQty} {row.orderUnit}{caseNote(row)}</div>
                          </div>
                        )
                      })
                    ) : (
                      <table style={{ width: '100%', borderCollapse: 'collapse', tableLayout: 'fixed' }}>
                        <thead>
                          <tr>{['Item', 'On Hand', 'Par', 'Suggested', 'Order Qty', 'Unit', 'Final'].map((h, i) => (
                            <th key={i} style={{ textAlign: i > 1 ? 'center' : 'left', fontSize: '10px', color: '#aaa', textTransform: 'uppercase', letterSpacing: '.4px', padding: '8px 12px', borderBottom: '1px solid #f0f0f0', background: '#fafafa' }}>{h}</th>
                          ))}</tr>
                        </thead>
                        <tbody>
                          {recapRows[vn].map((row, ri) => {
                            const unitOptions = getUnitOptions(row)
                            const canSwitch = canSwitchUnit(row)
                            return (
                              <tr key={row.id} style={{ borderBottom: '1px solid #f8f8f8' }}>
                                <td style={{ padding: '10px 12px', fontSize: '13px' }}><div style={{ fontWeight: '500', color: '#000' }}>{row.name}</div>{row.notes && <div style={{ fontSize: '10px', color: '#aaa', marginTop: '1px' }}>{row.notes}</div>}</td>
                                <td style={{ padding: '10px 12px', textAlign: 'center', color: '#555', fontSize: '12px' }}>{Number(row.on_hand_count || 0).toFixed(2)}</td>
                                <td style={{ padding: '10px 12px', textAlign: 'center', color: '#555', fontSize: '12px' }}>{row.par || 0}</td>
                                <td style={{ padding: '10px 12px', textAlign: 'center', color: '#3B6D11', fontWeight: '600' }}>{row.suggested}</td>
                                <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                                  <input type="number" min="0" step="0.01" value={row.overrideQty === 0 ? '' : row.overrideQty} onChange={e => updateRecapQty(vn, ri, parseFloat(e.target.value) || 0)}
                                    style={{ width: '70px', textAlign: 'center', border: '1px solid #e8e8e8', borderRadius: '6px', padding: '5px', fontSize: '13px', background: '#fafafa' }} />
                                </td>
                                <td style={{ padding: '8px 12px', textAlign: 'center' }}>
                                  {canSwitch && unitOptions.length > 1 ? (
                                    <select value={row.orderUnit} onChange={e => updateRecapUnit(vn, ri, e.target.value)} style={{ background: '#fafafa', border: '1px solid #e8e8e8', borderRadius: '6px', padding: '5px 8px', fontSize: '12px', color: '#000', cursor: 'pointer' }}>
                                      {unitOptions.map(u => <option key={u} value={u}>{u}</option>)}
                                    </select>
                                  ) : (
                                    <span style={{ fontSize: '12px', color: '#555', fontWeight: '500' }}>{row.orderUnit}</span>
                                  )}
                                </td>
                                <td style={{ padding: '10px 12px', textAlign: 'center', fontWeight: '600', color: '#3B6D11', fontSize: '13px' }}>
                                  {row.finalQty} <span style={{ fontSize: '11px', color: '#aaa', fontWeight: '400' }}>{row.orderUnit}</span>
                                  {caseNote(row)}
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              )
            })}
            <div style={{ display: 'grid', gridTemplateColumns: can('submit_order') ? '1fr 1fr' : '1fr', gap: '10px', marginTop: '8px' }}>
              <button onClick={markAsReady} disabled={saving} style={{ background: '#fff', color: '#3B6D11', border: '2px solid #3B6D11', padding: '14px', borderRadius: '10px', fontSize: '14px', fontWeight: '700', cursor: saving ? 'not-allowed' : 'pointer' }}>
                {saving ? 'Saving...' : '✓ Mark as Ready'}
              </button>
              {can('submit_order') && (
                <button onClick={submitOrder} disabled={submitting} style={{ background: submitting ? '#ccc' : '#333', color: '#fff', border: 'none', padding: '14px', borderRadius: '10px', fontSize: '15px', fontWeight: '700', cursor: submitting ? 'not-allowed' : 'pointer' }}>
                  {submitting ? 'Submitting...' : '✉️ Submit Order'}
                </button>
              )}
            </div>
          </>
        )}

        {/* Add Item Modal */}
        {showAddItemModal && (
          <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
            <div style={{ background: '#fff', borderRadius: '12px', padding: '24px', maxWidth: '500px', width: '90%', maxHeight: '80vh', overflow: 'auto', boxShadow: '0 4px 16px rgba(0,0,0,0.2)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                <h2 style={{ fontSize: '18px', fontWeight: '600', color: '#000', margin: 0 }}>Add Item to Order</h2>
                <button onClick={() => setShowAddItemModal(false)} style={{ background: 'none', border: 'none', fontSize: '24px', color: '#999', cursor: 'pointer' }}>✕</button>
              </div>

              {addItemStep === 'search' && (
                <>
                  <div style={{ marginBottom: '16px' }}>
                    <label style={labelStyle}>Search Existing Items</label>
                    <input type="text" placeholder="Search by name..." value={addItemSearchTerm} onChange={e => searchItemsToAdd(e.target.value)}
                      style={{ ...inputStyle, fontSize: '16px' }} />
                  </div>
                  {availableToAdd.length > 0 ? (
                    <div style={{ background: '#fafafa', borderRadius: '8px', maxHeight: '300px', overflow: 'auto', marginBottom: '16px' }}>
                      {availableToAdd.map(item => (
                        <button key={item.id} onClick={() => addExistingItem(item)}
                          style={{ width: '100%', padding: '12px', border: 'none', background: 'none', borderBottom: '1px solid #e8e8e8', textAlign: 'left', cursor: 'pointer', fontSize: '14px', color: '#000' }}
                          onMouseEnter={e => e.currentTarget.style.background = '#f0f0f0'}
                          onMouseLeave={e => e.currentTarget.style.background = 'none'}>
                          <div style={{ fontWeight: '500' }}>{item.name}</div>
                          <div style={{ fontSize: '12px', color: '#999', marginTop: '2px' }}>{item.category} • {item.unit}</div>
                        </button>
                      ))}
                    </div>
                  ) : addItemSearchTerm ? (
                    <div style={{ padding: '16px', textAlign: 'center', color: '#999', fontSize: '13px', marginBottom: '16px' }}>No matching items found.</div>
                  ) : null}
                  <button onClick={() => setAddItemStep('create')}
                    style={{ width: '100%', padding: '12px', border: '1px solid #ddd', borderRadius: '8px', background: '#fff', fontSize: '14px', fontWeight: '500', color: '#555', cursor: 'pointer' }}>
                    ➕ Create New Item
                  </button>
                </>
              )}

              {addItemStep === 'create' && (
                <>
                  <div style={{ marginBottom: '14px' }}>
                    <label style={labelStyle}>Item Name *</label>
                    <input type="text" placeholder="e.g., Ribeye Steak" value={newItemForm.name} onChange={e => setNewItemForm({ ...newItemForm, name: e.target.value })}
                      style={{ ...inputStyle, fontSize: '16px' }} />
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '14px' }}>
                    <div>
                      <label style={labelStyle}>Category</label>
                      <select value={newItemForm.category} onChange={e => setNewItemForm({ ...newItemForm, category: e.target.value })} style={inputStyle}>
                        <option value="proteins">Proteins</option>
                        <option value="produce">Produce</option>
                        <option value="dairy">Dairy</option>
                        <option value="dry_goods">Dry Goods</option>
                        <option value="dry_spices">Dry Spices</option>
                        <option value="oils_fats">Oils &amp; Fats</option>
                        <option value="sauces">Sauces</option>
                        <option value="misc">Misc</option>
                      </select>
                    </div>
                    <div>
                      <label style={labelStyle}>Unit</label>
                      <select value={newItemForm.unit} onChange={e => setNewItemForm({ ...newItemForm, unit: e.target.value })} style={inputStyle}>
                        <option value="lb">Lb</option>
                        <option value="case">Case</option>
                        <option value="each">Each</option>
                        <option value="oz">Oz</option>
                        <option value="count">Count</option>
                      </select>
                    </div>
                  </div>
                  <div style={{ marginBottom: '16px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <input type="checkbox" id="onMenuBOH" checked={newItemForm.on_menu} onChange={e => setNewItemForm({ ...newItemForm, on_menu: e.target.checked })} style={{ cursor: 'pointer', width: '16px', height: '16px' }} />
                    <label htmlFor="onMenuBOH" style={{ fontSize: '14px', color: '#555', cursor: 'pointer', margin: 0 }}>Add to menu for future orders</label>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                    <button onClick={() => setAddItemStep('search')}
                      style={{ padding: '12px', border: '1px solid #e8e8e8', borderRadius: '8px', background: '#fff', fontSize: '14px', fontWeight: '600', color: '#555', cursor: 'pointer' }}>
                      ← Back
                    </button>
                    <button onClick={createNewItem}
                      style={{ padding: '12px', border: 'none', borderRadius: '8px', background: '#3B6D11', color: '#fff', fontSize: '14px', fontWeight: '600', cursor: 'pointer' }}>
                      Create &amp; Add
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

export default function BOHOrderPage() {
  return (
    <Suspense fallback={
      <div style={{ minHeight: '100vh', background: '#f5f5f3', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ color: '#aaa', fontSize: '14px' }}>Loading...</div>
      </div>
    }>
      <BOHOrder />
    </Suspense>
  )
}