/**
 * limpiar-tarifa-incompleta.js
 * Borra una tarifa que quedó a medias (estado 'borrador') para que su
 * fichero_hash deje de bloquear la recarga.
 *
 * Uso:
 *   node scripts/limpiar-tarifa-incompleta.js --tarifa <uuid>            (dry-run: solo lista)
 *   node scripts/limpiar-tarifa-incompleta.js --tarifa <uuid> --apply    (borra)
 *   ... --forzar-publicada   admite una tarifa 'publicada' si es la única del
 *                            proveedor y todos sus pcv se pueden borrar.
 *
 * Borra, en este orden: linea_cruda y oferta de la tarifa, los pcv que creó
 * esa carga y nadie más usa, y la fila tarifa. NUNCA toca vino, vino_anada
 * ni bodega. Se niega si la tarifa no está en 'borrador', llegó a publicarse
 * o alguna de sus ofertas está en una carta. Detalle en scripts/lib/limpiezaTarifa.js.
 */

'use strict'

const { createClient } = require('@supabase/supabase-js')
const path = require('path')
const { planificarLimpieza, ejecutarLimpieza } = require('./lib/limpiezaTarifa')

try { process.loadEnvFile(path.join(__dirname, '..', '.env.local')) } catch {}

function imprimirPlan(plan) {
  const t = plan.tarifa
  console.log(`\nTarifa ${t.id}`)
  console.log(`  proveedor_id: ${t.proveedor_id}`)
  console.log(`  estado: ${t.estado} · periodo: ${t.periodo} · created_at: ${t.created_at} · publicada_at: ${t.publicada_at || '—'}`)
  console.log(`  fichero_hash: ${t.fichero_hash || '—'}`)
  console.log(`  fichero_origen: ${t.fichero_origen || '—'}`)

  console.log(`\nSe borrarían:`)
  const porEstado = Object.entries(plan.lineasPorEstado).map(([k, n]) => `${k}=${n}`).join(', ')
  console.log(`  · linea_cruda: ${plan.lineas.length}${porEstado ? `  (${porEstado})` : ''}`)
  console.log(`  · oferta: ${plan.ofertas.length}`)
  console.log(`  · proveedor_catalogo_vinos: ${plan.pcvBorrar.length}`)
  for (const p of plan.pcvBorrar.slice(0, 20)) console.log(`      - ${p.id}  ${p.nombre}`)
  if (plan.pcvBorrar.length > 20) console.log(`      … y ${plan.pcvBorrar.length - 20} más`)
  console.log(`  · tarifa: 1`)

  if (plan.pcvConservar.length) {
    console.log(`\npcv enlazados que NO se borran (${plan.pcvConservar.length}):`)
    for (const p of plan.pcvConservar.slice(0, 20)) console.log(`      - ${p.id}  ${p.nombre} — ${p.motivos.join('; ')}`)
    if (plan.pcvConservar.length > 20) console.log(`      … y ${plan.pcvConservar.length - 20} más`)
    console.log(`  Nota: los que "ya existían" pueden conservar coste/disponibilidad escritos por la carga fallida; la próxima carga los vuelve a actualizar.`)
  }
  console.log(`\nNo se tocan: vino, vino_anada, bodega (canónicos, se reutilizan al recargar).`)
}

async function main() {
  const args = process.argv.slice(2)
  const getArg = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null }
  const tarifaId = getArg('--tarifa')
  const apply = args.includes('--apply')
  const forzarPublicada = args.includes('--forzar-publicada')

  if (!tarifaId) {
    console.error('Uso: node scripts/limpiar-tarifa-incompleta.js --tarifa <uuid> [--forzar-publicada] [--apply]')
    process.exit(1)
  }

  const url    = process.env.NEXT_PUBLIC_SUPABASE_URL
  const svcKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !svcKey) throw new Error('Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY')
  const supabase = createClient(url, svcKey, { auth: { autoRefreshToken: false, persistSession: false } })

  if (forzarPublicada) console.log(`Modo --forzar-publicada: se admite una tarifa 'publicada' si es la única del proveedor.`)
  const plan = await planificarLimpieza(supabase, tarifaId, { forzarPublicada })
  if (plan.tarifa) imprimirPlan(plan)
  if (plan.tarifa && String(plan.tarifa.fichero_origen || '').startsWith('tarifas-pdf/')) {
    console.log(`Nota: el objeto de storage ${plan.tarifa.fichero_origen} NO se borra (queda huérfano; la recarga sube uno nuevo con otro id).`)
  }

  if (plan.bloqueos.length) {
    console.error(`\n✗ Limpieza BLOQUEADA:`)
    for (const b of plan.bloqueos) console.error(`  · ${b}`)
    process.exit(1)
  }

  if (!apply) {
    console.log(`\n→ Dry-run: no se ha borrado nada. Relanza con --apply para borrar.\n`)
    return
  }

  console.log(`\nBorrando...`)
  const r = await ejecutarLimpieza(supabase, plan)

  const { data: resto, error } = await supabase.from('tarifa').select('id').eq('id', tarifaId).maybeSingle()
  if (error) throw new Error(`verificando borrado: ${error.message}`)
  if (resto) throw new Error(`la tarifa ${tarifaId} sigue existiendo tras el borrado`)

  console.log(`✓  Borradas: ${r.lineas} linea_cruda · ${r.ofertas} oferta · ${r.pcv} pcv · tarifa ${tarifaId}`)
  console.log(`   El fichero_hash ${plan.tarifa.fichero_hash || '—'} ya no bloquea la recarga.\n`)
}

main().catch(err => { console.error(`\nError: ${err.message}`); process.exit(1) })
