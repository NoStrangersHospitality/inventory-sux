'use client'

import { useEffect, useMemo, useState } from 'react'
import { createBrowserClient } from '@supabase/ssr'
import { useRouter } from 'next/navigation'
import { useRole } from '../../../../hooks/useRole'
import { FIELDS, parseCSV, guessColumns, findHeaderRow, headerSignature, summarize, datesFromName } from '../../../../lib/pmix'

const card = { background: '#fff', border: '1px solid #e8e8e8', borderRadius: '12px', marginBottom: '16px' }
const cardTitle = { fontSize: '13px', fontWeight: '600', color: '#000', marginBottom: '12px' }
const labelStyle = { display: 'block', fontSize: '11px', color: '#aaa', marginBottom: '5px', textTransform: 'uppercase', letterSpacing: '0.5px' }
const inputStyle = { width: '100%', background: '#fafafa', border: '1px solid #e8e8e8', borderRadius: '8px', padding: '9px 12px', fontSize: '16px', color: '#000', boxSizing: 'border-box' }

const today = () => new Date().toLocaleDateString('en-CA')
const niceDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

export default function PmixImport() {
  const [loading, setLoading] = useState(true)
  const [isMobile, setIsMobile] = useState(false)
  const [imports, setImports] = useState([])
  const [layouts, setLayouts] = useState([])
  const [lastCount, setLastCount] = useState('')
  const [file, setFile] = useState(null) // { name, headers, rows, remembered }
  const [columns, setColumns] = useState({})
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [dateSource, setDateSource] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState('')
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

  const loadData = async (userId) => {
    const [imp, lay, counts] = await Promise.all([
      supabase.from('pmix_imports').select('*').eq('user_id', userId).eq('area', 'foh').order('end_date', { ascending: false }).limit(20),
      supabase.from('pos_layouts').select('*').eq('user_id', userId).eq('area', 'foh'),
      supabase.from('count_sessions').select('count_date').eq('user_id', userId).eq('area', 'foh').eq('status', 'submitted').order('count_date', { ascending: false }).limit(1),
    ])
    const failed = imp.error || lay.error || counts.error
    if (failed) alert('Could not load PMIX data: ' + failed.message)
    setImports(imp.data || [])
    setLayouts(lay.data || [])
    setLastCount(counts.data?.[0]?.count_date || '')
  }

  useEffect(() => {
    const init = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { router.push('/auth/login'); return }
      await loadData(session.user.id)
      setLoading(false)
    }
    init()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const chooseFile = async (e) => {
    const picked = e.target.files?.[0]
    e.target.value = ''
    if (!picked) return
    setSaved('')
    if (!/\.csv$/i.test(picked.name)) { alert('Please choose a .csv file. Most POS systems offer CSV next to Excel when you export.'); return }
    const all = parseCSV(await picked.text())
    if (all.length < 2) { alert('That file has no rows to read.'); return }
    const headerAt = findHeaderRow(all)
    const headers = all[headerAt]
    const remembered = layouts.find(l => l.header_signature === headerSignature(headers))
    setColumns(remembered ? remembered.columns : guessColumns(headers))
    setFile({ name: picked.name, headers, rows: all.slice(headerAt + 1), remembered: !!remembered })

    const named = datesFromName(picked.name)
    if (named) { setStartDate(named.start); setEndDate(named.end); setDateSource('Filled in from the file name. Check they are right.') }
    else if (lastCount) { setStartDate(lastCount); setEndDate(today()); setDateSource('Filled in from your last count to today. Change them to match the report you ran.') }
    else { setStartDate(''); setEndDate(''); setDateSource('Enter the date range you ran the report for.') }
  }

  const result = useMemo(
    () => file ? summarize(file.rows, file.headers, columns) : null,
    [file, columns]
  )

  const datesOk = startDate && endDate && endDate >= startDate
  const canSave = !saving && datesOk && result && result.lines.length > 0

  const save = async () => {
    if (!canSave) return
    setSaving(true)
    const { data: { session } } = await supabase.auth.getSession()
    const userId = session.user.id

    const { data: overlaps, error: overlapError } = await supabase.from('pmix_imports').select('start_date, end_date')
      .eq('user_id', userId).eq('area', 'foh').lte('start_date', endDate).gte('end_date', startDate)
    if (overlapError) { alert('Could not check earlier uploads: ' + overlapError.message); setSaving(false); return }
    if (overlaps.length > 0) {
      const list = overlaps.map(o => `${niceDate(o.start_date)} to ${niceDate(o.end_date)}`).join('\n')
      if (!confirm(`These dates overlap an upload you already have:\n\n${list}\n\nSales in the overlap would be counted twice. Upload anyway?`)) { setSaving(false); return }
    }

    const { data: created, error: createError } = await supabase.from('pmix_imports')
      .insert({ user_id: userId, area: 'foh', start_date: startDate, end_date: endDate, file_name: file.name })
      .select().single()
    if (createError) { alert('Could not save the upload: ' + createError.message); setSaving(false); return }

    const lines = result.lines.map(l => ({ ...l, import_id: created.id, user_id: userId }))
    for (let i = 0; i < lines.length; i += 500) {
      const { error } = await supabase.from('pmix_lines').insert(lines.slice(i, i + 500))
      if (error) {
        await supabase.from('pmix_imports').delete().eq('id', created.id)
        alert('Could not save the upload: ' + error.message)
        setSaving(false)
        return
      }
    }

    const { error: layoutError } = await supabase.from('pos_layouts').upsert({
      user_id: userId, area: 'foh', header_signature: headerSignature(file.headers), columns, updated_at: new Date().toISOString(),
    }, { onConflict: 'user_id,area,header_signature' })
    if (layoutError) alert('The upload saved, but the column choices were not remembered: ' + layoutError.message)

    setSaved(`Saved ${result.lines.length} buttons, ${result.totalQty.toLocaleString()} sold, ${niceDate(startDate)} to ${niceDate(endDate)}.`)
    setFile(null)
    await loadData(userId)
    setSaving(false)
  }

  const removeImport = async (imp) => {
    if (!confirm(`Delete the upload for ${niceDate(imp.start_date)} to ${niceDate(imp.end_date)}?`)) return
    const { error } = await supabase.from('pmix_imports').delete().eq('id', imp.id)
    if (error) { alert('Could not delete: ' + error.message); return }
    setImports(list => list.filter(i => i.id !== imp.id))
  }

  if (loading || roleLoading) return (
    <div style={{ minHeight: '100vh', background: '#f5f5f3', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif' }}>
      <div style={{ color: '#aaa', fontSize: '14px' }}>Loading...</div>
    </div>
  )

  const pad = isMobile ? '14px 16px' : '20px 24px'
  const groups = result ? [...result.lines.reduce((m, l) => m.set(l.menu_group, [...(m.get(l.menu_group) || []), l]), new Map())] : []

  return (
    <div style={{ minHeight: '100vh', background: '#f5f5f3', fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif' }}>

      <div style={{ background: '#fff', borderBottom: '2px solid #F5B800', padding: isMobile ? '10px 16px' : '10px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div onClick={() => router.push('/dashboard')} style={{ fontSize: isMobile ? '18px' : '22px', fontWeight: '900', fontStyle: 'italic', letterSpacing: '-1px', cursor: 'pointer' }}>
          <span style={{ color: '#000' }}>Inventory</span><span style={{ color: '#F5B800' }}>Sux</span>
        </div>
        <button onClick={() => router.push('/foh/reports')} style={{ background: '#333', border: 'none', color: '#fff', padding: '6px 12px', borderRadius: '6px', fontSize: '12px', cursor: 'pointer' }}>← Reports</button>
      </div>

      <div style={{ padding: isMobile ? '16px' : '28px 24px', maxWidth: '1100px', margin: '0 auto' }}>
        <div style={{ marginBottom: '20px' }}>
          <h1 style={{ fontSize: isMobile ? '18px' : '20px', fontWeight: '500', color: '#000' }}>PMIX Upload</h1>
          <p style={{ color: '#999', fontSize: '13px', marginTop: '4px' }}>Bring in what sold from your POS. This does not change your on-hand numbers.</p>
        </div>

        {role !== 'owner' ? (
          <div style={{ ...card, padding: pad, fontSize: '13px', color: '#666' }}>PMIX uploads are only available to the account owner for now.</div>
        ) : (
          <>
            {saved && <div style={{ ...card, padding: pad, fontSize: '13px', color: '#1a7f37' }}>{saved}</div>}

            {imports.length > 0 && !file && (
              <div style={{ display: 'flex', gap: '10px', marginBottom: '16px' }}>
                <button onClick={() => router.push('/foh/reports/pmix/match')} style={{ flex: 1, background: '#333', color: '#fff', border: 'none', padding: '12px', borderRadius: '8px', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}>
                  Match Buttons →
                </button>
                <button onClick={() => router.push('/foh/reports/pmix/usage')} style={{ flex: 1, background: '#333', color: '#fff', border: 'none', padding: '12px', borderRadius: '8px', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}>
                  See Usage →
                </button>
              </div>
            )}

            <div style={{ ...card, padding: pad }}>
              <div style={cardTitle}>Choose your product mix export (.csv)</div>
              <label style={{ display: isMobile ? 'block' : 'inline-block', position: 'relative', background: '#F5B800', color: '#000', padding: '12px 24px', borderRadius: '8px', fontSize: '13px', fontWeight: '700', textAlign: 'center', cursor: 'pointer' }}>
                {file ? 'Choose a Different File' : '↑ Choose CSV File'}
                <input type="file" accept=".csv,text/csv" onChange={chooseFile} style={{ position: 'absolute', width: '1px', height: '1px', opacity: 0 }} />
              </label>
              {file && <div style={{ fontSize: '12px', color: '#555', marginTop: '8px', wordBreak: 'break-all' }}>Selected: {file.name}</div>}
            </div>

            {file && (
              <>
                <div style={{ ...card, padding: pad }}>
                  <div style={cardTitle}>Columns</div>
                  <p style={{ fontSize: '12px', color: '#999', marginBottom: '12px' }}>
                    {file.remembered ? 'Using the choices you saved for this kind of file.' : 'Check these. They are remembered for your next upload.'}
                  </p>
                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr 1fr', gap: '10px' }}>
                    {FIELDS.map(f => (
                      <div key={f.key}>
                        <label style={labelStyle}>{f.label}{f.required ? ' *' : ''}</label>
                        <select style={inputStyle} value={columns[f.key] || ''} onChange={e => setColumns(c => ({ ...c, [f.key]: e.target.value }))}>
                          <option value="">-- Not in this file --</option>
                          {file.headers.map((h, i) => <option key={i} value={h}>{h}</option>)}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>

                <div style={{ ...card, padding: pad }}>
                  <div style={cardTitle}>Dates this report covers</div>
                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '10px' }}>
                    <div><label style={labelStyle}>From</label><input type="date" style={inputStyle} value={startDate} onChange={e => { setStartDate(e.target.value); setDateSource('') }} /></div>
                    <div><label style={labelStyle}>To</label><input type="date" style={inputStyle} value={endDate} onChange={e => { setEndDate(e.target.value); setDateSource('') }} /></div>
                  </div>
                  {dateSource && <p style={{ fontSize: '12px', color: '#999', marginTop: '8px' }}>{dateSource}</p>}
                  {startDate && endDate && endDate < startDate && <p style={{ fontSize: '12px', color: '#c00', marginTop: '8px' }}>The end date is before the start date.</p>}
                </div>

                <div style={{ ...card, padding: pad }}>
                  <div style={cardTitle}>Preview: {result.lines.length} buttons, {result.totalQty.toLocaleString()} sold</div>
                  {result.lines.length === 0 && <p style={{ fontSize: '13px', color: '#c00' }}>Nothing to import yet. Pick the item name and quantity columns above.</p>}
                  {result.modifierRows > 0 && <p style={{ fontSize: '12px', color: '#b35c00', marginBottom: '8px' }}>{result.modifierRows} rows with modifiers were left out. Modifiers are not counted yet, so compare the total above with your POS.</p>}
                  {result.unreadable > 0 && <p style={{ fontSize: '12px', color: '#b35c00', marginBottom: '8px' }}>{result.unreadable} rows had no readable quantity and were left out.</p>}
                  <div style={{ maxHeight: '360px', overflowY: 'auto' }}>
                    {groups.map(([group, lines]) => (
                      <div key={group}>
                        <div style={{ ...labelStyle, marginTop: '10px' }}>{group || 'No group'}</div>
                        {lines.map(l => (
                          <div key={l.match_key} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '13px', color: '#000', padding: '6px 0', borderBottom: '1px solid #f0f0f0' }}>
                            <span>{l.pos_name}</span><span style={{ color: '#555' }}>{l.qty_sold.toLocaleString()}</span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '10px', marginBottom: '16px' }}>
                  <button onClick={() => setFile(null)} style={{ flex: 1, background: '#444', color: '#fff', border: 'none', padding: '12px', borderRadius: '8px', fontSize: '13px', cursor: 'pointer' }}>Cancel</button>
                  <button onClick={save} disabled={!canSave} style={{ flex: 2, background: canSave ? '#F5B800' : '#ccc', color: '#000', border: 'none', padding: '12px', borderRadius: '8px', fontSize: '13px', fontWeight: '700', cursor: canSave ? 'pointer' : 'not-allowed' }}>{saving ? 'Saving...' : 'Save Upload'}</button>
                </div>
              </>
            )}

            <div style={{ ...card, padding: pad }}>
              <div style={cardTitle}>Past uploads</div>
              {imports.length === 0 ? (
                <p style={{ fontSize: '13px', color: '#aaa' }}>None yet.</p>
              ) : imports.map(imp => (
                <div key={imp.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
                  <div>
                    <div style={{ fontSize: '13px', color: '#000' }}>{niceDate(imp.start_date)} to {niceDate(imp.end_date)}</div>
                    <div style={{ fontSize: '12px', color: '#aaa' }}>{imp.file_name}</div>
                  </div>
                  <button onClick={() => removeImport(imp)} style={{ background: '#fff', color: '#c00', border: '1px solid #e8e8e8', padding: '6px 12px', borderRadius: '8px', fontSize: '12px', cursor: 'pointer', flexShrink: 0 }}>Delete</button>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}