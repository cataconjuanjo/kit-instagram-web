/**
 * Catálogo CERRADO de 5 plantillas de la Carta PDF (rediseño F1.1).
 *
 * Decisión de producto: cada plantilla fija es un DISEÑO COMPLETO
 * (fondo, texto principal, texto secundario, acento, fuentes,
 * separador). El contraste está garantizado por diseño (tests
 * automáticos; ver scripts/cartaPdfPlantillas.test.mjs). Además hay
 * una plantilla "Personalizada" con libertad de fondo/colores/fuentes
 * y aviso (NO bloqueo) si el contraste contra el fondo real baja.
 *
 * Tres `tipo`:
 *   - 'legacy_proxy' (solo 'clasica'): preserva EXACTAMENTE el aspecto
 *     que la carta tenía antes de este rediseño. Usa fondo + acento
 *     del restaurante (columnas) + fuentes v1. Cualquier override de
 *     opciones.color_acento / color_texto_secundario / fuentes se
 *     ignora. Test de regresión plantilla='clasica' === plantilla=null.
 *
 *   - 'fija' (papel | bodega | moderna): fondo y paleta de la plantilla.
 *     Ignora restaurantes.color_fondo y restaurantes.color_acento mientras
 *     esté activa (el editor desactiva esos controles con un aviso).
 *     Overrides de fuentes/colores NO aplican (son deliberadamente
 *     inalterables para preservar el diseño).
 *
 *   - 'personalizada': comportamiento libre. fondo = restaurantes.color_fondo
 *     (editable), acento/texto_secundario/fuentes desde overrides de
 *     opciones. Extracción de paleta del logo disponible. El aviso de
 *     contraste se calcula contra el fondo real (no contra blanco) y
 *     NUNCA bloquea.
 *
 * Migración de ids antiguos (minimal, editorial, mediterranea, moderna-v1):
 *   `normalizarOpcionesCartaPdf` los mapea a 'personalizada' preservando
 *   fuentes/acento/texto_secundario que tuvieran guardados. Ver
 *   mapeoIdsLegacyAPersonalizada() más abajo.
 *
 * Regla de oro: con cualquiera de las 5 plantillas, Casa Marisma
 * (~50 vinos) sigue en 2 páginas. Verificado en el live verifier.
 */

export const CATALOGO_PLANTILLAS = [
  {
    id: 'clasica',
    label: 'Clásica (actual)',
    descripcion: 'Preserva el aspecto que ya tiene tu carta hoy. El fondo y el acento vienen de Identidad.',
    tipo: 'legacy_proxy',
    // No hay `fondo`/`color_acento`/`color_texto_secundario` fijos:
    // la plantilla delega en la columna del restaurante y en la fórmula
    // legacy de texto (colorTextoSegunFondo).
    fuente_titulo: 'eb-garamond',
    fuente_cuerpo: 'jetbrains-mono',
    separador_seccion: 'linea-fina',
  },
  {
    id: 'papel',
    label: 'Papel',
    descripcion: 'Papel crema cálido y serif editorial. Impresión económica (poca tinta).',
    tipo: 'fija',
    fondo: '#faf6ee',
    color_texto: '#1f1a17',
    color_texto_secundario: '#5b5148',
    color_acento: '#8a5a2b',
    fuente_titulo: 'eb-garamond',
    // Nota: brief sugiere "Spectral si ya está cargada". Sí lo está
    // (fonts.js registra las 24 familias); Spectral da mejor textura
    // editorial que Garamond en cuerpo pequeño para esta paleta.
    fuente_cuerpo: 'spectral',
    separador_seccion: 'linea-fina',
  },
  {
    id: 'bodega',
    label: 'Bodega',
    descripcion: 'Vino oscuro cálido, Cormorant + Crimson, doble filete bajo cada sección.',
    tipo: 'fija',
    fondo: '#2a1216',
    color_texto: '#f3e9e1',
    color_texto_secundario: '#c9b8ad',
    color_acento: '#d9b38c',
    fuente_titulo: 'cormorant-garamond',
    fuente_cuerpo: 'crimson-pro',
    separador_seccion: 'doble-linea',
  },
  {
    id: 'moderna',
    label: 'Moderna',
    descripcion: 'Papel blanco, sans geométrica, acento azul profundo. Cabecera plana.',
    tipo: 'fija',
    fondo: '#ffffff',
    color_texto: '#111111',
    color_texto_secundario: '#555555',
    color_acento: '#1f3a68',
    // Inter es la sans geométrica mejor equilibrada de nuestras 24;
    // el brief dice "sans geométrica", Inter cumple.
    fuente_titulo: 'inter',
    fuente_cuerpo: 'inter',
    separador_seccion: 'linea-fina',
  },
  {
    id: 'personalizada',
    label: 'Personalizada',
    descripcion: 'Elige fondo, acento, texto secundario y fuentes. Te avisamos si el contraste baja.',
    tipo: 'personalizada',
    // Sin campos fijos: el resolver toma todo de opciones + columnas.
  },
]

export const PLANTILLAS_POR_ID = new Map(CATALOGO_PLANTILLAS.map(p => [p.id, p]))
export const CATALOGO_PLANTILLAS_ID = new Set(CATALOGO_PLANTILLAS.map(p => p.id))

export const SEPARADORES_SECCION = new Set([
  'linea-fina', 'doble-linea', 'sin-separador', 'ornamento-sutil',
])

/**
 * Ids antiguos del PR anterior (minimal, editorial, mediterranea) o
 * nombres en desuso. Todos se migran a 'personalizada' preservando los
 * overrides (fuentes/acento/texto_secundario) que tuviera la carta.
 */
const IDS_LEGACY_MAPEABLES = new Set(['minimal', 'editorial', 'mediterranea', 'moderna-v1'])

export function esIdLegacyMapeable(id) {
  return typeof id === 'string' && IDS_LEGACY_MAPEABLES.has(id.toLowerCase())
}

export function obtenerPlantilla(id) {
  return PLANTILLAS_POR_ID.get(id) || null
}

/**
 * Detecta si una carta SIN plantilla explícita (`plantilla === null`)
 * debe mostrarse en la UI como "clasica" (actual) o como "personalizada".
 * Es una función pura y testeada: decide por los overrides presentes en
 * opciones + el estado del form de Identidad.
 *
 * Regla: si no hay NINGÚN override (opciones.color_acento,
 * opciones.color_texto_secundario) y las fuentes están en 'actual',
 * y el fondo del restaurante coincide con el default legacy (#1a1a2e)
 * → 'clasica' (aspecto por defecto).
 * Si hay cualquier override, un hex de fondo distinto del default o
 * una fuente distinta de 'actual' → 'personalizada'.
 *
 * El storage NO cambia: plantilla sigue siendo null. Esto es solo UX
 * (qué tarjeta se marca como activa en la galería del editor).
 *
 * @returns {'clasica' | 'personalizada'}
 */
export function detectarPlantillaImplicita(opciones, { fondoRestaurante } = {}) {
  const op = (opciones && typeof opciones === 'object') ? opciones : {}
  const hayOverrideColor = Boolean(op.color_acento) || Boolean(op.color_texto_secundario)
  const fuentesLegacy = (!op.fuente_titulo || op.fuente_titulo === 'actual')
    && (!op.fuente_cuerpo || op.fuente_cuerpo === 'actual')
  const fondoLegacyDefault = '#1a1a2e'
  const fondoActual = typeof fondoRestaurante === 'string' ? fondoRestaurante.toLowerCase() : fondoLegacyDefault
  const fondoEsLegacy = !fondoActual || fondoActual === fondoLegacyDefault
  if (!hayOverrideColor && fuentesLegacy && fondoEsLegacy) return 'clasica'
  return 'personalizada'
}
