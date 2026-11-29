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
  // Regresión F2: antes `setRestaurante(null)` + `return null` al no
  // encontrar fila dejaba la ruta en blanco sin aviso ni petición
  // posterior. Ahora conservamos el motivo para mostrar un mensaje
  // humano en lugar de pantalla vacía silenciosa.
  const [errorCarga, setErrorCarga] = useState('')

  useEffect(() => {
    let cancelado = false
    async function cargar() {
      try {
        // Prioridad 1: ?restaurante_id=<uuid> — camino del admin cuando
        // impersona un restaurante concreto (p.ej. casa-marisma desde
        // el panel admin). Antes no se contemplaba y la consulta por
        // email del admin devolvía 0 filas → pantalla en blanco.
        const restauranteIdUrl = typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('restaurante_id')
          : null

        if (restauranteIdUrl) {
          const { data, error } = await supabase
            .from('restaurantes')
            .select('id, slug, nombre, plan, subscription_status')
            .eq('id', restauranteIdUrl)
            .maybeSingle()
          if (!cancelado) {
            if (error || !data) {
              setErrorCarga('No se encontró el restaurante indicado en la URL (?restaurante_id).')
            } else {
              setRestaurante(data)
            }
          }
          return
        }

        // Prioridad 2: email del dueño (flujo normal del dashboard).
        const { email } = await getEffectiveRestaurantEmail(supabase)
        if (!email) { window.location.href = '/login'; return }
        const { data, error } = await supabase
          .from('restaurantes')
          .select('id, slug, nombre, plan, subscription_status')
          .eq('email', email)
          .maybeSingle()
        if (!cancelado) {
          if (error || !data) {
            // Admin autenticado sin restaurante asociado (p.ej. preview
            // sin ?restaurante_id). En vez de pantalla en blanco,
            // explicamos qué ha pasado y cómo entrar.
            setErrorCarga('No hay restaurante asociado a tu sesión. Si eres el consultor, abre el editor desde /admin/carta-pdf/<slug> o añade ?restaurante_id=<uuid> a la URL.')
          } else {
            setRestaurante(data)
          }
        }
      } catch (err) {
        if (!cancelado) setErrorCarga(err?.message || 'No se pudo cargar el editor.')
      } finally {
        if (!cancelado) setCargando(false)
      }
    }
    cargar()
    return () => { cancelado = true }
  }, [])

  if (cargando) return <LoadingState title="Cargando editor" text="Preparando la vista previa de la carta." />

  // Mensaje humano en lugar de pantalla en blanco. El shell del
  // dashboard sigue visible, el usuario sabe qué pasa y qué hacer.
  if (!restaurante) {
    return (
      <div data-cpdf-sin-restaurante style={{ padding: 24, maxWidth: 640 }}>
        <h1 style={{ fontSize: 18, margin: '0 0 8px' }}>Editor de carta imprimible</h1>
        <p style={{ margin: 0, color: '#555', fontSize: 14, lineHeight: 1.5 }}>
          {errorCarga || 'No se pudo determinar el restaurante activo.'}
        </p>
      </div>
    )
  }

  return (
    <FeatureGate restaurante={restaurante} feature="editor_carta" title="Editor de carta imprimible">
      <CartaPdfEditor
        slug={restaurante.slug}
        volverA={{ href: '/dashboard/simulador-carta', label: 'Volver al simulador' }}
      />
    </FeatureGate>
  )
}
