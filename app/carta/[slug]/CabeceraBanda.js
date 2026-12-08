'use client'

/**
 * Cabecera "banda" de la carta digital: la foto del banner se funde en una
 * banda oscura donde van logo (marco 52 px) y nombre; botón EN de 44×44.
 *
 * - `CabeceraBanda`: presentación pura. La usa la rama ON del diseño PDF
 *   (CartaDisenoPdf.js), que aporta las variables --cdp-* desde su <style>
 *   de tema en :root.
 * - `CabeceraBandaEstandar`: la misma cabecera en la carta ESTÁNDAR (flag
 *   CARTA_CABECERA_NUEVA). Sin nada más del diseño PDF: fuente de títulos
 *   de la carta estándar (--font-titulo), logo desde logo_url, sin texto de
 *   presentación. Colores de banda/texto desde color_fondo con AA
 *   garantizado. Las variables van en línea sobre el <header>.
 *   Si algo falla → onFallo y page.js pinta la cabecera de siempre.
 *
 * Este módulo solo se descarga (next/dynamic) cuando alguna de las dos
 * ramas está activa.
 */

import { Component, useEffect, useMemo } from 'react'
import { coloresCabeceraEstandar } from '../../lib/cartaDigitalDisenoPdf'
import c from './cabeceraBanda.module.css'

export function CabeceraBanda({
  nombre, logos = [], kicker, idioma, onCambiarIdioma,
  totalVinos, referencias, meta, experiencia, heroStyle, style,
}) {
  // heroStyle trae --hero-image/--hero-position/--hero-scale de la carta
  // estándar; el color de fondo lo pone la banda.
  const estiloFoto = {
    '--hero-image': heroStyle?.['--hero-image'],
    '--hero-position': heroStyle?.['--hero-position'],
    '--hero-scale': heroStyle?.['--hero-scale'],
  }
  return (
    <header className={c.hero} style={style}>
      <div className={c.heroFoto} style={estiloFoto} aria-hidden="true" />
      <div className={c.heroBarra}>
        <p className={c.heroKicker}>{kicker}</p>
        <button type="button" className={c.heroIdioma} aria-label="Cambiar idioma" onClick={onCambiarIdioma}>
          {idioma === 'es' ? 'EN' : 'ES'}
        </button>
      </div>
      <div className={c.heroContenido}>
        {logos.length > 0 && (
          <div className={c.heroLogos}>
            {logos.map((l, idx) => (
              <span key={`${l.url}-${idx}`} className={c.heroLogo}>
                {/* eslint-disable-next-line @next/next/no-img-element -- Logo externo del restaurante. */}
                <img src={l.url} alt="" aria-hidden loading="lazy" />
              </span>
            ))}
          </div>
        )}
        <h1 className={c.heroNombre}>{nombre}</h1>
        <p className={c.heroMeta}>
          {totalVinos} {referencias}{meta}
          <span aria-hidden="true"> · </span>
          <a href="/cartavinos" target="_blank" rel="noreferrer">
            Carta Viva <span style={{ fontStyle: 'italic' }}>×</span> @cataconjuanjo
          </a>
        </p>
        {experiencia}
      </div>
    </header>
  )
}

class LimiteCabecera extends Component {
  constructor(props) {
    super(props)
    this.state = { fallo: false }
  }
  static getDerivedStateFromError() {
    return { fallo: true }
  }
  componentDidCatch(error) {
    try { console.error('[cabecera-nueva] fallback a la cabecera estándar:', error?.message) } catch {}
    this.props.onFallo?.()
  }
  render() {
    return this.state.fallo ? null : this.props.children
  }
}

function CabeceraEstandarInterna({
  restaurante, idioma, textos, heroStyle, totalVinos, meta, experiencia,
  onCambiarIdioma, onFallo, kicker,
}) {
  const colores = useMemo(() => {
    try { return coloresCabeceraEstandar(restaurante) } catch { return null }
  }, [restaurante])
  useEffect(() => {
    if (!colores) onFallo?.()
  }, [colores, onFallo])
  // theme-color de Safari: cromoNavegador.js usa la banda de esta cabecera.
  useEffect(() => {
    if (!colores?.banda || typeof document === 'undefined') return undefined
    document.documentElement.setAttribute('data-cabecera-banda', colores.banda)
    return () => document.documentElement.removeAttribute('data-cabecera-banda')
  }, [colores])
  if (!colores || !restaurante) return null
  const logos = restaurante.logo_url ? [{ url: restaurante.logo_url }] : []
  const style = {
    '--cdp-hero-banda': colores.banda,
    '--cdp-hero-texto': colores.texto,
    '--cdp-hero-texto-suave': colores.textoSuave,
    '--cdp-acento': colores.acento,
    // Marco del logo como en la cabecera estándar de hoy (.logoFrame).
    '--cdp-logo-fondo': /^#[0-9a-f]{6}$/i.test(String(restaurante.color_primario || '').trim()) ? String(restaurante.color_primario).trim() : '#fffaf3',
    // Fuente de títulos de la carta estándar (no la del PDF).
    '--cdp-f-titulo': 'var(--font-titulo, Georgia, serif)',
  }
  return (
    <CabeceraBanda
      nombre={restaurante.nombre}
      logos={logos}
      kicker={kicker || textos.carta}
      idioma={idioma}
      onCambiarIdioma={onCambiarIdioma}
      totalVinos={totalVinos}
      referencias={textos.referencias}
      meta={meta}
      experiencia={experiencia}
      heroStyle={heroStyle}
      style={style}
    />
  )
}

export function CabeceraBandaEstandar(props) {
  return (
    <LimiteCabecera onFallo={props.onFallo}>
      <CabeceraEstandarInterna {...props} />
    </LimiteCabecera>
  )
}
