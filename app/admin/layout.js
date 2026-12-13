'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import { supabase } from '../supabase'
import styles from './layout.module.css'
import { GuideModeProvider, GuidePanel, GuideToggle } from '../dashboard/GuideMode'
import BrandLogo from '../components/BrandLogo'
import PrivateSessionTimeout from '../components/PrivateSessionTimeout'
import { openRestaurantDashboard } from './openRestaurantDashboard'

function readLS(key, def) {
  try { const v = localStorage.getItem(key); return v === null ? def : v === 'true' } catch { return def }
}
function writeLS(key, val) {
  try { localStorage.setItem(key, String(val)) } catch {}
}

export default function AdminLayout({ children }) {
  const [restaurantes, setRestaurantes] = useState([])
  const [restaurantesCargados, setRestaurantesCargados] = useState(false)
  const [tiendas, setTiendas] = useState([])
  const [loadingId, setLoadingId] = useState(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [profileOpen, setProfileOpen] = useState(false)
  const [notificationOpen, setNotificationOpen] = useState(false)
  const [userEmail, setUserEmail] = useState('')
  const [restCollapsed, setRestCollapsed] = useState(
    () => typeof window !== 'undefined' ? readLS('admin_rest_collapsed', false) : false
  )
  const [kioscosCollapsed, setKioscosCollapsed] = useState(
    () => typeof window !== 'undefined' ? readLS('admin_kioscos_collapsed', false) : false
  )
  const pathname = usePathname()

  function handleOpenDashboard(r) {
    setLoadingId(r.id)
    openRestaurantDashboard(r.id, r.email)
  }

  async function cerrarSesion() {
    await supabase.auth.signOut({ scope: 'local' })
    window.location.href = '/login'
  }

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserEmail(data?.user?.email || ''))
    supabase.from('restaurantes').select('id, nombre, ciudad, email, subscription_status').order('nombre')
      .then(({ data }) => { setRestaurantes(data || []); setRestaurantesCargados(true) })
    supabase.from('tiendas').select('id, nombre, slug, ciudad, activo, subscription_status, plan').order('nombre')
      .then(({ data }) => setTiendas(data || []))
  }, [])

  useEffect(() => {
    function onKeyDown(event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        document.getElementById('admin-global-search')?.focus()
      }
      if (event.key === 'Escape') {
        setSearch('')
        setProfileOpen(false)
        setNotificationOpen(false)
        setMenuOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  // Drawer móvil: se cierra al cambiar de ruta (incluida la navegación por router.push)
  const [menuPathname, setMenuPathname] = useState(pathname)
  if (menuPathname !== pathname) {
    setMenuPathname(pathname)
    setMenuOpen(false)
  }

  // Altura real de la topbar fija → --admin-topbar-h, para que los sticky
  // de las páginas (p. ej. pestañas de la ficha) se peguen justo debajo
  const topbarRef = useRef(null)
  useEffect(() => {
    const el = topbarRef.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    const root = document.documentElement
    const update = () => root.style.setProperty('--admin-topbar-h', `${Math.round(el.getBoundingClientRect().height)}px`)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => {
      observer.disconnect()
      root.style.removeProperty('--admin-topbar-h')
    }
  }, [])

  // Con el drawer abierto en móvil, el fondo no hace scroll
  useEffect(() => {
    if (!menuOpen) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previousOverflow }
  }, [menuOpen])

  const matchRest = pathname.match(/\/admin\/restaurante\/([^/]+)/)
  const currentId = matchRest?.[1]
  const activeRestaurant = restaurantes.find(r => String(r.id) === String(currentId))
  const filteredRestaurants = search.trim()
    ? restaurantes.filter(r => `${r.nombre || ''} ${r.ciudad || ''}`.toLowerCase().includes(search.toLowerCase())).slice(0, 8)
    : []
  const pendientes = restaurantes.filter(r => r.subscription_status === 'trialing' || r.subscription_status === 'past_due').length

  const activeRestaurants = restaurantes.filter(r => r.subscription_status === 'active' || r.subscription_status === 'trialing')
  const shownRestaurants = activeRestaurants.slice(0, 8)
  const hasMoreRestaurants = activeRestaurants.length > 8
  const activeTiendas = tiendas.filter(t => t.activo)
  const shownTiendas = activeTiendas.slice(0, 8)
  const hasMoreTiendas = activeTiendas.length > 8

  const breadcrumbs = [
    { label: 'Panel', href: '/admin/consultoria' },
    pathname === '/admin/consultoria' && { label: 'Radar' },
    pathname === '/admin/acciones' && { label: 'Acciones' },
    pathname === '/admin/demo' && { label: 'Embudo demo' },
    pathname === '/admin/simulador-cartas' && { label: 'Simulador cartas' },
    pathname === '/admin/alertas' && { label: 'Alertas' },
    pathname === '/admin/sugerencias' && { label: 'Buzon sugerencias' },
    pathname === '/admin/proveedores' && { label: 'Proveedores' },
    pathname === '/admin' && { label: 'Restaurantes' },
    pathname === '/admin/kioscos' && { label: 'Kioscos' },
    activeRestaurant && { label: activeRestaurant.nombre },
  ].filter(Boolean)

  return (
    <GuideModeProvider restaurantId="consultor">
    <PrivateSessionTimeout timeoutMinutes={30} />
    <div className={`${styles.shell} admin-panel-root`}>
      <nav id="admin-sidebar" className={`${styles.sidebar} ${menuOpen ? styles.sidebarOpen : ''}`} aria-label="Panel de administración">
        <div className={styles.brand}>
          <div className={styles.brandIdentity}>
            <BrandLogo variant="markDark" className={styles.brandMark} />
            <div className={styles.brandText}>
              <p className={styles.brandLabel}>Panel consultor</p>
              <p className={styles.brandName}>Carta Viva</p>
            </div>
          </div>
        </div>

        <ul className={styles.nav}>
          <li className={styles.navGroup}>
            <p className={styles.navGroupTitle}>
              <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true"><circle cx="5.5" cy="5.5" r="4" stroke="currentColor" strokeWidth="1.3"/><circle cx="5.5" cy="5.5" r="1.5" fill="currentColor"/></svg>
              Trabajo
            </p>
            <Link
              href="/admin/consultoria"
              className={`${styles.navLink} ${pathname === '/admin/consultoria' ? styles.navActive : ''}`}
              onClick={() => setMenuOpen(false)}
            >
              Radar global
            </Link>
            <Link
              href="/admin/alertas"
              className={`${styles.navLink} ${pathname === '/admin/alertas' ? styles.navActive : ''}`}
              onClick={() => setMenuOpen(false)}
            >
              Alertas
            </Link>
            <Link
              href="/admin/acciones"
              className={`${styles.navLink} ${pathname === '/admin/acciones' ? styles.navActive : ''}`}
              onClick={() => setMenuOpen(false)}
            >
              Acciones
            </Link>
            <Link
              href="/admin/simulador-cartas"
              className={`${styles.navLink} ${pathname === '/admin/simulador-cartas' ? styles.navActive : ''}`}
              onClick={() => setMenuOpen(false)}
            >
              Simulador cartas
            </Link>
          </li>

          <li className={styles.navGroup}>
            <button
              type="button"
              className={styles.navGroupHeaderBtn}
              onClick={() => { setRestCollapsed(c => { const next = !c; writeLS('admin_rest_collapsed', next); return next }) }}
              aria-expanded={!restCollapsed}
            >
              <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true"><path d="M1.5 10.5V5L5.5 1.5 9.5 5v5.5" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/><path d="M4 10.5V7.5h3v3" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/></svg>
              <span className={styles.navGroupHeaderBtnText}>Restaurantes</span>
              <span className={styles.navGroupCount} aria-live="polite">{restaurantesCargados ? restaurantes.length : '…'}</span>
              <svg className={`${styles.navGroupChevron} ${restCollapsed ? styles.navGroupChevronCollapsed : ''}`} width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"><path d="M2 3.5L5 6.5L8 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/></svg>
            </button>
            {!restCollapsed && (
              <>
                <Link
                  href="/admin"
                  className={`${styles.navLink} ${pathname === '/admin' ? styles.navActive : ''}`}
                  onClick={() => setMenuOpen(false)}
                >
                  Accesos
                </Link>
                {!restaurantesCargados ? (
                  <div aria-busy="true" aria-label="Cargando restaurantes" style={{ padding: '4px 10px' }}>
                    <div className="admin-sidebar-skeleton-line" style={{ width: '70%' }} />
                    <div className="admin-sidebar-skeleton-line" style={{ width: '55%' }} />
                    <div className="admin-sidebar-skeleton-line" style={{ width: '65%' }} />
                  </div>
                ) : shownRestaurants.length > 0 ? (
                  <ul className={styles.subList}>
                    {shownRestaurants.map(r => {
                      const statusLabel = r.subscription_status === 'active' ? 'Activo' : 'En prueba'
                      const isActive = currentId === String(r.id)
                      const isLoading = loadingId === r.id
                      return (
                        <li key={r.id} className={`${styles.subItem} ${isActive ? styles.subItemIsActive : ''}`}>
                          <button
                            type="button"
                            className={styles.subItemBtn}
                            onClick={() => { setMenuOpen(false); handleOpenDashboard(r) }}
                            disabled={isLoading}
                            aria-label={`Abrir dashboard de ${r.nombre}`}
                          >
                            {isLoading ? (
                              <span className={styles.subItemSpinner} aria-hidden="true" />
                            ) : (
                              <span
                                className={styles.statusDot}
                                role="img"
                                aria-label={statusLabel}
                                title={`${statusLabel} · ${r.ciudad || 'Sin ubicación'}`}
                                data-status={r.subscription_status}
                              />
                            )}
                            <span className={styles.subItemName}>{r.nombre}</span>
                          </button>
                          <Link
                            href={`/admin/restaurante/${r.id}`}
                            className={styles.subItemFicha}
                            aria-label={`Ver ficha de ${r.nombre}`}
                            title="Ficha"
                            onClick={() => setMenuOpen(false)}
                          >
                            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                              <rect x="1.5" y="1" width="7" height="8" rx="1" stroke="currentColor" strokeWidth="1.2"/>
                              <path d="M3 4h4M3 6h2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
                            </svg>
                          </Link>
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <span className={styles.subEmpty}>Sin restaurantes activos</span>
                )}
                {hasMoreRestaurants && (
                  <Link href="/admin" className={styles.subViewAll} onClick={() => setMenuOpen(false)}>
                    Ver todos ({activeRestaurants.length})
                  </Link>
                )}
              </>
            )}
          </li>

          <li className={styles.navGroup}>
            <button
              type="button"
              className={styles.navGroupHeaderBtn}
              onClick={() => { setKioscosCollapsed(c => { const next = !c; writeLS('admin_kioscos_collapsed', next); return next }) }}
              aria-expanded={!kioscosCollapsed}
            >
              <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true"><rect x="1" y="1.5" width="9" height="6" rx="1" stroke="currentColor" strokeWidth="1.3"/><path d="M4 9.5h3M5.5 7.5v2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>
              <span className={styles.navGroupHeaderBtnText}>Kioscos</span>
              <span className={styles.navGroupCount}>{activeTiendas.length}</span>
              <svg className={`${styles.navGroupChevron} ${kioscosCollapsed ? styles.navGroupChevronCollapsed : ''}`} width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"><path d="M2 3.5L5 6.5L8 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/></svg>
            </button>
            {!kioscosCollapsed && (
              <>
                <Link
                  href="/admin/kioscos"
                  className={`${styles.navLink} ${pathname === '/admin/kioscos' ? styles.navActive : ''}`}
                  onClick={() => setMenuOpen(false)}
                >
                  Gestionar kioscos
                </Link>
                {shownTiendas.length > 0 ? (
                  <ul className={styles.subList}>
                    {shownTiendas.map(t => {
                      const planLabel = t.plan === 'premium' ? 'Premium' : t.plan === 'basico' ? 'Básico' : t.plan === 'trial' ? 'Trial' : 'Sin plan'
                      const statusLabel = t.subscription_status === 'active' ? 'Activo' : t.subscription_status === 'pending' ? 'Pendiente' : t.subscription_status || 'Sin estado'
                      return (
                        <li key={t.id}>
                          <a
                            href={`/kiosko-admin/${t.slug}`}
                            target="_blank"
                            rel="noreferrer"
                            className={styles.subItemLink}
                          >
                            <span
                              className={styles.statusDot}
                              role="img"
                              aria-label={statusLabel}
                              title={`${planLabel} · ${statusLabel} · ${t.ciudad || 'Sin ubicación'}`}
                              data-status={t.subscription_status}
                            />
                            <span className={styles.subItemName}>{t.nombre}</span>
                          </a>
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  <span className={styles.subEmpty}>Sin kioscos activos</span>
                )}
                {hasMoreTiendas && (
                  <Link href="/admin/kioscos" className={styles.subViewAll} onClick={() => setMenuOpen(false)}>
                    Ver todos ({activeTiendas.length})
                  </Link>
                )}
              </>
            )}
          </li>

          <li className={styles.navGroup}>
            <p className={styles.navGroupTitle}>
              <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true"><path d="M1 8l4.5 2L10 8" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/><path d="M1 5.5l4.5 2L10 5.5" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/><path d="M1 3l4.5 2L10 3" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"/></svg>
              Proveedores
            </p>
            <Link
              href="/admin/proveedores"
              className={`${styles.navLink} ${pathname === '/admin/proveedores' ? styles.navActive : ''}`}
              onClick={() => setMenuOpen(false)}
            >
              Catálogo privado
            </Link>
          </li>
        </ul>

        <div className={styles.sidebarFooter}>
          <button type="button" onClick={cerrarSesion} className={styles.logoutButton}>Salir</button>
        </div>
      </nav>

      {menuOpen && <div className={styles.overlay} onClick={() => setMenuOpen(false)} aria-hidden="true" />}

      <div className={styles.main}>
        <div className={styles.mobileBar}>
          <button
            type="button"
            className={styles.menuToggle}
            onClick={() => setMenuOpen(open => !open)}
            aria-label={menuOpen ? 'Cerrar menú' : 'Abrir menú'}
            aria-expanded={menuOpen}
            aria-controls="admin-sidebar"
          >
            <svg viewBox="0 0 20 20" fill="currentColor" width={18} height={18} aria-hidden="true">
              <path fillRule="evenodd" d="M3 5h14a1 1 0 0 1 0 2H3a1 1 0 0 1 0-2zm0 4h14a1 1 0 0 1 0 2H3a1 1 0 0 1 0-2zm0 4h14a1 1 0 0 1 0 2H3a1 1 0 0 1 0-2z" clipRule="evenodd"/>
            </svg>
          </button>
          <p className={styles.mobileName}>Panel consultor</p>
          <GuideToggle compact />
        </div>
        <header ref={topbarRef} className={styles.topbar}>
          <nav className={styles.breadcrumbs} aria-label="Ruta actual">
            {breadcrumbs.map((item, index) => (
              item.href && index < breadcrumbs.length - 1
                ? <Link key={item.label} href={item.href}>{item.label}</Link>
                : <span key={item.label}>{item.label}</span>
            ))}
          </nav>

          <div className={styles.globalSearch}>
            <span aria-hidden="true">⌕</span>
            <input
              id="admin-global-search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Buscar restaurante..."
              aria-label="Buscar restaurante"
            />
            <kbd>Ctrl K</kbd>
            {filteredRestaurants.length > 0 && (
              <div className={styles.searchResults}>
                {filteredRestaurants.map(restaurante => (
                  <Link key={restaurante.id} href={`/admin/restaurante/${restaurante.id}`} onClick={() => setSearch('')}>
                    <strong>{restaurante.nombre}</strong>
                    <span>{restaurante.ciudad || 'Sin ubicación'}</span>
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div className={styles.topActions}>
            <GuideToggle />
            <button
              type="button"
              className={styles.iconButton}
              aria-label="Notificaciones"
              onClick={() => setNotificationOpen(open => !open)}
            >
              🔔
              {pendientes > 0 && <span>{pendientes}</span>}
            </button>
            {notificationOpen && (
              <div className={styles.notificationsDropdown}>
                <strong>Alertas operativas</strong>
                {pendientes === 0 ? (
                  <p>Sin restaurantes con acción pendiente.</p>
                ) : restaurantes
                  .filter(restaurante => restaurante.subscription_status === 'trialing' || restaurante.subscription_status === 'past_due')
                  .slice(0, 6)
                  .map(restaurante => (
                    <Link
                      key={restaurante.id}
                      href={`/admin/restaurante/${restaurante.id}`}
                      onClick={() => setNotificationOpen(false)}
                    >
                      <span>{restaurante.nombre}</span>
                      <small>{restaurante.subscription_status === 'past_due' ? 'Pago pendiente' : 'En prueba'}</small>
                    </Link>
                  ))}
                <Link href="/admin" onClick={() => setNotificationOpen(false)}>Ver todos los accesos</Link>
              </div>
            )}
            <div className={styles.profileMenu}>
              <button type="button" className={styles.avatarButton} onClick={() => setProfileOpen(open => !open)} aria-label="Abrir perfil">
                {userEmail ? userEmail.slice(0, 1).toUpperCase() : 'U'}
              </button>
              {profileOpen && (
                <div className={styles.profileDropdown}>
                  <strong>{userEmail || 'Consultor'}</strong>
                  <Link href="/admin" onClick={() => setProfileOpen(false)}>Accesos</Link>
                  <button type="button" onClick={cerrarSesion}>Cerrar sesión</button>
                </div>
              )}
            </div>
          </div>
        </header>
        <GuidePanel />
        {children}
      </div>
    </div>
    </GuideModeProvider>
  )
}
