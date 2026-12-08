// node --test scripts/cromoCarta.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { coloresCromo, estiloBarraEstado, FONDO_CARTA_ESTANDAR } from '../app/lib/cromoCartaColores.js'
import { resolverDisenoPdfDigital } from '../app/lib/cartaDigitalDisenoPdf.js'

test('carta estándar: tema = fondo = color_fondo (o el fondo claro por defecto)', () => {
  assert.deepEqual(coloresCromo({ color_fondo: '#F7F3EE' }), { tema: '#f7f3ee', fondo: '#f7f3ee' })
  assert.deepEqual(coloresCromo({}), { tema: FONDO_CARTA_ESTANDAR, fondo: FONDO_CARTA_ESTANDAR })
  assert.deepEqual(coloresCromo({ color_fondo: 'basura' }), { tema: FONDO_CARTA_ESTANDAR, fondo: FONDO_CARTA_ESTANDAR })
})

test('carta estándar con cabecera nueva: tema = banda de la cabecera', async () => {
  const { coloresCabeceraEstandar } = await import('../app/lib/cartaDigitalDisenoPdf.js')
  const carmen = { color_fondo: '#f7f3ee', color_acento: '#a0522d' }
  const c = coloresCromo(carmen, { cabeceraNueva: true })
  assert.equal(c.tema, coloresCabeceraEstandar(carmen).banda)
  assert.equal(c.fondo, '#f7f3ee')
  assert.equal(estiloBarraEstado(c.tema), 'black-translucent')
})

test('diseño PDF ON: tema = banda de la cabecera, fondo = fondo del tema', () => {
  const rest = { color_fondo: '#1a1a2e', color_acento: '#c9a96e', carta_pdf_opciones: {} }
  const d = resolverDisenoPdfDigital(rest)
  assert.deepEqual(coloresCromo(rest, { disenoPdfActivo: true }), { tema: d.tema.heroBanda, fondo: d.tema.fondo })
  const papel = { ...rest, carta_pdf_opciones: { plantilla: 'papel' } }
  assert.equal(coloresCromo(papel, { disenoPdfActivo: true }).fondo, '#faf6ee')
  // Configuración corrupta → cae a la carta estándar
  assert.deepEqual(coloresCromo({ ...rest, carta_pdf_opciones: 'x' }, { disenoPdfActivo: true }), { tema: '#1a1a2e', fondo: '#1a1a2e' })
})

test('barra de estado en modo app: translúcida solo con tema oscuro', () => {
  assert.equal(estiloBarraEstado('#0d0d17'), 'black-translucent')
  assert.equal(estiloBarraEstado('#1a1a2e'), 'black-translucent')
  assert.equal(estiloBarraEstado('#f7f3ee'), 'default')
  assert.equal(estiloBarraEstado('#fffaf0'), 'default')
  assert.equal(estiloBarraEstado('nada'), 'default')
})
