// Recarga de Alma (2026-12): 1485 líneas quedaron en dedup por coincidir
// EXACTAMENTE con vinos que creó la ejecución fallida anterior, y recuperación
// con limpiar-tarifa-incompleta --forzar-publicada. Tests con mocks; no tocan Supabase.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { crearMock } from './_mockSupabase.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const { clasificarAltaDedup } = require(resolve(here, '..', 'lib', 'dedupAltas.js'))
const { planificarLimpieza, ejecutarLimpieza } = require(resolve(here, '..', 'lib', 'limpiezaTarifa.js'))
const cliSrc = readFileSync(resolve(here, '..', 'importar-tarifa.js'), 'utf8').replace(/\r\n/g, '\n')

// Copias literales de normalizar() y simJaccard() de scripts/importar-tarifa.js
function normalizar(str) {
  return String(str || '').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim()
}
function simJaccard(a, b) {
  const wa = new Set(normalizar(a).split(' ').filter(w => w.length > 2))
  const wb = new Set(normalizar(b).split(' ').filter(w => w.length > 2))
  if (!wa.size || !wb.size) return 0
  let inter = 0; for (const w of wa) if (wb.has(w)) inter++
  return inter / (wa.size + wb.size - inter)
}

test('las copias de normalizar() y simJaccard() son idénticas a las del CLI', () => {
  for (const fn of [normalizar, simJaccard]) {
    const m = cliSrc.match(new RegExp(`function ${fn.name}\\(a?[^)]*\\) \\{[\\s\\S]*?\\n\\}`))
    assert.ok(m, `no se encontró ${fn.name}() en el CLI`)
    assert.equal(m[0], fn.toString().replace(/\r\n/g, '\n'))
  }
})

const clasificar = (nombre, vinos, tieneDecision = false) => clasificarAltaDedup({
  alta: { nombre_crudo: nombre, bodega_cruda: 'Celler X' },
  vinosBodega: vinos, umbral: 0.45, simJaccard, normalizar, tieneDecision,
})
const vino = (id, nombre, nombre_norm = normalizar(nombre)) => ({ id, nombre, nombre_norm })

// ── 1. Dedup 7b ──────────────────────────────────────────────────────────────

test('vino exacto (caso "Els Escorpins") → alta que reutiliza el vino, no dedup', () => {
  const r = clasificar('Els Escorpins', [vino('v1', 'Els Escorpins'), vino('v2', 'Escorpins Blanc')])
  assert.deepEqual(r, { tipo: 'alta', vinoExistente: { id: 'v1', nombre: 'Els Escorpins' } })
})

test('exacto con distinta grafía (mayúsculas/tildes) → alta', () => {
  const r = clasificar('ELS ESCORPÍNS', [vino('v1', 'Els Escorpins')])
  assert.equal(r.tipo, 'alta')
  assert.equal(r.vinoExistente.id, 'v1')
})

test('solo similar, sin exacto → dedup', () => {
  const r = clasificar('Els Escorpins Negre', [vino('v1', 'Els Escorpins')])
  assert.deepEqual(r, { tipo: 'dedup', similares: ['Els Escorpins'] })
})

test('sin exacto ni similar → alta que creará vino nuevo', () => {
  assert.deepEqual(clasificar('Clos Mogador', [vino('v1', 'Els Escorpins')]), { tipo: 'alta', vinoExistente: null })
})

test('dos vinos exactos (duplicado canónico) → dedup, no se elige uno a ciegas', () => {
  const r = clasificar('Els Escorpins', [vino('v1', 'Els Escorpins'), vino('v9', 'Els  Escorpins')])
  assert.equal(r.tipo, 'dedup')
  assert.equal(r.similares.length, 2)
})

test('exacto pero con decisión en --decisiones-dedup → dedup (manda la decisión)', () => {
  assert.equal(clasificar('Els Escorpins', [vino('v1', 'Els Escorpins')], true).tipo, 'dedup')
})

test('nombre_norm de la base distinto del normalizar() JS (œ) → no se trata como exacto', () => {
  // normalizar_texto (SQL, unaccent) da "coeur de terre"; normalizar (JS) da "c ur de terre".
  const r = clasificar('Cœur de Terre', [vino('v1', 'Cœur de Terre', 'coeur de terre')])
  assert.equal(r.tipo, 'dedup', 'resolverOCrearVinoAnada no lo encontraría: debe quedar en dedup')
})

test('CLI: 7b usa clasificarAltaDedup, lee nombre_norm e informa de las altas que reutilizan', () => {
  assert.match(cliSrc, /\.from\('vino'\)\.select\('id, nombre, nombre_norm'\)\.eq\('bodega_id', bodegaId\)/)
  assert.match(cliSrc, /clasificarAltaDedup\(\{[\s\S]{0,300}umbral: UMBRAL_DEDUP/)
  assert.match(cliSrc, /reutiliza vino \$\{a\.vinoExistente\.id\}/)
  assert.doesNotMatch(cliSrc, /similitud ≥0,65/)
})

// ── 2. --forzar-publicada ────────────────────────────────────────────────────

const T = '560d2dca-798a-4166-aa14-67d1afd62305'
const C = '2026-12-08T12:00:00.000Z'
const DESPUES = '2026-12-08T12:03:00.000Z'

function seed(extra = {}) {
  return {
    tarifa: [{ id: T, proveedor_id: 'alma', estado: 'publicada', fichero_hash: 'h', fichero_origen: `tarifas-pdf/alma/${T}.pdf`, periodo: '2026-12-01', created_at: C, publicada_at: DESPUES }],
    linea_cruda: [
      { id: 'l1', tarifa_id: T, estado_revision: 'ok', oferta_id: null },
      { id: 'l2', tarifa_id: T, estado_revision: 'pendiente_revision', oferta_id: null },
      { id: 'l3', tarifa_id: T, estado_revision: 'pendiente_revision', oferta_id: null },
    ],
    oferta: [
      { id: 'o1', tarifa_id: T, codigo_articulo: 'A', referencia_origen_id: 'pcv1' },
      { id: 'o2', tarifa_id: T, codigo_articulo: 'B', referencia_origen_id: 'pcv2' },
    ],
    proveedor_catalogo_vinos: [
      { id: 'pcv1', nombre: 'Uno', created_at: DESPUES, favorito: false },
      { id: 'pcv2', nombre: 'Dos', created_at: DESPUES, favorito: false },
      { id: 'pcv-otro', nombre: 'Manual', created_at: '2026-01-01T00:00:00Z', favorito: true },
    ],
    vinos: [],
    carta_simulacion: [],
    vino: [{ id: 'v1', nombre: 'Els Escorpins' }],
    vino_anada: [{ id: 'va1', vino_id: 'v1', anada: null, formato_ml: 750 }],
    ...extra,
  }
}

test('sin --forzar-publicada, una tarifa publicada sigue bloqueada', async () => {
  const plan = await planificarLimpieza(crearMock(seed()), T)
  assert.ok(plan.bloqueos.some(b => /estado='publicada'/.test(b)))
})

test('--forzar-publicada: única tarifa y pcv limpios → borra linea_cruda, oferta, pcv y tarifa; nunca vino/vino_anada', async () => {
  const sb = crearMock(seed())
  const plan = await planificarLimpieza(sb, T, { forzarPublicada: true })
  assert.deepEqual(plan.bloqueos, [])
  assert.equal(plan.lineas.length, 3)
  assert.equal(plan.ofertas.length, 2)
  assert.deepEqual(plan.pcvBorrar.map(p => p.id), ['pcv1', 'pcv2'])

  await ejecutarLimpieza(sb, plan)
  assert.equal(sb.store.get('tarifa').length, 0)
  assert.equal(sb.store.get('linea_cruda').length, 0)
  assert.equal(sb.store.get('oferta').length, 0)
  assert.deepEqual(sb.store.get('proveedor_catalogo_vinos').map(p => p.id), ['pcv-otro'], 'pcv ajeno a la tarifa intacto')
  assert.equal(sb.store.get('vino').length, 1)
  assert.equal(sb.store.get('vino_anada').length, 1)
})

test('--forzar-publicada: se niega si hay otra tarifa del proveedor', async () => {
  const s = seed()
  s.tarifa.push({ id: 'anterior', proveedor_id: 'alma', estado: 'archivada', periodo: '2026-06-01', created_at: '2026-06-01T00:00:00Z' })
  const plan = await planificarLimpieza(crearMock(s), T, { forzarPublicada: true })
  assert.ok(plan.bloqueos.some(b => /1 tarifa\(s\) más .*anterior archivada/.test(b)))
})

const casosPcv = [
  ['pcv favorito', s => { s.proveedor_catalogo_vinos[0].favorito = true }, /es favorito/],
  ['pcv creado antes de la tarifa', s => { s.proveedor_catalogo_vinos[0].created_at = '2026-11-01T00:00:00Z' }, /ya existía/],
  ['pcv en vinos.catalogo_vino_id', s => { s.vinos.push({ id: 'cv', nombre: 'x', restaurante_id: 'r', oferta_id: null, catalogo_vino_id: 'pcv1' }) }, /carta \(vinos\.catalogo_vino_id\)/],
  ['pcv en carta_simulacion', s => { s.carta_simulacion.push({ id: 'cs', catalogo_vino_id: 'pcv2' }) }, /simulador/],
]
for (const [nombre, mutar, re] of casosPcv) {
  test(`--forzar-publicada: se niega con ${nombre} y no borra nada`, async () => {
    const s = seed(); mutar(s)
    const sb = crearMock(s)
    const plan = await planificarLimpieza(sb, T, { forzarPublicada: true })
    const b = plan.bloqueos.find(x => /pcv de la tarifa no se pueden borrar/.test(x))
    assert.ok(b, `debería bloquear: ${plan.bloqueos.join(' | ')}`)
    assert.match(b, re)
    await assert.rejects(() => ejecutarLimpieza(sb, plan), /bloqueada/)
    assert.equal(sb.store.get('oferta').length, 2)
  })
}

test('--forzar-publicada: se niega si una oferta está en vinos.oferta_id', async () => {
  const s = seed(); s.vinos.push({ id: 'cv', nombre: 'Carta', restaurante_id: 'r', oferta_id: 'o1', catalogo_vino_id: null })
  const plan = await planificarLimpieza(crearMock(s), T, { forzarPublicada: true })
  assert.ok(plan.bloqueos.some(b => /vinos\.oferta_id/.test(b)))
})

test('--forzar-publicada: una tarifa archivada sigue bloqueada', async () => {
  const s = seed(); s.tarifa[0].estado = 'archivada'
  const plan = await planificarLimpieza(crearMock(s), T, { forzarPublicada: true })
  assert.ok(plan.bloqueos.some(b => /estado='archivada'/.test(b)))
})

test('--forzar-publicada: si el estado cambia entre plan y borrado, la tarifa no se borra', async () => {
  const sb = crearMock(seed())
  const plan = await planificarLimpieza(sb, T, { forzarPublicada: true })
  // Fila nueva (el mock devuelve referencias: mutarla cambiaría también plan.tarifa).
  sb.store.get('tarifa')[0] = { ...sb.store.get('tarifa')[0], estado: 'archivada' }
  await ejecutarLimpieza(sb, plan)
  assert.equal(sb.store.get('tarifa').length, 1, 'el DELETE de tarifa va con .eq(estado del plan)')
})
