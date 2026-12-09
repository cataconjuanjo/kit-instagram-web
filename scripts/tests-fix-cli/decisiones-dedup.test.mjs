// Tests de --decisiones-dedup (scripts/lib/decisionesDedup.js) con mocks:
// no tocan Supabase. cargarVinosBodega se simula con un objeto en memoria.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const { cargarDecisiones, aplicarDecisionesDedup } = require(resolve(here, '..', 'lib', 'decisionesDedup.js'))
const cliSrc = readFileSync(resolve(here, '..', 'importar-tarifa.js'), 'utf8')

// Copia literal de normalizar() de scripts/importar-tarifa.js
function normalizar(str) {
  return String(str || '').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim()
}

test('normalizar() del test es idéntico al del CLI', () => {
  const m = cliSrc.match(/function normalizar\(str\) \{[\s\S]*?\n\}/)
  assert.ok(m, 'no se encontró normalizar() en el CLI')
  const sinCR = s => s.replace(/\r\n/g, '\n')
  assert.equal(sinCR(m[0]), sinCR(normalizar.toString()))
})

const BODEGAS = { 'domaine x': 'b1', 'bodega y': 'b2' }
const VINOS = {
  b1: [
    { id: 'v1', nombre: 'Clos Saint-Jacques' },
    { id: 'v2', nombre: 'Clos Saint-Jacques Vieilles Vignes' },
    { id: 'v3', nombre: 'Bourgogne Rouge' },
  ],
  b2: [
    { id: 'v10', nombre: 'Viña Alta Reserva' },
    { id: 'v11', nombre: 'Viña Alta Gran Reserva' },
  ],
}
const llamadas = []
const cargarVinosBodega = async id => { llamadas.push(id); return VINOS[id] || [] }

function pendiente(nombre, bodega, codigo, razon = 'similitud') {
  return { codigo_articulo: codigo, nombre_crudo: nombre, bodega_cruda: bodega, razon, similares: ['x'] }
}

async function aplicar(decisionesJson, dedupPendientes) {
  return aplicarDecisionesDedup({
    dedupPendientes,
    decisiones: cargarDecisiones(decisionesJson, normalizar),
    bodegaIdPorNorm: BODEGAS,
    cargarVinosBodega,
    normalizar,
  })
}

test('cargarDecisiones: rechaza forma incorrecta, acción inválida, enlazar sin vino y duplicados', () => {
  assert.throws(() => cargarDecisiones([], normalizar), /decisiones: \[/)
  try {
    cargarDecisiones({ decisiones: [
      { nombre_crudo: 'A', bodega_cruda: 'B', accion: 'borrar' },
      { nombre_crudo: 'C', bodega_cruda: 'B', accion: 'enlazar' },
      { nombre_crudo: 'D', bodega_cruda: 'B', accion: 'nuevo' },
      { nombre_crudo: 'd', bodega_cruda: 'b ', accion: 'nuevo' },
      { bodega_cruda: 'B', accion: 'nuevo' },
    ] }, normalizar)
    assert.fail('debería lanzar')
  } catch (e) {
    assert.equal(e.detalles.length, 4)
    assert.match(e.detalles[0], /accion debe ser/)
    assert.match(e.detalles[1], /requiere vino_existente/)
    assert.match(e.detalles[2], /duplicada/)
    assert.match(e.detalles[3], /nombre_crudo obligatorio/)
  }
})

test('enlazar: coincidencia exacta tiene prioridad sobre "contiene" y aplica a todas las líneas', async () => {
  const r = await aplicar({ decisiones: [
    { nombre_crudo: 'Clos St Jacques 1er Cru', bodega_cruda: 'Domaine X', accion: 'enlazar', vino_existente: 'clos saint jacques' },
  ] }, [
    pendiente('Clos St Jacques 1er Cru', 'Domaine X', 'A1'),
    pendiente('Clos St Jacques 1er Cru', 'DOMAINE X', 'A2'),  // otra añada/formato
  ])
  assert.deepEqual(r.errores, [])
  assert.equal(r.liberadas.length, 2)
  assert.ok(r.liberadas.every(l => l.decisionDedup.accion === 'enlazar' && l.decisionDedup.vinoId === 'v1'))
  assert.equal(r.resumen[0].vino_nombre, 'Clos Saint-Jacques')
  assert.equal(r.resumen[0].criterio, 'exacta')
  assert.equal(r.resumen[0].lineas, 2)
  assert.equal(r.restantes.length, 0)
})

test('enlazar: sin exacta, usa "contiene" si hay un único candidato', async () => {
  const r = await aplicar({ decisiones: [
    { nombre_crudo: 'Bourgogne', bodega_cruda: 'Domaine X', accion: 'enlazar', vino_existente: 'Bourgogne' },
  ] }, [pendiente('Bourgogne', 'Domaine X', 'A1')])
  assert.deepEqual(r.errores, [])
  assert.equal(r.resumen[0].vino_id, 'v3')
  assert.equal(r.resumen[0].criterio, 'contiene')
})

test('enlazar: 0 o >1 candidatos produce error y no libera líneas', async () => {
  const r = await aplicar({ decisiones: [
    { nombre_crudo: 'Viña Alta', bodega_cruda: 'Bodega Y', accion: 'enlazar', vino_existente: 'Viña Alta' },
    { nombre_crudo: 'Otro', bodega_cruda: 'Bodega Y', accion: 'enlazar', vino_existente: 'No Existe' },
  ] }, [pendiente('Viña Alta', 'Bodega Y', 'A1'), pendiente('Otro', 'Bodega Y', 'A2')])
  assert.equal(r.errores.length, 2)
  assert.match(r.errores[0], /2 candidatos .*contiene.*v10.*v11/)
  assert.match(r.errores[1], /0 candidatos/)
  assert.equal(r.liberadas.length, 0)
})

test('nuevo: libera sin resolver vino; líneas sin decisión y bodega_no_reconocida quedan igual', async () => {
  llamadas.length = 0
  const r = await aplicar({ decisiones: [
    { nombre_crudo: 'Nuevo Vino', bodega_cruda: 'Bodega Y', accion: 'nuevo' },
    { nombre_crudo: 'Sin Bodega', bodega_cruda: 'Desconocida', accion: 'nuevo' },
    { nombre_crudo: 'Nadie', bodega_cruda: 'Bodega Y', accion: 'enlazar', vino_existente: 'Nada' },
  ] }, [
    pendiente('Nuevo Vino', 'Bodega Y', 'A1'),
    pendiente('Sin Decision', 'Bodega Y', 'A2'),
    pendiente('Sin Bodega', 'Desconocida', 'A3', 'bodega_no_reconocida'),
  ])
  assert.deepEqual(r.errores, [])
  assert.deepEqual(llamadas, [], '"nuevo" y decisiones sin líneas no consultan vino')
  assert.equal(r.liberadas.length, 1)
  assert.deepEqual(r.liberadas[0].decisionDedup, { accion: 'nuevo', vinoId: null })
  assert.deepEqual(r.restantes.map(p => p.codigo_articulo), ['A2', 'A3'])
  assert.deepEqual(r.resumen.map(f => f.lineas), [1, 0, 0])
})

test('CLI: integra --decisiones-dedup y usa el vino forzado en 10c', () => {
  assert.match(cliSrc, /getArg\('--decisiones-dedup'\)/)
  assert.match(cliSrc, /vinoIdForzado\s*\r?\n?\s*\?\s*(await )?resolverOCrearAnada\(supabase, vinoIdForzado/)
  assert.match(cliSrc, /DECISIONES DEDUP/)
})
