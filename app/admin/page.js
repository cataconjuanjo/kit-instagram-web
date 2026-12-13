'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Suspense, useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { clearAdminRestaurantEmail, isAdminEmail, setAdminRestaurantEmail, setAdminRestaurantId } from '../demo'
import { openRestaurantDashboard } from './openRestaurantDashboard'
import { SELECT_CLIENT_RESTAURANTE_ADMIN } from '../lib/clientSupabaseSelects'
import { puedeUsar } from '../lib/plans'
import AdminOverlay from './components/AdminOverlay'
import rs from './restaurantes.module.css'

const PLAN_LABEL = { basic: 'Básico', pro: 'Sala', bodega: 'Bodega', premium: 'Acompañado' }

function VerificarCarta({ slug }) {
  const [estado, setEstado] = useState(null)
  if (!slug) return null
  async function verificar(e) {
    e.stopPropagation()
    setEstado('checking')
    try {
      const resp = await fetch(`/carta/${slug}`, { method: 'HEAD', cache: 'no-store' })
      setEstado(resp.ok ? 'ok' : 'error')
    } catch {
      setEstado('error')
    }
  }
  if (estado === 'checking') return <span style={{ fontSize: 10, color: 'var(--muted)', marginLeft: 4 }}>…</span>
  if (estado === 'ok') return <span style={{ fontSize: 10, color: 'var(--green)', marginLeft: 4 }}>✓</span>
  if (estado === 'error') return <span title="La carta no responde" style={{ fontSize: 10, color: 'var(--wine)', marginLeft: 4 }}>✕ No responde</span>
  return <button type="button" onClick={verificar} title="Verificar accesibilidad de la carta" style={{ marginLeft: 4, fontSize: 10, cursor: 'pointer', background: 'none', border: '1px solid var(--line)', borderRadius: 3, padding: '1px 4px', color: 'var(--muted)', lineHeight: 1 }}>↗</button>
}

function formatoDuracion(segundos = 0) {
  const minutos = Math.round(segundos / 60)
  if (minutos < 60) return `${minutos} min`
  const horas = Math.floor(minutos / 60)
  const resto = minutos % 60
  return resto ? `${horas} h ${resto} min` : `${horas} h`
}

function formatoFecha(fecha) {
  if (!fecha) return 'Sin accesos'
  return new Intl.DateTimeFormat('es-ES', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(fecha))
}

function formatoFechaDia(fecha) {
  if (!fecha) return 'Sin fecha'
  const d = new Date(fecha)
  if (Number.isNaN(d.getTime())) return 'Sin fecha'
  return new Intl.DateTimeFormat('es-ES', {
    day: '2-digit',
    month: 'short',
  }).format(d)
}

function formatoCosteIa(importe = 0) {
  return `${Number(importe || 0).toFixed(2)} USD`
}

function estadoPublicacionAdmin(restaurante = {}) {
  if (!Object.prototype.hasOwnProperty.call(restaurante, 'carta_publica_activa')) {
    return {
      label: 'Migracion pendiente',
      detail: 'Aplica SQL para controlar borrador/publicado',
      tone: 'warning',
      done: false,
    }
  }
  if (restaurante.carta_publica_activa === false) {
    return {
      label: 'Borrador',
      detail: 'No visible publicamente',
      tone: 'pending',
      done: false,
    }
  }
  return {
    label: 'Publicada',
    detail: 'QR y enlaces publicos activos',
    tone: 'ok',
    done: true,
  }
}

function estadoEtiquetasPublicasAdmin(restaurante = {}) {
  return puedeUsar(restaurante, 'vista_etiquetas_publica')
    ? { label: 'Incluidas', tone: 'ok', done: true }
    : { label: 'No incluidas', tone: 'muted', done: false }
}

function estadoSuscripcionAdmin(restaurante = {}) {
  const estado = restaurante.subscription_status || 'trialing'
  if (estado === 'active') return { label: 'Activo', detail: 'Suscripcion al dia', tone: 'ok', done: true }
  if (estado === 'past_due') return { label: 'Pago pendiente', detail: 'Resolver Stripe antes de operar', tone: 'danger', done: false }
  if (['cancelled', 'canceled'].includes(estado)) return { label: 'Cancelado', detail: 'Cuenta sin servicio activo', tone: 'muted', done: false }

  if (estado === 'trialing') {
    const expira = restaurante.trial_expires_at ? new Date(restaurante.trial_expires_at) : null
    if (expira && !Number.isNaN(expira.getTime())) {
      const dias = Math.ceil((expira.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
      if (dias < 0) return { label: 'Prueba vencida', detail: `Caducada el ${formatoFechaDia(expira)}`, tone: 'danger', done: false }
      if (dias <= 7) return { label: 'Prueba corta', detail: `${dias} dias restantes`, tone: 'warning', done: true }
      return { label: 'En prueba', detail: `Hasta ${formatoFechaDia(expira)}`, tone: 'ok', done: true }
    }
    return { label: 'En prueba', detail: 'Sin caducidad configurada', tone: 'warning', done: true }
  }

  return { label: estado, detail: 'Estado no estandar', tone: 'warning', done: false }
}

function pasosAltaAdmin(restaurante = {}, resumenUso = {}) {
  const publicacion = estadoPublicacionAdmin(restaurante)
  const suscripcion = estadoSuscripcionAdmin(restaurante)
  const accesoProbado = Boolean(resumenUso?.sesiones || resumenUso?.ultimo_acceso)
  return [
    {
      label: accesoProbado ? 'Acceso probado' : 'Cliente sin acceso',
      detail: accesoProbado ? `${resumenUso.sesiones || 0} sesiones` : 'Reenviar enlace o acompanar bienvenida',
      done: accesoProbado,
    },
    {
      label: publicacion.done ? 'Carta publicada' : publicacion.label,
      detail: publicacion.done ? 'Lista para QR' : publicacion.detail,
      done: publicacion.done,
    },
    {
      label: suscripcion.done ? suscripcion.label : 'Resolver estado',
      detail: suscripcion.detail,
      done: suscripcion.done,
    },
  ]
}

function normalizarUsoAdmin(usoData = {}) {
  return {
    resumen: usoData.resumen || {},
    recientes: usoData.recientes || [],
    ia: {
      resumen: usoData.ia?.resumen || {},
      preparacion: {
        resumen: usoData.ia?.preparacion?.resumen || {},
        total: usoData.ia?.preparacion?.total || {},
      },
      total: usoData.ia?.total || {},
      disponible: Boolean(usoData.ia?.disponible),
    },
  }
}

function resumenContenidoPublicacionAdmin(resumen = {}) {
  return [
    `${resumen.vinosActivos || 0} vinos`,
    `${resumen.vinosConPrecio || 0} con precio`,
    `${resumen.platosActivos || 0} platos`,
  ].join(' · ')
}

function esRestauracionPublicacionAdmin(evento = {}) {
  return evento?.contenido_resumen?.restauracion?.tipo === 'snapshot'
}

function textoEventoPublicacionAdmin(evento) {
  if (!evento) return null
  if (esRestauracionPublicacionAdmin(evento)) {
    const version = evento.contenido_resumen?.restauracion?.version_number
    return {
      titulo: version ? `Version v${version} restaurada` : 'Version restaurada',
      detalle: `${formatoFecha(evento.created_at)} · ${evento.actor_email || 'responsable'} · ${resumenContenidoPublicacionAdmin(evento.contenido_resumen)}`,
    }
  }
  return {
    titulo: evento.accion === 'publicar' ? 'Ultima publicacion' : 'Ultima pausa',
    detalle: `${formatoFecha(evento.created_at)} · ${evento.actor_email || 'responsable'} · ${resumenContenidoPublicacionAdmin(evento.contenido_resumen)}`,
  }
}

function textoSnapshotPublicacionAdmin(snapshot) {
  if (!snapshot) return null
  return {
    titulo: `Version publicada v${snapshot.version_number}`,
    detalle: `${formatoFecha(snapshot.created_at)} · ${snapshot.actor_email || 'responsable'} · ${resumenContenidoPublicacionAdmin(snapshot.contenido_resumen)}`,
  }
}

function generarPassword() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
  return Array.from({ length: 10 }, () => chars[Math.floor(Math.random() * chars.length)]).join('')
}

// Modo reset: 'email' = enviar enlace | 'manual' = generar contraseña
// Se usa en el botón de "reset password" de cada tarjeta de restaurante

function AdminPageContent() {
  const router = useRouter()
  const [user, setUser] = useState(null)
  const [restaurantes, setRestaurantes] = useState([])
  const [loading, setLoading] = useState(true)
  const [creando, setCreando] = useState(false)
  const [guardandoEdicion, setGuardandoEdicion] = useState(false)
  const [errorAlta, setErrorAlta] = useState('')
  const [errorEdicion, setErrorEdicion] = useState('')
  const [altaCreada, setAltaCreada] = useState(null)
  const [copiado, setCopiado] = useState(false)
  const [editandoId, setEditandoId] = useState(null)
  const [edicion, setEdicion] = useState(null)
  const [resetandoId, setResetandoId] = useState(null)
  const [nuevaPass, setNuevaPass] = useState('')
  const [resetResult, setResetResult] = useState(null)
  const [copiadoReset, setCopiadoReset] = useState(false)
  const [stripeandoId, setStripeandoId] = useState(null)
  const [stripeResult, setStripeResult] = useState(null)
  const [copiadoStripe, setCopiadoStripe] = useState(false)
  const [confirmActivacionRest, setConfirmActivacionRest] = useState(null)
  const [previewRest, setPreviewRest] = useState(null)
  const [previewing, setPreviewing] = useState(false)
  const [mostrarAlta, setMostrarAlta] = useState(false)
  // G: borrador detectado en localStorage. Si existe, mostramos un
  // botón "Continuar borrador" dentro del modal de alta. Nunca se
  // auto-recupera para evitar contaminar con datos de otro
  // restaurante.
  const [borradorDisponible, setBorradorDisponible] = useState(null)
  // G2: ¿el usuario ha editado el campo slug a mano? Si no, el slug
  // sigue al nombre caracter a caracter. En cuanto toca el input de
  // slug (onChange directo), se bloquea y deja de auto-generarse.
  // El bug preexistente usaba `!prev.slug` como condición: una vez
  // el slug tiene algún carácter (la "p" tras teclear "P" en el
  // nombre), `!prev.slug` es false y el auto-genera se detiene.
  const [slugEditadoManualmente, setSlugEditadoManualmente] = useState(false)
  const [bajaId, setBajaId] = useState(null) // id del restaurante pendiente de confirmar baja
  const [dandoDeBaja, setDandoDeBaja] = useState(false)
  const [bajaError, setBajaError] = useState('')
  const [hubLinks, setHubLinks] = useState([])
  const [uso, setUso] = useState({ resumen: {}, recientes: [], ia: { resumen: {}, preparacion: { resumen: {}, total: {} }, total: {}, disponible: false } })
  const [usoError, setUsoError] = useState('')
  const [nuevoLink, setNuevoLink] = useState({ titulo: '', url: '', tipo: 'link' })
  const [pageSize, setPageSize] = useState(10)
  const [pagina, setPagina] = useState(1)
  const [orden, setOrden] = useState('nombre')
  const [filtroTabla, setFiltroTabla] = useState('')
  const [menuAccionesId, setMenuAccionesId] = useState(null)
  const [accionAcceso, setAccionAcceso] = useState(null)
  const [acordeonAlta, setAcordeonAlta] = useState('datos')
  // G: fecha de caducidad por defecto = hoy + 30 días. Como función
  // para re-calcular cada vez que se "resetea" el formulario (no
  // queda congelada al montar el componente, que podría llevar
  // horas abierta en pestañas).
  const trialPorDefectoAt = () =>
    new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)

  const [nuevoRestaurante, setNuevoRestaurante] = useState({
    nombre: '',
    email: '',
    ciudad: '',
    slug: '',
    plan: 'pro',
    subscription_status: 'trialing',
    trial_hours_limit: '5',
    trial_expires_at: trialPorDefectoAt(),
  })

  const camposAlta = ['nombre', 'email', 'slug']
  const camposAltaCompletos = camposAlta.filter(campo => String(nuevoRestaurante[campo] || '').trim()).length
  const progresoAlta = Math.round((camposAltaCompletos / camposAlta.length) * 100)
  const emailValido = !nuevoRestaurante.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nuevoRestaurante.email)
  const slugValido = !nuevoRestaurante.slug || /^[a-z0-9-]+$/.test(nuevoRestaurante.slug)

  function estadoCampo(campo) {
    const valor = String(nuevoRestaurante[campo] || '').trim()
    if (!valor) return ''
    if (campo === 'email') return emailValido ? 'ok' : 'error'
    if (campo === 'slug') return slugValido ? 'ok' : 'error'
    return 'ok'
  }

  function guardarBorradorAlta() {
    window.localStorage.setItem('admin_alta_restaurante_draft', JSON.stringify(nuevoRestaurante))
    setCopiado(true)
    setTimeout(() => setCopiado(false), 1800)
  }

  // G: recupera el borrador bajo demanda y SIEMPRE re-calcula
  // `trial_expires_at` a hoy+30 días (no congela la fecha que venía
  // del borrador antiguo).
  function continuarBorrador() {
    if (!borradorDisponible) return
    setNuevoRestaurante({
      nombre: borradorDisponible.nombre || '',
      email: borradorDisponible.email || '',
      ciudad: borradorDisponible.ciudad || '',
      slug: borradorDisponible.slug || '',
      plan: borradorDisponible.plan || 'pro',
      subscription_status: borradorDisponible.subscription_status || 'trialing',
      trial_hours_limit: borradorDisponible.trial_hours_limit || '5',
      trial_expires_at: trialPorDefectoAt(),   // SIEMPRE hoy+30
    })
    setBorradorDisponible(null)
    // G2: si el borrador trae un slug explícito, lo tratamos como
    // "editado manualmente" para no sobreescribirlo al cambiar el
    // nombre. Si no trae slug, el slug seguirá al nombre.
    setSlugEditadoManualmente(Boolean(borradorDisponible.slug))
  }

  function descartarBorrador() {
    try { window.localStorage.removeItem('admin_alta_restaurante_draft') } catch {}
    setBorradorDisponible(null)
  }

  function copiarRestaurante(restaurante) {
    const publicacion = estadoPublicacionAdmin(restaurante)
    const texto = [
      restaurante.nombre,
      restaurante.email,
      [restaurante.ciudad, restaurante.provincia].filter(Boolean).join(' · '),
      `/${restaurante.slug}`,
      restaurante.subscription_status || '',
      `Carta: ${publicacion.label}`
    ].filter(Boolean).join('\n')
    navigator.clipboard.writeText(texto)
    setMenuAccionesId(null)
  }

  const restaurantesOrdenados = [...restaurantes]
    .filter(restaurante => `${restaurante.nombre || ''} ${restaurante.email || ''} ${restaurante.ciudad || ''} ${restaurante.slug || ''}`.toLowerCase().includes(filtroTabla.toLowerCase()))
    .sort((a, b) => String(a[orden] || '').localeCompare(String(b[orden] || '')))
  const totalPaginas = Math.max(1, Math.ceil(restaurantesOrdenados.length / pageSize))
  const restaurantesPagina = restaurantesOrdenados.slice((pagina - 1) * pageSize, pagina * pageSize)

  useEffect(() => {
    async function cargar() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user || !isAdminEmail(user.email)) {
        window.location.href = '/login'
        return
      }

      setUser(user)
      // G: NO cargar el borrador automáticamente. En el ensayo se
      // observó que al abrir "Nuevo restaurante" aparecían datos de
      // "Araboka" (un borrador antiguo) y, además, la fecha "Caduca
      // el" venía del pasado porque se recuperaba del borrador.
      // En su lugar: detectar que hay borrador y mostrar el botón
      // "Continuar borrador"; el usuario DECIDE si lo recupera. Al
      // recuperarlo, `trial_expires_at` SIEMPRE se re-calcula a
      // hoy + 30 días (ignorando el que venía del borrador).
      try {
        const raw = window.localStorage.getItem('admin_alta_restaurante_draft')
        const draft = raw ? JSON.parse(raw) : null
        if (draft?.nombre || draft?.email || draft?.slug) {
          setBorradorDisponible(draft)
        }
      } catch {}
      const token = await tokenAdmin()
      const restaurantesRes = await fetch('/api/admin/restaurantes', {
        headers: { Authorization: `Bearer ${token}` }
      })
      const restaurantesData = await restaurantesRes.json().catch(() => ({}))
      if (restaurantesRes.ok) {
        setRestaurantes(restaurantesData.restaurantes || [])
      } else {
        const { data } = await supabase.from('restaurantes').select(SELECT_CLIENT_RESTAURANTE_ADMIN).order('nombre')
        setRestaurantes(data || [])
      }
      const usoRes = await fetch('/api/uso', {
        headers: { Authorization: `Bearer ${token}` }
      })
      const usoData = await usoRes.json()
      if (usoRes.ok) {
        setUso(normalizarUsoAdmin(usoData))
      } else {
        setUsoError(usoData.error || 'No se pudo cargar el uso.')
      }
      setLoading(false)
    }
    cargar()
  }, [])

  function gestionar(restaurante) {
    openRestaurantDashboard(restaurante.id, restaurante.email, router.push)
  }

  function abrirPublicacion(restaurante) {
    setAdminRestaurantEmail(restaurante.email)
    setAdminRestaurantId(restaurante.id)
    router.push('/dashboard/qr')
  }

  function empezarEdicion(restaurante) {
    setErrorEdicion('')
    setEditandoId(restaurante.id)
    setEdicion({
      id: restaurante.id,
      nombre: restaurante.nombre || '',
      email: restaurante.email || '',
      ciudad: restaurante.ciudad || '',
      slug: restaurante.slug || '',
      color_primario: restaurante.color_primario || '#74223d',
      color_fondo: restaurante.color_fondo || '#fffaf3',
      color_acento: restaurante.color_acento || '#bfa984',
      tipografia: restaurante.tipografia || 'serif',
      hub_activo: Boolean(restaurante.hub_activo),
      hub_titulo: restaurante.hub_titulo || '',
      hub_subtitulo: restaurante.hub_subtitulo || '',
      instagram_url: restaurante.instagram_url || '',
      facebook_url: restaurante.facebook_url || '',
      plan: restaurante.plan || 'basic',
      subscription_status: restaurante.subscription_status || 'trialing',
      trial_hours_limit: restaurante.trial_active_seconds_limit ? String(Math.round((Number(restaurante.trial_active_seconds_limit) / 3600) * 10) / 10) : '',
      trial_expires_at: restaurante.trial_expires_at ? new Date(restaurante.trial_expires_at).toISOString().slice(0, 10) : '',
      trial_started_at: restaurante.trial_started_at || null,
    })
    cargarHubLinks(restaurante.id)
  }

  // G: normalizaci\u00f3n de slug mientras el usuario ESCRIBE: min\u00fasculas,
  // sin acentos, no-alfanum\u00e9ricos \u2192 "-", colapsa dobles "--" pero
  // NO quita guiones al final (eso har\u00eda que al teclear "ensayo-"
  // el guion desaparezca y el siguiente car\u00e1cter se pegue, perdiendo
  // el separador \u2014 bug observado en el ensayo: "ensayo-onboarding"
  // se guardaba "ensayoonboarding").
  function slugDesdeNombre(nombre) {
    return nombre
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9-]+/g, '-')   // preserva guiones ya presentes
      .replace(/-{2,}/g, '-')          // colapsa dobles
      .replace(/^-+/, '')              // SOLO quita guiones iniciales
      .slice(0, 48)
  }

  // Normalizaci\u00f3n FINAL (al blur o al enviar): la de arriba + strip
  // de guiones al final. Se aplica una vez el usuario termina de
  // escribir para dejar el slug en forma can\u00f3nica.
  function slugFinal(slug) {
    return String(slug || '').replace(/-+$/, '')
  }

  function actualizarCampo(campo, valor) {
    setAltaCreada(null)
    setErrorAlta('')
    setNuevoRestaurante(prev => ({
      ...prev,
      [campo]: valor,
      // G2: el slug sigue al nombre MIENTRAS el usuario no haya
      // editado el campo slug manualmente. Antes la condición era
      // `!prev.slug`, que solo autogeneraba si el slug estaba
      // totalmente vacío — la "p" generada tras la primera letra
      // del nombre ya bloqueaba el seguimiento.
      ...(campo === 'nombre' && !slugEditadoManualmente ? { slug: slugDesdeNombre(valor) } : {})
    }))
  }

  // G2: al cambiar el slug, marcamos que el usuario lo tocó. A
  // partir de ese momento el slug ya no sigue al nombre.
  function actualizarSlugManual(valor) {
    setSlugEditadoManualmente(true)
    actualizarCampo('slug', slugDesdeNombre(valor))
  }

  function actualizarEdicion(campo, valor) {
    setErrorEdicion('')
    setEdicion(prev => ({
      ...prev,
      [campo]: campo === 'slug' ? slugDesdeNombre(valor) : valor,
      ...(campo === 'nombre' && !prev.slug ? { slug: slugDesdeNombre(valor) } : {})
    }))
  }

  async function tokenAdmin() {
    const { data: sessionData } = await supabase.auth.getSession()
    return sessionData?.session?.access_token
  }

  async function cargarHubLinks(restauranteId) {
    const token = await tokenAdmin()
    const res = await fetch(`/api/admin/hub-links?restaurante_id=${restauranteId}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    const data = await res.json()
    setHubLinks(res.ok ? data.links || [] : [])
  }

  async function crearHubLink() {
    if (!edicion?.id || !nuevoLink.titulo.trim() || !nuevoLink.url.trim()) return
    const token = await tokenAdmin()
    const res = await fetch('/api/admin/hub-links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...nuevoLink, restaurante_id: edicion.id, orden: hubLinks.length })
    })
    const data = await res.json()
    if (res.ok) {
      setHubLinks([...hubLinks, data.link])
      setNuevoLink({ titulo: '', url: '', tipo: 'link' })
    } else {
      setErrorEdicion(data.error || 'No se pudo crear el enlace.')
    }
  }

  async function guardarHubLink(link) {
    const token = await tokenAdmin()
    const res = await fetch('/api/admin/hub-links', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(link)
    })
    const data = await res.json()
    if (res.ok) {
      setHubLinks(hubLinks.map(item => item.id === data.link.id ? data.link : item))
    } else {
      setErrorEdicion(data.error || 'No se pudo editar el enlace.')
    }
  }

  async function borrarHubLink(id) {
    const token = await tokenAdmin()
    const res = await fetch('/api/admin/hub-links', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ id })
    })
    if (res.ok) setHubLinks(hubLinks.filter(link => link.id !== id))
  }

  async function guardarEdicion(e) {
    e.preventDefault()
    if (!edicion) return
    setGuardandoEdicion(true)
    setErrorEdicion('')

    const token = await tokenAdmin()

    try {
      const res = await fetch('/api/admin/restaurantes', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(edicion)
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'No se pudo guardar la edición.')

      setRestaurantes(prev => prev.map(r => r.id === data.restaurante.id ? data.restaurante : r).sort((a, b) => a.nombre.localeCompare(b.nombre)))
      setEditandoId(null)
      setEdicion(null)
    } catch (error) {
      setErrorEdicion(error.message)
    }

    setGuardandoEdicion(false)
  }

  async function crearRestaurante(e) {
    e.preventDefault()
    setCreando(true)
    setErrorAlta('')
    setAltaCreada(null)

    const { data: sessionData } = await supabase.auth.getSession()
    const token = sessionData?.session?.access_token

    try {
      const res = await fetch('/api/admin/restaurantes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(nuevoRestaurante)
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'No se pudo crear el restaurante.')

      setRestaurantes(prev => [...prev, data.restaurante].sort((a, b) => a.nombre.localeCompare(b.nombre)))
      setAltaCreada(data)
      setTimeout(() => { setMostrarAlta(false); setAltaCreada(null) }, 4000)
      setNuevoRestaurante({
        nombre: '',
        email: '',
        ciudad: '',
        slug: '',
        plan: 'pro',
        subscription_status: 'trialing',
        trial_hours_limit: '5',
        trial_expires_at: trialPorDefectoAt(),
      })
      // G: tras crear, el borrador queda obsoleto → limpiamos.
      try { window.localStorage.removeItem('admin_alta_restaurante_draft') } catch {}
      setBorradorDisponible(null)
      // G2: el nuevo alta empieza con slug siguiendo al nombre.
      setSlugEditadoManualmente(false)
    } catch (error) {
      setErrorAlta(error.message)
    }

    setCreando(false)
  }

  function copiarAcceso() {
    if (!altaCreada) return
    const texto = `Bienvenido a Carta Viva 🍷\n\nHola, te hemos dado de alta en Carta Viva.\n\nRevisa tu email (${altaCreada.invitacion.email}) — recibirás un enlace para activar tu cuenta y elegir tu contraseña.\n\nUna vez activo, accede a tu panel desde:\nhttps://cataconjuanjo.com/login\n\nTu carta queda en borrador hasta revisarla desde QR y accesos.\nModo sala (camareros): https://cataconjuanjo.com${altaCreada.urls.camarero}`
    navigator.clipboard.writeText(texto)
    setCopiado(true)
    setTimeout(() => setCopiado(false), 2500)
  }

  async function enviarEnlaceAcceso(restaurante) {
    setResetandoId(restaurante.id)
    setResetResult(null)
    const token = await tokenAdmin()
    const res = await fetch('/api/admin/restaurantes', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ email: restaurante.email, modo: 'email' })
    })
    const data = await res.json()
    if (res.ok) {
      setResetResult({ ok: true, modo: 'email', email: restaurante.email, link: data.link })
    } else {
      setResetResult({ ok: false, error: data.error })
    }
  }

  async function resetPasswordManual(restaurante) {
    const pass = generarPassword()
    setResetandoId(restaurante.id)
    setNuevaPass(pass)
    setResetResult(null)
    const token = await tokenAdmin()
    const res = await fetch('/api/admin/restaurantes', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ email: restaurante.email, modo: 'manual', password: pass })
    })
    const data = await res.json()
    if (res.ok) {
      setResetResult({ ok: true, modo: 'manual', email: restaurante.email, password: pass })
    } else {
      setResetResult({ ok: false, error: data.error })
    }
  }

  async function previsualizarActivacionRest(restaurante) {
    setPreviewing(true)
    setPreviewRest(null)
    const token = await tokenAdmin()
    try {
      const res = await fetch('/api/admin/activacion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ restaurante_id: restaurante.id, plan: restaurante.plan || 'premium', trial_end: '2026-09-01T00:00:00+02:00', preview: true }),
      })
      const data = await res.json()
      if (res.ok) setPreviewRest({ ...data, restaurante })
      else setPreviewRest({ error: data.error || 'Error al generar preview', restaurante })
    } catch (err) {
      setPreviewRest({ error: err.message, restaurante })
    } finally {
      setPreviewing(false)
    }
  }

  async function enviarActivacion(restaurante) {
    setStripeandoId(restaurante.id)
    setStripeResult(null)
    setCopiadoStripe(false)
    const token = await tokenAdmin()
    const res = await fetch('/api/admin/activacion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ restaurante_id: restaurante.id, plan: restaurante.plan || 'premium', trial_end: '2026-09-01T00:00:00+02:00' }),
    })
    const data = await res.json()
    if (res.ok) {
      setStripeResult({ ok: true, restaurante_id: restaurante.id, nombre: restaurante.nombre, url: data.checkout_url, email: data.email })
    } else {
      setStripeResult({ ok: false, restaurante_id: restaurante.id, error: data.error || 'No se pudo enviar la activacion.' })
    }
    setStripeandoId(null)
  }

  function copiarStripe() {
    if (!stripeResult?.ok) return
    navigator.clipboard.writeText(stripeResult.url)
    setCopiadoStripe(true)
    setTimeout(() => setCopiadoStripe(false), 2500)
  }

  async function darDeBaja(restaurante) {
    setDandoDeBaja(true)
    setBajaError('')
    try {
      const token = await tokenAdmin()
      const res = await fetch('/api/admin/restaurantes', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ id: restaurante.id, email: restaurante.email })
      })
      const data = await res.json()
      if (!res.ok) {
        // Fase H: el backend ahora devuelve `detalle` con code+message
        // de Postgres para el admin. El mensaje corto se preserva.
        if (data?.detalle) {
          console.error('[darDeBaja] detalle del error:', data.detalle)
        }
        throw new Error(data.error || 'No se pudo dar de baja el restaurante.')
      }
      setRestaurantes(prev => prev.filter(r => r.id !== restaurante.id))
      setBajaId(null)
      // Fase H: si el backend avisa de que el restaurante se borró pero
      // el usuario de auth quedó pendiente, lo mostramos.
      if (data?.advertencia) {
        setBajaError(data.advertencia)
      }
    } catch (error) {
      setBajaError(error.message || 'No se pudo dar de baja el restaurante.')
    } finally {
      setDandoDeBaja(false)
    }
  }

  function copiarReset() {
    if (!resetResult?.ok) return
    let texto = ''
    if (resetResult.modo === 'email') {
      texto = `Enlace de acceso a Carta Viva\n\nHola, usa este enlace para entrar en tu panel y elegir tu contraseña:\n${resetResult.link}\n\nSi el enlace no funciona, entra en: https://cataconjuanjo.com/login`
    } else {
      texto = `Nuevas credenciales de acceso\n\nEmail: ${resetResult.email}\nContraseña: ${resetResult.password}\n\nPanel: https://cataconjuanjo.com/login`
    }
    navigator.clipboard.writeText(texto)
    setCopiadoReset(true)
    setTimeout(() => setCopiadoReset(false), 2500)
  }

  async function salir() {
    clearAdminRestaurantEmail()
    await supabase.auth.signOut({ scope: 'local' })
    window.location.href = '/login'
  }

  const restauranteBaja = restaurantes.find(restaurante => restaurante.id === bajaId)

  if (loading) {
    return <p className="admin-loading">Cargando</p>
  }

  return (
    <div className={rs.page}>
      <div className={rs.header}>
        <div>
          <h1 className={rs.title}>Restaurantes</h1>
          <p className={rs.sub}>{restaurantes.length} registrados</p>
        </div>
        <button type="button" className={rs.btnNuevo} onClick={() => { setMostrarAlta(true); setAltaCreada(null); setErrorAlta('') }}>
          + Nuevo restaurante
        </button>
      </div>

        <AdminOverlay
          open={mostrarAlta}
          onClose={() => { setMostrarAlta(false); setAltaCreada(null); setErrorAlta('') }}
          size="panel"
          eyebrow="Alta nueva"
          title="Crear restaurante y acceso privado"
          description="Genera la ficha, el usuario de login, la carta en borrador y el acceso de sala."
        >
        <section className="alta-wizard">
          <header className="alta-wizard-head">
            <div className="alta-wizard-intro">
              <p className="admin-kicker">Alta nueva</p>
              <h2>Crear restaurante y acceso privado</h2>
              <p>Genera la ficha, el usuario de login, la carta en borrador y el acceso de sala.</p>
            </div>
            <div className="alta-wizard-progress" aria-label={`Progreso: ${progresoAlta}%`}>
              <div className="alta-wizard-bar"><span style={{ transform: `scaleX(${progresoAlta / 100})` }} /></div>
              <p>{camposAltaCompletos} de {camposAlta.length} campos · {progresoAlta}% completado</p>
            </div>
          </header>

          {/* G: banner de borrador disponible (solo si existe y el
              formulario arranca en blanco) */}
          {borradorDisponible && (
            <div style={{ margin: '12px 0', padding: '10px 14px', background: '#fff8e8', border: '1px solid #e8d495', borderRadius: 6, fontSize: 13, color: '#6b5620', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span>
                Hay un borrador guardado de otro intento
                {borradorDisponible.nombre ? ` (${borradorDisponible.nombre})` : ''}.
              </span>
              <button type="button" onClick={continuarBorrador} style={{ padding: '4px 10px', fontSize: 12, fontWeight: 600, color: '#fff', background: '#7B1E3B', border: 'none', borderRadius: 4, cursor: 'pointer' }}>
                Continuar borrador
              </button>
              <button type="button" onClick={descartarBorrador} style={{ padding: '4px 10px', fontSize: 12, color: '#6b5620', background: 'transparent', border: '1px solid #e8d495', borderRadius: 4, cursor: 'pointer' }}>
                Descartar
              </button>
            </div>
          )}

          <form onSubmit={crearRestaurante}>
            <div className="alta-accordion">

              <div className="alta-step">
                <button
                  type="button"
                  className={`alta-step-header${acordeonAlta === 'datos' ? ' is-open' : ''}`}
                  onClick={() => setAcordeonAlta(s => s === 'datos' ? null : 'datos')}
                  aria-expanded={acordeonAlta === 'datos'}
                >
                  <span className={`alta-step-num${estadoCampo('nombre') === 'ok' && estadoCampo('email') === 'ok' ? ' is-done' : ''}`}>
                    {estadoCampo('nombre') === 'ok' && estadoCampo('email') === 'ok' ? '✓' : '1'}
                  </span>
                  <span className="alta-step-info">
                    <strong>Identificación</strong>
                    <small>Nombre comercial y email de acceso</small>
                  </span>
                  <span className="alta-step-icon">{acordeonAlta === 'datos' ? '▲' : '▼'}</span>
                </button>
                {acordeonAlta === 'datos' && (
                  <div className="alta-step-body">
                    <label className="alta-field">
                      <span>Nombre comercial <b>*</b>
                        {estadoCampo('nombre') === 'ok' && <i className="alta-check">✓</i>}
                        {estadoCampo('nombre') === 'error' && <i className="alta-error">×</i>}
                      </span>
                      <input value={nuevoRestaurante.nombre} onChange={e => actualizarCampo('nombre', e.target.value)} placeholder="Ej. Casa Pepe" required />
                      <small>Visible en panel, borrador de carta e informes</small>
                    </label>
                    <label className="alta-field">
                      <span>Email de acceso <b>*</b>
                        {estadoCampo('email') === 'ok' && <i className="alta-check">✓</i>}
                        {estadoCampo('email') === 'error' && <i className="alta-error">×</i>}
                      </span>
                      <input type="email" value={nuevoRestaurante.email} onChange={e => actualizarCampo('email', e.target.value)} placeholder="restaurante@email.com" required />
                      <small>Recibirá la invitación y usará este email para entrar</small>
                    </label>
                  </div>
                )}
              </div>

              <div className="alta-step">
                <button
                  type="button"
                  className={`alta-step-header${acordeonAlta === 'ubicacion' ? ' is-open' : ''}`}
                  onClick={() => setAcordeonAlta(s => s === 'ubicacion' ? null : 'ubicacion')}
                  aria-expanded={acordeonAlta === 'ubicacion'}
                >
                  <span className={`alta-step-num${estadoCampo('slug') === 'ok' ? ' is-done' : ''}`}>
                    {estadoCampo('slug') === 'ok' ? '✓' : '2'}
                  </span>
                  <span className="alta-step-info">
                    <strong>Ubicación y URL</strong>
                    <small>Ciudad y slug reservado para la carta</small>
                  </span>
                  <span className="alta-step-icon">{acordeonAlta === 'ubicacion' ? '▲' : '▼'}</span>
                </button>
                {acordeonAlta === 'ubicacion' && (
                  <div className="alta-step-body">
                    <label className="alta-field">
                      <span>Ciudad</span>
                      <input value={nuevoRestaurante.ciudad} onChange={e => actualizarCampo('ciudad', e.target.value)} placeholder="Ej. Jerez" />
                    </label>
                    <label className="alta-field">
                      <span>Slug URL <b>*</b>
                        {estadoCampo('slug') === 'ok' && <i className="alta-check">✓</i>}
                        {estadoCampo('slug') === 'error' && <i className="alta-error">×</i>}
                      </span>
                      <input
                        value={nuevoRestaurante.slug}
                        onChange={e => actualizarSlugManual(e.target.value)}
                        onBlur={e => actualizarCampo('slug', slugFinal(e.target.value))}
                        placeholder="casa-pepe"
                        required
                      />
                      <small>URL pública corta. Permitido: minúsculas, números y guiones. Sin espacios, acentos ni símbolos. Sigue al nombre hasta que lo edites manualmente.</small>
                    </label>
                  </div>
                )}
              </div>

              <div className="alta-step">
                <button
                  type="button"
                  className={`alta-step-header${acordeonAlta === 'plan' ? ' is-open' : ''}`}
                  onClick={() => setAcordeonAlta(s => s === 'plan' ? null : 'plan')}
                  aria-expanded={acordeonAlta === 'plan'}
                >
                  <span className="alta-step-num">3</span>
                  <span className="alta-step-info">
                    <strong>Plan y estado</strong>
                    <small>Suscripción y estado de activación</small>
                  </span>
                  <span className="alta-step-icon">{acordeonAlta === 'plan' ? '▲' : '▼'}</span>
                </button>
                {acordeonAlta === 'plan' && (
                  <div className="alta-step-body">
                    <label className="alta-field">
                      <span>Plan</span>
                      <select value={nuevoRestaurante.plan} onChange={e => actualizarCampo('plan', e.target.value)}>
                        <option value="basic">Básico</option>
                        <option value="pro">Sala</option>
                        <option value="bodega">Bodega</option>
                        <option value="premium">Acompañado</option>
                        <option value="sumiller">Carta Viva Somm</option>
                      </select>
                    </label>
                    <label className="alta-field">
                      <span>Estado</span>
                      <select value={nuevoRestaurante.subscription_status} onChange={e => actualizarCampo('subscription_status', e.target.value)}>
                        <option value="trialing">En prueba</option>
                        <option value="active">Activo</option>
                        <option value="past_due">Pago pendiente</option>
                        <option value="cancelled">Cancelado</option>
                      </select>
                    </label>
                    <label className="alta-field">
                      <span>Horas reales de prueba</span>
                      <input type="number" min="0" step="0.5" value={nuevoRestaurante.trial_hours_limit} onChange={e => actualizarCampo('trial_hours_limit', e.target.value)} placeholder="5" />
                      <small>Solo cuenta el tiempo activo dentro del panel. Vacio = sin limite por horas.</small>
                    </label>
                    <label className="alta-field">
                      <span>Caduca el</span>
                      <input type="date" value={nuevoRestaurante.trial_expires_at} onChange={e => actualizarCampo('trial_expires_at', e.target.value)} />
                      <small>Ventana maxima de calendario para que la prueba no se eternice.</small>
                    </label>
                  </div>
                )}
              </div>

            </div>

            <div className="alta-actions">
              <button type="button" className="alta-btn-ghost" onClick={guardarBorradorAlta}>
                {copiado ? '✓ Guardado' : 'Guardar borrador'}
              </button>
              <button type="submit" className="alta-btn-primary" disabled={creando || !emailValido || !slugValido}>
                {creando ? 'Creando…' : 'Crear restaurante →'}
              </button>
            </div>
          </form>

          {errorAlta && <p className="admin-alert admin-alert-error">{errorAlta}</p>}
          {altaCreada && (
            <div className="alta-success">
              <div className="alta-success-icon">✓</div>
              <div className="alta-success-body">
                <strong>{altaCreada.restaurante.nombre} creado</strong>
                <span>Invitación enviada a <b>{altaCreada.invitacion.email}</b></span>
                <small>El restaurante recibirá un enlace para activar su cuenta. Caduca en 24 h.</small>
                {altaCreada.publication_migration_pending && (
                  <small className="alta-success-warning">Aplica supabase/add_publication_status.sql: este alta se ha creado sin control de borrador/publicado porque falta la columna.</small>
                )}
                <div className="alta-success-urls">
                  <code>Borrador carta: {altaCreada.urls.carta}</code>
                  <code>Sala: {altaCreada.urls.camarero}</code>
                </div>
                <div className="alta-success-next">
                  <span>1. Cliente activa cuenta</span>
                  <span>2. Dashboard carga vinos y platos</span>
                  <span>3. QR prueba la carta sin publicar</span>
                  <span>4. Publicar carta cuando este revisada</span>
                </div>
                <button type="button" onClick={copiarAcceso}>
                  {copiado ? '✓ Copiado' : 'Copiar mensaje de bienvenida'}
                </button>
              </div>
            </div>
          )}
        </section>
        </AdminOverlay>

        <div className={rs.usageBlock}>
          <div className={rs.usageBlockHead}>
            <strong>Actividad reciente</strong>
            {uso.ia?.disponible && (
              <span>
                IA: {uso.ia.total?.consultas || 0} consultas · {formatoCosteIa(uso.ia.total?.coste_estimado_usd)}
                {(uso.ia.preparacion?.total?.consultas || 0) > 0 && ` · Preparación: ${uso.ia.preparacion.total.consultas} consultas`}
              </span>
            )}
          </div>
          {usoError ? (
            <p className="admin-inline-error">{usoError}</p>
          ) : uso.recientes.length === 0 ? (
            <p className={rs.usageEmpty}>Sin sesiones registradas todavía.</p>
          ) : (
            <div className={rs.usageRecent}>
              {uso.recientes.slice(0, 6).map(sesion => {
                const restaurante = restaurantes.find(item => item.id === sesion.restaurante_id)
                return (
                  <div key={sesion.id} className={rs.usageRow}>
                    <strong>{restaurante?.nombre || 'Restaurante'}</strong>
                    <span>{sesion.user_email}</span>
                    <span>{formatoFecha(sesion.started_at)}</span>
                    <span>{formatoDuracion(sesion.active_seconds)}</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className={rs.toolbar}>
          <input value={filtroTabla} onChange={e => { setFiltroTabla(e.target.value); setPagina(1) }} placeholder="Filtrar por nombre, email, ciudad..." aria-label="Filtrar restaurantes" />
          <select value={orden} onChange={e => setOrden(e.target.value)} aria-label="Ordenar restaurantes">
            <option value="nombre">Ordenar: nombre</option>
            <option value="ciudad">Ordenar: ciudad</option>
            <option value="email">Ordenar: email</option>
            <option value="subscription_status">Ordenar: estado</option>
          </select>
          <select value={pageSize} onChange={e => { setPageSize(Number(e.target.value)); setPagina(1) }} aria-label="Registros por página">
            <option value={10}>10 por página</option>
            <option value={25}>25 por página</option>
            <option value={50}>50 por página</option>
          </select>
          <button type="button" className={rs.toolbarBtn} onClick={() => navigator.clipboard.writeText(restaurantesOrdenados.map(r => [r.nombre, r.email, r.ciudad, r.slug, r.subscription_status, estadoPublicacionAdmin(r).label].join(',')).join('\n'))}>Copiar CSV</button>
          <button type="button" className={rs.toolbarBtn} onClick={() => window.print()}>Imprimir / PDF</button>
        </div>

        <div className={rs.tableWrap}>
          <table className={rs.table}>
            <thead>
              <tr>
                <th>Restaurante</th>
                <th>Email</th>
                <th>Ciudad</th>
                <th>Plan</th>
                <th>Estado</th>
                <th>Carta</th>
                <th>Etiquetas</th>
                <th>Último acceso</th>
                <th>Sesiones</th>
                <th>Uso activo</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {restaurantesPagina.length === 0 && (
                <tr><td colSpan={11} className={rs.empty}>Sin restaurantes todavía</td></tr>
              )}
              {restaurantesPagina.map(restaurante => {
                const resumenUso = uso.resumen?.[restaurante.id]
                const publicacion = estadoPublicacionAdmin(restaurante)
                const suscripcion = estadoSuscripcionAdmin(restaurante)
                const planClass = rs[`plan${restaurante.plan ? restaurante.plan.charAt(0).toUpperCase() + restaurante.plan.slice(1) : 'Basic'}`] || rs.planBasic
                const estadoClass = rs[`estado${suscripcion.tone ? suscripcion.tone.charAt(0).toUpperCase() + suscripcion.tone.slice(1) : 'Muted'}`] || rs.estadoMuted
                const cartaClass = rs[`estado${publicacion.tone ? publicacion.tone.charAt(0).toUpperCase() + publicacion.tone.slice(1) : 'Muted'}`] || rs.estadoMuted
                const etiquetas = estadoEtiquetasPublicasAdmin(restaurante)
                const etiquetasClass = rs[`estado${etiquetas.tone ? etiquetas.tone.charAt(0).toUpperCase() + etiquetas.tone.slice(1) : 'Muted'}`] || rs.estadoMuted
                return (
                  <tr key={restaurante.id}>
                    <td className={rs.tdNombre}>
                      {restaurante.nombre}
                    </td>
                    <td className={rs.tdEmail}>{restaurante.email}</td>
                    <td>{[restaurante.ciudad, restaurante.provincia].filter(Boolean).join(' · ') || '—'}</td>
                    <td><span className={`${rs.planBadge} ${planClass}`}>{PLAN_LABEL[restaurante.plan] || restaurante.plan || 'sin plan'}</span></td>
                    <td><span className={`${rs.estadoBadge} ${estadoClass}`}>{suscripcion.label}</span></td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span className={`${rs.estadoBadge} ${cartaClass}`}>{publicacion.label}</span>
                        {publicacion.done && restaurante.slug && <VerificarCarta slug={restaurante.slug} />}
                      </div>
                    </td>
                    <td><span className={`${rs.estadoBadge} ${etiquetasClass}`}>{etiquetas.label}</span></td>
                    <td className={rs.tdFecha}>
                      {resumenUso?.activo_ahora
                        ? <span className={rs.activeNow}>● Activo ahora</span>
                        : formatoFecha(resumenUso?.ultimo_acceso)}
                    </td>
                    <td className={rs.tdNum}>{resumenUso?.sesiones || 0}</td>
                    <td className={rs.tdFecha}>{formatoDuracion(resumenUso?.active_seconds)}</td>
                    <td className={rs.tdAcciones}>
                      <div className={rs.accionesWrap}>
                        <button className={rs.btnEditar} onClick={() => empezarEdicion(restaurante)}>Editar</button>
                        <button className={rs.btnDash} onClick={() => gestionar(restaurante)}>Dashboard →</button>
                        <div className={rs.menuWrap}>
                          <button
                            className={rs.btnMenu}
                            onClick={() => setMenuAccionesId(menuAccionesId === restaurante.id ? null : restaurante.id)}
                          >⋮</button>
                          {menuAccionesId === restaurante.id && (
                            <div className={rs.dropdown}>
                              <button onClick={() => { abrirPublicacion(restaurante); setMenuAccionesId(null) }}>QR / publicar</button>
                              <button onClick={() => { setResetResult(null); setAccionAcceso({ tipo: 'email', restaurante }); setMenuAccionesId(null) }}>Enviar enlace de acceso</button>
                              <button onClick={() => { setResetResult(null); setAccionAcceso({ tipo: 'manual', restaurante }); setMenuAccionesId(null) }}>Pass manual</button>
                              <button onClick={() => { setConfirmActivacionRest(restaurante); setPreviewRest(null); setMenuAccionesId(null) }}>Enviar activación Stripe</button>
                              <button onClick={() => { copiarRestaurante(restaurante); setMenuAccionesId(null) }}>Copiar datos</button>
                              <Link href={`/admin/restaurante/${restaurante.id}`} onClick={() => setMenuAccionesId(null)}>Ver ficha consultor</Link>
                              <div className={rs.divider} />
                              <button className={rs.danger} onClick={() => { setBajaId(restaurante.id); setBajaError(''); setResetResult(null); setMenuAccionesId(null) }}>Dar de baja</button>
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <AdminOverlay
          open={Boolean(editandoId && edicion)}
          onClose={() => { setEditandoId(null); setEdicion(null); setErrorEdicion('') }}
          size="panel"
          eyebrow="Editar restaurante"
          title={edicion?.nombre || 'Editar'}
        >
          {edicion && (
            <form className="admin-edit-form" onSubmit={guardarEdicion}>
              <label>Nombre<input value={edicion.nombre} onChange={e => actualizarEdicion('nombre', e.target.value)} required /></label>
              <label>Email<input type="email" value={edicion.email} onChange={e => actualizarEdicion('email', e.target.value)} required /></label>
              <label>Ciudad<input value={edicion.ciudad} onChange={e => actualizarEdicion('ciudad', e.target.value)} /></label>
              <label>Slug<input value={edicion.slug} onChange={e => actualizarEdicion('slug', e.target.value)} required /></label>
              <div className="admin-color-row">
                <label>Principal<input type="color" value={edicion.color_primario} onChange={e => actualizarEdicion('color_primario', e.target.value)} /></label>
                <label>Fondo<input type="color" value={edicion.color_fondo} onChange={e => actualizarEdicion('color_fondo', e.target.value)} /></label>
                <label>Acento<input type="color" value={edicion.color_acento} onChange={e => actualizarEdicion('color_acento', e.target.value)} /></label>
              </div>
              <label>Tipografía<select value={edicion.tipografia} onChange={e => actualizarEdicion('tipografia', e.target.value)}><option value="serif">Serif</option><option value="sans">Sans</option></select></label>
              <label>Plan<select value={edicion.plan} onChange={e => actualizarEdicion('plan', e.target.value)}><option value="basic">Básico</option><option value="pro">Sala</option><option value="bodega">Bodega</option><option value="premium">Acompañado</option><option value="sumiller">Carta Viva Somm</option></select></label>
              <label>Estado<select value={edicion.subscription_status} onChange={e => actualizarEdicion('subscription_status', e.target.value)}><option value="trialing">Prueba</option><option value="active">Activo</option><option value="past_due">Pago pendiente</option><option value="cancelled">Cancelado</option></select></label>
              <label>Horas prueba<input type="number" min="0" step="0.5" value={edicion.trial_hours_limit} onChange={e => actualizarEdicion('trial_hours_limit', e.target.value)} placeholder="5" /></label>
              <label>Caduca prueba<input type="date" value={edicion.trial_expires_at} onChange={e => actualizarEdicion('trial_expires_at', e.target.value)} /></label>
              <label className="admin-hub-switch">
                <input type="checkbox" checked={edicion.hub_activo} onChange={e => actualizarEdicion('hub_activo', e.target.checked)} />
                Activar hub tipo link en bio
              </label>
              {edicion.hub_activo && (
                <>
                  <label>Título hub<input value={edicion.hub_titulo} onChange={e => actualizarEdicion('hub_titulo', e.target.value)} placeholder={edicion.nombre} /></label>
                  <label>Subtítulo hub<input value={edicion.hub_subtitulo} onChange={e => actualizarEdicion('hub_subtitulo', e.target.value)} placeholder="Restaurante · ciudad" /></label>
                  <label>Instagram<input value={edicion.instagram_url} onChange={e => actualizarEdicion('instagram_url', e.target.value)} placeholder="https://instagram.com/..." /></label>
                  <label>Facebook<input value={edicion.facebook_url} onChange={e => actualizarEdicion('facebook_url', e.target.value)} placeholder="https://facebook.com/..." /></label>
                  <div className="admin-hub-links">
                    <strong>Botones del hub</strong>
                    {hubLinks.map(link => (
                      <div className="admin-hub-link-row" key={link.id}>
                        <input value={link.titulo} onChange={e => setHubLinks(hubLinks.map(item => item.id === link.id ? { ...item, titulo: e.target.value } : item))} onBlur={() => guardarHubLink(hubLinks.find(item => item.id === link.id) || link)} />
                        <input value={link.url} onChange={e => setHubLinks(hubLinks.map(item => item.id === link.id ? { ...item, url: e.target.value } : item))} onBlur={() => guardarHubLink(hubLinks.find(item => item.id === link.id) || link)} />
                        <select value={link.tipo || 'link'} onChange={e => guardarHubLink({ ...link, tipo: e.target.value })}>
                          <option value="link">Link</option><option value="tarta">Tarta</option><option value="carta">Carta</option><option value="carta_vinos">Carta vinos</option><option value="gintonics">Gintonics</option><option value="pdf">PDF</option><option value="reservas">Reservas</option><option value="grupos">Grupos</option><option value="alergenos">Alérgenos</option><option value="instagram">Instagram</option><option value="facebook">Facebook</option><option value="maps">Maps</option>
                        </select>
                        <button type="button" onClick={() => borrarHubLink(link.id)}>×</button>
                      </div>
                    ))}
                    <div className="admin-hub-link-row">
                      <input value={nuevoLink.titulo} onChange={e => setNuevoLink({ ...nuevoLink, titulo: e.target.value })} placeholder="Carta restaurante" />
                      <input value={nuevoLink.url} onChange={e => setNuevoLink({ ...nuevoLink, url: e.target.value })} placeholder="https://..." />
                      <select value={nuevoLink.tipo} onChange={e => setNuevoLink({ ...nuevoLink, tipo: e.target.value })}>
                        <option value="link">Link</option><option value="tarta">Tarta</option><option value="carta">Carta</option><option value="carta_vinos">Carta vinos</option><option value="gintonics">Gintonics</option><option value="pdf">PDF</option><option value="reservas">Reservas</option><option value="grupos">Grupos</option><option value="alergenos">Alérgenos</option><option value="instagram">Instagram</option><option value="facebook">Facebook</option><option value="maps">Maps</option>
                      </select>
                      <button type="button" onClick={crearHubLink}>+</button>
                    </div>
                  </div>
                </>
              )}
              {errorEdicion && <p className="admin-inline-error">{errorEdicion}</p>}
              <div className="admin-card-actions">
                <button type="submit" disabled={guardandoEdicion}>{guardandoEdicion ? 'Guardando...' : 'Guardar cambios'}</button>
                <button type="button" className="admin-plain-button" onClick={() => { setEditandoId(null); setEdicion(null); setErrorEdicion('') }}>Cancelar</button>
              </div>
            </form>
          )}
        </AdminOverlay>

        <AdminOverlay
          open={Boolean(confirmActivacionRest)}
          onClose={() => { setConfirmActivacionRest(null); setPreviewRest(null) }}
          size="modal"
          eyebrow="Activación"
          title={previewRest && !previewRest.error ? 'Revisar antes de enviar' : 'Activación Stripe'}
          description={confirmActivacionRest ? `${confirmActivacionRest.email} · Plan: ${confirmActivacionRest.plan || 'premium'}` : ''}
          footer={
            !previewRest ? (
              <>
                <button type="button" className="admin-plain-button" onClick={() => { setConfirmActivacionRest(null); setPreviewRest(null) }}>Cancelar</button>
                <button type="button" className="admin-plain-button" disabled={previewing} onClick={() => previsualizarActivacionRest(confirmActivacionRest)}>
                  {previewing ? 'Generando...' : 'Ver enlaces'}
                </button>
                <button type="button" className="is-primary" disabled={previewing} onClick={() => { const r = confirmActivacionRest; setConfirmActivacionRest(null); setPreviewRest(null); enviarActivacion(r) }}>
                  Enviar directamente
                </button>
              </>
            ) : previewRest.error ? (
              <button type="button" className="admin-plain-button" onClick={() => setPreviewRest(null)}>Volver</button>
            ) : (
              <>
                <button type="button" className="admin-plain-button" onClick={() => setPreviewRest(null)}>Volver</button>
                <button type="button" className="is-primary" onClick={() => { const r = confirmActivacionRest; setConfirmActivacionRest(null); setPreviewRest(null); enviarActivacion(r) }}>
                  Todo correcto — Enviar email
                </button>
              </>
            )
          }
        >
          {confirmActivacionRest && (
            <div className="admin-detail-stack">
              {!previewRest ? (
                <div className="admin-detail-box">
                  <h3>Confirmar envío</h3>
                  <p>El restaurante recibirá un email con el enlace de pago Stripe y el acceso a su panel.</p>
                </div>
              ) : previewRest.error ? (
                <p className="admin-alert admin-alert-error">Error al generar enlaces: {previewRest.error}</p>
              ) : (
                <>
                  <p>Prueba los enlaces antes de enviar el email al cliente.</p>
                  <div className="admin-detail-box">
                    <h3>1 · Enlace crear contraseña</h3>
                    <a href={previewRest.access_link} target="_blank" rel="noreferrer">Abrir enlace</a>
                  </div>
                  <div className="admin-detail-box">
                    <h3>2 · Enlace de pago Stripe</h3>
                    <a href={previewRest.checkout_url} target="_blank" rel="noreferrer">Abrir checkout</a>
                  </div>
                  <details className="admin-detail-box">
                    <summary>Ver email completo</summary>
                    <div dangerouslySetInnerHTML={{ __html: previewRest.email_html }} />
                  </details>
                </>
              )}
            </div>
          )}
        </AdminOverlay>

        <AdminOverlay
          open={Boolean(accionAcceso)}
          onClose={() => setAccionAcceso(null)}
          size="modal"
          eyebrow="Accesos"
          title={accionAcceso?.tipo === 'manual' ? 'Generar contraseña manual' : 'Enviar enlace de acceso'}
          description={accionAcceso ? `${accionAcceso.restaurante.nombre} · ${accionAcceso.restaurante.email}` : ''}
          footer={
            <>
              <button type="button" onClick={() => setAccionAcceso(null)}>Cancelar</button>
              <button
                type="button"
                className="is-primary"
                disabled={Boolean(resetandoId && !resetResult)}
                onClick={async () => {
                  const accion = accionAcceso
                  if (!accion) return
                  if (accion.tipo === 'manual') await resetPasswordManual(accion.restaurante)
                  else await enviarEnlaceAcceso(accion.restaurante)
                  setAccionAcceso(null)
                }}
              >
                Confirmar
              </button>
            </>
          }
        >
          <div className="admin-detail-box">
            <h3>{accionAcceso?.tipo === 'manual' ? 'Cambio inmediato de credenciales' : 'Enlace para elegir contraseña'}</h3>
            <p>{accionAcceso?.tipo === 'manual'
              ? 'Se generará una contraseña aleatoria nueva. La contraseña anterior dejará de funcionar.'
              : 'Se generará un enlace de activación que podrás copiar y enviar al restaurante.'}</p>
          </div>
        </AdminOverlay>
        <AdminOverlay
          open={Boolean(restauranteBaja)}
          onClose={() => !dandoDeBaja && setBajaId(null)}
          size="modal"
          eyebrow="Acción irreversible"
          title="Dar de baja al restaurante"
          description={restauranteBaja ? `${restauranteBaja.nombre} · ${restauranteBaja.email}` : ''}
          footer={
            <>
              <button type="button" onClick={() => setBajaId(null)} disabled={dandoDeBaja}>Cancelar</button>
              <button
                type="button"
                className="is-danger"
                disabled={dandoDeBaja}
                onClick={() => restauranteBaja && darDeBaja(restauranteBaja)}
              >
                {dandoDeBaja ? 'Dando de baja…' : 'Dar de baja definitivamente'}
              </button>
            </>
          }
        >
          <div className="admin-detail-box">
            <h3>Se eliminarán el restaurante y su acceso</h3>
            <p>Esta acción es permanente y no se puede deshacer.</p>
          </div>
          {bajaError && <p className="admin-alert admin-alert-error">{bajaError}</p>}
        </AdminOverlay>
        <div className={rs.pagination}>
          <span>Página {pagina} de {totalPaginas} · {restaurantesOrdenados.length} registros</span>
          <div>
            <button type="button" onClick={() => setPagina(p => Math.max(1, p - 1))} disabled={pagina === 1}>Anterior</button>
            <button type="button" onClick={() => setPagina(p => Math.min(totalPaginas, p + 1))} disabled={pagina === totalPaginas}>Siguiente</button>
          </div>
        </div>
    </div>
  )
}

export default function AdminPage() {
  return (
    <Suspense fallback={<p className="admin-loading">Cargando</p>}>
      <AdminPageContent />
    </Suspense>
  )
}
