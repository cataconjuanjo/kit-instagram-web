import { cromoCartaPublica, FONDO_CARTA_ESTANDAR } from '../../../lib/cromoCarta'

// Manifest por carta: al abrirla desde «Añadir a pantalla de inicio» se ve
// como app (sin barras de Safari) con los colores del tema de la carta.
export async function GET(req, { params }) {
  const slug = String((await params).slug || '').trim()
  if (!/^[a-z0-9_-]{1,120}$/i.test(slug)) {
    return Response.json({ error: 'No encontrado.' }, { status: 404 })
  }
  const cromo = await cromoCartaPublica(slug)
  const nombre = cromo?.nombre || 'Carta de vinos'
  const ruta = `/carta/${slug}`
  const manifest = {
    name: `${nombre} · Carta de vinos`,
    short_name: nombre.length > 24 ? `${nombre.slice(0, 23)}…` : nombre,
    description: `Carta de vinos de ${nombre} · Carta Viva`,
    id: ruta,
    start_url: ruta,
    scope: ruta,
    display: 'standalone',
    lang: 'es',
    background_color: cromo?.fondo || FONDO_CARTA_ESTANDAR,
    theme_color: cromo?.tema || FONDO_CARTA_ESTANDAR,
    icons: [
      { src: '/brand/carta-viva/icons/android-chrome-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/brand/carta-viva/icons/android-chrome-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/brand/carta-viva/icons/android-chrome-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
  return new Response(JSON.stringify(manifest), {
    headers: {
      'content-type': 'application/manifest+json; charset=utf-8',
      'cache-control': 'public, max-age=300, s-maxage=300',
    },
  })
}
