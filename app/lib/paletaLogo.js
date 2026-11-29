/**
 * Extracción de paleta desde un logo (solo navegador, canvas 2D).
 *
 * Entrada: URL del logo (misma origen o CORS permisivo). Salida: hasta
 * 5 muestras hex ordenadas por presencia descendente.
 *
 * Técnica:
 *   1. Cargar <img> con crossOrigin='anonymous'. Si el canvas queda
 *      "contaminado" (CORS), lanza error con código 'canvas-tainted'
 *      para que la UI muestre el mensaje adecuado.
 *   2. Redimensionar a ~64 px de lado (nearest-neighbor mantiene colores
 *      sin interpolar ni suavizar bordes del logo).
 *   3. Descartar píxeles transparentes (alpha < 200), casi blancos
 *      (lum > 0.92) y casi negros (lum < 0.08). Son relleno de papel
 *      y stroke sin información de marca.
 *   4. Cuantizar con un median-cut ligero (3 niveles = 8 cubetas). La
 *      implementación es pequeña y no necesita una lib externa.
 *   5. Devolver los k=5 cubos más poblados → centro medio redondeado
 *      a hex #RRGGBB.
 *
 * Diseño de errores:
 *   - 'canvas-tainted': CORS impide readPixels. La UI dice "No se pudieron
 *     leer los colores de este logo, elige uno a mano."
 *   - 'imagen-no-cargada': 404 o error de red.
 *   - 'sin-muestras': todos los píxeles eran blanco/negro/transparente.
 */

const TAM_REDUCIDO = 64
const ALPHA_MIN = 200
const LUM_MAX = 0.92
const LUM_MIN = 0.08
const K = 5

export async function extraerPaletaDeLogo(url) {
  if (typeof document === 'undefined' || typeof HTMLImageElement === 'undefined') {
    throw Object.assign(new Error('Extracción de paleta solo disponible en el navegador.'), { codigo: 'entorno' })
  }
  const img = await cargarImagenConCors(url)
  const { ctx, width, height } = redimensionarACanvas(img, TAM_REDUCIDO)
  let data
  try {
    data = ctx.getImageData(0, 0, width, height).data
  } catch (err) {
    throw Object.assign(new Error('Canvas contaminado por CORS; no se puede leer el logo.'), { codigo: 'canvas-tainted', causa: err })
  }
  const pixeles = filtrarPixeles(data)
  if (pixeles.length === 0) {
    throw Object.assign(new Error('No hay colores reconocibles en el logo (todo blanco/negro/transparente).'), { codigo: 'sin-muestras' })
  }
  const paleta = medianCut(pixeles, K)
  return paleta.map(rgbToHex)
}

function cargarImagenConCors(url) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    img.onload = () => resolve(img)
    img.onerror = () => reject(Object.assign(new Error('No se pudo cargar la imagen del logo.'), { codigo: 'imagen-no-cargada' }))
    img.src = url
  })
}

function redimensionarACanvas(img, maxLado) {
  const canvas = document.createElement('canvas')
  const ratio = img.naturalWidth / img.naturalHeight || 1
  const w = ratio >= 1 ? maxLado : Math.max(1, Math.round(maxLado * ratio))
  const h = ratio >= 1 ? Math.max(1, Math.round(maxLado / ratio)) : maxLado
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  // No suavizar para preservar los colores sólidos del logo
  // (interpolación bicúbica inventa colores intermedios).
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(img, 0, 0, w, h)
  return { ctx, width: w, height: h }
}

function filtrarPixeles(data) {
  const out = []
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i+1], b = data[i+2], a = data[i+3]
    if (a < ALPHA_MIN) continue
    const lum = luminanciaAprox(r, g, b)
    if (lum > LUM_MAX || lum < LUM_MIN) continue
    out.push([r, g, b])
  }
  return out
}

function luminanciaAprox(r, g, b) {
  // Aproximación rápida (no WCAG estricta: suficiente para descartar
  // blanco/negro del fondo).
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
}

/**
 * Median-cut ligero: parte recursivamente la caja por el eje de mayor
 * rango hasta tener `k` cajas. Cada caja devuelve el centro medio.
 */
function medianCut(pixeles, k) {
  if (pixeles.length <= k) {
    // Si hay menos píxeles que cubos, simplemente devolver los distintos.
    const unicos = [...new Map(pixeles.map(p => [p.join(','), p])).values()]
    return unicos.slice(0, k)
  }
  let cajas = [pixeles]
  while (cajas.length < k) {
    // Elige la caja más grande por conteo para seguir partiendo.
    cajas.sort((a, b) => b.length - a.length)
    const caja = cajas.shift()
    if (caja.length < 2) {
      cajas.push(caja)
      break
    }
    const [a, b] = partirCaja(caja)
    if (!a.length || !b.length) { cajas.push(caja); break }
    cajas.push(a, b)
  }
  // Ordenar por tamaño (presencia) y devolver centros.
  return cajas
    .sort((a, b) => b.length - a.length)
    .slice(0, k)
    .map(centroMedio)
}

function partirCaja(pix) {
  const [minR, maxR] = extremos(pix, 0)
  const [minG, maxG] = extremos(pix, 1)
  const [minB, maxB] = extremos(pix, 2)
  const rangos = [maxR - minR, maxG - minG, maxB - minB]
  // Eje de mayor rango → mediana.
  let eje = 0
  if (rangos[1] > rangos[eje]) eje = 1
  if (rangos[2] > rangos[eje]) eje = 2
  const ordenados = [...pix].sort((p, q) => p[eje] - q[eje])
  const medio = Math.floor(ordenados.length / 2)
  return [ordenados.slice(0, medio), ordenados.slice(medio)]
}

function extremos(pix, eje) {
  let mn = 255, mx = 0
  for (const p of pix) {
    if (p[eje] < mn) mn = p[eje]
    if (p[eje] > mx) mx = p[eje]
  }
  return [mn, mx]
}

function centroMedio(pix) {
  let r = 0, g = 0, b = 0
  for (const p of pix) { r += p[0]; g += p[1]; b += p[2] }
  const n = pix.length || 1
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)]
}

function rgbToHex([r, g, b]) {
  const h = v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')
  return '#' + h(r) + h(g) + h(b)
}
