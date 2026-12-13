'use client'

import { useEffect, useState } from 'react'
import { createBrowserClient } from '@supabase/ssr'
import { useRouter } from 'next/navigation'
import { useRole } from '../../../hooks/useRole'

const niceDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

export default function FOHReports() {
  const [loading, setLoading] = useState(true)
  const [stats, setStats] = useState({ lastUpload: null, lastCount: null, counts: 0, value: 0 })
  const [isMobile, setIsMobile] = useState(false)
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

  useEffect(() => {
    const init = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { router.push('/auth/login'); return }
      const uid = session.user.id
      const [uploads, counts, items] = await Promise.all([
        supabase.from('pmix_imports').select('end_date').eq('user_id', uid).eq('area', 'foh').order('end_date', { ascending: false }).limit(1),
        supabase.from('count_sessions').select('count_date').eq('user_id', uid).eq('area', 'foh').eq('status', 'submitted').order('count_date', { ascending: false }).limit(2),
        supabase.from('inventory_items').select('on_hand, unit_cost').eq('user_id', uid).eq('area', 'foh'),
      ])
      setStats({
        lastUpload: uploads.data?.[0]?.end_date || null,
        lastCount: counts.data?.[0]?.count_date || null,
        counts: counts.data?.length || 0,
        value: (items.data || []).reduce((sum, i) => sum + ((i.on_hand || 0) * (i.unit_cost || 0)), 0),
      })
      setLoading(false)
    }
    init()
  }, [])

  if (loading || roleLoading) return (
    <div style={{ minHeight: '100vh', background: '#f5f5f3', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif' }}>
      <div style={{ color: '#aaa', fontSize: '14px' }}>Loading...</div>
    </div>
  )

  const tiles = [
    { icon: '🧾', title: 'PMIX Reporting', desc: 'Upload sales, match buttons, see usage.', sub: stats.lastUpload ? `Sales through ${niceDate(stats.lastUpload)}` : 'No uploads yet', href: '/foh/reports/pmix', ownerOnly: true },
    { icon: '⚖️', title: 'Usage & Variance', desc: 'What you used, and what is missing.', sub: stats.counts >= 2 ? `Last count ${niceDate(stats.lastCount)}` : 'Needs two counts', href: '/foh/reports/usage' },
    { icon: '📈', title: 'Value Over Time', desc: 'Inventory value from count to count.', sub: `$${stats.value.toFixed(2)} on hand`, href: '/foh/reports/value' },
  ].filter(t => !t.ownerOnly || role === 'owner')

  return (
    <div style={{ minHeight: '100vh', background: '#f5f5f3', fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif' }}>

      <div style={{ background: '#fff', borderBottom: '2px solid #F5B800', padding: isMobile ? '10px 16px' : '10px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div onClick={() => router.push('/dashboard')} style={{ fontSize: isMobile ? '18px' : '22px', fontWeight: '900', fontStyle: 'italic', letterSpacing: '-1px', cursor: 'pointer' }}>
          <span style={{ color: '#000' }}>Inventory</span><span style={{ color: '#F5B800' }}>Sux</span>
        </div>
        <button onClick={() => router.push('/foh')} style={{ background: '#333', border: 'none', color: '#fff', padding: '6px 12px', borderRadius: '6px', fontSize: '12px', cursor: 'pointer' }}>← FOH</button>
      </div>

      <div style={{ padding: isMobile ? '20px 16px' : '28px 24px', maxWidth: '1000px', margin: '0 auto' }}>

        <div style={{ marginBottom: '20px' }}>
          <h1 style={{ fontSize: isMobile ? '18px' : '20px', fontWeight: '500', color: '#000' }}>FOH Reports</h1>
          <p style={{ color: '#999', fontSize: '13px', marginTop: '4px' }}>Sales, usage, and inventory value.</p>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : `repeat(${tiles.length}, 1fr)`, gap: '10px' }}>
          {tiles.map(t => (
            <div key={t.title} onClick={() => router.push(t.href)}
              style={{ background: '#fff', border: '1px solid #e8e8e8', borderRadius: '16px', padding: isMobile ? '20px 16px' : '36px 28px', cursor: 'pointer', textAlign: isMobile ? 'left' : 'center', transition: 'border-color .15s', display: isMobile ? 'flex' : 'block', alignItems: 'center', gap: '16px' }}
              onMouseEnter={e => e.currentTarget.style.borderColor = '#F5B800'}
              onMouseLeave={e => e.currentTarget.style.borderColor = '#e8e8e8'}>
              <div style={{ fontSize: isMobile ? '32px' : '40px', marginBottom: isMobile ? '0' : '14px', flexShrink: 0 }}>{t.icon}</div>
              <div>
                <div style={{ fontSize: isMobile ? '15px' : '18px', fontWeight: '600', color: '#000', marginBottom: '4px' }}>{t.title}</div>
                <div style={{ fontSize: '13px', color: '#aaa', marginBottom: '6px' }}>{t.desc}</div>
                <div style={{ fontSize: '12px', color: '#aaa' }}>{t.sub}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}