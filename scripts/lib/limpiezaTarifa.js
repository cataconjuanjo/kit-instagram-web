'use strict'

/**
 * Plan y ejecución de la limpieza de una tarifa que quedó a medias
 * (scripts/limpiar-tarifa-incompleta.js).
 *
 * Qué se borra (solo si NO hay bloqueos):
 *   1. linea_cruda   WHERE tarifa_id = <tarifa>
 *   2. oferta        WHERE tarifa_id = <tarifa>
 *   3. proveedor_catalogo_vinos (pcv) enlazados desde esas ofertas
 *      (oferta.referencia_origen_id), SOLO si los creó esta carga
 *      (created_at >= tarifa.created_at), no son favoritos y nadie más los
 *      referencia (otras ofertas, vinos.catalogo_vino_id,
 *      carta_simulacion.catalogo_vino_id, que además es ON DELETE CASCADE).
 *      Los pcv que ya existían y la carga solo actualizó NO se tocan.
 *   4. tarifa        WHERE id = <tarifa> AND estado = 'borrador'
 * vino, vino_anada y bodega NO se tocan nunca (son canónicos y se reutilizan).
 *
 * Bloqueos (se niega a borrar):
 *   - tarifa inexistente, con estado distinto de 'borrador', o con publicada_at.
 *     Con { forzarPublicada: true } admite también 'publicada', pero SOLO si
 *     es la única tarifa del proveedor y TODOS sus pcv se pueden borrar
 *     (creados después de la tarifa, no favoritos, sin uso en vinos,
 *     carta_simulacion ni otras ofertas).
 *   - alguna oferta de la tarifa referenciada desde una carta (vinos.oferta_id).
 *   - alguna oferta de la tarifa referenciada desde linea_cruda de OTRA tarifa.
 *
 * Sin transacción (supabase-js no las ofrece): el orden respeta las FK y cada
 * paso es un DELETE acotado e idempotente, así que si se corta a mitad basta
 * con relanzar.
 */

const { fetchPaginado } = require('./paginadoSupabase')
const { errorSupabase } = require('./vinoAnada')

const LOTE_IN = 100  // ids por .in() para no pasarnos de longitud de URL

function lotes(arr, n = LOTE_IN) {
  const out = []
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n))
  return out
}

// Lee filas con un filtro .in() sobre muchos ids, en lotes y paginado.
async function leerPorIds(contexto, ids, construir) {
  const out = []
  for (const lote of lotes(ids)) {
    const filas = await fetchPaginado(contexto, (desde, limite) =>
      construir(lote).order('id').range(desde, desde + limite - 1))
    out.push(...filas)
  }
  return out
}

function contarPor(filas, campo) {
  const m = {}
  for (const f of filas) { const k = f[campo] ?? '(null)'; m[k] = (m[k] || 0) + 1 }
  return m
}

async function planificarLimpieza(supabase, tarifaId, { forzarPublicada = false } = {}) {
  const { data: tarifa, error } = await supabase
    .from('tarifa')
    .select('id, proveedor_id, estado, fichero_hash, fichero_origen, periodo, created_at, publicada_at')
    .eq('id', tarifaId)
    .maybeSingle()
  if (error) throw new Error(`leyendo tarifa ${tarifaId}: ${errorSupabase(error)}`)
  if (!tarifa) {
    return { tarifa: null, bloqueos: [`No existe la tarifa ${tarifaId}`], lineas: [], ofertas: [], pcvBorrar: [], pcvConservar: [] }
  }

  const bloqueos = []
  if (forzarPublicada) {
    if (!['borrador', 'publicada'].includes(tarifa.estado)) {
      bloqueos.push(`estado='${tarifa.estado}': con --forzar-publicada solo se limpian tarifas 'borrador' o 'publicada'`)
    }
    // Solo si no hay otra tarifa del proveedor (ninguna anterior que restaurar).
    const otras = (await fetchPaginado(`tarifa (proveedor ${tarifa.proveedor_id})`, (desde, limite) => supabase
      .from('tarifa').select('id, estado, periodo')
      .eq('proveedor_id', tarifa.proveedor_id)
      .order('id')
      .range(desde, desde + limite - 1)))
      .filter(t => t.id !== tarifaId)
    if (otras.length) {
      bloqueos.push(`--forzar-publicada: el proveedor tiene ${otras.length} tarifa(s) más (${otras.map(t => `${t.id} ${t.estado} ${t.periodo}`).join('; ')}); solo se permite si es la única`)
    }
  } else {
    if (tarifa.estado !== 'borrador') bloqueos.push(`estado='${tarifa.estado}': solo se limpian tarifas en 'borrador' (para una 'publicada', ver --forzar-publicada)`)
    if (tarifa.publicada_at) bloqueos.push(`publicada_at=${tarifa.publicada_at}: la tarifa llegó a publicarse`)
  }

  const lineas = await fetchPaginado(`linea_cruda (tarifa_id=${tarifaId})`, (desde, limite) => supabase
    .from('linea_cruda').select('id, estado_revision, oferta_id')
    .eq('tarifa_id', tarifaId)
    .order('id')
    .range(desde, desde + limite - 1))

  const ofertas = await fetchPaginado(`oferta (tarifa_id=${tarifaId})`, (desde, limite) => supabase
    .from('oferta').select('id, codigo_articulo, referencia_origen_id')
    .eq('tarifa_id', tarifaId)
    .order('id')
    .range(desde, desde + limite - 1))
  const ofertaIds = ofertas.map(o => o.id)

  // Bloqueo: ofertas de esta tarifa ya usadas en cartas.
  const cartasConOferta = await leerPorIds('vinos (oferta_id)', ofertaIds, lote => supabase
    .from('vinos').select('id, nombre, restaurante_id, oferta_id').in('oferta_id', lote))
  if (cartasConOferta.length) {
    const muestra = cartasConOferta.slice(0, 10).map(v => `vinos.id=${v.id} "${v.nombre}" (restaurante ${v.restaurante_id})`).join('; ')
    bloqueos.push(`${cartasConOferta.length} línea(s) de carta (vinos.oferta_id) apuntan a ofertas de esta tarifa: ${muestra}`)
  }

  // Bloqueo: linea_cruda de otra tarifa apuntando a estas ofertas (la FK impediría borrarlas).
  const lineasAjenas = (await leerPorIds('linea_cruda (oferta_id)', ofertaIds, lote => supabase
    .from('linea_cruda').select('id, tarifa_id, oferta_id').in('oferta_id', lote)))
    .filter(l => l.tarifa_id !== tarifaId)
  if (lineasAjenas.length) {
    bloqueos.push(`${lineasAjenas.length} linea_cruda de otras tarifas apuntan a ofertas de esta tarifa`)
  }

  // pcv enlazados desde las ofertas de esta tarifa.
  const pcvIds = [...new Set(ofertas.map(o => o.referencia_origen_id).filter(Boolean))]
  const pcvFilas = await leerPorIds('proveedor_catalogo_vinos (id)', pcvIds, lote => supabase
    .from('proveedor_catalogo_vinos').select('id, nombre, created_at, favorito').in('id', lote))
  const ofertasOtras = (await leerPorIds('oferta (referencia_origen_id)', pcvIds, lote => supabase
    .from('oferta').select('id, tarifa_id, referencia_origen_id').in('referencia_origen_id', lote)))
    .filter(o => o.tarifa_id !== tarifaId)
  const cartasConPcv = await leerPorIds('vinos (catalogo_vino_id)', pcvIds, lote => supabase
    .from('vinos').select('id, catalogo_vino_id').in('catalogo_vino_id', lote))
  const simConPcv = await leerPorIds('carta_simulacion (catalogo_vino_id)', pcvIds, lote => supabase
    .from('carta_simulacion').select('id, catalogo_vino_id').in('catalogo_vino_id', lote))

  const refOtrasOfertas = new Set(ofertasOtras.map(o => o.referencia_origen_id))
  const refCartas = new Set(cartasConPcv.map(v => v.catalogo_vino_id))
  const refSim = new Set(simConPcv.map(s => s.catalogo_vino_id))
  const inicioTarifa = new Date(tarifa.created_at).getTime()

  const pcvBorrar = []
  const pcvConservar = []
  for (const p of pcvFilas) {
    const motivos = []
    if (!(new Date(p.created_at).getTime() >= inicioTarifa)) motivos.push('ya existía antes de esta tarifa (solo se actualizó)')
    if (p.favorito) motivos.push('es favorito')
    if (refOtrasOfertas.has(p.id)) motivos.push('lo usan ofertas de otra tarifa')
    if (refCartas.has(p.id)) motivos.push('lo usa una carta (vinos.catalogo_vino_id)')
    if (refSim.has(p.id)) motivos.push('lo usa el simulador (carta_simulacion)')
    if (motivos.length) pcvConservar.push({ id: p.id, nombre: p.nombre, motivos })
    else pcvBorrar.push({ id: p.id, nombre: p.nombre })
  }

  // Con --forzar-publicada TODOS los pcv de la tarifa deben poderse borrar
  // (creados después de la tarifa, no favoritos, sin uso en cartas, simulador
  // ni otras ofertas); si no, se niega en lugar de dejar pcv a medias.
  if (forzarPublicada && pcvConservar.length) {
    const muestra = pcvConservar.slice(0, 10).map(p => `${p.id} "${p.nombre}" (${p.motivos.join('; ')})`).join(' | ')
    bloqueos.push(`--forzar-publicada: ${pcvConservar.length} pcv de la tarifa no se pueden borrar: ${muestra}${pcvConservar.length > 10 ? ' | …' : ''}`)
  }

  return {
    tarifa,
    forzarPublicada,
    bloqueos,
    lineas,
    lineasPorEstado: contarPor(lineas, 'estado_revision'),
    ofertas,
    pcvBorrar,
    pcvConservar,
  }
}

async function ejecutarLimpieza(supabase, plan) {
  if (!plan.tarifa) throw new Error('plan sin tarifa')
  if (plan.bloqueos.length) throw new Error(`limpieza bloqueada: ${plan.bloqueos.join(' | ')}`)
  const tarifaId = plan.tarifa.id

  const paso = async (nombre, consulta) => {
    const { error } = await consulta
    if (error) throw new Error(`${nombre}: ${errorSupabase(error)} (los pasos anteriores ya se aplicaron; relanza para continuar)`)
  }

  // Orden por FK: linea_cruda.oferta_id → oferta; oferta.referencia_origen_id → pcv; oferta/linea_cruda.tarifa_id → tarifa.
  await paso('borrando linea_cruda', supabase.from('linea_cruda').delete().eq('tarifa_id', tarifaId))
  await paso('borrando oferta', supabase.from('oferta').delete().eq('tarifa_id', tarifaId))
  for (const lote of lotes(plan.pcvBorrar.map(p => p.id))) {
    await paso('borrando proveedor_catalogo_vinos', supabase.from('proveedor_catalogo_vinos').delete().in('id', lote))
  }
  // Borra solo si el estado sigue siendo el que vio el plan ('borrador', o
  // 'publicada' con --forzar-publicada).
  const estadoPermitido = plan.forzarPublicada ? plan.tarifa.estado : 'borrador'
  await paso('borrando tarifa', supabase.from('tarifa').delete().eq('id', tarifaId).eq('estado', estadoPermitido))

  return {
    lineas: plan.lineas.length,
    ofertas: plan.ofertas.length,
    pcv: plan.pcvBorrar.length,
  }
}

module.exports = { planificarLimpieza, ejecutarLimpieza }
