import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabase'
import { formatRetour, ZONES, NIVEAUX } from './BlessureButton'
import BlessureForm from './BlessureForm'
import { prevenir } from './Dialogue'
import { isoLocal } from '../utils/dates'

// Blessure d'un client, dans la colonne de sa fiche : état en cours, déclaration,
// modification et reprise. Pour un joueur d'équipe, c'est la même fiche que
// l'onglet Blessures de son groupe.
export default function BlessureClient({ client }) {
  const [fiches, setFiches] = useState(null)
  const [groupes, setGroupes] = useState([])
  const [form, setForm] = useState(null) // { episode?, protocoles }
  const [erreur, setErreur] = useState(false)

  const charger = useCallback(async () => {
    const [{ data: f, error }, { data: m, error: e2 }] = await Promise.all([
      supabase.from('groupe_joueurs').select('id, groupe_id, joueur_blessures(*)').eq('client_id', client.id),
      supabase.from('groupe_membres').select('groupe_id').eq('client_id', client.id),
    ])
    setErreur(!!(error || e2))
    if (error || e2) return
    setGroupes((m || []).map(x => x.groupe_id))
    setFiches(f || [])
  }, [client.id])
  useEffect(() => { charger() }, [charger])

  async function ouvrir(episode) {
    const { data } = await supabase.from('blessure_protocoles').select('*').order('nom')
    setForm({ episode, protocoles: data || [] })
  }

  async function reprise(episode) {
    const { error } = await supabase.from('joueur_blessures')
      .update({ statut: 'ok', a_confirmer: false, date_fin_reelle: isoLocal(), updated_at: new Date().toISOString() }).eq('id', episode.id)
    if (error) { prevenir('La reprise n\u2019a pas été enregistrée. Réessaie.'); return }
    charger()
  }

  if (erreur) return <p style={S.vide}>Blessures non chargées. <button onClick={charger} style={S.lien}>Réessayer</button></p>
  if (!fiches) return null

  const enCours = fiches.flatMap(f => f.joueur_blessures || []).filter(b => b.statut !== 'ok')
    .sort((a, b) => (b.date_debut || '').localeCompare(a.date_debut || ''))
  const fiche = fiches.find(f => groupes.includes(f.groupe_id)) || fiches[0]
  const joueur = { id: fiche?.id || 'nouveau', sansFiche: !fiche, client_id: client.id, prenom: client.prenom || '', nom: client.nom || '' }

  return (
    <>
      {enCours.map(b => (
        <div key={b.id} style={S.carte}>
          <p style={S.titre}>
            <span style={S.point} />
            {b.a_confirmer ? 'Signalement à confirmer' : 'Blessé'} · {b.zone_precise || ZONES.find(z => z.v === b.zone)?.label || 'Zone non précisée'}
          </p>
          {b.niveau && <p style={{ ...S.ligne, fontWeight: 600 }}>{b.niveau === 'entrainement_complet' ? 'Entraînement complet, sous surveillance' : NIVEAUX.find(n => n.v === b.niveau)?.label || b.niveau}</p>}
          {b.description && <p style={S.ligne}>{b.description}</p>}
          {b.date_retour_prevue && <p style={{ ...S.ligne, color: '#6b7280' }}>{formatRetour(b.date_retour_prevue)}</p>}
          <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
            <button onClick={() => ouvrir(b)} style={S.lien}>{b.a_confirmer ? 'Confirmer ou corriger' : 'Modifier'}</button>
            <button onClick={() => reprise(b)} style={S.lien}>Il a repris</button>
          </div>
        </div>
      ))}
      {enCours.length === 0 && <button onClick={() => ouvrir(null)} style={{ ...S.lien, marginBottom: 6 }}>+ Déclarer une blessure</button>}
      {form && createPortal(
        <BlessureForm joueurs={[joueur]} joueurId={joueur.id} episode={form.episode} protocoles={form.protocoles} equipeId={groupes[0] || null}
          onClose={() => setForm(null)} onSaved={() => { setForm(null); charger() }} />, document.body
      )}
    </>
  )
}

const S = {
  carte: { background: '#fef2f2', borderRadius: 10, padding: '0.65rem 0.75rem', marginBottom: '0.65rem' },
  titre: { display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', fontWeight: 800, color: '#b91c1c', margin: '0 0 4px' },
  point: { width: 7, height: 7, borderRadius: '50%', background: '#dc2626', flexShrink: 0 },
  ligne: { fontSize: '0.8rem', color: '#374151', margin: '0 0 4px', lineHeight: 1.4 },
  lien: { minHeight: 32, background: 'none', border: 'none', padding: 0, color: '#374151', fontSize: '0.78rem', fontWeight: 700, textDecoration: 'underline', textUnderlineOffset: 3, cursor: 'pointer', fontFamily: 'inherit' },
  vide: { fontSize: '0.78rem', color: '#6b7280', margin: '0 0 0.65rem' },
}
