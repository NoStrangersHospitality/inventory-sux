'use client'

import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { calculateUsage, totalByItem, periodCoverage, salesCheck, DEFAULT_FLAGS, DEFAULT_POURS } from '../../../../lib/pmix'

const card = { background: '#fff', border: '1px solid #e8e8e8', borderRadius: '12px', marginBottom: '12px', padding: '14px 16px' }
const labelStyle = { display: 'block', fontSize: '10px', color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '1px' }
const inputStyle = { width: '100%', background: '#fafafa', border: '1px solid #e8e8e8', borderRadius: '8px', padding: '8px 10px', fontSize: '16px', color: '#000', boxSizing: 'border-box' }
const niceDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const signed = (n) => (n > 0.004 ? '+' : n < -0.004 ? '-' : '') + Math.abs(n).toFixed(2)
const money = (n) => (n > 0.004 ? '+' : n < -0.004 ? '-' : '') + '$' + Math.abs(n).toFixed(2)
const FLAGS_KEY = 'isux-sales-check-flags'

export default function SalesCheck({ supabase, fetchAll, earlier, later, report, filterCategory, isMobile }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [flags, setFlags] = useState(() => {
    try { return { ...DEFAULT_FLAGS, ...JSON.parse(localStorage.getItem(FLAGS_KEY)) } } catch { return DEFAULT_FLAGS }
  })
  const router = useRouter()

  const load = async () => {
    const { data: { session } } = await supabase.auth.getSession()
    const uid = session.user.id
    const all = (table, filter = (q) => q) => fetchAll(() => filter(supabase.from(table).select('*').eq('user_id', uid)))

    const uploads = await supabase.from('pmix_imports').select('*').eq('user_id', uid).eq('area', 'foh')
      .lte('start_date', later.count_date).gte('end_date', earlier.count_date).order('start_date')
    if (uploads.error) throw uploads.error
    const coverage = periodCoverage(uploads.data, earlier.count_date, later.count_date)
    const ids = coverage.inside.map(i => i.id)
    if (!ids.length) return { coverage, used: [], notCalculated: [], stale: false, unmatched: 0, problems: 0 }

    const [saved, lines, matches, recipes, recipeIngredients, prepItems, prepItemIngredients, items, settings] = await Promise.all([
      all('pmix_usage', q => q.in('import_id', ids)),
      all('pmix_lines', q => q.in('import_id', ids)),
      all('pos_matches'), all('recipes'), all('recipe_ingredients'), all('prep_items'), all('prep_item_ingredients'), all('inventory_items'),
      supabase.from('pmix_settings').select('*').eq('user_id', uid),
    ])
    if (settings.error) throw settings.error

    // Recalculate in memory only, to tell whether the saved usage is out of date
    const fresh = calculateUsage({ lines, matches, recipes, recipeIngredients, prepItems, prepItemIngredients, items, settings: { ...DEFAULT_POURS, ...(settings.data[0] || {}) } })
    const used = totalByItem(saved)
    const now = totalByItem(fresh.rows)
    const stale = used.length !== now.length || now.some(n => Math.abs((used.find(u => u.key === n.key)?.units ?? -1) - n.units) > 0.001)
    const notCalculated = coverage.inside.filter(i => !saved.some(r => r.import_id === i.id))
    return { coverage, used, notCalculated, stale, unmatched: fresh.unmatched.qty, problems: fresh.problems.length }
  }

  useEffect(() => {
    let current = true
    load().then(d => current && setData(d)).catch(e => current && setError(e.message))
    return () => { current = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const setFlag = (key, value) => {
    const next = { ...flags, [key]: value }
    setFlags(next)
    try { localStorage.setItem(FLAGS_KEY, JSON.stringify(next)) } catch { /* not remembered */ }
  }

  const result = useMemo(() => data && salesCheck(report, data.used, {
    units: parseFloat(flags.units) >= 0 ? parseFloat(flags.units) : DEFAULT_FLAGS.units,
    dollars: parseFloat(flags.dollars) >= 0 ? parseFloat(flags.dollars) : DEFAULT_FLAGS.dollars,
  }), [data, report, flags])

  if (error) return <div style={{ ...card, fontSize: '13px', color: '#c00' }}>Could not load the sales comparison: {error}</div>
  if (!result) return <div style={{ ...card, fontSize: '13px', color: '#aaa' }}>Loading...</div>

  const { coverage } = data
  const pmixButton = (label, path) => (
    <button onClick={() => router.push(path)} style={{ background: '#333', color: '#fff', border: 'none', padding: '8px 16px', borderRadius: '8px', fontSize: '12px', cursor: 'pointer', marginTop: '10px' }}>{label}</button>
  )

  if (!coverage.inside.length) return (
    <div style={{ ...card, textAlign: 'center', padding: '32px 16px' }}>
      <div style={{ fontSize: '14px', color: '#000', marginBottom: '4px' }}>No PMIX upload for this period</div>
      <div style={{ fontSize: '13px', color: '#aaa' }}>Upload sales dated {niceDate(earlier.count_date)} to {niceDate(later.count_date)} to compare.</div>
      {coverage.crossing.length > 0 && <div style={{ fontSize: '12px', color: '#b35c00', marginTop: '8px' }}>You have an upload that runs past one of these counts, so it cannot be used here.</div>}
      {pmixButton('Upload PMIX →', '/foh/reports/pmix')}
    </div>
  )

  const warnings = []
  if (coverage.covered < coverage.needed) warnings.push(`Uploads cover ${coverage.covered} of ${coverage.needed} days, so sales usage is too low.`)
  if (coverage.bothCountDays) warnings.push('Uploads include both count days. If one day fell outside the period, leave it out of the dates.')
  if (coverage.doubled) warnings.push('Two uploads share a date, so those sales may be counted twice.')
  if (coverage.crossing.length) warnings.push(coverage.crossing.length === 1 ? '1 upload runs past a count date and is left out.' : `${coverage.crossing.length} uploads run past a count date and are left out.`)
  if (data.notCalculated.length) warnings.push(data.notCalculated.length === 1 ? '1 upload has no usage calculated yet.' : `${data.notCalculated.length} uploads have no usage calculated yet.`)
  else if (data.stale) warnings.push('Matches, recipes or pours changed since usage was calculated. Recalculate it.')
  if (data.unmatched) warnings.push(`${data.unmatched.toLocaleString()} sold items are not matched.`)
  if (data.problems) warnings.push(data.problems === 1 ? '1 thing needs fixing before its usage counts.' : `${data.problems} things need fixing before their usage counts.`)

  const inCategory = (r) => filterCategory === 'all' || r.category === filterCategory
  const rows = result.rows.filter(inCategory)
  const noSales = result.noSales.filter(inCategory)
  const flagged = rows.filter(r => r.flagged)
  const short = flagged.filter(r => r.gap < 0).reduce((t, r) => t + r.gapCost, 0)
  const over = flagged.filter(r => r.gap > 0).reduce((t, r) => t + r.gapCost, 0)
  const colorFor = (r) => !r.flagged ? '#555' : r.gap < 0 ? '#E24B4A' : '#b35c00'

  const exportCSV = () => {
    const out = [['Item', 'Category', 'Start', 'Received', 'Sold Usage', 'Should Have', 'Counted', 'Gap', 'Gap Value', 'Flagged']]
    rows.concat(noSales).forEach(r => out.push([r.name, r.category, r.start.toFixed(2), r.received.toFixed(2), r.used.toFixed(2), r.expected.toFixed(2), r.counted.toFixed(2), r.gap.toFixed(2), r.gapCost.toFixed(2), r.flagged ? 'Yes' : 'No']))
    const csv = out.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n')
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    a.download = `foh_vs_sales_${earlier.count_date}_to_${later.count_date}.csv`
    a.click()
  }

  const list = (items) => isMobile ? items.map(r => (
    <div key={r.id} style={{ ...card, marginBottom: '8px', background: r.flagged && r.gap < 0 ? '#fff8f8' : '#fff', borderColor: r.flagged && r.gap < 0 ? '#fca5a5' : '#e8e8e8' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', marginBottom: '8px' }}>
        <div style={{ fontSize: '13px', fontWeight: '500', color: '#000' }}>{r.name}</div>
        <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
          <div style={{ fontSize: '14px', fontWeight: '700', color: colorFor(r) }}>{signed(r.gap)}</div>
          <div style={{ fontSize: '11px', color: colorFor(r) }}>{money(r.gapCost)}</div>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,1fr)', gap: '4px' }}>
        {[['Start', r.start], ['In', r.received], ['Sold', r.used], ['Should', r.expected], ['Count', r.counted]].map(([label, value]) => (
          <div key={label}><div style={labelStyle}>{label}</div><div style={{ fontSize: '12px', color: '#555' }}>{value.toFixed(2)}</div></div>
        ))}
      </div>
    </div>
  )) : (
    <div style={{ background: '#fff', border: '1px solid #e8e8e8', borderRadius: '12px', overflow: 'hidden', marginBottom: '12px' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>{['Item', 'Start', 'Received', 'Sold', 'Should Have', 'Counted', 'Gap', 'Gap Value'].map((h, i) => (
            <th key={h} style={{ textAlign: i ? 'right' : 'left', fontSize: '11px', color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.4px', padding: '10px 14px', borderBottom: '1px solid #f0f0f0', background: '#fafafa' }}>{h}</th>
          ))}</tr>
        </thead>
        <tbody>
          {items.map(r => (
            <tr key={r.id} style={{ borderBottom: '1px solid #f5f5f5', background: r.flagged && r.gap < 0 ? '#fff8f8' : 'transparent' }}>
              <td style={{ padding: '10px 14px', fontWeight: '500', color: '#000', fontSize: '13px' }}>{r.name}</td>
              {[r.start, r.received, r.used, r.expected, r.counted].map((v, i) => (
                <td key={i} style={{ padding: '10px 14px', textAlign: 'right', color: '#555', fontSize: '12px' }}>{v.toFixed(2)}</td>
              ))}
              <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: '600', fontSize: '13px', color: colorFor(r) }}>{signed(r.gap)}</td>
              <td style={{ padding: '10px 14px', textAlign: 'right', fontWeight: '600', fontSize: '13px', color: colorFor(r) }}>{money(r.gapCost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  return (
    <div>
      {warnings.length > 0 && (
        <div style={{ ...card, background: '#fff8e1', borderColor: '#F5B800' }}>
          {warnings.map(w => <div key={w} style={{ fontSize: '13px', color: '#000', padding: '2px 0' }}>⚠ {w}</div>)}
          {pmixButton('Open PMIX Usage →', '/foh/reports/pmix/usage')}
        </div>
      )}

      <div style={card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', marginBottom: '12px' }}>
          <div><div style={labelStyle}>Flagged</div><div style={{ fontSize: '18px', fontWeight: '700', color: '#000' }}>{flagged.length}</div></div>
          <div><div style={labelStyle}>Short</div><div style={{ fontSize: '18px', fontWeight: '700', color: short < 0 ? '#E24B4A' : '#3B6D11' }}>{money(short)}</div></div>
          <div><div style={labelStyle}>Over</div><div style={{ fontSize: '18px', fontWeight: '700', color: over > 0 ? '#b35c00' : '#3B6D11' }}>{money(over)}</div></div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <div><label style={labelStyle}>Flag over (units)</label><input aria-label="Flag over units" type="number" step="0.05" min="0" style={inputStyle} value={flags.units} onChange={e => setFlag('units', e.target.value)} /></div>
          <div><label style={labelStyle}>Or over ($)</label><input aria-label="Flag over dollars" type="number" step="1" min="0" style={inputStyle} value={flags.dollars} onChange={e => setFlag('dollars', e.target.value)} /></div>
        </div>
        <button onClick={exportCSV} style={{ background: '#fff', color: '#555', border: '1px solid #e8e8e8', padding: '8px 12px', borderRadius: '8px', fontSize: '12px', cursor: 'pointer', marginTop: '10px' }}>↓ Export this view</button>
      </div>

      {rows.length ? list(rows) : <div style={{ ...card, fontSize: '13px', color: '#aaa' }}>No counted items have sales usage yet.</div>}

      {noSales.length > 0 && (
        <details style={{ marginBottom: '12px' }}>
          <summary style={{ ...card, cursor: 'pointer', fontSize: '13px', color: '#000', marginBottom: '8px' }}>{noSales.length === 1 ? '1 item' : `${noSales.length} items`} changed with no sales matched to them</summary>
          {list(noSales)}
        </details>
      )}

      {filterCategory === 'all' && result.notCounted.length > 0 && (
        <div style={card}>
          <div style={{ fontSize: '13px', fontWeight: '600', color: '#000', marginBottom: '6px' }}>Sold, but missing from a count</div>
          {result.notCounted.map((r, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', fontSize: '13px', color: '#555', padding: '4px 0' }}>
              <span>{r.name}</span><span style={{ color: '#aaa', fontSize: '12px', textAlign: 'right' }}>{r.why}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}