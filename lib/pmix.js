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