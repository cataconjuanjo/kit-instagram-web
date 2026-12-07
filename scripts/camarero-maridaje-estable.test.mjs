import test from 'node:test'
import assert from 'node:assert/strict'
import { grafoVentaPendiente, grafoVentaSinDatos } from '../app/lib/camareroGrafoEstado.js'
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
