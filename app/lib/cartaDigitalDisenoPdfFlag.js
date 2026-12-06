/**
 * Flags de entorno por slug de la carta digital (solo servidor; mismo
 * patrón que CARTA_PDF_SERVIDOR). Formato común:
 *   - ausente / '' / '0' / 'false' / 'off' → OFF para todos (default en Producción)
 *   - '1' / 'true' / 'on'                 → ON para todos
 *   - 'casa-marisma,otro-slug'            → ON solo para esos slugs
 */
export function flagPorSlug(slug, valor) {
  const v = String(valor || '').trim().toLowerCase()
  if (!v || v === '0' || v === 'false' || v === 'off') return false
  if (v === '1' || v === 'true' || v === 'on') return true
  const s = String(slug || '').trim().toLowerCase()
  if (!s) return false
  return v.split(',').map(x => x.trim()).filter(Boolean).includes(s)
}

/**
 * Barrera 1 (entorno) de "Carta digital con el diseño del PDF".
 * Aunque esté ON, la carta digital solo cambia si además el restaurante
 * tiene la casilla `carta_digital_diseno_pdf = true` (barrera 2).
 */
export function disenoPdfDigitalHabilitado(slug, valor = process.env.CARTA_DIGITAL_DISENO_PDF) {
  return flagPorSlug(slug, valor)
}

/**
 * CARTA_CABECERA_NUEVA: cabecera "banda" (la del diseño PDF) en la carta
 * estándar, sin el resto del diseño PDF. Si el diseño PDF está ON para el
 * restaurante, manda la cabecera del diseño PDF.
 */
export function cabeceraNuevaHabilitada(slug, valor = process.env.CARTA_CABECERA_NUEVA) {
  return flagPorSlug(slug, valor)
}
