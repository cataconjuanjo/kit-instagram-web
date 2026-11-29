// Tests puros de app/lib/cartaPdfColor.js (contraste WCAG + oscurecer).
//
// Umbral usado por la carta: 3:1 (WCAG AA para texto grande — los
// títulos de sección son >= 9pt bold, dentro de esa categoría).
//
// Ejecutar: node --test scripts/cartaPdfColor.test.mjs

import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  validarHex,
  normalizarHex,
  luminancia,
  contrasteConBlanco,
  contrasteEntre,
  oscurecerParaContraste,
  UMBRAL_CONTRASTE_ACENTO,
} from '../app/lib/cartaPdfColor.js'

test('validarHex: regex estricta #RRGGBB', () => {
  assert.equal(validarHex('#000000'), true)
  assert.equal(validarHex('#ffffff'), true)
  assert.equal(validarHex('#AbCdEf'), true)
  assert.equal(validarHex('#abc'), false)      // 3 dígitos no vale
  assert.equal(validarHex('ffffff'), false)    // sin #
  assert.equal(validarHex('#gggggg'), false)   // no hex
  assert.equal(validarHex('#12345'), false)    // 5 dígitos
  assert.equal(validarHex('#1234567'), false)  // 7 dígitos
  assert.equal(validarHex(null), false)
  assert.equal(validarHex(42), false)
})

test('normalizarHex: devuelve lowercase o null', () => {
  assert.equal(normalizarHex('#ABCDEF'), '#abcdef')
  assert.equal(normalizarHex('  #ff0000  '), '#ff0000')
  assert.equal(normalizarHex('rojo'), null)
  assert.equal(normalizarHex('#abc'), null)
})

test('luminancia: blanco = 1, negro = 0', () => {
  assert.equal(luminancia('#ffffff'), 1)
  assert.equal(luminancia('#000000'), 0)
  assert.equal(luminancia('#not-a-hex'), null)
})

test('contrasteConBlanco: 21 para negro, 1 para blanco', () => {
  assert.equal(contrasteConBlanco('#000000'), 21)
  assert.equal(contrasteConBlanco('#ffffff'), 1)
  // Gris medio #808080 ≈ 3.95:1
  const gris = contrasteConBlanco('#808080')
  assert.ok(gris > 3 && gris < 5, `gris = ${gris}`)
})

test('contrasteEntre: WCAG entre dos colores cualesquiera', () => {
  assert.equal(contrasteEntre('#000000', '#ffffff'), 21)
  assert.equal(contrasteEntre('#ffffff', '#000000'), 21)   // simétrico
  // Papel (#faf6ee) + texto principal (#1f1a17) → debe cumplir AA 4.5:1
  const papel = contrasteEntre('#1f1a17', '#faf6ee')
  assert.ok(papel >= 4.5, `papel texto/fondo = ${papel.toFixed(2)}:1`)
  // Bodega (#2a1216) + texto (#f3e9e1) → debe cumplir AA 4.5:1
  const bodega = contrasteEntre('#f3e9e1', '#2a1216')
  assert.ok(bodega >= 4.5, `bodega texto/fondo = ${bodega.toFixed(2)}:1`)
})

test('contrasteEntre: null en hex inválidos', () => {
  assert.equal(contrasteEntre('#000', '#ffffff'), null)
  assert.equal(contrasteEntre('rojo', '#ffffff'), null)
})

test('oscurecerParaContraste: pasa el acento si ya cumple umbral', () => {
  // #7a2e26 (bodega) sobre blanco ≈ 9:1 ya cumple.
  const r = oscurecerParaContraste('#7a2e26', UMBRAL_CONTRASTE_ACENTO)
  assert.equal(r, '#7a2e26')
})

test('oscurecerParaContraste: oscurece un dorado flojo hasta cumplir 3:1', () => {
  // #c9a96e (clasica) sobre blanco ≈ 2.1:1 → necesita oscurecer.
  const origen = '#c9a96e'
  const cOrig = contrasteConBlanco(origen)
  assert.ok(cOrig < UMBRAL_CONTRASTE_ACENTO, `original ${cOrig}:1`)
  const r = oscurecerParaContraste(origen, UMBRAL_CONTRASTE_ACENTO)
  assert.notEqual(r, origen, 'debe devolver un hex distinto')
  const cNuevo = contrasteConBlanco(r)
  assert.ok(cNuevo >= UMBRAL_CONTRASTE_ACENTO, `oscurecido ${cNuevo}:1 debe cumplir umbral`)
})

test('oscurecerParaContraste: hex inválido → fallback #1a1a1a', () => {
  assert.equal(oscurecerParaContraste('no-hex'), '#1a1a1a')
  assert.equal(oscurecerParaContraste(undefined), '#1a1a1a')
})

test('oscurecerParaContraste: preserva el matiz H del HSL', () => {
  // Rojo medio #d85a30 — al oscurecer debe seguir siendo rojizo (R > G y R > B).
  const r = oscurecerParaContraste('#d85a30', UMBRAL_CONTRASTE_ACENTO)
  const [rr, gg, bb] = [parseInt(r.slice(1,3),16), parseInt(r.slice(3,5),16), parseInt(r.slice(5,7),16)]
  assert.ok(rr > gg && rr > bb, `rojo mantiene matiz: ${r}`)
})

test('oscurecerParaContraste: límite inferior L=0.08 (≈ #141414)', () => {
  // Un color con hue bien oscuro ya pasa; verificar que el bucle no
  // baja indefinidamente y devuelve un gris muy oscuro para el
  // caso-borde #ffff00 (amarillo puro: lum ~ 0.93 → necesita bajar mucho).
  const r = oscurecerParaContraste('#ffff00', 10)  // umbral exigente
  const lum = luminancia(r)
  assert.ok(lum !== null && lum >= 0.05 && lum <= 0.25, `lum=${lum} debe estar en zona oscura`)
})
