// Tests del guard de la PÁGINA /dashboard/simulador-carta.
//
// La página usa <FeatureGate feature=...> y DashboardShell sidebar usa
// el campo `feature: ...` en la entrada del simulador. Este test
// comprueba, leyendo los ficheros, que ambos apuntan a `editor_carta`
// (no a catalogo_consultor, que era el bug: planes pro/bodega/sumiller
// con APIs ya abiertas seguían viendo "Esta pantalla no está incluida").
//
// Verifica además, con la matriz puedeUsar(), que:
//   - basic → bloqueado
//   - pro/bodega/sumiller/premium → acceso
//
// Ejecutar: node --test scripts/simuladorCartaPageGate.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { puedeUsar, puedeUsarEditorCarta } from '../app/lib/plans.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const leer = (ruta) => readFileSync(resolve(root, ruta), 'utf8')

test('FeatureGate de /dashboard/simulador-carta usa editor_carta', () => {
  const src = leer('app/dashboard/simulador-carta/page.js')
  assert.ok(
    /<FeatureGate[^>]*feature=["']editor_carta["']/.test(src),
    'La página debe envolverse en <FeatureGate feature="editor_carta">'
  )
  assert.ok(
    !/<FeatureGate[^>]*feature=["']catalogo_consultor["']/.test(src),
    'No debe exigir catalogo_consultor (regresión F1)'
  )
})

test('DashboardShell sidebar: entrada Simulador exige editor_carta', () => {
  const src = leer('app/dashboard/DashboardShell.js')
  // Buscar la línea con href="/dashboard/simulador-carta" y verificar feature
  const m = src.match(/href:\s*'\/dashboard\/simulador-carta'[^}]*feature:\s*'([^']+)'/)
  assert.ok(m, 'La entrada del Simulador debe declarar `feature`')
  assert.equal(m[1], 'editor_carta', 'El sidebar debe exigir editor_carta')
})

// ── Matriz plan → acceso a la página ─────────────────────────────────
const r = (plan, subscription_status = 'active') => ({ plan, subscription_status })

test('basic: NO accede al simulador-carta (muestra bloqueo)', () => {
  assert.equal(puedeUsarEditorCarta(r('basic')), false)
  assert.equal(puedeUsar(r('basic'), 'editor_carta'), false)
})

test('pro/bodega/sumiller/premium: SÍ acceden al simulador-carta', () => {
  for (const plan of ['pro', 'bodega', 'sumiller', 'premium']) {
    assert.equal(puedeUsarEditorCarta(r(plan)), true, `${plan} debe acceder`)
    assert.equal(puedeUsar(r(plan), 'editor_carta'), true, `${plan} debe acceder (puedeUsar directo)`)
  }
})

test('suscripción no activa bloquea aunque el plan tenga editor_carta', () => {
  assert.equal(puedeUsarEditorCarta({ plan: 'pro', subscription_status: 'cancelled' }), false)
  assert.equal(puedeUsarEditorCarta({ plan: 'premium', subscription_status: 'past_due' }), false)
})

// ── Defensa en profundidad: la UI del catálogo privado sigue oculta
// para planes sin catalogo_consultor (el gate lo computa el propio
// componente usando `tieneCatalogoConsultor`).
test('la UI del catálogo privado se ancla en tieneCatalogoConsultor', () => {
  const src = leer('app/dashboard/simulador-carta/page.js')
  assert.ok(
    src.includes('tieneCatalogoConsultor'),
    'El componente debe exponer un flag derivado para ocultar añadir/sugerir/sustituir'
  )
  // Y los 3 botones del catálogo privado deben envolverse en el flag.
  assert.ok(src.includes('tieneCatalogoConsultor && '), 'Los botones del catálogo se ocultan si no hay feature')
})
