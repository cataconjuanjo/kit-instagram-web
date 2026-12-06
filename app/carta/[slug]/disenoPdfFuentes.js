/**
 * Fuentes de la Carta PDF para la carta digital (solo rama "diseño PDF").
 *
 * - Autoalojadas con next/font (la CSP de producción solo permite
 *   font-src/style-src 'self': Google Fonts por CDN se bloquea).
 * - preload: false → ninguna <link rel="preload">: no compiten con el LCP.
 * - Este módulo solo se importa de forma diferida (import()) desde
 *   CartaDisenoPdf cuando las dos barreras están en ON. El navegador solo
 *   descarga los .woff2 de las 2 familias realmente usadas (título y cuerpo).
 */

import {
  EB_Garamond, Cormorant_Garamond, Playfair_Display, Libre_Baskerville, Lora, Spectral, Crimson_Pro, Libre_Caslon_Text, Bodoni_Moda, DM_Serif_Display, Cinzel, Inter, Montserrat, Raleway, Josefin_Sans, Lato, Work_Sans, Poppins, Oswald, JetBrains_Mono, IBM_Plex_Mono, Space_Mono, Courier_Prime, Caveat,
} from 'next/font/google'

const f0 = EB_Garamond({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','600','700'], fallback: ['serif'] })
const f1 = Cormorant_Garamond({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['serif'] })
const f2 = Playfair_Display({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['serif'] })
const f3 = Libre_Baskerville({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','700'], fallback: ['serif'] })
const f4 = Lora({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['serif'] })
const f5 = Spectral({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['serif'] })
const f6 = Crimson_Pro({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['serif'] })
const f7 = Libre_Caslon_Text({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','700'], fallback: ['serif'] })
const f8 = Bodoni_Moda({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['serif'] })
const f9 = DM_Serif_Display({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400'], fallback: ['serif'] })
const f10 = Cinzel({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['serif'] })
const f11 = Inter({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['sans-serif'] })
const f12 = Montserrat({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['sans-serif'] })
const f13 = Raleway({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['sans-serif'] })
const f14 = Josefin_Sans({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['sans-serif'] })
const f15 = Lato({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','700'], fallback: ['sans-serif'] })
const f16 = Work_Sans({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['sans-serif'] })
const f17 = Poppins({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['sans-serif'] })
const f18 = Oswald({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['sans-serif'] })
const f19 = JetBrains_Mono({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','700'], fallback: ['monospace'] })
const f20 = IBM_Plex_Mono({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','500','700'], fallback: ['monospace'] })
const f21 = Space_Mono({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','700'], fallback: ['monospace'] })
const f22 = Courier_Prime({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','700'], fallback: ['monospace'] })
const f23 = Caveat({ subsets: ['latin'], display: 'swap', preload: false, weight: ['400','700'], fallback: ['cursive'] })

export const FAMILIAS_DISENO_PDF = {
  'eb-garamond': f0.style.fontFamily,
  'cormorant-garamond': f1.style.fontFamily,
  'playfair-display': f2.style.fontFamily,
  'libre-baskerville': f3.style.fontFamily,
  'lora': f4.style.fontFamily,
  'spectral': f5.style.fontFamily,
  'crimson-pro': f6.style.fontFamily,
  'libre-caslon-text': f7.style.fontFamily,
  'bodoni-moda': f8.style.fontFamily,
  'dm-serif-display': f9.style.fontFamily,
  'cinzel': f10.style.fontFamily,
  'inter': f11.style.fontFamily,
  'montserrat': f12.style.fontFamily,
  'raleway': f13.style.fontFamily,
  'josefin-sans': f14.style.fontFamily,
  'lato': f15.style.fontFamily,
  'work-sans': f16.style.fontFamily,
  'poppins': f17.style.fontFamily,
  'oswald': f18.style.fontFamily,
  'jetbrains-mono': f19.style.fontFamily,
  'ibm-plex-mono': f20.style.fontFamily,
  'space-mono': f21.style.fontFamily,
  'courier-prime': f22.style.fontFamily,
  'caveat': f23.style.fontFamily,
}
