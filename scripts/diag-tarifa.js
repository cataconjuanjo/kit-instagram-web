/**
 * diag-tarifa.js — SOLO LECTURA. No escribe nada en la base.
 *
 * Uso:
 *   node scripts/diag-tarifa.js --proveedor <uuid> [--detalle]
 *
 * Por cada tarifa del proveedor imprime: id, estado, fichero_hash, periodo,
 * created_at, nº de linea_cruda por estado_revision, nº de oferta, nº de pcv
 * del proveedor (total / creados / actualizados desde created_at) y los
 * vino / vino_anada creados desde el created_at de esa tarifa.
 *
 * vino y vino_anada no tienen proveedor: los "creados desde" son GLOBALES
 * (cualquier carga u operación posterior a esa fecha). Para las tarifas en
 * 'borrador' se listan (hasta 50; todos con --detalle).
 */

'use strict'

const { createClient } = require('@supabase/supabase-js')
const path = require('path')
const { fetchPaginado } = require('./lib/paginadoSupabase')

try { process.loadEnvFile(path.join(__dirname, '..', '.env.local')) } catch {}

const ESTADOS_LINEA = ['ok', 'pendiente_mapeo', 'pendiente_revision', 'ignorada']
const LIMITE_LISTA = 50

async function contar(contexto, consulta) {
  const { count, error } = await consulta
  if (error) throw new Error(`contando ${contexto}: ${error.message}${error.code ? ` (code=${error.code})` : ''}`)
  return count ?? 0
}

async function main() {
  const args = process.argv.slice(2)
  const getArg = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null }
  const proveedorId = getArg('--proveedor')
  const detalle = args.includes('--detalle')
  if (!proveedorId) {
    console.error('Uso: node scripts/diag-tarifa.js --proveedor <uuid> [--detalle]')
    process.exit(1)
  }

  const url    = process.env.NEXT_PUBLIC_SUPABASE_URL
  const svcKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !svcKey) throw new Error('Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY')
  const supabase = createClient(url, svcKey, { auth: { autoRefreshToken: false, persistSession: false } })
  const head = { count: 'exact', head: true }

  const { data: prov, error: provErr } = await supabase
    .from('proveedores_vino').select('id, nombre').eq('id', proveedorId).maybeSingle()
  if (provErr) throw new Error(`leyendo proveedor: ${provErr.message}`)
  if (!prov) { console.error(`Proveedor no encontrado: ${proveedorId}`); process.exit(1) }

  const tarifas = await fetchPaginado(`tarifa (proveedor ${proveedorId})`, (desde, limite) => supabase
    .from('tarifa')
    .select('id, estado, fichero_hash, fichero_origen, periodo, created_at, publicada_at')
    .eq('proveedor_id', proveedorId)
    .order('id')
    .range(desde, desde + limite - 1))
  tarifas.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))

  const pcvTotal = await contar('pcv', supabase.from('proveedor_catalogo_vinos').select('id', head).eq('proveedor_id', proveedorId))

  console.log(`\nDIAGNÓSTICO (solo lectura) — ${prov.nombre} (${proveedorId})`)
  console.log(`pcv del proveedor (total actual): ${pcvTotal}`)
  console.log(`Tarifas: ${tarifas.length}`)

  for (const t of tarifas) {
    console.log(`\n${'─'.repeat(70)}`)
    console.log(`tarifa ${t.id}`)
    console.log(`  estado: ${t.estado} · periodo: ${t.periodo} · created_at: ${t.created_at} · publicada_at: ${t.publicada_at || '—'}`)
    console.log(`  fichero_hash: ${t.fichero_hash || '—'}`)
    console.log(`  fichero_origen: ${t.fichero_origen || '—'}`)

    const porEstado = []
    for (const e of ESTADOS_LINEA) {
      const n = await contar(`linea_cruda ${e}`, supabase.from('linea_cruda').select('id', head).eq('tarifa_id', t.id).eq('estado_revision', e))
      porEstado.push(`${e}=${n}`)
    }
    console.log(`  linea_cruda: ${porEstado.join(' · ')}`)

    const nOferta = await contar('oferta', supabase.from('oferta').select('id', head).eq('tarifa_id', t.id))
    const nOfertaPcv = await contar('oferta enlazada', supabase.from('oferta').select('id', head).eq('tarifa_id', t.id).not('referencia_origen_id', 'is', null))
    console.log(`  oferta: ${nOferta} (enlazadas a pcv: ${nOfertaPcv})`)

    const pcvCreados = await contar('pcv creados', supabase.from('proveedor_catalogo_vinos').select('id', head).eq('proveedor_id', proveedorId).gte('created_at', t.created_at))
    const pcvActualizados = await contar('pcv actualizados', supabase.from('proveedor_catalogo_vinos').select('id', head).eq('proveedor_id', proveedorId).gte('updated_at', t.created_at))
    console.log(`  pcv del proveedor: total=${pcvTotal} · creados desde created_at=${pcvCreados} · actualizados desde created_at=${pcvActualizados}`)

    const nVino = await contar('vino', supabase.from('vino').select('id', head).gte('created_at', t.created_at))
    const nVa = await contar('vino_anada', supabase.from('vino_anada').select('id', head).gte('created_at', t.created_at))
    const nVaSinAnada = await contar('vino_anada sin añada', supabase.from('vino_anada').select('id', head).gte('created_at', t.created_at).is('anada', null))
    console.log(`  creados desde created_at (global): vino=${nVino} · vino_anada=${nVa} (sin añada: ${nVaSinAnada})`)

    if (t.estado === 'borrador') {
      const tope = detalle ? Infinity : LIMITE_LISTA
      const vinos = await fetchPaginado('vino creados', (desde, limite) => supabase
        .from('vino').select('id, nombre, bodega_id, created_at')
        .gte('created_at', t.created_at)
        .order('id')
        .range(desde, desde + limite - 1))
      vinos.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
      console.log(`  vino creados (${vinos.length}${vinos.length > tope ? `, se muestran ${tope}; usa --detalle` : ''}):`)
      for (const v of vinos.slice(0, tope)) console.log(`    - ${v.id}  ${v.nombre}  (bodega ${v.bodega_id || '—'})  ${v.created_at}`)

      const vas = await fetchPaginado('vino_anada creadas', (desde, limite) => supabase
        .from('vino_anada').select('id, vino_id, anada, formato_ml, created_at, vino:vino_id(nombre)')
        .gte('created_at', t.created_at)
        .order('id')
        .range(desde, desde + limite - 1))
      vas.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
      const porMl = {}
      for (const va of vas) porMl[va.formato_ml] = (porMl[va.formato_ml] || 0) + 1
      console.log(`  vino_anada creadas por formato_ml: ${Object.entries(porMl).map(([ml, n]) => `${ml}ml=${n}`).join(' · ') || '—'}`)
      console.log(`  vino_anada creadas (${vas.length}${vas.length > tope ? `, se muestran ${tope}; usa --detalle` : ''}):`)
      for (const va of vas.slice(0, tope)) {
        console.log(`    - ${va.id}  ${va.vino?.nombre || va.vino_id} · ${va.anada ?? 'S/A'} · ${va.formato_ml} ml  ${va.created_at}`)
      }
    }
  }
  console.log('')
}

main().catch(err => { console.error(`\nError: ${err.message}`); process.exit(1) })
