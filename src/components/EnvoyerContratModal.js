import { useState } from 'react'
import { supabase } from '../supabase'
import { sendNotif } from '../notifs'
import { CGV_CONTENU } from '../pages/CGV'
import { moisApres } from '../utils/dates'
import { quitterSaisie } from './Dialogue'

// Prix libres : le coach saisit la prestation et le prix au mois pour chaque
// contrat. Le client voit et signe ce prix ; les CGV renvoient au contrat.
const FORMULES = {
  preparation_physique: 'Préparation physique',
  coaching:             'Coaching remise en forme',
}

const euros = v => `${Number(v).toLocaleString('fr-FR', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })} €`

export default function EnvoyerContratModal({ client, onClose, onEnvoye }) {
  const formule = FORMULES[client.offre] ? client.offre : 'coaching'
  const [prestation, setPrestation] = useState(FORMULES[formule])
  const [engagement, setEngagement] = useState(client.engagement_mois || null)
  const [prix,       setPrix]       = useState('')
  const [dateDebut,  setDateDebut]  = useState(client.date_debut || '')
  const [dateFin,    setDateFin]    = useState(client.date_fin || '')
  const [sending,    setSending]    = useState(false)
  const [error,      setError]      = useState(null)

  const prixMensuel = parseFloat(String(prix).replace(',', '.')) > 0 ? parseFloat(String(prix).replace(',', '.')) : null
  const prixTotal = prixMensuel && engagement ? Math.round(prixMensuel * engagement * 100) / 100 : null
  const label = prestation.trim()
  const datesFausses = !!dateDebut && !!dateFin && dateFin < dateDebut
  const pret = !!prixMensuel && !!label && !datesFausses
  const fermer = () => quitterSaisie(!!prix || prestation !== FORMULES[formule], onClose)

  // Avec un engagement, la fin suit le début
  function changer(debut, mois) {
    setDateDebut(debut); setEngagement(mois)
    if (debut && mois) setDateFin(moisApres(debut, mois))
  }

  async function envoyer() {
    if (!pret || sending) return
    setSending(true)
    setError(null)
    const { error: err } = await supabase.from('contrats').insert({
      client_id:       client.id,
      statut:          'envoye',
      formule,
      formule_label:   label,
      engagement_mois: engagement || null,
      prix_mensuel:    prixMensuel,
      prix_total:      prixTotal,
      date_debut:      dateDebut || null,
      date_fin:        dateFin || null,
      texte_cgv:       CGV_CONTENU,
    })
    if (err) { setError('Une erreur est survenue. Réessaie.'); setSending(false); return }

    if (client.user_id) await sendNotif(client.user_id, {
      titre: 'Nouveau contrat à signer',
      corps: `${label} : ${euros(prixMensuel)} par mois`,
      type: 'contrat',
      lien: '/client/accueil',
    })

    setSending(false)
    onEnvoye()
  }

  return (
    <div style={S.overlay} onClick={fermer}>
      <div style={S.modal} onClick={e => e.stopPropagation()}>
        <p style={S.title}>Envoyer un contrat</p>
        <p style={S.sub}>{client.prenom} {client.nom}</p>

        <label style={S.label}>Prestation</label>
        <input type="text" value={prestation} onChange={e => setPrestation(e.target.value)} style={S.select} />

        <label style={S.label}>Engagement</label>
        <select value={engagement || ''} onChange={e => changer(dateDebut, e.target.value ? parseInt(e.target.value) : null)} style={S.select}>
          <option value="">Sans engagement</option>
          <option value="1">1 mois</option>
          <option value="3">3 mois</option>
          <option value="6">6 mois</option>
        </select>

        <label style={S.label}>Prix par mois (€)</label>
        <input type="text" inputMode="decimal" placeholder="Ton prix" value={prix} onChange={e => setPrix(e.target.value)} style={S.select} />

        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <div style={{ flex: 1 }}>
            <label style={S.label}>Début</label>
            <input type="date" value={dateDebut} onChange={e => changer(e.target.value, engagement)} style={S.select} />
          </div>
          <div style={{ flex: 1 }}>
            <label style={S.label}>Fin</label>
            <input type="date" value={dateFin} onChange={e => setDateFin(e.target.value)} style={S.select} />
          </div>
        </div>

        <div style={S.recap}>
          <span style={S.recapLabel}>Le client verra</span>
          <span style={S.recapValue}>
            {pret ? `${label} · ${euros(prixMensuel)} par mois${prixTotal ? ` · ${euros(prixTotal)} au total` : ''}` : datesFausses ? 'La fin ne peut pas être avant le début' : 'Indique la prestation et le prix'}
          </span>
        </div>

        {!client.user_id && <p style={{ ...S.error, color: '#92400e' }}>{client.prenom} n'a pas encore de compte : personne ne sera prévenu. Le contrat l'attendra à sa première connexion.</p>}
        {!dateDebut && <p style={{ ...S.error, color: '#92400e' }}>Sans date de début, aucune échéance de paiement ne sera créée à la signature.</p>}
        {error && <p style={S.error}>{error}</p>}

        <div style={{ display: 'flex', gap: '0.6rem', marginTop: '1rem' }}>
          <button onClick={fermer} style={S.btnSecondary}>Annuler</button>
          <button onClick={envoyer} disabled={sending || !pret} style={{ ...S.btnPrimary, opacity: sending || !pret ? 0.5 : 1 }}>
            {sending ? 'Envoi…' : 'Envoyer au client'}
          </button>
        </div>
      </div>
    </div>
  )
}

const S = {
  overlay:  { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 500, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '2rem 1rem', overflowY: 'auto' },
  modal:    { background: 'white', borderRadius: 18, padding: '1.75rem', maxWidth: 440, width: '100%', boxShadow: '0 8px 40px rgba(0,0,0,0.2)', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  title:    { fontWeight: 800, fontSize: '1.05rem', color: '#1a1a1a', margin: '0 0 2px' },
  sub:      { fontSize: '0.82rem', color: '#6b7280', margin: '0 0 1.25rem' },
  label:    { display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#374151', textTransform: 'uppercase', letterSpacing: '0.05em', margin: '0.75rem 0 0.35rem' },
  select:   { width: '100%', padding: '0.65rem 0.8rem', border: '1.5px solid #e5e7eb', borderRadius: 10, fontSize: '0.88rem', color: '#333333', outline: 'none', background: 'white', boxSizing: 'border-box' },
  recap:    { marginTop: '1.1rem', background: '#f9fafb', borderRadius: 10, padding: '0.75rem 0.9rem', display: 'flex', flexDirection: 'column', gap: '0.2rem' },
  recapLabel: { fontSize: '0.75rem', fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' },
  recapValue: { fontSize: '0.85rem', fontWeight: 700, color: '#333333' },
  error:    { color: '#dc2626', fontSize: '0.8rem', marginTop: '0.75rem' },
  btnPrimary:   { flex: 1, background: '#333333', color: '#e4f816', border: 'none', borderRadius: 10, padding: '0.7rem', fontSize: '0.88rem', fontWeight: 800, cursor: 'pointer' },
  btnSecondary: { flex: 1, background: 'white', color: '#374151', border: '1.5px solid #e5e7eb', borderRadius: 10, padding: '0.7rem', fontSize: '0.88rem', fontWeight: 600, cursor: 'pointer' },
}
