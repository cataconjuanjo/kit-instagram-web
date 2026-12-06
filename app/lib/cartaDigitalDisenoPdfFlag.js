/**
 * Barrera 1 (entorno) de "Carta digital con el diseño del PDF".
 *
 * CARTA_DIGITAL_DISENO_PDF (solo servidor; mismo patrón que CARTA_PDF_SERVIDOR):
 *   - ausente / '' / '0' / 'false'  → OFF para todos (default en Producción)
 *   - '1' / 'true'                  → ON para todos (la casilla decide)
 *   - 'casa-marisma,otro-slug'      → ON solo para esos slugs (despliegue
 *                                     escalonado: primero Casa Marisma)
 *
 * Aunque esté ON, la carta digital solo cambia si además el restaurante
 * tiene la casilla `carta_digital_diseno_pdf = true` (barrera 2).
 */
export function disenoPdfDigitalHabilitado(slug, valor = process.env.CARTA_DIGITAL_DISENO_PDF) {
  const v = String(valor || '').trim().toLowerCase()
  if (!v || v === '0' || v === 'false' || v === 'off') return false
  if (v === '1' || v === 'true' || v === 'on') return true
  const s = String(slug || '').trim().toLowerCase()
  if (!s) return false
  return v.split(',').map(x => x.trim()).filter(Boolean).includes(s)
}
