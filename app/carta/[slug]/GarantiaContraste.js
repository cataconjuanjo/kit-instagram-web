'use client'

/**
 * Garantía de contraste AA para la vista ¿Qué pido? (Sumiller).
 *
 * No pinta nada. Vigila el <main> de la vista y, para cada elemento con
 * texto propio, mide su color REAL (computado, con transparencias y opacidad)
 * contra su fondo REAL (subiendo por los ancestros y mezclando capas):
 *   - si ya cumple (4,5:1 texto; 3:1 glifos de interfaz + − ✓ ×; +1,2 de
 *     margen dentro de tarjetas pulsables [role=button], cuyo fondo se
 *     aclara con :hover) → no se toca;
 *   - si no cumple → color = asegurarContraste(color actual, fondo), que
 *     conserva el matiz y lo acerca a negro/blanco lo justo para cumplir.
 * Se aplica en línea con !important y se guarda el valor original para
 * poder recalcular cuando cambian el DOM, las clases o el tema (y para
 * restaurarlo al desmontar).
 *
 * Se excluyen: botones deshabilitados (WCAG los exime) y textos sobre una
 * imagen de fondo (no medibles así; la cabecera tiene su propia garantía).
 */

import { useEffect } from 'react'
import { asegurarContraste, rgbAHex, AA_TEXTO, AA_NO_TEXTO } from '../../lib/contraste'

const MARCA = 'aaFijado'      // data-aa-fijado: color que hemos puesto
const ORIGEN = 'aaOrigen'     // data-aa-origen: color en línea previo ('' si no había)
const ORIGEN_OP = 'aaOrigenOp'
// Tarjetas pulsables ([role=button]): su fondo se aclara con :hover (también
// el "hover pegado" tras un toque en móvil). Con 1,2 de margen el texto sigue
// en AA en ese estado (medido: fondo #272425 → #353233 en hover).
const MARGEN_TARJETA = 1.2

function parse(c) {
  const m = String(c || '').match(/[\d.]+/g)
  if (!m) return null
  const [r, g, b, a] = m.map(Number)
  return [r, g, b, a === undefined ? 1 : a]
}
function lum([r, g, b]) {
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
function ratio(a, b) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
function mezclar(top, base) {
  const a = top[3]
  return [0, 1, 2].map(i => top[i] * a + base[i] * (1 - a))
}

function fondoEfectivo(el) {
  const capas = []
  for (let e = el; e; e = e.parentElement) {
    const cs = getComputedStyle(e)
    const img = cs.backgroundImage
    if (img && img !== 'none' && !img.startsWith('linear-gradient')) return null
    const c = parse(cs.backgroundColor)
    if (c && c[3] > 0) {
      capas.push(c)
      if (c[3] >= 1) break
    }
  }
  let res = [255, 255, 255]
  for (let i = capas.length - 1; i >= 0; i--) res = mezclar(capas[i], res)
  return res
}

function textoPropio(el) {
  let t = ''
  for (const n of el.childNodes) if (n.nodeType === 3) t += n.textContent
  return t.trim()
}

function esGlifo(texto) {
  return texto.length <= 2 && !/[\p{L}\p{N}]/u.test(texto)
}

function restaurar(el) {
  const d = el.dataset
  if (d[MARCA] === undefined) return
  el.style.removeProperty('color')
  if (d[ORIGEN]) el.style.setProperty('color', d[ORIGEN])
  if (d[ORIGEN_OP] !== undefined) {
    el.style.removeProperty('opacity')
    if (d[ORIGEN_OP]) el.style.setProperty('opacity', d[ORIGEN_OP])
  }
  delete d[MARCA]
  delete d[ORIGEN]
  delete d[ORIGEN_OP]
}

function pasada(raiz) {
  // 1) Si React (u otra regla) ha cambiado el color en línea que fijamos,
  //    ese nuevo valor pasa a ser el "original". 2) Se restaura todo lo
  //    fijado para medir los colores naturales. 3) Se mide y corrige.
  for (const el of raiz.querySelectorAll('[data-aa-fijado]')) {
    const actual = el.style.getPropertyValue('color')
    if (actual && actual !== el.dataset[MARCA]) {
      el.dataset[ORIGEN] = actual
      el.dataset[MARCA] = actual
    }
    restaurar(el)
  }
  for (const el of raiz.querySelectorAll('*')) {
    const texto = textoPropio(el)
    if (!texto) continue
    if (el.closest('button:disabled, [aria-hidden="true"]')) continue
    if (el.getClientRects().length === 0) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden') continue
    const fondo = fondoEfectivo(el)
    if (!fondo) continue
    const color = parse(cs.color)
    if (!color) continue
    const op = Number(cs.opacity)
    const efectivo = mezclar([color[0], color[1], color[2], color[3] * (op < 1 ? op : 1)], fondo)
    const margen = el.closest('[role="button"]') ? MARGEN_TARJETA : 0
    const minimo = (esGlifo(texto) ? AA_NO_TEXTO : AA_TEXTO) + margen
    if (ratio(efectivo, fondo) >= minimo) continue
    const nuevo = asegurarContraste(rgbAHex(efectivo), rgbAHex(fondo), minimo)
    el.dataset[ORIGEN] = el.style.getPropertyValue('color') || ''
    if (op < 1) {
      el.dataset[ORIGEN_OP] = el.style.getPropertyValue('opacity') || ''
      el.style.setProperty('opacity', '1', 'important')
    }
    el.style.setProperty('color', nuevo, 'important')
    el.dataset[MARCA] = el.style.getPropertyValue('color')
  }
}

export default function GarantiaContraste({ raiz = 'main' }) {
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return undefined
    const nodo = document.querySelector(raiz)
    if (!nodo) return undefined
    let frame = 0
    const opciones = { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'aria-pressed', 'aria-expanded', 'disabled'] }
    const obsCabeza = { subtree: true, childList: true, characterData: true }
    const ejecutar = () => {
      frame = 0
      obs.disconnect()
      try { pasada(nodo) } catch (err) {
        try { console.error('[garantia-contraste]', err?.message) } catch {}
      }
      obs.takeRecords()
      obs.observe(nodo, opciones)
      obs.observe(document.head, obsCabeza)
      obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-carta-diseno-pdf', 'style'] })
    }
    const programar = () => { if (!frame) frame = requestAnimationFrame(ejecutar) }
    const obs = new MutationObserver(programar)
    ejecutar()
    return () => {
      if (frame) cancelAnimationFrame(frame)
      obs.disconnect()
      for (const el of nodo.querySelectorAll('[data-aa-fijado]')) restaurar(el)
    }
  }, [raiz])
  return null
}
