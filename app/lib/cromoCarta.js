/**
 * Colores del "cromo" del navegador para la carta pública (/carta/[slug]):
 *   - tema:  <meta name="theme-color"> (barra de estado / barras de Safari)
 *   - fondo: color de html/body (rebote del scroll, zonas seguras) y
 *            background_color del manifest.
 *
 * Reglas (las mismas que aplica el cliente en cromoNavegador.js):
 *   - Diseño PDF ON (flag + casilla + plan): tema = banda de la cabecera,
 *     fondo = fondo del tema.
 *   - Carta estándar con cabecera nueva: tema = banda de esa cabecera,
 *     fondo = color_fondo.
 *   - Cabecera antigua: tema = fondo = color_fondo (o #fffaf0).
 *
 * Solo servidor. Cacheado 60 s (igual que los metadatos de la carta).
 */

import { unstable_cache } from 'next/cache'
import { supabaseAdmin } from './supabaseAdmin'
import { disenoPdfDigitalHabilitado, cabeceraNuevaHabilitada } from './cartaDigitalDisenoPdfFlag.js'
import { puedeUsarEditorCarta } from './plans'
import { coloresCromo } from './cromoCartaColores.js'

export { FONDO_CARTA_ESTANDAR, coloresCromo, estiloBarraEstado } from './cromoCartaColores.js'

const SELECT_CROMO = [
  'id', 'slug', 'nombre', 'color_fondo', 'color_acento', 'logo_url',
  'carta_pdf_opciones', 'carta_mostrar_copa', 'plan', 'subscription_status',
].join(', ')

async function consultarCromo(slug, flag, flagCabecera) {
  if (!/^[a-z0-9_-]{1,120}$/i.test(String(slug || ''))) return null
  const { data, error } = await supabaseAdmin
    .from('restaurantes')
    .select(SELECT_CROMO)
    .eq('slug', slug)
    .maybeSingle()
  if (error || !data) return null
  let disenoPdfActivo = false
  if (disenoPdfDigitalHabilitado(slug, flag) && puedeUsarEditorCarta(data)) {
    const { data: fila, error: errCasilla } = await supabaseAdmin
      .from('restaurantes')
      .select('carta_digital_diseno_pdf')
      .eq('id', data.id)
      .maybeSingle()
    disenoPdfActivo = !errCasilla && fila?.carta_digital_diseno_pdf === true
  }
  const colores = coloresCromo(data, { disenoPdfActivo, cabeceraNueva: cabeceraNuevaHabilitada(slug, flagCabecera) })
  return { nombre: String(data.nombre || '').trim() || 'Carta de vinos', ...colores }
}

const cargarCromo = unstable_cache(consultarCromo, ['public-carta-cromo'], {
  revalidate: 60,
  tags: ['public-restaurant-seo'],
})

/** Nunca lanza: si algo falla devuelve null y se usan los valores por defecto. */
export async function cromoCartaPublica(slug) {
  try {
    return await cargarCromo(String(slug || ''), process.env.CARTA_DIGITAL_DISENO_PDF || '', process.env.CARTA_CABECERA_NUEVA || '')
  } catch {
    return null
  }
}
