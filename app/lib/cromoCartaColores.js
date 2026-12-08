/**
 * Parte pura de cromoCarta.js (sin Next ni Supabase) para poder probarla.
 */

import { normalizarHex, luminancia } from './cartaPdfColor.js'
import { resolverDisenoPdfDigital } from './cartaDigitalDisenoPdf.js'

export const FONDO_CARTA_ESTANDAR = '#fffaf0'

function hex(valor) {
  return normalizarHex(String(valor || '').trim().toLowerCase())
}

/** Pura: colores a partir del restaurante y de si el diseño PDF está activo. */
export function coloresCromo(restaurante, { disenoPdfActivo = false } = {}) {
  if (disenoPdfActivo) {
    const d = resolverDisenoPdfDigital(restaurante)
    if (d?.tema?.heroBanda && d?.tema?.fondo) {
      return { tema: d.tema.heroBanda, fondo: d.tema.fondo }
    }
  }
  const fondo = hex(restaurante?.color_fondo) || FONDO_CARTA_ESTANDAR
  return { tema: fondo, fondo }
}

/** Barra de estado en modo app: translúcida sobre temas oscuros. */
export function estiloBarraEstado(tema) {
  return (luminancia(tema) ?? 1) < 0.35 ? 'black-translucent' : 'default'
}

