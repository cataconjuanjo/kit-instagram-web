// Tests del catálogo de plantillas y del normalizador en lo relativo a
// plantilla + overrides de paleta.
//
// Compatibilidad crítica: normalizarOpcionesCartaPdf({}) debe devolver
// plantilla=null + color_acento=null + color_texto_secundario=null. El
// resolver trata plantilla=null como "legacy" y renderiza idéntico al v1.
//
// Ejecutar: node --test scripts/cartaPdfPlantillas.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CATALOGO_PLANTILLAS, PLANTILLAS_POR_ID, SEPARADORES_SECCION, obtenerPlantilla } from '../app/lib/cartaPdfPlantillas.js'
import { normalizarOpcionesCartaPdf } from '../app/lib/cartaPdfUtils.js'
import { resolverTemaCarta } from '../app/lib/cartaPdfTema.js'

test('catálogo: tiene exactamente 6 plantillas con los ids esperados', () => {
  assert.equal(CATALOGO_PLANTILLAS.length, 6)
  const ids = CATALOGO_PLANTILLAS.map(p => p.id)
  assert.deepEqual(ids.sort(), ['bodega','clasica','editorial','mediterranea','minimal','moderna'])
})

test('catálogo: todos los presets tienen campos requeridos válidos', () => {
  for (const p of CATALOGO_PLANTILLAS) {
    assert.ok(typeof p.id === 'string')
    assert.ok(typeof p.label === 'string')
    assert.ok(typeof p.fuente_titulo === 'string')
    assert.ok(typeof p.fuente_cuerpo === 'string')
    assert.ok(/^#[0-9a-f]{6}$/i.test(p.color_acento), `${p.id}.color_acento`)
    assert.ok(/^#[0-9a-f]{6}$/i.test(p.color_texto_secundario), `${p.id}.color_texto_secundario`)
    assert.ok(SEPARADORES_SECCION.has(p.separador_seccion), `${p.id}.separador_seccion`)
  }
})

test('obtenerPlantilla: devuelve null para ids desconocidos', () => {
  assert.equal(obtenerPlantilla(null), null)
  assert.equal(obtenerPlantilla(''), null)
  assert.equal(obtenerPlantilla('inventada'), null)
  assert.equal(obtenerPlantilla('clasica')?.id, 'clasica')
})

test('normalizar {} → plantilla=null, acento=null, texto_sec=null (legacy)', () => {
  const r = normalizarOpcionesCartaPdf({})
  assert.equal(r.plantilla, null)
  assert.equal(r.color_acento, null)
  assert.equal(r.color_texto_secundario, null)
  // Y las fuentes siguen en 'actual' para compat v1.
  assert.equal(r.fuente_titulo, 'actual')
  assert.equal(r.fuente_cuerpo, 'actual')
})

test('normalizar: plantilla inválida → null (no cambia nada)', () => {
  assert.equal(normalizarOpcionesCartaPdf({ plantilla: 'inventada' }).plantilla, null)
  assert.equal(normalizarOpcionesCartaPdf({ plantilla: 42 }).plantilla, null)
  assert.equal(normalizarOpcionesCartaPdf({ plantilla: null }).plantilla, null)
})

test('normalizar: plantilla válida se guarda lowercase', () => {
  assert.equal(normalizarOpcionesCartaPdf({ plantilla: 'Bodega' }).plantilla, 'bodega')
  assert.equal(normalizarOpcionesCartaPdf({ plantilla: 'EDITORIAL' }).plantilla, 'editorial')
})

test('normalizar: hex inválidos caen a null', () => {
  const r = normalizarOpcionesCartaPdf({
    plantilla: 'clasica',
    color_acento: 'rojo-intenso',
    color_texto_secundario: '#abc',  // 3 dígitos no válido
  })
  assert.equal(r.color_acento, null)
  assert.equal(r.color_texto_secundario, null)
})

test('normalizar: hex válidos se guardan en lowercase', () => {
  const r = normalizarOpcionesCartaPdf({
    plantilla: 'clasica',
    color_acento: '#ABCDEF',
    color_texto_secundario: '  #112233  ',
  })
  assert.equal(r.color_acento, '#abcdef')
  assert.equal(r.color_texto_secundario, '#112233')
})

test('compat: snapshot de normalizar({}) — no debe añadir claves inesperadas', () => {
  const r = normalizarOpcionesCartaPdf({})
  const keys = Object.keys(r).sort()
  assert.deepEqual(keys, [
    'color_acento',
    'color_texto_secundario',
    'copa_modo',
    'credito',
    'densidad_forzada',
    'fuente_cuerpo',
    'fuente_titulo',
    'logos',
    'nota_euros',
    'orden_secundario',
    'orden_vinos',
    'plantilla',
    'precio_formato',
    'qr',
    'subtitulos_region',
  ])
})

test('resolver: plantilla=null → fuentes legacy y acento del restaurante', () => {
  const opciones = normalizarOpcionesCartaPdf({})
  const tema = resolverTemaCarta(opciones, { restauranteAcento: '#b5532a' })
  assert.equal(tema.plantillaId, null)
  assert.equal(tema.separadorSeccion, 'linea-fina')
  assert.equal(tema.fuenteTitulo, 'eb-garamond')
  assert.equal(tema.fuenteCuerpo, 'jetbrains-mono')
  assert.equal(tema.acento, '#b5532a')
})

test('resolver: plantilla=null + sin restaurante → fallback dorado', () => {
  const tema = resolverTemaCarta(normalizarOpcionesCartaPdf({}), {})
  assert.equal(tema.acento, '#c9a96e')
})

test('resolver: plantilla=clasica → preset gana sobre restaurante', () => {
  const op = normalizarOpcionesCartaPdf({ plantilla: 'clasica' })
  const tema = resolverTemaCarta(op, { restauranteAcento: '#b5532a' })
  assert.equal(tema.plantillaId, 'clasica')
  assert.equal(tema.acento, '#c9a96e')             // preset, no restaurante
  assert.equal(tema.fuenteTitulo, 'eb-garamond')
  assert.equal(tema.fuenteCuerpo, 'jetbrains-mono')
})

test('resolver: override color_acento gana sobre preset', () => {
  const op = normalizarOpcionesCartaPdf({ plantilla: 'bodega', color_acento: '#112233' })
  const tema = resolverTemaCarta(op)
  assert.equal(tema.acento, '#112233')
})

test('resolver: override fuente gana sobre preset (no "actual")', () => {
  const op = normalizarOpcionesCartaPdf({ plantilla: 'bodega', fuente_titulo: 'cinzel' })
  const tema = resolverTemaCarta(op)
  assert.equal(tema.fuenteTitulo, 'cinzel')
  // Cuerpo sigue en 'actual' → toma el del preset.
  assert.equal(tema.fuenteCuerpo, 'crimson-pro')
})

test('resolver: acentoTexto se oscurece si acento<3:1 sobre blanco', () => {
  // clasica usa #c9a96e (contraste ≈ 2.1:1) → debe oscurecerse.
  const tema = resolverTemaCarta(normalizarOpcionesCartaPdf({ plantilla: 'clasica' }))
  assert.equal(tema.acento, '#c9a96e')
  assert.notEqual(tema.acentoTexto, tema.acento)
  assert.equal(tema.acentoOscurecido, true)
  assert.ok(tema.contrasteAcento < 3)
})

test('resolver: acentoTexto == acento cuando ya cumple umbral', () => {
  // bodega #7a2e26 (contraste ≈ 9:1) → no se oscurece.
  const tema = resolverTemaCarta(normalizarOpcionesCartaPdf({ plantilla: 'bodega' }))
  assert.equal(tema.acentoTexto, tema.acento)
  assert.equal(tema.acentoOscurecido, false)
})

test('todas las 6 plantillas resuelven a valores limpios', () => {
  for (const p of CATALOGO_PLANTILLAS) {
    const tema = resolverTemaCarta(normalizarOpcionesCartaPdf({ plantilla: p.id }))
    assert.equal(tema.plantillaId, p.id)
    assert.ok(/^#[0-9a-f]{6}$/.test(tema.acento))
    assert.ok(/^#[0-9a-f]{6}$/.test(tema.acentoTexto))
    assert.ok(/^#[0-9a-f]{6}$/.test(tema.textoSecundario))
    assert.ok(SEPARADORES_SECCION.has(tema.separadorSeccion))
  }
})

test('PATCH-side: normalizar limpia hex inválidos antes de persistir', () => {
  // Simula lo que hace el PATCH: pasa el body tal cual al normalizador
  // y se queda con el resultado.
  const bodyUsuario = {
    plantilla: 'moderna',
    color_acento: 'javascript:alert(1)',  // tentativa de inyección
    color_texto_secundario: '',
  }
  const r = normalizarOpcionesCartaPdf(bodyUsuario)
  assert.equal(r.plantilla, 'moderna')
  assert.equal(r.color_acento, null)                 // limpiado
  assert.equal(r.color_texto_secundario, null)       // string vacío → null
})
