/**
 * F4 — Unit tests para el endpoint POST /api/carta-pdf/[slug]/generar
 * y sus helpers (sin arrancar Chromium real: se mockea).
 *
 * Cubre:
 *   - Validación de `lang` (es|en; otro = es).
 *   - Matriz auth/plan (admin bypass, owner con editor_carta, plan sin
 *     editor_carta → 403, otro restaurante → 403).
 *   - Rate limit: cuenta en DB (10/h, 40/día), 429 con código correcto,
 *     fallback a memoria cuando tabla no existe.
 *   - Poda: deja N=20 más recientes, borra sobrantes.
 *   - Pertenencia de versión al restaurante (id de otro restaurante → NO_ENCONTRADA).
 *   - Degradación: tabla no aplicada → upload/save devuelven codigo
 *     TABLA_PENDIENTE sin tirar la petición.
 *   - Lock en memoria (mismo restaurante concurrente → ok:false).
 *
 * Ejecutar: node --test scripts/cartaPdfServidor.test.mjs
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  adquirirLockGeneracion,
  liberarLockGeneracion,
  comprobarRateLimit,
  registrarIntentoRateLimitEnMemoria,
} from '../app/lib/cartaPdfServidor.js'
import {
  guardarVersion,
  listarVersiones,
  obtenerUrlFirmadaVersion,
  borrarVersion,
  podarVersiones,
  LIMITE_VERSIONES_POR_RESTAURANTE,
  deriveFilename,
} from '../app/lib/cartaPdfVersiones.js'
import { puedeUsarEditorCarta } from '../app/lib/plans.js'

// Regla de auth/plan idéntica a la del endpoint (mismo esquema que el
// test de cartaPdfConfigPatchPlanMatrix): simulada para no montar
// supabase ni auth.
function autorizarGenerar({ emailUsuario, emailAdmin, emailOwner, restaurante }) {
  const esAdmin = String(emailUsuario).toLowerCase() === String(emailAdmin).toLowerCase()
  if (esAdmin) return { ok: true, via: 'admin' }
  const esOwner = String(emailUsuario).toLowerCase() === String(emailOwner).toLowerCase()
  if (!esOwner) return { ok: false, status: 403, error: 'No autorizado' }
  if (!puedeUsarEditorCarta(restaurante)) {
    return { ok: false, status: 403, code: 'PLAN_SIN_EDITOR_CARTA' }
  }
  return { ok: true, via: 'owner' }
}

// Lang se valida en la route con este esquema:
function validarLang(input) {
  const v = String(input || '').toLowerCase().trim()
  return (v === 'es' || v === 'en') ? v : 'es'
}

const ADMIN = 'cataconjuanjo@gmail.com'
const OWNER = 'owner@casa-marisma.com'
const EXTRANJERO = 'otro@evil.com'

test('validación de lang: es|en se respetan; otros → es', () => {
  assert.equal(validarLang('es'), 'es')
  assert.equal(validarLang('en'), 'en')
  assert.equal(validarLang('EN'), 'en')
  assert.equal(validarLang(' en '), 'en')
  for (const bad of [null, undefined, '', 'fr', 'xx', 'español', 42]) {
    assert.equal(validarLang(bad), 'es', `${JSON.stringify(bad)} debe caer a 'es'`)
  }
})

test('auth/plan — admin bypass sobre cualquier plan', () => {
  for (const plan of ['basic', 'pro', 'bodega', 'sumiller', 'premium']) {
    const res = autorizarGenerar({ emailUsuario: ADMIN, emailAdmin: ADMIN, emailOwner: OWNER, restaurante: { plan, subscription_status: 'active' } })
    assert.equal(res.ok, true, `admin debe pasar sobre ${plan}`)
  }
})

test('auth/plan — owner con editor_carta OK, basic 403 PLAN_SIN_EDITOR_CARTA', () => {
  for (const plan of ['pro', 'bodega', 'sumiller', 'premium']) {
    const res = autorizarGenerar({ emailUsuario: OWNER, emailAdmin: ADMIN, emailOwner: OWNER, restaurante: { plan, subscription_status: 'active' } })
    assert.equal(res.ok, true, `${plan} debe pasar`)
  }
  const basic = autorizarGenerar({ emailUsuario: OWNER, emailAdmin: ADMIN, emailOwner: OWNER, restaurante: { plan: 'basic', subscription_status: 'active' } })
  assert.equal(basic.ok, false)
  assert.equal(basic.code, 'PLAN_SIN_EDITOR_CARTA')
})

test('auth/plan — usuario de otro restaurante: 403 "No autorizado"', () => {
  const res = autorizarGenerar({ emailUsuario: EXTRANJERO, emailAdmin: ADMIN, emailOwner: OWNER, restaurante: { plan: 'premium', subscription_status: 'active' } })
  assert.equal(res.ok, false)
  assert.equal(res.status, 403)
  assert.equal(res.error, 'No autorizado')
})

test('lock en memoria: segundo intento concurrente falla', () => {
  const rid = 'test-rest-1-' + Math.random()
  const a = adquirirLockGeneracion(rid, 5000)
  assert.equal(a.ok, true)
  const b = adquirirLockGeneracion(rid, 5000)
  assert.equal(b.ok, false)
  assert.ok(b.expiraEn > 0)
  liberarLockGeneracion(rid)
  const c = adquirirLockGeneracion(rid, 5000)
  assert.equal(c.ok, true)
  liberarLockGeneracion(rid)
})

test('rate limit — bajo 10/h: ok; a partir de 10 en la última hora: RATE_LIMIT_HORA', async () => {
  // Mock de supabaseAdmin: cada llamada al select devuelve el count
  // configurable. Usamos un closure que el mock resuelve.
  const mock = (countHora, countDia) => ({
    from(tabla) {
      assert.equal(tabla, 'carta_pdf_versiones')
      return {
        select() { return this },
        eq() { return this },
        gte(_col, fecha) {
          this._fecha = fecha
          return Promise.resolve({ count: fecha === this._lastFecha ? countDia : countHora, error: null, data: null }).finally(() => { this._lastFecha = fecha })
        },
      }
    },
  })
  // Versión más sencilla: el counter vive FUERA de from() para que
  // dos invocaciones de from() (una por cada Promise.all) compartan el
  // índice (hora en la 1ª, día en la 2ª).
  const builder = (hc, dc) => {
    let i = 0
    return {
      from: () => ({
        select: function() { return this },
        eq: function() { return this },
        gte: function() {
          i++
          return Promise.resolve(i === 1 ? { count: hc, error: null } : { count: dc, error: null })
        },
      }),
    }
  }

  const ok = await comprobarRateLimit(builder(5, 20), 'rest-rl-1')
  assert.equal(ok.ok, true)

  const hora = await comprobarRateLimit(builder(10, 10), 'rest-rl-2')
  assert.equal(hora.ok, false)
  assert.equal(hora.codigo, 'RATE_LIMIT_HORA')

  const dia = await comprobarRateLimit(builder(5, 40), 'rest-rl-3')
  assert.equal(dia.ok, false)
  assert.equal(dia.codigo, 'RATE_LIMIT_DIA')
})

test('rate limit — tabla no existe (42P01): degrada a memoria', async () => {
  const builderSinTabla = () => ({
    from: () => ({
      select: function() { return this },
      eq: function() { return this },
      gte: () => Promise.resolve({ count: null, error: { code: '42P01', message: 'relation does not exist' } }),
    }),
  })
  const r1 = await comprobarRateLimit(builderSinTabla(), 'rest-degradado')
  assert.equal(r1.ok, true)
  assert.equal(r1.soft, true)
})

test('rate limit — soft en memoria: 10 intentos en una hora bloquean', async () => {
  const builderSinTabla = () => ({
    from: () => ({
      select: function() { return this },
      eq: function() { return this },
      gte: () => Promise.resolve({ count: null, error: { code: '42P01', message: 'relation does not exist' } }),
    }),
  })
  const rid = 'rest-rl-soft-' + Math.random()
  for (let i = 0; i < 10; i++) {
    const r = await comprobarRateLimit(builderSinTabla(), rid)
    assert.equal(r.ok, true, `intento ${i + 1} debe pasar`)
    registrarIntentoRateLimitEnMemoria(rid)
  }
  const r11 = await comprobarRateLimit(builderSinTabla(), rid)
  assert.equal(r11.ok, false)
  assert.equal(r11.codigo, 'RATE_LIMIT_HORA')
})

test('poda — devuelve ok sin borrar si hay <= 20 versiones', async () => {
  const filas = Array.from({ length: 10 }, (_, i) => ({ id: `v${i}`, storage_path: `p${i}`, created_at: new Date(Date.now() - i * 1000).toISOString() }))
  const mock = {
    from: () => ({
      select: function() { return this },
      eq: function() { return this },
      order: function() { return Promise.resolve({ data: filas, error: null }) },
      delete: function() { return { in: () => Promise.resolve({ error: null }) } },
    }),
    storage: { from: () => ({ remove: () => Promise.resolve({ data: null, error: null }) }) },
  }
  const res = await podarVersiones(mock, 'rest-x')
  assert.equal(res.ok, true)
  assert.equal(res.borradas, 0)
})

test('poda — borra sobrantes cuando hay > 20', async () => {
  const filas = Array.from({ length: 25 }, (_, i) => ({ id: `v${i}`, storage_path: `p${i}`, created_at: new Date(Date.now() - i * 1000).toISOString() }))
  let borradasIds = null
  const mock = {
    from: () => ({
      select: function() { return this },
      eq: function() { return this },
      order: function() { return Promise.resolve({ data: filas, error: null }) },
      delete: function() {
        return { in: (_col, ids) => { borradasIds = ids; return Promise.resolve({ error: null }) } }
      },
    }),
    storage: { from: () => ({ remove: () => Promise.resolve({ data: null, error: null }) }) },
  }
  const res = await podarVersiones(mock, 'rest-y', LIMITE_VERSIONES_POR_RESTAURANTE)
  assert.equal(res.ok, true)
  assert.equal(res.borradas, 5)
  assert.equal(borradasIds.length, 5)
  // Deben ser los MÁS ANTIGUOS (ordenadas DESC → sobrantes a partir del índice 20).
  assert.deepEqual(borradasIds, ['v20', 'v21', 'v22', 'v23', 'v24'])
})

test('pertenencia — versión de OTRO restaurante: devuelve NO_ENCONTRADA (sin filtrar que existe)', async () => {
  const mock = {
    from: () => ({
      select: function() { return this },
      eq: function() { return this },
      maybeSingle: function() {
        return Promise.resolve({
          data: { id: 'v1', restaurante_id: 'OTRO-REST', storage_path: 'x/y.pdf', idioma: 'es', plantilla: null, paginas: 2, bytes: 123, created_at: new Date().toISOString(), nota: null, opciones_snapshot: {} },
          error: null,
        })
      },
    }),
    storage: { from: () => ({ createSignedUrl: () => Promise.resolve({ data: { signedUrl: 'http://x' }, error: null }) }) },
  }
  const res = await obtenerUrlFirmadaVersion(mock, 'RESTAURANTE-PROPIO', 'v1')
  assert.equal(res.ok, false)
  assert.equal(res.codigo, 'NO_ENCONTRADA')
})

test('degradación — tabla no existe en listado: TABLA_PENDIENTE con lista vacía', async () => {
  const mock = {
    from: () => ({
      select: function() { return this },
      eq: function() { return this },
      order: function() { return this },
      limit: function() { return Promise.resolve({ data: null, error: { code: '42P01', message: 'relation does not exist' } }) },
    }),
  }
  const res = await listarVersiones(mock, 'rest-x')
  assert.equal(res.ok, false)
  assert.equal(res.codigo, 'TABLA_PENDIENTE')
  assert.deepEqual(res.versiones, [])
})

test('degradación — guardarVersion devuelve TABLA_PENDIENTE si insert devuelve 42P01', async () => {
  const removed = []
  const mock = {
    from: () => ({
      insert: function() { return this },
      select: function() { return this },
      single: function() {
        return Promise.resolve({ data: null, error: { code: '42P01', message: 'relation does not exist' } })
      },
    }),
    storage: {
      from: () => ({
        upload: () => Promise.resolve({ data: { path: 'x/y.pdf' }, error: null }),
        remove: (paths) => { removed.push(...paths); return Promise.resolve({ error: null }) },
      }),
    },
  }
  const res = await guardarVersion(mock, {
    restauranteId: 'r1', slug: 'casa-marisma', idioma: 'es', plantilla: null,
    opcionesSnapshot: {}, pdfBuffer: Buffer.from('fake-pdf-bytes'), paginas: 2,
  })
  assert.equal(res.ok, false)
  assert.equal(res.codigo, 'TABLA_PENDIENTE')
  // Deshace la subida si no se guarda la fila.
  assert.equal(removed.length, 1)
})

test('deriveFilename: carta-<slug>[-en]-<YYYYMMDD>.pdf', () => {
  const r1 = deriveFilename({ storage_path: 'casa-marisma/2026-11-30/abc.pdf', idioma: 'es', created_at: '2026-11-30T12:00:00Z' })
  assert.equal(r1, 'casa-marisma-20261130.pdf')
  const r2 = deriveFilename({ storage_path: 'casa-marisma/2026-11-30/abc.pdf', idioma: 'en', created_at: '2026-11-30T12:00:00Z' })
  assert.equal(r2, 'casa-marisma-en-20261130.pdf')
})

test('borrarVersion — pertenencia: id de OTRO restaurante no borra', async () => {
  const mock = {
    from: () => ({
      select: function() { return this },
      eq: function() { return this },
      maybeSingle: function() {
        return Promise.resolve({ data: { id: 'v1', restaurante_id: 'OTRO', storage_path: 'x' }, error: null })
      },
      delete: function() {
        return { eq: function() { return { eq: () => Promise.resolve({ error: null }) } } }
      },
    }),
    storage: { from: () => ({ remove: () => Promise.resolve({ error: null }) }) },
  }
  const res = await borrarVersion(mock, 'MIO', 'v1')
  assert.equal(res.ok, false)
  assert.equal(res.codigo, 'NO_ENCONTRADA')
})
