// Tests del catálogo de 5 plantillas, resolver, migración de ids
// antiguos y helper "detectar plantilla implícita".
//
// Regla de oro F1.1: plantilla='clasica' → salida IDÉNTICA a
// plantilla=null cuando los inputs legacy coinciden. Esto garantiza
// que pulsar "Clásica" en el editor no cambia el aspecto a nadie.
//
// Ejecutar: node --test scripts/cartaPdfPlantillas.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CATALOGO_PLANTILLAS,
  PLANTILLAS_POR_ID,
  SEPARADORES_SECCION,
  obtenerPlantilla,
  esIdLegacyMapeable,
  detectarPlantillaImplicita,
} from '../app/lib/cartaPdfPlantillas.js'
import { normalizarOpcionesCartaPdf } from '../app/lib/cartaPdfUtils.js'
import { resolverTemaCarta } from '../app/lib/cartaPdfTema.js'
import { contrasteEntre } from '../app/lib/cartaPdfColor.js'

// ── Catálogo ─────────────────────────────────────────────────────────

test('catálogo: 5 entradas con los ids esperados', () => {
  assert.equal(CATALOGO_PLANTILLAS.length, 5)
  const ids = CATALOGO_PLANTILLAS.map(p => p.id).sort()
  assert.deepEqual(ids, ['bodega','clasica','moderna','papel','personalizada'])
})

test('catálogo: tipos por plantilla', () => {
  assert.equal(obtenerPlantilla('clasica').tipo, 'legacy_proxy')
  assert.equal(obtenerPlantilla('papel').tipo, 'fija')
  assert.equal(obtenerPlantilla('bodega').tipo, 'fija')
  assert.equal(obtenerPlantilla('moderna').tipo, 'fija')
  assert.equal(obtenerPlantilla('personalizada').tipo, 'personalizada')
})

test('catálogo: plantillas fijas tienen fondo, color_texto y paleta válida', () => {
  for (const id of ['papel', 'bodega', 'moderna']) {
    const p = obtenerPlantilla(id)
    assert.equal(p.tipo, 'fija', `${id}.tipo`)
    assert.ok(/^#[0-9a-f]{6}$/i.test(p.fondo), `${id}.fondo`)
    assert.ok(/^#[0-9a-f]{6}$/i.test(p.color_texto), `${id}.color_texto`)
    assert.ok(/^#[0-9a-f]{6}$/i.test(p.color_texto_secundario), `${id}.color_texto_secundario`)
    assert.ok(/^#[0-9a-f]{6}$/i.test(p.color_acento), `${id}.color_acento`)
    assert.ok(typeof p.fuente_titulo === 'string', `${id}.fuente_titulo`)
    assert.ok(typeof p.fuente_cuerpo === 'string', `${id}.fuente_cuerpo`)
    assert.ok(SEPARADORES_SECCION.has(p.separador_seccion), `${id}.separador_seccion`)
  }
})

// ── Contraste garantizado por diseño en las 4 plantillas fijas ──────

test('contraste: texto/fondo >= 4.5:1 en las 4 plantillas fijas', () => {
  for (const id of ['papel', 'bodega', 'moderna']) {
    const p = obtenerPlantilla(id)
    const c = contrasteEntre(p.color_texto, p.fondo)
    assert.ok(c >= 4.5, `${id}: texto/fondo=${c?.toFixed(2)}:1 < 4.5`)
  }
  // 'clasica' es legacy_proxy: su contraste depende del fondo del
  // restaurante. Lo verificamos con el default v1 (fondo #1a1a2e,
  // texto resuelto por colorTextoSegunFondo → #f6f4f0).
  const tema = resolverTemaCarta(
    normalizarOpcionesCartaPdf({ plantilla: 'clasica' }),
    {}
  )
  const c = contrasteEntre(tema.colorTexto, tema.fondo)
  assert.ok(c >= 4.5, `clasica (default v1): texto/fondo=${c?.toFixed(2)}:1`)
})

test('contraste: texto secundario >= 4.5:1 en las plantillas fijas', () => {
  for (const id of ['papel', 'bodega', 'moderna']) {
    const p = obtenerPlantilla(id)
    const c = contrasteEntre(p.color_texto_secundario, p.fondo)
    assert.ok(c >= 4.5, `${id}: secundario/fondo=${c?.toFixed(2)}:1 < 4.5`)
  }
})

test('contraste: acento >= 3:1 (texto grande) contra el fondo en las fijas', () => {
  for (const id of ['papel', 'bodega', 'moderna']) {
    const p = obtenerPlantilla(id)
    const c = contrasteEntre(p.color_acento, p.fondo)
    assert.ok(c >= 3, `${id}: acento/fondo=${c?.toFixed(2)}:1 < 3`)
  }
})

// ── Regresión crítica: clasica === legacy ───────────────────────────

test('regresión: plantilla=clasica === plantilla=null con mismo input', () => {
  const inputLegacy = { color_texto_secundario: null, color_acento: null }
  const ctxLegacyRest = { restauranteFondo: '#1a1a2e', restauranteAcento: '#c9a96e' }
  const temaLegacy = resolverTemaCarta(normalizarOpcionesCartaPdf(inputLegacy), ctxLegacyRest)
  const temaClasica = resolverTemaCarta(
    normalizarOpcionesCartaPdf({ plantilla: 'clasica' }),
    ctxLegacyRest
  )
  // Mismos valores en TODOS los campos visibles de render:
  assert.equal(temaClasica.fondo, temaLegacy.fondo)
  assert.equal(temaClasica.colorTexto, temaLegacy.colorTexto)
  assert.equal(temaClasica.acento, temaLegacy.acento)
  assert.equal(temaClasica.textoSecundario, temaLegacy.textoSecundario)
  assert.equal(temaClasica.fuenteTitulo, temaLegacy.fuenteTitulo)
  assert.equal(temaClasica.fuenteCuerpo, temaLegacy.fuenteCuerpo)
  assert.equal(temaClasica.separadorSeccion, temaLegacy.separadorSeccion)
})

test('regresión: clasica ignora overrides color_acento / fuente', () => {
  // Un restaurante guarda plantilla='clasica' con overrides basura:
  // deben ser ignorados y el tema debe salir legacy puro.
  const op = normalizarOpcionesCartaPdf({
    plantilla: 'clasica',
    color_acento: '#ff00ff',
    fuente_titulo: 'bodoni-moda',
    fuente_cuerpo: 'spectral',
  })
  const tema = resolverTemaCarta(op, { restauranteAcento: '#c9a96e', restauranteFondo: '#1a1a2e' })
  assert.equal(tema.acento, '#c9a96e', 'ignora color_acento override')
  assert.equal(tema.fuenteTitulo, 'eb-garamond')
  assert.equal(tema.fuenteCuerpo, 'jetbrains-mono')
})

// ── Fijas: imponen fondo, ignoran columna restaurante ───────────────

test('fija: ignora restauranteFondo y restauranteAcento', () => {
  const op = normalizarOpcionesCartaPdf({ plantilla: 'papel' })
  const tema = resolverTemaCarta(op, { restauranteFondo: '#1a1a2e', restauranteAcento: '#000000' })
  assert.equal(tema.fondo, '#faf6ee')          // preset
  assert.equal(tema.acento, '#8a5a2b')          // preset
  assert.equal(tema.colorTexto, '#1f1a17')      // preset
  assert.equal(tema.fondoProvieneDePlantilla, true)
})

test('fija: ignora overrides en opciones (color_acento, fuentes)', () => {
  const op = normalizarOpcionesCartaPdf({
    plantilla: 'bodega',
    color_acento: '#00ff00',
    fuente_titulo: 'inter',
  })
  const tema = resolverTemaCarta(op)
  assert.equal(tema.acento, '#d9b38c')              // preset
  assert.equal(tema.fuenteTitulo, 'cormorant-garamond')
})

// ── Personalizada: libre ────────────────────────────────────────────

test('personalizada: fondo viene del restaurante, overrides respetados', () => {
  const op = normalizarOpcionesCartaPdf({
    plantilla: 'personalizada',
    color_acento: '#c86a2b',
    color_texto_secundario: '#333333',
    fuente_titulo: 'playfair-display',
    fuente_cuerpo: 'lato',
  })
  const tema = resolverTemaCarta(op, { restauranteFondo: '#f3ecdc', restauranteAcento: '#aaaaaa' })
  assert.equal(tema.fondo, '#f3ecdc')
  assert.equal(tema.acento, '#c86a2b')
  assert.equal(tema.textoSecundario, '#333333')
  assert.equal(tema.fuenteTitulo, 'playfair-display')
  assert.equal(tema.fuenteCuerpo, 'lato')
  assert.equal(tema.fondoProvieneDePlantilla, false)
})

// ── Migración de ids antiguos ───────────────────────────────────────

test('migración: ids antiguos se mapean a personalizada preservando overrides', () => {
  for (const idLegacy of ['minimal', 'editorial', 'mediterranea', 'moderna-v1']) {
    assert.equal(esIdLegacyMapeable(idLegacy), true, `${idLegacy} mapeable`)
    const op = normalizarOpcionesCartaPdf({
      plantilla: idLegacy,
      color_acento: '#112233',
      color_texto_secundario: '#445566',
      fuente_titulo: 'lato',
      fuente_cuerpo: 'inter',
    })
    assert.equal(op.plantilla, 'personalizada', `${idLegacy} → personalizada`)
    // Overrides se preservan:
    assert.equal(op.color_acento, '#112233')
    assert.equal(op.color_texto_secundario, '#445566')
    assert.equal(op.fuente_titulo, 'lato')
    assert.equal(op.fuente_cuerpo, 'inter')
  }
})

test('migración: id completamente desconocido → null (no personalizada)', () => {
  const op = normalizarOpcionesCartaPdf({ plantilla: 'inventada-xyz' })
  assert.equal(op.plantilla, null)
})

// ── Detectar plantilla implícita ────────────────────────────────────

test('detectarPlantillaImplicita: sin overrides + fondo legacy → clasica', () => {
  const r = detectarPlantillaImplicita({}, { fondoRestaurante: '#1a1a2e' })
  assert.equal(r, 'clasica')
})

test('detectarPlantillaImplicita: fondo distinto del legacy → personalizada', () => {
  const r = detectarPlantillaImplicita({}, { fondoRestaurante: '#f7f3ee' })
  assert.equal(r, 'personalizada')
})

test('detectarPlantillaImplicita: con override color_acento → personalizada', () => {
  const r = detectarPlantillaImplicita({ color_acento: '#ff0000' }, { fondoRestaurante: '#1a1a2e' })
  assert.equal(r, 'personalizada')
})

test('detectarPlantillaImplicita: fuente no "actual" → personalizada', () => {
  const r = detectarPlantillaImplicita({ fuente_titulo: 'inter' }, { fondoRestaurante: '#1a1a2e' })
  assert.equal(r, 'personalizada')
})

// ── PATCH-side: limpieza de hex inválidos ───────────────────────────

test('PATCH: hex basura se limpia a null antes de persistir', () => {
  const op = normalizarOpcionesCartaPdf({
    plantilla: 'personalizada',
    color_acento: 'javascript:alert(1)',
    color_texto_secundario: '#abc',  // 3 dígitos inválido
  })
  assert.equal(op.plantilla, 'personalizada')
  assert.equal(op.color_acento, null)
  assert.equal(op.color_texto_secundario, null)
})

// ── Snapshot compat ─────────────────────────────────────────────────

test('compat: normalizar({}) tiene las claves esperadas (snapshot)', () => {
  const r = normalizarOpcionesCartaPdf({})
  const keys = Object.keys(r).sort()
  // F3: snapshot ampliado para incluir los 3 campos top-level de
  // traducciones al inglés (descripcion_en, pie_en, otros_vinos_titulo_en).
  // El texto_en del QR está dentro de r.qr, no a este nivel.
  assert.deepEqual(keys, [
    'color_acento',
    'color_texto_secundario',
    'copa_modo',
    'credito',
    'densidad_forzada',
    'descripcion_en',
    'fuente_cuerpo',
    'fuente_titulo',
    'logos',
    'nota_euros',
    'ocultar_sin_asignar',
    'orden_modo',
    'orden_secundario',
    'orden_vinos',
    'otros_vinos_titulo',
    'otros_vinos_titulo_en',
    'pie_en',
    'plantilla',
    'precio_formato',
    'qr',
    'secciones_manual',
    'subtitulos_region',
  ])
  assert.equal(r.descripcion_en, null)
  assert.equal(r.pie_en, null)
  assert.equal(r.otros_vinos_titulo_en, null)
  assert.equal(r.plantilla, null)
  assert.equal(r.color_acento, null)
  assert.equal(r.color_texto_secundario, null)
})
