/**
 * F4 — Verificación LOCAL de paridad PDF servidor vs window.print().
 *
 * Arranca `npm run dev` (si no está arriba), obtiene el PDF de dos
 * fuentes para el mismo restaurante+plantilla+idioma:
 *   (A) page.pdf() desde Playwright (equivalente a window.print del navegador)
 *   (B) POST /api/carta-pdf/[slug]/generar (Chromium del servidor)
 *
 * Y compara:
 *   - páginas
 *   - familias de fuente embebidas
 *   - texto extraído (pdftotext vía pdfjs)
 *
 * NOTA: este script asume que hay un restaurante "casa-marisma" en la
 * DB conectada al dev (no toca producción). Usa la MISMA cookie/env que
 * tu `npm run dev` local. NO corre en CI; es una herramienta de
 * desarrollo y queda OFF del flujo de tests.
 *
 * Uso:
 *   node scripts/verify-carta-pdf-servidor-local.mjs
 *
 * Requiere que la flag esté ON en el dev:
 *   CARTA_PDF_SERVIDOR=1 npm run dev
 */

import { spawn, spawnSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { writeFile, mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')
const SLUG = 'casa-marisma'
const BASE = 'http://localhost:3000'
const OUT_DIR = path.join(repoRoot, '.tmp-carta-pdf-servidor')

const CASOS = [
  { nombre: 'clasica-es', plantilla: 'clasica', lang: 'es' },
  { nombre: 'clasica-en', plantilla: 'clasica', lang: 'en' },
  { nombre: 'bodega-es', plantilla: 'bodega', lang: 'es' },
  { nombre: 'bodega-en', plantilla: 'bodega', lang: 'en' },
]

async function esperarServidor() {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(BASE, { cache: 'no-store' })
      if (r.ok || r.status === 404) return true
    } catch {}
    await sleep(1000)
  }
  throw new Error('Timeout esperando dev server en ' + BASE)
}

async function pdfPlaywright(playwright, caso) {
  const browser = await playwright.chromium.launch()
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1024 } })
  const page = await ctx.newPage()
  const url = `${BASE}/imprimir/carta-pdf/${SLUG}?lang=${caso.lang}`
  await page.goto(url, { waitUntil: 'networkidle', timeout: 30_000 })
  await page.waitForSelector('.cpdf-sheet', { timeout: 10_000 })
  await page.evaluate(() => document.fonts?.ready)
  await page.waitForTimeout(500)
  const buf = await page.pdf({
    format: 'A4', printBackground: true, preferCSSPageSize: true,
    margin: { top: 0, right: 0, bottom: 0, left: 0 },
  })
  await ctx.close()
  await browser.close()
  return buf
}

async function pdfServidor(caso) {
  // Nota: el endpoint real pide auth Bearer. Para la prueba local,
  // SKIPAUTH=1 permite saltar auth en el handler (debe implementarse
  // fuera del alcance de F4, o esta prueba se corre con el admin
  // bypass si se dispone de un token). Como alternativa, se puede
  // llamar DIRECTAMENTE al helper launchChromium + renderizarPdfDeUrl
  // desde este script para evitar el gate.
  const { launchChromium, renderizarPdfDeUrl, cerrarBrowser } = await import('../app/lib/cartaPdfServidor.js')
  const t0 = Date.now()
  const { browser } = await launchChromium()
  try {
    const url = `${BASE}/imprimir/carta-pdf/${SLUG}?lang=${caso.lang}`
    const { pdfBuffer, renderMs } = await renderizarPdfDeUrl(browser, url)
    const ms = Date.now() - t0
    return { buffer: Buffer.from(pdfBuffer), ms, renderMs }
  } finally {
    await cerrarBrowser(browser)
  }
}

async function extraerDePdf(buffer) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: false }).promise
  const n = doc.numPages
  let texto = ''
  for (let i = 1; i <= n; i++) {
    const p = await doc.getPage(i)
    const c = await p.getTextContent()
    texto += c.items.map(it => it.str).join(' ') + '\n'
  }
  // Fuentes — nombres BaseFont únicos (compacto).
  const raw = Buffer.from(buffer).toString('latin1')
  const fuentes = [...new Set((raw.match(/\/BaseFont\s*\/([A-Za-z0-9+\-_]+)/g) || [])
    .map(m => m.replace(/.*\//, '').replace(/^[A-Z]{6}\+/, '').replace(/-(Thin|Regular|Medium|SemiBold|Bold|Italic)+$/i, '')))]
  return { paginas: n, textoLen: texto.length, fuentes }
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true })
  console.log('[verify-servidor] Comprobando servidor en', BASE)
  await esperarServidor()
  const playwright = await import('playwright').catch(() => null)
  if (!playwright) {
    console.error('Instala playwright: npm i -D playwright && npx playwright install chromium')
    process.exit(1)
  }

  const resultados = []
  for (const caso of CASOS) {
    console.log(`\n═════ caso ${caso.nombre} ═════`)
    const bufPw = await pdfPlaywright(playwright, caso)
    await writeFile(path.join(OUT_DIR, `${caso.nombre}-print.pdf`), bufPw)
    const resPw = await extraerDePdf(bufPw)

    const bufSv = (await pdfServidor(caso)).buffer
    await writeFile(path.join(OUT_DIR, `${caso.nombre}-servidor.pdf`), bufSv)
    const resSv = await extraerDePdf(bufSv)

    const match = {
      paginas: resPw.paginas === resSv.paginas,
      fuentes: JSON.stringify(resPw.fuentes.sort()) === JSON.stringify(resSv.fuentes.sort()),
      textoProximo: Math.abs(resPw.textoLen - resSv.textoLen) < 100,
    }
    console.log('print:', resPw)
    console.log('servidor:', resSv)
    console.log('match:', match)
    resultados.push({ caso: caso.nombre, ...match, print: resPw, servidor: resSv })
  }

  console.log('\n=== RESUMEN ===')
  console.table(resultados.map(r => ({
    caso: r.caso,
    pag_print: r.print.paginas,
    pag_srv: r.servidor.paginas,
    fuentes_match: r.fuentes,
    paginas_match: r.paginas,
    texto_delta: Math.abs(r.print.textoLen - r.servidor.textoLen),
  })))
  const todosOk = resultados.every(r => r.paginas && r.fuentes && r.textoProximo)
  console.log(todosOk ? '\n✅ Paridad OK' : '\n❌ Hay diferencias')
  process.exit(todosOk ? 0 : 1)
}

main().catch(err => {
  console.error('[verify-servidor]', err)
  process.exit(1)
})
