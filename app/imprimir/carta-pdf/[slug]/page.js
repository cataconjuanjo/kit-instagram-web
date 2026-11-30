'use client'

/**
 * /imprimir/carta-pdf/[slug]
 *
 * Ruta de impresión standalone (sin shell admin).
 *
 * - Usa la MISMA API pública que la carta QR (/api/public/restaurante/[slug]?carta=1).
 *   No requiere auth: el gate es el mismo que la carta pública (`carta_publica_activa`).
 * - Auto-print al cargar con `?print=1`.
 * - Diseñada para abrirse en una pestaña nueva desde /admin/carta-pdf/[slug].
 *
 * Decisión de acceso: la info impresa es la misma que ya se expone por QR;
 * no incluye ningún dato privado (coste, margen, proveedor). El bloqueo
 * por `carta_publica_activa` cubre el caso "no publicada todavía".
 */

import { useEffect, useMemo, useState, useRef } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import { CartaImprimible } from '../../../components/cartaImprimible/CartaImprimible'
import { classNameTodasLasVariables } from '../../../components/cartaImprimible/fonts.js'
import { normalizarIdioma } from '../../../components/cartaImprimible/i18n/index.js'
import {
  agruparVinosPorSeccion,
  colorTextoSegunFondo,
  normalizarOpcionesCartaPdf,
} from '../../../lib/cartaPdfUtils'
import { resolverTemaCarta } from '../../../lib/cartaPdfTema.js'
import { inyectarHeadersContinuacion } from '../../../lib/cartaPdfContHeaders.js'
import '../../../components/cartaImprimible/carta-imprimible.css'
import './imprimir-shell.css'

// Todas las clases .variable de las 24 fuentes de next/font/google se
// aplican al <main>. Así cualquier --cpdf-f-<id> que el componente use
// (seleccionada por opciones.fuente_titulo / fuente_cuerpo) está
// disponible. Sólo las 2 familias elegidas por el restaurante se embeben
// en el PDF resultante (Chromium subsetea).
const CLASS_FUENTES = classNameTodasLasVariables()

const DEFAULTS = {
  color_fondo: '#1a1a2e',
  color_acento: '#c9a96e',
  carta_descripcion: '',
  carta_pie_texto: '',
  carta_mostrar_copa: false,
  carta_incluir_bodega_anada: false,
}

export default function ImprimirCartaPdfPage() {
  const { slug } = useParams()
  const searchParams = useSearchParams()
  const autoPrint = searchParams.get('print') === '1'
  // Modo borrador: `?simulacion=1&token=…` consulta la ruta /borrador que
  // valida token firmado HMAC y devuelve la carta propuesta (estado
  // actual+nuevo del simulador), sin exigir carta_publica_activa.
  const modoBorrador = searchParams.get('simulacion') === '1'
  const tokenBorrador = searchParams.get('token') || ''
  // F3 multi-idioma: ?lang=es|en. Sin él → 'es' (default idéntico al
  // comportamiento anterior; test de regresión lo garantiza). Cualquier
  // otro valor ('fr', 'xx', números) se normaliza también a 'es'.
  const lang = normalizarIdioma(searchParams.get('lang'))

  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [datos, setDatos] = useState(null)
  const yaAutoImprimio = useRef(false)

  useEffect(() => {
    let cancelado = false
    async function cargar() {
      setCargando(true)
      setError('')
      try {
        // `_=<timestamp>` rompe cualquier capa intermedia (CDN, proxy, SW)
        // que pudiera servir una copia cacheada. Combinado con
        // `cache: 'no-store'` y `Cache-Control: no-store` en la API, garantiza
        // que el PDF siempre refleje la última configuración guardada.
        const bust = `_=${Date.now()}`
        const url = modoBorrador
          ? `/api/public/restaurante/${encodeURIComponent(slug)}/borrador?token=${encodeURIComponent(tokenBorrador)}&${bust}`
          : `/api/public/restaurante/${encodeURIComponent(slug)}?carta=1&${bust}`
        const resp = await fetch(url, { cache: 'no-store' })
        if (!resp.ok) {
          if (resp.status === 401 || resp.status === 403) {
            throw new Error('El enlace del borrador no es válido o ha caducado.')
          }
          if (resp.status === 404) throw new Error('Carta no publicada o restaurante no encontrado.')
          throw new Error('No se pudo cargar la carta.')
        }
        const json = await resp.json()
        if (cancelado) return
        if (!json?.restaurante) throw new Error('Respuesta sin restaurante.')
        setDatos(json)
      } catch (err) {
        if (!cancelado) setError(err?.message || 'Error cargando datos.')
      } finally {
        if (!cancelado) setCargando(false)
      }
    }
    cargar()
    return () => { cancelado = true }
  }, [slug, modoBorrador, tokenBorrador])

  // F3: nombre del archivo que sugerirá el navegador al imprimir/guardar
  // PDF. Chrome/Firefox usan document.title. ES = 'carta-<slug>', EN =
  // 'carta-<slug>-en'. Así el usuario que elige "Guardar como PDF" en
  // el diálogo de impresión ve el nombre correcto sin configurar nada.
  useEffect(() => {
    if (typeof document === 'undefined') return
    const prev = document.title
    document.title = `carta-${slug}${lang === 'en' ? '-en' : ''}`
    return () => { document.title = prev }
  }, [slug, lang])

  // Esperar a que las fuentes estén cargadas + un pequeño delay para imágenes.
  useEffect(() => {
    if (!autoPrint || cargando || error || yaAutoImprimio.current) return
    yaAutoImprimio.current = true
    let cancelado = false
    async function imprimir() {
      try {
        if (typeof document !== 'undefined' && document.fonts?.ready) {
          await document.fonts.ready
        }
      } catch {}
      if (cancelado) return
      setTimeout(() => { if (!cancelado) window.print() }, 400)
    }
    imprimir()
    return () => { cancelado = true }
  }, [autoPrint, cargando, error])

  const config = useMemo(() => {
    const rest = datos?.restaurante
    const color_fondo = rest?.color_fondo || DEFAULTS.color_fondo
    const color_acento = rest?.color_acento || DEFAULTS.color_acento
    // v2: `opciones` normalizado desde carta_pdf_opciones. Compat v1:
    // si carta_mostrar_copa=true y no hay copa_modo en opciones, se
    // infiere copa_modo='junto'.
    const opciones = normalizarOpcionesCartaPdf(rest?.carta_pdf_opciones)
    if (rest?.carta_mostrar_copa === true && opciones.copa_modo === 'no') {
      opciones.copa_modo = 'junto'
    }
    return {
      color_fondo,
      color_acento,
      color_texto: colorTextoSegunFondo(color_fondo),
      carta_descripcion: rest?.carta_descripcion ?? DEFAULTS.carta_descripcion,
      carta_pie_texto: rest?.carta_pie_texto ?? DEFAULTS.carta_pie_texto,
      carta_incluir_bodega_anada: rest?.carta_incluir_bodega_anada === true,
      carta_publica_activa: rest?.carta_publica_activa !== false,
      opciones,
    }
  }, [datos])

  /*
   * Inyectar las variables de color en <html> (document.documentElement).
   * Antes vivían solo en .cpdf-sheet con style inline y el <html>/<body>
   * caían a su fallback hardcoded #1a1a2e → banda oscura al final de la
   * última página cuando el fondo real es claro. Al ponerlas en <html>,
   * body y cualquier contenedor intermedio heredan el color correcto.
   * El cleanup borra las propiedades al desmontar para no contaminar
   * otras rutas de la SPA.
   */
  // Plantilla F1.1: para plantillas fijas (papel/bodega/moderna) el
  // fondo viene del preset, NO de la columna del restaurante. Resolver
  // el tema aquí para que html/body hereden el color correcto; sin
  // esto, Chrome imprimía bordes con el fondo del restaurante en la
  // última página (fuera del área de la hoja).
  const tema = useMemo(() => resolverTemaCarta(
    config.opciones, { restauranteAcento: config.color_acento, restauranteFondo: config.color_fondo }
  ), [config.opciones, config.color_acento, config.color_fondo])

  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--cpdf-bg', tema.fondo)
    root.style.setProperty('--cpdf-fg', tema.colorTexto)
    root.style.setProperty('--cpdf-accent', tema.acento)
    return () => {
      root.style.removeProperty('--cpdf-bg')
      root.style.removeProperty('--cpdf-fg')
      root.style.removeProperty('--cpdf-accent')
    }
  }, [tema.fondo, tema.colorTexto, tema.acento])

  const { secciones } = useMemo(
    // Pasamos el idioma para que los labels de secciones automáticas
    // (Tintos/Reds, Blancos/Whites...) salgan traducidos y el
    // localeCompare use es-ES / en-GB.
    () => agruparVinosPorSeccion(datos?.vinos || [], { idioma: lang }),
    [datos, lang]
  )

  const bodyClass = `cpdf-print-body ${CLASS_FUENTES}`
  const styleRoot = { '--cpdf-bg': tema.fondo }

  // F4 — Marcador que el renderer servidor (puppeteer) espera para
  // garantizar que la hoja está pintada con datos antes de capturar el
  // PDF. Lo ponemos en <html data-cpdf-ready="1"> solo cuando ya hemos
  // cargado y no hay error; antes de eso, puppeteer sigue esperando.
  // En el flujo de window.print() no afecta (el browser ignora el attr).
  //
  // Además, antes de marcar ready, inyecta las cabeceras de
  // continuación ("(cont.)") en cada sección que se parta entre
  // columnas o páginas. Lo hacemos aquí para que:
  //   (a) el PDF server-side las capture — puppeteer no dispara
  //       data-cpdf-ready='1' hasta que terminamos.
  //   (b) la ventana window.print() del flujo antiguo también las
  //       vea — este useEffect se ejecuta antes del setTimeout del
  //       auto-print.
  useEffect(() => {
    if (typeof document === 'undefined') return
    const listo = !cargando && !error && !!datos?.restaurante
    if (!listo) {
      document.documentElement.setAttribute('data-cpdf-ready', '0')
      return
    }
    let cancelado = false
    async function preparar() {
      try {
        if (document.fonts?.ready) await document.fonts.ready
      } catch {}
      if (cancelado) return
      // Primer intento tras fuentes listas.
      inyectarHeadersContinuacion(document, { idioma: lang })
      // Dos pasadas extra con requestAnimationFrame: la inyección de
      // un header puede desplazar vinos a la siguiente columna y crear
      // nuevas rupturas. Dos frames son suficientes para estabilizar
      // sin riesgo de bucle (el conjunto de rupturas es monotónico:
      // insertar headers sólo añade altura, nunca la quita).
      await new Promise(r => requestAnimationFrame(r))
      if (cancelado) return
      inyectarHeadersContinuacion(document, { idioma: lang })
      await new Promise(r => requestAnimationFrame(r))
      if (cancelado) return
      inyectarHeadersContinuacion(document, { idioma: lang })
      document.documentElement.setAttribute('data-cpdf-ready', '1')
    }
    preparar()
    return () => {
      cancelado = true
      document.documentElement.removeAttribute('data-cpdf-ready')
    }
  }, [cargando, error, datos, lang])

  if (cargando) {
    return <main className={bodyClass} style={styleRoot}><p className="cpdf-print-msg">Cargando…</p></main>
  }
  if (error) {
    return (
      <main className={bodyClass} style={styleRoot}>
        <p className="cpdf-print-msg cpdf-print-msg--error">{error}</p>
      </main>
    )
  }

  return (
    <main className={bodyClass} style={styleRoot} lang={lang}>
      <CartaImprimible
        restaurante={datos.restaurante}
        secciones={secciones}
        config={config}
        idioma={lang}
      />
    </main>
  )
}
