import test from 'node:test'
import assert from 'node:assert/strict'
import { conceptoGrafoVisible, consultaMotorPlatos, grafoVentaPendiente, grafoVentaSinDatos } from '../app/lib/camareroGrafoEstado.js'
import { matchScoreVinoLabel } from '../app/lib/chartierGraph.js'

const CONSULTA = 'Arroz meloso de bogavante (38 EUR)'

test('camarero: mientras el grafo no ha respondido para la consulta actual, está pendiente', () => {
  assert.equal(grafoVentaPendiente({ consulta: CONSULTA, numVinos: 50, grafoVenta: null }), true)
  assert.equal(grafoVentaPendiente({ consulta: CONSULTA, numVinos: 50, grafoVenta: { consulta: 'otro plato' } }), true)
  assert.equal(grafoVentaPendiente({ consulta: CONSULTA, numVinos: 50, grafoVenta: { consulta: CONSULTA, candidatos: [] } }), false)
})

test('camarero: un fallo o timeout del grafo resuelve la consulta (no se queda cargando)', () => {
  const resuelto = grafoVentaSinDatos(CONSULTA, 'error')
  assert.equal(grafoVentaPendiente({ consulta: CONSULTA, numVinos: 50, grafoVenta: resuelto }), false)
  assert.deepEqual(resuelto.candidatos, [])
})

test('grafo: una etiqueta de uva tinta no casa con un blanco de esa uva', () => {
  const blancoDeMalbec = { nombre: 'Artesano de Argento / Blanco de Malbec', tipo: 'blanco', uva: 'Malbec' }
  const tintoMalbec = { nombre: 'Malbec Mendoza', tipo: 'tinto', uva: 'Malbec' }
  assert.equal(matchScoreVinoLabel('malbec', blancoDeMalbec), 0)
  assert.equal(matchScoreVinoLabel('malbec (argentina)', blancoDeMalbec), 0)
  assert.equal(matchScoreVinoLabel('malbec', tintoMalbec), 1)
  assert.equal(matchScoreVinoLabel('chardonnay (jura)', { nombre: 'Grand Ardèche', tipo: 'blanco', uva: 'Chardonnay' }), 1)
})

const BOGAVANTE = 'Arroz meloso de bogavante (38 EUR): Arroz meloso con bogavante vivo, caldo umami de marisco, azafrán de La Mancha'

test('motivo: un concepto compuesto que no está en el plato no se muestra', () => {
  assert.equal(conceptoGrafoVisible('arroz basmati y otros arroces aromaticos', BOGAVANTE), false)
  assert.equal(conceptoGrafoVisible('salsa de soja', 'Tocino de cielo: yemas, salsa dulce de almíbar'), false)
})

test('motivo: el concepto se muestra si está en el plato o es de una sola palabra', () => {
  assert.equal(conceptoGrafoVisible('caldo umami', BOGAVANTE), true)
  assert.equal(conceptoGrafoVisible('salsa de soja', 'Atún rojo: marcado, salsa de soja y jengibre'), true)
  assert.equal(conceptoGrafoVisible('atun', 'Tataki de bonito'), true)
})

test('motor: los postres van enteros con [ctx:postre]; el resto se trocea como antes', () => {
  const texto = p => `${p.nombre}: ${p.descripcion}`
  const postre = { nombre: 'Tarta de queso', descripcion: 'cremosa, al horno', categoria: 'Postres' }
  const arroz = { nombre: 'Arroz negro', descripcion: 'sepia, alioli', categoria: 'Arroces' }
  assert.deepEqual(consultaMotorPlatos([postre], texto), ['Tarta de queso: cremosa, al horno [ctx:postre]'])
  assert.deepEqual(consultaMotorPlatos([arroz], texto), 'Arroz negro: sepia, alioli'.split(',').map(s => s.trim()))
})
