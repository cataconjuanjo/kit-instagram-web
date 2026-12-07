// Reglas de stock para el sumiller público (/api/maridaje).

// Si ningún vino tiene stock > 0, el restaurante no lleva control de stock:
// se anula el campo para que ningún filtro de stock excluya vinos.
export function normalizarStockParaMaridaje(vinos = []) {
  const controlStockActivo = vinos.some(vino => Number(vino?.stock) > 0)
  if (controlStockActivo) return vinos
  return vinos.map(vino => ({ ...vino, stock: null }))
}

// Quita los vinos con stock 0 CONOCIDO. Un stock null/vacío (sin control de
// stock) no excluye el vino.
export function sinStockCero(vinos = []) {
  return vinos.filter(vino => {
    const stock = vino?.stock
    if (stock === null || stock === undefined || stock === '') return true
    return Number(stock) !== 0
  })
}
