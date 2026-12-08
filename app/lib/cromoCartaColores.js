/**
 * Parte pura de cromoCarta.js (sin Next ni Supabase) para poder probarla.
 */

import { normalizarHex, luminancia } from './cartaPdfColor.js'
import { resolverDisenoPdfDigital, coloresCabeceraEstandar } from './cartaDigitalDisenoPdf.js'

export const FONDO_CARTA_ESTANDAR = '#fffaf0'

function hex(valor) {
  return normalizarHex(String(valor || '').trim().toLowerCase())
}

/**
 * Pura: colores a partir del restaurante.
 *  - Diseño PDF ON → banda de su cabecera.
 *  - Carta estándar con la cabecera nueva (CARTA_CABECERA_NUEVA) → banda de
 *    esa cabecera (misma fórmula que CabeceraBandaEstandar).
 *  - Cabecera antigua → el fondo de la carta.
 */
export function coloresCromo(restaurante, { disenoPdfActivo = false, cabeceraNueva = false } = {}) {
  if (disenoPdfActivo) {
    const d = resolverDisenoPdfDigital(restaurante)
    if (d?.tema?.heroBanda && d?.tema?.fondo) {
      return { tema: d.tema.heroBanda, fondo: d.tema.fondo }
    }
  }
  const fondo = hex(restaurante?.color_fondo) || FONDO_CARTA_ESTANDAR
  if (cabeceraNueva) {
    try {
      const banda = coloresCabeceraEstandar(restaurante)?.banda
      if (banda) return { tema: banda, fondo }
    } catch { /* cae al fondo */ }
  }
  return { tema: fondo, fondo }
}

/** Barra de estado en modo app: translúcida sobre temas oscuros. */
export function estiloBarraEstado(tema) {
  return (luminancia(tema) ?? 1) < 0.35 ? 'black-translucent' : 'default'
}

