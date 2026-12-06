'use client'

/**
 * Rama de render "diseño PDF" de la carta digital pública.
 *
 * Solo se carga (next/dynamic desde page.js) cuando la API marca
 * `restaurante.diseno_pdf_digital === true`, es decir, con las DOS
 * barreras en ON (flag de entorno + casilla del restaurante). Con
 * cualquiera en OFF este fichero ni siquiera se descarga.
 *
 * Seguridad: cada pieza va dentro de LimiteDisenoPdf. Si la configuración
 * no se puede resolver o algo lanza, se llama a `onFallo` y page.js vuelve
 * a pintar la carta de siempre (nunca error ni página en blanco).
 *
 * Lo funcional (búsqueda, filtros, chips, comparar, ficha, sumiller) no
 * vive aquí: page.js nos pasa la lista YA filtrada y los callbacks.
 */

import { Component, useEffect, useMemo, useRef, useState } from 'react'
import {
  resolverDisenoPdfDigital,
  construirSeccionesDigital,
  preciosFicha,
  segundaLinea,
  textoDescripcion,
  textoPie,
} from '../../lib/cartaDigitalDisenoPdf'
import CopaIcon from '../../components/icons/CopaIcon'
import BotellaIcon from '../../components/icons/BotellaIcon'
import s from './cartaDisenoPdf.module.css'

const STACK_GENERICO = {
  titulo: 'Georgia, "Times New Roman", serif',
  cuerpo: 'ui-monospace, "Courier New", monospace',
}

class LimiteDisenoPdf extends Component {
  constructor(props) {
    super(props)
    this.state = { fallo: false }
  }
  static getDerivedStateFromError() {
    return { fallo: true }
  }
  componentDidCatch(error) {
    try { console.error('[carta-diseno-pdf] fallback a la carta estándar:', error?.message) } catch {}
    this.props.onFallo?.()
  }
  render() {
    return this.state.fallo ? null : this.props.children
  }
}

function useDiseno(restaurante, onFallo) {
  const diseno = useMemo(() => resolverDisenoPdfDigital(restaurante), [restaurante])
  useEffect(() => {
    if (!diseno) onFallo?.()
  }, [diseno, onFallo])
  return diseno
}

function con(onFallo, Hijo) {
  return function Envuelto(props) {
    return (
      <LimiteDisenoPdf onFallo={props.onFallo || onFallo}>
        <Hijo {...props} />
      </LimiteDisenoPdf>
    )
  }
}

// ── Tema global (variables + ajustes de legibilidad) ────────────────────
// Se inyecta un <style> propio solo mientras la rama está montada; al
// desmontar se retira y se restauran las variables que había.
function useTemaGlobal(diseno) {
  const [familias, setFamilias] = useState(null)

  useEffect(() => {
    if (!diseno) return undefined
    let cancelado = false
    import('./disenoPdfFuentes')
      .then(m => { if (!cancelado) setFamilias(m.FAMILIAS_DISENO_PDF || null) })
      .catch(() => {})
    return () => { cancelado = true }
  }, [diseno])

  useEffect(() => {
    if (!diseno || typeof document === 'undefined') return undefined
    const tema = diseno.tema
    const fTitulo = (familias && familias[tema.fuenteTitulo]) || STACK_GENERICO.titulo
    const fCuerpo = (familias && familias[tema.fuenteCuerpo]) || STACK_GENERICO.cuerpo
    const root = document.documentElement
    const previas = ['--color-fondo', '--color-acento', '--font-titulo']
      .map(k => [k, root.style.getPropertyValue(k)])

    root.style.setProperty('--color-fondo', tema.fondo)
    root.style.setProperty('--color-acento', tema.acento)
    root.style.setProperty('--font-titulo', fTitulo)
    root.setAttribute('data-carta-diseno-pdf', tema.plantillaId || 'legacy')

    const css = `
:root {
  --cdp-fondo: ${tema.fondo};
  --cdp-ficha: ${tema.ficha};
  --cdp-ficha-borde: ${tema.fichaBorde};
  --cdp-texto: ${tema.texto};
  --cdp-texto-2: ${tema.textoSecundario};
  --cdp-texto-fondo: ${tema.textoSobreFondo};
  --cdp-texto-2-fondo: ${tema.textoSecundarioSobreFondo};
  --cdp-acento: ${tema.acento};
  --cdp-acento-fondo: ${tema.acentoSobreFondo};
  --cdp-acento-ficha: ${tema.acentoSobreFicha};
  --cdp-texto-acento: ${tema.textoSobreAcento};
  --cdp-sup-acento: ${tema.superficieAcento};
  --cdp-texto-sup-acento: ${tema.textoSobreSuperficieAcento};
  --cdp-texto-2-sup-acento: ${tema.textoSecundarioSobreSuperficieAcento};
  --cdp-hero-banda: ${tema.heroBanda};
  --cdp-hero-texto: ${tema.heroTexto};
  --cdp-hero-texto-suave: ${tema.heroTextoSuave};
  --cdp-f-titulo: ${fTitulo};
  --cdp-f-cuerpo: ${fCuerpo};
}
/* Rama ON: los controles de la carta estándar toman el tema del PDF.
   Superficies = ficha (derivada del fondo) y acento; todo texto AA. */
html[data-carta-diseno-pdf] [class*="_armoniaCardTitle"],
html[data-carta-diseno-pdf] [class*="_labelTypeHead"],
html[data-carta-diseno-pdf] [class*="_sectionTitle"] { color: var(--cdp-texto-fondo) !important; }
html[data-carta-diseno-pdf] [class*="_armoniaCardSub"],
html[data-carta-diseno-pdf] [class*="_sectionSub"] { color: var(--cdp-texto-2-fondo) !important; }

html[data-carta-diseno-pdf] [class*="_searchPanel"] {
  background: color-mix(in srgb, var(--cdp-fondo) 94%, transparent) !important;
}
html[data-carta-diseno-pdf] input[class*="_search"] {
  background: var(--cdp-ficha) !important;
  border-color: var(--cdp-ficha-borde) !important;
  color: var(--cdp-texto) !important;
}
html[data-carta-diseno-pdf] input[class*="_search"]::placeholder { color: var(--cdp-texto-2) !important; opacity: 1; }
html[data-carta-diseno-pdf] [class*="_filterButton"] {
  background: var(--cdp-ficha) !important;
  border-color: var(--cdp-acento) !important;
  color: var(--cdp-acento-ficha) !important;
}

html[data-carta-diseno-pdf] [class*="_viewModeSwitch"] {
  background: var(--cdp-ficha) !important;
  border-color: var(--cdp-ficha-borde) !important;
}
html[data-carta-diseno-pdf] [class*="_viewModeButton"] { color: var(--cdp-texto-2) !important; }
html[data-carta-diseno-pdf] [class*="_viewModeButton"][aria-pressed="true"] {
  background: var(--cdp-acento) !important;
  border-color: var(--cdp-acento) !important;
  color: var(--cdp-texto-acento) !important;
}

html[data-carta-diseno-pdf] button[class*="_shortcut"] {
  background: var(--cdp-ficha) !important;
  border-color: var(--cdp-ficha-borde) !important;
  color: var(--cdp-texto) !important;
}
html[data-carta-diseno-pdf] button[class*="_shortcut"] small { color: var(--cdp-texto-2) !important; }
html[data-carta-diseno-pdf] button[class*="_shortcutCopa"] {
  background: var(--cdp-sup-acento) !important;
  border-color: var(--cdp-acento) !important;
}
html[data-carta-diseno-pdf] button[class*="_shortcutCopa"],
html[data-carta-diseno-pdf] button[class*="_shortcutCopa"] [class*="_shortcutCopaLabel"] { color: var(--cdp-texto-sup-acento) !important; }
html[data-carta-diseno-pdf] button[class*="_shortcutCopa"] small { color: var(--cdp-texto-2-sup-acento) !important; }
html[data-carta-diseno-pdf] button[class*="_shortcut"][aria-pressed="true"],
html[data-carta-diseno-pdf] button[class*="_shortcut"][aria-pressed="true"] [class*="_shortcutCopaLabel"],
html[data-carta-diseno-pdf] button[class*="_shortcut"][aria-pressed="true"] small {
  background: var(--cdp-acento) !important;
  border-color: var(--cdp-acento) !important;
  color: var(--cdp-texto-acento) !important;
}
html[data-carta-diseno-pdf] button[class*="_shortcut"][aria-pressed="true"] [class*="_shortcutCopaLabel"],
html[data-carta-diseno-pdf] button[class*="_shortcut"][aria-pressed="true"] small { background: transparent !important; }

html[data-carta-diseno-pdf] [class*="_filters"] {
  background: var(--cdp-ficha) !important;
  border-color: var(--cdp-ficha-borde) !important;
  color: var(--cdp-texto) !important;
}
html[data-carta-diseno-pdf] [class*="_filterMeta"],
html[data-carta-diseno-pdf] [class*="_clearButton"] { color: var(--cdp-texto-2) !important; }
html[data-carta-diseno-pdf] [class*="_toggleRow"] > span { color: var(--cdp-texto) !important; }
html[data-carta-diseno-pdf] button[class*="_chip"] {
  border-color: var(--cdp-ficha-borde) !important;
  color: var(--cdp-texto-2) !important;
}
html[data-carta-diseno-pdf] button[class*="_chip"][aria-pressed="true"] {
  background: var(--cdp-acento) !important;
  border-color: var(--cdp-acento) !important;
  color: var(--cdp-texto-acento) !important;
}

html[data-carta-diseno-pdf] nav[class*="_bottomNav"] {
  background: var(--cdp-ficha) !important;
  border-top-color: var(--cdp-ficha-borde) !important;
}
html[data-carta-diseno-pdf] [class*="_bottomNavBtn"] { color: var(--cdp-texto-2) !important; }
html[data-carta-diseno-pdf] [class*="_bottomNavBtn"][aria-selected="true"] {
  color: var(--cdp-acento-ficha) !important;
  border-top-color: var(--cdp-acento) !important;
}
`
    let tag = document.getElementById('carta-diseno-pdf-tema')
    if (!tag) {
      tag = document.createElement('style')
      tag.id = 'carta-diseno-pdf-tema'
      document.head.appendChild(tag)
    }
    tag.textContent = css

    return () => {
      for (const [k, v] of previas) {
        if (v) root.style.setProperty(k, v)
        else root.style.removeProperty(k)
      }
      root.removeAttribute('data-carta-diseno-pdf')
      document.getElementById('carta-diseno-pdf-tema')?.remove()
    }
  }, [diseno, familias])
}

// ── Cabecera ────────────────────────────────────────────────────────────
// Móvil primero: la foto del banner ocupa la parte superior y se funde en
// una banda oscura derivada del fondo (tema.heroBanda). Logo y nombre van
// en esa banda, así no se pisan con el texto que pueda traer la foto y el
// contraste del nombre es AA. La presentación sale DEBAJO, sobre el fondo
// del tema, con la fuente de títulos y recortada a 4 líneas ("leer más").

function Presentacion({ texto, idioma }) {
  const ref = useRef(null)
  const [abierta, setAbierta] = useState(false)
  const [desborda, setDesborda] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el || abierta) return undefined
    const medir = () => setDesborda(el.scrollHeight - el.clientHeight > 2)
    medir()
    if (typeof ResizeObserver === 'undefined') return undefined
    const ro = new ResizeObserver(medir)
    ro.observe(el)
    return () => ro.disconnect()
  }, [texto, abierta])
  const en = idioma === 'en'
  return (
    <div className={s.presentacion}>
      <p ref={ref} id="carta-pdf-presentacion" className={`${s.presentacionTexto} ${abierta ? '' : s.presentacionRecortada}`}>
        {texto}
      </p>
      {(desborda || abierta) && (
        <button
          type="button"
          className={s.leerMas}
          aria-expanded={abierta}
          aria-controls="carta-pdf-presentacion"
          onClick={() => setAbierta(v => !v)}
        >
          {abierta ? (en ? 'Show less' : 'Leer menos') : (en ? 'Read more' : 'Leer más')}
        </button>
      )}
    </div>
  )
}

function CabeceraInterna({
  restaurante, idioma, textos, heroStyle, totalVinos, meta, experiencia,
  onCambiarIdioma, onFallo,
}) {
  const diseno = useDiseno(restaurante, onFallo)
  useTemaGlobal(diseno)
  if (!diseno) return null
  const logos = diseno.logosCabecera
  const descripcion = textoDescripcion(diseno, idioma)
  // heroStyle trae --hero-image/--hero-position/--hero-scale de la carta
  // estándar; el color de fondo lo pone la banda del tema.
  const estiloFoto = {
    '--hero-image': heroStyle?.['--hero-image'],
    '--hero-position': heroStyle?.['--hero-position'],
    '--hero-scale': heroStyle?.['--hero-scale'],
  }

  return (
    <>
      <header className={s.hero}>
        <div className={s.heroFoto} style={estiloFoto} aria-hidden="true" />
        <div className={s.heroBarra}>
          <p className={s.heroKicker}>{textos.carta}</p>
          <button type="button" className={s.heroIdioma} aria-label="Cambiar idioma" onClick={onCambiarIdioma}>
            {idioma === 'es' ? 'EN' : 'ES'}
          </button>
        </div>
        <div className={s.heroContenido}>
          {logos.length > 0 && (
            <div className={s.heroLogos}>
              {logos.map((l, idx) => (
                <span key={`${l.url}-${idx}`} className={s.heroLogo}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- Logo externo del restaurante. */}
                  <img src={l.url} alt="" aria-hidden loading="lazy" />
                </span>
              ))}
            </div>
          )}
          <h1 className={s.heroNombre}>{restaurante.nombre}</h1>
          <p className={s.heroMeta}>
            {totalVinos} {textos.referencias}{meta}
            <span aria-hidden="true"> · </span>
            <a href="/cartavinos" target="_blank" rel="noreferrer">
              Carta Viva <span style={{ fontStyle: 'italic' }}>×</span> @cataconjuanjo
            </a>
          </p>
          {experiencia}
        </div>
      </header>
      {descripcion && <Presentacion texto={descripcion} idioma={idioma} />}
    </>
  )
}

// ── Listado ─────────────────────────────────────────────────────────────

function Ficha({ diseno, vino, esSeccionCopa, ctx }) {
  const { copa, botella } = preciosFicha(diseno, vino, { esSeccionCopa, soloCopa: ctx.soloCopa })
  const linea2 = segundaLinea(diseno, vino)
  const enComparador = ctx.enComparador(vino)
  const etiquetas = ctx.etiquetasVino(vino) || []
  const nota = ctx.notaSeleccion(vino)
  const consultor = etiquetas.some(e => e.tipo === 'consultor')
  const abrir = () => ctx.onAbrir(vino)
  return (
    <article className={`${s.ficha} ${consultor ? s.fichaConsultor : ''} ${enComparador ? s.fichaComparada : ''}`}>
      <div
        className={s.fichaInfo}
        role="button"
        tabIndex={0}
        onClick={abrir}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir() } }}
      >
        <h3 className={s.nombre}>{vino.nombre}</h3>
        {linea2 && <p className={s.linea2}>{linea2}</p>}
        {etiquetas.length > 0 && (
          <div className={s.etiquetas}>
            {etiquetas.map(e => (
              <span key={e.tipo} className={s.etiqueta}>{e.texto}</span>
            ))}
          </div>
        )}
        {consultor && <p className={s.firma}>por @cataconjuanjo · WSET Level 3</p>}
        {nota && <p className={s.nota}>{nota}</p>}
      </div>
      <div className={s.precios}>
        {copa && (
          <span className={s.precio}>
            {copa}<small aria-label={ctx.textos.copa}><CopaIcon size={15} /></small>
          </span>
        )}
        {botella && (
          <span className={s.precio}>
            {botella}<small aria-label={ctx.textos.botella}><BotellaIcon size={15} /></small>
          </span>
        )}
        <button
          type="button"
          className={`${s.comparar} ${enComparador ? s.compararActivo : ''}`}
          onClick={() => ctx.onComparar(vino)}
          disabled={ctx.comparadorLleno && !enComparador}
          aria-pressed={enComparador}
          aria-label={enComparador ? ctx.textos.quitarComparador : ctx.textos.añadirComparador}
        >
          {enComparador ? '✓' : `+ ${ctx.textos.comparar}`}
        </button>
      </div>
    </article>
  )
}

function ListadoInterno({
  restaurante, vinos, idioma, textos, soloCopa,
  onAbrir, onComparar, enComparador, comparadorLleno, etiquetasVino, notaSeleccion,
  onFallo,
}) {
  const diseno = useDiseno(restaurante, onFallo)
  const secciones = useMemo(
    () => (diseno ? construirSeccionesDigital(diseno, vinos, idioma) : []),
    [diseno, vinos, idioma]
  )
  if (!diseno) return null
  const ctx = { soloCopa, onAbrir, onComparar, enComparador, comparadorLleno, etiquetasVino, notaSeleccion, textos }
  const doble = diseno.tema.separador === 'doble-linea'
  const logosPie = diseno.logosPie

  return (
    <div className={`${s.listado} ${diseno.tema.cuerpoMono ? s.cuerpoMono : ''}`} lang={idioma}>
      {secciones.map(sec => (
        <section key={sec.id} className={s.seccion} aria-label={sec.label}>
          <h2 className={`${s.seccionTitulo} ${doble ? s.seccionTituloDoble : ''}`}>{sec.label}</h2>
          {sec.grupos
            ? sec.grupos.map(g => (
                <div key={`${sec.id}-${g.region}`} className={s.grupo}>
                  <p className={s.subtitulo}>{g.region}</p>
                  {g.vinos.map(v => <Ficha key={v.id} diseno={diseno} vino={v} esSeccionCopa={sec.esCopa} ctx={ctx} />)}
                </div>
              ))
            : sec.vinos.map(v => <Ficha key={`${sec.id}-${v.id}`} diseno={diseno} vino={v} esSeccionCopa={sec.esCopa} ctx={ctx} />)}
        </section>
      ))}
      {logosPie.length > 0 && (
        <div className={s.logosPie} aria-hidden="true">
          {logosPie.map((l, idx) => (
            // eslint-disable-next-line @next/next/no-img-element -- Logo externo del restaurante.
            <img key={`${l.url}-${idx}`} src={l.url} alt="" loading="lazy" />
          ))}
        </div>
      )}
    </div>
  )
}

// ── Pie ─────────────────────────────────────────────────────────────────

function PieInterno({ restaurante, idioma, onFallo }) {
  const diseno = useDiseno(restaurante, onFallo)
  if (!diseno) return null
  return <>{textoPie(diseno, idioma)}</>
}

export const CabeceraDisenoPdf = con(null, CabeceraInterna)
export const ListadoDisenoPdf = con(null, ListadoInterno)
export const PieDisenoPdf = con(null, PieInterno)
