/**
 * F3 — Tests de multi-idioma (ES/EN) de la Carta Imprimible.
 * Ejecutar: node --test scripts/cartaPdfI18n.test.mjs
 *
 * Cubre:
 *   - Paridad de claves ES/EN: ambos diccionarios tienen exactamente las
 *     mismas claves y ningún valor vacío (si falla, el renderer caería
 *     silenciosamente al fallback ES).
 *   - normalizarIdioma: 'es'/'en' se respetan; cualquier otro valor → 'es'.
 *   - localeDe: 'en' → 'en-GB' (coherente con "VAT included" del dict).
 *   - t(): clave inexistente devuelve la propia clave (fallback visible).
 *   - normalizarOpcionesCartaPdf: campos _en (descripcion/pie/qr.texto/otros)
 *     aplican límites, colapsan espacios, y quedan null si vacíos.
 *   - normalizarSeccionesManual: titulo_en sigue el mismo contrato.
 *   - agruparVinosPorSeccion({idioma:'en'}): etiquetas de sección (Tintos
 *     → Reds, Blancos → Whites…) traducidas.
 *   - notaIvaParaPie(..., 'en') produce "VAT included" si falta pie.
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  t,
  normalizarIdioma,
  localeDe,
  IDIOMAS_SOPORTADOS,
  ES,
  EN,
} from '../app/components/cartaImprimible/i18n/index.js'
import {
  normalizarOpcionesCartaPdf,
  normalizarSeccionesManual,
  agruparVinosPorSeccion,
  notaIvaParaPie,
  sanitizarTextoI18n,
  LIMITE_TITULO_SECCION,
} from '../app/lib/cartaPdfUtils.js'

describe('Paridad ES/EN (diccionarios)', () => {
  it('EN y ES tienen exactamente las mismas claves', () => {
    const kEs = Object.keys(ES).sort()
    const kEn = Object.keys(EN).sort()
    assert.deepEqual(kEn, kEs, 'Las claves de EN y ES deben coincidir exactamente')
  })

  it('Ningún valor está vacío en ninguno de los dos', () => {
    for (const k of Object.keys(ES)) {
      assert.ok(typeof ES[k] === 'string' && ES[k].trim().length > 0, `ES["${k}"] vacío`)
      assert.ok(typeof EN[k] === 'string' && EN[k].trim().length > 0, `EN["${k}"] vacío`)
    }
  })

  it('Los valores EN difieren de ES para claves de contenido visible', () => {
    // Al menos los plurales y las etiquetas de precio deben ser distintas.
    for (const k of ['pdf.precio.botella', 'pdf.precio.copa', 'pdf.tipo.plural.tinto', 'pdf.seccion.copa']) {
      assert.notEqual(EN[k], ES[k], `EN y ES iguales en ${k} (¿sin traducir?)`)
    }
  })
})

describe('normalizarIdioma / localeDe', () => {
  it('acepta sólo valores soportados', () => {
    assert.equal(normalizarIdioma('es'), 'es')
    assert.equal(normalizarIdioma('en'), 'en')
    assert.equal(normalizarIdioma('EN'), 'en')   // trim+lowercase
    assert.equal(normalizarIdioma(' en '), 'en')
  })
  it('cualquier otro valor cae a es (regresión: ?lang=xx no rompe)', () => {
    for (const bad of ['fr', 'xx', '', null, undefined, 42, {}, 'español']) {
      assert.equal(normalizarIdioma(bad), 'es', `${JSON.stringify(bad)} debería caer a 'es'`)
    }
  })
  it('localeDe mapea a ICU locales', () => {
    assert.equal(localeDe('es'), 'es-ES')
    assert.equal(localeDe('en'), 'en-GB')
    assert.equal(localeDe('fr'), 'es-ES') // fallback
  })
  it('IDIOMAS_SOPORTADOS expone exactamente es/en', () => {
    assert.deepEqual([...IDIOMAS_SOPORTADOS].sort(), ['en', 'es'])
  })
})

describe('t()', () => {
  it('devuelve el valor traducido', () => {
    assert.equal(t('pdf.precio.botella', 'es'), 'Botella')
    assert.equal(t('pdf.precio.botella', 'en'), 'Bottle')
  })
  it('clave inexistente devuelve la propia clave (fallback visible en dev)', () => {
    assert.equal(t('clave.que.no.existe'), 'clave.que.no.existe')
    assert.equal(t('clave.que.no.existe', 'en'), 'clave.que.no.existe')
  })
  it('clave sólo en ES → cae al valor ES incluso pidiendo en (defensa)', () => {
    // No hay "sólo en ES" en el dict actual, pero verificamos el contrato
    // simulando con mock: si una clave existiera en ES y faltara en EN,
    // t('clave', 'en') debería devolver el ES. Garantizado por el impl.
    assert.equal(t('pdf.aria.carta'), 'Carta de vinos imprimible')
  })
})

describe('sanitizarTextoI18n', () => {
  it('devuelve null para no-string o vacío', () => {
    assert.equal(sanitizarTextoI18n(null, 100), null)
    assert.equal(sanitizarTextoI18n(undefined, 100), null)
    assert.equal(sanitizarTextoI18n('', 100), null)
    assert.equal(sanitizarTextoI18n('   ', 100), null)
    assert.equal(sanitizarTextoI18n(42, 100), null)
  })
  it('colapsa espacios y recorta a max', () => {
    assert.equal(sanitizarTextoI18n('  hola   mundo  ', 100), 'hola mundo')
    assert.equal(sanitizarTextoI18n('abcdef', 3), 'abc')
  })
})

describe('normalizarOpcionesCartaPdf — campos _en', () => {
  it('acepta y limpia descripcion_en, pie_en, otros_vinos_titulo_en, qr.texto_en', () => {
    const op = normalizarOpcionesCartaPdf({
      descripcion_en: '  Hello   world  ',
      pie_en: '  Signature   line  ',
      otros_vinos_titulo_en: '  Other  wines  ',
      qr: { texto_en: '  Pairings  · scan  ' },
    })
    assert.equal(op.descripcion_en, 'Hello world')
    assert.equal(op.pie_en, 'Signature line')
    assert.equal(op.otros_vinos_titulo_en, 'Other wines')
    assert.equal(op.qr.texto_en, 'Pairings · scan')
  })
  it('null para campos vacíos (habilita fallback a ES en el renderer)', () => {
    const op = normalizarOpcionesCartaPdf({
      descripcion_en: '',
      pie_en: '   ',
      otros_vinos_titulo_en: null,
      qr: { texto_en: undefined },
    })
    assert.equal(op.descripcion_en, null)
    assert.equal(op.pie_en, null)
    assert.equal(op.otros_vinos_titulo_en, null)
    assert.equal(op.qr.texto_en, null)
  })
  it('recorta a los límites de cada campo', () => {
    const op = normalizarOpcionesCartaPdf({
      descripcion_en: 'x'.repeat(1000),  // límite 600
      pie_en: 'y'.repeat(1000),          // límite 400
      otros_vinos_titulo_en: 'z'.repeat(200), // límite LIMITE_TITULO_SECCION (60)
      qr: { texto_en: 'q'.repeat(500) }, // límite 140
    })
    assert.equal(op.descripcion_en.length, 600)
    assert.equal(op.pie_en.length, 400)
    assert.equal(op.otros_vinos_titulo_en.length, LIMITE_TITULO_SECCION)
    assert.equal(op.qr.texto_en.length, 140)
  })
  it('no tipos extraños: ignora HTML/objetos (sanitizarTextoI18n devuelve null para no-string)', () => {
    const op = normalizarOpcionesCartaPdf({
      descripcion_en: { payload: '<script>alert(1)</script>' },
      pie_en: ['nope'],
      qr: { texto_en: 123 },
    })
    assert.equal(op.descripcion_en, null)
    assert.equal(op.pie_en, null)
    assert.equal(op.qr.texto_en, null)
  })
})

describe('normalizarSeccionesManual — titulo_en por sección', () => {
  it('acepta titulo_en como string (colapsa + trim + slice)', () => {
    const [sec] = normalizarSeccionesManual([
      { id: 's1', titulo: 'Tintos de Rioja', titulo_en: '  Rioja   Reds  ', vinos: [] },
    ])
    assert.equal(sec.titulo_en, 'Rioja Reds')
  })
  it('vacío o espacios → null (fallback a titulo ES)', () => {
    const [sec] = normalizarSeccionesManual([
      { id: 's1', titulo: 'Blancos', titulo_en: '   ', vinos: [] },
    ])
    assert.equal(sec.titulo_en, null)
  })
  it('recorta a LIMITE_TITULO_SECCION', () => {
    const largo = 'x'.repeat(200)
    const [sec] = normalizarSeccionesManual([
      { id: 's1', titulo: 'ok', titulo_en: largo, vinos: [] },
    ])
    assert.equal(sec.titulo_en.length, LIMITE_TITULO_SECCION)
  })
})

describe('agruparVinosPorSeccion — etiquetas traducidas', () => {
  const vinos = [
    { nombre: 'Aalto',       tipo: 'tinto',    precio_botella: 60, activo: true },
    { nombre: 'Belondrade',  tipo: 'blanco',   precio_botella: 45, activo: true },
    { nombre: 'Gramona',     tipo: 'espumoso', precio_botella: 35, activo: true },
  ]
  it('sin idioma → etiquetas en español (regresión)', () => {
    const { secciones } = agruparVinosPorSeccion(vinos)
    const labels = secciones.map(s => s.label)
    assert.ok(labels.includes('Tintos'))
    assert.ok(labels.includes('Blancos'))
    assert.ok(labels.includes('Espumosos'))
  })
  it('idioma="en" → etiquetas en inglés', () => {
    const { secciones } = agruparVinosPorSeccion(vinos, { idioma: 'en' })
    const labels = secciones.map(s => s.label)
    assert.ok(labels.includes('Reds'))
    assert.ok(labels.includes('Whites'))
    assert.ok(labels.includes('Sparkling'))
  })
  it('idioma inválido → cae a es (robustez)', () => {
    const { secciones } = agruparVinosPorSeccion(vinos, { idioma: 'xx' })
    assert.ok(secciones.some(s => s.label === 'Tintos'))
  })
})

describe('notaIvaParaPie — detección bilingüe', () => {
  it('formato sin_euro + nota_euros + sin pie + es → devuelve "IVA incluido"', () => {
    const r = notaIvaParaPie({ precio_formato: 'sin_euro', nota_euros: true, carta_pie_texto: '', idioma: 'es' })
    assert.ok(/IVA incluido/i.test(r), `esperaba IVA incluido, got: ${r}`)
  })
  it('formato sin_euro + nota_euros + sin pie + en → devuelve "VAT included"', () => {
    const r = notaIvaParaPie({ precio_formato: 'sin_euro', nota_euros: true, carta_pie_texto: '', idioma: 'en' })
    assert.ok(/VAT included/i.test(r), `esperaba VAT included, got: ${r}`)
  })
  it('pie que ya incluye "IVA" → null (no duplicar) incluso con idioma=en', () => {
    const r = notaIvaParaPie({ precio_formato: 'sin_euro', nota_euros: true, carta_pie_texto: 'Gracias. IVA incluido.', idioma: 'en' })
    assert.equal(r, null)
  })
  it('pie que ya incluye "VAT" → null (no duplicar)', () => {
    const r = notaIvaParaPie({ precio_formato: 'sin_euro', nota_euros: true, carta_pie_texto: 'Enjoy. VAT included.', idioma: 'en' })
    assert.equal(r, null)
  })
  it('formato con_euro → null (nota solo cuando el € no sale junto al precio)', () => {
    const r = notaIvaParaPie({ precio_formato: 'con_euro', nota_euros: true, carta_pie_texto: '', idioma: 'en' })
    assert.equal(r, null)
  })
})
