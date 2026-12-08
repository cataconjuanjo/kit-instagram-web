'use client'

/**
 * Integración de la carta pública con la interfaz de Safari/iPhone.
 *
 * Mientras la carta está montada:
 *  - <meta name="theme-color">: color de la banda de la cabecera (tema ON o
 *    cabecera nueva de la carta estándar); con la cabecera antigua, el fondo;
 *    en ficha/comparador, su barra superior.
 *    Se recalcula al cambiar de vista y cuando se aplica/retira el tema ON.
 *  - html y body con el color de fondo de la vista: el rebote del scroll y las
 *    zonas seguras no enseñan blanco.
 *  - overflow-x: clip en html/body (en lugar del overflow-x: hidden global):
 *    recorta igual pero no convierte body en contenedor de scroll, así el
 *    scroll es el del documento y Safari puede minimizar su barra.
 *  - Franja fija de alto env(safe-area-inset-top) con el color del tema: en
 *    modo app con barra translúcida, el contenido que pasa por debajo de la
 *    isla dinámica queda tapado. En Safari normal mide 0 px (no se ve).
 * Al desmontar se restaura todo.
 */

import { useEffect } from 'react'

const ATTR = 'data-cromo-carta'
const ID_ESTILO = 'carta-cromo-navegador'
const CSS = `
html[${ATTR}] body::after {
  content: "";
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: env(safe-area-inset-top, 0px);
  background: var(--cromo-navegador, transparent);
  z-index: 2147483000;
  pointer-events: none;
}
`

function hex(valor) {
  const s = String(valor || '').trim().toLowerCase()
  return /^#[0-9a-f]{6}$/.test(s) ? s : null
}

export function useCromoNavegador({ activo, modo = 'carta', colorPrimario, colorFondo }) {
  useEffect(() => {
    if (!activo || typeof document === 'undefined') return undefined
    const html = document.documentElement
    const body = document.body
    let meta = document.querySelector('meta[name="theme-color"]')
    const metaCreada = !meta
    if (!meta) {
      meta = document.createElement('meta')
      meta.setAttribute('name', 'theme-color')
      document.head.appendChild(meta)
    }
    const previo = {
      meta: meta.getAttribute('content'),
      htmlBg: html.style.backgroundColor,
      bodyBg: body.style.backgroundColor,
      htmlOx: html.style.overflowX,
      bodyOx: body.style.overflowX,
    }
    let estilo = document.getElementById(ID_ESTILO)
    if (!estilo) {
      estilo = document.createElement('style')
      estilo.id = ID_ESTILO
      estilo.textContent = CSS
      document.head.appendChild(estilo)
    }

    const aplicar = () => {
      let tema = null
      let fondo = null
      if (modo === 'ficha') {
        tema = hex(colorPrimario) || '#111111'
        fondo = '#fafafa'
      } else if (html.hasAttribute('data-carta-diseno-pdf')) {
        const cs = getComputedStyle(html)
        tema = hex(cs.getPropertyValue('--cdp-hero-banda'))
        fondo = hex(cs.getPropertyValue('--cdp-fondo'))
      } else if (html.hasAttribute('data-cabecera-banda')) {
        // Carta estándar con la cabecera nueva: la barra casa con su banda.
        tema = hex(html.getAttribute('data-cabecera-banda'))
      }
      if (!fondo) fondo = hex(colorFondo) || '#fffaf0'
      if (!tema) tema = fondo
      if (meta.getAttribute('content') !== tema) meta.setAttribute('content', tema)
      html.style.backgroundColor = fondo
      body.style.backgroundColor = fondo
      html.style.setProperty('--cromo-navegador', tema)
    }

    html.setAttribute(ATTR, '')
    html.style.overflowX = 'clip'
    body.style.overflowX = 'clip'
    aplicar()
    // El tema ON se aplica de forma diferida (atributo en <html> y <style> en
    // <head>): se recalcula cuando cambian.
    const obs = new MutationObserver(aplicar)
    obs.observe(html, { attributes: true, attributeFilter: ['data-carta-diseno-pdf', 'data-cabecera-banda'] })
    obs.observe(document.head, { childList: true, subtree: true, characterData: true })

    return () => {
      obs.disconnect()
      html.removeAttribute(ATTR)
      html.style.removeProperty('--cromo-navegador')
      html.style.backgroundColor = previo.htmlBg
      body.style.backgroundColor = previo.bodyBg
      html.style.overflowX = previo.htmlOx
      body.style.overflowX = previo.bodyOx
      if (metaCreada) meta.remove()
      else if (previo.meta !== null) meta.setAttribute('content', previo.meta)
      document.getElementById(ID_ESTILO)?.remove()
    }
  }, [activo, modo, colorPrimario, colorFondo])
}
