/**
 * F4 — Tests estáticos sobre next.config.mjs para el endpoint de
 * generación de PDF.
 *
 * Previene una regresión donde el tracer de Next 16 (NFT) no empaqueta
 * la carpeta bin/ de @sparticuz/chromium y el runtime en Vercel falla
 * con: 'The input directory "/var/task/node_modules/@sparticuz/chromium/bin"
 * does not exist. If you are using a bundler, you must externalize
 * @sparticuz/chromium so it is not relocated.'
 *
 * Verifica:
 *   - serverExternalPackages contiene '@sparticuz/chromium' y 'puppeteer-core'.
 *   - outputFileTracingIncludes tiene al menos UNA clave que empareja
 *     la ruta de la función de generación (/api/carta-pdf/[slug]/generar)
 *     y el array incluye el directorio bin/ del paquete @sparticuz/chromium.
 *
 * Ejecutar: node --test scripts/cartaPdfNextConfig.test.mjs
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SRC = readFileSync(path.resolve(__dirname, '..', 'next.config.mjs'), 'utf8')

test('serverExternalPackages contiene @sparticuz/chromium y puppeteer-core', () => {
  assert.ok(/serverExternalPackages\s*:\s*\[[^\]]*['"]@sparticuz\/chromium['"][^\]]*\]/s.test(SRC),
    'serverExternalPackages debe incluir "@sparticuz/chromium".')
  assert.ok(/serverExternalPackages\s*:\s*\[[^\]]*['"]puppeteer-core['"][^\]]*\]/s.test(SRC),
    'serverExternalPackages debe incluir "puppeteer-core".')
})

test('outputFileTracingIncludes existe en next.config.mjs', () => {
  assert.ok(/outputFileTracingIncludes\s*:/s.test(SRC),
    'next.config.mjs debe declarar outputFileTracingIncludes.')
})

test('outputFileTracingIncludes incluye el bin de @sparticuz/chromium para la ruta de generar', () => {
  // Extrae el bloque outputFileTracingIncludes como texto.
  const m = SRC.match(/outputFileTracingIncludes\s*:\s*\{([\s\S]*?)\}\s*,?\s*(?:\/\/|\n\s*})/)
  assert.ok(m, 'No se encontró el bloque outputFileTracingIncludes { ... }.')
  const bloque = m[1]
  // Al menos una clave debe emparejar la ruta de la función y su array
  // debe tener el bin de chromium.
  const emparejaRuta = /(['"])\/api\/carta-pdf\/\[slug\]\/generar\1|(['"])\/api\/carta-pdf\/\*\*\2/.test(bloque)
  assert.ok(emparejaRuta, 'outputFileTracingIncludes debe tener una clave que apunte a /api/carta-pdf/[slug]/generar (o glob /api/carta-pdf/**).')
  const tieneBin = /@sparticuz\/chromium\/bin\/\*\*/.test(bloque)
  assert.ok(tieneBin, 'outputFileTracingIncludes debe listar "./node_modules/@sparticuz/chromium/bin/**/*" (o equivalente glob con /bin/**) para la ruta.')
})

test('outputFileTracingIncludes incluye pdf-parse y pdfjs-dist (parser de rupturas cont.)', () => {
  // fix/carta-pdf-menores: el import dinámico de pdf-parse dentro de
  // cartaPdfServidor.js no es detectado por el NFT automáticamente.
  // Si falta cualquiera de los dos, en Vercel la detección de "(cont.)"
  // falla en runtime y el PDF sale sin las cabeceras repetidas.
  const m = SRC.match(/outputFileTracingIncludes\s*:\s*\{([\s\S]*?)\}\s*,?\s*(?:\/\/|\n\s*})/)
  assert.ok(m, 'No se encontró el bloque outputFileTracingIncludes { ... }.')
  const bloque = m[1]
  assert.ok(/pdf-parse\/\*\*/.test(bloque),
    'outputFileTracingIncludes debe listar "./node_modules/pdf-parse/**/*" para que la ruta pueda parsear el PDF intermedio.')
  assert.ok(/pdfjs-dist\/\*\*/.test(bloque),
    'outputFileTracingIncludes debe listar "./node_modules/pdfjs-dist/**/*" (dependencia interna de pdf-parse).')
})
