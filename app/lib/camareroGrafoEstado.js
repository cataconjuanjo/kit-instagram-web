// Estado de la consulta al grafo de afinidades (/api/maridaje-grafo) en el
// Modo camarero. La recomendación de venta solo se pinta cuando el grafo ha
// respondido (o ha fallado) para la consulta actual, para que el orden de los
// vinos no cambie delante del camarero.

export const TIMEOUT_GRAFO_VENTA_MS = 8000

export function grafoVentaPendiente({ consulta, numVinos, grafoVenta }) {
  if (!consulta || !numVinos) return false
  return grafoVenta?.consulta !== consulta
}

// Resultado «definitivo sin grafo»: la consulta queda resuelta y se usa solo
// el motor local, en lugar de esperar indefinidamente.
export function grafoVentaSinDatos(consulta, motivo = 'sin_datos') {
  return { consulta, candidatos: [], sinGrafo: motivo }
}
