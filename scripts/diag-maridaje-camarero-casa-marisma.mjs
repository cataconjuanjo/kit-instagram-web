/**
 * Diagnóstico SOLO LECTURA del maridaje del Modo camarero para Casa Marisma.
 * No escribe en BD ni registra estadísticas/exposiciones: solo SELECT de
 * vinos y platos activos, y ejecuta en local las mismas capas que usa
 * /camarero/[slug] con el objetivo «Mejor maridaje»:
 *
 *   1. Veto estructural Goldstein   (analizarConGoldstein → bloqueado)
 *   2. Motor Armonía                (analizarMaridaje sobre la carta validada)
 *   3. Grafo Chartier               (analizarConGrafo + bonus de aplicarGrafoChartier)
 *   4. Familias aromáticas del plato (bonusChartierFamilias, si el plato las tiene)
 *   5. Rol                          («Mejor maridaje» = mayor puntuación final)
 *
 * No reproduce los ajustes de sala que dependen del historial (aprendizaje,
 * exposición, señal comercial) ni del ticket de la mesa: son pequeños frente
 * al bonus del grafo y no cambian el diagnóstico.
 *
 * Uso:
 *   node --env-file=.env.local scripts/diag-maridaje-camarero-casa-marisma.mjs [--snapshot <ruta.json>]
 *   node scripts/diag-maridaje-camarero-casa-marisma.mjs --from-snapshot <ruta.json>
 * Opciones: --platos "Arroz meloso de bogavante|Arroz negro con sepia" | --todos  --top 5  --json
 */
import fs from 'fs'
import { analizarConGoldstein } from '../app/lib/goldsteinStructural.js'
import { analizarMaridaje } from '../app/lib/maridajeEngine.js'
import { analizarConGrafo } from '../app/lib/chartierGraph.js'
import { bonusChartierFamilias } from '../app/data/chartierFamilias.js'
import { isLargeFormatWine } from '../app/lib/wineFormat.js'
import { conceptoGrafoVisible, consultaMotorPlatos, desempatarVinos } from '../app/lib/camareroGrafoEstado.js'

const TARGET_ID = '65d26545-7c7e-424c-9c29-33bfe8bbaafa'
const TARGET_NAME_LC = 'casa marisma'

const args = process.argv.slice(2)
const opt = name => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : null
}
const TOP = Number(opt('--top')) || 5
const SALIDA_JSON = args.includes('--json')
// --legacy: reproduce el comportamiento anterior a fix/demo-hyt (motor con la
// consulta en texto, sin quitar el veto total ni filtrar motivos del grafo).
const LEGACY = args.includes('--legacy')
const PLATOS_POR_DEFECTO = ['arroz meloso de bogavante', 'arroz negro', 'atun rojo', '@postre']
const platosPedidos = (opt('--platos') || '').split('|').map(s => s.trim()).filter(Boolean)

const norm = (t = '') => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()

async function cargarDatos() {
  const desde = opt('--from-snapshot')
  if (desde) return JSON.parse(fs.readFileSync(desde, 'utf8'))

  const { createClient } = await import('@supabase/supabase-js')
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    console.error('Faltan NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY. Lanza con --env-file=.env.local o --from-snapshot.')
    process.exit(1)
  }
  const supa = createClient(url, key)
  const { data: rest } = await supa.from('restaurantes').select('id, nombre').eq('id', TARGET_ID).maybeSingle()
  if (!rest || norm(rest.nombre) !== TARGET_NAME_LC) {
    console.error(`Destino inválido (${rest?.nombre || 'no encontrado'})`)
    process.exit(1)
  }
  // Mismas columnas que /api/camarero/datos (SELECT_VINO_SALA / SELECT_PLATO_SALA)
  const [{ data: vinos, error: ev }, { data: platos, error: ep }] = await Promise.all([
    supa.from('vinos')
      .select('id, nombre, bodega, tipo, region, uva, anada, precio_copa, precio_botella, notas_cata, activo, stock, internacional')
      .eq('restaurante_id', TARGET_ID).eq('activo', true),
    supa.from('platos')
      .select('id, nombre, categoria, precio, descripcion, activo, familias_aromaticas')
      .eq('restaurante_id', TARGET_ID).eq('activo', true),
  ])
  if (ev || ep) {
    console.error('Error leyendo datos:', ev?.message || ep?.message)
    process.exit(1)
  }
  const datos = { restaurante: rest, vinos, platos }
  const snap = opt('--snapshot')
  if (snap) fs.writeFileSync(snap, JSON.stringify(datos, null, 2))
  return datos
}

// Igual que consultaDesdePlato() en app/camarero/[slug]/page.js
const consultaDesdePlato = plato =>
  `${plato.nombre}${plato.precio ? ` (${plato.precio} EUR)` : ''}${plato.descripcion ? `: ${plato.descripcion}` : ''}`

// Igual que vinosDisponibles() de /api/maridaje-grafo + filtro de sidra del camarero
const cartaCamarero = vinos => vinos
  .filter(v => v?.activo !== false && v?.stock !== 0 && v?.tipo !== 'sidra' && !isLargeFormatWine(v) && Number(v?.precio_botella) > 0)
  .slice(0, 120)

// Igual que aplicarGrafoChartier() del camarero
function bonusGrafo(item, textoPlato) {
  if (!item) return { bonus: 0, penalizacion: 0, motivo: '' }
  const ev = item.evidencias?.[0]
  const directo = item.evidencias?.some(e => e.origen === 'chartier_directo')
  const base = Math.log2(Math.max(2, Number(item.scoreGrafo) || 2)) * (directo ? 5.2 : 3.7)
  const bonus = Math.min(directo ? 44 : 28, Math.max(directo ? 16 : 8, base))
  const penalizacion = (item.riesgos?.length || 0) * 8
  const visible = LEGACY || !ev?.concepto || conceptoGrafoVisible(ev.concepto, textoPlato)
  const motivo = visible && ev?.concepto && ev?.wineLabel
    ? directo ? `Conexión aromática: ${ev.concepto} con ${ev.wineLabel}` : `afinidad aromática por ${ev.familia || ev.concepto}`
    : ''
  return { bonus, penalizacion, motivo }
}

async function analizarPlato(plato, vinos) {
  const consulta = consultaDesdePlato(plato)
  const carta = cartaCamarero(vinos)
  const goldstein = analizarConGoldstein(consulta, carta)
  const bloqueados = new Set(goldstein.candidatos.filter(c => c.bloqueado).map(c => String(c.vino.id)))
  // Igual que /api/maridaje-grafo: si el veto deja la carta vacía, no se veta nada.
  if (!LEGACY && carta.length && carta.every(v => bloqueados.has(String(v.id)))) bloqueados.clear()
  const validada = carta.filter(v => !bloqueados.has(String(v.id)))
  const motor = analizarMaridaje(LEGACY ? consulta : consultaMotorPlatos([plato], consultaDesdePlato), validada)
  const grafo = await analizarConGrafo(consulta, validada)
  const grafoPorId = new Map((grafo?.candidatos || []).map(c => [String(c.vino.id), c]))

  const vistos = new Set()
  const filas = [...(motor.candidatos || []), ...(motor.recomendados || [])]
    .filter(item => {
      const k = String(item.vino.id)
      if (vistos.has(k)) return false
      vistos.add(k)
      return item.compatible !== false
    })
    .map(item => {
      const vino = item.vino
      const g = bonusGrafo(grafoPorId.get(String(vino.id)), consulta)
      let familias = 0
      let motivoFamilia = ''
      if (plato.familias_aromaticas?.familias?.length) {
        const r = bonusChartierFamilias(vino, plato.familias_aromaticas.familias)
        familias = Math.max(-8, Math.min(10, Number(r.bonus) || 0))
        if (r.motivo && r.bonus > 0) motivoFamilia = r.motivo
      }
      const copa = vino.precio_copa ? 1 : 0
      const sinGrafo = item.score + familias + copa
      return {
        vino: vino.nombre,
        stock: vino.stock,
        precio: vino.precio_botella,
        tipo: vino.tipo,
        uva: vino.uva,
        veto: 'no',
        motor: Math.round(item.score * 10) / 10,
        familias,
        copa,
        grafo: Math.round((g.bonus - g.penalizacion) * 10) / 10,
        scoreGrafoBruto: grafoPorId.get(String(vino.id))?.scoreGrafo ?? null,
        sinGrafo: Math.round(sinGrafo * 10) / 10,
        total: Math.round((sinGrafo + g.bonus - g.penalizacion) * 10) / 10,
        motivoGrafo: g.motivo,
        // Texto visible en el camarero (sin los añadidos de sala por ticket/historial)
        argumento: [g.motivo, motivoFamilia, item.motivo].filter(Boolean).join('; '),
      }
    })

  // Mismo desempate que el camarero (stock, PVP, nombre); --legacy ordena solo por puntuación
  const comoItem = (x, campo) => ({ score: x[campo], vino: { stock: x.stock, precio_botella: x.precio, nombre: x.vino } })
  const rank = (lista, campo) => [...lista].sort((a, b) => LEGACY ? b[campo] - a[campo] : desempatarVinos(comoItem(a, campo), comoItem(b, campo)))
  return {
    plato: plato.nombre,
    consulta,
    terminosGrafo: grafo?.terminosDetectados || [],
    vetados: goldstein.candidatos.filter(c => c.bloqueado).map(c => c.vino.nombre),
    antesDelGrafo: rank(filas, 'sinGrafo').slice(0, TOP),
    final: rank(filas, 'total').slice(0, TOP),
  }
}

function elegirPlatos(platos) {
  if (args.includes('--todos')) return platos
  const objetivos = platosPedidos.length ? platosPedidos : PLATOS_POR_DEFECTO
  return objetivos.map(obj => {
    if (obj === '@postre') {
      return platos.find(p => /postre/i.test(p.categoria || '')) || null
    }
    const n = norm(obj)
    return platos.find(p => norm(p.nombre) === n) || platos.find(p => norm(p.nombre).includes(n)) || null
  }).filter(Boolean)
}

const { restaurante, vinos, platos } = await cargarDatos()
const resultados = []
for (const plato of elegirPlatos(platos)) resultados.push(await analizarPlato(plato, vinos))

if (SALIDA_JSON) {
  console.log(JSON.stringify(resultados, null, 2))
} else {
  console.log(`[diag maridaje camarero] ${restaurante.nombre} · ${vinos.length} vinos activos · ${platos.length} platos`)
  for (const r of resultados) {
    console.log(`\n■ ${r.plato}\n  términos grafo: ${r.terminosGrafo.join(', ') || '—'} · vetados Goldstein: ${r.vetados.length ? r.vetados.join(', ') : 'ninguno'}`)
    console.log('  Antes del grafo (lo que se pinta primero):')
    r.antesDelGrafo.forEach((f, i) => console.log(`    ${i + 1}. ${f.vino} [${f.tipo}] ${f.sinGrafo}`))
    console.log('  Final (motor + familias + copa + grafo):')
    r.final.forEach((f, i) => console.log(`    ${i + 1}. ${f.vino} [${f.tipo}, ${f.uva || '—'}] total ${f.total} = motor ${f.motor} + familias ${f.familias} + copa ${f.copa} + grafo ${f.grafo} (bruto ${f.scoreGrafoBruto ?? '—'})${i === 0 ? ' → «Mejor maridaje»' : ''}${f.motivoGrafo ? `\n         ${f.motivoGrafo}` : ''}`))
  }
}
