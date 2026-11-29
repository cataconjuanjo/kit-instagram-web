// Diccionario de la Carta Imprimible. Fuente única en español para que en
// F3 podamos añadir `en.js` y `fr.js` sin volver a cazar strings sueltas.
//
// Reglas:
//   - Mantener claves estables y descriptivas.
//   - NUNCA interpolar HTML aquí; valores literales listos para usar.
//   - Si una clave no existe, `t()` devuelve la propia clave (fallback
//     visible en dev) para detectar textos sin traducir.
export const ES = {
  // Pie / nota legal
  'pdf.nota.iva':              'Precios en euros, IVA incluido',

  // Sección por copa (añadida al agrupar vinos con copa_modo='seccion'|'ambos')
  'pdf.seccion.copa':          'Por copa',

  // QR de la carta (default cuando el restaurante no personaliza el texto)
  'pdf.qr.cta_default':        'Maridajes y fichas · escanea',

  // Etiquetas de precio (cabeceras de sección y variante virtual de copa)
  'pdf.precio.botella':        'Botella',
  'pdf.precio.copa':           'Copa',

  // Título por defecto del bloque "Otros vinos" (F2 — orden manual)
  'pdf.otros_vinos':           'Otros vinos',

  // Plurales de los tipos de vino. Se usan en modo automático al
  // agrupar por tipo. El renderer los pide al diccionario según idioma,
  // por eso los duplicamos aquí en vez de depender de winePresentation.js.
  'pdf.tipo.plural.tinto':       'Tintos',
  'pdf.tipo.plural.blanco':      'Blancos',
  'pdf.tipo.plural.rosado':      'Rosados',
  'pdf.tipo.plural.espumoso':    'Espumosos',
  'pdf.tipo.plural.generoso':    'Generosos',
  'pdf.tipo.plural.dulce':       'Dulces',
  'pdf.tipo.plural.naranja':     'Naranjas',
  'pdf.tipo.plural.sin_alcohol': 'Sin alcohol',
  'pdf.tipo.plural.sidra':       'Sidras',

  // Accesibilidad
  'pdf.aria.carta':            'Carta de vinos imprimible',
}

export default ES
