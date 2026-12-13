'use client'

import { useEffect, useState } from 'react'
import { createBrowserClient } from '@supabase/ssr'
import { useRouter } from 'next/navigation'
import { useRole } from '../hooks/useRole'
import { useStockAlerts, stockSummary, NOTIFICATIONS_CHANGED } from './StockAlerts'

// Kept between pages so the name and badge do not flicker on every navigation
const cache = { userId: null, profile: null, replies: [] }

const menuItem = { padding: '11px 16px', fontSize: '13px', color: '#000', cursor: 'pointer', borderBottom: '1px solid #f0f0f0' }
const hover = (color, rest = 'transparent') => ({
  onMouseEnter: e => e.currentTarget.style.background = color,
  onMouseLeave: e => e.currentTarget.style.background = rest,
})

// The top bar for signed-in pages. children are the page's own buttons, such as Back.
export default function AppHeader({ children, subtitle }) {
  const [profile, setProfile] = useState(cache.profile)
  const [replies, setReplies] = useState(cache.replies)
  const [menuOpen, setMenuOpen] = useState(false)
  const [notifOpen, setNotifOpen] = useState(false)
  const [isMobile, setIsMobile] = useState(false)
  const router = useRouter()
  const { can, ownerId, loading: roleLoading } = useRole()

  const supabase = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )

  const stock = useStockAlerts(supabase, !roleLoading && can('view_foh') ? ownerId : null)
  const unreadCount = replies.filter(r => !r.read).length
  const badgeCount = unreadCount + stock.unseen

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  useEffect(() => {
    let current = true
    let channel

    const loadReplies = async (userId) => {
      const { data } = await supabase.from('order_replies').select('*').eq('user_id', userId)
        .order('created_at', { ascending: false }).limit(20)
      cache.replies = data || []
      if (current) setReplies(cache.replies)
    }

    const init = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const userId = session.user.id
      if (cache.userId !== userId) {
        Object.assign(cache, { userId, profile: null, replies: [] })
        setProfile(null)
        setReplies([])
      }
      const { data } = await supabase.from('profiles').select('*').eq('id', userId).single()
      cache.profile = data
      if (!current) return
      setProfile(data)
      await loadReplies(userId)
      if (!current) return
      channel = supabase
        .channel(`order_replies_live_${Date.now()}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'order_replies', filter: `user_id=eq.${userId}` },
          () => loadReplies(userId))
        .subscribe()
    }

    const refresh = () => cache.userId && loadReplies(cache.userId)
    window.addEventListener(NOTIFICATIONS_CHANGED, refresh)
    init()
    return () => {
      current = false
      window.removeEventListener(NOTIFICATIONS_CHANGED, refresh)
      if (channel) supabase.removeChannel(channel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const setRead = async (ids) => {
    if (!ids.length) return
    cache.replies = cache.replies.map(r => ids.includes(r.id) ? { ...r, read: true } : r)
    setReplies(cache.replies)
    await supabase.from('order_replies').update({ read: true }).in('id', ids)
  }

  const go = (path) => { setMenuOpen(false); setNotifOpen(false); router.push(path) }

  const logOut = async () => {
    setMenuOpen(false)
    await supabase.auth.signOut()
    Object.assign(cache, { userId: null, profile: null, replies: [] })
    router.push('/auth/login')
  }

  // The menus hang from the whole header on phones so they never run off the screen
  const anchor = { position: isMobile ? 'static' : 'relative' }
  const dropdown = { position: 'absolute', right: isMobile ? '12px' : 0, background: '#fff', border: '1px solid #e8e8e8', zIndex: 200, overflow: 'hidden', textAlign: 'left' }

  return (
    <div style={{ position: 'relative', background: '#fff', borderBottom: '2px solid #F5B800', padding: isMobile ? '10px 12px' : '10px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
      <div onClick={() => router.push('/dashboard')} style={{ cursor: 'pointer', flexShrink: 0 }}>
        <div style={{ fontSize: isMobile ? '18px' : '22px', fontWeight: '900', fontStyle: 'italic', letterSpacing: '-1px' }}>
          <span style={{ color: '#000' }}>Inventory</span><span style={{ color: '#F5B800' }}>Sux</span>
        </div>
        {subtitle && <div style={{ fontSize: '11px', color: '#aaa' }}>{subtitle}</div>}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: isMobile ? '6px' : '8px', minWidth: 0 }}>
        {children}

        {profile && (
          <>
            {!isMobile && (
              <div style={{ textAlign: 'right', marginLeft: '8px', marginRight: '4px' }}>
                <div style={{ fontSize: '13px', fontWeight: '500', color: '#000' }}>{profile.first_name} {profile.last_name}</div>
                <div style={{ fontSize: '11px', color: '#999' }}>{profile.bar_name}</div>
              </div>
            )}

            <div style={anchor}>
              <button aria-label="Notifications" onClick={() => { if (!notifOpen) stock.markSeen(); setNotifOpen(o => !o); setMenuOpen(false) }}
                style={{ background: 'none', border: '1px solid #e8e8e8', borderRadius: '8px', padding: isMobile ? '4px 8px' : '6px 10px', cursor: 'pointer', position: 'relative', fontSize: '16px' }}>
                🔔
                {badgeCount > 0 && (
                  <span style={{ position: 'absolute', top: '-6px', right: '-6px', background: '#E24B4A', color: '#fff', borderRadius: '50%', width: '18px', height: '18px', fontSize: '10px', fontWeight: '700', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 }}>
                    {badgeCount > 9 ? '9+' : badgeCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div style={{ ...dropdown, top: isMobile ? '100%' : '42px', borderRadius: '12px', boxShadow: '0 4px 24px rgba(0,0,0,0.12)', width: isMobile ? '300px' : '340px' }}>
                  {stock.alerts.length > 0 && (
                    <div onClick={() => go('/notifications?tab=stock')}
                      style={{ padding: '14px 16px', borderBottom: '1px solid #f0f0f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                      <span style={{ fontSize: '13px', fontWeight: '600', color: '#000' }}>📦 {stockSummary(stock.alerts)}</span>
                      <span style={{ fontSize: '14px', color: '#F5B800', fontWeight: '700' }}>→</span>
                    </div>
                  )}
                  <div style={{ padding: '14px 16px', borderBottom: '1px solid #f0f0f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ fontSize: '13px', fontWeight: '600', color: '#000' }}>Order Replies</div>
                    {unreadCount > 0 && (
                      <button onClick={() => setRead(replies.filter(r => !r.read).map(r => r.id))} style={{ background: 'none', border: 'none', fontSize: '11px', color: '#aaa', cursor: 'pointer' }}>Mark all read</button>
                    )}
                  </div>
                  <div style={{ maxHeight: '360px', overflowY: 'auto' }}>
                    {replies.length === 0 ? (
                      <div style={{ padding: '32px', textAlign: 'center', color: '#ccc', fontSize: '13px' }}>
                        No replies yet. Distributor replies to your orders will appear here.
                      </div>
                    ) : replies.map(reply => (
                      <div key={reply.id} onClick={() => setRead([reply.id])}
                        style={{ padding: '14px 16px', borderBottom: '1px solid #f5f5f5', background: reply.read ? 'transparent' : '#fffdf0', cursor: 'pointer' }}
                        {...hover('#fafafa', reply.read ? 'transparent' : '#fffdf0')}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '4px' }}>
                          <div style={{ fontSize: '13px', fontWeight: '500', color: '#000' }}>
                            {!reply.read && <span style={{ display: 'inline-block', width: '7px', height: '7px', background: '#F5B800', borderRadius: '50%', marginRight: '6px', verticalAlign: 'middle' }} />}
                            {reply.distributor_name || 'Distributor'}
                          </div>
                          <div style={{ fontSize: '10px', color: '#aaa', whiteSpace: 'nowrap', marginLeft: '8px' }}>
                            {new Date(reply.created_at).toLocaleDateString()} {new Date(reply.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </div>
                        </div>
                        <div style={{ fontSize: '12px', color: '#555', lineHeight: '1.5' }}>{reply.message}</div>
                        <div style={{ fontSize: '10px', color: '#aaa', marginTop: '4px', textTransform: 'uppercase', letterSpacing: '0.4px' }}>via {reply.channel || 'sms'}</div>
                      </div>
                    ))}
                  </div>
                  <div onClick={() => go('/notifications')}
                    style={{ padding: '12px 16px', textAlign: 'center', fontSize: '12px', color: '#F5B800', fontWeight: '600', cursor: 'pointer', borderTop: '1px solid #f0f0f0', background: '#fafafa' }}
                    {...hover('#f5f5f3', '#fafafa')}>
                    View all notifications →
                  </div>
                </div>
              )}
            </div>

            <div style={anchor}>
              <button aria-label="Account menu" onClick={() => { setMenuOpen(o => !o); setNotifOpen(false) }}
                style={{ background: '#333', color: '#fff', border: 'none', borderRadius: '6px', padding: '6px 10px', fontSize: '12px', cursor: 'pointer' }}>
                {isMobile ? '☰' : 'Account ▾'}
              </button>
              {menuOpen && (
                <div style={{ ...dropdown, top: isMobile ? '100%' : '36px', borderRadius: '10px', boxShadow: '0 4px 16px rgba(0,0,0,0.1)', minWidth: '180px' }}>
                  {isMobile && (
                    <div style={{ padding: '12px 16px', borderBottom: '1px solid #f0f0f0', background: '#fafafa' }}>
                      <div style={{ fontSize: '13px', fontWeight: '600', color: '#000' }}>{profile.first_name} {profile.last_name}</div>
                      <div style={{ fontSize: '11px', color: '#aaa' }}>{profile.bar_name}</div>
                    </div>
                  )}
                  {can('account_settings') && (
                    <div onClick={() => go('/account')} style={menuItem} {...hover('#fafafa')}>👤 Account Settings</div>
                  )}
                  <div onClick={() => go('/support')} style={menuItem} {...hover('#fafafa')}>🎫 Support</div>
                  <div onClick={() => go('/help')} style={menuItem} {...hover('#fafafa')}>📖 Help Center</div>
                  {profile.is_admin && (
                    <div onClick={() => go('/admin')} style={menuItem} {...hover('#fafafa')}>⚙️ Admin</div>
                  )}
                  <div onClick={logOut} style={{ ...menuItem, color: '#E24B4A', borderBottom: 'none' }} {...hover('#fafafa')}>Log Out</div>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {(menuOpen || notifOpen) && (
        <div onClick={() => { setMenuOpen(false); setNotifOpen(false) }} style={{ position: 'fixed', inset: 0, zIndex: 199 }} />
      )}
    </div>
  )
}
