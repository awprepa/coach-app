import Icon from '../components/Icon'
import { useState, useEffect, useCallback, Fragment } from 'react'
import { supabase } from '../supabase'
import ClientPicker from '../components/ClientPicker'
import FacturesListe from '../components/FacturesListe'
import { confirmer, demander, informer, prevenir, quitterSaisie } from '../components/Dialogue'
import { isoLocal } from '../utils/dates'
import { euros, lireMontant } from '../utils/montants'
import { toutesLesLignes } from '../utils/toutesLesLignes'

/* ── Icônes SVG ─────────────────────────────────────────────────────────── */
const Ico = {
  settings: (s=15) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>,
  edit:     (s=14) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>,
  trash:    (s=14) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>,
  invoice:  (s=36) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="16" y2="17"/><line x1="8" y1="9" x2="10" y2="9"/></svg>,
  chevron:  (s=11) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>,
  plus:     (s=14) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>,
}

// Statut d'échéance (paiements.statut) — mêmes couleurs que partout ailleurs dans l'app
const PAY_OK   = { key: 'ok',   label: 'À jour',     color: '#15803d', bg: '#dcfce7' }
const PAY_SOON = { key: 'soon', label: 'Bientôt',    color: '#b45309', bg: '#fef3c7' }
const PAY_LATE = { key: 'late', label: 'En retard',  color: '#b91c1c', bg: '#fee2e2' }
const PAY_STATUTS = [PAY_OK, PAY_SOON, PAY_LATE]
const SOON_JOURS = 7 // échéance à moins de 7 jours → "Bientôt"

const SETTINGS_KEYS = ['facture_nom', 'facture_adresse', 'facture_siret', 'facture_iban', 'facture_email', 'facture_numero_debut', 'facture_activite']

const EMPTY_MANUAL = () => ({ client_id: '', montant: '', description: '', date_echeance: isoLocal() })

function fmtDate(d) { return d ? new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '—' }
function initials(prenom, nom) { return `${(prenom||'?')[0]}${(nom||'?')[0]}`.toUpperCase() }

// Temps restant sur l'engagement du contrat en cours (null si pas de contrat,
// "Sans engagement" pour un renouvellement mois par mois sans date de fin).
function engagementRestant(contrat) {
  if (!contrat) return null
  if (!contrat.engagement_mois) return 'Sans engagement'
  if (!contrat.date_fin) return null
  const today = isoLocal()
  if (contrat.date_fin < today) return 'Terminé'
  const jours = Math.ceil((new Date(contrat.date_fin) - new Date(today)) / 86400000)
  if (jours < 30) return `${jours} j restant${jours > 1 ? 's' : ''}`
  const mois = Math.round(jours / 30)
  return `${mois} mois restant${mois > 1 ? 's' : ''}`
}

// Regroupe les lignes `paiements` par client et calcule le statut global de
// chacun (à jour / bientôt / en retard) à partir de sa plus proche échéance
// non payée — c'est tout le "système" : rien à entretenir à la main.
function buildRows(paiements) {
  const byClient = {}
  paiements.forEach(p => { if (p.client_id) (byClient[p.client_id] ||= []).push(p) })
  const today = isoLocal()

  const rows = Object.values(byClient).map(rows => {
    const client = rows[0].clients
    const sorted = [...rows].sort((a, b) => (a.date_echeance || '9999-99-99').localeCompare(b.date_echeance || '9999-99-99'))
    const pending = sorted.filter(r => r.statut !== 'paye')
    const paid = [...rows].filter(r => r.statut === 'paye').sort((a, b) => (b.date_paiement || '').localeCompare(a.date_paiement || ''))
    const next = pending[0] || null
    const last = paid[0] || null
    const offre = next?.contrats || last?.contrats || null

    let statusKey = 'ok'
    if (next) {
      const late = next.date_echeance ? next.date_echeance < today : next.statut === 'en_retard'
      if (late) statusKey = 'late'
      else if (next.date_echeance) {
        const jours = Math.ceil((new Date(next.date_echeance) - new Date(today)) / 86400000)
        statusKey = jours <= SOON_JOURS ? 'soon' : 'ok'
      }
    }

    const caTotal = paid.reduce((s, p) => s + (parseFloat(p.montant) || 0), 0)

    return {
      clientId: rows[0].client_id, client,
      history: [...rows].sort((a, b) => (b.date_echeance || b.date_paiement || '').localeCompare(a.date_echeance || a.date_paiement || '')),
      next, last, offre, statusKey,
      montant: next?.montant ?? last?.montant ?? 0,
      caTotal,
      engagement: engagementRestant(offre),
    }
  })

  const order = { late: 0, soon: 1, ok: 2 }
  return rows.sort((a, b) => order[a.statusKey] - order[b.statusKey] || (a.client?.nom || '').localeCompare(b.client?.nom || ''))
}

export default function Factures() {
  const [paiements, setPaiements]         = useState([])
  const [onglet, setOnglet]               = useState('paiements') // 'paiements' | 'factures'
  const [demandeFacture, setDemandeFacture] = useState(null) // { client_id } : ouvre une nouvelle facture
  const [erreur, setErreur]               = useState(false)
  const [settings, setSettings]           = useState({})
  const [loading, setLoading]             = useState(true)
  const [showSettings, setShowSettings]   = useState(false)
  const [settingsForm, setSettingsForm]   = useState({})

  // ── Tableau paiements ───────────────────────────────────────────────────
  const [filter, setFilter]               = useState('tous')
  const [caView, setCaView]               = useState(null) // null | 'mois' | 'total'
  const [caDate, setCaDate]               = useState(null) // { id, val } : date d'un paiement en cours de modification
  const [caAjout, setCaAjout]             = useState(null) // formulaire « paiement reçu » ajouté à la main
  const [caSaving, setCaSaving]           = useState(false)
  const [expanded, setExpanded]           = useState(null) // clientId déplié
  const [showManual, setShowManual]       = useState(false)
  const [manualForm, setManualForm]       = useState(EMPTY_MANUAL())
  const [manualSaving, setManualSaving]   = useState(false)
  const [editingPaiement, setEditingPaiement] = useState(null) // ligne en édition (modal léger)

  useEffect(() => { fetchAll() }, [])

  const loadPaiements = useCallback(async () => {
    const { data, error } = await toutesLesLignes(() => supabase
      .from('paiements')
      .select('*, clients(id, prenom, nom, email), contrats(formule_label, engagement_mois, prix_mensuel, date_fin)')
      .order('date_echeance', { ascending: false }).order('id'))
    if (error) { setErreur(true); return }
    setErreur(false)
    setPaiements(data)
  }, [])

  async function fetchAll() {
    const [{ data: s }] = await Promise.all([
      supabase.from('app_settings').select('key, value').in('key', SETTINGS_KEYS),
      loadPaiements(),
    ])
    const map = {}
    ;(s || []).forEach(r => { map[r.key] = r.value })
    setSettings(map)
    setSettingsForm(map)
    setLoading(false)
  }

  // Une écriture : message si elle échoue, puis relecture
  async function ecrire(requete, echec) {
    const { error } = await requete
    if (error) { prevenir(`${echec}\n\n${error.message}`); return false }
    loadPaiements()
    return true
  }

  async function saveAllSettings() {
    const { error } = await supabase.from('app_settings')
      .upsert(Object.entries(settingsForm).map(([key, value]) => ({ key, value })), { onConflict: 'key' })
    if (error) { prevenir('Tes informations n’ont pas été enregistrées.\n\n' + error.message); return }
    informer('Enregistré')
    setSettings(settingsForm)
    setShowSettings(false)
  }

  // Prix et formule du contrat le plus récent d'un client, pour préremplir une facture
  const contratDe = clientId => paiements.find(p => p.client_id === clientId && p.contrats)?.contrats || null

  function creerFacture(clientId) {
    setOnglet('factures')
    setDemandeFacture({ client_id: clientId })
  }

  // ── Échéances / paiements ────────────────────────────────────────────────
  async function marquerPaye(p) {
    const date = await demander(`Paiement de ${euros(p.montant)}\n\nReçu le :`, isoLocal(), { type: 'date', action: 'Marquer payé' })
    if (!date) return
    if (date > isoLocal()) { prevenir('Cette date est dans le futur.'); return }
    ecrire(supabase.from('paiements').update({ statut: 'paye', date_paiement: date }).eq('id', p.id), 'Le paiement n’a pas été validé.')
  }

  async function marquerNonPaye(p) {
    if (!await confirmer('Remettre cette échéance en attente ?\n\nElle sera retirée du chiffre d’affaires.', { action: 'Remettre en attente' })) return
    ecrire(supabase.from('paiements').update({ statut: 'en_attente', date_paiement: null }).eq('id', p.id), 'Le changement n’a pas été enregistré.')
  }

  function openManual(clientId) {
    setManualForm({ ...EMPTY_MANUAL(), client_id: clientId || '' })
    setShowManual(true)
  }

  async function saveManual() {
    const montant = lireMontant(manualForm.montant)
    if (!manualForm.client_id) { prevenir('Choisis un client.'); return }
    if (!montant) { prevenir('Indique le montant.'); return }
    if (!manualForm.date_echeance) { prevenir('Indique la date de l’échéance.'); return }
    setManualSaving(true)
    const ok = await ecrire(supabase.from('paiements').insert({
      client_id: manualForm.client_id,
      montant,
      description: manualForm.description || null,
      date_echeance: manualForm.date_echeance,
      statut: 'en_attente',
    }), 'L’échéance n’a pas été ajoutée.')
    setManualSaving(false)
    if (ok) setShowManual(false)
  }

  async function saveEditPaiement() {
    const montant = lireMontant(editingPaiement.montant)
    if (!montant) { prevenir('Indique le montant.'); return }
    setManualSaving(true)
    const ok = await ecrire(supabase.from('paiements').update({
      montant,
      description: editingPaiement.description || null,
      date_echeance: editingPaiement.date_echeance || null,
    }).eq('id', editingPaiement.id), 'L’échéance n’a pas été modifiée.')
    setManualSaving(false)
    if (ok) setEditingPaiement(null)
  }

  // Historique du CA : corriger la date d'un paiement reçu
  async function saveCaDate() {
    if (!caDate?.val) return
    setCaSaving(true)
    const { error } = await supabase.from('paiements').update({ date_paiement: caDate.val }).eq('id', caDate.id)
    setCaSaving(false)
    if (error) { prevenir('La date n’a pas été modifiée.\n\n' + error.message); return }
    setCaDate(null)
    loadPaiements()
  }

  // Historique du CA : ajouter un paiement déjà reçu, à une date passée
  async function saveCaAjout() {
    const f = caAjout
    const montant = lireMontant(f?.montant)
    if (!f?.client_id || !montant || !f.date) return
    setCaSaving(true)
    const { error } = await supabase.from('paiements').insert({
      client_id: f.client_id,
      montant,
      description: f.description || null,
      date_echeance: f.date,
      date_paiement: f.date,
      statut: 'paye',
    })
    setCaSaving(false)
    if (error) { prevenir('Le paiement n’a pas été ajouté.\n\n' + error.message); return }
    setCaAjout(null)
    loadPaiements()
  }

  async function deletePaiementLigne(p) {
    const detail = p.statut === 'paye' ? 'Ce paiement reçu sera retiré du chiffre d’affaires.' : 'Cette échéance ne sera plus attendue.'
    if (!await confirmer(`Supprimer la ligne de ${euros(p.montant)} ?\n\n${detail}`, { action: 'Supprimer', danger: true })) return
    ecrire(supabase.from('paiements').delete().eq('id', p.id), 'La ligne n’a pas été supprimée.')
  }

  if (loading) return <div style={S.page}><p style={{ color: '#6b7280' }}>Chargement…</p></div>

  const rows = buildRows(paiements)
  const counts = { tous: rows.length, ok: 0, soon: 0, late: 0 }
  rows.forEach(r => { counts[r.statusKey]++ })
  const visibleRows = filter === 'tous' ? rows : rows.filter(r => r.statusKey === filter)

  // CA (comptabilité) : basé sur les paiements effectivement reçus (date_paiement),
  // pas sur les échéances dues — ce qui est réellement encaissé.
  const moisCourant = isoLocal().slice(0, 7) // "2026-10"
  const paiementsRecus = paiements.filter(p => p.statut === 'paye' && p.date_paiement)
  const caMois  = paiementsRecus.filter(p => p.date_paiement.slice(0, 7) === moisCourant).reduce((s, p) => s + (parseFloat(p.montant) || 0), 0)
  const caTotal = paiementsRecus.reduce((s, p) => s + (parseFloat(p.montant) || 0), 0)

  // Liste pour le détail "Chiffre d'affaires" (ce mois, ou tout l'historique
  // groupé par mois) : quand ils ont été validés comme payés, par qui, combien.
  const caListe = caView
    ? paiementsRecus
        .filter(p => caView === 'total' || p.date_paiement.slice(0, 7) === moisCourant)
        .sort((a, b) => b.date_paiement.localeCompare(a.date_paiement))
    : []
  const caListeParMois = []
  caListe.forEach(p => {
    const moisKey = p.date_paiement.slice(0, 7)
    let groupe = caListeParMois.find(g => g.moisKey === moisKey)
    if (!groupe) { groupe = { moisKey, items: [], total: 0 }; caListeParMois.push(groupe) }
    groupe.items.push(p)
    groupe.total += parseFloat(p.montant) || 0
  })
  function moisLabel(moisKey) {
    const [y, m] = moisKey.split('-').map(Number)
    return new Date(y, m - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })
  }

  return (
    <div style={S.page}>

      {/* ── En-tête ── */}
      <div style={S.header}>
        <div>
          <h1 style={S.title}>Facturation</h1>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button onClick={() => setShowSettings(v => !v)} style={{ ...S.btnSecondary, display:'flex', alignItems:'center', gap:'0.4rem' }}>{Ico.settings()} Mes infos</button>
          {onglet === 'paiements' && <button onClick={() => openManual(null)} style={{ ...S.btnPrimary, display:'flex', alignItems:'center', gap:'0.4rem' }}>{Ico.plus()} Échéance manuelle</button>}
        </div>
      </div>

      <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '1rem' }}>
        {[['paiements', 'Paiements'], ['factures', 'Factures']].map(([k, l]) => (
          <button key={k} aria-pressed={onglet === k} onClick={() => setOnglet(k)} style={{ ...S.btnSecondary, ...(onglet === k ? { background: '#333', color: '#e4f816', borderColor: '#333' } : {}) }}>{l}</button>
        ))}
      </div>

      {/* ── Paramètres coach (pour les factures PDF) ── */}
      {showSettings && (
        <div style={S.card}>
          <p style={S.sectionTitle}>Mes informations (elles apparaissent sur les prochaines factures)</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
            {[
              { key: 'facture_nom',           label: 'Nom / Raison sociale',  placeholder: 'Arthur Wehrey' },
              { key: 'facture_activite',       label: 'Activité',              placeholder: 'Préparateur physique' },
              { key: 'facture_adresse',        label: 'Adresse',               placeholder: '41 rue Fénelon, 31200 Toulouse' },
              { key: 'facture_siret',          label: 'SIRET',                 placeholder: '106 026 883 00012' },
              { key: 'facture_iban',           label: 'IBAN (virement)',       placeholder: 'FR76 3000…' },
              { key: 'facture_email',          label: 'Email',                 placeholder: 'wehrey.arthur@gmail.com' },
              { key: 'facture_numero_debut',   label: 'Dernier n° de facture avant l’appli (ex. 12 pour 26012)', placeholder: '0' },
            ].map(f => (
              <div key={f.key}>
                <label style={S.label}>{f.label}</label>
                <input
                  value={settingsForm[f.key] || ''}
                  onChange={e => setSettingsForm(prev => ({ ...prev, [f.key]: e.target.value }))}
                  placeholder={f.placeholder}
                  style={S.input}
                />
              </div>
            ))}
          </div>
          <button onClick={saveAllSettings} style={{ ...S.btnPrimary, display:'flex', alignItems:'center', gap:'0.4rem' }}><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg> Sauvegarder</button>
        </div>
      )}

      {onglet === 'factures' ? (
        <FacturesListe settings={settings} contratDe={contratDe} demande={demandeFacture} onDemandeLue={() => setDemandeFacture(null)} />
      ) : <>
      {erreur && <p role="alert" style={{ color: '#b91c1c', fontWeight: 600, fontSize: '0.88rem' }}>Impossible de charger les paiements. <button onClick={loadPaiements} style={S.histLink}>Réessayer</button></p>}

      {/* ── Chiffre d'affaires (comptabilité) ── */}
      <div style={S.caRow}>
        <button onClick={() => setCaView('mois')} style={S.caCard}>
          <div style={S.caLabel}>Chiffre d'affaires ce mois-ci</div>
          <div style={S.caVal}>{euros(caMois)}</div>
        </button>
        <button onClick={() => setCaView('total')} style={S.caCard}>
          <div style={S.caLabel}>Chiffre d'affaires total</div>
          <div style={S.caVal}>{euros(caTotal)}</div>
        </button>
      </div>

      {/* ── Pastilles = filtre ── */}
      <div style={S.stats}>
        <button onClick={() => setFilter('tous')} style={{ ...S.stat, ...(filter === 'tous' ? S.statActive : {}) }}>
          <div style={{ ...S.statN, color: '#111' }}>{counts.tous}</div>
          <div style={S.statL}>Tous les clients</div>
        </button>
        <button onClick={() => setFilter('ok')} style={{ ...S.stat, ...(filter === 'ok' ? S.statActive : {}) }}>
          <div style={{ ...S.statN, color: PAY_OK.color }}>{counts.ok}</div>
          <div style={S.statL}><span style={{ ...S.dot, background: PAY_OK.color }} />{PAY_OK.label}</div>
        </button>
        <button onClick={() => setFilter('soon')} style={{ ...S.stat, ...(filter === 'soon' ? S.statActive : {}) }}>
          <div style={{ ...S.statN, color: PAY_SOON.color }}>{counts.soon}</div>
          <div style={S.statL}><span style={{ ...S.dot, background: PAY_SOON.color }} />{PAY_SOON.label}</div>
        </button>
        <button onClick={() => setFilter('late')} style={{ ...S.stat, ...(filter === 'late' ? S.statActive : {}) }}>
          <div style={{ ...S.statN, color: PAY_LATE.color }}>{counts.late}</div>
          <div style={S.statL}><span style={{ ...S.dot, background: PAY_LATE.color }} />{PAY_LATE.label}</div>
        </button>
      </div>

      {/* ── Tableau ── */}
      {rows.length === 0 ? (
        <div style={{ ...S.card, textAlign: 'center', padding: '3rem' }}>
          <p style={{ marginBottom: '0.75rem', color: '#6b7280' }}>{Ico.invoice(36)}</p>
          <p style={{ color: '#6b7280', fontSize: '0.9rem', marginBottom: '1.25rem' }}>Aucun paiement suivi pour l'instant.</p>
          <p style={{ color: '#6b7280', fontSize: '0.82rem' }}>Les échéances apparaissent ici automatiquement dès qu'un contrat est signé.</p>
        </div>
      ) : (
        <div style={{ ...S.card, padding: 0, overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth: 860, borderCollapse: 'collapse' }}>
            <thead>
              <tr>
                {['Client', 'Offre', 'Engagement', 'Montant', 'Dernier paiement', 'Prochaine échéance', 'Statut', ''].map((h, i) => (
                  <th key={h} style={{ ...S.th, textAlign: i === 3 ? 'right' : 'left' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 && <tr><td colSpan={8} style={{ ...S.td, color: '#6b7280', textAlign: 'center', padding: '1.5rem' }}>Aucun client dans cette catégorie.</td></tr>}
              {visibleRows.map(r => {
                const st = PAY_STATUTS.find(s => s.key === r.statusKey)
                const isOpen = expanded === r.clientId
                return (
                  <Fragment key={r.clientId}>
                    <tr role="button" tabIndex={0} onClick={() => setExpanded(isOpen ? null : r.clientId)} style={S.tr}>
                      <td style={S.td}>
                        <div style={S.who}>
                          <span style={{ ...S.caret, transform: isOpen ? 'rotate(90deg)' : 'none' }}>{Ico.chevron()}</span>
                          <div style={S.avatar}>{initials(r.client?.prenom, r.client?.nom)}</div>
                          <span style={S.name}>{r.client?.prenom} {r.client?.nom}</span>
                        </div>
                      </td>
                      <td style={{ ...S.td, color: '#6b7280' }}>
                        {r.offre ? `${euros(r.offre.prix_mensuel)} / mois${r.offre.engagement_mois ? ` · ${r.offre.engagement_mois} mois` : ' · sans engagement'}` : '—'}
                      </td>
                      <td style={{ ...S.td, color: r.engagement === 'Terminé' ? '#dc2626' : '#6b7280' }}>{r.engagement || '—'}</td>
                      <td style={{ ...S.td, textAlign: 'right', fontWeight: 800, color: '#111' }}>{euros(r.montant)}</td>
                      <td style={{ ...S.td, color: '#6b7280' }}>{r.last ? fmtDate(r.last.date_paiement) : '—'}</td>
                      <td style={{ ...S.td, color: '#374151', fontWeight: 600 }}>{r.next ? fmtDate(r.next.date_echeance) : 'Aucune'}</td>
                      <td style={S.td}>
                        <span style={{ ...S.pill, background: st.bg, color: st.color }}><span style={{ ...S.dot, background: 'currentColor' }} />{st.label}</span>
                      </td>
                      <td style={{ ...S.td, textAlign: 'right' }} onClick={e => e.stopPropagation()}>
                        {r.next && (
                          <button onClick={() => marquerPaye(r.next)} style={S.actionBtn}>Marquer payé</button>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr style={S.detailRow}>
                        <td colSpan={8} style={{ padding: 0 }}>
                          <div style={S.detailInner}>
                            <div style={S.caClient}>Total payé par {r.client?.prenom} : <b>{euros(r.caTotal)}</b></div>
                            {r.history.length === 0 ? (
                              <p style={{ fontSize: '0.8rem', color: '#6b7280', fontStyle: 'italic', margin: 0 }}>Pas encore d'historique.</p>
                            ) : r.history.map(p => (
                              <div key={p.id} style={S.hist}>
                                <span>
                                  {p.statut === 'paye'
                                    ? <>Payé <b>{fmtDate(p.date_paiement)}</b></>
                                    : <>Échéance <b>{fmtDate(p.date_echeance)}</b>{p.date_echeance && p.date_echeance < isoLocal() && <span style={{ color: PAY_LATE.color, fontWeight: 700 }}> · en retard</span>}</>}
                                  {p.description && <span style={{ color: '#6b7280' }}> — {p.description}</span>}
                                </span>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                  <span style={{ fontWeight: 700, color: '#111' }}>{euros(p.montant)}</span>
                                  {p.statut === 'paye'
                                    ? <button onClick={() => marquerNonPaye(p)} style={S.histLink}>Annuler</button>
                                    : <button onClick={() => marquerPaye(p)} style={S.histLink}>Marquer payé</button>}
                                  <button onClick={() => setEditingPaiement({ ...p, montant: String(p.montant).replace('.', ',') })} aria-label="Modifier cette ligne" style={S.histIconBtn}>{Ico.edit(15)}</button>
                                  <button onClick={() => deletePaiementLigne(p)} aria-label="Supprimer cette ligne" style={{ ...S.histIconBtn, color: '#dc2626' }}>{Ico.trash(15)}</button>
                                </div>
                              </div>
                            ))}
                            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.4rem' }}>
                              <button onClick={() => openManual(r.clientId)} style={S.histAddBtn}>+ Échéance manuelle</button>
                              <button onClick={() => creerFacture(r.clientId)} style={S.histAddBtn}>+ Faire une facture</button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}


      {/* ── Modal paiement manuel ── */}
      {showManual && (
        <div style={S.overlay} onClick={() => quitterSaisie(!!manualForm.montant || !!manualForm.description, () => setShowManual(false))}>
          <div style={S.modal} onClick={e => e.stopPropagation()}>
            <p style={S.modalTitle}>Échéance manuelle</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div>
                <label style={S.label}>Client *</label>
                <ClientPicker value={manualForm.client_id} onChange={id => setManualForm(p => ({ ...p, client_id: id }))} />
              </div>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <div style={{ flex: 1 }}>
                  <label style={S.label}>Montant (€) *</label>
                  <input style={S.input} inputMode="decimal" value={manualForm.montant} onChange={e => setManualForm(p => ({ ...p, montant: e.target.value }))} placeholder="69" />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={S.label}>Échéance</label>
                  <input style={S.input} type="date" value={manualForm.date_echeance} onChange={e => setManualForm(p => ({ ...p, date_echeance: e.target.value }))} />
                </div>
              </div>
              <div>
                <label style={S.label}>Description (optionnel)</label>
                <input style={S.input} value={manualForm.description} onChange={e => setManualForm(p => ({ ...p, description: e.target.value }))} placeholder="Bilan, programme one-shot…" />
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '1.25rem' }}>
              <button style={S.btnSecondary} onClick={() => setShowManual(false)}>Annuler</button>
              <button style={{ ...S.btnPrimary, opacity: manualSaving ? 0.7 : 1 }} onClick={saveManual} disabled={manualSaving}>{manualSaving ? 'Enregistrement…' : 'Ajouter'}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal édition d'une ligne ── */}
      {editingPaiement && (
        <div style={S.overlay} onClick={() => { const o = paiements.find(x => x.id === editingPaiement.id); quitterSaisie(!o || lireMontant(editingPaiement.montant) !== Number(o.montant) || (editingPaiement.date_echeance || '') !== (o.date_echeance || '') || (editingPaiement.description || '') !== (o.description || ''), () => setEditingPaiement(null)) }}>
          <div style={S.modal} onClick={e => e.stopPropagation()}>
            <p style={S.modalTitle}>Modifier l'échéance</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
              <div style={{ display: 'flex', gap: '1rem' }}>
                <div style={{ flex: 1 }}>
                  <label style={S.label}>Montant (€)</label>
                  <input style={S.input} inputMode="decimal" value={editingPaiement.montant} onChange={e => setEditingPaiement(p => ({ ...p, montant: e.target.value }))} />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={S.label}>Échéance</label>
                  <input style={S.input} type="date" value={editingPaiement.date_echeance || ''} onChange={e => setEditingPaiement(p => ({ ...p, date_echeance: e.target.value }))} />
                </div>
              </div>
              <div>
                <label style={S.label}>Description</label>
                <input style={S.input} value={editingPaiement.description || ''} onChange={e => setEditingPaiement(p => ({ ...p, description: e.target.value }))} />
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '1.25rem' }}>
              <button style={S.btnSecondary} onClick={() => setEditingPaiement(null)}>Annuler</button>
              <button style={{ ...S.btnPrimary, opacity: manualSaving ? 0.7 : 1 }} disabled={manualSaving} onClick={saveEditPaiement}>{manualSaving ? 'Enregistrement…' : 'Enregistrer'}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Détail chiffre d'affaires (ce mois / tout l'historique) ── */}
      {caView && (
        <div style={S.caPageOverlay} onClick={() => quitterSaisie(!!caAjout?.montant || !!caAjout?.client_id, () => { setCaView(null); setCaAjout(null); setCaDate(null) })}>
          <div style={S.caPage} onClick={e => e.stopPropagation()}>
            <div style={S.caPageHead}>
              <div>
                <p style={S.caPageTitle}>Chiffre d'affaires {caView === 'mois' ? `— ${moisLabel(moisCourant)}` : '— Historique complet'}</p>
                <p style={S.caPageTotal}>{euros(caView === 'mois' ? caMois : caTotal)} reçus{caView === 'mois' ? ' ce mois-ci' : ' au total'}</p>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                {!caAjout && (
                  <button onClick={() => setCaAjout({ client_id: '', montant: '', description: '', date: isoLocal() })} style={S.btnPrimary}>
                    Ajouter un paiement reçu
                  </button>
                )}
                <button onClick={() => { setCaView(null); setCaAjout(null); setCaDate(null) }} style={S.btnClose}><Icon name="x" size={14} /></button>
              </div>
            </div>

            {caAjout && (
              <div style={{ ...S.card, marginBottom: '1.25rem' }}>
                <p style={{ ...S.sectionTitle, marginTop: 0 }}>Paiement reçu, ajouté à la main</p>
                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 2fr) 1fr 1fr', gap: '0.75rem', alignItems: 'end' }}>
                  <div>
                    <label style={S.label}>Client *</label>
                    <ClientPicker value={caAjout.client_id} onChange={id => setCaAjout(f => ({ ...f, client_id: id }))} />
                  </div>
                  <div>
                    <label style={S.label}>Montant (€) *</label>
                    <input style={S.input} inputMode="decimal" value={caAjout.montant} onChange={e => setCaAjout(f => ({ ...f, montant: e.target.value }))} placeholder="69" />
                  </div>
                  <div>
                    <label style={S.label}>Reçu le *</label>
                    <input style={S.input} type="date" max={isoLocal()} value={caAjout.date} onChange={e => setCaAjout(f => ({ ...f, date: e.target.value }))} />
                  </div>
                </div>
                <div style={{ marginTop: '0.75rem' }}>
                  <label style={S.label}>Description (optionnel)</label>
                  <input style={S.input} value={caAjout.description} onChange={e => setCaAjout(f => ({ ...f, description: e.target.value }))} placeholder="Coaching juillet, bilan…" />
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
                  <button onClick={() => setCaAjout(null)} style={S.btnSecondary}>Annuler</button>
                  <button onClick={saveCaAjout} disabled={caSaving || !caAjout.client_id || !caAjout.montant || !caAjout.date}
                    style={{ ...S.btnPrimary, opacity: (caSaving || !caAjout.client_id || !caAjout.montant || !caAjout.date) ? 0.5 : 1 }}>
                    {caSaving ? 'Enregistrement…' : 'Ajouter'}
                  </button>
                </div>
              </div>
            )}

            {caListe.length === 0 ? (
              <p style={{ color: '#6b7280', fontSize: '0.85rem', textAlign: 'center', padding: '2rem 0' }}>Aucun paiement reçu pour l'instant.</p>
            ) : caListeParMois.map(groupe => (
              <div key={groupe.moisKey} style={{ marginBottom: '1.25rem' }}>
                {caView === 'total' && (
                  <div style={S.caMoisHead}>
                    <span style={{ textTransform: 'capitalize' }}>{moisLabel(groupe.moisKey)}</span>
                    <span>{euros(groupe.total)}</span>
                  </div>
                )}
                <div style={S.card}>
                  {groupe.items.map((p, i) => (
                    <div key={p.id} style={{ ...S.caLigne, borderTop: i > 0 ? '1px solid #f3f4f6' : 'none' }}>
                      <div>
                        <p style={{ margin: 0, fontWeight: 700, color: '#111', fontSize: '0.86rem' }}>{p.clients?.prenom} {p.clients?.nom}</p>
                        {caDate?.id === p.id ? (
                          <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', marginTop: '0.3rem' }}>
                            <input type="date" max={isoLocal()} value={caDate.val} autoFocus
                              onChange={e => setCaDate(d => ({ ...d, val: e.target.value }))}
                              onKeyDown={e => { if (e.key === 'Enter') saveCaDate(); if (e.key === 'Escape') setCaDate(null) }}
                              style={{ ...S.input, width: 'auto', padding: '0.35rem 0.5rem', fontSize: '0.8rem' }} />
                            <button onClick={saveCaDate} disabled={caSaving || !caDate.val} style={{ ...S.btnPrimary, padding: '0.4rem 0.8rem', fontSize: '0.78rem' }}>OK</button>
                            <button onClick={() => setCaDate(null)} style={{ ...S.btnSecondary, padding: '0.4rem 0.7rem', fontSize: '0.78rem' }}>Annuler</button>
                          </div>
                        ) : (
                          <p style={{ margin: '0.1rem 0 0', fontSize: '0.76rem', color: '#6b7280' }}>
                            Reçu le {fmtDate(p.date_paiement)}{(p.contrats?.formule_label || p.description) && ` — ${p.contrats?.formule_label || p.description}`}
                            {' · '}
                            <button onClick={() => setCaDate({ id: p.id, val: p.date_paiement })}
                              style={{ background: 'none', border: 'none', padding: 0, color: '#374151', fontSize: '0.76rem', fontWeight: 700, textDecoration: 'underline', textUnderlineOffset: 2, cursor: 'pointer' }}>
                              Modifier la date
                            </button>
                          </p>
                        )}
                      </div>
                      <span style={{ fontWeight: 800, color: '#111', fontSize: '0.95rem' }}>{euros(p.montant)}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      </>}
    </div>
  )
}

/* ── Styles page ── */
const S = {
  page:        { padding: '1.5rem', maxWidth: 960, margin: '0 auto', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  header:      { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '0.75rem' },
  title:       { fontSize: '1.5rem', fontWeight: '900', color: '#111', margin: 0 },
  card:        { background: 'white', borderRadius: 16, padding: '1.25rem 1.5rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)', marginBottom: '1rem' },
  sectionTitle:{ fontSize: '0.75rem', fontWeight: '800', color: '#374151', textTransform: 'uppercase', letterSpacing: '0.08em', margin: '0 0 0.875rem' },
  label:       { display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#374151', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.3rem' },
  input:       { width: '100%', padding: '0.6rem 0.75rem', border: '1.5px solid #e5e7eb', borderRadius: 10, fontSize: '0.88rem', color: '#333', outline: 'none', boxSizing: 'border-box', background: 'white' },
  btnPrimary:  { background: '#333', color: '#e4f816', border: 'none', borderRadius: 10, padding: '0.65rem 1.25rem', fontSize: '0.85rem', fontWeight: '700', cursor: 'pointer', whiteSpace: 'nowrap' },
  btnSecondary:{ background: 'white', color: '#374151', border: '1.5px solid #e5e7eb', borderRadius: 10, padding: '0.65rem 1rem', fontSize: '0.85rem', fontWeight: '600', cursor: 'pointer', whiteSpace: 'nowrap' },
  btnClose:    { background: 'none', border: 'none', color: '#6b7280', cursor: 'pointer', fontSize: '1rem', padding: '0.2rem 0.4rem', flexShrink: 0 },

  // Pastilles filtre
  // Chiffre d'affaires (informatif, pas des filtres — fond sombre pour les distinguer des pastilles)
  caRow:       { display: 'flex', gap: '0.7rem', marginBottom: '1rem', flexWrap: 'wrap' },
  caCard:      { flex: 1, minWidth: 160, background: '#1f2937', borderRadius: 14, padding: '0.85rem 1.1rem', border: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' },
  caLabel:     { fontSize: '0.75rem', fontWeight: 700, color: 'rgba(255,255,255,0.75)', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: '0.25rem' },
  caVal:       { fontSize: '1.4rem', fontWeight: 900, color: '#e4f816' },

  stats:       { display: 'flex', gap: '0.7rem', marginBottom: '1.25rem', flexWrap: 'wrap' },
  stat:        { flex: 1, minWidth: 140, background: 'white', border: '1.5px solid #e5e7eb', borderRadius: 14, padding: '0.85rem 1.1rem', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' },
  statActive:  { borderColor: '#111', boxShadow: '0 1px 3px rgba(0,0,0,.08)' },
  statN:       { fontSize: '1.4rem', fontWeight: 900, lineHeight: 1, marginBottom: '0.3rem' },
  statL:       { fontSize: '0.75rem', fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '.04em', display: 'flex', alignItems: 'center', gap: '0.4rem', whiteSpace: 'nowrap' },
  dot:         { width: 7, height: 7, borderRadius: '50%', flexShrink: 0, display: 'inline-block' },

  // Tableau
  th:          { textAlign: 'left', padding: '0.65rem 1rem', fontSize: '0.75rem', fontWeight: 800, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '.05em', borderBottom: '1px solid #e5e7eb' },
  tr:          { borderBottom: '1px solid #f3f4f6', cursor: 'pointer' },
  td:          { padding: '0.75rem 1rem', fontSize: '0.85rem', color: '#374151', verticalAlign: 'middle' },
  who:         { display: 'flex', alignItems: 'center', gap: '0.6rem' },
  caret:       { display: 'inline-flex', color: '#6b7280', transition: 'transform .15s' },
  avatar:      { width: 32, height: 32, borderRadius: '50%', background: '#333', color: '#e4f816', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 800, flexShrink: 0 },
  name:        { fontWeight: 800, color: '#111', fontSize: '0.86rem' },
  pill:        { display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.26rem 0.65rem', borderRadius: 999, fontSize: '0.75rem', fontWeight: 800, whiteSpace: 'nowrap' },
  actionBtn:   { background: '#333', color: '#e4f816', border: 'none', borderRadius: 9, padding: '0.4rem 0.75rem', fontSize: '0.75rem', fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' },

  detailRow:   { background: '#fafafa', borderBottom: '1px solid #f3f4f6' },
  detailInner: { padding: '0.2rem 1rem 1rem 3.6rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' },
  caClient:    { fontSize: '0.75rem', color: '#6b7280', fontWeight: 600, marginBottom: '0.15rem' },

  // Page détail chiffre d'affaires
  caPageOverlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 1000, display: 'flex', justifyContent: 'center', overflowY: 'auto', padding: '2.5rem 1rem' },
  caPage:         { background: '#f6f7f8', borderRadius: 20, padding: '1.75rem', width: '100%', maxWidth: 640, height: 'fit-content', boxShadow: '0 20px 60px rgba(0,0,0,0.25)' },
  caPageHead:     { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.5rem' },
  caPageTitle:    { fontSize: '1.1rem', fontWeight: 900, color: '#111', margin: 0 },
  caPageTotal:    { fontSize: '0.85rem', color: '#6b7280', margin: '0.25rem 0 0', fontWeight: 600 },
  caMoisHead:     { display: 'flex', justifyContent: 'space-between', fontSize: '0.75rem', fontWeight: 800, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '.05em', marginBottom: '0.4rem', padding: '0 0.2rem' },
  caLigne:        { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.65rem 0.2rem' },
  hist:        { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '0.78rem', color: '#6b7280', padding: '0.3rem 0' },
  histLink:    { background: 'none', border: 'none', color: '#374151', fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer', textDecoration: 'underline', fontFamily: 'inherit', padding: 0 },
  histIconBtn: { background: 'none', border: 'none', color: '#6b7280', cursor: 'pointer', width: 32, height: 32, placeItems: 'center', display: 'grid' },
  histAddBtn:  { background: 'none', border: '1px dashed #d1d5db', color: '#6b7280', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer', borderRadius: 8, padding: '0.35rem 0.7rem', fontFamily: 'inherit', display: 'flex', alignItems: 'center', gap: '0.3rem' },


  overlay:     { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '1rem' },
  modal:       { background: 'white', borderRadius: 16, padding: '1.75rem', width: '100%', maxWidth: 500, boxShadow: '0 20px 60px rgba(0,0,0,0.15)' },
  modalTitle:  { fontWeight: 700, fontSize: '1.05rem', color: '#111', margin: '0 0 1.25rem' },
}
