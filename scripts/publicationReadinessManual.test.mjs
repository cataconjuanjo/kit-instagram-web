// Tests de avisosCalidadCarta para modo manual F2.
//
// Ejecutar: node --test scripts/publicationReadinessManual.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { avisosCalidadCarta } from '../app/lib/publicationReadiness.js'

function vino(id, extra = {}) {
  return { id, nombre: 'N', uva: 'u', region: 'r', anada: '2020', precio_botella: 10, ...extra }
}

test('automatico: no emite avisos de modo manual', () => {
  const avs = avisosCalidadCarta(
    [vino('v1'), vino('v2')],
    { orden_modo: 'automatico', secciones_manual: [] }
  )
  const codigos = avs.map(a => a.codigo)
  assert.ok(!codigos.includes('manual_sin_asignar'))
  assert.ok(!codigos.includes('manual_secciones_vacias'))
  assert.ok(!codigos.includes('manual_titulos_duplicados'))
})

test('manual con sin asignar: aviso informativo', () => {
  const avs = avisosCalidadCarta(
    [vino('v1'), vino('v2'), vino('v3')],
    { orden_modo: 'manual', secciones_manual: [{ id: 's1', titulo: 'T', vinos: ['v1'] }] }
  )
  const a = avs.find(x => x.codigo === 'manual_sin_asignar')
  assert.ok(a)
  assert.equal(a.nivel, 'info')
  assert.match(a.texto, /2 vinos sin asignar/)
})

test('manual con ocultar_sin_asignar: nivel aviso (más serio)', () => {
  const avs = avisosCalidadCarta(
    [vino('v1'), vino('v2')],
    {
      orden_modo: 'manual',
      secciones_manual: [{ id: 's1', titulo: 'T', vinos: ['v1'] }],
      ocultar_sin_asignar: true,
    }
  )
  const a = avs.find(x => x.codigo === 'manual_sin_asignar')
  assert.equal(a.nivel, 'aviso')
  assert.match(a.texto, /NO aparecen/)
})

test('manual con sección vacía: aviso info', () => {
  const avs = avisosCalidadCarta(
    [vino('v1')],
    {
      orden_modo: 'manual',
      secciones_manual: [
        { id: 's1', titulo: 'Llena', vinos: ['v1'] },
        { id: 's2', titulo: 'Vacía', vinos: [] },
      ],
    }
  )
  const a = avs.find(x => x.codigo === 'manual_secciones_vacias')
  assert.ok(a)
  assert.match(a.texto, /1 sección sin vinos/)
})

test('manual con nombres duplicados: aviso serio', () => {
  const avs = avisosCalidadCarta(
    [vino('v1')],
    {
      orden_modo: 'manual',
      secciones_manual: [
        { id: 's1', titulo: 'Tintos', vinos: ['v1'] },
        { id: 's2', titulo: 'tintos', vinos: [] },   // misma clave tras lowercase
      ],
    }
  )
  const a = avs.find(x => x.codigo === 'manual_titulos_duplicados')
  assert.ok(a)
  assert.equal(a.nivel, 'aviso')
})

test('manual sin problemas: solo avisos estándar (si procede)', () => {
  const avs = avisosCalidadCarta(
    [vino('v1')],
    { orden_modo: 'manual', secciones_manual: [{ id: 's1', titulo: 'T', vinos: ['v1'] }] }
  )
  const codigos = avs.map(a => a.codigo)
  assert.ok(!codigos.includes('manual_sin_asignar'))
  assert.ok(!codigos.includes('manual_secciones_vacias'))
  assert.ok(!codigos.includes('manual_titulos_duplicados'))
})
