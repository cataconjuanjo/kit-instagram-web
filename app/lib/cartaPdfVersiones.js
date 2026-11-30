/**
 * F4 — Helpers de `carta_pdf_versiones` (CRUD + poda + URL firmada).
 *
 * Aislado de la route para poder probar con unit tests pasando un mock
 * de supabaseAdmin. Todas las funciones devuelven `{ok, ...}` para que
 * la route decida códigos HTTP de forma uniforme.
 */

export const LIMITE_VERSIONES_POR_RESTAURANTE = 20
export const BUCKET_CARTAS_PDF = 'cartas-pdf'
export const EXPIRACION_URL_FIRMADA_S = 60

function slugFromPath(path) {
  // "casa-marisma/2026-11-30/abc.pdf" → "casa-marisma"
  return String(path || '').split('/')[0]
}

/**
 * Sube el buffer al bucket privado y crea la fila de versión.
 *
 * - Si la tabla NO existe (42P01), devuelve ok:false con codigo
 *   'TABLA_PENDIENTE': el caller responde con el PDF tal cual y
 *   cabecera X-Pdf-Version-Saved: 0.
 * - Si el bucket NO existe (BucketNotFound), igualmente degrada.
 * - Después de insertar, poda a las últimas N por restaurante.
 */
export async function guardarVersion(supabaseAdmin, {
  restauranteId, slug, idioma, plantilla, opcionesSnapshot,
  pdfBuffer, paginas, nota, createdBy,
}) {
  if (!restauranteId || !slug || !pdfBuffer) {
    return { ok: false, codigo: 'ARGUMENTOS' }
  }
  const bytes = pdfBuffer.length || pdfBuffer.byteLength
  const fecha = new Date()
  const dia = fecha.toISOString().slice(0, 10)
  // Nombre aleatorio para que dos PDFs del mismo día no colisionen. No
  // revela info (no es predictible desde fuera).
  const aleatorio = Math.random().toString(36).slice(2, 10)
  const storagePath = `${slug}/${dia}/${aleatorio}.pdf`

  // 1) Subir al bucket (upsert:false; el nombre es aleatorio, no habrá colisión).
  const upload = await supabaseAdmin
    .storage
    .from(BUCKET_CARTAS_PDF)
    .upload(storagePath, pdfBuffer, {
      contentType: 'application/pdf',
      upsert: false,
      cacheControl: 'private, max-age=3600',  // irrelevante en bucket privado
    })
  if (upload.error) {
    const msg = upload.error.message || ''
    if (/bucket.*not.*found|notfound/i.test(msg)) {
      return { ok: false, codigo: 'BUCKET_PENDIENTE', error: msg }
    }
    return { ok: false, codigo: 'UPLOAD_FALLO', error: msg }
  }

  // 2) Insertar fila.
  const insert = await supabaseAdmin
    .from('carta_pdf_versiones')
    .insert({
      restaurante_id: restauranteId,
      idioma,
      plantilla: plantilla || null,
      opciones_snapshot: opcionesSnapshot || {},
      storage_path: storagePath,
      bytes,
      paginas: paginas || null,
      nota: nota ? String(nota).slice(0, 400) : null,
      created_by: createdBy ? String(createdBy).slice(0, 180) : null,
    })
    .select('id, created_at')
    .single()

  if (insert.error) {
    // Deshacemos la subida si la tabla no existe o la inserción falla.
    await supabaseAdmin.storage.from(BUCKET_CARTAS_PDF).remove([storagePath]).catch(() => {})
    if (insert.error.code === '42P01') {
      return { ok: false, codigo: 'TABLA_PENDIENTE', error: insert.error.message }
    }
    return { ok: false, codigo: 'INSERT_FALLO', error: insert.error.message }
  }

  // 3) Poda en background (no bloquea la respuesta). Si falla, no
  // afecta a esta versión — la próxima generación lo volverá a intentar.
  podarVersiones(supabaseAdmin, restauranteId).catch(err => {
    console.error('[carta-pdf-versiones] poda', err?.message)
  })

  return { ok: true, versionId: insert.data.id, storagePath, bytes, createdAt: insert.data.created_at }
}

/**
 * Lista las versiones de un restaurante, ordenadas de más reciente a
 * más antigua. Limita a N para evitar payloads enormes.
 */
export async function listarVersiones(supabaseAdmin, restauranteId, limite = LIMITE_VERSIONES_POR_RESTAURANTE) {
  const { data, error } = await supabaseAdmin
    .from('carta_pdf_versiones')
    .select('id, idioma, plantilla, bytes, paginas, nota, created_at, storage_path')
    .eq('restaurante_id', restauranteId)
    .order('created_at', { ascending: false })
    .limit(limite)
  if (error) {
    if (error.code === '42P01') return { ok: false, codigo: 'TABLA_PENDIENTE', versiones: [] }
    return { ok: false, codigo: 'QUERY_FALLO', error: error.message, versiones: [] }
  }
  return { ok: true, versiones: data || [] }
}

/**
 * Devuelve la metadata + una URL firmada de 60s para descargar.
 * Valida que la versión pertenece al restaurante (defense in depth; la
 * route ya comprueba acceso al restaurante).
 */
export async function obtenerUrlFirmadaVersion(supabaseAdmin, restauranteId, versionId) {
  const { data: fila, error } = await supabaseAdmin
    .from('carta_pdf_versiones')
    .select('id, restaurante_id, storage_path, idioma, plantilla, paginas, bytes, created_at, nota, opciones_snapshot')
    .eq('id', versionId)
    .maybeSingle()
  if (error) {
    if (error.code === '42P01') return { ok: false, codigo: 'TABLA_PENDIENTE' }
    return { ok: false, codigo: 'QUERY_FALLO', error: error.message }
  }
  if (!fila) return { ok: false, codigo: 'NO_ENCONTRADA' }
  if (fila.restaurante_id !== restauranteId) {
    // Defensa: el caller ya debe comprobar acceso al restaurante del
    // slug, pero si alguien pasa un UUID ajeno, 404 opaco (no 403
    // para no filtrar que existe).
    return { ok: false, codigo: 'NO_ENCONTRADA' }
  }
  const { data: firmada, error: errFirma } = await supabaseAdmin
    .storage
    .from(BUCKET_CARTAS_PDF)
    .createSignedUrl(fila.storage_path, EXPIRACION_URL_FIRMADA_S, {
      download: deriveFilename(fila),
    })
  if (errFirma || !firmada?.signedUrl) {
    return { ok: false, codigo: 'FIRMA_FALLO', error: errFirma?.message }
  }
  return { ok: true, url: firmada.signedUrl, version: fila }
}

export async function borrarVersion(supabaseAdmin, restauranteId, versionId) {
  const { data: fila, error } = await supabaseAdmin
    .from('carta_pdf_versiones')
    .select('id, restaurante_id, storage_path')
    .eq('id', versionId)
    .maybeSingle()
  if (error) {
    if (error.code === '42P01') return { ok: false, codigo: 'TABLA_PENDIENTE' }
    return { ok: false, codigo: 'QUERY_FALLO', error: error.message }
  }
  if (!fila) return { ok: false, codigo: 'NO_ENCONTRADA' }
  if (fila.restaurante_id !== restauranteId) {
    return { ok: false, codigo: 'NO_ENCONTRADA' }
  }
  // Borra en Storage y en DB. Si falla Storage, igual borramos la fila
  // para no dejar metadatos huérfanos; el objeto quedará como "basura"
  // en el bucket (lo recogerá la poda futura por fecha).
  await supabaseAdmin.storage.from(BUCKET_CARTAS_PDF).remove([fila.storage_path]).catch(() => {})
  const del = await supabaseAdmin
    .from('carta_pdf_versiones')
    .delete()
    .eq('id', versionId)
    .eq('restaurante_id', restauranteId)
  if (del.error) return { ok: false, codigo: 'DELETE_FALLO', error: del.error.message }
  return { ok: true }
}

/**
 * Poda a `limite` versiones más recientes por restaurante. Borra las
 * sobrantes en DB Y los objetos de Storage correspondientes.
 */
export async function podarVersiones(supabaseAdmin, restauranteId, limite = LIMITE_VERSIONES_POR_RESTAURANTE) {
  const { data: todas, error } = await supabaseAdmin
    .from('carta_pdf_versiones')
    .select('id, storage_path, created_at')
    .eq('restaurante_id', restauranteId)
    .order('created_at', { ascending: false })
  if (error) return { ok: false, codigo: 'QUERY_FALLO', error: error.message }
  if (!todas || todas.length <= limite) return { ok: true, borradas: 0 }

  const sobrantes = todas.slice(limite)
  const ids = sobrantes.map(v => v.id)
  const paths = sobrantes.map(v => v.storage_path).filter(Boolean)

  // Primero Storage (más barato borrar objetos sueltos que DB con FK).
  if (paths.length > 0) {
    await supabaseAdmin.storage.from(BUCKET_CARTAS_PDF).remove(paths).catch(() => {})
  }
  const del = await supabaseAdmin
    .from('carta_pdf_versiones')
    .delete()
    .in('id', ids)
  if (del.error) return { ok: false, codigo: 'DELETE_FALLO', error: del.error.message }
  return { ok: true, borradas: ids.length }
}

function deriveFilename(fila) {
  const slug = slugFromPath(fila.storage_path) || 'carta'
  const suf = fila.idioma === 'en' ? '-en' : ''
  const ts = (fila.created_at || '').slice(0, 10).replace(/-/g, '')
  return `${slug}${suf}-${ts || 'v'}.pdf`
}

export { slugFromPath, deriveFilename }
