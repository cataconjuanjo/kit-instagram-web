// Mini i18n para la Carta Imprimible.
//
//   t('pdf.seccion.copa')        → 'Por copa'   (idioma = 'es' por defecto)
//   t('pdf.seccion.copa', 'en')  → 'By the glass'
//   t('clave.que.no.existe')     → 'clave.que.no.existe'  (fallback visible)
//
// Si una clave existe en es pero no en en (o viceversa), el test de
// paridad (scripts/cartaPdfI18nParidad.test.mjs) falla en CI.

import ES from './es.js'
import EN from './en.js'

const DICCIONARIOS = { es: ES, en: EN }
export const IDIOMAS_SOPORTADOS = ['es', 'en']
export const IDIOMA_PREDETERMINADO = 'es'

/**
 * Normaliza un valor de idioma a los soportados. Cualquier cosa
 * distinta de 'es'/'en' (incluido undefined, '', 'fr', 'ES', etc.)
 * devuelve 'es'. Esto garantiza que una URL con ?lang=xx nunca rompa
 * el render (siempre hay diccionario).
 */
export function normalizarIdioma(valor) {
  if (typeof valor !== 'string') return IDIOMA_PREDETERMINADO
  const low = valor.toLowerCase().trim()
  return IDIOMAS_SOPORTADOS.includes(low) ? low : IDIOMA_PREDETERMINADO
}

/**
 * Locale ICU para localeCompare, Intl.NumberFormat, etc.
 *   'es' → 'es-ES'
 *   'en' → 'en-GB'  (BBC/Reino Unido: VAT included, "Prices in £/€…")
 *                    coherente con "VAT included" del diccionario.
 */
export function localeDe(idioma) {
  const i = normalizarIdioma(idioma)
  return i === 'en' ? 'en-GB' : 'es-ES'
}

export function t(clave, idioma = IDIOMA_PREDETERMINADO) {
  const i = normalizarIdioma(idioma)
  const dicc = DICCIONARIOS[i]
  if (dicc && Object.prototype.hasOwnProperty.call(dicc, clave)) return dicc[clave]
  // Respaldo a español si la clave falta en el idioma pedido (nunca
  // dejamos la clave cruda si existe traducción en el default).
  const fallback = DICCIONARIOS[IDIOMA_PREDETERMINADO]
  if (fallback && Object.prototype.hasOwnProperty.call(fallback, clave)) return fallback[clave]
  return clave
}

export { ES, EN }
export default t
