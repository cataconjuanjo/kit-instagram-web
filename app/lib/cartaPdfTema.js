/**
 * Resolver de tema para la Carta PDF.
 *
 * A partir de las `opciones` normalizadas (que pueden tener `plantilla`
 * nula + overrides) y del color de acento legacy del restaurante (si
 * existe), produce el bloque de valores CSS que consume la hoja:
 *
 *   {
 *     plantillaId,           // null si legacy
 *     separadorSeccion,      // 'linea-fina' si legacy
 *     fuenteTitulo,          // id del catálogo de fonts.js
 *     fuenteCuerpo,
 *     acento,                // hex, para filetes/ornamentos
 *     acentoTexto,           // hex, para texto (oscurecido si contraste<3:1 sobre blanco)
 *     textoSecundario,       // hex, línea 2 de los vinos
 *   }
 *
 * Regla de compat: si `plantillaId === null`, acento = legacy
 * (opciones.color_acento override O columna restaurante.color_acento O
 * default dorado); fuentes = 'eb-garamond' / 'jetbrains-mono'; separador
 * = 'linea-fina'. Sin esta regla, carts v1 renderizarían distintas.
 */

import { obtenerPlantilla } from './cartaPdfPlantillas.js'
import { contrasteConBlanco, oscurecerParaContraste, UMBRAL_CONTRASTE_ACENTO } from './cartaPdfColor.js'

const DEFAULT_ACENTO_LEGACY = '#c9a96e'
const DEFAULT_TEXTO_SECUNDARIO = '#555555'
const DEFAULT_FUENTE_TITULO_LEGACY = 'eb-garamond'
const DEFAULT_FUENTE_CUERPO_LEGACY = 'jetbrains-mono'

export function resolverTemaCarta(opciones, { restauranteAcento } = {}) {
  const op = (opciones && typeof opciones === 'object') ? opciones : {}
  const plantilla = obtenerPlantilla(op.plantilla)

  // Fuentes: 'actual' significa "la de la plantilla si hay, si no legacy".
  // Cualquier id del catálogo gana. El normalizador ya validó contra el
  // catálogo de ids, por lo que aquí asumimos que vienen limpios.
  const fuenteTitulo = resolverFuente(op.fuente_titulo, plantilla?.fuente_titulo, DEFAULT_FUENTE_TITULO_LEGACY)
  const fuenteCuerpo = resolverFuente(op.fuente_cuerpo, plantilla?.fuente_cuerpo, DEFAULT_FUENTE_CUERPO_LEGACY)

  // Acento: override explícito > plantilla > legacy (columna restaurante)
  // > default dorado.
  const acento = normalizarHex(op.color_acento)
    || plantilla?.color_acento
    || normalizarHex(restauranteAcento)
    || DEFAULT_ACENTO_LEGACY

  // Acento_texto: el mismo acento si pasa el umbral; si no, versión
  // oscurecida que mantiene el matiz (ver cartaPdfColor.js).
  const acentoTexto = oscurecerParaContraste(acento, UMBRAL_CONTRASTE_ACENTO)

  // Texto secundario (línea 2): override > plantilla > neutro.
  const textoSecundario = normalizarHex(op.color_texto_secundario)
    || plantilla?.color_texto_secundario
    || DEFAULT_TEXTO_SECUNDARIO

  const separadorSeccion = plantilla?.separador_seccion || 'linea-fina'

  return {
    plantillaId: plantilla?.id || null,
    separadorSeccion,
    fuenteTitulo,
    fuenteCuerpo,
    acento,
    acentoTexto,
    textoSecundario,
    // Diagnóstico opcional para la UI: indica si tuvimos que oscurecer.
    acentoOscurecido: acentoTexto.toLowerCase() !== acento.toLowerCase(),
    contrasteAcento: contrasteConBlanco(acento),
  }
}

function resolverFuente(valorOpcion, valorPreset, fallback) {
  if (valorOpcion === 'actual' || valorOpcion === undefined || valorOpcion === null) {
    return valorPreset || fallback
  }
  // Ya validado por el normalizador contra CATALOGO_FUENTES_ID.
  return typeof valorOpcion === 'string' ? valorOpcion : (valorPreset || fallback)
}

function normalizarHex(hex) {
  if (typeof hex !== 'string') return null
  const s = hex.trim().toLowerCase()
  return /^#[0-9a-f]{6}$/.test(s) ? s : null
}
