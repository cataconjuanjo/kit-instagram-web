/**
 * Utilidades puras de color para la Carta PDF.
 *
 * - validarHex / normalizarHex: regex estricta #RRGGBB.
 * - contrasteConBlanco: ratio WCAG (1..21). Útil para decidir si el
 *   color de acento es legible como texto sobre papel blanco (3:1 para
 *   texto grande, 4.5:1 para texto normal).
 * - oscurecerParaContraste: devuelve el mismo hex si pasa el umbral, o
 *   una versión oscurecida (reduce L en HSL manteniendo H/S) que sí lo
 *   pasa. Nunca devuelve negro puro (floor L=0.08 ≈ #141414).
 *
 * El umbral que usa la carta por defecto es 3:1 sobre blanco: nuestros
 * elementos de texto en acento (títulos de sección, subtítulo de
 * región) tienen tamaño >= 9pt y peso 700, que entran en la categoría
 * "texto grande" del WCAG (AA = 3:1). Los filetes/separadores NO
 * necesitan contraste (son decoración, no transmiten información).
 */

export const UMBRAL_CONTRASTE_ACENTO = 3

const HEX_RE = /^#[0-9a-f]{6}$/i

export function validarHex(hex) {
  return typeof hex === 'string' && HEX_RE.test(hex.trim())
}

export function normalizarHex(hex) {
  if (typeof hex !== 'string') return null
  const s = hex.trim().toLowerCase()
  return HEX_RE.test(s) ? s : null
}

function hexToRgb(hex) {
  const n = normalizarHex(hex)
  if (!n) return null
  return [
    parseInt(n.slice(1, 3), 16),
    parseInt(n.slice(3, 5), 16),
    parseInt(n.slice(5, 7), 16),
  ]
}

function rgbToHex([r, g, b]) {
  const h = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  return '#' + h(r) + h(g) + h(b)
}

/**
 * Luminancia relativa WCAG (0..1) de un hex.
 */
export function luminancia(hex) {
  const rgb = hexToRgb(hex)
  if (!rgb) return null
  const [r, g, b] = rgb.map(v => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/**
 * Contraste WCAG entre un hex y el blanco (#ffffff). Devuelve ratio
 * entre 1 (sin contraste, el propio blanco) y 21 (negro puro sobre
 * blanco). Devuelve null si el hex es inválido.
 */
export function contrasteConBlanco(hex) {
  const lum = luminancia(hex)
  if (lum === null) return null
  // L_blanco = 1 (definición WCAG); el blanco siempre es el claro.
  return (1 + 0.05) / (lum + 0.05)
}

/**
 * Contraste WCAG entre dos colores cualesquiera. Devuelve ratio
 * (1..21) o null si alguno de los dos hex es inválido.
 *
 * Fórmula WCAG 2.1:
 *   (L1 + 0.05) / (L2 + 0.05), con L1 el claro y L2 el oscuro.
 *
 * Umbrales que usa la Carta PDF (rediseño F1.1):
 *   - 4.5:1 para texto normal sobre su fondo (vinos, pie, descripción,
 *     texto secundario de los vinos).
 *   - 3:1   para texto grande ≥ 14pt o ≥ 11pt bold (títulos de sección,
 *     subtítulos de región que son 7.5pt letter-spaced uppercase).
 *   - El acento como FILETE (border-bottom) no exige contraste.
 */
export function contrasteEntre(hexA, hexB) {
  const la = luminancia(hexA)
  const lb = luminancia(hexB)
  if (la === null || lb === null) return null
  const [L1, L2] = la >= lb ? [la, lb] : [lb, la]
  return (L1 + 0.05) / (L2 + 0.05)
}

/**
 * RGB → HSL (todas las componentes en [0,1]).
 */
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const l = (max + min) / 2
  let h = 0, s = 0
  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)); break
      case g: h = ((b - r) / d + 2); break
      case b: h = ((r - g) / d + 4); break
    }
    h /= 6
  }
  return [h, s, l]
}

/**
 * HSL → RGB. Entrada en [0,1], salida 0..255 enteros.
 */
function hslToRgb([h, s, l]) {
  if (s === 0) {
    const v = l * 255
    return [v, v, v]
  }
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1
    if (t > 1) t -= 1
    if (t < 1/6) return p + (q - p) * 6 * t
    if (t < 1/2) return q
    if (t < 2/3) return p + (q - p) * (2/3 - t) * 6
    return p
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [
    hue2rgb(p, q, h + 1/3) * 255,
    hue2rgb(p, q, h) * 255,
    hue2rgb(p, q, h - 1/3) * 255,
  ]
}

/**
 * Devuelve el mismo hex si su contraste con blanco ≥ umbral, o una
 * versión más oscura (misma H/S, L reducida) que sí lo supere. Nunca
 * baja de L=0.08 (≈ #141414) para preservar un mínimo de "color".
 *
 * Si el input es inválido devuelve el fallback neutro '#1a1a1a'.
 */
export function oscurecerParaContraste(hex, umbral = UMBRAL_CONTRASTE_ACENTO) {
  const rgb = hexToRgb(hex)
  if (!rgb) return '#1a1a1a'
  const c0 = contrasteConBlanco(hex) || 0
  if (c0 >= umbral) return normalizarHex(hex)

  const [h, s, l0] = rgbToHsl(rgb)
  // Búsqueda de la mínima reducción de L que alcanza el umbral.
  // Pasos de 0.01 en L (resolución suficiente para contraste WCAG).
  let l = l0
  for (let i = 0; i < 200 && l > 0.08; i++) {
    l -= 0.01
    if (l < 0.08) l = 0.08
    const nuevoHex = rgbToHex(hslToRgb([h, s, l]))
    if ((contrasteConBlanco(nuevoHex) || 0) >= umbral) return nuevoHex
    if (l <= 0.08) break
  }
  // Mínimo garantizado (contraste ≈ 15:1 en gris oscuro).
  return rgbToHex(hslToRgb([h, s, 0.08]))
}
