import { requireRestaurantAccess } from '../../../_lib/auth'
import { supabaseAdmin } from '../../../../lib/supabaseAdmin'
import { getAdminEmail } from '../../../_lib/isConsultor'
import { puedeUsarEditorCarta } from '../../../../lib/plans'
import { noStoreHeaders } from '../../../../lib/publicCacheHeaders'
import { disenoPdfDigitalHabilitado } from '../../../../lib/cartaDigitalDisenoPdfFlag'

// GET /api/carta-pdf/[slug]/datos
//
// Datos necesarios para la vista previa del editor de carta PDF
// (CartaPdfEditor). Reemplaza las lecturas directas con cliente anon
// que hacía /admin/carta-pdf/[slug] (restaurantes + vinos).
//
// Seguridad:
//   - Bearer token. requireRestaurantAccess ya resuelve el restaurante_id
//     a partir del slug + owner-check / admin-bypass.
//   - El owner debe tener `editor_carta` en el plan (pro+); el admin
//     pasa sin más (igual que en todas las /api/admin/*).
//   - Nunca devuelve coste_compra, catalogo_vino_id, proveedor_id ni
//     proveedor_nombre de los vinos. Esos datos viven en el catálogo
//     privado y solo salen por /api/simulador* con catalogo_consultor.
//
// Siempre no-store: los cambios que el editor hace en /api/admin/carta-pdf-config
// deben verse inmediatamente en la siguiente carga.
const CAMPOS_RESTAURANTE = [
  'id', 'slug', 'nombre', 'email',
  'color_fondo', 'color_acento', 'color_primario',
  'logo_url', 'carta_pie_texto', 'carta_publica_activa',
  'plan', 'subscription_status',
  'carta_descripcion', 'carta_mostrar_copa', 'carta_incluir_bodega_anada',
  'carta_pdf_opciones',
]

// Campos de vinos. coste_compra se excluye deliberadamente: el editor no
// lo necesita (la vista previa solo muestra precio_botella / precio_copa).
const CAMPOS_VINO = [
  'id', 'nombre', 'bodega', 'tipo', 'region', 'uva', 'anada',
  'precio_botella', 'precio_copa', 'activo',
]

export async function GET(req, { params }) {
  try {
    const slug = String((await params).slug || '').trim()
    if (!/^[a-z0-9_-]{1,120}$/i.test(slug)) {
      return Response.json({ error: 'Restaurante no encontrado.' }, { status: 404, headers: noStoreHeaders() })
    }

    // Fallback 42703: v1+v2 → v1 → base (misma degradación que /admin/*).
    async function leerRest(cols) {
      return supabaseAdmin
        .from('restaurantes')
        .select(cols)
        .eq('slug', slug)
        .single()
    }
    let { data: restaurante, error } = await leerRest(CAMPOS_RESTAURANTE.join(', '))
    if (error && error.code === '42703') {
      const sinV2 = CAMPOS_RESTAURANTE.filter(c => c !== 'carta_pdf_opciones').join(', ')
      let retry = await leerRest(sinV2)
      if (retry.error && retry.error.code === '42703') {
        const sinV1V2 = CAMPOS_RESTAURANTE.filter(c => !['carta_pdf_opciones', 'carta_descripcion', 'carta_mostrar_copa', 'carta_incluir_bodega_anada'].includes(c)).join(', ')
        retry = await leerRest(sinV1V2)
      }
      restaurante = retry.data
      error = retry.error
    }

    if (error || !restaurante) {
      return Response.json({ error: 'Restaurante no encontrado.' }, { status: 404, headers: noStoreHeaders() })
    }

    // Autorización: owner o admin. requireRestaurantAccess cubre ambos.
    const auth = await requireRestaurantAccess(req, supabaseAdmin, restaurante.id)
    if (auth.error) {
      return Response.json({ error: auth.error }, { status: auth.status, headers: noStoreHeaders() })
    }

    // Plan: el owner necesita editor_carta. El admin salta este control
    // (igual que /api/admin/*).
    const emailUsuario = (auth.user?.email || '').toLowerCase()
    const esAdmin = emailUsuario === getAdminEmail()
    if (!esAdmin && !puedeUsarEditorCarta(restaurante)) {
      return Response.json(
        { error: 'Plan no incluye el editor de carta.' },
        { status: 403, headers: noStoreHeaders() }
      )
    }

    const { data: vinosData, error: errVinos } = await supabaseAdmin
      .from('vinos')
      .select(CAMPOS_VINO.join(', '))
      .eq('restaurante_id', restaurante.id)
      .eq('activo', true)

    if (errVinos) {
      console.error('[carta-pdf/datos]', { slug, code: errVinos.code, message: errVinos.message })
      return Response.json({ error: 'No se pudieron cargar los vinos.' }, { status: 500, headers: noStoreHeaders() })
    }

    // Proyectar vinos: solo las claves del catálogo propio del
    // restaurante. Nunca coste_compra, catalogo_vino_id, proveedor_id
    // ni proveedor_nombre (defensa en profundidad: tampoco los hemos
    // pedido en el SELECT).
    const vinos = (vinosData || []).map(v => ({
      id: v.id,
      nombre: v.nombre,
      bodega: v.bodega || null,
      tipo: v.tipo || null,
      region: v.region || null,
      uva: v.uva || null,
      anada: v.anada || null,
      precio_botella: v.precio_botella ?? null,
      precio_copa: v.precio_copa ?? null,
      activo: true,
    }))

    // F4 — expone al cliente qué capacidades del servidor están
    // activas, para que el editor decida si usar el flujo nuevo
    // (PDF servidor) o el antiguo (window.print). NO devolvemos
    // secretos, solo flags booleanos. Flag OFF por defecto en
    // producción; se activa por despliegue (preview de la rama).
    const features = {
      carta_pdf_servidor: process.env.CARTA_PDF_SERVIDOR === '1' || process.env.CARTA_PDF_SERVIDOR === 'true',
    }
    // Carta digital con diseño PDF: solo si el flag de entorno lo habilita
    // para este slug. La casilla se lee en consulta aparte y tolerante
    // (si la migración 0018 no está aplicada → false, sin error).
    if (disenoPdfDigitalHabilitado(restaurante.slug)) {
      features.carta_digital_diseno_pdf = true
      let casilla = false
      try {
        const { data: fila, error: errCasilla } = await supabaseAdmin
          .from('restaurantes')
          .select('carta_digital_diseno_pdf')
          .eq('id', restaurante.id)
          .maybeSingle()
        if (errCasilla) features.carta_digital_diseno_pdf_pendiente = true
        else casilla = fila?.carta_digital_diseno_pdf === true
      } catch {
        features.carta_digital_diseno_pdf_pendiente = true
      }
      restaurante.carta_digital_diseno_pdf = casilla
    }
    return Response.json({ restaurante, vinos, features }, { headers: noStoreHeaders() })
  } catch (err) {
    console.error('[carta-pdf/datos GET]', err)
    return Response.json({ error: 'No se pudieron cargar los datos del editor.' }, { status: 500, headers: noStoreHeaders() })
  }
}
