'use client'

/**
 * CartaPdfEditor — editor visual compartido de la Carta PDF imprimible.
 *
 * Se usa desde:
 *   - /admin/carta-pdf/[slug]  (consultor; carga datos vía /api/carta-pdf/[slug]/datos
 *                               con sesión admin que salta el check de plan)
 *   - /dashboard/carta-pdf     (dueño del restaurante con editor_carta)
 *
 * Props:
 *   - slug: string          slug del restaurante (para fetch y para abrir imprimible)
 *   - volverA: { href, label }?  enlace opcional en la cabecera del sidebar
 *
 * El componente:
 *   - Carga restaurante + vinos desde /api/carta-pdf/[slug]/datos (no-store).
 *   - Renderiza la vista previa con <CartaImprimible/>.
 *   - Guarda vía PATCH /api/admin/carta-pdf-config (owner + editor_carta o admin).
 *   - El crédito "Carta Viva × @cataconjuanjo" NO se expone al usuario:
 *     normalizarOpcionesCartaPdf lo fuerza a true y la API borra cualquier
 *     intento de desactivarlo. Es contraprestación del servicio.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../../supabase'
import { CartaImprimible } from '../cartaImprimible/CartaImprimible'
import { CATALOGO_FUENTES, classNameTodasLasVariables } from '../cartaImprimible/fonts.js'
import {
  agruparVinosPorSeccion,
  colorTextoSegunFondo,
  ratioContraste,
  normalizarOpcionesCartaPdf,
  CATALOGO_POSICIONES_LOGO,
  CATALOGO_POSICIONES_QR,
} from '../../lib/cartaPdfUtils'
import { CATALOGO_PLANTILLAS, obtenerPlantilla } from '../../lib/cartaPdfPlantillas.js'
import {
  contrasteConBlanco,
  UMBRAL_CONTRASTE_ACENTO,
  validarHex,
  normalizarHex as normalizarHexColor,
} from '../../lib/cartaPdfColor.js'
import { extraerPaletaDeLogo } from '../../lib/paletaLogo.js'
import '../cartaImprimible/carta-imprimible.css'
import './carta-pdf-editor.css'

const CLASS_FUENTES = classNameTodasLasVariables()

function cpdfShellClassName() {
  return `cpdf-shell ${CLASS_FUENTES}`
}

const DEFAULTS = {
  color_fondo: '#1a1a2e',
  color_acento: '#c9a96e',
  logo_url: '',
  carta_descripcion: '',
  carta_pie_texto: '',
  carta_incluir_bodega_anada: false,
}

const FUENTES_POR_GRUPO = [
  { label: 'Serif clásicas',   grupo: 'serif' },
  { label: 'Sans',             grupo: 'sans' },
  { label: 'Mono / máquina',   grupo: 'mono' },
  { label: 'Manuscrita',       grupo: 'manuscrita' },
]

const POSICIONES_LOGO = Array.from(CATALOGO_POSICIONES_LOGO)
const POSICIONES_QR   = Array.from(CATALOGO_POSICIONES_QR)

export function CartaPdfEditor({ slug, volverA = null }) {
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [status, setStatus] = useState({ kind: '', text: '' })
  const [guardando, setGuardando] = useState(false)
  const [restaurante, setRestaurante] = useState(null)
  const [vinos, setVinos] = useState([])
  const [form, setForm] = useState(DEFAULTS)
  const [opciones, setOpciones] = useState(() => normalizarOpcionesCartaPdf({}))
  const [guardado, setGuardado] = useState({ form: DEFAULTS, opciones: normalizarOpcionesCartaPdf({}) })

  // Estado local de la paleta extraída del logo (no se persiste).
  const [paletaLogo, setPaletaLogo] = useState(null)
  const [extrayendoPaleta, setExtrayendoPaleta] = useState(false)
  const [paletaError, setPaletaError] = useState('')
  // Input hex manual (cadena cruda; la convertimos a opciones.color_acento
  // solo cuando pasa validarHex).
  const [acentoHexInput, setAcentoHexInput] = useState('')

  // ── Carga inicial vía API (owner o admin + editor_carta) ──────────────
  useEffect(() => {
    let cancelado = false
    async function cargar() {
      setCargando(true)
      setError('')
      try {
        const { data: { session } } = await supabase.auth.getSession()
        const token = session?.access_token
        if (!token) throw new Error('Debes iniciar sesión.')
        const resp = await fetch(
          `/api/carta-pdf/${encodeURIComponent(slug)}/datos?_=${Date.now()}`,
          { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' }
        )
        const json = await resp.json().catch(() => ({}))
        if (!resp.ok) {
          if (resp.status === 403) throw new Error(json?.error || 'Tu plan no incluye el editor de carta.')
          if (resp.status === 404) throw new Error('Restaurante no encontrado.')
          throw new Error(json?.error || 'No se pudieron cargar los datos del editor.')
        }
        if (cancelado) return
        const rest = json.restaurante
        const vinosData = json.vinos || []
        setRestaurante(rest)
        setVinos(vinosData)
        const formInicial = {
          color_fondo: rest.color_fondo || DEFAULTS.color_fondo,
          color_acento: rest.color_acento || DEFAULTS.color_acento,
          logo_url: rest.logo_url || '',
          carta_descripcion: rest.carta_descripcion ?? '',
          carta_pie_texto: rest.carta_pie_texto ?? DEFAULTS.carta_pie_texto,
          carta_incluir_bodega_anada: rest.carta_incluir_bodega_anada === true,
        }
        setForm(formInicial)
        const op = normalizarOpcionesCartaPdf(rest.carta_pdf_opciones)
        if (rest.carta_mostrar_copa === true && op.copa_modo === 'no') {
          op.copa_modo = 'junto'
        }
        setOpciones(op)
        setGuardado({ form: formInicial, opciones: op })
        // Prellenar el input hex con el acento efectivo: override del
        // usuario > preset > columna del restaurante.
        const acentoEfectivo = op.color_acento
          || obtenerPlantilla(op.plantilla)?.color_acento
          || formInicial.color_acento || ''
        setAcentoHexInput(acentoEfectivo || '')
      } catch (err) {
        if (!cancelado) setError(err?.message || 'No se pudo cargar la carta.')
      } finally {
        if (!cancelado) setCargando(false)
      }
    }
    cargar()
    return () => { cancelado = true }
  }, [slug])

  // ── Derivados ────────────────────────────────────────────────────────
  const { secciones, total, omitidos } = useMemo(
    () => agruparVinosPorSeccion(vinos), [vinos]
  )
  const vinosConCopa = useMemo(
    () => (vinos || []).filter(v => Number(v.precio_copa) > 0).length,
    [vinos]
  )
  const hayCambios = useMemo(() => {
    return JSON.stringify(form) !== JSON.stringify(guardado.form)
      || JSON.stringify(opciones) !== JSON.stringify(guardado.opciones)
  }, [form, opciones, guardado])
  const colorTexto = useMemo(() => colorTextoSegunFondo(form.color_fondo), [form.color_fondo])
  const contrasteOk = useMemo(() => {
    const r = ratioContraste(form.color_fondo, colorTexto)
    return r === null || r >= 4.5
  }, [form.color_fondo, colorTexto])

  const configPreview = useMemo(() => ({
    color_fondo: form.color_fondo,
    // `color_acento` pasado a CartaImprimible actúa de "legacy fallback":
    // el resolver interno (resolverTemaCarta) solo lo consulta cuando
    // opciones.plantilla === null (modo legacy, compat v1). Si la
    // plantilla está activa, su preset gana.
    color_acento: form.color_acento,
    color_texto: colorTexto,
    carta_descripcion: form.carta_descripcion,
    carta_pie_texto: form.carta_pie_texto,
    carta_incluir_bodega_anada: form.carta_incluir_bodega_anada,
    carta_publica_activa: restaurante?.carta_publica_activa !== false,
    opciones,
  }), [form, colorTexto, opciones, restaurante])

  // Acento efectivo del preview (F1): opciones.color_acento > plantilla >
  // form.color_acento (legacy columna restaurante). Lo inyectamos en
  // document.documentElement para que elementos fuera de .cpdf-sheet
  // (si los hubiera) hereden la paleta correcta mientras se edita.
  const acentoEfectivo = useMemo(() => {
    return opciones.color_acento
      || obtenerPlantilla(opciones.plantilla)?.color_acento
      || form.color_acento || '#c9a96e'
  }, [opciones.color_acento, opciones.plantilla, form.color_acento])

  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty('--cpdf-bg', form.color_fondo)
    root.style.setProperty('--cpdf-fg', colorTexto)
    root.style.setProperty('--cpdf-accent', acentoEfectivo)
    return () => {
      root.style.removeProperty('--cpdf-bg')
      root.style.removeProperty('--cpdf-fg')
      root.style.removeProperty('--cpdf-accent')
    }
  }, [form.color_fondo, acentoEfectivo, colorTexto])

  // ── Mutaciones ───────────────────────────────────────────────────────
  function set(campo, valor) { setForm(prev => ({ ...prev, [campo]: valor })) }
  function setOp(campo, valor) { setOpciones(prev => ({ ...prev, [campo]: valor })) }
  function setOpQr(campo, valor) { setOpciones(prev => ({ ...prev, qr: { ...prev.qr, [campo]: valor } })) }

  function addLogo() {
    if (opciones.logos.length >= 4) return
    setOpciones(prev => ({ ...prev, logos: [...prev.logos, { url: '', posicion: 'cabecera-izq', tamano_mm: 14, opacidad: 100 }] }))
  }
  function removeLogo(i) {
    setOpciones(prev => ({ ...prev, logos: prev.logos.filter((_, idx) => idx !== i) }))
  }
  function moveLogo(i, delta) {
    setOpciones(prev => {
      const next = [...prev.logos]
      const j = i + delta
      if (j < 0 || j >= next.length) return prev
      ;[next[i], next[j]] = [next[j], next[i]]
      return { ...prev, logos: next }
    })
  }
  function setLogo(i, campo, valor) {
    setOpciones(prev => ({
      ...prev,
      logos: prev.logos.map((l, idx) => idx === i ? { ...l, [campo]: valor } : l),
    }))
  }

  // ── Plantilla y paleta ──────────────────────────────────────────────
  function aplicarPlantilla(id) {
    // Elegir una plantilla LIMPIA los overrides locales de fuente y
    // color para que el preset se aplique íntegro. Se puede sobrescribir
    // campo a campo después. "Restaurar plantilla" hace lo mismo.
    setOpciones(prev => ({
      ...prev,
      plantilla: id,
      color_acento: null,
      color_texto_secundario: null,
      fuente_titulo: 'actual',
      fuente_cuerpo: 'actual',
    }))
    setAcentoHexInput('')
  }

  function restaurarPlantilla() {
    if (!opciones.plantilla) return
    aplicarPlantilla(opciones.plantilla)
    setStatus({ kind: 'ok', text: 'Plantilla restaurada. Cambios por guardar.' })
    setTimeout(() => setStatus({ kind: '', text: '' }), 3000)
  }

  function cambiarAcento(hex) {
    const limpio = normalizarHexColor(hex)
    if (!limpio) return // mantiene el actual si no es hex válido
    setOpciones(prev => ({ ...prev, color_acento: limpio }))
    setAcentoHexInput(limpio)
  }

  async function usarPaletaDelLogo() {
    const url = form.logo_url || restaurante?.logo_url || ''
    if (!url) {
      setPaletaError('Añade primero la URL del logo del restaurante.')
      setPaletaLogo(null)
      return
    }
    setExtrayendoPaleta(true)
    setPaletaError('')
    try {
      const muestras = await extraerPaletaDeLogo(url)
      setPaletaLogo(muestras)
    } catch (err) {
      const msg = err?.codigo === 'canvas-tainted'
        ? 'No se pudieron leer los colores de este logo, elige uno a mano.'
        : err?.codigo === 'imagen-no-cargada'
          ? 'No se pudo cargar la imagen del logo. Comprueba la URL.'
          : err?.codigo === 'sin-muestras'
            ? 'El logo es sólo blanco/negro/transparente; no hay color que extraer.'
            : 'No se pudo analizar el logo. Elige el acento a mano.'
      setPaletaError(msg)
      setPaletaLogo(null)
    } finally {
      setExtrayendoPaleta(false)
    }
  }

  async function guardar() {
    if (!restaurante?.id) return
    setGuardando(true); setStatus({ kind: '', text: '' })
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const token = session?.access_token
      if (!token) throw new Error('Debes iniciar sesión para guardar.')
      const resp = await fetch('/api/admin/carta-pdf-config', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({
          restaurante_id: restaurante.id,
          color_fondo: form.color_fondo,
          color_acento: form.color_acento,
          logo_url: form.logo_url || null,
          carta_descripcion: form.carta_descripcion,
          carta_incluir_bodega_anada: form.carta_incluir_bodega_anada,
          carta_pie_texto: form.carta_pie_texto,
          carta_pdf_opciones: opciones,
        }),
      })
      const json = await resp.json().catch(() => ({}))
      if (!resp.ok) throw new Error(json?.error || 'No se pudo guardar.')
      setStatus({ kind: 'ok', text: json?.aviso || 'Cambios guardados.' })
      setGuardado({ form, opciones })
    } catch (err) {
      setStatus({ kind: 'error', text: err?.message || 'Error al guardar.' })
    } finally {
      setGuardando(false)
      setTimeout(() => setStatus({ kind: '', text: '' }), 4000)
    }
  }

  function abrirImpresion() {
    if (hayCambios) {
      setStatus({ kind: 'error', text: 'Guarda los cambios primero.' })
      setTimeout(() => setStatus({ kind: '', text: '' }), 4000)
      return
    }
    const url = `/imprimir/carta-pdf/${encodeURIComponent(slug)}?print=1&_=${Date.now()}`
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  // ── Render ──────────────────────────────────────────────────────────
  if (cargando) {
    return <main className={cpdfShellClassName()} data-cpdf-hide-on-print>
      <aside className="cpdf-shell__aside"><p>Cargando…</p></aside>
    </main>
  }
  if (error) {
    return <main className={cpdfShellClassName()} data-cpdf-hide-on-print>
      <aside className="cpdf-shell__aside">
        <h2>No se pudo cargar</h2>
        <p className="cpdf-sub">{error}</p>
        {volverA && <a className="cpdf-shell__back" href={volverA.href}>← {volverA.label}</a>}
      </aside>
    </main>
  }

  const qrPermitido = restaurante?.carta_publica_activa !== false

  return (
    <main className={cpdfShellClassName()} data-cpdf-hide-on-print>
      <aside className="cpdf-shell__aside no-print">
        {volverA && <a className="cpdf-shell__back" href={volverA.href}>← {volverA.label}</a>}
        <h2>Carta imprimible</h2>
        <p className="cpdf-sub">
          <strong>{total}</strong> vinos entran en la carta.
          {omitidos.length > 0 && (
            <> <span className="cpdf-sub-warn">{omitidos.length} sin precio no se imprimen.</span></>
          )}
        </p>

        <details open className="cpdf-panel">
          <summary>Plantilla y colores</summary>
          <p className="cpdf-sub" style={{ fontSize: 11, marginBottom: 8 }}>
            Elige una plantilla. Aplicarla fija fuentes, acento y separador;
            puedes seguir ajustando a mano después (fuente, color). «Restaurar
            plantilla» devuelve a los valores del preset.
          </p>
          <div className="cpdf-plantilla-grid">
            {CATALOGO_PLANTILLAS.map(p => {
              const activo = opciones.plantilla === p.id
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`cpdf-plantilla-card${activo ? ' is-active' : ''}`}
                  onClick={() => aplicarPlantilla(p.id)}
                  aria-pressed={activo}
                  title={p.descripcion}
                >
                  <span className="cpdf-plantilla-card__sw" style={{
                    background: p.color_acento,
                    borderColor: p.color_acento,
                  }} aria-hidden="true" />
                  <span className="cpdf-plantilla-card__label">{p.label}</span>
                </button>
              )
            })}
          </div>
          {opciones.plantilla && (
            <button type="button" className="cpdf-btn cpdf-btn--ghost"
              style={{ marginTop: 6 }} onClick={restaurarPlantilla}>
              Restaurar plantilla
            </button>
          )}

          <div className="cpdf-field" style={{ marginTop: 14 }}>
            <label>Color de acento</label>
            <div className="cpdf-acento-row">
              <input type="color"
                value={opciones.color_acento || (obtenerPlantilla(opciones.plantilla)?.color_acento || '#c9a96e')}
                onChange={e => cambiarAcento(e.target.value)}
                aria-label="Selector de color del acento" />
              <input type="text" placeholder="#RRGGBB" maxLength={7}
                value={acentoHexInput}
                onChange={e => {
                  const v = e.target.value
                  setAcentoHexInput(v)
                  if (validarHex(v)) cambiarAcento(v)
                }}
                aria-label="Hex del acento"
                style={{ flex: '1 1 auto', minWidth: 0 }} />
            </div>
          </div>

          <div className="cpdf-field">
            <button type="button" className="cpdf-btn cpdf-btn--ghost"
              onClick={usarPaletaDelLogo} disabled={extrayendoPaleta}>
              {extrayendoPaleta ? 'Analizando logo…' : 'Colores de mi logo'}
            </button>
            {paletaError && (
              <p className="cpdf-sub cpdf-sub-warn" style={{ fontSize: 11, marginTop: 6 }}>
                {paletaError}
              </p>
            )}
            {paletaLogo && paletaLogo.length > 0 && (
              <div className="cpdf-paleta-logo" aria-label="Paleta extraída del logo">
                {paletaLogo.map((hex, i) => (
                  <button key={`${hex}-${i}`} type="button"
                    className="cpdf-paleta-chip"
                    style={{ background: hex }}
                    title={`${hex} — clic para usar como acento`}
                    onClick={() => cambiarAcento(hex)}>
                    <span className="cpdf-paleta-chip__hex">{hex}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {(() => {
            const acentoActivo = opciones.color_acento
              || (obtenerPlantilla(opciones.plantilla)?.color_acento)
              || form.color_acento || '#c9a96e'
            const c = contrasteConBlanco(acentoActivo)
            if (c !== null && c < UMBRAL_CONTRASTE_ACENTO) {
              return (
                <div className="cpdf-contrast-warn" style={{ marginTop: 8 }}>
                  Contraste del acento {c.toFixed(1)}:1 sobre blanco (umbral {UMBRAL_CONTRASTE_ACENTO}:1).
                  Los filetes usarán tu color; en texto se verá una versión
                  oscurecida automáticamente para que sea legible.
                </div>
              )
            }
            return null
          })()}
        </details>

        <details className="cpdf-panel">
          <summary>Identidad</summary>
          <div className="cpdf-field cpdf-field--row">
            <input id="cpdf-fondo" type="color" value={form.color_fondo}
              onChange={e => set('color_fondo', e.target.value)} />
            <label htmlFor="cpdf-fondo">Color de fondo</label>
          </div>
          {!contrasteOk && (
            <div className="cpdf-contrast-warn">
              Contraste texto/fondo &lt; WCAG AA (4.5:1). Prueba un fondo más oscuro o claro.
            </div>
          )}
          <div className="cpdf-field">
            <label htmlFor="cpdf-desc">Texto de presentación</label>
            <textarea id="cpdf-desc" value={form.carta_descripcion} maxLength={600}
              onChange={e => set('carta_descripcion', e.target.value)} />
          </div>
          <div className="cpdf-field">
            <label htmlFor="cpdf-pie">Pie de página</label>
            <input id="cpdf-pie" type="text" value={form.carta_pie_texto} maxLength={400}
              onChange={e => set('carta_pie_texto', e.target.value)} />
          </div>
        </details>

        <details className="cpdf-panel">
          <summary>Tipografía</summary>
          <div className="cpdf-field">
            <label htmlFor="cpdf-ft">Fuente de títulos (restaurante y secciones)</label>
            <SelectFuente id="cpdf-ft" valor={opciones.fuente_titulo}
              onChange={v => setOp('fuente_titulo', v)} />
          </div>
          <div className="cpdf-field">
            <label htmlFor="cpdf-fc">Fuente del cuerpo (vinos, precios, intro, pie)</label>
            <SelectFuente id="cpdf-fc" valor={opciones.fuente_cuerpo}
              onChange={v => setOp('fuente_cuerpo', v)} soloCuerpo />
          </div>
        </details>

        <details className="cpdf-panel">
          <summary>Logos ({opciones.logos.length}/4)</summary>
          <p className="cpdf-sub" style={{ fontSize: 11 }}>
            Si está vacío, se usa el logo del restaurante (cabecera izquierda).
          </p>
          {opciones.logos.map((l, i) => (
            <fieldset key={i} className="cpdf-logo-fs">
              <legend>Logo {i + 1}</legend>
              <div className="cpdf-field">
                <label>URL</label>
                <input type="url" value={l.url || ''}
                  placeholder="https://… o /ruta/local"
                  onChange={e => setLogo(i, 'url', e.target.value)} />
              </div>
              <div className="cpdf-field">
                <label>Posición</label>
                <select value={l.posicion}
                  onChange={e => setLogo(i, 'posicion', e.target.value)}>
                  {POSICIONES_LOGO.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div className="cpdf-field">
                <label>Tamaño: {l.tamano_mm} mm</label>
                <input type="range" min={8} max={60} step={1} value={l.tamano_mm}
                  onChange={e => setLogo(i, 'tamano_mm', Number(e.target.value))} />
              </div>
              {l.posicion === 'marca-agua' && (
                <div className="cpdf-field">
                  <label>Opacidad: {l.opacidad || 8}%</label>
                  <input type="range" min={5} max={20} step={1} value={l.opacidad || 8}
                    onChange={e => setLogo(i, 'opacidad', Number(e.target.value))} />
                </div>
              )}
              <div className="cpdf-logo-actions">
                <button type="button" onClick={() => moveLogo(i, -1)} disabled={i === 0}>↑</button>
                <button type="button" onClick={() => moveLogo(i, +1)} disabled={i === opciones.logos.length - 1}>↓</button>
                <button type="button" onClick={() => removeLogo(i)}>Quitar</button>
              </div>
            </fieldset>
          ))}
          {opciones.logos.length < 4 && (
            <button type="button" className="cpdf-btn cpdf-btn--ghost" onClick={addLogo}>
              Añadir logo
            </button>
          )}
        </details>

        <details className="cpdf-panel">
          <summary>Orden y agrupación</summary>
          <div className="cpdf-field">
            <label htmlFor="cpdf-orden">Orden dentro de cada sección</label>
            <select id="cpdf-orden" value={opciones.orden_vinos}
              onChange={e => {
                const v = e.target.value
                setOpciones(prev => ({
                  ...prev,
                  orden_vinos: v,
                  subtitulos_region: v === 'region' ? true : prev.subtitulos_region,
                }))
              }}>
              <option value="alfabetico">Alfabético (por nombre)</option>
              <option value="region">Por región / DO</option>
              <option value="precio_asc">Por precio ascendente</option>
              <option value="uva">Por uva</option>
              <option value="anada">Por añada (más nuevas primero)</option>
            </select>
          </div>
          {opciones.orden_vinos === 'region' && (
            <>
              <div className="cpdf-field">
                <label htmlFor="cpdf-ordens">Dentro del grupo</label>
                <select id="cpdf-ordens" value={opciones.orden_secundario}
                  onChange={e => setOp('orden_secundario', e.target.value)}>
                  <option value="precio_asc">Precio ascendente</option>
                  <option value="alfabetico">Alfabético</option>
                </select>
              </div>
              <label className="cpdf-field--check">
                <input type="checkbox" checked={opciones.subtitulos_region}
                  onChange={e => setOp('subtitulos_region', e.target.checked)} />
                Mostrar subtítulo de región
              </label>
            </>
          )}
          <label className="cpdf-field--check">
            <input type="checkbox" checked={form.carta_incluir_bodega_anada}
              onChange={e => set('carta_incluir_bodega_anada', e.target.checked)} />
            Incluir bodega y añada en la 2ª línea
          </label>
        </details>

        <details className="cpdf-panel">
          <summary>Precios y copa</summary>
          <div className="cpdf-field">
            <label htmlFor="cpdf-prec">Formato de precio</label>
            <select id="cpdf-prec" value={opciones.precio_formato}
              onChange={e => setOp('precio_formato', e.target.value)}>
              <option value="con_euro">Con € (24 €)</option>
              <option value="sin_euro">Sin € (24)</option>
            </select>
          </div>
          {opciones.precio_formato === 'sin_euro' && (
            <label className="cpdf-field--check">
              <input type="checkbox" checked={opciones.nota_euros}
                onChange={e => setOp('nota_euros', e.target.checked)} />
              Añadir nota “Precios en euros, IVA incluido”
            </label>
          )}
          <div className="cpdf-field">
            <label htmlFor="cpdf-copa">Precio por copa</label>
            <select
              id="cpdf-copa"
              value={opciones.copa_modo}
              disabled={vinosConCopa === 0}
              onChange={e => setOp('copa_modo', e.target.value)}
            >
              <option value="no">No mostrar</option>
              <option value="junto">Junto al precio de botella</option>
              <option value="seccion">Sección “Por copa” aparte</option>
              <option value="ambos">Ambos (sección + junto)</option>
            </select>
            <p className="cpdf-sub" style={{ fontSize: 11, marginTop: 4 }}>
              {vinosConCopa > 0
                ? <><strong>{vinosConCopa}</strong> vinos con precio por copa.</>
                : <>Ningún vino tiene precio por copa. Añade `precio_copa` a los
                   vinos desde el panel del restaurante para habilitar las
                   opciones de copa.</>}
            </p>
          </div>
          {vinosConCopa > 0 && opciones.copa_modo === 'no' && (
            <div className="cpdf-contrast-warn">
              Esta carta tiene <strong>{vinosConCopa}</strong> vinos por copa;
              actívalos seleccionando una opción distinta de “No mostrar”.
            </div>
          )}
          {opciones.copa_modo === 'ambos' && total > 60 && (
            <div className="cpdf-contrast-warn">
              El modo “Ambos” duplica los vinos (sección + junto): con {total} vinos
              la carta puede necesitar 3+ páginas. Considera “Junto” o activar
              densidad “Compacto extra” en Avanzado.
            </div>
          )}
        </details>

        <details className="cpdf-panel">
          <summary>QR a la carta digital</summary>
          {!qrPermitido && (
            <div className="cpdf-contrast-warn">
              El restaurante no tiene carta pública activa: el QR no se mostrará.
            </div>
          )}
          <label className="cpdf-field--check">
            <input type="checkbox" checked={opciones.qr.activo}
              onChange={e => setOpQr('activo', e.target.checked)} />
            Mostrar QR en el PDF
          </label>
          <div className="cpdf-field">
            <label>Posición</label>
            <select value={opciones.qr.posicion}
              onChange={e => setOpQr('posicion', e.target.value)}>
              {POSICIONES_QR.map(p => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          {String(opciones.qr.posicion || '').startsWith('pie-') && (
            <div className="cpdf-contrast-warn">
              El QR en el pie puede añadir una página en cartas largas.
              Por defecto se recomienda <strong>cabecera-der</strong>,
              que vive en el hero y no consume altura del cuerpo.
            </div>
          )}
          <div className="cpdf-field">
            <label>Tamaño: {opciones.qr.tamano_mm} mm</label>
            <input type="range" min={10} max={40} step={1} value={opciones.qr.tamano_mm}
              onChange={e => setOpQr('tamano_mm', Number(e.target.value))} />
          </div>
          <div className="cpdf-field">
            <label>Texto bajo el QR</label>
            <input type="text" value={opciones.qr.texto} maxLength={140}
              onChange={e => setOpQr('texto', e.target.value)} />
          </div>
        </details>

        <details className="cpdf-panel">
          <summary>Avanzado</summary>
          <p className="cpdf-sub" style={{ fontSize: 11, marginTop: 4 }}>
            El crédito discreto “Carta Viva × @cataconjuanjo” forma parte de
            la contraprestación por el uso de la herramienta y no se puede
            desactivar.
          </p>
          <div className="cpdf-field">
            <label>Densidad</label>
            <select value={opciones.densidad_forzada}
              onChange={e => setOp('densidad_forzada', e.target.value)}>
              <option value="auto">Auto (compacto &gt; 60 vinos; extra &gt; 90)</option>
              <option value="normal">Normal</option>
              <option value="compacto">Compacto</option>
              <option value="compacto-extra">Compacto extra (8pt, hero mínimo)</option>
            </select>
          </div>
        </details>

        <div className="cpdf-actions">
          <button type="button" className="cpdf-btn cpdf-btn--ghost"
            onClick={guardar} disabled={guardando}>
            {guardando ? 'Guardando…' : 'Guardar cambios'}
          </button>
          <button type="button" className="cpdf-btn cpdf-btn--primary"
            onClick={abrirImpresion}
            disabled={hayCambios || guardando}
            title={hayCambios ? 'Guarda los cambios primero' : 'Abre el PDF en una pestaña nueva'}>
            Descargar PDF
          </button>
        </div>
      </aside>

      <div className="cpdf-shell__main">
        <CartaImprimible
          restaurante={restaurante}
          secciones={secciones}
          config={configPreview}
        />
      </div>

      {status.text && (
        <div className={`cpdf-status cpdf-status--${status.kind || 'ok'}`}>
          {status.text}
        </div>
      )}
    </main>
  )
}

function SelectFuente({ id, valor, onChange, soloCuerpo = false }) {
  return (
    <select id={id} value={valor} onChange={e => onChange(e.target.value)}>
      <option value="actual">Actual (sin cambio)</option>
      {FUENTES_POR_GRUPO.map(g => {
        const items = CATALOGO_FUENTES.filter(f => f.grupo === g.grupo
          && (!soloCuerpo || !f.soloTitulo))
        if (items.length === 0) return null
        return (
          <optgroup key={g.grupo} label={g.label}>
            {items.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
          </optgroup>
        )
      })}
    </select>
  )
}

export default CartaPdfEditor
