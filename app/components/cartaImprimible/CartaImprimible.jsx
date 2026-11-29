/**
 * CartaImprimible v2
 *
 * Plantilla A4 compartida por:
 *   - /admin/carta-pdf/[slug]       → preview dentro del panel admin
 *   - /imprimir/carta-pdf/[slug]    → ruta pública standalone
 *
 * La config recibe `opciones` (resultado de normalizarOpcionesCartaPdf)
 * con todas las claves v2 (fuente_titulo, fuente_cuerpo, logos[], qr,
 * credito, copa_modo, orden_vinos, precio_formato, densidad_forzada…).
 *
 * REGLA DE ORO: con `opciones` = defaults, el render es equivalente al v1
 * (mismo número de páginas, mismo aspecto). Las features v2 son opt-in.
 */

import { useEffect, useMemo, useState } from 'react'
import {
  formatearPrecioPdf, lineaOrigenVino, ordenarVinosSeccion, extraerSeccionCopa,
  notaIvaParaPie, colorTextoSegunFondo, ratioContraste,
  resolverSeccionesManual, TITULO_OTROS_VINOS_DEFAULT,
} from '../../lib/cartaPdfUtils'
import { resolverTemaCarta } from '../../lib/cartaPdfTema.js'
import { stackFuente, factorAnchoFuente } from './fonts.js'
import { t, normalizarIdioma } from './i18n/index.js'

const UMBRAL_COMPACTO = 60
// Umbral para "compacto-extra" (cuerpo 8pt, hero aún menor): se activa
// en modo auto cuando ni siquiera el modo compacto normal (60) cabe en
// 2 páginas. 90+ vinos o 70+ vinos con copa_modo "junto"/"ambos" (línea
// 2 con padding-right reduce ancho útil y encoge menos filas por página).
const UMBRAL_XTRA_COMPACTO = 90

const CREDITO_TEXTO = 'Carta Viva × @cataconjuanjo'

export function CartaImprimible({ restaurante, secciones, config, idioma }) {
  const opciones = config?.opciones || {}
  // F3 multi-idioma: `idioma` puede llegar como prop directa o dentro
  // de config.idioma. Cualquier valor fuera de la lista soportada
  // (incluido undefined) cae a 'es' por normalizarIdioma.
  const lang = normalizarIdioma(idioma || config?.idioma)
  const esEN = lang === 'en'

  // Compat v1: si no hay logos[], usar logo_url como logo 1 cabecera-izq.
  // tamano_mm=7 reproduce el max-height:7mm que capaba el antiguo CSS
  // de `.cpdf-sheet__pageheader img` — así la equivalencia por defecto
  // v1↔v2 se mantiene (mismo nº de páginas). Si el restaurante quiere
  // un logo mayor, lo configura explícitamente en `logos[]`.
  const logos = useMemo(() => {
    const explicit = Array.isArray(opciones.logos) ? opciones.logos : []
    if (explicit.length > 0) return explicit
    const url = restaurante?.logo_url
    return url
      ? [{ url, posicion: 'cabecera-izq', tamano_mm: 7, opacidad: 100 }]
      : []
  }, [opciones.logos, restaurante?.logo_url])

  const logosPorPos = useMemo(() => {
    const map = {
      'cabecera-izq': [], 'cabecera-centro': [], 'cabecera-der': [],
      'pie-izq': [], 'pie-centro': [], 'pie-der': [],
      'marca-agua': [],
    }
    for (const l of logos) {
      if (map[l.posicion]) map[l.posicion].push(l)
    }
    return map
  }, [logos])

  // Ordenar y agrupar vinos según opciones.
  //
  // Modo 'automatico' (default): comportamiento original — agrupa por
  // tipo, aplica orden_vinos/orden_secundario y copa_modo.
  //
  // Modo 'manual' (F2): usa opciones.secciones_manual tal cual (orden
  // de secciones + orden de vinos dentro). Vinos no asignados caen en
  // una sección final "Otros vinos" con el orden automático actual.
  // `opciones.ocultar_sin_asignar=true` excluye ese bloque final.
  //
  // copa_modo en modo manual: SE RESPETA la misma semántica que en
  // automático. Si copa_modo='seccion' o 'ambos', se extrae una
  // sección virtual "Por copa" al principio (con TODOS los vinos que
  // tengan precio_copa>0, estén asignados o no); en 'seccion' además
  // se quitan esos ids de cualquier sección manual para evitar
  // duplicados. Decisión documentada en el commit.
  const seccionesRenderizables = useMemo(() => {
    const todosLosVinos = secciones.flatMap(s => s.vinos)
    const { seccionCopa, idsExcluir } = extraerSeccionCopa(todosLosVinos, opciones.copa_modo, lang)
    const modoManual = opciones.orden_modo === 'manual'

    // Helper local: devuelve el título de una sección manual en el
    // idioma activo. Si falta `titulo_en` para EN, respalda al ES
    // para no dejar huecos (brief F3).
    function tituloSeccion(sec) {
      if (esEN && sec.titulo_en) return sec.titulo_en
      return sec.titulo
    }

    let seccionesBase = []

    if (modoManual) {
      // Resuelve ids → objetos. Los huérfanos (vinos borrados o no
      // visibles) se descartan sin error.
      const { secciones: manualResueltas, vinosSinAsignar } = resolverSeccionesManual(
        todosLosVinos,
        opciones.secciones_manual || []
      )
      // Aplicar idsExcluir (copa_modo='seccion') DENTRO de cada sección
      // manual, igual que en automático.
      seccionesBase = manualResueltas.map((sec, i) => ({
        tipo: sec.id || `manual-${i}`,
        label: tituloSeccion(sec),
        vinos: sec.vinos.filter(v => !idsExcluir.has(v.id)),
        grupos: null,
        esManual: true,
      }))
      // Bloque "Otros vinos" al final (orden automático). También filtra
      // copa. Título: otros_vinos_titulo_en si estamos en EN y existe;
      // si no, otros_vinos_titulo (ES); si no, default del idioma.
      if (!opciones.ocultar_sin_asignar) {
        const sinAsignarFiltrados = vinosSinAsignar.filter(v => !idsExcluir.has(v.id))
        if (sinAsignarFiltrados.length > 0) {
          const { lista } = ordenarVinosSeccion(
            sinAsignarFiltrados,
            opciones.orden_vinos || 'alfabetico',
            opciones.orden_secundario || 'precio_asc',
            lang
          )
          const labelOtros = (esEN && opciones.otros_vinos_titulo_en)
            || opciones.otros_vinos_titulo
            || t('pdf.otros_vinos', lang)
          seccionesBase.push({
            tipo: '__otros_vinos__',
            label: labelOtros,
            vinos: lista,
            grupos: null,
            esManual: true,
            esOtros: true,
          })
        }
      }
      // Secciones vacías no se imprimen (brief).
      seccionesBase = seccionesBase.filter(sec => sec.vinos.length > 0)
    } else {
      // Modo automático: los labels (plurales de tipo) vienen ya
      // traducidos desde agruparVinosPorSeccion(vinos, {idioma}) en
      // la ruta de impresión. Aquí solo reordenamos con el locale.
      seccionesBase = secciones.map(sec => {
        const vinosFiltrados = sec.vinos.filter(v => !idsExcluir.has(v.id))
        const { lista, grupos } = ordenarVinosSeccion(
          vinosFiltrados,
          opciones.orden_vinos || 'alfabetico',
          opciones.orden_secundario || 'precio_asc',
          lang
        )
        return { ...sec, vinos: lista, grupos }
      }).filter(sec => sec.vinos.length > 0)
    }

    // "Por copa" al principio (como sección virtual): misma lógica en
    // ambos modos.
    if (seccionCopa) {
      const { lista: copaOrdenada } = ordenarVinosSeccion(
        seccionCopa.vinos,
        opciones.orden_vinos || 'alfabetico',
        opciones.orden_secundario || 'precio_asc',
        lang
      )
      return [{ ...seccionCopa, vinos: copaOrdenada, grupos: null, esCopa: true }, ...seccionesBase]
    }
    return seccionesBase
  }, [
    secciones, opciones.copa_modo,
    opciones.orden_vinos, opciones.orden_secundario,
    opciones.orden_modo, opciones.secciones_manual,
    opciones.ocultar_sin_asignar, opciones.otros_vinos_titulo,
    opciones.otros_vinos_titulo_en, lang, esEN,
  ])

  const totalVinos = seccionesRenderizables.reduce((n, s) => n + s.vinos.length, 0)
  const densidadForzada = opciones.densidad_forzada || 'auto'
  const copaModoLocal = opciones.copa_modo || 'no'
  const copaOcupaColumna = copaModoLocal === 'junto' || copaModoLocal === 'ambos'

  const compactoAuto = totalVinos > UMBRAL_COMPACTO
  // Auto-selección de "compacto-extra" cuando aún con compacto normal
  // es probable que se abra una 3ª página. Heurística: >=UMBRAL_XTRA
  // vinos, o >=70 vinos cuando copa ocupa una columna extra.
  const xtraAuto = totalVinos >= UMBRAL_XTRA_COMPACTO
    || (copaOcupaColumna && totalVinos >= 70)
  const compacto = densidadForzada === 'compacto'
    || densidadForzada === 'compacto-extra'
    || (densidadForzada === 'auto' && compactoAuto)
  const xtraCompact = densidadForzada === 'compacto-extra'
    || (densidadForzada === 'auto' && xtraAuto)

  // Resolver de plantilla + paleta + fuentes. Para plantillas 'fija'
  // (papel/bodega/moderna) el resolver impone fondo y texto principal
  // de la plantilla y los overrides se ignoran. Para 'legacy_proxy'
  // (clasica) y legacy (null) usa fondo/acento del restaurante
  // (columnas). Para 'personalizada' permite todos los overrides.
  const tema = useMemo(
    () => resolverTemaCarta(opciones, {
      restauranteAcento: config.color_acento,
      restauranteFondo: config.color_fondo,
    }),
    [opciones, config.color_acento, config.color_fondo]
  )

  // Factor de ancho del cuerpo: usa la fuente REAL después de resolver
  // la plantilla (antes aplicaba sólo si opciones.fuente_cuerpo venía
  // del select del admin; ahora las plantillas pueden fijar una).
  const factorCuerpo = factorAnchoFuente(tema.fuenteCuerpo)
  const stackTitulo = stackFuente(tema.fuenteTitulo, { paraTitulo: true })
  const stackCuerpo = stackFuente(tema.fuenteCuerpo, { paraTitulo: false })

  const styleSheet = {
    // Fondo y texto: con plantilla 'fija' vienen del preset (ignoran la
    // columna del restaurante). Con legacy/clasica/personalizada vienen
    // del restaurante (clasica usa colorTextoSegunFondo legacy).
    '--cpdf-bg': tema.fondo,
    '--cpdf-fg': tema.colorTexto,
    // Acento "ornamental" (filetes, border-bottom). No necesita contraste.
    '--cpdf-accent': tema.acento,
    // Acento "texto" (títulos de sección, subtítulo región). Oscurecido
    // automáticamente si el acento original tiene < 3:1 contra el fondo.
    '--cpdf-accent-text': tema.acentoTexto,
    // Texto secundario (línea 2 "uva · región").
    '--cpdf-text-secondary': tema.textoSecundario,
    '--cpdf-font': stackTitulo,              // retrocompat
    '--cpdf-font-titulo': stackTitulo,
    '--cpdf-font-cuerpo': stackCuerpo,
    '--cpdf-factor-cuerpo': String(factorCuerpo),
    // Reserva de ancho a la derecha de la línea 2 para no solapar los
    // precios. 14mm copa + 8mm gap + 14mm botella = 36mm.
    '--cpdf-precios-w': copaOcupaColumna ? '36mm' : '0',
  }

  const nombre = restaurante?.nombre || ''
  const sinEuro = opciones.precio_formato === 'sin_euro'
  const copaModo = opciones.copa_modo || 'no'

  // ¿QR en hero (cabecera-*)? Debe estar activo + carta pública + slug
  // + posición de cabecera. Si la posición es "pie-*", vive en el Pie.
  const qrOpc = opciones.qr || {}
  // F3: el texto bajo el QR puede tener traducción al inglés
  // (qr.texto_en). Si estamos en EN y hay traducción, úsala; si está
  // vacía, fallback al español. Devolvemos un objeto NUEVO para no
  // mutar `opciones.qr`. El resto de campos (activo, posicion,
  // tamano_mm, color_auto…) se preservan tal cual.
  const qrEfectivo = useMemo(() => {
    const textoEs = qrOpc.texto || ''
    const textoEn = qrOpc.texto_en || ''
    const texto = esEN ? (textoEn || textoEs) : textoEs
    return { ...qrOpc, texto }
  }, [qrOpc, esEN])
  const qrCabeceraActivo = qrEfectivo.activo !== false
    && restaurante?.carta_publica_activa !== false
    && restaurante?.slug
    && String(qrEfectivo.posicion || 'cabecera-der').startsWith('cabecera-')
  const qrActivoHero = qrCabeceraActivo

  // Color del crédito (rediseño F1.1):
  //   - Legacy (plantilla=null): cálculo ANTIGUO (fg del tema; si
  //     contraste con el fondo < 2, usa el opuesto automático). Esto
  //     devuelve exactamente el color del crédito del PR previo cuando
  //     el restaurante no tiene plantilla, preservando aspecto histórico.
  //   - Con plantilla ('clasica' / 'papel' / 'bodega' / 'moderna' /
  //     'personalizada'): gris neutro #666 sobre fondo claro, #bbb sobre
  //     fondo oscuro (medido con la luminancia del fondo real del tema).
  //
  // En los dos casos la opacidad 0.4 del CSS lo deja "discreto".
  const creditoColor = useMemo(() => {
    const bg = tema.fondo
    if (tema.plantillaId === null) {
      // Modo legacy: fórmula histórica (fg con contraste mínimo 2).
      const fg = tema.colorTexto
      const r = ratioContraste(fg, bg)
      if (r !== null && r < 2) {
        const alt = colorTextoSegunFondo(bg)
        return alt === fg ? (alt === '#111111' ? '#f6f4f0' : '#111111') : alt
      }
      return fg
    }
    const seraTextoOscuro = colorTextoSegunFondo(bg) === '#111111'
    return seraTextoOscuro ? '#666666' : '#bbbbbb'
  }, [tema.plantillaId, tema.fondo, tema.colorTexto])

  // Pie: combina carta_pie_texto (si el precio es sin € y nota_euros ON,
  // concatena la nota), y si corresponde añade el crédito discreto.
  // F3 multi-idioma: respaldo al ES si el campo _en está vacío.
  const pieBase = esEN
    ? (opciones.pie_en || config.carta_pie_texto || '')
    : (config.carta_pie_texto || opciones.carta_pie_texto || '')
  // Nota IVA (ES: "Precios en euros, IVA incluido"; EN: "Prices in
  // euros, VAT included"). Solo si: formato sin_euro + toggle nota_euros
  // + el pie del restaurante NO menciona ya "IVA" / "VAT" (evita
  // duplicación bilingüe).
  const notaEuros = notaIvaParaPie({
    precio_formato: opciones.precio_formato,
    nota_euros: opciones.nota_euros,
    carta_pie_texto: pieBase,
    idioma: lang,
  }) || ''
  const piePartes = [pieBase, notaEuros].filter(Boolean)

  // Descripción del hero: usa descripcion_en si existe y estamos en EN;
  // si no, cae a carta_descripcion (ES). Nunca deja hueco.
  const descripcionEfectiva = esEN
    ? (opciones.descripcion_en || config.carta_descripcion || '')
    : (config.carta_descripcion || '')

  return (
    <article
      className={`cpdf-sheet${compacto ? ' cpdf-sheet--compact' : ''}${xtraCompact ? ' cpdf-sheet--xtra-compact' : ''}`}
      data-total-vinos={totalVinos}
      data-densidad={xtraCompact ? 'xtra-compact' : compacto ? 'compact' : 'normal'}
      data-plantilla={tema.plantillaId || 'legacy'}
      data-sep={tema.separadorSeccion}
      data-lang={lang}
      lang={lang}
      style={styleSheet}
      aria-label={t('pdf.aria.carta', lang)}
    >
      {/* Marca de agua: se replica dentro del flujo del body; en print
          aparece como primera capa detrás del contenido del multicol. */}
      {logosPorPos['marca-agua'].length > 0 && (
        <MarcaAgua logos={logosPorPos['marca-agua']} />
      )}

      <table className="cpdf-page-table">
        <thead>
          <tr>
            <td>
              <div className="cpdf-page-spacer cpdf-page-spacer--top" aria-hidden="true" />
              <div className="cpdf-sheet__pageheader" aria-hidden="true">
                <LogoFila logos={logosPorPos['cabecera-izq']} />
                <span className="cpdf-pageheader__center">
                  {logosPorPos['cabecera-centro'].length > 0
                    ? <LogoFila logos={logosPorPos['cabecera-centro']} />
                    : nombre}
                </span>
                <LogoFila logos={logosPorPos['cabecera-der']} alignEnd />
                {/*
                  Crédito a la derecha del pageheader en la MISMA línea
                  (misma baseline que el nombre). Antes era
                  `position: absolute` → Chrome lo situaba fuera del
                  margen lateral del contenido (xMax ≈ 594pt en A4 de
                  594.96pt, pegado al borde) y además no se repetía
                  bien en el thead. Como flex item normal, respeta el
                  padding lateral del <td> y no altera la altura.
                */}
                <span className="cpdf-credito cpdf-credito--thead"
                  style={{ color: creditoColor }}>
                  {CREDITO_TEXTO}
                </span>
              </div>
            </td>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <section className="cpdf-sheet__hero">
                <div className="cpdf-sheet__hero-text">
                  <h1 className="cpdf-sheet__nombre">{nombre}</h1>
                  {descripcionEfectiva ? (
                    <p className="cpdf-sheet__descripcion">{descripcionEfectiva}</p>
                  ) : null}
                </div>
                {/*
                  QR en el hero cuando qr.posicion='cabecera-*'. El hero
                  es flex row y el QR ocupa un slot fijo a la derecha
                  sin agrandar la altura (tamaño ≤ hero height).
                */}
                {qrActivoHero && (
                  <QrBlock qr={qrEfectivo} slug={restaurante?.slug}
                    bgHex={config.color_fondo} fgHex={config.color_texto}
                    ubicacion="hero" />
                )}
              </section>

              <div className="cpdf-sheet__body">
                {seccionesRenderizables.map(sec => (
                  <Seccion
                    key={sec.tipo}
                    seccion={sec}
                    copaModo={copaModo}
                    sinEuro={sinEuro}
                    lang={lang}
                    incluirBodegaAnada={!!config.carta_incluir_bodega_anada}
                    // En modo manual los subtítulos de región no aplican
                    // (el orden es el que el usuario define; agrupar por
                    // región rompería la manualidad). Solo el bloque
                    // "Otros vinos" sigue siendo automático pero tampoco
                    // muestra sub-cabeceras para mantener coherencia visual.
                    subtitulosRegion={!!opciones.subtitulos_region
                      && (opciones.orden_vinos === 'region')
                      && opciones.orden_modo !== 'manual'}
                  />
                ))}

                <PieYQrYCredito
                  piePartes={piePartes}
                  qr={qrEfectivo}
                  logosPie={{
                    izq: logosPorPos['pie-izq'],
                    centro: logosPorPos['pie-centro'],
                    der: logosPorPos['pie-der'],
                  }}
                  cartaPublicaActiva={restaurante?.carta_publica_activa !== false}
                  slug={restaurante?.slug}
                  bgHex={config.color_fondo}
                  fgHex={config.color_texto}
                />
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </article>
  )
}

function Seccion({ seccion, copaModo, sinEuro, incluirBodegaAnada, subtitulosRegion, lang = 'es' }) {
  const mostrarCopa = (copaModo === 'junto' || copaModo === 'ambos') && !seccion.esCopa
  const columnaExtraCopa = seccion.esCopa // sección "Por copa" muestra solo copa en destacado
  const labelCopa = t('pdf.precio.copa', lang)
  const labelBotella = t('pdf.precio.botella', lang)
  return (
    <section className="cpdf-section">
      <header className="cpdf-section__header">
        <span className="cpdf-section__title">{seccion.label}</span>
        <span className="cpdf-section__labels">
          {columnaExtraCopa
            ? <span>{labelCopa}</span>
            : <>
                {mostrarCopa && <span>{labelCopa}</span>}
                <span>{labelBotella}</span>
              </>}
        </span>
      </header>
      {subtitulosRegion && seccion.grupos
        ? seccion.grupos.map(g => (
            <div key={g.region} className="cpdf-section__grupo">
              <div className="cpdf-section__subtitulo">{g.region}</div>
              {g.vinos.map(vino => (
                <Vino key={vino.id} vino={vino} mostrarCopa={mostrarCopa}
                  seccionCopa={columnaExtraCopa} sinEuro={sinEuro}
                  incluirBodegaAnada={incluirBodegaAnada} />
              ))}
            </div>
          ))
        : seccion.vinos.map(vino => (
            <Vino key={vino.id} vino={vino} mostrarCopa={mostrarCopa}
              seccionCopa={columnaExtraCopa} sinEuro={sinEuro}
              incluirBodegaAnada={incluirBodegaAnada} />
          ))}
    </section>
  )
}

function Vino({ vino, mostrarCopa, seccionCopa, sinEuro, incluirBodegaAnada }) {
  const fmtOpts = { conEuro: !sinEuro }
  const precioBotella = formatearPrecioPdf(vino.precio_botella, fmtOpts)
  const precioCopa = formatearPrecioPdf(vino.precio_copa, fmtOpts)
  const origen = lineaOrigenVino(vino, { incluirBodega: incluirBodegaAnada, incluirAnada: incluirBodegaAnada })
  const nombre = (vino.nombre || '').toUpperCase()

  // En la sección virtual "Por copa" solo mostramos el precio de copa.
  if (seccionCopa) {
    return (
      <div className="cpdf-vino">
        <div className="cpdf-vino__linea1">
          <span className="cpdf-vino__nombre">{nombre}</span>
          <span className="cpdf-vino__precios">
            <span className="cpdf-vino__precio">{precioCopa || ''}</span>
          </span>
        </div>
        {origen && <div className="cpdf-vino__linea2">{origen}</div>}
      </div>
    )
  }

  return (
    <div className="cpdf-vino">
      <div className="cpdf-vino__linea1">
        <span className="cpdf-vino__nombre">{nombre}</span>
        <span className="cpdf-vino__precios">
          {mostrarCopa && (
            <span className="cpdf-vino__precio" aria-hidden={!precioCopa}>
              {precioCopa || ''}
            </span>
          )}
          <span className="cpdf-vino__precio">{precioBotella}</span>
        </span>
      </div>
      {origen && <div className="cpdf-vino__linea2">{origen}</div>}
    </div>
  )
}

function LogoFila({ logos, alignEnd = false }) {
  if (!logos || logos.length === 0) return <span aria-hidden="true" />
  return (
    <span className={`cpdf-logos-fila${alignEnd ? ' cpdf-logos-fila--end' : ''}`}>
      {logos.map((l, i) => (
        <img
          key={i}
          src={l.url}
          alt=""
          /*
           * Fix bug "logo 0×0":
           *   - Antes usábamos max-height + max-width sin height/width
           *     intrínseco. En SVGs con solo viewBox (sin width/height)
           *     el navegador hace fallback a 0×0 → el logo desaparecía.
           *   - Ahora: height en mm explícito + width:auto para que el
           *     navegador aplique la ratio (incluso en SVG). max-width
           *     limita el ancho máximo si el logo es muy apaisado.
           */
          style={{ height: `${l.tamano_mm}mm`, width: 'auto', maxWidth: '60mm' }}
        />
      ))}
    </span>
  )
}

function MarcaAgua({ logos }) {
  const primero = logos[0]
  if (!primero) return null
  return (
    <div
      className="cpdf-marca-agua"
      aria-hidden="true"
      style={{ opacity: (primero.opacidad || 8) / 100 }}
    >
      <img src={primero.url} alt="" style={{ maxWidth: `${primero.tamano_mm * 2}mm` }} />
    </div>
  )
}

function PieYQrYCredito({ piePartes, qr, logosPie, cartaPublicaActiva, slug, bgHex, fgHex }) {
  const qrActivo = qr && qr.activo !== false && cartaPublicaActiva && slug
  // Solo interesa el QR si está en una posición de pie. Las posiciones
  // 'cabecera-*' las renderiza el hero (QR arriba, sin consumir body).
  const qrEnPie = qrActivo && String(qr.posicion || 'cabecera-der').startsWith('pie-')
  const hayLogosPie = logosPie.izq.length > 0 || logosPie.centro.length > 0 || logosPie.der.length > 0
  const hayContenidoPie = piePartes.length > 0 || qrEnPie || hayLogosPie
  if (!hayContenidoPie) return null

  // Pie "simple" sin grid cuando sólo texto + QR (sin logos en pie).
  const necesitaGrid = hayLogosPie
  if (!necesitaGrid) {
    return (
      <footer className="cpdf-sheet__pie cpdf-sheet__pie--simple">
        {piePartes.length > 0 && (
          <div className="cpdf-pie-texto">{piePartes.map((p, i) => <div key={i}>{p}</div>)}</div>
        )}
        {qrEnPie && <QrBlock qr={qr} slug={slug} bgHex={bgHex} fgHex={fgHex} />}
      </footer>
    )
  }

  return (
    <footer className="cpdf-sheet__pie">
      <div className="cpdf-pie-grid">
        <div className="cpdf-pie-slot cpdf-pie-slot--izq">
          {qrActivo && qr.posicion === 'pie-izq'
            ? <QrBlock qr={qr} slug={slug} bgHex={bgHex} fgHex={fgHex} />
            : <LogoFila logos={logosPie.izq} />}
        </div>
        <div className="cpdf-pie-slot cpdf-pie-slot--centro">
          {piePartes.length > 0 && (
            <div className="cpdf-pie-texto">
              {piePartes.map((p, i) => <div key={i}>{p}</div>)}
            </div>
          )}
          {qrActivo && qr.posicion === 'pie-centro' && (
            <QrBlock qr={qr} slug={slug} bgHex={bgHex} fgHex={fgHex} />
          )}
          {logosPie.centro.length > 0 && <LogoFila logos={logosPie.centro} />}
        </div>
        <div className="cpdf-pie-slot cpdf-pie-slot--der">
          {qrActivo && qr.posicion === 'pie-der'
            ? <QrBlock qr={qr} slug={slug} bgHex={bgHex} fgHex={fgHex} />
            : <LogoFila logos={logosPie.der} alignEnd />}
        </div>
      </div>
    </footer>
  )
}

function QrBlock({ qr, slug, bgHex, fgHex, ubicacion = 'pie' }) {
  const url = useMemo(() => {
    const base = typeof window !== 'undefined' ? window.location.origin : 'https://cataconjuanjo.com'
    const u = new URL(`/carta/${slug}`, base)
    u.searchParams.set('utm_source', 'carta_pdf')
    u.searchParams.set('utm_medium', 'qr')
    return u.toString()
  }, [slug])

  const tamanoMm = qr?.tamano_mm || 16
  const svg = useQrSvg(url, {
    bg: qr?.color_auto === false ? bgHex : '#ffffff',
    fg: qr?.color_auto === false ? fgHex : '#111111',
    tamanoMm,
  })

  // En el HERO el bloque es columna centrada, ancho = ancho del texto
  // (nowrap). El QR se fija en tamanoMm×tamanoMm. Si el texto
  // personalizado es muy largo (> ~70mm) se permiten 2 líneas con
  // data-wrap=1 (controlado heurísticamente por nº de caracteres).
  // En el pie mantiene el estilo original (6.5pt debajo).
  const esHero = ubicacion === 'hero'
  const clase = `cpdf-qr${esHero ? ' cpdf-qr--hero' : ''}`
  // Estilo: en pie usamos width = tamanoMm (QR cuadrado). En hero
  // dejamos que el bloque se dimensione al texto (width auto); el QR
  // interior recibe width inline para asegurar el tamaño vectorial.
  const styleRoot = esHero ? undefined : { width: `${tamanoMm}mm` }
  const styleQrSvg = esHero
    ? { width: `${tamanoMm}mm`, height: `${tamanoMm}mm` }
    : undefined
  // Heurística: a 6pt y letter-spacing normal, ~14 chars ≈ 30mm. 70mm
  // ≈ 32 chars. Por encima permitimos 2 líneas.
  const wrap = esHero && qr.texto && qr.texto.length > 32 ? '1' : '0'

  return (
    <div className={clase} style={styleRoot}>
      {svg
        ? <span className="cpdf-qr__svg"
            style={styleQrSvg}
            dangerouslySetInnerHTML={{ __html: svg }} />
        : <span className="cpdf-qr__placeholder" />}
      {qr.texto
        ? <div className="cpdf-qr__texto" data-wrap={wrap}>{qr.texto}</div>
        : null}
    </div>
  )
}

// Hook que carga qrcode on-demand y devuelve SVG string.
function useQrSvg(url, { bg = '#ffffff', fg = '#111111', tamanoMm = 18 }) {
  const [svg, setSvg] = useState(null)
  useEffect(() => {
    let cancelado = false
    async function gen() {
      try {
        const QRCode = (await import('qrcode')).default
        const svgString = await QRCode.toString(url, {
          type: 'svg',
          errorCorrectionLevel: 'M',
          margin: 2, // quiet zone ≥ 2 módulos
          color: { dark: fg, light: bg },
          width: tamanoMm * 4, // px, redimensionado por CSS
        })
        if (!cancelado) setSvg(svgString)
      } catch {
        if (!cancelado) setSvg(null)
      }
    }
    gen()
    return () => { cancelado = true }
  }, [url, bg, fg, tamanoMm])
  return svg
}
