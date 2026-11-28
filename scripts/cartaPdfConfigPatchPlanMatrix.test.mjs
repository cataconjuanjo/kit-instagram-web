// Tests de matriz plan → acceso al PATCH de /api/admin/carta-pdf-config.
//
// La lógica de autorización del endpoint es:
//   - esAdmin  → bypass (independiente del plan)
//   - !esAdmin → requiere owner (email coincide) Y editor_carta en el plan
//   - basic / sin suscripción activa → 403
//
// En vez de montar el handler Next + mocks de supabase, probamos la misma
// regla con el helper puro puedeUsarEditorCarta (que es el que llama la
// ruta) y con el email admin. Así garantizamos la matriz sin arrancar
// servidor.
//
// Ejecutar: node --test scripts/cartaPdfConfigPatchPlanMatrix.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { puedeUsarEditorCarta } from '../app/lib/plans.js'

// Reglas exactas copiadas del handler (app/api/admin/carta-pdf-config/route.js):
function autorizarGuardado({ emailUsuario, emailAdmin, emailOwner, restaurante }) {
  const esAdmin = String(emailUsuario).toLowerCase() === String(emailAdmin).toLowerCase()
  if (esAdmin) return { ok: true, via: 'admin' }
  const esOwner = String(emailUsuario).toLowerCase() === String(emailOwner).toLowerCase()
  if (!esOwner) return { ok: false, status: 403, error: 'No autorizado' }
  if (!puedeUsarEditorCarta(restaurante)) {
    return { ok: false, status: 403, error: 'Tu plan no incluye el editor', code: 'PLAN_SIN_EDITOR_CARTA' }
  }
  return { ok: true, via: 'owner' }
}

const ADMIN = 'cataconjuanjo@gmail.com'
const OWNER = 'owner@casa-marisma.com'
const EXTRANJERO = 'random@evil.com'

function r(plan, subscription_status = 'active') { return { plan, subscription_status } }

test('admin SIEMPRE puede guardar (bypass de plan)', () => {
  for (const plan of ['basic', 'pro', 'bodega', 'sumiller', 'premium']) {
    const res = autorizarGuardado({ emailUsuario: ADMIN, emailAdmin: ADMIN, emailOwner: OWNER, restaurante: r(plan) })
    assert.equal(res.ok, true, `admin debe pasar sobre plan=${plan}`)
    assert.equal(res.via, 'admin')
  }
})

test('owner con plan pro/bodega/sumiller/premium: OK', () => {
  for (const plan of ['pro', 'bodega', 'sumiller', 'premium']) {
    const res = autorizarGuardado({ emailUsuario: OWNER, emailAdmin: ADMIN, emailOwner: OWNER, restaurante: r(plan) })
    assert.equal(res.ok, true, `owner con ${plan} debe guardar`)
    assert.equal(res.via, 'owner')
  }
})

test('owner con plan basic: 403 PLAN_SIN_EDITOR_CARTA', () => {
  const res = autorizarGuardado({ emailUsuario: OWNER, emailAdmin: ADMIN, emailOwner: OWNER, restaurante: r('basic') })
  assert.equal(res.ok, false)
  assert.equal(res.status, 403)
  assert.equal(res.code, 'PLAN_SIN_EDITOR_CARTA')
})

test('owner con suscripción cancelled: 403 aunque el plan sea premium', () => {
  const res = autorizarGuardado({ emailUsuario: OWNER, emailAdmin: ADMIN, emailOwner: OWNER, restaurante: r('premium', 'cancelled') })
  assert.equal(res.ok, false)
  assert.equal(res.status, 403)
})

test('extraño (no owner, no admin): 403 No autorizado', () => {
  const res = autorizarGuardado({ emailUsuario: EXTRANJERO, emailAdmin: ADMIN, emailOwner: OWNER, restaurante: r('premium') })
  assert.equal(res.ok, false)
  assert.equal(res.status, 403)
  assert.equal(res.error, 'No autorizado')
})

test('trialing es acceso válido (suscripción activa en trial)', () => {
  const res = autorizarGuardado({ emailUsuario: OWNER, emailAdmin: ADMIN, emailOwner: OWNER, restaurante: r('pro', 'trialing') })
  assert.equal(res.ok, true)
})

test('matriz completa', () => {
  const casos = [
    // [plan,        status,        emailUsuario,   esperado]
    ['basic',       'active',      OWNER,          false],
    ['basic',       'active',      ADMIN,          true],
    ['pro',         'active',      OWNER,          true],
    ['bodega',      'active',      OWNER,          true],
    ['sumiller',    'active',      OWNER,          true],
    ['premium',     'active',      OWNER,          true],
    ['pro',         'cancelled',   OWNER,          false],
    ['pro',         'cancelled',   ADMIN,          true],
    ['premium',     'past_due',    OWNER,          false],
  ]
  for (const [plan, status, email, esperado] of casos) {
    const res = autorizarGuardado({ emailUsuario: email, emailAdmin: ADMIN, emailOwner: OWNER, restaurante: r(plan, status) })
    assert.equal(res.ok, esperado, `plan=${plan} status=${status} user=${email === ADMIN ? 'admin' : 'owner'} debe devolver ok=${esperado}`)
  }
})
