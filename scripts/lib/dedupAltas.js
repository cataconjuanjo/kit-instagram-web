'use strict'

/**
 * Clasificación de una alta en el paso 7b de scripts/importar-tarifa.js.
 *
 * Una alta cuya bodega está resuelta:
 *  - Si en la bodega hay EXACTAMENTE UN vino con nombre_norm === normalizar(nombre_crudo),
 *    es una alta normal que reutiliza ese vino. Es el mismo criterio con el que
 *    resolverOCrearVinoAnada lo encontrará en 10-pre (.eq('nombre_norm', normalizar(...))).
 *  - Si no, y hay vinos similares (Jaccard ≥ umbral) o varios exactos
 *    (vino duplicado), va a dedup pendiente.
 *  - Si no hay ni exacto ni similares, es una alta que creará vino nuevo.
 *
 * Excepción: si la línea tiene una decisión en --decisiones-dedup, el exacto
 * no la saca del dedup, para que la decisión explícita del usuario mande.
 *
 * Se compara contra la columna generada nombre_norm (normalizar_texto en SQL)
 * y no contra normalizar(v.nombre) en JS: si ambas difieren (p. ej. "œ"),
 * resolverOCrearVinoAnada no encontraría el vino y crearía otro; en ese caso
 * la línea se queda en dedup, que es lo seguro.
 *
 * vinosBodega: [{ id, nombre, nombre_norm }]
 * → { tipo: 'alta', vinoExistente: { id, nombre } | null }
 *   | { tipo: 'dedup', similares: [nombre, ...] }
 */
function clasificarAltaDedup({ alta, vinosBodega, umbral, simJaccard, normalizar, tieneDecision = false }) {
  const objetivo = normalizar(alta.nombre_crudo)
  const vinos = vinosBodega || []
  const exactos = vinos.filter(v => v.nombre_norm === objetivo)
  if (exactos.length === 1 && !tieneDecision) {
    return { tipo: 'alta', vinoExistente: { id: exactos[0].id, nombre: exactos[0].nombre } }
  }
  const similares = vinos.filter(v => v.nombre_norm === objetivo || simJaccard(v.nombre, alta.nombre_crudo) >= umbral)
  if (similares.length) return { tipo: 'dedup', similares: similares.map(s => s.nombre) }
  return { tipo: 'alta', vinoExistente: null }
}

module.exports = { clasificarAltaDedup }
