import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizarStockParaMaridaje, sinStockCero } from '../app/lib/maridajeStock.js'

const nombres = vinos => vinos.map(v => v.nombre)

test('mesa: el fallback con < 2 compatibles excluye los vinos con stock 0 conocido', () => {
  const carta = normalizarStockParaMaridaje([
    { nombre: 'A', stock: 5 },
    { nombre: 'B', stock: 0 },
    { nombre: 'C', stock: null },
  ])
  assert.deepEqual(nombres(sinStockCero(carta)), ['A', 'C'])
})

test('quiz: la carta para Claude no lleva vinos con stock 0', () => {
  const carta = normalizarStockParaMaridaje([
    { nombre: 'Agotado', stock: 0 },
    { nombre: 'Disponible', stock: '3' },
  ])
  assert.deepEqual(nombres(sinStockCero(carta)), ['Disponible'])
})

test('sin stock cargado (ningún vino > 0) no se excluye nada', () => {
  const carta = normalizarStockParaMaridaje([
    { nombre: 'A', stock: 0 },
    { nombre: 'B', stock: 0 },
  ])
  assert.deepEqual(nombres(sinStockCero(carta)), ['A', 'B'])
})
