import { useEffect, useRef, useState, useCallback } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { BrowserMultiFormatReader } from '@zxing/browser'
import { NotFoundException } from '@zxing/library'
import { supabase } from '../../supabase'
import { noteMatieresGrasses, noteProteines, noteGlucides, noteFibres } from '../../nutritionQuality'
import Icon from '../../components/Icon'
import EnTeteClient, { boutonEnTete } from '../../components/EnTeteClient'

// ─── Calcul du grade nutritionnel (A→E) ──────────────────────────────────────
function calculateGrade(food) {
  // Priorité au Nutri-Score d'Open Food Facts
  // (Open Food Facts renvoie parfois « unknown » ou « not-applicable » : on l'ignore)
  if (/^[a-e]$/i.test(food.nutri_score || '')) return food.nutri_score.toUpperCase()

  let neg = 0
  const kcal   = food.kcal_100   || 0
  const satFat = food.satfat_100 || 0
  const sugar  = food.sugar_100  || 0
  const salt   = food.salt_100   || 0

  // Énergie
  if (kcal > 335)  neg++
  if (kcal > 670)  neg++
  if (kcal > 1005) neg++
  if (kcal > 1340) neg++
  // Graisses saturées
  if (satFat > 1)  neg++
  if (satFat > 2)  neg++
  if (satFat > 4)  neg++
  if (satFat > 8)  neg++
  // Sucres
  if (sugar > 4.5)  neg++
  if (sugar > 9)    neg++
  if (sugar > 13.5) neg++
  if (sugar > 18)   neg++
  // Sel
  if (salt > 0.3) neg++
  if (salt > 1.5) neg++
  // NOVA (ultra-transformé)
  if (food.nova_group === 4) neg += 3
  else if (food.nova_group === 3) neg += 1

  // Points positifs
  let pos = 0
  const prot  = food.prot_100   || 0
  const fiber = food.fibre_100  || 0
  if (prot > 3.2) pos++
  if (prot > 6.4) pos++
  if (prot > 8.0) pos++
  if (fiber > 3.5) pos++
  if (fiber > 4.7) pos++

  const score = neg - pos
  if (score <= 2)  return 'A'
  if (score <= 5)  return 'B'
  if (score <= 9)  return 'C'
  if (score <= 13) return 'D'
  return 'E'
}

const GRADE_SCORE = { A: 9.0, B: 7.0, C: 5.5, D: 3.5, E: 2.0 }
const GRADE_COLOR = { A: '#16a34a', B: '#65a30d', C: '#ca8a04', D: '#ea580c', E: '#dc2626' }

function buildTags(food, grade) {
  const ok = [], warn = [], bad = []
  if (['A', 'B'].includes(grade)) ok.push('Bonne qualité')
  if ((food.prot_100  || 0) > 15)  ok.push('Riche en protéines')
  if ((food.fibre_100 || 0) > 3.5) ok.push('Source de fibres')
  if ((food.sugar_100 || 0) > 22.5) bad.push('Très sucré')
  else if ((food.sugar_100 || 0) > 12.5) warn.push('Sucres élevés')
  if ((food.satfat_100 || 0) > 5)  warn.push('Graisses saturées')
  if ((food.salt_100  || 0) > 1.5) warn.push('Sel élevé')
  if (food.nova_group === 4)       bad.push('Ultra-transformé (NOVA 4)')
  else if (food.nova_group === 1)  ok.push('Non transformé')
  return { ok, warn, bad }
}

// ─── Composant principal ──────────────────────────────────────────────────────
export default function ScannerArticle() {
  const navigate    = useNavigate()
  const location    = useLocation()
  const videoRef    = useRef(null)
  const readerRef   = useRef(null)
  const [phase, setPhase]       = useState('scan')    // 'scan' | 'loading' | 'result' | 'notfound' | 'error'
  const [food, setFood]         = useState(null)
  const [grade, setGrade]       = useState(null)
  const [tags, setTags]         = useState({ ok: [], warn: [], bad: [] })
  const [saved, setSaved]       = useState(false)
  const [saving, setSaving]     = useState(false)
  const [clientId, setClientId] = useState(null)
  const [camError, setCamError] = useState(false)

  // Charger le client_id
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) return
      supabase.from('clients').select('id').eq('user_id', session.user.id).maybeSingle()
        .then(({ data }) => { if (data) setClientId(data.id) })
    })
  }, [])

  // Démarrer le scanner
  useEffect(() => {
    if (phase !== 'scan') return
    let active = true

    // Laisser le temps à la caméra d'être libérée si on rescanne
    const timer = setTimeout(async () => {
      if (!active) return
      const reader = new BrowserMultiFormatReader()
      readerRef.current = reader

      try {
        await reader.decodeFromVideoDevice(undefined, videoRef.current, async (result, err) => {
          if (!active) return
          if (result) {
            active = false
            stopScanner()
            await lookupBarcode(result.getText())
          } else if (err && !(err instanceof NotFoundException)) {
            console.warn('[scanner]', err)
          }
        })
      } catch (e) {
        console.error('[scanner init]', e)
        if (active) setCamError(true)
      }
    }, 300)   // 300ms pour laisser la caméra se libérer au rescan

    return () => {
      active = false
      clearTimeout(timer)
      stopScanner()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase])

  function stopScanner() {
    try { BrowserMultiFormatReader.releaseAllStreams() } catch {}
    // Libère aussi le flux vidéo du tag <video> directement
    try {
      if (videoRef.current?.srcObject) {
        videoRef.current.srcObject.getTracks().forEach(t => t.stop())
        videoRef.current.srcObject = null
      }
    } catch {}
  }

  const lookupBarcode = useCallback(async (barcode) => {
    setPhase('loading')
    try {
      const { data, error } = await supabase.functions.invoke('nutrition-barcode-lookup', {
        body: { barcode },
      })
      if (error || !data?.found) {
        setPhase('notfound')
        return
      }
      const f = data.food
      const g = calculateGrade(f)
      const t = buildTags(f, g)
      setFood(f)
      setGrade(g)
      setTags(t)
      setPhase('result')
    } catch (e) {
      console.error('[lookup]', e)
      setPhase('error')
    }
  }, [])

  // Sauvegarde automatique dans l'historique dès qu'un produit est trouvé
  useEffect(() => {
    if (phase === 'result' && food && clientId && !saved && !saving) saveToHistory()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, food, clientId])

  async function saveToHistory() {
    if (!food || !clientId || saving || saved) return
    setSaving(true)
    await supabase.from('nutrition_scan_history').insert({
      client_id:       clientId,
      food_id:         food.id || null,
      barcode:         food.barcode,
      product_name:    food.name,
      brand:           food.brand,
      image_url:       food.image_url,
      kcal_100g:       food.kcal_100,
      prot_100g:       food.prot_100,
      carbs_100g:      food.carbs_100,
      fat_100g:        food.fat_100,
      fiber_100g:      food.fibre_100,
      sugar_100g:      food.sugar_100,
      satfat_100g:     food.satfat_100,
      nutriscore_grade:food.nutri_score,
      nova_group:      food.nova_group,
      quality_grade:   grade,
      quality_score:   GRADE_SCORE[grade] || null,
    })
    setSaving(false)
    setSaved(true)
  }

  // Ajouter aux repas du jour — direction la page réelle de saisie de
  // quantité (AjouterAliment.js), pas l'écran /nutrition ou /plan d'où
  // vient le scan : eux ne savent pas quoi faire d'un aliment scanné.
  function addToMeal() {
    navigate('/client/nutrition/aliment', { state: { prefillFood: food } })
  }

  // Rescanner
  function rescan() {
    setSaved(false)
    setSaving(false)
    setFood(null)
    setGrade(null)
    setPhase('scan')
  }

  const gc = GRADE_COLOR[grade] || '#6b7280'

  return (
    <div style={S.page}>
      {/* Header */}
      <EnTeteClient retour titre="Scanner un article"
        actions={phase === 'result' ? <button onClick={() => navigate('/client/nutrition/scans')} style={{ ...boutonEnTete, width: 'auto', padding: '0 12px', fontSize: '0.8rem', fontWeight: 700 }}>Historique</button> : null} />

      {/* ── Phase : scan ───────────────────────────────────────── */}
      {phase === 'scan' && (
        <div style={{ position: 'relative', flex: 1 }}>
          {camError ? (
            <div style={S.centered}>
              <p style={{ fontWeight: 700, color: '#1a1a1a', marginBottom: '0.4rem' }}>Caméra inaccessible</p>
              <p style={{ color: '#6b7280', fontSize: '0.85rem', textAlign: 'center', lineHeight: 1.5 }}>
                Autorise l'accès à la caméra dans les réglages de ton navigateur.
              </p>
              <button onClick={() => navigate(-1)} style={{ ...S.btnPrimary, marginTop: '1.5rem' }}>
                Retour
              </button>
            </div>
          ) : (
            <>
              <video
                ref={videoRef}
                style={{ width: '100%', height: '100vh', objectFit: 'cover', display: 'block' }}
                autoPlay
                playsInline
                muted
              />
              {/* Viseur Design A — 4 blocs opaques + rectangle blanc */}
              {/* Bloc haut */}
              <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 'calc(42% - 70px)', background: 'rgba(0,0,0,0.82)', pointerEvents: 'none' }} />
              {/* Bloc bas */}
              <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 'calc(58% - 70px)', background: 'rgba(0,0,0,0.82)', pointerEvents: 'none' }} />
              {/* Bloc gauche */}
              <div style={{ position: 'absolute', top: 'calc(42% - 70px)', left: 0, width: 'calc(50% - 155px)', height: 140, background: 'rgba(0,0,0,0.82)', pointerEvents: 'none' }} />
              {/* Bloc droite */}
              <div style={{ position: 'absolute', top: 'calc(42% - 70px)', right: 0, width: 'calc(50% - 155px)', height: 140, background: 'rgba(0,0,0,0.82)', pointerEvents: 'none' }} />
              {/* Rectangle de scan */}
              <div style={{
                position: 'absolute', top: '42%', left: '50%',
                transform: 'translate(-50%, -50%)',
                width: 310, height: 140,
                border: '1.5px solid rgba(255,255,255,0.7)',
                borderRadius: 6,
                pointerEvents: 'none',
              }}>
                {/* Ligne de scan animée */}
                <div style={{
                  position: 'absolute', left: 0, right: 0,
                  height: 2,
                  background: 'linear-gradient(90deg, transparent 0%, #e4f816 20%, #e4f816 80%, transparent 100%)',
                  boxShadow: '0 0 8px rgba(228,248,22,0.6)',
                  animation: 'scanLine 2.2s ease-in-out infinite',
                  borderRadius: 1,
                }} />
              </div>
              {/* Texte indicateur */}
              <div style={{
                position: 'absolute', top: 'calc(42% + 80px)', left: 0, right: 0,
                textAlign: 'center', pointerEvents: 'none',
              }}>
                <p style={{ fontSize: '0.75rem', color: 'rgba(255,255,255,0.45)', letterSpacing: '0.02em' }}>
                  Place le code-barres dans le cadre
                </p>
              </div>
              <style>{`
                @keyframes scanLine {
                  0%   { top: 8px; opacity: 1; }
                  45%  { top: calc(100% - 10px); opacity: 1; }
                  50%  { opacity: 0; }
                  51%  { top: 8px; opacity: 0; }
                  55%  { opacity: 1; }
                  100% { top: 8px; opacity: 1; }
                }
              `}</style>
            </>
          )}
        </div>
      )}

      {/* ── Phase : loading ────────────────────────────────────── */}
      {phase === 'loading' && (
        <div style={S.centered}>
          <div style={S.spinner} />
          <p style={{ color: '#6b7280', fontWeight: 600, marginTop: '1rem' }}>Recherche du produit…</p>
        </div>
      )}

      {/* ── Phase : not found ─────────────────────────────────── */}
      {phase === 'notfound' && (
        <div style={S.centered}>
          <p style={{ fontWeight: 800, fontSize: '1rem', color: '#1a1a1a', marginBottom: '0.4rem' }}>
            Produit introuvable
          </p>
          <p style={{ color: '#6b7280', fontSize: '0.85rem', textAlign: 'center', lineHeight: 1.5, marginBottom: '1.5rem' }}>
            Ce produit n'est pas encore dans la base Open Food Facts. Essaie la saisie manuelle.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', width: '100%', maxWidth: 280 }}>
            <button onClick={rescan} style={S.btnPrimary}>Rescanner</button>
            <button onClick={addToMeal} style={S.btnSecondary}>Saisie manuelle</button>
          </div>
        </div>
      )}

      {/* ── Phase : error ─────────────────────────────────────── */}
      {phase === 'error' && (
        <div style={S.centered}>
          <p style={{ fontWeight: 700, color: '#1a1a1a', marginBottom: '0.4rem' }}>Erreur réseau</p>
          <p style={{ color: '#6b7280', fontSize: '0.85rem', marginBottom: '1.5rem' }}>
            Vérifie ta connexion et réessaie.
          </p>
          <button onClick={rescan} style={S.btnPrimary}>Réessayer</button>
        </div>
      )}

      {/* ── Phase : result ────────────────────────────────────── */}
      {phase === 'result' && food && (
        <div style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '1rem', paddingBottom: 'calc(160px + env(safe-area-inset-bottom, 0px))' }}>

          {/* Fiche produit */}
          <div style={S.card}>
            <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start' }}>
              {/* Photo ou emoji */}
              <div style={{
                width: 64, height: 64, borderRadius: 14,
                background: '#f3f4f6', flexShrink: 0, overflow: 'hidden',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '2rem',
              }}>
                {food.image_url
                  ? <img loading="lazy" src={food.image_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  : <Icon name="bag" size={18} />}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontWeight: 800, fontSize: '1rem', color: '#1a1a1a', margin: '0 0 2px', lineHeight: 1.25 }}>
                  {food.name}
                </p>
                {food.brand && (
                  <p style={{ fontSize: '0.75rem', color: '#6b7280', fontWeight: 600, margin: '0 0 8px' }}>
                    {food.brand}
                  </p>
                )}
                <p style={{ fontSize: '0.75rem', color: '#6b7280', margin: 0 }}>Pour 100g</p>
              </div>
              {/* Grade badge */}
              <div style={{
                width: 44, height: 44, borderRadius: 12, background: gc,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                flexShrink: 0, color: 'white', fontSize: '1.3rem', fontWeight: 900,
              }}>
                {grade}
              </div>
            </div>

            {/* Macros chips */}
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '1rem' }}>
              {food.kcal_100 != null && <Chip label={`${Math.round(food.kcal_100)} kcal`} bg="var(--accent)" color="#1a1a1a" />}
              {food.prot_100 != null  && <Chip label={`P ${Math.round(food.prot_100)}g`}  bg="#3b82f6" color="white" />}
              {food.carbs_100 != null && <Chip label={`G ${Math.round(food.carbs_100)}g`} bg="#f59e0b" color="white" />}
              {food.fat_100 != null   && <Chip label={`L ${Math.round(food.fat_100)}g`}   bg="#ef4444" color="white" />}
              {food.fibre_100 != null && food.fibre_100 > 0 && <Chip label={`Fibres ${Math.round(food.fibre_100)}g`} bg="#e5e7eb" color="#374151" />}
            </div>

            {/* Notes qualitatives par macro */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: '0.6rem' }}>
              {[
                ['Protéines',        noteProteines(food.prot_100)],
                ['Glucides',         noteGlucides(food.carbs_100)],
                ['Matières grasses', noteMatieresGrasses(food.fat_100)],
                ['Fibres',           noteFibres(food.fibre_100)],
              ].filter(([, n]) => n).map(([label, n]) => (
                <div key={label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '0.75rem', color: '#6b7280', fontWeight: 600 }}>{label}</span>
                  <span style={{ fontSize: '0.75rem', fontWeight: 800, color: n.color }}>{n.label}</span>
                </div>
              ))}
            </div>

            {/* Barre de score */}
            <div style={{ marginTop: '1rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#374151' }}>Score qualité</span>
                <span style={{ fontSize: '0.75rem', fontWeight: 800, color: gc }}>
                  {GRADE_SCORE[grade]?.toFixed(1)}/10
                </span>
              </div>
              <div style={{ height: 6, background: '#f3f4f6', borderRadius: 999, overflow: 'hidden' }}>
                <div style={{
                  height: '100%', width: `${(GRADE_SCORE[grade] || 5) * 10}%`,
                  background: gc, borderRadius: 999,
                  transition: 'width 0.5s ease',
                }} />
              </div>
            </div>
          </div>

          {/* Tags */}
          {(tags.ok.length + tags.warn.length + tags.bad.length) > 0 && (
            <div style={S.card}>
              <p style={{ fontSize: '0.78rem', fontWeight: 800, color: '#1a1a1a', margin: '0 0 0.6rem' }}>
                Points clés
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                {tags.ok.map((t, i) => (
                  <div key={i} style={S.tagRow}>
                    <span style={{ ...S.tagDot, background: '#dcfce7', color: '#16a34a' }}><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5" /></svg></span>
                    <span style={{ fontSize: '0.82rem', color: '#166534' }}>{t}</span>
                  </div>
                ))}
                {tags.warn.map((t, i) => (
                  <div key={i} style={S.tagRow}>
                    <span style={{ ...S.tagDot, background: '#fef3c7', color: '#92400e' }}><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round"><path d="M12 7v6M12 17h.01" /></svg></span>
                    <span style={{ fontSize: '0.82rem', color: '#78350f' }}>{t}</span>
                  </div>
                ))}
                {tags.bad.map((t, i) => (
                  <div key={i} style={S.tagRow}>
                    <span style={{ ...S.tagDot, background: '#fee2e2', color: '#991b1b' }}><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg></span>
                    <span style={{ fontSize: '0.82rem', color: '#991b1b' }}>{t}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* NOVA */}
          {food.nova_group && (
            <div style={{ ...S.card, padding: '0.85rem 1rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                <div style={{
                  width: 36, height: 36, borderRadius: 10, flexShrink: 0,
                  background: ['#dcfce7','#d1fae5','#fef9c3','#fee2e2'][food.nova_group - 1] || '#f3f4f6',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontWeight: 900, fontSize: '1rem',
                  color: ['#16a34a','#15803d','#ca8a04','#dc2626'][food.nova_group - 1] || '#6b7280',
                }}>
                  {food.nova_group}
                </div>
                <div>
                  <p style={{ fontWeight: 700, fontSize: '0.82rem', color: '#1a1a1a', margin: '0 0 2px' }}>
                    NOVA {food.nova_group}
                  </p>
                  <p style={{ fontSize: '0.75rem', color: '#6b7280', margin: 0 }}>
                    {['Aliments non transformés', 'Ingrédients culinaires', 'Aliments transformés', 'Produits ultra-transformés'][food.nova_group - 1] || ''}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Espacement bas pour les boutons */}
          <div style={{ height: 10 }} />
        </div>
      )}

      {/* ── Boutons bas (résultat) ─────────────────────────────── */}
      {phase === 'result' && (
        <div style={{
          position: 'fixed', bottom: 0, left: 0, right: 0,
          background: 'white', borderTop: '1px solid #f3f4f6',
          padding: '0.85rem calc(1rem + env(safe-area-inset-right, 0px)) calc(1.4rem + env(safe-area-inset-bottom, 0px)) calc(1rem + env(safe-area-inset-left, 0px))',
          display: 'flex', flexDirection: 'column', gap: '0.5rem',
          zIndex: 80,
        }}>
          <button onClick={addToMeal} style={S.btnPrimary}>
            Ajouter à mes repas
          </button>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.6rem' }}>
            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: saved ? '#16a34a' : '#9ca3af' }}>
              {saved ? 'Enregistré dans l\'historique' : 'Enregistrement dans l\'historique…'}
            </span>
            <button onClick={rescan} style={{ ...S.btnSecondary, width: 'auto', padding: '0.5rem 1.1rem' }}>
              Rescanner
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function Chip({ label, bg, color }) {
  return (
    <span style={{
      padding: '3px 10px', borderRadius: 999,
      background: bg, color,
      fontSize: '0.75rem', fontWeight: 700,
    }}>
      {label}
    </span>
  )
}

const S = {
  page: {
    minHeight: '100vh', background: '#f5f5f5',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    display: 'flex', flexDirection: 'column',
  },
  header: {
    background: 'var(--header-bg)',
    padding: '1.1rem 1.25rem',
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    color: 'white', flexShrink: 0, zIndex: 60,
  },
  headerTitle: { fontSize: '1.05rem', fontWeight: 800 },
  iconBtn: {
    width: 32, height: 32, borderRadius: 999,
    background: 'rgba(255,255,255,0.1)', border: 'none', cursor: 'pointer',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  centered: {
    flex: 1, display: 'flex', flexDirection: 'column',
    alignItems: 'center', justifyContent: 'center',
    padding: '2rem 1.5rem', textAlign: 'center',
  },
  spinner: {
    width: 40, height: 40, borderRadius: '50%',
    border: '3px solid #f3f4f6',
    borderTopColor: 'var(--accent)',
    animation: 'spin 0.8s linear infinite',
  },
  card: {
    background: 'white', borderRadius: 16, padding: '1.1rem',
    boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
  },
  tagRow: { display: 'flex', alignItems: 'center', gap: '0.6rem' },
  tagDot: {
    width: 22, height: 22, borderRadius: 6,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: '0.75rem', fontWeight: 800, flexShrink: 0,
  },
  btnPrimary: {
    width: '100%', padding: '0.9rem', borderRadius: 14,
    border: 'none', background: '#333333', color: 'var(--accent-fg-dark)',
    fontWeight: 800, fontSize: '0.95rem', cursor: 'pointer',
  },
  btnSecondary: {
    width: '100%', padding: '0.75rem', borderRadius: 14,
    border: '1.5px solid #e5e7eb', background: 'white', color: '#374151',
    fontWeight: 700, fontSize: '0.88rem', cursor: 'pointer',
  },
}
