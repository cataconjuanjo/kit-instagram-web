/**
 * Parser mínimo del PDF generado por puppeteer para saber, por cada
 * vino de la carta, en qué página y columna del PDF real cae.
 *
 * Por qué: el fix basado en `getBoundingClientRect()` del DOM en la
 * ruta de impresión no funciona porque el layout de SCREEN (viewport
 * Chromium 1240×1754, multicol con column-fill:balance sin paginación)
 * no coincide con el layout de PRINT (viewport A4 594×841pt,
 * fragmentado por el motor de impresión en páginas). En screen una
 * sección "Tintos" cabe entera en la columna izquierda; en print se
 * parte entre la columna derecha de la página 1 y la izquierda de la
 * página 2. Solo el PDF real refleja la paginación efectiva.
 *
 * Flow en el servidor (ver cartaPdfServidor.js → renderizarPdfDeUrl):
 *   1. Primer page.pdf() → pdfIntermedio.
 *   2. Parsear pdfIntermedio aquí → items por página con (x, y).
 *   3. Cruzar con la lista DOM `window.__cpdfListaVinos()` para saber
 *      en qué página/columna cae cada vino.
 *   4. Devolver los índices (orden DOM) donde la sección CONTINÚA en
 *      otra columna/página.
 *   5. Inyectar headers con `window.__cpdfInyectarContEnIndices()`.
 *   6. Segundo page.pdf() → PDF final con las cabeceras "(cont.)".
 *
 * Importante: usamos el subpath 'pdf-parse/lib/pdf-parse.js' porque
 * el index raíz de `pdf-parse` intenta abrir un PDF de prueba al
 * cargarse (bug conocido) y falla con ENOENT fuera de su sandbox.
 */

/**
 * Extrae los items de texto por página con sus coordenadas PDF
 * (origen abajo-izquierda, en puntos). Un ítem = una pieza de texto
 * tal como el renderizador PDF la escribió — para la carta, un nombre
 * de vino suele venir en un único ítem porque el CSS no le aplica
 * letter-spacing. Los headers con letter-spacing sí se fragmentan en
 * letras, pero no los necesitamos para el matching.
 *
 * @param {Buffer|Uint8Array} pdfBuffer
 * @returns {Promise<Array<Array<{str:string, x:number, y:number}>>>}
 */
export async function extraerItemsPorPagina(pdfBuffer) {
  const pdfParse = (await import('pdf-parse/lib/pdf-parse.js')).default
  const paginas = []
  const buf = Buffer.isBuffer(pdfBuffer) ? pdfBuffer : Buffer.from(pdfBuffer)
  await pdfParse(buf, {
    pagerender: async (pageData) => {
      const content = await pageData.getTextContent()
      const items = content.items.map(it => ({
        str: it.str,
        x: Math.round(it.transform[4]),
        y: Math.round(it.transform[5]),
      }))
      paginas.push(items)
      return items.map(i => i.str).join(' ')
    },
  })
  return paginas
}

/**
 * Normaliza un string para hacer matching tolerante entre lo que
 * aparece en el DOM (p. ej. "FLOR DE XAREL·LO") y lo que extrae
 * pdf-parse del PDF (p. ej. "FLOR DE XAREL-LO" — Chromium puede
 * mapear el interpunct U+00B7 a guión en text extraction, o algunos
 * glifos acentuados a base ASCII).
 *
 *   - NFD + strip combining marks → quita acentos.
 *   - UPPERCASE.
 *   - Cualquier carácter no alfanumérico ASCII pasa a espacio.
 *   - Colapsa espacios y recorta.
 */
export function normalizar(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Dado los items por página del PDF y la lista de vinos del DOM
 * (orden en que aparecen en el HTML), devuelve los índices (orden
 * DOM) donde hay que inyectar una cabecera "(cont.)" porque la
 * sección del vino i es la misma que la del vino i-1 PERO cae en una
 * columna o página distinta en el PDF.
 *
 * @param {Array<Array<{str,x,y}>>} paginasItems  salida de extraerItemsPorPagina
 * @param {Array<{nombre:string, seccionLabel:string, index:number}>} vinosDom
 * @param {{anchoPagina?:number}} opts  default A4 = 595 pt
 * @returns {Array<{index:number, seccionLabel:string, pagina:number, columna:'izq'|'der'}>}
 */
export function detectarRupturasDePdf(paginasItems, vinosDom, { anchoPagina = 595 } = {}) {
  if (!Array.isArray(paginasItems) || paginasItems.length === 0) return []
  if (!Array.isArray(vinosDom) || vinosDom.length < 2) return []

  const mitadX = anchoPagina / 2
  // Mapa nombre normalizado → primera ubicación encontrada en el PDF.
  // Si el mismo nombre apareciera dos veces (p. ej. en el pie o un
  // texto suelto), nos quedamos con la PRIMERA (orden de lectura del
  // PDF: página ascendente, y descendente dentro de cada página).
  const mapa = new Map()
  paginasItems.forEach((items, pIdx) => {
    // Ordenamos por y descendente (top) para procesar en orden de
    // lectura; en ties, left-to-right.
    const ordenados = items.slice().sort((a, b) => (b.y - a.y) || (a.x - b.x))
    for (const it of ordenados) {
      const raw = it.str || ''
      if (!raw.trim()) continue
      const key = normalizar(raw)
      if (key.length < 3) continue
      if (!mapa.has(key)) {
        mapa.set(key, {
          pagina: pIdx + 1,
          columna: it.x < mitadX ? 'izq' : 'der',
          y: it.y,
          x: it.x,
        })
      }
    }
  })

  // Enlaza cada vino DOM con su ubicación. Si no se encuentra (nombre
  // raro, truncado por elipsis en el CSS, etc.), lo saltamos: una
  // ausencia puntual no impide detectar las rupturas de vinos
  // vecinos.
  const resueltos = vinosDom.map(v => {
    const u = mapa.get(normalizar(v.nombre))
    return u ? { ...v, ...u } : null
  })

  const rupturas = []
  let prev = null
  for (const u of resueltos) {
    if (!u) continue
    if (prev && u.seccionLabel === prev.seccionLabel) {
      if (u.pagina !== prev.pagina || u.columna !== prev.columna) {
        // El TIPO determina qué CSS `break-before` aplicar al header
        // inyectado para que quede al INICIO de la columna/página sin
        // que el reflow lo desplace. Rupturas de página necesitan
        // `break-before:page`; rupturas de columna (misma página),
        // `break-before:column`. Ver el fix de convergencia en
        // cartaPdfServidor.js → inyectarCabecerasYEstabilizar.
        const tipo = u.pagina !== prev.pagina ? 'pagina' : 'columna'
        rupturas.push({
          index: u.index,
          seccionLabel: u.seccionLabel,
          pagina: u.pagina,
          columna: u.columna,
          tipo,
        })
      }
    }
    prev = u
  }
  return rupturas
}
