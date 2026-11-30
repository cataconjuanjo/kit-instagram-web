/**
 * F4 — Tests estáticos sobre la migración add_carta_pdf_versiones.up.sql.
 *
 * Previene regresiones del tipo "la política RLS referencia una columna
 * que no existe en restaurantes" (bug corregido en el commit siguiente
 * a f2ae19d3: la política usaba restaurantes.user_id, pero esa columna
 * no existe en este proyecto — el dueño se identifica por email).
 *
 * Reglas verificadas:
 *   - El fichero NO contiene referencias a columnas inexistentes de
 *     restaurantes (user_id, owner_id, user, usuario_id) dentro de la
 *     migración activa (ignorando comentarios --).
 *   - Todas las referencias al dueño del restaurante usan el patrón
 *     canónico del proyecto: `r.email = (auth.jwt() ->> 'email'...)`.
 *   - La política SELECT reconoce al admin con el email literal que
 *     usa el resto de políticas (cataconjuanjo@gmail.com) — mismo
 *     mecanismo que add_dashboard_policies.sql.
 *   - La policy se crea con DROP POLICY IF EXISTS … antes del CREATE
 *     (idempotente) y la migración incluye COMPROBACIÓN POSTERIOR con
 *     SELECT sobre pg_policies.
 *
 * Ejecutar: node --test scripts/cartaPdfVersionesMigracion.test.mjs
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MIG_UP = readFileSync(
  path.resolve(__dirname, '..', 'supabase', 'migrations_pendientes', 'add_carta_pdf_versiones.up.sql'),
  'utf8',
)
const MIG_DOWN = readFileSync(
  path.resolve(__dirname, '..', 'supabase', 'migrations_pendientes', 'add_carta_pdf_versiones.down.sql'),
  'utf8',
)

// Quita comentarios -- de línea (NO toca comentarios de bloque, pero este
// SQL no usa /* */). Preserva saltos de línea para números de línea claros.
function sinComentarios(sql) {
  return sql
    .split('\n')
    .map(l => {
      const i = l.indexOf('--')
      return i >= 0 ? l.slice(0, i) : l
    })
    .join('\n')
}

const CODIGO = sinComentarios(MIG_UP)

test('la migración NO referencia user_id en SQL ejecutable', () => {
  // Busca user_id como palabra aislada (evita falsos positivos como "created_by" o "id_usuario").
  const hits = []
  CODIGO.split('\n').forEach((linea, idx) => {
    if (/\buser_id\b/i.test(linea)) hits.push({ linea: idx + 1, texto: linea.trim() })
  })
  assert.deepEqual(
    hits, [],
    `Se encontraron referencias a user_id en SQL ejecutable:\n${hits.map(h => `  línea ${h.linea}: ${h.texto}`).join('\n')}`,
  )
})

test('la migración NO referencia owner_id, usuario_id, user (como palabra)', () => {
  const columnasProhibidas = ['owner_id', 'usuario_id']
  for (const col of columnasProhibidas) {
    const re = new RegExp(`\\b${col}\\b`, 'i')
    assert.ok(!re.test(CODIGO), `La migración menciona ${col} en SQL ejecutable (no existe en restaurantes).`)
  }
  // `user` como palabra aislada (no "created_by" ni "r.email"): tolera
  // 'r.email' pero prohíbe 'r.user' o '.user)'.
  assert.ok(!/\br\.user\b/i.test(CODIGO), 'La migración referencia r.user (restaurantes.user no existe).')
})

test('la policy SELECT usa el patrón canónico email-del-JWT', () => {
  // Debe existir al menos una expresión r.email = (auth.jwt() ->> 'email'...)
  const re = /r\.email\s*=\s*\(auth\.jwt\(\)\s*->>\s*'email'/i
  assert.ok(re.test(CODIGO), 'La policy debe comparar r.email con auth.jwt() ->> \'email\'.')
})

test('la policy reconoce al admin con el email literal cataconjuanjo@gmail.com', () => {
  const re = /cataconjuanjo@gmail\.com/i
  assert.ok(re.test(CODIGO), 'La policy debe permitir al email de admin (mismo mecanismo que add_dashboard_policies.sql).')
})

test('DROP POLICY IF EXISTS precede a CREATE POLICY (idempotencia)', () => {
  const dropIdx = CODIGO.indexOf('DROP POLICY IF EXISTS carta_pdf_versiones_select')
  const createIdx = CODIGO.indexOf('CREATE POLICY carta_pdf_versiones_select')
  assert.ok(dropIdx >= 0, 'Falta DROP POLICY IF EXISTS carta_pdf_versiones_select.')
  assert.ok(createIdx >= 0, 'Falta CREATE POLICY carta_pdf_versiones_select.')
  assert.ok(dropIdx < createIdx, 'DROP POLICY debe ir ANTES del CREATE POLICY para que el .up.sql sea idempotente.')
})

test('CREATE TABLE y CREATE INDEX usan IF NOT EXISTS (idempotencia)', () => {
  assert.ok(/CREATE TABLE IF NOT EXISTS public\.carta_pdf_versiones/.test(CODIGO),
    'CREATE TABLE debe usar IF NOT EXISTS.')
  assert.ok(/CREATE INDEX IF NOT EXISTS carta_pdf_versiones_rest_fecha_idx/.test(CODIGO),
    'CREATE INDEX (fecha) debe usar IF NOT EXISTS.')
  assert.ok(/CREATE INDEX IF NOT EXISTS carta_pdf_versiones_rest_ratelimit_idx/.test(CODIGO),
    'CREATE INDEX (ratelimit) debe usar IF NOT EXISTS.')
})

test('INSERT del bucket usa ON CONFLICT DO NOTHING (idempotencia)', () => {
  assert.ok(/ON CONFLICT \(id\) DO NOTHING/i.test(CODIGO),
    'INSERT storage.buckets debe usar ON CONFLICT DO NOTHING.')
})

test('la migración incluye una COMPROBACIÓN POSTERIOR sobre pg_policies', () => {
  // La comprobación vive en los comentarios pero los validamos sobre MIG_UP
  // (sin filtrar comentarios). Debe mencionar pg_policies y el nombre de
  // la tabla objetivo.
  assert.ok(/pg_policies/i.test(MIG_UP), 'Falta comprobación posterior consultando pg_policies.')
  assert.ok(/carta_pdf_versiones/i.test(MIG_UP), 'La comprobación debe filtrar por tablename carta_pdf_versiones.')
})

test('.down.sql usa IF EXISTS en policy, índices y tabla', () => {
  assert.ok(/DROP POLICY IF EXISTS carta_pdf_versiones_select/i.test(MIG_DOWN),
    '.down.sql debe hacer DROP POLICY IF EXISTS.')
  assert.ok(/DROP INDEX IF EXISTS/i.test(MIG_DOWN), '.down.sql debe hacer DROP INDEX IF EXISTS.')
  assert.ok(/DROP TABLE IF EXISTS public\.carta_pdf_versiones/i.test(MIG_DOWN),
    '.down.sql debe hacer DROP TABLE IF EXISTS.')
})

test('.down.sql solo borra el bucket si está vacío', () => {
  const sinComentariosDown = sinComentarios(MIG_DOWN)
  // El DELETE debe acompañarse de NOT EXISTS sobre storage.objects.
  assert.ok(
    /DELETE FROM storage\.buckets[\s\S]*cartas-pdf[\s\S]*NOT EXISTS[\s\S]*storage\.objects/i.test(sinComentariosDown),
    'El DELETE del bucket debe estar protegido por NOT EXISTS sobre storage.objects (solo si vacío).',
  )
})
