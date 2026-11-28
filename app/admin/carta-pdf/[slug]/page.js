'use client'

/**
 * /admin/carta-pdf/[slug] — vista del consultor.
 *
 * Solo un wrapper al componente compartido CartaPdfEditor. El propio
 * componente carga los datos vía /api/carta-pdf/[slug]/datos (con sesión
 * admin que salta el check de plan) y guarda vía /api/admin/carta-pdf-config.
 *
 * La versión cliente de esta misma pantalla vive en /dashboard/carta-pdf.
 */

import { useParams } from 'next/navigation'
import { CartaPdfEditor } from '../../../components/cartaPdfEditor/CartaPdfEditor'

export default function AdminCartaPdfPage() {
  const { slug } = useParams()
  return (
    <CartaPdfEditor
      slug={slug}
      volverA={{ href: '/admin/simulador-cartas', label: 'Volver al simulador' }}
    />
  )
}
