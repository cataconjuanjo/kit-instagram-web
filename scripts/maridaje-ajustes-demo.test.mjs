import test from 'node:test'
import assert from 'node:assert/strict'
import { contextoMaridaje, esFrituraReal, motivoGenerosoSeco } from '../app/lib/maridajeEngine.js'
import { desempatarVinos } from '../app/lib/camareroGrafoEstado.js'

test('pescados andaluces: urta y el resto se leen como pescado', () => {
  for (const plato of ['Urta a la roteña con tomate', 'Corvina a la plancha', 'Pargo al horno', 'Sargo a la sal',
    'Borriquete a la plancha', 'Japuta en amarillo', 'Voraz a la brasa', 'Aguja en adobo', 'Caballa marinada',
    'Jurel escabechado', 'Sardinas morunas', 'Salmonetes a la plancha', 'Besugo a la espalda', 'Mero en salsa verde']) {
    assert.equal(contextoMaridaje(plato), 'pescado', plato)
  }
})

test('pescados: sin falsos positivos («primero», aguja de cerdo)', () => {
  assert.notEqual(contextoMaridaje('Nuestro primero del día: crema de calabaza'), 'pescado')
  assert.notEqual(contextoMaridaje('Aguja ibérica a la brasa'), 'pescado')
})

test('frase del generoso: fritura solo si el plato es frito', () => {
  assert.equal(esFrituraReal('Ortiguillas de mar rebozadas con mayonesa de lima'), true)
  assert.equal(esFrituraReal('Tortillitas de camarones estilo Cádiz'), true)
  assert.equal(esFrituraReal('Arroz meloso con bogavante y sofrito de tomate y ñora'), false)
  assert.match(motivoGenerosoSeco('Arroz meloso con sofrito de tomate'), /acompaña el marisco y el arroz/)
  assert.match(motivoGenerosoSeco('Croquetas de choco'), /limpia la fritura/)
})

test('empates: mayor stock, luego menor PVP, luego nombre', () => {
  const v = (nombre, stock, precio_botella) => ({ score: 231.3, vino: { nombre, stock, precio_botella } })
  const orden = lista => [...lista].sort(desempatarVinos).map(x => x.vino.nombre)
  assert.deepEqual(orden([v('Manzanilla la Goya', 19, 23), v('Arboledilla de Poniente', 30, 25)]), ['Arboledilla de Poniente', 'Manzanilla la Goya'])
  assert.deepEqual(orden([v('B', 10, 30), v('A', 10, 22)]), ['A', 'B'])
  assert.deepEqual(orden([v('Zeta', 10, 22), v('Alfa', 10, 22)]), ['Alfa', 'Zeta'])
  assert.deepEqual(orden([{ score: 200, vino: { nombre: 'X', stock: 99 } }, { score: 231.3, vino: { nombre: 'Y', stock: 1 } }]).at(0), 'Y')
})
