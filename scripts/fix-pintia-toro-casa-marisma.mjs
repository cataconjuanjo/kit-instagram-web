/**
 * Corrige la denominación de Pintia (es D.O. Toro, no Ribera del Duero).
 *
 * Origen del error: catálogo común. Las filas «Pintia …» de un proveedor en
 * proveedor_catalogo_vinos tienen region = 'D.O. Ribera del Duero', y el vino
 * de Casa Marisma (enlazado por catalogo_vino_id) lo arrastra en vinos.region
 * con el formato de la carta («Castilla y León · Ribera del Duero»).
 *
 * Qué hace (solo UPDATE de una columna, con WHERE acotado por id):
 *   1. proveedor_catalogo_vinos: filas cuyo nombre empieza por «Pintia» y cuya
 *      región contiene «Ribera del Duero» → region = 'D.O. Toro'.
 *   2. vinos de Casa Marisma con nombre «Pintia…» y región Ribera →
 *      region = 'Castilla y León · Toro' (formato del resto de su carta;
 *      cámbialo con --region-vino "…").
 *   No propaga a otros restaurantes enlazados al catálogo: solo los lista.
 *
 * Uso:
 *   node --env-file=.env.local scripts/fix-pintia-toro-casa-marisma.mjs            # dry-run
 *   node --env-file=.env.local scripts/fix-pintia-toro-casa-marisma.mjs --apply    # escribe
 *
 * Seguridad: blindado al UUID y nombre de Casa Marisma; dry-run por defecto;
 * sin DELETE ni UPDATE masivo; no lee .env.local (usa process.env).
 */
import { createClient } from '@supabase/supabase-js'

const APPLY = process.argv.includes('--apply')
const idxRegion = process.argv.indexOf('--region-vino')
const REGION_VINO = idxRegion >= 0 ? process.argv[idxRegion + 1] : 'Castilla y León · Toro'
const REGION_CATALOGO = 'D.O. Toro'

const TARGET_ID = '65d26545-7c7e-424c-9c29-33bfe8bbaafa'
const TARGET_NAME_LC = 'casa marisma'

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('ERROR: faltan NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY. Lanza con --env-file=.env.local')
  process.exit(1)
}
if (!REGION_VINO) {
  console.error('ERROR: --region-vino necesita un valor')
  process.exit(1)
}
const supa = createClient(SUPABASE_URL, SERVICE_KEY)

const { data: rest } = await supa.from('restaurantes').select('id, nombre').eq('id', TARGET_ID).maybeSingle()
if (!rest || String(rest.nombre || '').toLowerCase() !== TARGET_NAME_LC) {
  console.error(`ERROR: destino inválido (${rest?.nombre || 'no encontrado'})`)
  process.exit(1)
}

console.log(`[fix Pintia → Toro] ${rest.nombre} · modo ${APPLY ? 'APPLY' : 'DRY-RUN'}`)

// 1) Catálogo común
const { data: catalogo, error: eCat } = await supa
  .from('proveedor_catalogo_vinos')
  .select('id, nombre, region, proveedor_id')
  .ilike('nombre', 'pintia%')
  .ilike('region', '%ribera del duero%')
if (eCat) { console.error('ERROR leyendo catálogo:', eCat.message); process.exit(1) }
console.log(`\nCatálogo: ${catalogo.length} fila(s) Pintia con Ribera del Duero → '${REGION_CATALOGO}'`)
catalogo.forEach(f => console.log(`  ${f.id}  ${f.nombre}  [${f.region}]  proveedor ${f.proveedor_id}`))

// 2) Carta de Casa Marisma
const { data: vinosCM, error: eV } = await supa
  .from('vinos')
  .select('id, nombre, region, catalogo_vino_id, campos_sobreescritos')
  .eq('restaurante_id', TARGET_ID)
  .ilike('nombre', 'pintia%')
  .ilike('region', '%ribera del duero%')
if (eV) { console.error('ERROR leyendo vinos:', eV.message); process.exit(1) }
console.log(`\nCasa Marisma: ${vinosCM.length} vino(s) → '${REGION_VINO}'`)
vinosCM.forEach(v => console.log(`  ${v.id}  ${v.nombre}  [${v.region}]  catalogo_vino_id ${v.catalogo_vino_id || '—'}`))

// 3) Otros restaurantes enlazados a esas filas del catálogo (no se tocan)
const idsCatalogo = catalogo.map(f => f.id)
if (idsCatalogo.length) {
  const { data: enlazados } = await supa
    .from('vinos')
    .select('id, restaurante_id, nombre, region')
    .in('catalogo_vino_id', idsCatalogo)
    .neq('restaurante_id', TARGET_ID)
  console.log(`\nOtros vinos enlazados a esas filas (NO se modifican): ${enlazados?.length || 0}`)
  ;(enlazados || []).forEach(v => console.log(`  restaurante ${v.restaurante_id}  ${v.nombre}  [${v.region}]`))
}

if (!APPLY) {
  console.log('\nDry-run: no se escribe nada. Añade --apply para ejecutar.')
  process.exit(0)
}

if (idsCatalogo.length) {
  const { error, count } = await supa
    .from('proveedor_catalogo_vinos')
    .update({ region: REGION_CATALOGO }, { count: 'exact' })
    .in('id', idsCatalogo)
  if (error) { console.error('ERROR actualizando catálogo:', error.message); process.exit(1) }
  console.log(`\nCatálogo actualizado: ${count} fila(s)`)
}

for (const v of vinosCM) {
  const { error } = await supa
    .from('vinos')
    .update({ region: REGION_VINO })
    .eq('id', v.id)
    .eq('restaurante_id', TARGET_ID)
  if (error) { console.error(`ERROR actualizando ${v.nombre}:`, error.message); process.exit(1) }
  console.log(`Vino actualizado: ${v.nombre} → ${REGION_VINO}`)
}
console.log('\nHecho.')
