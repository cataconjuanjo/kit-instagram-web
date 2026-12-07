import test from 'node:test'
import assert from 'node:assert/strict'
import { conceptoGrafoVisible, consultaMotorPlatos, grafoVentaPendiente, grafoVentaSinDatos } from '../app/lib/camareroGrafoEstado.js'
import { matchScoreVinoLabel } from '../app/lib/chartierGraph.js'
import { analizarMaridaje } from '../app/lib/maridajeEngine.js'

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

test('motor: cada plato va entero (una entrada por plato); los postres con [ctx:postre]', () => {
  const texto = p => `${p.nombre}: ${p.descripcion}`
  const postre = { nombre: 'Tarta de queso', descripcion: 'cremosa, al horno', categoria: 'Postres' }
  const arroz = { nombre: 'Arroz negro', descripcion: 'sepia, alioli', categoria: 'Arroces' }
  assert.deepEqual(consultaMotorPlatos([arroz], texto), ['Arroz negro: sepia, alioli'])
  assert.deepEqual(consultaMotorPlatos([arroz, postre], texto), [
    'Arroz negro: sepia, alioli',
    'Tarta de queso: cremosa, al horno [ctx:postre]',
  ])
})

test('motor: con un único plato no se habla de «vino puente para N platos»', () => {
  const plato = { nombre: 'Arroz meloso de bogavante', descripcion: 'bogavante vivo, caldo umami de marisco, azafrán', categoria: 'Arroces' }
  const consulta = consultaMotorPlatos([plato], p => `${p.nombre}: ${p.descripcion}`)
  const vinos = [
    { id: 'm', nombre: 'Manzanilla', tipo: 'generoso', uva: 'Palomino', precio_botella: 23, stock: 5 },
    { id: 'a', nombre: 'Albariño', tipo: 'blanco', uva: 'Albariño', precio_botella: 25, stock: 5 },
  ]
  const r = analizarMaridaje(consulta, vinos)
  assert.ok(r.candidatos.length > 0)
  assert.ok(r.candidatos.every(c => !/vino puente para \d+ platos/.test(c.motivo || '')))
})
