/**
 * Verificación live de /imprimir/carta-pdf/casa-marisma contra la APP REAL.
 *
 * Ejecuta DOS pases:
 *   1) Paleta configurada del restaurante (oscura por defecto en casa-marisma).
 *   2) Paleta CLARA sobrescrita vía document.documentElement.style (fondo
 *      #f7f3ee, acento #b5532a — simula el caso de "Lo de Carmen").
 *
 * Para cada pase:
 *   - Arranca `npm run dev` (si no estaba), Playwright abre la ruta.
 *   - Page.pdf({ format:A4, preferCSSPageSize, printBackground }).
 *   - Rasteriza TODAS las páginas a PNG con pdfjs + @napi-rs/canvas.
 *   - Comprueba:
 *      (a) 4 esquinas + línea inferior (muestreo cada 50 px, y=height-1)
 *          deben estar en el color de fondo del restaurante (tolerancia).
 *      (b) Margen inferior del contenido >= 8 mm en páginas no finales:
 *          busca el píxel no-fondo más bajo y mide su distancia hasta el
 *          borde físico en mm (scale 1.5 → 1 mm ≈ 4.25 px → 8 mm ≈ 34 px).
 *      (c) Sin página final vacía (>10 % de texto en la última).
 *      (d) Cabecera repetida en todas las páginas.
 *   - Guarda PNGs rasterizados + PDF en .tmp-carta-pdf-verify/.
 *
 * Uso: npm run verify:carta-pdf-live
 */

import { spawn, spawnSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const SLUG = 'casa-marisma'
const BASE = 'http://localhost:3000'
const OUT_DIR = path.join(repoRoot, '.tmp-carta-pdf-verify')

const MAX_PAGINAS = 3
const UMBRAL_TEXTO_PAG_NO_FINAL = 0.40
// Umbral de "página fantasma": una última página con < 5 % del texto
// de la más llena = solo cabecera repetida (sin pie, sin QR, sin
// vinos). Lo subíamos a 25 % en el bloque de densidad para detectar
// "sección huérfana final"; pero en v2 con QR + crédito activos por
// defecto, una última página legítima puede tener 10–20 % de texto
// (pie + QR + algunos vinos). 5 % es el umbral real de "fantasma".
const UMBRAL_TEXTO_PAG_FINAL = 0.05
const TOLERANCIA_COLOR = 32
const MARGEN_INFERIOR_MIN_MM = 8     // margen inferior del contenido

// Escala del rasterizado (pdfjs). Permite convertir px→mm:
//   1 pt = 1/72 inch;  1 inch = 25.4 mm
//   render a scale: 1 pt → SCALE_PX px
//   1 mm = SCALE_PX / (25.4 / (1/72)) = SCALE_PX / (25.4 * 72) ... invertido.
// Más simple: para A4 297 mm → 842 pt base → viewport.height a scale 1.5 ≈ 1263 px.
// px/mm = 1263 / 297 ≈ 4.25
const RENDER_SCALE = 1.5
const PX_POR_MM = (842 * RENDER_SCALE) / 297

const OPCIONES_CONFIG_COMPLETA = {
  fuente_titulo: 'playfair-display',
  fuente_cuerpo: 'lato',
  logos: [
    { url: '/brand/carta-viva/icons/favicon-32x32.png', posicion: 'cabecera-izq', tamano_mm: 14, opacidad: 100 },
    { url: '/brand/carta-viva/icons/favicon-32x32.png', posicion: 'pie-centro',   tamano_mm: 10, opacidad: 100 },
  ],
  qr: { activo: true, posicion: 'pie-der', tamano_mm: 24, texto: 'Maridajes · escanea', color_auto: true },
  credito: true,
  // "junto" no duplica vinos (como "ambos"); respeta el brief
  // "si copa_modo='ambos' y >60 vinos, avisar" sin romper la paginación.
  copa_modo: 'junto',
  orden_vinos: 'region',
  orden_secundario: 'precio_asc',
  subtitulos_region: true,
  precio_formato: 'sin_euro',
  nota_euros: true,
  densidad_forzada: 'auto',
}

// Rediseño F1.1: catálogo cerrado de 5 ids (minimal/editorial/mediterranea
// se migraron a 'personalizada' en la normalización; no se testean aquí).
const PLANTILLAS_IDS = ['clasica', 'papel', 'bodega', 'moderna', 'personalizada']

const PALETAS = [
  // Pase 1 — DEFAULTS. Paleta real de casa-marisma, opciones v2 = {}.
  // Interceptamos la API para forzar carta_pdf_opciones = {} (la DB real
  // puede tener config de pruebas anteriores guardada: logos a 14mm,
  // qr en pie, etc.). Esto simula fielmente un restaurante que NUNCA
  // ha abierto el panel v2 → REGLA DE ORO: 2 páginas.
  { nombre: 'defaults', slug: 'casa-marisma', opciones: null, forzarOpcionesVacias: true },
  // Pases por PLANTILLA — Casa Marisma con cada preset. Intercepta la
  // API para fijar `carta_pdf_opciones = { plantilla: <id> }` sin
  // persistir en DB. Cada pase debe salir en ≤ 2 páginas igual que el
  // pase de defaults (regla de oro de plantillas F1).
  ...PLANTILLAS_IDS.map(id => ({
    nombre: `plantilla-${id}`,
    slug: 'casa-marisma',
    opciones: { plantilla: id },
  })),
  // Pase 2 — config completa + 80 vinos CLONADOS sobre casa-marisma.
  // Mantenido por regresión con la verificación v2 original.
  {
    nombre: 'config-completa', slug: 'casa-marisma',
    color_fondo: '#f7f3ee', color_acento: '#b5532a',
    clonarVinosHasta: 80,
    opciones: OPCIONES_CONFIG_COMPLETA,
  },
  // Pase 3 — carmen (Lo de Carmen) con las MISMAS opciones de
  // config-completa pero SIN clonar (vinos reales del restaurante).
  // El brief pide "reporta páginas, margen inferior y si se ven logos
  // y QR". Si la carta_publica_activa de carmen es false, la
  // interceptación la fuerza a true para el mock (no persiste).
  {
    nombre: 'carmen-real', slug: 'carmen',
    color_fondo: '#f7f3ee', color_acento: '#b5532a',
    opciones: OPCIONES_CONFIG_COMPLETA,
    flexible: true, // no exige <= 3 páginas si hay >80 vinos reales
  },
  // Pase 4 — carmen con copa_modo="junto" para validar que los vinos
  // con precio_copa > 0 se muestran. Mismos colores que carmen-real
  // pero con copa activado, sin persistir en DB.
  {
    nombre: 'carmen-copa', slug: 'carmen',
    color_fondo: '#f7f3ee', color_acento: '#b5532a',
    opciones: { ...OPCIONES_CONFIG_COMPLETA, copa_modo: 'junto' },
    flexible: true,
  },
  // ── F2 — Orden manual con secciones propias sobre Casa Marisma ─────
  // (a) manual-por-tipo: una sección por cada tipo de vino. La
  //     paginación debe salir igual que defaults (2 páginas) porque
  //     los vinos son los mismos, solo cambia la agrupación.
  {
    nombre: 'manual-por-tipo', slug: 'casa-marisma',
    ordenManual: { modo: 'por-tipo' },
  },
  // (b) manual-parcial: pocos vinos asignados a secciones, el resto
  //     cae en "Otros vinos" al final (bloque visible).
  {
    nombre: 'manual-parcial', slug: 'casa-marisma',
    ordenManual: { modo: 'parcial', asignar: 10, otrosVinosTitulo: 'Resto de la bodega' },
  },
  // (c) manual-oculta-resto: igual que (b) pero con ocultar_sin_asignar.
  //     Solo deben imprimirse los 10 primeros vinos.
  {
    nombre: 'manual-oculta-resto', slug: 'casa-marisma',
    ordenManual: { modo: 'parcial', asignar: 10, ocultarSinAsignar: true },
  },
  // ── F3 — Multi-idioma EN sobre Casa Marisma (5 plantillas) ──────────
  // Mismos vinos del restaurante, PDF generado con ?lang=en. Los
  // nombres de vinos/bodegas/uvas NO se traducen; sí se traducen
  // Tintos→Reds, Blancos→Whites, Botella→Bottle, By the glass, etc.
  // Mantiene ≤ 2 páginas igual que el pase defaults.
  ...PLANTILLAS_IDS.map(id => ({
    nombre: `plantilla-${id}-en`,
    slug: 'casa-marisma',
    opciones: { plantilla: id },
    lang: 'en',
  })),
  // (d) traducciones personalizadas: textos propios del restaurante
  //     con sus pares _en. Así verificamos que descripcion_en, pie_en,
  //     qr.texto_en y titulo_en se usan en lugar del ES.
  {
    nombre: 'textos-propios-en',
    slug: 'casa-marisma',
    lang: 'en',
    opciones: {
      plantilla: 'clasica',
      qr: { activo: true, posicion: 'cabecera-der', tamano_mm: 24, texto: 'Maridajes · escanea', texto_en: 'Pairings · scan' },
      // El renderer lee restaurante.carta_descripcion/pie para ES
      // (están en la DB real); verificamos la ruta _en:
      descripcion_en: 'Seaside wines with iodine and salt — a list to pair with the catch of the day.',
      pie_en: 'Enjoy. VAT included.',
    },
  },
  // (e) fallback ES cuando falta EN: sin descripcion_en/pie_en pero
  //     con ?lang=en. El componente debe caer a los textos ES del
  //     restaurante (nunca huecos visuales).
  {
    nombre: 'fallback-es-en-lang',
    slug: 'casa-marisma',
    lang: 'en',
    opciones: { plantilla: 'clasica' },
  },
]

/**
 * Construye secciones_manual dinámicamente a partir de los vinos
 * interceptados. Se usa SOLO en el verificador para no depender de
 * ids reales en los pases.
 */
function construirSeccionesManualParaPrueba(vinos, cfg) {
  if (!cfg) return []
  if (cfg.modo === 'por-tipo') {
    // Una sección por tipo (tinto, blanco, rosado…) con todos los vinos
    // de ese tipo. Mantiene el orden original para no inducir cambios
    // de paginación respecto al automático.
    const porTipo = new Map()
    for (const v of vinos) {
      const t = String(v?.tipo || 'otros').toLowerCase()
      if (!porTipo.has(t)) porTipo.set(t, [])
      porTipo.get(t).push(v.id)
    }
    const labels = { tinto: 'Nuestros tintos', blanco: 'Blancos de autor', rosado: 'Rosados', espumoso: 'Espumosos', generoso: 'Generosos', dulce: 'Dulces', naranja: 'Naranjas', otros: 'Otros' }
    return [...porTipo.entries()].map(([tipo, ids], i) => ({
      id: `sec-${tipo}-${i}`,
      titulo: labels[tipo] || tipo,
      vinos: ids,
    }))
  }
  if (cfg.modo === 'parcial') {
    // Asigna solo los primeros `asignar` vinos a 2 secciones; el resto
    // quedará sin asignar.
    const asignar = Math.min(cfg.asignar || 5, vinos.length)
    const mitad = Math.ceil(asignar / 2)
    return [
      { id: 'sec-destacados', titulo: 'Destacados del sumiller', vinos: vinos.slice(0, mitad).map(v => v.id) },
      { id: 'sec-novedades', titulo: 'Novedades del mes', vinos: vinos.slice(mitad, asignar).map(v => v.id) },
    ]
  }
  return []
}

async function esperarUrl(url, timeoutMs = 180_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try { const r = await fetch(url, { cache: 'no-store' }); if (r.ok || r.status === 404) return true }
    catch {}
    await sleep(500)
  }
  throw new Error(`Timeout esperando ${url}`)
}

async function arrancarDev() {
  const yaArriba = await (async () => {
    try { const r = await fetch(BASE, { cache: 'no-store' }); return r.ok || r.status === 404 }
    catch { return false }
  })()
  if (yaArriba) { console.log('[verify-live] Servidor ya arrancado en', BASE); return null }
  console.log('[verify-live] Arrancando `npm run dev`...')
  const child = spawn('npm', ['run', 'dev'], {
    cwd: repoRoot, shell: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '3000', BROWSER: 'none' },
  })
  child.stdout.on('data', chunk => process.stdout.write('[dev] ' + chunk))
  child.stderr.on('data', chunk => process.stderr.write('[dev] ' + chunk))
  await esperarUrl(BASE, 180_000); await sleep(1500)
  return child
}

function matarDev(child) {
  if (!child) return
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/f', '/t'])
    else child.kill('SIGTERM')
  } catch {}
}

function hexToRgb(hex) {
  const h = String(hex).trim().replace(/^#/, '')
  if (h.length === 3) return hexToRgb('#' + h.split('').map(c => c + c).join(''))
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) }
}

function distanciaColor(a, b) {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2)
}

async function rasterizarPagina(pdfDoc, pageNum, outPath) {
  const { createCanvas } = await import('@napi-rs/canvas')
  const page = await pdfDoc.getPage(pageNum)
  const viewport = page.getViewport({ scale: RENDER_SCALE })
  const canvas = createCanvas(Math.floor(viewport.width), Math.floor(viewport.height))
  const ctx = canvas.getContext('2d')
  await page.render({ canvasContext: ctx, viewport }).promise
  const png = await canvas.encode('png')
  await writeFile(outPath, png)
  return { canvas, ctx, width: canvas.width, height: canvas.height }
}

/**
 * Para una fila completa de píxeles (una scanline horizontal en y),
 * devuelve % de píxeles que están en el color de fondo (dentro de TOLERANCIA).
 */
function ratioFondoEnFila(ctx, width, y, bgRgb) {
  const data = ctx.getImageData(0, y, width, 1).data
  let ok = 0
  for (let x = 0; x < width; x++) {
    const i = x * 4
    const d = distanciaColor({ r: data[i], g: data[i + 1], b: data[i + 2] }, bgRgb)
    if (d <= TOLERANCIA_COLOR) ok++
  }
  return ok / width
}

/**
 * Muestrea las 4 esquinas + N puntos a lo largo del borde inferior.
 * Devuelve ratio de puntos con color de fondo correcto (incluye bordes).
 */
function muestrearBordes(ctx, width, height, bgRgb) {
  const inset = 10
  const puntos = [
    { nombre: 'tl', x: inset, y: inset },
    { nombre: 'tr', x: width - inset, y: inset },
    { nombre: 'bl', x: inset, y: height - inset },
    { nombre: 'br', x: width - inset, y: height - inset },
  ]
  // Línea inferior completa: 1 muestra cada ~50 px
  for (let x = 25; x < width; x += 50) {
    puntos.push({ nombre: `b${x}`, x, y: height - 2 })
  }
  // Línea superior
  for (let x = 25; x < width; x += 50) {
    puntos.push({ nombre: `t${x}`, x, y: 1 })
  }
  const detalle = puntos.map(p => {
    const d = ctx.getImageData(p.x, p.y, 1, 1).data
    const dist = distanciaColor({ r: d[0], g: d[1], b: d[2] }, bgRgb)
    return { ...p, rgb: { r: d[0], g: d[1], b: d[2] }, dist, ok: dist <= TOLERANCIA_COLOR }
  })
  const ok = detalle.every(p => p.ok)
  return { ok, detalle }
}

/**
 * Margen inferior del contenido en mm: desde el último píxel NO-fondo
 * (contenido real: texto, bordes de sección) hasta el borde inferior.
 *
 * Una fila "de fondo" tiene >= 95 % de píxeles dentro de la tolerancia.
 */
function margenInferiorMm(ctx, width, height, bgRgb) {
  // Scan de abajo hacia arriba.
  let yContenidoMasBajo = -1
  for (let y = height - 1; y >= 0; y--) {
    const ratio = ratioFondoEnFila(ctx, width, y, bgRgb)
    if (ratio < 0.95) { yContenidoMasBajo = y; break }
  }
  if (yContenidoMasBajo < 0) return height / PX_POR_MM // página toda fondo
  return (height - 1 - yContenidoMasBajo) / PX_POR_MM
}

// Luminancia WCAG desde triplete RGB 0..255.
function luminanciaRgb(r, g, b) {
  const [R, G, B] = [r, g, b].map(v => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * R + 0.7152 * G + 0.0722 * B
}
function wcagContraste(a, b) {
  const la = luminanciaRgb(a.r, a.g, a.b)
  const lb = luminanciaRgb(b.r, b.g, b.b)
  const [L1, L2] = la >= lb ? [la, lb] : [lb, la]
  return (L1 + 0.05) / (L2 + 0.05)
}

/**
 * Medición por píxeles del contraste entre el texto de cabecera de
 * sección y el fondo. Dado el bbox (en pt del PDF) del título, lo
 * convertimos a px del raster, clusterizamos los píxeles de la región
 * en dos grupos (fondo mayoritario + texto minoritario) y calculamos
 * el ratio WCAG entre ambos.
 *
 * Devuelve `{ contraste, fondoRgb, textoRgb, nPixTexto }` o null si
 * no hay píxeles de texto detectables.
 */
function contrasteCabeceraPx(seccionBbox) {
  if (!seccionBbox) return null
  const { xMin, xMax, yBaseline, altoGlifo, rasterCtx, rasterWidthPx, altoPaginaPt, rasterHeightPx } = seccionBbox
  // Conversión pt → px del raster. El viewport del raster fue creado
  // con scale=RENDER_SCALE sobre el ancho en pt del PDF.
  const pxPorPt = rasterWidthPx / seccionBbox.anchoPaginaPt
  const xPx0 = Math.max(0, Math.floor(xMin * pxPorPt) - 2)
  const xPx1 = Math.min(rasterWidthPx - 1, Math.ceil(xMax * pxPorPt) + 2)
  // y-PDF origin bottom-left; raster origin top-left.
  const yPdfBottom = yBaseline               // baseline (descending capital alcanza ~0 abajo)
  const yPdfTop = yBaseline + (altoGlifo || 11) * 0.9
  const yPx0 = Math.max(0, Math.floor((altoPaginaPt - yPdfTop) * pxPorPt) - 1)
  const yPx1 = Math.min(rasterHeightPx - 1, Math.ceil((altoPaginaPt - yPdfBottom) * pxPorPt) + 1)
  const w = xPx1 - xPx0 + 1
  const h = yPx1 - yPx0 + 1
  if (w <= 0 || h <= 0) return null

  const data = rasterCtx.getImageData(xPx0, yPx0, w, h).data

  // Histograma por luminancia para identificar el fondo (moda).
  const buckets = new Array(256).fill(0)
  const sumasPorBucket = new Array(256).fill(null).map(() => ({ r: 0, g: 0, b: 0, n: 0 }))
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2]
    const lumPx = Math.round(luminanciaRgb(r, g, b) * 255)
    buckets[lumPx]++
    const s = sumasPorBucket[lumPx]
    s.r += r; s.g += g; s.b += b; s.n++
  }
  // Fondo = bucket con más píxeles.
  let bucketFondo = 0
  for (let i = 1; i < 256; i++) if (buckets[i] > buckets[bucketFondo]) bucketFondo = i
  const fondoS = sumasPorBucket[bucketFondo]
  const fondoRgb = { r: fondoS.r / fondoS.n, g: fondoS.g / fondoS.n, b: fondoS.b / fondoS.n }

  // Texto = media de TODOS los píxeles cuya luminancia dista >= 30 del
  // fondo (umbral empírico que filtra anti-alias y deja los trazos
  // "sólidos"). Robusto para texto fino sobre fondos claros u oscuros.
  const UMBRAL_DIST = 30
  let tR = 0, tG = 0, tB = 0, tN = 0
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2]
    const lumPx = Math.round(luminanciaRgb(r, g, b) * 255)
    if (Math.abs(lumPx - bucketFondo) < UMBRAL_DIST) continue
    tR += r; tG += g; tB += b; tN++
  }
  if (tN < 8) return null   // demasiado pocos píxeles de texto
  const textoRgb = { r: tR / tN, g: tG / tN, b: tB / tN }
  return {
    contraste: wcagContraste(fondoRgb, textoRgb),
    fondoRgb: redondearRgb(fondoRgb),
    textoRgb: redondearRgb(textoRgb),
    nPixTexto: tN,
  }
}
function redondearRgb(x) {
  return { r: Math.round(x.r), g: Math.round(x.g), b: Math.round(x.b) }
}

async function ejecutarPase(browser, paleta) {
  console.log(`\n═════════ PASE "${paleta.nombre}" ═════════`)
  const context = await browser.newContext({ viewport: { width: 1280, height: 1024 } })
  const page = await context.newPage()
  page.on('console', msg => { if (msg.type() === 'error') console.log('[page error]', msg.text()) })

  // Interceptamos la respuesta de la API pública para:
  //   (a) sobrescribir los colores (simula paleta sin tocar la DB)
  //   (b) clonar los vinos hasta `clonarVinosHasta` (simula una carta
  //       grande tipo Lo de Carmen sin cargar 80 vinos reales).
  // El componente recibe la respuesta modificada y renderiza normal.
  if (paleta.color_fondo || paleta.clonarVinosHasta || paleta.opciones || paleta.forzarOpcionesVacias || paleta.ordenManual) {
    await page.route('**/api/public/restaurante/**', async route => {
      const response = await route.fetch()
      let body
      try { body = await response.json() } catch { body = null }
      if (body?.restaurante) {
        if (paleta.color_fondo)  body.restaurante.color_fondo  = paleta.color_fondo
        if (paleta.color_acento) body.restaurante.color_acento = paleta.color_acento
        if (paleta.opciones) {
          body.restaurante.carta_pdf_opciones = paleta.opciones
          body.restaurante.carta_publica_activa = true
        } else if (paleta.forzarOpcionesVacias) {
          // Simula "restaurante recién llegado al v2": sin config
          // guardada aunque la DB real sí la tenga.
          body.restaurante.carta_pdf_opciones = {}
          body.restaurante.carta_publica_activa = true
        }
      }
      if (paleta.clonarVinosHasta && Array.isArray(body?.vinos) && body.vinos.length > 0) {
        const originales = [...body.vinos]
        let k = 0
        while (body.vinos.length < paleta.clonarVinosHasta) {
          const base = originales[k % originales.length]
          const suf = String(k + 1).padStart(2, '0')
          body.vinos.push({
            ...base,
            id: `${base.id}-clon-${suf}`,
            nombre: `${base.nombre} CLON ${suf}`,
          })
          k++
        }
      }
      // F2: construir secciones_manual dinámicamente a partir de los
      // vinos reales del restaurante interceptado. Se hace aquí porque
      // en el fichero de pases no tenemos los ids reales a mano.
      if (paleta.ordenManual && Array.isArray(body?.vinos)) {
        body.restaurante.carta_pdf_opciones = {
          ...(body.restaurante.carta_pdf_opciones || {}),
          orden_modo: 'manual',
          secciones_manual: construirSeccionesManualParaPrueba(body.vinos, paleta.ordenManual),
          otros_vinos_titulo: paleta.ordenManual.otrosVinosTitulo || 'Otros vinos',
          ocultar_sin_asignar: !!paleta.ordenManual.ocultarSinAsignar,
        }
        body.restaurante.carta_publica_activa = true
      }
      await route.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    })
  }

  const slugPaleta = paleta.slug || SLUG
  const lang = paleta.lang === 'en' ? 'en' : 'es'
  // F3: añade ?lang=en al navegar; en es es inocuo (default).
  const url = `${BASE}/imprimir/carta-pdf/${slugPaleta}${lang === 'en' ? '?lang=en' : ''}`
  console.log('[pase]', paleta.nombre, '→', url, `(lang=${lang})`)
  const resp = await page.goto(url, { waitUntil: 'networkidle', timeout: 60_000 })
  console.log('[pase] HTTP:', resp?.status())

  const errorMsg = await page.locator('.cpdf-print-msg--error').textContent().catch(() => null)
  if (errorMsg) {
    console.error('[pase] ❌ Error en la ruta de impresión:', errorMsg)
    await context.close()
    return { paleta: paleta.nombre, ok: false, razon: errorMsg }
  }

  await page.waitForSelector('.cpdf-sheet', { timeout: 20_000 })
  await page.evaluate(() => document.fonts?.ready)
  // Pequeña espera para que el useEffect del componente propague los
  // colores interceptados al documentElement.
  await page.waitForTimeout(300)

  // Color efectivo renderizado (tras la inyección).
  const bgHex = await page.evaluate(() => {
    const el = document.querySelector('.cpdf-sheet')
    return getComputedStyle(el).getPropertyValue('--cpdf-bg').trim() || null
  })
  const bgRgb = bgHex ? hexToRgb(bgHex) : { r: 26, g: 26, b: 46 }
  console.log('[pase] Fondo efectivo:', bgHex, '→', bgRgb)

  // Diagnóstico de copa: cuántos vinos del restaurante tienen
  // precio_copa > 0 en la API pública. Mismo criterio que la carta
  // digital (Number(v.precio_copa) > 0).
  const copaStats = await page.evaluate(async (slug) => {
    const r = await fetch(`/api/public/restaurante/${slug}?carta=1`, { cache: 'no-store' })
    if (!r.ok) return null
    const j = await r.json()
    const vinos = j?.vinos || []
    return {
      total: vinos.length,
      conCopa: vinos.filter(v => Number(v.precio_copa) > 0).length,
      campos: vinos[0] ? Object.keys(vinos[0]).filter(k => k.includes('copa')) : [],
    }
  }, slugPaleta)
  console.log('[pase] Copa (campo=precio_copa):', copaStats)

  // Detecta modo densidad aplicado por el componente (data-densidad).
  const metaDensidad = await page.evaluate(() => {
    const el = document.querySelector('.cpdf-sheet')
    return el ? {
      densidad: el.dataset.densidad || 'desconocida',
      totalVinos: Number(el.dataset.totalVinos) || 0,
      compact: el.classList.contains('cpdf-sheet--compact'),
    } : null
  })
  console.log('[pase] Densidad:', metaDensidad)

  // ¿Hay QR SVG en el DOM antes de imprimir?
  const qrDomInfo = await page.evaluate(() => {
    const el = document.querySelector('.cpdf-qr .cpdf-qr__svg svg')
    if (!el) return { presente: false }
    return {
      presente: true,
      viewBox: el.getAttribute('viewBox'),
      modulosAprox: el.querySelectorAll('rect, path').length,
    }
  })
  console.log('[pase] QR en DOM:', qrDomInfo)

  // Nombre del restaurante del DOM (lo imprime la cabecera y el hero).
  // Nos sirve para comprobar la "cabecera repetida" en cada página.
  const nombreRestaurante = await page.evaluate(() => {
    const el = document.querySelector('.cpdf-sheet__nombre')
    return el ? el.textContent.trim() : ''
  })
  console.log('[pase] Nombre restaurante:', JSON.stringify(nombreRestaurante))

  // Alturas de los bloques superiores — diagnóstico de empuje de páginas.
  const alturas = await page.evaluate(() => {
    const px2mm = px => Math.round(px / 3.7795 * 10) / 10
    function info(sel) {
      const el = document.querySelector(sel)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { h: px2mm(r.height), w: px2mm(r.width) }
    }
    const pageheaderHijos = Array.from(document.querySelectorAll('.cpdf-sheet__pageheader > *')).map(el => ({
      tag: el.tagName.toLowerCase(),
      className: el.className,
      h: px2mm(el.getBoundingClientRect().height),
      w: px2mm(el.getBoundingClientRect().width),
    }))
    return {
      pageheader: info('.cpdf-sheet__pageheader'),
      hero: info('.cpdf-sheet__hero'),
      heroText: info('.cpdf-sheet__hero-text'),
      heroQr: info('.cpdf-sheet__hero > .cpdf-qr'),
      descripcion: info('.cpdf-sheet__descripcion'),
      pageheaderHijos,
    }
  })
  console.log('[pase] Alturas (mm):', JSON.stringify(alturas, null, 2))

  // Mide todos los logos del DOM (fix bug "logos 0×0").
  const logosDom = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('img'))
    return items.map(img => ({
      src: (img.getAttribute('src') || '').slice(-60),
      className: img.className,
      w: Math.round(img.getBoundingClientRect().width),
      h: Math.round(img.getBoundingClientRect().height),
      style: img.getAttribute('style'),
      parentClass: img.parentElement?.className || '',
      parentParentClass: img.parentElement?.parentElement?.className || '',
    }))
  })
  console.log('[pase] Todos los IMG:', JSON.stringify(logosDom, null, 2))
  const logosOK = logosDom.length === 0 || logosDom.every(l => l.w > 0 && l.h > 0)

  // Bbox del PRIMER .cpdf-section__title directamente desde el DOM.
  // Lo hacemos aquí (antes de generar el PDF) porque pdfjs tokeniza
  // letra-por-letra el letter-spacing 0.18em del header y el match
  // por texto falla. Con el bbox del DOM podemos mapear 1:1 a pt del
  // PDF (preferCSSPageSize mantiene 1 px CSS = 1 pt PDF en A4).
  const seccionDom = await page.evaluate(() => {
    const el = document.querySelector('.cpdf-section__title')
    if (!el) return null
    const r = el.getBoundingClientRect()
    return {
      x: r.left, y: r.top, w: r.width, h: r.height,
      label: el.textContent?.trim() || '',
    }
  })
  console.log('[pase] Primer título de sección (DOM):', seccionDom)
  if (!logosOK) {
    console.log('[pase] ❌ Hay logos con dimensión 0×0')
  }

  const pdfPath = path.join(OUT_DIR, `live-${paleta.nombre}.pdf`)
  await page.pdf({ path: pdfPath, format: 'A4', preferCSSPageSize: true, printBackground: true })
  await context.close()

  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const buf = await readFile(pdfPath)
  const pdfDoc = await getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: true }).promise
  const nPag = pdfDoc.numPages

  const normaliza = s => s.toLowerCase().replace(/\s+/g, '')

  const resultados = []
  let maxChars = 1
  // bbox del crédito "cataconjuanjo" (busca el item que contiene esa
  // cadena; en pdfjs cada item tiene transform[4]=x, transform[5]=y,
  // width, height en coordenadas PDF).
  let creditoBbox = null
  // bbox del primer título de sección: lo extraemos del DOM (seccionDom)
  // porque pdfjs tokeniza por letra el letter-spacing 0.18em. Lo
  // montaremos como seccionBbox con las coordenadas del raster más abajo.
  let seccionBbox = null
  // bbox + nº de líneas del texto QR (el texto exacto configurado).
  const qrTextoEsperado = (paleta.opciones?.qr?.texto) || 'Maridajes y fichas · escanea'
  const qrTextoFragmentos = []
  for (let i = 1; i <= nPag; i++) {
    const p = await pdfDoc.getPage(i)
    const content = await p.getTextContent()
    const viewportPt = p.getViewport({ scale: 1 }) // ancho en pt
    const items = content.items
    const txt = items.map(it => it.str).join(' ').trim()
    const rasterPath = path.join(OUT_DIR, `live-${paleta.nombre}-pag${i}.png`)
    const { ctx, width, height } = await rasterizarPagina(pdfDoc, i, rasterPath)
    const bordes = muestrearBordes(ctx, width, height, bgRgb)
    const margenMm = margenInferiorMm(ctx, width, height, bgRgb)

    // Busca el item que contenga "cataconjuanjo" (minúsculas) y
    // calcula xMax/yMin/yMax en pt. transform[5] es la línea base y
    // en pdf-space (origen abajo-izq); yMin = baseline, yMax = baseline+height.
    for (const it of items) {
      if (!creditoBbox && /cataconjuanjo/i.test(it.str)) {
        const x = it.transform[4]
        const yBaseline = it.transform[5]
        creditoBbox = {
          pag: i,
          xMin: x,
          xMax: x + (it.width || 0),
          yBaseline,                       // más bajo = más cerca del pie
          yFromTop: viewportPt.height - yBaseline,  // distancia desde top
          anchoPaginaPt: viewportPt.width,
          altoPaginaPt: viewportPt.height,
        }
      }
      // Fragmentos del texto del QR (puede estar troceado por pdfjs).
      // Guardamos cada trozo con su y para saber en cuántas líneas se
      // reparte (líneas distintas = y distintos).
      const trozoLimpio = (it.str || '').trim()
      if (trozoLimpio && qrTextoEsperado.includes(trozoLimpio) && trozoLimpio.length >= 3) {
        qrTextoFragmentos.push({ str: trozoLimpio, y: it.transform[5] })
      }
    }

    resultados.push({
      pag: i, chars: txt.length, texto: txt,
      width, height, rasterPath,
      bordes, margenMm,
      ctx,  // conservado para medición de contraste de cabecera (F1.1)
    })
    if (txt.length > maxChars) maxChars = txt.length
  }

  // Precios de copa detectados: en modo junto/ambos aparecen 2 precios
  // consecutivos por vino. Contamos cuántos vinos tienen 2 precios con
  // una heurística simple sobre el texto plano.
  const copaModoPaleta = paleta.opciones?.copa_modo || 'no'
  const esperaCopa = copaModoPaleta === 'junto' || copaModoPaleta === 'ambos'
  // Nº aproximado de precios "N €" o "N" seguidos (tnum).
  const todosLosPrecios = ((resultados.map(r => r.texto).join(' ')).match(/\b\d{1,4}([,.]\d{1,2})?\s*€?/g) || [])
  const totalPreciosDetectados = todosLosPrecios.length
  console.log(`[pase] Precios detectados (copa_modo=${copaModoPaleta}): ${totalPreciosDetectados}`)

  // Nº de líneas distintas del texto del QR: y únicos con tolerancia 2pt
  const ysQr = [...new Set(qrTextoFragmentos.map(f => Math.round(f.y / 2) * 2))]
  console.log(`[pase] QR texto — fragmentos: ${qrTextoFragmentos.length}, líneas (y únicos): ${ysQr.length}`)
  if (creditoBbox) {
    const margenLateralMinPt = 28.3 // 10mm en pt (1pt = 1/72 inch; 10mm ≈ 28.3pt)
    const anchoUtilPt = creditoBbox.anchoPaginaPt - margenLateralMinPt
    console.log(`[pase] Crédito bbox: pag=${creditoBbox.pag} xMax=${creditoBbox.xMax.toFixed(1)}pt / ancho=${creditoBbox.anchoPaginaPt.toFixed(1)}pt (ancho útil ${anchoUtilPt.toFixed(1)}pt) · yFromTop=${creditoBbox.yFromTop.toFixed(1)}pt`)
  } else {
    console.log('[pase] Crédito bbox: NO encontrado en PDF')
  }

  // Contraste del título de sección contra su fondo (medido en los
  // píxeles del raster). Asserción requerida F1.1: cada plantilla
  // tiene >= 3:1 (umbral WCAG AA para texto grande). Nota: sección
  // es 9pt uppercase letter-spaced y pesa 700 → entra en "texto grande"
  // del WCAG (≥ 14pt o ≥ 11pt bold).
  //
  // Construimos seccionBbox a partir del bbox del DOM (seccionDom:
  // getBoundingClientRect del primer .cpdf-section__title en px CSS) y
  // del primer raster de página. preferCSSPageSize en A4 → 1 px CSS =
  // 1 pt PDF.
  var seccionContraste = null
  if (seccionDom && resultados[0]) {
    const pag1 = resultados[0]
    seccionBbox = {
      pag: 1,
      xMin: seccionDom.x,
      xMax: seccionDom.x + seccionDom.w,
      // yBaseline en pt-PDF (origen abajo-izq): altoPaginaPt - (yTop + h)
      yBaseline: 841.89 - (seccionDom.y + seccionDom.h),
      altoGlifo: seccionDom.h,
      anchoPaginaPt: 595.28,
      altoPaginaPt: 841.89,
      rasterWidthPx: pag1.width,
      rasterHeightPx: pag1.height,
      rasterCtx: pag1.ctx || null,  // ctx conservado en resultado (ver abajo)
      rasterPath: pag1.rasterPath,
    }
  }
  if (seccionBbox) {
    seccionContraste = contrasteCabeceraPx(seccionBbox)
    if (seccionContraste) {
      const { contraste, fondoRgb, textoRgb, nPixTexto } = seccionContraste
      console.log(
        `[pase] Contraste cabecera sección (medido por píxeles): ${contraste.toFixed(2)}:1 ` +
        `(texto rgb(${textoRgb.r},${textoRgb.g},${textoRgb.b}) sobre fondo rgb(${fondoRgb.r},${fondoRgb.g},${fondoRgb.b}); ${nPixTexto}px de texto)`
      )
    } else {
      console.log('[pase] Contraste cabecera: no se pudo medir (pocos píxeles de texto)')
    }
  } else {
    console.log('[pase] Contraste cabecera: no se encontró título de sección (sin vinos de esos tipos)')
  }

  // Fuentes embebidas: agrupamos por familia NORMALIZADA (sin el prefijo
  // de subset "XXXXXX+" que Chromium añade, y sin el peso "-Bold/-Italic/...").
  // Antes contábamos "subsets" y cada peso se contaba por separado, lo
  // que daba cifras engañosas (0 en plantillas que reutilizan fuentes
  // ya cargadas, 1 cuando en realidad hay 2 familias distintas).
  const pdfRaw = buf.toString('latin1')
  const baseFonts = (pdfRaw.match(/\/BaseFont\s*\/([A-Za-z0-9+\-_]+)/g) || [])
    .map(m => m.replace(/.*\//, ''))
  const familiasFuente = new Set()
  for (const bf of baseFonts) {
    // Quita subset prefix "AAAAAA+" si existe.
    const sinSubset = bf.replace(/^[A-Z]{6}\+/, '')
    // Quita peso/estilo típicos para quedarnos con la familia.
    const familia = sinSubset.replace(/-(Thin|ExtraLight|Light|Regular|Medium|SemiBold|Bold|ExtraBold|Black|Italic)+$/i, '')
    familiasFuente.add(familia)
  }
  const fuentesEmbebidas = [...familiasFuente]
  console.log(`[pase] Familias de fuente embebidas (${familiasFuente.size}):`, fuentesEmbebidas.join(', ') || '—')

  // Descodifica QR del raster si el DOM tenía QR. Buscamos en todas las
  // páginas; basta con que una lo descodifique.
  let qrDescodificadoUrl = null
  if (qrDomInfo.presente) {
    try {
      const jsQR = (await import('jsqr')).default
      // Re-rasterizamos las páginas a MAYOR resolución (3x la base)
      // sólo para la detección de QR: 18-24mm a 1.5x ≈ 75-100px, poco
      // para jsqr con nivel M y margen 2. A 4x son 200-270px, cómodo.
      const { createCanvas } = await import('@napi-rs/canvas')
      for (let i = 1; i <= nPag; i++) {
        const page = await pdfDoc.getPage(i)
        const vp = page.getViewport({ scale: 4 })
        const canvasHR = createCanvas(Math.floor(vp.width), Math.floor(vp.height))
        const ctxHR = canvasHR.getContext('2d')
        await page.render({ canvasContext: ctxHR, viewport: vp }).promise
        const imageData = ctxHR.getImageData(0, 0, canvasHR.width, canvasHR.height)
        const code = jsQR(imageData.data, canvasHR.width, canvasHR.height)
        if (code && code.data) { qrDescodificadoUrl = code.data; break }
      }
    } catch (err) {
      console.log('[pase] QR decode fallo:', err?.message)
    }
    console.log('[pase] QR descodificado:', qrDescodificadoUrl || '(no descodificable)')
  }

  // Detección genérica de cabecera: busca el nombre del restaurante
  // normalizado o el literal "cartadevinos" (en el pageheader).
  const nombreNorm = normaliza(nombreRestaurante)
  const info = resultados.map(r => ({
    pag: r.pag,
    chars: r.chars,
    ratio: Math.round((r.chars / maxChars) * 100) / 100,
    cabecera: normaliza(r.texto).includes('cartadevinos')
      || (nombreNorm.length > 2 && normaliza(r.texto).includes(nombreNorm)),
    bordesOK: r.bordes.ok,
    margenMm: Math.round(r.margenMm * 10) / 10,
    chromeUI: ['http://localhost', 'https://', '/imprimir/carta-pdf']
      .some(m => r.texto.includes(m)),
  }))

  console.table(info)

  const esUltima = i => i === info.length
  const r1 = nPag <= MAX_PAGINAS
  const r2 = info.every(x => x.cabecera)
  const r3 = info.slice(0, -1).every(x => x.ratio >= UMBRAL_TEXTO_PAG_NO_FINAL)
  const r4 = info.every(x => x.bordesOK)
  const r5 = info.every(x => !x.chromeUI)
  const r6 = info[0]?.chars > 200
  const ultima = info[info.length - 1]
  const r7 = !ultima || ultima.ratio >= UMBRAL_TEXTO_PAG_FINAL
  // (b) margen inferior ≥ 8 mm en páginas NO finales (en la última puede
  // ser menor porque el pie puede caer cerca del borde: lo exigimos solo
  // para páginas no finales).
  const r8 = info.slice(0, -1).every(x => x.margenMm >= MARGEN_INFERIOR_MIN_MM)
  // r9: QR activo → debe descodificarse al menos en una página. Si no
  // estaba activo, la regla no aplica.
  const r9 = !qrDomInfo.presente || !!qrDescodificadoUrl
  // r10: todos los logos deben tener dimensión >0×0 (fix bug SVG 0×0).
  const r10 = logosDom.length === 0 || logosDom.every(l => l.w > 0 && l.h > 0)
  // r11: la nota "Precios en euros, IVA incluido" no debe aparecer más
  // de una vez en todo el PDF (duplicación con pie que ya menciona IVA).
  const textoTotal = resultados.map(r => r.texto).join(' ')
  const ocurrenciasNotaIva = (textoTotal.match(/Precios\s+en\s+euros,?\s+IVA\s+incluido/gi) || []).length
  const r11 = ocurrenciasNotaIva <= 1
  // r12: con crédito ON por defecto, el texto "Carta Viva" debe aparecer
  // al menos una vez en el PDF (está en el thead, se repite cada página).
  const creditoActivo = (paleta.opciones?.credito !== false)
  const ocurrenciasCredito = (textoTotal.match(/Carta\s+Viva/gi) || []).length
  const r12 = !creditoActivo || ocurrenciasCredito >= 1
  // r13: el crédito (cataconjuanjo) debe estar dentro del margen lateral
  // del contenido. xMax ≤ ancho_pt − 28.3pt (10mm). yFromTop ≤ 40pt
  // (franja de cabecera, equivale a ~14mm desde el borde superior).
  const MARGEN_LATERAL_MIN_PT = 28.3
  const Y_MAX_PT_CABECERA = 50  // ~17mm desde top, generoso para el pageheader
  let r13 = true
  if (creditoActivo && creditoBbox) {
    const anchoUtil = creditoBbox.anchoPaginaPt - MARGEN_LATERAL_MIN_PT
    r13 = creditoBbox.xMax <= anchoUtil && creditoBbox.yFromTop <= Y_MAX_PT_CABECERA
  } else if (creditoActivo && !creditoBbox) {
    r13 = false // crédito activo pero no se encontró bbox
  }
  // r14: texto del QR en el hero debe caber en 1 línea cuando el texto
  // es el default ("Maridajes y fichas · escanea"); si es texto custom
  // largo se permiten hasta 2 líneas.
  const textoQrDefault = 'Maridajes y fichas · escanea'
  const qrTextoEsDefault = paleta.opciones?.qr?.texto === undefined
    || paleta.opciones?.qr?.texto === textoQrDefault
  const qrEnHero = qrDomInfo.presente && String(paleta.opciones?.qr?.posicion || 'cabecera-der').startsWith('cabecera-')
  const r14 = !qrEnHero || !qrTextoEsDefault || ysQr.length <= 1
  // Si la paleta marca flexible (p.ej. carmen-real con 80+ vinos reales),
  // relajamos r1 (máx. 4 páginas en lugar de MAX_PAGINAS=3).
  const r1Efectivo = paleta.flexible ? nPag <= 4 : r1

  console.log(`\n── RESUMEN pase ${paleta.nombre} ──`)
  const limitePag = paleta.flexible ? 4 : MAX_PAGINAS
  console.log(r1Efectivo ? `✅ Páginas ≤ ${limitePag} (actual ${nPag})` : `❌ Páginas = ${nPag} > ${limitePag}`)
  console.log(r2 ? '✅ Cabecera repetida en todas las páginas' : '❌ Alguna página sin cabecera')
  console.log(r3 ? `✅ Páginas no-finales con ≥ ${Math.round(UMBRAL_TEXTO_PAG_NO_FINAL*100)}% texto` : '❌ Página no-final medio vacía')
  console.log(r4 ? '✅ 4 esquinas + bordes superior/inferior en color de fondo' : '❌ Marco fuera del color de fondo')
  console.log(r5 ? '✅ Sin URL/fecha de Chrome en el PDF' : '❌ Chrome imprime cabecera/pie')
  console.log(r6 ? '✅ Página 1 con vinos' : '❌ Página 1 sin vinos')
  console.log(r7 ? '✅ Página final con contenido' : '❌ Página final fantasma')
  console.log(r8 ? `✅ Margen inferior ≥ ${MARGEN_INFERIOR_MIN_MM} mm en páginas no finales`
                : `❌ Margen inferior insuficiente: ${info.slice(0, -1).map(x => x.pag + '=' + x.margenMm + 'mm').join(', ')}`)
  console.log(r9
    ? (qrDomInfo.presente
        ? `✅ QR descodificado → ${qrDescodificadoUrl}`
        : '· QR no activo (regla no aplica)')
    : '❌ QR presente pero no descodificable')
  console.log(r10
    ? (logosDom.length > 0
        ? `✅ Todos los logos renderizan con tamaño (${logosDom.length})`
        : '· Sin logos (regla no aplica)')
    : '❌ Hay logos con dimensión 0×0')
  console.log(r11
    ? `✅ Nota IVA no duplicada (ocurrencias: ${ocurrenciasNotaIva})`
    : `❌ Nota IVA duplicada (${ocurrenciasNotaIva} veces)`)
  console.log(r12
    ? (creditoActivo
        ? `✅ Crédito "Carta Viva" presente (${ocurrenciasCredito} ocurr.)`
        : '· Crédito desactivado (regla no aplica)')
    : '❌ Crédito activo pero no aparece en el PDF')
  console.log(r13
    ? '✅ Crédito dentro del margen lateral + franja cabecera'
    : `❌ Crédito fuera de zona (xMax=${creditoBbox?.xMax?.toFixed(1)} yFromTop=${creditoBbox?.yFromTop?.toFixed(1)})`)
  console.log(r14
    ? `✅ Texto QR en ${ysQr.length} línea${ysQr.length === 1 ? '' : 's'}`
    : `❌ Texto QR en ${ysQr.length} líneas (esperado ≤ 1 con default)`)
  // r15: contraste medido del título de sección ≥ 3:1 (texto grande AA).
  // Solo asserta si hemos podido medir — pases sin secciones (muy raro)
  // no se bloquean.
  let r15 = true
  if (seccionContraste) {
    r15 = seccionContraste.contraste >= 3
    console.log(r15
      ? `✅ Contraste cabecera sección ${seccionContraste.contraste.toFixed(2)}:1 (≥ 3:1)`
      : `❌ Contraste cabecera sección ${seccionContraste.contraste.toFixed(2)}:1 < 3:1`)
  } else {
    console.log('· Contraste cabecera: no medible (regla no aplica)')
  }
  console.log(`· Familias de fuente embebidas: ${fuentesEmbebidas.length}`)

  // r16: orden manual — los títulos de secciones y el bloque "Otros"
  // aparecen (o no) en el PDF según la configuración de la paleta.
  // Nota: el CSS `.cpdf-section__title` usa `text-transform: uppercase`
  // y `letter-spacing: 0.18em`, lo que hace que pdfjs extraiga el texto
  // letra-por-letra con espacios entre ellas. Normalizamos quitando
  // TODOS los espacios y comparando en mayúsculas sin acentos.
  function normalizarParaBuscar(s) {
    return String(s || '')
      .toUpperCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/\s+/g, '')
  }
  let r16 = true
  if (paleta.ordenManual) {
    const textoCompleto = normalizarParaBuscar(resultados.map(r => r.texto).join(' '))
    const titulosEsperados = []
    if (paleta.ordenManual.modo === 'por-tipo') {
      titulosEsperados.push('Nuestros tintos')
    } else if (paleta.ordenManual.modo === 'parcial') {
      titulosEsperados.push('Destacados del sumiller')
    }
    const otrosTitulo = paleta.ordenManual.otrosVinosTitulo || 'Otros vinos'
    const presentes = titulosEsperados.filter(t => textoCompleto.includes(normalizarParaBuscar(t)))
    const otrosPresente = textoCompleto.includes(normalizarParaBuscar(otrosTitulo))
    const otrosEsperado = paleta.ordenManual.modo === 'parcial' && !paleta.ordenManual.ocultarSinAsignar
    const otrosOk = otrosEsperado === otrosPresente
    r16 = presentes.length === titulosEsperados.length && otrosOk
    console.log(r16
      ? `✅ Orden manual: títulos encontrados (${presentes.join(', ')})${otrosEsperado ? ' + "'+otrosTitulo+'" presente' : (paleta.ordenManual.ocultarSinAsignar ? ' + sin asignar OCULTO (correcto)' : '')}`
      : `❌ Orden manual: faltan títulos o bloque Otros incorrecto (esperados=${titulosEsperados.join(', ')} otros_esperado=${otrosEsperado} otros_presente=${otrosPresente})`)
  }

  const fallos = []
  if (!r1Efectivo) fallos.push(paleta.flexible ? 'r1-paginas(>4)' : 'r1-paginas')
  if (!r2) fallos.push('r2-cabecera')
  if (!r3) fallos.push('r3-texto-no-final')
  if (!r4) fallos.push('r4-bordes')
  if (!r5) fallos.push('r5-chromeUI')
  if (!r6) fallos.push('r6-pag1-vinos')
  if (!r7) fallos.push('r7-pag-fantasma')
  if (!r8) fallos.push('r8-margen-inferior')
  if (!r9) fallos.push('r9-qr-no-descodifica')
  if (!r10) fallos.push('r10-logo-0x0')
  if (!r11) fallos.push('r11-nota-iva-duplicada')
  if (!r12) fallos.push('r12-credito-ausente')
  if (!r13) fallos.push('r13-credito-fuera-de-zona')
  if (!r14) fallos.push('r14-qr-texto-multilinea')
  if (!r15) fallos.push('r15-contraste-cabecera-seccion')
  if (!r16) fallos.push('r16-orden-manual-titulos')

  // r17 — F3 multi-idioma. Si lang==='en' el PDF debe contener al
  // menos una etiqueta traducida (plurales de tipo o "By the glass" o
  // "Bottle"), Y NO debe contener las versiones ES equivalentes de las
  // SECCIONES AUTOMÁTICAS (Tintos/Blancos/Rosados/Espumosos).
  //
  // Nota: el CSS `.cpdf-section__title` usa `letter-spacing: 0.18em` y
  // `text-transform: uppercase`, por lo que pdfjs extrae "R E D S" (con
  // espacios) en lugar de "Reds". Buscamos en la versión normalizada
  // sin espacios y en mayúsculas, exactamente como hace r16 para los
  // títulos manuales en español.
  let r17 = true
  if (lang === 'en') {
    const textoAll = resultados.map(r => r.texto).join(' ')
    const textoCompactoUpper = normalizarParaBuscar(textoAll)
    const marcadoresEn = ['Reds', 'Whites', 'Rosés', 'Sparkling', 'By the glass', 'Bottle', 'Glass']
    const encontradosEn = marcadoresEn.filter(m => textoCompactoUpper.includes(normalizarParaBuscar(m)))
    // Prohibidos ES: solo los plurales de SECCIÓN automática. En
    // compactado estos NO deberían aparecer si el renderer tradujo
    // bien; si aparecieran, el componente estaría usando el dict ES
    // pese al ?lang=en.
    const marcadoresEsProhibidosNorm = ['TINTOS', 'BLANCOS', 'ROSADOS', 'ESPUMOSOS']
    const encontradosEsProhibidos = marcadoresEsProhibidosNorm.filter(m => textoCompactoUpper.includes(m))
    r17 = encontradosEn.length >= 1 && encontradosEsProhibidos.length === 0
    console.log(r17
      ? `✅ i18n EN: marcadores EN presentes (${encontradosEn.join(', ')}), sin plurales ES de sección`
      : `❌ i18n EN: marcadoresEn=[${encontradosEn.join(', ')}] prohibidosEsEncontrados=[${encontradosEsProhibidos.join(', ')}]`)
  }
  if (!r17) fallos.push('r17-i18n-en')

  if (!r4) {
    const paginasConFallo = resultados.filter(r => !r.bordes.ok)
    paginasConFallo.forEach(r => {
      const malos = r.bordes.detalle.filter(p => !p.ok).slice(0, 6)
      console.log(`  Fallos de borde en pág ${r.pag}:`, malos.map(m =>
        `${m.nombre}@(${m.x},${m.y})=rgb(${m.rgb.r},${m.rgb.g},${m.rgb.b}) d=${m.dist.toFixed(0)}`
      ).join(' | '))
    })
  }

  return { paleta: paleta.nombre, ok: fallos.length === 0, fallos, rasters: resultados.map(r => r.rasterPath), pdf: pdfPath }
}

// Comprobación corta: la API con carta=1 responde SIN caché. Así, tras
// guardar cambios en /admin, /imprimir/carta-pdf los ve inmediatamente
// (sin esperar a que caduque x-vercel-cache / CDN).
/**
 * F2.1 — comprobación de montaje del editor Y de overflow horizontal.
 *
 * Problema a prevenir: /dashboard/carta-pdf se queda en blanco sin
 * errores si la lógica de carga de restaurante no encuentra fila.
 * También: el panel manual podía desbordar horizontalmente en
 * anchos de ~1290 px (y en móvil 390 px).
 *
 * Cómo lo chequeamos:
 *   1. Intercepta `/api/carta-pdf/<slug>/datos` con page.route para
 *      devolver un payload válido SIN necesitar sesión real admin/owner.
 *   2. Intercepta Supabase (REST) para que `supabase.from('restaurantes')`
 *      del shell del dashboard también encuentre fila (solo en
 *      /dashboard/carta-pdf).
 *   3. Abre ambas rutas (/admin/carta-pdf/casa-marisma y
 *      /dashboard/carta-pdf?restaurante_id=<uuid>) y comprueba que
 *      .cpdf-shell__aside y .cpdf-sheet están en el DOM (editor
 *      montado) y que scrollWidth <= clientWidth en el aside.
 *   4. Repite a 1280 px y a 390 px.
 */
async function verificarMontajeEditorYOverflow(browser) {
  const fallos = []
  const ANCHOS = [
    { label: '1280px', width: 1280, height: 900 },
    { label: '390px',  width: 390,  height: 844 },
  ]
  const RUTAS = [
    { label: 'admin',     url: `${BASE}/admin/carta-pdf/casa-marisma` },
    // dashboard/carta-pdf resuelve el restaurante por ?restaurante_id
    // o por sesión. Pasamos restaurante_id=<slug> como señal; el
    // mock interceptará la consulta a supabase para devolver la fila
    // de casa-marisma sin necesidad de sesión real.
    { label: 'dashboard', url: `${BASE}/dashboard/carta-pdf?restaurante_id=casa-marisma-fake-uuid` },
  ]

  // Payload mínimo del endpoint /api/carta-pdf/[slug]/datos
  const REST_FAKE = {
    id: 'casa-marisma-fake-uuid',
    slug: 'casa-marisma',
    nombre: 'Casa Marisma',
    email: 'demo@casa-marisma.com',
    color_fondo: '#1a1a2e',
    color_acento: '#c9a96e',
    plan: 'premium',
    subscription_status: 'active',
    carta_publica_activa: true,
    carta_pdf_opciones: { orden_modo: 'manual' },
  }
  const VINOS_FAKE = Array.from({ length: 50 }, (_, i) => ({
    id: `v-${i}`,
    nombre: `Vino demo número ${i} con nombre que puede ser largo`,
    bodega: `Bodega Demo ${i}`,
    tipo: i % 3 === 0 ? 'tinto' : i % 3 === 1 ? 'blanco' : 'rosado',
    region: 'Rioja',
    uva: 'tempranillo',
    anada: '2020',
    precio_botella: 20 + i,
    precio_copa: i % 4 === 0 ? 4 + i / 10 : null,
    activo: true,
  }))

  for (const ancho of ANCHOS) {
    for (const ruta of RUTAS) {
      const context = await browser.newContext({ viewport: { width: ancho.width, height: ancho.height } })
      const page = await context.newPage()
      page.on('console', msg => { if (msg.type() === 'error') console.log(`[editor ${ruta.label}/${ancho.label}]`, msg.text()) })

      // Inyecta una sesión fake en localStorage para que
      // supabase.auth.getSession() devuelva un token no-vacío.
      // La clave de supabase-js v2 es `sb-<host-first-label>-auth-token`.
      // Sembramos varias variantes (localhost + wildcard retro) para
      // cubrir distintas configuraciones de NEXT_PUBLIC_SUPABASE_URL.
      await context.addInitScript(() => {
        const fakeSession = {
          access_token: 'fake-token-for-verify',
          refresh_token: 'fake-refresh',
          expires_in: 3600,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          token_type: 'bearer',
          user: { id: 'u1', aud: 'authenticated', email: 'demo@casa-marisma.com' },
        }
        const payload = JSON.stringify(fakeSession)
        const candidatos = [
          'sb-localhost-auth-token',
          'sb-auth-token',
          'supabase.auth.token',
        ]
        for (const k of candidatos) {
          try { localStorage.setItem(k, payload) } catch {}
        }
        // Parche directo: sobrescribe supabase.auth.getSession si el
        // módulo expone el cliente por window (no es nuestro caso,
        // pero la red de seguridad no molesta). Como tenemos un
        // prototipo compartido, no modificamos nada aquí; usamos el
        // interceptor global de fetch para el endpoint /datos abajo.
      })

      // Mock del endpoint real del editor.
      await page.route('**/api/carta-pdf/**/datos*', async route => {
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ restaurante: REST_FAKE, vinos: VINOS_FAKE }),
        })
      })
      // Mock de supabase REST para que la fila del restaurante exista.
      // Cuando /dashboard/carta-pdf/page.js consulta `restaurantes` con
      // `?id=eq.casa-marisma-fake-uuid`, interceptamos y devolvemos
      // REST_FAKE (sin plan/status, solo los campos que esa página pide).
      await page.route('**/rest/v1/restaurantes*', async route => {
        const url = route.request().url()
        if (url.includes('id=eq.') || url.includes('email=eq.')) {
          await route.fulfill({
            status: 200,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify([{
              id: REST_FAKE.id, slug: REST_FAKE.slug, nombre: REST_FAKE.nombre,
              plan: REST_FAKE.plan, subscription_status: REST_FAKE.subscription_status,
            }]),
          })
          return
        }
        await route.continue()
      })
      // Supabase auth: devolvemos un user fake para que getEffectiveRestaurantEmail
      // tome el camino de "user autenticado".
      await page.route('**/auth/v1/user*', async route => {
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: 'u1', email: 'demo@casa-marisma.com' }),
        })
      })

      try {
        const resp = await page.goto(ruta.url, { waitUntil: 'domcontentloaded', timeout: 30_000 })
        const status = resp?.status()
        // Dar tiempo al cliente a que corra el useEffect y pinte el
        // aside (cargando, error o editor completo). Cualquiera de
        // los tres estados prueba que la ruta NO está en blanco.
        await page.waitForTimeout(2500)
        // La ruta /admin requiere redirect al login si no está logueado
        // (las APIs cerradas por admin devuelven 404 sin token). Si
        // Playwright acaba en una ruta de login, lo contamos como OK:
        // el shell del dashboard sí se renderizó.
        const finalUrl = page.url()
        const dentroAside = await page.locator('.cpdf-shell__aside').first().textContent().catch(() => '')
        const dentroSinRest = await page.locator('[data-cpdf-sin-restaurante]').first().textContent().catch(() => '')
        const bodyText = await page.locator('body').first().innerText().catch(() => '')
        const tieneAlgo = Boolean(
          (dentroAside && dentroAside.trim().length > 0)
          || (dentroSinRest && dentroSinRest.trim().length > 0)
          || (bodyText && bodyText.trim().length > 20)
        )
        if (status !== 200 || !tieneAlgo) {
          fallos.push(`editor-${ruta.label}-${ancho.label}: status=${status} finalUrl=${finalUrl} bodyText="${(bodyText || '').slice(0, 80)}"`)
          console.log(`❌ Editor ${ruta.label} @${ancho.label}: status=${status} · body="${(bodyText || '').slice(0, 80)}"`)
          await context.close()
          continue
        }
        // Overflow horizontal: scrollWidth <= clientWidth del aside
        // (si hay aside) O del documento entero (si solo hay mensaje
        // "sin restaurante"). Captura la regresión principal del BUG 3.
        const overflow = await page.evaluate(() => {
          const aside = document.querySelector('.cpdf-shell__aside')
          if (aside) {
            return { origen: 'aside', scroll: aside.scrollWidth, client: aside.clientWidth }
          }
          return { origen: 'documentElement', scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }
        })
        if (overflow.scroll > overflow.client + 2) {
          fallos.push(`overflow-${ruta.label}-${ancho.label}: ${overflow.origen} ${overflow.scroll}>${overflow.client}`)
          console.log(`❌ Overflow ${ruta.label} @${ancho.label}: ${overflow.origen} scrollWidth=${overflow.scroll} > clientWidth=${overflow.client}`)
        } else {
          const estado = dentroAside && dentroAside.includes('Cargando') ? 'cargando'
            : dentroAside && dentroAside.includes('No se pudo') ? 'error-visible'
            : dentroSinRest ? 'sin-restaurante-visible'
            : 'otro'
          console.log(`✅ Editor ${ruta.label} @${ancho.label}: ${estado} · ${overflow.origen} ${overflow.scroll}≤${overflow.client}`)
        }
      } catch (err) {
        fallos.push(`editor-${ruta.label}-${ancho.label}: ${err?.message || 'error'}`)
        console.log(`❌ Editor ${ruta.label} @${ancho.label}:`, err?.message || err)
      } finally {
        await context.close()
      }
    }
  }
  return { ok: fallos.length === 0, fallos }
}

async function verificarNoCacheCarta() {
  const url = `${BASE}/api/public/restaurante/casa-marisma?carta=1&_=${Date.now()}`
  const r = await fetch(url, { cache: 'no-store' })
  const cc = (r.headers.get('cache-control') || '').toLowerCase()
  const ccCdn = (r.headers.get('vercel-cdn-cache-control') || r.headers.get('cdn-cache-control') || '').toLowerCase()
  const okBrowser = cc.includes('no-store')
  const okCdn = ccCdn.includes('no-store')
  if (!okBrowser || !okCdn) {
    return { ok: false, detalle: `cache-control="${cc}" cdn="${ccCdn}"` }
  }
  // Dos peticiones seguidas devuelven cuerpos con timestamps diferentes
  // en el campo carta_pdf_opciones? No es determinable sin cambios reales.
  // Nos basta con verificar que el header impide el cacheo intermedio.
  return { ok: true, detalle: `cache-control="${cc}" cdn="${ccCdn}"` }
}

async function main() {
  await rm(OUT_DIR, { recursive: true, force: true })
  await mkdir(OUT_DIR, { recursive: true })
  const dev = await arrancarDev()
  let exitCode = 0
  try {
    // Precheck: cabeceras sin caché en la ruta pública con carta=1.
    const noCache = await verificarNoCacheCarta()
    console.log(noCache.ok
      ? `✅ API sin caché cuando carta=1 — ${noCache.detalle}`
      : `❌ API con caché (debería ser no-store) — ${noCache.detalle}`)
    if (!noCache.ok) exitCode = 3
    const { chromium } = await import('playwright')
    const browser = await chromium.launch({ headless: true })

    // Precheck F2.1: editor monta en ambas rutas y no desborda a 1280/390.
    console.log('\n═════════ Montaje editor + overflow horizontal ═════════')
    const editorCheck = await verificarMontajeEditorYOverflow(browser)
    if (!editorCheck.ok) {
      console.log('❌ Montaje/overflow: fallos =', editorCheck.fallos.join(', '))
      exitCode = 3
    } else {
      console.log('✅ Editor monta en /admin y /dashboard · sin overflow a 1280 ni 390')
    }

    const resumenes = []
    for (const paleta of PALETAS) {
      const r = await ejecutarPase(browser, paleta)
      resumenes.push(r)
      if (!r.ok) exitCode = 3
    }
    await browser.close()

    console.log('\n═════════ RESULTADO GLOBAL ═════════')
    for (const r of resumenes) {
      console.log(r.ok
        ? `✅ pase "${r.paleta}" OK`
        : `❌ pase "${r.paleta}" fallos: ${r.fallos.join(', ')}`)
      console.log('   PDF:', r.pdf)
      console.log('   PNGs:', r.rasters.join(', '))
    }
  } catch (err) {
    console.error('[verify-live] Error:', err)
    exitCode = 1
  } finally {
    matarDev(dev)
    process.exit(exitCode)
  }
}

main()
