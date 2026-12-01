/**
 * fix/carta-pdf-menores — tests del parser PDF que detecta las
 * rupturas reales de columna/página para inyectar cabeceras "(cont.)".
 *
 * Verificado contra el PDF real de Casa Marisma (ver
 * scripts/_diag_cont_headers.mjs durante el desarrollo):
 *   - Pag 1 col izq → col der: Tintos se parte entre columnas (varios
 *     vinos con x≈40 en izq, los siguientes con x≈312 en der).
 *   - Pag 1 col der → Pag 2 col izq: cambio de sección (Tintos→Blancos).
 *
 * El test NO toca PDFs reales (pdf-parse se mockea en el test del
 * endpoint); aquí probamos la LÓGICA PURA de normalizar y
 * detectarRupturasDePdf con fixtures sintéticos.
 *
 * Ejecutar: node --test scripts/cartaPdfParserPdf.test.mjs
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizar,
  detectarRupturasDePdf,
} from '../app/lib/cartaPdfParserPdf.js'

// ── normalizar ──────────────────────────────────────────────────────

test('normalizar: uppercase + sin acentos + sin puntuación', () => {
  assert.equal(normalizar('Flor de Xarel·lo'), 'FLOR DE XAREL LO')
  assert.equal(normalizar('FLOR DE XAREL-LO'), 'FLOR DE XAREL LO',
    'interpunct · y guión - deben colapsar al mismo canónico (Chromium puede mapear uno a otro al extraer texto)')
  assert.equal(normalizar('Casa Marisma'), 'CASA MARISMA')
  assert.equal(normalizar('Nicoló Grippaldi'), 'NICOLO GRIPPALDI')
  assert.equal(normalizar(''), '')
  assert.equal(normalizar(null), '')
  assert.equal(normalizar('  múltiples   espacios  '), 'MULTIPLES ESPACIOS')
})

test('normalizar: números y caracteres ASCII se preservan', () => {
  assert.equal(normalizar('Alto los Zorros 4 meses'), 'ALTO LOS ZORROS 4 MESES')
  assert.equal(normalizar('Grand Ardèche 2023'), 'GRAND ARDECHE 2023')
})

// ── detectarRupturasDePdf ──────────────────────────────────────────

// Helper: construye una lista DOM de vinos con las secciones dadas,
// asignando `index` consecutivo desde 0.
function vinos(...seccionesConNombres) {
  const lista = []
  let idx = 0
  for (const [seccion, nombres] of seccionesConNombres) {
    for (const nombre of nombres) {
      lista.push({ nombre, seccionLabel: seccion, index: idx++ })
    }
  }
  return lista
}

// Helper: construye items PDF por página. Cada ítem tiene (str,x,y).
// Páginas en orden; dentro de una página los ítems se emiten en el
// orden natural de lectura (top → bottom, left → right — en coords
// PDF, top = y alta).
function paginasPdf(...pags) {
  return pags.map(items => items.map(([str, x, y]) => ({ str, x, y })))
}

// En A4 (595pt ancho) la mitad es 297.5 → col izq x<298, der x>=298.

test('cada ruptura marca su tipo: columna vs pagina', () => {
  // Pag 1: col izq (Tintos) → col der (Tintos). Pag 2: col izq (Tintos continúa).
  const paginas = paginasPdf(
    [
      ['ARDAL', 40, 700], ['ARTIGAS', 40, 660],
      ['ASTRALES', 312, 700], ['BERNABELEVA', 312, 660],
    ],
    [
      ['CONTADOR', 40, 700], ['DAROCAS', 40, 660],
    ],
  )
  const dom = vinos(['Tintos', ['Ardal', 'Artigas', 'Astrales', 'Bernabeleva', 'Contador', 'Darocas']])
  const rupturas = detectarRupturasDePdf(paginas, dom)
  assert.equal(rupturas.length, 2)
  assert.equal(rupturas[0].tipo, 'columna',
    'ruptura mismo pag con cambio de columna → tipo=columna')
  assert.equal(rupturas[1].tipo, 'pagina',
    'ruptura con cambio de página → tipo=pagina (aunque columna también cambie)')
})

test('caso Casa Marisma real: Tintos se parte entre col izq y col der pág 1', () => {
  // Pag 1: col izq tiene vinos 1-5 de Tintos (x=40); col der tiene
  // vinos 6-10 de Tintos (x=312). Pag 2: col izq tiene blancos
  // (x=40), col der vacía.
  const paginas = paginasPdf(
    [
      ['ALTO LOS ZORROS', 40, 700],
      ['ALTOS DEL ENEBRO', 40, 660],
      ['ARDAL',             40, 620],
      ['ARTIGAS',           40, 580],
      ['ASTRALES',          40, 540],
      ['MARUXA MENCIA',     312, 700],
      ['NICOLO GRIPPALDI',  312, 660],
      ['PAGO DE CARRAOVEJAS', 312, 620],
      ['PRADOREY',          312, 580],
      ['PROTOS',            312, 540],
    ],
    [
      ['FLOR DE XAREL LO', 40, 700],
      ['GRAND ARDECHE',    40, 660],
      ['ITSASMENDI',       40, 620],
    ],
  )
  const dom = vinos(
    ['Tintos', ['Alto los Zorros', 'Altos del Enebro', 'Ardal', 'Artigas', 'Astrales',
                'Maruxa Mencía', 'Nicoló Grippaldi', 'Pago de Carraovejas', 'Pradorey', 'Protos']],
    ['Blancos', ['Flor de Xarel·lo', 'Grand Ardèche', 'Itsasmendi']],
  )
  const rupturas = detectarRupturasDePdf(paginas, dom)
  // Solo una ruptura esperada: la de Tintos al pasar de col izq a col
  // der (índice 5). El salto a pág 2 es CAMBIO de sección (Tintos→Blancos),
  // no es "(cont.)".
  assert.equal(rupturas.length, 1,
    `rupturas esperadas: 1; obtenidas: ${rupturas.length}: ${JSON.stringify(rupturas)}`)
  assert.equal(rupturas[0].index, 5)
  assert.equal(rupturas[0].seccionLabel, 'Tintos')
  assert.equal(rupturas[0].pagina, 1)
  assert.equal(rupturas[0].columna, 'der')
})

test('ruptura entre página 1 y página 2 cuando la sección sigue', () => {
  // Sección "Tintos" tiene más vinos de los que caben en pág 1:
  // 2 en col izq + 2 en col der + 2 en pág 2 col izq. Usamos nombres
  // de ≥3 chars porque el parser descarta strings sueltos cortos
  // (letras de letter-spacing) para no confundirlos con nombres.
  const paginas = paginasPdf(
    [
      ['ARDAL', 40, 700], ['ARTIGAS', 40, 660],
      ['ASTRALES', 312, 700], ['BERNABELEVA', 312, 660],
    ],
    [
      ['CONTADOR', 40, 700], ['DAROCAS', 40, 660],
    ],
  )
  const dom = vinos(['Tintos', ['Ardal', 'Artigas', 'Astrales', 'Bernabeleva', 'Contador', 'Darocas']])
  const rupturas = detectarRupturasDePdf(paginas, dom)
  // 2 rupturas: entre Artigas y Astrales (col→col) idx=2,
  // y entre Bernabeleva y Contador (pag→pag) idx=4.
  assert.equal(rupturas.length, 2)
  assert.deepEqual(rupturas.map(r => r.index), [2, 4])
  assert.deepEqual(rupturas.map(r => r.pagina), [1, 2])
  assert.deepEqual(rupturas.map(r => r.columna), ['der', 'izq'])
})

test('NO inyecta "(cont.)" cuando cambia la sección en la ruptura', () => {
  const paginas = paginasPdf([
    ['TINTO UNO', 40, 700], ['TINTO DOS', 40, 660],
    ['BLANCO UNO', 312, 700], ['BLANCO DOS', 312, 660],
  ])
  const dom = vinos(
    ['Tintos', ['Tinto uno', 'Tinto dos']],
    ['Blancos', ['Blanco uno', 'Blanco dos']],
  )
  const rupturas = detectarRupturasDePdf(paginas, dom)
  assert.equal(rupturas.length, 0)
})

test('sección con un único vino nunca genera cont.', () => {
  const paginas = paginasPdf([
    ['SOLO TINTO', 40, 700],
    ['SOLO BLANCO', 312, 700],
  ])
  const dom = vinos(
    ['Tintos', ['Solo tinto']],
    ['Blancos', ['Solo blanco']],
  )
  const rupturas = detectarRupturasDePdf(paginas, dom)
  assert.equal(rupturas.length, 0)
})

test('vino DOM que no aparece en el PDF (match fallido) se salta sin romper', () => {
  // "Astrales" no aparece en el PDF (p.ej. nombre renombrado tras generarlo).
  const paginas = paginasPdf([
    ['ARDAL', 40, 700], ['ARTIGAS', 40, 660],
    ['BERNABELEVA', 312, 700],
  ])
  const dom = vinos(['Tintos', ['Ardal', 'Artigas', 'Astrales', 'Bernabeleva']])
  const rupturas = detectarRupturasDePdf(paginas, dom)
  // Astrales no se ubica → pasamos a Bernabeleva (col der). La ruptura
  // se detecta entre Artigas (izq) y Bernabeleva (der): índice 3.
  assert.equal(rupturas.length, 1)
  assert.equal(rupturas[0].index, 3)
})

test('tolera caracteres especiales en el matching (· ↔ -)', () => {
  const paginas = paginasPdf([
    ['FLOR DE XAREL-LO', 40, 700],
    ['GRAND ARDECHE', 40, 660],
    ['FLOR DE XAREL-LO 2', 312, 700],
  ])
  const dom = vinos(['Blancos', ['Flor de Xarel·lo', 'Grand Ardèche', 'Flor de Xarel·lo 2']])
  const rupturas = detectarRupturasDePdf(paginas, dom)
  // Los 3 vinos están ubicados; ruptura entre vino 1 (izq) y vino 2
  // (der) — no: vino 1 y 2 están en col izq, vino 3 en col der.
  // Ruptura idx=2.
  assert.equal(rupturas.length, 1)
  assert.equal(rupturas[0].index, 2)
})

test('entrada vacía o inválida devuelve array vacío sin lanzar', () => {
  assert.deepEqual(detectarRupturasDePdf([], []), [])
  assert.deepEqual(detectarRupturasDePdf(null, null), [])
  assert.deepEqual(detectarRupturasDePdf([[]], [{ nombre: 'V', seccionLabel: 'T', index: 0 }]), [])
})

test('anchoPagina configurable permite ajustar el umbral de columna', () => {
  // Con un ancho PDF distinto (p.ej. letter 612pt), la mitad cambia.
  const paginas = paginasPdf([
    ['V1', 100, 700],
    ['V2', 310, 700],  // con A4 cae en col izq (310<297? no, 310>297 → der). Fuerza letter.
  ])
  const dom = vinos(['Tintos', ['V1', 'V2']])
  // Con anchoPagina=800: mitad=400, V2 (x=310) queda en izq.
  const rupturas = detectarRupturasDePdf(paginas, dom, { anchoPagina: 800 })
  assert.equal(rupturas.length, 0, 'con mitad=400, ambos vinos en col izq → sin ruptura')
})
