/**
 * Resolver de tema para la Carta PDF (rediseño F1.1).
 *
 * Produce el bloque de valores CSS que consume la hoja a partir de
 * `opciones` (normalizadas) y de los valores legacy del restaurante
 * (fondo + acento de las columnas, que SOLO se usan si la plantilla
 * es 'clasica' o si no hay plantilla explícita).
 *
 * Output:
 *   {
 *     plantillaId,           // null | 'clasica' | 'papel' | 'bodega' | 'moderna' | 'personalizada'
 *     tipoPlantilla,         // 'legacy' | 'legacy_proxy' | 'fija' | 'personalizada'
 *     separadorSeccion,
 *     fuenteTitulo,          // id del catálogo (fonts.js)
 *     fuenteCuerpo,
 *     fondo,                 // hex del fondo (siempre resuelto)
 *     colorTexto,            // hex del texto principal
 *     acento,                // hex para filetes/ornamentos
 *     acentoTexto,           // hex para texto en acento (puede oscurecerse)
 *     textoSecundario,       // hex para línea 2 "uva · región"
 *     fondoProvieneDePlantilla,  // true si la fija impone el fondo
 *     acentoOscurecido,
 *     contrasteAcento,       // contraste del acento contra el FONDO (no blanco)
 *   }
 *
 * Regla de compat: plantilla=null o plantilla='clasica' producen la
 * MISMA salida cuando fondoRestaurante === default-legacy y no hay
 * overrides (test de regresión en plantillas.test.mjs).
 */

import { obtenerPlantilla } from './cartaPdfPlantillas.js'
import {
  contrasteEntre,
  oscurecerParaContraste,
  UMBRAL_CONTRASTE_ACENTO,
  normalizarHex,
} from './cartaPdfColor.js'
import { colorTextoSegunFondo } from './cartaPdfUtils.js'

const FONDO_LEGACY = '#1a1a2e'
const ACENTO_LEGACY = '#c9a96e'
const TEXTO_SECUNDARIO_LEGACY = '#555555'
const FUENTE_TITULO_LEGACY = 'eb-garamond'
const FUENTE_CUERPO_LEGACY = 'jetbrains-mono'

export function resolverTemaCarta(opciones, { restauranteAcento, restauranteFondo } = {}) {
  const op = (opciones && typeof opciones === 'object') ? opciones : {}
  const plantilla = obtenerPlantilla(op.plantilla)

  // ── Rama 1: legacy (plantilla=null) ────────────────────────────────
  if (!plantilla) {
    const fondo = normalizarHex(restauranteFondo) || FONDO_LEGACY
    const acento = normalizarHex(op.color_acento)
      || normalizarHex(restauranteAcento)
      || ACENTO_LEGACY
    return armarResultado({
      plantillaId: null,
      tipoPlantilla: 'legacy',
      fondo,
      colorTexto: colorTextoSegunFondo(fondo),
      acento,
      textoSecundario: normalizarHex(op.color_texto_secundario) || TEXTO_SECUNDARIO_LEGACY,
      fuenteTitulo: FUENTE_TITULO_LEGACY,
      fuenteCuerpo: FUENTE_CUERPO_LEGACY,
      separadorSeccion: 'linea-fina',
      fondoProvieneDePlantilla: false,
    })
  }

  // ── Rama 2: clasica (legacy_proxy) ─────────────────────────────────
  // Delega en las columnas del restaurante. Ignora overrides de color
  // y de texto_secundario para garantizar "clasica === legacy".
  if (plantilla.tipo === 'legacy_proxy') {
    const fondo = normalizarHex(restauranteFondo) || FONDO_LEGACY
    const acento = normalizarHex(restauranteAcento) || ACENTO_LEGACY
    return armarResultado({
      plantillaId: plantilla.id,
      tipoPlantilla: 'legacy_proxy',
      fondo,
      colorTexto: colorTextoSegunFondo(fondo),
      acento,
      textoSecundario: TEXTO_SECUNDARIO_LEGACY,
      fuenteTitulo: plantilla.fuente_titulo,
      fuenteCuerpo: plantilla.fuente_cuerpo,
      separadorSeccion: plantilla.separador_seccion,
      fondoProvieneDePlantilla: false,
    })
  }

  // ── Rama 3: fija (papel/bodega/moderna) ────────────────────────────
  // Todo viene del preset. Overrides se ignoran (el editor desactiva
  // los controles correspondientes).
  if (plantilla.tipo === 'fija') {
    return armarResultado({
      plantillaId: plantilla.id,
      tipoPlantilla: 'fija',
      fondo: plantilla.fondo,
      colorTexto: plantilla.color_texto,
      acento: plantilla.color_acento,
      textoSecundario: plantilla.color_texto_secundario,
      fuenteTitulo: plantilla.fuente_titulo,
      fuenteCuerpo: plantilla.fuente_cuerpo,
      separadorSeccion: plantilla.separador_seccion,
      fondoProvieneDePlantilla: true,
    })
  }

  // ── Rama 4: personalizada ──────────────────────────────────────────
  // fondo = columna del restaurante (editable desde Identidad).
  // acento + texto_secundario + fuentes = overrides en opciones.
  const fondo = normalizarHex(restauranteFondo) || FONDO_LEGACY
  const acento = normalizarHex(op.color_acento)
    || normalizarHex(restauranteAcento)
    || ACENTO_LEGACY
  return armarResultado({
    plantillaId: plantilla.id,
    tipoPlantilla: 'personalizada',
    fondo,
    colorTexto: colorTextoSegunFondo(fondo),
    acento,
    textoSecundario: normalizarHex(op.color_texto_secundario) || TEXTO_SECUNDARIO_LEGACY,
    fuenteTitulo: op.fuente_titulo === 'actual' || !op.fuente_titulo
      ? FUENTE_TITULO_LEGACY : op.fuente_titulo,
    fuenteCuerpo: op.fuente_cuerpo === 'actual' || !op.fuente_cuerpo
      ? FUENTE_CUERPO_LEGACY : op.fuente_cuerpo,
    separadorSeccion: 'linea-fina',
    fondoProvieneDePlantilla: false,
  })
}

function armarResultado(base) {
  // `acentoTexto`: versión oscurecida si contraste del acento contra el
  // FONDO (no contra blanco) baja de 3:1. Para fondo oscuro, los acentos
  // claros ya cumplen; para fondo claro con acento claro hacemos oscurecer.
  // Nota: oscurecerParaContraste mantiene el matiz (H) y baja L hasta
  // alcanzar el ratio contra BLANCO; para fondo oscuro no aplica (el
  // acento se mantiene). Usamos el helper existente con umbral 3.
  const contrasteAcento = contrasteEntre(base.acento, base.fondo)
  let acentoTexto = base.acento
  if (contrasteAcento !== null && contrasteAcento < UMBRAL_CONTRASTE_ACENTO) {
    // Si el fondo es claro, oscurecerParaContraste (que trabaja contra
    // blanco) nos da un color más oscuro que suele cumplir 3:1 sobre
    // blanco y, por consiguiente, aún mejor contraste sobre papel crema.
    // Si el fondo es oscuro y el acento también → aclararlo es más
    // complejo; en las plantillas fijas evitamos ese escenario por
    // diseño (bodega usa #d9b38c sobre #2a1216 → ~9:1).
    acentoTexto = oscurecerParaContraste(base.acento, UMBRAL_CONTRASTE_ACENTO)
  }
  return {
    ...base,
    acentoTexto,
    acentoOscurecido: acentoTexto.toLowerCase() !== base.acento.toLowerCase(),
    contrasteAcento,
  }
}
