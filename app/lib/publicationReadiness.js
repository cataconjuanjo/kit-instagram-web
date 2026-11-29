export const CONTENIDO_INICIAL = {
  loading: true,
  error: '',
  vinosActivos: 0,
  vinosConPrecio: 0,
  vinosSinPrecio: 0,
  vinosPorCopa: 0,
  platosActivos: 0,
}

export function decimalPublicacion(valor) {
  if (valor === null || valor === undefined || valor === '') return 0
  const numero = Number(String(valor).replace(',', '.'))
  return Number.isFinite(numero) ? numero : 0
}

export function resumirContenidoCarta(vinos = [], platos = []) {
  const vinosActivos = vinos || []
  const vinosConPrecio = vinosActivos.filter(vino => decimalPublicacion(vino.precio_botella) > 0 || decimalPublicacion(vino.precio_copa) > 0)
  const vinosPorCopa = vinosActivos.filter(vino => decimalPublicacion(vino.precio_copa) > 0)
  return {
    loading: false,
    error: '',
    vinosActivos: vinosActivos.length,
    vinosConPrecio: vinosConPrecio.length,
    vinosSinPrecio: Math.max(0, vinosActivos.length - vinosConPrecio.length),
    vinosPorCopa: vinosPorCopa.length,
    platosActivos: (platos || []).length,
  }
}

export function problemasPublicacionCarta(resumen = {}) {
  const problemas = []
  if (!Number(resumen.vinosActivos || 0)) problemas.push('La carta no tiene vinos visibles.')
  if (!Number(resumen.vinosConPrecio || 0)) problemas.push('La carta no tiene precios visibles.')
  return problemas
}

export function puedePublicarCarta(resumen = {}) {
  return problemasPublicacionCarta(resumen).length === 0
}

// ── Checklist de calidad antes de imprimir/publicar ─────────────────
// Produce avisos NO bloqueantes sobre la carta propuesta:
//   - vinos sin uva / sin DO (region) / sin añada → metadatos mejorables
//   - margen bruto por debajo del umbral → rentabilidad baja
//   - QR inactivo en las opciones → el restaurante no mide escaneos
// El único bloqueo sigue siendo "sin precio" (ya cubierto por
// problemasPublicacionCarta: el PDF imprime sin ellos).
//
// vinos: shape habitual {precio_botella, precio_copa, uva, region, anada, coste_compra?}
// opciones: carta_pdf_opciones ya normalizada (qr.activo)
// margen_objetivo: fracción decimal (ej. 0.65 = 65%). Si no se pasa, no se evalúa.
// restaurante: opcional, {carta_descripcion, carta_pie_texto}. Si viene, F3
//   emite un aviso informativo cuando hay texto propio en español sin
//   traducción al inglés. No bloquea: el PDF EN hace fallback a ES.
export function avisosCalidadCarta(vinos = [], opciones = null, margen_objetivo = null, restaurante = null) {
  const activos = vinos || []
  const sinUva = activos.filter(v => !String(v?.uva || '').trim()).length
  const sinRegion = activos.filter(v => !String(v?.region || '').trim()).length
  const sinAnada = activos.filter(v => !String(v?.anada || '').trim()).length

  const avisos = []
  if (sinUva > 0)    avisos.push({ codigo: 'sin_uva',    nivel: 'aviso', texto: `${sinUva} vino${sinUva > 1 ? 's' : ''} sin uva.` })
  if (sinRegion > 0) avisos.push({ codigo: 'sin_do',     nivel: 'aviso', texto: `${sinRegion} vino${sinRegion > 1 ? 's' : ''} sin DO/región.` })
  if (sinAnada > 0)  avisos.push({ codigo: 'sin_anada',  nivel: 'aviso', texto: `${sinAnada} vino${sinAnada > 1 ? 's' : ''} sin añada.` })

  if (Number(margen_objetivo) > 0) {
    const objetivo = Number(margen_objetivo)
    const bajoMargen = activos.filter(v => {
      const coste = decimalPublicacion(v?.coste_compra)
      const pvp   = decimalPublicacion(v?.precio_botella)
      if (coste <= 0 || pvp <= 0) return false
      return (pvp - coste) / pvp < objetivo
    }).length
    if (bajoMargen > 0) {
      const pct = Math.round(objetivo * 100)
      avisos.push({ codigo: 'margen_bajo', nivel: 'aviso', texto: `${bajoMargen} vino${bajoMargen > 1 ? 's' : ''} con margen bruto por debajo del ${pct}%.` })
    }
  }

  if (opciones && opciones.qr && opciones.qr.activo === false) {
    avisos.push({ codigo: 'qr_inactivo', nivel: 'info', texto: 'El QR está desactivado en la carta PDF. No podrás medir escaneos.' })
  }

  // ── Modo manual F2: avisos específicos del orden manual ─────────────
  if (opciones && opciones.orden_modo === 'manual') {
    const secciones = Array.isArray(opciones.secciones_manual) ? opciones.secciones_manual : []

    // Vinos sin asignar: aquellos que no están en ninguna sección manual.
    if (activos.length > 0) {
      const asignados = new Set()
      for (const sec of secciones) {
        for (const vid of (sec.vinos || [])) asignados.add(vid)
      }
      const sinAsignar = activos.filter(v => !asignados.has(v?.id)).length
      if (sinAsignar > 0) {
        const texto = opciones.ocultar_sin_asignar
          ? `${sinAsignar} vino${sinAsignar > 1 ? 's' : ''} sin asignar — NO aparecen en la carta ("Ocultar sin asignar" activo).`
          : `${sinAsignar} vino${sinAsignar > 1 ? 's' : ''} sin asignar. Aparecerán en "Otros vinos" al final.`
        avisos.push({
          codigo: 'manual_sin_asignar',
          nivel: opciones.ocultar_sin_asignar ? 'aviso' : 'info',
          texto,
        })
      }
    }

    // Secciones vacías: el user puede querer mantenerlas, pero mejor que
    // sepa que no se imprimen.
    const vacias = secciones.filter(s => !Array.isArray(s?.vinos) || s.vinos.length === 0).length
    if (vacias > 0) {
      avisos.push({
        codigo: 'manual_secciones_vacias',
        nivel: 'info',
        texto: `${vacias} sección${vacias > 1 ? 'es' : ''} sin vinos — no se imprimen hasta que añadas alguno.`,
      })
    }

    // Nombres de sección duplicados (comparación case-insensitive tras trim).
    const nombres = new Map()
    for (const s of secciones) {
      const key = String(s?.titulo || '').toLowerCase().trim()
      if (!key) continue
      nombres.set(key, (nombres.get(key) || 0) + 1)
    }
    const duplicados = [...nombres.entries()].filter(([, n]) => n > 1).map(([k]) => k)
    if (duplicados.length > 0) {
      avisos.push({
        codigo: 'manual_titulos_duplicados',
        nivel: 'aviso',
        texto: `Nombres de sección repetidos: ${duplicados.slice(0, 3).join(', ')}${duplicados.length > 3 ? '…' : ''}. Revisa para no confundir al lector.`,
      })
    }
  }

  // ── F3: textos propios sin traducción al inglés ─────────────────────
  // Informativo: si el user genera el PDF en EN y hay huecos, cada hueco
  // hace fallback al ES. No es un bloqueo — algunos restaurantes elegirán
  // intencionadamente no traducir ciertos textos.
  if (opciones) {
    const tieneEs = v => typeof v === 'string' && v.trim().length > 0
    let sinTraducir = 0
    if (restaurante) {
      if (tieneEs(restaurante.carta_descripcion) && !tieneEs(opciones.descripcion_en)) sinTraducir++
      if (tieneEs(restaurante.carta_pie_texto) && !tieneEs(opciones.pie_en)) sinTraducir++
    }
    if (tieneEs(opciones.qr?.texto) && !tieneEs(opciones.qr?.texto_en)) sinTraducir++
    // Sólo cuenta "Otros vinos" si está personalizado (si el user usa el
    // default 'Otros vinos' el diccionario ya aporta 'Other wines').
    if (tieneEs(opciones.otros_vinos_titulo)
        && opciones.otros_vinos_titulo !== 'Otros vinos'
        && !tieneEs(opciones.otros_vinos_titulo_en)) sinTraducir++
    if (opciones.orden_modo === 'manual' && Array.isArray(opciones.secciones_manual)) {
      for (const s of opciones.secciones_manual) {
        if (tieneEs(s?.titulo) && !tieneEs(s?.titulo_en)) sinTraducir++
      }
    }
    if (sinTraducir > 0) {
      avisos.push({
        codigo: 'i18n_sin_traducir',
        nivel: 'info',
        texto: `${sinTraducir} texto${sinTraducir > 1 ? 's' : ''} propio${sinTraducir > 1 ? 's' : ''} del restaurante sin traducir al inglés. En la carta EN se usará el español como respaldo.`,
      })
    }
  }

  return avisos
}

