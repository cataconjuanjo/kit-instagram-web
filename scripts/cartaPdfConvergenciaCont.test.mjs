/**
 * fix/carta-pdf-menores (iter 2) — tests del bucle de convergencia
 * de cabeceras "(cont.)".
 *
 * Reproduce tres escenarios con un mock de `page` que simula a
 * puppeteer y un `parser` inyectado:
 *
 *   A) Sin rupturas: convergente=true en pasada 1, 0 cabeceras.
 *   B) Convergencia rápida: 2 pasadas con el mismo conjunto de
 *      rupturas → convergente=true, cabeceras inyectadas, PDF final.
 *   C) Divergencia por reflow: cada pasada baja el índice de la
 *      ruptura en 1 (modelo del comportamiento sin break-before).
 *      Al agotar MAX_PASADAS_CONT=3, degrada: cabeceras=0,
 *      convergente=false, y las cabeceras inyectadas se LIMPIAN.
 *
 * Ejecutar: node --test scripts/cartaPdfConvergenciaCont.test.mjs
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inyectarCabecerasYEstabilizar } from '../app/lib/cartaPdfServidor.js'

/**
 * `page` mock que modela sólo lo que inyectarCabecerasYEstabilizar
 * consume: pdf() y evaluate() para los tres tipos de llamada
 * (listaVinos, inyectar, rAF).
 *
 * `rupturasFactory(indicesInyectadosPrev)` devuelve el conjunto de
 * rupturas que la siguiente detección descubrirá — así los tests
 * pueden modelar reflow o estabilidad.
 */
function crearPageMock(rupturasFactory) {
  const estado = {
    pdfCalls: 0,
    indicesInyectados: [],
    inyectadasPorEvaluate: 0,
    pasadas: 0,
  }
  const page = {
    async pdf() {
      estado.pdfCalls++
      return Buffer.from(`%PDF-mock-${estado.pdfCalls}`, 'latin1')
    },
    async evaluate(fn, ...args) {
      const src = fn.toString()
      if (src.includes('__cpdfListaVinos')) {
        return Array.from({ length: 50 }, (_, i) => ({
          nombre: `V${i}`, seccionLabel: 'Tintos', index: i,
        }))
      }
      if (src.includes('__cpdfInyectarContEnIndices')) {
        estado.indicesInyectados = (args[0] || []).map(it => (typeof it === 'number' ? it : it.index))
        estado.inyectadasPorEvaluate = estado.indicesInyectados.length
        estado.pasadas++
        return estado.inyectadasPorEvaluate
      }
      if (src.includes('requestAnimationFrame')) return undefined
      return undefined
    },
    _estado: estado,
  }
  // Parser inyectable que consulta rupturasFactory cada vez.
  const parser = {
    extraerItemsPorPagina: async () => [[]],
    detectarRupturasDePdf: () => rupturasFactory(estado),
  }
  return { page, parser, estado }
}

test('sin rupturas: convergente=true en pasada 1, 0 cabeceras', async () => {
  const { page, parser } = crearPageMock(() => [])
  const r = await inyectarCabecerasYEstabilizar(page, {}, { parser })
  assert.equal(r.convergente, true)
  assert.equal(r.cabecerasContinuacion, 0)
})

test('convergencia rápida: 2 pasadas con misma clave', async () => {
  // El parser devuelve SIEMPRE las mismas rupturas, independientemente
  // de lo inyectado. Modela el comportamiento con break-before: el
  // reflow no mueve los puntos de ruptura.
  const RUPTURAS_ESTABLES = [{ index: 22, tipo: 'columna' }, { index: 44, tipo: 'pagina' }]
  const { page, parser, estado } = crearPageMock(() => RUPTURAS_ESTABLES)
  const r = await inyectarCabecerasYEstabilizar(page, {}, { parser })
  assert.equal(r.convergente, true)
  assert.equal(r.cabecerasContinuacion, 2, 'deben quedar 2 cabeceras inyectadas al convergente')
  assert.ok(r.pasadas <= 2, `pasadas=${r.pasadas} debería ser ≤ 2 con break-before estabilizando el layout`)
  assert.equal(estado.inyectadasPorEvaluate, 2)
})

test('divergencia por reflow: idx baja -1 cada pasada → degrada tras 3', async () => {
  // Factory con estado interno: cada llamada devuelve una ruptura en
  // un índice un punto más bajo. Modela el reflow sin break-before.
  const sim = { n: 0 }
  const { page, parser, estado } = crearPageMock(() => {
    const idx = 22 - sim.n
    sim.n++
    return [{ index: idx, tipo: 'columna' }]
  })
  const r = await inyectarCabecerasYEstabilizar(page, {}, { parser })
  assert.equal(r.convergente, false, 'no debería converger con reflow monotónico')
  assert.equal(r.cabecerasContinuacion, 0,
    'tras no converger, el fallback debe entregar el PDF SIN cabeceras')
  assert.equal(r.pasadas, 3, 'debe agotar MAX_PASADAS_CONT=3 antes de degradar')
  assert.deepEqual(estado.indicesInyectados, [],
    'el fallback debe LIMPIAR las cabeceras (última evaluate con lista vacía)')
})

test('lista de vinos vacía o <2 vinos: convergente=true inmediato', async () => {
  // Simulamos que listaVinos devuelve pocos vinos — no hay nada que
  // partir, el bucle sale pronto.
  const { page, parser } = crearPageMock(() => [])
  // Override del evaluate para devolver sólo 1 vino.
  const origEval = page.evaluate
  page.evaluate = async function (fn, ...args) {
    const src = fn.toString()
    if (src.includes('__cpdfListaVinos')) return [{ nombre: 'Unico', seccionLabel: 'T', index: 0 }]
    return origEval.call(this, fn, ...args)
  }
  const r = await inyectarCabecerasYEstabilizar(page, {}, { parser })
  assert.equal(r.convergente, true)
  assert.equal(r.cabecerasContinuacion, 0)
})
