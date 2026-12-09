// Mock en memoria de supabase-js para los tests de scripts/tests-fix-cli.
// Aplica el índice único vino_anada_uidx (vino_id, COALESCE(anada,-1), formato_ml).
// No es un test (no acaba en .test.mjs).
const UNICOS = {
  vino_anada: [r => `${r.vino_id}|${r.anada ?? -1}|${r.formato_ml}`],
}

export function crearMock(seed = {}, { fallos = {} } = {}) {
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
