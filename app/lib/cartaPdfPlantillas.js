/**
 * Catálogo de 6 plantillas de diseño para la Carta PDF imprimible.
 *
 * Cada preset es un "bundle" coherente de: fuentes (título + cuerpo del
 * catálogo de 24 de next/font), color de acento, color de texto
 * secundario (línea 2 "uva · región") y estilo del separador de sección.
 *
 * REGLA DE ORO: el preset "clasica" reproduce EXACTAMENTE el look v1
 * (eb-garamond + jetbrains-mono + acento #c9a96e + separador línea
 * fina). Una carta cuyo `opciones.plantilla === null` (legacy, sin
 * plantilla elegida) renderiza igual que antes gracias al resolver
 * (ver app/lib/cartaPdfTema.js), que para null preserva el acento
 * que venga de `restaurantes.color_acento`.
 *
 * Separadores admitidos (clave única; el CSS mapea cada uno a reglas
 * concretas en .cpdf-sheet[data-sep="..."]):
 *   - 'linea-fina'        1px solid, acento (mismo que v1)
 *   - 'doble-linea'       3px double, acento (clásico editorial)
 *   - 'sin-separador'     0 border; separa solo con espacio (minimal)
 *   - 'ornamento-sutil'   1px + un diamante pequeño centrado como ::after,
 *                         posicionado con top negativo para no sumar alto
 *
 * Reglas al añadir una plantilla:
 *   - Mantener la paginación: el separador no puede añadir altura al
 *     body del multicol (ornamentos van con position negativa sobre el
 *     border-bottom existente, no como bloques nuevos).
 *   - Las fuentes de cuerpo elegidas deben tener `factorAncho` ≤ 1 en
 *     fonts.js para no cambiar la densidad respecto a jetbrains-mono.
 */

export const CATALOGO_PLANTILLAS = [
  {
    id: 'clasica',
    label: 'Clásica',
    descripcion: 'Serif tradicional con acento dorado y filete fino. El look por defecto.',
    fuente_titulo: 'eb-garamond',
    fuente_cuerpo: 'jetbrains-mono',
    color_acento: '#c9a96e',
    color_texto_secundario: '#555555',
    separador_seccion: 'linea-fina',
  },
  {
    id: 'moderna',
    label: 'Moderna',
    descripcion: 'Sans geométrico, acento azul profundo, cabecera plana.',
    fuente_titulo: 'montserrat',
    fuente_cuerpo: 'inter',
    color_acento: '#2b4a7a',
    color_texto_secundario: '#4a5568',
    separador_seccion: 'sin-separador',
  },
  {
    id: 'minimal',
    label: 'Minimal',
    descripcion: 'Sans neutra, acento gris, solo espacio como separador.',
    fuente_titulo: 'work-sans',
    fuente_cuerpo: 'work-sans',
    color_acento: '#2a2a2a',
    color_texto_secundario: '#666666',
    separador_seccion: 'sin-separador',
  },
  {
    id: 'bodega',
    label: 'Bodega',
    descripcion: 'Cálida, Cormorant + Crimson, acento vino, doble línea.',
    fuente_titulo: 'cormorant-garamond',
    fuente_cuerpo: 'crimson-pro',
    color_acento: '#7a2e26',
    color_texto_secundario: '#5a4238',
    separador_seccion: 'doble-linea',
  },
  {
    id: 'mediterranea',
    label: 'Mediterránea',
    descripcion: 'Playfair + Lato, verde-azulado, ornamento sutil bajo cada sección.',
    fuente_titulo: 'playfair-display',
    fuente_cuerpo: 'lato',
    color_acento: '#1f5f6b',
    color_texto_secundario: '#3d5a63',
    separador_seccion: 'ornamento-sutil',
  },
  {
    id: 'editorial',
    label: 'Editorial',
    descripcion: 'Bodoni display + Spectral; aspecto de revista, filete negro.',
    fuente_titulo: 'bodoni-moda',
    fuente_cuerpo: 'spectral',
    color_acento: '#1a1a1a',
    color_texto_secundario: '#4a4a4a',
    separador_seccion: 'linea-fina',
  },
]

export const PLANTILLAS_POR_ID = new Map(CATALOGO_PLANTILLAS.map(p => [p.id, p]))

export const CATALOGO_PLANTILLAS_ID = new Set(CATALOGO_PLANTILLAS.map(p => p.id))

export const SEPARADORES_SECCION = new Set([
  'linea-fina', 'doble-linea', 'sin-separador', 'ornamento-sutil',
])

/**
 * Devuelve la plantilla por id (o null si no existe).
 */
export function obtenerPlantilla(id) {
  return PLANTILLAS_POR_ID.get(id) || null
}
