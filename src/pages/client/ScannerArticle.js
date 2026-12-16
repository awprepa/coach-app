import { Fragment, useEffect, useRef, useState, useCallback } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { BrowserMultiFormatReader } from '@zxing/browser'
import { NotFoundException } from '@zxing/library'
import { supabase } from '../../supabase'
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
  const [saisie, setSaisie]     = useState(false)   // saisie manuelle du code-barres
  const [code, setCode]         = useState('')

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
    setSaisie(false)
    setCode('')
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
              {/* Viseur : voile sombre autour d'un cadre arrondi, coins jaunes */}
              <div style={{
                position: 'absolute', top: '38%', left: '50%',
                transform: 'translate(-50%, -50%)',
                width: 'min(310px, calc(100% - 48px))', height: 150,
                borderRadius: 18,
                boxShadow: '0 0 0 9999px rgba(0,0,0,0.55)',
                pointerEvents: 'none',
              }}>
                {[
                  { top: -3, left: -3, borderTop: '3px solid #e4f816', borderLeft: '3px solid #e4f816', borderTopLeftRadius: 18 },
                  { top: -3, right: -3, borderTop: '3px solid #e4f816', borderRight: '3px solid #e4f816', borderTopRightRadius: 18 },
                  { bottom: -3, left: -3, borderBottom: '3px solid #e4f816', borderLeft: '3px solid #e4f816', borderBottomLeftRadius: 18 },
                  { bottom: -3, right: -3, borderBottom: '3px solid #e4f816', borderRight: '3px solid #e4f816', borderBottomRightRadius: 18 },
                ].map((c, k) => <div key={k} style={{ position: 'absolute', width: 30, height: 30, ...c }} />)}
                {/* Ligne de scan animée */}
                <div style={{
                  position: 'absolute', left: 16, right: 16,
                  height: 2, background: '#e4f816', borderRadius: 1,
                  animation: 'scanLine 2.2s ease-in-out infinite',
                }} />
              </div>

              <style>{`
                @keyframes scanLine {
                  0%   { top: 14px; opacity: 1; }
                  45%  { top: calc(100% - 16px); opacity: 1; }
                  50%  { opacity: 0; }
                  51%  { top: 14px; opacity: 0; }
                  55%  { opacity: 1; }
                  100% { top: 14px; opacity: 1; }
                }
              `}</style>
            </>
          )}

          {/* Panneau bas : consigne + saisie manuelle + historique */}
          <div style={S.panneau}>
            {saisie ? (
              <form onSubmit={e => { e.preventDefault(); const c = code.replace(/\D/g, ''); if (c.length >= 8) lookupBarcode(c) }} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <p style={S.panneauTitre}>Code-barres</p>
                <input
                  autoFocus inputMode="numeric" value={code}
                  onChange={e => setCode(e.target.value)}
                  placeholder="3017620422003"
                  style={S.champCode}
                />
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" onClick={() => setSaisie(false)} style={S.btnSecondary}>Annuler</button>
                  <button type="submit" disabled={code.replace(/\D/g, '').length < 8} style={{ ...S.btnPrimary, opacity: code.replace(/\D/g, '').length < 8 ? 0.5 : 1 }}>Chercher</button>
                </div>
              </form>
            ) : (
              <>
                <p style={S.panneauTitre}>{camError ? 'Tape le code-barres' : 'Vise le code-barres'}</p>
                <p style={S.panneauSous}>{camError ? 'Les chiffres écrits sous les barres' : 'La détection est automatique'}</p>
                <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                  <button onClick={() => setSaisie(true)} style={S.btnSecondary}>Taper le code</button>
                  <button onClick={() => navigate('/client/nutrition/scans')} style={S.btnSecondary}>Mes scans</button>
                </div>
              </>
            )}
          </div>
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

            {/* Énergie et macros pour 100 g */}
            {food.kcal_100 != null && (
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, marginTop: '1rem' }}>
                <span style={{ fontSize: '1.75rem', fontWeight: 800, color: '#1a1a1a', lineHeight: 1 }}>{Math.round(food.kcal_100)}</span>
                <span style={{ fontSize: '0.8rem', fontWeight: 600, color: '#6b7280' }}>kcal pour 100 g</span>
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto', gap: '10px 12px', alignItems: 'center', marginTop: '0.9rem' }}>
              {[
                ['Protéines', food.prot_100],
                ['Glucides',  food.carbs_100],
                ['Lipides',   food.fat_100],
                ['Fibres',    food.fibre_100 > 0 ? food.fibre_100 : null],
              ].filter(([, v]) => v != null).map(([label, v]) => (
                <Fragment key={label}>
                  <span style={{ fontSize: '0.85rem', color: '#374151', fontWeight: 600 }}>{label}</span>
                  <div style={{ height: 6, background: '#f3f4f6', borderRadius: 999, overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${Math.min(100, v)}%`, background: '#333333', borderRadius: 999 }} />
                  </div>
                  <span style={{ fontSize: '0.85rem', fontWeight: 800, color: '#1a1a1a', textAlign: 'right' }}>
                    {(Math.round(v * 10) / 10).toString().replace('.', ',')} g
                  </span>
                </Fragment>
              ))}
            </div>
          </div>

          {/* Tags */}
          {(tags.ok.length + tags.warn.length + tags.bad.length) > 0 && (
            <div style={S.card}>
              <p style={{ fontSize: '0.75rem', fontWeight: 700, color: '#6b7280', margin: '0 0 0.6rem', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                Points clés
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                {tags.ok.map((t, i) => (
                  <div key={i} style={S.tagRow}>
                    <span style={{ ...S.tagDot, color: '#16a34a' }}><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="M20 6L9 17l-5-5" /></svg></span>
                    <span style={S.tagTexte}>{t}</span>
                  </div>
                ))}
                {tags.warn.map((t, i) => (
                  <div key={i} style={S.tagRow}>
                    <span style={{ ...S.tagDot, color: '#d97706' }}><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round"><path d="M12 7v6M12 17h.01" /></svg></span>
                    <span style={S.tagTexte}>{t}</span>
                  </div>
                ))}
                {tags.bad.map((t, i) => (
                  <div key={i} style={S.tagRow}>
                    <span style={{ ...S.tagDot, color: '#dc2626' }}><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg></span>
                    <span style={S.tagTexte}>{t}</span>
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
                  background: '#f3f4f6',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontWeight: 900, fontSize: '1rem',
                  color: '#1a1a1a',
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
  tagTexte: { fontSize: '0.875rem', color: '#1a1a1a' },
  panneau: {
    position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 70,
    background: 'white', borderRadius: '20px 20px 0 0',
    padding: '18px 16px calc(18px + env(safe-area-inset-bottom, 0px))',
    boxShadow: '0 -8px 30px rgba(0,0,0,0.18)',
  },
  panneauTitre: { margin: 0, fontSize: '1rem', fontWeight: 800, color: '#1a1a1a', textAlign: 'center' },
  panneauSous: { margin: '4px 0 0', fontSize: '0.85rem', color: '#6b7280', textAlign: 'center' },
  champCode: {
    height: 48, borderRadius: 10, border: '1.5px solid #e5e7eb', padding: '0 14px',
    fontSize: '1.05rem', fontWeight: 700, letterSpacing: '0.06em', color: '#1a1a1a', outline: 'none',
  },
  tagDot: {
    width: 22, height: 22, borderRadius: 6,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: '0.75rem', fontWeight: 800, flexShrink: 0,
  },
  btnPrimary: {
    width: '100%', padding: '0.9rem', borderRadius: 10,
    border: 'none', background: '#333333', color: 'var(--accent-fg-dark)',
    fontWeight: 800, fontSize: '0.95rem', cursor: 'pointer',
  },
  btnSecondary: {
    width: '100%', minHeight: 44, padding: '0.75rem', borderRadius: 10,
    border: '1.5px solid #e5e7eb', background: 'white', color: '#1a1a1a',
    fontWeight: 700, fontSize: '0.9rem', cursor: 'pointer',
  },
}
