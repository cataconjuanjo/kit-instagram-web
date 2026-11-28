// Smoke test estático: la ruta GET /api/carta-pdf/[slug]/datos NO
// solicita ni proyecta coste_compra, catalogo_vino_id, proveedor_id ni
// proveedor_nombre de los vinos. Combinado con el gate editor_carta
// (verificado en el mismo fichero) garantiza que un plan pro/bodega/
// sumiller sin catalogo_consultor nunca reciba costes de terceros.
//
// Ejecutar: node --test scripts/cartaPdfDatosShape.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const leer = (ruta) => readFileSync(resolve(root, ruta), 'utf8')

const RUTA = 'app/api/carta-pdf/[slug]/datos/route.js'

const CLAVES_PROHIBIDAS = ['coste_compra', 'catalogo_vino_id', 'proveedor_id', 'proveedor_nombre']

test('GET /api/carta-pdf/[slug]/datos: ninguna clave prohibida en CAMPOS_VINO', () => {
  const src = leer(RUTA)
  // CAMPOS_VINO es un array de literales. Extraemos su definición.
  const m = src.match(/const\s+CAMPOS_VINO\s*=\s*\[([\s\S]*?)\]/)
  assert.ok(m, 'CAMPOS_VINO debe estar definido como array')
  const bloque = m[1]
  for (const clave of CLAVES_PROHIBIDAS) {
    assert.ok(
      !bloque.includes(`'${clave}'`) && !bloque.includes(`"${clave}"`),
      `CAMPOS_VINO NO debe incluir ${clave}`
    )
  }
})

test('GET /api/carta-pdf/[slug]/datos: proyección de vinos no expone claves prohibidas', () => {
  const src = leer(RUTA)
  // Buscar el map que construye la respuesta de vinos.
  const m = src.match(/vinos\s*=\s*\(vinosData\s*\|\|\s*\[\]\)\.map\(v\s*=>\s*\(\{([\s\S]*?)\}\)\)/)
  assert.ok(m, 'La proyección vinos.map(v => ({...})) debe existir')
  const bloque = m[1]
  for (const clave of CLAVES_PROHIBIDAS) {
    assert.ok(
      !new RegExp(`\\b${clave}\\b`).test(bloque),
      `La proyección NO debe mencionar ${clave}`
    )
  }
  // Claves que SÍ deben estar (snapshot propio del restaurante):
  for (const clave of ['nombre', 'bodega', 'tipo', 'region', 'uva', 'anada', 'precio_botella', 'precio_copa']) {
    assert.ok(
      new RegExp(`\\b${clave}\\b`).test(bloque),
      `La proyección DEBE incluir ${clave} (snapshot propio)`
    )
  }
})

test('GET /api/carta-pdf/[slug]/datos: exige editor_carta para owner (admin exempt)', () => {
  const src = leer(RUTA)
  assert.ok(src.includes('puedeUsarEditorCarta'), 'debe usar el helper editor_carta')
  assert.ok(src.includes('getAdminEmail'), 'admin se detecta con getAdminEmail')
  assert.ok(/status:\s*403/.test(src), 'sin plan → 403')
  assert.ok(/noStoreHeaders/.test(src), 'cabeceras no-store (cambios inmediatos)')
})

test('PATCH /api/admin/carta-pdf-config: exige editor_carta para owner', () => {
  const src = leer('app/api/admin/carta-pdf-config/route.js')
  assert.ok(src.includes('puedeUsarEditorCarta'), 'importa y usa puedeUsarEditorCarta')
  assert.ok(src.includes('PLAN_SIN_EDITOR_CARTA'), 'devuelve code claro para la UI')
  // Admin exento: la llamada a puedeUsarEditorCarta aparece DESPUÉS del
  // `if (!esAdmin)` y ANTES del cierre de la rama. Verifica por posición.
  const idxEsAdmin = src.search(/const\s+esAdmin\s*=/)
  const idxIfNotAdmin = src.indexOf('if (!esAdmin)', idxEsAdmin)
  const idxCheck = src.indexOf('puedeUsarEditorCarta(duenio)')
  assert.ok(idxIfNotAdmin > 0, 'debe existir if (!esAdmin)')
  assert.ok(idxCheck > idxIfNotAdmin, 'puedeUsarEditorCarta debe llamarse dentro de la rama !esAdmin')
})

test('CartaPdfEditor compartido: usado por admin y dashboard', () => {
  // Importadores del componente: deben ser exactamente las dos rutas.
  const admin = leer('app/admin/carta-pdf/[slug]/page.js')
  const cliente = leer('app/dashboard/carta-pdf/page.js')
  for (const [ruta, src] of [['admin', admin], ['cliente', cliente]]) {
    assert.ok(
      src.includes("from '../../../components/cartaPdfEditor/CartaPdfEditor'")
        || src.includes("from '../../components/cartaPdfEditor/CartaPdfEditor'"),
      `${ruta} debe importar CartaPdfEditor compartido`
    )
    assert.ok(src.includes('<CartaPdfEditor'), `${ruta} debe renderizar <CartaPdfEditor>`)
  }
})
