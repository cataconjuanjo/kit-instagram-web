'use client'

/**
 * CartaPdfEditor — editor visual compartido de la Carta PDF imprimible.
 *
 * Se usa desde:
 *   - /admin/carta-pdf/[slug]  (consultor; carga datos vía /api/carta-pdf/[slug]/datos
 *                               con sesión admin que salta el check de plan)
 *   - /dashboard/carta-pdf     (dueño del restaurante con editor_carta)
 *
 * Props:
 *   - slug: string          slug del restaurante (para fetch y para abrir imprimible)
 *   - volverA: { href, label }?  enlace opcional en la cabecera del sidebar
 *
 * El componente:
 *   - Carga restaurante + vinos desde /api/carta-pdf/[slug]/datos (no-store).
 *   - Renderiza la vista previa con <CartaImprimible/>.
 *   - Guarda vía PATCH /api/admin/carta-pdf-config (owner + editor_carta o admin).
 *   - El crédito "Carta Viva × @cataconjuanjo" NO se expone al usuario:
 *     normalizarOpcionesCartaPdf lo fuerza a true y la API borra cualquier
 *     intento de desactivarlo. Es contraprestación del servicio.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../../supabase'
import { CartaImprimible } from '../cartaImprimible/CartaImprimible'
import { CATALOGO_FUENTES, classNameTodasLasVariables } from '../cartaImprimible/fonts.js'
import {
  agruparVinosPorSeccion,
  colorTextoSegunFondo,
  ratioContraste,
  normalizarOpcionesCartaPdf,
  CATALOGO_POSICIONES_LOGO,
  CATALOGO_POSICIONES_QR,
  construirSeccionesManualDesdeAutomatico,
  resolverSeccionesManual,
  ordenarVinosSeccion,
  LIMITE_SECCIONES_MANUAL,
  LIMITE_TITULO_SECCION,
  TITULO_OTROS_VINOS_DEFAULT,
  _generarIdSeccion,
} from '../../lib/cartaPdfUtils'
import { normalizarIdioma } from '../cartaImprimible/i18n/index.js'
import {
  CATALOGO_PLANTILLAS,
  obtenerPlantilla,
  detectarPlantillaImplicita,
} from '../../lib/cartaPdfPlantillas.js'
import {
  contrasteConBlanco,
  contrasteEntre,
  UMBRAL_CONTRASTE_ACENTO,
  validarHex,
  normalizarHex as normalizarHexColor,
} from '../../lib/cartaPdfColor.js'
import { stackFuente } from '../cartaImprimible/fonts.js'
import { resolverTemaCarta } from '../../lib/cartaPdfTema.js'
import { extraerPaletaDeLogo } from '../../lib/paletaLogo.js'
import '../cartaImprimible/carta-imprimible.css'
import './carta-pdf-editor.css'

const CLASS_FUENTES = classNameTodasLasVariables()

function cpdfShellClassName() {
  return `cpdf-shell ${CLASS_FUENTES}`
}

const DEFAULTS = {
  color_fondo: '#1a1a2e',
  color_acento: '#c9a96e',
  logo_url: '',
  carta_descripcion: '',
  carta_pie_texto: '',
  carta_incluir_bodega_anada: false,
}

const FUENTES_POR_GRUPO = [
  { label: 'Serif clásicas',   grupo: 'serif' },
  { label: 'Sans',             grupo: 'sans' },
  { label: 'Mono / máquina',   grupo: 'mono' },
  { label: 'Manuscrita',       grupo: 'manuscrita' },
]

const POSICIONES_LOGO = Array.from(CATALOGO_POSICIONES_LOGO)
const POSICIONES_QR   = Array.from(CATALOGO_POSICIONES_QR)

export function CartaPdfEditor({ slug, volverA = null }) {
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [status, setStatus] = useState({ kind: '', text: '' })
  const [guardando, setGuardando] = useState(false)
  const [restaurante, setRestaurante] = useState(null)
  const [vinos, setVinos] = useState([])
  const [form, setForm] = useState(DEFAULTS)
  const [opciones, setOpciones] = useState(() => normalizarOpcionesCartaPdf({}))
  const [guardado, setGuardado] = useState({ form: DEFAULTS, opciones: normalizarOpcionesCartaPdf({}) })

  // Estado local de la paleta extraída del logo (no se persiste).
  const [paletaLogo, setPaletaLogo] = useState(null)
  const [extrayendoPaleta, setExtrayendoPaleta] = useState(false)
  const [paletaError, setPaletaError] = useState('')
  // Input hex manual (cadena cruda; la convertimos a opciones.color_acento
  // solo cuando pasa validarHex).
  const [acentoHexInput, setAcentoHexInput] = useState('')

  // F2 — Orden manual: buscador local para filtrar vinos y scroll a
  // ellos. Se guarda en estado para no reiniciar al reordenar.
  const [buscadorOrden, setBuscadorOrden] = useState('')

  // F3 — Idioma del editor (vista previa + botón Descargar PDF).
  // Estado LOCAL, no se persiste en carta_pdf_opciones: cada idioma
  // genera su propio PDF (carta-<slug>.pdf / carta-<slug>-en.pdf), no
  // sustituye al otro. 'es' | 'en'.
  const [idiomaEditor, setIdiomaEditor] = useState('es')

  // F4 — Feature flag y versiones del servidor.
  const [features, setFeatures] = useState({ carta_pdf_servidor: false })
  const [generando, setGenerando] = useState(false)
  const [versiones, setVersiones] = useState([])
  const [versionesTablaPendiente, setVersionesTablaPendiente] = useState(false)
  const [cargandoVersiones, setCargandoVersiones] = useState(false)

  // Carta digital con el diseño del PDF. Solo se usa si el servidor
  // expone features.carta_digital_diseno_pdf (flag de entorno ON para
  // este slug); si no, ni se muestra ni se envía al guardar.
  const [disenoDigital, setDisenoDigital] = useState(false)
  const [disenoDigitalGuardado, setDisenoDigitalGuardado] = useState(false)

  // ── Carga inicial vía API (owner o admin + editor_carta) ──────────────
  useEffect(() => {
    let cancelado = false
    async function cargar() {
      setCargando(true)
      setError('')
      try {
        const { data: { session } } = await supabase.auth.getSession()
        const token = session?.access_token
        if (!token) throw new Error('Debes iniciar sesión.')
        const resp = await fetch(
          `/api/carta-pdf/${encodeURIComponent(slug)}/datos?_=${Date.now()}`,
          { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' }
        )
        const json = await resp.json().catch(() => ({}))
        if (!resp.ok) {
          if (resp.status === 403) throw new Error(json?.error || 'Tu plan no incluye el editor de carta.')
          if (resp.status === 404) throw new Error('Restaurante no encontrado.')
          throw new Error(json?.error || 'No se pudieron cargar los datos del editor.')
        }
        if (cancelado) return
        const rest = json.restaurante
        const vinosData = json.vinos || []
        setRestaurante(rest)
        setVinos(vinosData)
        // F4 — flag del servidor viene junto con los datos (no secretos).
        setFeatures(json.features || { carta_pdf_servidor: false })
        const formInicial = {
          color_fondo: rest.color_fondo || DEFAULTS.color_fondo,
          color_acento: rest.color_acento || DEFAULTS.color_acento,
          logo_url: rest.logo_url || '',
          carta_descripcion: rest.carta_descripcion ?? '',
          carta_pie_texto: rest.carta_pie_texto ?? DEFAULTS.carta_pie_texto,
          carta_incluir_bodega_anada: rest.carta_incluir_bodega_anada === true,
        }
        setForm(formInicial)
        const op = normalizarOpcionesCartaPdf(rest.carta_pdf_opciones)
        if (rest.carta_mostrar_copa === true && op.copa_modo === 'no') {
          op.copa_modo = 'junto'
        }
        setOpciones(op)
        setGuardado({ form: formInicial, opciones: op })
        setDisenoDigital(rest.carta_digital_diseno_pdf === true)
        setDisenoDigitalGuardado(rest.carta_digital_diseno_pdf === true)
        // Prellenar el input hex con el acento efectivo: override del
        // usuario > preset > columna del restaurante.
        const acentoEfectivo = op.color_acento
          || obtenerPlantilla(op.plantilla)?.color_acento
          || formInicial.color_acento || ''
        setAcentoHexInput(acentoEfectivo || '')
      } catch (err) {
        if (!cancelado) setError(err?.message || 'No se pudo cargar la carta.')
      } finally {
        if (!cancelado) setCargando(false)
      }
    }
    cargar()
    return () => { cancelado = true }
  }, [slug])

  // ── Derivados ────────────────────────────────────────────────────────
  // F3: pasamos el idioma del editor para que los labels de secciones
  // automáticas (Tintos/Reds…) y el localeCompare usen el idioma correcto
  // en la vista previa.
  const { secciones, total, omitidos } = useMemo(
    () => agruparVinosPorSeccion(vinos, { idioma: idiomaEditor }),
    [vinos, idiomaEditor]
  )
  const vinosConCopa = useMemo(
    () => (vinos || []).filter(v => Number(v.precio_copa) > 0).length,
    [vinos]
  )
  const hayCambios = useMemo(() => {
    return JSON.stringify(form) !== JSON.stringify(guardado.form)
      || JSON.stringify(opciones) !== JSON.stringify(guardado.opciones)
      || (features.carta_digital_diseno_pdf === true && disenoDigital !== disenoDigitalGuardado)
  }, [form, opciones, guardado, features.carta_digital_diseno_pdf, disenoDigital, disenoDigitalGuardado])

  // F3: cuenta de textos propios del restaurante que no tienen
  // traducción al inglés. Ignora los textos que vienen del diccionario
  // (Botella/Copa/etc) porque esos SIEMPRE están traducidos.
  // No bloquea, solo informa: al imprimir en EN sin traducir, los
  // campos vacíos hacen fallback al texto español (nunca hueco visual).
  const textosSinTraducir = useMemo(() => {
    let n = 0
    const tieneEs = v => typeof v === 'string' && v.trim().length > 0
    if (tieneEs(form.carta_descripcion) && !tieneEs(opciones.descripcion_en)) n++
    if (tieneEs(form.carta_pie_texto) && !tieneEs(opciones.pie_en)) n++
    if (tieneEs(opciones.qr?.texto) && !tieneEs(opciones.qr?.texto_en)) n++
    // Sólo contamos "Otros vinos" si el restaurante personalizó el
    // título (si usa el default "Otros vinos" ya hay traducción del
    // diccionario — "Other wines").
    if (tieneEs(opciones.otros_vinos_titulo)
        && opciones.otros_vinos_titulo !== TITULO_OTROS_VINOS_DEFAULT
        && !tieneEs(opciones.otros_vinos_titulo_en)) n++
    if (opciones.orden_modo === 'manual') {
      for (const s of (opciones.secciones_manual || [])) {
        if (tieneEs(s.titulo) && !tieneEs(s.titulo_en)) n++
      }
    }
    return n
  }, [form, opciones])
  const colorTexto = useMemo(() => colorTextoSegunFondo(form.color_fondo), [form.color_fondo])
  const contrasteOk = useMemo(() => {
    const r = ratioContraste(form.color_fondo, colorTexto)
    return r === null || r >= 4.5
  }, [form.color_fondo, colorTexto])

  // Preview: pasa el fondo/acento del FORM (restaurante columns). El
  // resolver interno del componente decide si los usa (legacy/clasica/
  // personalizada) o los ignora (plantilla fija). Mantener este contrato
  // evita duplicar la lógica del resolver en el editor.
  const configPreview = useMemo(() => ({
    color_fondo: form.color_fondo,
    color_acento: form.color_acento,
    color_texto: colorTexto,
    carta_descripcion: form.carta_descripcion,
    carta_pie_texto: form.carta_pie_texto,
    carta_incluir_bodega_anada: form.carta_incluir_bodega_anada,
    carta_publica_activa: restaurante?.carta_publica_activa !== false,
    opciones,
  }), [form, colorTexto, opciones, restaurante])

  // Resolución local de la plantilla activa (para la UI: swatch en el
  // panel, deshabilitar controles, aviso de contraste). Usa los mismos
  // valores que verá el preview.
  const temaPreview = useMemo(
    () => resolverTemaCarta(opciones, {
      restauranteAcento: form.color_acento,
      restauranteFondo: form.color_fondo,
    }),
    [opciones, form.color_acento, form.color_fondo]
  )

  // Si la carta no tiene plantilla explícita, decidimos qué tarjeta
  // de la galería marcar como activa (sin cambiar storage).
  const plantillaImplicita = useMemo(
    () => detectarPlantillaImplicita(opciones, { fondoRestaurante: form.color_fondo }),
    [opciones, form.color_fondo]
  )
  const idActivoUI = opciones.plantilla || plantillaImplicita

  // Controles de Identidad desactivados cuando la plantilla fija impone
  // fondo/acento (papel/bodega/moderna). En clasica (legacy_proxy) y
  // personalizada quedan habilitados. En legacy (sin plantilla) también.
  const controlesFondoAcentoBloqueados = temaPreview.tipoPlantilla === 'fija'

  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--cpdf-bg', temaPreview.fondo)
    root.style.setProperty('--cpdf-fg', temaPreview.colorTexto)
    root.style.setProperty('--cpdf-accent', temaPreview.acento)
    return () => {
      root.style.removeProperty('--cpdf-bg')
      root.style.removeProperty('--cpdf-fg')
      root.style.removeProperty('--cpdf-accent')
    }
  }, [temaPreview.fondo, temaPreview.acento, temaPreview.colorTexto])

  // ── Mutaciones ───────────────────────────────────────────────────────
  function set(campo, valor) { setForm(prev => ({ ...prev, [campo]: valor })) }
  function setOp(campo, valor) { setOpciones(prev => ({ ...prev, [campo]: valor })) }
  function setOpQr(campo, valor) { setOpciones(prev => ({ ...prev, qr: { ...prev.qr, [campo]: valor } })) }

  // ── F3: escritura de campos _en con patrón F2 (raw on change, trim
  // on blur). Sin esto, el bugfix de "Paraempezar" se repetiría en
  // cada textarea en inglés: al colapsar espacios en cada tecla no se
  // podrían escribir palabras separadas.
  function setOpEnRaw(campo, valor, max) {
    const cortado = String(valor || '').slice(0, max)
    setOpciones(prev => ({ ...prev, [campo]: cortado }))
  }
  function setOpEnBlur(campo, max) {
    setOpciones(prev => {
      const limpio = String(prev[campo] || '').replace(/[ \t]+/g, ' ').trim().slice(0, max)
      // null cuando queda vacío: el renderer hace fallback a ES si el
      // campo _en es null/''. Guardar string vacío complicaría la UI
      // (quedarían "traducciones en blanco" que no son fallback real).
      return { ...prev, [campo]: limpio || null }
    })
  }
  function setOpQrEnRaw(valor, max) {
    const cortado = String(valor || '').slice(0, max)
    setOpciones(prev => ({ ...prev, qr: { ...prev.qr, texto_en: cortado } }))
  }
  function setOpQrEnBlur(max) {
    setOpciones(prev => {
      const limpio = String(prev.qr?.texto_en || '').replace(/[ \t]+/g, ' ').trim().slice(0, max)
      return { ...prev, qr: { ...prev.qr, texto_en: limpio || null } }
    })
  }

  function addLogo() {
    if (opciones.logos.length >= 4) return
    setOpciones(prev => ({ ...prev, logos: [...prev.logos, { url: '', posicion: 'cabecera-izq', tamano_mm: 14, opacidad: 100 }] }))
  }
  function removeLogo(i) {
    setOpciones(prev => ({ ...prev, logos: prev.logos.filter((_, idx) => idx !== i) }))
  }
  function moveLogo(i, delta) {
    setOpciones(prev => {
      const next = [...prev.logos]
      const j = i + delta
      if (j < 0 || j >= next.length) return prev
      ;[next[i], next[j]] = [next[j], next[i]]
      return { ...prev, logos: next }
    })
  }
  function setLogo(i, campo, valor) {
    setOpciones(prev => ({
      ...prev,
      logos: prev.logos.map((l, idx) => idx === i ? { ...l, [campo]: valor } : l),
    }))
  }

  // ── Plantilla y paleta ──────────────────────────────────────────────
  // Rediseño F1.1: solo 'personalizada' acepta overrides. Las fijas
  // (papel/bodega/moderna) ignoran overrides a nivel del resolver, y
  // 'clasica' (legacy_proxy) también. Al cambiar de plantilla:
  //   - A 'personalizada' con overrides ya guardados: se preservan.
  //   - A cualquier otra: borramos overrides para que el preset quede
  //     "limpio" en DB (defensa en profundidad; el resolver los ignora
  //     igualmente pero no queremos basura persistida).
  function aplicarPlantilla(id) {
    setOpciones(prev => {
      if (id === 'personalizada') {
        // Preservar overrides que ya tuviera la carta.
        return { ...prev, plantilla: 'personalizada' }
      }
      return {
        ...prev,
        plantilla: id,
        color_acento: null,
        color_texto_secundario: null,
        fuente_titulo: 'actual',
        fuente_cuerpo: 'actual',
      }
    })
    setAcentoHexInput('')
    setPaletaLogo(null)
    setPaletaError('')
  }

  function cambiarAcento(hex) {
    // Solo permite cambios de acento en 'personalizada'. Las fijas lo
    // ignoran; 'clasica'/legacy toman el acento de restaurantes.color_acento
    // (que se edita en la columna, no aquí).
    if (opciones.plantilla !== 'personalizada' && opciones.plantilla !== null) return
    const limpio = normalizarHexColor(hex)
    if (!limpio) return
    setOpciones(prev => ({ ...prev, color_acento: limpio }))
    setAcentoHexInput(limpio)
  }

  async function usarPaletaDelLogo() {
    const url = form.logo_url || restaurante?.logo_url || ''
    if (!url) {
      setPaletaError('Añade primero la URL del logo del restaurante.')
      setPaletaLogo(null)
      return
    }
    setExtrayendoPaleta(true)
    setPaletaError('')
    try {
      const muestras = await extraerPaletaDeLogo(url)
      setPaletaLogo(muestras)
    } catch (err) {
      const msg = err?.codigo === 'canvas-tainted'
        ? 'No se pudieron leer los colores de este logo, elige uno a mano.'
        : err?.codigo === 'imagen-no-cargada'
          ? 'No se pudo cargar la imagen del logo. Comprueba la URL.'
          : err?.codigo === 'sin-muestras'
            ? 'El logo es sólo blanco/negro/transparente; no hay color que extraer.'
            : 'No se pudo analizar el logo. Elige el acento a mano.'
      setPaletaError(msg)
      setPaletaLogo(null)
    } finally {
      setExtrayendoPaleta(false)
    }
  }

  // ── Orden manual (F2): handlers de secciones y vinos ───────────────
  function setSecciones(fn) {
    setOpciones(prev => ({
      ...prev,
      secciones_manual: typeof fn === 'function' ? fn(prev.secciones_manual || []) : fn,
    }))
  }

  function pasarAOrdenAutomatico() {
    setOpciones(prev => ({ ...prev, orden_modo: 'automatico' }))
  }

  function pasarAOrdenManual(precargar = false) {
    setOpciones(prev => {
      const siguiente = { ...prev, orden_modo: 'manual' }
      // Precargar desde el agrupado automático actual si el user lo pide
      // o si llega vacío (comodidad al estrenar el modo).
      if (precargar || !(prev.secciones_manual && prev.secciones_manual.length > 0)) {
        // `secciones` vive en el scope del componente (agruparVinosPorSeccion).
        siguiente.secciones_manual = construirSeccionesManualDesdeAutomatico(secciones)
      }
      return siguiente
    })
  }

  function crearSeccionManual() {
    setSecciones(prev => {
      if (prev.length >= LIMITE_SECCIONES_MANUAL) return prev
      return [...prev, { id: _generarIdSeccion('sec'), titulo: 'Nueva sección', vinos: [] }]
    })
  }

  // F2 bugfix: antes hacíamos trim/colapso en cada tecleo, lo que
  // impedía escribir espacios ("Para empezar" quedaba "Paraempezar").
  // Ahora guardamos el valor TAL CUAL se teclea (solo truncado a 60),
  // y el trim + colapso de espacios dobles se aplica en onBlur
  // (`normalizarTituloSeccion`) y, como defensa en profundidad,
  // en el normalizador del server al guardar.
  function renombrarSeccion(idSec, titulo) {
    const cortado = String(titulo || '').slice(0, LIMITE_TITULO_SECCION)
    setSecciones(prev => prev.map(s => s.id === idSec ? { ...s, titulo: cortado } : s))
  }

  // onBlur: normaliza (trim + colapso + fallback). También lo hace el
  // normalizador al guardar; aquí es solo UX (que el input "se asiente"
  // cuando el user salga del campo).
  function normalizarTituloSeccion(idSec) {
    setSecciones(prev => prev.map(s => {
      if (s.id !== idSec) return s
      const limpio = String(s.titulo || '').replace(/\s+/g, ' ').trim().slice(0, LIMITE_TITULO_SECCION)
      return { ...s, titulo: limpio || 'Sin título' }
    }))
  }

  // F3: título en inglés de una sección manual. Mismo patrón F2 (raw
  // en onChange, trim+colapso en onBlur). Vacío → null para fallback a ES.
  function renombrarSeccionEn(idSec, titulo_en) {
    const cortado = String(titulo_en || '').slice(0, LIMITE_TITULO_SECCION)
    setSecciones(prev => prev.map(s => s.id === idSec ? { ...s, titulo_en: cortado } : s))
  }
  function normalizarTituloSeccionEn(idSec) {
    setSecciones(prev => prev.map(s => {
      if (s.id !== idSec) return s
      const limpio = String(s.titulo_en || '').replace(/[ \t]+/g, ' ').trim().slice(0, LIMITE_TITULO_SECCION)
      return { ...s, titulo_en: limpio || null }
    }))
  }

  function borrarSeccion(idSec) {
    // Los vinos de la sección quedan "sin asignar" (el render los mete en
    // "Otros vinos" al final automáticamente, o los oculta si el user
    // activó ocultar_sin_asignar).
    setSecciones(prev => prev.filter(s => s.id !== idSec))
  }

  function moverSeccion(idSec, delta) {
    setSecciones(prev => {
      const idx = prev.findIndex(s => s.id === idSec)
      const j = idx + delta
      if (idx < 0 || j < 0 || j >= prev.length) return prev
      const next = [...prev]
      ;[next[idx], next[j]] = [next[j], next[idx]]
      return next
    })
  }

  function moverVinoDentroSeccion(idSec, vinoId, delta) {
    setSecciones(prev => prev.map(s => {
      if (s.id !== idSec) return s
      const i = s.vinos.indexOf(vinoId)
      const j = i + delta
      if (i < 0 || j < 0 || j >= s.vinos.length) return s
      const vinos = [...s.vinos]
      ;[vinos[i], vinos[j]] = [vinos[j], vinos[i]]
      return { ...s, vinos }
    }))
  }

  function moverVinoAOtraSeccion(vinoId, idSeccionDestino) {
    setSecciones(prev => {
      // Quítalo de donde esté.
      const next = prev.map(s => ({ ...s, vinos: s.vinos.filter(v => v !== vinoId) }))
      if (idSeccionDestino === '__sin_asignar__') return next
      const idx = next.findIndex(s => s.id === idSeccionDestino)
      if (idx < 0) return next
      next[idx] = { ...next[idx], vinos: [...next[idx].vinos, vinoId] }
      return next
    })
  }

  function ordenarSeccionPor(idSec, criterio) {
    // Acción puntual: reordena una sola vez. Después sigue siendo manual.
    setSecciones(prev => prev.map(s => {
      if (s.id !== idSec) return s
      const resueltos = s.vinos.map(vid => vinos.find(v => v.id === vid)).filter(Boolean)
      const { lista } = ordenarVinosSeccion(resueltos, criterio, 'precio_asc')
      return { ...s, vinos: lista.map(v => v.id) }
    }))
  }

  async function guardar() {
    if (!restaurante?.id) return
    setGuardando(true); setStatus({ kind: '', text: '' })
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) throw new Error('Debes iniciar sesión para guardar.')
      const resp = await fetch('/api/admin/carta-pdf-config', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          restaurante_id: restaurante.id,
          color_fondo: form.color_fondo,
          color_acento: form.color_acento,
          logo_url: form.logo_url || null,
          carta_descripcion: form.carta_descripcion,
          carta_incluir_bodega_anada: form.carta_incluir_bodega_anada,
          carta_pie_texto: form.carta_pie_texto,
          carta_pdf_opciones: opciones,
          ...(features.carta_digital_diseno_pdf === true
            ? { carta_digital_diseno_pdf: disenoDigital }
            : {}),
        }),
      })
      const json = await resp.json().catch(() => ({}))
      if (!resp.ok) throw new Error(json?.error || 'No se pudo guardar.')
      setStatus({ kind: 'ok', text: json?.aviso || 'Cambios guardados.' })
      setGuardado({ form, opciones })
      if (!json?.aviso) setDisenoDigitalGuardado(disenoDigital)
    } catch (err) {
      setStatus({ kind: 'error', text: err?.message || 'Error al guardar.' })
    } finally {
      setGuardando(false)
      setTimeout(() => setStatus({ kind: '', text: '' }), 4000)
    }
  }

  // Camino clásico (F3): abre la ruta de impresión + window.print().
  function abrirImpresionClasico() {
    const lang = normalizarIdioma(idiomaEditor)
    const url = `/imprimir/carta-pdf/${encodeURIComponent(slug)}?print=1&lang=${lang}&_=${Date.now()}`
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  // F4 — Descarga directa desde el endpoint del servidor. Si falla
  // (red, 5xx, timeout), cae automáticamente al flujo clásico con un
  // aviso discreto. Nunca cae en 429 (rate limit) o 403 (plan): esos
  // son errores del usuario que se muestran tal cual.
  async function descargarPdfServidor() {
    const lang = normalizarIdioma(idiomaEditor)
    setGenerando(true)
    setStatus({ kind: '', text: 'Generando PDF…' })
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) throw new Error('Debes iniciar sesión.')
      const resp = await fetch(`/api/carta-pdf/${encodeURIComponent(slug)}/generar`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ lang }),
      })
      if (!resp.ok) {
        const json = await resp.json().catch(() => ({}))
        if (resp.status === 429 || resp.status === 403) {
          // Errores "de usuario": NO caer al fallback, mostrar el mensaje.
          setStatus({ kind: 'error', text: json?.error || 'No se pudo generar la carta.' })
          return
        }
        // 5xx u otros: fallback transparente al flujo clásico.
        throw new Error(json?.error || `Error ${resp.status}`)
      }
      const blob = await resp.blob()
      const urlBlob = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = urlBlob
      a.download = `carta-${slug}${lang === 'en' ? '-en' : ''}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(urlBlob), 2000)
      setStatus({ kind: 'ok', text: 'Carta descargada.' })
      // Refresca la lista de versiones (no bloquea).
      cargarVersiones().catch(() => {})
    } catch (err) {
      console.warn('[carta-pdf] fallback a impresión:', err?.message)
      setStatus({
        kind: 'warn',
        text: 'La generación en servidor falló. Abriendo en ventana de impresión…',
      })
      abrirImpresionClasico()
    } finally {
      setGenerando(false)
      setTimeout(() => setStatus({ kind: '', text: '' }), 4000)
    }
  }

  function abrirImpresion() {
    if (hayCambios) {
      setStatus({ kind: 'error', text: 'Guarda los cambios primero.' })
      setTimeout(() => setStatus({ kind: '', text: '' }), 4000)
      return
    }
    // F4: si la flag del servidor está ON, descarga directa. Si no,
    // o si el servidor cae, flujo clásico (window.print).
    if (features.carta_pdf_servidor) {
      descargarPdfServidor()
    } else {
      abrirImpresionClasico()
    }
  }

  // F4 — Versiones del servidor (carta_pdf_versiones). Se cargan solo
  // cuando la flag está activa; si no, no gastamos red.
  const cargarVersiones = useCallback(async () => {
    if (!features.carta_pdf_servidor) return
    setCargandoVersiones(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) return
      const resp = await fetch(`/api/carta-pdf/${encodeURIComponent(slug)}/versiones?_=${Date.now()}`, {
        headers: { authorization: `Bearer ${token}` }, cache: 'no-store',
      })
      const json = await resp.json().catch(() => ({}))
      if (resp.ok) {
        setVersiones(json.versiones || [])
        setVersionesTablaPendiente(!!json.tabla_pendiente)
      }
    } finally {
      setCargandoVersiones(false)
    }
  }, [slug, features.carta_pdf_servidor])

  useEffect(() => { cargarVersiones() }, [cargarVersiones])

  async function descargarVersion(versionId) {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) return
      const resp = await fetch(`/api/carta-pdf/${encodeURIComponent(slug)}/versiones/${versionId}?_=${Date.now()}`, {
        headers: { authorization: `Bearer ${token}` }, cache: 'no-store',
      })
      const json = await resp.json().catch(() => ({}))
      if (!resp.ok || !json.url) {
        setStatus({ kind: 'error', text: json?.error || 'No se pudo descargar.' })
        return
      }
      // URL firmada ya trae ?download=... → el navegador la guarda.
      window.open(json.url, '_blank', 'noopener,noreferrer')
    } catch (err) {
      setStatus({ kind: 'error', text: 'No se pudo descargar la versión.' })
    }
  }

  async function borrarVersionLocal(versionId) {
    if (!window.confirm('¿Borrar esta versión? Se elimina el archivo del almacenamiento.')) return
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) return
      const resp = await fetch(`/api/carta-pdf/${encodeURIComponent(slug)}/versiones/${versionId}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${token}` },
      })
      if (!resp.ok) {
        const json = await resp.json().catch(() => ({}))
        setStatus({ kind: 'error', text: json?.error || 'No se pudo borrar.' })
        return
      }
      setVersiones(prev => prev.filter(v => v.id !== versionId))
      setStatus({ kind: 'ok', text: 'Versión borrada.' })
    } catch {
      setStatus({ kind: 'error', text: 'No se pudo borrar la versión.' })
    } finally {
      setTimeout(() => setStatus({ kind: '', text: '' }), 3000)
    }
  }

  async function descargarVersionYCargarConfig(versionId) {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) return
      const resp = await fetch(`/api/carta-pdf/${encodeURIComponent(slug)}/versiones/${versionId}?_=${Date.now()}`, {
        headers: { authorization: `Bearer ${token}` }, cache: 'no-store',
      })
      const json = await resp.json().catch(() => ({}))
      if (!resp.ok || !json.version) {
        setStatus({ kind: 'error', text: json?.error || 'No se pudo cargar la versión.' })
        return
      }
      cargarConfigDeVersion(json.version.opciones_snapshot)
    } catch {
      setStatus({ kind: 'error', text: 'No se pudo cargar la versión.' })
    }
  }

  function cargarConfigDeVersion(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return
    if (!window.confirm('Cargar la configuración de esta versión. NO se guarda hasta que pulses "Guardar cambios". ¿Continuar?')) return
    // snapshot incluye las opciones + color_fondo/color_acento efectivos.
    const op = normalizarOpcionesCartaPdf(snapshot)
    setOpciones(op)
    setForm(prev => ({
      ...prev,
      color_fondo: snapshot.color_fondo || prev.color_fondo,
      color_acento: snapshot.color_acento || prev.color_acento,
    }))
    setStatus({ kind: 'ok', text: 'Configuración cargada. Pulsa "Guardar cambios" para aplicarla.' })
    setTimeout(() => setStatus({ kind: '', text: '' }), 5000)
  }

  // ── Render ──────────────────────────────────────────────────────────
  if (cargando) {
    return <main className={cpdfShellClassName()} data-cpdf-hide-on-print>
      <aside className="cpdf-shell__aside"><p>Cargando…</p></aside>
    </main>
  }
  if (error) {
    return <main className={cpdfShellClassName()} data-cpdf-hide-on-print>
      <aside className="cpdf-shell__aside">
        <h2>No se pudo cargar</h2>
        <p className="cpdf-sub">{error}</p>
        {volverA && <a className="cpdf-shell__back" href={volverA.href}>← {volverA.label}</a>}
      </aside>
    </main>
  }

  const qrPermitido = restaurante?.carta_publica_activa !== false

  return (
    <main className={cpdfShellClassName()} data-cpdf-hide-on-print>
      <aside className="cpdf-shell__aside no-print">
        {volverA && <a className="cpdf-shell__back" href={volverA.href}>← {volverA.label}</a>}
        <h2>Carta imprimible</h2>
        <p className="cpdf-sub">
          <strong>{total}</strong> vinos entran en la carta.
          {omitidos.length > 0 && (
            <> <span className="cpdf-sub-warn">{omitidos.length} sin precio no se imprimen.</span></>
          )}
        </p>

        {/* F3 — Selector de idioma. ESTADO LOCAL: no se guarda en
            carta_pdf_opciones. Cambiar idioma sólo altera la vista
            previa y el PDF que descargarás; el texto del restaurante
            (descripción, pie, títulos manuales) se guarda igual en
            ambos idiomas (ES obligatorio, EN opcional con fallback). */}
        <div className="cpdf-field" role="radiogroup" aria-label="Idioma de la carta">
          <label>Idioma de la carta</label>
          <div className="cpdf-radio-row">
            <label className="cpdf-field--check">
              <input type="radio" name="cpdf-idioma-editor"
                checked={idiomaEditor === 'es'}
                onChange={() => setIdiomaEditor('es')} />
              Español
            </label>
            <label className="cpdf-field--check">
              <input type="radio" name="cpdf-idioma-editor"
                checked={idiomaEditor === 'en'}
                onChange={() => setIdiomaEditor('en')} />
              English
            </label>
          </div>
          {idiomaEditor === 'en' && textosSinTraducir > 0 && (
            <p className="cpdf-sub cpdf-sub-warn" style={{ fontSize: 11, marginTop: 4 }}>
              {textosSinTraducir} texto{textosSinTraducir > 1 ? 's' : ''} sin traducir al inglés — se usará el español como respaldo.
            </p>
          )}
        </div>

        <details open className="cpdf-panel">
          <summary>Plantilla y colores</summary>
          <p className="cpdf-sub" style={{ fontSize: 11, marginBottom: 8 }}>
            Cada plantilla fija (<em>Clásica, Papel, Bodega, Moderna</em>) es
            un diseño completo con contraste garantizado. Si quieres cambiar
            fondo, acento o fuentes a tu gusto, elige <em>Personalizada</em>.
          </p>
          <div className="cpdf-plantilla-grid">
            {CATALOGO_PLANTILLAS.map(p => {
              const activo = idActivoUI === p.id
              return (
                <PlantillaCard
                  key={p.id}
                  plantilla={p}
                  activo={activo}
                  onClick={() => aplicarPlantilla(p.id)}
                  nombrePreview={restaurante?.nombre || 'Restaurante'}
                  fondoLegacy={form.color_fondo}
                  acentoLegacy={form.color_acento}
                />
              )
            })}
          </div>
          {opciones.plantilla === null && plantillaImplicita && (
            <p className="cpdf-sub" style={{ fontSize: 11, marginTop: 6 }}>
              Esta carta no tiene plantilla guardada. Se muestra como
              «{plantillaImplicita === 'clasica' ? 'Clásica (actual)' : 'Personalizada'}»
              según su configuración actual. Pulsa una tarjeta para fijarla.
            </p>
          )}

          {/* Controles de acento: solo editables en 'personalizada' */}
          <div className="cpdf-field" style={{ marginTop: 14 }}>
            <label>Color de acento
              {temaPreview.tipoPlantilla === 'fija' && (
                <span className="cpdf-sub" style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, marginLeft: 6 }}>
                  — fijo por la plantilla
                </span>
              )}
              {temaPreview.tipoPlantilla === 'legacy_proxy' && (
                <span className="cpdf-sub" style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, marginLeft: 6 }}>
                  — se toma de Identidad
                </span>
              )}
            </label>
            <div className="cpdf-acento-row">
              <input type="color"
                value={temaPreview.acento}
                disabled={temaPreview.tipoPlantilla === 'fija' || temaPreview.tipoPlantilla === 'legacy_proxy'}
                onChange={e => cambiarAcento(e.target.value)}
                aria-label="Selector de color del acento" />
              <input type="text" placeholder="#RRGGBB" maxLength={7}
                value={acentoHexInput}
                disabled={temaPreview.tipoPlantilla === 'fija' || temaPreview.tipoPlantilla === 'legacy_proxy'}
                onChange={e => {
                  const v = e.target.value
                  setAcentoHexInput(v)
                  if (validarHex(v)) cambiarAcento(v)
                }}
                aria-label="Hex del acento"
                style={{ flex: '1 1 auto', minWidth: 0 }} />
            </div>
            {temaPreview.tipoPlantilla === 'fija' && (
              <p className="cpdf-sub" style={{ fontSize: 11, marginTop: 4 }}>
                Usa <em>Personalizada</em> para cambiar fondo y acento.
              </p>
            )}
          </div>

          {/* Extraer paleta del logo: solo tiene sentido en personalizada */}
          {opciones.plantilla === 'personalizada' && (
            <div className="cpdf-field">
              <button type="button" className="cpdf-btn cpdf-btn--ghost"
                onClick={usarPaletaDelLogo} disabled={extrayendoPaleta}>
                {extrayendoPaleta ? 'Analizando logo…' : 'Colores de mi logo'}
              </button>
              {paletaError && (
                <p className="cpdf-sub cpdf-sub-warn" style={{ fontSize: 11, marginTop: 6 }}>
                  {paletaError}
                </p>
              )}
              {paletaLogo && paletaLogo.length > 0 && (
                <div className="cpdf-paleta-logo" aria-label="Paleta extraída del logo">
                  {paletaLogo.map((hex, i) => (
                    <button key={`${hex}-${i}`} type="button"
                      className="cpdf-paleta-chip"
                      style={{ background: hex }}
                      title={`${hex} — clic para usar como acento`}
                      onClick={() => cambiarAcento(hex)}>
                      <span className="cpdf-paleta-chip__hex">{hex}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Aviso de contraste: SIEMPRE contra el fondo real del tema
              (no contra blanco). En plantillas fijas no debería saltar
              porque por diseño cumplen; si salta es un bug del preset.
              En personalizada es solo aviso, nunca bloqueo. */}
          {(() => {
            const c = temaPreview.contrasteAcento
            if (c === null || c >= UMBRAL_CONTRASTE_ACENTO) return null
            return (
              <div className="cpdf-contrast-warn" style={{ marginTop: 8 }}>
                Contraste del acento {c.toFixed(1)}:1 sobre el fondo del tema
                (umbral {UMBRAL_CONTRASTE_ACENTO}:1). Los filetes mantendrán
                tu color; en texto usaremos una versión oscurecida.
              </div>
            )
          })()}
        </details>

        <details className="cpdf-panel">
          <summary>Identidad</summary>
          <div className="cpdf-field cpdf-field--row">
            <input id="cpdf-fondo" type="color" value={form.color_fondo}
              disabled={controlesFondoAcentoBloqueados}
              onChange={e => set('color_fondo', e.target.value)} />
            <label htmlFor="cpdf-fondo">
              Color de fondo
              {controlesFondoAcentoBloqueados && (
                <span className="cpdf-sub" style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, marginLeft: 6 }}>
                  — fijo por la plantilla
                </span>
              )}
            </label>
          </div>
          {controlesFondoAcentoBloqueados && (
            <p className="cpdf-sub" style={{ fontSize: 11, marginTop: -8 }}>
              Usa <em>Personalizada</em> para cambiarlo.
            </p>
          )}
          {!contrasteOk && !controlesFondoAcentoBloqueados && (
            <div className="cpdf-contrast-warn">
              Contraste texto/fondo &lt; WCAG AA (4.5:1). Prueba un fondo más oscuro o claro.
            </div>
          )}
          <div className="cpdf-field">
            <label htmlFor="cpdf-desc">Texto de presentación</label>
            <textarea id="cpdf-desc" value={form.carta_descripcion} maxLength={600}
              onChange={e => set('carta_descripcion', e.target.value)} />
          </div>
          <div className="cpdf-field">
            <label htmlFor="cpdf-pie">Pie de página</label>
            <input id="cpdf-pie" type="text" value={form.carta_pie_texto} maxLength={400}
              onChange={e => set('carta_pie_texto', e.target.value)} />
          </div>
        </details>

        {/* F3 — Traducciones al inglés. Panel ÚNICO para los textos del
            restaurante (los del diccionario — Botella/Copa/Tintos/... —
            ya están traducidos automáticamente). Vacío en EN = fallback
            al ES, nunca hueco visual en el PDF. */}
        <details className={`cpdf-panel${idiomaEditor === 'en' ? ' is-open-hint' : ''}`}
                 open={idiomaEditor === 'en'}>
          <summary>
            Traducciones (inglés)
            {textosSinTraducir > 0 && (
              <span className="cpdf-sub-warn" style={{ marginLeft: 8, fontSize: 11 }}>
                · {textosSinTraducir} sin traducir
              </span>
            )}
          </summary>
          <p className="cpdf-sub" style={{ fontSize: 11, marginBottom: 8 }}>
            Rellena sólo los textos propios del restaurante. Si dejas uno
            vacío, en la carta en inglés se mostrará el texto español.
            Los nombres de vinos, uvas, regiones y bodegas nunca se traducen.
          </p>
          <div className="cpdf-field">
            <label htmlFor="cpdf-desc-en">Texto de presentación (EN)</label>
            <textarea id="cpdf-desc-en"
              value={opciones.descripcion_en || ''}
              maxLength={600}
              placeholder={form.carta_descripcion ? '— traduce aquí la presentación —' : ''}
              onChange={e => setOpEnRaw('descripcion_en', e.target.value, 600)}
              onBlur={() => setOpEnBlur('descripcion_en', 600)} />
          </div>
          <div className="cpdf-field">
            <label htmlFor="cpdf-pie-en">Pie de página (EN)</label>
            <input id="cpdf-pie-en" type="text"
              value={opciones.pie_en || ''}
              maxLength={400}
              placeholder={form.carta_pie_texto ? '— traduce aquí el pie —' : ''}
              onChange={e => setOpEnRaw('pie_en', e.target.value, 400)}
              onBlur={() => setOpEnBlur('pie_en', 400)} />
          </div>
          <div className="cpdf-field">
            <label htmlFor="cpdf-qr-txt-en">Texto bajo el QR (EN)</label>
            <input id="cpdf-qr-txt-en" type="text"
              value={opciones.qr?.texto_en || ''}
              maxLength={140}
              placeholder={opciones.qr?.texto ? '— traduce aquí el texto del QR —' : ''}
              onChange={e => setOpQrEnRaw(e.target.value, 140)}
              onBlur={() => setOpQrEnBlur(140)} />
          </div>
          <div className="cpdf-field">
            <label htmlFor="cpdf-otros-en">Título de «Otros vinos» (EN)</label>
            <input id="cpdf-otros-en" type="text"
              value={opciones.otros_vinos_titulo_en || ''}
              maxLength={LIMITE_TITULO_SECCION}
              placeholder="Other wines"
              onChange={e => setOpEnRaw('otros_vinos_titulo_en', e.target.value, LIMITE_TITULO_SECCION)}
              onBlur={() => setOpEnBlur('otros_vinos_titulo_en', LIMITE_TITULO_SECCION)} />
            <p className="cpdf-sub" style={{ fontSize: 11, marginTop: 4 }}>
              Si usas el título por defecto («Otros vinos»), ya está traducido automáticamente.
            </p>
          </div>
          {opciones.orden_modo === 'manual' && (opciones.secciones_manual?.length > 0) && (
            <p className="cpdf-sub" style={{ fontSize: 11, marginTop: 8 }}>
              Los títulos de tus secciones manuales se traducen desde el
              panel <em>Orden y secciones</em> (campo «Título en inglés»
              bajo cada sección).
            </p>
          )}
        </details>

        <details className="cpdf-panel">
          <summary>Tipografía</summary>
          {temaPreview.tipoPlantilla === 'fija' && (
            <p className="cpdf-sub" style={{ fontSize: 11 }}>
              Las fuentes de las plantillas fijas forman parte del diseño.
              Usa <em>Personalizada</em> para elegir otras.
            </p>
          )}
          <div className="cpdf-field">
            <label htmlFor="cpdf-ft">Fuente de títulos (restaurante y secciones)</label>
            <SelectFuente id="cpdf-ft" valor={opciones.fuente_titulo}
              disabled={temaPreview.tipoPlantilla === 'fija'}
              onChange={v => setOp('fuente_titulo', v)} />
          </div>
          <div className="cpdf-field">
            <label htmlFor="cpdf-fc">Fuente del cuerpo (vinos, precios, intro, pie)</label>
            <SelectFuente id="cpdf-fc" valor={opciones.fuente_cuerpo}
              disabled={temaPreview.tipoPlantilla === 'fija'}
              onChange={v => setOp('fuente_cuerpo', v)} soloCuerpo />
          </div>
        </details>

        <details className="cpdf-panel">
          <summary>Logos ({opciones.logos.length}/4)</summary>
          <p className="cpdf-sub" style={{ fontSize: 11 }}>
            Si está vacío, se usa el logo del restaurante (cabecera izquierda).
          </p>
          {opciones.logos.map((l, i) => (
            <fieldset key={i} className="cpdf-logo-fs">
              <legend>Logo {i + 1}</legend>
              <div className="cpdf-field">
                <label>URL</label>
                <input type="url" value={l.url || ''}
                  placeholder="https://… o /ruta/local"
                  onChange={e => setLogo(i, 'url', e.target.value)} />
              </div>
              <div className="cpdf-field">
                <label>Posición</label>
                <select value={l.posicion}
                  onChange={e => setLogo(i, 'posicion', e.target.value)}>
                  {POSICIONES_LOGO.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div className="cpdf-field">
                <label>Tamaño: {l.tamano_mm} mm</label>
                <input type="range" min={8} max={60} step={1} value={l.tamano_mm}
                  onChange={e => setLogo(i, 'tamano_mm', Number(e.target.value))} />
              </div>
              {l.posicion === 'marca-agua' && (
                <div className="cpdf-field">
                  <label>Opacidad: {l.opacidad || 8}%</label>
                  <input type="range" min={5} max={20} step={1} value={l.opacidad || 8}
                    onChange={e => setLogo(i, 'opacidad', Number(e.target.value))} />
                </div>
              )}
              <div className="cpdf-logo-actions">
                <button type="button" onClick={() => moveLogo(i, -1)} disabled={i === 0}>↑</button>
                <button type="button" onClick={() => moveLogo(i, +1)} disabled={i === opciones.logos.length - 1}>↓</button>
                <button type="button" onClick={() => removeLogo(i)}>Quitar</button>
              </div>
            </fieldset>
          ))}
          {opciones.logos.length < 4 && (
            <button type="button" className="cpdf-btn cpdf-btn--ghost" onClick={addLogo}>
              Añadir logo
            </button>
          )}
        </details>

        <details className="cpdf-panel">
          <summary>Orden y secciones</summary>
          <div className="cpdf-field">
            <label>Modo de orden</label>
            <div className="cpdf-radio-row">
              <label className="cpdf-field--check">
                <input type="radio" name="cpdf-orden-modo"
                  checked={opciones.orden_modo !== 'manual'}
                  onChange={pasarAOrdenAutomatico} />
                Automático <span className="cpdf-sub">(por tipo)</span>
              </label>
              <label className="cpdf-field--check">
                <input type="radio" name="cpdf-orden-modo"
                  checked={opciones.orden_modo === 'manual'}
                  onChange={() => pasarAOrdenManual(false)} />
                Manual <span className="cpdf-sub">(tus secciones)</span>
              </label>
            </div>
          </div>

          {opciones.orden_modo === 'manual' && (
            <>
              {(!opciones.secciones_manual || opciones.secciones_manual.length === 0) && (
                <div className="cpdf-field">
                  <button type="button" className="cpdf-btn cpdf-btn--ghost"
                    onClick={() => pasarAOrdenManual(true)}>
                    Crear secciones desde el orden actual
                  </button>
                  <p className="cpdf-sub" style={{ fontSize: 11, marginTop: 4 }}>
                    Pre-carga una sección por tipo (tintos, blancos…) con los
                    vinos en el orden automático. Luego lo ajustas a mano.
                  </p>
                </div>
              )}

              <ListaManualSecciones
                secciones={opciones.secciones_manual || []}
                vinos={vinos}
                buscador={buscadorOrden}
                onBuscador={setBuscadorOrden}
                onCrear={crearSeccionManual}
                onRenombrar={renombrarSeccion}
                onRenombrarBlur={normalizarTituloSeccion}
                onRenombrarEn={renombrarSeccionEn}
                onRenombrarEnBlur={normalizarTituloSeccionEn}
                onBorrar={borrarSeccion}
                onMoverSeccion={moverSeccion}
                onMoverVino={moverVinoDentroSeccion}
                onMoverVinoA={moverVinoAOtraSeccion}
                onOrdenarSeccionPor={ordenarSeccionPor}
                otrosTitulo={opciones.otros_vinos_titulo || TITULO_OTROS_VINOS_DEFAULT}
                // Bug de espacios: tecleamos tal cual (solo truncado a 60).
                // El trim/colapso se hace en onBlur y, como red de
                // seguridad, en el normalizador del server al guardar.
                onOtrosTitulo={v => setOp('otros_vinos_titulo',
                  String(v || '').slice(0, LIMITE_TITULO_SECCION))}
                onOtrosTituloBlur={() => setOpciones(prev => ({
                  ...prev,
                  otros_vinos_titulo:
                    String(prev.otros_vinos_titulo || '').replace(/\s+/g, ' ').trim().slice(0, LIMITE_TITULO_SECCION)
                    || TITULO_OTROS_VINOS_DEFAULT,
                }))}
                ocultarSinAsignar={!!opciones.ocultar_sin_asignar}
                onOcultarSinAsignar={v => setOp('ocultar_sin_asignar', !!v)}
              />
            </>
          )}

          {/* Controles automáticos: siempre visibles, pero deshabilitados y
              con nota cuando orden_modo='manual' (la sección manual no
              aplica orden_vinos/orden_secundario/subtitulos_region
              dentro de las secciones; solo el bloque "Otros vinos"). */}
          <div className="cpdf-field" style={{ marginTop: 10 }}>
            <label htmlFor="cpdf-orden">
              Orden dentro de cada sección{' '}
              {opciones.orden_modo === 'manual' && (
                <span className="cpdf-sub">(solo aplica a "Otros vinos")</span>
              )}
            </label>
            <select id="cpdf-orden" value={opciones.orden_vinos}
              onChange={e => {
                const v = e.target.value
                setOpciones(prev => ({
                  ...prev,
                  orden_vinos: v,
                  subtitulos_region: v === 'region' ? true : prev.subtitulos_region,
                }))
              }}>
              <option value="alfabetico">Alfabético (por nombre)</option>
              <option value="region">Por región / DO</option>
              <option value="precio_asc">Por precio ascendente</option>
              <option value="uva">Por uva</option>
              <option value="anada">Por añada (más nuevas primero)</option>
            </select>
          </div>
          {opciones.orden_vinos === 'region' && (
            <>
              <div className="cpdf-field">
                <label htmlFor="cpdf-ordens">Dentro del grupo</label>
                <select id="cpdf-ordens" value={opciones.orden_secundario}
                  onChange={e => setOp('orden_secundario', e.target.value)}>
                  <option value="precio_asc">Precio ascendente</option>
                  <option value="alfabetico">Alfabético</option>
                </select>
              </div>
              <label className="cpdf-field--check">
                <input type="checkbox"
                  checked={opciones.subtitulos_region}
                  disabled={opciones.orden_modo === 'manual'}
                  onChange={e => setOp('subtitulos_region', e.target.checked)} />
                Mostrar subtítulo de región
                {opciones.orden_modo === 'manual' && (
                  <span className="cpdf-sub"> (no aplica en manual)</span>
                )}
              </label>
            </>
          )}
          <label className="cpdf-field--check">
            <input type="checkbox" checked={form.carta_incluir_bodega_anada}
              onChange={e => set('carta_incluir_bodega_anada', e.target.checked)} />
            Incluir bodega y añada en la 2ª línea
          </label>
        </details>

        <details className="cpdf-panel">
          <summary>Precios y copa</summary>
          <div className="cpdf-field">
            <label htmlFor="cpdf-prec">Formato de precio</label>
            <select id="cpdf-prec" value={opciones.precio_formato}
              onChange={e => setOp('precio_formato', e.target.value)}>
              <option value="con_euro">Con € (24 €)</option>
              <option value="sin_euro">Sin € (24)</option>
            </select>
          </div>
          {opciones.precio_formato === 'sin_euro' && (
            <label className="cpdf-field--check">
              <input type="checkbox" checked={opciones.nota_euros}
                onChange={e => setOp('nota_euros', e.target.checked)} />
              Añadir nota “Precios en euros, IVA incluido”
            </label>
          )}
          <div className="cpdf-field">
            <label htmlFor="cpdf-copa">Precio por copa</label>
            <select
              id="cpdf-copa"
              value={opciones.copa_modo}
              disabled={vinosConCopa === 0}
              onChange={e => setOp('copa_modo', e.target.value)}
            >
              <option value="no">No mostrar</option>
              <option value="junto">Junto al precio de botella</option>
              <option value="seccion">Sección “Por copa” aparte</option>
              <option value="ambos">Ambos (sección + junto)</option>
            </select>
            <p className="cpdf-sub" style={{ fontSize: 11, marginTop: 4 }}>
              {vinosConCopa > 0
                ? <><strong>{vinosConCopa}</strong> vinos con precio por copa.</>
                : <>Ningún vino tiene precio por copa. Añade `precio_copa` a los
                   vinos desde el panel del restaurante para habilitar las
                   opciones de copa.</>}
            </p>
          </div>
          {vinosConCopa > 0 && opciones.copa_modo === 'no' && (
            <div className="cpdf-contrast-warn">
              Esta carta tiene <strong>{vinosConCopa}</strong> vinos por copa;
              actívalos seleccionando una opción distinta de “No mostrar”.
            </div>
          )}
          {opciones.copa_modo === 'ambos' && total > 60 && (
            <div className="cpdf-contrast-warn">
              El modo “Ambos” duplica los vinos (sección + junto): con {total} vinos
              la carta puede necesitar 3+ páginas. Considera “Junto” o activar
              densidad “Compacto extra” en Avanzado.
            </div>
          )}
        </details>

        <details className="cpdf-panel">
          <summary>QR a la carta digital</summary>
          {!qrPermitido && (
            <div className="cpdf-contrast-warn">
              El restaurante no tiene carta pública activa: el QR no se mostrará.
            </div>
          )}
          <label className="cpdf-field--check">
            <input type="checkbox" checked={opciones.qr.activo}
              onChange={e => setOpQr('activo', e.target.checked)} />
            Mostrar QR en el PDF
          </label>
          <div className="cpdf-field">
            <label>Posición</label>
            <select value={opciones.qr.posicion}
              onChange={e => setOpQr('posicion', e.target.value)}>
              {POSICIONES_QR.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          {String(opciones.qr.posicion || '').startsWith('pie-') && (
            <div className="cpdf-contrast-warn">
              El QR en el pie puede añadir una página en cartas largas.
              Por defecto se recomienda <strong>cabecera-der</strong>,
              que vive en el hero y no consume altura del cuerpo.
            </div>
          )}
          <div className="cpdf-field">
            <label>Tamaño: {opciones.qr.tamano_mm} mm</label>
            <input type="range" min={10} max={40} step={1} value={opciones.qr.tamano_mm}
              onChange={e => setOpQr('tamano_mm', Number(e.target.value))} />
          </div>
          <div className="cpdf-field">
            <label>Texto bajo el QR</label>
            <input type="text" value={opciones.qr.texto} maxLength={140}
              onChange={e => setOpQr('texto', e.target.value)} />
            <p className="cpdf-sub" style={{ fontSize: 11, marginTop: 4 }}>
              La versión en inglés se edita en <em>Traducciones (inglés)</em>.
            </p>
          </div>
        </details>

        {features.carta_digital_diseno_pdf === true && (
          <details className="cpdf-panel" open={disenoDigital || undefined}>
            <summary>Carta digital</summary>
            <label className="cpdf-check" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 6 }}>
              <input type="checkbox" checked={disenoDigital}
                onChange={e => setDisenoDigital(e.target.checked)} />
              <span>Aplicar este diseño también a la carta digital</span>
            </label>
            <p className="cpdf-sub" style={{ fontSize: 11, marginTop: 4 }}>
              La carta del QR usará los colores, fuentes, logos, textos y el
              orden de secciones que tengas <strong>guardados</strong> aquí. Búsqueda,
              filtros, comparar y sumiller siguen igual. Si desmarcas la
              casilla, vuelve al diseño de siempre.
            </p>
            {features.carta_digital_diseno_pdf_pendiente && (
              <p className="cpdf-sub" style={{ fontSize: 11 }}>
                Pendiente de aplicar la migración
                <code> sql/0018_carta_digital_diseno_pdf.sql</code>.
              </p>
            )}
          </details>
        )}

        <details className="cpdf-panel">
          <summary>Avanzado</summary>
          <p className="cpdf-sub" style={{ fontSize: 11, marginTop: 4 }}>
            El crédito discreto “Carta Viva × @cataconjuanjo” forma parte de
            la contraprestación por el uso de la herramienta y no se puede
            desactivar.
          </p>
          <div className="cpdf-field">
            <label>Densidad</label>
            <select value={opciones.densidad_forzada}
              onChange={e => setOp('densidad_forzada', e.target.value)}>
              <option value="auto">Auto (compacto &gt; 60 vinos; extra &gt; 90)</option>
              <option value="normal">Normal</option>
              <option value="compacto">Compacto</option>
              <option value="compacto-extra">Compacto extra (8pt, hero mínimo)</option>
            </select>
          </div>
        </details>

        {/* F4 — Panel de Versiones anteriores. Solo si la feature flag
            está ON. Si la tabla no está aplicada aún, muestra un aviso
            discreto en vez de error. */}
        {features.carta_pdf_servidor && (
          <details className="cpdf-panel">
            <summary>
              Versiones anteriores
              {versiones.length > 0 && (
                <span className="cpdf-sub" style={{ marginLeft: 8, fontSize: 11 }}>
                  · {versiones.length}
                </span>
              )}
            </summary>
            {versionesTablaPendiente ? (
              <p className="cpdf-sub" style={{ fontSize: 11 }}>
                Las versiones se activarán cuando se aplique la migración
                <code> add_carta_pdf_versiones.up.sql</code>.
              </p>
            ) : (
              <>
                <p className="cpdf-sub" style={{ fontSize: 11, marginBottom: 6 }}>
                  Cada vez que generas un PDF, se archivan hasta las
                  últimas 20 cartas. Puedes descargar o volver a cargar
                  su configuración.
                </p>
                {cargandoVersiones && versiones.length === 0 ? (
                  <p className="cpdf-sub" style={{ fontSize: 11 }}>Cargando versiones…</p>
                ) : versiones.length === 0 ? (
                  <p className="cpdf-sub" style={{ fontSize: 11 }}>
                    Aún no has generado ninguna carta. Pulsa <em>Descargar PDF</em> para crear la primera.
                  </p>
                ) : (
                  <ul className="cpdf-versiones">
                    {versiones.map(v => (
                      <li key={v.id} className="cpdf-version">
                        <div className="cpdf-version__meta">
                          <strong>{new Date(v.created_at).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}</strong>
                          <span className="cpdf-sub" style={{ fontSize: 11 }}>
                            {' · '}{v.idioma === 'en' ? 'EN' : 'ES'}
                            {v.plantilla ? ` · ${v.plantilla}` : ''}
                            {v.paginas ? ` · ${v.paginas} pág${v.paginas > 1 ? 's' : ''}` : ''}
                            {v.bytes ? ` · ${Math.round(v.bytes / 1024)} KB` : ''}
                          </span>
                        </div>
                        <div className="cpdf-version__actions">
                          <button type="button" className="cpdf-btn cpdf-btn--ghost"
                            onClick={() => descargarVersion(v.id)}>Descargar</button>
                          <button type="button" className="cpdf-btn cpdf-btn--ghost"
                            onClick={() => descargarVersionYCargarConfig(v.id)}
                            title="Carga la configuración (colores, plantilla, secciones) en el editor sin guardarla">
                            Cargar configuración
                          </button>
                          <button type="button" className="cpdf-btn cpdf-manual__borrar"
                            onClick={() => borrarVersionLocal(v.id)}>Borrar</button>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </details>
        )}

        <div className="cpdf-actions">
          <button type="button" className="cpdf-btn cpdf-btn--ghost"
            onClick={guardar} disabled={guardando}>
            {guardando ? 'Guardando…' : 'Guardar cambios'}
          </button>
          <button type="button" className="cpdf-btn cpdf-btn--primary"
            onClick={abrirImpresion}
            disabled={hayCambios || guardando || generando}
            title={hayCambios
              ? 'Guarda los cambios primero'
              : features.carta_pdf_servidor
                ? 'Genera el PDF en el servidor y lo descarga'
                : 'Abre el PDF en una pestaña nueva'}>
            {generando
              ? 'Generando PDF…'
              : idiomaEditor === 'en' ? 'Descargar PDF (EN)' : 'Descargar PDF'}
          </button>
        </div>
      </aside>

      <div className="cpdf-shell__main">
        <VistaPreviaEscalada>
          <CartaImprimible
            restaurante={restaurante}
            secciones={secciones}
            config={configPreview}
            idioma={idiomaEditor}
          />
        </VistaPreviaEscalada>
      </div>

      {status.text && (
        <div className={`cpdf-status cpdf-status--${status.kind || 'ok'}`}>
          {status.text}
        </div>
      )}
    </main>
  )
}

// Vista previa A4 escalada al ancho disponible (móvil). La hoja mide 210mm
// (~794 px); si no cabe se reduce con transform y se fija la altura escalada
// para mantener la proporción. En escritorio la escala es 1 y no se aplica
// ningún estilo. El PDF sale de /imprimir/carta-pdf, no de este DOM.
function VistaPreviaEscalada({ children }) {
  const outerRef = useRef(null)
  const innerRef = useRef(null)
  const [ajuste, setAjuste] = useState({ escala: 1, alto: null })

  useEffect(() => {
    const outer = outerRef.current
    const inner = innerRef.current
    if (!outer || !inner || typeof ResizeObserver === 'undefined') return undefined
    // ResizeObserver dispara una primera vez al observar: no hace falta medir a mano.
    // Se mide la HOJA (primer hijo), no el envoltorio: su altura no depende del
    // height que fijamos aquí. Antes, con align-items:stretch, el envoltorio se
    // estiraba al height escalado y cada medición lo reducía otra vez (→ 1 px).
    const medir = () => {
      const hoja = inner.firstElementChild || inner
      const disponible = outer.clientWidth
      const natural = Math.max(hoja.scrollWidth, hoja.offsetWidth) // sin transform
      const altoReal = Math.max(hoja.scrollHeight, hoja.offsetHeight)
      const escala = natural > 0 && disponible > 0 ? Math.min(1, disponible / natural) : 1
      const alto = escala < 1 && altoReal > 0 ? Math.ceil(altoReal * escala) : null
      setAjuste(prev => (prev.escala === escala && prev.alto === alto ? prev : { escala, alto }))
    }
    const observer = new ResizeObserver(medir)
    observer.observe(outer)
    observer.observe(inner)
    if (inner.firstElementChild) observer.observe(inner.firstElementChild)
    // La hoja cambia de contenido (secciones, fuentes): re-observar si se sustituye
    const mutaciones = new MutationObserver(() => {
      if (inner.firstElementChild) observer.observe(inner.firstElementChild)
      medir()
    })
    mutaciones.observe(inner, { childList: true })
    return () => {
      observer.disconnect()
      mutaciones.disconnect()
    }
  }, [])

  const escalada = ajuste.escala < 1
  return (
    <div
      ref={outerRef}
      className={`cpdf-preview-fit${escalada ? ' is-scaled' : ''}`}
      style={escalada && ajuste.alto ? { height: ajuste.alto } : undefined}
    >
      <div
        ref={innerRef}
        className="cpdf-preview-fit__inner"
        style={escalada ? { transform: `scale(${ajuste.escala})` } : undefined}
      >
        {children}
      </div>
    </div>
  )
}

function SelectFuente({ id, valor, onChange, soloCuerpo = false, disabled = false }) {
  return (
    <select id={id} value={valor} disabled={disabled} onChange={e => onChange(e.target.value)}>
      <option value="actual">Actual (sin cambio)</option>
      {FUENTES_POR_GRUPO.map(g => {
        const items = CATALOGO_FUENTES.filter(f => f.grupo === g.grupo
          && (!soloCuerpo || !f.soloTitulo))
        if (items.length === 0) return null
        return (
          <optgroup key={g.grupo} label={g.label}>
            {items.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
          </optgroup>
        )
      })}
    </select>
  )
}

// ── PlantillaCard: mini-previsualización CSS real de cada tarjeta ──
// Muestra el fondo, el color del título y la familia tipográfica
// REALES de cada plantilla (no un simple punto de color). Para
// 'clasica' (legacy_proxy) usa el fondo y acento del restaurante;
// para 'personalizada' usa los overrides/form activos.
function PlantillaCard({ plantilla, activo, onClick, nombrePreview, fondoLegacy, acentoLegacy }) {
  // Resuelve fondo + acento + fuente_titulo para pintar la miniatura.
  // No depende del catálogo porque algunos tipos NO tienen fondo propio.
  let bg, acento, fuenteTitulo, colorTitulo
  if (plantilla.tipo === 'fija') {
    bg = plantilla.fondo
    acento = plantilla.color_acento
    fuenteTitulo = plantilla.fuente_titulo
    colorTitulo = plantilla.color_acento
  } else if (plantilla.tipo === 'legacy_proxy') {
    bg = fondoLegacy || '#1a1a2e'
    acento = acentoLegacy || '#c9a96e'
    fuenteTitulo = plantilla.fuente_titulo
    colorTitulo = acento
  } else {
    // personalizada → mostrar la miniatura con fondo claro neutro y
    // tipo "en blanco" (no comprometemos ningún color específico).
    bg = '#f4f4f4'
    acento = '#555555'
    fuenteTitulo = 'eb-garamond'
    colorTitulo = '#1a1a1a'
  }
  const stackTitulo = stackFuente(fuenteTitulo, { paraTitulo: true })
  return (
    <button
      type="button"
      className={`cpdf-plantilla-card${activo ? ' is-active' : ''}`}
      onClick={onClick}
      aria-pressed={activo}
      title={plantilla.descripcion}
    >
      <span className="cpdf-plantilla-card__preview" style={{ background: bg }} aria-hidden="true">
        <span className="cpdf-plantilla-card__title"
          style={{ fontFamily: stackTitulo, color: colorTitulo }}>
          {(nombrePreview || 'Vinos').slice(0, 14)}
        </span>
        <span className="cpdf-plantilla-card__rule" style={{ background: acento }} />
      </span>
      <span className="cpdf-plantilla-card__label">{plantilla.label}</span>
    </button>
  )
}

// ── F2 — Orden manual: UI de secciones ──────────────────────────────
// Sin librería de drag-and-drop: botones subir/bajar + desplegable
// "Mover a…". Accesible por teclado y usable en móvil.
function ListaManualSecciones({
  secciones, vinos, buscador, onBuscador,
  onCrear, onRenombrar, onRenombrarBlur,
  onRenombrarEn, onRenombrarEnBlur,
  onBorrar, onMoverSeccion,
  onMoverVino, onMoverVinoA, onOrdenarSeccionPor,
  otrosTitulo, onOtrosTitulo, onOtrosTituloBlur,
  ocultarSinAsignar, onOcultarSinAsignar,
}) {
  // Resuelve ids a objetos y calcula sin asignar.
  const { secciones: seccionesResueltas, vinosSinAsignar, idsHuerfanos } = useMemo(
    () => resolverSeccionesManual(vinos, secciones),
    [vinos, secciones]
  )
  const filtra = v => {
    if (!buscador) return true
    const q = buscador.toLowerCase()
    return (
      String(v.nombre || '').toLowerCase().includes(q)
      || String(v.bodega || '').toLowerCase().includes(q)
      || String(v.region || '').toLowerCase().includes(q)
    )
  }
  const totalEnSecciones = seccionesResueltas.reduce((n, s) => n + s.vinos.length, 0)

  return (
    <div className="cpdf-manual">
      <div className="cpdf-field">
        <input
          type="search"
          placeholder="Buscar vino, bodega o región…"
          value={buscador}
          onChange={e => onBuscador(e.target.value)}
          aria-label="Buscar vinos en el orden manual"
        />
      </div>

      <div className="cpdf-manual__toolbar">
        <button type="button" className="cpdf-btn cpdf-btn--ghost" onClick={onCrear}>
          + Añadir sección
        </button>
        <span className="cpdf-sub" style={{ fontSize: 11 }}>
          {secciones.length}/{LIMITE_SECCIONES_MANUAL} secciones · {totalEnSecciones}/{vinos.length} vinos asignados
        </span>
      </div>

      {idsHuerfanos.length > 0 && (
        <div className="cpdf-contrast-warn" style={{ marginTop: 6 }}>
          {idsHuerfanos.length} vino{idsHuerfanos.length > 1 ? 's' : ''} guardado{idsHuerfanos.length > 1 ? 's' : ''} ya no exist{idsHuerfanos.length > 1 ? 'en' : 'e'} o no está{idsHuerfanos.length > 1 ? 'n' : ''} visible{idsHuerfanos.length > 1 ? 's' : ''}. Se ignora{idsHuerfanos.length > 1 ? 'n' : ''} en el PDF.
        </div>
      )}

      {seccionesResueltas.map((sec, idxSec) => (
        <fieldset key={sec.id} className="cpdf-manual__seccion">
          <legend>Sección {idxSec + 1}</legend>
          <div className="cpdf-manual__sec-head">
            <input
              type="text"
              value={sec.titulo}
              maxLength={LIMITE_TITULO_SECCION}
              onChange={e => onRenombrar(sec.id, e.target.value)}
              onBlur={() => onRenombrarBlur && onRenombrarBlur(sec.id)}
              aria-label="Nombre de la sección"
              className="cpdf-manual__titulo"
            />
            <div className="cpdf-manual__sec-actions">
              <button type="button" aria-label="Subir sección"
                onClick={() => onMoverSeccion(sec.id, -1)}
                disabled={idxSec === 0}>↑</button>
              <button type="button" aria-label="Bajar sección"
                onClick={() => onMoverSeccion(sec.id, +1)}
                disabled={idxSec === seccionesResueltas.length - 1}>↓</button>
              <select
                aria-label="Ordenar esta sección por…"
                value=""
                onChange={e => {
                  if (!e.target.value) return
                  onOrdenarSeccionPor(sec.id, e.target.value)
                  e.target.value = ''
                }}
              >
                <option value="">Ordenar por…</option>
                <option value="alfabetico">Nombre</option>
                <option value="precio_asc">Precio</option>
                <option value="region">Región / DO</option>
                <option value="anada">Añada (más nuevas)</option>
              </select>
              <button type="button" className="cpdf-manual__borrar"
                onClick={() => onBorrar(sec.id)}>Borrar</button>
            </div>
          </div>
          {/* F3 — Título en inglés (plegable, opcional). Si queda
              vacío, el renderer hace fallback al título en español. */}
          {onRenombrarEn && (
            <details className="cpdf-manual__titulo-en">
              <summary className="cpdf-sub" style={{ fontSize: 11 }}>
                Título en inglés
                {sec.titulo_en ? ' · ' + sec.titulo_en : ' — vacío (se usará el español)'}
              </summary>
              <div className="cpdf-field" style={{ marginTop: 6 }}>
                <input
                  type="text"
                  value={sec.titulo_en || ''}
                  maxLength={LIMITE_TITULO_SECCION}
                  placeholder="Ej.: Reds from Rioja"
                  onChange={e => onRenombrarEn(sec.id, e.target.value)}
                  onBlur={() => onRenombrarEnBlur && onRenombrarEnBlur(sec.id)}
                  aria-label="Título de la sección en inglés"
                />
              </div>
            </details>
          )}
          <ul className="cpdf-manual__vinos">
            {sec.vinos.filter(filtra).map((v, i) => (
              <li key={v.id} className="cpdf-manual__vino">
                <span className="cpdf-manual__vino-nombre">
                  {v.nombre}
                  {v.bodega ? <span className="cpdf-sub"> · {v.bodega}</span> : null}
                </span>
                <span className="cpdf-manual__vino-actions">
                  <button type="button" aria-label="Subir vino"
                    onClick={() => onMoverVino(sec.id, v.id, -1)}
                    disabled={i === 0 || !!buscador}>↑</button>
                  <button type="button" aria-label="Bajar vino"
                    onClick={() => onMoverVino(sec.id, v.id, +1)}
                    disabled={i === sec.vinos.length - 1 || !!buscador}>↓</button>
                  <select
                    aria-label="Mover a otra sección"
                    value=""
                    onChange={e => {
                      if (!e.target.value) return
                      onMoverVinoA(v.id, e.target.value)
                      e.target.value = ''
                    }}
                  >
                    <option value="">Mover a…</option>
                    {seccionesResueltas
                      .filter(s => s.id !== sec.id)
                      .map(s => <option key={s.id} value={s.id}>{s.titulo}</option>)}
                    <option value="__sin_asignar__">— Sin asignar</option>
                  </select>
                </span>
              </li>
            ))}
            {sec.vinos.length === 0 && (
              <li className="cpdf-sub" style={{ fontSize: 11, padding: '4px 6px' }}>
                Sección vacía — no se imprimirá hasta que añadas vinos.
              </li>
            )}
          </ul>
        </fieldset>
      ))}

      {/* Sección virtual: vinos sin asignar */}
      <fieldset className="cpdf-manual__seccion cpdf-manual__seccion--otros">
        <legend>Sin asignar → «{otrosTitulo}»</legend>
        <div className="cpdf-field">
          <label>Nombre del bloque final</label>
          <input
            type="text"
            value={otrosTitulo}
            maxLength={LIMITE_TITULO_SECCION}
            onChange={e => onOtrosTitulo(e.target.value)}
            onBlur={() => onOtrosTituloBlur && onOtrosTituloBlur()}
            aria-label="Título de la sección automática de vinos sin asignar"
          />
          <label className="cpdf-field--check" style={{ marginTop: 6 }}>
            <input type="checkbox" checked={ocultarSinAsignar}
              onChange={e => onOcultarSinAsignar(e.target.checked)} />
            Ocultar vinos sin asignar
          </label>
          {ocultarSinAsignar && vinosSinAsignar.length > 0 && (
            <div className="cpdf-contrast-warn" style={{ marginTop: 4 }}>
              {vinosSinAsignar.length} vino{vinosSinAsignar.length > 1 ? 's' : ''} sin asignar NO aparecerá{vinosSinAsignar.length > 1 ? 'n' : ''} en la carta.
            </div>
          )}
        </div>
        <ul className="cpdf-manual__vinos">
          {vinosSinAsignar.filter(filtra).map(v => (
            <li key={v.id} className="cpdf-manual__vino">
              <span className="cpdf-manual__vino-nombre">
                {v.nombre}
                {v.bodega ? <span className="cpdf-sub"> · {v.bodega}</span> : null}
              </span>
              <span className="cpdf-manual__vino-actions">
                {seccionesResueltas.length > 0 ? (
                  <select
                    aria-label="Mover a sección"
                    value=""
                    onChange={e => {
                      if (!e.target.value) return
                      onMoverVinoA(v.id, e.target.value)
                      e.target.value = ''
                    }}
                  >
                    <option value="">Mover a…</option>
                    {seccionesResueltas.map(s =>
                      <option key={s.id} value={s.id}>{s.titulo}</option>)}
                  </select>
                ) : (
                  <span className="cpdf-sub" style={{ fontSize: 11 }}>
                    Crea primero una sección
                  </span>
                )}
              </span>
            </li>
          ))}
          {vinosSinAsignar.length === 0 && (
            <li className="cpdf-sub" style={{ fontSize: 11, padding: '4px 6px' }}>
              Todos los vinos están asignados.
            </li>
          )}
        </ul>
      </fieldset>
    </div>
  )
}

export default CartaPdfEditor
