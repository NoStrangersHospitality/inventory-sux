'use client'

import { useEffect, useState } from 'react'
import { createBrowserClient } from '@supabase/ssr'
import { useRouter } from 'next/navigation'
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  LineChart, Line, CartesianGrid, Legend
} from 'recharts'

const CustomTooltip = ({ active, payload, label }) => {
  if (active && payload && payload.length) {
    return (
      <div style={{ background: '#fff', border: '1px solid #e8e8e8', borderRadius: '8px', padding: '10px 14px', fontSize: '12px' }}>
        <div style={{ fontWeight: '600', color: '#000', marginBottom: '4px' }}>{label}</div>
        {payload.map((p, i) => (
          <div key={i} style={{ color: p.color, fontWeight: '600' }}>{p.name}: ${Number(p.value).toFixed(2)}</div>
        ))}
      </div>
    )
  }
  return null
}

const CATEGORIES = [
  { key: 'liquor', label: 'Liquor', color: '#F5B800' },
  { key: 'beer', label: 'Beer', color: '#E07B00' },
  { key: 'wine', label: 'Wine', color: '#9B4DCA' },
  { key: 'misc', label: 'Misc', color: '#aaa' },
]

export default function FOHValueOverTime() {
  const [loading, setLoading] = useState(true)
  const [points, setPoints] = useState([])
  const [error, setError] = useState('')
  const [isMobile, setIsMobile] = useState(false)
  const router = useRouter()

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

  const load = async (userId) => {
    const { data: sessions, error } = await supabase
      .from('count_sessions').select('*').eq('user_id', userId).eq('area', 'foh').eq('status', 'submitted')
      .order('count_date', { ascending: false }).limit(20)
    if (error) throw error
    if (sessions.length < 2) return []
    const lines = await fetchAll(() => supabase.from('count_lines').select('session_id, category, quantity, unit_cost').in('session_id', sessions.map(s => s.id)))
    return [...sessions].reverse().map(s => {
      const point = { date: new Date(s.count_date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' }), value: parseFloat((s.total_value || 0).toFixed(2)) }
      CATEGORIES.forEach(c => {
        point[c.key] = parseFloat(lines.filter(l => l.session_id === s.id && l.category === c.key)
          .reduce((sum, l) => sum + (parseFloat(l.quantity) || 0) * (parseFloat(l.unit_cost) || 0), 0).toFixed(2))
      })
      return point
    })
  }

  useEffect(() => {
    const init = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { router.push('/auth/login'); return }
      try {
        setPoints(await load(session.user.id))
      } catch (e) {
        setError(e.message)
      }
      setLoading(false)
    }
    init()
  }, [])

  const card = { background: '#fff', border: '1px solid #e8e8e8', borderRadius: '12px', padding: isMobile ? '14px 16px' : '20px 24px', marginBottom: '16px' }
  const cardTitle = { fontSize: '13px', fontWeight: '600', color: '#000', marginBottom: '14px' }

  if (loading) return (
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
        <button onClick={() => router.push('/foh/reports')} style={{ background: '#333', border: 'none', color: '#fff', padding: '6px 12px', borderRadius: '6px', fontSize: '12px', cursor: 'pointer' }}>← Reports</button>
      </div>

      <div style={{ padding: isMobile ? '16px' : '28px 24px', maxWidth: '1100px', margin: '0 auto' }}>

        <div style={{ marginBottom: '20px' }}>
          <h1 style={{ fontSize: isMobile ? '18px' : '20px', fontWeight: '500', color: '#000' }}>Value Over Time</h1>
          <p style={{ color: '#999', fontSize: '13px', marginTop: '4px' }}>Inventory value at each count, up to the last 20.</p>
        </div>

        {error ? (
          <div style={{ ...card, fontSize: '13px', color: '#c00' }}>Could not load counts: {error}</div>
        ) : points.length < 2 ? (
          <div style={{ background: '#fff', border: '1px solid #e8e8e8', borderRadius: '12px', padding: '48px', textAlign: 'center' }}>
            <div style={{ fontSize: '32px', marginBottom: '12px' }}>📋</div>
            <div style={{ fontSize: '15px', fontWeight: '500', color: '#000', marginBottom: '6px' }}>Need at least two counts</div>
            <div style={{ fontSize: '13px', color: '#aaa', marginBottom: '20px' }}>Run your first two inventory counts to see value over time.</div>
            <button onClick={() => router.push('/foh/inventory/count')} style={{ background: '#333', color: '#fff', border: 'none', padding: '10px 24px', borderRadius: '8px', fontSize: '13px', fontWeight: '600', cursor: 'pointer' }}>
              Start a Count →
            </button>
          </div>
        ) : (
          <>
            <div style={card}>
              <div style={cardTitle}>Total Inventory Value</div>
              <ResponsiveContainer width="100%" height={isMobile ? 180 : 240}>
                <LineChart data={points} margin={{ left: 0, right: 8, top: 4, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#aaa' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={v => '$' + v} tick={{ fontSize: 10, fill: '#aaa' }} axisLine={false} tickLine={false} width={48} />
                  <Tooltip content={<CustomTooltip />} />
                  <Line type="monotone" dataKey="value" stroke="#F5B800" strokeWidth={2.5} dot={{ fill: '#F5B800', strokeWidth: 0, r: 4 }} activeDot={{ r: 6, fill: '#F5B800' }} name="Value" />
                </LineChart>
              </ResponsiveContainer>
            </div>

            <div style={card}>
              <div style={cardTitle}>Value by Category</div>
              <ResponsiveContainer width="100%" height={isMobile ? 200 : 260}>
                <BarChart data={points} margin={{ left: 0, right: 8, top: 0, bottom: 0 }}>
                  <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#555' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={v => '$' + v} tick={{ fontSize: 10, fill: '#aaa' }} axisLine={false} tickLine={false} width={48} />
                  <Tooltip content={<CustomTooltip />} cursor={{ fill: '#f5f5f3' }} />
                  <Legend wrapperStyle={{ fontSize: '11px', paddingTop: '8px' }} />
                  {CATEGORIES.map(c => <Bar key={c.key} dataKey={c.key} name={c.label} stackId="value" fill={c.color} />)}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </div>
    </div>
  )
}