'use client'

import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { supabase } from '../../supabase'
import { getEffectiveRestaurantEmail } from '../../demo'
import { SELECT_CLIENT_RESTAURANTE_DASHBOARD } from '../../lib/clientSupabaseSelects'
import { puedeUsar, puedeUsarEditorCarta } from '../../lib/plans'
import { avisosCalidadCarta } from '../../lib/publicationReadiness'
import { normWine } from '../../lib/textNormalize'
import { margenCopaPct } from '../../lib/pricingUtils'
import { margenBrutoPct } from '../../lib/wineEconomics'
import {
  agruparOfertasCatalogo,
  costePorBotella,
  ofertaGrupo,
  ofertaMasBarata,
} from '../../lib/catalogoGrouping.mjs'
import { useEconomicSettings } from '../../lib/economicSettings'
import { analizarMaridaje } from '../../lib/maridajeEngine'
import { FeatureGate, LoadingState, ModuleShell, StatCard } from '../moduleComponents'
import ConfirmationDialog from '../ConfirmationDialog'
import ResponsiveOverlay from '../ResponsiveOverlay'
import styles from '../module.module.css'
import simStyles from './simulador.module.css'
import ImpactoPlatosPanel from './ImpactoPlatosPanel'
import ProveedoresTab from './ProveedoresTab'
import { formatoMoneda } from '../../lib/formatoEs'

const ESTADO_LABEL = { actual: 'Actual', nuevo: 'Nuevo', fuera: 'Retirado' }
const ESTADO_ORDER = { actual: 0, nuevo: 1, fuera: 2 }

// A1: delega en formatoMoneda; mantiene "—" cuando valor es 0 (semantica previa).
function eur(valor) {
  if (!Number(valor)) return '—'
  return formatoMoneda(valor, { decimales: 2 })
}

function margenBotella(pvp, coste, config) {
  const p = Number(pvp), c = Number(coste)
  if (!p || !c) return null
  // Canonico: margen sobre PVP SIN IVA (misma fuente que el KPI "Margen medio").
  return Math.round(margenBrutoPct(p, c, config))
}

function textoPlatoMaridaje(p) {
  return [p.nombre, p.categoria, p.descripcion].filter(Boolean).join(' ')
}


function computarPlatosVino(vino, platos, limite = 4) {
  const obj = { ...vino, activo: true, stock: null, precio_botella: Number(vino.precio_botella) > 0 ? vino.precio_botella : 20 }
  const catCount = {}
  return platos
    .filter(p => p.activo !== false)
    .map(p => {
      try {
        const a = analizarMaridaje(textoPlatoMaridaje(p), [obj])
        const r = a?.candidatos?.[0] || a?.recomendados?.[0]
        if (!r?.compatible) return null
        return { plato: p, motivo: r.motivo, score: Number(r.score) || 0 }
      } catch { return null }
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .filter(item => {
      const cat = item.plato.categoria || '—'
      catCount[cat] = (catCount[cat] || 0) + 1
      return catCount[cat] <= 2
    })
    .slice(0, limite)
}

function proveedorDeOferta(oferta) {
  return oferta?.proveedor?.nombre || oferta?.proveedor_nombre || oferta?.proveedor || 'Sin proveedor'
}

function fechaOferta(oferta) {
  if (!oferta?.updated_at) return 'Sin dato'
  const fecha = new Date(oferta.updated_at)
  return Number.isNaN(fecha.getTime()) ? 'Sin dato' : fecha.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' })
}

function CatalogoGrupoItem({ grupo, mode, expanded, selected, selectedOfferId, alreadyInDraft, onToggle, onToggleSelected, onChoose }) {
  const mejor = grupo.ofertaPorDefecto
  const coste = grupo.costeMinimo
  const meta = [grupo.bodega, grupo.tipo, grupo.region, grupo.anada, grupo.formato].filter(Boolean).join(' · ')

  return (
    <section className={`${simStyles.catalogoGrupo} ${selected ? simStyles.catalogoGrupoSelected : ''}`}>
      <div className={`${simStyles.catalogoGrupoHeader} ${mode === 'add' ? simStyles.catalogoGrupoHeaderConCheck : simStyles.catalogoGrupoHeaderSinCheck}`}>
        {mode === 'add' && (
          <input
            type="checkbox"
            checked={selected}
            disabled={alreadyInDraft}
            onChange={() => onToggleSelected(grupo)}
            aria-label={`Seleccionar ${grupo.nombre}`}
          />
        )}
        <button type="button" className={simStyles.catalogoGrupoToggle} onClick={() => onToggle(grupo.key)} aria-expanded={expanded}>
          <span className={simStyles.catalogoGrupoChevron}>{expanded ? '−' : '+'}</span>
          <span className={simStyles.catalogoGrupoCopy}>
            <strong>{grupo.nombre}</strong>
            <span>{meta || 'Sin ficha técnica completa'}</span>
            <small>
              {grupo.numeroProveedores} proveedor{grupo.numeroProveedores !== 1 ? 'es' : ''}
              {coste !== null ? ` · desde ${eur(coste)}/botella` : ' · sin precio registrado'}
            </small>
          </span>
        </button>
        {alreadyInDraft ? (
          <span className={simStyles.sustituirYaEnBorrador}>Ya en borrador</span>
        ) : mode === 'substitute' ? (
          <button type="button" className={simStyles.accionBtn} onClick={() => onChoose(mejor)} disabled={!mejor}>
            Elegir
          </button>
        ) : (
          <span className={simStyles.catalogoGrupoPickHint}>Por defecto: {mejor ? proveedorDeOferta(mejor) : 'sin precio'}</span>
        )}
      </div>

      {expanded && (
        <div className={simStyles.catalogoOfertas}>
          <div className={simStyles.catalogoOfertasHead}>
            <span>Proveedor</span><span>Coste</span><span>Disponibilidad</span><span>Última actualización</span><span />
          </div>
          {grupo.ofertas.map(oferta => {
            const esMejor = mejor?.id === oferta.id && costePorBotella(oferta) !== null
            const esSeleccionada = String(selectedOfferId || '') === String(oferta.id)
            return (
              <div key={oferta.id} className={`${simStyles.catalogoOferta} ${esMejor ? simStyles.catalogoOfertaMejor : ''}`}>
                <div>
                  <strong>{proveedorDeOferta(oferta)}</strong>
                  {esMejor && <span className={simStyles.catalogoOfertaBadge}>Mejor precio</span>}
                  {esSeleccionada && <span className={simStyles.catalogoOfertaBadge}>Seleccionado</span>}
                </div>
                <span>{costePorBotella(oferta) !== null ? `${eur(costePorBotella(oferta))}/botella` : 'Sin precio'}</span>
                <span>{oferta.disponibilidad || 'Sin dato'}</span>
                <span>{fechaOferta(oferta)}</span>
                <button
                  type="button"
                  className={simStyles.accionBtn}
                  disabled={!oferta || esSeleccionada || alreadyInDraft}
                  onClick={() => onChoose(oferta)}
                >
                  {esSeleccionada ? 'Seleccionado' : 'Elegir'}
                </button>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

export default function SimuladorCarta() {
  const [restaurante, setRestaurante] = useState(null)
  const { settings: economicSettings } = useEconomicSettings(restaurante?.id || null)
  const [lineas, setLineas] = useState([])
  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState('')
  const [guardando, setGuardando] = useState('')
  const [inlineEdit, setInlineEdit] = useState(null) // { id, campo, valor }
  const [confirmPublicar, setConfirmPublicar] = useState(false)
  const [publicando, setPublicando] = useState(false)
  const [generandoBorradorPdf, setGenerandoBorradorPdf] = useState(false)
  const [successMsg, setSuccessMsg] = useState('')
  const [celebracion, setCelebracion] = useState(null)   // { nuevos, retirados, deltaMargen }
  const [sustituyendoId, setSustituyendoId] = useState(null)
  const [modalAnadirCatalogo, setModalAnadirCatalogo] = useState(false)
  const [compararLineaId, setCompararLineaId] = useState(null)
  const [gruposAbiertos, setGruposAbiertos] = useState(new Set())
  const [catalogoSustituir, setCatalogoSustituir] = useState(null) // null=no cargado
  const [loadingCatalogoSustituir, setLoadingCatalogoSustituir] = useState(false)
  const [busquedaSustituir, setBusquedaSustituir] = useState('')
  const [busquedaAnadir, setBusquedaAnadir] = useState('')
  const [anadiendo, setAnadiendo] = useState('')
  const [revision, setRevision] = useState(undefined)
  const [revisionDismissed, setRevisionDismissed] = useState(false)
  const [mensajeRevision, setMensajeRevision] = useState('')
  const [modalEnviarRevision, setModalEnviarRevision] = useState(false)
  const [enviandoRevision, setEnviandoRevision] = useState(false)
  const [platosMaridaje, setPlatosMaridaje] = useState(null)
  const [cargandoPlatos, setCargandoPlatos] = useState(false)
  const [maridajeVinoId, setMaridajeVinoId] = useState(null)
  const [mostrarBriefing, setMostrarBriefing] = useState(false)
  const [mostrarSugeridor, setMostrarSugeridor] = useState(false)
  const [sugerencias, setSugerencias] = useState(null)       // null=sin calcular, {}=calculado
  const [sugerenciasError, setSugerenciasError] = useState(false)
  const [selSugerencias, setSelSugerencias] = useState(new Set())
  const [aplicandoSugerencias, setAplicandoSugerencias] = useState(false)
  const [descartandoSugerencias, setDescartandoSugerencias] = useState(false)
  const [busquedaTabla, setBusquedaTabla] = useState('')
  const [ordenTabla, setOrdenTabla] = useState({ key: null, dir: 'asc' })
  const [paginaTabla, setPaginaTabla] = useState(1)
  const [porPaginaTabla, setPorPaginaTabla] = useState(25)
  const [selFilas, setSelFilas] = useState(new Set())
  const [quitandoLote, setQuitandoLote] = useState(false)
  const [confirmarQuitarLote, setConfirmarQuitarLote] = useState(false)
  const [selAnadir, setSelAnadir] = useState(new Set())
  const [anadiendoLote, setAnadiendoLote] = useState(false)
  const [mostrarRetirados, setMostrarRetirados] = useState(false)
  const [mostrarHistorial, setMostrarHistorial] = useState(false)
  const [historial, setHistorial] = useState(null)  // null=no cargado, []=vacío
  const [restaurandoHistorial, setRestaurandoHistorial] = useState(null)
  const [copaDecision, setCopaDecision] = useState(null)  // null | { linea, step: 1|2 }
  const [copaPopover, setCopaPopover] = useState(null)    // null | { id, linea, top, right }
  const [copaPrecioManual, setCopaPrecioManual] = useState('')
  const [guardandoCopa, setGuardandoCopa] = useState(false)
  const [activeTab, setActiveTab] = useState('tabla')     // 'tabla' | 'impacto' | 'proveedores'
  const [token, setToken] = useState(null)
  const [masAccionesOpen, setMasAccionesOpen] = useState(false)
  const [vistaSimple, setVistaSimple] = useState(true)

  // Cierra "Más acciones" con Escape o clic fuera
  useEffect(() => {
    if (!masAccionesOpen) return
    function onKey(e) { if (e.key === 'Escape') setMasAccionesOpen(false) }
    function onOutside(e) { if (!e.target.closest('[data-mas-acciones]')) setMasAccionesOpen(false) }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onOutside)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onOutside)
    }
  }, [masAccionesOpen])

  // Cierra el popover si el usuario hace scroll o redimensiona la ventana
  useEffect(() => {
    if (!copaPopover) return
    const close = () => setCopaPopover(null)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [copaPopover])

  useEffect(() => {
    async function cargar() {
      const { email } = await getEffectiveRestaurantEmail(supabase)
      if (!email) { window.location.href = '/login'; return }

      const { data: rest } = await supabase
        .from('restaurantes')
        .select(SELECT_CLIENT_RESTAURANTE_DASHBOARD)
        .eq('email', email)
        .single()

      if (!rest) { setLoading(false); return }
      setRestaurante(rest)

      // El simulador se abre a planes con editor_carta (pro+). El catálogo
      // privado solo se solicita si el plan tiene catalogo_consultor
      // (premium). Para pro/bodega/sumiller: cargamos lineas + revisión sin
      // tocar /api/catalogo-consultor (que devolvería 403) y la pestaña
      // "Añadir del catálogo" quedará oculta más abajo.
      if (puedeUsarEditorCarta(rest)) {
        const { data: { session } } = await supabase.auth.getSession()
        const t = session?.access_token
        setToken(t)
        const puedeCatalogo = puedeUsar(rest, 'catalogo_consultor')
        const promesas = [
          fetch(
            `/api/simulador?${new URLSearchParams({ restaurante_id: rest.id })}`,
            { headers: { Authorization: `Bearer ${t}` } }
          ).catch(() => null),
          fetch(
            `/api/simulador/revision?${new URLSearchParams({ restaurante_id: rest.id })}`,
            { headers: { Authorization: `Bearer ${t}` } }
          ).catch(() => null),
        ]
        if (puedeCatalogo) {
          promesas.push(fetch(
            `/api/catalogo-consultor?${new URLSearchParams({ restaurante_id: rest.id })}`,
            { headers: { Authorization: `Bearer ${t}` } }
          ).catch(() => null))
        }
        const [resLineas, resRevision, resCatalogo] = await Promise.all(promesas)
        if (resLineas?.ok) {
          const json = await resLineas.json()
          setLineas(json.lineas || [])
        }
        if (resRevision?.ok) {
          const jr = await resRevision.json()
          setRevision(jr.revision || null)
        } else {
          setRevision(null)
        }
        if (puedeCatalogo) {
          if (resCatalogo?.ok) {
            const catalogoJson = await resCatalogo.json()
            setCatalogoSustituir(catalogoJson.vinos || [])
          } else {
            setCatalogoSustituir([])
          }
        } else {
          // Plan sin catálogo privado: inicializa como lista vacía para
          // que las comprobaciones `catalogoSustituir !== null` no
          // bloqueen; la UI de catálogo se oculta igualmente.
          setCatalogoSustituir([])
        }
      } else {
        setRevision(null)
      }
      setLoading(false)
    }
    cargar()
  }, [])

  // ── Resumen calculado en tiempo real ───────────────────────────────
  const resumen = useMemo(() => {
    const activas = lineas.filter(l => l.estado !== 'fuera')
    const conMargen = activas.filter(l => Number(l.coste_compra) > 0 && Number(l.precio_botella) > 0)
    // Canonico: margen sobre PVP SIN IVA via wineEconomics.margenBrutoPct (10% IVA default)
    const margenMedio = conMargen.length
      ? Math.round(
          conMargen.reduce((sum, l) =>
            sum + margenBrutoPct(Number(l.precio_botella), Number(l.coste_compra), economicSettings), 0
          ) / conMargen.length
        )
      : null
    return {
      total: activas.length,
      nuevos: lineas.filter(l => l.estado === 'nuevo').length,
      retirados: lineas.filter(l => l.estado === 'fuera').length,
      margenMedio,
    }
  }, [lineas])

  // Flag derivado: el catálogo privado del consultor solo está disponible
  // en premium. Pro/bodega/sumiller tienen `editor_carta` pero no este.
  const tieneCatalogoConsultor = useMemo(
    () => puedeUsar(restaurante, 'catalogo_consultor'),
    [restaurante]
  )

  // ── Avisos de calidad (uva/DO/añada/margen/QR) ───────────────────
  // No bloquean la publicación; se muestran en el diálogo de confirmación.
  const avisosCalidad = useMemo(() => {
    const activas = lineas.filter(l => l.estado !== 'fuera')
    const opciones = restaurante?.carta_pdf_opciones || null
    // Margen objetivo: 65% sobre PVP (línea de referencia; es un aviso suave).
    // F3: pasamos restaurante para detectar textos propios sin traducir al inglés.
    return avisosCalidadCarta(activas, opciones, 0.65, restaurante)
  }, [lineas, restaurante])

  // ── Comparación borrador vs carta oficial ─────────────────────────
  const comparacion = useMemo(() => {
    const tieneNuevos = lineas.some(l => l.estado === 'nuevo')
    const tieneFuera  = lineas.some(l => l.estado === 'fuera')
    if (!tieneNuevos && !tieneFuera) return null

    function margenMedioOf(lista) {
      const v = lista.filter(l => Number(l.precio_botella) > 0 && Number(l.coste_compra) > 0)
      if (!v.length) return null
      // Canonico: margen sobre PVP SIN IVA
      return Math.round(
        v.reduce((sum, l) =>
          sum + margenBrutoPct(Number(l.precio_botella), Number(l.coste_compra), economicSettings), 0
        ) / v.length
      )
    }

    const oficial  = lineas.filter(l => l.estado === 'actual' || l.estado === 'fuera')
    const borrador = lineas.filter(l => l.estado === 'actual' || l.estado === 'nuevo')

    const margenOficial  = margenMedioOf(oficial)
    const margenBorrador = margenMedioOf(borrador)
    const deltaMargen = (margenOficial !== null && margenBorrador !== null)
      ? margenBorrador - margenOficial
      : null

    const regionesOficial  = new Set(oficial.map(l => normWine(l.region)).filter(Boolean))
    const regionesBorrador = new Set(borrador.map(l => normWine(l.region)).filter(Boolean))
    const deltaRegiones = regionesBorrador.size - regionesOficial.size

    return { deltaMargen, deltaRegiones }
  }, [lineas])

  // ── Proyección de inversión inicial (solo vinos nuevos, 6 uds/ref.) ─
  const proyeccion = useMemo(() => {
    const nuevas = lineas.filter(l => l.estado === 'nuevo')
    if (!nuevas.length) return null
    const conCoste = nuevas.filter(l => Number(l.coste_compra) > 0)
    const sinCoste = nuevas.length - conCoste.length
    const total    = conCoste.reduce((sum, l) => sum + Number(l.coste_compra) * 6, 0)
    return { total, sinCoste, refs: nuevas.length }
  }, [lineas])

  // Map: id del vino "fuera" → línea "nuevo" que lo sustituye
  const sustitutoPorFueraId = useMemo(() => {
    const map = {}
    for (const l of lineas) {
      if (l.sustituye_a) map[l.sustituye_a] = l
    }
    return map
  }, [lineas])

  // Orden: actuals → pares (fuera + su nuevo) → fuera sin par → nuevos sin par
  const lineasOrdenadas = useMemo(() => {
    const porNombre = (a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' })
    const idsEnPar  = new Set(Object.values(sustitutoPorFueraId).map(l => l.id))

    const actuals       = lineas.filter(l => l.estado === 'actual').sort(porNombre)
    const fueraConPar   = lineas.filter(l => l.estado === 'fuera' && sustitutoPorFueraId[l.id]).sort(porNombre)
    const fueraSolos    = lineas.filter(l => l.estado === 'fuera' && !sustitutoPorFueraId[l.id]).sort(porNombre)
    const nuevosSolos   = lineas.filter(l => l.estado === 'nuevo' && !idsEnPar.has(l.id)).sort(porNombre)

    const result = [...actuals]
    for (const fuera of fueraConPar) {
      result.push(fuera)
      result.push(sustitutoPorFueraId[fuera.id])
    }
    result.push(...fueraSolos, ...nuevosSolos)
    return result
  }, [lineas, sustitutoPorFueraId])

  // Líneas filtradas por búsqueda + ordenadas por columna (aplicado sobre lineasOrdenadas)
  const lineasFiltradas = useMemo(() => {
    const q = busquedaTabla.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    let base = lineasOrdenadas
    // Por defecto, ocultar vinos retirados (fuera) para que el sommelier trabaje limpio.
    // El toggle "Mostrar retirados" los hace visibles.
    if (!mostrarRetirados) base = base.filter(l => l.estado !== 'fuera')
    if (q) {
      base = base.filter(l =>
        [l.nombre, l.bodega, l.tipo, l.region].some(f =>
          f?.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q)
        )
      )
    }

    if (ordenTabla.key) {
      base = [...base].sort((a, b) => {
        const dir = ordenTabla.dir === 'asc' ? 1 : -1
        const k = ordenTabla.key
        if (k === 'precio_botella' || k === 'precio_copa' || k === 'coste_compra' || k === 'margen' || k === 'margen_copa' || k === 'anada' || k === 'pvp_recomendado_catalogo' || k === 'pvp_copa_catalogo') {
          let va, vb
          if (k === 'margen') {
            va = margenBotella(a.precio_botella, a.coste_compra, economicSettings) ?? -1
            vb = margenBotella(b.precio_botella, b.coste_compra, economicSettings) ?? -1
          } else if (k === 'margen_copa') {
            va = (a.ofrecido_por_copa === true && a.precio_copa && a.coste_compra) ? margenCopaPct(a.precio_copa, a.coste_compra, economicSettings) : -1
            vb = (b.ofrecido_por_copa === true && b.precio_copa && b.coste_compra) ? margenCopaPct(b.precio_copa, b.coste_compra, economicSettings) : -1
          } else {
            va = Number(a[k]) || 0
            vb = Number(b[k]) || 0
          }
          return (va - vb) * dir
        }
        return String(a[k] || '').localeCompare(String(b[k] || ''), 'es', { sensitivity: 'base' }) * dir
      })
    }
    return base
  }, [lineasOrdenadas, busquedaTabla, ordenTabla, mostrarRetirados, economicSettings])

  // Columnas sugeridas: visibles solo si al menos una línea tiene el valor
  const hayBotSug = lineas.some(l => l.pvp_recomendado_catalogo)
  const hayCopaSug = lineas.some(l => l.pvp_copa_catalogo)

  // Paginación aplicada sobre lineasFiltradas
  const totalPaginas = Math.max(1, Math.ceil(lineasFiltradas.length / porPaginaTabla))
  const paginaActual = Math.min(paginaTabla, totalPaginas)
  const lineasPagina = lineasFiltradas.slice((paginaActual - 1) * porPaginaTabla, paginaActual * porPaginaTabla)

  function toggleOrden(key) {
    setOrdenTabla(prev => prev.key === key && prev.dir === 'asc' ? { key, dir: 'desc' } : { key, dir: 'asc' })
    setPaginaTabla(1)
  }

  function icono(key) {
    if (ordenTabla.key !== key) return ' ↕'
    return ordenTabla.dir === 'asc' ? ' ↑' : ' ↓'
  }

  // Set de catalogo_vino_id ya presentes en el borrador (para el selector)
  const simEnBorradorSet = useMemo(
    () => new Set(lineas.filter(l => l.catalogo_vino_id).map(l => l.catalogo_vino_id)),
    [lineas]
  )

  const catalogoGrupos = useMemo(
    () => agruparOfertasCatalogo(catalogoSustituir || []),
    [catalogoSustituir]
  )

  const grupoPorOfertaId = useMemo(() => {
    const map = new Map()
    for (const grupo of catalogoGrupos) {
      for (const oferta of grupo.ofertas) map.set(String(oferta.id), grupo)
    }
    return map
  }, [catalogoGrupos])

  const grupoDeLinea = linea => linea?.catalogo_vino_id
    ? grupoPorOfertaId.get(String(linea.catalogo_vino_id)) || null
    : null

  const grupoYaEnBorrador = grupo => Boolean(
    grupo?.ofertas?.some(oferta => simEnBorradorSet.has(oferta.id))
  )

  // Catálogo filtrado por búsqueda en el selector de sustitución
  const catalogoFiltradoSustituir = useMemo(() => {
    if (!catalogoSustituir) return []
    const q = busquedaSustituir.trim().toLocaleLowerCase('es-ES')
    if (!q) return catalogoGrupos
    return catalogoGrupos.filter(grupo =>
      grupo.ofertas.some(v =>
        [v.nombre, v.bodega, v.tipo, v.region, v.anada, v.formato, v.proveedor?.nombre]
          .some(f => f?.toLocaleLowerCase('es-ES').includes(q))
      )
    )
  }, [catalogoSustituir, catalogoGrupos, busquedaSustituir])

  // Catálogo filtrado por búsqueda en el modal "Añadir del catálogo"
  const catalogoFiltradoAnadir = useMemo(() => {
    if (!catalogoSustituir) return []
    const q = busquedaAnadir.trim().toLocaleLowerCase('es-ES')
    const base = q
      ? catalogoGrupos.filter(grupo => grupo.ofertas.some(v =>
          [v.nombre, v.bodega, v.tipo, v.region, v.anada, v.formato, v.proveedor?.nombre]
            .some(f => f?.toLocaleLowerCase('es-ES').includes(q))
        )
      )
      : catalogoGrupos
    return base
  }, [catalogoSustituir, catalogoGrupos, busquedaAnadir])

  // ── Helpers de llamadas a la API ───────────────────────────────────
  async function getToken() {
    const { data: { session } } = await supabase.auth.getSession()
    return session?.access_token
  }

  async function patchLinea(id, cambios) {
    const t = await getToken()
    return fetch(`/api/simulador/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: JSON.stringify({ restaurante_id: restaurante.id, ...cambios }),
    })
  }

  async function deleteLinea(id) {
    const t = await getToken()
    return fetch(`/api/simulador/${id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: JSON.stringify({ restaurante_id: restaurante.id }),
    })
  }

  async function recargarLineas() {
    const t = await getToken()
    const res = await fetch(
      `/api/simulador?${new URLSearchParams({ restaurante_id: restaurante.id })}`,
      { headers: { Authorization: `Bearer ${t}` } }
    ).catch(() => null)
    if (res?.ok) {
      const json = await res.json()
      setLineas(json.lineas || [])
    }
  }

  // "Carta imprimible" en modo borrador: pide a la API un token firmado
  // ligado al restaurante y abre /imprimir/carta-pdf en una pestaña nueva.
  // El endpoint /borrador valida el token y devuelve la propuesta del
  // simulador (estado actual+nuevo) sin exigir carta_publica_activa.
  async function abrirCartaImprimibleBorrador(lang = 'es') {
    if (!restaurante?.id || generandoBorradorPdf) return
    setGenerandoBorradorPdf(true)
    try {
      const t = await getToken()
      const res = await fetch('/api/simulador/imprimir-borrador', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        // F3: `lang` acompaña a la URL, no al token. El mismo token firmado
        // sirve para ES y EN (no invalida la firma HMAC).
        body: JSON.stringify({ restaurante_id: restaurante.id, lang }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setErrorMsg(json?.error || 'No se pudo generar la carta imprimible.')
        return
      }
      window.open(json.url, '_blank', 'noopener,noreferrer')
    } catch {
      setErrorMsg('No se pudo generar la carta imprimible.')
    } finally {
      setGenerandoBorradorPdf(false)
    }
  }

  async function publicar() {
    // Capturar stats antes de limpiar el estado (para la celebración)
    const statsAntes = {
      nuevos:     resumen.nuevos,
      retirados:  resumen.retirados,
      deltaMargen: comparacion?.deltaMargen ?? null,
    }

    setPublicando(true)
    const t = await getToken()
    const res = await fetch('/api/simulador/publicar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: JSON.stringify({ restaurante_id: restaurante.id }),
    }).catch(() => null)

    if (!res?.ok) {
      setPublicando(false)
      setConfirmPublicar(false)
      setErrorMsg('No se pudo publicar la carta. Inténtalo de nuevo.')
      return
    }

    // Optimistic: quitar fuera y nuevo inmediatamente
    setLineas(prev => prev.filter(l => l.estado === 'actual'))
    setConfirmPublicar(false)
    setPublicando(false)

    // Celebración con los datos reales del cambio
    if (statsAntes.nuevos > 0 || statsAntes.retirados > 0) {
      setCelebracion(statsAntes)
      setTimeout(() => setCelebracion(null), 3500)
    } else {
      setSuccessMsg('¡Carta publicada! Los cambios ya están activos en tu bodega.')
      setTimeout(() => setSuccessMsg(''), 6000)
    }

    // Re-sincronizar para cargar los vinos recién creados como 'actual'
    await recargarLineas()
  }

  // ── Edición inline de precios ──────────────────────────────────────
  function startInline(linea, campo) {
    setInlineEdit({ id: linea.id, campo, valor: String(linea[campo] ?? '') })
  }

  async function saveInline() {
    if (!inlineEdit) return
    const { id, campo, valor } = inlineEdit
    const parsed = parseFloat(String(valor).replace(',', '.'))
    const nuevo = isNaN(parsed) || parsed < 0 ? null : parsed
    setInlineEdit(null)
    setLineas(prev => prev.map(l => l.id === id ? { ...l, [campo]: nuevo } : l))
    const res = await patchLinea(id, { [campo]: nuevo })
    if (!res.ok) setErrorMsg('No se pudo guardar el cambio de precio')
  }

  // ── Cambio de estado: actual ↔ fuera ───────────────────────────────
  async function cambiarEstado(linea, nuevoEstado) {
    setGuardando(linea.id)
    setLineas(prev => prev.map(l => l.id === linea.id ? { ...l, estado: nuevoEstado } : l))
    const res = await patchLinea(linea.id, { estado: nuevoEstado })
    if (!res.ok) {
      setLineas(prev => prev.map(l => l.id === linea.id ? { ...l, estado: linea.estado } : l))
      setErrorMsg('No se pudo actualizar el estado')
    }
    setGuardando('')
  }

  // ── Eliminar línea nueva (DELETE real, no PATCH a 'fuera') ─────────
  async function eliminarNuevo(linea) {
    setGuardando(linea.id)
    setLineas(prev => prev.filter(l => l.id !== linea.id))
    const res = await deleteLinea(linea.id)
    if (!res.ok) {
      setLineas(prev =>
        [...prev, linea].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }))
      )
      setErrorMsg('No se pudo eliminar la referencia')
    }
    setGuardando('')
  }

  // ── Decisión de venta por copa ────────────────────────────────────
  // decision: true | false (solo copa); precio: número o null
  async function handleCopaDecision(decision, precio) {
    if (!copaDecision) return
    const { linea, tipo } = copaDecision
    setGuardandoCopa(true)

    let cambios
    if (tipo === 'botella') {
      const val = parseFloat(String(precio).replace(',', '.'))
      cambios = { precio_botella: (!isNaN(val) && val > 0) ? val : null }
    } else {
      cambios = { ofrecido_por_copa: decision }
      if (decision === true) {
        const val = parseFloat(String(precio).replace(',', '.'))
        cambios.precio_copa = (!isNaN(val) && val > 0) ? val : null
      } else {
        cambios.precio_copa = null
      }
    }

    setLineas(prev => prev.map(l => l.id === linea.id ? { ...l, ...cambios } : l))
    setCopaDecision(null)
    setCopaPrecioManual('')
    const res = await patchLinea(linea.id, cambios)
    if (!res.ok) {
      const revert = tipo === 'botella'
        ? { precio_botella: linea.precio_botella }
        : { ofrecido_por_copa: linea.ofrecido_por_copa, precio_copa: linea.precio_copa }
      setLineas(prev => prev.map(l => l.id === linea.id ? { ...l, ...revert } : l))
      setErrorMsg(tipo === 'botella' ? 'No se pudo guardar el precio de botella' : 'No se pudo guardar la decisión de copa')
    }
    setGuardandoCopa(false)
  }

  // ── Quitar vino de copa (revertir ofrecido_por_copa=true) ─────────
  async function quitarDeCopa(linea) {
    const cambios = { ofrecido_por_copa: false, precio_copa: null }
    setLineas(prev => prev.map(l => l.id === linea.id ? { ...l, ...cambios } : l))
    const res = await patchLinea(linea.id, cambios)
    if (!res.ok) {
      setLineas(prev => prev.map(l => l.id === linea.id ? { ...l, ofrecido_por_copa: linea.ofrecido_por_copa, precio_copa: linea.precio_copa } : l))
      setErrorMsg('No se pudo quitar el vino de copa')
    }
  }

  // ── Abrir modal "Añadir del catálogo" ─────────────────────────────
  async function abrirAnadirCatalogo() {
    setModalAnadirCatalogo(true)
    setBusquedaAnadir('')
    if (catalogoSustituir !== null) return   // ya cargado, reusar
    setLoadingCatalogoSustituir(true)
    const t = await getToken()
    const res = await fetch(
      `/api/catalogo-consultor?${new URLSearchParams({ restaurante_id: restaurante.id })}`,
      { headers: { Authorization: `Bearer ${t}` } }
    ).catch(() => null)
    setCatalogoSustituir(res?.ok ? (await res.json()).vinos || [] : [])
    setLoadingCatalogoSustituir(false)
  }

  async function handleAnadirDesdeCatalogo(catalogoVino) {
    if (anadiendo) return
    setAnadiendo(catalogoVino.id)
    const t = await getToken()
    const res = await fetch('/api/simulador/anadir-catalogo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: JSON.stringify({ restaurante_id: restaurante.id, catalogo_vino_id: catalogoVino.id }),
    }).catch(() => null)
    setAnadiendo('')
    if (!res?.ok) {
      const json = res ? await res.json().catch(() => null) : null
      if (res?.status === 409) {
        setErrorMsg(json?.error || 'Este vino ya está en tu simulación.')
      } else if (json?.warning === 'duplicate') {
        // Añadir igualmente con force=true
        const t2 = await getToken()
        const res2 = await fetch('/api/simulador/anadir-catalogo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t2}` },
          body: JSON.stringify({ restaurante_id: restaurante.id, catalogo_vino_id: catalogoVino.id, force: true }),
        }).catch(() => null)
        if (res2?.ok) {
          const j2 = await res2.json()
          setLineas(prev => [...prev, j2.linea])
        } else {
          setErrorMsg('No se pudo añadir el vino al simulador.')
        }
      } else {
        setErrorMsg(json?.error || 'No se pudo añadir el vino al simulador.')
      }
      return
    }
    const json = await res.json()
    setLineas(prev => [...prev, json.linea])
  }

  async function handleCambiarOferta(linea, oferta) {
    if (!linea?.id || !oferta?.id || guardando === linea.id) return
    const coste = costePorBotella(oferta)
    const anterior = linea
    setGuardando(linea.id)
    setLineas(prev => prev.map(item => item.id === linea.id
      ? {
          ...item,
          catalogo_vino_id: oferta.id,
          oferta_seleccionada_id: oferta.id,
          coste_compra: coste,
          proveedor_id: oferta.proveedor?.id || null,
          proveedor_nombre: oferta.proveedor?.nombre || 'Sin proveedor',
          pvp_recomendado_catalogo: coste === null ? null : item.pvp_recomendado_catalogo,
        }
      : item
    ))

    const t = await getToken()
    const res = await fetch('/api/simulador/seleccionar-oferta', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: JSON.stringify({
        restaurante_id: restaurante.id,
        linea_id: linea.id,
        catalogo_vino_id: oferta.id,
      }),
    }).catch(() => null)

    if (!res?.ok) {
      const json = res ? await res.json().catch(() => null) : null
      setLineas(prev => prev.map(item => item.id === linea.id ? anterior : item))
      setErrorMsg(json?.error || 'No se pudo cambiar el proveedor seleccionado.')
    } else {
      const json = await res.json()
      setLineas(prev => prev.map(item => item.id === linea.id ? json.linea : item))
      setCompararLineaId(null)
    }
    setGuardando('')
  }

  // ── Abrir selector "Sustituir por..." ─────────────────────────────
  async function abrirSustituir(linea) {
    setSustituyendoId(linea.id)
    setBusquedaSustituir('')
    if (catalogoSustituir !== null) return   // ya cargado, reusar
    setLoadingCatalogoSustituir(true)
    const t = await getToken()
    const res = await fetch(
      `/api/catalogo-consultor?${new URLSearchParams({ restaurante_id: restaurante.id })}`,
      { headers: { Authorization: `Bearer ${t}` } }
    ).catch(() => null)
    setCatalogoSustituir(res?.ok ? (await res.json()).vinos || [] : [])
    setLoadingCatalogoSustituir(false)
  }

  // ── Ejecutar sustitución — atómica vía RPC, sin riesgo de estado partido ──
  async function handleSustituir(catalogoVino) {
    const lineaId = sustituyendoId
    setSustituyendoId(null)

    // Optimista: mostrar el par antes de que el servidor confirme
    setLineas(prev => prev.map(l => l.id === lineaId ? { ...l, estado: 'fuera' } : l))

    const t = await getToken()
    const res = await fetch('/api/simulador/sustituir', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: JSON.stringify({
        restaurante_id:   restaurante.id,
        linea_fuera_id:   lineaId,
        catalogo_vino_id: catalogoVino.id,
      }),
    }).catch(() => null)

    if (!res?.ok) {
      // Revertir la actualización optimista — la BD no cambió (transacción fallida)
      setLineas(prev => prev.map(l => l.id === lineaId ? { ...l, estado: 'actual' } : l))
      const json = res ? await res.json().catch(() => null) : null
      setErrorMsg(json?.error || 'No se pudo realizar la sustitución. Inténtalo de nuevo.')
      return
    }

    const json = await res.json()
    setLineas(prev => [...prev, json.linea])
  }

  async function enviarRevision() {
    setEnviandoRevision(true)
    const t = await getToken()
    const res = await fetch('/api/simulador/revision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: JSON.stringify({ restaurante_id: restaurante.id, mensaje: mensajeRevision.trim() }),
    }).catch(() => null)
    setEnviandoRevision(false)
    if (!res?.ok) {
      const json = res ? await res.json().catch(() => null) : null
      setErrorMsg(json?.error || 'No se pudo enviar la revisión. Inténtalo de nuevo.')
      return
    }
    const json = await res.json()
    setRevision(json.revision)
    setRevisionDismissed(false)
    setModalEnviarRevision(false)
    setMensajeRevision('')
  }

  async function cargarPlatosMaridaje() {
    if (platosMaridaje !== null) return platosMaridaje
    setCargandoPlatos(true)
    const { data } = await supabase
      .from('platos')
      .select('id, nombre, categoria, descripcion, precio, activo')
      .eq('restaurante_id', restaurante.id)
      .eq('activo', true)
      .order('categoria')
      .limit(100)
    const result = data || []
    setPlatosMaridaje(result)
    setCargandoPlatos(false)
    return result
  }

  // ── Sugerencias automáticas ────────────────────────────────────────

  async function abrirSugerencias() {
    setMostrarSugeridor(true)
    setSugerencias(null)
    setSugerenciasError(false)

    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 12000)

    try {
      const t = await Promise.race([
        getToken(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('token_timeout')), 8000)),
      ])
      const res = await fetch('/api/simulador/sugerir-carta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ restaurante_id: restaurante.id, lineas }),
        signal: controller.signal,
      })
      clearTimeout(timeout)
      if (!res.ok) { setSugerenciasError(true); return }
      const resultado = await res.json()
      setSugerencias(resultado)
      setSelSugerencias(new Set([
        ...resultado.anadir.map(s => s.key),
        ...resultado.sustituir.map(s => s.key),
        ...(resultado.secundario || []).map(s => s.key),
      ]))
    } catch {
      clearTimeout(timeout)
      setSugerenciasError(true)
    }
  }

  async function aplicarSugerencias() {
    if (!sugerencias || selSugerencias.size === 0) return
    setAplicandoSugerencias(true)
    const t = await getToken()

    const selectedAnadir = [
      ...sugerencias.anadir.filter(s => selSugerencias.has(s.key)),
      ...(sugerencias.secundario || []).filter(s => selSugerencias.has(s.key)),
    ]
    const selectedSustituir = sugerencias.sustituir.filter(s => selSugerencias.has(s.key))

    await Promise.all([
      ...selectedAnadir.map(s =>
        fetch('/api/simulador/anadir-catalogo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
          body: JSON.stringify({
            restaurante_id:   restaurante.id,
            catalogo_vino_id: s.vino.id,
            origen:           'sugerido_gap',
            force:            true,
          }),
        }).catch(() => null)
      ),
      ...selectedSustituir.map(s =>
        fetch('/api/simulador/sustituir', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
          body: JSON.stringify({
            restaurante_id:   restaurante.id,
            linea_fuera_id:   s.lineaActual.id,
            catalogo_vino_id: s.vino.id,
            origen:           'sugerido_sustitucion',
          }),
        }).catch(() => null)
      ),
    ])

    setAplicandoSugerencias(false)
    setMostrarSugeridor(false)
    setSugerencias(null)
    setSelSugerencias(new Set())
    await recargarLineas()
  }

  async function descartarSugerencias() {
    setDescartandoSugerencias(true)
    const t = await getToken()
    const res = await fetch('/api/simulador/descartar-sugerencias', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: JSON.stringify({ restaurante_id: restaurante.id }),
    }).catch(() => null)
    setDescartandoSugerencias(false)
    if (res?.ok) {
      await recargarLineas()
    } else {
      setErrorMsg('No se pudieron descartar las sugerencias. Inténtalo de nuevo.')
    }
  }

  // ── Historial de cartas publicadas ────────────────────────────────
  async function cargarHistorial() {
    if (historial !== null) { setMostrarHistorial(true); return }
    const t = await getToken()
    const res = await fetch(
      `/api/simulador/historial?${new URLSearchParams({ restaurante_id: restaurante.id })}`,
      { headers: { Authorization: `Bearer ${t}` } }
    ).catch(() => null)
    setHistorial(res?.ok ? (await res.json()).snapshots || [] : [])
    setMostrarHistorial(true)
  }

  async function restaurarSnapshot(snapshotId) {
    setRestaurandoHistorial(snapshotId)
    const t = await getToken()
    const res = await fetch('/api/simulador/historial/restaurar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: JSON.stringify({ restaurante_id: restaurante.id, snapshot_id: snapshotId }),
    }).catch(() => null)
    setRestaurandoHistorial(null)
    if (!res?.ok) {
      const json = res ? await res.json().catch(() => null) : null
      setErrorMsg(json?.error || 'No se pudo restaurar la versión anterior.')
      return
    }
    setMostrarHistorial(false)
    setHistorial(null)
    await recargarLineas()
    setSuccessMsg('Versión anterior cargada como borrador. Revísala antes de publicar.')
    setTimeout(() => setSuccessMsg(''), 6000)
  }

  // ── Acciones en lote ──────────────────────────────────────────────
  async function quitarSeleccionados() {
    const ids = [...selFilas]
    setQuitandoLote(true)
    setSelFilas(new Set())
    setConfirmarQuitarLote(false)
    const t = await getToken()
    const lineasAfectadas = lineas.filter(l => ids.includes(l.id))
    await Promise.all(lineasAfectadas.map(l =>
      l.estado === 'nuevo'
        ? fetch(`/api/simulador/${l.id}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify({ restaurante_id: restaurante.id }) }).catch(() => null)
        : fetch(`/api/simulador/${l.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify({ restaurante_id: restaurante.id, estado: 'fuera' }) }).catch(() => null)
    ))
    setLineas(prev => prev.map(l => {
      if (!ids.includes(l.id)) return l
      return l.estado === 'nuevo' ? null : { ...l, estado: 'fuera' }
    }).filter(Boolean))
    setQuitandoLote(false)
  }

  async function handleAnadirLoteDesdeCatalogo() {
    if (!selAnadir.size) return
    setAnadiendoLote(true)
    const t = await getToken()
    const gruposSeleccionados = catalogoGrupos.filter(grupo => selAnadir.has(grupo.key))
    const resultados = await Promise.all(gruposSeleccionados.map(grupo =>
      fetch('/api/simulador/anadir-catalogo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
        body: JSON.stringify({ restaurante_id: restaurante.id, catalogo_vino_id: grupo.ofertaPorDefecto?.id }),
      }).then(r => r.ok ? r.json() : null).catch(() => null)
    ))
    const nuevas = resultados.filter(r => r?.linea).map(r => r.linea)
    if (nuevas.length) setLineas(prev => [...prev, ...nuevas])
    setSelAnadir(new Set())
    setAnadiendoLote(false)
    setModalAnadirCatalogo(false)
  }

  // ── Render ─────────────────────────────────────────────────────────
  const isBlocked = revision?.estado === 'pendiente'
  if (loading) return <LoadingState title="Preparando el simulador…" />

  return (
    <FeatureGate restaurante={restaurante} feature="editor_carta" title="Simulador de carta">
      <ModuleShell
        restaurante={restaurante}
        eyebrow="Carta pública"
        title="Prueba tu próxima carta"
        subtitle="Cambia vinos en un borrador, mira el efecto en margen y platos, y publica solo cuando estés seguro."
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {/* Más acciones — desplegable */}
            <div className={simStyles.masAccionesWrap} data-mas-acciones>
              <button
                type="button"
                className={simStyles.accionBtn}
                aria-haspopup="menu"
                aria-expanded={masAccionesOpen}
                onClick={() => setMasAccionesOpen(v => !v)}
              >
                Más acciones {masAccionesOpen ? '▲' : '▼'}
              </button>
              {masAccionesOpen && (
                <div role="menu" className={simStyles.masAccionesMenu}>
                  {(resumen.nuevos > 0 || resumen.retirados > 0) && (
                    <button
                      type="button"
                      role="menuitem"
                      className={simStyles.masAccionesItem}
                      onClick={() => { setMostrarBriefing(true); setMasAccionesOpen(false) }}
                    >
                      Vista previa para sala
                    </button>
                  )}
                  {tieneCatalogoConsultor && lineas.some(l => l.origen?.startsWith('sugerido')) && (
                    <button
                      type="button"
                      role="menuitem"
                      className={simStyles.masAccionesItem}
                      disabled={descartandoSugerencias}
                      onClick={() => { descartarSugerencias(); setMasAccionesOpen(false) }}
                    >
                      {descartandoSugerencias ? 'Descartando…' : 'Descartar sugerencias'}
                    </button>
                  )}
                  {tieneCatalogoConsultor && (
                    <button
                      type="button"
                      role="menuitem"
                      className={simStyles.masAccionesItem}
                      onClick={() => { abrirAnadirCatalogo(); setMasAccionesOpen(false) }}
                    >
                      Añadir del catálogo
                    </button>
                  )}
                  {tieneCatalogoConsultor && (
                    <button
                      type="button"
                      role="menuitem"
                      className={simStyles.masAccionesItem}
                      disabled={mostrarSugeridor && sugerencias === null}
                      onClick={() => { abrirSugerencias(); setMasAccionesOpen(false) }}
                    >
                      {mostrarSugeridor && sugerencias === null ? 'Analizando…' : 'Sugerir carta'}
                    </button>
                  )}
                  {lineas.some(l => l.estado === 'nuevo') && (
                    <button
                      type="button"
                      role="menuitem"
                      className={simStyles.masAccionesItem}
                      onClick={() => { setActiveTab('proveedores'); setMasAccionesOpen(false) }}
                    >
                      Pedido a proveedores
                    </button>
                  )}
                  {revision === null && (
                    <button
                      type="button"
                      role="menuitem"
                      className={simStyles.masAccionesItem}
                      disabled={lineas.filter(l => l.estado === 'actual' || l.estado === 'nuevo').length === 0}
                      onClick={() => { setMensajeRevision(''); setModalEnviarRevision(true); setMasAccionesOpen(false) }}
                    >
                      Enviar al consultor
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Vista previa — abre la carta pública */}
            <button
              type="button"
              className={simStyles.accionBtn}
              disabled={!restaurante?.slug}
              onClick={() => window.open(`/carta/${restaurante.slug}?preview=1`, '_blank')}
            >
              Vista previa
            </button>

            <button
              type="button"
              className={simStyles.accionBtn}
              disabled={!restaurante?.id || generandoBorradorPdf}
              title="Genera el PDF A4 del borrador — el QR/costes nunca viajan sin plan premium"
              onClick={() => abrirCartaImprimibleBorrador('es')}
            >
              {generandoBorradorPdf ? 'Preparando…' : 'Carta imprimible'}
            </button>

            {/* F3: segunda variante en inglés. Mismo endpoint, mismo token. */}
            <button
              type="button"
              className={simStyles.accionBtn}
              disabled={!restaurante?.id || generandoBorradorPdf}
              title="Carta imprimible — versión en inglés (los nombres de vinos no se traducen)"
              onClick={() => abrirCartaImprimibleBorrador('en')}
            >
              {generandoBorradorPdf ? 'Preparando…' : 'Carta imprimible (EN)'}
            </button>

            <Link
              href="/dashboard/carta-pdf"
              className={simStyles.accionBtn}
              title="Edita colores, tipografías, logos, QR y densidad de la carta PDF"
            >
              Editar diseño
            </Link>

            <button
              type="button"
              className={styles.primary}
              disabled={isBlocked || (resumen.nuevos === 0 && resumen.retirados === 0)}
              title={
                isBlocked ? 'Tienes una revisión pendiente con el consultor'
                : resumen.nuevos === 0 && resumen.retirados === 0 ? 'Sin cambios pendientes'
                : 'Publicar los cambios en la carta real'
              }
              onClick={() => setConfirmPublicar(true)}
            >
              Publicar como carta oficial
            </button>
          </div>
        }
      >
        {/* ── Resumen en vivo ───────────────────────────────── */}
        <div className={simStyles.kpiHeroCard}>
          <div className={simStyles.kpiHeroItem}>
            <span className={simStyles.kpiHeroNum}>{resumen.total}</span>
            <span className={simStyles.kpiHeroLabel}>Referencias activas</span>
          </div>
          <div className={simStyles.kpiHeroItem}>
            <span className={simStyles.kpiHeroNum} style={resumen.nuevos > 0 ? { color: 'var(--cv-gold)' } : undefined}>{resumen.nuevos}</span>
            <span className={simStyles.kpiHeroLabel}>Nuevas</span>
            <span className={simStyles.kpiHeroHint}>Vienen del catálogo del consultor</span>
          </div>
          <div
            className={simStyles.kpiHeroItem}
            style={resumen.retirados > 0 ? { cursor: 'pointer' } : undefined}
            onClick={resumen.retirados > 0 ? () => setMostrarRetirados(v => !v) : undefined}
            title={resumen.retirados > 0 ? (mostrarRetirados ? 'Ocultar retirados' : 'Mostrar retirados en tabla') : undefined}
          >
            <span className={simStyles.kpiHeroNum} style={resumen.retirados > 0 ? { color: 'var(--cv-red)' } : undefined}>{resumen.retirados}</span>
            <span className={simStyles.kpiHeroLabel}>Para retirar</span>
            <span className={simStyles.kpiHeroHint}>{resumen.retirados > 0 ? (mostrarRetirados ? 'Visibles en tabla · haz clic para ocultar' : 'Haz clic para mostrar en tabla') : 'Se ocultarán al publicar'}</span>
          </div>
          <div className={simStyles.kpiHeroItem}>
            <span
              className={simStyles.kpiHeroNum}
              style={resumen.margenMedio !== null ? { color: resumen.margenMedio >= 65 ? 'var(--cv-green)' : resumen.margenMedio < 55 ? 'var(--cv-red)' : undefined } : undefined}
            >
              {resumen.margenMedio !== null
                ? `${resumen.margenMedio} %`
                : <Link href="/dashboard/vinos" className={simStyles.margenCta}>Añadir costes →</Link>
              }
            </span>
            <span className={simStyles.kpiHeroLabel}>Margen medio est.</span>
            <span className={simStyles.kpiHeroHint}>{resumen.margenMedio !== null ? 'sobre PVP sin IVA · solo activas con coste' : 'Registra el coste de tus vinos para ver el margen'}</span>
          </div>
        </div>

        {/* ── Comparación borrador vs carta actual ──────────── */}
        {comparacion && (
          <div className={simStyles.comparacion}>
            <span className={simStyles.comparacionLabel}>Si publicas:</span>

            {comparacion.deltaMargen !== null && comparacion.deltaMargen !== 0 ? (
              <span>
                Margen{' '}
                <span className={comparacion.deltaMargen > 0 ? simStyles.comparacionPos : simStyles.comparacionNeg}>
                  {comparacion.deltaMargen > 0 ? '+' : ''}{comparacion.deltaMargen} pp
                </span>
              </span>
            ) : comparacion.deltaMargen === null ? (
              <span className={simStyles.comparacionNeutral}>
                registra costes en tu carta actual para comparar margen
              </span>
            ) : null}

            {comparacion.deltaRegiones !== 0 && (
              <span>
                Regiones D.O.{' '}
                <span className={comparacion.deltaRegiones > 0 ? simStyles.comparacionPos : simStyles.comparacionNeg}>
                  {comparacion.deltaRegiones > 0 ? '+' : ''}{comparacion.deltaRegiones}
                </span>
              </span>
            )}

            {comparacion.deltaMargen === 0 && comparacion.deltaRegiones === 0 && (
              <span className={simStyles.comparacionNeutral}>Sin cambios respecto a tu carta actual</span>
            )}
          </div>
        )}

        {/* ── Banner de revisión ─────────────────────────────── */}
        {revision?.estado === 'pendiente' && (
          <div className={`${simStyles.revisionBanner} ${simStyles.revisionBannerPendiente}`}>
            <span className={simStyles.revisionEyebrow}>En revisión con el consultor</span>
            <p className={simStyles.revisionTitle}>Borrador enviado — edición bloqueada</p>
            <p className={simStyles.revisionSub}>Recibirás el feedback por aquí en cuanto el consultor responda.</p>
            {revision.mensaje_restaurante && (
              <p className={simStyles.revisionSub} style={{ fontStyle: 'italic', marginTop: 2 }}>
                Tu nota: {revision.mensaje_restaurante}
              </p>
            )}
          </div>
        )}
        {revision?.estado === 'revisado' && !revisionDismissed && (
          <div className={`${simStyles.revisionBanner} ${simStyles.revisionBannerRevisado}`}>
            <span className={`${simStyles.revisionEyebrow} ${simStyles.revisionEyebrowRevisado}`}>
              Feedback del consultor
            </span>
            {revision.respuesta_consultor && (
              <div className={simStyles.revisionRespuesta}>{revision.respuesta_consultor}</div>
            )}
            <div className={simStyles.revisionActions}>
              <button
                type="button"
                className={simStyles.accionBtn}
                onClick={() => { setMensajeRevision(''); setModalEnviarRevision(true) }}
              >
                Enviar nueva revisión
              </button>
              <button
                type="button"
                className={simStyles.accionBtn}
                style={{ color: 'var(--cv-text-muted)', borderColor: '#e0d4bc' }}
                onClick={() => setRevisionDismissed(true)}
              >
                Descartar
              </button>
            </div>
          </div>
        )}

        {/* ── Sub-navegación de vistas ─────────────────────── */}
        <div className={styles.tabsNav}>
          <button
            type="button"
            className={`${styles.tabPill} ${activeTab === 'tabla' ? styles.tabPillActive : ''}`}
            onClick={() => setActiveTab('tabla')}
          >
            Tabla
          </button>
          <button
            type="button"
            className={`${styles.tabPill} ${activeTab === 'impacto' ? styles.tabPillActive : ''}`}
            onClick={() => setActiveTab('impacto')}
          >
            Impacto en platos
          </button>
          <button
            type="button"
            className={`${styles.tabPill} ${activeTab === 'proveedores' ? styles.tabPillActive : ''}`}
            onClick={() => setActiveTab('proveedores')}
          >
            Proveedores
          </button>
        </div>

        {/* ── Tab: Tabla ────────────────────────────────────── */}
        {activeTab === 'tabla' && (lineas.length === 0 ? (
          <section className={styles.empty}>
            <p>No hay ninguna referencia en el simulador todavía.</p>
            <p>
              Los vinos activos de tu carta aparecerán aquí automáticamente la primera vez que cargues el simulador.
              Abre el <strong>Catálogo del consultor</strong> en Bodega y pulsa <strong>+ Simular</strong> en cualquier referencia para añadir novedades al borrador.
            </p>
          </section>
        ) : (
          <>
            {/* ── Barra búsqueda + toggle retirados ───────────── */}
            <div className={simStyles.tablaToolbar}>
              <input
                className={simStyles.tablaSearch}
                placeholder="Buscar vino, bodega, tipo, zona…"
                value={busquedaTabla}
                onChange={e => { setBusquedaTabla(e.target.value); setPaginaTabla(1) }}
              />
              {busquedaTabla && (
                <span className={simStyles.tablaSearchCount}>
                  {lineasFiltradas.length} resultado{lineasFiltradas.length !== 1 ? 's' : ''}
                </span>
              )}
              {resumen.retirados > 0 && (
                <button
                  type="button"
                  className={`${simStyles.toggleRetirados} ${mostrarRetirados ? simStyles.toggleRetiradosActivo : ''}`}
                  onClick={() => { setMostrarRetirados(v => !v); setPaginaTabla(1) }}
                >
                  {mostrarRetirados ? 'Ocultar retirados' : `Mostrar retirados (${resumen.retirados})`}
                </button>
              )}
              <button
                type="button"
                className={`${simStyles.historialBtn} ${vistaSimple ? simStyles.toggleRetiradosActivo : ''}`}
                onClick={() => setVistaSimple(v => !v)}
                title={vistaSimple ? 'Mostrar todas las columnas' : 'Vista compacta: oculta Tipo y Coste'}
              >
                {vistaSimple ? 'Vista completa' : 'Vista simple'}
              </button>
              <button
                type="button"
                className={simStyles.historialBtn}
                onClick={cargarHistorial}
                title="Ver historial de cartas publicadas"
              >
                Historial
              </button>
            </div>

          {/* ── Barra de acciones en lote ───────────────────── */}
            {selFilas.size > 0 && (
              <div className={simStyles.loteBar}>
                <span className={simStyles.loteBarCount}>{selFilas.size} seleccionado{selFilas.size !== 1 ? 's' : ''}</span>
                <button
                  type="button"
                  className={`${simStyles.accionBtn} ${simStyles.accionBtnDanger}`}
                  disabled={quitandoLote || isBlocked}
                  onClick={() => selFilas.size > 5 ? setConfirmarQuitarLote(true) : quitarSeleccionados()}
                >
                  {quitandoLote ? 'Quitando…' : 'Quitar seleccionados'}
                </button>
                <button
                  type="button"
                  className={simStyles.accionBtn}
                  style={{ color: 'var(--cv-text-muted)' }}
                  onClick={() => setSelFilas(new Set())}
                >
                  Cancelar
                </button>
              </div>
            )}

          <div className={simStyles.tableWrap}>
            <table className={simStyles.table}>
              <thead>
                <tr>
                  <th className={simStyles.thCheck}>
                    <input
                      type="checkbox"
                      title="Seleccionar todo en página"
                      checked={lineasPagina.length > 0 && lineasPagina.every(l => selFilas.has(l.id))}
                      onChange={e => setSelFilas(prev => {
                        const next = new Set(prev)
                        lineasPagina.forEach(l => e.target.checked ? next.add(l.id) : next.delete(l.id))
                        return next
                      })}
                    />
                  </th>
                  <th className={`${simStyles.thVino} ${simStyles.thSortable}`} onClick={() => toggleOrden('nombre')}>Vino{icono('nombre')}</th>
                  {!vistaSimple && <th className={simStyles.thSortable} onClick={() => toggleOrden('tipo')}>Tipo{icono('tipo')}</th>}
                  <th className={simStyles.thSortable} onClick={() => toggleOrden('region')}>D.O. / Zona{icono('region')}</th>
                  {!vistaSimple && <th className={simStyles.thSortable} onClick={() => toggleOrden('anada')}>Añada{icono('anada')}</th>}
                  <th className={`${simStyles.thNum} ${simStyles.thSortable}`} onClick={() => toggleOrden('precio_botella')}>PVP bot. €{icono('precio_botella')}</th>
                  {hayBotSug && !vistaSimple && <th className={`${simStyles.thNum} ${simStyles.thSugerido} ${simStyles.thSortable}`} onClick={() => toggleOrden('pvp_recomendado_catalogo')} title="Precio botella sugerido por el catálogo">Bot. sug.{icono('pvp_recomendado_catalogo')}</th>}
                  {!vistaSimple && <th className={`${simStyles.thNum} ${simStyles.thSortable}`} onClick={() => toggleOrden('precio_copa')}>PVP copa €{icono('precio_copa')}</th>}
                  {hayCopaSug && !vistaSimple && <th className={`${simStyles.thNum} ${simStyles.thSugerido} ${simStyles.thSortable}`} onClick={() => toggleOrden('pvp_copa_catalogo')} title="Precio copa sugerido por el catálogo">Copa sug.{icono('pvp_copa_catalogo')}</th>}
                  {!vistaSimple && <th className={`${simStyles.thNum} ${simStyles.thSortable}`} onClick={() => toggleOrden('coste_compra')}>Coste €{icono('coste_compra')}</th>}
                  <th className={`${simStyles.thNum} ${simStyles.thSortable}`} onClick={() => toggleOrden('margen')}>Mrg. bot. %{icono('margen')}</th>
                  {!vistaSimple && <th className={`${simStyles.thNum} ${simStyles.thSortable}`} onClick={() => toggleOrden('margen_copa')}>Mrg. copa %{icono('margen_copa')}</th>}
                  {!vistaSimple && <th>Proveedor seleccionado</th>}
                  <th className={simStyles.thEstado}>Estado</th>
                  <th className={simStyles.thAccionWide}>Acción</th>
                </tr>
              </thead>
              <tbody>
                {lineasPagina.map(linea => {
                  const mrg = margenBotella(linea.precio_botella, linea.coste_compra, economicSettings)
                  const grupo = grupoDeLinea(linea)
                  const ofertaSeleccionada = ofertaGrupo(grupo, linea.catalogo_vino_id)
                  const ofertaBarata = ofertaMasBarata(grupo)
                  const costeSeleccionado = costePorBotella(ofertaSeleccionada) ?? (Number(linea.coste_compra) > 0 ? Number(linea.coste_compra) : null)
                  const costeMejor = costePorBotella(ofertaBarata)
                  const diferenciaMejor = costeSeleccionado !== null && costeMejor !== null
                    ? Math.max(0, costeSeleccionado - costeMejor)
                    : 0
                  const proveedorSeleccionado = ofertaSeleccionada?.proveedor?.nombre || linea.proveedor_nombre || 'Sin proveedor'
                  const isFuera    = linea.estado === 'fuera'
                  const isNuevo    = linea.estado === 'nuevo'
                  const esSustituto = isNuevo && !!linea.sustituye_a
                  const busy = guardando === linea.id
                  return (
                    <tr
                      key={linea.id}
                      className={[
                        isFuera      ? simStyles.rowFuera    : '',
                        esSustituto  ? simStyles.rowSustituto : isNuevo ? simStyles.rowNuevo : '',
                        selFilas.has(linea.id) ? simStyles.rowSelected : '',
                      ].filter(Boolean).join(' ')}
                    >
                      {/* Checkbox de selección */}
                      <td className={simStyles.tdCheck}>
                        <input
                          type="checkbox"
                          checked={selFilas.has(linea.id)}
                          onChange={e => setSelFilas(prev => {
                            const next = new Set(prev)
                            e.target.checked ? next.add(linea.id) : next.delete(linea.id)
                            return next
                          })}
                        />
                      </td>
                      {/* Nombre + bodega */}
                      <td className={simStyles.tdNombre}>
                        <div className={simStyles.nombreWrap}>
                          {esSustituto && (
                            <span className={simStyles.sustitutoIndicador}>↳ Sustituye a</span>
                          )}
                          <span className={isFuera ? simStyles.tachado : ''}>{linea.nombre}</span>
                          {linea.bodega && <span className={simStyles.bodega}>{linea.bodega}</span>}
                          {vistaSimple && (linea.tipo || linea.anada) && (
                            <span className={simStyles.bodega}>{[linea.tipo, linea.anada].filter(Boolean).join(' · ')}</span>
                          )}
                          {linea.origen?.startsWith('sugerido') && (
                            <span className={simStyles.origenAuto}>✦ Auto</span>
                          )}
                        </div>
                      </td>

                      {!vistaSimple && <td className={simStyles.tdTipo}>{linea.tipo || '—'}</td>}
                      <td className={simStyles.tdZona}>{linea.region || '—'}</td>
                      {!vistaSimple && <td className={simStyles.tdAnada}>{linea.anada || '—'}</td>}

                      {/* PVP bot. € — pill si pendiente, editable si ya tiene precio */}
                      {(() => {
                        const pendienteBot = !linea.precio_botella && !!linea.catalogo_vino_id
                        if (pendienteBot) {
                          return (
                            <td className={simStyles.tdNum}>
                              <button type="button" className={simStyles.tdPorCopaPill}
                                      disabled={isBlocked}
                                      onClick={() => setCopaDecision({ linea, tipo: 'botella' })}>
                                Fijar precio
                              </button>
                            </td>
                          )
                        }
                        const campo = 'precio_botella'
                        const editando = inlineEdit?.id === linea.id && inlineEdit?.campo === campo
                        return (
                          <td className={`${simStyles.tdNum} ${simStyles.tdEditable} ${simStyles.tdPrecioBot}`}
                              title="Pulsa para editar"
                              onClick={() => !editando && !isBlocked && startInline(linea, campo)}>
                            {editando ? (
                              <input autoFocus className={simStyles.inlineInput} type="number" min="0" step="0.5"
                                value={inlineEdit.valor}
                                onChange={e => setInlineEdit({ ...inlineEdit, valor: e.target.value })}
                                onBlur={saveInline}
                                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); saveInline() } if (e.key === 'Escape') setInlineEdit(null) }}
                              />
                            ) : eur(linea[campo])}
                          </td>
                        )
                      })()}

                      {/* Bot. sug. — referencia del catálogo, solo lectura */}
                      {hayBotSug && !vistaSimple && (
                        <td className={simStyles.tdSugerido}>
                          {linea.pvp_recomendado_catalogo ? eur(linea.pvp_recomendado_catalogo) : '—'}
                        </td>
                      )}

                      {/* PVP copa € — comportamiento condicional según ofrecido_por_copa */}
                      {!vistaSimple && (() => {
                        const pendiente = linea.ofrecido_por_copa === null && !!linea.catalogo_vino_id && !linea.precio_copa
                        const noSirve   = linea.ofrecido_por_copa === false
                        if (pendiente) {
                          return (
                            <td className={simStyles.tdNum}>
                              <button type="button" className={simStyles.tdPorCopaPill}
                                      disabled={isBlocked}
                                      onClick={() => setCopaDecision({ linea, step: 1, tipo: 'copa' })}>
                                ¿Por copa?
                              </button>
                            </td>
                          )
                        }
                        if (noSirve) {
                          return (
                            <td className={`${simStyles.tdNum} ${simStyles.tdNoSirve}`}
                                title="Pulsa para cambiar la decisión"
                                onClick={() => !isBlocked && setCopaDecision({ linea, step: 1, tipo: 'copa' })}>
                              No por copa
                            </td>
                          )
                        }
                        const campo = 'precio_copa'
                        const editando = inlineEdit?.id === linea.id && inlineEdit?.campo === campo
                        return (
                          <td className={`${simStyles.tdNum} ${simStyles.tdPrecioCopa}`}>
                            {editando ? (
                              <input autoFocus className={simStyles.inlineInput} type="number" min="0" step="0.5"
                                value={inlineEdit.valor}
                                onChange={e => setInlineEdit({ ...inlineEdit, valor: e.target.value })}
                                onBlur={saveInline}
                                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); saveInline() } if (e.key === 'Escape') setInlineEdit(null) }}
                              />
                            ) : (
                              <button type="button"
                                      className={simStyles.tdEditable}
                                      style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer' }}
                                      disabled={isBlocked}
                                      onClick={e => {
                                        if (copaPopover?.id === linea.id) { setCopaPopover(null); return }
                                        const rect = e.currentTarget.getBoundingClientRect()
                                        setCopaPopover({ id: linea.id, linea, top: rect.bottom + 4, right: window.innerWidth - rect.right })
                                      }}>
                                {eur(linea[campo])}
                              </button>
                            )}
                          </td>
                        )
                      })()}

                      {/* Copa sug. — referencia del catálogo, solo lectura */}
                      {hayCopaSug && !vistaSimple && (
                        <td className={simStyles.tdSugerido}>
                          {linea.pvp_copa_catalogo ? eur(linea.pvp_copa_catalogo) : '—'}
                        </td>
                      )}

                      {/* Coste € — editable */}
                      {!vistaSimple && (() => {
                        const campo = 'coste_compra'
                        const editando = inlineEdit?.id === linea.id && inlineEdit?.campo === campo
                        return (
                          <td className={`${simStyles.tdNum} ${simStyles.tdEditable} ${simStyles.tdCoste}`}
                              title="Pulsa para editar"
                              onClick={() => !editando && !isBlocked && startInline(linea, campo)}>
                            {editando ? (
                              <input autoFocus className={simStyles.inlineInput} type="number" min="0" step="0.5"
                                value={inlineEdit.valor}
                                onChange={e => setInlineEdit({ ...inlineEdit, valor: e.target.value })}
                                onBlur={saveInline}
                                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); saveInline() } if (e.key === 'Escape') setInlineEdit(null) }}
                              />
                            ) : eur(linea[campo])}
                          </td>
                        )
                      })()}

                      {/* Margen botella */}
                      <td className={`${simStyles.tdNum} ${simStyles.tdMrg}`}>
                        {mrg !== null ? (
                          <span style={mrg >= 65 ? { color: 'var(--cv-green)' } : mrg < 55 ? { color: 'var(--cv-red)' } : {}}>
                            {mrg} %
                          </span>
                        ) : '—'}
                      </td>

                      {/* Margen copa */}
                      {!vistaSimple && (() => {
                        const mrgCopa = (linea.ofrecido_por_copa === true && linea.precio_copa && linea.coste_compra)
                          ? Math.round(margenCopaPct(linea.precio_copa, linea.coste_compra, economicSettings))
                          : null
                        return (
                          <td className={`${simStyles.tdNum} ${simStyles.tdMrgCopa}`}>
                            {mrgCopa !== null ? (
                              <span style={mrgCopa >= 65 ? { color: 'var(--cv-green)' } : mrgCopa < 55 ? { color: 'var(--cv-red)' } : {}}>
                                {mrgCopa} %
                              </span>
                            ) : '—'}
                          </td>
                        )
                      })()}

                      {/* Proveedor seleccionado + comparación de ofertas */}
                      {!vistaSimple && <td className={simStyles.tdProveedor}>
                        <span className={simStyles.proveedorSeleccionado}>{proveedorSeleccionado}</span>
                        {grupo && grupo.numeroProveedores > 1 && (
                          <button
                            type="button"
                            className={simStyles.compararBtn}
                            onClick={() => setCompararLineaId(linea.id)}
                          >
                            {grupo.numeroProveedores} proveedores · ver comparación
                          </button>
                        )}
                        {diferenciaMejor > 0.009 && (
                          <>
                            <span className={simStyles.precioMejorHint}>
                              Hay una opción {eur(diferenciaMejor)} más barata
                            </span>
                            <button
                              type="button"
                              className={simStyles.mejorPrecioBtn}
                              disabled={busy || isBlocked || !ofertaBarata}
                              onClick={() => handleCambiarOferta(linea, ofertaBarata)}
                            >
                              {busy ? 'Guardando…' : 'Usar mejor precio'}
                            </button>
                          </>
                        )}
                      </td>}

                      {/* Badge de estado */}
                      <td className={simStyles.tdEstado}>
                        <span className={`${simStyles.badge} ${simStyles[`badge_${linea.estado}`]}`}>
                          {ESTADO_LABEL[linea.estado]}
                        </span>
                      </td>

                      {/* Acción: Quitar / Restaurar / Sustituir + Platos */}
                      <td className={simStyles.tdAccion}>
                        {isFuera ? (
                          <div className={simStyles.accionGroup}>
                            <button
                              type="button"
                              className={simStyles.accionBtn}
                              disabled={busy || isBlocked}
                              onClick={() => cambiarEstado(linea, 'actual')}
                            >
                              Restaurar
                            </button>
                            <button
                              type="button"
                              className={simStyles.accionLink}
                              onClick={() => { setMaridajeVinoId(linea.id); cargarPlatosMaridaje().catch(() => setPlatosMaridaje([])) }}
                            >
                              Platos
                            </button>
                          </div>
                        ) : isNuevo ? (
                          <div className={simStyles.accionGroup}>
                            <button
                              type="button"
                              className={simStyles.accionLinkDanger}
                              disabled={busy || isBlocked}
                              onClick={() => eliminarNuevo(linea)}
                            >
                              Quitar
                            </button>
                            <button
                              type="button"
                              className={simStyles.accionLink}
                              onClick={() => { setMaridajeVinoId(linea.id); cargarPlatosMaridaje().catch(() => setPlatosMaridaje([])) }}
                            >
                              Platos
                            </button>
                          </div>
                        ) : (
                          <div className={simStyles.accionGroup}>
                            <button
                              type="button"
                              className={simStyles.accionLinkDanger}
                              disabled={busy || isBlocked}
                              onClick={() => cambiarEstado(linea, 'fuera')}
                            >
                              Quitar
                            </button>
                            {tieneCatalogoConsultor && (
                              <button
                                type="button"
                                className={simStyles.accionBtn}
                                disabled={busy || isBlocked}
                                onClick={() => abrirSustituir(linea)}
                              >
                                Sustituir
                              </button>
                            )}
                            <button
                              type="button"
                              className={simStyles.accionLink}
                              onClick={() => { setMaridajeVinoId(linea.id); cargarPlatosMaridaje().catch(() => setPlatosMaridaje([])) }}
                            >
                              Platos
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

            {/* ── Paginación ──────────────────────────────────── */}
            {totalPaginas > 1 && (
              <div className={simStyles.paginacion}>
                <button
                  type="button"
                  className={simStyles.paginacionBtn}
                  disabled={paginaActual === 1}
                  onClick={() => setPaginaTabla(p => Math.max(1, p - 1))}
                >
                  ←
                </button>
                <span className={simStyles.paginacionInfo}>
                  {paginaActual} / {totalPaginas} · {lineasFiltradas.length} ref.
                </span>
                <button
                  type="button"
                  className={simStyles.paginacionBtn}
                  disabled={paginaActual === totalPaginas}
                  onClick={() => setPaginaTabla(p => Math.min(totalPaginas, p + 1))}
                >
                  →
                </button>
                <select
                  className={simStyles.paginacionSelect}
                  value={porPaginaTabla}
                  onChange={e => { setPorPaginaTabla(Number(e.target.value)); setPaginaTabla(1) }}
                >
                  {[10, 25, 50].map(n => <option key={n} value={n}>{n} por página</option>)}
                </select>
              </div>
            )}
          </>
        ))}

        {/* ── Proyección (solo en vista Tabla) ──────────────── */}
        {activeTab === 'tabla' && (
          <div className={simStyles.proyeccion}>
            <span>Inversión estimada</span>
            {proyeccion ? (
              <>
                <span className={simStyles.proyeccionTotal}>{eur(proyeccion.total)}</span>
                <span className={simStyles.proyeccionNota}>
                  · estimado a 6 uds/referencia
                  {proyeccion.sinCoste > 0 && ` · ${proyeccion.sinCoste} ref. sin coste no incluidas`}
                </span>
              </>
            ) : (
              <span className={simStyles.proyeccionNota}>— Sin vinos nuevos en el borrador</span>
            )}
          </div>
        )}

        {/* ── Tab: Impacto en platos ────────────────────────── */}
        {activeTab === 'impacto' && token && (
          <ImpactoPlatosPanel
            lineas={lineas}
            restauranteId={restaurante?.id}
            token={token}
          />
        )}

        {/* ── Tab: Proveedores (Concentración + Pedidos) ───── */}
        {activeTab === 'proveedores' && token && (
          <ProveedoresTab
            lineas={lineas}
            restauranteId={restaurante?.id}
            token={token}
          />
        )}

        {/* ── Toast de éxito ────────────────────────────────── */}
        {successMsg && (
          <div className={styles.inlineToast} role="status" style={{ marginTop: 12, borderColor: 'var(--cv-green)', color: 'var(--cv-green)' }}>
            {successMsg}
            <button type="button" onClick={() => setSuccessMsg('')} aria-label="Cerrar aviso">Cerrar</button>
          </div>
        )}

        {/* ── Toast de error ────────────────────────────────── */}
        {errorMsg && (
          <div className={styles.inlineToast} role="alert" style={{ marginTop: 12 }}>
            {errorMsg}
            <button type="button" onClick={() => setErrorMsg('')} aria-label="Cerrar aviso">Cerrar</button>
          </div>
        )}

        {/* ── Modal historial de cartas publicadas ─────────── */}
        <ResponsiveOverlay
          open={mostrarHistorial}
          onClose={() => setMostrarHistorial(false)}
          size="modal"
          eyebrow="Simulador"
          title="Historial de cartas publicadas"
          description="Cada vez que publicas se guarda una instantánea. Puedes restaurar cualquier versión como borrador para revisarla antes de volver a publicar."
        >
          {historial === null ? (
            <div className={simStyles.sustituirVacio}>Cargando historial…</div>
          ) : historial.length === 0 ? (
            <div className={simStyles.sustituirVacio}>
              Aún no hay cartas publicadas. El historial se guardará a partir de la próxima publicación.
            </div>
          ) : (
            <div className={simStyles.historialLista}>
              {historial.map(snap => (
                <div key={snap.id} className={simStyles.historialItem}>
                  <div className={simStyles.historialItemInfo}>
                    <div className={simStyles.historialItemFecha}>
                      {new Date(snap.published_at).toLocaleString('es-ES', {
                        day: '2-digit', month: 'short', year: 'numeric',
                        hour: '2-digit', minute: '2-digit',
                      })}
                    </div>
                    <div className={simStyles.historialItemMeta}>
                      {snap.total_vinos} referencia{snap.total_vinos !== 1 ? 's' : ''}
                      {snap.published_by ? ` · ${snap.published_by}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={simStyles.accionBtn}
                    disabled={restaurandoHistorial === snap.id}
                    onClick={() => restaurarSnapshot(snap.id)}
                  >
                    {restaurandoHistorial === snap.id ? 'Restaurando…' : 'Restaurar como borrador'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </ResponsiveOverlay>

        {/* ── Modal: enviar borrador al consultor ───────────── */}
        <ResponsiveOverlay
          open={modalEnviarRevision}
          onClose={() => !enviandoRevision && setModalEnviarRevision(false)}
          size="modal"
          eyebrow="Consultor"
          title="Enviar borrador al consultor"
          description="El consultor revisará tu borrador y te enviará feedback personalizado."
        >
          <textarea
            className={simStyles.revisionModalTextarea}
            rows={4}
            placeholder="(Opcional) Añade una nota o pregunta al consultor…"
            value={mensajeRevision}
            onChange={e => setMensajeRevision(e.target.value)}
            maxLength={2000}
            disabled={enviandoRevision}
          />
          <p className={simStyles.revisionModalHint}>
            Mientras la revisión esté pendiente no podrás editar ni publicar el borrador.
          </p>
          <div className={simStyles.revisionModalActions}>
            <button
              type="button"
              className={simStyles.accionBtn}
              disabled={enviandoRevision}
              onClick={() => setModalEnviarRevision(false)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className={styles.primary}
              disabled={enviandoRevision}
              onClick={enviarRevision}
            >
              {enviandoRevision ? 'Enviando…' : 'Enviar borrador'}
            </button>
          </div>
        </ResponsiveOverlay>

        {/* ── Modal selector "Sustituir por..." ────────────── */}
        <ResponsiveOverlay
          open={!!sustituyendoId}
          onClose={() => setSustituyendoId(null)}
          size="modal"
          eyebrow="Simulador"
          title="Sustituir por..."
          description="Elige el vino del catálogo que reemplazará al seleccionado. El vino actual quedará marcado como retirado."
        >
          <input
            className={simStyles.sustituirSearch}
            placeholder="Buscar por nombre, bodega, tipo, zona…"
            value={busquedaSustituir}
            onChange={e => setBusquedaSustituir(e.target.value)}
            autoFocus
          />
          {loadingCatalogoSustituir ? (
            <div className={simStyles.sustituirVacio}>Cargando catálogo…</div>
          ) : catalogoFiltradoSustituir.length === 0 ? (
            <div className={simStyles.sustituirVacio}>
              {busquedaSustituir ? 'Sin resultados para esa búsqueda.' : 'El catálogo del consultor está vacío.'}
            </div>
          ) : (
            <div className={simStyles.sustituirLista}>
              {catalogoFiltradoSustituir.map(grupo => (
                <CatalogoGrupoItem
                  key={grupo.key}
                  grupo={grupo}
                  mode="substitute"
                  expanded={gruposAbiertos.has(`sustituir:${grupo.key}`)}
                  alreadyInDraft={grupoYaEnBorrador(grupo)}
                  onToggle={key => setGruposAbiertos(prev => {
                    const next = new Set(prev)
                    const groupKey = `sustituir:${key}`
                    next.has(groupKey) ? next.delete(groupKey) : next.add(groupKey)
                    return next
                  })}
                  onToggleSelected={() => {}}
                  onChoose={handleSustituir}
                />
              ))}
            </div>
          )}
        </ResponsiveOverlay>

        {/* ── Modal: añadir del catálogo ───────────────────────── */}
        <ResponsiveOverlay
          open={modalAnadirCatalogo}
          onClose={() => { setModalAnadirCatalogo(false); setSelAnadir(new Set()) }}
          size="modal"
          eyebrow="Simulador"
          title="Añadir del catálogo"
          description="Selecciona uno o varios vinos del catálogo del consultor."
        >
          <input
            className={simStyles.sustituirSearch}
            placeholder="Buscar por nombre, bodega, tipo, zona…"
            value={busquedaAnadir}
            onChange={e => setBusquedaAnadir(e.target.value)}
            autoFocus
          />
          {loadingCatalogoSustituir ? (
            <div className={simStyles.sustituirVacio}>Cargando catálogo…</div>
          ) : catalogoFiltradoAnadir.length === 0 ? (
            <div className={simStyles.sustituirVacio}>
              {busquedaAnadir ? 'Sin resultados para esa búsqueda.' : 'El catálogo del consultor está vacío.'}
            </div>
          ) : (
            <div className={simStyles.sustituirLista}>
              {catalogoFiltradoAnadir.map(grupo => (
                <CatalogoGrupoItem
                  key={grupo.key}
                  grupo={grupo}
                  mode="add"
                  expanded={gruposAbiertos.has(`anadir:${grupo.key}`)}
                  selected={selAnadir.has(grupo.key)}
                  alreadyInDraft={grupoYaEnBorrador(grupo)}
                  onToggle={key => setGruposAbiertos(prev => {
                    const next = new Set(prev)
                    const groupKey = `anadir:${key}`
                    next.has(groupKey) ? next.delete(groupKey) : next.add(groupKey)
                    return next
                  })}
                  onToggleSelected={item => setSelAnadir(prev => {
                    const next = new Set(prev)
                    next.has(item.key) ? next.delete(item.key) : next.add(item.key)
                    return next
                  })}
                  onChoose={handleAnadirDesdeCatalogo}
                />
              ))}
            </div>
          )}
          {selAnadir.size > 0 && (
            <div className={simStyles.anadirLoteFooter}>
              <button
                type="button"
                className={styles.primary}
                disabled={anadiendoLote}
                onClick={handleAnadirLoteDesdeCatalogo}
              >
                {anadiendoLote ? 'Añadiendo…' : `Añadir ${selAnadir.size} vino${selAnadir.size !== 1 ? 's' : ''}`}
              </button>
            </div>
          )}
        </ResponsiveOverlay>

        {/* ── Modal: comparación de ofertas ─────────────────────── */}
        <ResponsiveOverlay
          open={Boolean(compararLineaId)}
          onClose={() => setCompararLineaId(null)}
          size="modal"
          eyebrow="Proveedores"
          title="Comparar ofertas"
          description="La carta conserva una sola referencia. Elige otra oferta para actualizar el coste y el margen de esta misma línea."
        >
          {(() => {
            const linea = lineas.find(item => item.id === compararLineaId)
            const grupo = grupoDeLinea(linea)
            if (!linea || !grupo) return <div className={simStyles.sustituirVacio}>No hay ofertas alternativas disponibles.</div>
            return (
              <CatalogoGrupoItem
                grupo={grupo}
                mode="compare"
                expanded
                selectedOfferId={linea.catalogo_vino_id}
                alreadyInDraft={false}
                onToggle={() => {}}
                onToggleSelected={() => {}}
                onChoose={oferta => handleCambiarOferta(linea, oferta)}
              />
            )
          })()}
        </ResponsiveOverlay>

        {/* ── Modal: maridajes para un vino ─────────────────── */}
        <ResponsiveOverlay
          open={!!maridajeVinoId}
          onClose={() => setMaridajeVinoId(null)}
          size="modal"
          eyebrow="Maridaje"
          title="Platos compatibles"
        >
          {(() => {
            const linea = lineas.find(l => l.id === maridajeVinoId)
            if (!linea) return null
            if (cargandoPlatos) return <p className={simStyles.maridajeVacio}>Cargando platos…</p>
            if (!platosMaridaje?.length) return (
              <p className={simStyles.maridajeVacio}>
                {platosMaridaje === null ? 'Cargando platos…' : 'No hay platos en la carta de este restaurante.'}
              </p>
            )
            const resultados = computarPlatosVino(linea, platosMaridaje)
            if (!resultados.length) return (
              <p className={simStyles.maridajeVacio}>No se encontraron platos especialmente compatibles con este vino.</p>
            )
            return (
              <>
                <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--cv-text-muted)' }}>{linea.nombre}</p>
                <div className={simStyles.maridajeLista}>
                  {resultados.map(({ plato, motivo }) => (
                    <div key={plato.id} className={simStyles.maridajeItem}>
                      <p className={simStyles.maridajeItemNombre}>{plato.nombre}</p>
                      {plato.categoria && <p className={simStyles.maridajeItemMeta}>{plato.categoria}</p>}
                      {motivo && <p className={simStyles.maridajeMotivo}>{motivo}</p>}
                    </div>
                  ))}
                </div>
                <p className={simStyles.maridajeFuente}>Análisis de maridaje y afinidad</p>
              </>
            )
          })()}
        </ResponsiveOverlay>

        {/* ── Modal: sugerencias automáticas ───────────────────── */}
        <ResponsiveOverlay
          open={mostrarSugeridor}
          onClose={() => { if (!aplicandoSugerencias) { setMostrarSugeridor(false) } }}
          size="modal"
          eyebrow="Simulador"
          title="Propuesta automática"
          description="Selecciona las sugerencias que quieres incorporar al borrador."
        >
          {sugerenciasError ? (
            <div className={simStyles.sugerenciasVacio}>
              <p>No se pudo calcular las sugerencias (tiempo de espera agotado o error de red).</p>
              <button
                type="button"
                className={simStyles.accionBtn}
                style={{ marginTop: 12 }}
                onClick={abrirSugerencias}
              >
                Reintentar
              </button>
            </div>
          ) : sugerencias === null ? (
            <p className={simStyles.maridajeVacio}>Analizando carta y catálogo…</p>
          ) : sugerencias.anadir.length === 0 && sugerencias.sustituir.length === 0 && !sugerencias.secundario?.length ? (
            <div className={simStyles.sugerenciasVacio}>
              {catalogoSustituir?.length === 0
                ? 'El catálogo del consultor está vacío. Añade vinos al catálogo para poder generar sugerencias automáticas.'
                : sugerencias.todosCubiertos
                  ? 'Todos los platos tienen al menos un vino compatible en el borrador. No se detectan huecos de maridaje.'
                  : 'No se han encontrado vinos en el catálogo que cubran los platos sin cobertura de maridaje.'}
            </div>
          ) : (
            <>
              {sugerencias.anadir.length > 0 && (
                <div className={simStyles.sugerenciasSeccion}>
                  <p className={simStyles.sugerenciasEyebrow}>
                    Añadir al borrador ({sugerencias.anadir.length})
                  </p>
                  {sugerencias.anadir.length <= 2 && sugerencias.platosObjetivo !== undefined && (
                    <p className={simStyles.sugerenciasNota}>
                      {sugerencias.nivelDos
                        ? `Todos tus platos tienen algún vino. ${sugerencias.anadir.length === 1 ? 'Esta sugerencia amplía' : 'Estas sugerencias amplían'} la cobertura de ${sugerencias.platosObjetivo} plato${sugerencias.platosObjetivo !== 1 ? 's' : ''} con poca oferta.`
                        : sugerencias.platosObjetivo === 1
                          ? 'Solo hay 1 plato sin vino asignado en tu menú — de ahí la sugerencia mínima. Añade más platos para obtener más candidatos.'
                          : `${sugerencias.platosObjetivo} platos sin vino asignado cubiertos con ${sugerencias.anadir.length === 1 ? '1 referencia' : `${sugerencias.anadir.length} referencias`}. Añade más platos para obtener más candidatos.`}
                    </p>
                  )}
                  {sugerencias.anadir.map(s => (
                    <label key={s.key} className={simStyles.sugerenciaItem}>
                      <input
                        type="checkbox"
                        checked={selSugerencias.has(s.key)}
                        onChange={e => setSelSugerencias(prev => {
                          const next = new Set(prev)
                          e.target.checked ? next.add(s.key) : next.delete(s.key)
                          return next
                        })}
                      />
                      <div className={simStyles.sugerenciaInfo}>
                        <div className={simStyles.sugerenciaNombre}>{s.vino.nombre}</div>
                        <div className={simStyles.sugerenciaMeta}>
                          {[s.vino.bodega, s.vino.tipo, s.vino.region].filter(Boolean).join(' · ')}
                          {Number(s.vino.pvp_recomendado) > 0 ? ` · ${eur(s.vino.pvp_recomendado)}` : ''}
                        </div>
                        <div className={simStyles.sugerenciaRazon}>{s.razon}</div>
                      </div>
                    </label>
                  ))}
                </div>
              )}

              {sugerencias.sustituir.length > 0 && (
                <div className={simStyles.sugerenciasSeccion}>
                  <p className={`${simStyles.sugerenciasEyebrow} ${simStyles.sugerenciasEyebrowOrange}`}>
                    Sustituir — margen bajo o sin coste ({sugerencias.sustituir.length})
                  </p>
                  {sugerencias.sustituir.map(s => (
                    <label key={s.key} className={simStyles.sugerenciaItem}>
                      <input
                        type="checkbox"
                        checked={selSugerencias.has(s.key)}
                        onChange={e => setSelSugerencias(prev => {
                          const next = new Set(prev)
                          e.target.checked ? next.add(s.key) : next.delete(s.key)
                          return next
                        })}
                      />
                      <div className={simStyles.sugerenciaInfo}>
                        <div className={simStyles.sugerenciaReemplaza}>
                          Reemplaza: {s.lineaActual.nombre}
                          <span className={simStyles.sugerenciaReemplazaMeta}> · {s.razon}</span>
                        </div>
                        <div className={simStyles.sugerenciaNombre}>{s.vino.nombre}</div>
                        <div className={simStyles.sugerenciaMeta}>
                          {[s.vino.bodega, s.vino.tipo, s.vino.region].filter(Boolean).join(' · ')}
                          {Number(s.vino.pvp_recomendado) > 0 ? ` · ${eur(s.vino.pvp_recomendado)}` : ''}
                        </div>
                      </div>
                    </label>
                  ))}
                </div>
              )}

              {sugerencias.secundario?.length > 0 && (
                <div className={simStyles.sugerenciasSeccion}>
                  <p className={simStyles.sugerenciasEyebrow} style={{ opacity: 0.65 }}>
                    Diversidad de zonas — opcional ({sugerencias.secundario.length})
                  </p>
                  <p className={simStyles.sugerenciasNota}>
                    {sugerencias.todosCubiertos
                      ? 'Todos los platos tienen cobertura de maridaje. Estas referencias amplían la diversidad de D.O. en el borrador.'
                      : 'Vinos de zonas/D.O. no representadas en el borrador.'}
                  </p>
                  {sugerencias.secundario.map(s => (
                    <label key={s.key} className={simStyles.sugerenciaItem}>
                      <input
                        type="checkbox"
                        checked={selSugerencias.has(s.key)}
                        onChange={e => setSelSugerencias(prev => {
                          const next = new Set(prev)
                          e.target.checked ? next.add(s.key) : next.delete(s.key)
                          return next
                        })}
                      />
                      <div className={simStyles.sugerenciaInfo}>
                        <div className={simStyles.sugerenciaNombre}>{s.vino.nombre}</div>
                        <div className={simStyles.sugerenciaMeta}>
                          {[s.vino.bodega, s.vino.tipo, s.vino.region].filter(Boolean).join(' · ')}
                          {Number(s.vino.pvp_recomendado) > 0 ? ` · ${eur(s.vino.pvp_recomendado)}` : ''}
                        </div>
                        <div className={simStyles.sugerenciaRazon}>{s.razon}</div>
                      </div>
                    </label>
                  ))}
                </div>
              )}

              <div className={simStyles.sugerenciasFooter}>
                <button
                  type="button"
                  className={simStyles.accionBtn}
                  disabled={aplicandoSugerencias}
                  onClick={() => setMostrarSugeridor(false)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className={styles.primary}
                  disabled={aplicandoSugerencias || selSugerencias.size === 0}
                  onClick={aplicarSugerencias}
                >
                  {aplicandoSugerencias
                    ? 'Aplicando…'
                    : `Aplicar ${selSugerencias.size} sugerencia${selSugerencias.size === 1 ? '' : 's'}`}
                </button>
              </div>
            </>
          )}
        </ResponsiveOverlay>

        {/* ── Modal: briefing de sala ────────────────────────── */}
        <ResponsiveOverlay
          open={mostrarBriefing}
          onClose={() => setMostrarBriefing(false)}
          size="modal"
          eyebrow="Borrador"
          title="Briefing para sala"
          description="Cambios pendientes de publicar — para briefing antes de servicio."
        >
          {lineas.filter(l => l.estado === 'nuevo').length > 0 && (
            <div className={simStyles.briefingSection}>
              <p className={simStyles.briefingEyebrow}>Incorporaciones</p>
              {lineas.filter(l => l.estado === 'nuevo').map(v => {
                const compatibles = platosMaridaje ? computarPlatosVino(v, platosMaridaje, 3) : []
                return (
                  <div key={v.id} className={`${simStyles.briefingVinoCard} ${simStyles.briefingVinoNuevo}`}>
                    <p className={simStyles.briefingVinoNombre}>
                      {v.nombre}{v.anada ? ` ${v.anada}` : ''}
                    </p>
                    <p className={simStyles.briefingVinoMeta}>
                      {[v.bodega, v.tipo, v.region].filter(Boolean).join(' · ')}
                    </p>
                    {(Number(v.precio_copa) > 0 || Number(v.precio_botella) > 0) && (
                      <p className={simStyles.briefingVinoPrecio}>
                        {Number(v.precio_copa) > 0 ? `Copa ${eur(v.precio_copa)}` : ''}
                        {Number(v.precio_copa) > 0 && Number(v.precio_botella) > 0 ? ' · ' : ''}
                        {Number(v.precio_botella) > 0 ? `Bot. ${eur(v.precio_botella)}` : ''}
                      </p>
                    )}
                    {compatibles.length > 0 && (
                      <p className={simStyles.briefingPlatos}>
                        Marida con: {compatibles.map(c => c.plato.nombre).join(', ')}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {lineas.filter(l => l.estado === 'fuera').length > 0 && (
            <div className={simStyles.briefingSection}>
              <p className={`${simStyles.briefingEyebrow} ${simStyles.briefingEyebrowRed}`}>Se retiran</p>
              {lineas.filter(l => l.estado === 'fuera').map(v => (
                <div key={v.id} className={simStyles.briefingVinoCard}>
                  <p className={simStyles.briefingVinoNombre}>
                    {v.nombre}{v.anada ? ` ${v.anada}` : ''}
                  </p>
                  <p className={simStyles.briefingVinoMeta}>
                    {[v.bodega, v.tipo, v.region].filter(Boolean).join(' · ')}
                  </p>
                </div>
              ))}
            </div>
          )}

          <button
            type="button"
            className={simStyles.briefingPrintBtn}
            onClick={() => window.print()}
            title="Documento interno con decisiones por línea"
          >
            Imprimir briefing
          </button>
        </ResponsiveOverlay>

        {/* ── Modal: fijar precio botella / decisión copa ─────── */}
        {/* tipo='botella' → pantalla directa de precio (1 paso)  */}
        {/* tipo='copa'    → paso 1 Sí/No → paso 2 precio         */}
        <ResponsiveOverlay
          open={!!copaDecision}
          onClose={() => { setCopaDecision(null); setCopaPrecioManual('') }}
          size="modal"
          eyebrow="Simulador"
          title={
            copaDecision?.tipo === 'botella' ? 'Precio de botella'
            : copaDecision?.step === 1 ? '¿Vender por copa?'
            : 'Precio por copa'
          }
          description={copaDecision?.linea?.nombre}
        >
          {/* Copa paso 1: ¿Sí o no? */}
          {copaDecision?.tipo === 'copa' && copaDecision?.step === 1 && (
            <div className={simStyles.copaDecisionBtns}>
              <button
                type="button"
                className={`${simStyles.accionBtn} ${simStyles.accionBtnDanger}`}
                disabled={guardandoCopa}
                onClick={() => handleCopaDecision(false, null)}
              >
                No, no se sirve por copa
              </button>
              <button
                type="button"
                className={styles.primary}
                disabled={guardandoCopa}
                onClick={() => setCopaDecision(prev => ({ ...prev, step: 2 }))}
              >
                Sí, vendo por copa →
              </button>
            </div>
          )}

          {/* Pantalla de precio — compartida para botella (tipo=botella) y copa paso 2 */}
          {(copaDecision?.tipo === 'botella' || copaDecision?.step === 2) && (() => {
            const esBotella = copaDecision.tipo === 'botella'
            const precioSug = esBotella
              ? copaDecision.linea.pvp_recomendado_catalogo
              : copaDecision.linea.pvp_copa_catalogo
            const unidad = esBotella ? '€ / bot.' : '€ / copa'
            return (
              <>
                {Number(precioSug) > 0 && (
                  <>
                    <div className={simStyles.copaDecisionSugerido}>
                      <span className={simStyles.copaDecisionSugeridoLabel}>Precio sugerido del catálogo</span>
                      <span className={simStyles.copaDecisionSugeridoPrecio}>{eur(precioSug)}</span>
                    </div>
                    <button
                      type="button"
                      className={styles.primary}
                      style={{ width: '100%', marginBottom: 10 }}
                      disabled={guardandoCopa}
                      onClick={() => handleCopaDecision(true, precioSug)}
                    >
                      Usar sugerido ({eur(precioSug)})
                    </button>
                    <p className={simStyles.copaDecisionOr}>— o introduce un precio manual —</p>
                  </>
                )}
                <div className={simStyles.copaDecisionManualRow}>
                  <input
                    autoFocus
                    type="number"
                    min="0"
                    step="0.5"
                    className={simStyles.copaDecisionInput}
                    placeholder="0.00"
                    value={copaPrecioManual}
                    onChange={e => setCopaPrecioManual(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        const v = parseFloat(String(copaPrecioManual).replace(',', '.'))
                        if (!isNaN(v) && v > 0) handleCopaDecision(true, v)
                      }
                    }}
                  />
                  <span className={simStyles.copaDecisionInputUnit}>{unidad}</span>
                  <button
                    type="button"
                    className={styles.primary}
                    disabled={guardandoCopa || !copaPrecioManual || parseFloat(copaPrecioManual) <= 0}
                    onClick={() => {
                      const v = parseFloat(String(copaPrecioManual).replace(',', '.'))
                      if (!isNaN(v) && v > 0) handleCopaDecision(true, v)
                    }}
                  >
                    {guardandoCopa ? 'Guardando…' : 'Confirmar'}
                  </button>
                </div>
                {!esBotella && (
                  <div className={simStyles.copaDecisionVolver}>
                    <button
                      type="button"
                      className={simStyles.accionBtn}
                      onClick={() => setCopaDecision(prev => ({ ...prev, step: 1 }))}
                    >
                      ← Volver
                    </button>
                  </div>
                )}
              </>
            )
          })()}
        </ResponsiveOverlay>

        {/* ── Diálogo de confirmación: quitar en lote ──────── */}
        <ConfirmationDialog
          open={confirmarQuitarLote}
          onClose={() => setConfirmarQuitarLote(false)}
          onConfirm={quitarSeleccionados}
          title={`Quitar ${selFilas.size} referencias`}
          description={`Vas a quitar ${selFilas.size} vinos del borrador de una vez. Los vinos "Actual" pasarán a "Para retirar"; los "Nuevo" se eliminarán del borrador. ¿Continuar?`}
          confirmLabel="Quitar seleccionados"
          busy={quitandoLote}
        />

        {/* ── Diálogo de confirmación de publicación ────────── */}
        <ConfirmationDialog
          open={confirmPublicar}
          onClose={() => setConfirmPublicar(false)}
          onConfirm={publicar}
          title="Publicar como carta oficial"
          description="Esta acción actualizará tu carta oficial. No se puede deshacer."
          confirmLabel="Publicar carta"
          busy={publicando}
        >
          {avisosCalidad.length > 0 && (
            <div className={simStyles.publicarLista}>
              <p className={simStyles.publicarListaLabel}>Calidad de la carta</p>
              <ul className={simStyles.publicarListaItems}>
                {avisosCalidad.map(a => (
                  <li key={a.codigo} className={simStyles.publicarItem}>
                    <span className={simStyles.publicarItemSigil} aria-hidden="true">·</span>
                    <span>{a.texto}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {resumen.nuevos > 0 && (
            <div className={simStyles.publicarLista}>
              <p className={simStyles.publicarListaLabel}>Se añaden ({resumen.nuevos})</p>
              <ul className={simStyles.publicarListaItems}>
                {lineas.filter(l => l.estado === 'nuevo').slice(0, 8).map(l => (
                  <li key={l.id} className={simStyles.publicarItem}>
                    <span className={simStyles.publicarItemSigil} style={{ color: 'var(--cv-green)' }}>+</span>
                    <span>{l.nombre}</span>
                    {l.bodega && <span className={simStyles.publicarItemBodega}>{l.bodega}</span>}
                  </li>
                ))}
                {resumen.nuevos > 8 && (
                  <li className={simStyles.publicarMas}>…y {resumen.nuevos - 8} más</li>
                )}
              </ul>
            </div>
          )}
          {resumen.retirados > 0 && (
            <div className={simStyles.publicarLista}>
              <p className={simStyles.publicarListaLabel}>Se retiran ({resumen.retirados})</p>
              <ul className={simStyles.publicarListaItems}>
                {lineas.filter(l => l.estado === 'fuera').slice(0, 8).map(l => (
                  <li key={l.id} className={simStyles.publicarItem}>
                    <span className={simStyles.publicarItemSigil} style={{ color: 'var(--cv-red)' }}>−</span>
                    <span>{l.nombre}</span>
                    {l.bodega && <span className={simStyles.publicarItemBodega}>{l.bodega}</span>}
                  </li>
                ))}
                {resumen.retirados > 8 && (
                  <li className={simStyles.publicarMas}>…y {resumen.retirados - 8} más</li>
                )}
              </ul>
            </div>
          )}
        </ConfirmationDialog>
      </ModuleShell>

      {/* ── Micro-celebración al publicar ─────────────────── */}
      {celebracion && (
        <div
          className={simStyles.celebBackdrop}
          onClick={() => setCelebracion(null)}
          role="status"
          aria-live="polite"
        >
          <div className={simStyles.celebCard} onClick={e => e.stopPropagation()}>
            <span className={simStyles.celebCheckmark}>✓</span>
            <p className={simStyles.celebTitulo}>Carta actualizada</p>
            <p className={simStyles.celebSub}>Los cambios ya están activos en tu bodega.</p>
            {(celebracion.nuevos > 0 || celebracion.retirados > 0 || celebracion.deltaMargen !== null) && (
              <div className={simStyles.celebStats}>
                {celebracion.nuevos > 0 && (
                  <div className={simStyles.celebStat}>
                    <span className={`${simStyles.celebStatVal} ${simStyles.celebStatValGold}`}>
                      +{celebracion.nuevos}
                    </span>
                    <span className={simStyles.celebStatLabel}>
                      {celebracion.nuevos === 1 ? 'nuevo' : 'nuevos'}
                    </span>
                  </div>
                )}
                {celebracion.retirados > 0 && (
                  <div className={simStyles.celebStat}>
                    <span className={simStyles.celebStatVal}>{celebracion.retirados}</span>
                    <span className={simStyles.celebStatLabel}>
                      {celebracion.retirados === 1 ? 'retirado' : 'retirados'}
                    </span>
                  </div>
                )}
                {celebracion.deltaMargen !== null && celebracion.deltaMargen !== 0 && (
                  <div className={simStyles.celebStat}>
                    <span className={`${simStyles.celebStatVal} ${
                      celebracion.deltaMargen > 0 ? simStyles.celebStatValGreen : simStyles.celebStatValRed
                    }`}>
                      {celebracion.deltaMargen > 0 ? '+' : ''}{celebracion.deltaMargen} pp
                    </span>
                    <span className={simStyles.celebStatLabel}>margen</span>
                  </div>
                )}
              </div>
            )}
            <p className={simStyles.celebDismiss}>Pulsa en cualquier lugar para cerrar</p>
          </div>
        </div>
      )}

      {/* Portal para popovers de celda — evita recorte por overflow del tableWrap */}
      {copaPopover && typeof document !== 'undefined' && createPortal(
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 9998 }}
               onClick={() => setCopaPopover(null)} />
          <div className={simStyles.copaPopover}
               style={{ position: 'fixed', top: copaPopover.top, right: copaPopover.right, zIndex: 9999 }}>
            <button type="button" className={simStyles.copaPopoverItem}
                    onClick={() => { setCopaPopover(null); startInline(copaPopover.linea, 'precio_copa') }}>
              Editar precio
            </button>
            <div className={simStyles.copaPopoverDivider} />
            <button type="button" className={`${simStyles.copaPopoverItem} ${simStyles.copaPopoverItemDanger}`}
                    onClick={() => { setCopaPopover(null); quitarDeCopa(copaPopover.linea) }}>
              Quitar de copa
            </button>
          </div>
        </>,
        document.body
      )}
    </FeatureGate>
  )
}
