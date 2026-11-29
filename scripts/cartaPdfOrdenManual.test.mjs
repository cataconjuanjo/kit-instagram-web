// Tests del modelo "orden manual" F2:
//   - normalizador: defaults, orden_modo inválido, secciones_manual
//     con tipos/limits/ids inválidos, duplicados, titulos sanitizados.
//   - helpers resolverSeccionesManual + construirSeccionesManualDesdeAutomatico.
//   - regresión: normalizar({}) devuelve exactamente los defaults esperados
//     (orden_modo='automatico' + secciones_manual=[]).
//
// Ejecutar: node --test scripts/cartaPdfOrdenManual.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizarOpcionesCartaPdf,
  normalizarSeccionesManual,
  resolverSeccionesManual,
  construirSeccionesManualDesdeAutomatico,
  agruparVinosPorSeccion,
  LIMITE_SECCIONES_MANUAL,
  LIMITE_VINOS_POR_SECCION,
  LIMITE_TITULO_SECCION,
  TITULO_OTROS_VINOS_DEFAULT,
} from '../app/lib/cartaPdfUtils.js'

// ── normalizador: defaults y orden_modo ─────────────────────────────

test('normalizar({}) tiene orden_modo=automatico + secciones_manual=[]', () => {
  const r = normalizarOpcionesCartaPdf({})
  assert.equal(r.orden_modo, 'automatico')
  assert.deepEqual(r.secciones_manual, [])
  assert.equal(r.otros_vinos_titulo, TITULO_OTROS_VINOS_DEFAULT)
  assert.equal(r.ocultar_sin_asignar, false)
})

test('orden_modo inválido → "automatico"', () => {
  assert.equal(normalizarOpcionesCartaPdf({ orden_modo: 'xxx' }).orden_modo, 'automatico')
  assert.equal(normalizarOpcionesCartaPdf({ orden_modo: 42 }).orden_modo, 'automatico')
  assert.equal(normalizarOpcionesCartaPdf({ orden_modo: null }).orden_modo, 'automatico')
})

test('orden_modo válido se normaliza a lowercase', () => {
  assert.equal(normalizarOpcionesCartaPdf({ orden_modo: 'Manual' }).orden_modo, 'manual')
  assert.equal(normalizarOpcionesCartaPdf({ orden_modo: 'AUTOMATICO' }).orden_modo, 'automatico')
})

// ── normalizador: secciones_manual ──────────────────────────────────

test('secciones_manual: no array → []', () => {
  for (const v of [undefined, null, 'x', 42, { foo: 1 }]) {
    assert.deepEqual(normalizarSeccionesManual(v), [])
  }
})

test('bug-espacios: el normalizador conserva espacios internos simples', () => {
  // Regresión F2.1: el editor guardaba el valor TAL CUAL se teclea
  // (solo cortado a 60). El normalizador trim+colapsa al guardar.
  // "Para empezar" con 1 espacio DEBE preservarse.
  const r = normalizarSeccionesManual([
    { id: 'a', titulo: 'Para empezar', vinos: [] },
  ])
  assert.equal(r[0].titulo, 'Para empezar')
})

test('bug-espacios: el normalizador colapsa dobles al guardar', () => {
  // Si el user teclea doble espacio por error, se colapsa al guardar
  // (no en cada tecla; eso rompía el input: ver BUG 1).
  const r = normalizarSeccionesManual([
    { id: 'a', titulo: 'Para  empezar', vinos: [] },
  ])
  assert.equal(r[0].titulo, 'Para empezar')
})

test('bug-espacios: trim de bordes al guardar', () => {
  const r = normalizarSeccionesManual([
    { id: 'a', titulo: '  Para empezar  ', vinos: [] },
  ])
  assert.equal(r[0].titulo, 'Para empezar')
})

test('secciones_manual: titulo se trim/colapsa/corta', () => {
  const r = normalizarSeccionesManual([
    { id: 'a', titulo: '   Mi  Sección  ', vinos: [] },
    { id: 'b', titulo: '   ', vinos: [] },
    { id: 'c', titulo: 'x'.repeat(80), vinos: [] },
  ])
  assert.equal(r[0].titulo, 'Mi Sección')
  assert.equal(r[1].titulo, 'Sin título')
  assert.equal(r[2].titulo.length, LIMITE_TITULO_SECCION)
})

test('secciones_manual: ids de vino inválidos se descartan', () => {
  const r = normalizarSeccionesManual([
    { id: 'a', titulo: 'T', vinos: ['abc', '', null, 123, 'valid-123', '!bad'] },
  ])
  assert.deepEqual(r[0].vinos, ['abc', 'valid-123'])
})

test('secciones_manual: un vino en varias secciones → gana la primera', () => {
  const r = normalizarSeccionesManual([
    { id: 'a', titulo: 'A', vinos: ['v1', 'v2'] },
    { id: 'b', titulo: 'B', vinos: ['v2', 'v3'] },   // v2 ya está
    { id: 'c', titulo: 'C', vinos: ['v1'] },          // v1 ya está
  ])
  assert.deepEqual(r[0].vinos, ['v1', 'v2'])
  assert.deepEqual(r[1].vinos, ['v3'])
  assert.deepEqual(r[2].vinos, [])
})

test('secciones_manual: ids de sección duplicados → se regenera el 2º', () => {
  const r = normalizarSeccionesManual([
    { id: 'misma', titulo: 'A', vinos: [] },
    { id: 'misma', titulo: 'B', vinos: [] },
  ])
  assert.notEqual(r[0].id, r[1].id)
})

test('secciones_manual: respeta límites', () => {
  // 35 secciones → recorta a 30
  const muchas = Array.from({ length: 35 }, (_, i) => ({ id: `s${i}`, titulo: `T${i}`, vinos: [] }))
  assert.equal(normalizarSeccionesManual(muchas).length, LIMITE_SECCIONES_MANUAL)
  // 400 vinos en una sección → recorta a 300
  const muchosVinos = Array.from({ length: 400 }, (_, i) => `v${i}`)
  const r = normalizarSeccionesManual([{ id: 's', titulo: 'T', vinos: muchosVinos }])
  assert.equal(r[0].vinos.length, LIMITE_VINOS_POR_SECCION)
})

test('secciones_manual: elementos no-objeto se descartan', () => {
  const r = normalizarSeccionesManual([null, 'x', 42, { id: 'a', titulo: 'T', vinos: [] }])
  assert.equal(r.length, 1)
})

// ── resolverSeccionesManual ─────────────────────────────────────────

test('resolver: vinos huérfanos se reportan y descartan', () => {
  const vinos = [
    { id: 'v1', nombre: 'A' },
    { id: 'v2', nombre: 'B' },
  ]
  const secs = [
    { id: 's1', titulo: 'T1', vinos: ['v1', 'borrado-xxx'] },
    { id: 's2', titulo: 'T2', vinos: ['v2'] },
  ]
  const { secciones, vinosSinAsignar, idsHuerfanos } = resolverSeccionesManual(vinos, secs)
  assert.equal(secciones[0].vinos.length, 1)
  assert.equal(secciones[0].vinos[0].id, 'v1')
  assert.deepEqual(idsHuerfanos, ['borrado-xxx'])
  assert.deepEqual(vinosSinAsignar, [])
})

test('resolver: vinos nuevos en el catálogo pero no asignados → sin asignar', () => {
  const vinos = [
    { id: 'v1', nombre: 'A' },
    { id: 'v2', nombre: 'B' },
    { id: 'v3', nombre: 'C (nuevo)' },
  ]
  const secs = [{ id: 's1', titulo: 'T', vinos: ['v1', 'v2'] }]
  const { vinosSinAsignar } = resolverSeccionesManual(vinos, secs)
  assert.equal(vinosSinAsignar.length, 1)
  assert.equal(vinosSinAsignar[0].id, 'v3')
})

// ── construirSeccionesManualDesdeAutomatico ─────────────────────────

test('construir: a partir del agrupado automático, una sección por tipo', () => {
  const vinos = [
    { id: 'v1', nombre: 'A', tipo: 'tinto', precio_botella: 20 },
    { id: 'v2', nombre: 'B', tipo: 'tinto', precio_botella: 30 },
    { id: 'v3', nombre: 'C', tipo: 'blanco', precio_botella: 15 },
  ]
  const { secciones } = agruparVinosPorSeccion(vinos)
  const manual = construirSeccionesManualDesdeAutomatico(secciones)
  assert.equal(manual.length, 2)
  assert.ok(manual[0].titulo.toLowerCase().includes('tinto'))
  assert.equal(manual[0].vinos.length, 2)
  assert.equal(manual[1].vinos.length, 1)
})

// ── Regresión: automático === comportamiento legacy ─────────────────

test('regresión: snapshot de normalizar({}) con todas las claves esperadas', () => {
  const r = normalizarOpcionesCartaPdf({})
  const claves = Object.keys(r).sort()
  assert.ok(claves.includes('orden_modo'))
  assert.ok(claves.includes('secciones_manual'))
  assert.ok(claves.includes('otros_vinos_titulo'))
  assert.ok(claves.includes('ocultar_sin_asignar'))
  // Cuando orden_modo='automatico' y secciones_manual=[], el render
  // debe ser idéntico al legacy. Verificamos que ambos defaults se
  // cumplen juntos:
  assert.equal(r.orden_modo, 'automatico')
  assert.deepEqual(r.secciones_manual, [])
})

test('regresión: orden_modo="automatico" ignora secciones_manual en el render', () => {
  // Esto se comprueba indirectamente: aunque pases secciones_manual
  // en 'automatico', el normalizador las mantiene en la DB pero el
  // render usa el agrupado por tipo (verificado en verify-live).
  // Aquí sólo verificamos que el normalizador no las descarta, que
  // es parte del contrato: el user pasa a manual y las vuelve a tener.
  const op = normalizarOpcionesCartaPdf({
    orden_modo: 'automatico',
    secciones_manual: [{ id: 's1', titulo: 'T1', vinos: ['v1'] }],
  })
  assert.equal(op.orden_modo, 'automatico')
  assert.equal(op.secciones_manual.length, 1)
})
