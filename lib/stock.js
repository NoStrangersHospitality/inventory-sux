// Which FOH items are low, or about to be

export const SOON_DAYS = 7      // warn when recent sales say you have this many days left
const RATE_WINDOW = 28          // days of sales used for the daily rate
const MIN_DAYS = 3              // fewer days of sales than this is too little to project from

const dayNumber = (d) => Math.round(Date.parse(d + 'T00:00:00Z') / 86400000)

// items: inventory rows. imports: pmix_imports. usage: pmix_usage rows.
// lastCount: date of the last submitted count, or null. onOrder: Set of item ids. today: 'YYYY-MM-DD'
export function stockAlerts({ items, imports, usage, lastCount, onOrder = new Set(), today }) {
  const byImport = new Map(imports.map(i => [i.id, i]))
  const calculated = new Set(usage.map(u => u.import_id))

  const recent = imports.filter(i => calculated.has(i.id) && dayNumber(i.end_date) > dayNumber(today) - RATE_WINDOW)
  const days = new Set()
  for (const i of recent) for (let d = dayNumber(i.start_date); d <= dayNumber(i.end_date); d++) days.add(d)
  const recentIds = new Set(recent.map(i => i.id))

  const sinceCount = new Map(), recentUse = new Map()
  const add = (map, key, n) => map.set(key, (map.get(key) || 0) + n)
  for (const u of usage) {
    const upload = byImport.get(u.import_id)
    if (!upload) continue
    if (lastCount && upload.start_date >= lastCount) add(sinceCount, u.inventory_item_id, Number(u.units) || 0)
    if (recentIds.has(u.import_id)) add(recentUse, u.inventory_item_id, Number(u.units) || 0)
  }

  const alerts = []
  for (const item of items) {
    const par = Number(item.par) || 0
    const onHand = Number(item.on_hand) || 0
    const sold = sinceCount.get(item.id) || 0
    const left = Math.max(onHand - sold, 0)
    const rate = days.size >= MIN_DAYS ? (recentUse.get(item.id) || 0) / days.size : 0
    const daysLeft = rate > 0 ? Math.floor(left / rate) : null

    let level = null
    if (left <= 0 && (par > 0 || sold > 0)) level = 'out'
    else if (par > 0 && left < par) level = 'below'
    else if (daysLeft !== null && daysLeft <= SOON_DAYS) level = 'soon'
    if (!level) continue

    alerts.push({
      id: item.id, name: item.name, category: item.category, unit: item.unit || item.item_type || 'unit',
      level, left, par, daysLeft, estimated: sold > 0, onOrder: onOrder.has(item.id),
    })
  }

  // Not yet ordered first, then worst first
  const rank = { out: 0, below: 1, soon: 2 }
  return alerts.sort((a, b) => (a.onOrder - b.onOrder) || (rank[a.level] - rank[b.level]) || ((a.daysLeft ?? 999) - (b.daysLeft ?? 999)) || a.name.localeCompare(b.name))
}