/**
 * F4 — Carta PDF generada en servidor.
 *
 * Centraliza el acceso a Chromium headless (puppeteer-core +
 * @sparticuz/chromium) + el lock por restaurante + el rate limit. Se
 * aísla aquí (y no en la route) para poder probar la lógica en unit
 * tests sin arrancar un navegador real.
 *
 * ENTORNOS
 *   - Vercel (process.env.VERCEL): usa @sparticuz/chromium (binario
 *     empaquetado con la función). Memoria máx 2GB en Hobby, max
 *     duration 300s.
 *   - Local (sin VERCEL): usa el Chrome/Chromium instalado (variable
 *     PUPPETEER_EXECUTABLE_PATH) o el que Playwright/puppeteer tenga
 *     cacheado. Permite probar la generación sin desplegar.
 *
 * DISEÑO
 *   - launchChromium(): abre un navegador NUEVO por invocación. No se
 *     comparte entre requests (Vercel reutiliza instancias de función
 *     pero la vida del browser está acotada al request para evitar
 *     fugas de memoria).
 *   - renderizarPdfDeUrl(): hace la navegación + page.pdf({format:'A4',
 *     printBackground, preferCSSPageSize, margin:0}) y DEVUELVE el
 *     buffer + métricas.
 *   - cerrarBrowser(): garantiza el cierre; se llama en el finally del
 *     caller (si falla el render, la función aún libera recursos).
 *   - Concurrencia: lock EN MEMORIA por restaurante (1 PDF a la vez).
 *     NO es un lock distribuido — a sabiendas: en Vercel cada
 *     instancia de función tiene su propio Map, así que 2 regiones
 *     podrían generar a la vez. El límite real de concurrencia lo
 *     impone Vercel Hobby (< 2 funciones simultáneas por plan). Para
 *     plan Pro habría que subir esto a Redis/Supabase (claim_lock).
 *   - Rate limit: cuentas por restaurante contra `carta_pdf_versiones`
 *     (10/h, 40/día). Si la tabla no existe, fallback a un contador
 *     en memoria con ventana de 1h (aproximado; si hay varias
 *     instancias el contador no se agrega, pero sigue bloqueando el
 *     abuso típico de "un usuario pulsando 20 veces").
 */

const LIMITE_POR_HORA = 10
const LIMITE_POR_DIA = 40
const TIMEOUT_CHROMIUM_MS = 25000  // margen holgado dentro de maxDuration=300

// Máximo de iteraciones del bucle de convergencia de cabeceras
// "(cont.)". 3 es el umbral que pide el brief; con break-before en el
// header clonado, lo normal es converger en la 2ª pasada (pasada 1 =
// detectar, pasada 2 = validar).
const MAX_PASADAS_CONT = 3

// ── Lock en memoria por restaurante ────────────────────────────────────
const locks = new Map()

export function adquirirLockGeneracion(restauranteId, ttlMs = 60_000) {
  const ahora = Date.now()
  const actual = locks.get(restauranteId)
  if (actual && actual > ahora) {
    return { ok: false, expiraEn: actual - ahora }
  }
  locks.set(restauranteId, ahora + ttlMs)
  return { ok: true }
}

export function liberarLockGeneracion(restauranteId) {
  locks.delete(restauranteId)
}

// ── Rate limit (prefer DB, memoria como fallback) ─────────────────────
const contadoresMemoria = new Map()  // restauranteId → [{ts}, ...]

function contarEnMemoria(restauranteId, ventanaMs) {
  const limite = Date.now() - ventanaMs
  const prev = contadoresMemoria.get(restauranteId) || []
  const vigentes = prev.filter(t => t > limite)
  contadoresMemoria.set(restauranteId, vigentes)
  return vigentes.length
}

function registrarEnMemoria(restauranteId) {
  const lista = contadoresMemoria.get(restauranteId) || []
  lista.push(Date.now())
  contadoresMemoria.set(restauranteId, lista)
}

/**
 * Comprueba el rate limit contra `carta_pdf_versiones`. Si la tabla
 * no existe (42P01), fallback a contadores en memoria.
 *
 * @returns {{ok:true}|{ok:false, codigo:'RATE_LIMIT_HORA'|'RATE_LIMIT_DIA', espera:string}}
 */
export async function comprobarRateLimit(supabaseAdmin, restauranteId) {
  const ahora = Date.now()
  const haceUnaHora = new Date(ahora - 60 * 60 * 1000).toISOString()
  const haceUnDia = new Date(ahora - 24 * 60 * 60 * 1000).toISOString()

  try {
    const [hora, dia] = await Promise.all([
      supabaseAdmin
        .from('carta_pdf_versiones')
        .select('id', { count: 'exact', head: true })
        .eq('restaurante_id', restauranteId)
        .gte('created_at', haceUnaHora),
      supabaseAdmin
        .from('carta_pdf_versiones')
        .select('id', { count: 'exact', head: true })
        .eq('restaurante_id', restauranteId)
        .gte('created_at', haceUnDia),
    ])

    // Si cualquiera devolvió 42P01 (tabla no existe), degradamos.
    if ((hora.error && hora.error.code === '42P01') ||
        (dia.error && dia.error.code === '42P01')) {
      const nHora = contarEnMemoria(restauranteId, 60 * 60 * 1000)
      if (nHora >= LIMITE_POR_HORA) {
        return { ok: false, codigo: 'RATE_LIMIT_HORA', espera: '1 hora', soft: true }
      }
      return { ok: true, soft: true }
    }
    if (hora.error || dia.error) {
      // Error de DB distinto a tabla ausente. No bloqueamos (el
      // endpoint manejará su propio error de DB).
      return { ok: true, warn: hora.error?.message || dia.error?.message }
    }
    if ((hora.count || 0) >= LIMITE_POR_HORA) {
      return { ok: false, codigo: 'RATE_LIMIT_HORA', espera: '1 hora' }
    }
    if ((dia.count || 0) >= LIMITE_POR_DIA) {
      return { ok: false, codigo: 'RATE_LIMIT_DIA', espera: '24 horas' }
    }
    return { ok: true }
  } catch (err) {
    // Fallback puro: no tenemos DB, solo memoria.
    const nHora = contarEnMemoria(restauranteId, 60 * 60 * 1000)
    if (nHora >= LIMITE_POR_HORA) {
      return { ok: false, codigo: 'RATE_LIMIT_HORA', espera: '1 hora', soft: true }
    }
    return { ok: true, soft: true, warn: err?.message }
  }
}

export function registrarIntentoRateLimitEnMemoria(restauranteId) {
  registrarEnMemoria(restauranteId)
}

// ── Chromium launcher ──────────────────────────────────────────────────

/**
 * Arranca un navegador Chromium headless adecuado al entorno.
 *
 * - En Vercel: @sparticuz/chromium + ruta del binario comprimido que
 *   trae el paquete. headless: 'shell' (el "nuevo" headless de
 *   Chrome, más rápido y menos ruidoso que headless: true).
 * - En local: delega en PUPPETEER_EXECUTABLE_PATH o en el Chrome
 *   del sistema. Si no se encuentra, lanza con el executablePath del
 *   paquete @sparticuz/chromium (requiere descomprimir en /tmp).
 */
export async function launchChromium() {
  const t0 = Date.now()
  const esVercel = !!process.env.VERCEL
  // Usamos import dinámico para que puppeteer-core y @sparticuz/chromium
  // NO queden en el bundle de código que ejecuta cada request sin
  // necesitarlos (p. ej. endpoints que no generan PDF). El import
  // dinámico ALSO evita que el bundler reubique el paquete y pierda la
  // referencia a su carpeta bin (outputFileTracingIncludes en
  // next.config.mjs la trae al tarball de la función).
  try {
    const puppeteer = (await import('puppeteer-core')).default

    if (esVercel) {
      const chromium = (await import('@sparticuz/chromium')).default
      // defaultArgs del README oficial + --font-render-hinting=none para
      // que las cabeceras letter-spaced (Tintos, Reds…) no bailen entre
      // runs.
      const args = [
        ...chromium.args,
        '--font-render-hinting=none',
      ]
      const executablePath = await chromium.executablePath()
      const browser = await puppeteer.launch({
        args,
        defaultViewport: { width: 1240, height: 1754 },  // A4 @ 150dpi aprox
        executablePath,
        headless: 'shell',
      })
      return { browser, launchMs: Date.now() - t0 }
    }

    // Local: usa el chrome instalado o PUPPETEER_EXECUTABLE_PATH.
    const executablePath =
      process.env.PUPPETEER_EXECUTABLE_PATH
      || (process.platform === 'win32' ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' : undefined)
      || '/usr/bin/google-chrome'
    const browser = await puppeteer.launch({
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--font-render-hinting=none'],
      defaultViewport: { width: 1240, height: 1754 },
      executablePath,
      headless: 'shell',
    }).catch(async () => {
      // Si el ejecutable local no existe, caemos a @sparticuz/chromium.
      const chromium = (await import('@sparticuz/chromium')).default
      return puppeteer.launch({
        args: chromium.args,
        defaultViewport: { width: 1240, height: 1754 },
        executablePath: await chromium.executablePath(),
        headless: 'shell',
      })
    })
    return { browser, launchMs: Date.now() - t0 }
  } catch (err) {
    // Etiqueta el error con la etapa para que el endpoint ponga la
    // cabecera X-Pdf-Error-Stage y los logs de Vercel/console muestren
    // dónde murió (típicamente 'launch' cuando falta el binario en
    // /var/task/node_modules/@sparticuz/chromium/bin).
    if (err && typeof err === 'object') err.stage = 'launch'
    throw err
  }
}

/**
 * Renderiza el PDF de una URL cualquiera. La URL es construida por el
 * caller (NUNCA aceptada del cliente directamente): típicamente apunta
 * a /imprimir/carta-pdf/[slug]?lang=xx&... en la misma preview.
 *
 * - Espera a document.fonts.ready + al marcador [data-cpdf-ready="1"]
 *   que la ruta de impresión emite cuando la hoja está pintada.
 * - page.pdf con A4, preferCSSPageSize y margin:0 (la CSS ya aplica
 *   padding interno en .cpdf-sheet).
 * - Si la preview está protegida por Vercel, añade la cabecera
 *   x-vercel-protection-bypass (sin hardcodear el secret, se recibe
 *   del process.env del servidor).
 */
export async function renderizarPdfDeUrl(browser, url, { bypassSecret } = {}) {
  const t0 = Date.now()
  const page = await browser.newPage()
  let stage = 'navigate'
  try {
    if (bypassSecret) {
      await page.setExtraHTTPHeaders({ 'x-vercel-protection-bypass': bypassSecret })
    }
    // networkidle0 sería ideal pero el QR SVG puede llegar tarde; usamos
    // 'networkidle2' + espera explícita al marcador data-cpdf-ready que
    // emite la hoja cuando ha pintado el body con datos cargados.
    stage = 'navigate'
    await page.goto(url, { waitUntil: 'networkidle2', timeout: TIMEOUT_CHROMIUM_MS })
    // Si la hoja ya estaba lista antes del selector, el waitForFunction
    // se resuelve inmediatamente.
    await page.waitForFunction(
      () => document.documentElement.getAttribute('data-cpdf-ready') === '1',
      { timeout: TIMEOUT_CHROMIUM_MS }
    )
    // Fuerza que todas las fuentes estén listas. El useEffect de la
    // ruta de impresión ya hace esto antes de window.print, pero no
    // viaja al PDF del servidor: hay que esperar desde aquí.
    await page.evaluate(async () => {
      if (document.fonts && document.fonts.ready) await document.fonts.ready
    })
    stage = 'render'

    // ── Inyección de cabeceras "(cont.)" con bucle de convergencia ──
    //
    // La fragmentación real de columnas y páginas sólo existe en
    // print. El getBoundingClientRect del DOM screen no refleja los
    // cortes. Solución: generar el PDF, analizar sus coordenadas
    // (x,y), cruzarlas con la lista DOM, inyectar las cabeceras y
    // regenerar.
    //
    // Problema de punto fijo: al inyectar un header, su altura
    // reflow-ea el layout column-fill:balance; un vino que estaba al
    // final de col izq puede pasar a col der POR ENCIMA del header,
    // dejando el "(cont.)" a mitad de columna. Mitigación en dos
    // niveles:
    //   (a) break-before:column|page en el header clonado fuerza al
    //       motor a hacer el salto ANTES del header (ver CSS
    //       .cpdf-section__header--cont[data-ruptura="..."]).
    //   (b) iteración: tras cada inyección, re-generar PDF y
    //       re-detectar. Si el conjunto de rupturas estabiliza antes
    //       de MAX_PASADAS_CONT, listo; si no, degradar entregando
    //       el PDF sin "(cont.)" (preferible a cabeceras mal
    //       colocadas).
    const pdfOpts = {
      format: 'A4',
      preferCSSPageSize: true,
      printBackground: true,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
    }
    const { pdfBuffer, cabecerasContinuacion, pasadas, convergente } =
      await inyectarCabecerasYEstabilizar(page, pdfOpts)
    const paginas = contarPaginasPdf(pdfBuffer)
    return {
      pdfBuffer,
      renderMs: Date.now() - t0,
      paginas,
      cabecerasContinuacion,
      pasadasCont: pasadas,
      convergenteCont: convergente,
    }
  } catch (err) {
    if (err && typeof err === 'object') err.stage = stage
    throw err
  } finally {
    try { await page.close() } catch {}
  }
}

export async function cerrarBrowser(browser) {
  if (!browser) return
  try { await browser.close() } catch {}
}

/**
 * Bucle de convergencia para inyectar cabeceras "(cont.)" en las
 * rupturas reales del PDF. Devuelve el PDF final + métricas.
 *
 * Secuencia:
 *   iter 0: page.pdf → detectar rupturas → inyectar.
 *   iter 1: page.pdf → detectar rupturas. Si las rupturas detectadas
 *           coinciden con las ya inyectadas, convergió — este PDF es
 *           el final. Si no, inyectar las nuevas y seguir.
 *   iter 2: igual que iter 1.
 *
 * Si tras MAX_PASADAS_CONT no convergió, se LIMPIAN las cabeceras
 * (poniéndolas en 0) y se regenera el PDF sin ellas — mejor sin
 * "(cont.)" que con cabeceras mal colocadas. Esto nunca pasa con el
 * CSS `break-before: column|page` del header clonado (verificado con
 * fixture de 40 Tintos + 12 Blancos: converge en iter 1), pero deja
 * la red de seguridad para contenidos adversariales.
 *
 * Si el parser/pdf-parse falla por cualquier motivo, se devuelve el
 * PDF intermedio actual tal cual.
 *
 * @param {import('puppeteer-core').Page} page
 * @param {object} pdfOpts  opciones de page.pdf
 * @returns {Promise<{pdfBuffer:Buffer|Uint8Array, cabecerasContinuacion:number, pasadas:number, convergente:boolean}>}
 */
export async function inyectarCabecerasYEstabilizar(page, pdfOpts, { parser } = {}) {
  let pdfBuffer = null
  let claveAnterior = null
  let cabecerasInyectadas = 0
  let pasada = 0
  let convergente = false
  try {
    // `parser` inyectable para tests (ESM no permite monkey-patch
    // de los exports del módulo real). En producción cargamos el
    // módulo real con import dinámico.
    const { extraerItemsPorPagina, detectarRupturasDePdf } =
      parser || (await import('./cartaPdfParserPdf.js'))
    for (pasada = 1; pasada <= MAX_PASADAS_CONT; pasada++) {
      pdfBuffer = await page.pdf(pdfOpts)
      const listaVinos = await page.evaluate(
        () => (typeof window.__cpdfListaVinos === 'function' ? window.__cpdfListaVinos() : [])
      )
      if (!Array.isArray(listaVinos) || listaVinos.length < 2) {
        convergente = true
        break
      }
      const paginasItems = await extraerItemsPorPagina(pdfBuffer)
      const rupturas = detectarRupturasDePdf(paginasItems, listaVinos)
      // Clave canónica: `<idx>:<tipo>` ordenados por idx. Dos pasadas
      // "convergen" cuando producen el MISMO conjunto de rupturas.
      const clave = rupturas
        .map(r => `${r.index}:${r.tipo || 'columna'}`)
        .sort()
        .join(',')
      if (clave === claveAnterior) {
        convergente = true
        break
      }
      claveAnterior = clave
      if (rupturas.length === 0) {
        convergente = true
        // No hay nada que inyectar y no hay nada inyectado: la
        // iteración previa no insertó (cabecerasInyectadas ya es el
        // valor real); el PDF actual es el final.
        break
      }
      cabecerasInyectadas = await page.evaluate(
        (items) => (typeof window.__cpdfInyectarContEnIndices === 'function'
          ? window.__cpdfInyectarContEnIndices(items)
          : 0),
        rupturas.map(r => ({ index: r.index, tipo: r.tipo || 'columna' })),
      )
      // Reflow: 2 rAF garantizan que el próximo page.pdf capture el
      // DOM actualizado.
      await page.evaluate(
        () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
      )
    }
  } catch (err) {
    console.warn('[carta-pdf/cont-headers]', err?.message)
    // Si pdfBuffer aún es null (falló antes del primer page.pdf),
    // generamos uno sin cabeceras para no fallar la ruta.
    if (!pdfBuffer) pdfBuffer = await page.pdf(pdfOpts)
    return { pdfBuffer, cabecerasContinuacion: 0, pasadas: pasada, convergente: false }
  }

  // Si no convergió tras MAX_PASADAS_CONT, degradamos: quitamos las
  // cabeceras inyectadas y regeneramos el PDF sin ellas.
  if (!convergente && cabecerasInyectadas > 0) {
    try {
      await page.evaluate(() => (typeof window.__cpdfInyectarContEnIndices === 'function'
        ? window.__cpdfInyectarContEnIndices([])
        : 0))
      await page.evaluate(() => new Promise(r => requestAnimationFrame(r)))
      pdfBuffer = await page.pdf(pdfOpts)
    } catch (err) {
      console.warn('[carta-pdf/cont-headers][degradar]', err?.message)
    }
    cabecerasInyectadas = 0
  }

  return {
    pdfBuffer,
    cabecerasContinuacion: cabecerasInyectadas,
    pasadas: Math.min(pasada, MAX_PASADAS_CONT),
    convergente,
  }
}

/**
 * Cuenta las páginas de un buffer PDF sin dependencias externas.
 *
 * Estrategia:
 *   1) Busca el `/Count N` del nodo raíz `/Type /Pages` (el valor más
 *      alto encontrado, ya que los sub-árboles tienen Count menor).
 *   2) Si no encuentra, cuenta ocurrencias de `/Type /Page` (hoja).
 *
 * Decodifica como latin1 para preservar los bytes del PDF como chars.
 * Devuelve null si no detecta ninguno de los dos patrones (PDF
 * malformado o inesperado) — el caller no bloquea la respuesta.
 *
 * NOTA: no intenta descomprimir streams (FlateDecode) ni parsear
 * objetos cifrados. Los PDFs generados por Chromium headless con
 * page.pdf() dejan el catálogo y el árbol de páginas en claro, así que
 * la heurística es fiable para este caso de uso.
 */
export function contarPaginasPdf(buffer) {
  if (!buffer) return null
  try {
    const u8 = buffer instanceof Uint8Array
      ? buffer
      : (buffer && typeof buffer.byteLength === 'number')
        ? new Uint8Array(buffer)
        : null
    if (!u8 || u8.length === 0) return null
    const s = Buffer.from(u8).toString('latin1')
    // 1) `/Type /Pages ... /Count N` — el total está en el nodo raíz.
    //    Algunos escritores invierten el orden (Count antes que Type),
    //    así que aceptamos ambas.
    const reA = /\/Type\s*\/Pages\b[^>]*?\/Count\s+(\d+)/g
    const reB = /\/Count\s+(\d+)[^>]*?\/Type\s*\/Pages\b/g
    let maxCount = 0
    for (const re of [reA, reB]) {
      let m
      while ((m = re.exec(s)) !== null) {
        const n = parseInt(m[1], 10)
        if (Number.isFinite(n) && n > maxCount) maxCount = n
      }
    }
    if (maxCount > 0) return maxCount
    // 2) Fallback: cuenta objetos `/Type /Page` (hoja, sin la 's').
    //    El lookahead `(?!s)` excluye matches de "/Type /Pages".
    const hojas = s.match(/\/Type\s*\/Page(?!s)\b/g)
    return hojas ? hojas.length : null
  } catch {
    return null
  }
}
