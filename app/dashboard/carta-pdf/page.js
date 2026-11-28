'use client'

/**
 * /dashboard/carta-pdf — vista del dueño del restaurante.
 *
 * Reutiliza el mismo componente CartaPdfEditor que usa el consultor en
 * /admin/carta-pdf/[slug]. La diferencia es que aquí resolvemos el
 * `slug` del restaurante a partir de la sesión actual (el dueño no pasa
 * slug en la URL; solo tiene uno), y envolvemos en FeatureGate para
 * cerrar el acceso a planes sin editor_carta (basic).
 */

import { useEffect, useState } from 'react'
import { supabase } from '../../supabase'
import { getEffectiveRestaurantEmail } from '../../demo'
import { CartaPdfEditor } from '../../components/cartaPdfEditor/CartaPdfEditor'
import { FeatureGate, LoadingState } from '../moduleComponents'

export default function DashboardCartaPdfPage() {
  const [restaurante, setRestaurante] = useState(null)
  const [cargando, setCargando] = useState(true)

  useEffect(() => {
    let cancelado = false
    async function cargar() {
      try {
        const { email } = await getEffectiveRestaurantEmail(supabase)
        if (!email) { window.location.href = '/login'; return }
        // Solo necesitamos lo justo para el FeatureGate (plan + status) y
        // el slug. El resto de datos los carga CartaPdfEditor vía la API.
        const { data } = await supabase
          .from('restaurantes')
          .select('id, slug, nombre, plan, subscription_status')
          .eq('email', email)
          .single()
        if (!cancelado) setRestaurante(data || null)
      } finally {
        if (!cancelado) setCargando(false)
      }
    }
    cargar()
    return () => { cancelado = true }
  }, [])

  if (cargando) return <LoadingState title="Cargando editor" text="Preparando la vista previa de la carta." />
  if (!restaurante) return null

  return (
    <FeatureGate restaurante={restaurante} feature="editor_carta" title="Editor de carta imprimible">
      <CartaPdfEditor
        slug={restaurante.slug}
        volverA={{ href: '/dashboard/simulador-carta', label: 'Volver al simulador' }}
      />
    </FeatureGate>
  )
}
