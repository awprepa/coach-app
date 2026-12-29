import { useEffect, useState, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { semaineDepuis } from '../utils/dates'
import { consignesSemaine, intensiteTexte } from '../utils/progressions'

// ── Utilitaires couleur ────────────────────────────────────────────────────────
function hexToHSL(hex) {
  try {
    const h = hex.replace('#', '')
    const r = parseInt(h.substring(0, 2), 16) / 255
    const g = parseInt(h.substring(2, 4), 16) / 255
    const b = parseInt(h.substring(4, 6), 16) / 255
    const max = Math.max(r, g, b), min = Math.min(r, g, b)
    let hue = 0, sat = 0
    const light = (max + min) / 2
    if (max !== min) {
      const d = max - min
      sat = light > 0.5 ? d / (2 - max - min) : d / (max + min)
      switch (max) {
        case r: hue = ((g - b) / d + (g < b ? 6 : 0)) / 6; break
        case g: hue = ((b - r) / d + 2) / 6; break
        default: hue = ((r - g) / d + 4) / 6
      }
    }
    return { h: hue * 360, s: sat * 100, l: light * 100 }
  } catch { return { h: 220, s: 70, l: 55 } }
}

function hslToHex(h, s, l) {
  h = ((h % 360) + 360) % 360
  s = Math.max(0, Math.min(100, s)) / 100
  l = Math.max(0, Math.min(100, l)) / 100
  const a = s * Math.min(l, 1 - l)
  const f = n => {
    const k = (n + h / 30) % 12
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(c * 255).toString(16).padStart(2, '0')
  }
  return `#${f(0)}${f(8)}${f(4)}`
}

function isLightColor(hex) {
  try {
    const h = hex.replace('#', '')
    const r = parseInt(h.substring(0, 2), 16)
    const g = parseInt(h.substring(2, 4), 16)
    const b = parseInt(h.substring(4, 6), 16)
    return (0.299 * r + 0.587 * g + 0.114 * b) > 140
  } catch { return false }
}

// Retourne une teinte pastel très claire (fond des lignes)
function lightTint(hex, lightness = 93) {
  const { h, s } = hexToHSL(hex)
  return hslToHex(h, Math.min(s * 0.5 + 25, 60), lightness)
}

// Vrai si une couleur a une teinte significative (pas blanc/noir/gris)
function hasRealHue(hex) {
  const { s, l } = hexToHSL(hex)
  return s > 12 && l > 8 && l < 95
}

// Retourne la couleur la plus claire entre deux
function lighterOf(hex1, hex2) {
  if (!hex2) return hex1
  const { l: l1 } = hexToHSL(hex1)
  const { l: l2 } = hexToHSL(hex2)
  return l1 >= l2 ? hex1 : hex2
}

// Retourne la couleur la plus sombre entre deux
function darkerOf(hex1, hex2) {
  if (!hex2) return hex1
  const { l: l1 } = hexToHSL(hex1)
  const { l: l2 } = hexToHSL(hex2)
  return l1 <= l2 ? hex1 : hex2
}

// Génère 8 nuances pastels depuis les couleurs du club.
// Utilise la TEINTE de la/les couleur(s) qui ont vraiment une couleur
// (ignore blanc/noir/gris qui ont hue=0 par défaut).
function generateBlockPalette(primary, secondary) {
  // Trouver les couleurs avec une vraie teinte
  const colorful = [primary, secondary].filter(Boolean).filter(hasRealHue)

  if (colorful.length === 0) return DEFAULT_PALETTE

  // Teintes utilisables
  const hues = colorful.map(c => hexToHSL(c).h)
  const sats = colorful.map(c => Math.max(45, Math.min(80, hexToHSL(c).s)))

  // 8 variantes pastels — luminosité haute (55-68), même teinte ±5°
  const variants = [
    [0, 0, 62],
    [0, 5, 58],
    [0,-5, 66],
    [0, 8, 55],
    [0,-3, 64],
    [0, 3, 60],
    [0, 6, 57],
    [0,-6, 68],
  ]

  if (hues.length === 1) {
    return variants.map(([, ds, l]) => hslToHex(hues[0], sats[0] + ds, l))
  }

  // 2 teintes : alterner A=teinte1, B=teinte2, C=teinte1, etc.
  return variants.map(([, ds, l], i) => {
    const hi = i % 2
    return hslToHex(hues[hi], sats[hi] + ds, l)
  })
}

// Palette par défaut (sans club)
const DEFAULT_PALETTE = [
  '#3b82f6','#10b981','#f59e0b','#a78bfa',
  '#f43f5e','#06b6d4','#fb923c','#84cc16',
]

function makeBlockColor(palette, letter) {
  if (!letter) return '#6b7280'
  const idx = letter.toUpperCase().charCodeAt(0) - 65
  return palette[Math.max(0, idx) % palette.length]
}

// Extrait l'id d'une vidéo YouTube depuis une URL (même logique que côté client)
function youtubeId(url) {
  if (!url) return null
  const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/)
  return m ? m[1] : null
}

// Média d'un exercice : quand une progression change l'exercice pour la semaine
// en cours (ex: squat → gobelet squat), son propre média prime — sinon on
// affiche celui de l'exercice de base, ce qui induirait en erreur (mauvais
// mouvement affiché). Repli : media_url de l'exercice > image bibliothèque.
function resolveExerciseMedia(ex, variantImageMap, progActif) {
  const variantImg = progActif?.nom_variante ? variantImageMap[progActif.nom_variante.toLowerCase()] : null
  return variantImg || ex.media_url || ex.bibliotheque_exercices?.image_url || null
}

// Vignette (image ou poster YouTube) à partir d'une URL média résolue.
function thumbFromMedia(url) {
  if (!url) return null
  const yt = youtubeId(url)
  return yt ? `https://img.youtube.com/vi/${yt}/mqdefault.jpg` : url
}

export default function SeanceProjection() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [seance, setSeance] = useState(null)
  const [exercices, setExercices] = useState([])
  const [club, setClub] = useState(null)
  const [loading, setLoading] = useState(true)
  const [scale, setScale] = useState(1)
  const [variantImageMap, setVariantImageMap] = useState({}) // { nom_lower: image_url }
  const [mediaModal, setMediaModal] = useState(null) // { nom, url }
  const [semaineChoisie, setSemaineChoisie] = useState(null) // null = semaine en cours
  const contentRef = useRef(null)

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load() }, [])

  useEffect(() => {
    if (loading) return
    function computeScale() {
      const el = contentRef.current
      if (!el) return
      const vw = window.innerWidth
      const vh = window.innerHeight
      const cw = el.scrollWidth
      const ch = el.scrollHeight
      const s = Math.min(vw / cw, vh / ch, 1)
      setScale(s)
    }
    computeScale()
    window.addEventListener('resize', computeScale)
    return () => window.removeEventListener('resize', computeScale)
  }, [loading, exercices, seance, semaineChoisie])

  async function load() {
    const [{ data: s }, { data: exs }] = await Promise.all([
      supabase.from('seances').select('*, programmes(id, nom, client_id, groupe_id, template_id, date_debut, created_at, semaines)').eq('id', id).single(),
      supabase.from('exercices').select('*, bibliotheque_exercices(image_url)').eq('seance_id', id).order('ordre', { ascending: true }),
    ])
    setSeance(s)
    setExercices(exs || [])

    // Images des variantes de progression (ex: "Gobelet Squat (H)") depuis la
    // bibliothèque — même logique que côté client (SeanceClient.js).
    const variantNoms = [...new Set(
      (exs || []).flatMap(ex => (ex.progressions || []).map(p => p.nom_variante).filter(Boolean))
    )]
    if (variantNoms.length > 0) {
      const { data: variantData } = await supabase
        .from('bibliotheque_exercices').select('nom, image_url').in('nom', variantNoms)
      const vMap = {}
      ;(variantData || []).forEach(v => { if (v.image_url) vMap[v.nom.toLowerCase()] = v.image_url })
      setVariantImageMap(vMap)
    }

    const groupeId = s?.programmes?.groupe_id
    const clientId = s?.programmes?.client_id

    if (groupeId) {
      const { data: g } = await supabase
        .from('groupes').select('nom, couleur, couleur_secondaire, logo_url').eq('id', groupeId).single()
      if (g) setClub({ nom: g.nom, couleur: g.couleur, couleur_secondaire: g.couleur_secondaire || null, logo_url: g.logo_url || null })
    } else if (clientId) {
      const { data: client } = await supabase
        .from('clients')
        .select('categorie_id, categories(id, nom, couleur, logo_url)')
        .eq('id', clientId)
        .maybeSingle()
      const cat = client?.categories
      if (cat) setClub({ nom: cat.nom, couleur: cat.couleur, logo_url: cat.logo_url || null })
    }

    setLoading(false)
  }

  if (loading) return (
    <div style={{ minHeight: '100vh', background: '#3d3d3d', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <p style={{ color: 'rgba(255,255,255,0.45)', fontFamily: 'sans-serif' }}>Chargement...</p>
    </div>
  )
  if (!seance) return (
    <div style={{ minHeight: '100vh', background: '#3d3d3d', display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'center', justifyContent: 'center', fontFamily: 'sans-serif' }}>
      <p style={{ color: '#fff', margin: 0 }}>Séance introuvable.</p>
      <button onClick={() => navigate(-1)} style={{ background: '#e4f816', color: '#1a1a1a', border: 'none', borderRadius: 10, padding: '0.6rem 1.2rem', fontWeight: 700, cursor: 'pointer' }}>Retour</button>
    </div>
  )

  // ── Semaine réelle du cycle (détermine la variante/progression affichée) ──────
  const dateDebutCycle = seance.programmes?.date_debut || seance.programmes?.created_at
  const totalSemaines = seance.programmes?.semaines
  const semaineEnCours = Math.min(semaineDepuis(dateDebutCycle), totalSemaines || Infinity)
  const semaineActuelle = semaineChoisie || semaineEnCours

  const cardioDe = c => c?.[semaineActuelle]?.type ? c[semaineActuelle] : null
  const cardioDebut = cardioDe(seance.cardio_debut)
  const cardioFin = cardioDe(seance.cardio_fin)
  const cardioBlocs = (Array.isArray(seance.cardio_blocs) ? seance.cardio_blocs : []).filter(b => b.titre || b.texte)
  const carteCardio = (cle, titre, c) => (
    <div key={cle} style={{ borderRadius: 8, background: '#383838', border: '1.5px solid rgba(255,255,255,0.25)', padding: '12px 16px' }}>
      <div style={{ fontSize: '0.75rem', fontWeight: 800, letterSpacing: '1px', color: 'rgba(255,255,255,0.7)', textTransform: 'uppercase', marginBottom: 4 }}>{titre}</div>
      <div style={{ fontSize: '1.05rem', fontWeight: 600, color: '#fff' }}>
        {[c.type, c.duree_min && `${c.duree_min} min`, c.intensite].filter(Boolean).join(' · ')}
      </div>
      {(c.note || c.texte) && <div style={{ fontSize: '0.95rem', color: 'rgba(255,255,255,0.8)', marginTop: 4, whiteSpace: 'pre-wrap', lineHeight: 1.45 }}>{c.note || c.texte}</div>}
    </div>
  )

  // ── Couleurs ──────────────────────────────────────────────────────────────────
  const PRIMARY   = club?.couleur            || '#FFD600'
  const SECONDARY = club?.couleur_secondaire || null

  // La couleur la plus claire sert de base pour les tableaux
  const LIGHT_COLOR = lighterOf(PRIMARY, SECONDARY)
  // La couleur la plus sombre sert de base pour le fond
  const DARK_COLOR  = SECONDARY ? darkerOf(PRIMARY, SECONDARY) : PRIMARY

  // Fond : dérivé de la couleur sombre, très désaturé — luminosité relevée
  // (32 plutôt que 22 : thème sombre mais plus clair, moins écrasé)
  const { h: darkH, s: darkS } = hexToHSL(DARK_COLOR)
  const BG_COLOR = hslToHex(darkH, Math.min(darkS * 0.15, 10), 32)

  // Barre de gradient en haut si 2 couleurs
  const TOP_BAR = SECONDARY
    ? `linear-gradient(90deg, ${PRIMARY}, ${SECONDARY})`
    : PRIMARY

  // Palette de blocs — utilise les vraies teintes (ignore blanc/noir)
  const BLOCK_PALETTE = club ? generateBlockPalette(PRIMARY, SECONDARY) : DEFAULT_PALETTE

  const echauffement = seance.echauffement || []
  const hasWarmup = echauffement.length > 0

  // Grouper les exercices par lettre
  const groups = []
  exercices.forEach(ex => {
    const letter = ex.code?.match(/^([A-Za-z]+)/)?.[1]
    const last = groups[groups.length - 1]
    if (letter && last?.letter === letter) last.items.push(ex)
    else groups.push({ letter, items: [ex] })
  })

  // Grouper l'échauffement
  const warmGroups = []
  echauffement.forEach(l => {
    const last = warmGroups[warmGroups.length - 1]
    if (l.groupe && last?.groupe === l.groupe) last.items.push(l)
    else warmGroups.push({ groupe: l.groupe, items: [l] })
  })

  const COLS = '56px 1fr 75px 110px 100px 100px 140px'

  return (
    <div style={{ width: '100vw', height: '100vh', overflow: 'hidden', background: BG_COLOR }}>
      {/* Bande couleur en haut */}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, background: TOP_BAR, zIndex: 10 }} />

      <div ref={contentRef} style={{
        width: '100vw',
        background: BG_COLOR,
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        padding: '2rem 3rem',
        boxSizing: 'border-box',
        transformOrigin: 'top left',
        transform: `scale(${scale})`,
      }}>

        {/* ── Header ── */}
        <div style={{
          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          marginBottom: '1.5rem', paddingBottom: '1.25rem',
          borderBottom: `3px solid ${LIGHT_COLOR}`,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem' }}>
            <div style={{
              width: 58, height: 58, borderRadius: 12,
              background: LIGHT_COLOR,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              flexShrink: 0, overflow: 'hidden',
            }}>
              <img
                src={club?.logo_url || '/logo192.png'}
                alt={club?.nom || 'AWprepa'}
                style={{ width: '100%', height: '100%', objectFit: 'contain' }}
              />
            </div>
            <div>
              <div style={{ fontSize: '0.7rem', fontWeight: '800', color: LIGHT_COLOR, textTransform: 'uppercase', letterSpacing: '0.2em', marginBottom: 4 }}>
                {club?.nom || 'AWprepa'}{seance.programmes?.nom ? ` · ${seance.programmes.nom}` : ''}
              </div>
              <h1 style={{ fontSize: '2.4rem', fontWeight: '900', color: '#fff', margin: 0, lineHeight: 1.05, letterSpacing: '-0.02em' }}>
                {seance.nom}
              </h1>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '2rem' }}>
            <div style={{ textAlign: 'right' }}>
              {dateDebutCycle && (
                <select aria-label="Semaine affichée" value={semaineActuelle} onChange={e => setSemaineChoisie(Number(e.target.value))}
                  style={{ background: '#383838', color: '#fff', border: '1px solid rgba(255,255,255,0.25)', borderRadius: 8, padding: '0.45rem 0.7rem', fontSize: '0.9rem', fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }}>
                  {Array.from({ length: totalSemaines || semaineEnCours }, (_, i) => i + 1).map(s => (
                    <option key={s} value={s}>Semaine {s}{totalSemaines ? ` sur ${totalSemaines}` : ''}{s === semaineEnCours ? ' (en cours)' : ''}</option>
                  ))}
                </select>
              )}
              {seance.date && (
                <div style={{ fontSize: '1.5rem', fontWeight: '800', color: LIGHT_COLOR }}>
                  {new Date(seance.date).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}
                </div>
              )}
            </div>
            <button onClick={() => navigate(-1)} style={{
              background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.12)',
              color: 'rgba(255,255,255,0.85)', borderRadius: 10, padding: '0.6rem 1rem',
              cursor: 'pointer', fontSize: '0.85rem', fontWeight: '600', fontFamily: 'inherit',
            }}>Fermer</button>
          </div>
        </div>

        {/* ── Corps ── */}
        <div style={{ display: 'flex', gap: '2rem', alignItems: 'flex-start' }}>

          {/* ── Programme ── */}
          <div style={{ flex: 1, minWidth: 0 }}>

            {cardioDebut && <div style={{ marginBottom: 16 }}>{carteCardio('debut', 'Cardio avant séance', cardioDebut)}</div>}

            {/* En-têtes colonnes — une seule fois, neutres */}
            {groups.length > 0 && <div style={{
              display: 'grid', gridTemplateColumns: COLS, gap: '8px',
              padding: '0 16px 8px 16px',
            }}>
              {['', 'Exercice', 'Séries', 'Répétitions', 'Tempo', 'Récup.', 'Intensité'].map((label, i) => (
                <span key={i} style={{
                  fontSize: '0.72rem', fontWeight: '800', letterSpacing: '1px',
                  color: 'rgba(255,255,255,0.55)', textTransform: 'uppercase',
                  textAlign: i > 1 ? 'center' : 'left',
                }}>{label}</span>
              ))}
            </div>}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              {groups.map((g, gi) => {
                const blockColor = makeBlockColor(BLOCK_PALETTE, g.letter)
                const isSuperset = g.items.length > 1

                return (
                  <div key={gi} style={{
                    borderRadius: 8,
                    overflow: 'hidden',
                    background: '#383838',
                    border: `1.5px solid ${blockColor}`,
                    boxShadow: `0 0 0 1px ${blockColor}2a`,
                  }}>
                    {/* Label bloc — toujours affiché, pas seulement pour les supersets */}
                    <div style={{ padding: '6px 16px', background: blockColor + '1c', borderBottom: `1px solid ${blockColor}33` }}>
                      <span style={{ fontSize: '0.72rem', fontWeight: '900', letterSpacing: '2px', color: blockColor, textTransform: 'uppercase' }}>
                        {g.letter ? (isSuperset ? `Superset · Bloc ${g.letter}` : `Bloc ${g.letter}`) : 'Exercice'}
                      </span>
                    </div>

                    {/* Lignes exercices — fond neutre, couleur en accents seulement */}
                    {g.items.map((ex, i) => {
                      const eff = consignesSemaine(ex, semaineActuelle)
                      return (
                      <div key={ex.id} style={{
                        display: 'grid', gridTemplateColumns: COLS, gap: '8px',
                        alignItems: 'center',
                        padding: '11px 16px',
                        background: i % 2 === 0 ? '#383838' : '#333333',
                        borderTop: i > 0 ? '1px solid rgba(255,255,255,0.07)' : 'none',
                      }}>
                        {/* Vignette — média de la variante active si la progression en définit une,
                            jamais celui de l'exercice de base (induirait en erreur sur le mouvement à faire) */}
                        {(() => {
                          const media = resolveExerciseMedia(ex, variantImageMap, eff.prog)
                          const thumb = thumbFromMedia(media)
                          return (
                            <div role="button" tabIndex={0} onClick={() => thumb && setMediaModal({ nom: eff.nom, url: media })}
                              style={{
                                width: 44, height: 44, borderRadius: 7, overflow: 'hidden', flexShrink: 0,
                                background: blockColor + '22',
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                cursor: thumb ? 'pointer' : 'default',
                              }}>
                              {thumb
                                ? <img loading="lazy" src={thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                                : <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={blockColor} strokeWidth="2" strokeLinecap="round"><path d="M6.5 6.5l11 11M4 4l3 3M20 20l-3-3M7 17l-3 3M17 7l3-3" /></svg>
                              }
                            </div>
                          )
                        })()}

                        {/* Nom — variante de la semaine en cours si une progression s'applique */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <span style={{ fontSize: '1.05rem', fontWeight: '600', color: '#fff', lineHeight: 1.25 }}>
                            {eff.nom}
                            {eff.prog?.detail && <span style={{ display: 'block', fontSize: '0.85rem', fontWeight: 500, color: 'rgba(255,255,255,0.75)' }}>{eff.prog.detail}</span>}
                          </span>
                          {eff.prog && (
                            <span style={{ flexShrink: 0, fontSize: '0.62rem', fontWeight: 800, color: blockColor, background: blockColor + '22', border: `1px solid ${blockColor}55`, borderRadius: 5, padding: '1px 6px' }}>
                              {eff.prog.label || `S${eff.prog.semaine_debut}-${eff.prog.semaine_fin}`}
                            </span>
                          )}
                        </div>

                        {/* Séries */}
                        <span style={{ fontSize: '1.15rem', fontWeight: '900', color: blockColor, textAlign: 'center' }}>
                          {eff.series ? `${eff.series}×` : <span style={{ color: 'rgba(255,255,255,0.3)' }}>—</span>}
                        </span>

                        {/* Répétitions */}
                        <span style={{ fontSize: '1.15rem', fontWeight: '800', color: 'rgba(255,255,255,0.92)', textAlign: 'center' }}>
                          {eff.repetitions || <span style={{ color: 'rgba(255,255,255,0.3)' }}>—</span>}
                        </span>

                        {/* Tempo */}
                        <span style={{ fontSize: '0.95rem', fontWeight: '500', color: 'rgba(255,255,255,0.5)', textAlign: 'center' }}>
                          {ex.tempo || '—'}
                        </span>

                        {/* Récupération */}
                        <span style={{ fontSize: '1.05rem', fontWeight: '700', color: 'rgba(255,255,255,0.78)', textAlign: 'center' }}>
                          {ex.recuperation || <span style={{ color: 'rgba(255,255,255,0.3)' }}>—</span>}
                        </span>

                        {/* Intensité */}
                        <span style={{ fontSize: '0.95rem', fontWeight: '600', color: 'rgba(255,255,255,0.7)', textAlign: 'center' }}>
                          {ex.type_intensite
                            ? intensiteTexte(ex.type_intensite, eff.valeurIntensite)
                            : <span style={{ color: 'rgba(255,255,255,0.3)' }}>—</span>}
                        </span>
                      </div>
                      )
                    })}
                  </div>
                )
              })}
              {cardioBlocs.map((b, i) => carteCardio(`bloc${i}`, b.titre || `Bloc cardio ${i + 1}`, { texte: b.texte }))}
              {cardioFin && carteCardio('fin', 'Cardio après séance', cardioFin)}
            </div>
          </div>

          {/* ── Échauffement (sidebar droite) ── */}
          {hasWarmup && (
            <div style={{ width: 270, flexShrink: 0 }}>
              <div style={{
                fontSize: '0.75rem', fontWeight: '900', letterSpacing: '2px',
                color: LIGHT_COLOR, textTransform: 'uppercase',
                marginBottom: 14, paddingBottom: 8,
                borderBottom: `1px solid rgba(255,255,255,0.1)`,
              }}>Échauffement</div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {warmGroups.map((wg, wgi) => {
                  if (!wg.groupe) {
                    return wg.items.map((l, i) => (
                      <div key={l.id || `${wgi}-${i}`} style={{
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                        padding: '9px 14px',
                        background: 'rgba(255,255,255,0.05)',
                        borderLeft: `3px solid ${LIGHT_COLOR}60`,
                        borderRadius: '0 8px 8px 0',
                      }}>
                        <span style={{ fontSize: '0.95rem', fontWeight: '700', color: '#ddd' }}>{l.nom}</span>
                        <span style={{ fontSize: '0.95rem', fontWeight: '900', color: LIGHT_COLOR }}>{l.reps}</span>
                      </div>
                    ))
                  }
                  const tours = wg.items[0]?.tours
                  return (
                    <div key={wgi} style={{
                      background: 'rgba(255,255,255,0.04)',
                      border: `1px solid ${LIGHT_COLOR}20`,
                      borderLeft: `3px solid ${LIGHT_COLOR}`,
                      borderRadius: '0 8px 8px 0',
                      overflow: 'hidden',
                    }}>
                      {wg.items.map((l, i) => (
                        <div key={l.id || i} style={{
                          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                          padding: '9px 14px',
                          borderTop: i > 0 ? '1px solid rgba(255,255,255,0.06)' : 'none',
                        }}>
                          <span style={{ fontSize: '0.95rem', fontWeight: '700', color: '#ddd' }}>{l.nom}</span>
                          <span style={{ fontSize: '0.95rem', fontWeight: '900', color: LIGHT_COLOR }}>{l.reps}</span>
                        </div>
                      ))}
                      {tours && (
                        <div style={{
                          background: LIGHT_COLOR + '15',
                          padding: '5px 14px',
                          borderTop: `1px solid ${LIGHT_COLOR}20`,
                        }}>
                          <span style={{ fontSize: '0.8rem', fontWeight: '900', color: LIGHT_COLOR }}>{tours} tours</span>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Média agrandi ── */}
      {mediaModal && (
        <div onClick={() => setMediaModal(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.85)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem' }}>
          <div onClick={e => e.stopPropagation()}
            style={{ background: '#1c1c1c', borderRadius: 16, overflow: 'hidden', width: '100%', maxWidth: 640, boxShadow: '0 30px 80px rgba(0,0,0,0.6)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.9rem 1.2rem', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
              <span style={{ fontWeight: 800, fontSize: '1rem', color: '#fff' }}>{mediaModal.nom}</span>
              <button onClick={() => setMediaModal(null)}
                style={{ background: 'rgba(255,255,255,0.1)', border: 'none', color: '#fff', width: 32, height: 32, borderRadius: 8, fontSize: '1.2rem', cursor: 'pointer', lineHeight: 1 }}>×</button>
            </div>
            {youtubeId(mediaModal.url)
              ? <div style={{ position: 'relative', paddingTop: '56.25%', background: '#000' }}>
                  <iframe
                    src={`https://www.youtube.com/embed/${youtubeId(mediaModal.url)}?autoplay=1&rel=0`}
                    title={mediaModal.nom}
                    frameBorder="0"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}
                  />
                </div>
              : <img loading="lazy" src={mediaModal.url} alt={mediaModal.nom} style={{ width: '100%', maxHeight: '75vh', objectFit: 'contain', display: 'block', background: '#000' }} />
            }
          </div>
        </div>
      )}
    </div>
  )
}
