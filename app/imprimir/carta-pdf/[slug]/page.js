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
import { sufijoContinuacion } from '../../../lib/cartaPdfContHeaders.js'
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
  // Nota (fix/carta-pdf-menores): la inyección automática de cabeceras
  // de continuación "(cont.)" en el cliente NO funciona en modo screen
  // porque la fragmentación de columnas y páginas que ocurre en print
  // es distinta: en screen con `columns:2; column-fill:balance` la
  // sección "Tintos" cabe entera en la col izquierda del viewport
  // 1240px, y en print se parte entre col derecha pág 1 y col izq
  // pág 2 en A4 (viewport 794pt). Por eso delegamos la detección al
  // SERVIDOR (ver cartaPdfServidor.js → renderizarPdfDeUrl), que:
  //   1) genera un PDF intermedio,
  //   2) analiza las coordenadas (x,y) de cada vino con pdf-parse,
  //   3) decide dónde inyectar llamando a __cpdfInyectarContEnIndices,
  //   4) regenera el PDF definitivo con las cabeceras.
  // Aquí sólo exponemos los dos helpers que el servidor usa y
  // marcamos data-cpdf-ready='1' en cuanto el DOM está pintado.
  useEffect(() => {
    if (typeof document === 'undefined') return
    const listo = !cargando && !error && !!datos?.restaurante
    if (!listo) {
      document.documentElement.setAttribute('data-cpdf-ready', '0')
      return
    }
    let cancelado = false
    const sufijo = sufijoContinuacion(lang)
    // Helper 1: devuelve la lista de vinos en orden DOM, cada uno con
    // su nombre (textContent) y la seccionLabel a la que pertenece. El
    // servidor cruzará esta lista con las coordenadas del PDF.
    window.__cpdfListaVinos = () => {
      const secciones = Array.from(document.querySelectorAll('.cpdf-section'))
      const lista = []
      let index = 0
      for (const sec of secciones) {
        const seccionLabel = sec.querySelector('.cpdf-section__title')?.textContent || ''
        const vinos = sec.querySelectorAll(':scope > .cpdf-vino, :scope > .cpdf-section__grupo > .cpdf-vino')
        for (const v of vinos) {
          const nombre = v.querySelector('.cpdf-vino__nombre')?.textContent || ''
          lista.push({ nombre, seccionLabel, index: index++ })
        }
      }
      return lista
    }
    // Helper 2: inyecta cabeceras clonadas antes de los vinos en los
    // índices indicados (orden DOM global, el mismo que devuelve
    // __cpdfListaVinos). Idempotente: limpia las cabeceras --cont
    // previas antes de inyectar.
    //
    // Acepta cada entrada como objeto `{index, tipo:'columna'|'pagina'}`
    // o como número (equivalente a `{index, tipo:'columna'}`). El
    // `tipo` se escribe como `data-ruptura` en el header clonado para
    // que el CSS aplique `break-before: column|page`, forzando al
    // motor a hacer el salto ANTES del header. Sin ese break, el
    // column-fill:balance redistribuye y empuja un vino de col izq a
    // col der por encima del header — el header queda a mitad de
    // columna. Ver verificación en scratchpad/_diag_reflow.mjs del
    // commit de este fix.
    window.__cpdfInyectarContEnIndices = (items) => {
      document.querySelectorAll('.cpdf-section__header--cont').forEach(n => n.remove())
      const secciones = Array.from(document.querySelectorAll('.cpdf-section'))
      // Reconstruye el array paralelo (sec, header, v) en el mismo
      // orden en que __cpdfListaVinos lo generó.
      const entradas = []
      for (const sec of secciones) {
        const header = sec.querySelector(':scope > .cpdf-section__header')
        const vinos = sec.querySelectorAll(':scope > .cpdf-vino, :scope > .cpdf-section__grupo > .cpdf-vino')
        for (const v of vinos) entradas.push({ header, v })
      }
      const normalizados = (Array.isArray(items) ? items : [])
        .map(it => (typeof it === 'number' ? { index: it, tipo: 'columna' } : it))
        .filter(it => it && Number.isInteger(it.index))
      // De-dup por index, el primero gana.
      const vistos = new Set()
      const unicos = []
      for (const it of normalizados) {
        if (!vistos.has(it.index)) { vistos.add(it.index); unicos.push(it) }
      }
      // Insertamos de atrás hacia delante para no invalidar índices.
      const ordenados = unicos.sort((a, b) => b.index - a.index)
      let insertadas = 0
      for (const it of ordenados) {
        const entry = entradas[it.index]
        if (!entry || !entry.header || !entry.v || !entry.v.parentNode) continue
        const clon = entry.header.cloneNode(true)
        clon.classList.add('cpdf-section__header--cont')
        clon.setAttribute('aria-hidden', 'true')
        const tipo = it.tipo === 'pagina' ? 'pagina' : 'columna'
        clon.setAttribute('data-ruptura', tipo)
        const titulo = clon.querySelector('.cpdf-section__title')
        if (titulo) titulo.textContent = `${titulo.textContent || ''}${sufijo}`
        entry.v.parentNode.insertBefore(clon, entry.v)
        insertadas++
      }
      return insertadas
    }
    // Esperamos a que las fuentes carguen antes de marcar ready — así
    // puppeteer mide con la tipografía ya aplicada (si no, los anchos
    // de los nombres cambian entre la primera page.pdf y la segunda).
    async function marcarReady() {
      try {
        if (document.fonts?.ready) await document.fonts.ready
      } catch {}
      if (cancelado) return
      document.documentElement.setAttribute('data-cpdf-ready', '1')
    }
    marcarReady()
    return () => {
      cancelado = true
      document.documentElement.removeAttribute('data-cpdf-ready')
      try {
        delete window.__cpdfListaVinos
        delete window.__cpdfInyectarContEnIndices
      } catch {}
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
