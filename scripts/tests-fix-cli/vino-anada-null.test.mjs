// Regresión del --apply de Alma (2026-12): "null value in column vino_anada_id
// of relation oferta". Tests con un mock en memoria de supabase-js que aplica
// el índice único vino_anada_uidx (vino_id, COALESCE(anada,-1), formato_ml).
// No tocan Supabase.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const { resolverOCrearAnada, resolverLineasParaOferta } = require(resolve(here, '..', 'lib', 'vinoAnada.js'))
const { planificarLimpieza, ejecutarLimpieza } = require(resolve(here, '..', 'lib', 'limpiezaTarifa.js'))
const cliSrc = readFileSync(resolve(here, '..', 'importar-tarifa.js'), 'utf8').replace(/\r\n/g, '\n')

// ── Mock mínimo de supabase-js ───────────────────────────────────────────────
const UNICOS = {
  vino_anada: [r => `${r.vino_id}|${r.anada ?? -1}|${r.formato_ml}`],
}

function crearMock(seed = {}, { fallos = {} } = {}) {
  const store = new Map(Object.entries(seed).map(([t, filas]) => [t, filas.map(f => ({ ...f }))]))
  const log = []
  let auto = 1

  function from(tabla) {
    const filtros = []
    let modo = 'select'
    let payload = null
    let rango = null
    let orden = null
    const tbl = () => { if (!store.has(tabla)) store.set(tabla, []); return store.get(tabla) }
    const pasa = r => filtros.every(f => f(r))

    function ejecutar() {
      const fallo = fallos[tabla]?.[modo]
      if (fallo) return { data: null, error: fallo }
      if (modo === 'insert') {
        const nuevos = payload.map(r => ({ id: r.id || `${tabla}-${auto++}`, ...r }))
        for (const r of nuevos) {
          for (const clave of (UNICOS[tabla] || [])) {
            if (tbl().some(x => clave(x) === clave(r))) {
              return { data: null, error: { code: '23505', message: `duplicate key value violates unique constraint "${tabla}_uidx"` } }
            }
          }
        }
        tbl().push(...nuevos)
        log.push(['insert', tabla, nuevos.length])
        return { data: nuevos, error: null }
      }
      if (modo === 'delete') {
        const antes = tbl().length
        store.set(tabla, tbl().filter(r => !pasa(r)))
        log.push(['delete', tabla, antes - store.get(tabla).length])
        return { data: null, error: null }
      }
      let m = tbl().filter(pasa)
      if (orden) m = [...m].sort((a, b) => String(a[orden]).localeCompare(String(b[orden])))
      if (rango) m = m.slice(rango[0], rango[1] + 1)
      return { data: m, error: null }
    }

    const q = {
      select() { return q },
      eq(c, v) { filtros.push(r => r[c] === v); return q },
      in(c, vs) { filtros.push(r => vs.includes(r[c])); return q },
      is(c, v) { filtros.push(r => (r[c] ?? null) === v); return q },
      order(c) { orden = c; return q },
      range(a, b) { rango = [a, b]; return q },
      insert(o) { modo = 'insert'; payload = Array.isArray(o) ? o : [o]; return q },
      delete() { modo = 'delete'; return q },
      async maybeSingle() {
        const r = ejecutar()
        if (r.error) return r
        if (r.data.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows' } }
        return { data: r.data[0] || null, error: null }
      },
      async single() {
        const r = ejecutar()
        if (r.error) return r
        return r.data.length ? { data: r.data[0], error: null } : { data: null, error: { message: 'no rows' } }
      },
      then(ok, ko) { return Promise.resolve(ejecutar()).then(ok, ko) },
    }
    return q
  }
  return { from, store, log }
}

// Copia literal de la versión ANTERIOR (antes de este commit) para documentar la causa.
async function resolverOCrearAnadaAnterior(supabase, vinoId, anada, formatoMl) {
  const { data: vaExist } = await supabase
    .from('vino_anada').select('id')
    .eq('vino_id', vinoId)
    .eq('formato_ml', formatoMl)
    .eq('anada', anada ?? -1)  // centinela -1 = sin añada
    .maybeSingle()
  if (vaExist) return vaExist.id

  const { data: vaNew } = await supabase
    .from('vino_anada')
    .insert({ vino_id: vinoId, anada: anada || null, formato_ml: formatoMl })
    .select('id').single()
  return vaNew?.id || null
}

const SA_375 = { id: 'va-sa-375', vino_id: 'v1', anada: null, formato_ml: 375 }

// ── Causa raíz ───────────────────────────────────────────────────────────────

test('causa: la versión anterior devuelve null si ya existe la vino_anada sin añada', async () => {
  const sb = crearMock({ vino_anada: [SA_375] })
  const id = await resolverOCrearAnadaAnterior(sb, 'v1', null, 375)
  assert.equal(id, null, 'reproduce el null que llegó a oferta.vino_anada_id')
})

test('fix: encuentra la vino_anada sin añada existente (IS NULL) sin insertar', async () => {
  const sb = crearMock({ vino_anada: [SA_375] })
  assert.equal(await resolverOCrearAnada(sb, 'v1', null, 375), 'va-sa-375')
  assert.equal(sb.log.filter(l => l[0] === 'insert').length, 0)
})

test('fix: dos líneas del mismo vino sin añada y mismo formato comparten vino_anada', async () => {
  const sb = crearMock({ vino_anada: [] })
  const a = await resolverOCrearAnada(sb, 'v2', null, 1500)
  const b = await resolverOCrearAnada(sb, 'v2', null, 1500)
  assert.ok(a)
  assert.equal(a, b)
  assert.equal(sb.store.get('vino_anada').length, 1)
})

test('fix: con añada y formatos 375/500/1000/1500/3000/6000 crea una por formato y las reutiliza', async () => {
  const sb = crearMock({ vino_anada: [] })
  const mls = [375, 500, 1000, 1500, 3000, 6000]
  const ids = []
  for (const ml of mls) ids.push(await resolverOCrearAnada(sb, 'v3', 2019, ml))
  for (const [i, ml] of mls.entries()) assert.equal(await resolverOCrearAnada(sb, 'v3', 2019, ml), ids[i])
  assert.equal(new Set(ids).size, 6)
})

test('fix: un error de insert distinto de 23505 lanza con el error real de Supabase', async () => {
  const sb = crearMock({ vino_anada: [] }, { fallos: { vino_anada: { insert: { code: '23503', message: 'insert or update violates foreign key constraint', details: 'Key (vino_id)=(vx) is not present' } } } })
  await assert.rejects(() => resolverOCrearAnada(sb, 'vx', 2020, 750), /23503.*foreign key|foreign key.*23503/)
})

// ── Paso 10-pre: nunca una oferta con vino_anada_id null ─────────────────────

test('resolverLineasParaOferta: separa resueltas y fallos; ninguna resuelta sin vinoAnadaId', async () => {
  const e = (codigo, extra = {}) => ({ obj: { codigo_articulo: codigo, nombre_crudo: `Vino ${codigo}`, bodega_cruda: 'B' }, v: { anada: null, ml: 375 }, match: null, ...extra })
  const entradas = [
    e('A1', { match: { vino_anada_id: 'va-existente' } }),
    e('A2'),
    e('A3'),
    e('A4'),
  ]
  const resolver = async ({ obj }) => {
    if (obj.codigo_articulo === 'A2') return 'va-nueva'
    if (obj.codigo_articulo === 'A3') throw new Error('insertando vino_anada (...): duplicate key · code=23505')
    return null
  }
  const { resueltas, fallos } = await resolverLineasParaOferta(entradas, resolver)
  assert.deepEqual(resueltas.map(r => [r.obj.codigo_articulo, r.vinoAnadaId]), [['A1', 'va-existente'], ['A2', 'va-nueva']])
  assert.deepEqual(fallos.map(f => f.codigo_articulo), ['A3', 'A4'])
  assert.deepEqual(Object.keys(fallos[0]).sort(), ['anada', 'bodega', 'codigo_articulo', 'error', 'ml', 'nombre'])
  assert.match(fallos[0].error, /23505/)
  assert.equal(fallos[0].ml, 375)
  assert.equal(fallos[0].anada, null)
})

test('CLI: resuelve vino_anada ANTES de crear la tarifa y aborta si hay fallos', () => {
  const iPre = cliSrc.indexOf('resolverLineasParaOferta(entradasOferta')
  const iTarifa = cliSrc.indexOf(".from('tarifa')\n    .insert(")
  const iLinea = cliSrc.indexOf(".from('linea_cruda').insert(")
  assert.ok(iPre > 0 && iTarifa > 0 && iLinea > 0)
  assert.ok(iPre < iTarifa && iPre < iLinea, '10-pre debe ir antes de insertar tarifa y linea_cruda')
  assert.match(cliSrc.slice(iPre, iTarifa), /fallosVinoAnada\.length[\s\S]*process\.exit\(1\)/)
  assert.doesNotMatch(cliSrc, /\.eq\('anada', anada \?\? -1\)/, 'no debe quedar la búsqueda con centinela -1')
  assert.doesNotMatch(cliSrc, /async function resolverOCrearAnada/, 'debe usar la versión de scripts/lib/vinoAnada.js')
})

// ── Limpieza de tarifa incompleta ────────────────────────────────────────────

const T_NUEVA = 'tar-nueva'
const T_PREV = 'tar-prev'
const CREADA = '2026-12-08T10:00:00.000Z'

function seedAlma(extra = {}) {
  return {
    tarifa: [
      { id: T_PREV, proveedor_id: 'p1', estado: 'publicada', fichero_hash: 'h0', periodo: '2026-06-01', created_at: '2026-06-01T00:00:00Z', publicada_at: '2026-06-01T00:00:00Z' },
      { id: T_NUEVA, proveedor_id: 'p1', estado: 'borrador', fichero_hash: 'h1', periodo: '2026-12-01', created_at: CREADA, publicada_at: null },
    ],
    linea_cruda: [
      { id: 'l1', tarifa_id: T_NUEVA, estado_revision: 'ok', oferta_id: null },
      { id: 'l2', tarifa_id: T_NUEVA, estado_revision: 'ok', oferta_id: null },
      { id: 'l3', tarifa_id: T_NUEVA, estado_revision: 'pendiente_revision', oferta_id: null },
      { id: 'l-prev', tarifa_id: T_PREV, estado_revision: 'ok', oferta_id: 'o-prev' },
    ],
    oferta: [{ id: 'o-prev', tarifa_id: T_PREV, codigo_articulo: 'X', referencia_origen_id: 'pcv-prev' }],
    proveedor_catalogo_vinos: [{ id: 'pcv-prev', nombre: 'Prev', created_at: '2026-06-01T00:00:00Z', favorito: true }],
    vinos: [],
    carta_simulacion: [],
    vino: [{ id: 'v1', nombre: 'Canónico', created_at: CREADA }],
    vino_anada: [{ ...SA_375, created_at: CREADA }],
    ...extra,
  }
}

test('limpieza: caso Alma (borrador, linea_cruda sin ofertas) borra solo lo de la tarifa', async () => {
  const sb = crearMock(seedAlma())
  const plan = await planificarLimpieza(sb, T_NUEVA)
  assert.deepEqual(plan.bloqueos, [])
  assert.equal(plan.lineas.length, 3)
  assert.deepEqual(plan.lineasPorEstado, { ok: 2, pendiente_revision: 1 })
  assert.equal(plan.ofertas.length, 0)
  assert.equal(plan.pcvBorrar.length, 0)

  await ejecutarLimpieza(sb, plan)
  assert.deepEqual(sb.store.get('tarifa').map(t => t.id), [T_PREV])
  assert.deepEqual(sb.store.get('linea_cruda').map(l => l.id), ['l-prev'])
  assert.deepEqual(sb.store.get('oferta').map(o => o.id), ['o-prev'])
  assert.equal(sb.store.get('proveedor_catalogo_vinos').length, 1)
  assert.equal(sb.store.get('vino').length, 1, 'vino no se toca')
  assert.equal(sb.store.get('vino_anada').length, 1, 'vino_anada no se toca')
})

test('limpieza: pcv — borra solo los creados por la carga y que nadie más usa', async () => {
  const despues = '2026-12-08T10:05:00.000Z'
  const sb = crearMock(seedAlma({
    oferta: [
      { id: 'o-prev', tarifa_id: T_PREV, codigo_articulo: 'X', referencia_origen_id: 'pcv-prev' },
      { id: 'o1', tarifa_id: T_NUEVA, codigo_articulo: 'A', referencia_origen_id: 'pcv-nuevo' },
      { id: 'o2', tarifa_id: T_NUEVA, codigo_articulo: 'B', referencia_origen_id: 'pcv-prev' },
      { id: 'o3', tarifa_id: T_NUEVA, codigo_articulo: 'C', referencia_origen_id: 'pcv-fav' },
      { id: 'o4', tarifa_id: T_NUEVA, codigo_articulo: 'D', referencia_origen_id: 'pcv-carta' },
    ],
    proveedor_catalogo_vinos: [
      { id: 'pcv-prev', nombre: 'Prev', created_at: '2026-06-01T00:00:00Z', favorito: false },
      { id: 'pcv-nuevo', nombre: 'Nuevo', created_at: despues, favorito: false },
      { id: 'pcv-fav', nombre: 'Fav', created_at: despues, favorito: true },
      { id: 'pcv-carta', nombre: 'EnCarta', created_at: despues, favorito: false },
    ],
    vinos: [{ id: 'cv1', nombre: 'Carta', restaurante_id: 'r1', oferta_id: null, catalogo_vino_id: 'pcv-carta' }],
  }))
  const plan = await planificarLimpieza(sb, T_NUEVA)
  assert.deepEqual(plan.bloqueos, [])
  assert.deepEqual(plan.pcvBorrar.map(p => p.id), ['pcv-nuevo'])
  const motivos = Object.fromEntries(plan.pcvConservar.map(p => [p.id, p.motivos.join(' | ')]))
  assert.match(motivos['pcv-prev'], /ya existía/)
  assert.match(motivos['pcv-prev'], /otra tarifa/)
  assert.match(motivos['pcv-fav'], /favorito/)
  assert.match(motivos['pcv-carta'], /carta/)

  await ejecutarLimpieza(sb, plan)
  assert.deepEqual(sb.store.get('oferta').map(o => o.id), ['o-prev'])
  assert.deepEqual(sb.store.get('proveedor_catalogo_vinos').map(p => p.id).sort(), ['pcv-carta', 'pcv-fav', 'pcv-prev'])
  assert.equal(sb.store.get('vinos')[0].catalogo_vino_id, 'pcv-carta')
})

test('limpieza: se niega con tarifa publicada o archivada', async () => {
  for (const estado of ['publicada', 'archivada']) {
    const seed = seedAlma()
    seed.tarifa[1] = { ...seed.tarifa[1], estado }
    const sb = crearMock(seed)
    const plan = await planificarLimpieza(sb, T_NUEVA)
    assert.ok(plan.bloqueos.some(b => b.includes(`estado='${estado}'`)))
    await assert.rejects(() => ejecutarLimpieza(sb, plan), /bloqueada/)
    assert.equal(sb.store.get('linea_cruda').length, 4, 'no borra nada')
  }
})

test('limpieza: se niega si una oferta de la tarifa está en una carta (vinos.oferta_id)', async () => {
  const sb = crearMock(seedAlma({
    oferta: [{ id: 'o1', tarifa_id: T_NUEVA, codigo_articulo: 'A', referencia_origen_id: null }],
    vinos: [{ id: 'cv1', nombre: 'Carta', restaurante_id: 'r1', oferta_id: 'o1', catalogo_vino_id: null }],
  }))
  const plan = await planificarLimpieza(sb, T_NUEVA)
  assert.ok(plan.bloqueos.some(b => /vinos\.oferta_id/.test(b)))
  await assert.rejects(() => ejecutarLimpieza(sb, plan), /bloqueada/)
  assert.equal(sb.store.get('oferta').length, 1)
})

test('limpieza: tarifa inexistente queda bloqueada', async () => {
  const plan = await planificarLimpieza(crearMock(seedAlma()), 'no-existe')
  assert.equal(plan.tarifa, null)
  assert.match(plan.bloqueos[0], /No existe/)
})
