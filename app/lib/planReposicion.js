// Pedido sugerido de Bodega (antes en app/dashboard/bodega/page.js).

export const DIAS_PERIODO_ROTACION = 30
export const DIAS_ENTREGA_PEDIDO = 7
export const STOCK_SEGURIDAD_DEFECTO = 2

const decimal = valor => Number(valor) || 0

export function planReposicion(vino, ventasMarcadas = 0) {
  const stock = decimal(vino.stock)
  const minimo = decimal(vino.stock_minimo)
  const ventasDia = ventasMarcadas / DIAS_PERIODO_ROTACION
  const consumoEntrega = ventasDia > 0 ? Math.ceil(ventasDia * DIAS_ENTREGA_PEDIDO) : 0
  const stockSeguridad = minimo > 0 ? minimo : STOCK_SEGURIDAD_DEFECTO
  const puntoPedido = Math.max(minimo, consumoEntrega + stockSeguridad)
  const objetivoBase = Math.max(stockSeguridad * 2, stockSeguridad + 3)
  const objetivo = Math.max(objetivoBase, puntoPedido + consumoEntrega)
  const diasCobertura = ventasDia > 0 ? Math.round(stock / ventasDia) : null

  let pedir
  if (ventasMarcadas > 0) {
    pedir = stock <= puntoPedido ? Math.max(1, Math.ceil(objetivo - stock)) : 0
  } else {
    // Sin ventas en la ventana: no se repone lo que no rota. Si queda stock,
    // no se pide; si está a 0, solo se repone el mínimo para tener referencia.
    pedir = stock > 0 ? 0 : Math.ceil(minimo)
  }

  return {
    ventasMarcadas,
    ventasDia,
    consumoEntrega,
    stockSeguridad,
    puntoPedido: Math.ceil(puntoPedido),
    objetivo: Math.ceil(objetivo),
    diasCobertura,
    pedir,
  }
}
