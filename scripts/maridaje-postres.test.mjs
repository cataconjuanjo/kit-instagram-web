import test from 'node:test'
import assert from 'node:assert/strict'
import { analizarMaridaje } from '../app/lib/maridajeEngine.js'

const TARTA = 'Tarta de queso al horno (9 EUR): Tarta de queso cremosa y semi-cuajada, al horno, sobre base de galleta y coulis de frutos rojos [ctx:postre]'
const TOCINO = 'Tocino de cielo artesano con nata montada (8 EUR): Tocino de cielo gaditano, yemas, almíbar [ctx:postre]'
const DULCE = { id: 'd1', nombre: 'Cream Micaela', tipo: 'dulce', uva: 'Palomino, Pedro Ximénez', precio_botella: 22, stock: 11 }
const MOSCATEL = { id: 'd2', nombre: 'Moscatel Oro', tipo: 'dulce', uva: 'Moscatel de Alejandría', precio_botella: 27, stock: 16 }
const TINTO = { id: 't1', nombre: 'Tinto crianza', tipo: 'tinto', uva: 'Tempranillo', precio_botella: 25, stock: 10 }
const BLANCO = { id: 'b1', nombre: 'Blanco joven', tipo: 'blanco', uva: 'Verdejo', precio_botella: 18, stock: 10 }

const nombres = r => r.candidatos.map(c => c.vino.nombre)

test('postre entero: los dulces no quedan fuera por el veto de dulzor', () => {
  const r = analizarMaridaje([TARTA], [TINTO, DULCE, BLANCO, MOSCATEL])
  assert.ok(nombres(r).includes('Cream Micaela'))
  assert.ok(nombres(r).includes('Moscatel Oro'))
  assert.ok(!nombres(r).includes('Tinto crianza'))
})

test('postre sin categoría reconocible por nombre (tocino de cielo) con [ctx:postre]', () => {
  const r = analizarMaridaje([TOCINO], [TINTO, DULCE])
  assert.deepEqual(nombres(r), ['Cream Micaela'])
})

test('carta sin vinos dulces: se devuelve lo mejor que haya, no 0 vinos', () => {
  const r = analizarMaridaje([TARTA], [TINTO, BLANCO])
  assert.ok(r.candidatos.length > 0)
  assert.ok(r.candidatos.every(c => c.compatible && c.sinDulceEnCarta))
})

test('un plato salado sin compatibles no usa el rescate de postres', () => {
  const r = analizarMaridaje(['Croquetas fritas de jamón'], [DULCE])
  assert.equal(r.candidatos.length, 0)
})
