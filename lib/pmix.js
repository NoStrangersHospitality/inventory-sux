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