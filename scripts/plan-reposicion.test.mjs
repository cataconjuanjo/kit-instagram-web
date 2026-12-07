import test from 'node:test'
import assert from 'node:assert/strict'
import { planReposicion } from '../app/lib/planReposicion.js'

// Stock y mínimo reales de Casa Marisma (lectura del 07/12/2026), sin ventas en la ventana.
test('Rosa-o: 0 ventas y stock > 0 → no se pide (antes pedía 10)', () => {
  assert.equal(planReposicion({ stock: 8, stock_minimo: 9 }, 0).pedir, 0)
})

test('Manzanilla Xixarito: 0 ventas y stock 0 → se pide el mínimo (antes 12)', () => {
  assert.equal(planReposicion({ stock: 0, stock_minimo: 6 }, 0).pedir, 6)
})

test('Maison A&S Bourgogne Rouge 2023: 0 ventas y stock > 0 → no se pide (antes 3)', () => {
  assert.equal(planReposicion({ stock: 1, stock_minimo: 1 }, 0).pedir, 0)
})

test('con ventas la fórmula de rotación no cambia', () => {
  // 30 ventas/30 días → consumo 7 en la entrega; mín 6 → punto 13, objetivo 20
  assert.equal(planReposicion({ stock: 4, stock_minimo: 6 }, 30).pedir, 16)
})
