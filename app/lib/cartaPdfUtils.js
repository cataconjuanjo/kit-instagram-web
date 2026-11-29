/**
 * Utilidades puras para la "Carta imprimible A4" (/admin/carta-pdf/[slug]).
 *
 * Funciones aisladas, sin acceso a DOM ni a red, para que el test unitario
 * en `__tests__/cartaPdfUtils.test.js` pueda cubrir el 100% sin montar
 * componentes React.
 *
 * Decisiones fijas:
 *   - Precio con "€" SIEMPRE (p.ej. "47 €", "12,50 €", "1.235 €").
 *   - Un vino sin `precio_botella` se OMITE del render del PDF, pero se
 *     devuelve en un array aparte `omitidos[]` para poder reportarlo al
 *     sommelier antes de imprimir.
 *   - El orden de secciones sigue `ordenTiposVino()` de winePresentation.js.
 *   - Dentro de cada sección: orden alfabético por `nombre` (estable).
 */

import { ordenTiposVino, etiquetasTipoVino } from './winePresentation.js'
import { t, localeDe } from '../components/cartaImprimible/i18n/index.js'
import { CATALOGO_PLANTILLAS_ID, esIdLegacyMapeable } from './cartaPdfPlantillas.js'
import { normalizarHex as normalizarHexColor } from './cartaPdfColor.js'

// Legacy fallback para los tests y para imports externos que esperan
// los plurales en castellano. El renderer multilingüe usa
// `pluralTipoI18n(tipo, idioma)` (ver más abajo).
const PLURALES = etiquetasTipoVino().plural

/**
 * Devuelve el plural del tipo de vino en el idioma indicado.
 * Pide al diccionario t(`pdf.tipo.plural.<tipo>`); si no existe,
 * recurre al plural en castellano, y por último al propio tipo.
 */
function pluralTipoI18n(tipo, idioma) {
  const clave = `pdf.tipo.plural.${String(tipo || '').toLowerCase()}`
  const traducido = t(clave, idioma || 'es')
  // Si t() devolvió la propia clave (no existía en el idioma pedido),
  // caemos al plural en español del catálogo, y si tampoco existe, al
  // propio id del tipo capitalizado.
  if (traducido && traducido !== clave) return traducido
  if (PLURALES[tipo]) return PLURALES[tipo]
  return tipo ? tipo.charAt(0).toUpperCase() + tipo.slice(1) : 'Otros'
}

/**
 * Formatea un precio como "47 €" / "12,50 €" / "1.234 €" / "10.035 €".
 * Devuelve null si el valor no es un número finito positivo (no "— €").
 *
 * Reglas (convención es-ES del repo, ver app/lib/formatoEs.js):
 *   - 4 cifras SIN separador de miles.
 *   - 5+ cifras CON separador.
 *   - Si es entero → 0 decimales. Si tiene céntimos → 2 decimales con coma.
 *   - Espacio fino (U+00A0) antes del €.
 *
 * @param {number|string|null|undefined} valor
 * @returns {string|null}
 */
export function formatearPrecioPdf(valor, opts = {}) {
  if (valor === null || valor === undefined || valor === '') return null
  const n = typeof valor === 'number' ? valor : Number(String(valor).replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) return null

  const { conEuro = true } = opts
  const entero = Math.trunc(Math.abs(n))
  const useGrouping = entero >= 10000
  const esEntero = Number.isInteger(n)
  const decimales = esEntero ? 0 : 2

  const fmt = new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: decimales,
    maximumFractionDigits: decimales,
    useGrouping,
  })
  if (!conEuro) return fmt.format(n)
  return fmt.format(n) + ' €'
}

/**
 * Normaliza la lista de vinos y los agrupa por tipo en el orden canónico.
 *
 * @param {Array<object>} vinos  Lista plana (puede venir del API público
 *                               o del supabase client del dashboard).
 * @returns {{
 *   secciones: Array<{ tipo: string, label: string, vinos: Array<object> }>,
 *   total: number,
 *   omitidos: Array<object>,
 * }}
 */
export function agruparVinosPorSeccion(vinos, opts = {}) {
  const lista = Array.isArray(vinos) ? vinos : []
  const porTipo = new Map()
  const omitidos = []
  const idioma = opts.idioma || 'es'
  const locale = localeDe(idioma)

  for (const vino of lista) {
    if (!vino || vino.activo === false) continue
    const precioBotella = toNumero(vino.precio_botella)
    if (!precioBotella) {
      omitidos.push(vino)
      continue
    }
    const tipo = String(vino.tipo || '').toLowerCase()
    if (!porTipo.has(tipo)) porTipo.set(tipo, [])
    porTipo.get(tipo).push(vino)
  }

  const orden = ordenTiposVino()
  const tiposConocidos = new Set(orden)
  const secciones = []
  let total = 0

  // 1) Tipos canónicos en orden
  for (const tipo of orden) {
    const items = porTipo.get(tipo)
    if (!items || items.length === 0) continue
    items.sort((a, b) => cmpNombre(a, b, locale))
    secciones.push({ tipo, label: pluralTipoI18n(tipo, idioma), vinos: items })
    total += items.length
  }

  // 2) Tipos extra (no canónicos) al final, orden alfabético por tipo
  const extras = [...porTipo.keys()].filter(t => !tiposConocidos.has(t)).sort()
  for (const tipo of extras) {
    const items = porTipo.get(tipo)
    if (!items || items.length === 0) continue
    items.sort((a, b) => cmpNombre(a, b, locale))
    const label = pluralTipoI18n(tipo, idioma)
    secciones.push({ tipo: tipo || 'otros', label, vinos: items })
    total += items.length
  }

  return { secciones, total, omitidos }
}

/**
 * Para la línea secundaria del vino: "uva(s) · país, DO" por defecto, con
 * mayúscula inicial (el CSS aplica `::first-letter { text-transform:
 * uppercase }` sobre el contenedor). Si no hay datos devuelve ''.
 *
 * Reglas:
 *   - uva(s) van primero (string, puede contener ", " para blends).
 *   - después `region` (DB suele guardar "D.O. Rioja", "Francia", etc.).
 *   - bodega y añada se omiten por defecto (ruido en carta de cliente);
 *     el sommelier puede activarlas en el panel (toggle, default off).
 *
 * @param {object} vino
 * @param {object} [opts]
 * @param {boolean} [opts.incluirBodega=false]
 * @param {boolean} [opts.incluirAnada=false]
 */
export function lineaOrigenVino(vino, opts = {}) {
  if (!vino) return ''
  const { incluirBodega = false, incluirAnada = false } = opts
  const uva = String(vino.uva || '').trim()
  const region = String(vino.region || '').trim()
  const bodega = String(vino.bodega || '').trim()
  const anada = String(vino.anada || '').trim()
  const trozos = []
  if (incluirBodega && bodega) trozos.push(bodega)
  if (uva) trozos.push(uva)
  if (region) trozos.push(region)
  if (incluirAnada && anada) trozos.push(anada)
  return trozos.join(' · ')
}

/**
 * Luminancia relativa WCAG (0..1) de un color hex. Util para calcular contraste.
 * @param {string} hex  "#rrggbb" o "#rgb"
 * @returns {number|null}
 */
export function luminanciaRelativa(hex) {
  const rgb = parseHex(hex)
  if (!rgb) return null
  const [r, g, b] = rgb.map(v => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/**
 * Ratio de contraste WCAG entre dos colores. Devuelve número ≥ 1 (1 = idéntico,
 * 21 = negro sobre blanco). WCAG AA exige ≥ 4.5 para texto normal.
 */
export function ratioContraste(hexA, hexB) {
  const la = luminanciaRelativa(hexA)
  const lb = luminanciaRelativa(hexB)
  if (la === null || lb === null) return null
  const [L1, L2] = la >= lb ? [la, lb] : [lb, la]
  return (L1 + 0.05) / (L2 + 0.05)
}

/**
 * Decide un color de texto legible ("#111111" o "#f6f4f0") dado el color de
 * fondo. Se usa para calcular el color de texto del PDF automáticamente
 * sin persistirlo en la base. En caso de hex inválido devuelve "#111111".
 */
export function colorTextoSegunFondo(hexFondo, { claro = '#f6f4f0', oscuro = '#111111' } = {}) {
  const lum = luminanciaRelativa(hexFondo)
  if (lum === null) return oscuro
  // Umbral 0.5 funciona bien para la mayoría de paletas; ligero sesgo al
  // texto oscuro en grises medios para evitar ambigüedades.
  return lum > 0.5 ? oscuro : claro
}

// ── helpers privados ─────────────────────────────────────────────────────

function toNumero(valor) {
  if (valor === null || valor === undefined || valor === '') return 0
  const n = typeof valor === 'number' ? valor : Number(String(valor).replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? n : 0
}

function cmpNombre(a, b, locale = 'es-ES') {
  const na = String(a?.nombre || '').toLocaleLowerCase(locale)
  const nb = String(b?.nombre || '').toLocaleLowerCase(locale)
  return na.localeCompare(nb, locale)
}

function parseHex(hex) {
  if (typeof hex !== 'string') return null
  let h = hex.trim().replace(/^#/, '')
  if (h.length === 3) h = h.split('').map(c => c + c).join('')
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}

// ─────────────────────────────────────────────────────────────────────────
// CARTA PDF v2 — normalización de opciones + ordenaciones
// ─────────────────────────────────────────────────────────────────────────

/**
 * Catálogo de fuentes disponibles (id → metadata). El componente
 * CartaImprimible usa el `varName` como fallback cuando no se pasa un
 * fuente específico. El `factorAncho` es un multiplicador suave del
 * font-size para fuentes anchas que podrían romper la paginación
 * (<1 encoge, >1 agranda; 1 = neutro).
 */
export const CATALOGO_FUENTES_ID = new Set([
  // Serif clásicas
  'eb-garamond', 'cormorant-garamond', 'playfair-display', 'libre-baskerville',
  'lora', 'spectral', 'crimson-pro', 'libre-caslon-text', 'bodoni-moda',
  'dm-serif-display', 'cinzel',
  // Sans
  'inter', 'montserrat', 'raleway', 'josefin-sans', 'lato', 'work-sans',
  'poppins', 'oswald',
  // Mono
  'jetbrains-mono', 'ibm-plex-mono', 'space-mono', 'courier-prime',
  // Manuscrita (idónea solo para título)
  'caveat',
])

export const CATALOGO_POSICIONES_LOGO = new Set([
  'cabecera-izq', 'cabecera-centro', 'cabecera-der',
  'pie-izq', 'pie-centro', 'pie-der',
  'marca-agua',
])

export const CATALOGO_POSICIONES_QR = new Set([
  'pie-izq', 'pie-centro', 'pie-der', 'cabecera-der',
])

/**
 * Decide si añadir la nota "Precios en euros, IVA incluido" al pie:
 * SOLO cuando el formato es sin_euro, nota_euros está activada y el
 * texto de pie del restaurante no menciona ya "IVA" (case-insensitive,
 * detecta también "I.V.A.").
 *
 * @returns {string|null} la nota a añadir o null si no procede.
 */
export function notaIvaParaPie({ precio_formato, nota_euros, carta_pie_texto, idioma }) {
  if (precio_formato !== 'sin_euro') return null
  if (nota_euros === false) return null
  const pie = String(carta_pie_texto || '')
  // Detecta "iva" (palabra) o "i.v.a." con los puntos opcionales.
  // Normalizamos puntos → letra para que `\b` reconozca la palabra.
  // En inglés: detecta también "VAT" para no duplicar la nota si el
  // restaurante ya la ha escrito en su pie traducido.
  const normalizado = pie.replace(/i\.?v\.?a\.?/gi, 'iva')
  if (/\biva\b/i.test(normalizado)) return null
  if (/\bvat\b/i.test(pie)) return null
  return t('pdf.nota.iva', idioma || 'es')
}

export const COPA_MODOS = new Set(['no', 'junto', 'seccion', 'ambos'])
export const ORDEN_VINOS = new Set(['alfabetico', 'region', 'precio_asc', 'uva', 'anada'])
export const ORDEN_SECUNDARIO = new Set(['precio_asc', 'alfabetico'])
export const PRECIO_FORMATOS = new Set(['con_euro', 'sin_euro'])
export const DENSIDADES = new Set(['auto', 'normal', 'compacto', 'compacto-extra'])
export const ORDEN_MODOS = new Set(['automatico', 'manual'])

// Límites server-side para secciones_manual. Garantizan que el jsonb no
// crezca sin control y que el render no se vaya de madre.
export const LIMITE_SECCIONES_MANUAL = 30
export const LIMITE_VINOS_POR_SECCION = 300
export const LIMITE_TITULO_SECCION = 60
export const TITULO_OTROS_VINOS_DEFAULT = 'Otros vinos'

// Regex permisiva para id de vino (uuid v4 o id libre con guiones/alfanumérico).
// En el borrador del simulador el id puede ser el UUID de `vinos` (vino_id)
// o el UUID de `carta_simulacion.id` (para líneas 'nuevo' aún no publicadas).
// Para no rechazar el borrador en el PATCH aceptamos ambos; la validación
// de pertenencia al restaurante se hace en server-side (ver PATCH).
const RE_ID_VINO = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,80}$/

// id corto estable para una sección. El editor lo genera al crear y lo
// persistimos entre guardados. Si llega algo raro, lo regeneramos.
function generarIdSeccion(prefijo = 'sec') {
  // crypto.randomUUID puede no estar disponible en versiones antiguas
  // de Node (tests). Falla silencioso a Math.random.
  try {
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.randomUUID) {
      return `${prefijo}-${globalThis.crypto.randomUUID().slice(0, 8)}`
    }
  } catch {}
  return `${prefijo}-${Math.random().toString(36).slice(2, 10)}`
}
const RE_ID_SECCION = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,60}$/

/**
 * Normaliza secciones_manual (array de { id, titulo, vinos[] }).
 *
 * Reglas:
 *   - Entrada no-array → [].
 *   - Máx 30 secciones (recorta las extra).
 *   - Cada sección: id válido o regenerado; titulo trim + colapsa espacios,
 *     máx 60 chars; vinos array de ids válidos (máx 300 por sección).
 *   - Un mismo vino_id solo puede estar en UNA sección: si aparece en
 *     varias, gana la primera y se descarta de las demás (las "secciones
 *     duplicadas" quedan sin ese vino, no se fusionan).
 *   - Ids de sección duplicados → el segundo se regenera para evitar
 *     colisión en claves de React.
 *   - Sección vacía se conserva en el storage (el usuario puede querer
 *     tener una sección preparada aún vacía); el render decide si la
 *     imprime (brief: sección vacía NO se imprime).
 *
 * @returns {Array<{id:string, titulo:string, vinos:string[]}>}
 */
export function normalizarSeccionesManual(raw) {
  if (!Array.isArray(raw)) return []
  const vistos = new Set() // ids de vino ya asignados a una sección
  const idsSecciones = new Set()
  const resultado = []
  for (const sec of raw) {
    if (resultado.length >= LIMITE_SECCIONES_MANUAL) break
    if (!sec || typeof sec !== 'object') continue
    // id: regenera si falta o choca con otro
    let id = typeof sec.id === 'string' && RE_ID_SECCION.test(sec.id) ? sec.id : generarIdSeccion()
    if (idsSecciones.has(id)) id = generarIdSeccion()
    idsSecciones.add(id)
    // titulo: trim + colapsa + corta. No permite HTML (se renderiza como
    // texto: React escapa por defecto). Si llega vacío, "Sin título".
    const tituloRaw = typeof sec.titulo === 'string' ? sec.titulo : ''
    const titulo = tituloRaw.replace(/\s+/g, ' ').trim().slice(0, LIMITE_TITULO_SECCION) || 'Sin título'
    // titulo_en (F3): traducción opcional al inglés. Si falta o es
    // vacía/espacios, se guarda null → el render respalda con titulo ES.
    const tituloEnLimpio = sanitizarTextoI18n(sec.titulo_en, LIMITE_TITULO_SECCION)
    // vinos: filtra ids con formato correcto, deduplica contra todos los
    // vinos ya asignados en secciones anteriores, corta a 300.
    const vinosRaw = Array.isArray(sec.vinos) ? sec.vinos : []
    const vinos = []
    for (const vid of vinosRaw) {
      if (vinos.length >= LIMITE_VINOS_POR_SECCION) break
      if (typeof vid !== 'string') continue
      const v = vid.trim()
      if (!RE_ID_VINO.test(v)) continue
      if (vistos.has(v)) continue // ya asignado en sección previa → descartar
      vistos.add(v)
      vinos.push(v)
    }
    resultado.push({ id, titulo, titulo_en: tituloEnLimpio, vinos })
  }
  return resultado
}

/**
 * Sanitiza un string opcional en inglés (F3 multi-idioma):
 *   - no-string → null.
 *   - string vacío (incluso con solo espacios) → null (respaldo a ES).
 *   - string válido → trim + colapso de dobles + corte a `max`.
 *
 * NO permite HTML: React escapa por defecto al renderizar como texto;
 * esta función solo recorta a longitud y normaliza whitespace.
 */
export function sanitizarTextoI18n(valor, max) {
  if (typeof valor !== 'string') return null
  const limpio = valor.replace(/\s+/g, ' ').trim().slice(0, max)
  return limpio || null
}

/**
 * Helper exportado (también se usa en tests y en el editor cuando el
 * usuario pulsa "Crear secciones desde el orden actual").
 */
export { generarIdSeccion as _generarIdSeccion }

/**
 * Devuelve el objeto de opciones v2 con TODOS los campos rellenados con
 * defaults equivalentes al comportamiento v1.
 *
 * Reglas de compatibilidad (regla de oro: {} debe producir el mismo PDF
 * que antes de la migración):
 *   - fuente_titulo  = 'actual' (serif actual, que mapea a eb-garamond)
 *   - fuente_cuerpo  = 'actual' (mono actual, jetbrains-mono)
 *   - logos          = []       (se infiere logo_url en cabecera-izq
 *                                desde el componente si está vacío)
 *   - qr             = { activo: true,  posicion: 'pie-der',
 *                        tamano_mm: 18, texto: 'Maridajes…', color_auto: true }
 *                      (brief marca "default ON" para el QR)
 *   - credito        = true     (brief marca "default ON")
 *   - copa_modo      = 'no'     (equivalente al toggle actual "mostrar copa" = false)
 *   - orden_vinos    = 'alfabetico'
 *   - orden_secundario = 'precio_asc'
 *   - subtitulos_region = false
 *   - precio_formato = 'con_euro'
 *   - nota_euros     = true     (solo aplica si precio_formato='sin_euro')
 *   - densidad_forzada = 'auto' (activa compacto > 60 vinos)
 *
 * @param {unknown} raw  Valor de la columna `carta_pdf_opciones` (jsonb)
 *                       o fragmento recibido por la API admin.
 */
export function normalizarOpcionesCartaPdf(raw) {
  const r = (raw && typeof raw === 'object') ? raw : {}

  function enumConDefault(valor, setValido, def) {
    const s = typeof valor === 'string' ? valor.trim().toLowerCase() : ''
    return setValido.has(s) ? s : def
  }

  function fuenteValida(valor, def) {
    if (valor === 'actual') return 'actual'
    const s = typeof valor === 'string' ? valor.trim().toLowerCase() : ''
    return CATALOGO_FUENTES_ID.has(s) ? s : def
  }

  function boolDefault(valor, def) {
    if (typeof valor === 'boolean') return valor
    if (valor === 'true') return true
    if (valor === 'false') return false
    return def
  }

  function numEntre(valor, min, max, def) {
    const n = Number(valor)
    if (!Number.isFinite(n)) return def
    return Math.min(max, Math.max(min, Math.round(n)))
  }

  function urlSegura(valor) {
    if (typeof valor !== 'string') return null
    const s = valor.trim().slice(0, 2048)
    if (!s) return null
    if (s.startsWith('/') && !s.startsWith('//')) return s
    try {
      const u = new URL(s)
      return ['http:', 'https:'].includes(u.protocol) ? u.toString() : null
    } catch { return null }
  }

  // ── logos ───────────────────────────────────────────────────────────
  // Filtramos primero, luego truncamos a 4 — si hiciéramos slice antes,
  // una entrada inválida en las primeras 4 posiciones nos quitaría un
  // logo válido que viene en la posición 5.
  const logosRaw = Array.isArray(r.logos) ? r.logos : []
  const logos = logosRaw.map(l => {
    if (!l || typeof l !== 'object') return null
    const url = urlSegura(l.url)
    if (!url) return null
    return {
      url,
      posicion: enumConDefault(l.posicion, CATALOGO_POSICIONES_LOGO, 'cabecera-izq'),
      tamano_mm: numEntre(l.tamano_mm, 8, 60, 14),
      opacidad: l.posicion === 'marca-agua'
        ? numEntre(l.opacidad, 5, 20, 8)
        : 100,
    }
  }).filter(Boolean).slice(0, 4)

  // ── qr ──────────────────────────────────────────────────────────────
  const qrRaw = (r.qr && typeof r.qr === 'object') ? r.qr : {}
  const qr = {
    activo: boolDefault(qrRaw.activo, true),
    // Default 'cabecera-der' + 16mm: el QR vive en el hero (fuera del
    // multicol) por lo que NO consume altura del cuerpo. Con defaults
    // + Casa Marisma 50 vinos el PDF sigue en 2 páginas (REGLA DE ORO).
    // Las posiciones de pie siguen disponibles; el admin avisa de que
    // en el pie pueden añadir una página en cartas largas.
    posicion: enumConDefault(qrRaw.posicion, CATALOGO_POSICIONES_QR, 'cabecera-der'),
    tamano_mm: numEntre(qrRaw.tamano_mm, 10, 40, 16),
    // Texto por defecto corto para entrar en 1 línea bajo el QR en el
    // hero (~70 mm). El brief permite 2 líneas solo si el texto
    // personalizado excede ese ancho; esa decisión se toma en CSS con
    // max-width y line-clamp.
    texto: typeof qrRaw.texto === 'string'
      ? qrRaw.texto.trim().slice(0, 140)
      : t('pdf.qr.cta_default'),
    // F3 multi-idioma: traducción opcional al inglés del texto del QR.
    // Si falta, el PDF en inglés usa `texto` (ES) como respaldo.
    texto_en: sanitizarTextoI18n(qrRaw.texto_en, 140),
    color_auto: boolDefault(qrRaw.color_auto, true),
  }

  // ── plantilla + overrides de paleta ──────────────────────────────
  // `plantilla` por defecto es null (modo legacy = render idéntico a v1).
  // Solo se activa si el raw trae un id válido del catálogo. Cualquier
  // valor inválido → null. El resolver `resolverTemaCarta()` interpreta
  // null como "respeta restaurantes.color_acento + fuentes default".
  //
  // Migración F1.1: ids del catálogo anterior (minimal/editorial/
  // mediterranea/moderna-v1) se mapean a 'personalizada' para no
  // perder la selección. Los overrides (fuentes/acento/texto_secundario)
  // que el restaurante tuviera guardados se preservan tal cual.
  let plantilla = null
  if (typeof r.plantilla === 'string') {
    const id = r.plantilla.toLowerCase()
    if (CATALOGO_PLANTILLAS_ID.has(id)) {
      plantilla = id
    } else if (esIdLegacyMapeable(id)) {
      plantilla = 'personalizada'
    }
  }

  // Overrides de color: null si no definidos o inválidos. Se almacena
  // en #RRGGBB minúsculas. `null` significa "usa el valor de la plantilla".
  const color_acento = normalizarHexColor(r.color_acento)
  const color_texto_secundario = normalizarHexColor(r.color_texto_secundario)

  return {
    plantilla,
    color_acento,
    color_texto_secundario,
    fuente_titulo: fuenteValida(r.fuente_titulo, 'actual'),
    fuente_cuerpo: fuenteValida(r.fuente_cuerpo, 'actual'),
    logos,
    qr,
    // Crédito "Carta Viva × @cataconjuanjo" NO es desactivable: es la
    // contraprestación comercial por el uso de la herramienta. Se fuerza
    // true aquí, se ignora el valor guardado. El panel admin no muestra
    // el toggle y el PATCH /api/admin/carta-pdf-config descarta la clave.
    credito: true,
    copa_modo: enumConDefault(r.copa_modo, COPA_MODOS, 'no'),
    orden_vinos: enumConDefault(r.orden_vinos, ORDEN_VINOS, 'alfabetico'),
    orden_secundario: enumConDefault(r.orden_secundario, ORDEN_SECUNDARIO, 'precio_asc'),
    subtitulos_region: boolDefault(r.subtitulos_region, false),
    precio_formato: enumConDefault(r.precio_formato, PRECIO_FORMATOS, 'con_euro'),
    nota_euros: boolDefault(r.nota_euros, true),
    densidad_forzada: enumConDefault(r.densidad_forzada, DENSIDADES, 'auto'),
    // Orden manual F2: defaults son 'automatico' + [] (render idéntico
    // a la carta actual, regla de oro para restaurantes existentes).
    orden_modo: enumConDefault(r.orden_modo, ORDEN_MODOS, 'automatico'),
    secciones_manual: normalizarSeccionesManual(r.secciones_manual),
    // ── F3 multi-idioma — traducciones opcionales ──────────────────
    // Null si faltan o quedan vacíos tras trim. El render en inglés
    // usa respaldo al texto en español cuando son null. Los límites
    // coinciden con los de los campos en español (descripcion 600,
    // pie 400).
    descripcion_en: sanitizarTextoI18n(r.descripcion_en, 600),
    pie_en: sanitizarTextoI18n(r.pie_en, 400),
    otros_vinos_titulo_en: sanitizarTextoI18n(r.otros_vinos_titulo_en, LIMITE_TITULO_SECCION),
    // Título de la sección "Otros vinos" (vinos no asignados en modo
    // manual). Default 'Otros vinos'; el user puede renombrarlo.
    otros_vinos_titulo: typeof r.otros_vinos_titulo === 'string'
      ? r.otros_vinos_titulo.replace(/\s+/g, ' ').trim().slice(0, LIMITE_TITULO_SECCION) || TITULO_OTROS_VINOS_DEFAULT
      : TITULO_OTROS_VINOS_DEFAULT,
    // Ocultar vinos sin asignar en modo manual. Default false (no
    // ocultamos: ningún vino desaparece sin decisión explícita).
    ocultar_sin_asignar: boolDefault(r.ocultar_sin_asignar, false),
  }
}

/**
 * Construye `secciones_manual` a partir del agrupado automático actual.
 * Lo usa el editor cuando el usuario pulsa "Crear secciones desde el
 * orden actual" para precargar el estado inicial del modo manual (una
 * sección por tipo de vino, vinos en el orden ya resuelto).
 *
 * @param {Array<{tipo:string,label:string,vinos:Array<{id:string}>}>} seccionesAgrupadas
 *        Shape que devuelve agruparVinosPorSeccion().
 * @returns {Array<{id:string,titulo:string,vinos:string[]}>}
 */
export function construirSeccionesManualDesdeAutomatico(seccionesAgrupadas) {
  if (!Array.isArray(seccionesAgrupadas)) return []
  const asignados = new Set()
  const secciones = []
  for (const sec of seccionesAgrupadas) {
    if (!sec || typeof sec !== 'object') continue
    if (secciones.length >= LIMITE_SECCIONES_MANUAL) break
    const titulo = String(sec.label || sec.tipo || 'Sección')
      .replace(/\s+/g, ' ').trim().slice(0, LIMITE_TITULO_SECCION) || 'Sección'
    const vinos = []
    for (const v of (sec.vinos || [])) {
      if (vinos.length >= LIMITE_VINOS_POR_SECCION) break
      const vid = typeof v?.id === 'string' ? v.id.trim() : ''
      if (!RE_ID_VINO.test(vid)) continue
      if (asignados.has(vid)) continue
      asignados.add(vid)
      vinos.push(vid)
    }
    secciones.push({
      id: generarIdSeccion(sec.tipo || 'sec'),
      titulo,
      titulo_en: null, // F3: sin traducción al precargar; el user la añade luego
      vinos,
    })
  }
  return secciones
}

/**
 * Separa un conjunto de vinos en:
 *   - secciones manuales con sus vinos resueltos a objetos
 *   - vinosSinAsignar: todos los vinos del restaurante que no estén en
 *     ninguna sección manual (para la sección "Otros vinos" al final)
 *   - idsHuerfanos: ids presentes en secciones_manual que NO existen en
 *     la lista de vinos (vinos borrados o no visibles — los ignoramos)
 *
 * @param {Array<object>} vinos  Catálogo visible (de /api/public?carta=1
 *                                o /borrador o /api/carta-pdf/[slug]/datos).
 * @param {Array<{id:string,titulo:string,vinos:string[]}>} seccionesManual
 */
export function resolverSeccionesManual(vinos, seccionesManual) {
  const porId = new Map()
  for (const v of (vinos || [])) {
    if (v && typeof v.id === 'string') porId.set(v.id, v)
  }
  const usados = new Set()
  const idsHuerfanos = []
  const secciones = []
  for (const sec of (seccionesManual || [])) {
    const listos = []
    for (const vid of sec.vinos) {
      const v = porId.get(vid)
      if (!v) { idsHuerfanos.push(vid); continue }
      if (usados.has(vid)) continue  // defensa en profundidad
      usados.add(vid)
      listos.push(v)
    }
    secciones.push({ id: sec.id, titulo: sec.titulo, titulo_en: sec.titulo_en || null, vinos: listos })
  }
  const vinosSinAsignar = (vinos || []).filter(v => v && !usados.has(v.id))
  return { secciones, vinosSinAsignar, idsHuerfanos }
}

// ── Orden editorial por regiones ────────────────────────────────────────
// Lista ordenada: menor índice = antes en la carta. Las claves son
// patrones (sin acentos, minúsculas) que coinciden como substring de
// vino.region.
const REGIONES_EDITORIAL = [
  // España norte
  'rioja', 'rias baixas', 'ribeiro', 'ribeira sacra', 'bierzo', 'valdeorras',
  'navarra', 'somontano', 'txakol',
  // España centro-norte
  'ribera del duero', 'toro', 'rueda', 'cigales', 'tierra de leon',
  // España mediterraneo
  'priorat', 'montsant', 'penedes', 'cava', 'tarragona', 'terra alta',
  'valencia', 'alicante', 'jumilla', 'yecla',
  // España sur
  'malaga', 'sierras de malaga', 'jerez', 'manzanilla', 'montilla', 'condado',
  // España otros
  'canarias', 'mallorca',
  'la mancha', 'extremadura',
  // Francia
  'champagne', 'borgo', 'burde', 'bordeaux', 'bourgogne',
  'rodano', 'rhône', 'rhone', 'loira', 'loire', 'alsacia', 'languedoc',
  // Italia / Portugal / otros
  'piamonte', 'piemonte', 'toscana', 'veneto', 'sicilia',
  'douro', 'oporto', 'vinho verde',
  'alemania', 'austria', 'nuevo mundo', 'chile', 'argentina', 'california',
  'australia', 'sudafrica',
]

function normalizarTexto(s) {
  return String(s || '').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
}

export function indiceRegionEditorial(regionTexto) {
  const t = normalizarTexto(regionTexto)
  if (!t) return 9999
  for (let i = 0; i < REGIONES_EDITORIAL.length; i++) {
    if (t.includes(REGIONES_EDITORIAL[i])) return i
  }
  return 5000 // después de las conocidas pero antes de "otros"
}

/**
 * Agrupa vinos de una sección por región, ordenadas según índice
 * editorial. Dentro del grupo: `ordenSecundario` (precio_asc|alfabetico).
 * Vinos sin región → grupo "Otros" al final.
 *
 * @returns {Array<{region:string, vinos:Array}>}
 */
export function agruparPorRegion(vinos, ordenSecundario = 'precio_asc', idioma = 'es') {
  const locale = localeDe(idioma)
  const porRegion = new Map()
  for (const v of vinos) {
    const key = (v.region && String(v.region).trim()) || 'Otros'
    if (!porRegion.has(key)) porRegion.set(key, [])
    porRegion.get(key).push(v)
  }
  const grupos = [...porRegion.entries()]
    .map(([region, items]) => ({ region, items, idx: indiceRegionEditorial(region) }))
    .sort((a, b) => a.idx - b.idx || a.region.localeCompare(b.region, locale))

  const cmpSecundario = (a, b) => {
    if (ordenSecundario === 'precio_asc') {
      const pa = Number(a.precio_botella) || Infinity
      const pb = Number(b.precio_botella) || Infinity
      if (pa !== pb) return pa - pb
    }
    return String(a.nombre || '').localeCompare(String(b.nombre || ''), locale)
  }
  for (const g of grupos) g.items.sort(cmpSecundario)
  return grupos.map(g => ({ region: g.region, vinos: g.items }))
}

/**
 * Ordena vinos dentro de una sección según el modo editorial.
 * Devuelve: lista plana ordenada + (opcional) grupos para el renderer.
 *
 * El parámetro opcional `idioma` afecta solo al locale usado por
 * localeCompare (es-ES vs en-GB); los datos de los vinos se imprimen
 * tal cual (brief F3: NO se traducen nombres, uvas, regiones, bodegas).
 */
export function ordenarVinosSeccion(vinos, orden = 'alfabetico', ordenSec = 'precio_asc', idioma = 'es') {
  const locale = localeDe(idioma)
  const arr = [...vinos]
  if (orden === 'region') {
    // El renderer puede querer los grupos para pintar sub-cabeceras.
    const grupos = agruparPorRegion(arr, ordenSec, idioma)
    return { lista: grupos.flatMap(g => g.vinos), grupos }
  }
  if (orden === 'precio_asc') {
    arr.sort((a, b) => (Number(a.precio_botella) || Infinity) - (Number(b.precio_botella) || Infinity))
    return { lista: arr, grupos: null }
  }
  if (orden === 'uva') {
    arr.sort((a, b) => String(a.uva || 'zz').localeCompare(String(b.uva || 'zz'), locale)
      || String(a.nombre || '').localeCompare(String(b.nombre || ''), locale))
    return { lista: arr, grupos: null }
  }
  if (orden === 'anada') {
    arr.sort((a, b) => {
      const aa = String(a.anada || '0').replace(/\D/g, '')
      const bb = String(b.anada || '0').replace(/\D/g, '')
      return (Number(bb) || 0) - (Number(aa) || 0) // añadas nuevas primero
    })
    return { lista: arr, grupos: null }
  }
  arr.sort((a, b) => String(a.nombre || '').localeCompare(String(b.nombre || ''), locale))
  return { lista: arr, grupos: null }
}

/**
 * Para el modo "seccion" de copa, extrae una sección virtual con los
 * vinos que tengan precio_copa > 0. En modo "seccion" el vino aparece
 * SOLO en POR COPA (quita de su sección original). En "ambos" aparece
 * en POR COPA Y en su sección (con precio botella).
 *
 * El label de la sección virtual se traduce con el idioma indicado
 * ("Por copa" / "By the glass").
 *
 * Devuelve { seccionCopa, idsExcluir } donde idsExcluir se descuenta del
 * listado normal según el modo.
 */
export function extraerSeccionCopa(vinos, copaModo, idioma = 'es') {
  if (copaModo !== 'seccion' && copaModo !== 'ambos') {
    return { seccionCopa: null, idsExcluir: new Set() }
  }
  const conCopa = vinos.filter(v => Number(v.precio_copa) > 0)
  if (conCopa.length === 0) return { seccionCopa: null, idsExcluir: new Set() }

  const locale = localeDe(idioma)
  const ordenados = [...conCopa].sort((a, b) => {
    return String(a.nombre || '').localeCompare(String(b.nombre || ''), locale)
  })
  const seccionCopa = { tipo: 'copa', label: t('pdf.seccion.copa', idioma), vinos: ordenados }
  const idsExcluir = copaModo === 'seccion' ? new Set(ordenados.map(v => v.id)) : new Set()
  return { seccionCopa, idsExcluir }
}

