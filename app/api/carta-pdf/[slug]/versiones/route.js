/**
 * GET /api/carta-pdf/[slug]/versiones
 *
 * F4 — Lista las versiones archivadas del PDF del restaurante. Mismo
 * gate de auth/plan que /generar y /datos. Devuelve hasta 20
 * versiones (la poda garantiza que no hay más).
 *
 * Respuesta:
 *   { versiones: [{ id, idioma, plantilla, bytes, paginas, nota, created_at }] }
 *
 * Si la migración NO está aplicada, devuelve { versiones: [] } con
 * header X-Versiones-Tabla-Pendiente: 1 (el editor muestra "pendiente
 * de activar" en lugar de error).
 */

import { requireRestaurantAccess } from '../../../_lib/auth'
import { supabaseAdmin } from '../../../../lib/supabaseAdmin'
import { getAdminEmail } from '../../../_lib/isConsultor'
import { puedeUsarEditorCarta } from '../../../../lib/plans'
import { listarVersiones, LIMITE_VERSIONES_POR_RESTAURANTE } from '../../../../lib/cartaPdfVersiones'
import { noStoreHeaders } from '../../../../lib/publicCacheHeaders'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req, { params }) {
  const slug = String((await params).slug || '').trim()
  if (!/^[a-z0-9_-]{1,120}$/i.test(slug)) {
    return Response.json({ error: 'Restaurante no encontrado.' }, { status: 404, headers: noStoreHeaders() })
  }

  const { data: restaurante, error } = await supabaseAdmin
    .from('restaurantes')
    .select('id, slug, plan, subscription_status')
    .eq('slug', slug)
    .maybeSingle()
  if (error || !restaurante) {
    return Response.json({ error: 'Restaurante no encontrado.' }, { status: 404, headers: noStoreHeaders() })
  }

  const auth = await requireRestaurantAccess(req, supabaseAdmin, restaurante.id)
  if (auth.error) {
    return Response.json({ error: auth.error }, { status: auth.status, headers: noStoreHeaders() })
  }
  const emailUsuario = (auth.user?.email || '').toLowerCase()
  const esAdmin = emailUsuario === getAdminEmail()
  if (!esAdmin && !puedeUsarEditorCarta(restaurante)) {
    return Response.json(
      { error: 'Tu plan no incluye el editor de carta.', code: 'PLAN_SIN_EDITOR_CARTA' },
      { status: 403, headers: noStoreHeaders() }
    )
  }

  const res = await listarVersiones(supabaseAdmin, restaurante.id, LIMITE_VERSIONES_POR_RESTAURANTE)
  if (!res.ok && res.codigo === 'TABLA_PENDIENTE') {
    return Response.json(
      { versiones: [], tabla_pendiente: true },
      { status: 200, headers: { ...noStoreHeaders(), 'X-Versiones-Tabla-Pendiente': '1' } }
    )
  }
  if (!res.ok) {
    return Response.json(
      { error: 'No se pudieron cargar las versiones.' },
      { status: 500, headers: noStoreHeaders() }
    )
  }
  // No devolvemos storage_path al cliente (defensa en profundidad).
  const versiones = res.versiones.map(v => ({
    id: v.id,
    idioma: v.idioma,
    plantilla: v.plantilla,
    bytes: v.bytes,
    paginas: v.paginas,
    nota: v.nota,
    created_at: v.created_at,
  }))
  return Response.json({ versiones }, { headers: noStoreHeaders() })
}
