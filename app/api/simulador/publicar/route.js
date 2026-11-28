import { requireRestaurantAccess } from '../../_lib/auth'
import { supabaseAdmin } from '../../../lib/supabaseAdmin'
import { puedeUsarEditorCarta } from '../../../lib/plans'

// POST /api/simulador/publicar
// Body: { restaurante_id }
// Invoca la función Postgres publicar_simulacion() en una sola transacción:
//   1. Desactiva vinos marcados 'fuera'
//   2. Inserta en vinos los referenciados como 'nuevo' (desde catálogo consultor)
//   3. Elimina las líneas 'fuera' y 'nuevo' del borrador
//
// Idempotencia / cuota:
//   - Bloqueo real en Postgres (tabla simulador_publicar_locks) vía RPC
//     claim_publicar_lock. Si la migración no está aplicada, caemos al
//     Set en memoria (compatibilidad con producción actual).
//   - Cuota diaria: PUBLICACIONES_POR_DIA basada en carta_historial.published_at
//     del día actual UTC. El consultor (admin) queda exento.
const LIMITE_PUBLICACIONES_POR_DIA = 6
const STALE_LOCK_SECONDS = 120
const enCurso = new Set() // Fallback si la migración del lock no está aplicada

export async function POST(req) {
  try {
    const body = await req.json()
    const restauranteId = String(body.restaurante_id || '').trim().slice(0, 80)

    const auth = await requireRestaurantAccess(req, supabaseAdmin, restauranteId)
    if (auth.error) return Response.json({ error: auth.error }, { status: auth.status })

    const { data: restaurante, error: restError } = await supabaseAdmin
      .from('restaurantes')
      .select('plan, subscription_status, email')
      .eq('id', restauranteId)
      .single()

    if (restError || !restaurante) {
      return Response.json({ error: 'Restaurante no encontrado' }, { status: 404 })
    }

    if (!puedeUsarEditorCarta(restaurante)) {
      return Response.json({ error: 'Plan no incluye el editor de carta' }, { status: 403 })
    }

    // Bloqueo distribuido vía RPC Postgres. Si la migración
    // add_simulador_publicar_lock no está aplicada, el RPC no existe y
    // caemos al Set en memoria (lockUsado='memoria').
    let lockUsado = 'rpc'
    const emailLock = auth.user?.email || null
    const { data: lockOk, error: lockErr } = await supabaseAdmin.rpc('claim_publicar_lock', {
      p_restaurante_id: restauranteId,
      p_stale_seconds:  STALE_LOCK_SECONDS,
      p_claimed_by:     emailLock,
    })
    if (lockErr && /(PGRST202|42883|does not exist|Could not find the function)/i.test(`${lockErr.code || ''} ${lockErr.message || ''}`)) {
      // Fallback: migración pendiente. Usa el Set en memoria.
      console.warn('[publicar] migración add_simulador_publicar_lock pendiente; usando Set en memoria')
      lockUsado = 'memoria'
      if (enCurso.has(restauranteId)) {
        return Response.json(
          { error: 'Ya hay una publicación en curso para este restaurante. Espera unos segundos.' },
          { status: 429 }
        )
      }
      enCurso.add(restauranteId)
    } else if (lockErr) {
      console.error('[publicar] claim_publicar_lock error:', lockErr)
      return Response.json({ error: 'No se pudo asegurar el lock de publicación.' }, { status: 500 })
    } else if (lockOk === false) {
      return Response.json(
        { error: 'Ya hay una publicación en curso para este restaurante. Espera unos segundos.' },
        { status: 429 }
      )
    }

    // Cuota diaria (UTC). El admin queda exento para no bloquearse en revisiones.
    const emailUsuario = (auth.user?.email || '').toLowerCase()
    const esAdmin = emailUsuario === (process.env.ADMIN_EMAIL || 'cataconjuanjo@gmail.com').toLowerCase()
    if (!esAdmin) {
      const hoyISO = new Date().toISOString().slice(0, 10)
      const { count, error: countErr } = await supabaseAdmin
        .from('carta_historial')
        .select('id', { count: 'exact', head: true })
        .eq('restaurante_id', restauranteId)
        .gte('published_at', `${hoyISO}T00:00:00Z`)
      if (!countErr && (count || 0) >= LIMITE_PUBLICACIONES_POR_DIA) {
        return Response.json(
          { error: `Has alcanzado el límite de ${LIMITE_PUBLICACIONES_POR_DIA} publicaciones por día.` },
          { status: 429 }
        )
      }
    }

    const publishedBy = auth.user?.email || null

    try {
      const { data, error } = await supabaseAdmin.rpc('publicar_simulacion', {
        p_restaurante_id: restauranteId,
        p_published_by:   publishedBy,
      })
      if (error) throw error
      return Response.json({ ok: true, lock: lockUsado, ...(data || {}) })
    } finally {
      // Libera el lock sea cual sea el método usado.
      if (lockUsado === 'rpc') {
        const { error: relErr } = await supabaseAdmin.rpc('release_publicar_lock', {
          p_restaurante_id: restauranteId,
        })
        if (relErr) console.error('[publicar] release_publicar_lock error:', relErr)
      } else {
        enCurso.delete(restauranteId)
      }
    }
  } catch (err) {
    console.error('[simulador/publicar POST]', err)
    return Response.json({ error: 'No se pudo publicar la carta.' }, { status: 500 })
  }
}
