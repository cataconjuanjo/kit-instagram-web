/**
 * GET    /api/carta-pdf/[slug]/versiones/[id]  → URL firmada de descarga (60s)
 * DELETE /api/carta-pdf/[slug]/versiones/[id]  → borra versión + objeto
 *
 * F4 — Mismo gate de auth/plan que /generar. La ruta valida DOS
 * cosas antes de responder:
 *   1. El usuario tiene acceso al restaurante del `slug`.
 *   2. La versión `id` pertenece a ese mismo restaurante (defensa en
 *      profundidad — nunca confiar solo en el UUID del cliente).
 */

import { requireRestaurantAccess } from '../../../../_lib/auth'
import { supabaseAdmin } from '../../../../../lib/supabaseAdmin'
import { getAdminEmail } from '../../../../_lib/isConsultor'
import { puedeUsarEditorCarta } from '../../../../../lib/plans'
import {
  obtenerUrlFirmadaVersion,
  borrarVersion,
} from '../../../../../lib/cartaPdfVersiones'
import { noStoreHeaders } from '../../../../../lib/publicCacheHeaders'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function resolver(req, { params }) {
  const p = await params
  const slug = String(p.slug || '').trim()
  const versionId = String(p.id || '').trim()
  if (!/^[a-z0-9_-]{1,120}$/i.test(slug)) return { err: { status: 404, body: { error: 'Restaurante no encontrado.' } } }
  if (!UUID_RE.test(versionId)) return { err: { status: 404, body: { error: 'Versión no encontrada.' } } }

  const { data: restaurante, error } = await supabaseAdmin
    .from('restaurantes')
    .select('id, slug, plan, subscription_status')
    .eq('slug', slug)
    .maybeSingle()
  if (error || !restaurante) return { err: { status: 404, body: { error: 'Restaurante no encontrado.' } } }

  const auth = await requireRestaurantAccess(req, supabaseAdmin, restaurante.id)
  if (auth.error) return { err: { status: auth.status, body: { error: auth.error } } }
  const esAdmin = (auth.user?.email || '').toLowerCase() === getAdminEmail()
  if (!esAdmin && !puedeUsarEditorCarta(restaurante)) {
    return { err: { status: 403, body: { error: 'Tu plan no incluye el editor de carta.', code: 'PLAN_SIN_EDITOR_CARTA' } } }
  }
  return { restaurante, versionId }
}

export async function GET(req, ctx) {
  const r = await resolver(req, ctx)
  if (r.err) return Response.json(r.err.body, { status: r.err.status, headers: noStoreHeaders() })

  const res = await obtenerUrlFirmadaVersion(supabaseAdmin, r.restaurante.id, r.versionId)
  if (!res.ok) {
    if (res.codigo === 'TABLA_PENDIENTE') {
      return Response.json({ error: 'Las versiones aún no están disponibles.', code: 'TABLA_PENDIENTE' }, { status: 503, headers: noStoreHeaders() })
    }
    if (res.codigo === 'NO_ENCONTRADA') {
      return Response.json({ error: 'Versión no encontrada.' }, { status: 404, headers: noStoreHeaders() })
    }
    return Response.json({ error: 'No se pudo generar el enlace de descarga.' }, { status: 500, headers: noStoreHeaders() })
  }
  return Response.json({ url: res.url, version: {
    id: res.version.id,
    idioma: res.version.idioma,
    plantilla: res.version.plantilla,
    bytes: res.version.bytes,
    paginas: res.version.paginas,
    created_at: res.version.created_at,
    // El snapshot es DEL propio restaurante (no datos ajenos ni
    // costes); se devuelve para que el editor pueda "cargar esta
    // configuración" sin tener que volver a descargar el PDF.
    opciones_snapshot: res.version.opciones_snapshot || {},
  } }, { headers: noStoreHeaders() })
}

export async function DELETE(req, ctx) {
  const r = await resolver(req, ctx)
  if (r.err) return Response.json(r.err.body, { status: r.err.status, headers: noStoreHeaders() })

  const res = await borrarVersion(supabaseAdmin, r.restaurante.id, r.versionId)
  if (!res.ok) {
    if (res.codigo === 'TABLA_PENDIENTE') {
      return Response.json({ error: 'Las versiones aún no están disponibles.', code: 'TABLA_PENDIENTE' }, { status: 503, headers: noStoreHeaders() })
    }
    if (res.codigo === 'NO_ENCONTRADA') {
      return Response.json({ error: 'Versión no encontrada.' }, { status: 404, headers: noStoreHeaders() })
    }
    return Response.json({ error: 'No se pudo borrar la versión.' }, { status: 500, headers: noStoreHeaders() })
  }
  return Response.json({ ok: true }, { headers: noStoreHeaders() })
}
