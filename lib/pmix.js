// Reading POS product mix exports. No POS-specific layout is assumed:
// columns are guessed from the header names and the user can correct them.

export const FIELDS = [
  { key: 'item', label: 'Item name', required: true, guesses: ['item, open item', 'item name', 'menu item', 'item', 'product name', 'product', 'name'] },
  { key: 'qty', label: 'Quantity sold', required: true, guesses: ['qty sold', 'quantity sold', 'items sold', 'qty', 'quantity', 'sold', 'count'] },
  { key: 'group', label: 'Menu group / category', guesses: ['menu group', 'category', 'sales category', 'group', 'department'] },
  { key: 'size', label: 'Size', guesses: ['size modifier', 'size', 'variation', 'price point name'] },
  { key: 'modifier', label: 'Modifiers', guesses: ['modifiers, special requests', 'modifiers', 'modifier', 'modifiers applied'] },
]

export function parseCSV(text) {
  const rows = []
  let row = [], cell = '', quoted = false
  const src = text.replace(/^﻿/, '')
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && cell === '') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.filter(r => r.some(v => v.trim() !== ''))
}

const norm = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase()

export function guessColumns(headers) {
  const names = headers.map(norm)
  const columns = {}
  for (const field of FIELDS) {
    const hit = field.guesses.find(g => names.includes(g))
    columns[field.key] = hit ? headers[names.indexOf(hit)] : ''
  }
  return columns
}

// Some exports put a title or date range above the real header row
export function findHeaderRow(rows) {
  const at = rows.slice(0, 20).findIndex(r => { const g = guessColumns(r); return g.item && g.qty })
  return at === -1 ? 0 : at
}

export const headerSignature = (headers) => headers.map(norm).join('|')

export const matchKey = (group, name) => `${norm(group)}|${norm(name)}`

// Turn data rows into one line per button. Subtotal rows have no item name.
export function summarize(rows, headers, columns) {
  const at = (field) => columns[field] ? headers.indexOf(columns[field]) : -1
  const item = at('item'), qty = at('qty'), group = at('group'), size = at('size'), modifier = at('modifier')
  const lines = new Map()
  let modifierRows = 0, unreadable = 0
  if (item === -1 || qty === -1) return { lines: [], totalQty: 0, modifierRows, unreadable }

  for (const row of rows) {
    let name = (row[item] || '').trim()
    if (!name || /^(grand )?total:?$/i.test(name)) continue
    // Rows carrying a modifier are not counted yet, so they can't double up their parent item
    if (modifier !== -1 && (row[modifier] || '').trim()) { modifierRows++; continue }
    const raw = (row[qty] || '').replace(/[,\s]/g, '')
    const sold = Number(raw)
    if (raw === '' || !Number.isFinite(sold)) { unreadable++; continue }
    if (sold === 0) continue
    const sizeName = size === -1 ? '' : (row[size] || '').trim()
    if (sizeName) name = `${name} (${sizeName})`
    const groupName = group === -1 ? '' : (row[group] || '').trim()
    const key = matchKey(groupName, name)
    const line = lines.get(key) || { match_key: key, pos_name: name, menu_group: groupName, qty_sold: 0 }
    line.qty_sold += sold
    lines.set(key, line)
  }

  const out = [...lines.values()].filter(l => l.qty_sold > 0)
  return { lines: out, totalQty: out.reduce((t, l) => t + l.qty_sold, 0), modifierRows, unreadable }
}

// Pick up a date range from a file name such as ProductMix_2026-11-01_2026-11-30.csv
export function datesFromName(fileName) {
  const found = [...String(fileName).matchAll(/(20\d\d)[-_]?(0[1-9]|1[0-2])[-_]?(0[1-9]|[12]\d|3[01])/g)]
    .map(m => `${m[1]}-${m[2]}-${m[3]}`)
  if (found.length < 2) return null
  const [start, end] = found.slice(0, 2).sort()
  return { start, end }
}
// ---- Suggesting matches. These are only suggestions until the user confirms one. ----

const words = (s) => String(s || '').toLowerCase().replace(/['’?]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)

// Drop words that describe how it was served, not what it is
function splitServing(name, group) {
  const list = words(name)
  let serving = null
  const last = list[list.length - 1]
  if (last === 'glass' || last === 'gl') { serving = 'pour'; list.pop() }
  else if (last === 'bottle') { serving = 'bottle'; list.pop() }
  else if (/bottle/i.test(group)) serving = 'bottle'
  else if (/glass/i.test(group)) serving = 'pour'
  return { list, serving }
}

const plain = (list) => list.filter(w => w !== 'the' && w !== 'classic').join(' ')

// Beer that is not on a keg is counted by the bottle or can
export function defaultServing(item) {
  if (item.item_type === 'keg') return 'pour'
  return /beer|cider|seltzer/i.test(`${item.category || ''} ${item.subcategory || ''}`) ? 'bottle' : 'pour'
}

export function suggestMatch(line, recipes, items, matches) {
  const { list, serving } = splitServing(line.pos_name, line.menu_group)
  if (!list.length) return null
  const target = plain(list)

  // Same drink already matched under another button, such as an open item
  const twin = matches.find(m => m.match_type !== 'ignore' && m.match_key !== line.match_key &&
    plain(splitServing(m.pos_name, m.menu_group || '').list) === target &&
    (!serving || !m.serving || m.serving === serving))
  if (twin) return { match_type: twin.match_type, recipe_id: twin.recipe_id, inventory_item_id: twin.inventory_item_id, serving: twin.serving }

  const asItem = (item) => ({ match_type: 'item', recipe_id: null, inventory_item_id: item.id, serving: serving || defaultServing(item) })

  if (!serving) {
    const recipe = recipes.filter(r => plain(words(r.name)) === target)
    if (recipe.length === 1) return { match_type: 'recipe', recipe_id: recipe[0].id, inventory_item_id: null, serving: null }
  }
  const exact = items.filter(i => plain(words(i.name)) === target)
  if (exact.length === 1) return asItem(exact[0])
  // "Titos" should find "Titos Handmade Vodka", as long as only one item fits
  const partial = items.filter(i => { const have = words(i.name); return list.every(w => have.includes(w)) })
  return partial.length === 1 ? asItem(partial[0]) : null
}

// ---- Usage math: what the matched sales used, in each item's counting unit ----

export const DEFAULT_POURS = { spirit_pour_oz: 2, wine_pour_oz: 5, draft_pour_oz: 16 }

const OZ_PER = { oz: 1, fl_oz: 1, ml: 1 / 29.5735, l: 1000 / 29.5735, tsp: 0.17, tbsp: 0.5, cup: 8, pt: 16, qt: 32, dash: 0.03 }
const toOz = (qty, unit) => OZ_PER[unit] === undefined ? null : qty * OZ_PER[unit]

export function housePour(item, settings) {
  const pours = { ...DEFAULT_POURS, ...(settings || {}) }
  if (item.item_type === 'keg') return Number(pours.draft_pour_oz)
  return Number(String(item.category || '').toLowerCase() === 'wine' ? pours.wine_pour_oz : pours.spirit_pour_oz)
}

// Turn ounces, or whole bottles, into the unit the item is counted in
function inCountingUnits(item, { oz, bottles }) {
  const size = Number(item.bottle_size_oz) || 0
  const pack = Number(item.units_per_case) || 0
  const byCase = item.item_type === 'case' || String(item.unit || '').trim().toLowerCase() === 'case'
  if (item.item_type === 'weight' || item.item_type === 'volume') return { problem: `${item.name}: counted by ${item.item_type}, which can't be converted yet` }
  if (bottles !== undefined) {
    if (item.item_type === 'keg') return { problem: `${item.name} is a keg, so match it "By the pour"` }
    if (byCase) return pack ? { units: bottles / pack, oz: size ? bottles * size : null } : { problem: `${item.name}: counted by the case but has no case size` }
    return { units: bottles, oz: size ? bottles * size : null }
  }
  if (!size) return { problem: `${item.name} needs a ${item.item_type === 'keg' ? 'keg' : 'bottle'} size (oz)` }
  if (byCase) return pack ? { units: oz / size / pack, oz } : { problem: `${item.name}: counted by the case but has no case size` }
  return { units: oz / size, oz }
}

export function calculateUsage({ lines, matches, recipes, recipeIngredients, prepItems, prepItemIngredients, items, settings }) {
  const matchFor = new Map(matches.map(m => [m.match_key, m]))
  const itemById = new Map(items.map(i => [i.id, i]))
  const prepById = new Map(prepItems.map(p => [p.id, p]))
  const recipeById = new Map(recipes.map(r => [r.id, r]))
  const rows = []
  const problems = new Map() // message -> drinks affected
  const unmatched = { buttons: new Set(), qty: 0 }

  const usesInventory = (prepId, seen = new Set()) => {
    if (seen.has(prepId) || prepById.get(prepId)?.source_type === 'purchased') return false
    seen.add(prepId)
    return prepItemIngredients.some(i => i.prep_item_id === prepId &&
      (i.source_type === 'spirit' || (i.source_type === 'prep_item' && usesInventory(i.source_id, seen))))
  }

  // Ounces of each inventory item in some amount of a house-made batch or infusion
  const fromPrep = (prep, oz, add, note, seen) => {
    if (seen.has(prep.id) || !usesInventory(prep.id)) return
    const yieldOz = toOz(Number(prep.yield_amount) || 0, prep.yield_unit)
    if (!yieldOz) { note(`${prep.name} needs a yield in a liquid measure`); return }
    const inside = new Set(seen).add(prep.id)
    for (const ing of prepItemIngredients.filter(i => i.prep_item_id === prep.id)) {
      const used = toOz(Number(ing.quantity) || 0, ing.unit)
      if (ing.source_type === 'spirit') {
        if (used === null) note(`${prep.name} measures a bottle in "${ing.unit}", which can't be converted`)
        else add(ing.source_id, used * oz / yieldOz)
      } else if (ing.source_type === 'prep_item' && prepById.has(ing.source_id)) {
        if (used === null) { if (usesInventory(ing.source_id)) note(`${prep.name} measures a batch in "${ing.unit}", which can't be converted`) }
        else fromPrep(prepById.get(ing.source_id), used * oz / yieldOz, add, note, inside)
      }
    }
  }

  for (const line of lines) {
    const match = matchFor.get(line.match_key)
    const sold = Number(line.qty_sold)
    if (!match) { unmatched.buttons.add(line.match_key); unmatched.qty += sold; continue }
    if (match.match_type === 'ignore') continue

    const noted = new Set()
    const note = (message) => { if (noted.has(message)) return; noted.add(message); problems.set(message, (problems.get(message) || 0) + sold) }
    const used = new Map() // item id -> { oz } or { bottles }
    const add = (itemId, oz) => used.set(itemId, { oz: (used.get(itemId)?.oz || 0) + oz })

    if (match.match_type === 'item') {
      const item = itemById.get(match.inventory_item_id)
      if (!item) note(`${line.pos_name}: the matched item no longer exists`)
      else if (match.serving === 'bottle') used.set(item.id, { bottles: sold })
      else used.set(item.id, { oz: sold * (Number(match.pour_oz) || housePour(item, settings)) })
    } else {
      const name = recipeById.get(match.recipe_id)?.name || line.pos_name
      const ings = recipeIngredients.filter(i => i.recipe_id === match.recipe_id)
      if (!ings.length) note(`The ${name} recipe has no ingredients`)
      for (const ing of ings) {
        const type = ing.source_type || 'spirit'
        const id = ing.source_id || ing.spirit_id
        const each = toOz(Number(ing.quantity) || 0, ing.unit)
        if (each === null) { note(`The ${name} recipe uses "${ing.unit}", which can't be converted`); continue }
        if (type === 'spirit') add(id, each * sold)
        else if (type === 'prep_item' && prepById.has(id)) fromPrep(prepById.get(id), each * sold, add, note, new Set())
      }
    }

    for (const [itemId, amount] of used) {
      const item = itemById.get(itemId)
      if (!item) { note(`${recipeById.get(match.recipe_id)?.name || line.pos_name}: an ingredient is no longer in inventory`); continue }
      const result = inCountingUnits(item, amount)
      if (result.problem) note(result.problem)
      else rows.push({ line_id: line.id, inventory_item_id: item.id, item_name: item.name, oz: result.oz, units: result.units })
    }
  }

  return { rows, problems: [...problems].sort((a, b) => b[1] - a[1]), unmatched: { buttons: unmatched.buttons.size, qty: unmatched.qty } }
}

// Add usage rows up by item, biggest first
export function totalByItem(rows) {
  const totals = new Map()
  for (const r of rows) {
    const key = r.inventory_item_id || r.item_name
    const t = totals.get(key) || { key, inventory_item_id: r.inventory_item_id, item_name: r.item_name, oz: 0, units: 0 }
    t.units += Number(r.units)
    t.oz += Number(r.oz) || 0
    totals.set(key, t)
  }
  return [...totals.values()].sort((a, b) => a.item_name.localeCompare(b.item_name))
}
// ---- Comparing what sales should have used with what was actually counted ----

export const DEFAULT_FLAGS = { units: 0.25, dollars: 10 }

const dayNumber = (d) => Math.round(Date.parse(d + 'T00:00:00Z') / 86400000)

// Which uploads belong to the time between two counts, and how much of it they cover
export function periodCoverage(imports, from, to) {
  const inside = imports.filter(i => i.start_date >= from && i.end_date <= to)
  const crossing = imports.filter(i => !inside.includes(i) && i.start_date < to && i.end_date > from)
  const days = new Map()
  for (const i of inside) for (let d = dayNumber(i.start_date); d <= dayNumber(i.end_date); d++) days.set(d, (days.get(d) || 0) + 1)
  const needed = Math.max(dayNumber(to) - dayNumber(from), 1)
  // Counts happen after close or before open, so only one of the two count days had sales in the period
  const bothCountDays = days.has(dayNumber(from)) && days.has(dayNumber(to)) && dayNumber(to) > dayNumber(from)
  const doubled = [...days].some(([, n]) => n > 1)
  return { inside, crossing, needed, covered: Math.min(days.size, needed), bothCountDays, doubled }
}

// report: rows from the count comparison. used: totalByItem() of the sales usage.
export function salesCheck(report, used, flags = DEFAULT_FLAGS) {
  const usedById = new Map(used.map(u => [u.inventory_item_id, u]))
  const rows = [], noSales = [], notCounted = []
  for (const r of report) {
    const sold = usedById.get(r.id)
    usedById.delete(r.id)
    if (!r.hasOpening) { if (sold) notCounted.push({ name: r.name, category: r.category, used: sold.units, why: 'not in the first count' }); continue }
    const expected = r.openingQty + r.received - (sold?.units || 0)
    const gap = r.closingQty - expected
    const gapCost = gap * (Number(r.unit_cost) || 0)
    const flagged = Math.abs(gap) > flags.units + 1e-9 || Math.abs(gapCost) > flags.dollars + 1e-9
    const row = { id: r.id, name: r.name, category: r.category, start: r.openingQty, received: r.received, used: sold?.units || 0, expected, counted: r.closingQty, gap, gapCost, flagged }
    if (sold) rows.push(row)
    else if (Math.abs(gap) > 1e-9) noSales.push(row)
  }
  for (const u of usedById.values()) notCounted.push({ name: u.item_name, category: null, used: u.units, why: 'not in the second count' })
  const biggestFirst = (a, b) => a.gapCost - b.gapCost
  return { rows: rows.sort(biggestFirst), noSales: noSales.sort(biggestFirst), notCounted }
}