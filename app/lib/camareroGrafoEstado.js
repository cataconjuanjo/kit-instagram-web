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

const normalizar = (texto = '') => String(texto)
  .toLowerCase()
  .normalize('NFD')
  .replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9 ]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()

// Un concepto compuesto del grafo («arroz basmati…», «salsa de soja») solo se
// muestra como argumento si ese término aparece en el texto del plato
// (nombre + descripción). Los conceptos de una palabra («atun») sí se muestran.
export function conceptoGrafoVisible(concepto, textoPlato) {
  const c = normalizar(concepto)
  if (!c) return false
  if (!c.includes(' ')) return true
  return ` ${normalizar(textoPlato)} `.includes(` ${c} `)
}

const CATEGORIAS_POSTRE = ['postre', 'postres', 'dulce', 'dulces', 'reposteria', 'dessert']

export function esPlatoPostre(plato) {
  const c = normalizar(plato?.categoria || '')
  return CATEGORIAS_POSTRE.some(t => c.split(' ').includes(t))
}

// Consulta para el motor Armonía en /api/maridaje-grafo: una entrada por
// plato, con su descripción entera. Si se enviara como texto, el motor la
// trocearía por comas y trataría cada fragmento de la descripción como un
// plato distinto («vino puente para 3 platos» con un único arroz, veto de
// dulzor por fragmento en los postres). Los postres llevan además la pista
// [ctx:postre], la misma que usa la carta pública.
export function consultaMotorPlatos(platos = [], consultaDesdePlato) {
  return platos.map(plato => {
    const texto = consultaDesdePlato(plato)
    return esPlatoPostre(plato) ? `${texto} [ctx:postre]` : texto
  })
}
