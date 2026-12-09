import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { chargerBilan, moisParDefaut, cleBilanVu } from '../utils/bilanMois'
import { supabase } from '../supabase'
import { CLIENT_EMAIL } from '../accountSwitch'

// Carte « Ton bilan de … » sur l'accueil, du 1er au 7 du mois.
// Le badge « Nouveau » disparaît une fois le bilan ouvert.
// Sur le compte joueur d'Arthur, la carte reste visible tout le mois.
export default function CarteBilan({ clientId }) {
  const navigate = useNavigate()
  const [b, setB] = useState(null)
  const [annee, mois] = moisParDefaut()
  const [compteArthur, setCompteArthur] = useState(false)
  const visible = new Date().getDate() <= 7 || compteArthur
  let vu = false
  try { vu = localStorage.getItem(cleBilanVu(annee, mois)) === '1' } catch { /* stockage indisponible */ }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setCompteArthur(data?.session?.user?.email === CLIENT_EMAIL))
  }, [])

  useEffect(() => {
    if (!visible || !clientId) return
    let actif = true
    chargerBilan(clientId, annee, mois).then(r => { if (actif) setB(r) }).catch(() => {})
    return () => { actif = false }
  }, [clientId, visible, annee, mois])

  if (!visible || !b || b.semaines.length === 0) return null
  return (
    <div role="button" tabIndex={0} onClick={() => navigate('/client/bilan')}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') navigate('/client/bilan') }}
      style={S.carte}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {!vu && <span style={S.nouveau}>Nouveau</span>}
          <span style={{ fontSize: 16, fontWeight: 800 }}>Ton bilan de {b.nomMois}</span>
        </div>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#9ca3af" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}><path d="M9 6l6 6-6 6" /></svg>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
        <div style={S.chiffre}><b style={S.val}>{b.seancesMois.fait}/{b.seancesMois.prevu}</b><small style={S.label}>séances</small></div>
        <div style={S.chiffre}><b style={S.val}>{b.records.length}</b><small style={S.label}>record{b.records.length > 1 ? 's' : ''}</small></div>
        {b.evolTonnage != null
          ? <div style={S.chiffre}><b style={S.val}>{b.evolTonnage > 0 ? '+' : ''}{b.evolTonnage} %</b><small style={S.label}>de tonnage</small></div>
          : <div style={S.chiffre}><b style={S.val}>{String(Math.round(b.tonnageMois / 100) / 10).replace('.', ',')} t</b><small style={S.label}>soulevées</small></div>}
      </div>
    </div>
  )
}

const S = {
  // Carte blanche, comme les autres cartes de l'accueil
  carte: { background: 'white', color: '#1a1a1a', borderRadius: 16, padding: '1rem 1.25rem', marginBottom: '1.5rem', boxShadow: '0 1px 3px rgba(0,0,0,0.06)', display: 'flex', flexDirection: 'column', gap: 12, cursor: 'pointer' },
  nouveau: { alignSelf: 'flex-start', background: '#e4f816', color: '#1a1a1a', borderRadius: 6, padding: '2px 8px', fontSize: 11, fontWeight: 800, letterSpacing: '0.06em', textTransform: 'uppercase' },
  chiffre: { display: 'flex', flexDirection: 'column', gap: 2 },
  val: { fontSize: 20, fontWeight: 900, color: '#1a1a1a', whiteSpace: 'nowrap' },
  label: { fontSize: 12, color: '#6b7280' },
}
