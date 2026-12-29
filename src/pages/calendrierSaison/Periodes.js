import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../../supabase'
import { confirmer, prevenir, quitterSaisie } from '../../components/Dialogue'
import { S } from './styles'

const COULEURS = ['#333333', '#0f766e', '#2f5f8a', '#b45309', '#be123c', '#7c3aed']

// Création / modification d'une période de la saison : phase (préparation,
// championnat…) ou vacances.
export function FenetrePeriode({ periode, groupeId, ordre, onClose, onSaved }) {
  const [form, setForm] = useState(periode)
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState('')
  const maj = patch => { setErreur(''); setForm(f => ({ ...f, ...patch })) }
  const fermer = () => quitterSaisie(JSON.stringify(form) !== JSON.stringify(periode), onClose)

  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') fermer() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  async function enregistrer(e) {
    e.preventDefault()
    if (!form.date_debut || !form.date_fin) return setErreur('Indique les deux dates.')
    if (form.date_fin < form.date_debut) return setErreur('La fin doit être après le début.')
    setEnCours(true)
    const ligne = {
      type: form.type, label: form.label.trim() || (form.type === 'vacances' ? 'Vacances' : 'Phase'),
      couleur: form.type === 'phase' ? (form.couleur || COULEURS[0]) : null,
      date_debut: form.date_debut, date_fin: form.date_fin,
    }
    const { error } = form.id
      ? await supabase.from('groupe_phases').update(ligne).eq('id', form.id)
      : await supabase.from('groupe_phases').insert([{ ...ligne, groupe_id: groupeId, ordre }])
    setEnCours(false)
    if (error) return setErreur('Pas enregistré : ' + error.message)
    onSaved()
  }
  async function supprimer() {
    if (!await confirmer(`Supprimer la période « ${periode.label} » ?\n\nLes séances de ces dates ne sont pas touchées.`, { action: 'Supprimer', danger: true })) return
    const { error } = await supabase.from('groupe_phases').delete().eq('id', form.id)
    if (error) return prevenir('La période n’a pas été supprimée.\n\n' + error.message)
    onSaved()
  }

  const lab = { display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#6b7280', marginBottom: 5 }
  const champ = { ...S.input, fontSize: '0.9rem', padding: '10px 12px', fontFamily: 'inherit' }
  return createPortal(
    <div onClick={e => { if (e.target === e.currentTarget) fermer() }} style={{ position: 'fixed', inset: 0, background: 'rgba(15,18,23,.55)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <form onSubmit={enregistrer} role="dialog" aria-modal="true" aria-label="Période de la saison" style={{ background: '#fff', borderRadius: 16, padding: 20, width: '100%', maxWidth: 420, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: '#1a1a1a' }}>{form.id ? 'Modifier la période' : 'Nouvelle période'}</p>
        <div style={{ display: 'flex', gap: 8 }}>
          {[['phase', 'Phase'], ['vacances', 'Vacances']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => maj({ type: k })}
              style={{ flex: 1, minHeight: 40, borderRadius: 8, fontWeight: 700, fontSize: '0.85rem', fontFamily: 'inherit', cursor: 'pointer', border: '1px solid ' + (form.type === k ? '#333333' : '#e6e8ec'), background: form.type === k ? '#333333' : '#fff', color: form.type === k ? '#e4f816' : '#333333' }}>{l}</button>
          ))}
        </div>
        <label><span style={lab}>Nom</span>
          <input autoFocus value={form.label} onChange={e => maj({ label: e.target.value })} placeholder={form.type === 'vacances' ? 'Ex. Vacances de Noël' : 'Ex. Préparation générale'} style={champ} />
        </label>
        <div style={{ display: 'flex', gap: 10 }}>
          <label style={{ flex: 1 }}><span style={lab}>Du</span><input type="date" value={form.date_debut} onChange={e => maj({ date_debut: e.target.value })} style={champ} /></label>
          <label style={{ flex: 1 }}><span style={lab}>Au</span><input type="date" value={form.date_fin} min={form.date_debut} onChange={e => maj({ date_fin: e.target.value })} style={champ} /></label>
        </div>
        {form.type === 'phase' && (
          <div>
            <span style={lab}>Couleur</span>
            <div style={{ display: 'flex', gap: 8 }}>
              {COULEURS.map(c => (
                <button key={c} type="button" aria-label={`Couleur ${c}`} aria-pressed={form.couleur === c} onClick={() => maj({ couleur: c })}
                  style={{ width: 34, height: 34, borderRadius: 8, background: c, border: form.couleur === c ? '3px solid #e4f816' : '1px solid #e6e8ec', outline: form.couleur === c ? '1px solid #333333' : 'none', cursor: 'pointer' }} />
              ))}
            </div>
          </div>
        )}
        {erreur && <p role="alert" style={{ margin: 0, color: '#b91c1c', fontSize: '0.85rem', fontWeight: 600 }}>{erreur}</p>}
        <div style={{ display: 'flex', gap: 8 }}>
          {form.id && <button type="button" onClick={supprimer} style={{ ...S.btn, color: '#b91c1c', borderColor: '#fecaca' }}>Supprimer</button>}
          <button type="button" onClick={fermer} style={{ ...S.btn, marginLeft: 'auto' }}>Annuler</button>
          <button type="submit" disabled={enCours} style={{ ...S.btnDark, color: '#e4f816' }}>{enCours ? 'Enregistrement…' : 'Enregistrer'}</button>
        </div>
      </form>
    </div>, document.body)
}
