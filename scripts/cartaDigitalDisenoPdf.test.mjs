// node --test scripts/cartaDigitalDisenoPdf.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  resolverDisenoPdfDigital, construirSeccionesDigital, asegurarContraste,
  temaDigitalDesdePdf, textoPie, textoDescripcion, preciosFicha, PIE_DEFAULT,
} from '../app/lib/cartaDigitalDisenoPdf.js'
import { disenoPdfDigitalHabilitado } from '../app/lib/cartaDigitalDisenoPdfFlag.js'
import { contrasteEntre } from '../app/lib/cartaPdfColor.js'
import { CATALOGO_PLANTILLAS } from '../app/lib/cartaPdfPlantillas.js'

const VINOS = [
  { id: 'a1', nombre: 'Zeta Tinto', tipo: 'tinto', region: 'D.O. Rioja', uva: 'tempranillo', bodega: 'B1', anada: '2020', precio_botella: 30, precio_copa: 6 },
  { id: 'a2', nombre: 'Alfa Blanco', tipo: 'blanco', region: 'D.O. Rueda', uva: 'verdejo', precio_botella: 20 },
  { id: 'a3', nombre: 'Solo Copa', tipo: 'generoso', region: 'Jerez', precio_copa: 4 },
  { id: 'a4', nombre: 'Beta Tinto', tipo: 'Tinto', region: 'D.O. Toro', precio_botella: 25 },
]

const restBase = { nombre: 'Casa', color_fondo: '#1a1a2e', color_acento: '#c9a96e', carta_pdf_opciones: {} }

test('flag: OFF por defecto, ON global y lista de slugs', () => {
  assert.equal(disenoPdfDigitalHabilitado('x', undefined), false)
  assert.equal(disenoPdfDigitalHabilitado('x', ''), false)
  assert.equal(disenoPdfDigitalHabilitado('x', '0'), false)
  assert.equal(disenoPdfDigitalHabilitado('x', 'false'), false)
  assert.equal(disenoPdfDigitalHabilitado('x', '1'), true)
  assert.equal(disenoPdfDigitalHabilitado('casa-marisma', 'casa-marisma'), true)
  assert.equal(disenoPdfDigitalHabilitado('carmen', 'casa-marisma'), false)
  assert.equal(disenoPdfDigitalHabilitado('Carmen', 'casa-marisma, carmen'), true)
})

test('fallback: configuración corrupta o ausente → null o defaults, nunca lanza', () => {
  assert.equal(resolverDisenoPdfDigital(null), null)
  assert.equal(resolverDisenoPdfDigital({ ...restBase, carta_pdf_opciones: 'basura' }), null)
  const d = resolverDisenoPdfDigital({ nombre: 'X' })
  assert.ok(d, 'sin opciones usa defaults')
  const d2 = resolverDisenoPdfDigital({ ...restBase, carta_pdf_opciones: { plantilla: 'no-existe', logos: 'x', secciones_manual: 5 } })
  assert.ok(d2)
})

test('asegurarContraste siempre alcanza AA', () => {
  for (const [fg, bg] of [['#777777', '#808080'], ['#ffffff', '#faf6ee'], ['#111111', '#1a1a2e'], [null, '#123456']]) {
    const c = asegurarContraste(fg, bg)
    assert.ok(contrasteEntre(c, bg) >= 4.5, `${fg} sobre ${bg} → ${c}`)
  }
})

test('todas las plantillas + combinaciones extremas producen texto AA en fichas y fondo', () => {
  const casos = []
  for (const p of CATALOGO_PLANTILLAS) casos.push({ plantilla: p.id })
  casos.push({ plantilla: 'personalizada', color_acento: '#fafafa', color_texto_secundario: '#f0f0f0' })
  casos.push({ plantilla: null })
  for (const fondo of ['#1a1a2e', '#ffffff', '#808080', '#f4e04d', '#000000']) {
    for (const op of casos) {
      const d = resolverDisenoPdfDigital({ ...restBase, color_fondo: fondo, carta_pdf_opciones: op })
      const t = d.tema
      assert.ok(contrasteEntre(t.texto, t.ficha) >= 4.5, `texto/ficha ${fondo} ${op.plantilla}`)
      assert.ok(contrasteEntre(t.textoSecundario, t.ficha) >= 4.5, `sec/ficha ${fondo} ${op.plantilla}`)
      assert.ok(contrasteEntre(t.acentoSobreFicha, t.ficha) >= 4.5, `acento/ficha ${fondo} ${op.plantilla}`)
      assert.ok(contrasteEntre(t.textoSobreFondo, t.fondo) >= 4.5, `texto/fondo ${fondo} ${op.plantilla}`)
      assert.ok(contrasteEntre(t.acentoSobreFondo, t.fondo) >= 4.5, `acento/fondo ${fondo} ${op.plantilla}`)
      assert.ok(contrasteEntre(t.heroTexto, t.heroBanda) >= 4.5, `hero ${fondo} ${op.plantilla}`)
      assert.ok(contrasteEntre(t.heroTextoSuave, t.heroBanda) >= 4.5, `hero suave ${fondo} ${op.plantilla}`)
      assert.ok(contrasteEntre(t.textoSobreAcento, t.acento) >= 4.5, `texto/acento ${fondo} ${op.plantilla}`)
      assert.ok(contrasteEntre(t.textoSobreSuperficieAcento, t.superficieAcento) >= 4.5, `sup acento ${fondo} ${op.plantilla}`)
      assert.ok(contrasteEntre(t.textoSecundarioSobreSuperficieAcento, t.superficieAcento) >= 4.5, `sup acento 2 ${fondo} ${op.plantilla}`)
    }
  }
})

test('plantilla Papel → fondo claro del preset', () => {
  const d = resolverDisenoPdfDigital({ ...restBase, carta_pdf_opciones: { plantilla: 'papel' } })
  assert.equal(d.tema.fondo, '#faf6ee')
  assert.equal(d.tema.fondoClaro, true)
  assert.equal(d.tema.fuenteCuerpo, 'spectral')
})

test('automático: agrupa por tipo (tipos normalizados) y no pierde vinos sin precio botella', () => {
  const d = resolverDisenoPdfDigital(restBase)
  const secs = construirSeccionesDigital(d, VINOS, 'es')
  const ids = secs.flatMap(s => s.vinos.map(v => v.id)).sort()
  assert.deepEqual(ids, ['a1', 'a2', 'a3', 'a4'])
  const tinto = secs.find(s => s.id === 'tipo-tinto')
  assert.deepEqual(tinto.vinos.map(v => v.id), ['a4', 'a1']) // alfabético
  const en = construirSeccionesDigital(d, VINOS, 'en')
  assert.ok(en.some(s => s.label === 'Reds'))
})

test('manual: tus secciones + "Otros vinos" al final con todo lo no asignado; EN', () => {
  const op = {
    orden_modo: 'manual', ocultar_sin_asignar: true,
    secciones_manual: [{ id: 's1', titulo: 'De la casa', titulo_en: 'House picks', vinos: ['a2', 'zz-borrado'] }, { id: 's2', titulo: 'Vacía', vinos: [] }],
  }
  const d = resolverDisenoPdfDigital({ ...restBase, carta_pdf_opciones: op })
  const secs = construirSeccionesDigital(d, VINOS, 'es')
  assert.deepEqual(secs.map(s => s.label), ['De la casa', 'Otros vinos'])
  assert.deepEqual(secs.flatMap(s => s.vinos.map(v => v.id)).sort(), ['a1', 'a2', 'a3', 'a4'])
  const en = construirSeccionesDigital(d, VINOS, 'en')
  assert.deepEqual(en.map(s => s.label), ['House picks', 'Other wines'])
  // Con búsqueda que deja solo a2, "Otros vinos" desaparece (vacía).
  const filtrado = construirSeccionesDigital(d, VINOS.filter(v => v.id === 'a2'), 'es')
  assert.deepEqual(filtrado.map(s => s.label), ['De la casa'])
})

test('copa: seccion pone "Por copa" primero y no pierde la botella', () => {
  const d = resolverDisenoPdfDigital({ ...restBase, carta_pdf_opciones: { copa_modo: 'seccion' } })
  const secs = construirSeccionesDigital(d, VINOS, 'es')
  assert.equal(secs[0].label, 'Por copa')
  assert.deepEqual(secs[0].vinos.map(v => v.id).sort(), ['a1', 'a3'])
  assert.ok(!secs.slice(1).some(s => s.vinos.some(v => v.id === 'a1')))
  const p = preciosFicha(d, VINOS[0], { esSeccionCopa: true })
  assert.ok(p.copa && p.botella)
})

test('precio sin €, pie EN con respaldo y nota IVA', () => {
  const d = resolverDisenoPdfDigital({ ...restBase, carta_pie_texto: 'Pie propio', carta_descripcion: 'Hola', carta_pdf_opciones: { precio_formato: 'sin_euro', pie_en: 'Own footer' } })
  assert.equal(preciosFicha(d, VINOS[0]).botella, '30')
  assert.match(textoPie(d, 'es'), /^Pie propio · Precios en euros, IVA incluido$/)
  assert.match(textoPie(d, 'en'), /^Own footer · Prices in euros, VAT included$/)
  assert.equal(textoDescripcion(d, 'en'), 'Hola')
  const sinPie = resolverDisenoPdfDigital(restBase)
  assert.equal(textoPie(sinPie, 'es'), PIE_DEFAULT.es)
  assert.equal(textoPie(sinPie, 'en'), PIE_DEFAULT.en)
})

test('bodega y añada en 2ª línea / logos', () => {
  const d = resolverDisenoPdfDigital({ ...restBase, logo_url: 'https://x/l.png', carta_incluir_bodega_anada: true, carta_pdf_opciones: {} })
  assert.equal(d.logosCabecera.length, 1)
  const d2 = resolverDisenoPdfDigital({ ...restBase, carta_pdf_opciones: { logos: [{ url: 'https://a/1.png', posicion: 'cabecera-centro' }, { url: 'https://a/2.png', posicion: 'pie-der' }, { url: 'https://a/3.png', posicion: 'marca-agua' }] } })
  assert.equal(d2.logosCabecera.length, 1)
  assert.equal(d2.logosPie.length, 1)
  assert.ok(temaDigitalDesdePdf({}).fondo)
})

// ── Cabecera nueva en la carta estándar (CARTA_CABECERA_NUEVA) ──────────
import { cabeceraNuevaHabilitada, flagPorSlug } from '../app/lib/cartaDigitalDisenoPdfFlag.js'
import { coloresCabeceraBanda, coloresCabeceraEstandar } from '../app/lib/cartaDigitalDisenoPdf.js'

test('flag cabecera nueva: mismo formato que el del diseño PDF', () => {
  assert.equal(cabeceraNuevaHabilitada('carmen', undefined), false)
  assert.equal(cabeceraNuevaHabilitada('carmen', ''), false)
  assert.equal(cabeceraNuevaHabilitada('carmen', '0'), false)
  assert.equal(cabeceraNuevaHabilitada('carmen', '1'), true)
  assert.equal(cabeceraNuevaHabilitada('carmen', 'carmen,araboka'), true)
  assert.equal(cabeceraNuevaHabilitada('casa-marisma', 'carmen,araboka'), false)
  assert.equal(flagPorSlug('X', ' x , y '), true)
})

test('cabecera estándar: banda, textos y foco con contraste garantizado', () => {
  const fondos = [null, '', 'basura', '#fffaf3', '#f7f3ee', '#1a1a2e', '#ffffff', '#000000', '#808080', '#f4e04d']
  const acentos = [null, '#1F7A5C', '#a0522d', '#c9a96e', '#ffffff', '#000000', '#101010']
  for (const color_fondo of fondos) for (const color_acento of acentos) {
    const c = coloresCabeceraEstandar({ color_fondo, color_acento })
    assert.ok(contrasteEntre(c.texto, c.banda) >= 4.5, `texto ${color_fondo}`)
    assert.ok(contrasteEntre(c.textoSuave, c.banda) >= 4.5, `suave ${color_fondo}`)
    assert.ok(contrasteEntre(c.acento, c.banda) >= 3, `foco ${color_fondo} ${color_acento}`)
  }
})

test('la banda de la rama ON da los mismos valores que antes de extraerla', () => {
  // Valores fijados con la fórmula de #76 (mezcla con negro 0,5 / 0,82).
  const d = resolverDisenoPdfDigital(restBase) // fondo #1a1a2e
  const c = coloresCabeceraBanda('#1a1a2e')
  assert.equal(d.tema.heroBanda, c.banda)
  assert.equal(c.banda, '#0d0d17')
  const p = resolverDisenoPdfDigital({ ...restBase, carta_pdf_opciones: { plantilla: 'papel' } })
  assert.equal(p.tema.heroBanda, coloresCabeceraBanda('#faf6ee').banda)
})
