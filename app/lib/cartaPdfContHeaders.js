/**
 * Cabeceras de sección repetidas con sufijo "(cont.)" cuando una
 * sección (Tintos, Blancos, etc.) continúa en otra columna o página.
 *
 * El layout de la carta usa CSS multicolumn (`columns: 2`) dentro del
 * `.cpdf-sheet__body` + saltos de página A4. CSS no tiene una forma
 * declarativa confiable de duplicar la cabecera de una sección partida,
 * así que medimos los `getBoundingClientRect()` de los `.cpdf-vino` y,
 * cuando detectamos que un vino inicia una nueva columna/página,
 * clonamos el `.cpdf-section__header` justo antes de ese vino con la
 * clase extra `.cpdf-section__header--cont` y el sufijo del idioma.
 *
 * Se llama desde /imprimir/carta-pdf/[slug] justo antes de marcar
 * `data-cpdf-ready="1"` para que el PDF generado por el servidor
 * (puppeteer) capture los headers ya inyectados.
 *
 * El módulo también se usa en el preview admin (dentro del navegador
 * del usuario antes de imprimir) — misma función, sin cambios.
 */

// Tolerancia horizontal en píxeles: dos vinos consecutivos de la misma
// columna tienen `rect.left` prácticamente idéntico (± subpixel). Un
// cambio mayor a 2px indica cambio de columna.
const TOLERANCIA_X_PX = 2
// Salto vertical mínimo para considerar que hubo cambio de página (el
// siguiente vino aparece por encima del anterior porque empezó página
// nueva en la misma columna). 50px es holgado para alturas de vino
// típicas (~30-45px) y suficiente para no confundir con subpixel.
const SALTO_Y_MIN_PX = 50

/**
 * Función PURA: dado un array de rects ({left, top}) de los vinos de
 * una sección en orden DOM, devuelve los índices (dentro del array)
 * donde cada uno INICIA una nueva columna o página respecto al
 * anterior. El índice 0 NUNCA está en el resultado (es por definición
 * el inicio de la sección y ya lleva su cabecera original).
 *
 * @param {Array<{left:number, top:number}>} rects
 * @param {{tolX?:number, saltoYMin?:number}} opts
 * @returns {number[]} índices >= 1
 */
export function calcularRupturas(rects, { tolX = TOLERANCIA_X_PX, saltoYMin = SALTO_Y_MIN_PX } = {}) {
  if (!Array.isArray(rects) || rects.length < 2) return []
  const rupturas = []
  // Usamos el último rect VÁLIDO como `prev`: si getBoundingClientRect
  // devolviera null para algún vino intermedio (caso defensivo), no
  // perdemos la referencia al vino anterior con el que comparar.
  let prev = null
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i]
    if (!r) continue
    if (!prev) { prev = r; continue }
    const cambioColumna = Math.abs(r.left - prev.left) > tolX
    const saltoPagina = r.top < prev.top - saltoYMin
    if (cambioColumna || saltoPagina) rupturas.push(i)
    prev = r
  }
  return rupturas
}

/**
 * Devuelve el sufijo "(cont.)" en el idioma dado. ES y EN usan la
 * misma abreviatura (ambos cuentan como "continued"), pero mantenemos
 * la switch por si en el futuro aparece otro idioma.
 */
export function sufijoContinuacion(idioma) {
  switch (String(idioma || '').toLowerCase()) {
    case 'en': return ' (cont.)'
    case 'es':
    default:   return ' (cont.)'
  }
}

/**
 * Recoge los nodos `.cpdf-vino` relevantes de una sección, en el orden
 * en que aparecen en el DOM. Incluye los vinos directos y los que
 * están dentro de `.cpdf-section__grupo` (modo "subtítulos de región").
 */
function vinosDeSeccion(seccionEl) {
  // :scope > ... selecciona SOLO hijos directos; dentro de los grupos
  // también cogemos los vinos directos (no hay anidamiento mayor).
  const directos = seccionEl.querySelectorAll(':scope > .cpdf-vino')
  const enGrupos = seccionEl.querySelectorAll(':scope > .cpdf-section__grupo > .cpdf-vino')
  // Devolvemos ambos en orden DOM. Como nunca se mezclan en una misma
  // sección (modo "grupos" lo renderiza todo dentro de grupos), usamos
  // el que haya.
  if (directos.length > 0 && enGrupos.length === 0) return Array.from(directos)
  if (enGrupos.length > 0 && directos.length === 0) return Array.from(enGrupos)
  // Caso defensivo (no debería ocurrir con el DOM actual): concatenar.
  return [...directos, ...enGrupos]
}

/**
 * Inyecta cabeceras de continuación en TODAS las secciones del root.
 *
 * Se puede llamar varias veces: la primera llamada limpia los headers
 * `.cpdf-section__header--cont` existentes antes de recalcular, de
 * modo que es idempotente ante re-render o cambios de tamaño.
 *
 * @param {ParentNode} root  Nodo que contiene las `.cpdf-section`.
 *                           Típicamente `document` o el main del page.
 * @param {{idioma?:string}} opts
 * @returns {{insertadas:number, secciones:number}} métricas
 */
export function inyectarHeadersContinuacion(root, { idioma = 'es' } = {}) {
  if (!root || typeof root.querySelectorAll !== 'function') {
    return { insertadas: 0, secciones: 0 }
  }
  // 1) Limpia headers de continuación previos (idempotencia).
  root.querySelectorAll('.cpdf-section__header--cont').forEach(n => n.remove())

  const secciones = root.querySelectorAll('.cpdf-section')
  const sufijo = sufijoContinuacion(idioma)
  let insertadas = 0

  secciones.forEach(sec => {
    const header = sec.querySelector(':scope > .cpdf-section__header')
    if (!header) return
    const vinos = vinosDeSeccion(sec)
    if (vinos.length < 2) return
    const rects = vinos.map(v => v.getBoundingClientRect())
    const rupturas = calcularRupturas(rects)
    // Iteramos de atrás hacia delante para no invalidar los índices al
    // insertar nodos previos.
    for (let k = rupturas.length - 1; k >= 0; k--) {
      const idx = rupturas[k]
      const target = vinos[idx]
      if (!target || !target.parentNode) continue
      const clon = header.cloneNode(true)
      clon.classList.add('cpdf-section__header--cont')
      clon.setAttribute('aria-hidden', 'true')
      const titulo = clon.querySelector('.cpdf-section__title')
      if (titulo) {
        titulo.textContent = `${titulo.textContent || ''}${sufijo}`
      }
      target.parentNode.insertBefore(clon, target)
      insertadas++
    }
  })

  return { insertadas, secciones: secciones.length }
}
