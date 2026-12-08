import { metadataCartaPublica } from '../../lib/publicRestaurantMetadata'
import { cromoCartaPublica, estiloBarraEstado, FONDO_CARTA_ESTANDAR } from '../../lib/cromoCarta'

export const revalidate = 60

// Integración con Safari/iPhone: theme-color inicial del tema de la carta
// (el cliente lo ajusta después por vista: cromoNavegador.js). Se repiten
// los campos del viewport raíz para no depender del merge entre segmentos.
export async function generateViewport({ params }) {
  const { slug } = await params
  const cromo = await cromoCartaPublica(slug)
  return {
    width: 'device-width',
    initialScale: 1,
    viewportFit: 'cover',
    themeColor: cromo?.tema || FONDO_CARTA_ESTANDAR,
  }
}

export async function generateMetadata({ params }) {
  const { slug } = await params
  const [base, cromo] = await Promise.all([metadataCartaPublica(slug), cromoCartaPublica(slug)])
  const tema = cromo?.tema || FONDO_CARTA_ESTANDAR
  return {
    ...base,
    // Modo app («Añadir a pantalla de inicio»): manifest propio de la carta.
    manifest: `/carta/${encodeURIComponent(slug)}/manifest.webmanifest`,
    appleWebApp: {
      capable: true,
      title: cromo?.nombre || 'Carta Viva',
      // Tema oscuro → barra translúcida (la cabecera ocupa la zona de la
      // isla con su padding env(safe-area-inset-top)); tema claro → barra
      // por defecto con texto oscuro.
      statusBarStyle: estiloBarraEstado(tema),
    },
  }
}

export default function CartaPublicaLayout({ children }) {
  return children
}
