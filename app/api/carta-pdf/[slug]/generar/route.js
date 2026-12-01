/**
 * POST /api/carta-pdf/[slug]/generar
 *
 * F4 — Genera la Carta PDF A4 en el servidor con Chromium headless y
 * devuelve application/pdf directamente. Reemplaza al flujo actual
 * de "abrir ventana + window.print()" cuando la feature flag
 * CARTA_PDF_SERVIDOR está ON (el editor cae al flujo antiguo si este
 * endpoint falla o se desactiva).
 *
 * Body: { lang: 'es'|'en', simulacion?: boolean, nota?: string }
 *
 * Seguridad:
 *   - Mismo gate que PATCH /api/admin/carta-pdf-config:
 *     requireRestaurantAccess (owner-by-email o admin) + plan con
 *     editor_carta. No se acepta ninguna URL/HTML del cliente: la
 *     ruta que se renderiza se construye desde el host del request
 *     + el slug propio.
 *   - El PDF se guarda en el bucket privado 'cartas-pdf' (si la
 *     migración está aplicada); descarga por URL firmada de 60 s.
 *
 * Diagnóstico (cabeceras de respuesta):
 *   X-Pdf-Ms-Total, X-Pdf-Ms-Launch, X-Pdf-Ms-Render
 *   X-Pdf-Bytes, X-Pdf-Pages
 *   X-Pdf-Version-Saved: 1|0
 *   X-Pdf-Rate-Limit-Soft: 1 (si el rate limit estaba en modo memoria)
 */

import { requireRestaurantAccess } from '../../../_lib/auth'
import { supabaseAdmin } from '../../../../lib/supabaseAdmin'
import { getAdminEmail } from '../../../_lib/isConsultor'
import { puedeUsarEditorCarta } from '../../../../lib/plans'
import { crearTokenBorradorCarta } from '../../../../lib/cartaPruebaToken'
import { normalizarOpcionesCartaPdf } from '../../../../lib/cartaPdfUtils'
import {
  adquirirLockGeneracion,
  liberarLockGeneracion,
  comprobarRateLimit,
  registrarIntentoRateLimitEnMemoria,
  launchChromium,
  renderizarPdfDeUrl,
  cerrarBrowser,
} from '../../../../lib/cartaPdfServidor'
import { guardarVersion } from '../../../../lib/cartaPdfVersiones'

// Vercel Hobby: máx 300s. Dejamos el máximo; una generación típica es
// ~5-10s, pero 80 vinos + plantilla papel pueden empujar a 30-40s.
export const maxDuration = 300
export const runtime = 'nodejs'
// Evita que Next intente serializar o cachear algo del endpoint.
export const dynamic = 'force-dynamic'

const IDIOMAS_VALIDOS = new Set(['es', 'en'])

function headersPdf({ msTotal, msLaunch, msRender, bytes, paginas, versionSaved, rateSoft, cabecerasContinuacion, pasadasCont, convergenteCont }) {
  const h = {
    'content-type': 'application/pdf',
    'cache-control': 'private, no-store, max-age=0',
    'X-Pdf-Ms-Total': String(msTotal),
    'X-Pdf-Ms-Launch': String(msLaunch),
    'X-Pdf-Ms-Render': String(msRender),
    'X-Pdf-Bytes': String(bytes),
    'X-Pdf-Version-Saved': versionSaved ? '1' : '0',
  }
  if (paginas != null) h['X-Pdf-Pages'] = String(paginas)
  if (rateSoft) h['X-Pdf-Rate-Limit-Soft'] = '1'
  if (cabecerasContinuacion != null) h['X-Pdf-Cont-Headers'] = String(cabecerasContinuacion)
  if (pasadasCont != null) h['X-Pdf-Cont-Passes'] = String(pasadasCont)
  if (convergenteCont === false) h['X-Pdf-Cont-Degraded'] = '1'
  return h
}

function nombreArchivo(slug, lang) {
  return `carta-${slug}${lang === 'en' ? '-en' : ''}.pdf`
}

function urlBaseDelRequest(req) {
  // Prioriza x-forwarded-host (Vercel) sobre host, siempre con https en prod.
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host')
  if (!host) return null
  // Si localhost, http; si no, https.
  const esLocal = /^(localhost|127\.|192\.168\.|10\.)/i.test(host)
  const proto = req.headers.get('x-forwarded-proto') || (esLocal ? 'http' : 'https')
  return `${proto}://${host}`
}

export async function POST(req, { params }) {
  const t0 = Date.now()
  const slug = String((await params).slug || '').trim()
  if (!/^[a-z0-9_-]{1,120}$/i.test(slug)) {
    return Response.json({ error: 'Restaurante no encontrado.' }, { status: 404 })
  }

  // Body parse + validación de lang/simulacion.
  let body = {}
  try { body = await req.json() } catch {}
  const lang = IDIOMAS_VALIDOS.has(String(body.lang || '').toLowerCase().trim())
    ? body.lang.toLowerCase().trim()
    : 'es'
  const simulacion = body.simulacion === true
  const nota = typeof body.nota === 'string' ? body.nota.slice(0, 400) : null

  // Resuelve restaurante por slug (sin filtrar por email aún: el admin
  // debe poder acceder a cualquiera). El acceso se valida después.
  const CAMPOS = 'id, slug, nombre, plan, subscription_status, color_fondo, color_acento, carta_pdf_opciones, carta_descripcion, carta_pie_texto, carta_mostrar_copa, carta_incluir_bodega_anada, carta_publica_activa'
  // Degradación 42703: v2 → v1 → base (igual que /datos y /config).
  async function leer(cols) {
    return supabaseAdmin.from('restaurantes').select(cols).eq('slug', slug).maybeSingle()
  }
  let { data: restaurante, error: errRest } = await leer(CAMPOS)
  if (errRest && errRest.code === '42703') {
    const sinV2 = CAMPOS.split(', ').filter(c => c !== 'carta_pdf_opciones').join(', ')
    const r = await leer(sinV2)
    restaurante = r.data; errRest = r.error
  }
  if (errRest || !restaurante) {
    return Response.json({ error: 'Restaurante no encontrado.' }, { status: 404 })
  }

  // Autorización: owner por email o admin.
  const auth = await requireRestaurantAccess(req, supabaseAdmin, restaurante.id)
  if (auth.error) {
    return Response.json({ error: auth.error }, { status: auth.status })
  }
  const emailUsuario = (auth.user?.email || '').toLowerCase()
  const esAdmin = emailUsuario === getAdminEmail()
  if (!esAdmin && !puedeUsarEditorCarta(restaurante)) {
    return Response.json(
      { error: 'Tu plan no incluye el editor de carta imprimible.', code: 'PLAN_SIN_EDITOR_CARTA' },
      { status: 403 }
    )
  }

  // Lock por restaurante (1 PDF a la vez). Si está ocupado, 429 corto.
  const lock = adquirirLockGeneracion(restaurante.id, 60_000)
  if (!lock.ok) {
    return Response.json(
      { error: 'Ya hay una carta generándose. Espera unos segundos y reintenta.', code: 'GENERACION_EN_CURSO' },
      { status: 429 }
    )
  }

  let browser = null
  try {
    // Rate limit.
    const rl = await comprobarRateLimit(supabaseAdmin, restaurante.id)
    if (!rl.ok) {
      return Response.json({
        error: `Has superado el límite de ${rl.codigo === 'RATE_LIMIT_HORA' ? '10 cartas por hora' : '40 cartas por día'}. Inténtalo en ${rl.espera}.`,
        code: rl.codigo,
      }, { status: 429 })
    }

    // Construye la URL de impresión (sobre el MISMO host del request).
    const baseUrl = urlBaseDelRequest(req)
    if (!baseUrl) {
      return Response.json({ error: 'No se pudo determinar la URL base.' }, { status: 500 })
    }
    const qs = new URLSearchParams({ lang, _: String(Date.now()) })
    if (simulacion) {
      // Token de borrador firmado — reutiliza el flujo F3. 2 minutos es
      // suficiente para que Chromium navegue y renderice.
      const tokenBorrador = crearTokenBorradorCarta(restaurante.id, { duracionMs: 2 * 60 * 1000 })
      qs.set('simulacion', '1')
      qs.set('token', tokenBorrador)
    }
    // NO añadimos ?print=1: no queremos invocar window.print() en el
    // contexto headless (el servidor usa page.pdf, no el diálogo del
    // navegador). Si la ruta recibiera print=1 podría llamarlo y
    // bloquearse.
    const printUrl = `${baseUrl}/imprimir/carta-pdf/${encodeURIComponent(slug)}?${qs.toString()}`

    // Launch + render con timeouts internos. En finally liberamos todo.
    // Las etapas (launch/navigate/render/save) quedan etiquetadas en el
    // error.stage para X-Pdf-Error-Stage y para los logs.
    const { browser: b, launchMs } = await launchChromium()
    browser = b
    const { pdfBuffer, renderMs, paginas, cabecerasContinuacion, pasadasCont, convergenteCont } = await renderizarPdfDeUrl(browser, printUrl, {
      bypassSecret: process.env.VERCEL_AUTOMATION_BYPASS_SECRET || null,
    })
    // Guardar versión. No bloquea la respuesta si falla la migración.
    const opcionesSnapshot = {
      lang,
      simulacion,
      ...normalizarOpcionesCartaPdf(restaurante.carta_pdf_opciones || {}),
      // Snapshot efectivo de colores que afectan al preset:
      color_fondo: restaurante.color_fondo || null,
      color_acento: restaurante.color_acento || null,
    }
    const plantilla = (restaurante.carta_pdf_opciones && restaurante.carta_pdf_opciones.plantilla) || null
    const save = await guardarVersion(supabaseAdmin, {
      restauranteId: restaurante.id,
      slug: restaurante.slug,
      idioma: lang,
      plantilla,
      opcionesSnapshot,
      pdfBuffer: Buffer.from(pdfBuffer),
      paginas,
      nota,
      createdBy: emailUsuario || null,
    })

    // Si la DB cuenta pero la versión no se guardó (tabla no aplicada),
    // añadimos al contador en memoria para que el rate limit "soft"
    // siga funcionando.
    if (!save.ok) registrarIntentoRateLimitEnMemoria(restaurante.id)

    const msTotal = Date.now() - t0
    return new Response(Buffer.from(pdfBuffer), {
      status: 200,
      headers: {
        ...headersPdf({
          msTotal,
          msLaunch: launchMs,
          msRender: renderMs,
          bytes: pdfBuffer.length || pdfBuffer.byteLength,
          paginas,
          versionSaved: save.ok,
          rateSoft: rl.soft,
          cabecerasContinuacion,
          pasadasCont,
          convergenteCont,
        }),
        'content-disposition': `attachment; filename="${nombreArchivo(slug, lang)}"`,
      },
    })
  } catch (err) {
    // Etapa: la lleva el propio error (launchChromium/renderizarPdfDeUrl
    // la etiquetan). Si llega sin stage (p. ej. error inesperado del
    // guardado de versión), caemos a 'save'.
    const stage = (err && typeof err === 'object' && err.stage) || 'save'
    // Log COMPLETO (stack incluido) para los logs de Vercel. El cliente
    // ve solo el 500 genérico + la cabecera X-Pdf-Error-Stage.
    console.error('[carta-pdf/generar]', {
      slug, stage,
      message: err?.message,
      stack: err?.stack,
    })
    return Response.json({
      error: 'No se pudo generar la carta. Vuelve a intentarlo.',
      code: 'GENERACION_FALLO',
    }, {
      status: 500,
      headers: { 'X-Pdf-Error-Stage': stage },
    })
  } finally {
    await cerrarBrowser(browser)
    liberarLockGeneracion(restaurante.id)
  }
}
