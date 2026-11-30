/**
 * fix/carta-pdf-menores — tests del contador de páginas de PDF.
 *
 * Prueba `contarPaginasPdf()` sobre buffers PDF sintéticos mínimos
 * (válidos para el parser pero sin el overhead de una página real
 * renderizada). Antes del fix la cabecera X-Pdf-Pages llegaba vacía y
 * la columna `paginas` de carta_pdf_versiones salía null porque el
 * import de pdfjs-dist/legacy/build/pdf.mjs fallaba en Vercel.
 *
 * Ejecutar: node --test scripts/cartaPdfPaginasContar.test.mjs
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contarPaginasPdf } from '../app/lib/cartaPdfServidor.js'

// Construye un PDF mínimo como string latin1. No es un PDF renderizable
// por un viewer (faltan cross-refs correctos) pero contiene los
// objetos /Type /Pages y /Type /Page que el contador busca.
function fakePdf({ count, hojas }) {
  const header = '%PDF-1.4\n'
  const pagesObj = `1 0 obj\n<< /Type /Pages /Count ${count} /Kids [ ${
    Array.from({ length: hojas }, (_, i) => `${i + 2} 0 R`).join(' ')
  } ] >>\nendobj\n`
  const hojasObjs = Array.from({ length: hojas }, (_, i) => (
    `${i + 2} 0 obj\n<< /Type /Page /Parent 1 0 R /MediaBox [0 0 595 842] >>\nendobj\n`
  )).join('')
  const trailer = 'trailer\n<< /Root 1 0 R >>\n%%EOF\n'
  return Buffer.from(header + pagesObj + hojasObjs + trailer, 'latin1')
}

test('devuelve null para buffer vacío o null', () => {
  assert.equal(contarPaginasPdf(null), null)
  assert.equal(contarPaginasPdf(Buffer.alloc(0)), null)
  assert.equal(contarPaginasPdf(undefined), null)
})

test('cuenta 1 página en PDF trivial', () => {
  const pdf = fakePdf({ count: 1, hojas: 1 })
  assert.equal(contarPaginasPdf(pdf), 1)
})

test('cuenta 2 páginas (caso típico de la carta)', () => {
  const pdf = fakePdf({ count: 2, hojas: 2 })
  assert.equal(contarPaginasPdf(pdf), 2)
})

test('cuenta 3 páginas (modo compacto-extra con 90+ vinos)', () => {
  const pdf = fakePdf({ count: 3, hojas: 3 })
  assert.equal(contarPaginasPdf(pdf), 3)
})

test('acepta Uint8Array además de Buffer', () => {
  const pdf = fakePdf({ count: 2, hojas: 2 })
  const u8 = new Uint8Array(pdf.buffer, pdf.byteOffset, pdf.byteLength)
  assert.equal(contarPaginasPdf(u8), 2)
})

test('tolera formato /Count antes de /Type (orden invertido)', () => {
  // Algunos escritores PDF invierten las claves dentro del dict.
  const body = '1 0 obj\n<< /Count 4 /Type /Pages /Kids [ ] >>\nendobj\n'
  const pdf = Buffer.from(`%PDF-1.4\n${body}trailer<<>>\n%%EOF\n`, 'latin1')
  assert.equal(contarPaginasPdf(pdf), 4)
})

test('elige el Count máximo (nodo raíz) cuando hay sub-árboles', () => {
  // Árbol: raíz con Count=5, dos sub-nodos con Count=3 y Count=2.
  const body =
    '1 0 obj\n<< /Type /Pages /Count 5 /Kids [ 2 0 R 3 0 R ] >>\nendobj\n' +
    '2 0 obj\n<< /Type /Pages /Count 3 /Parent 1 0 R >>\nendobj\n' +
    '3 0 obj\n<< /Type /Pages /Count 2 /Parent 1 0 R >>\nendobj\n'
  const pdf = Buffer.from(`%PDF-1.4\n${body}trailer<<>>\n%%EOF\n`, 'latin1')
  assert.equal(contarPaginasPdf(pdf), 5)
})

test('fallback: cuenta /Type /Page cuando no hay nodo raíz Pages', () => {
  // Caso patológico sin nodo /Pages; el contador cuenta las hojas.
  const body =
    '2 0 obj\n<< /Type /Page /MediaBox [0 0 595 842] >>\nendobj\n' +
    '3 0 obj\n<< /Type /Page /MediaBox [0 0 595 842] >>\nendobj\n'
  const pdf = Buffer.from(`%PDF-1.4\n${body}trailer<<>>\n%%EOF\n`, 'latin1')
  assert.equal(contarPaginasPdf(pdf), 2)
})

test('el fallback de /Type /Page NO cuenta /Type /Pages', () => {
  // Si sólo hay /Type /Pages (sin hojas /Type /Page explícitas), el
  // regex de /Pages en modo raíz debería dar la cuenta — y el regex
  // de /Page (hoja) no debe contar /Pages por el lookahead (?!s).
  const body = '1 0 obj\n<< /Type /Pages /Count 2 >>\nendobj\n'
  const pdf = Buffer.from(`%PDF-1.4\n${body}trailer<<>>\n%%EOF\n`, 'latin1')
  // El de raíz da 2.
  assert.equal(contarPaginasPdf(pdf), 2)
})

test('acepta espaciado alternativo entre /Type y /Pages y entre /Count y el número', () => {
  // Chromium puede escribir el dict con espacios adicionales.
  const body = '1 0 obj\n<< /Type  /Pages  /Count   7 >>\nendobj\n'
  const pdf = Buffer.from(`%PDF-1.4\n${body}trailer<<>>\n%%EOF\n`, 'latin1')
  assert.equal(contarPaginasPdf(pdf), 7)
})
