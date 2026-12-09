'use strict'

/**
 * Decisiones manuales sobre las ALTAS PENDIENTES DEDUP del CLI
 * `scripts/importar-tarifa.js` (opción --decisiones-dedup <ruta.json>).
 *
 * Formato del fichero:
 *   { decisiones: [ { nombre_crudo, bodega_cruda, accion: "enlazar"|"nuevo",
 *                     vino_existente?, nota? } ] }
 *
 * Cada decisión aplica a TODAS las líneas pendientes de dedup por similitud
 * con ese nombre_crudo + bodega_cruda (todas las añadas y formatos). La
 * comparación de nombre y bodega se hace con el mismo normalizar() del CLI.
 *
 *  - "enlazar": busca en `vino`, dentro de la bodega resuelta de la línea,
 *    el vino cuyo nombre normalizado sea igual a normalizar(vino_existente);
 *    si no hay ninguno, usa como respaldo "contiene". 0 o >1 candidatos = error.
 *  - "nuevo": la línea vuelve a ser una alta normal, sin dedup.
 *
 * Solo se aplican a líneas con razon === 'similitud'. Las de
 * 'bodega_no_reconocida' no se tocan (necesitan antes la bodega).
 */

const ACCIONES = new Set(['enlazar', 'nuevo'])

function claveDecision(normalizar, nombre, bodega) {
  return `${normalizar(nombre)}|${normalizar(bodega)}`
}

/**
 * Valida el JSON de decisiones y devuelve Map<clave, decisión>.
 * Lanza con `err.detalles` (array) si hay algún problema.
 */
function cargarDecisiones(crudo, normalizar) {
  if (!crudo || typeof crudo !== 'object' || !Array.isArray(crudo.decisiones)) {
    const err = new Error('decisiones-dedup: se espera un objeto { decisiones: [...] }')
    err.detalles = []
    throw err
  }
  const errores = []
  const porClave = new Map()
  crudo.decisiones.forEach((d, i) => {
    const pos = `decisiones[${i}]`
    if (!d || typeof d !== 'object' || !normalizar(d.nombre_crudo)) {
      errores.push(`${pos}: nombre_crudo obligatorio`)
      return
    }
    const etiqueta = `${pos} "${d.nombre_crudo}" (${d.bodega_cruda || 'sin bodega'})`
    if (!ACCIONES.has(d.accion)) {
      errores.push(`${etiqueta}: accion debe ser "enlazar" o "nuevo" (recibido: ${JSON.stringify(d.accion)})`)
      return
    }
    if (d.accion === 'enlazar' && !normalizar(d.vino_existente)) {
      errores.push(`${etiqueta}: accion "enlazar" requiere vino_existente`)
      return
    }
    const clave = claveDecision(normalizar, d.nombre_crudo, d.bodega_cruda)
    if (porClave.has(clave)) {
      errores.push(`${etiqueta}: decisión duplicada (mismo nombre_crudo + bodega_cruda que ${porClave.get(clave).pos})`)
      return
    }
    porClave.set(clave, { ...d, clave, pos })
  })
  if (errores.length) {
    const err = new Error(`decisiones-dedup: ${errores.length} error(es) en el fichero`)
    err.detalles = errores
    throw err
  }
  return porClave
}

/**
 * Aplica las decisiones a la lista dedupPendientes del paso 7b.
 * No muta nada: devuelve
 *   - liberadas:  entradas de dedupPendientes que pasan a alta, con
 *                 `decisionDedup: { accion, vinoId }`
 *   - restantes:  entradas de dedupPendientes sin decisión (siguen como hoy)
 *   - resumen:    una fila por decisión, para el informe
 *   - errores:    casos "enlazar" con 0 o >1 candidatos (el caller aborta)
 *
 * cargarVinosBodega(bodegaId) → Promise<Array<{ id, nombre }>>
 */
async function aplicarDecisionesDedup({ dedupPendientes, decisiones, bodegaIdPorNorm, cargarVinosBodega, normalizar }) {
  const lineasPorClave = new Map()
  const restantes = []
  for (const p of dedupPendientes) {
    const dec = p.razon === 'similitud'
      ? decisiones.get(claveDecision(normalizar, p.nombre_crudo, p.bodega_cruda))
      : null
    if (!dec) { restantes.push(p); continue }
    if (!lineasPorClave.has(dec.clave)) lineasPorClave.set(dec.clave, [])
    lineasPorClave.get(dec.clave).push(p)
  }

  const resumen = []
  const errores = []
  const liberadas = []
  for (const dec of decisiones.values()) {
    const lineas = lineasPorClave.get(dec.clave) || []
    const fila = {
      nombre_crudo: dec.nombre_crudo,
      bodega_cruda: dec.bodega_cruda || null,
      accion: dec.accion,
      vino_existente: dec.vino_existente || null,
      vino_id: null,
      vino_nombre: null,
      criterio: null,
      lineas: lineas.length,
      nota: dec.nota || null,
    }
    resumen.push(fila)
    if (!lineas.length) continue

    if (dec.accion === 'enlazar') {
      const etiqueta = `"${dec.nombre_crudo}" (${dec.bodega_cruda || 'sin bodega'}) → "${dec.vino_existente}"`
      const bodegaId = bodegaIdPorNorm[normalizar(dec.bodega_cruda || '')] || null
      if (!bodegaId) {
        errores.push(`${etiqueta}: bodega no resuelta`)
        continue
      }
      const vinos = await cargarVinosBodega(bodegaId)
      const objetivo = normalizar(dec.vino_existente)
      let criterio = 'exacta'
      let candidatos = (vinos || []).filter(v => normalizar(v.nombre) === objetivo)
      if (!candidatos.length) {
        criterio = 'contiene'
        candidatos = (vinos || []).filter(v => normalizar(v.nombre).includes(objetivo))
      }
      if (candidatos.length !== 1) {
        const lista = candidatos.length
          ? ': ' + candidatos.map(c => `${c.id} "${c.nombre}"`).join(', ')
          : ''
        errores.push(`${etiqueta}: ${candidatos.length} candidatos en bodega ${bodegaId} (coincidencia ${criterio})${lista}`)
        continue
      }
      fila.vino_id = candidatos[0].id
      fila.vino_nombre = candidatos[0].nombre
      fila.criterio = criterio
    }

    for (const p of lineas) {
      liberadas.push({ ...p, decisionDedup: { accion: dec.accion, vinoId: fila.vino_id } })
    }
  }

  return { liberadas, restantes, resumen, errores }
}

module.exports = { cargarDecisiones, aplicarDecisionesDedup, claveDecision }
