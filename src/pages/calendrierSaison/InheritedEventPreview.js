import React, { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../supabase'
import DocumentsEvenement from '../../components/DocumentsEvenement'
import { TYPES } from './constants'
import { clipLabel, formatPopDate, formatSeqDur, parseDurMin } from './seqHelpers'

/* ── Aperçu en lecture seule d'un évènement d'un autre groupe de la famille
     (groupe principal ou sous-groupe), avec un lien pour aller le modifier. */
export function InheritedEventPreview({ evt, blocs, onClose }) {
  const navigate = useNavigate()
  const [origine, setOrigine] = useState(evt._sousGroupe || '')
  useEffect(() => {
    if (!evt._sousGroupe) supabase.from('groupes').select('nom').eq('id', evt.groupe_id).maybeSingle().then(({ data }) => setOrigine(data?.nom || 'groupe principal'))
  }, [evt])
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const infos = [
    formatPopDate(evt.date), evt.heure && String(evt.heure).slice(0, 5).replace(':', ' h '), evt.duree_min && `${evt.duree_min} min`,
    evt.type === 'match' && (evt.domicile === false ? 'à l’extérieur' : evt.domicile ? 'à domicile' : null), evt.categorie, evt.lieu,
  ].filter(Boolean).join(' · ')
  const lien = { background: '#333333', color: '#e4f816', border: 'none', borderRadius: 8, padding: '10px 14px', fontSize: '.85rem', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }

  return (
    <>
      <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.6)', zIndex: 120 }} onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={clipLabel(evt)} style={{ position: 'fixed', top: '8vh', left: '50%', transform: 'translateX(-50%)', width: 'min(520px, 94vw)', maxHeight: '82vh', zIndex: 121, background: '#fff', borderRadius: 16, overflow: 'hidden', boxShadow: '0 28px 90px rgba(0,0,0,.5)', display: 'flex', flexDirection: 'column' }}>
        <div style={{ background: '#333333', padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 12, flexShrink: 0 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: '.75rem', fontWeight: 700, color: 'rgba(255,255,255,.75)' }}>{TYPES[evt.type]?.label || 'Évènement'}{origine ? ` · ${origine}` : ''}</div>
            <div style={{ fontSize: '1.05rem', fontWeight: 900, color: '#fff', overflow: 'hidden', textOverflow: 'ellipsis' }}>{evt.type === 'match' && evt.adversaire ? 'Contre ' : ''}{clipLabel(evt)}</div>
          </div>
          <button onClick={onClose} aria-label="Fermer" style={{ background: 'rgba(255,255,255,.15)', border: 'none', color: '#fff', borderRadius: 8, width: 36, height: 36, fontSize: '1.1rem', cursor: 'pointer', flexShrink: 0, fontFamily: 'inherit' }}>×</button>
        </div>
        <div style={{ padding: '16px 18px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p style={{ margin: 0, fontSize: '.85rem', color: '#6b7280', fontWeight: 600 }}>{infos}</p>
          {evt.note && <p style={{ margin: 0, fontSize: '.85rem', color: '#1f2937', whiteSpace: 'pre-line' }}>{evt.note}</p>}
          {(blocs || []).map((bloc, i) => (
            <div key={bloc.id || i}>
              <p style={{ fontSize: '.85rem', fontWeight: 800, color: '#1a1a1a', margin: '0 0 4px' }}>
                {bloc.nom || `Bloc ${i + 1}`}{parseDurMin(bloc.duree) ? ` · ${parseDurMin(bloc.duree)} min` : ''}
              </p>
              {(bloc.exos || []).map(ex => (
                <p key={ex.id} style={{ fontSize: '.85rem', color: '#1f2937', padding: '3px 0', margin: 0 }}>
                  {ex.nom}{ex.prescription ? ` · ${ex.prescription}` : ''}{ex.groupe_label ? ` (${ex.groupe_label})` : ''}
                </p>
              ))}
              {(bloc.sequences || []).length > 0 && (
                <p style={{ fontSize: '.85rem', color: '#1f2937', margin: 0, lineHeight: 1.6 }}>
                  {bloc.sequences.map(s => `${s.type === 'jeu' ? (s.theme || 'Jeu') : 'Récup'} ${formatSeqDur(s.duree_sec)}`).join(' · ')}
                </p>
              )}
              {bloc.recup_apres > 0 && i < blocs.length - 1 && <p style={{ fontSize: '.8rem', color: '#6b7280', margin: '4px 0 0' }}>Récup {bloc.recup_apres} min</p>}
            </div>
          ))}
          {!(blocs || []).length && evt.type !== 'match' && <p style={{ color: '#6b7280', fontSize: '.85rem', margin: 0 }}>Aucun déroulé renseigné.</p>}
          <DocumentsEvenement evenementId={evt.id} lectureSeule />
          <div><button style={lien} onClick={() => { onClose(); navigate(`/groupe/${evt.groupe_id}?tab=calendrier&evenement=${evt.id}`) }}>Ouvrir dans {origine || 'son groupe'}</button></div>
        </div>
      </div>
    </>
  )
}
