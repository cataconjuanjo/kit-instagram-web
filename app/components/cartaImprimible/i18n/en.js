// English dictionary for the printable wine list. Must mirror the exact
// same keys as es.js — a unit test (scripts/cartaPdfI18nParidad.test.mjs)
// fails if a key is missing on either side or if any value is empty.
//
// Translation notes:
//   - "By the glass" is the standard English sommelier term for "Por copa".
//   - "Fortified" covers Spanish "Generoso" (Jerez, Oporto, Madeira...).
//   - "VAT included" is the UK English equivalent of "IVA incluido".
//   - "Orange" for naranja (orange wine is a recognised category in EN).
//   - "Non-alcoholic" is the standard EN label for "Sin alcohol".
//   - "Ciders" plural of "Cidra" (sidra).
//   - The credit "Carta Viva × @cataconjuanjo" is NEVER translated
//     (brand mark), so it does not appear here.
export const EN = {
  'pdf.nota.iva':              'Prices in euros, VAT included',

  'pdf.seccion.copa':          'By the glass',

  'pdf.qr.cta_default':        'Pairings & details · scan',

  'pdf.precio.botella':        'Bottle',
  'pdf.precio.copa':           'Glass',

  'pdf.otros_vinos':           'Other wines',

  'pdf.tipo.plural.tinto':       'Reds',
  'pdf.tipo.plural.blanco':      'Whites',
  'pdf.tipo.plural.rosado':      'Rosés',
  'pdf.tipo.plural.espumoso':    'Sparkling',
  'pdf.tipo.plural.generoso':    'Fortified',
  'pdf.tipo.plural.dulce':       'Sweet',
  'pdf.tipo.plural.naranja':     'Orange',
  'pdf.tipo.plural.sin_alcohol': 'Non-alcoholic',
  'pdf.tipo.plural.sidra':       'Ciders',

  'pdf.aria.carta':            'Printable wine list',
}

export default EN
