'use client'

import { useEffect, useState } from 'react'
import { createBrowserClient } from '@supabase/ssr'
import { useRouter } from 'next/navigation'
import { useRole } from '@/hooks/useRole'
import AppHeader from '@/components/AppHeader'

export default function Dashboard() {
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [pendingOrders, setPendingOrders] = useState([])
  const [bannerDismissed, setBannerDismissed] = useState(false)
  const [isMobile, setIsMobile] = useState(false)
  const router = useRouter()
  const { role, can, loading: roleLoading } = useRole()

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
    const getUser = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { router.push('/auth/login'); return }

      const { data: prof } = await supabase.from('profiles').select('*').eq('id', session.user.id).single()
      setProfile(prof)

      const ownerIdToUse = prof?.owner_user_id || session.user.id
      const { data: pending } = await supabase
        .from('orders')
        .select('*, order_lines(count)')
        .eq('user_id', ownerIdToUse)
        .eq('receiving_status', 'pending')
        .eq('status', 'submitted')
        .order('submitted_at', { ascending: true })
      setPendingOrders(pending || [])

      const dismissed = sessionStorage.getItem('delivery_banner_dismissed')
      setBannerDismissed(!!dismissed)

      setLoading(false)
    }

    getUser()
  }, [])

  const dismissBanner = () => {
    sessionStorage.setItem('delivery_banner_dismissed', 'true')
    setBannerDismissed(true)
  }

  const isOverdue = (order) => {
    const days = (new Date() - new Date(order.submitted_at)) / (1000 * 60 * 60 * 24)
    return days >= 7
  }

  const hasOverdue = pendingOrders.some(o => isOverdue(o))
  const showBanner = pendingOrders.length > 0 && (!bannerDismissed || hasOverdue)

  if (loading || roleLoading) return (
    <div style={{ minHeight: '100vh', background: '#f5f5f3', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif' }}>
      <div style={{ color: '#aaa', fontSize: '14px' }}>Loading...</div>
    </div>
  )

  const canFOH = can('view_foh')
  // For staff, can('view_boh') is enough — they were explicitly given the role by an owner with BOH access
  // For owners, also check their own boh_access subscription flag
  const isOwner = role === 'owner'
  const canBOH = can('view_boh') && (isOwner ? profile?.boh_access : true)

  return (
    <div style={{ minHeight: '100vh', background: '#f5f5f3', fontFamily: '-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif', overflowX: 'hidden' }}>

      <AppHeader />

      {/* Body */}
      <div style={{ padding: isMobile ? '20px 16px' : '32px 24px', maxWidth: '900px', margin: '0 auto' }}>
        <div style={{ marginBottom: '24px' }}>
          <h1 style={{ fontSize: isMobile ? '18px' : '22px', fontWeight: '500', color: '#000' }}>
            Good to see you, {profile?.first_name}.
          </h1>
          <p style={{ color: '#999', fontSize: '14px', marginTop: '4px' }}>What are we working on today?</p>
        </div>

        {/* Delivery confirmation banner */}
        {showBanner && (
          <div style={{ background: hasOverdue ? '#fff5f5' : '#fffbe6', border: `1px solid ${hasOverdue ? '#fca5a5' : '#f0d060'}`, borderRadius: '12px', padding: '14px 16px', marginBottom: '20px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: '13px', fontWeight: '600', color: hasOverdue ? '#c53030' : '#854F0B', marginBottom: '3px' }}>
                  {hasOverdue ? '⚠️ Overdue — ' : '🚚 '}
                  {pendingOrders.length} order{pendingOrders.length !== 1 ? 's' : ''} pending delivery confirmation
                  {hasOverdue && ' — confirmation required'}
                </div>
                <div style={{ fontSize: '12px', color: hasOverdue ? '#c53030' : '#a07800' }}>
                  {hasOverdue ? 'One or more orders are over 7 days old and must be confirmed.' : 'Confirm what arrived to keep your inventory accurate.'}
                </div>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexShrink: 0 }}>
                <button onClick={() => {
                  const first = pendingOrders[0]
                  const area = first.area === 'boh' ? '/boh/ordering' : '/foh/ordering'
                  router.push(area)
                }} style={{ background: hasOverdue ? '#E24B4A' : '#F5B800', color: hasOverdue ? '#fff' : '#000', border: 'none', padding: '8px 14px', borderRadius: '8px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', whiteSpace: 'nowrap' }}>
                  Review
                </button>
                {!hasOverdue && (
                  <button onClick={dismissBanner} style={{ background: 'none', border: 'none', color: '#aaa', fontSize: '18px', cursor: 'pointer', lineHeight: 1, padding: '4px' }}>×</button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Trial banner — owners only */}
        {isOwner && (profile?.subscription_status === 'trial' || !profile?.subscription_status) && !profile?.stripe_customer_id && (
          <div style={{ background: '#111', border: '1px solid #333', borderRadius: '12px', padding: '16px', marginBottom: '20px' }}>
            <div style={{ fontSize: '14px', fontWeight: '600', color: '#fff', marginBottom: '3px' }}>🎉 Your 14-day free trial is active</div>
            <div style={{ fontSize: '12px', color: '#aaa', marginBottom: '14px' }}>Add a payment method to continue after your trial ends. No charge for 14 days.</div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <button onClick={async () => {
                const { data: { session } } = await supabase.auth.getSession()
                const res = await fetch('/api/stripe/create-checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_FOH, userId: session.user.id, email: session.user.email, plan: 'foh' }) })
                const data = await res.json()
                if (data.url) window.location.href = data.url
              }} style={{ background: '#F5B800', color: '#000', border: 'none', padding: '8px 16px', borderRadius: '8px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', flex: isMobile ? '1' : 'none' }}>
                FOH — $29/mo
              </button>
              <button onClick={async () => {
                const { data: { session } } = await supabase.auth.getSession()
                const res = await fetch('/api/stripe/create-checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_BUNDLE, userId: session.user.id, email: session.user.email, plan: 'bundle' }) })
                const data = await res.json()
                if (data.url) window.location.href = data.url
              }} style={{ background: '#fff', color: '#000', border: '1px solid #444', padding: '8px 16px', borderRadius: '8px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', flex: isMobile ? '1' : 'none' }}>
                Bundle — $39/mo
              </button>
            </div>
          </div>
        )}

        {/* Past due banner — owners only */}
        {isOwner && profile?.subscription_status === 'past_due' && (
          <div style={{ background: '#fff5f5', border: '1px solid #fca5a5', borderRadius: '12px', padding: '14px 16px', marginBottom: '20px' }}>
            <div style={{ fontSize: '13px', color: '#c53030', marginBottom: '10px' }}>
              ⚠ Your payment failed. Please update your billing information to keep access.
            </div>
            <button onClick={async () => {
              const { data: { session } } = await supabase.auth.getSession()
              const res = await fetch('/api/stripe/portal', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: session.user.id }) })
              const data = await res.json()
              if (data.url) window.location.href = data.url
            }} style={{ background: '#E24B4A', color: '#fff', border: 'none', padding: '8px 16px', borderRadius: '8px', fontSize: '12px', fontWeight: '600', cursor: 'pointer' }}>
              Update Billing
            </button>
          </div>
        )}

        {/* Cancelled banner — owners only */}
        {isOwner && profile?.subscription_status === 'cancelled' && (
          <div style={{ background: '#f5f5f3', border: '1px solid #e8e8e8', borderRadius: '12px', padding: '14px 16px', marginBottom: '20px' }}>
            <div style={{ fontSize: '13px', color: '#555', marginBottom: '10px' }}>Your subscription has been cancelled. Reactivate to restore full access.</div>
            <button onClick={async () => {
              const { data: { session } } = await supabase.auth.getSession()
              const res = await fetch('/api/stripe/create-checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_FOH, userId: session.user.id, email: session.user.email, plan: 'foh' }) })
              const data = await res.json()
              if (data.url) window.location.href = data.url
            }} style={{ background: '#333', color: '#fff', border: 'none', padding: '8px 16px', borderRadius: '8px', fontSize: '12px', fontWeight: '600', cursor: 'pointer' }}>
              Reactivate
            </button>
          </div>
        )}

        {/* FOH / BOH tiles */}
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : canFOH && canBOH ? '1fr 1fr' : '1fr', gap: '16px' }}>

          {canFOH && (
            <div onClick={() => router.push('/foh')}
              style={{ background: '#fff', border: '1px solid #e8e8e8', borderRadius: '16px', padding: isMobile ? '24px 20px' : '36px 28px', cursor: 'pointer', textAlign: 'center', transition: 'border-color 0.15s, box-shadow 0.15s' }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = '#F5B800'; e.currentTarget.style.boxShadow = '0 2px 12px rgba(245,184,0,0.12)' }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = '#e8e8e8'; e.currentTarget.style.boxShadow = 'none' }}>
              <div style={{ fontSize: isMobile ? '32px' : '40px', marginBottom: '10px' }}>🍸</div>
              <div style={{ fontSize: isMobile ? '16px' : '18px', fontWeight: '600', color: '#000', marginBottom: '6px' }}>Front of House</div>
              <div style={{ fontSize: '13px', color: '#aaa' }}>Ordering, Pour Cost, COGS, and Inventory</div>
            </div>
          )}

          {/* BOH upsell — owners without BOH access only */}
          {isOwner && !profile?.boh_access && (
            <div style={{ background: '#fff', border: '1px solid #e8e8e8', borderRadius: '16px', padding: isMobile ? '24px 20px' : '36px 28px', cursor: 'default', textAlign: 'center', opacity: 0.5 }}>
              <div style={{ fontSize: isMobile ? '32px' : '40px', marginBottom: '10px' }}>🍳</div>
              <div style={{ fontSize: isMobile ? '16px' : '18px', fontWeight: '600', color: '#000', marginBottom: '6px' }}>Back of House</div>
              <div style={{ fontSize: '13px', color: '#aaa' }}>Food ordering, food cost, and kitchen COGS</div>
              <div style={{ display: 'inline-block', marginTop: '10px', background: '#F5B800', color: '#000', fontSize: '12px', fontWeight: '700', padding: '6px 16px', borderRadius: '20px', cursor: 'pointer' }}
                onClick={async () => {
                  const { data: { session } } = await supabase.auth.getSession()
                  const res = await fetch('/api/stripe/create-checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ priceId: process.env.NEXT_PUBLIC_STRIPE_PRICE_BOH_ADDON, userId: session.user.id, email: session.user.email, plan: 'boh_addon' }) })
                  const data = await res.json()
                  if (data.url) window.location.href = data.url
                }}>
                Add for $10/mo →
              </div>
            </div>
          )}

          {canBOH && (
            <div onClick={() => router.push('/boh')}
              style={{ background: '#fff', border: '1px solid #e8e8e8', borderRadius: '16px', padding: isMobile ? '24px 20px' : '36px 28px', cursor: 'pointer', textAlign: 'center', transition: 'border-color 0.15s, box-shadow 0.15s' }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = '#F5B800'; e.currentTarget.style.boxShadow = '0 2px 12px rgba(245,184,0,0.12)' }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = '#e8e8e8'; e.currentTarget.style.boxShadow = 'none' }}>
              <div style={{ fontSize: isMobile ? '32px' : '40px', marginBottom: '10px' }}>🍳</div>
              <div style={{ fontSize: isMobile ? '16px' : '18px', fontWeight: '600', color: '#000', marginBottom: '6px' }}>Back of House</div>
              <div style={{ fontSize: '13px', color: '#aaa' }}>Food ordering, food cost, and kitchen COGS</div>
            </div>
          )}

        </div>
      </div>

    </div>
  )
}