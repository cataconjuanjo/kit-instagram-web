'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'next/navigation'
import { normalizarTexto as normalizarTextoBase } from '../../lib/textNormalize'
import { consultarMaridaje } from '../../lib/maridajeClient'
import { analizarMaridaje } from '../../lib/maridajeEngine'
import { isLargeFormatWine } from '../../lib/wineFormat'
import { canonicalWineRegion, commercialScopeForWine } from '../../lib/wineRegion'
import { enviarAprobacionPreview } from '../../lib/previewApprovalClient'
import { cargarRestaurantePublico, evaluarRespuestaRestaurantePublico } from '../../lib/publicRestaurantClient'
import { supabase } from '../../supabase'
import { leerAtribucionPublica } from '../../lib/publicAttribution'
import { reportarErrorCliente, slugDesdeRuta } from '../../lib/publicClientHelpers'
import { estadoCartaPublica } from '../../lib/publicRouteState'
import { enviarEstadisticas } from '../../lib/statsClient'
import { alternarVinoComparador } from '../../lib/wineComparator'
import { esRestauranteDemo } from '../../lib/demoRestaurants'
import { WINE_TYPE_COLORS, TIPOS_VINO, normalizarTipo as normTipo } from '../../lib/winePresentation'
import RacimoIcon from '../../components/icons/RacimoIcon'
import CopaIcon from '../../components/icons/CopaIcon'
import BotellaIcon from '../../components/icons/BotellaIcon'
import { cargarPerfilesVino } from '../../lib/wineProfileClient'
import { WINE_PROFILE_AXES, WINE_PROFILE_LABELS } from '../../lib/wineProfileRadar'
import { limpiarMarcadorPerfiles } from '../../lib/wineProfileTags'
import { formatoMoneda } from '../../lib/formatoEs'
import PublicStateScreen from '../../components/PublicStateScreen'
import WineProfileRadarChart from '../../components/WineProfileRadarChart'
import DuelCartaView from './DuelCartaView'
import styles from './carta.module.css'
import dynamic from 'next/dynamic'
import GarantiaContraste from './GarantiaContraste'
import { useCromoNavegador } from './cromoNavegador'

// Rama opcional "diseño PDF" (ver CartaDisenoPdf.js). Solo se descarga y
// monta si la API devuelve restaurante.diseno_pdf_digital === true (flag de
// entorno + casilla del restaurante). Si el chunk no carga, se vuelve a la
// carta de siempre.
function FalloCargaDisenoPdf({ onFallo }) {
  useEffect(() => { onFallo?.() }, [onFallo])
  return null
}
// Tema ON persistente: primer hijo de la raíz en TODAS las vistas (Carta,
// ¿Qué pido?, ficha y comparador) para que React lo conserve al cambiar de
// vista y solo se retire al desmontar la carta.
const TemaDisenoPdf = dynamic(() => import('./CartaDisenoPdf').then(m => m.TemaDisenoPdf).catch(() => FalloCargaDisenoPdf), { ssr: false, loading: () => null })
const CabeceraDisenoPdf = dynamic(() => import('./CartaDisenoPdf').then(m => m.CabeceraDisenoPdf).catch(() => FalloCargaDisenoPdf), { ssr: false, loading: () => null })
const ListadoDisenoPdf = dynamic(() => import('./CartaDisenoPdf').then(m => m.ListadoDisenoPdf).catch(() => FalloCargaDisenoPdf), { ssr: false, loading: () => null })
// Cabecera "banda" en la carta estándar (flag CARTA_CABECERA_NUEVA): solo se
// descarga si la API marca restaurante.cabecera_nueva === true.
const CabeceraBandaEstandar = dynamic(() => import('./CabeceraBanda').then(m => m.CabeceraBandaEstandar).catch(() => FalloCargaDisenoPdf), { ssr: false, loading: () => null })
const PieDisenoPdf = dynamic(() => import('./CartaDisenoPdf').then(m => m.PieDisenoPdf).catch(() => FalloCargaDisenoPdf), { ssr: false, loading: () => null })

const FONT_MAP = {
  serif:     { family: 'Georgia, serif',                       googleFont: null },
  sans:      { family: 'system-ui, sans-serif',                googleFont: null },
  condensed: { family: '"Barlow Condensed", sans-serif',       googleFont: 'Barlow+Condensed:wght@400;600;700;800' },
  display:   { family: '"Playfair Display", serif',            googleFont: 'Playfair+Display:wght@400;500;600;700' },
  garamond:  { family: '"Cormorant Garamond", Georgia, serif', googleFont: 'Cormorant+Garamond:wght@400;500;600;700' },
}

const DEFAULT_RESTAURANT_BANNER = '/images/wine-cellar-hero.png'

function cargarGoogleFont(tipografia) {
  const font = FONT_MAP[tipografia]
  if (!font?.googleFont) return
  if (document.querySelector(`link[data-gfont="${tipografia}"]`)) return
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = `https://fonts.googleapis.com/css2?family=${font.googleFont}&display=swap`
  link.setAttribute('data-gfont', tipografia)
  document.head.appendChild(link)
}

function PreviewModeBanner({ styles, approved = false, approving = false, error = '', onApprove }) {
  const [formOpen, setFormOpen] = useState(false)
  const [approvalForm, setApprovalForm] = useState({ reviewer_name: '', reviewer_email: '', note: '' })

  function updateApprovalField(field, value) {
    setApprovalForm(prev => ({ ...prev, [field]: value }))
  }

  function submitApproval(event) {
    event.preventDefault()
    onApprove?.(approvalForm)
  }

  return (
    <div className={`${styles.previewModeBar} ${formOpen ? styles.previewModeBarOpen : ''}`} role="status">
      <div>
        <strong>{approved ? 'Preview aprobada' : 'Vista previa privada'}</strong>
        <span>
          {approved
            ? 'La revisión ha quedado registrada. Ya se puede publicar desde el dashboard.'
            : 'No es una carta publicada. Revisa contenido, precios y enlaces antes de compartir el QR real.'}
        </span>
        {error && <small>{error}</small>}
      </div>
      {onApprove && !formOpen && (
        <button type="button" onClick={() => setFormOpen(true)} disabled={approving || approved}>
          {approving ? 'Registrando...' : approved ? 'Aprobada' : 'Aprobar preview'}
        </button>
      )}
      {onApprove && formOpen && !approved && (
        <form className={styles.previewApprovalForm} onSubmit={submitApproval}>
          <input
            type="text"
            aria-label="Nombre de quien aprueba la preview"
            value={approvalForm.reviewer_name}
            onChange={event => updateApprovalField('reviewer_name', event.target.value)}
            placeholder="Nombre, cargo o equipo"
            maxLength={120}
            autoComplete="name"
          />
          <input
            type="email"
            aria-label="Email de quien aprueba la preview"
            value={approvalForm.reviewer_email}
            onChange={event => updateApprovalField('reviewer_email', event.target.value)}
            placeholder="Email opcional"
            maxLength={180}
            autoComplete="email"
          />
          <textarea
            aria-label="Nota de aprobacion de la preview"
            value={approvalForm.note}
            onChange={event => updateApprovalField('note', event.target.value)}
            placeholder="Nota opcional"
            maxLength={800}
            rows={2}
          />
          <div>
            <button type="submit" disabled={approving}>
              {approving ? 'Registrando...' : 'Confirmar aprobación'}
            </button>
            <button type="button" onClick={() => setFormOpen(false)} disabled={approving}>
              Cancelar
            </button>
          </div>
        </form>
      )}
    </div>
  )
}

function ExperienceSignal({ experiencia }) {
  if (!experiencia) return null
  return (
    <div className={styles.experienceSignal}>
      <span>{experiencia.badge}</span>
      <strong>{experiencia.headline}</strong>
      <p>{experiencia.text}</p>
    </div>
  )
}

const t = {
  es: {
    cargando: 'CARGANDO',
    noEncontrado: 'Carta no encontrada.',
    noEncontradoTexto: 'Comprueba que el QR o el enlace sea el último. Si estás en una mesa, pide al equipo que lo revise.',
    errorCargaTitulo: 'No hemos podido cargar la carta.',
    errorCargaTexto: 'Revisa la conexión o vuelve a intentarlo en unos segundos.',
    reintentar: 'Reintentar',
    volverCartaViva: 'Volver a Carta Viva',
    cartaNoDisponible: 'Carta no disponible temporalmente.',
    cartaNoDisponibleTexto: 'El restaurante está revisando su carta. Vuelve a intentarlo más tarde o pide al equipo el enlace actualizado.',
    cartaRevisionTitulo: 'Carta en revisión.',
    cartaRevisionTexto: 'El restaurante está ajustando su carta antes de volver a publicarla. Puedes reintentarlo en unos segundos.',
    referencias: 'referencias',
    vistaReferencias: 'Referencias',
    vistaEtiquetas: 'Etiquetas',
    carta: 'Carta',
    sommelier: '¿Qué pido?',
    sommelierHint: 'Vino para tu plato',
    buscar: 'Buscar vino, bodega, uva o D.O...',
    filtros: 'Filtros',
    todos: 'Todos',
    precioMaximo: 'Precio máximo',
    sinLimite: 'Sin límite',
    soloInternacionales: 'Solo internacionales',
    limpiarFiltros: 'Limpiar filtros',
    sinResultados: 'Sin resultados para esta búsqueda.',
    seleccionEspecial: 'Selección Juanjo',
    seleccionCoravin: 'Selección Coravin',
    seleccionCoravinSub: 'Botellas premium servidas por copa',
    fichaVino: 'Ficha del vino',
    region: 'Región',
    uva: 'Uva / blend',
    anada: 'Añada',
    copa: 'Copa',
    botella: 'Botella',
    precio: 'Precio',
    notasCata: 'Notas de cata',
    cuandoPedir: 'Cuándo pedir este vino',
    quePedir: '¿Qué vas a pedir?',
    seleccionaPlatos: 'Selecciona tus platos y afinamos una recomendación de vino.',
    avisoIa: 'Recomendación asistida por IA con la carta real del restaurante. El equipo puede confirmar disponibilidad, precio y alérgenos.',
    avisoIaResultado: 'Recomendación generada con IA y la carta real del restaurante. Consulta disponibilidad y alérgenos con el equipo.',
    vinoManda: 'Ya tengo vino',
    vinoMandaSub: 'Elige el vino que quieres beber y te decimos qué platos pedir.',
    buscarVino: 'Buscar vino...',
    eligeVino: 'Elige un vino de la carta',
    vinoElegido: 'Vino elegido',
    platosParaVino: 'Platos para este vino',
    buscarPlato: 'Buscar plato...',
    sinPlatos: 'No hay platos con esa búsqueda.',
    tuSeleccion: 'Tu selección',
    comoQuieres: '¿Cómo quieres el vino?',
    unaBotella: 'Una botella',
    paraMesa: 'Para toda la mesa',
    porCopas: 'Por copas',
    porPlato: 'Una por plato',
    variosOrden: 'Varios en orden',
    sucesionCopas: 'Copa a copa',
    arcoPlato: 'Una copa distinta por plato',
    recomendame: 'Recomiéndame',
    porPlatos: 'Por platos',
    duelo: 'Comparar dos vinos',
    dueloSub: 'Solo etiquetas. Sin nombres ni precios.',
    dueloEmpezar: 'Empezar duelo →',
    dueloHint: 'Toca la que más te llame',
    dueloRonda: (r, t) => `Ronda ${r} de ${t}`,
    dueloGano: (v, t) => `Ganó ${v} de ${t} duelos`,
    yaTengo: 'Ya tengo mi vino',
    quizSubtitulo: '4 preguntas · 3 vinos',
    quizQ1: '¿Qué tipo de vino?',
    quizQ2: '¿Cómo lo quieres?',
    quizQ3: '¿Con qué lo tomas?',
    quizQ4: '¿Hasta cuánto por botella?',
    quizEmpezar: 'Empezar de nuevo',
    quizAtras: '← Atrás',
    pedirRecomendacion: 'Pedir recomendación',
    consultando: 'Consultando...',
    nuevaConsulta: 'Nueva consulta',
    consultaLibrePlaceholder: 'Opcional: ¿alguna preferencia? Ej: sin vinos con mucha madera, algo diferente...',
    comparar: 'Comparar',
    vinoSingular: 'vino',
    vinosPlural: 'vinos',
    añadirOtroVino: 'Añade otro vino para comparar',
    vinosSeleccionados: 'vinos · Comparar',
    cerrarComparador: 'Cerrar comparador',
    añadirComparador: 'Añadir a comparador',
    quitarComparador: 'Quitar',
    maxComparador: 'Máximo 4 vinos',
    tipoLabel: { tinto: 'Tinto', blanco: 'Blanco', rosado: 'Rosado', espumoso: 'Espumoso', generoso: 'Generoso', dulce: 'Dulce', naranja: 'Naranja', sin_alcohol: 'Sin alcohol', sidra: 'Sidra' },
    tipoPlural: { tinto: 'Tintos', blanco: 'Blancos', rosado: 'Rosados', espumoso: 'Espumosos', generoso: 'Generosos', dulce: 'Dulces', naranja: 'Naranjas', sin_alcohol: 'Sin alcohol', sidra: 'Sidras' },
    btl: 'btl',
  },
  en: {
    cargando: 'LOADING',
    noEncontrado: 'Wine list not found.',
    noEncontradoTexto: 'Check that the QR code or link is the latest one. If you are at a table, ask the team to review it.',
    errorCargaTitulo: 'We could not load the wine list.',
    errorCargaTexto: 'Check the connection or try again in a few seconds.',
    reintentar: 'Try again',
    volverCartaViva: 'Back to Carta Viva',
    cartaNoDisponible: 'Wine list temporarily unavailable.',
    cartaNoDisponibleTexto: 'The restaurant is reviewing its wine list. Try again later or ask the team for the updated link.',
    cartaRevisionTitulo: 'Wine list under review.',
    cartaRevisionTexto: 'The restaurant is adjusting its wine list before publishing it again. You can try again in a few seconds.',
    referencias: 'wines',
    vistaReferencias: 'References',
    vistaEtiquetas: 'Labels',
    carta: 'Wine list',
    sommelier: 'What to drink?',
    sommelierHint: 'Wine for your dish',
    buscar: 'Search wine, winery, grape or region...',
    filtros: 'Filters',
    todos: 'All',
    precioMaximo: 'Maximum price',
    sinLimite: 'No limit',
    soloInternacionales: 'International only',
    limpiarFiltros: 'Clear filters',
    sinResultados: 'No results for this search.',
    seleccionEspecial: 'Special selection',
    seleccionCoravin: 'Coravin selection',
    seleccionCoravinSub: 'Premium bottles served by the glass',
    fichaVino: 'Wine details',
    region: 'Region',
    uva: 'Grape / blend',
    anada: 'Vintage',
    copa: 'Glass',
    botella: 'Bottle',
    precio: 'Price',
    notasCata: 'Tasting notes',
    cuandoPedir: 'When to order this wine',
    quePedir: 'What are you having?',
    seleccionaPlatos: 'Select your dishes and we will refine one wine recommendation.',
    avisoIa: 'AI-assisted recommendation using the restaurant wine list. The team can confirm availability, price and allergens.',
    avisoIaResultado: 'Recommendation generated with AI and the restaurant wine list. Check availability and allergens with the team.',
    vinoManda: 'I have a wine',
    vinoMandaSub: 'Choose the wine you want to drink and we will suggest what to order.',
    buscarVino: 'Search wine...',
    eligeVino: 'Choose a wine from the list',
    vinoElegido: 'Chosen wine',
    platosParaVino: 'Dishes for this wine',
    buscarPlato: 'Search dish...',
    sinPlatos: 'No dishes found for this search.',
    tuSeleccion: 'Your selection',
    comoQuieres: 'How would you like the wine?',
    unaBotella: 'One bottle',
    paraMesa: 'For the whole table',
    porCopas: 'By the glass',
    porPlato: 'One per dish',
    variosOrden: 'Several in order',
    sucesionCopas: 'Glass by glass',
    arcoPlato: 'A different glass per dish',
    recomendame: 'Recommend me',
    porPlatos: 'By dish',
    duelo: 'Compare two wines',
    dueloSub: 'Labels only. No names or prices.',
    dueloEmpezar: 'Start duel →',
    dueloHint: 'Tap the one you prefer',
    dueloRonda: (r, t) => `Round ${r} of ${t}`,
    dueloGano: (v, t) => `Won ${v} of ${t}`,
    yaTengo: 'I already have my wine',
    quizSubtitulo: '4 questions · 3 wines',
    quizQ1: 'What type of wine?',
    quizQ2: 'How do you like it?',
    quizQ3: 'What are you having?',
    quizQ4: 'Budget per bottle?',
    quizEmpezar: 'Start over',
    quizAtras: '← Back',
    pedirRecomendacion: 'Get recommendation',
    consultando: 'Consulting...',
    nuevaConsulta: 'New query',
    consultaLibrePlaceholder: 'Optional: any preference? E.g. no heavy oak, something unusual...',
    comparar: 'Compare',
    vinoSingular: 'wine',
    vinosPlural: 'wines',
    añadirOtroVino: 'Add another wine to compare',
    vinosSeleccionados: 'wines · Compare',
    cerrarComparador: 'Close comparator',
    añadirComparador: 'Add to compare',
    quitarComparador: 'Remove',
    maxComparador: 'Maximum 4 wines',
    tipoLabel: { tinto: 'Red', blanco: 'White', rosado: 'Rosé', espumoso: 'Sparkling', generoso: 'Fortified', dulce: 'Sweet', naranja: 'Orange', sin_alcohol: 'Non-alcoholic', sidra: 'Cider' },
    tipoPlural: { tinto: 'Reds', blanco: 'Whites', rosado: 'Rosés', espumoso: 'Sparkling', generoso: 'Fortified', dulce: 'Sweet', naranja: 'Orange', sin_alcohol: 'Non-alcoholic', sidra: 'Ciders' },
    btl: 'btl',
  }
}

const RESTAURANTE_PREFIX = '[RESTAURANTE] '
const esSugerenciaRestaurante = item => String(item.nota_personal || '').startsWith(RESTAURANTE_PREFIX)
const limpiarNotaSeleccion = nota => String(nota || '').replace(RESTAURANTE_PREFIX, '')
const precioValido = valor => Number(valor) > 0
const _formatPrecio = (valor, decimalesMax) => Number(valor || 0).toLocaleString('es-ES', { minimumFractionDigits: 0, maximumFractionDigits: decimalesMax })
const precioCartaSeguro = (valor, formatter) => precioValido(valor) ? formatter(valor) : ''


function textoVinoOrden(vino = {}) {
  return `${vino.nombre || ''} ${vino.bodega || ''} ${vino.tipo || ''} ${vino.region || ''} ${vino.uva || ''} ${limpiarMarcadorPerfiles(vino.notas_cata || '')}`
}

function nombreVinoCarta(vino = {}) {
  return String(vino.nombre || '')
    .replace(/\b(MAGNUM|Jeroboam)(?=[A-ZÁÉÍÓÚÑ])/g, '$1 ')
    .replace(/([a-záéíóúñ])(?=(Bodegas|Domaine|Château|Chateau|Maison|Viña|Vina|Celler|Clos|Pago|Tempos|Marqués|Marques|Mestres|Jacquesson|Albamar|Fulcro|Zárate|Zarate|Rafael|Artuke|Frontonio|Sierra|CVNE|Antídoto|Antidoto|Bollinger|Bérêche|Bereche|Moët|Moet|Louis|Valette|Dard|Mas|Teso|Bruno)\b)/g, '$1 ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

function aniadaEnNombre(nombre, anada) {
  if (!nombre || !anada) return false
  return new RegExp(`\\b${String(anada)}\\b`).test(String(nombre))
}

function normUvas(uva) {
  if (!uva) return uva
  return uva.split(/[,;]/).map(u => u.trim()).filter(Boolean).join(', ')
}

function activarConTeclado(event, accion) {
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  accion()
}

function vinosDeRespuesta(texto, vinosArr) {
  if (!texto?.trim() || !vinosArr?.length) return []
  const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  const limpiarPrefijo = l => String(l).trim().replace(/^(?:[-*•]\s*|\d+[.)]\s*)/, '')
  const usados = new Set()
  const resultado = []
  const parrafos = texto.split(/\n+/).map(p => p.trim()).filter(Boolean)
  for (const parrafo of parrafos) {
    const limpio = limpiarPrefijo(parrafo)
    const limpioNorm = norm(limpio)
    const encontrado = vinosArr.find(v => {
      if (usados.has(v.id)) return false
      const nombre = norm(v.nombre || '')
      if (nombre.length < 4 || !limpioNorm.startsWith(nombre)) return false
      return /^[\s—–\-:]/.test(limpioNorm.slice(nombre.length))
    })
    if (encontrado) {
      const argumento = limpio.slice(encontrado.nombre.length).replace(/^[\s—–\-:]+/, '').trim()
      resultado.push({ vino: encontrado, argumento })
      usados.add(encontrado.id)
      if (resultado.length >= 3) break
    }
  }
  return resultado
}

function perfilesTextoVino(vino = {}) {
  const perfiles = Array.isArray(vino.perfiles_maridaje) ? vino.perfiles_maridaje : []
  const notas = normalizarTextoBase(`${perfiles.join(' ')} ${limpiarMarcadorPerfiles(vino.notas_cata || '')}`)
  return { perfiles, notas }
}

function tienePerfilVino(vino, terminos = []) {
  const { perfiles, notas } = perfilesTextoVino(vino)
  return terminos.some(termino => perfiles.includes(termino) || notas.includes(normalizarTextoBase(termino)))
}

function crearUsoContextualVino(vino = {}, { idioma = 'es', platos = [], precioBotellaCarta } = {}) {
  const esEn = idioma === 'en'
  const tipo = String(vino.tipo || '').toLowerCase()
  const precioBotella = Number(vino.precio_botella)
  const tieneCopa = Number(vino.precio_copa) > 0
  const nombresPlatos = (platos || []).map(plato => plato?.nombre).filter(Boolean).slice(0, 2)
  const contextoPlatos = nombresPlatos.length
    ? esEn
      ? `With ${nombresPlatos.join(' + ')}, use it as a practical table option rather than as an encyclopedic wine choice.`
      : `Con ${nombresPlatos.join(' + ')}, funciona como opción práctica de mesa más que como ficha enciclopédica.`
    : ''

  let momento = esEn
    ? 'Order it when you want a reliable bottle for the table.'
    : 'Pídelo cuando quieras una botella fiable para la mesa.'
  if (tipo === 'espumoso') {
    momento = esEn
      ? 'Order it when the table needs freshness, rhythm and an easy first glass.'
      : 'Pídelo cuando la mesa necesite frescura, ritmo y una primera copa fácil.'
  } else if (tipo === 'generoso') {
    momento = esEn
      ? 'Order it when salt, fried food, cured flavours or snacks are leading the table.'
      : 'Pídelo cuando manden la sal, la fritura, los curados o el aperitivo.'
  } else if (tipo === 'dulce') {
    momento = esEn
      ? 'Order it for dessert, blue cheese or a short final glass.'
      : 'Pídelo para postre, queso azul o una copa final corta.'
  } else if (tipo === 'blanco' || tipo === 'rosado' || tienePerfilVino(vino, ['fresco', 'alta acidez', 'salino', 'mineral', 'floral'])) {
    momento = esEn
      ? 'Order it when the food asks for freshness and a clean finish.'
      : 'Pídelo cuando la comida pida frescura y un final limpio.'
  } else if (tipo === 'tinto' && tienePerfilVino(vino, ['madera', 'tostado', 'fruta madura', 'con cuerpo'])) {
    momento = esEn
      ? 'Order it when the table moves toward grilled, roasted or deeper flavours.'
      : 'Pídelo cuando la mesa vaya hacia brasa, asados o sabores más profundos.'
  } else if (tipo === 'tinto') {
    momento = esEn
      ? 'Order it when you want a red that can accompany the table without overcomplicating the choice.'
      : 'Pídelo cuando quieras un tinto que acompañe la mesa sin complicar la decisión.'
  }

  const formato = tieneCopa
    ? esEn
      ? `It also works by the glass, so it is useful if only part of the table wants this style.`
      : `También funciona por copa, útil si solo una parte de la mesa busca este estilo.`
    : precioBotella
      ? esEn
        ? `As a bottle, it sits at ${precioBotellaCarta?.(precioBotella) || `${precioBotella} EUR`}, so it is best chosen with the whole table in mind.`
        : `Como botella está en ${precioBotellaCarta?.(precioBotella) || `${precioBotella} EUR`}, así que conviene pensarlo para el conjunto de la mesa.`
      : ''

  const perfil = [
    tienePerfilVino(vino, ['fresco', 'alta acidez']) ? (esEn ? 'freshness' : 'frescura') : '',
    tienePerfilVino(vino, ['salino', 'mineral']) ? (esEn ? 'a saline line' : 'un punto salino') : '',
    tienePerfilVino(vino, ['floral']) ? (esEn ? 'a floral lift' : 'un lado floral') : '',
    tienePerfilVino(vino, ['tanino amable']) ? (esEn ? 'soft tannin' : 'tanino amable') : '',
    tienePerfilVino(vino, ['madera', 'tostado']) ? (esEn ? 'a discreet oak note' : 'un toque de madera') : '',
    tienePerfilVino(vino, ['dulce']) ? (esEn ? 'sweetness' : 'dulzor') : '',
  ].filter(Boolean).slice(0, 2)

  const aporta = perfil.length
    ? esEn
      ? `At the table it brings ${perfil.join(' and ')}, without needing a technical explanation.`
      : `En mesa aporta ${perfil.join(' y ')}, sin necesitar una explicación técnica.`
    : esEn
      ? 'It is easiest to explain from its style, price and place on the list.'
      : 'Se defiende mejor desde su estilo, precio y lugar dentro de la carta.'

  return [contextoPlatos, momento, aporta, formato].filter(Boolean)
}

function textoPlatoParaMaridaje(plato = {}) {
  return [
    plato.nombre,
    plato.categoria,
    Number(plato.precio) > 0 ? `(${plato.precio} EUR)` : '',
  ].filter(Boolean).join(' ')
}

function motivoPlatoParaVino(resultado, idioma = 'es') {
  const motivo = String(resultado?.motivo || '').replace(/\s+/g, ' ').trim()
  if (!motivo) return idioma === 'en' ? 'Good fit for this wine style.' : 'Buen encaje para el estilo del vino.'
  const frase = motivo.charAt(0).toUpperCase() + motivo.slice(1)
  return frase.length > 118 ? `${frase.slice(0, 115).trim()}...` : frase
}

function tipoVinoSimple(vino = {}) {
  return String(vino.tipo || '').toLowerCase()
}

function textoPlatoNormalizado(plato = {}) {
  return normalizarTextoBase([
    plato.nombre,
    plato.categoria,
    plato.descripcion,
    JSON.stringify(plato.familias_aromaticas || {}),
  ].filter(Boolean).join(' '))
}

function rasgosPlatoContextual(plato = {}) {
  const texto = textoPlatoNormalizado(plato)
  return {
    carneRoja: ['ternera', 'solomillo de ternera', 'vaca', 'buey', 'entrecot', 'chuleton'].some(t => texto.includes(t)),
    solomillo: ['solomillo'].some(t => texto.includes(t)),
    albondiga: ['albondiga', 'hamburgues', 'hamburguesa'].some(t => texto.includes(t)),
    entrecot: ['entrecot', 'chuleton', 'buey'].some(t => texto.includes(t)),
    cerdoIberico: ['iberico', 'presa', 'pluma', 'secreto', 'solomillo iberico'].some(t => texto.includes(t)),
    brasa: ['brasa', 'parrilla', 'asado', 'asada', 'ahumado', 'humo'].some(t => texto.includes(t)),
    guiso: ['guiso', 'guisado', 'estofado', 'carrillera', 'rabo', 'meloso'].some(t => texto.includes(t)),
    fritura: ['frito', 'frita', 'fritura', 'croqueta', 'buñuelo', 'calamar'].some(t => texto.includes(t)),
    marino: ['atun', 'atún', 'pescado', 'marisco', 'gamba', 'langostino', 'bacalao', 'lubina', 'boqueron', 'anchoa'].some(t => texto.includes(t)),
    grasoSalino: ['atun en manteca', 'manteca', 'jamon', 'jamón', 'anchoa', 'salazon', 'salazón', 'curado'].some(t => texto.includes(t)),
    vegetal: ['ensalada', 'tomate', 'verdura', 'berenjena', 'alcachofa', 'esparrago', 'espárrago'].some(t => texto.includes(t)),
    queso: ['queso', 'torta', 'payoyo'].some(t => texto.includes(t)),
    postre: ['postre', 'tarta', 'chocolate', 'helado', 'torrija', 'dulce'].some(t => texto.includes(t)),
    arrozPasta: ['arroz', 'risotto', 'pasta', 'fideo'].some(t => texto.includes(t)),
  }
}

function puntuarPlatoParaFicha(vino = {}, plato = {}) {
  const tipo = tipoVinoSimple(vino)
  const rasgos = rasgosPlatoContextual(plato)
  const textoVino = perfilesTextoVino(vino).notas
  const tintoConCuerpo = tipo === 'tinto' && (
    tienePerfilVino(vino, ['con cuerpo', 'madera', 'tostado', 'fruta madura']) ||
    ['ribera', 'rioja', 'toro', 'jumilla', 'monastrell', 'tempranillo', 'syrah'].some(t => textoVino.includes(t))
  )
  const tintoAmable = tipo === 'tinto' && (
    tienePerfilVino(vino, ['tanino amable', 'fresco', 'floral']) ||
    ['garnacha', 'pinot', 'mencia', 'mencía'].some(t => textoVino.includes(t))
  )
  let score = 0

  if (tipo === 'tinto') {
    if (rasgos.carneRoja) score += tintoConCuerpo ? 34 : 20
    if (rasgos.cerdoIberico) score += tintoAmable ? 28 : 22
    if (rasgos.brasa) score += tintoConCuerpo ? 18 : 8
    if (rasgos.guiso) score += 18
    if (rasgos.arrozPasta) score += tintoAmable ? 10 : 4
    if (rasgos.queso) score += tintoAmable ? 6 : -18
    if (rasgos.marino && !rasgos.grasoSalino && !rasgos.brasa) score -= 32
    if (rasgos.fritura) score -= 26
    if (rasgos.vegetal && !rasgos.brasa) score -= 12
    if (rasgos.postre) score -= 45
  } else if (tipo === 'blanco' || tipo === 'rosado' || tipo === 'naranja') {
    if (rasgos.marino) score += 28
    if (rasgos.fritura) score += 20
    if (rasgos.vegetal) score += 18
    if (rasgos.arrozPasta) score += 14
    if (rasgos.queso) score += 10
    if (rasgos.carneRoja && rasgos.brasa) score -= 22
  } else if (tipo === 'espumoso') {
    if (rasgos.fritura) score += 30
    if (rasgos.marino) score += 22
    if (rasgos.grasoSalino) score += 20
    if (rasgos.vegetal) score += 10
    if (rasgos.postre && !tienePerfilVino(vino, ['dulce'])) score -= 16
  } else if (tipo === 'generoso') {
    if (rasgos.grasoSalino) score += 30
    if (rasgos.fritura) score += 26
    if (rasgos.queso) score += 18
    if (rasgos.marino) score += 14
    if (rasgos.carneRoja && rasgos.brasa) score -= 18
  } else if (tipo === 'dulce') {
    if (rasgos.postre) score += 32
    if (rasgos.queso) score += 24
    if (!rasgos.postre && !rasgos.queso) score -= 34
  }

  return score
}

function motivoPlatoContextual(plato = {}, vino = {}, idioma = 'es') {
  const esEn = idioma === 'en'
  const tipo = tipoVinoSimple(vino)
  const rasgos = rasgosPlatoContextual(plato)
  if (tipo === 'tinto' && rasgos.solomillo) return esEn ? 'The fine fat of the sirloin tames the tannin and stretches the finish.' : 'La grasa fina del solomillo doma el tanino y alarga el final.'
  if (tipo === 'tinto' && rasgos.albondiga) return esEn ? 'The juicy mince and spices give the red fruit something solid to rest on.' : 'La carne picada y las especias dan al tinto un sustrato sabroso donde apoyarse.'
  if (tipo === 'tinto' && rasgos.entrecot) return esEn ? 'The crust and marbling call for a red with enough backbone to hold up.' : 'La costra y el marmoleo piden un tinto con estructura que no se desdibuje.'
  if (tipo === 'tinto' && rasgos.carneRoja) return esEn ? 'The red meat softens the tannin and lets the wine show its depth.' : 'La carne roja suaviza el tanino y abre la profundidad del tinto.'
  if (tipo === 'tinto' && rasgos.cerdoIberico) return esEn ? 'Iberian fat and fruit in the wine create a long, almost seamless finish.' : 'La grasa ibérica y la fruta del vino crean un final largo y casi sin fisuras.'
  if (tipo === 'tinto' && rasgos.brasa) return esEn ? 'Char and smoke connect with the dark, earthy register of this wine.' : 'El ahumado y la brasa engancha el lado más oscuro y terroso del vino.'
  if (tipo === 'tinto' && rasgos.guiso) return esEn ? 'The slow-cooked sauce and the wine share the same deep, savoury tone.' : 'La salsa del guiso y el vino comparten el mismo tono profundo y sabroso.'
  if ((tipo === 'blanco' || tipo === 'rosado') && rasgos.marino) return esEn ? 'Freshness keeps the seafood side clean and lively.' : 'La frescura del vino mantiene limpio y vivo el lado marino del plato.'
  if ((tipo === 'blanco' || tipo === 'espumoso' || tipo === 'generoso') && rasgos.fritura) return esEn ? 'Acidity or bubbles cut through the fried texture between bites.' : 'La acidez o la burbuja limpian la fritura entre bocado y bocado.'
  if (tipo === 'generoso' && rasgos.grasoSalino) return esEn ? 'Its dry saline profile handles salt, fat and cured flavours without blinking.' : 'Su perfil seco y salino aguanta sal, grasa y curados sin inmutarse.'
  if (tipo === 'dulce' && rasgos.postre) return esEn ? 'Sweetness in the wine keeps the dessert from turning the palate sharp.' : 'El dulzor del vino evita que el postre afine el paladar de forma brusca.'
  if (rasgos.queso) return esEn ? 'Enough texture and acidity for cheese without making the pairing feel heavy.' : 'Textura y acidez suficientes para el queso sin que el conjunto se haga pesado.'
  return esEn ? 'One of the cleaner matches for this wine on the menu.' : 'Uno de los encajes más limpios para este vino dentro de la carta.'
}

function recomendarPlatosCartaParaVino(vino = {}, platosCarta = [], limite = 3) {
  const vistos = new Set()
  const categoriasUsadas = new Map()
  const candidatos = (platosCarta || [])
    .filter(plato => plato?.activo !== false && plato?.nombre)
    .map(plato => {
      const scoreFicha = puntuarPlatoParaFicha(vino, plato)
      if (scoreFicha <= 0) return null
      try {
        const analisis = analizarMaridaje(textoPlatoParaMaridaje(plato), [{ ...vino, activo: true }])
        const resultado = analisis?.candidatos?.[0] || analisis?.recomendados?.[0]
        if (!resultado?.compatible) return null
        return { plato, resultado, score: scoreFicha + Math.min(18, Math.max(0, Number(resultado.score) || 0) / 3) }
      } catch {
        return { plato, resultado: null, score: scoreFicha }
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score)
    .filter(item => {
      const clave = String(item.plato.id || item.plato.nombre)
      if (vistos.has(clave)) return false
      vistos.add(clave)
      const categoria = String(item.plato.categoria || 'Otros')
      const usosCategoria = categoriasUsadas.get(categoria) || 0
      if (usosCategoria >= 2) return false
      categoriasUsadas.set(categoria, usosCategoria + 1)
      return true
    })
    .slice(0, limite)
  return candidatos
}

function resumenServicioVino(vino = {}, idioma = 'es') {
  const esEn = idioma === 'en'
  const tipo = String(vino.tipo || '').toLowerCase()
  const tieneCopa = Number(vino.precio_copa) > 0
  const perfil = [
    tienePerfilVino(vino, ['fresco', 'alta acidez']) ? (esEn ? 'freshness' : 'frescura') : '',
    tienePerfilVino(vino, ['salino', 'mineral']) ? (esEn ? 'a saline line' : 'un punto salino') : '',
    tienePerfilVino(vino, ['floral']) ? (esEn ? 'a floral lift' : 'un lado floral') : '',
    tienePerfilVino(vino, ['tanino amable']) ? (esEn ? 'soft tannin' : 'tanino amable') : '',
    tienePerfilVino(vino, ['madera', 'tostado']) ? (esEn ? 'a discreet oak note' : 'un toque de madera') : '',
    tienePerfilVino(vino, ['dulce']) ? (esEn ? 'sweetness' : 'dulzor') : '',
  ].filter(Boolean).slice(0, 2)

  const aporte = perfil.length
    ? esEn
      ? `It brings ${perfil.join(' and ')} to the pairing.`
      : `Aporta ${perfil.join(' y ')} al maridaje.`
    : esEn
      ? 'Choose it when its style matches the food, not for a long tasting note.'
      : 'Tiene sentido cuando su estilo encaja con el plato, no por una nota de cata larga.'
  const formato = tieneCopa
    ? esEn ? 'It is also available by the glass.' : 'También está disponible por copa.'
    : tipo === 'espumoso'
      ? esEn ? 'Best when the table wants freshness from the first glass.' : 'Mejor cuando la mesa quiere frescura desde la primera copa.'
      : ''
  return [aporte, formato].filter(Boolean).join(' ')
}

function crearUsoContextualVinoConPlatos(vino = {}, { idioma = 'es', platosCarta = [], platosSeleccionados = [] } = {}) {
  const esEn = idioma === 'en'
  const seleccionados = (platosSeleccionados || []).filter(plato => plato?.nombre)
  const platosBase = seleccionados.length ? seleccionados : platosCarta
  const platosRecomendados = recomendarPlatosCartaParaVino(vino, platosBase, seleccionados.length ? 4 : 3)
  const sugerenciasCarta = seleccionados.length && platosRecomendados.length < 2
    ? recomendarPlatosCartaParaVino(vino, platosCarta, 3)
        .filter(item => !seleccionados.some(plato => String(plato.id || plato.nombre) === String(item.plato.id || item.plato.nombre)))
        .slice(0, 2)
    : []

  return {
    tituloPlatos: seleccionados.length ? (esEn ? 'With your selection' : 'Con tu selección') : (esEn ? 'Dishes from this menu' : 'Platos de esta carta'),
    intro: platosRecomendados.length
      ? (esEn ? 'This wine makes most sense with:' : 'Este vino tiene más sentido con:')
      : (esEn ? 'No clear dish match found in this menu yet.' : 'Aún no encuentro un plato claramente asociado en esta carta.'),
    platos: platosRecomendados,
    sugerenciasCarta,
    sugerenciasTitulo: esEn ? 'Also look at' : 'También miraría',
    resumen: resumenServicioVino(vino, idioma),
  }
}

const TRACK_EVENTS = true

function trackArmoniaEvento(restauranteId, evento) {
  if (!TRACK_EVENTS || !restauranteId) return
  enviarEstadisticas({
    restaurante_id: restauranteId,
    tipo: 'evento_carta',
    detalle: { evento },
  }).catch(() => {})
}

function BottomNav({ vista, onCartaClick, onSommelierClick, colorPrimario, i }) {
  return (
    <nav className={styles.bottomNav} role="tablist" aria-label="Navegación principal">
      <button
        type="button"
        role="tab"
        aria-selected={vista === 'carta'}
        className={`${styles.bottomNavBtn} ${vista === 'carta' ? styles.bottomNavActive : ''}`}
        onClick={onCartaClick}
        style={vista === 'carta' ? { color: colorPrimario, borderTopColor: colorPrimario } : {}}
      >
        {i.carta}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={vista === 'sommelier'}
        className={`${styles.bottomNavBtn} ${vista === 'sommelier' ? styles.bottomNavActive : ''}`}
        onClick={onSommelierClick}
        style={vista === 'sommelier' ? { color: colorPrimario, borderTopColor: colorPrimario } : {}}
      >
        <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
          <span>{i.sommelier}</span>
          <span style={{ fontSize: 9, fontWeight: 400, letterSpacing: '0.06em', opacity: 0.6, textTransform: 'uppercase' }}>Armonía</span>
        </span>
      </button>
    </nav>
  )
}

export default function CartaPublica() {
  const routeParams = useParams()
  const slug = slugDesdeRuta(routeParams, 'carta')
  const [restaurante, setRestaurante] = useState(null)
  const [vinos, setVinos] = useState([])
  const [platos, setPlatos] = useState([])
  const [seleccion, setSeleccion] = useState([])
  const [platosSeleccionados, setPlatosSeleccionados] = useState([])
  const [modoMesa, setModoMesa] = useState('botella')
  const [filtro, setFiltro] = useState('todos')
  const [busqueda, setBusqueda] = useState('')
  const [precioMax, setPrecioMax] = useState(null)
  const [vinoSeleccionado, setVinoSeleccionado] = useState(null)
  const [duelStats, setDuelStats] = useState(null)
  const [vista, setVista] = useState('carta')
  const [modoCarta, setModoCarta] = useState('referencias')
  const [respuesta, setRespuesta] = useState('')
  const [cargandoIA, setCargandoIA] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [loadRetryKey, setLoadRetryKey] = useState(0)
  const [previewAprobacion, setPreviewAprobacion] = useState({ aprobada: false, loading: false, error: '' })
  const [mostrarFiltros, setMostrarFiltros] = useState(false)
  const [soloInternacional, setSoloInternacional] = useState(false)
  const [soloCopa, setSoloCopa] = useState(false)
  const [soloLocal, setSoloLocal] = useState(false)
  const [precioMin, setPrecioMin] = useState(null)
  const [busquedaPlatos, setBusquedaPlatos] = useState('')
  const [categoriaPlatoAbierta, setCategoriaPlatoAbierta] = useState('')
  const [idioma, setIdioma] = useState('es')
  const [disenoPdfFallo, setDisenoPdfFallo] = useState(false)
  const marcarFalloDisenoPdf = useCallback(() => setDisenoPdfFallo(true), [])
  const [cabeceraNuevaFallo, setCabeceraNuevaFallo] = useState(false)
  const marcarFalloCabeceraNueva = useCallback(() => setCabeceraNuevaFallo(true), [])
  const [vinosComparador, setVinosComparador] = useState([])
  const [mostrarComparador, setMostrarComparador] = useState(false)
  const [perfiles, setPerfiles] = useState({})
  const [cargandoPerfiles, setCargandoPerfiles] = useState(false)
  const [historialSommelier, setHistorialSommelier] = useState([])
  const [inputSeguimiento, setInputSeguimiento] = useState('')
  const [modoSommelier, setModoSommelier] = useState('platos')
  const [vinoMandatoCliente, setVinoMandatoCliente] = useState(null)
  const [busquedaVinoSommelier, setBusquedaVinoSommelier] = useState('')
  const [consultaLibre, setConsultaLibre] = useState('')
  // ¿Qué pido? · selección de platos: el panel ya no se inserta encima de la
  // lista (en Safari/WebKit, sin scroll anchoring, la lista saltaba +450 px
  // al añadir el primer plato). Ahora hay una barra fija abajo y el panel se
  // abre como hoja inferior sobre la lista, sin desplazarla.
  const [hojaSeleccionAbierta, setHojaSeleccionAbierta] = useState(false)
  const hojaSeleccionRef = useRef(null)
  const respuestaHojaRef = useRef(null)
  const dockSeleccionRef = useRef(null)
  const pedidoDesdeHojaRef = useRef(false)
  // Aviso para lectores de pantalla al vaciar la selección (la barra desaparece).
  const [avisoSeleccion, setAvisoSeleccion] = useState('')
  const [pasoQuiz, setPasoQuiz] = useState(1)
  const [respuestasQuiz, setRespuestasQuiz] = useState({})
  const [respuestaQuiz, setRespuestaQuiz] = useState('')
  const [bannerArmoniaCerrado, setBannerArmoniaCerrado] = useState(() => {
    if (typeof window === 'undefined') return false
    try { return sessionStorage.getItem('armonia_bubble_closed') === '1' } catch (_) { return false }
  })
  const [demoPresentacion] = useState(() => (
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('demo_presentacion') === '1'
  ))
  const [previewBorrador] = useState(() => (
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('preview') === '1'
  ))
  const scrollAntesFicha = useRef(0)
  const tokenPrueba = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('prueba') || ''
    : ''
  const [atribucionPublica] = useState(() => (
    typeof window !== 'undefined'
      ? leerAtribucionPublica(new URLSearchParams(window.location.search))
      : {}
  ))

  const reintentarCarga = () => {
    setLoadRetryKey(key => key + 1)
  }

  function irAArmonía(source) {
    setVista('sommelier')
    if (!bannerArmoniaCerrado) {
      setBannerArmoniaCerrado(true)
      try { sessionStorage.setItem('armonia_bubble_closed', '1') } catch (_) {}
    }
    trackArmoniaEvento(restaurante?.id, `armonia_${source}_click`)
  }

  async function aprobarPreviewPublica(destino = 'carta', approvalData = {}) {
    if (!restaurante?.id || !tokenPrueba || previewAprobacion.loading || previewAprobacion.aprobada) return
    setPreviewAprobacion({ aprobada: false, loading: true, error: '' })
    try {
      const { res, data } = await enviarAprobacionPreview({
        restauranteId: restaurante.id,
        previewToken: tokenPrueba,
        destino,
        reviewerName: approvalData.reviewer_name,
        reviewerEmail: approvalData.reviewer_email,
        note: approvalData.note,
      })
      if (!res.ok) throw new Error(data.error || 'No se pudo registrar la aprobación.')
      setPreviewAprobacion({ aprobada: true, loading: false, error: '' })
    } catch (error) {
      setPreviewAprobacion({
        aprobada: false,
        loading: false,
        error: error.message || 'No se pudo registrar la aprobación.',
      })
    }
  }

  const i = useMemo(() => t[idioma], [idioma])
  const tipoDot = WINE_TYPE_COLORS
  const seleccionJuanjo = seleccion.filter(item => !esSugerenciaRestaurante(item))
  const seleccionRestaurante = seleccion.filter(esSugerenciaRestaurante)
  const vinoEnSeleccion = (vino, lista) => lista.some(item => String(item.vino_id || item.vinos?.id) === String(vino.id))
  const seleccionDeVino = vino => seleccion.find(item => String(item.vino_id || item.vinos?.id) === String(vino.id))
  const etiquetasVino = vino => [
    vinoEnSeleccion(vino, seleccionJuanjo) && { texto: 'Selección del consultor', detalle: 'por @cataconjuanjo · WSET Level 3', tipo: 'consultor' },
    vinoEnSeleccion(vino, seleccionRestaurante) && { texto: 'Recomienda la casa', tipo: 'casa' },
  ].filter(Boolean)

  const abrirFichaVino = (vino, stats = null) => {
    if (typeof window !== 'undefined') scrollAntesFicha.current = window.scrollY
    setVinoSeleccionado(vino)
    setDuelStats(stats)
  }

  const cerrarFichaVino = () => {
    const scrollDestino = scrollAntesFicha.current || 0
    setVinoSeleccionado(null)
    setDuelStats(null)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.scrollTo({ top: scrollDestino, left: 0, behavior: 'auto' })
      })
    })
  }

  useEffect(() => {
    if (!vinoSeleccionado || typeof window === 'undefined') return
    requestAnimationFrame(() => window.scrollTo({ top: 0, left: 0, behavior: 'auto' }))
  }, [vinoSeleccionado])

  // Hoja de selección: se cierra sola si ya no hay platos o se cambia de
  // modo/vista; Escape la cierra y el foco vuelve a la barra.
  const cerrarHojaSeleccion = useCallback(() => {
    setHojaSeleccionAbierta(false)
    requestAnimationFrame(() => dockSeleccionRef.current?.focus({ preventScroll: true }))
  }, [])
  useEffect(() => {
    if (platosSeleccionados.length > 0 && avisoSeleccion) setAvisoSeleccion('')
  }, [platosSeleccionados.length, avisoSeleccion])
  useEffect(() => {
    if (hojaSeleccionAbierta && (platosSeleccionados.length === 0 || modoSommelier !== 'platos' || vista !== 'sommelier')) {
      setHojaSeleccionAbierta(false)
    }
  }, [hojaSeleccionAbierta, platosSeleccionados.length, modoSommelier, vista])
  useEffect(() => {
    if (!hojaSeleccionAbierta || typeof document === 'undefined') return undefined
    hojaSeleccionRef.current?.focus({ preventScroll: true })
    const alPulsar = event => { if (event.key === 'Escape') cerrarHojaSeleccion() }
    document.addEventListener('keydown', alPulsar)
    return () => document.removeEventListener('keydown', alPulsar)
  }, [hojaSeleccionAbierta, cerrarHojaSeleccion])
  // Único scroll automático: tras pulsar "Pedir recomendación", cuando llega
  // la respuesta, la hoja (no la página) baja suave hasta el resultado.
  useEffect(() => {
    if (!respuesta || !pedidoDesdeHojaRef.current) return
    pedidoDesdeHojaRef.current = false
    const hoja = hojaSeleccionRef.current
    const caja = respuestaHojaRef.current
    if (!hoja || !caja) return
    const reducir = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const top = caja.getBoundingClientRect().top - hoja.getBoundingClientRect().top + hoja.scrollTop - 12
    hoja.scrollTo({ top: Math.max(0, top), behavior: reducir ? 'auto' : 'smooth' })
  }, [respuesta])

  useEffect(() => {
    if (!slug) return
    let cancelado = false

    async function cargar() {
      setLoading(true)
      setLoadError(null)
      try {
        let authToken = ''
        if (previewBorrador) {
          const { data: sessionData } = await supabase.auth.getSession()
          authToken = sessionData?.session?.access_token || ''
        }
        const { res, data, restaurante: rest } = await cargarRestaurantePublico(slug, {
          carta: true,
          demoPresentacion,
          pruebaToken: tokenPrueba,
          previewBorrador,
          authToken,
        })
        const errorCarga = evaluarRespuestaRestaurantePublico(res, data, {
          aceptarNoLista: true,
          prefijoError: 'GET carta publica',
        })
        if (errorCarga) {
          if (!cancelado) {
            setRestaurante(null)
            setLoadError(errorCarga)
          }
          return
        }
        if (cancelado) return
        setRestaurante(rest)
        if (rest.color_primario) document.documentElement.style.setProperty('--color-primario', rest.color_primario)
        if (rest.color_fondo) document.documentElement.style.setProperty('--color-fondo', rest.color_fondo)
        if (rest.color_acento) document.documentElement.style.setProperty('--color-acento', rest.color_acento)
        cargarGoogleFont(rest.tipografia)
        document.documentElement.style.setProperty('--font-titulo', (FONT_MAP[rest.tipografia] || FONT_MAP.serif).family)
        const vinosData = data.vinos
        const vinosActivos = vinosData || []
        setVinos(vinosActivos.filter(vino => vino.disponible !== false))
        const platosData = data.platos
        setPlatos(platosData || [])
        const selData = data.seleccion
        setSeleccion(selData || [])
        enviarEstadisticas({
          restaurante_id: rest.id,
          tipo: 'escaneo',
          detalle: {
            destino: 'carta',
            experiencia_id: rest.experiencia_publica?.id || null,
            ...atribucionPublica,
          },
          prueba_token: tokenPrueba,
        }).catch(error => reportarErrorCliente('carta_publica_estadisticas', error))
      } catch (error) {
        if (!cancelado) {
          setRestaurante(null)
          setLoadError({ type: 'network' })
          reportarErrorCliente('carta_publica_carga', error)
        }
      } finally {
        if (!cancelado) setLoading(false)
      }
    }
    cargar()
    return () => {
      cancelado = true
    }
  }, [slug, demoPresentacion, tokenPrueba, previewBorrador, loadRetryKey, atribucionPublica])

  useEffect(() => {
    if (!loading && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('print') === '1') {
      window.requestAnimationFrame(() => {
        setVista('carta')
        setModoCarta('referencias')
        setBusqueda('')
        setFiltro('todos')
        setPrecioMax(null)
        setSoloCopa(false)
        setTimeout(() => window.print(), 500)
      })
    }
  }, [loading])

  useEffect(() => {
    if (restaurante?.etiquetas_publicas_activas !== true && modoCarta === 'etiquetas') {
      setModoCarta('referencias')
    }
  }, [modoCarta, restaurante?.etiquetas_publicas_activas])

  async function leerStream(res, onChunk, onDone) {
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop()
      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const data = line.slice(6).trim()
        if (!data) continue
        try {
          const parsed = JSON.parse(data)
          if (parsed.text !== undefined) onChunk(parsed.text)
          if (parsed.done) onDone(parsed.prefill || '')
        } catch {}
      }
    }
  }

  async function preguntarQuizCon(respuestas) {
    setCargandoIA(true)
    setRespuestaQuiz('')
    try {
      const res = await consultarMaridaje({
        modo: 'quiz',
        perfilQuiz: respuestas,
        restaurante_id: restaurante.id,
        idioma,
        historial: [],
        prueba_token: tokenPrueba,
      })
      if (!res.ok) {
        setRespuestaQuiz(idioma === 'en' ? 'Error. Please try again.' : 'Error al consultar. Inténtalo de nuevo.')
        return
      }
      let texto = ''
      await leerStream(res, chunk => { texto += chunk; setRespuestaQuiz(texto) }, () => {})
    } catch (error) {
      setRespuestaQuiz(idioma === 'en' ? 'Error. Please try again.' : 'Error al consultar. Inténtalo de nuevo.')
      reportarErrorCliente('carta_publica_quiz_maridaje', error)
    } finally {
      setCargandoIA(false)
    }
  }

  function responderQuiz(campo, valor) {
    const nuevas = { ...respuestasQuiz, [campo]: valor }
    setRespuestasQuiz(nuevas)
    if (pasoQuiz < 4) {
      setPasoQuiz(pasoQuiz + 1)
    } else {
      setPasoQuiz(5)
      preguntarQuizCon(nuevas)
    }
  }

  function reiniciarQuiz() {
    setPasoQuiz(1)
    setRespuestasQuiz({})
    setRespuestaQuiz('')
  }

  function irASeleccionSommelier() {
    if (typeof document === 'undefined') return
    document.getElementById('seleccion-sommelier')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  async function preguntarSommelier() {
    if (!platosSeleccionados.length) return
    setCargandoIA(true)
    setRespuesta('')
    setHistorialSommelier([])
    setInputSeguimiento('')
    const consultaPlatos = platosSeleccionados
      .map(p => `${p.nombre}${p.precio ? ` (${p.precio}€)` : ''}`)
      .join(', ')
    const modosTexto = {
      botella: idioma === 'en' ? 'a single bottle that works well for the whole table' : 'una sola botella que funcione bien para toda la mesa',
      copa: idioma === 'en' ? 'a different glass for each dish' : 'una copa diferente para cada plato',
      sucesion: idioma === 'en'
        ? 'a harmonic glass succession: one BTG wine per dish building an aromatic arc from lighter to fuller'
        : 'sucesion_copas: una copa diferente por plato siguiendo un arco armónico de menos a más cuerpo — solo vinos disponibles por copa',
    }
    try {
      const res = await consultarMaridaje({
        consulta: consultaPlatos,
        nota_cliente: consultaLibre.trim().slice(0, 200),
        modo: 'mesa',
        modoMesa: modosTexto[modoMesa],
        restaurante_id: restaurante.id,
        plato_ids: platosSeleccionados.map(plato => plato.id).filter(Boolean),
        idioma,
        historial: [],
        prueba_token: tokenPrueba,
      })
      if (!res.ok) {
        setRespuesta(idioma === 'en' ? 'Error contacting the pairing guide. Please try again.' : 'Error al consultar Armonia. Inténtalo de nuevo.')
        setCargandoIA(false)
        return
      }
      let textoAcumulado = ''
      const promptUsuario = `El cliente va a pedir: ${consultaPlatos}. Quiere: ${modosTexto[modoMesa]}.`
      await leerStream(
        res,
        chunk => { textoAcumulado += chunk; setRespuesta(textoAcumulado) },
        prefill => {
          setHistorialSommelier([
            { role: 'user', content: promptUsuario },
            { role: 'assistant', content: prefill + textoAcumulado },
          ])
        }
      )
      setCargandoIA(false)
    } catch (error) {
      setRespuesta(idioma === 'en' ? 'Error contacting the pairing guide. Please try again.' : 'Error al consultar Armonia. Inténtalo de nuevo.')
      setCargandoIA(false)
      reportarErrorCliente('carta_publica_sommelier_mesa', error)
    }
  }

  async function preguntarPlatosParaVino() {
    if (!vinoMandatoCliente) return
    setCargandoIA(true)
    setRespuesta('')
    setHistorialSommelier([])
    setInputSeguimiento('')
    const consultaVino = [
      vinoMandatoCliente.nombre,
      vinoMandatoCliente.bodega,
      vinoMandatoCliente.tipo,
      vinoMandatoCliente.region,
      vinoMandatoCliente.uva ? `uva: ${vinoMandatoCliente.uva}` : '',
      vinoMandatoCliente.notas_cata ? `notas: ${vinoMandatoCliente.notas_cata}` : '',
    ].filter(Boolean).join(', ')
    try {
      const res = await consultarMaridaje({
        consulta: consultaVino,
        modo: 'vino',
        restaurante_id: restaurante.id,
        vino_id: vinoMandatoCliente.id,
        vino_nombre: nombreVinoCarta(vinoMandatoCliente),
        idioma,
        historial: [],
        prueba_token: tokenPrueba,
      })
      if (!res.ok) {
        setRespuesta(idioma === 'en' ? 'Error contacting the pairing guide. Please try again.' : 'Error al consultar Armonia. Inténtalo de nuevo.')
        setCargandoIA(false)
        return
      }
      let textoAcumulado = ''
      const promptUsuario = idioma === 'en'
        ? `The customer wants to drink this wine: ${consultaVino}. Suggest dishes from the menu.`
        : `El cliente quiere beber este vino: ${consultaVino}. Sugiere platos de la carta.`
      await leerStream(
        res,
        chunk => { textoAcumulado += chunk; setRespuesta(textoAcumulado) },
        prefill => {
          setHistorialSommelier([
            { role: 'user', content: promptUsuario },
            { role: 'assistant', content: prefill + textoAcumulado },
          ])
        }
      )
      setCargandoIA(false)
    } catch (error) {
      setRespuesta(idioma === 'en' ? 'Error contacting the pairing guide. Please try again.' : 'Error al consultar Armonia. Inténtalo de nuevo.')
      setCargandoIA(false)
      reportarErrorCliente('carta_publica_sommelier_vino', error)
    }
  }

  async function preguntarSeguimiento() {
    const msg = inputSeguimiento.trim()
    if (!msg || cargandoIA || !historialSommelier.length) return
    setInputSeguimiento('')
    setCargandoIA(true)
    setRespuesta('')
    try {
      const res = await consultarMaridaje({
        mensajeSeguimiento: msg,
        restaurante_id: restaurante.id,
        idioma,
        historial: historialSommelier,
        prueba_token: tokenPrueba,
      })
      if (!res.ok) {
        setRespuesta(idioma === 'en' ? 'Error contacting the pairing guide. Please try again.' : 'Error al consultar Armonia. Inténtalo de nuevo.')
        setCargandoIA(false)
        return
      }
      let textoAcumulado = ''
      await leerStream(
        res,
        chunk => { textoAcumulado += chunk; setRespuesta(textoAcumulado) },
        () => {
          setHistorialSommelier(prev => [
            ...prev,
            { role: 'user', content: msg },
            { role: 'assistant', content: textoAcumulado },
          ])
        }
      )
      setCargandoIA(false)
    } catch (error) {
      setRespuesta(idioma === 'en' ? 'Error contacting the pairing guide. Please try again.' : 'Error al consultar Armonia. Inténtalo de nuevo.')
      setCargandoIA(false)
      reportarErrorCliente('carta_publica_sommelier_seguimiento', error)
    }
  }

  function toggleComparador(vino) {
    const siguientesVinos = alternarVinoComparador(vinosComparador, vino)
    if (siguientesVinos !== vinosComparador) setVinosComparador(siguientesVinos)
  }
  async function cargarPerfiles(vinosACargar) {
    setCargandoPerfiles(true)
    const nuevosPerfiles = await cargarPerfilesVino(vinosACargar, {
      restaurante,
      pruebaToken: tokenPrueba,
      incluirPruebaToken: true,
    })
    setPerfiles(nuevosPerfiles)
    setCargandoPerfiles(false)
  }

  // Formateadores de precio dependientes de la configuración del restaurante
  const moneda = restaurante?.carta_mostrar_euro !== false ? ' €' : ''
  const precioBotellaCarta = valor => _formatPrecio(valor, 0) + moneda
  const decimalesCopa = restaurante?.carta_copa_decimales !== false ? 2 : 0
  const precioCopaCarta = valor => _formatPrecio(valor, decimalesCopa) + moneda
  const precioUnidadCarta = (precio, unidad) => `${precio} / ${String(unidad || '').toLowerCase()}`

  const preciosDisponibles = [...new Set(vinos.map(v => v.precio_botella).filter(Boolean).sort((a, b) => a - b))]
  const precioMaximo = preciosDisponibles[preciosDisponibles.length - 1] || 100

  const vinosFiltrados = useMemo(() => vinos.filter(v => {
    const matchTipo = filtro === 'todos' || (normTipo(v.tipo) || v.tipo) === filtro
    const busquedaLimpia = normalizarTextoBase(busqueda)
    const textoBusquedaVino = normalizarTextoBase([
      v.nombre,
      v.bodega,
      v.uva,
      v.region,
      v.tipo,
      v.anada,
    ].filter(Boolean).join(' '))
    const matchBusqueda = !busquedaLimpia || textoBusquedaVino.includes(busquedaLimpia)
    const matchPrecio = !precioMax || v.precio_botella <= precioMax
    const matchPrecioMin = !precioMin || Number(v.precio_botella) >= precioMin
    const matchInternacional = !soloInternacional || v.internacional === true
    const matchCopa = !soloCopa || Number(v.precio_copa) > 0
    const matchLocal = !soloLocal || commercialScopeForWine(v, restaurante) === 'local'
    return matchTipo && matchBusqueda && matchPrecio && matchPrecioMin && matchInternacional && matchCopa && matchLocal
  }), [vinos, filtro, busqueda, precioMax, precioMin, soloInternacional, soloCopa, soloLocal, restaurante])

  // Normalizar cada tipo al vuelo: "Tinto" → "tinto", tipos sin mapeo quedan como están
  const _tipoNorm = v => normTipo(v.tipo) || v.tipo || null
  const tiposDisponibles = [...new Set(vinos.map(_tipoNorm).filter(Boolean))]
  const tiposBaseOrdenados = i.tiposOrdenados || TIPOS_VINO
  const ordenarTiposDisponibles = orden => [...orden, ...tiposDisponibles]
    .filter((tipo, index, lista) => tipo && tiposDisponibles.includes(tipo) && lista.indexOf(tipo) === index)
  const tiposOrdenados = ordenarTiposDisponibles(tiposBaseOrdenados)
  const tiposCartaOrdenados = ordenarTiposDisponibles([
    'generoso', 'espumoso', 'blanco', 'rosado', 'naranja', 'tinto', 'dulce',
    'sin_alcohol', 'sidra',
  ])
  // Tipos que no mapean a ningún slug canónico → sección "Otros"
  const tiposCanonicos = new Set(TIPOS_VINO)
  const tiposOtros = tiposDisponibles.filter(t => !tiposCanonicos.has(t))
  const tipos = ['todos', ...tiposOrdenados]
  const colorPrimario = restaurante?.color_primario || '#111111'
  const colorAcento = restaurante?.color_acento || colorPrimario
  const dueloActivo = restaurante?.duelo_activo === true || restaurante?.modo_prueba === true
  const etiquetasPublicasActivas = restaurante?.etiquetas_publicas_activas === true
  const fontTitulo = (FONT_MAP[restaurante?.tipografia] || FONT_MAP.serif).family
  const claseTipografia = restaurante?.tipografia === 'garamond' ? styles.fontGaramond : ''
  const disenoPdfActivo = restaurante?.diseno_pdf_digital === true && !disenoPdfFallo
  const cabeceraNuevaActiva = restaurante?.cabecera_nueva === true && !cabeceraNuevaFallo
  // Safari/iPhone: theme-color, fondo de html/body y scroll del documento.
  useCromoNavegador({
    activo: Boolean(restaurante),
    modo: vinoSeleccionado || mostrarComparador ? 'ficha' : 'carta',
    colorPrimario,
    colorFondo: restaurante?.color_fondo,
  })

  function heroStyle() {
    const bannerUrl = restaurante?.banner_url || DEFAULT_RESTAURANT_BANNER
    const zoom = restaurante?.banner_url ? restaurante.banner_zoom || 100 : 100
    const x = restaurante?.banner_url ? restaurante.banner_x ?? 50 : 50
    const y = restaurante?.banner_url ? restaurante.banner_y ?? 50 : 50
    return {
      background: colorPrimario,
      '--hero-image': `linear-gradient(rgba(0,0,0,0.55), rgba(0,0,0,0.55)), url(${bannerUrl})`,
      '--hero-position': `${x}% ${y}%`,
      '--hero-scale': String(Number(zoom || 100) / 100),
    }
  }

  const categoriasBase = ['Entrantes fríos', 'Entrantes calientes', 'Cuchara', 'De la tierra', 'Del mar', 'Tablas']
  const categoriasPlatos = [
    ...categoriasBase.filter(categoria => platos.some(plato => plato.categoria === categoria)),
    ...[...new Set(platos.map(plato => plato.categoria || 'Otros'))].filter(categoria => !categoriasBase.includes(categoria))
  ]
  const normalizarTexto = useCallback(normalizarTextoBase, [])
  const busquedaPlatosLimpia = normalizarTexto(busquedaPlatos)
  const platosSommelierFiltrados = platos.filter(plato => {
    if (!busquedaPlatosLimpia) return true
    const texto = normalizarTexto(`${plato.nombre} ${plato.categoria || ''}`)
    return texto.includes(busquedaPlatosLimpia)
  })

  const busquedaVinoSommelierLimpia = normalizarTexto(busquedaVinoSommelier)
  const vinosSommelierFiltrados = vinos
    .filter(vino => vino?.activo !== false && vino?.tipo !== 'sidra' && !isLargeFormatWine(vino) && Number(vino.precio_botella) > 0)
    .filter(vino => {
      const texto = normalizarTexto(`${vino.nombre || ''} ${vino.bodega || ''} ${vino.region || ''} ${vino.uva || ''} ${vino.tipo || ''}`)
      return !busquedaVinoSommelierLimpia || texto.includes(busquedaVinoSommelierLimpia)
    })
    .slice(0, 40)

  const resumenVino = vino => [vino.bodega, vino.uva, vino.region, vino.anada].filter(Boolean).join(' · ')
  const resumenVinoListado = vino => [vino.bodega, vino.uva, vino.anada].filter(Boolean).join(' · ')
  const notaCorta = texto => {
    if (!texto) return ''
    const limpia = texto.replace(/\s+/g, ' ').trim()
    return limpia.length > 120 ? `${limpia.slice(0, 117)}...` : limpia
  }
  const ambitoComercial = useCallback((vino) => {
    return commercialScopeForWine(vino, restaurante)
  }, [restaurante])

  function esVinoInternacional(vino) {
    const marcaInternacional = vino?.internacional
    if (marcaInternacional === true || marcaInternacional === 'true') return true
    if (marcaInternacional === false || marcaInternacional === 'false') return false
    return ambitoComercial(vino) === 'internacional'
  }

  const filtroActivo = precioMax || precioMin || filtro !== 'todos' || soloInternacional || soloCopa || soloLocal
  const vinosMenos30 = vinos.filter(v => Number(v.precio_botella) > 0 && Number(v.precio_botella) <= 30).length
  const vinosLocal = vinos.filter(v => ambitoComercial(v) === 'local').length
  const vinosCelebracion = vinos.filter(v => Number(v.precio_botella) >= 50).length
  const vinosPorCopaTotal = vinos.filter(v => Number(v.precio_copa) > 0).length
  // Atajos sin vinos no se muestran (antes salían deshabilitados). Si quedan
  // 1-2 atajos de la fila inferior, la rejilla se ajusta para no dejar hueco.
  const atajosVisibles = [vinosMenos30, vinosLocal, vinosCelebracion].filter(n => n > 0).length

  function prioridadRegion(region, ordenPersonalizado = null) {
    const r = normalizarTexto(region)
    if (ordenPersonalizado?.length) {
      const index = ordenPersonalizado.findIndex(term => r.includes(term))
      if (index >= 0) return index + 1
    }
    const orden = [
      ['rioja', 1],
      ['ribera', 2],
      ['toro', 3],
      ['bierzo', 4],
      ['priorat', 5],
      ['montsant', 6],
      ['jumilla', 7],
      ['yecla', 8],
      ['alicante', 9],
      ['madrid', 10],
      ['gredos', 11],
      ['rias baixas', 12],
      ['rueda', 13],
      ['valdeorras', 14],
      ['ribeiro', 15],
    ]
    return orden.find(([term]) => r.includes(term))?.[1] || 100
  }

  function regionOrden(vino) {
    return regionCartaVisible(vino)
  }

  function regionCartaVisible(vino) {
    const raw = String(vino?.region || '').trim()
    if (!esVinoInternacional(vino)) return canonicalWineRegion(vino)
    if (!raw) return canonicalWineRegion(vino)

    const partes = raw.split(',').map(parte => parte.trim()).filter(Boolean)
    if (partes.length >= 2) {
      const pais = partes.pop()
      return `${pais}, ${partes.join(', ')}`
    }

    return raw
  }

  function agruparPorRegion(lista, opciones = {}) {
    const grupos = lista.reduce((acc, vino) => {
      const region = regionOrden(vino)
      if (!acc[region]) acc[region] = []
      acc[region].push(vino)
      return acc
    }, {})

    return Object.entries(grupos)
      .sort(([a], [b]) => prioridadRegion(a, opciones.ordenRegiones) - prioridadRegion(b, opciones.ordenRegiones) || a.localeCompare(b, 'es'))
      .map(([region, items]) => ({
        region,
        vinos: opciones.preservarOrden ? items : items.sort((a, b) => Number(a.precio_botella || 0) - Number(b.precio_botella || 0) || String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es'))
      }))
  }

  function renderBloqueTipo(tipo, lista) {
    const vinosTipo = lista.filter(v => _tipoNorm(v) === tipo)
    if (!vinosTipo.length) return null
    const gruposAmbito = [
      {
        id: 'nacional',
        label: idioma === 'en' ? 'National' : 'Nacionales',
        vinos: vinosTipo.filter(v => !esVinoInternacional(v)),
      },
      {
        id: 'internacional',
        label: idioma === 'en' ? 'International' : 'Internacionales',
        vinos: vinosTipo.filter(esVinoInternacional),
      },
    ].filter(grupo => grupo.vinos.length)
    const mostrarSubtitulosAmbito = gruposAmbito.length > 1
    return (
      <section key={`tipo-${tipo}`} className={styles.regionGroup}>
        <h2 className={styles.regionTitle}>{i.tipoPlural[tipo] || tipo}</h2>
        {gruposAmbito.map(grupoAmbito => (
          <div key={`tipo-${tipo}-${grupoAmbito.id}`} className={mostrarSubtitulosAmbito ? styles.regionScope : undefined}>
            {mostrarSubtitulosAmbito && <p className={styles.regionName}>{grupoAmbito.label}</p>}
            {agruparPorRegion(grupoAmbito.vinos).map(grupoRegion => (
              <div key={`tipo-${tipo}-${grupoAmbito.id}-${grupoRegion.region}`} className={styles.regionSubgroup}>
                <p className={styles.regionDo}>{grupoRegion.region}</p>
                {grupoRegion.vinos.map(v => renderVinoCard(v))}
              </div>
            ))}
          </div>
        ))}
      </section>
    )
  }

  function renderVinoCard(v, opciones = {}) {
    const enComparador = vinosComparador.find(vc => vc.id === v.id)
    const tieneCopa = precioValido(v.precio_copa)
    const tieneBotella = precioValido(v.precio_botella)
    const mostrarPrecioCopa = tieneCopa && (soloCopa || !tieneBotella)
    const mostrarPrecioBotella = !soloCopa && tieneBotella
    const etiquetas = etiquetasVino(v)
    const recomendadoConsultor = etiquetas.some(etiqueta => etiqueta.tipo === 'consultor')
    const notaSeleccion = notaCorta(limpiarNotaSeleccion(seleccionDeVino(v)?.nota_personal))
    return (
      <article
        key={v.id}
        className={`${styles.wineCard} ${recomendadoConsultor ? styles.wineCardConsultant : ''}`}
        style={enComparador ? { borderColor: colorPrimario } : undefined}
      >
        <div
          className={styles.wineInfo}
          role="button"
          tabIndex={0}
          onClick={() => abrirFichaVino(v)}
          onKeyDown={event => activarConTeclado(event, () => abrirFichaVino(v))}
        >
          <div className={styles.wineTop}>
            <RacimoIcon color={tipoDot[_tipoNorm(v)] || colorPrimario} className={styles.dotIcon} />
            <div className={styles.wineTitleBlock}>
              <h3 className={styles.wineName}>{nombreVinoCarta(v)}</h3>
              {v.anada && !aniadaEnNombre(v.nombre, v.anada) && <span className={styles.vintagePill}>{v.anada}</span>}
            </div>
          </div>
          {(v.bodega || v.uva || (opciones.mostrarDo && v.region)) && (
            <p className={styles.wineSecondary}>
              {[v.bodega, normUvas(v.uva), opciones.mostrarDo && v.region ? regionCartaVisible(v) : null].filter(Boolean).join(' · ')}
            </p>
          )}
          {etiquetas.length > 0 && (
            <div className={styles.wineTags}>
              {etiquetas.map(etiqueta => (
                <span
                  key={etiqueta.tipo}
                  className={`${styles.wineTag} ${etiqueta.tipo === 'casa' ? styles.wineTagHouse : ''}`}
                >
                  {etiqueta.texto}
                </span>
              ))}
            </div>
          )}
          {etiquetas.some(etiqueta => etiqueta.tipo === 'consultor') && (
            <p className={styles.consultantSignature}>por @cataconjuanjo · WSET Level 3</p>
          )}
          {notaSeleccion && <p className={styles.wineNotes}>{notaSeleccion}</p>}
        </div>
        <div className={styles.priceCol}>
          <div className={styles.priceBlock}>
            {mostrarPrecioCopa ? (
              <>
                <div className={styles.mainPrice}>
                  <span className={styles.formattedPrice}>{precioCopaCarta(v.precio_copa)}</span>
                  <small aria-label={i.copa}><CopaIcon size={18} /></small>
                </div>
                {v.copa_ml && <p className={styles.copaVolume}>{v.copa_ml} ml</p>}
              </>
            ) : mostrarPrecioBotella ? (
              <div className={styles.mainPrice}>
                <span className={styles.formattedPrice}>{precioCartaSeguro(v.precio_botella, precioBotellaCarta)}</span>
                <small aria-label={i.botella}><BotellaIcon size={18} /></small>
              </div>
            ) : null}
          </div>
          <button
            className={`${styles.compareButton} ${enComparador ? styles.compareActive : ''}`}
            onClick={() => toggleComparador(v)}
            disabled={vinosComparador.length >= 4 && !enComparador}
            style={enComparador ? { background: colorPrimario, borderColor: colorPrimario } : undefined}
            aria-label={enComparador ? i.quitarComparador : i.añadirComparador}
          >
            {enComparador
              ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="20,6 9,17 4,12"/></svg>
              : <span>+ {i.comparar}</span>
            }
          </button>
        </div>
      </article>
    )
  }

  function renderEtiquetaCard(v) {
    const enComparador = vinosComparador.find(vc => vc.id === v.id)
    const tieneCopa = precioValido(v.precio_copa)
    const tieneBotella = precioValido(v.precio_botella)
    const mostrarPrecioCopa = tieneCopa && (soloCopa || !tieneBotella)
    const mostrarPrecioBotella = !soloCopa && tieneBotella
    const etiquetaUrl = String(v.foto_url || '').trim()
    const meta = resumenVinoListado(v)
    return (
      <article
        key={`etiqueta-${v.id}`}
        className={styles.labelCard}
        style={enComparador ? { borderColor: colorPrimario } : undefined}
      >
        <button
          type="button"
          className={`${styles.labelImageButton} ${!etiquetaUrl ? styles.labelImageMissing : ''}`}
          onClick={() => abrirFichaVino(v)}
          aria-label={`${i.fichaVino}: ${nombreVinoCarta(v)}`}
        >
          {etiquetaUrl ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- Etiqueta publica subida por el restaurante. */}
              <img src={etiquetaUrl} alt={nombreVinoCarta(v)} loading="lazy" />
            </>
          ) : (
            <span>
              <i style={{ background: tipoDot[_tipoNorm(v)] || colorPrimario }} />
              {i.vistaEtiquetas}
            </span>
          )}
        </button>
        <div className={styles.labelCardBody}>
          <button type="button" className={styles.labelTextButton} onClick={() => abrirFichaVino(v)}>
            <h3>{nombreVinoCarta(v)}</h3>
            {meta && <p>{meta}</p>}
          </button>
          {(mostrarPrecioBotella || mostrarPrecioCopa) && (
            <div className={styles.labelPriceRow}>
              {mostrarPrecioCopa && <strong>{precioCopaCarta(v.precio_copa)}</strong>}
              {mostrarPrecioCopa && <span>/ <CopaIcon size={14} />{v.copa_ml ? ` · ${v.copa_ml} ml` : ''}</span>}
              {mostrarPrecioBotella && <strong>{precioBotellaCarta(v.precio_botella)}</strong>}
              {mostrarPrecioBotella && <span>/ <BotellaIcon size={14} /></span>}
            </div>
          )}
          <button
            type="button"
            className={`${styles.labelCompareButton} ${enComparador ? styles.compareActive : ''}`}
            onClick={() => toggleComparador(v)}
            disabled={vinosComparador.length >= 4 && !enComparador}
            style={enComparador ? { background: colorPrimario, borderColor: colorPrimario } : undefined}
            aria-label={enComparador ? i.quitarComparador : i.comparar}
          >
            {enComparador ? i.quitarComparador : i.comparar}
          </button>
        </div>
      </article>
    )
  }

  function limpiarFiltrosCarta() {
    setPrecioMax(null)
    setPrecioMin(null)
    setFiltro('todos')
    setSoloInternacional(false)
    setSoloCopa(false)
    setSoloLocal(false)
    setBusqueda('')
  }

  function aplicarAtajo(id) {
    setMostrarFiltros(false)
    if (id === 'menos30') setPrecioMax(prev => prev === 30 ? null : 30)
    else if (id === 'celebracion') setPrecioMin(prev => prev === 50 ? null : 50)
    else if (id === 'copa') setSoloCopa(prev => !prev)
    else if (id === 'local') setSoloLocal(prev => !prev)
  }

  const estadoCargaCarta = estadoCartaPublica({ loading, loadError, restaurante, idioma, textos: i })
  if (estadoCargaCarta) return (
    <PublicStateScreen
      styles={styles}
      {...estadoCargaCarta}
      retryLabel={i.reintentar}
      onRetry={reintentarCarga}
      homeLabel={i.volverCartaViva}
    />
  )

 if (mostrarComparador) {
  const ejes = WINE_PROFILE_AXES
  const etiquetas = WINE_PROFILE_LABELS
  const coloresVino = ['#C0392B', '#2471A3', '#1E8449', '#D35400']

  return (
    <div style={{ minHeight: '100svh', background: '#fafafa', fontFamily: 'system-ui, sans-serif' }}>
      {disenoPdfActivo && <TemaDisenoPdf restaurante={restaurante} onFallo={marcarFalloDisenoPdf} />}
      <div style={{ background: colorPrimario, padding: 'calc(20px + env(safe-area-inset-top)) max(24px, env(safe-area-inset-right)) 20px max(24px, env(safe-area-inset-left))', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <button type="button" aria-label="Volver a la carta" onClick={() => setMostrarComparador(false)} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: '#fff', padding: '0 8px', minWidth: 44, minHeight: 44, display: 'inline-flex', alignItems: 'center' }}>←</button>
          <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.6)', letterSpacing: '0.1em', textTransform: 'uppercase' }}>{i.comparar}</span>
        </div>
        <button type="button" aria-label="Cambiar idioma" onClick={() => setIdioma(idioma === 'es' ? 'en' : 'es')} style={{ background: 'rgba(255,255,255,0.15)', border: 'none', color: '#fff', fontSize: 12, padding: '4px 10px', borderRadius: 6, cursor: 'pointer' }}>
          {idioma === 'es' ? 'EN' : 'ES'}
        </button>
      </div>

      <div style={{ padding: '24px 16px' }}>

        {/* Leyenda */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 24, background: '#fff', borderRadius: 10, border: '1px solid #f0f0f0', padding: '12px 16px' }}>
          {vinosComparador.map((v, idx) => {
            const dashPatterns = ['none', '8,4', '4,4', '10,4,2,4']
            const strokeWidths = [2.5, 2.5, 2, 2]
            return (
              <div key={v.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <svg width={32} height={12} aria-hidden>
                  <line x1={0} y1={6} x2={32} y2={6} stroke={coloresVino[idx]} strokeWidth={strokeWidths[idx]} strokeDasharray={dashPatterns[idx]} strokeLinecap="round" />
                </svg>
                <p style={{ margin: 0, fontSize: 13, color: '#111', fontWeight: 500, lineHeight: 1.3 }}>{nombreVinoCarta(v)}</p>
              </div>
            )
          })}
        </div>

        {/* Radar */}
        {cargandoPerfiles || vinosComparador.some(v => !perfiles[v.id]) ? (
          <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #f0f0f0', padding: '28px 24px', marginBottom: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
            {(() => {
              const cx = 90, cy = 90, r = 68
              const nEjes = ejes.length
              const pts = (frac) => ejes.map((_, i) => {
                const a = (i * 2 * Math.PI / nEjes) - Math.PI / 2
                return `${cx + r * frac * Math.cos(a)},${cy + r * frac * Math.sin(a)}`
              }).join(' ')
              return (
                <svg width={180} height={180} aria-hidden style={{ overflow: 'visible' }}>
                  {[0.25, 0.5, 0.75, 1].map(f => (
                    <polygon key={f} points={pts(f)} fill="none" stroke="#ede5d8" strokeWidth={1.5} />
                  ))}
                  {ejes.map((_, i) => {
                    const a = (i * 2 * Math.PI / nEjes) - Math.PI / 2
                    return <line key={i} x1={cx} y1={cy} x2={cx + r * Math.cos(a)} y2={cy + r * Math.sin(a)} stroke="#ede5d8" strokeWidth={1} />
                  })}
                  <polygon points={pts(0.45)} fill={colorPrimario + '18'} stroke={colorPrimario + '50'} strokeWidth={1.5} style={{ animation: 'comparadorPulse 1.6s ease-in-out infinite' }} />
                </svg>
              )
            })()}
            <div style={{ textAlign: 'center' }}>
              <p style={{ margin: '0 0 4px', fontSize: 12, color: '#666', fontWeight: 600, letterSpacing: '0.1em', textTransform: 'uppercase' }}>
                {idioma === 'en' ? 'Analysing sensory profile' : 'Analizando perfil sensorial'}
              </p>
              <p style={{ margin: 0, fontSize: 11, color: '#bbb', lineHeight: 1.5 }}>
                {idioma === 'en'
                  ? `Comparing ${vinosComparador.length} selected wines`
                  : `Comparando ${vinosComparador.length} ${vinosComparador.length === 1 ? i.vinoSingular : i.vinosPlural}`}
              </p>
            </div>
            <div style={{ width: 160, height: 3, background: '#f0f0f0', borderRadius: 2, overflow: 'hidden' }}>
              <div style={{ height: '100%', width: '60%', background: colorPrimario + '60', borderRadius: 2, animation: 'comparadorProgress 2s ease-in-out infinite alternate' }} />
            </div>
          </div>
        ) : (
          <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #f0f0f0', padding: '24px', marginBottom: 24, display: 'flex', justifyContent: 'center' }}>
            <WineProfileRadarChart
              vinos={vinosComparador}
              perfiles={perfiles}
              coloresVino={coloresVino}
              fillOpacity={0.08}
              ejes={ejes}
              etiquetas={etiquetas}
              labelStyle={{ textTransform: 'uppercase', letterSpacing: '0.05em' }}
            />
          </div>
        )}

        {/* Tabla comparativa */}
        <div style={{ overflowX: 'auto' }}>
          <div style={{ display: 'grid', gridTemplateColumns: `140px repeat(${vinosComparador.length}, 1fr)`, gap: 1, background: '#f0f0f0', borderRadius: 12, overflow: 'hidden', minWidth: 300 }}>
            <div style={{ background: '#fafafa', padding: '12px 16px' }} />
            {vinosComparador.map((v, idx) => (
              <div key={v.id} style={{ background: '#fff', padding: '12px 16px', textAlign: 'center' }}>
                <div style={{ width: 8, height: 8, borderRadius: '50%', background: coloresVino[idx], margin: '0 auto 4px' }} />
                <p style={{ margin: 0, fontSize: 12, fontWeight: 500, color: '#111' }}>{nombreVinoCarta(v)}</p>
                <p style={{ margin: '2px 0 0', fontSize: 10, color: '#bbb' }}>{[v.bodega, normUvas(v.uva)].filter(Boolean).join(' · ')}</p>
              </div>
            ))}
            {ejes.map(eje => (
              <>
                <div key={eje + '_label'} style={{ background: '#fafafa', padding: '10px 16px', display: 'flex', alignItems: 'center' }}>
                  <p style={{ margin: 0, fontSize: 12, color: '#888' }}>{etiquetas[eje]}</p>
                </div>
                {vinosComparador.map(v => {
                  const val = perfiles[v.id]?.[eje] || 0
                  return (
                    <div key={v.id + eje} style={{ background: '#fff', padding: '10px 16px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
                      {[1, 2, 3, 4, 5].map(n => (
                        <div key={n} style={{ width: 8, height: 8, borderRadius: '50%', background: n <= val ? colorPrimario : '#f0f0f0' }} />
                      ))}
                    </div>
                  )
                })}
              </>
            ))}
            <div style={{ background: '#fafafa', padding: '10px 16px', display: 'flex', alignItems: 'center' }}>
              <p style={{ margin: 0, fontSize: 12, color: '#888' }}>{i.precio}</p>
            </div>
            {vinosComparador.map(v => {
              const etiquetaCopaMin = (v.copa_ml ? `${i.copa} · ${v.copa_ml} ml` : i.copa).toLowerCase()
              return (
                <div key={v.id + '_precio'} style={{ background: '#fff', padding: '10px 16px', textAlign: 'center' }}>
                  {precioValido(v.precio_copa) && (
                    <p style={{ margin: '0 0 2px', fontSize: 14, fontWeight: 500, color: '#111' }}>
                      {precioCopaCarta(v.precio_copa)}<span style={{ fontSize: 10, color: '#bbb', fontWeight: 400 }}> /{etiquetaCopaMin}</span>
                    </p>
                  )}
                  {precioValido(v.precio_botella) && (
                    <p style={{ margin: 0, fontSize: 14, fontWeight: 500, color: '#111' }}>
                      {precioBotellaCarta(v.precio_botella)}<span style={{ fontSize: 10, color: '#bbb', fontWeight: 400 }}> /{i.botella.toLowerCase()}</span>
                    </p>
                  )}
                </div>
              )
            })}
            {platos.length > 0 && (
              <>
                <div style={{ background: '#fafafa', padding: '10px 16px', display: 'flex', alignItems: 'center' }}>
                  <p style={{ margin: 0, fontSize: 12, color: '#888' }}>{idioma === 'en' ? 'Best pairing' : 'Mejor maridaje'}</p>
                </div>
                {vinosComparador.map(v => {
                  const top = recomendarPlatosCartaParaVino(v, platos, 1)[0]
                  return (
                    <div key={v.id + '_maridaje'} style={{ background: '#fff', padding: '10px 16px', textAlign: 'center' }}>
                      {top ? (
                        <>
                          <p style={{ margin: 0, fontSize: 12, fontWeight: 500, color: '#111', lineHeight: 1.3 }}>{top.plato.nombre}</p>
                          {top.plato.categoria && <p style={{ margin: '2px 0 0', fontSize: 10, color: '#bbb' }}>{top.plato.categoria}</p>}
                        </>
                      ) : (
                        <p style={{ margin: 0, fontSize: 13, color: '#ddd' }}>—</p>
                      )}
                    </div>
                  )
                })}
              </>
            )}
          </div>
        </div>

        <div style={{ marginTop: 16 }}>
          <button type="button" onClick={() => { setVinosComparador([]); setMostrarComparador(false) }} style={{ width: '100%', background: 'none', border: '1px solid #e8e8e8', padding: '12px', fontSize: 12, color: '#aaa', cursor: 'pointer', borderRadius: 10 }}>
            {i.cerrarComparador}
          </button>
        </div>
      </div>
    </div>
  )
}

  // Vista ficha vino
  if (vinoSeleccionado) {
    const usoContextualVino = crearUsoContextualVinoConPlatos(vinoSeleccionado, {
      idioma,
      platosCarta: platos,
      platosSeleccionados,
    })
    return (
    <div style={{ minHeight: '100svh', background: '#fafafa', fontFamily: 'system-ui, sans-serif' }}>
      {disenoPdfActivo && <TemaDisenoPdf restaurante={restaurante} onFallo={marcarFalloDisenoPdf} />}
      <div style={{ background: colorPrimario, padding: 'calc(20px + env(safe-area-inset-top)) max(24px, env(safe-area-inset-right)) 20px max(24px, env(safe-area-inset-left))', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <button type="button" onClick={cerrarFichaVino} style={{ background: 'none', border: 'none', fontSize: 22, cursor: 'pointer', color: '#fff', padding: '0 8px', minWidth: 44, minHeight: 44, display: 'inline-flex', alignItems: 'center', gap: 8 }}>←<span style={{ fontSize: 13, fontWeight: 600, letterSpacing: '0.04em', opacity: 0.75 }}>Volver</span></button>
          <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.6)', letterSpacing: '0.1em', textTransform: 'uppercase' }}>{i.fichaVino}</span>
        </div>
        <button type="button" aria-label="Cambiar idioma" onClick={() => setIdioma(idioma === 'es' ? 'en' : 'es')} style={{ background: 'rgba(255,255,255,0.15)', border: 'none', color: '#fff', fontSize: 12, padding: '4px 10px', borderRadius: 6, cursor: 'pointer' }}>
          {idioma === 'es' ? 'EN' : 'ES'}
        </button>
      </div>
      <div style={{ padding: '32px 24px', maxWidth: 480, margin: '0 auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
          <div style={{ width: 10, height: 10, borderRadius: '50%', background: tipoDot[normTipo(vinoSeleccionado.tipo) || vinoSeleccionado.tipo] || colorPrimario, flexShrink: 0 }} />
          <span style={{ fontSize: 12, color: '#999', letterSpacing: '0.1em', textTransform: 'uppercase' }}>{i.tipoLabel[normTipo(vinoSeleccionado.tipo) || vinoSeleccionado.tipo] || vinoSeleccionado.tipo}</span>
          {duelStats && (
            <span style={{ background: colorAcento, color: '#fff', fontSize: 11, fontWeight: 700, padding: '3px 10px', borderRadius: 100, letterSpacing: '0.04em' }}>
              {i.dueloGano(duelStats.victorias, duelStats.total)}
            </span>
          )}
        </div>
        <h1 style={{ fontSize: 30, fontWeight: 300, color: '#111', margin: '0 0 8px', fontFamily: fontTitulo, lineHeight: 1.3 }}>{nombreVinoCarta(vinoSeleccionado)}</h1>
        <p style={{ fontSize: 16, color: '#888', margin: '0 0 32px', fontWeight: 300 }}>{vinoSeleccionado.bodega}</p>
        {vinoSeleccionado.foto_url && (
          <div className={styles.detailLabelFrame}>
            {/* eslint-disable-next-line @next/next/no-img-element -- Etiqueta publica subida por el restaurante. */}
            <img src={vinoSeleccionado.foto_url} alt={nombreVinoCarta(vinoSeleccionado)} loading="lazy" />
          </div>
        )}
        <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #f0f0f0', overflow: 'hidden', marginBottom: 20 }}>
          {[
            { label: i.region, valor: vinoSeleccionado.region },
            { label: i.uva, valor: normUvas(vinoSeleccionado.uva) },
            { label: i.anada, valor: aniadaEnNombre(vinoSeleccionado.nombre, vinoSeleccionado.anada) ? null : vinoSeleccionado.anada },
            { label: i.copa, valor: precioValido(vinoSeleccionado.precio_copa) ? precioCopaCarta(vinoSeleccionado.precio_copa) : null },
            { label: i.botella, valor: precioValido(vinoSeleccionado.precio_botella) ? precioBotellaCarta(vinoSeleccionado.precio_botella) : null },
          ].filter(f => f.valor).map((f, idx, arr) => (
            <div key={f.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: idx < arr.length - 1 ? '1px solid #f5f5f5' : 'none' }}>
              <span style={{ fontSize: 14, color: '#aaa', whiteSpace: 'nowrap' }}>{f.label}</span>
              <span style={{ fontSize: 15, color: '#111', fontWeight: 500, textAlign: 'right' }}>{f.valor}</span>
            </div>
          ))}
        </div>
        {limpiarMarcadorPerfiles(vinoSeleccionado.notas_cata) && (
          <div style={{ background: '#fff', borderRadius: 12, border: '1px solid #f0f0f0', padding: '20px', marginBottom: 20 }}>
            <p style={{ fontSize: 11, color: '#bbb', letterSpacing: '0.12em', textTransform: 'uppercase', margin: '0 0 12px' }}>{i.notasCata}</p>
            <p style={{ fontSize: 15, color: '#444', lineHeight: 1.8, margin: 0, fontFamily: 'Georgia, serif', fontStyle: 'italic' }}>{limpiarMarcadorPerfiles(vinoSeleccionado.notas_cata)}</p>
          </div>
        )}
        {(usoContextualVino.platos.length > 0 || usoContextualVino.resumen) && (
          <div className={styles.contextWineBox}>
            <p className={styles.contextWineLabel}>{i.cuandoPedir}</p>
            <p className={styles.contextWineIntro}>{usoContextualVino.tituloPlatos}</p>
            {usoContextualVino.platos.length > 0 && (
              <>
                <p className={styles.contextWineHint}>{usoContextualVino.intro}</p>
                <div className={styles.contextDishList}>
                  {(() => {
                    const vistasDesc = new Set()
                    return usoContextualVino.platos.map(({ plato }) => {
                      const motivo = motivoPlatoContextual(plato, vinoSeleccionado, idioma)
                      if (vistasDesc.has(motivo)) return null
                      vistasDesc.add(motivo)
                      return (
                        <article key={plato.id || plato.nombre} className={styles.contextDishItem}>
                          <strong>{plato.nombre}</strong>
                          <span>{[plato.categoria, motivo].filter(Boolean).join(' · ')}</span>
                        </article>
                      )
                    })
                  })()}
                </div>
              </>
            )}
            {usoContextualVino.sugerenciasCarta.length > 0 && (
              <>
                <p className={styles.contextWineHint}>{usoContextualVino.sugerenciasTitulo}</p>
                <div className={styles.contextDishList}>
                  {(() => {
                    const vistasDesc = new Set()
                    return usoContextualVino.sugerenciasCarta.map(({ plato }) => {
                      const motivo = motivoPlatoContextual(plato, vinoSeleccionado, idioma)
                      if (vistasDesc.has(motivo)) return null
                      vistasDesc.add(motivo)
                      return (
                        <article key={plato.id || plato.nombre} className={styles.contextDishItem}>
                          <strong>{plato.nombre}</strong>
                          <span>{[plato.categoria, motivo].filter(Boolean).join(' · ')}</span>
                        </article>
                      )
                    })
                  })()}
                </div>
              </>
            )}
            {usoContextualVino.resumen && <p className={styles.contextWineFoot}>{usoContextualVino.resumen}</p>}
          </div>
        )}
        <button
          onClick={() => toggleComparador(vinoSeleccionado)}
          style={{
            width: '100%', padding: '14px', borderRadius: 10, border: 'none', cursor: 'pointer', fontSize: 13, letterSpacing: '0.05em',
            background: vinosComparador.find(v => v.id === vinoSeleccionado.id) ? colorPrimario : '#f5f5f5',
            color: vinosComparador.find(v => v.id === vinoSeleccionado.id) ? '#fff' : '#888',
          }}>
          {vinosComparador.find(v => v.id === vinoSeleccionado.id) ? '✓ ' + i.quitarComparador : '+ ' + i.añadirComparador}
        </button>
      </div>
    </div>
    )
  }

  if (vista === 'carta') return (
    <div className={`${styles.shell} ${claseTipografia} ${!bannerArmoniaCerrado ? styles.shellWithBubble : ''} ${vinosComparador.length > 0 && bannerArmoniaCerrado ? styles.shellWithComparador : ''}`}>
      {disenoPdfActivo && <TemaDisenoPdf restaurante={restaurante} onFallo={marcarFalloDisenoPdf} />}
      {restaurante?.modo_prueba && (
        <PreviewModeBanner
          styles={styles}
          approved={previewAprobacion.aprobada}
          approving={previewAprobacion.loading}
          error={previewAprobacion.error}
          onApprove={data => aprobarPreviewPublica('carta', data)}
        />
      )}
      {restaurante?.modo_borrador && (
        <div className={styles.borradorBar}>
          <span>BORRADOR — VISTA PREVIA · Los cambios aún no están publicados</span>
        </div>
      )}
      {demoPresentacion && (
        <div className={styles.demoPresentationBar}>
          <span>Vista cliente · Carta</span>
          <a href="/demo/taberna-del-puerto">Volver a la muestra</a>
        </div>
      )}
      {!bannerArmoniaCerrado && (
        <button
          type="button"
          className={styles.armoniaBubble}
          style={vinosComparador.length > 0 ? { bottom: 'calc(82px + env(safe-area-inset-bottom))' } : undefined}
          aria-label="Sumiller virtual: ¿qué pido con mi plato?"
          onClick={() => irAArmonía('bubble')}
        >
          <span className={styles.armoniaBubbleIcon}>🍷</span>
          <span className={styles.armoniaBubbleText}>
            <span className={styles.armoniaBubbleLabel}>Sumiller virtual</span>
            <span className={styles.armoniaBubbleTitle}>¿Qué pido?</span>
          </span>
        </button>
      )}
      {disenoPdfActivo ? (
        <CabeceraDisenoPdf
          restaurante={restaurante}
          idioma={idioma}
          textos={i}
          heroStyle={heroStyle()}
          totalVinos={vinos.length}
          meta={!esRestauranteDemo(restaurante) && restaurante.ciudad ? ` · ${restaurante.ciudad}` : ''}
          experiencia={<ExperienceSignal experiencia={restaurante.experiencia_publica} />}
          onCambiarIdioma={() => setIdioma(idioma === 'es' ? 'en' : 'es')}
          onFallo={marcarFalloDisenoPdf}
        />
      ) : cabeceraNuevaActiva ? (
        <CabeceraBandaEstandar
          restaurante={restaurante}
          idioma={idioma}
          textos={i}
          heroStyle={heroStyle()}
          totalVinos={vinos.length}
          meta={!esRestauranteDemo(restaurante) && restaurante.ciudad ? ` · ${restaurante.ciudad}` : ''}
          experiencia={<ExperienceSignal experiencia={restaurante.experiencia_publica} />}
          onCambiarIdioma={() => setIdioma(idioma === 'es' ? 'en' : 'es')}
          onFallo={marcarFalloCabeceraNueva}
        />
      ) : (
      <header className={styles.hero} style={heroStyle()}>
        <div className={styles.heroTop}>
          <div>
            <p className={styles.kicker}>{i.carta}</p>
            <div className={restaurante?.logo_url ? styles.heroLockup : undefined}>
              {restaurante?.logo_url && (
                <span className={styles.logoFrame}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- Logo del restaurante: URL externa no controlada por next/image. */}
                  <img src={restaurante.logo_url} alt="" aria-hidden className={styles.logo} loading="lazy" />
                </span>
              )}
              <h1 className={styles.title}>{restaurante.nombre}</h1>
            </div>
            <a className={styles.heroCredit} href="/cartavinos" target="_blank" rel="noreferrer">
              Carta Viva <span style={{fontStyle:'italic',letterSpacing:'0.08em'}}>×</span> @cataconjuanjo
            </a>
            <p className={styles.meta}>{vinos.length} {i.referencias}{!esRestauranteDemo(restaurante) && restaurante.ciudad ? ` · ${restaurante.ciudad}` : ''}</p>
            <ExperienceSignal experiencia={restaurante.experiencia_publica} />
          </div>
          <button type="button" className={styles.langButton} aria-label="Cambiar idioma" onClick={() => setIdioma(idioma === 'es' ? 'en' : 'es')}>
            {idioma === 'es' ? 'EN' : 'ES'}
          </button>
        </div>

      </header>
      )}

      <main className={styles.content}>
        <section className={styles.searchPanel}>
          <div className={styles.searchRow}>
            <input
              className={styles.search}
              type="text"
              aria-label={i.buscar}
              placeholder={i.buscar}
              value={busqueda}
              onChange={e => setBusqueda(e.target.value)}
            />
            <button type="button" className={styles.filterButton} aria-expanded={mostrarFiltros} onClick={() => setMostrarFiltros(!mostrarFiltros)}>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{flexShrink:0}}><line x1="4" y1="6" x2="20" y2="6"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="11" y1="18" x2="13" y2="18"/></svg>
              {i.filtros}
            </button>
          </div>

          {mostrarFiltros && (
            <div className={styles.filters}>
              <div className={styles.chipRow}>
                {tipos.map(tipo => (
                  <button
                    key={tipo}
                    className={`${styles.chip} ${filtro === tipo ? styles.chipActive : ''}`}
                    type="button"
                    aria-pressed={filtro === tipo}
                    onClick={() => setFiltro(tipo)}
                    style={filtro === tipo ? { background: colorAcento, borderColor: colorAcento } : undefined}
                  >
                    {tipo === 'todos' ? i.todos : i.tipoLabel[tipo]}
                  </button>
                ))}
              </div>

              <div className={styles.filterLine}>
                <div className={styles.filterMeta}>
                  <span>{i.precioMaximo}</span>
                  <span>{precioMax ? `${precioMax} €` : i.sinLimite}</span>
                </div>
                <input
                  className={styles.range}
                  type="range"
                  aria-label={i.precioMaximo}
                  min={0}
                  max={precioMaximo}
                  step={5}
                  value={precioMax || precioMaximo}
                  onChange={e => setPrecioMax(parseInt(e.target.value) === precioMaximo ? null : parseInt(e.target.value))}
                  style={{ accentColor: colorPrimario }}
                />
              </div>

              <div className={styles.toggleRow}>
                <span>{i.soloInternacionales}</span>
                <button
                  type="button"
                  className={`${styles.switch} ${soloInternacional ? styles.switchOn : ''}`}
                  aria-label={i.soloInternacionales}
                  aria-pressed={soloInternacional}
                  onClick={() => setSoloInternacional(!soloInternacional)}
                  style={{ background: soloInternacional ? colorPrimario : '#d8d1c4' }}
                >
                  <span className={styles.switchKnob} />
                </button>
              </div>


              {filtroActivo && (
                <button className={styles.clearButton} onClick={limpiarFiltrosCarta}>
                  {i.limpiarFiltros}
                </button>
              )}
            </div>
          )}
        </section>

        {etiquetasPublicasActivas && (
          <section className={styles.viewModeSwitch} aria-label="Cambiar vista de carta">
            {[
              { id: 'referencias', label: i.vistaReferencias },
              { id: 'etiquetas', label: i.vistaEtiquetas },
            ].map(modo => (
              <button
                key={modo.id}
                type="button"
                className={`${styles.viewModeButton} ${modoCarta === modo.id ? styles.viewModeButtonActive : ''}`}
                aria-pressed={modoCarta === modo.id}
                onClick={() => setModoCarta(modo.id)}
                style={modoCarta === modo.id ? { background: colorPrimario, borderColor: colorPrimario } : undefined}
              >
                {modo.label}
              </button>
            ))}
          </section>
        )}

        <>
          <section className={styles.shortcutPanel} style={atajosVisibles > 0 && atajosVisibles < 3 ? { gridTemplateColumns: `repeat(${atajosVisibles}, minmax(0, 1fr))` } : undefined}>
            {vinosMenos30 > 0 && (
            <button
              type="button"
              className={`${styles.shortcut} ${precioMax === 30 ? styles.shortcutActive : ''}`}
              aria-pressed={precioMax === 30}
              aria-label="Menos de 30 euros"
              title="Menos de 30 euros"
              onClick={() => aplicarAtajo('menos30')} disabled={!vinosMenos30}>
              <span>
                <span className={styles.shortcutLabelFull}>Menos de 30 €</span>
                <span className={styles.shortcutLabelCompact} aria-hidden="true">&lt;30 €</span>
              </span>
              <small>{precioMax === 30 ? 'Toca para quitar' : `${vinosMenos30} vinos`}</small>
            </button>
            )}
            {vinosLocal > 0 && (
            <button
              type="button"
              className={`${styles.shortcut} ${soloLocal ? styles.shortcutActive : ''}`}
              aria-pressed={soloLocal}
              aria-label={esRestauranteDemo(restaurante) ? 'Vinos de la zona' : `Vinos de ${restaurante.ciudad || 'la zona'}`}
              title={esRestauranteDemo(restaurante) ? 'Vinos de la zona' : `Vinos de ${restaurante.ciudad || 'la zona'}`}
              onClick={() => aplicarAtajo('local')} disabled={!vinosLocal}>
              <span>
                <span className={styles.shortcutLabelFull}>{esRestauranteDemo(restaurante) ? 'Vinos de la zona' : `Vinos de ${restaurante.ciudad || 'la zona'}`}</span>
                <span className={styles.shortcutLabelCompact} aria-hidden="true">{esRestauranteDemo(restaurante) ? 'Zona' : (restaurante.ciudad || 'Zona')}</span>
              </span>
              <small>{soloLocal ? 'Toca para quitar' : `${vinosLocal} vinos`}</small>
            </button>
            )}
            {vinosCelebracion > 0 && (
            <button
              type="button"
              className={`${styles.shortcut} ${precioMin === 50 ? styles.shortcutActive : ''}`}
              aria-pressed={precioMin === 50}
              aria-label="Para celebrar"
              title="Para celebrar"
              onClick={() => aplicarAtajo('celebracion')} disabled={!vinosCelebracion}>
              <span>
                <span className={styles.shortcutLabelFull}>Para celebrar</span>
                <span className={styles.shortcutLabelCompact} aria-hidden="true">Celebrar</span>
              </span>
              <small>{precioMin === 50 ? 'Toca para quitar' : `${vinosCelebracion} vinos`}</small>
            </button>
            )}
            {vinosPorCopaTotal > 0 && (
            <button
              type="button"
              className={`${styles.shortcut} ${styles.shortcutCopa} ${soloCopa ? styles.shortcutActive : ''}`}
              aria-pressed={soloCopa}
              aria-label="Vinos por copa"
              title="Vinos por copa"
              onClick={() => aplicarAtajo('copa')} disabled={!vinosPorCopaTotal}>
              <span className={styles.shortcutCopaLabel}>
                <CopaIcon size={24} />
                <span>Vinos por copa</span>
              </span>
              <small>{vinosPorCopaTotal} vinos</small>
            </button>
            )}
          </section>
        </>

        {!busqueda && filtro === 'todos' && (
          <div className={styles.armoniaCard} style={{ borderLeftColor: colorAcento }}>
            <div className={styles.armoniaCardContent}>
              <p className={styles.armoniaCardTitle} style={{ color: colorPrimario }}>¿No sabes qué pedir?</p>
              <p className={styles.armoniaCardSub}>Dinos tu plato y te recomendamos el vino ideal</p>
            </div>
            <button
              type="button"
              className={styles.armoniaCardBtn}
              style={{ background: colorAcento }}
              onClick={() => irAArmonía('card')}
            >
              Probar →
            </button>
          </div>
        )}

        {etiquetasPublicasActivas && modoCarta === 'etiquetas' && (
          <section className={styles.labelGallerySection}>
            <div className={styles.labelGalleryHead}>
              <div>
                <h2 className={styles.sectionTitle}>{i.vistaEtiquetas}</h2>
                <p className={styles.sectionSub}>{vinosFiltrados.length} {i.referencias}</p>
              </div>
            </div>
            <div className={styles.labelGrid}>
              {(() => {
                const precioEfectivo = v => Number(v.precio_botella) || Number(v.precio_copa) || Infinity
                const tiposConVinos = tiposOrdenados.filter(t => vinosFiltrados.some(v => v.tipo === t))
                const tiposAMostrar = filtro !== 'todos' ? tiposConVinos.filter(t => t === filtro) : tiposConVinos
                const mostrarRotulos = filtro === 'todos' && tiposAMostrar.length > 1
                return tiposAMostrar.flatMap((tipo, idx) => {
                  const grupo = vinosFiltrados
                    .filter(v => v.tipo === tipo)
                    .sort((a, b) => precioEfectivo(a) - precioEfectivo(b))
                  if (!grupo.length) return []
                  return [
                    mostrarRotulos && (
                      <div key={`head-${tipo}`} className={styles.labelTypeHead} style={idx > 0 ? { marginTop: 8 } : undefined}>
                        <RacimoIcon color={tipoDot[tipo] || colorPrimario} size={14} />
                        <span>{i.tipoPlural[tipo]}</span>
                        <div />
                      </div>
                    ),
                    ...grupo.map(vino => renderEtiquetaCard(vino)),
                  ].filter(Boolean)
                })
              })()}
            </div>
          </section>
        )}

        {vinosFiltrados.length === 0 && (
          <div className={styles.empty}>{i.sinResultados}</div>
        )}

        {modoCarta === 'referencias' && !disenoPdfActivo && tiposCartaOrdenados.map(tipo => renderBloqueTipo(tipo, vinosFiltrados))}
        {modoCarta === 'referencias' && disenoPdfActivo && (
          <ListadoDisenoPdf
            restaurante={restaurante}
            vinos={vinosFiltrados}
            idioma={idioma}
            textos={i}
            soloCopa={soloCopa}
            onAbrir={vino => abrirFichaVino(vino)}
            onComparar={toggleComparador}
            enComparador={vino => Boolean(vinosComparador.find(vc => vc.id === vino.id))}
            comparadorLleno={vinosComparador.length >= 4}
            etiquetasVino={etiquetasVino}
            notaSeleccion={vino => notaCorta(limpiarNotaSeleccion(seleccionDeVino(vino)?.nota_personal))}
            onFallo={marcarFalloDisenoPdf}
          />
        )}

      </main>

      <footer className={styles.brandCredit}>
        <p className={styles.priceLegal}>{disenoPdfActivo
          ? <PieDisenoPdf restaurante={restaurante} idioma={idioma} onFallo={marcarFalloDisenoPdf} />
          : (restaurante?.carta_pie_texto || 'Los precios de esta carta están indicados en Euros € e incluyen el 10% de IVA.')}</p>
        <a href="/cartavinos" target="_blank" rel="noreferrer">Carta Viva <span style={{fontStyle:'italic',letterSpacing:'0.08em'}}>×</span> @cataconjuanjo</a>
      </footer>

      {vinosComparador.length > 0 ? (
        <div className={`${styles.compareBar} ${styles.compareBarReplace}`} style={{ background: colorPrimario }}>
          <p className={styles.compareText}>
            {vinosComparador.length} {vinosComparador.length === 1 ? i.vinoSingular : i.vinosPlural}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              className={styles.compareAction}
              onClick={() => { setMostrarComparador(true); cargarPerfiles(vinosComparador) }}
              style={{ color: colorPrimario }}
              disabled={vinosComparador.length < 2}
              title={vinosComparador.length < 2 ? i.añadirOtroVino : undefined}
              aria-label={vinosComparador.length < 2 ? i.añadirOtroVino : i.comparar}
            >
              {vinosComparador.length < 2 ? i.añadirOtroVino : `${i.comparar} →`}
            </button>
            <button
              onClick={() => setVinosComparador([])}
              aria-label={i.cerrarComparador}
              style={{ background: 'none', border: 'none', color: 'rgba(255,250,243,0.65)', cursor: 'pointer', fontSize: 22, padding: '2px 4px', lineHeight: 1, display: 'flex', alignItems: 'center' }}
            >×</button>
          </div>
        </div>
      ) : (
        <BottomNav
          vista={vista}
          onCartaClick={() => setVista('carta')}
          onSommelierClick={() => irAArmonía('tab')}
          colorPrimario={colorPrimario}
          i={i}
        />
      )}
    </div>
  )

  const mostrarDockSeleccionPlatos = modoSommelier === 'platos' && platosSeleccionados.length > 0 && !hojaSeleccionAbierta
  const textoPlatosDock = n => idioma === 'en' ? (n === 1 ? 'dish' : 'dishes') : (n === 1 ? 'plato' : 'platos')
  // Vaciar selección (× de la barra y «Nueva consulta»): borra platos y
  // recomendación y cierra la hoja. Nada se inserta ni se quita por encima de
  // la lista, así que la lista no se mueve (#80).
  function vaciarSeleccionSommelier() {
    setPlatosSeleccionados([])
    setRespuesta('')
    setHistorialSommelier([])
    setConsultaLibre('')
    setHojaSeleccionAbierta(false)
    setAvisoSeleccion(idioma === 'en' ? 'Selection cleared' : 'Selección vaciada')
  }

  if (vista === 'sommelier' && restaurante?.modo_borrador) return (
    <div className={`${styles.shell} ${claseTipografia}`}>
      <div className={styles.borradorBar}>
        <span>BORRADOR — VISTA PREVIA · Los cambios aún no están publicados</span>
      </div>
      <div className={styles.sommelierBorradorMsg}>
        <p>El sumiller virtual no está disponible en la vista previa del borrador.</p>
        <button type="button" onClick={() => setVista('carta')}>Ver carta</button>
      </div>
    </div>
  )

  if (vista === 'sommelier') return (
    <div className={modoSommelier === 'platos' ? `${styles.shell} ${claseTipografia} ${styles.shellWithSelectionDock}` : `${styles.shell} ${claseTipografia}`}>
      {disenoPdfActivo && <TemaDisenoPdf restaurante={restaurante} onFallo={marcarFalloDisenoPdf} />}
      {restaurante?.modo_prueba && (
        <PreviewModeBanner
          styles={styles}
          approved={previewAprobacion.aprobada}
          approving={previewAprobacion.loading}
          error={previewAprobacion.error}
          onApprove={data => aprobarPreviewPublica('carta', data)}
        />
      )}
      {demoPresentacion && (
        <div className={styles.demoPresentationBar}>
          <span>Vista cliente · Armonía</span>
          <a href="/demo/taberna-del-puerto">Volver a la muestra</a>
        </div>
      )}
      {disenoPdfActivo ? (
        <CabeceraDisenoPdf
          restaurante={restaurante}
          idioma={idioma}
          textos={i}
          kicker={i.sommelier}
          heroStyle={heroStyle()}
          totalVinos={vinos.length}
          meta={!esRestauranteDemo(restaurante) && restaurante.ciudad ? ` · ${restaurante.ciudad}` : ''}
          experiencia={<ExperienceSignal experiencia={restaurante.experiencia_publica} />}
          onCambiarIdioma={() => setIdioma(idioma === 'es' ? 'en' : 'es')}
          onFallo={marcarFalloDisenoPdf}
        />
      ) : cabeceraNuevaActiva ? (
        <CabeceraBandaEstandar
          restaurante={restaurante}
          idioma={idioma}
          textos={i}
          kicker={i.sommelier}
          heroStyle={heroStyle()}
          totalVinos={vinos.length}
          meta={!esRestauranteDemo(restaurante) && restaurante.ciudad ? ` · ${restaurante.ciudad}` : ''}
          experiencia={<ExperienceSignal experiencia={restaurante.experiencia_publica} />}
          onCambiarIdioma={() => setIdioma(idioma === 'es' ? 'en' : 'es')}
          onFallo={marcarFalloCabeceraNueva}
        />
      ) : (
      <header className={styles.hero} style={heroStyle()}>
        <div className={styles.heroTop}>
          <div>
            <p className={styles.kicker}>{i.sommelier}</p>
            <div className={restaurante?.logo_url ? styles.heroLockup : undefined}>
              {restaurante?.logo_url && (
                <span className={styles.logoFrame}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- Logo del restaurante: URL externa no controlada por next/image. */}
                  <img src={restaurante.logo_url} alt="" aria-hidden className={styles.logo} loading="lazy" />
                </span>
              )}
              <h1 className={styles.title}>{restaurante.nombre}</h1>
            </div>
            <a className={styles.heroCredit} href="/cartavinos" target="_blank" rel="noreferrer">
              Carta Viva <span style={{fontStyle:'italic',letterSpacing:'0.08em'}}>×</span> @cataconjuanjo
            </a>
            <p className={styles.meta}>{[restaurante.ciudad, `${platos.length} ${platos.length === 1 ? 'plato disponible' : 'platos disponibles'}`].filter(Boolean).join(' · ')}</p>
            <ExperienceSignal experiencia={restaurante.experiencia_publica} />
          </div>
          <button className={styles.langButton} onClick={() => setIdioma(idioma === 'es' ? 'en' : 'es')}>
            {idioma === 'es' ? 'EN' : 'ES'}
          </button>
        </div>

      </header>
      )}

      <main className={styles.content}>
        <GarantiaContraste />
        <section className={styles.sommelierIntro}>
          <h2 className={styles.sommelierTitle}>{modoSommelier === 'quiz' ? i.recomendame : modoSommelier === 'vino' ? i.vinoManda : modoSommelier === 'duelo' ? i.duelo : i.quePedir}</h2>
          <p className={styles.sommelierText}>{modoSommelier === 'quiz' ? i.quizSubtitulo : modoSommelier === 'vino' ? i.vinoMandaSub : modoSommelier === 'duelo' ? i.dueloSub : i.seleccionaPlatos}</p>
          <div className={`${styles.sommelierModeTabs}${dueloActivo ? ` ${styles.sommelierModeTabsWith4}` : ''}`}>
            {[
              { id: 'platos', label: i.porPlatos },
              { id: 'quiz', label: i.recomendame },
              { id: 'vino', label: i.vinoManda },
              ...(dueloActivo ? [{ id: 'duelo', label: i.duelo }] : []),
            ].map(m => {
              const isActive = modoSommelier === m.id
              return (
                <button
                  key={m.id}
                  className={isActive ? styles.sommelierModeActive : ''}
                  onClick={() => {
                    setModoSommelier(m.id)
                    setRespuesta('')
                    setRespuestaQuiz('')
                    setHistorialSommelier([])
                    setInputSeguimiento('')
                    trackArmoniaEvento(restaurante?.id, `armonia_modo_${m.id}`)
                  }}
                  {...(m.id === 'duelo' ? { 'data-duelo': 'true' } : {})}
                >
                  {m.label}
                </button>
              )
            })}
          </div>
        </section>

        {modoSommelier === 'quiz' && (() => {
          const preguntas = [
            { id: 'tipo', q: i.quizQ1, ops: [
              { v: 'blanco', l: i.tipoLabel.blanco }, { v: 'tinto', l: i.tipoLabel.tinto }, { v: 'espumoso', l: i.tipoLabel.espumoso },
              { v: 'rosado', l: i.tipoLabel.rosado }, { v: 'generoso', l: i.tipoLabel.generoso }, { v: null, l: idioma === 'en' ? 'No preference' : 'Me da igual' },
            ]},
            { id: 'estilo', q: i.quizQ2, ops: [
              { v: 'fresco', l: idioma === 'en' ? 'Fresh & light' : 'Fresco y ligero' },
              { v: 'cuerpo', l: idioma === 'en' ? 'Medium-bodied' : 'Con cuerpo' },
              { v: 'potente', l: idioma === 'en' ? 'Full & powerful' : 'Potente' },
              { v: 'dulce', l: idioma === 'en' ? 'Sweet' : 'Dulce' },
            ]},
            { id: 'comida', q: i.quizQ3, ops: [
              { v: 'pescado', l: idioma === 'en' ? 'Fish / seafood' : 'Pescado / marisco' },
              { v: 'carne', l: idioma === 'en' ? 'Meat / stew' : 'Carne / guiso' },
              { v: 'ligero', l: idioma === 'en' ? 'Light bites' : 'Algo ligero' },
              { v: 'solo', l: idioma === 'en' ? 'Just the wine' : 'Solo el vino' },
              { v: 'variado', l: idioma === 'en' ? 'Sharing / mixed' : 'Variado / compartimos' },
            ]},
            { id: 'precio', q: i.quizQ4, ops: [
              { v: '25', l: idioma === 'en' ? 'Up to 25€' : 'Hasta 25€' },
              { v: '50', l: idioma === 'en' ? 'Up to 50€' : 'Hasta 50€' },
              { v: '100', l: idioma === 'en' ? 'Up to 100€' : 'Hasta 100€' },
              { v: 'sin', l: idioma === 'en' ? 'No limit' : 'Sin límite' },
            ]},
          ]
          const preguntaActual = preguntas[pasoQuiz - 1]
          return (
            <section className={styles.selectedPanel} style={{ maxWidth: 480 }}>
              {pasoQuiz <= 4 ? (
                <>
                  <div style={{ display: 'flex', gap: 4, marginBottom: 20 }}>
                    {[1,2,3,4].map(n => (
                      <div key={n} style={{ flex: 1, height: 3, borderRadius: 2, background: n <= pasoQuiz ? colorAcento : '#e8e8e8' }} />
                    ))}
                  </div>
                  <p className={styles.selectedHead} style={{ fontSize: 17, marginBottom: 16 }}>{preguntaActual.q}</p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {preguntaActual.ops.map(op => (
                      <button key={String(op.v)} onClick={() => responderQuiz(preguntaActual.id, op.v)} style={{
                        padding: '13px 16px', border: `1px solid ${respuestasQuiz[preguntaActual.id] === op.v ? colorAcento : '#e8e8e8'}`,
                        borderRadius: 10, cursor: 'pointer', fontSize: 15, textAlign: 'left', fontWeight: 300,
                        background: respuestasQuiz[preguntaActual.id] === op.v ? colorAcento : '#fff',
                        color: respuestasQuiz[preguntaActual.id] === op.v ? '#fff' : '#333',
                      }}>
                        {op.l}
                      </button>
                    ))}
                  </div>
                  {pasoQuiz > 1 && (
                    <button onClick={() => setPasoQuiz(pasoQuiz - 1)} style={{ marginTop: 14, background: 'none', border: 'none', color: '#bbb', cursor: 'pointer', fontSize: 13 }}>
                      {i.quizAtras}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 20 }}>
                    {preguntas.map(p => {
                      const op = p.ops.find(o => o.v === respuestasQuiz[p.id])
                      return op ? <span key={p.id} style={{ background: colorAcento, color: '#fff', borderRadius: 20, padding: '4px 12px', fontSize: 12 }}>{op.l}</span> : null
                    })}
                  </div>
                  {cargandoIA && !respuestaQuiz && <p className={styles.sommelierText}>{i.consultando}</p>}
                  {respuestaQuiz && (() => {
                    const recom = vinosDeRespuesta(respuestaQuiz, vinos)
                    return recom.length > 0 ? (
                      <>
                        <div className={styles.recomendadorGrid}>
                          {recom.map(({ vino, argumento }) => (
                            <article
                              key={vino.id}
                              className={styles.recomendadorCard}
                              onClick={() => abrirFichaVino(vino)}
                              role="button"
                              tabIndex={0}
                              onKeyDown={event => activarConTeclado(event, () => abrirFichaVino(vino))}
                            >
                              <p className={styles.recomendadorCardNombre}>{nombreVinoCarta(vino)}</p>
                              {vino.bodega && <p className={styles.recomendadorCardBodega}>{vino.bodega}</p>}
                              {argumento && <p className={styles.recomendadorArgumento}>{argumento}</p>}
                              {(precioValido(vino.precio_copa) || precioValido(vino.precio_botella)) && (
                                <p className={styles.recomendadorPrecio}>
                                  {precioValido(vino.precio_copa) ? precioCopaCarta(vino.precio_copa) + ' copa' : ''}
                                  {precioValido(vino.precio_copa) && precioValido(vino.precio_botella) ? ' · ' : ''}
                                  {precioValido(vino.precio_botella) ? precioBotellaCarta(vino.precio_botella) + ' botella' : ''}
                                </p>
                              )}
                            </article>
                          ))}
                        </div>
                        <p className={styles.aiResultNotice}>{i.avisoIaResultado}</p>
                      </>
                    ) : (
                      <>
                        <p className={styles.answerText} style={{ whiteSpace: 'pre-wrap', marginBottom: 16 }}>{respuestaQuiz}</p>
                        <p className={styles.aiResultNotice}>{i.avisoIaResultado}</p>
                      </>
                    )
                  })()}
                  <button onClick={reiniciarQuiz} className={styles.clearButton} style={{ color: '#fffaf3', borderColor: 'rgba(255,250,243,0.2)', marginTop: 8 }}>
                    {i.quizEmpezar}
                  </button>
                </>
              )}
            </section>
          )
        })()}

        {modoSommelier === 'vino' && (
          <section className={styles.selectedPanel}>
            <p className={styles.selectedHead}>{vinoMandatoCliente ? i.vinoElegido : i.eligeVino}</p>

            {vinoMandatoCliente ? (
              <article
                className={styles.wineChoiceCard}
                role="button"
                tabIndex={0}
                onClick={() => abrirFichaVino(vinoMandatoCliente)}
                onKeyDown={event => activarConTeclado(event, () => abrirFichaVino(vinoMandatoCliente))}
              >
                <div>
                  <h3>{nombreVinoCarta(vinoMandatoCliente)}</h3>
                  <p>{[vinoMandatoCliente.bodega, normUvas(vinoMandatoCliente.uva), vinoMandatoCliente.region].filter(Boolean).join(' · ')}</p>
                </div>
                <strong>{precioBotellaCarta(vinoMandatoCliente.precio_botella)}</strong>
              </article>
            ) : (
              <>
                <input
                  className={styles.darkSearch}
                  type="text"
                  aria-label={i.buscarVino}
                  placeholder={i.buscarVino}
                  value={busquedaVinoSommelier}
                  onChange={e => setBusquedaVinoSommelier(e.target.value)}
                />
                <div className={styles.wineChoiceList}>
                  {vinosSommelierFiltrados.map(vino => (
                    <button
                      key={vino.id}
                      type="button"
                      className={styles.wineChoiceButton}
                      onClick={() => { setVinoMandatoCliente(vino); setRespuesta(''); setHistorialSommelier([]) }}
                    >
                      <span className={styles.dot} style={{ background: tipoDot[vino.tipo] || colorPrimario }} />
                      <span>
                        <strong>{nombreVinoCarta(vino)}</strong>
                        <em>{[vino.bodega, normUvas(vino.uva), vino.region].filter(Boolean).join(' · ')}</em>
                      </span>
                      <b>{precioBotellaCarta(vino.precio_botella)}</b>
                    </button>
                  ))}
                </div>
              </>
            )}

            {vinoMandatoCliente && (
              <div style={{ display: 'grid', gap: 8, marginTop: 14 }}>
                <button
                  className={styles.recommendButton}
                  onClick={preguntarPlatosParaVino}
                  disabled={cargandoIA}
                  style={{ background: cargandoIA ? '#8d8578' : colorAcento }}
                >
                  {cargandoIA ? i.consultando : i.platosParaVino}
                </button>
                <button
                  className={styles.clearButton}
                  onClick={() => { setVinoMandatoCliente(null); setRespuesta(''); setHistorialSommelier([]) }}
                  style={{ color: '#fffaf3', borderColor: 'rgba(255,250,243,0.2)' }}
                >
                  {i.nuevaConsulta}
                </button>
              </div>
            )}

            {respuesta && (
              <div className={styles.answerBox}>
                <p className={styles.selectedHead}>{i.sommelier}</p>
                <p className={styles.answerText}>{respuesta.trim()}</p>
                <p className={styles.aiResultNotice}>{i.avisoIaResultado}</p>
              </div>
            )}
          </section>
        )}

        {modoSommelier === 'duelo' && dueloActivo && (
          <DuelCartaView
            vinos={vinos}
            slug={slug}
            restauranteId={restaurante?.id}
            colorAcento={colorAcento}
            colorPrimario={colorPrimario}
            colorFondo={restaurante?.color_fondo || '#f4f1eb'}
            onBack={() => setModoSommelier('platos')}
            onWineSelect={(vino, stats) => abrirFichaVino(vino, stats)}
            idioma={idioma}
            i={i}
          />
        )}

        {modoSommelier === 'platos' && <section className={styles.dishSearchPanel}>
          <div className={styles.searchRow}>
            <input
              className={styles.search}
              type="text"
              aria-label={i.buscarPlato}
              placeholder={i.buscarPlato}
              value={busquedaPlatos}
              onChange={e => setBusquedaPlatos(e.target.value)}
            />
            {busquedaPlatos && (
              <button
                type="button"
                className={styles.filterButton}
                onClick={() => setBusquedaPlatos('')}
              >
                {i.limpiarFiltros}
              </button>
            )}
          </div>
        </section>}

        {modoSommelier === 'platos' && platosSeleccionados.length > 0 && hojaSeleccionAbierta && (
          <div className={styles.selectionSheetLayer}>
          <button
            type="button"
            className={styles.selectionSheetBackdrop}
            aria-label={idioma === 'en' ? 'Close selection' : 'Cerrar selección'}
            tabIndex={-1}
            onClick={cerrarHojaSeleccion}
          />
          <div
            ref={hojaSeleccionRef}
            className={styles.selectionSheet}
            role="dialog"
            aria-modal="true"
            aria-labelledby="hoja-seleccion-titulo"
            tabIndex={-1}
          >
          <div className={styles.selectionSheetBar}>
            <span className={styles.selectionSheetHandle} aria-hidden="true" />
            <button
              type="button"
              className={styles.selectionSheetClose}
              aria-label={idioma === 'en' ? 'Close selection' : 'Cerrar selección'}
              onClick={cerrarHojaSeleccion}
            >
              ×
            </button>
          </div>
          <section className={styles.selectedPanel} id="seleccion-sommelier">
            <p className={styles.selectedHead} id="hoja-seleccion-titulo">{i.tuSeleccion}</p>
            {platosSeleccionados.map((p, idx) => (
              <div
                key={p.id || idx}
                className={styles.selectedDish}
                onClick={() => setPlatosSeleccionados(platosSeleccionados.filter((_, j) => j !== idx))}
              >
                <p className={styles.selectedDishName}>{p.nombre}</p>
                <span className={styles.selectedRemove}>×</span>
              </div>
            ))}

            <p className={styles.selectedHead} style={{ marginTop: 14 }}>{i.comoQuieres}</p>
            <div className={styles.modeGrid}>
              {[
                { id: 'botella', label: i.unaBotella, desc: i.paraMesa },
                { id: 'copa', label: i.porCopas, desc: i.porPlato },
                { id: 'sucesion', label: i.sucesionCopas, desc: i.arcoPlato },
              ].map(m => (
                <button
                  key={m.id}
                  className={`${styles.modeButton} ${modoMesa === m.id ? styles.modeButtonActive : ''}`}
                  onClick={() => setModoMesa(m.id)}
                >
                  <span className={styles.modeLabel}>{m.label}</span>
                  <span className={styles.modeDesc}>{m.desc}</span>
                </button>
              ))}
            </div>

            <textarea
              value={consultaLibre}
              onChange={e => setConsultaLibre(e.target.value)}
              placeholder={i.consultaLibrePlaceholder}
              maxLength={200}
              rows={2}
              style={{
                width: '100%', boxSizing: 'border-box', marginTop: 12,
                padding: '10px 12px', border: '1px solid #e8e1d5', borderRadius: 8,
                fontSize: 14, fontFamily: 'inherit', color: '#333', background: '#fafaf8',
                resize: 'none', outline: 'none',
              }}
            />

            <button
              className={styles.recommendButton}
              onClick={() => { pedidoDesdeHojaRef.current = true; preguntarSommelier() }}
              disabled={cargandoIA}
              style={{ background: cargandoIA ? '#8d8578' : colorAcento }}
            >
              {cargandoIA ? i.consultando : i.pedirRecomendacion}
            </button>

            {respuesta && (
              <div className={styles.answerBox} aria-live="polite" ref={respuestaHojaRef}>
                <p className={styles.selectedHead}>{i.sommelier}</p>
                <p className={styles.answerText}>{respuesta.trim()}</p>
                <p className={styles.aiResultNotice}>{i.avisoIaResultado}</p>

                <div className={styles.answerActions}>
                  {/* Carta: cierra la hoja y conserva selección y recomendación
                      (la barra vuelve al regresar a ¿Qué pido?). */}
                  <button type="button" onClick={() => { setHojaSeleccionAbierta(false); setVista('carta') }}>{i.carta}</button>
                  <button type="button" onClick={vaciarSeleccionSommelier}>
                    {i.nuevaConsulta}
                  </button>
                </div>
              </div>
            )}
          </section>
          </div>
          </div>
        )}

        {modoSommelier === 'platos' && platosSommelierFiltrados.length === 0 && (
          <div className={styles.empty}>{i.sinPlatos}</div>
        )}

        {modoSommelier === 'platos' && categoriasPlatos.map(categoria => {
          const grupo = platosSommelierFiltrados.filter(p => (p.categoria || 'Otros') === categoria)
          if (!grupo.length) return null
          const abierta = Boolean(busquedaPlatosLimpia) || categoriaPlatoAbierta === categoria
          const seleccionadosEnCategoria = grupo.filter(plato => platosSeleccionados.some(s => s.id === plato.id)).length
          return (
            <section key={categoria} className={styles.accordionSection}>
              <button
                type="button"
                className={styles.accordionHead}
                onClick={() => setCategoriaPlatoAbierta(categoriaPlatoAbierta === categoria ? '' : categoria)}
                aria-expanded={abierta}
              >
                <div>
                  <h2 className={styles.sectionTitle}>{categoria}</h2>
                  <p className={styles.sectionSub}>
                    {grupo.length} {grupo.length === 1 ? 'plato' : 'platos'}{seleccionadosEnCategoria ? ` · ${seleccionadosEnCategoria} seleccionados` : ''}
                  </p>
                </div>
                <span className={styles.accordionIcon}>{abierta ? '−' : '+'}</span>
              </button>
              {abierta && <div className={styles.dishList}>
                {grupo.map(p => {
                  const seleccionado = platosSeleccionados.some(s => s.id === p.id)
                  return (
                    <article
                      key={p.id}
                      className={`${styles.dishCard} ${p.foto_url ? styles.dishCardWithPhoto : ''} ${seleccionado ? styles.dishSelected : ''}`}
                      onClick={() => {
                        if (seleccionado) setPlatosSeleccionados(platosSeleccionados.filter(s => s.id !== p.id))
                        else setPlatosSeleccionados([...platosSeleccionados, p])
                        setRespuesta('')
                      }}
                    >
                      {p.foto_url && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={p.foto_url} alt="" className={styles.dishPhoto} loading="lazy" />
                      )}
                      <div>
                        <h3 className={styles.dishName}>{p.nombre}</h3>
                      </div>
                      <div>
                        {Number(p.precio) > 0 && <p className={styles.dishPrice}>{formatoMoneda(p.precio, { decimales: 2, miles: 'always' })}</p>}
                        <span className={styles.dishAdd} style={{ color: seleccionado ? colorPrimario : '#c7b99a' }}>
                          {seleccionado ? '✓' : '+'}
                        </span>
                      </div>
                    </article>
                  )
                })}
              </div>}
            </section>
          )
        })}
        {mostrarDockSeleccionPlatos && (
          <div className={styles.selectionDock}>
            <button
              type="button"
              className={styles.selectionDockClear}
              aria-label={idioma === 'en' ? 'Clear selection' : 'Vaciar selección'}
              title={idioma === 'en' ? 'Clear selection' : 'Vaciar selección'}
              onClick={vaciarSeleccionSommelier}
            >
              ×
            </button>
            <button
              ref={dockSeleccionRef}
              type="button"
              className={styles.selectionDockMain}
              aria-haspopup="dialog"
              aria-expanded={false}
              onClick={() => setHojaSeleccionAbierta(true)}
            >
              <span className={styles.selectionDockCount}>
                <strong>{platosSeleccionados.length}</strong> {textoPlatosDock(platosSeleccionados.length)}
              </span>
              <span className={styles.selectionDockCta}>
                {respuesta
                  ? (idioma === 'en' ? 'See recommendation' : 'Ver recomendación')
                  : i.pedirRecomendacion} →
              </span>
            </button>
          </div>
        )}
        <p className={styles.srOnly} role="status" aria-live="polite">{avisoSeleccion}</p>
      </main>

      <BottomNav
        vista={vista}
        onCartaClick={() => setVista('carta')}
        onSommelierClick={() => irAArmonía('tab')}
        colorPrimario={colorPrimario}
        i={i}
      />
    </div>
  )

  return (
    <div style={{ minHeight: '100vh', background: 'var(--color-fondo, #fafafa)', fontFamily: 'system-ui, sans-serif', paddingBottom: 80 }}>
      {restaurante?.modo_prueba && (
        <PreviewModeBanner
          styles={styles}
          approved={previewAprobacion.aprobada}
          approving={previewAprobacion.loading}
          error={previewAprobacion.error}
          onApprove={data => aprobarPreviewPublica('carta', data)}
        />
      )}
      {restaurante?.modo_borrador && (
        <div className={styles.borradorBar}>
          <span>BORRADOR — VISTA PREVIA · Los cambios aún no están publicados</span>
        </div>
      )}

      {/* Header */}
      <div style={{ background: colorPrimario, padding: '36px 24px 24px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div>
            {restaurante.logo_url && (
              // eslint-disable-next-line @next/next/no-img-element -- Logo configurable del restaurante en vista legacy.
              <img src={restaurante.logo_url} alt={restaurante.nombre} loading="lazy" style={{ height: 48, maxWidth: 160, objectFit: 'contain', marginBottom: 16, display: 'block' }} />
            )}
            <h1 style={{ fontSize: 30, fontWeight: 300, color: '#fff', margin: '0 0 6px', fontFamily: fontTitulo }}>{restaurante.nombre}</h1>
            <p style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)', margin: 0 }}>{vinos.length} {i.referencias}{!esRestauranteDemo(restaurante) && restaurante.ciudad ? ` · ${restaurante.ciudad}` : ''}</p>
            {restaurante.experiencia_publica && (
              <div style={{ marginTop: 14, borderLeft: '2px solid rgba(255,250,243,0.52)', paddingLeft: 12, maxWidth: 420 }}>
                <p style={{ margin: '0 0 4px', color: 'rgba(255,250,243,0.64)', fontSize: 10, fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase' }}>{restaurante.experiencia_publica.badge}</p>
                <strong style={{ display: 'block', color: '#fffaf3', fontSize: 17, lineHeight: 1.18 }}>{restaurante.experiencia_publica.headline}</strong>
                <p style={{ margin: '5px 0 0', color: 'rgba(255,250,243,0.72)', fontSize: 12, lineHeight: 1.45 }}>{restaurante.experiencia_publica.text}</p>
              </div>
            )}
          </div>
          <button onClick={() => setIdioma(idioma === 'es' ? 'en' : 'es')} style={{ background: 'rgba(255,255,255,0.15)', border: 'none', color: '#fff', fontSize: 13, padding: '6px 14px', borderRadius: 8, cursor: 'pointer', flexShrink: 0, marginTop: 4 }}>
            {idioma === 'es' ? 'EN' : 'ES'}
          </button>
        </div>
      </div>


      {vista === 'carta' && (
        <div>
          {/* Buscador */}
          <div style={{ padding: '12px 16px', background: '#fff', borderBottom: '1px solid #f0f0f0' }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                aria-label={i.buscar}
                placeholder={i.buscar}
                value={busqueda}
                onChange={e => setBusqueda(e.target.value)}
                style={{ flex: 1, padding: '11px 14px', border: '1px solid #e8e8e8', borderRadius: 10, fontSize: 15, outline: 'none', color: '#111', background: '#fafafa' }}
              />
              <button type="button" aria-expanded={mostrarFiltros} onClick={() => setMostrarFiltros(!mostrarFiltros)} style={{
                padding: '11px 16px', borderRadius: 10, cursor: 'pointer',
                background: mostrarFiltros ? `${colorPrimario}12` : '#fafafa',
                color: mostrarFiltros ? colorPrimario : '#888',
                border: `1px solid ${mostrarFiltros ? colorPrimario : '#e8e8e8'}`,
                fontWeight: mostrarFiltros ? 600 : 400, fontSize: 13,
              }}>
                {i.filtros}{filtroActivo ? ' ·' : ''}
              </button>
            </div>

            {mostrarFiltros && (
              <div style={{ paddingTop: 12 }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 }}>
                  {tipos.map(t => (
                    <button key={t} type="button" aria-pressed={filtro === t} onClick={() => setFiltro(t)} style={{
                      padding: '6px 16px', borderRadius: 20, fontSize: 12, cursor: 'pointer',
                      background: filtro === t ? colorPrimario : 'transparent',
                      color: filtro === t ? '#fff' : '#aaa',
                      border: filtro === t ? `1px solid ${colorPrimario}` : '1px solid #e8e8e8'
                    }}>
                      {t === 'todos' ? i.todos : i.tipoLabel[t]}
                    </button>
                  ))}
                </div>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                    <span style={{ fontSize: 12, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{i.precioMaximo}</span>
                    <span style={{ fontSize: 13, color: '#111', fontWeight: 500 }}>{precioMax ? `${precioMax} €` : i.sinLimite}</span>
                  </div>
                  <input type="range" aria-label={i.precioMaximo} min={0} max={precioMaximo} step={5}
                    value={precioMax || precioMaximo}
                    onChange={e => setPrecioMax(parseInt(e.target.value) === precioMaximo ? null : parseInt(e.target.value))}
                    style={{ width: '100%', accentColor: colorPrimario }}
                  />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 12 }}>
                  <span style={{ fontSize: 12, color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{i.soloInternacionales}</span>
                  <button type="button" aria-label={i.soloInternacionales} aria-pressed={soloInternacional} onClick={() => setSoloInternacional(!soloInternacional)} style={{
                    width: 44, minHeight: 44, border: 'none', padding: 0, borderRadius: 22, background: soloInternacional ? colorPrimario : '#e0e0e0',
                    cursor: 'pointer', position: 'relative', transition: 'background 0.2s', flexShrink: 0
                  }}>
                    <span style={{ width: 20, height: 20, borderRadius: '50%', background: '#fff', position: 'absolute', top: 12, left: soloInternacional ? 22 : 2, transition: 'left 0.2s' }} />
                  </button>
                </div>
                {(precioMax || filtro !== 'todos') && (
                  <button onClick={() => { setPrecioMax(null); setFiltro('todos'); setSoloInternacional(false) }} style={{
                    marginTop: 10, background: 'none', border: 'none', fontSize: 12, color: '#aaa',
                    cursor: 'pointer', textDecoration: 'underline', padding: 0
                  }}>
                    {i.limpiarFiltros}
                  </button>
                )}
              </div>
            )}
          </div>
{/* Selección especial */}
{seleccion.length > 0 && !busqueda && filtro === 'todos' && !precioMax && (
  <div style={{ padding: '16px 16px 0' }}>

    {/* Cabecera selección */}
    {seleccionJuanjo.length > 0 && <div style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
        <div style={{ width: 3, height: 36, background: colorPrimario, borderRadius: 2, flexShrink: 0 }} />
        <div>
          <p style={{ fontSize: 9, color: '#aaa', letterSpacing: '0.15em', textTransform: 'uppercase', margin: '0 0 2px' }}>{i.seleccionEspecial}</p>
          <p style={{ fontSize: 14, fontWeight: 500, color: '#111', margin: 0 }}>@cataconjuanjo</p>
          <p style={{ fontSize: 11, color: '#aaa', margin: 0, letterSpacing: '0.04em' }}>WSET Level 3 · Apasionado del vino</p>
        </div>
      </div>
    </div>}

    {/* Vinos */}
    {seleccionJuanjo.map((s) => (
      <div key={s.id}
        onClick={() => abrirFichaVino(s.vinos)}
        style={{ background: '#f5f2ee', borderRadius: 12, padding: '16px', marginBottom: 10, cursor: 'pointer', border: `1px solid ${colorPrimario}22` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
          <div style={{ width: 8, height: 8, borderRadius: '50%', background: tipoDot[s.vinos?.tipo] || '#888', flexShrink: 0 }} />
          <p style={{ margin: 0, fontSize: 16, fontWeight: 500, color: '#111', flex: 1, fontFamily: fontTitulo }}>{nombreVinoCarta(s.vinos)}</p>
          {precioValido(s.vinos?.precio_botella) && <div style={{ background: colorPrimario, color: '#fff', fontSize: 13, fontWeight: 500, padding: '4px 12px', borderRadius: 20, flexShrink: 0 }}>{precioBotellaCarta(s.vinos.precio_botella)}</div>}
        </div>
        <p style={{ margin: '0 0 10px 18px', fontSize: 13, color: '#555', lineHeight: 1.8, fontStyle: 'italic', fontFamily: 'Georgia, serif' }}>{limpiarNotaSeleccion(s.nota_personal)}</p>
        <p style={{ margin: '0 0 0 18px', fontSize: 11, color: '#aaa' }}>{[s.vinos?.bodega, s.vinos?.region].filter(Boolean).join(' · ')}</p>
      </div>
    ))}

    {seleccionRestaurante.length > 0 && (
      <div style={{ margin: seleccionJuanjo.length ? '18px 0 12px' : '0 0 12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
          <div style={{ width: 3, height: 36, background: colorPrimario, borderRadius: 2, flexShrink: 0 }} />
          <div>
            <p style={{ fontSize: 9, color: '#aaa', letterSpacing: '0.15em', textTransform: 'uppercase', margin: '0 0 2px' }}>Recomendación de la casa</p>
            <p style={{ fontSize: 14, fontWeight: 500, color: '#111', margin: 0 }}>{restaurante?.nombre}</p>
            <p style={{ fontSize: 11, color: '#aaa', margin: 0, letterSpacing: '0.04em' }}>Selección directa del restaurante</p>
          </div>
        </div>
      </div>
    )}

    {seleccionRestaurante.map((s) => (
      <div key={s.id}
        onClick={() => abrirFichaVino(s.vinos)}
        style={{ background: '#f5f2ee', borderRadius: 12, padding: '16px', marginBottom: 10, cursor: 'pointer', border: `1px solid ${colorPrimario}22` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
          <div style={{ width: 8, height: 8, borderRadius: '50%', background: tipoDot[s.vinos?.tipo] || '#888', flexShrink: 0 }} />
          <p style={{ margin: 0, fontSize: 16, fontWeight: 500, color: '#111', flex: 1, fontFamily: fontTitulo }}>{nombreVinoCarta(s.vinos)}</p>
          {precioValido(s.vinos?.precio_botella) && <div style={{ background: colorPrimario, color: '#fff', fontSize: 13, fontWeight: 500, padding: '4px 12px', borderRadius: 20, flexShrink: 0 }}>{precioBotellaCarta(s.vinos.precio_botella)}</div>}
        </div>
        <p style={{ margin: '0 0 10px 18px', fontSize: 13, color: '#555', lineHeight: 1.8, fontStyle: 'italic', fontFamily: 'Georgia, serif' }}>{limpiarNotaSeleccion(s.nota_personal)}</p>
        <p style={{ margin: '0 0 0 18px', fontSize: 11, color: '#aaa' }}>{[s.vinos?.bodega, s.vinos?.region].filter(Boolean).join(' · ')}</p>
      </div>
    ))}

    <div style={{ height: 8 }} />
  </div>
)}

          {/* Lista vinos */}
          <div style={{ padding: '0 16px' }}>
            {vinosFiltrados.length === 0 && (
              <p style={{ textAlign: 'center', color: '#bbb', fontSize: 15, padding: '40px 0' }}>{i.sinResultados}</p>
            )}
            {tiposOrdenados.map(tipo => {
              const grupo = vinosFiltrados.filter(v => _tipoNorm(v) === tipo)
              if (!grupo.length) return null
              return (
                <div key={tipo} style={{ marginTop: 28 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                    <p style={{ fontSize: 12, fontWeight: 700, color: colorPrimario, letterSpacing: '0.14em', textTransform: 'uppercase', margin: 0, fontFamily: fontTitulo }}>{i.tipoPlural[tipo] || tipo}</p>
                    <div style={{ flex: 1, height: 1, background: `${colorPrimario}22` }} />
                  </div>
                  {grupo.map(v => {
                    const enComparador = vinosComparador.find(vc => vc.id === v.id)
                    return (
                      <div key={v.id} style={{
                        background: '#fff', borderRadius: 10, border: `1px solid ${enComparador ? colorPrimario : '#f0f0f0'}`,
                        padding: '14px 16px', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 12
                      }}>
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => abrirFichaVino(v)}
                          onKeyDown={event => activarConTeclado(event, () => abrirFichaVino(v))}
                          style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, cursor: 'pointer' }}
                        >
                          <div style={{ width: 8, height: 8, borderRadius: '50%', background: tipoDot[_tipoNorm(v)] || colorPrimario, flexShrink: 0 }} />
                          <div style={{ flex: 1 }}>
                            <p style={{ margin: 0, fontSize: 16, fontWeight: 500, color: '#111' }}>{nombreVinoCarta(v)}</p>
                            <p style={{ margin: '3px 0 0', fontSize: 12, color: '#999' }}>
                              {[v.bodega, aniadaEnNombre(v.nombre, v.anada) ? null : v.anada].filter(Boolean).join(' · ')}
                            </p>
                          </div>
                          <div style={{ textAlign: 'right', flexShrink: 0 }}>
                            {precioValido(v.precio_copa) && (
                              <p style={{ margin: '0 0 2px', fontSize: 12, color: '#999' }}>{precioCopaCarta(v.precio_copa)} <span style={{ fontSize: 10, color: '#ccc' }}>{i.copa.toLowerCase()}</span></p>
                            )}
                            {precioValido(v.precio_botella) && <p style={{ margin: 0, fontSize: 16, fontWeight: 500, color: '#111' }}>{precioBotellaCarta(v.precio_botella)} <span style={{ fontSize: 10, color: '#ccc', fontWeight: 400 }}>{i.btl}</span></p>}
                          </div>
                        </div>
                        <button
                          onClick={() => toggleComparador(v)}
                          title={enComparador ? 'Quitar de comparación' : 'Comparar este vino'}
                          style={{
                            width: 36, height: 36, borderRadius: 8, flexShrink: 0,
                            cursor: vinosComparador.length >= 4 && !enComparador ? 'not-allowed' : 'pointer',
                            background: enComparador ? colorPrimario : 'transparent',
                            border: enComparador ? 'none' : `1px solid #e0e0e0`,
                            color: enComparador ? '#fff' : '#bbb',
                            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2,
                          }}>
                          {enComparador
                            ? <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><polyline points="20,6 9,17 4,12"/></svg>
                            : <>
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                                  <circle cx="8" cy="12" r="5"/><circle cx="16" cy="12" r="5"/>
                                </svg>
                                <span style={{ fontSize: 8, fontWeight: 700, letterSpacing: '0.05em' }}>VS</span>
                              </>
                          }
                        </button>
                      </div>
                    )
                  })}
                </div>
              )
            })}
            {/* Sección "Otros" — tipos sin mapeo canónico, siempre con cabecera visible */}
            {tiposOtros.map(tipo => {
              const grupo = vinosFiltrados.filter(v => _tipoNorm(v) === tipo)
              if (!grupo.length) return null
              return (
                <div key={`otros-${tipo}`} style={{ marginTop: 28 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                    <p style={{ fontSize: 12, fontWeight: 700, color: colorPrimario, letterSpacing: '0.14em', textTransform: 'uppercase', margin: 0, fontFamily: fontTitulo }}>Otros · {tipo}</p>
                    <div style={{ flex: 1, height: 1, background: `${colorPrimario}22` }} />
                  </div>
                  {grupo.map(v => {
                    const enComparador = vinosComparador.find(vc => vc.id === v.id)
                    return (
                      <div key={v.id} style={{
                        background: '#fff', borderRadius: 10, border: `1px solid ${enComparador ? colorPrimario : '#f0f0f0'}`,
                        padding: '14px 16px', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 12
                      }}>
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => abrirFichaVino(v)}
                          onKeyDown={event => activarConTeclado(event, () => abrirFichaVino(v))}
                          style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, cursor: 'pointer' }}
                        >
                          <div style={{ width: 8, height: 8, borderRadius: '50%', background: tipoDot[_tipoNorm(v)] || colorPrimario, flexShrink: 0 }} />
                          <div style={{ flex: 1 }}>
                            <p style={{ margin: 0, fontSize: 16, fontWeight: 500, color: '#111' }}>{nombreVinoCarta(v)}</p>
                            <p style={{ margin: '3px 0 0', fontSize: 12, color: '#999' }}>
                              {[v.bodega, aniadaEnNombre(v.nombre, v.anada) ? null : v.anada].filter(Boolean).join(' · ')}
                            </p>
                          </div>
                          <div style={{ textAlign: 'right', flexShrink: 0 }}>
                            {precioValido(v.precio_copa) && (
                              <p style={{ margin: '0 0 2px', fontSize: 12, color: '#999' }}>{precioCopaCarta(v.precio_copa)} <span style={{ fontSize: 10, color: '#ccc' }}>{i.copa.toLowerCase()}</span></p>
                            )}
                            {precioValido(v.precio_botella) && <p style={{ margin: 0, fontSize: 16, fontWeight: 500, color: '#111' }}>{precioBotellaCarta(v.precio_botella)} <span style={{ fontSize: 10, color: '#ccc', fontWeight: 400 }}>{i.btl}</span></p>}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )
            })}
            <div style={{ height: 40 }} />
          </div>
        </div>
      )}

      {vista === 'sommelier' && (
        <div style={{ padding: '24px 16px' }}>
          <h2 style={{ fontSize: 24, fontWeight: 300, fontFamily: fontTitulo, color: '#111', margin: '0 0 6px' }}>
            {modoSommelier === 'quiz' ? i.recomendame : i.quePedir}
          </h2>
          <p style={{ fontSize: 14, color: '#bbb', margin: '0 0 14px', lineHeight: 1.6 }}>
            {modoSommelier === 'quiz' ? i.quizSubtitulo : i.seleccionaPlatos}
          </p>
          <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
            {[{ id: 'platos', label: i.porPlatos }, { id: 'quiz', label: i.recomendame }].map(m => (
              <button key={m.id} onClick={() => { setModoSommelier(m.id); setRespuesta(''); setRespuestaQuiz('') }} style={{
                flex: 1, padding: '10px', border: 'none', borderRadius: 8, cursor: 'pointer', fontSize: 13,
                background: modoSommelier === m.id ? colorAcento : '#f5f5f5',
                color: modoSommelier === m.id ? '#fff' : '#888', fontWeight: modoSommelier === m.id ? 500 : 400,
              }}>{m.label}</button>
            ))}
          </div>

          {modoSommelier === 'quiz' && (() => {
            const preguntas = [
              { id: 'tipo', q: i.quizQ1, ops: [
              { v: 'blanco', l: i.tipoLabel.blanco }, { v: 'tinto', l: i.tipoLabel.tinto }, { v: 'espumoso', l: i.tipoLabel.espumoso },
                { v: 'rosado', l: i.tipoLabel.rosado }, { v: 'generoso', l: i.tipoLabel.generoso }, { v: null, l: idioma === 'en' ? 'No preference' : 'Me da igual' },
              ]},
              { id: 'estilo', q: i.quizQ2, ops: [
                { v: 'fresco', l: idioma === 'en' ? 'Fresh & light' : 'Fresco y ligero' },
                { v: 'cuerpo', l: idioma === 'en' ? 'Medium-bodied' : 'Con cuerpo' },
                { v: 'potente', l: idioma === 'en' ? 'Full & powerful' : 'Potente' },
                { v: 'dulce', l: idioma === 'en' ? 'Sweet' : 'Dulce' },
              ]},
              { id: 'comida', q: i.quizQ3, ops: [
                { v: 'pescado', l: idioma === 'en' ? 'Fish / seafood' : 'Pescado / marisco' },
                { v: 'carne', l: idioma === 'en' ? 'Meat / stew' : 'Carne / guiso' },
                { v: 'ligero', l: idioma === 'en' ? 'Light bites' : 'Algo ligero' },
                { v: 'solo', l: idioma === 'en' ? 'Just the wine' : 'Solo el vino' },
              ]},
              { id: 'precio', q: i.quizQ4, ops: [
                { v: '25', l: idioma === 'en' ? 'Up to 25€' : 'Hasta 25€' },
                { v: '50', l: idioma === 'en' ? 'Up to 50€' : 'Hasta 50€' },
                { v: '100', l: idioma === 'en' ? 'Up to 100€' : 'Hasta 100€' },
                { v: 'sin', l: idioma === 'en' ? 'No limit' : 'Sin límite' },
              ]},
            ]
            const preguntaActual = preguntas[pasoQuiz - 1]
            return (
              <div style={{ background: '#fff', borderRadius: 12, padding: 16, border: '1px solid #f0f0f0', marginBottom: 24 }}>
                {pasoQuiz <= 4 ? (
                  <>
                    <div style={{ display: 'flex', gap: 4, marginBottom: 18 }}>
                      {[1,2,3,4].map(n => (
                        <div key={n} style={{ flex: 1, height: 3, borderRadius: 2, background: n <= pasoQuiz ? colorAcento : '#e8e8e8' }} />
                      ))}
                    </div>
                    <p style={{ fontSize: 17, fontWeight: 300, color: '#111', margin: '0 0 14px', fontFamily: fontTitulo }}>{preguntaActual.q}</p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {preguntaActual.ops.map(op => (
                        <button key={String(op.v)} onClick={() => responderQuiz(preguntaActual.id, op.v)} style={{
                          padding: '13px 16px', border: `1px solid ${respuestasQuiz[preguntaActual.id] === op.v ? colorAcento : '#e8e8e8'}`,
                          borderRadius: 10, cursor: 'pointer', fontSize: 15, textAlign: 'left', fontWeight: 300,
                          background: respuestasQuiz[preguntaActual.id] === op.v ? colorAcento : '#fff',
                          color: respuestasQuiz[preguntaActual.id] === op.v ? '#fff' : '#333',
                        }}>
                          {op.l}
                        </button>
                      ))}
                    </div>
                    {pasoQuiz > 1 && (
                      <button onClick={() => setPasoQuiz(pasoQuiz - 1)} style={{ marginTop: 14, background: 'none', border: 'none', color: '#bbb', cursor: 'pointer', fontSize: 13 }}>
                        {i.quizAtras}
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
                      {preguntas.map(p => {
                        const op = p.ops.find(o => o.v === respuestasQuiz[p.id])
                        return op ? <span key={p.id} style={{ background: colorAcento, color: '#fff', borderRadius: 20, padding: '4px 12px', fontSize: 12 }}>{op.l}</span> : null
                      })}
                    </div>
                    {cargandoIA && !respuestaQuiz && <p style={{ fontSize: 14, color: '#bbb' }}>{i.consultando}</p>}
                    {respuestaQuiz && (
                      <p style={{ fontSize: 15, color: '#333', lineHeight: 1.8, fontWeight: 300, whiteSpace: 'pre-wrap', margin: '0 0 16px' }}>{respuestaQuiz}</p>
                    )}
                    <button onClick={reiniciarQuiz} style={{ background: 'none', border: '1px solid #e8e8e8', borderRadius: 8, padding: '10px 20px', fontSize: 12, color: '#aaa', cursor: 'pointer' }}>
                      {i.quizEmpezar}
                    </button>
                  </>
                )}
              </div>
            )
          })()}

          {modoSommelier === 'platos' && platosSeleccionados.length > 0 && (
            <div style={{ background: '#fff', borderRadius: 12, padding: '16px', marginBottom: 24, border: '1px solid #f0f0f0' }}>
              <p style={{ fontSize: 11, color: '#bbb', letterSpacing: '0.12em', textTransform: 'uppercase', margin: '0 0 12px' }}>{i.tuSeleccion}</p>
              {platosSeleccionados.map((p, idx) => (
                <button key={idx} type="button" aria-label={`Quitar ${p.nombre} de la seleccion`} onClick={() => setPlatosSeleccionados(platosSeleccionados.filter((_, j) => j !== idx))} style={{
                  width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                  padding: '10px 0', border: 'none', borderBottom: idx < platosSeleccionados.length - 1 ? '1px solid #f5f5f5' : 'none', background: 'transparent', cursor: 'pointer', textAlign: 'left'
                }}>
                  <p style={{ margin: 0, fontSize: 15, color: '#111' }}>{p.nombre}</p>
                  <span style={{ fontSize: 18, color: '#ccc' }}>×</span>
                </button>
              ))}
              <div style={{ marginTop: 16 }}>
                <p style={{ fontSize: 12, color: '#bbb', letterSpacing: '0.08em', textTransform: 'uppercase', margin: '0 0 10px' }}>{i.comoQuieres}</p>
                <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' }}>
                  {[
                    { id: 'botella', label: i.unaBotella, desc: i.paraMesa },
                    { id: 'copa', label: i.porCopas, desc: i.porPlato },
                    { id: 'sucesion', label: i.sucesionCopas, desc: i.arcoPlato },
                  ].map(m => (
                    <button key={m.id} onClick={() => setModoMesa(m.id)} style={{
                      flex: 1, padding: '12px 4px', border: 'none', borderRadius: 10, cursor: 'pointer',
                      background: modoMesa === m.id ? colorPrimario : '#f5f5f5',
                      color: modoMesa === m.id ? '#fff' : '#888',
                      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2
                    }}>
                      <span style={{ fontSize: 12, fontWeight: 500 }}>{m.label}</span>
                      <span style={{ fontSize: 11, opacity: 0.7 }}>{m.desc}</span>
                    </button>
                  ))}
                </div>
                <button onClick={preguntarSommelier} disabled={cargandoIA} style={{
                  width: '100%', padding: '15px', background: cargandoIA ? '#ccc' : colorAcento,
                  color: '#fff', border: 'none', borderRadius: 10, fontSize: 13, letterSpacing: '0.1em',
                  textTransform: 'uppercase', cursor: cargandoIA ? 'not-allowed' : 'pointer'
                }}>
                  {cargandoIA ? i.consultando : i.pedirRecomendacion}
                </button>
              </div>
              {respuesta && (
                <div style={{ marginTop: 20, paddingTop: 20, borderTop: '1px solid #f0f0f0' }}>
                  <p style={{ fontSize: 11, color: '#bbb', letterSpacing: '0.15em', textTransform: 'uppercase', margin: '0 0 12px' }}>{i.sommelier}</p>
                  <p style={{ fontSize: 16, color: '#333', lineHeight: 1.8, margin: 0, fontWeight: 300, whiteSpace: 'pre-wrap' }}>{respuesta}</p>
                  <button onClick={() => { setRespuesta(''); setPlatosSeleccionados([]); setHistorialSommelier([]) }} style={{
                    marginTop: 12, background: 'none', border: '1px solid #e8e8e8', borderRadius: 8,
                    padding: '10px 20px', fontSize: 12, color: '#aaa', cursor: 'pointer', letterSpacing: '0.05em'
                  }}>
                    {i.nuevaConsulta}
                  </button>
                </div>
              )}
            </div>
          )}

          {modoSommelier === 'platos' && categoriasPlatos.map(categoria => {
            const grupo = platos.filter(p => (p.categoria || 'Otros') === categoria)
            if (!grupo.length) return null
            return (
              <div key={categoria} style={{ marginBottom: 20 }}>
                <p style={{ fontSize: 11, color: '#bbb', letterSpacing: '0.15em', textTransform: 'uppercase', margin: '0 0 10px' }}>{categoria}</p>
                <div style={{ background: '#fff', borderRadius: 12, overflow: 'hidden', border: '1px solid #f0f0f0' }}>
                  {grupo.map((p, idx) => {
                    const seleccionado = platosSeleccionados.some(s => s.id === p.id)
                    return (
                      <button key={p.id} type="button" aria-pressed={seleccionado} onClick={() => {
                        if (seleccionado) setPlatosSeleccionados(platosSeleccionados.filter(s => s.id !== p.id))
                        else setPlatosSeleccionados([...platosSeleccionados, p])
                        setRespuesta('')
                      }} style={{
                        width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                        padding: '15px 16px', border: 'none', borderBottom: idx < grupo.length - 1 ? '1px solid #f8f8f8' : 'none',
                        cursor: 'pointer', background: seleccionado ? '#f9f9f9' : 'transparent', textAlign: 'left'
                      }}>
                        <div>
                          <p style={{ margin: 0, fontSize: 15, color: '#111', fontWeight: seleccionado ? 500 : 400 }}>{p.nombre}</p>
                        </div>
                        <div style={{ textAlign: 'right', flexShrink: 0, marginLeft: 12 }}>
                          {Number(p.precio) > 0 && <p style={{ margin: '0 0 4px', fontSize: 12, color: '#999' }}>{formatoMoneda(p.precio, { decimales: 2, miles: 'always' })}</p>}
                          <span style={{ fontSize: 20, color: seleccionado ? colorPrimario : '#ddd', lineHeight: 1 }}>
                            {seleccionado ? '✓' : '+'}
                          </span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <footer className={styles.brandCredit}>
        <p className={styles.priceLegal}>{disenoPdfActivo
          ? <PieDisenoPdf restaurante={restaurante} idioma={idioma} onFallo={marcarFalloDisenoPdf} />
          : (restaurante?.carta_pie_texto || 'Los precios de esta carta están indicados en Euros € e incluyen el 10% de IVA.')}</p>
        <a href="/cartavinos" target="_blank" rel="noreferrer">Carta Viva <span style={{fontStyle:'italic',letterSpacing:'0.08em'}}>×</span> @cataconjuanjo</a>
      </footer>

      {/* Pill comparador — flota sobre la nav */}
      {vinosComparador.length > 0 && (
        <div style={{
          position: 'fixed', bottom: 68, left: 16, right: 16, zIndex: 99,
          background: colorPrimario, borderRadius: 14, padding: '12px 16px',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          boxShadow: '0 4px 24px rgba(0,0,0,0.18)',
        }}>
          <p style={{ margin: 0, fontSize: 13, color: '#fff', fontWeight: 500 }}>
            {vinosComparador.length} {vinosComparador.length === 1 ? i.vinoSingular : i.vinosPlural}
          </p>
          <button
            onClick={() => { setMostrarComparador(true); cargarPerfiles(vinosComparador) }}
            disabled={vinosComparador.length < 2}
            title={vinosComparador.length < 2 ? i.añadirOtroVino : undefined}
            aria-label={vinosComparador.length < 2 ? i.añadirOtroVino : i.comparar}
            style={{
              background: '#fff', color: colorPrimario, border: 'none',
              padding: '8px 18px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: vinosComparador.length < 2 ? 'default' : 'pointer',
              opacity: vinosComparador.length < 2 ? 0.5 : 1,
            }}
          >
            {vinosComparador.length < 2 ? i.añadirOtroVino : `${i.comparar} →`}
          </button>
        </div>
      )}

      {/* Navegación inferior */}
      <nav style={{
        position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 100,
        background: '#fff', borderTop: '1px solid #ebebeb',
        display: 'flex',
      }}>
        {[
          { id: 'carta', label: i.carta, icon: (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 3h6l-1.5 9h-3L9 3z"/>
              <path d="M10.5 12c0 3 1.5 5 1.5 5s1.5-2 1.5-5"/>
              <line x1="12" y1="17" x2="12" y2="21"/>
              <line x1="9" y1="21" x2="15" y2="21"/>
            </svg>
          )},
          { id: 'sommelier', label: i.sommelier, icon: (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <polygon points="12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26"/>
            </svg>
          )},
        ].map(tab => (
          <button key={tab.id} onClick={() => setVista(tab.id)} style={{
            flex: 1, padding: '10px 8px 12px', border: 'none', background: 'transparent', cursor: 'pointer',
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4,
            color: vista === tab.id ? colorPrimario : '#c0c0c0',
          }}>
            {tab.icon}
            <span style={{ fontSize: 10, letterSpacing: '0.08em', textTransform: 'uppercase', fontWeight: vista === tab.id ? 700 : 400 }}>{tab.label}</span>
          </button>
        ))}
      </nav>
    </div>
  )
}
