'use client'

import { useEffect, useMemo, useState } from 'react'
import { createBrowserClient } from '@supabase/ssr'
import { useRouter } from 'next/navigation'
import { useRole } from '../../../../../hooks/useRole'
import { suggestMatch, defaultServing } from '../../../../../lib/pmix'

const card = { background: '#fff', border: '1px solid #e8e8e8', borderRadius: '12px', marginBottom: '12px' }
const inputStyle = { width: '100%', background: '#fafafa', border: '1px solid #e8e8e8', borderRadius: '8px', padding: '9px 12px', fontSize: '16px', color: '#000', boxSizing: 'border-box' }
const smallButton = { background: '#fff', color: '#555', border: '1px solid #e8e8e8', padding: '7px 12px', borderRadius: '8px', fontSize: '12px', cursor: 'pointer' }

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

export default function PmixMatch() {
  const [loading, setLoading] = useState(true)
  const [isMobile, setIsMobile] = useState(false)
  const [userId, setUserId] = useState(null)
  const [buttons, setButtons] = useState([])
  const [matches, setMatches] = useState([])
  const [recipes, setRecipes] = useState([])
  const [items, setItems] = useState([])
  const [tab, setTab] = useState('todo')
  const [open, setOpen] = useState({})
  const [busy, setBusy] = useState(false)
  const router = useRouter()
  const { role, loading: roleLoading } = useRole()

  const supabase = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  const loadData = async (uid) => {
    try {
      const [lines, saved, rec, inv] = await Promise.all([
        fetchAll(() => supabase.from('pmix_lines').select('id, match_key, pos_name, menu_group, qty_sold').eq('user_id', uid)),
        fetchAll(() => supabase.from('pos_matches').select('*').eq('user_id', uid).eq('area', 'foh')),
        fetchAll(() => supabase.from('recipes').select('id, name').eq('user_id', uid)),
        fetchAll(() => supabase.from('inventory_items').select('id, name, category, subcategory, item_type').eq('user_id', uid).eq('area', 'foh')),
      ])
      // One entry per button, with everything sold across all uploads
      const byKey = new Map()
      for (const l of lines) {
        const b = byKey.get(l.match_key) || { match_key: l.match_key, pos_name: l.pos_name, menu_group: l.menu_group || '', qty: 0 }
        b.qty += Number(l.qty_sold)
        byKey.set(l.match_key, b)
      }
      const byName = (a, b) => (a.name || '').localeCompare(b.name || '')
      setButtons([...byKey.values()].sort((a, b) => b.qty - a.qty))
      setMatches(saved)
      setRecipes(rec.sort(byName))
      setItems(inv.sort(byName))
    } catch (error) {
      alert('Could not load matching data: ' + error.message)
    }
  }

  useEffect(() => {
    const init = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { router.push('/auth/login'); return }
      setUserId(session.user.id)
      await loadData(session.user.id)
      setLoading(false)
    }
    init()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const matchFor = useMemo(() => new Map(matches.map(m => [m.match_key, m])), [matches])

  const suggestions = useMemo(() => {
    const found = new Map()
    for (const b of buttons) {
      if (matchFor.has(b.match_key)) continue
      const s = suggestMatch(b, recipes, items, matches)
      if (s) found.set(b.match_key, s)
    }
    return found
  }, [buttons, recipes, items, matches, matchFor])

  // Saves each choice right away, so nothing is lost if you leave part way through
  const saveMatches = async (entries) => {
    if (!entries.length) return
    setBusy(true)
    const rows = entries.map(([button, choice]) => ({
      user_id: userId, area: 'foh',
      match_key: button.match_key, pos_name: button.pos_name, menu_group: button.menu_group,
      match_type: choice.match_type,
      recipe_id: choice.recipe_id || null,
      inventory_item_id: choice.inventory_item_id || null,
      serving: choice.serving || null,
      pour_oz: choice.pour_oz || null,
      updated_at: new Date().toISOString(),
    }))
    const { data, error } = await supabase.from('pos_matches').upsert(rows, { onConflict: 'user_id,area,match_key' }).select()
    setBusy(false)
    if (error) { alert('Could not save: ' + error.message); return }
    const keys = new Set(data.map(m => m.match_key))
    setMatches(list => [...list.filter(m => !keys.has(m.match_key)), ...data])
  }

  const clearMatch = async (button) => {
    setBusy(true)
    const { error } = await supabase.from('pos_matches').delete().eq('user_id', userId).eq('area', 'foh').eq('match_key', button.match_key)
    setBusy(false)
    if (error) { alert('Could not clear: ' + error.message); return }
    setMatches(list => list.filter(m => m.match_key !== button.match_key))
  }

  const pick = (button, value) => {
    if (!value) return clearMatch(button)
    if (value === 'ignore') return saveMatches([[button, { match_type: 'ignore' }]])
    const [type, id] = value.split(':')
    if (type === 'recipe') return saveMatches([[button, { match_type: 'recipe', recipe_id: id }]])
    const item = items.find(i => i.id === id)
    const hint = suggestions.get(button.match_key)
    const serving = hint?.serving || (/bottle/i.test(`${button.menu_group} ${button.pos_name}`) ? 'bottle' : defaultServing(item))
    return saveMatches([[button, { match_type: 'item', inventory_item_id: id, serving }]])
  }

  const describe = (choice) => {
    if (choice.match_type === 'recipe') return `${recipes.find(r => r.id === choice.recipe_id)?.name || 'Recipe'} (recipe)`
    const name = items.find(i => i.id === choice.inventory_item_id)?.name || 'Item'
    return `${name} (${choice.serving === 'bottle' ? 'whole bottle or can' : 'by the pour'})`
  }

  const valueOf = (m) => !m ? '' : m.match_type === 'ignore' ? 'ignore' : m.match_type === 'recipe' ? `recipe:${m.recipe_id}` : `item:${m.inventory_item_id}`

  if (loading || roleLoading) return (
    <div style={{ minHeight: '100vh', background: '#f5f5f3', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif' }}>
      <div style={{ color: '#aaa', fontSize: '14px' }}>Loading...</div>
    </div>
  )

  const tabOf = (b) => { const m = matchFor.get(b.match_key); return !m ? 'todo' : m.match_type === 'ignore' ? 'ignored' : 'matched' }
  const counts = { todo: 0, matched: 0, ignored: 0 }
  buttons.forEach(b => { counts[tabOf(b)]++ })
  const groups = [...buttons.filter(b => tabOf(b) === tab)
    .reduce((map, b) => map.set(b.menu_group, [...(map.get(b.menu_group) || []), b]), new Map())]
    .sort((a, b) => a[0].localeCompare(b[0]))

  return (
    <div style={{ minHeight: '100vh', background: '#f5f5f3', fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif' }}>

      <div style={{ background: '#fff', borderBottom: '2px solid #F5B800', padding: isMobile ? '10px 16px' : '10px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div onClick={() => router.push('/dashboard')} style={{ fontSize: isMobile ? '18px' : '22px', fontWeight: '900', fontStyle: 'italic', letterSpacing: '-1px', cursor: 'pointer' }}>
          <span style={{ color: '#000' }}>Inventory</span><span style={{ color: '#F5B800' }}>Sux</span>
        </div>
        <button onClick={() => router.push('/foh/reports/pmix')} style={{ background: '#333', border: 'none', color: '#fff', padding: '6px 12px', borderRadius: '6px', fontSize: '12px', cursor: 'pointer' }}>← PMIX</button>
      </div>

      <div style={{ padding: isMobile ? '16px' : '28px 24px', maxWidth: '1100px', margin: '0 auto' }}>
        <div style={{ marginBottom: '16px' }}>
          <h1 style={{ fontSize: isMobile ? '18px' : '20px', fontWeight: '500', color: '#000' }}>Match Buttons</h1>
          <p style={{ color: '#999', fontSize: '13px', marginTop: '4px' }}>Tell iSux what each POS button uses. You only do this once per button.</p>
        </div>

        {role !== 'owner' ? (
          <div style={{ ...card, padding: '16px', fontSize: '13px', color: '#666' }}>PMIX matching is only available to the account owner for now.</div>
        ) : buttons.length === 0 ? (
          <div style={{ ...card, padding: '32px', textAlign: 'center', fontSize: '13px', color: '#aaa' }}>Upload a PMIX file first.</div>
        ) : (
          <>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
              {[['todo', 'To match'], ['matched', 'Matched'], ['ignored', 'Ignored']].map(([key, label]) => (
                <button key={key} onClick={() => setTab(key)} style={{ flex: 1, background: tab === key ? '#333' : '#fff', color: tab === key ? '#fff' : '#555', border: '1px solid #e8e8e8', padding: '10px 4px', borderRadius: '8px', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}>
                  {label} ({counts[key]})
                </button>
              ))}
            </div>

            {groups.length === 0 && <div style={{ ...card, padding: '32px', textAlign: 'center', fontSize: '13px', color: '#aaa' }}>{tab === 'todo' ? 'Every button is matched or ignored.' : 'Nothing here yet.'}</div>}

            {groups.map(([group, list]) => {
              const suggested = list.filter(b => suggestions.has(b.match_key))
              return (
                <div key={group} style={card}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', padding: '12px 16px' }}>
                    <button onClick={() => setOpen(o => ({ ...o, [group]: !o[group] }))} aria-expanded={!!open[group]} style={{ flex: 1, textAlign: 'left', background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: '#000' }}>
                      <span style={{ fontSize: '13px', fontWeight: '600' }}>{open[group] ? '▾' : '▸'} {group || 'No group'}</span>
                      <span style={{ display: 'block', fontSize: '12px', color: '#aaa', marginTop: '2px' }}>
                        {list.length} {list.length === 1 ? 'button' : 'buttons'}{tab === 'todo' && suggested.length > 0 ? ` · ${suggested.length} suggested` : ''}
                      </span>
                    </button>
                    {tab === 'todo' && (
                      <button disabled={busy} style={{ ...smallButton, flexShrink: 0 }}
                        onClick={() => { if (confirm(`Ignore all ${list.length} in ${group || 'No group'}? You can undo this from the Ignored tab.`)) saveMatches(list.map(b => [b, { match_type: 'ignore' }])) }}>
                        Ignore all
                      </button>
                    )}
                  </div>

                  {open[group] && list.map(b => {
                    const match = matchFor.get(b.match_key)
                    const hint = suggestions.get(b.match_key)
                    return (
                      <div key={b.match_key} style={{ borderTop: '1px solid #f0f0f0', padding: '12px 16px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', marginBottom: '6px' }}>
                          <span style={{ fontSize: '14px', color: '#000' }}>{b.pos_name}</span>
                          <span style={{ fontSize: '12px', color: '#aaa', whiteSpace: 'nowrap' }}>{b.qty.toLocaleString()} sold</span>
                        </div>
                        {hint && (
                          <button disabled={busy} onClick={() => saveMatches([[b, hint]])} style={{ display: 'block', width: '100%', textAlign: 'left', background: '#fff8e1', border: '1px solid #F5B800', borderRadius: '8px', padding: '9px 12px', fontSize: '13px', color: '#000', cursor: 'pointer', marginBottom: '8px' }}>
                            ✓ Use {describe(hint)}
                          </button>
                        )}
                        <div style={{ display: 'grid', gridTemplateColumns: isMobile || match?.match_type !== 'item' ? '1fr' : '2fr 1fr 1fr', gap: '8px' }}>
                          <select aria-label={`Match for ${b.pos_name}`} disabled={busy} style={inputStyle} value={valueOf(match)} onChange={e => pick(b, e.target.value)}>
                            <option value="">-- Not matched --</option>
                            <option value="ignore">Ignore (uses no inventory)</option>
                            <optgroup label="Recipes">{recipes.map(r => <option key={r.id} value={`recipe:${r.id}`}>{r.name}</option>)}</optgroup>
                            <optgroup label="Inventory items">{items.map(i => <option key={i.id} value={`item:${i.id}`}>{i.name}</option>)}</optgroup>
                          </select>
                          {match?.match_type === 'item' && (
                            <>
                              <select aria-label="How it is served" disabled={busy} style={inputStyle} value={match.serving || 'pour'} onChange={e => saveMatches([[b, { ...match, serving: e.target.value, pour_oz: null }]])}>
                                <option value="pour">By the pour</option>
                                <option value="bottle">Whole bottle or can</option>
                              </select>
                              {match.serving !== 'bottle' && (
                                <input key={`${match.inventory_item_id}-${match.pour_oz}`} aria-label="Pour size in ounces" type="number" step="0.25" min="0" style={inputStyle} placeholder="Oz (house pour)" defaultValue={match.pour_oz || ''}
                                  onBlur={e => { const oz = parseFloat(e.target.value) > 0 ? parseFloat(e.target.value) : null; if (oz !== (match.pour_oz ? Number(match.pour_oz) : null)) saveMatches([[b, { ...match, pour_oz: oz }]]) }} />
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </>
        )}
      </div>
    </div>
  )
}