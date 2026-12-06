/**
 * Carta digital con el diseño de la Carta PDF (opcional, OFF por defecto).
 *
 * Funciones PURAS (sin DOM ni red) que traducen la configuración PDF
 * GUARDADA de un restaurante (columnas de `restaurantes` + jsonb
 * `carta_pdf_opciones`, ya presentes en la respuesta de
 * /api/public/restaurante/[slug]?carta=1) a lo que necesita la carta
 * digital: tema de color legible (AA), fuentes, textos ES/EN, logos y
 * secciones.
 *
 * Solo se usa cuando las DOS barreras están en ON:
 *   1. flag de entorno CARTA_DIGITAL_DISENO_PDF (ver cartaDigitalDisenoPdfFlag.js)
 *   2. casilla por restaurante `restaurantes.carta_digital_diseno_pdf`
 * Con cualquiera en OFF la carta digital no importa este módulo.
 *
 * Qué NO se traslada del PDF: densidad, QR, tamaño A4, saltos de página,
 * marca de agua y `ocultar_sin_asignar` (en la carta digital nunca
 * desaparece un vino público).
 */

import {
  normalizarOpcionesCartaPdf,
  resolverSeccionesManual,
  ordenarVinosSeccion,
  formatearPrecioPdf,
  lineaOrigenVino,
  notaIvaParaPie,
} from './cartaPdfUtils.js'
import { resolverTemaCarta } from './cartaPdfTema.js'
import { contrasteEntre, normalizarHex, luminancia } from './cartaPdfColor.js'
import { ordenTiposVino, etiquetasTipoVino, normalizarTipo } from './winePresentation.js'
import { t } from '../components/cartaImprimible/i18n/index.js'

export const AA_TEXTO = 4.5

export const PIE_DEFAULT = {
  es: 'Los precios de esta carta están indicados en Euros € e incluyen el 10% de IVA.',
  en: 'Prices on this list are in euros (€) and include 10% VAT.',
}

// ── Color ────────────────────────────────────────────────────────────────

function hexARgb(hex) {
  const n = normalizarHex(hex)
  if (!n) return null
  return [1, 3, 5].map(i => parseInt(n.slice(i, i + 2), 16))
}

function rgbAHex(rgb) {
  return '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
}

/** Mezcla lineal en sRGB: peso 0 → a, peso 1 → b. */
export function mezclarHex(a, b, peso) {
  const ra = hexARgb(a)
  const rb = hexARgb(b)
  if (!ra || !rb) return normalizarHex(a) || normalizarHex(b) || '#000000'
  const p = Math.max(0, Math.min(1, peso))
  return rgbAHex(ra.map((v, i) => v + (rb[i] - v) * p))
}

/**
 * Devuelve `fg` si alcanza `minimo` contra `bg`. Si no, lo desplaza hacia
 * negro o blanco (el extremo que más contraste da contra `bg`) en pasos
 * del 5 % hasta cumplir. Siempre devuelve un color que cumple, porque
 * negro o blanco puro superan 4.5:1 contra cualquier fondo.
 */
export function asegurarContraste(fg, bg, minimo = AA_TEXTO) {
  const f = normalizarHex(fg)
  const b = normalizarHex(bg)
  if (!b) return f || '#111111'
  if (f && (contrasteEntre(f, b) || 0) >= minimo) return f
  const extremo = (contrasteEntre('#000000', b) || 0) >= (contrasteEntre('#ffffff', b) || 0) ? '#000000' : '#ffffff'
  const base = f || extremo
  for (let paso = 1; paso <= 20; paso++) {
    const c = mezclarHex(base, extremo, paso / 20)
    if ((contrasteEntre(c, b) || 0) >= minimo) return c
  }
  return extremo
}

/**
 * Tema de la carta digital a partir del tema del PDF. Las "fichas" son
 * una superficie ligeramente separada del fondo; todo texto se garantiza
 * a contraste AA (4.5:1) contra la superficie sobre la que se pinta.
 */
export function temaDigitalDesdePdf(temaPdf) {
  const fondo = normalizarHex(temaPdf?.fondo) || '#1a1a2e'
  const fondoClaro = (luminancia(fondo) ?? 0) > 0.5
  const textoBase = normalizarHex(temaPdf?.colorTexto) || (fondoClaro ? '#111111' : '#f6f4f0')
  // Ficha: en fondos claros, un papel más luminoso; en oscuros, un velo
  // del color de texto sobre el fondo (misma familia cromática).
  let ficha = fondoClaro ? mezclarHex(fondo, '#ffffff', 0.6) : mezclarHex(fondo, textoBase, 0.07)
  // Si el fondo es casi blanco la ficha no se distingue: oscurecemos un poco.
  if ((contrasteEntre(ficha, fondo) || 1) < 1.04) ficha = mezclarHex(fondo, textoBase, 0.035)
  const texto = asegurarContraste(textoBase, ficha)
  const textoSecundario = asegurarContraste(
    asegurarContraste(temaPdf?.textoSecundario || texto, ficha),
    ficha,
  )
  const textoSobreFondo = asegurarContraste(textoBase, fondo)
  const acento = normalizarHex(temaPdf?.acento) || '#c9a96e'
  // Títulos de sección y precios usan el acento: AA contra fondo y ficha.
  const acentoSobreFondo = asegurarContraste(temaPdf?.acentoTexto || acento, fondo)
  const acentoSobreFicha = asegurarContraste(temaPdf?.acentoTexto || acento, ficha)
  // Banda oscura de la cabecera (donde van logo y nombre): derivada del
  // fondo y siempre oscura, para que el texto claro llegue a AA aunque la
  // foto del banner tenga zonas claras (la foto se funde en esta banda).
  const { banda: heroBanda, texto: heroTexto, textoSuave: heroTextoSuave } = coloresCabeceraBanda(fondo)
  // Superficie "acentuada" (chip "Vinos por copa"): ficha teñida de acento.
  const superficieAcento = mezclarHex(ficha, acento, 0.16)
  const textoSobreAcento = asegurarContraste(fondoClaro ? '#ffffff' : fondo, acento)
  return {
    plantillaId: temaPdf?.plantillaId || null,
    separador: temaPdf?.separadorSeccion || 'linea-fina',
    heroBanda,
    heroTexto,
    heroTextoSuave,
    superficieAcento,
    textoSobreSuperficieAcento: asegurarContraste(texto, superficieAcento),
    textoSecundarioSobreSuperficieAcento: asegurarContraste(textoSecundario, superficieAcento),
    textoSobreAcento,
    fondo,
    fondoClaro,
    ficha,
    fichaBorde: mezclarHex(ficha, texto, 0.16),
    texto,
    textoSecundario,
    textoSobreFondo,
    textoSecundarioSobreFondo: asegurarContraste(temaPdf?.textoSecundario || textoSobreFondo, fondo),
    acento,
    acentoSobreFondo,
    acentoSobreFicha,
    fuenteTitulo: temaPdf?.fuenteTitulo || 'eb-garamond',
    fuenteCuerpo: temaPdf?.fuenteCuerpo || 'jetbrains-mono',
    cuerpoMono: FUENTES_MONO.has(temaPdf?.fuenteCuerpo || 'jetbrains-mono'),
  }
}

const FUENTES_MONO = new Set(['jetbrains-mono', 'ibm-plex-mono', 'space-mono', 'courier-prime'])

// ── Cabecera "banda" (común a la rama ON y a la carta estándar) ─────────

/**
 * Colores de la cabecera banda a partir de un color de fondo: banda
 * siempre oscura derivada del fondo, texto claro y texto suave, ambos con
 * AA (4,5:1) garantizado contra la banda.
 */
export function coloresCabeceraBanda(fondoHex) {
  const fondo = normalizarHex(fondoHex) || '#1a1a2e'
  const fondoClaro = (luminancia(fondo) ?? 0) > 0.5
  const banda = mezclarHex(fondo, '#000000', fondoClaro ? 0.82 : 0.5)
  const texto = asegurarContraste('#fffaf3', banda)
  const textoSuave = asegurarContraste(mezclarHex(texto, banda, 0.22), banda)
  return { banda, texto, textoSuave }
}

/**
 * Cabecera nueva en la carta ESTÁNDAR (flag CARTA_CABECERA_NUEVA): colores
 * desde color_fondo (el mismo fondo por defecto que pinta la carta, #fffaf0)
 * y acento (solo para el foco) desde color_acento / color_primario.
 */
export function coloresCabeceraEstandar(restaurante) {
  const fondo = normalizarHex(String(restaurante?.color_fondo || '').toLowerCase()) || '#fffaf0'
  const colores = coloresCabeceraBanda(fondo)
  const acentoBase = normalizarHex(String(restaurante?.color_acento || restaurante?.color_primario || '').toLowerCase()) || '#c9a96e'
  // El foco (outline) va sobre la banda: contraste ≥ 3:1 (componente UI).
  return { ...colores, acento: asegurarContraste(acentoBase, colores.banda, 3) }
}

// ── Configuración ────────────────────────────────────────────────────────

/**
 * Resuelve todo el diseño a partir del restaurante tal como lo devuelve
 * la API pública. Devuelve null si falta algo esencial o si algo falla:
 * el llamador cae SIEMPRE a la carta actual.
 */
export function resolverDisenoPdfDigital(restaurante) {
  try {
    if (!restaurante || typeof restaurante !== 'object') return null
    const raw = restaurante.carta_pdf_opciones
    if (raw !== undefined && raw !== null && typeof raw !== 'object') return null
    const opciones = normalizarOpcionesCartaPdf(raw || {})
    // Compat v1 (igual que el editor): el antiguo toggle "mostrar copa".
    if (restaurante.carta_mostrar_copa === true && opciones.copa_modo === 'no') {
      opciones.copa_modo = 'junto'
    }
    const temaPdf = resolverTemaCarta(opciones, {
      restauranteAcento: restaurante.color_acento,
      restauranteFondo: restaurante.color_fondo,
    })
    const tema = temaDigitalDesdePdf(temaPdf)

    const explicitos = (opciones.logos || []).filter(l => l && l.url && l.posicion !== 'marca-agua')
    const logosCabecera = explicitos.length > 0
      ? explicitos.filter(l => String(l.posicion).startsWith('cabecera-'))
      : (restaurante.logo_url ? [{ url: restaurante.logo_url, posicion: 'cabecera-izq' }] : [])
    const logosPie = explicitos.filter(l => String(l.posicion).startsWith('pie-'))

    return {
      opciones,
      tema,
      logosCabecera: logosCabecera.slice(0, 4),
      logosPie: logosPie.slice(0, 4),
      incluirBodegaAnada: restaurante.carta_incluir_bodega_anada === true,
      descripcion: {
        es: restaurante.carta_descripcion || '',
        en: opciones.descripcion_en || restaurante.carta_descripcion || '',
      },
      pieBase: {
        es: restaurante.carta_pie_texto || '',
        en: opciones.pie_en || restaurante.carta_pie_texto || '',
      },
    }
  } catch {
    return null
  }
}

export function textoDescripcion(diseno, idioma) {
  return idioma === 'en' ? diseno.descripcion.en : diseno.descripcion.es
}

/** Pie legal: texto propio (con EN) o el texto por defecto + nota IVA. */
export function textoPie(diseno, idioma) {
  const lang = idioma === 'en' ? 'en' : 'es'
  const base = diseno.pieBase[lang] || PIE_DEFAULT[lang]
  const nota = notaIvaParaPie({
    precio_formato: diseno.opciones.precio_formato,
    nota_euros: diseno.opciones.nota_euros,
    carta_pie_texto: base,
    idioma: lang,
  })
  return [base, nota].filter(Boolean).join(' · ')
}

export function formatearPrecio(diseno, valor) {
  return formatearPrecioPdf(valor, { conEuro: diseno.opciones.precio_formato !== 'sin_euro' })
}

export function segundaLinea(diseno, vino) {
  return lineaOrigenVino(vino, {
    incluirBodega: diseno.incluirBodegaAnada,
    incluirAnada: diseno.incluirBodegaAnada,
  })
}

// ── Secciones ────────────────────────────────────────────────────────────

function tipoDe(vino) {
  return normalizarTipo(vino?.tipo) || String(vino?.tipo || '').toLowerCase() || 'otros'
}

function pluralTipo(tipo, idioma) {
  const clave = `pdf.tipo.plural.${tipo}`
  const tr = t(clave, idioma)
  if (tr && tr !== clave) return tr
  const plural = etiquetasTipoVino().plural?.[tipo]
  if (plural) return plural
  if (tipo === 'otros') return idioma === 'en' ? 'Other wines' : 'Otros'
  return tipo.charAt(0).toUpperCase() + tipo.slice(1)
}

/**
 * Secciones a pintar para la lista (ya filtrada por búsqueda/filtros) de
 * vinos. Misma semántica que CartaImprimible salvo:
 *   - se incluyen vinos sin precio de botella (en el PDF se omiten);
 *   - en modo manual "Otros vinos" se muestra siempre (ningún vino
 *     público desaparece), aunque el PDF tenga `ocultar_sin_asignar`.
 *
 * @returns {Array<{id, label, vinos, grupos, esCopa}>}
 */
export function construirSeccionesDigital(diseno, vinos, idioma = 'es') {
  const op = diseno.opciones
  const lang = idioma === 'en' ? 'en' : 'es'
  const lista = (vinos || []).filter(v => v && v.id !== undefined && v.id !== null)
  const ordenar = arr => ordenarVinosSeccion(arr, op.orden_vinos, op.orden_secundario, lang)

  // Sección virtual "Por copa" (copa_modo seccion/ambos).
  let seccionCopa = null
  let idsExcluir = new Set()
  if (op.copa_modo === 'seccion' || op.copa_modo === 'ambos') {
    const conCopa = lista.filter(v => Number(v.precio_copa) > 0)
    if (conCopa.length > 0) {
      seccionCopa = { id: '__copa__', label: t('pdf.seccion.copa', lang), vinos: ordenar(conCopa).lista, grupos: null, esCopa: true }
      if (op.copa_modo === 'seccion') idsExcluir = new Set(conCopa.map(v => String(v.id)))
    }
  }
  const sinCopa = lista.filter(v => !idsExcluir.has(String(v.id)))

  let base = []
  if (op.orden_modo === 'manual') {
    const conIdTexto = sinCopa.map(v => (typeof v.id === 'string' ? v : { ...v, id: String(v.id) }))
    const { secciones, vinosSinAsignar } = resolverSeccionesManual(conIdTexto, op.secciones_manual || [])
    base = secciones.map((s, i) => ({
      id: s.id || `manual-${i}`,
      label: (lang === 'en' && s.titulo_en) || s.titulo,
      vinos: s.vinos,
      grupos: null,
    }))
    if (vinosSinAsignar.length > 0) {
      base.push({
        id: '__otros_vinos__',
        label: (lang === 'en' && op.otros_vinos_titulo_en)
          || (lang === 'en' && op.otros_vinos_titulo === 'Otros vinos' ? t('pdf.otros_vinos', 'en') : null)
          || op.otros_vinos_titulo
          || t('pdf.otros_vinos', lang),
        vinos: ordenar(vinosSinAsignar).lista,
        grupos: null,
      })
    }
  } else {
    const porTipo = new Map()
    for (const v of sinCopa) {
      const tipo = tipoDe(v)
      if (!porTipo.has(tipo)) porTipo.set(tipo, [])
      porTipo.get(tipo).push(v)
    }
    const canon = ordenTiposVino()
    const extras = [...porTipo.keys()].filter(k => !canon.includes(k)).sort()
    const usarSubtitulos = op.subtitulos_region === true && op.orden_vinos === 'region'
    for (const tipo of [...canon, ...extras]) {
      const items = porTipo.get(tipo)
      if (!items || items.length === 0) continue
      const { lista: ordenados, grupos } = ordenar(items)
      base.push({ id: `tipo-${tipo}`, label: pluralTipo(tipo, lang), vinos: ordenados, grupos: usarSubtitulos ? grupos : null })
    }
  }

  const resultado = base.filter(s => s.vinos.length > 0)
  return seccionCopa ? [seccionCopa, ...resultado] : resultado
}

/**
 * Qué precios enseñar en una ficha. `soloCopa` es el chip "Vinos por
 * copa" de la carta digital (se respeta igual que hoy).
 */
export function preciosFicha(diseno, vino, { esSeccionCopa = false, soloCopa = false } = {}) {
  const copa = Number(vino?.precio_copa) > 0 ? formatearPrecio(diseno, vino.precio_copa) : null
  const botella = Number(vino?.precio_botella) > 0 ? formatearPrecio(diseno, vino.precio_botella) : null
  const modo = diseno.opciones.copa_modo
  if (esSeccionCopa) {
    // En modo 'seccion' el vino solo aparece aquí: no perdemos la botella.
    return { copa, botella: modo === 'seccion' ? botella : null }
  }
  if (soloCopa) return { copa, botella: null }
  if (modo === 'junto' || modo === 'ambos') return { copa, botella }
  // 'no' / 'seccion': como hoy, copa solo si no hay botella.
  return { copa: botella ? null : copa, botella }
}
