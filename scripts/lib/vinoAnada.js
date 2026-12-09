'use strict'

/**
 * Resolución de vino_anada para scripts/importar-tarifa.js (paso 10c).
 *
 * Contexto (fallo del --apply de Alma, 2026-12): la versión anterior buscaba
 * la vino_anada "sin añada" con `.eq('anada', -1)`, pero la fila se guarda con
 * anada = NULL. El centinela -1 solo existe dentro del índice único
 * vino_anada_uidx (vino_id, COALESCE(anada, -1), formato_ml), no en la columna.
 * Resultado: la búsqueda nunca encontraba la fila sin añada existente, el
 * INSERT chocaba con el índice único, el error se descartaba y la función
 * devolvía null. Ese null llegaba a oferta.vino_anada_id (NOT NULL) y el
 * INSERT por lotes de oferta fallaba entero.
 */

/** Texto legible de un error de Supabase/PostgREST (mensaje + code + details + hint). */
function errorSupabase(error) {
  if (!error) return 'error desconocido'
  if (typeof error !== 'object') return String(error)
  const partes = [error.message || 'sin mensaje']
  if (error.code)    partes.push(`code=${error.code}`)
  if (error.details) partes.push(`details=${error.details}`)
  if (error.hint)    partes.push(`hint=${error.hint}`)
  return partes.join(' · ')
}

async function buscarAnada(supabase, vinoId, anada, formatoMl) {
  let q = supabase
    .from('vino_anada').select('id')
    .eq('vino_id', vinoId)
    .eq('formato_ml', formatoMl)
  // Sin añada se guarda como NULL: hay que buscar con IS NULL, no con -1.
  q = anada == null ? q.is('anada', null) : q.eq('anada', anada)
  const { data, error } = await q.maybeSingle()
  if (error) throw new Error(`buscando vino_anada (vino_id=${vinoId}, anada=${anada ?? 'S/A'}, ml=${formatoMl}): ${errorSupabase(error)}`)
  return data?.id || null
}

/**
 * Devuelve el id de la vino_anada (vino × añada × formato), creándola si falta.
 * Nunca devuelve null: si no puede resolverla, lanza con el error real.
 */
async function resolverOCrearAnada(supabase, vinoId, anada, formatoMl) {
  if (!vinoId) throw new Error('resolverOCrearAnada: vino_id vacío')
  const existente = await buscarAnada(supabase, vinoId, anada, formatoMl)
  if (existente) return existente

  const { data: vaNew, error } = await supabase
    .from('vino_anada')
    .insert({ vino_id: vinoId, anada: anada ?? null, formato_ml: formatoMl })
    .select('id').single()
  if (error) {
    // 23505 = unique_violation: otra fila igual ya existe (p. ej. creada por
    // una línea anterior de esta misma tarifa). Volvemos a leerla.
    if (error.code === '23505') {
      const id = await buscarAnada(supabase, vinoId, anada, formatoMl)
      if (id) return id
    }
    throw new Error(`insertando vino_anada (vino_id=${vinoId}, anada=${anada ?? 'S/A'}, ml=${formatoMl}): ${errorSupabase(error)}`)
  }
  if (!vaNew?.id) throw new Error(`insertando vino_anada (vino_id=${vinoId}, anada=${anada ?? 'S/A'}, ml=${formatoMl}): Supabase no devolvió id`)
  return vaNew.id
}

/**
 * Resuelve vino_anada_id para cada entrada { obj, v, match } que va a oferta.
 * resolver(entrada) → Promise<vinoAnadaId> (o lanza).
 *
 * Devuelve { resueltas: [{ ...entrada, vinoAnadaId }], fallos: [...] }.
 * Una entrada sin vinoAnadaId NUNCA llega a `resueltas`.
 */
async function resolverLineasParaOferta(entradas, resolver) {
  const resueltas = []
  const fallos = []
  for (const entrada of entradas) {
    const { obj, v, match } = entrada
    let vinoAnadaId = match?.vino_anada_id || null
    let errorTxt = null
    if (!vinoAnadaId) {
      try {
        vinoAnadaId = await resolver(entrada)
        if (!vinoAnadaId) errorTxt = 'el resolver devolvió vino_anada_id vacío'
      } catch (e) {
        errorTxt = e?.message || String(e)
      }
    }
    if (!vinoAnadaId || errorTxt) {
      fallos.push({
        codigo_articulo: obj.codigo_articulo || null,
        nombre: obj.nombre_crudo || '',
        bodega: obj.bodega_cruda || null,
        anada: v.anada ?? null,
        ml: v.ml,
        error: errorTxt || 'vino_anada_id vacío',
      })
      continue
    }
    resueltas.push({ ...entrada, vinoAnadaId })
  }
  return { resueltas, fallos }
}

module.exports = { resolverOCrearAnada, resolverLineasParaOferta, errorSupabase }
