/**
 * fix/carta-pdf-menores — tests de headers de continuación.
 *
 * Verifica:
 *   - `calcularRupturas()`: función PURA que, dado el array de rects
 *     de los vinos en orden DOM, devuelve los índices donde empieza
 *     una nueva columna o página.
 *   - `sufijoContinuacion()`: "(cont.)" en ES y EN.
 *   - `inyectarHeadersContinuacion()`: sobre un DOM mock mínimo,
 *     clona el `.cpdf-section__header` en cada ruptura y añade el
 *     sufijo al `.cpdf-section__title`.
 *
 * Ejecutar: node --test scripts/cartaPdfContHeaders.test.mjs
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  calcularRupturas,
  sufijoContinuacion,
  inyectarHeadersContinuacion,
} from '../app/lib/cartaPdfContHeaders.js'

// ── calcularRupturas ────────────────────────────────────────────────

test('devuelve [] si hay 0 o 1 rects', () => {
  assert.deepEqual(calcularRupturas([]), [])
  assert.deepEqual(calcularRupturas([{ left: 0, top: 0 }]), [])
})

test('no detecta rupturas cuando todos los vinos van en la misma columna', () => {
  // 10 vinos apilados (misma x, y creciendo).
  const rects = Array.from({ length: 10 }, (_, i) => ({ left: 100, top: 100 + i * 40 }))
  assert.deepEqual(calcularRupturas(rects), [])
})

test('detecta cambio de columna (left distinto, top baja)', () => {
  const rects = [
    { left: 100, top: 100 },
    { left: 100, top: 140 },
    { left: 100, top: 180 },
    // Nueva columna derecha: x salta a 420, top vuelve a cerca del inicio.
    { left: 420, top: 100 },
    { left: 420, top: 140 },
  ]
  assert.deepEqual(calcularRupturas(rects), [3])
})

test('detecta salto de página en misma columna (top baja mucho)', () => {
  const rects = [
    { left: 100, top: 700 },
    { left: 100, top: 740 },
    // Nueva página: top vuelve arriba (~100).
    { left: 100, top: 100 },
    { left: 100, top: 140 },
  ]
  assert.deepEqual(calcularRupturas(rects), [2])
})

test('múltiples rupturas en una sección larga (2 columnas × 2 páginas)', () => {
  const rects = [
    // Col izq pág 1
    { left: 100, top: 100 }, { left: 100, top: 160 },
    // Col der pág 1
    { left: 420, top: 100 }, { left: 420, top: 160 },
    // Col izq pág 2
    { left: 100, top: 100 }, { left: 100, top: 160 },
    // Col der pág 2
    { left: 420, top: 100 },
  ]
  assert.deepEqual(calcularRupturas(rects), [2, 4, 6])
})

test('tolera subpíxel en left (± 1px) sin generar ruptura falsa', () => {
  const rects = [
    { left: 100.0, top: 100 },
    { left: 100.3, top: 140 }, // subpixel drift
    { left: 99.7, top: 180 },
    { left: 100.0, top: 220 },
  ]
  assert.deepEqual(calcularRupturas(rects), [])
})

test('ignora rects nulos sin romper', () => {
  const rects = [
    { left: 100, top: 100 },
    null,
    { left: 420, top: 100 },
  ]
  // Con el hueco intermedio, el algoritmo mantiene prev al último
  // válido y compara el siguiente: debe seguir detectando la ruptura.
  assert.deepEqual(calcularRupturas(rects), [2])
})

// ── sufijoContinuacion ──────────────────────────────────────────────

test('sufijo "(cont.)" en español', () => {
  assert.equal(sufijoContinuacion('es'), ' (cont.)')
})

test('sufijo "(cont.)" en inglés', () => {
  assert.equal(sufijoContinuacion('en'), ' (cont.)')
})

test('sufijo: fallback a español para idiomas desconocidos', () => {
  assert.equal(sufijoContinuacion('fr'), ' (cont.)')
  assert.equal(sufijoContinuacion(undefined), ' (cont.)')
  assert.equal(sufijoContinuacion(null), ' (cont.)')
})

// ── inyectarHeadersContinuacion (DOM mock) ──────────────────────────

/**
 * Mock DOM mínimo. Implementa lo justo para que las funciones del
 * módulo (querySelectorAll, classList, cloneNode, insertBefore,
 * getBoundingClientRect) funcionen.
 */
function crearNodo(tag, { clases = [], hijos = [], rect = null, textContent = '' } = {}) {
  const nodo = {
    tagName: tag.toUpperCase(),
    _clases: new Set(clases),
    _hijos: [],
    _padre: null,
    _attrs: {},
    _rect: rect,
    _text: textContent,
    get parentNode() { return this._padre },
    get children() { return this._hijos.slice() },
    get classList() {
      const self = this
      return {
        contains: (c) => self._clases.has(c),
        add: (c) => self._clases.add(c),
        remove: (c) => self._clases.delete(c),
      }
    },
    get textContent() {
      if (this._hijos.length === 0) return this._text
      return this._text + this._hijos.map(h => h.textContent).join('')
    },
    set textContent(v) { this._text = v; this._hijos = [] },
    setAttribute(k, v) { this._attrs[k] = v },
    getAttribute(k) { return this._attrs[k] },
    getBoundingClientRect() {
      return this._rect || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }
    },
    remove() {
      if (this._padre) {
        const i = this._padre._hijos.indexOf(this)
        if (i >= 0) this._padre._hijos.splice(i, 1)
        this._padre = null
      }
    },
    cloneNode(deep) {
      const clon = crearNodo(this.tagName, {
        clases: Array.from(this._clases),
        textContent: this._text,
      })
      if (deep) {
        for (const h of this._hijos) {
          const hc = h.cloneNode(true)
          hc._padre = clon
          clon._hijos.push(hc)
        }
      }
      return clon
    },
    insertBefore(nuevo, referencia) {
      const i = this._hijos.indexOf(referencia)
      if (i < 0) throw new Error('referencia no es hijo')
      if (nuevo._padre) nuevo.remove()
      nuevo._padre = this
      this._hijos.splice(i, 0, nuevo)
      return nuevo
    },
    append(hijo) {
      if (hijo._padre) hijo.remove()
      hijo._padre = this
      this._hijos.push(hijo)
      return hijo
    },
    // querySelector / querySelectorAll que entienden las clases y los
    // selectores concretos del módulo:
    //   .cpdf-section, .cpdf-section__header, .cpdf-section__title,
    //   .cpdf-section__header--cont,
    //   :scope > .cpdf-section__header,
    //   :scope > .cpdf-vino,
    //   :scope > .cpdf-section__grupo > .cpdf-vino
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null
    },
    querySelectorAll(sel) {
      const out = []
      this._queryRecursivo(sel, out)
      return out
    },
    _queryRecursivo(sel, acc) {
      const scope = sel.startsWith(':scope ')
      const cuerpo = scope ? sel.slice(7) : sel
      if (scope) {
        // ':scope > A > B' → hijos directos que coincidan con A y entre
        // sus hijos los que coincidan con B (lo justo para el módulo).
        const partes = cuerpo.split('>').map(s => s.trim()).filter(Boolean)
        this._queryPorRuta(partes, acc)
      } else {
        // Descendente sin :scope. Recorre profundidad.
        for (const h of this._hijos) {
          if (_matchSel(h, cuerpo)) acc.push(h)
          h._queryRecursivo(sel, acc)
        }
      }
    },
    _queryPorRuta(partes, acc, i = 0) {
      if (i >= partes.length) { acc.push(this); return }
      for (const h of this._hijos) {
        if (_matchSel(h, partes[i])) h._queryPorRuta(partes, acc, i + 1)
      }
    },
  }
  for (const h of hijos) { h._padre = nodo; nodo._hijos.push(h) }
  return nodo
}

function _matchSel(nodo, sel) {
  // '.foo' → clase. Único caso que el módulo usa.
  if (!sel.startsWith('.')) return false
  const c = sel.slice(1)
  return nodo._clases.has(c)
}

function crearHeader(texto) {
  const titulo = crearNodo('span', { clases: ['cpdf-section__title'], textContent: texto })
  return crearNodo('header', { clases: ['cpdf-section__header'], hijos: [titulo] })
}

function crearVino(rect) {
  return crearNodo('div', { clases: ['cpdf-vino'], rect })
}

function crearSeccion(tituloTexto, rectsVinos) {
  const header = crearHeader(tituloTexto)
  const vinos = rectsVinos.map(r => crearVino(r))
  return crearNodo('section', { clases: ['cpdf-section'], hijos: [header, ...vinos] })
}

test('inyecta 1 header de continuación al cambiar de columna', () => {
  const sec = crearSeccion('TINTOS', [
    { left: 100, top: 100 },
    { left: 100, top: 160 },
    // ruptura (nueva columna)
    { left: 420, top: 100 },
    { left: 420, top: 160 },
  ])
  const root = crearNodo('main', { hijos: [sec] })
  const r = inyectarHeadersContinuacion(root, { idioma: 'es' })
  assert.equal(r.insertadas, 1)
  // Debe haber 2 headers ahora: el original + el cont.
  const headersTodos = root.querySelectorAll('.cpdf-section__header')
  assert.equal(headersTodos.length, 2)
  const cont = root.querySelectorAll('.cpdf-section__header--cont')
  assert.equal(cont.length, 1)
  // El cont lleva el sufijo (cont.).
  assert.equal(cont[0].querySelector('.cpdf-section__title').textContent, 'TINTOS (cont.)')
  // El original queda intacto.
  const originales = headersTodos.filter(h => !h._clases.has('cpdf-section__header--cont'))
  assert.equal(originales[0].querySelector('.cpdf-section__title').textContent, 'TINTOS')
})

test('inyecta varios headers en una sección partida en 3 chunks', () => {
  const sec = crearSeccion('BLANCOS', [
    { left: 100, top: 100 }, { left: 100, top: 160 },  // chunk 1
    { left: 420, top: 100 }, { left: 420, top: 160 },  // chunk 2
    { left: 100, top: 100 }, { left: 100, top: 160 },  // chunk 3 (pág 2 col izq)
  ])
  const root = crearNodo('main', { hijos: [sec] })
  const r = inyectarHeadersContinuacion(root, { idioma: 'es' })
  assert.equal(r.insertadas, 2)
  const cont = root.querySelectorAll('.cpdf-section__header--cont')
  assert.equal(cont.length, 2)
  cont.forEach(c => assert.equal(c.querySelector('.cpdf-section__title').textContent, 'BLANCOS (cont.)'))
})

test('idioma=en inserta sufijo en inglés', () => {
  const sec = crearSeccion('REDS', [
    { left: 100, top: 100 },
    { left: 100, top: 160 },
    { left: 420, top: 100 },
  ])
  const root = crearNodo('main', { hijos: [sec] })
  inyectarHeadersContinuacion(root, { idioma: 'en' })
  const cont = root.querySelector('.cpdf-section__header--cont')
  assert.equal(cont.querySelector('.cpdf-section__title').textContent, 'REDS (cont.)')
})

test('no inyecta nada cuando la sección cabe en una columna', () => {
  const sec = crearSeccion('ROSADOS', [
    { left: 100, top: 100 },
    { left: 100, top: 160 },
    { left: 100, top: 220 },
  ])
  const root = crearNodo('main', { hijos: [sec] })
  const r = inyectarHeadersContinuacion(root, { idioma: 'es' })
  assert.equal(r.insertadas, 0)
  assert.equal(root.querySelectorAll('.cpdf-section__header--cont').length, 0)
})

test('es idempotente: 2 llamadas consecutivas producen el mismo resultado', () => {
  const sec = crearSeccion('TINTOS', [
    { left: 100, top: 100 }, { left: 100, top: 160 },
    { left: 420, top: 100 }, { left: 420, top: 160 },
  ])
  const root = crearNodo('main', { hijos: [sec] })
  inyectarHeadersContinuacion(root, { idioma: 'es' })
  inyectarHeadersContinuacion(root, { idioma: 'es' })
  // Tras la segunda llamada debe seguir habiendo exactamente 1 cont.
  const cont = root.querySelectorAll('.cpdf-section__header--cont')
  assert.equal(cont.length, 1)
})

test('aplica a múltiples secciones del root a la vez', () => {
  const secA = crearSeccion('TINTOS', [
    { left: 100, top: 100 }, { left: 420, top: 100 },
  ])
  const secB = crearSeccion('BLANCOS', [
    { left: 100, top: 100 }, { left: 100, top: 160 },  // no parte
  ])
  const secC = crearSeccion('ROSADOS', [
    { left: 100, top: 100 }, { left: 420, top: 100 }, { left: 100, top: 100 },
  ])
  const root = crearNodo('main', { hijos: [secA, secB, secC] })
  const r = inyectarHeadersContinuacion(root, { idioma: 'es' })
  // secA → 1 (una ruptura), secB → 0, secC → 2 (dos rupturas).
  assert.equal(r.insertadas, 3)
})

test('root nulo o sin querySelectorAll devuelve métricas vacías sin lanzar', () => {
  assert.deepEqual(inyectarHeadersContinuacion(null), { insertadas: 0, secciones: 0 })
  assert.deepEqual(inyectarHeadersContinuacion({}), { insertadas: 0, secciones: 0 })
})

test('clona el header completo (el aria-hidden del clon se marca)', () => {
  const sec = crearSeccion('TINTOS', [
    { left: 100, top: 100 }, { left: 420, top: 100 },
  ])
  const root = crearNodo('main', { hijos: [sec] })
  inyectarHeadersContinuacion(root, { idioma: 'es' })
  const cont = root.querySelector('.cpdf-section__header--cont')
  assert.equal(cont.getAttribute('aria-hidden'), 'true',
    'el header clonado debe estar oculto a lectores de pantalla')
})
