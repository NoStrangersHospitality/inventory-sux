'use client'

import { useEffect, useMemo, useState } from 'react'
import { createBrowserClient } from '@supabase/ssr'
import { useRouter } from 'next/navigation'
import { useRole } from '../../../../../hooks/useRole'
import { calculateUsage, totalByItem, DEFAULT_POURS } from '../../../../../lib/pmix'

const card = { background: '#fff', border: '1px solid #e8e8e8', borderRadius: '12px', marginBottom: '16px', padding: '16px' }
const cardTitle = { fontSize: '13px', fontWeight: '600', color: '#000', marginBottom: '12px' }
const labelStyle = { display: 'block', fontSize: '11px', color: '#aaa', marginBottom: '5px', textTransform: 'uppercase', letterSpacing: '0.5px' }
const inputStyle = { width: '100%', background: '#fafafa', border: '1px solid #e8e8e8', borderRadius: '8px', padding: '9px 12px', fontSize: '16px', color: '#000', boxSizing: 'border-box' }
const niceDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
const round = (n) => Math.round(n * 100) / 100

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

export default function PmixUsage() {
  const [loading, setLoading] = useState(true)
  const [isMobile, setIsMobile] = useState(false)
  const [userId, setUserId] = useState(null)
  const [imports, setImports] = useState([])
  const [importId, setImportId] = useState('')
  const [data, setData] = useState(null) // what the math needs
  const [upload, setUpload] = useState(null) // { lines, saved }
  const [pours, setPours] = useState(DEFAULT_POURS)
  const [savedPours, setSavedPours] = useState(DEFAULT_POURS)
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

  const loadUpload = async (uid, id) => {
    setImportId(id)
    setUpload(null)
    try {
      const [lines, saved] = await Promise.all([
        fetchAll(() => supabase.from('pmix_lines').select('*').eq('user_id', uid).eq('import_id', id)),
        fetchAll(() => supabase.from('pmix_usage').select('*').eq('user_id', uid).eq('import_id', id)),
      ])
      setUpload({ id, lines, saved })
    } catch (error) {
      alert('Could not load that upload: ' + error.message)
    }
  }

  const loadData = async (uid) => {
    const all = (table, columns = '*') => fetchAll(() => supabase.from(table).select(columns).eq('user_id', uid))
    try {
      const [matches, recipes, recipeIngredients, prepItems, prepItemIngredients, items, settings, list] = await Promise.all([
        all('pos_matches'), all('recipes'), all('recipe_ingredients'), all('prep_items'), all('prep_item_ingredients'),
        all('inventory_items'),
        supabase.from('pmix_settings').select('*').eq('user_id', uid),
        supabase.from('pmix_imports').select('*').eq('user_id', uid).eq('area', 'foh').order('end_date', { ascending: false }).limit(50),
      ])
      if (settings.error || list.error) throw settings.error || list.error
      const current = { ...DEFAULT_POURS, ...(settings.data[0] || {}) }
      setPours(current)
      setSavedPours(current)
      setData({ matches, recipes, recipeIngredients, prepItems, prepItemIngredients, items })
      setImports(list.data)
      const asked = new URLSearchParams(window.location.search).get('id')
      const first = list.data.find(i => i.id === asked) || list.data[0]
      if (first) await loadUpload(uid, first.id)
    } catch (error) {
      alert('Could not load usage data: ' + error.message)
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

  const fresh = useMemo(
    () => data && upload ? calculateUsage({ ...data, lines: upload.lines, settings: savedPours }) : null,
    [data, upload, savedPours]
  )
  const savedTotals = useMemo(() => totalByItem(upload?.saved || []), [upload])
  const freshTotals = useMemo(() => totalByItem(fresh?.rows || []), [fresh])

  const changed = savedTotals.length !== freshTotals.length || freshTotals.some(f => {
    const s = savedTotals.find(t => t.key === f.key)
    return !s || Math.abs(s.units - f.units) > 0.001
  })

  const calculate = async () => {
    setBusy(true)
    const { error: clearError } = await supabase.from('pmix_usage').delete().eq('user_id', userId).eq('import_id', upload.id)
    if (clearError) { alert('Could not recalculate: ' + clearError.message); setBusy(false); return }
    const rows = fresh.rows.map(r => ({ ...r, import_id: upload.id, user_id: userId }))
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await supabase.from('pmix_usage').insert(rows.slice(i, i + 500))
      if (error) { alert('Could not save usage: ' + error.message); break }
    }
    await loadUpload(userId, upload.id)
    setBusy(false)
  }

  const poursValid = Object.keys(DEFAULT_POURS).every(k => parseFloat(pours[k]) > 0)
  const poursChanged = Object.keys(DEFAULT_POURS).some(k => Number(pours[k]) !== Number(savedPours[k]))

  const savePours = async () => {
    setBusy(true)
    const row = { user_id: userId, ...Object.fromEntries(Object.keys(DEFAULT_POURS).map(k => [k, parseFloat(pours[k])])) }
    const { error } = await supabase.from('pmix_settings').upsert(row, { onConflict: 'user_id' })
    setBusy(false)
    if (error) { alert('Could not save pour sizes: ' + error.message); return }
    setSavedPours(row)
    setPours(row)
  }

  if (loading || roleLoading) return (
    <div style={{ minHeight: '100vh', background: '#f5f5f3', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif' }}>
      <div style={{ color: '#aaa', fontSize: '14px' }}>Loading...</div>
    </div>
  )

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
          <h1 style={{ fontSize: isMobile ? '18px' : '20px', fontWeight: '500', color: '#000' }}>PMIX Usage</h1>
          <p style={{ color: '#999', fontSize: '13px', marginTop: '4px' }}>What your sales should have used. This does not change your on-hand numbers.</p>
        </div>

        {role !== 'owner' ? (
          <div style={{ ...card, fontSize: '13px', color: '#666' }}>PMIX usage is only available to the account owner for now.</div>
        ) : imports.length === 0 ? (
          <div style={{ ...card, padding: '32px', textAlign: 'center', fontSize: '13px', color: '#aaa' }}>Upload a PMIX file first.</div>
        ) : (
          <>
            <div style={card}>
              <label style={labelStyle}>Upload</label>
              <select style={inputStyle} value={importId} disabled={busy} onChange={e => loadUpload(userId, e.target.value)}>
                {imports.map(i => <option key={i.id} value={i.id}>{niceDate(i.start_date)} to {niceDate(i.end_date)}</option>)}
              </select>
            </div>

            <div style={card}>
              <div style={cardTitle}>House pours (oz)</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
                {[['spirit_pour_oz', 'Spirit'], ['wine_pour_oz', 'Wine glass'], ['draft_pour_oz', 'Draft']].map(([key, label]) => (
                  <div key={key}>
                    <label style={labelStyle}>{label}</label>
                    <input aria-label={`${label} pour`} type="number" step="0.25" min="0" style={inputStyle} value={pours[key]} onChange={e => setPours(p => ({ ...p, [key]: e.target.value }))} />
                  </div>
                ))}
              </div>
              {poursChanged && (
                <button onClick={savePours} disabled={busy || !poursValid} style={{ marginTop: '10px', width: '100%', background: '#333', color: '#fff', border: 'none', padding: '10px', borderRadius: '8px', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}>Save Pour Sizes</button>
              )}
              <p style={{ fontSize: '12px', color: '#999', marginTop: '8px' }}>Used when a button is matched straight to a bottle. Recipes use their own amounts.</p>
            </div>

            {!fresh ? <div style={{ ...card, fontSize: '13px', color: '#aaa' }}>Loading...</div> : (
              <>
                {fresh.unmatched.buttons > 0 && (
                  <div style={{ ...card, background: '#fff8e1', borderColor: '#F5B800' }}>
                    <div style={{ fontSize: '13px', color: '#000', marginBottom: '8px' }}>{fresh.unmatched.buttons} buttons ({fresh.unmatched.qty.toLocaleString()} sold) are not matched, so their usage is missing.</div>
                    <button onClick={() => router.push('/foh/reports/pmix/match')} style={{ background: '#333', color: '#fff', border: 'none', padding: '8px 16px', borderRadius: '8px', fontSize: '12px', cursor: 'pointer' }}>Match Buttons →</button>
                  </div>
                )}

                {fresh.problems.length > 0 && (
                  <div style={card}>
                    <div style={cardTitle}>Needs fixing ({fresh.problems.length})</div>
                    {fresh.problems.map(([message, sold]) => (
                      <div key={message} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '13px', color: '#b35c00', padding: '6px 0', borderBottom: '1px solid #f0f0f0' }}>
                        <span>{message}</span><span style={{ color: '#aaa', whiteSpace: 'nowrap', fontSize: '12px' }}>{sold.toLocaleString()} sold</span>
                      </div>
                    ))}
                  </div>
                )}

                {changed && (
                  <button onClick={calculate} disabled={busy} style={{ width: '100%', background: busy ? '#ccc' : '#F5B800', color: '#000', border: 'none', padding: '12px', borderRadius: '8px', fontSize: '13px', fontWeight: '700', cursor: busy ? 'not-allowed' : 'pointer', marginBottom: '8px' }}>
                    {busy ? 'Working...' : savedTotals.length ? 'Recalculate Usage' : 'Calculate Usage'}
                  </button>
                )}
                {changed && savedTotals.length > 0 && <p style={{ fontSize: '12px', color: '#b35c00', marginBottom: '12px' }}>Matches, recipes or pours have changed since this was calculated.</p>}

                <div style={card}>
                  <div style={cardTitle}>Used</div>
                  {savedTotals.length === 0 ? (
                    <p style={{ fontSize: '13px', color: '#aaa' }}>{changed ? 'Not calculated yet.' : 'Nothing to calculate yet. Match some buttons first.'}</p>
                  ) : savedTotals.map(t => {
                    const item = data.items.find(i => i.id === t.inventory_item_id)
                    const unit = item?.unit || item?.item_type || 'unit'
                    return (
                      <div key={t.key} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
                        <span style={{ fontSize: '13px', color: '#000' }}>{t.item_name}</span>
                        <span style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <span style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#000' }}>{round(t.units)} {unit}</span>
                          {t.oz > 0 && <span style={{ fontSize: '12px', color: '#aaa' }}>{round(t.oz)} oz</span>}
                        </span>
                      </div>
                    )
                  })}
                </div>

                {savedTotals.length > 0 && (
                  <button onClick={() => router.push('/foh/reports/usage')} style={{ width: '100%', background: '#333', color: '#fff', border: 'none', padding: '12px', borderRadius: '8px', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}>See Variance →</button>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}