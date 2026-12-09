/**
 * importar-tarifa.js
 * Ingesta de tarifas versionada con diff previo a publicar.
 *
 * Uso:
 *   node scripts/importar-tarifa.js --proveedor <uuid> --fichero <ruta.json> [--periodo YYYY-MM-DD] [--apply]
 *   node scripts/importar-tarifa.js --proveedor <uuid> --fichero <ruta.json> --pdf <ruta.pdf> --apply
 *
 * Por defecto opera en --dry-run: calcula el diff e imprime el informe sin escribir nada.
 * Con --apply: crea la tarifa en DB, inserta linea_cruda, crea ofertas nuevas, archiva la
 * anterior, mantiene proveedor_catalogo_vinos (pcv) y rellena oferta.referencia_origen_id.
 *
 * Formato de entrada:
 *   a) Array JSON de líneas (formato histórico, compatible).
 *   b) Objeto { pdf_sha256, pdf_origen, vinos: [...] } producido por scripts/pdf-a-json.js.
 *      Si llega esta forma, el campo pdf_sha256 se usa para idempotencia
 *      (tarifa.fichero_hash) y el pdf_origen rellena tarifa.fichero_origen.
 *
 * Prerrequisitos:
 *   - Las bodegas que aparezcan en el fichero deben existir en la tabla `bodega`.
 *     Si no, la línea queda como `pendiente_mapeo` y NO se crea oferta ni vino
 *     canónico. El dry-run lista las bodegas no reconocidas y propone el SQL
 *     idempotente para insertarlas.
 *
 * Qué toca --apply en la BD (resumen):
 *   - `tarifa`:            crea una nueva en 'borrador' → 'publicada', archiva
 *                          la anterior si existía.
 *   - `linea_cruda`:       una fila por línea del fichero (incluye pendientes).
 *   - `vino`, `bodega`, `vino_anada`: resuelve o crea los canónicos.
 *   - `oferta`:            crea una por línea procesable.  Después enlaza
 *                          `oferta.referencia_origen_id` al pcv resuelto.
 *   - `proveedor_catalogo_vinos`: UPSERT por `(proveedor_id, referencia)` o,
 *                          en su defecto, por `claveDura(nombre, bodega, formato_ml, anada)`.
 *                          El update conserva campos de usuario (favorito,
 *                          notas, pvp_recomendado, pvp_copa, motivo, ambito).
 *
 * Orden de pasos sugerido:
 *   1. `node scripts/importar-tarifa.js --proveedor <uuid> --fichero <ruta.json>` (dry-run)
 *   2. Revisar sección BODEGAS NO RECONOCIDAS; si hay, ejecutar el SQL sugerido.
 *   3. Re-ejecutar dry-run para confirmar que ya no hay bodegas fuera.
 *   4. `--apply` (añadiendo `--pdf <ruta.pdf>` si procede).
 */

'use strict'

const { createClient } = require('@supabase/supabase-js')
const fs     = require('fs')
const path   = require('path')
const crypto = require('crypto')
const { fetchPaginado } = require('./lib/paginadoSupabase')
const { resolverPcv } = require('./lib/upsertPcv')
const { cargarDecisiones, aplicarDecisionesDedup, claveDecision } = require('./lib/decisionesDedup')
const { clasificarAltaDedup } = require('./lib/dedupAltas')
const { resolverOCrearAnada, resolverLineasParaOferta, errorSupabase } = require('./lib/vinoAnada')

try { process.loadEnvFile(path.join(__dirname, '..', '.env.local')) } catch {}

// ── Helpers ───────────────────────────────────────────────────────────────────

function normalizar(str) {
  return String(str || '').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim()
}

function formatoAMl(str) {
  if (!str) return null
  const s = String(str).toLowerCase().replace(/\s/g, '').replace(',', '.')
  const named = {
    'media': 375, 'mediabotella': 375, 'halfbottle': 375,
    'botella': 750, 'normal': 750, 'estandar': 750, 'standard': 750,
    'magnum': 1500, '2botella': 1500,
    'jeroboam': 3000, 'doblmagnum': 3000, 'doblemagnum': 3000,
    'rehoboam': 4500,
    'imperial': 6000, 'mathusalem': 6000, 'methuselah': 6000,
    'salmanazar': 9000, 'balthazar': 12000, 'nebuchadnezzar': 15000,
  }
  const norm = normalizar(str).replace(/ /g, '')
  if (named[norm]) return named[norm]

  let m
  if ((m = s.match(/^(\d+(?:\.\d+)?)ml$/)))    return Math.round(parseFloat(m[1]))
  if ((m = s.match(/^(\d+(?:\.\d+)?)cl$/)))    return Math.round(parseFloat(m[1]) * 10)
  if ((m = s.match(/^(\d+(?:\.\d+)?)l$/)))     return Math.round(parseFloat(m[1]) * 1000)
  if ((m = s.match(/^(\d+(?:\.\d+)?)litros?$/))) return Math.round(parseFloat(m[1]) * 1000)
  if ((m = s.match(/^(\d+(?:\.\d+)?)$/))) {
    const n = parseFloat(m[1])
    if (n <= 0) return null
    if (n < 10) return Math.round(n * 1000)     // asumir litros
    if (n < 200) return Math.round(n * 10)      // asumir cl
    return Math.round(n)                         // asumir ml
  }
  return null
}

function validarAnada(raw) {
  if (raw === null || raw === undefined || raw === '' || raw === 'S/A' || raw === 'SV') {
    return { ok: true, valor: null }
  }
  const s = String(raw).trim()
  if (/^\d{4}$/.test(s)) {
    const y = parseInt(s, 10)
    if (y >= 1900 && y <= 2099) return { ok: true, valor: y }
  }
  return { ok: false, error: `Añada inválida: "${raw}"` }
}

function claveDura(nombre, bodega, formatoMl, anada) {
  return `${normalizar(nombre)}|${normalizar(bodega)}|${formatoMl}|${anada ?? 'sv'}`
}

function simJaccard(a, b) {
  const wa = new Set(normalizar(a).split(' ').filter(w => w.length > 2))
  const wb = new Set(normalizar(b).split(' ').filter(w => w.length > 2))
  if (!wa.size || !wb.size) return 0
  let inter = 0; for (const w of wa) if (wb.has(w)) inter++
  return inter / (wa.size + wb.size - inter)
}

function pct(nuevo, anterior) {
  if (!anterior) return null
  return Math.round(((nuevo - anterior) / anterior) * 100)
}

function eur(n) { return `${Number(n).toFixed(2)}€` }

function sep(ch = '─', n = 70) { return ch.repeat(n) }

// ── Validación de una línea ────────────────────────────────────────────────────

function validarLinea(obj, idx, codigosVistos, zonasSet) {
  const errores = []

  if (!obj.codigo_articulo) errores.push('codigo_articulo obligatorio')
  else if (codigosVistos.has(obj.codigo_articulo)) errores.push(`codigo_articulo duplicado: ${obj.codigo_articulo}`)
  else codigosVistos.add(obj.codigo_articulo)

  if (!obj.nombre_crudo) errores.push('nombre_crudo obligatorio')

  const coste = Number(obj.coste)
  if (!obj.coste && obj.coste !== 0) errores.push('coste obligatorio')
  else if (isNaN(coste) || coste <= 0 || coste >= 2000) errores.push(`coste fuera de rango: ${obj.coste}`)

  const ml = formatoAMl(obj.formato_crudo)
  if (!obj.formato_crudo) errores.push('formato_crudo obligatorio')
  else if (!ml) errores.push(`formato no convertible a ml: "${obj.formato_crudo}"`)

  const anadaResult = validarAnada(obj.anada)
  if (!anadaResult.ok) errores.push(anadaResult.error)

  const tiposValidos = ['tinto', 'blanco', 'rosado', 'espumoso', 'dulce', 'generoso', 'otros']
  if (obj.tipo && !tiposValidos.includes(obj.tipo)) errores.push(`tipo inválido: "${obj.tipo}"`)

  const zonaReconocida = !obj.zona_cruda || zonasSet.has(normalizar(obj.zona_cruda))

  return {
    ok: errores.length === 0,
    pendienteMapeo: errores.length === 0 && !zonaReconocida,
    errores,
    ml,
    anada: anadaResult.valor,
    coste,
    linea: idx + 1,
  }
}

// ── Crear vino canónico para una alta (--apply) ────────────────────────────────

async function resolverOCrearVinoAnada(supabase, nombreCrudo, bodegaCruda, anada, formatoMl) {
  const nombreNorm = normalizar(nombreCrudo)
  const bodegaNorm = normalizar(bodegaCruda)

  // Bodega
  // Bloque A3: el ILIKE directo contra 'nombre' no matchea cuando la tabla
  // guarda la bodega con tildes y el crudo viene sin acentos (o viceversa),
  // y creaba bodegas duplicadas. Aplicamos el mismo normalizador que usa el
  // dedup del paso 7b: cargar bodegas del proveedor y filtrar en memoria.
  let bodegaId = null
  if (bodegaNorm) {
    const todas = await fetchPaginado(
      'bodega (resolverOCrearVinoAnada)',
      (desde, limite) => supabase
        .from('bodega').select('id, nombre')
        .order('id')
        .range(desde, desde + limite - 1),
    )
    const bdExist = (todas || []).find(b => normalizar(b.nombre) === bodegaNorm) || null
    if (bdExist) {
      bodegaId = bdExist.id
    } else {
      const { data: bdNew, error: bdErr } = await supabase
        .from('bodega').insert({ nombre: bodegaCruda }).select('id').single()
      if (bdErr) throw new Error(`insertando bodega "${bodegaCruda}": ${errorSupabase(bdErr)}`)
      bodegaId = bdNew?.id || null
    }
  }

  // Vino
  let vinoId = null
  const vinoQ = supabase.from('vino').select('id').eq('nombre_norm', nombreNorm)
  if (bodegaId) vinoQ.eq('bodega_id', bodegaId)
  const { data: vinoExist, error: vinoErr } = await vinoQ.maybeSingle()
  if (vinoErr) throw new Error(`buscando vino "${nombreCrudo}" (bodega_id=${bodegaId || 'null'}): ${errorSupabase(vinoErr)}`)
  if (vinoExist) {
    vinoId = vinoExist.id
  } else {
    const { data: vinoNew, error: vinoInsErr } = await supabase
      .from('vino')
      .insert({ nombre: nombreCrudo, bodega_id: bodegaId || null })
      .select('id').single()
    if (vinoInsErr) throw new Error(`insertando vino "${nombreCrudo}": ${errorSupabase(vinoInsErr)}`)
    vinoId = vinoNew?.id || null
  }
  if (!vinoId) throw new Error(`No se pudo crear el vino: "${nombreCrudo}"`)

  // Vino_anada: scripts/lib/vinoAnada.js (también lo usa --decisiones-dedup "enlazar").
  return resolverOCrearAnada(supabase, vinoId, anada, formatoMl)
}

// ── Informe de impacto ─────────────────────────────────────────────────────────

function imprimirInforme({ proveedor, periodo, modo, altas, dedupPendientes, bajas, cambios, pendientes, cartaImpacto, previsionPcv, bodegasNoReconocidas, decisionesDedup }) {
  const LINE = sep('═')
  const fav = item => item.esFavorito ? '  ★ FAVORITO ' : '  • '

  console.log(`\n${LINE}`)
  console.log(`INFORME DE IMPACTO — ${proveedor.nombre}`)
  console.log(`Período: ${periodo}  ·  Generado: ${new Date().toISOString().slice(0,19).replace('T',' ')}  ·  Modo: ${modo}`)
  console.log(LINE)

  // ALTAS
  const altasReutilizan = altas.filter(a => a.vinoExistente).length
  console.log(`\nALTAS — ${altas.length} referencia${altas.length !== 1 ? 's' : ''} nueva${altas.length !== 1 ? 's' : ''} (${altasReutilizan} reutiliza${altasReutilizan !== 1 ? 'n' : ''} un vino canónico existente)`)
  console.log(sep())
  if (altas.length === 0) {
    console.log('  (ninguna)')
  } else {
    for (const a of altas) {
      const anada = a.anada ? ` ${a.anada}` : ''
      const reutiliza = a.vinoExistente ? `  → reutiliza vino ${a.vinoExistente.id}` : ''
      console.log(`${fav(a)}${a.nombre_crudo} (${a.bodega_cruda || 'sin bodega'}${anada}) — ${a.formato_crudo}  ${eur(a.coste)}${reutiliza}`)
    }
  }

  // ALTAS PENDIENTES DEDUP
  const dedupSimilitud = dedupPendientes.filter(d => d.razon === 'similitud')
  const dedupBodega    = dedupPendientes.filter(d => d.razon === 'bodega_no_reconocida')
  console.log(`\nALTAS PENDIENTES DEDUP — ${dedupSimilitud.length} (similares a un vino existente sin coincidencia exacta única de nombre — revisar antes de publicar)`)
  console.log(sep())
  if (dedupSimilitud.length === 0) {
    console.log('  (ninguna)')
  } else {
    for (const a of dedupSimilitud) {
      console.log(`  • ${a.nombre_crudo} (${a.bodega_cruda || 'sin bodega'}) — similar a: ${a.similares.join(', ')}`)
    }
  }

  // DECISIONES DEDUP (--decisiones-dedup)
  if (decisionesDedup) {
    const totalLineas = decisionesDedup.filas.reduce((s, f) => s + f.lineas, 0)
    console.log(`\nDECISIONES DEDUP — ${decisionesDedup.filas.length} decisión${decisionesDedup.filas.length !== 1 ? 'es' : ''} · ${totalLineas} línea${totalLineas !== 1 ? 's' : ''} afectada${totalLineas !== 1 ? 's' : ''}`)
    console.log(sep())
    for (const f of decisionesDedup.filas) {
      const destino = f.accion === 'enlazar'
        ? (f.vino_id ? `vino ${f.vino_id} "${f.vino_nombre}"${f.criterio === 'contiene' ? ' [por "contiene"]' : ''}` : `"${f.vino_existente}" (sin resolver)`)
        : 'vino nuevo'
      const aviso = f.lineas === 0 ? '  ⚠ no coincide con ninguna alta pendiente de dedup' : ''
      console.log(`  • ${f.nombre_crudo} · ${f.bodega_cruda || 'sin bodega'} · ${f.accion} · ${destino} · ${f.lineas} línea${f.lineas !== 1 ? 's' : ''}${aviso}`)
    }
    console.log(`  Pendientes de dedup sin decisión: ${decisionesDedup.sinDecision}`)
  }

  // BAJAS
  console.log(`\nBAJAS — ${bajas.length} referencia${bajas.length !== 1 ? 's' : ''} descatalogada${bajas.length !== 1 ? 's' : ''}`)
  console.log(sep())
  if (bajas.length === 0) {
    console.log('  (ninguna)')
  } else {
    for (const b of bajas) {
      const anada = b.anada ? ` ${b.anada}` : ''
      console.log(`${fav(b)}${b.nombre} (${b.bodega || 'sin bodega'}${anada}) — era ${eur(b.coste)}`)
      if (b.alternativa) {
        console.log(`             Alternativa: ${b.alternativa.nombre} en ${b.alternativa.proveedor} a ${eur(b.alternativa.coste)}`)
      }
    }
  }

  // CAMBIOS DE PRECIO
  const subidasFav  = cambios.filter(c => c.tipo === 'precio' && c.esFavorito && c.delta > 0)
  const alertas15   = cambios.filter(c => c.tipo === 'precio' && Math.abs(c.delta) > 15)
  console.log(`\nCAMBIOS DE PRECIO — ${cambios.filter(c => c.tipo === 'precio').length} referencia${cambios.filter(c=>c.tipo==='precio').length!==1?'s':''}`)
  if (alertas15.length) console.log(`  ⚠  ${alertas15.length} con variación superior al 15%`)
  console.log(sep())
  const precioCambios = cambios.filter(c => c.tipo === 'precio')
  if (precioCambios.length === 0) {
    console.log('  (ninguno)')
  } else {
    for (const c of precioCambios) {
      const flecha = c.delta > 0 ? '↑' : '↓'
      const alerta = Math.abs(c.delta) > 15 ? '  ▲ ALERTA >15%' : ''
      const fv = c.esFavorito ? '★ FAVORITO ' : ''
      console.log(`  ${flecha} ${fv}${c.delta > 0 ? '+' : ''}${c.delta}%  ${c.nombre} (${c.bodega || 'sin bodega'}) — ${eur(c.costeAnterior)} → ${eur(c.costeNuevo)}${alerta}`)
    }
  }

  // CAMBIOS DE AÑADA
  const anadaCambios = cambios.filter(c => c.tipo === 'anada')
  console.log(`\nCAMBIOS DE AÑADA — ${anadaCambios.length} referencia${anadaCambios.length !== 1 ? 's' : ''}`)
  console.log(sep())
  if (anadaCambios.length === 0) {
    console.log('  (ninguno)')
  } else {
    for (const c of anadaCambios) {
      const fv = c.esFavorito ? '★ FAVORITO ' : ''
      console.log(`${fav(c)}${fv}${c.nombre} (${c.bodega || 'sin bodega'}) — ${c.anadaAnterior ?? 'S/A'} → ${c.anadaNueva ?? 'S/A'}`)
    }
  }

  // IMPACTO EN CARTAS
  console.log(`\nIMPACTO EN CARTAS — ${cartaImpacto.totalLineas} línea${cartaImpacto.totalLineas !== 1 ? 's' : ''} en ${cartaImpacto.restaurantes.length} restaurante${cartaImpacto.restaurantes.length !== 1 ? 's' : ''}`)
  console.log(sep())
  if (cartaImpacto.restaurantes.length === 0) {
    console.log('  (ningún restaurante afectado)')
  } else {
    for (const r of cartaImpacto.restaurantes) {
      console.log(`  ${r.nombre}:`)
      for (const v of r.vinos) {
        console.log(`    ${v.cambio}  ${v.nombre}`)
      }
    }
  }

  // PENDIENTES DE MAPEO (zona no reconocida + bodega no reconocida)
  const totalPendientesMapeo = pendientes.length + dedupBodega.length
  console.log(`\nLÍNEAS PENDIENTES DE MAPEO — ${totalPendientesMapeo}`)
  console.log(sep())
  if (totalPendientesMapeo === 0) {
    console.log('  (ninguna)')
  } else {
    for (const p of pendientes) {
      console.log(`  • L${p.linea}  ${p.nombre_crudo} — zona "${p.zona_cruda}" no reconocida`)
    }
    for (const a of dedupBodega) {
      console.log(`  • ${a.nombre_crudo} — bodega "${a.bodega_cruda || ''}" no reconocida`)
    }
  }

  // PREVISIÓN pcv (bloque A4)
  if (previsionPcv) {
    console.log(`\nPREVISIÓN CATÁLOGO (proveedor_catalogo_vinos)`)
    console.log(sep())
    console.log(`  · Se crearían:      ${previsionPcv.crearian}`)
    console.log(`  · Se actualizarían: ${previsionPcv.actualizarian}`)
  }

  // BODEGAS NO RECONOCIDAS (bloque A4)
  if (Array.isArray(bodegasNoReconocidas) && bodegasNoReconocidas.length) {
    console.log(`\nBODEGAS NO RECONOCIDAS (${bodegasNoReconocidas.length}):`)
    console.log(sep())
    for (const b of bodegasNoReconocidas) {
      const sufijo = b.refs === 1 ? '1 ref' : `${b.refs} refs`
      console.log(`  · "${b.nombre}"           -- aparece en ${sufijo}`)
    }
    const valores = bodegasNoReconocidas
      .map(b => `('${b.nombre.replace(/'/g, "''")}')`)
      .join(', ')
    console.log(`\nSQL sugerido (idempotente; requiere UNIQUE(nombre) en bodega):`)
    console.log(`  insert into bodega (nombre)`)
    console.log(`    values ${valores}`)
    console.log(`    on conflict (nombre) do nothing;`)
    console.log(`\nNota: si tu tabla bodega NO tiene UNIQUE(nombre), el ON CONFLICT`)
    console.log(`no aplica. Comprueba manualmente que no existen antes del insert.`)
  }

  // RESUMEN
  const nbFavBajas = bajas.filter(b => b.esFavorito).length
  const nbSubidas  = cambios.filter(c => c.tipo === 'precio' && c.delta > 0).length
  const nbBajadas  = cambios.filter(c => c.tipo === 'precio' && c.delta < 0).length
  console.log(`\n${LINE}`)
  console.log(`RESUMEN: ${altas.length} altas (${altasReutilizan} reutilizan vino) · ${dedupSimilitud.length} dedup pendiente · ${bajas.length} bajas (${nbFavBajas} favoritos) · ${nbSubidas} subidas · ${nbBajadas} bajadas · ${anadaCambios.length} cambios de añada · ${totalPendientesMapeo} pendientes mapeo`)
  console.log(`${LINE}\n`)
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2)
  const getArg = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null }
  const hasFlag = flag => args.includes(flag)

  const proveedorId = getArg('--proveedor')
  const fichero     = getArg('--fichero')
  const pdfPath     = getArg('--pdf')  // opcional: si se pasa en --apply, se sube al bucket tarifas-pdf
  const periodoArg  = getArg('--periodo') || new Date().toISOString().slice(0, 10)
  const apply       = hasFlag('--apply')
  const modo        = apply ? 'PUBLICADO' : 'DRY-RUN'
  const decisionesPath = getArg('--decisiones-dedup')  // opcional: decisiones manuales sobre altas pendientes de dedup

  if (!proveedorId || !fichero) {
    console.error('Uso: node scripts/importar-tarifa.js --proveedor <uuid> --fichero <ruta.json> [--pdf <ruta.pdf>] [--periodo YYYY-MM-DD] [--decisiones-dedup <ruta.json>] [--apply]')
    process.exit(1)
  }

  let decisionesDedup = null
  if (decisionesPath) {
    if (!fs.existsSync(decisionesPath)) {
      console.error(`Fichero de decisiones dedup no encontrado: ${decisionesPath}`)
      process.exit(1)
    }
    try {
      decisionesDedup = cargarDecisiones(JSON.parse(fs.readFileSync(decisionesPath, 'utf8')), normalizar)
    } catch (e) {
      console.error(`Error en ${decisionesPath}: ${e.message}`)
      for (const d of (e.detalles || [])) console.error(`  · ${d}`)
      process.exit(1)
    }
  }

  if (!fs.existsSync(fichero)) {
    console.error(`Fichero no encontrado: ${fichero}`)
    process.exit(1)
  }
  if (pdfPath && !fs.existsSync(pdfPath)) {
    console.error(`PDF no encontrado: ${pdfPath}`)
    process.exit(1)
  }

  const url     = process.env.NEXT_PUBLIC_SUPABASE_URL
  const svcKey  = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !svcKey) throw new Error('Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY')

  const supabase = createClient(url, svcKey, { auth: { autoRefreshToken: false, persistSession: false } })

  // 1. Proveedor
  const { data: prov, error: provErr } = await supabase
    .from('proveedores_vino').select('id, nombre').eq('id', proveedorId).single()
  if (provErr || !prov) { console.error(`Proveedor no encontrado: ${proveedorId}`); process.exit(1) }

  // 2. Zonas canónicas
  const zonasRef = await fetchPaginado(
    'ref_denominaciones_es',
    (desde, limite) => supabase
      .from('ref_denominaciones_es').select('nombre_oficial')
      .order('id')
      .range(desde, desde + limite - 1),
  )
  const zonasSet = new Set((zonasRef || []).map(z => normalizar(z.nombre_oficial)))

  // 3. Cargar y validar el fichero de entrada
  let crudo
  try { crudo = JSON.parse(fs.readFileSync(fichero, 'utf8')) } catch (e) {
    console.error(`Error al leer JSON: ${e.message}`); process.exit(1)
  }
  // Soporta dos formatos: array simple o { pdf_sha256, pdf_origen, vinos: [...] }
  let lineas = null
  let pdfHashEntrada = null
  let pdfOrigenEntrada = null
  if (Array.isArray(crudo)) {
    lineas = crudo
  } else if (crudo && Array.isArray(crudo.vinos)) {
    lineas = crudo.vinos
    pdfHashEntrada = crudo.pdf_sha256 || null
    pdfOrigenEntrada = crudo.pdf_origen || null
  } else {
    console.error('El fichero debe ser un JSON array o un objeto { vinos: [...] }')
    process.exit(1)
  }

  // Idempotencia por hash del PDF: si ya hay una tarifa publicada de este proveedor
  // con el mismo fichero_hash, abortar antes de nada.
  if (pdfHashEntrada) {
    const { data: tarifaMismo } = await supabase
      .from('tarifa').select('id, periodo, estado')
      .eq('proveedor_id', proveedorId)
      .eq('fichero_hash', pdfHashEntrada)
      .limit(1)
    if (tarifaMismo && tarifaMismo.length) {
      console.error(`\nEsa tarifa ya se cargó (fichero_hash=${pdfHashEntrada}, tarifa_id=${tarifaMismo[0].id}, estado=${tarifaMismo[0].estado}).`)
      console.error('Nada que hacer.')
      process.exit(0)
    }
  }

  // Hash del PDF si lo trae el usuario vía --pdf (sobrescribe o complementa pdfHashEntrada)
  let pdfHash = pdfHashEntrada
  if (pdfPath) {
    const buf = fs.readFileSync(pdfPath)
    pdfHash = crypto.createHash('sha256').update(buf).digest('hex')
    if (pdfHashEntrada && pdfHashEntrada !== pdfHash) {
      console.error(`AVISO: el sha256 del PDF (${pdfHash}) no coincide con el declarado en el JSON (${pdfHashEntrada}). Se usará el del fichero real.`)
    }
    // Idempotencia de nuevo, ahora con hash calculado localmente
    const { data: tarifaMismo } = await supabase
      .from('tarifa').select('id, periodo, estado')
      .eq('proveedor_id', proveedorId)
      .eq('fichero_hash', pdfHash)
      .limit(1)
    if (tarifaMismo && tarifaMismo.length) {
      console.error(`\nEsa tarifa ya se cargó (fichero_hash=${pdfHash}, tarifa_id=${tarifaMismo[0].id}).`)
      process.exit(0)
    }
  }

  const codigosVistos = new Set()
  const validadas = lineas.map((obj, idx) => ({ obj, v: validarLinea(obj, idx, codigosVistos, zonasSet) }))

  const erroresCriticos = validadas.filter(x => !x.v.ok)
  if (erroresCriticos.length) {
    console.error(`\n${erroresCriticos.length} error(es) de validación:\n`)
    for (const { obj, v } of erroresCriticos) {
      console.error(`  L${v.linea}  ${obj.nombre_crudo || '(sin nombre)'}: ${v.errores.join('; ')}`)
    }
    console.error('\nCorrige los errores antes de continuar.')
    process.exit(1)
  }

  const pendientesMapeo = validadas.filter(x => x.v.pendienteMapeo)
  const procesables = validadas.filter(x => x.v.ok && !x.v.pendienteMapeo)
  console.log(`\n✓  ${lineas.length} líneas leídas · ${procesables.length} procesables · ${pendientesMapeo.length} pendientes de mapeo`)

  // 4. Tarifa anterior publicada de este proveedor
  const { data: prevTarifa } = await supabase
    .from('tarifa').select('id, periodo, estado')
    .eq('proveedor_id', proveedorId).eq('estado', 'publicada').maybeSingle()

  // 5. Ofertas de la tarifa anterior con contexto.
  // Paginado con .order('id') obligatorio: sin él, un proveedor con
  // >1000 ofertas perdía filas en silencio -> las no devueltas se
  // cuentan como bajas falsas y los favoritos ligados a ellas se dan
  // por huérfanos (bloque 11 explicaba el mismo síntoma en el admin).
  let prevOfertas = []
  if (prevTarifa) {
    prevOfertas = await fetchPaginado(
      `oferta (tarifa_id=${prevTarifa.id})`,
      (desde, limite) => supabase
        .from('oferta')
        .select(`id, codigo_articulo, coste, disponibilidad, referencia_origen_id, vino_anada_id,
                 vino_anada:vino_anada_id(anada, formato_ml, vino:vino_id(nombre, bodega:bodega_id(nombre))),
                 pcv:referencia_origen_id(favorito, nombre)`)
        .eq('tarifa_id', prevTarifa.id)
        .order('id')
        .range(desde, desde + limite - 1),
    )
  }

  // Construir mapas de resolución
  const mapCodigo   = new Map()  // codigo_articulo → oferta
  const mapClaveDura = new Map() // clave_dura → oferta
  for (const o of prevOfertas) {
    if (o.codigo_articulo) mapCodigo.set(o.codigo_articulo, o)
    const va = o.vino_anada
    if (va) {
      const nombre = va.vino?.nombre || ''
      const bodega = va.vino?.bodega?.nombre || ''
      const clave  = claveDura(nombre, bodega, va.formato_ml, va.anada)
      mapClaveDura.set(clave, o)
    }
  }

  // 6. Tarifas publicadas de otros proveedores (para alternativas)
  const otrasPublicadas = await fetchPaginado(
    `tarifa (publicadas de otros proveedores)`,
    (desde, limite) => supabase
      .from('tarifa').select('id, proveedor_id, proveedores_vino:proveedor_id(nombre)')
      .eq('estado', 'publicada').neq('proveedor_id', proveedorId)
      .order('id')
      .range(desde, desde + limite - 1),
  )
  const otrasTarifaIds = (otrasPublicadas || []).map(t => t.id)
  const otrasNombreMap = Object.fromEntries((otrasPublicadas || []).map(t => [t.id, t.proveedores_vino?.nombre || '?']))

  // 7. DIFF
  const altas    = []
  const sinCambio = []
  const cambios  = []
  const matchados = new Set()

  for (const { obj, v } of procesables) {
    let match = null
    let confianza = 0

    if (obj.codigo_articulo && mapCodigo.has(obj.codigo_articulo)) {
      match = mapCodigo.get(obj.codigo_articulo)
      confianza = 1.0
    } else {
      const clave = claveDura(obj.nombre_crudo, obj.bodega_cruda, v.ml, v.anada)
      if (mapClaveDura.has(clave)) {
        match = mapClaveDura.get(clave)
        confianza = 0.85
      }
    }

    if (!match) {
      altas.push({ ...obj, anada: v.anada, ml: v.ml, coste: v.coste, esFavorito: false, confianza: 0 })
      continue
    }

    matchados.add(match.id)
    const esFavorito = Boolean(match.pcv?.favorito)
    const prevAnada  = match.vino_anada?.anada ?? null
    const prevCoste  = parseFloat(match.coste)
    const nuevoCoste = v.coste

    if (prevAnada !== v.anada) {
      cambios.push({ tipo: 'anada', esFavorito, confianza,
        nombre: match.pcv?.nombre || match.vino_anada?.vino?.nombre || obj.nombre_crudo,
        bodega: match.vino_anada?.vino?.bodega?.nombre || obj.bodega_cruda,
        anadaAnterior: prevAnada, anadaNueva: v.anada,
        ofertaId: match.id, vinoAnadaId: match.vino_anada_id, obj, v })
    }

    const diff = pct(nuevoCoste, prevCoste)
    if (diff !== null && diff !== 0) {
      cambios.push({ tipo: 'precio', esFavorito, confianza, delta: diff,
        nombre: match.pcv?.nombre || match.vino_anada?.vino?.nombre || obj.nombre_crudo,
        bodega: match.vino_anada?.vino?.bodega?.nombre || obj.bodega_cruda,
        costeAnterior: prevCoste, costeNuevo: nuevoCoste,
        ofertaId: match.id, vinoAnadaId: match.vino_anada_id, obj, v })
    } else {
      sinCambio.push({ match, obj, v, esFavorito, confianza })
    }
  }

  // Bajas: ofertas de la tarifa anterior sin match en la nueva
  const bajas = []
  for (const o of prevOfertas) {
    if (matchados.has(o.id)) continue
    const va = o.vino_anada
    const esFavorito = Boolean(o.pcv?.favorito)
    const vinoAnadaId = o.vino_anada_id

    let alternativa = null
    if (esFavorito && vinoAnadaId && otrasTarifaIds.length) {
      const { data: alts } = await supabase
        .from('oferta').select('coste, tarifa_id, vino_anada:vino_anada_id(vino:vino_id(nombre))')
        .eq('vino_anada_id', vinoAnadaId).in('tarifa_id', otrasTarifaIds)
        .order('coste').limit(1)
      if (alts?.length) {
        const a = alts[0]
        alternativa = { nombre: a.vino_anada?.vino?.nombre || '?', proveedor: otrasNombreMap[a.tarifa_id] || '?', coste: a.coste }
      }
    }
    bajas.push({
      esFavorito, alternativa,
      nombre: o.pcv?.nombre || va?.vino?.nombre || '?',
      bodega: va?.vino?.bodega?.nombre || '?',
      anada: va?.anada ?? null, coste: parseFloat(o.coste),
      ofertaId: o.id, vinoAnadaId,
    })
  }

  // 7b. Dedup check para altas:
  //   - Si la bodega no se resuelve: pendiente_mapeo (igual que zona no reconocida,
  //     no se crea ni vino ni oferta hasta resolución manual)
  //   - Si la bodega se resuelve y hay un único vino con el mismo nombre_norm:
  //     alta normal que reutiliza ese vino (no es dedup)
  //   - Si la bodega se resuelve, sin exacto, pero hay similitud ≥ umbral: pendiente_revision
  const UMBRAL_DEDUP = 0.45  // pendiente calibración con tabla real — ver scripts/_calibrar-dedup-umbral.js
  const dedupPendientes = []
  let bodegaIdPorNorm = {}
  if (altas.length) {
    const bodegas = await fetchPaginado(
      'bodega (dedup 7b)',
      (desde, limite) => supabase
        .from('bodega').select('id, nombre')
        .order('id')
        .range(desde, desde + limite - 1),
    )
    bodegaIdPorNorm = Object.fromEntries((bodegas || []).map(b => [normalizar(b.nombre), b.id]))
    for (let i = altas.length - 1; i >= 0; i--) {
      const a = altas[i]
      const bodegaNorm = normalizar(a.bodega_cruda || '')
      const bodegaId = bodegaNorm ? bodegaIdPorNorm[bodegaNorm] : null

      if (bodegaNorm && !bodegaId) {
        // Bodega no reconocida → pendiente_mapeo, no crea nada
        dedupPendientes.push({ ...a, razon: 'bodega_no_reconocida', similares: [] })
        altas.splice(i, 1)
        continue
      }

      if (bodegaId) {
        const vinosBodega = await fetchPaginado(
          `vino (bodega_id=${bodegaId})`,
          (desde, limite) => supabase
            .from('vino').select('id, nombre, nombre_norm').eq('bodega_id', bodegaId)
            .order('id')
            .range(desde, desde + limite - 1),
        )
        // Coincidencia exacta única (nombre_norm) → alta que reutiliza el vino;
        // solo los similares sin exacto van a dedup. Ver scripts/lib/dedupAltas.js.
        const clas = clasificarAltaDedup({
          alta: a,
          vinosBodega,
          umbral: UMBRAL_DEDUP,
          simJaccard,
          normalizar,
          tieneDecision: Boolean(decisionesDedup && decisionesDedup.has(claveDecision(normalizar, a.nombre_crudo, a.bodega_cruda))),
        })
        if (clas.tipo === 'dedup') {
          dedupPendientes.push({ ...a, razon: 'similitud', similares: clas.similares })
          altas.splice(i, 1)
        } else if (clas.vinoExistente) {
          a.vinoExistente = clas.vinoExistente
        }
      }
    }
  }

  // 7c. Decisiones manuales de dedup (--decisiones-dedup). Las líneas con
  //     decisión salen de dedupPendientes y vuelven a altas; "enlazar" guarda
  //     el vino_id destino por codigo_articulo para el paso 10c. Las líneas sin
  //     decisión siguen como hasta ahora. Se resuelve también en dry-run.
  let decisionesResumen = null
  const vinoIdForzadoPorCodigo = new Map()
  if (decisionesDedup) {
    const r = await aplicarDecisionesDedup({
      dedupPendientes,
      decisiones: decisionesDedup,
      bodegaIdPorNorm,
      normalizar,
      cargarVinosBodega: bodegaId => fetchPaginado(
        `vino (bodega_id=${bodegaId}, decisiones dedup)`,
        (desde, limite) => supabase
          .from('vino').select('id, nombre').eq('bodega_id', bodegaId)
          .order('id')
          .range(desde, desde + limite - 1),
      ),
    })
    if (r.errores.length) {
      console.error(`\n${r.errores.length} decisión(es) "enlazar" sin un único vino destino:\n`)
      for (const e of r.errores) console.error(`  ✗ ${e}`)
      console.error('\nCorrige vino_existente en el fichero de decisiones. No se ha escrito nada.')
      process.exit(1)
    }
    dedupPendientes.splice(0, dedupPendientes.length, ...r.restantes)
    for (const { razon, similares, decisionDedup, ...alta } of r.liberadas) {
      altas.push(alta)
      if (decisionDedup.accion === 'enlazar') vinoIdForzadoPorCodigo.set(alta.codigo_articulo, decisionDedup.vinoId)
    }
    decisionesResumen = {
      filas: r.resumen,
      sinDecision: r.restantes.filter(d => d.razon === 'similitud').length,
    }
  }

  // 8. Impacto en cartas
  const vinoIdsAfectados = [
    ...cambios.map(c => c.vinoAnadaId),
    ...bajas.map(b => b.vinoAnadaId),
  ].filter(Boolean)
  const cartaImpacto = { totalLineas: 0, restaurantes: [] }
  if (vinoIdsAfectados.length) {
    const cartaVinos = await fetchPaginado(
      'vinos (impacto en cartas)',
      (desde, limite) => supabase
        .from('vinos')
        .select('id, nombre, precio_botella, vino_id, restaurante_id, restaurantes:restaurante_id(nombre)')
        .in('vino_id', [...new Set(vinoIdsAfectados)])
        .order('id')
        .range(desde, desde + limite - 1),
    )
    if (cartaVinos?.length) {
      const byRestaurante = {}
      for (const cv of cartaVinos) {
        const rNombre = cv.restaurantes?.nombre || cv.restaurante_id
        if (!byRestaurante[rNombre]) byRestaurante[rNombre] = []
        const cambio = cambios.find(c => c.vinoAnadaId === cv.vino_id)
        const baja   = bajas.find(b => b.vinoAnadaId === cv.vino_id)
        let cambioLabel = ''
        if (baja)   cambioLabel = `↗ DESCATALOGADO`
        if (cambio?.tipo === 'precio') cambioLabel = `↑ precio ${eur(cambio.costeAnterior)} → ${eur(cambio.costeNuevo)} (${cambio.delta > 0 ? '+' : ''}${cambio.delta}%)`
        if (cambio?.tipo === 'anada')  cambioLabel = `~ añada ${cambio.anadaAnterior ?? 'S/A'} → ${cambio.anadaNueva ?? 'S/A'}`
        byRestaurante[rNombre].push({ nombre: cv.nombre, cambio: cambioLabel })
        cartaImpacto.totalLineas++
      }
      for (const [nombre, vinos] of Object.entries(byRestaurante)) {
        cartaImpacto.restaurantes.push({ nombre, vinos })
      }
    }
  }

  // 8b. Previsión pcv + bodegas no reconocidas (bloque A4)
  //     Mostramos en el informe cuántas filas de proveedor_catalogo_vinos
  //     se crearían / actualizarían si el usuario pasara a --apply.
  const previsionPcv = { crearian: 0, actualizarian: 0 }
  // Cargamos TODO el pcv del proveedor una vez para hacer el match local.
  const pcvProv = await fetchPaginado(
    `proveedor_catalogo_vinos (previsión de proveedor ${proveedorId})`,
    (desde, limite) => supabase
      .from('proveedor_catalogo_vinos')
      .select('id, nombre, bodega, formato, anada, referencia')
      .eq('proveedor_id', proveedorId)
      .order('id')
      .range(desde, desde + limite - 1),
  )
  const pcvPorReferencia = new Map()
  const pcvPorClave = new Map()
  for (const row of (pcvProv || [])) {
    if (row.referencia) pcvPorReferencia.set(String(row.referencia), row)
    const mlRow = formatoAMl(row.formato)
    const anadaRow = row.anada && /^\d+$/.test(String(row.anada)) ? parseInt(row.anada, 10) : null
    pcvPorClave.set(claveDura(row.nombre, row.bodega || '', mlRow, anadaRow), row)
  }
  const procesablesParaPcv = procesables.filter(({ obj }) => !dedupPendientes.some(d => d.codigo_articulo === obj.codigo_articulo))
  for (const { obj, v } of procesablesParaPcv) {
    const porRef   = obj.codigo_articulo && pcvPorReferencia.has(String(obj.codigo_articulo))
    const porClave = !porRef && pcvPorClave.has(claveDura(obj.nombre_crudo, obj.bodega_cruda || '', v.ml, v.anada))
    if (porRef || porClave) previsionPcv.actualizarian++
    else previsionPcv.crearian++
  }

  // Bodegas no reconocidas: las mismas que pasan al bucket pendiente_mapeo
  // en 7b. Aquí agregamos con conteo por nombre crudo.
  const bodegasNoReconocidasMap = new Map()
  for (const d of dedupPendientes.filter(d => d.razon === 'bodega_no_reconocida')) {
    const key = d.bodega_cruda || '(sin bodega)'
    bodegasNoReconocidasMap.set(key, (bodegasNoReconocidasMap.get(key) || 0) + 1)
  }
  const bodegasNoReconocidas = Array.from(bodegasNoReconocidasMap.entries())
    .map(([nombre, refs]) => ({ nombre, refs }))
    .sort((a, b) => b.refs - a.refs)

  // 9. Imprimir informe
  const pendientes = pendientesMapeo.map(({ obj, v }) => ({ linea: v.linea, nombre_crudo: obj.nombre_crudo, zona_cruda: obj.zona_cruda }))
  imprimirInforme({ proveedor: prov, periodo: periodoArg, modo, altas, dedupPendientes, bajas, cambios, pendientes, cartaImpacto, previsionPcv, bodegasNoReconocidas, decisionesDedup: decisionesResumen })

  if (!apply) {
    console.log('→ Dry-run. Ejecuta con --apply para publicar.\n')
    return
  }

  // 10. PUBLICAR
  console.log('Publicando...')

  // 10-pre. Resolver vino_anada de TODAS las líneas que van a oferta ANTES de
  // escribir tarifa, linea_cruda u oferta. Si alguna falla se listan todas
  // (código, nombre, añada, ml y error real de Supabase) y se aborta: solo
  // quedan bodega/vino/vino_anada canónicos, que se reutilizan al relanzar, y
  // no se crea una tarifa en borrador cuyo fichero_hash bloquee el reintento.
  const codigosDedupPendiente  = new Set(dedupPendientes.map(d => d.codigo_articulo).filter(Boolean))
  const entradasOferta = procesables.filter(({ obj }) => !codigosDedupPendiente.has(obj.codigo_articulo)).map(({ obj, v }) => {
    let match2 = null
    if (obj.codigo_articulo && mapCodigo.has(obj.codigo_articulo)) match2 = mapCodigo.get(obj.codigo_articulo)
    else {
      const c = claveDura(obj.nombre_crudo, obj.bodega_cruda, v.ml, v.anada)
      if (mapClaveDura.has(c)) match2 = mapClaveDura.get(c)
    }
    return { obj, v, match: match2, esFavorito: Boolean(match2?.pcv?.favorito), confianza: match2 ? (obj.codigo_articulo && mapCodigo.has(obj.codigo_articulo) ? 1.0 : 0.85) : 0 }
  })
  console.log(`  Resolviendo vino_anada de ${entradasOferta.length} líneas...`)
  const { resueltas: ofertaInputs, fallos: fallosVinoAnada } = await resolverLineasParaOferta(entradasOferta, ({ obj, v }) => {
    const vinoIdForzado = vinoIdForzadoPorCodigo.get(obj.codigo_articulo)
    return vinoIdForzado
      ? resolverOCrearAnada(supabase, vinoIdForzado, v.anada, v.ml)  // --decisiones-dedup "enlazar"
      : resolverOCrearVinoAnada(supabase, obj.nombre_crudo, obj.bodega_cruda, v.anada, v.ml)
  })
  if (fallosVinoAnada.length) {
    console.error(`\n✗ ${fallosVinoAnada.length} línea(s) sin vino_anada. NO se ha creado la tarifa ni se ha escrito linea_cruda, oferta ni pcv.\n`)
    for (const f of fallosVinoAnada) {
      console.error(`  ✗ [${f.codigo_articulo || 'sin código'}] ${f.nombre} (${f.bodega || 'sin bodega'}) · añada ${f.anada ?? 'S/A'} · ${f.ml} ml — ${f.error}`)
    }
    console.error('\nLos bodega/vino/vino_anada ya resueltos se reutilizarán al relanzar.')
    process.exit(1)
  }

  // 10a. Crear tarifa en borrador.
  // fichero_origen refleja el PDF de origen cuando se conoce (--pdf o pdf_origen
  // dentro del JSON), si no, el propio JSON.
  const ficheroOrigenFinal = pdfPath
    ? `tarifas-pdf/${proveedorId}/pending.pdf` // se reescribe tras subir
    : (pdfOrigenEntrada || path.basename(fichero))
  const { data: nuevaTarifa, error: tarifaErr } = await supabase
    .from('tarifa')
    .insert({
      proveedor_id: proveedorId,
      periodo: periodoArg,
      estado: 'borrador',
      fichero_origen: ficheroOrigenFinal,
      // fichero_hash sólo si la columna existe tras aplicar 0012_bucket_tarifas_pdf.sql.
      ...(pdfHash ? { fichero_hash: pdfHash } : {}),
    })
    .select('id').single()
  if (tarifaErr) throw tarifaErr

  // Capturar favoritos actuales ANTES de tocar nada, para re-mapeo post-publicación.
  // Estrategia: nos fiamos de codigo_articulo (hard, confianza 1.0) y, en su defecto,
  // de claveDura. Si no coincide, emitimos warning con el nombre huérfano.
  // Paginado con .order('id') obligatorio por la misma razón que prevOfertas.
  const favoritosPrevios = await fetchPaginado(
    `proveedor_catalogo_vinos (favoritos de proveedor ${proveedorId})`,
    (desde, limite) => supabase
      .from('proveedor_catalogo_vinos')
      .select('id, nombre, bodega, formato, anada, referencia, favorito')
      .eq('proveedor_id', proveedorId)
      .eq('favorito', true)
      .order('id')
      .range(desde, desde + limite - 1),
  )
  const favsIndexCodigo = new Map()
  const favsIndexClave = new Map()
  for (const f of (favoritosPrevios || [])) {
    if (f.referencia) favsIndexCodigo.set(String(f.referencia), f)
    const ml = formatoAMl(f.formato)
    favsIndexClave.set(claveDura(f.nombre, f.bodega, ml, f.anada), f)
  }

  // 10b. Insertar linea_cruda para todas las líneas (incluye pendientes mapeo)
  const todasLineas = validadas.filter(x => x.v.ok || x.v.pendienteMapeo)
  const codigosBodegaPendiente = new Set(dedupPendientes.filter(d => d.razon === 'bodega_no_reconocida').map(d => d.codigo_articulo).filter(Boolean))
  const lineaRows = todasLineas.map(({ obj, v }) => ({
    tarifa_id: nuevaTarifa.id,
    numero_linea: v.linea,
    texto_literal: JSON.stringify(obj),
    datos_json: obj,
    estado_revision: v.pendienteMapeo ? 'pendiente_mapeo'
      : codigosBodegaPendiente.has(obj.codigo_articulo) ? 'pendiente_mapeo'
      : codigosDedupPendiente.has(obj.codigo_articulo) ? 'pendiente_revision'
      : 'ok',
    confianza: null,
  }))
  await supabase.from('linea_cruda').insert(lineaRows)

  // 10c. Crear nuevas ofertas para líneas procesables.
  // ofertaInputs (paso 10-pre) guarda el contexto (obj, v, vinoAnadaId) para el
  // paso 10c-bis, donde resolvemos pcv y enlazamos oferta.referencia_origen_id.
  const ofertaRows = ofertaInputs.map(({ obj, v, vinoAnadaId }) => ({
    proveedor_id: proveedorId,
    vino_anada_id: vinoAnadaId,
    tarifa_id: nuevaTarifa.id,
    codigo_articulo: obj.codigo_articulo || null,
    coste: v.coste,
    disponibilidad: obj.disponibilidad || null,
  }))
  // Defensa: oferta.vino_anada_id es NOT NULL; 10-pre ya lo garantiza.
  const sinVinoAnada = ofertaRows.filter(r => !r.vino_anada_id)
  if (sinVinoAnada.length) {
    throw new Error(`${sinVinoAnada.length} oferta(s) sin vino_anada_id: ${sinVinoAnada.map(r => r.codigo_articulo).join(', ')}`)
  }

  let ofertasCreadasConId = []
  if (ofertaRows.length) {
    const { data: insertadas, error: errOfer } = await supabase
      .from('oferta').insert(ofertaRows).select('id, codigo_articulo, vino_anada_id')
    if (errOfer) throw errOfer
    ofertasCreadasConId = Array.isArray(insertadas) ? insertadas : []
  }

  // 10c-bis. Mantener proveedor_catalogo_vinos (pcv) + enlazar
  // oferta.referencia_origen_id → pcv.id. Sin esto, las vistas del panel admin,
  // del catálogo del restaurante y del simulador siguen viendo 0 refs del
  // proveedor tras publicar una tarifa nueva (problema reportado 2026-11).
  let pcvCreadas = 0
  let pcvActualizadas = 0
  let ofertasEnlazadas = 0
  // Cache de bodegas por nombre normalizado para no re-consultar. Lo leemos
  // una sola vez (bloque A3 ya cargó algo similar para el dedup, pero el
  // scope allí es distinto).
  let bodegasCacheArr = null
  async function bodegaIdPorNombre(nombre) {
    if (!nombre) return null
    const norm = normalizar(nombre)
    if (!bodegasCacheArr) {
      bodegasCacheArr = await fetchPaginado(
        'bodega (cache enlace pcv)',
        (desde, limite) => supabase
          .from('bodega').select('id, nombre')
          .order('id')
          .range(desde, desde + limite - 1),
      )
    }
    const match = bodegasCacheArr.find(b => normalizar(b.nombre) === norm)
    return match ? match.id : null
  }

  // Indexamos las ofertas recién creadas por codigo_articulo (único en
  // tarifa) y por vino_anada_id (fallback) para ligar cada ofertaInput con
  // su id real.
  const ofertasPorCodigo = new Map()
  const ofertasPorVinoAnada = new Map()
  for (const o of ofertasCreadasConId) {
    if (o.codigo_articulo) ofertasPorCodigo.set(String(o.codigo_articulo), o)
    if (o.vino_anada_id)   ofertasPorVinoAnada.set(String(o.vino_anada_id), o)
  }

  for (const { obj, v, vinoAnadaId } of ofertaInputs) {
    const ofertaReg = (obj.codigo_articulo && ofertasPorCodigo.get(String(obj.codigo_articulo)))
      || (vinoAnadaId && ofertasPorVinoAnada.get(String(vinoAnadaId)))
      || null
    if (!ofertaReg) continue
    const nombreVino = obj.nombre_crudo || ''
    const bodegaTxt  = obj.bodega_cruda || null
    const bodega_id  = await bodegaIdPorNombre(bodegaTxt)
    const region = (obj.region_cruda || obj.zona_cruda || null)
    const pais   = obj.pais || null
    const anadaTxt = v.anada != null ? String(v.anada) : (obj.anada ? String(obj.anada) : null)
    // Buscar vino_id (bloque A1: la FK a vino se rellena si estaba null)
    let vinoIdResolver = null
    if (vinoAnadaId) {
      const { data: va } = await supabase
        .from('vino_anada').select('vino_id').eq('id', vinoAnadaId).maybeSingle()
      vinoIdResolver = va?.vino_id || null
    }

    const claveDuraBag = {
      _nombre: normalizar(nombreVino),
      _bodega: normalizar(bodegaTxt || ''),
      _formatoMl: v.ml,
      _anada: v.anada,
      matches(row) {
        const rowMl = formatoAMl(row.formato)
        const rowAnada = row.anada == null ? null
          : (String(row.anada).match(/^\d+$/) ? parseInt(row.anada, 10) : null)
        return normalizar(row.nombre) === this._nombre
          && normalizar(row.bodega || '') === this._bodega
          && rowMl === this._formatoMl
          && (rowAnada ?? null) === (this._anada ?? null)
      },
    }

    const datosInsert = {
      nombre: nombreVino,
      bodega: bodegaTxt,
      bodega_id: bodega_id || null,
      vino_id: vinoIdResolver,
      tipo:   obj.tipo || null,
      region: region,
      uva:    obj.uva || null,
      anada:  anadaTxt,
      referencia: obj.codigo_articulo ? String(obj.codigo_articulo) : null,
      formato: obj.formato_crudo || null,
      coste_estimado: v.coste,
      disponibilidad: obj.disponibilidad || null,
      activo: true,
      pais: pais,
    }
    const datosUpdate = {
      coste_estimado: v.coste,
      disponibilidad: obj.disponibilidad || '',   // vacío = no sobrescribir (upsertPcv lo filtra)
      anada: anadaTxt,
      formato: obj.formato_crudo || null,
      activo: true,
      vino_id: vinoIdResolver,  // solo si estaba null (upsertPcv lo controla)
    }

    try {
      const { accion, id: pcvId } = await resolverPcv({
        supabase,
        proveedor_id: proveedorId,
        codigo_articulo: obj.codigo_articulo || null,
        claveDura: claveDuraBag,
        datosInsert,
        datosUpdate,
      })
      if (accion === 'insert') pcvCreadas++
      else if (accion === 'update') pcvActualizadas++

      if (pcvId) {
        const { error: errLink } = await supabase
          .from('oferta').update({ referencia_origen_id: pcvId }).eq('id', ofertaReg.id)
        if (!errLink) ofertasEnlazadas++
      }
    } catch (e) {
      console.error(`  ⚠  pcv upsert falló para "${nombreVino}": ${e.message || e}`)
    }
  }

  // 10d. Bajas: actualizar modelo canónico (oferta.disponibilidad) y modelo display (proveedor_catalogo_vinos.activo)
  // oferta.disponibilidad — el modelo canónico que leen bloque 6 y el filtro geográfico del bloque 8
  const bajasOfertaIds = bajas.map(b => b.ofertaId).filter(Boolean)
  if (bajasOfertaIds.length) {
    await supabase.from('oferta').update({ disponibilidad: 'descatalogado' }).in('id', bajasOfertaIds)
  }

  // proveedor_catalogo_vinos.activo=false — el flag que usa catalogo-consultor para sin_proveedor_activo
  const bajasConOrigen = bajas.filter(b => b.ofertaId)
  if (bajasConOrigen.length) {
    const { data: origenes } = await supabase
      .from('oferta').select('referencia_origen_id').in('id', bajasConOrigen.map(b => b.ofertaId))
    const ids = (origenes || []).map(o => o.referencia_origen_id).filter(Boolean)
    if (ids.length) await supabase.from('proveedor_catalogo_vinos').update({ activo: false, updated_at: new Date().toISOString() }).in('id', ids)
  }

  // 10e. Publicar tarifa y archivar la anterior
  if (prevTarifa) {
    await supabase.from('tarifa').update({ estado: 'archivada' }).eq('id', prevTarifa.id)
  }
  await supabase.from('tarifa').update({ estado: 'publicada', publicada_at: new Date().toISOString() }).eq('id', nuevaTarifa.id)

  console.log(`✓  Tarifa ${nuevaTarifa.id} publicada`)
  console.log(`   ${ofertaRows.length} ofertas creadas · ${bajasConOrigen.length} referencias marcadas descatalogadas`)
  if (prevTarifa) console.log(`   Tarifa anterior ${prevTarifa.id} archivada`)

  // 10f. Re-mapeo de favoritos en proveedor_catalogo_vinos.
  // Algunos flujos pueden haber vuelto a crear filas (si aplica un reimport
  // destructivo en el futuro). Por ahora proveedor_catalogo_vinos NO se toca
  // salvo marcar activo=false en bajas; los favoritos se preservan automáticamente.
  // Aun así re-aplicamos el flag por si existen filas nuevas (altas) que
  // correspondan 1:1 con favoritos previos y haya que volver a marcar.
  let huerfanos = 0
  let reMapeados = 0
  if (favoritosPrevios && favoritosPrevios.length) {
    // Paginado con .order('id') obligatorio: un proveedor con >1000 refs
    // perdería filas aquí y daría favoritos por huérfanos falsos.
    const actuales = await fetchPaginado(
      `proveedor_catalogo_vinos (actuales de proveedor ${proveedorId})`,
      (desde, limite) => supabase
        .from('proveedor_catalogo_vinos')
        .select('id, nombre, bodega, formato, anada, referencia, favorito')
        .eq('proveedor_id', proveedorId)
        .order('id')
        .range(desde, desde + limite - 1),
    )
    const existe = new Map(actuales.map(r => [r.id, r]))
    for (const fav of favoritosPrevios) {
      // 1) Si la fila favorita original sigue existiendo, nada que hacer.
      if (existe.has(fav.id) && existe.get(fav.id).favorito) continue
      // 2) Si la fila existe pero perdió el flag, re-aplicarlo.
      if (existe.has(fav.id) && !existe.get(fav.id).favorito) {
        await supabase.from('proveedor_catalogo_vinos').update({ favorito: true }).eq('id', fav.id)
        reMapeados++
        continue
      }
      // 3) Fila distinta: buscar por referencia (codigo_articulo) o claveDura.
      let destino = null
      if (fav.referencia) {
        destino = (actuales || []).find(r => String(r.referencia) === String(fav.referencia))
      }
      if (!destino) {
        const cFav = claveDura(fav.nombre, fav.bodega, formatoAMl(fav.formato), fav.anada)
        destino = (actuales || []).find(r =>
          claveDura(r.nombre, r.bodega, formatoAMl(r.formato), r.anada) === cFav
        )
      }
      if (destino) {
        await supabase.from('proveedor_catalogo_vinos').update({ favorito: true }).eq('id', destino.id)
        reMapeados++
      } else {
        console.log(`   ⚠  Favorito huérfano (sin correspondencia tras publicar): "${fav.nombre}" (${fav.bodega || 'sin bodega'})`)
        huerfanos++
      }
    }
  }

  // 10g. Guardar PDF original en el bucket tarifas-pdf si se indicó --pdf.
  // Necesita que 0012_bucket_tarifas_pdf.sql esté aplicado (bucket + policies).
  if (pdfPath) {
    try {
      const pdfBuf = fs.readFileSync(pdfPath)
      const destino = `${proveedorId}/${nuevaTarifa.id}.pdf`
      const { error: upErr } = await supabase.storage.from('tarifas-pdf').upload(destino, pdfBuf, {
        contentType: 'application/pdf',
        upsert: false,
      })
      if (upErr) {
        console.log(`   ⚠  No se pudo subir el PDF al bucket: ${upErr.message}`)
      } else {
        const rutaFinal = `tarifas-pdf/${destino}`
        await supabase.from('tarifa').update({ fichero_origen: rutaFinal }).eq('id', nuevaTarifa.id)
        console.log(`   PDF subido a ${rutaFinal}`)
      }
    } catch (e) {
      console.log(`   ⚠  Error subiendo PDF: ${e.message}`)
    }
  }

  // 10h. Resumen final de completitud
  const packs = lineas.filter(l => Number(l.unidades_por_caja) > 1).length
  const ivaDudoso = lineas.filter(l => l.iva_dudoso === true).length
  const sinPrecio = lineas.filter(l => !l.coste || Number(l.coste) <= 0).length
  const nuevas = altas.length
  const cambiadasPrecio = cambios.filter(c => c.tipo === 'precio').length
  console.log('\nResumen de ingesta')
  console.log(`  · Refs detectadas en fichero: ${lineas.length}`)
  console.log(`  · Refs guardadas (ofertas): ${ofertaRows.length}${ofertaRows.length !== lineas.length ? '  ⚠ discrepancia' : ''}`)
  console.log(`  · Sin precio: ${sinPrecio}`)
  console.log(`  · Packs detectados (unidades_por_caja > 1): ${packs}`)
  console.log(`  · Nuevas vs tarifa anterior: ${nuevas}`)
  console.log(`  · Cambiadas (precio): ${cambiadasPrecio}`)
  console.log(`  · Desaparecidas (bajas): ${bajas.length}`)
  console.log(`  · Favoritos re-mapeados: ${reMapeados} de ${favoritosPrevios?.length || 0}; huérfanos: ${huerfanos}`)
  console.log(`  · IVA dudoso: ${ivaDudoso}`)
  console.log(`  · pcv creadas: ${pcvCreadas}`)
  console.log(`  · pcv actualizadas: ${pcvActualizadas}`)
  const marcaOfer = ofertasEnlazadas !== ofertaRows.length ? '  ⚠ discrepancia' : ''
  console.log(`  · ofertas enlazadas a pcv: ${ofertasEnlazadas}${marcaOfer}`)
}

main().catch(err => { console.error(`\nError: ${err.message}`); process.exit(1) })
