/**
 * Utilidades de contraste WCAG compartidas por la carta digital.
 * Extraídas sin cambios de cartaDigitalDisenoPdf.js (que las reexporta).
 */

import { contrasteEntre, normalizarHex } from './cartaPdfColor.js'

export const AA_TEXTO = 4.5
/** WCAG 1.4.11: iconos y glifos de interfaz (+, −, ✓, ×). */
export const AA_NO_TEXTO = 3

function hexARgb(hex) {
  const n = normalizarHex(hex)
  if (!n) return null
  return [1, 3, 5].map(i => parseInt(n.slice(i, i + 2), 16))
}

export function rgbAHex(rgb) {
  return '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')
}

/** Mezcla lineal en sRGB: peso 0 → a, peso 1 → b. */
export function mezclarHex(a, b, peso) {
  const ra = hexARgb(a)
  const rb = hexARgb(b)
  if (!ra || !rb) return normalizarHex(a) || normalizarHex(b) || '#000000'
  const p = Math.max(0, Math.min(1, peso))
  return rgbAHex(ra.map((v, i) => v + (rb[i] - v) * p))
}

/**
 * Devuelve `fg` si alcanza `minimo` contra `bg`. Si no, lo desplaza hacia
 * negro o blanco (el extremo que más contraste da contra `bg`) en pasos
 * del 5 % hasta cumplir. Siempre devuelve un color que cumple, porque
 * negro o blanco puro superan 4.5:1 contra cualquier fondo.
 */
export function asegurarContraste(fg, bg, minimo = AA_TEXTO) {
  const f = normalizarHex(fg)
  const b = normalizarHex(bg)
  if (!b) return f || '#111111'
  if (f && (contrasteEntre(f, b) || 0) >= minimo) return f
  const extremo = (contrasteEntre('#000000', b) || 0) >= (contrasteEntre('#ffffff', b) || 0) ? '#000000' : '#ffffff'
  const base = f || extremo
  for (let paso = 1; paso <= 20; paso++) {
    const c = mezclarHex(base, extremo, paso / 20)
    if ((contrasteEntre(c, b) || 0) >= minimo) return c
  }
  return extremo
}
