import { useEffect, useRef, useState } from 'react'
import { supabase } from '../supabase'
import ClientPicker from './ClientPicker'
import Icon from './Icon'
import { confirmer, informer, prevenir, quitterSaisie } from './Dialogue'
import { isoLocal } from '../utils/dates'
import { euros, lireMontant, numeroSuivant } from '../utils/montants'

const STATUTS = {
  brouillon: { label: 'Brouillon', bg: '#f3f4f6', color: '#4b5563' },
  envoyee:   { label: 'Envoyée',   bg: '#eff6ff', color: '#1d4ed8' },
  payee:     { label: 'Payée',     bg: '#f0fdf4', color: '#15803d' },
}
const PRESTATIONS = [
  ['Préparation physique', ['premier engagement (3 ou 6 mois)', 'renouvellement sans engagement', 'renouvellement 3 mois', 'renouvellement 6 mois']],
  ['Coaching remise en forme', ['premier engagement (3 ou 6 mois)', 'renouvellement sans engagement', 'renouvellement 3 mois', 'renouvellement 6 mois']],
]
const COLONNES = '*, clients(prenom, nom, email)'

const deux = v => `${(Number(v) || 0).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
const nomDe = f => f.destinataire?.nom || `${f.clients?.prenom || ''} ${f.clients?.nom || ''}`.trim()
const totalDe = lignes => (lignes || []).reduce((s, l) => s + (Number(l.prix) || 0) * (Number(l.quantite) || 0), 0)
const fmtDate = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
const ligneVide = () => ({ id: crypto.randomUUID(), description: '', quantite: 1, prix: '' })
const moisEnCours = () => new Date().toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })

// Les factures : liste, création, aperçu, PDF, mail, avoir.
// `contratDe(clientId)` : { formule_label, prix_mensuel } du contrat en cours.
// `demande` : { client_id } pour ouvrir directement le formulaire.
export default function FacturesListe({ settings, contratDe, demande, onDemandeLue }) {
  const [factures, setFactures] = useState([])
  const [etat, setEtat] = useState('chargement') // 'chargement' | 'ok' | 'erreur'
  const [form, setForm] = useState(null)
  const [saving, setSaving] = useState(false)
  const [vueId, setVueId] = useState(null)
  const [pdf, setPdf] = useState(false)
  const depart = useRef('')
  const verrou = useRef(false) // un double clic ne crée pas deux factures
  const refPapier = useRef(null)

  useEffect(() => { charger() }, [])
  useEffect(() => {
    if (!demande || etat !== 'ok') return
    ouvrirForm(demande.client_id ? pourClient(demande.client_id, vierge()) : vierge())
    onDemandeLue()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [demande, etat])

  async function charger() {
    const { data, error } = await supabase.from('factures').select(COLONNES).order('numero', { ascending: false })
    if (error) { setEtat('erreur'); return }
    setFactures(data || []); setEtat('ok')
  }

  const vierge = () => ({ id: null, manuel: false, client_id: '', nom: '', adresse: '', siret: '', email: '', date_emission: isoLocal(), date_echeance: isoLocal(Date.now() + 30 * 86400000), periode: moisEnCours(), notes: '', lignes: [ligneVide()] })

  // Un client choisi : son nom, son adresse de la dernière facture, le prix de son contrat
  function pourClient(clientId, f, client) {
    const derniere = factures.find(x => x.client_id === clientId && x.destinataire?.adresse)
    const contrat = contratDe(clientId)
    const vide = f.lignes.every(l => !l.description.trim())
    return {
      ...f, client_id: clientId, adresse: derniere?.destinataire.adresse || '', siret: derniere?.destinataire.siret || '', client,
      lignes: vide && contrat ? [{ ...ligneVide(), description: `${contrat.formule_label || 'Coaching'} — ${f.periode}`, prix: contrat.prix_mensuel }] : f.lignes,
    }
  }

  function ouvrirForm(f) { depart.current = JSON.stringify(f); setForm(f) }
  const fermerForm = () => quitterSaisie(JSON.stringify(form) !== depart.current, () => setForm(null))
  const maj = patch => setForm(f => ({ ...f, ...patch }))
  const majLigne = (id, patch) => setForm(f => ({ ...f, lignes: f.lignes.map(l => l.id === id ? { ...l, ...patch } : l) }))

  function modifier(f) {
    const d = f.destinataire || {}
    setVueId(null)
    ouvrirForm({
      id: f.id, numero: f.numero, manuel: !f.client_id, client_id: f.client_id || '', nom: d.nom || '', adresse: d.adresse || '', siret: d.siret || '', email: d.email || '',
      date_emission: f.date_emission, date_echeance: f.date_echeance || '', periode: d.periode || '', notes: f.notes || '',
      lignes: f.lignes?.length ? f.lignes.map(l => ({ ...l, id: l.id || crypto.randomUUID() })) : [ligneVide()],
    })
  }

  function manque() {
    if (form.manuel ? !form.nom.trim() : !form.client_id) return 'Choisis à qui la facture est adressée.'
    if (!form.date_emission) return 'Indique la date d’émission.'
    if (form.id && form.numero.slice(0, 2) !== form.date_emission.slice(2, 4)) return `Le numéro ${form.numero} est de 20${form.numero.slice(0, 2)} : la date d’émission doit rester dans cette année.`
    if (!form.date_echeance) return 'Indique la date d’échéance : elle est obligatoire sur une facture.'
    if (form.date_echeance < form.date_emission) return 'L’échéance ne peut pas être avant la date d’émission.'
    if (!form.periode.trim()) return 'Indique la date ou la période de la prestation.'
    const lignes = form.lignes.filter(l => l.description.trim() || String(l.prix).trim())
    if (!lignes.length) return 'Ajoute au moins une prestation.'
    if (lignes.some(l => !l.description.trim())) return 'Une prestation n’a pas de description.'
    if (lignes.some(l => lireMontant(l.prix) == null)) return 'Une prestation n’a pas de prix.'
    if (lignes.some(l => !lireMontant(l.quantite))) return 'Une quantité est vide ou à zéro.'
    return null
  }

  const emetteur = () => Object.fromEntries(Object.entries(settings).filter(([k]) => k.startsWith('facture_') && k !== 'facture_numero_debut'))

  // Le numéro est recalculé sur les factures en base, juste avant d'enregistrer
  async function inserer(ligne) {
    for (let essai = 0; essai < 3; essai++) {
      const { data: lus, error: e1 } = await supabase.from('factures').select('numero')
      if (e1) return { error: e1 }
      const res = await supabase.from('factures')
        .insert([{ ...ligne, numero: numeroSuivant((lus || []).map(f => f.numero), ligne.date_emission, settings.facture_numero_debut) }])
        .select(COLONNES).single()
      if (res.error?.code !== '23505') return res // 23505 : numéro pris entre-temps
    }
    return { error: { message: 'numéro déjà utilisé' } }
  }

  async function enregistrer() {
    if (verrou.current) return
    const pb = manque()
    if (pb) { prevenir(pb); return }
    verrou.current = true; setSaving(true)
    let client = form.client
    if (!form.manuel && !client) client = (await supabase.from('clients').select('prenom, nom, email').eq('id', form.client_id).single()).data
    const payload = {
      client_id: form.manuel ? null : form.client_id,
      date_emission: form.date_emission, date_echeance: form.date_echeance, notes: form.notes.trim() || null,
      lignes: form.lignes.filter(l => l.description.trim()).map(l => ({ ...l, description: l.description.trim(), quantite: lireMontant(l.quantite), prix: lireMontant(l.prix) })),
      // Tout ce qui figure sur la facture est figé ici : elle ne change plus si le
      // client ou « Mes infos » changent ensuite.
      destinataire: {
        nom: form.manuel ? form.nom.trim() : `${client?.prenom || ''} ${client?.nom || ''}`.trim(),
        email: form.manuel ? form.email.trim() : client?.email || '',
        adresse: form.adresse.trim(), siret: form.siret.trim(), periode: form.periode.trim(), emetteur: emetteur(),
      },
    }
    const { data, error } = form.id
      ? await supabase.from('factures').update(payload).eq('id', form.id).select(COLONNES).single()
      : await inserer({ ...payload, statut: 'brouillon' })
    verrou.current = false; setSaving(false)
    if (error) { prevenir('La facture n’a pas été enregistrée.\n\n' + error.message); return }
    setFactures(prev => form.id ? prev.map(f => f.id === data.id ? data : f) : [data, ...prev])
    setForm(null); setVueId(data.id)
  }

  async function changerStatut(f, statut) {
    if (f.statut === 'brouillon' && !await confirmer(`Marquer la facture ${f.numero} comme ${statut === 'payee' ? 'payée' : 'envoyée'} ?\n\nElle ne pourra plus être modifiée ni supprimée. En cas d’erreur, tu feras un avoir.`, { action: 'Valider' })) return
    const { error } = await supabase.from('factures').update({ statut }).eq('id', f.id)
    if (error) { prevenir('Le statut n’a pas été changé.\n\n' + error.message); return }
    setFactures(prev => prev.map(x => x.id === f.id ? { ...x, statut } : x))
  }

  async function supprimer(f) {
    if (factures.some(x => x.numero?.slice(0, 2) === f.numero?.slice(0, 2) && x.numero > f.numero)) {
      prevenir(`La facture ${f.numero} ne peut pas être supprimée.\n\nIl y a des factures après elle, et la suite des numéros ne doit pas avoir de trou. Modifie-la, ou marque-la envoyée puis fais un avoir.`); return
    }
    if (!await confirmer(`Supprimer le brouillon ${f.numero} ?`, { action: 'Supprimer', danger: true })) return
    const { error } = await supabase.from('factures').delete().eq('id', f.id)
    if (error) { prevenir('La facture n’a pas été supprimée.\n\n' + error.message); return }
    setVueId(null); setFactures(prev => prev.filter(x => x.id !== f.id))
  }

  async function faireAvoir(f) {
    if (saving || !await confirmer(`Faire un avoir de ${deux(totalDe(f.lignes))} ?\n\nIl annule la facture ${f.numero} en entier, avec son propre numéro.`, { action: 'Créer l’avoir' })) return
    setSaving(true)
    const { data, error } = await inserer({
      client_id: f.client_id, statut: 'envoyee', date_emission: isoLocal(), date_echeance: null, notes: null,
      lignes: (f.lignes || []).map(l => ({ ...l, id: crypto.randomUUID(), prix: -Math.abs(Number(l.prix) || 0) })),
      destinataire: { ...(f.destinataire || { nom: nomDe(f), email: f.clients?.email || '' }), emetteur: emetteur(), avoir_de: f.numero },
    })
    setSaving(false)
    if (error) { prevenir('L’avoir n’a pas été créé.\n\n' + error.message); return }
    setFactures(prev => [data, ...prev]); setVueId(data.id)
  }

  async function telecharger(f) {
    setPdf(true)
    try {
      const { default: html2pdf } = await import('html2pdf.js')
      await html2pdf().set({
        filename: nomFichier(f), margin: 10, image: { type: 'jpeg', quality: 0.98 },
        html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', windowWidth: 900 },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
      }).from(refPapier.current).save()
      return true
    } catch (e) {
      prevenir('Le PDF n’a pas pu être créé. Essaie « Imprimer », puis « Enregistrer au format PDF ».')
      return false
    } finally { setPdf(false) }
  }

  const nomFichier = f => `${f.destinataire?.avoir_de ? 'Avoir' : 'Facture'} ${f.numero} ${nomDe(f)}`.replace(/[\\/:*?"<>|]/g, ' ').trim() + '.pdf'

  // Un site ne peut pas joindre un fichier à ta place : le PDF est téléchargé,
  // et ton logiciel de mail s'ouvre avec le message déjà écrit.
  async function envoyerMail(f) {
    if (!await telecharger(f)) return
    const avoir = f.destinataire?.avoir_de
    const signature = f.destinataire?.emetteur?.facture_nom || settings.facture_nom || ''
    const objet = `${avoir ? 'Avoir' : 'Facture'} n° ${f.numero}`
    const corps = avoir
      ? `Bonjour,\n\nVoici l’avoir n° ${f.numero} (${deux(totalDe(f.lignes))}), qui annule la facture n° ${avoir}.\n\n${signature}`
      : `Bonjour,\n\nVoici la facture n° ${f.numero}, d’un montant de ${deux(totalDe(f.lignes))}${f.date_echeance ? `, à régler avant le ${fmtDate(f.date_echeance)}` : ''}.\n\nMerci, et bonne journée.\n\n${signature}`
    window.location.href = `mailto:${encodeURIComponent(f.destinataire?.email || f.clients?.email || '')}?subject=${encodeURIComponent(objet)}&body=${encodeURIComponent(corps)}`
    informer('PDF téléchargé : joins-le au mail qui s’ouvre')
  }

  function imprimer(f) {
    const content = refPapier.current
    if (!content) return
    const win = window.open('', '_blank')
    if (!win) { prevenir('Le navigateur a bloqué la fenêtre d’impression.\n\nAutorise les fenêtres surgissantes pour ce site, ou utilise « PDF ».'); return }
    win.document.write(`<!DOCTYPE html><html><head><title>${nomFichier(f).replace('.pdf', '').replace(/[<&]/g, ' ')}</title>
    <base href="${window.location.origin}/">
    <style>
      * { margin:0; padding:0; box-sizing:border-box; }
      html, body { width:210mm; }
      body {
        font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,sans-serif;
        color:#111;
        background:white;
        padding:18mm 14mm 14mm 14mm;
      }
      @page { size:A4 portrait; margin:0; }
      @media print { body { print-color-adjust:exact; -webkit-print-color-adjust:exact; } }
      #invoice-print-wrap {
        width: 100% !important;
        max-width: 100% !important;
        min-height: calc(297mm - 32mm) !important;
        margin: 0 !important;
        padding: 0 !important;
        border: none !important;
        border-radius: 0 !important;
        box-shadow: none !important;
        font-size: 9.5pt !important;
        display: flex !important;
        flex-direction: column !important;
      }
      #invoice-print-wrap table { width:100%; font-size:9pt !important; }
      #invoice-print-wrap p, #invoice-print-wrap td, #invoice-print-wrap th { line-height:1.4 !important; }
      #invoice-print-wrap img { max-height:42px !important; width:auto !important; object-fit:contain; }
    </style></head><body>`)
    win.document.write(content.innerHTML)
    win.document.write('</body></html>')
    win.document.close()
    win.focus()
    // Safari imprimait une page vide quand la fenêtre se fermait trop tôt
    win.onafterprint = () => win.close()
    setTimeout(() => win.print(), 500)
  }

  const vue = factures.find(f => f.id === vueId)
  const dejaAnnulee = vue && factures.find(f => f.destinataire?.avoir_de === vue.numero)

  if (etat === 'chargement') return <p style={{ color: '#6b7280' }}>Chargement…</p>
  if (etat === 'erreur') return <p role="alert" style={{ color: '#b91c1c', fontWeight: 600, fontSize: '0.88rem' }}>Impossible de charger les factures. <button onClick={charger} style={S.lien}>Réessayer</button></p>

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.75rem' }}>
        <button onClick={() => ouvrirForm(vierge())} style={S.btnPrimary}><Icon name="plus" size={14} /> Nouvelle facture</button>
      </div>

      {factures.length === 0 ? (
        <div style={{ ...S.card, textAlign: 'center', padding: '2.5rem 1.5rem', color: '#6b7280', fontSize: '0.88rem' }}>Aucune facture pour l’instant.</div>
      ) : (
        <div style={{ ...S.card, padding: 0, overflowX: 'auto' }}>
          <table style={{ width: '100%', minWidth: 620, borderCollapse: 'collapse' }}>
            <thead><tr>{['Numéro', 'Client', 'Émise le', 'Échéance', 'Montant', 'Statut'].map((h, i) => <th key={h} style={{ ...S.th, textAlign: i === 4 ? 'right' : 'left' }}>{h}</th>)}</tr></thead>
            <tbody>
              {factures.map(f => {
                const st = STATUTS[f.statut] || STATUTS.brouillon
                const retard = f.statut === 'envoyee' && !f.destinataire?.avoir_de && f.date_echeance && f.date_echeance < isoLocal() && !factures.some(x => x.destinataire?.avoir_de === f.numero)
                return (
                  <tr key={f.id} role="button" tabIndex={0} onClick={() => setVueId(f.id)} onKeyDown={e => { if (e.key === 'Enter') setVueId(f.id) }} style={S.tr}>
                    <td style={{ ...S.td, fontWeight: 800, color: '#111' }}>{f.numero}</td>
                    <td style={S.td}>{nomDe(f) || 'Non renseigné'}{f.destinataire?.avoir_de && <span style={{ color: '#6b7280' }}> · avoir sur {f.destinataire.avoir_de}</span>}</td>
                    <td style={S.td}>{fmtDate(f.date_emission)}</td>
                    <td style={{ ...S.td, color: retard ? '#b91c1c' : '#374151', fontWeight: retard ? 700 : 400 }}>{fmtDate(f.date_echeance)}{retard ? ' · dépassée' : ''}</td>
                    <td style={{ ...S.td, textAlign: 'right', fontWeight: 800, color: '#111' }}>{euros(totalDe(f.lignes))}</td>
                    <td style={S.td}><span style={{ ...S.pill, background: st.bg, color: st.color }}>{f.destinataire?.avoir_de ? 'Avoir' : st.label}</span></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* ── Formulaire ── */}
      {form && (
        <div style={S.overlay} onClick={fermerForm}>
          <div role="dialog" aria-modal="true" aria-label="Facture" style={{ ...S.modal, maxWidth: 680 }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <p style={S.modalTitle}>{form.id ? `Facture ${form.numero}` : `Nouvelle facture · n° ${form.date_emission ? numeroSuivant(factures.map(f => f.numero), form.date_emission, settings.facture_numero_debut) : ''}`}</p>
              <button onClick={fermerForm} aria-label="Fermer" style={S.btnClose}><Icon name="x" size={18} /></button>
            </div>

            <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.6rem' }}>
              {[[false, 'Client de l’appli'], [true, 'Club / Autre']].map(([v, l]) => (
                <button key={l} type="button" aria-pressed={form.manuel === v} onClick={() => maj({ manuel: v })} style={{ ...S.btnSecondary, ...(form.manuel === v ? { background: '#333', color: '#e4f816', borderColor: '#333' } : {}) }}>{l}</button>
              ))}
            </div>
            <div style={S.grille}>
              {form.manuel ? <>
                <Champ label="Nom ou club"><input value={form.nom} onChange={e => maj({ nom: e.target.value })} style={S.input} /></Champ>
                <Champ label="Email"><input type="email" value={form.email} onChange={e => maj({ email: e.target.value })} style={S.input} /></Champ>
              </> : (
                <div style={{ gridColumn: '1 / -1' }}><span style={S.label}>Client</span><ClientPicker value={form.client_id} onChange={(id, c) => setForm(f => pourClient(id, f, c?.nom ? { prenom: c.prenom, nom: c.nom, email: c.email } : undefined))} clientFields="id, prenom, nom, email" /></div>
              )}
              <Champ label="Adresse"><input value={form.adresse} onChange={e => maj({ adresse: e.target.value })} placeholder="12 rue des Sports, 31000 Toulouse" style={S.input} /></Champ>
              <Champ label="SIRET (s’il en a un)"><input value={form.siret} onChange={e => maj({ siret: e.target.value })} style={S.input} /></Champ>
              <Champ label="Date d’émission"><input type="date" value={form.date_emission} onChange={e => maj({ date_emission: e.target.value })} style={S.input} /></Champ>
              <Champ label="À régler avant le"><input type="date" value={form.date_echeance} onChange={e => maj({ date_echeance: e.target.value })} style={S.input} /></Champ>
              <Champ label="Période de la prestation"><input value={form.periode} onChange={e => maj({ periode: e.target.value })} placeholder="Ex. décembre 2026" style={S.input} /></Champ>
            </div>
            {!form.adresse.trim() && <p style={S.aide}>L’adresse du client doit figurer sur une facture. Elle sera reprise la prochaine fois.</p>}

            <Champ label="Ajouter une prestation habituelle">
              <select value="" style={S.input} onChange={e => {
                if (!e.target.value) return
                const prix = (!form.manuel && contratDe(form.client_id)?.prix_mensuel) || ''
                setForm(f => ({ ...f, lignes: [...f.lignes.filter(l => l.description.trim() || String(l.prix).trim()), { ...ligneVide(), description: e.target.value, prix }] }))
              }}>
                <option value="">Choisir…</option>
                {PRESTATIONS.map(([nom, formules]) => <optgroup key={nom} label={nom}>{formules.map(x => <option key={x} value={`${nom} — ${x}`}>{x[0].toUpperCase() + x.slice(1)}</option>)}</optgroup>)}
                <option value="Programme ponctuel">Programme ponctuel</option>
              </select>
            </Champ>

            <p style={{ ...S.label, marginTop: '0.9rem' }}>Prestations</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {form.lignes.map(l => (
                <div key={l.id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <input value={l.description} onChange={e => majLigne(l.id, { description: e.target.value })} aria-label="Description" placeholder="Description" style={{ ...S.input, flex: '3 1 180px' }} />
                  <input inputMode="decimal" value={l.quantite} onChange={e => majLigne(l.id, { quantite: e.target.value })} aria-label="Quantité" placeholder="Qté" style={{ ...S.input, flex: '0 0 64px', width: 64 }} />
                  <input inputMode="decimal" value={String(l.prix).replace('.', ',')} onChange={e => majLigne(l.id, { prix: e.target.value })} aria-label="Prix unitaire" placeholder="Prix €" style={{ ...S.input, flex: '0 0 96px', width: 96 }} />
                  <span style={{ minWidth: 82, textAlign: 'right', fontWeight: 700, fontSize: '0.88rem', color: '#111' }}>{deux((lireMontant(l.prix) || 0) * (lireMontant(l.quantite) || 0))}</span>
                  {form.lignes.length > 1 && <button onClick={() => maj({ lignes: form.lignes.filter(x => x.id !== l.id) })} aria-label="Retirer cette ligne" style={S.btnClose}><Icon name="x" size={16} /></button>}
                </div>
              ))}
              <button onClick={() => maj({ lignes: [...form.lignes, ligneVide()] })} style={{ ...S.btnSecondary, alignSelf: 'flex-start' }}><Icon name="plus" size={13} /> Ligne</button>
            </div>

            <p style={{ textAlign: 'right', margin: '1rem 0', color: '#6b7280', fontSize: '0.8rem' }}>Total, TVA non applicable <b style={{ fontSize: '1.4rem', fontWeight: 900, color: '#111', marginLeft: 8 }}>{deux(form.lignes.reduce((s, l) => s + (lireMontant(l.prix) || 0) * (lireMontant(l.quantite) || 0), 0))}</b></p>

            <Champ label="Notes (facultatif)"><textarea value={form.notes} onChange={e => maj({ notes: e.target.value })} rows={2} style={{ ...S.input, resize: 'vertical' }} /></Champ>

            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '1.1rem' }}>
              <button onClick={fermerForm} style={S.btnSecondary}>Annuler</button>
              <button onClick={enregistrer} disabled={saving} style={{ ...S.btnPrimary, opacity: saving ? 0.6 : 1 }}>{saving ? 'Enregistrement…' : form.id ? 'Enregistrer' : 'Créer la facture'}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Aperçu ── */}
      {vue && (
        <div style={S.overlay} onClick={() => setVueId(null)}>
          <div role="dialog" aria-modal="true" aria-label={`Facture ${vue.numero}`} style={{ ...S.modal, maxWidth: 820 }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
              <p style={S.modalTitle}>{vue.destinataire?.avoir_de ? 'Avoir' : 'Facture'} {vue.numero}</p>
              <button onClick={() => setVueId(null)} aria-label="Fermer" style={S.btnClose}><Icon name="x" size={18} /></button>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '1.1rem' }}>
              {!vue.destinataire?.avoir_de && (
                <select aria-label="Statut" value={vue.statut} onChange={e => changerStatut(vue, e.target.value)} style={{ ...S.input, width: 'auto' }}>
                  {Object.entries(STATUTS).filter(([k]) => k !== 'brouillon' || vue.statut === 'brouillon').map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
                </select>
              )}
              {vue.statut === 'brouillon' && <button onClick={() => modifier(vue)} style={S.btnSecondary}>Modifier</button>}
              {vue.statut === 'brouillon' && <button onClick={() => supprimer(vue)} style={{ ...S.btnSecondary, color: '#b91c1c' }}>Supprimer</button>}
              {vue.statut !== 'brouillon' && !vue.destinataire?.avoir_de && !dejaAnnulee && <button onClick={() => faireAvoir(vue)} disabled={saving} style={S.btnSecondary}>Faire un avoir</button>}
              <button onClick={() => imprimer(vue)} style={S.btnSecondary}>Imprimer</button>
              <button onClick={() => telecharger(vue)} disabled={pdf} style={S.btnSecondary}>{pdf ? 'Création…' : 'PDF'}</button>
              <button onClick={() => envoyerMail(vue)} disabled={pdf} style={S.btnPrimary}>Envoyer par mail</button>
            </div>
            {dejaAnnulee && <p style={S.aide}>Cette facture est annulée par l’avoir {dejaAnnulee.numero}.</p>}
            <div style={{ overflowX: 'auto' }}>
              <div ref={refPapier} style={{ minWidth: 640 }}><InvoiceTemplate facture={vue} settings={settings} total={totalDe(vue.lignes)} /></div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

function Champ({ label, children }) {
  return <label style={{ display: 'block', minWidth: 0 }}><span style={S.label}>{label}</span>{children}</label>
}

/* ── Composant facture imprimable ─────────────────────────────────────── */
function InvoiceTemplate({ facture, settings: actuels, total }) {
  // Une facture garde les coordonnées du jour où elle a été faite
  const settings = facture.destinataire?.emetteur || actuels
  const { periode, avoir_de } = facture.destinataire || {}
  const nomCoach    = settings.facture_nom      || 'Arthur Wehrey'
  const activite    = settings.facture_activite || 'Préparateur physique'
  const adresse     = settings.facture_adresse  || ''
  const siret       = settings.facture_siret    || ''
  const emailCoach  = settings.facture_email    || ''
  const iban        = settings.facture_iban     || ''

  const dateEmission = new Date(facture.date_emission + 'T12:00:00').toLocaleDateString('fr-FR', { day:'2-digit', month:'long', year:'numeric' })
  const dateEcheance = facture.date_echeance
    ? new Date(facture.date_echeance + 'T12:00:00').toLocaleDateString('fr-FR', { day:'2-digit', month:'long', year:'numeric' })
    : null

  return (
    <div id="invoice-print-wrap" style={INV.wrap}>

      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:'2.75rem' }}>
        <div style={{ display:'flex', flexDirection:'column' }}>
          <img src="/logo-noir.png" alt="AWprepa" style={{ height:48, width:'auto', marginBottom:10, marginLeft:-18 }} onError={e => e.target.style.display='none'} />
          <p style={{ fontWeight:900, fontSize:'1rem', color:'#111', margin:0 }}>{nomCoach}</p>
          {activite && <p style={{ fontSize:'0.78rem', color:'#6b7280', margin:'3px 0 0' }}>{activite}</p>}
        </div>

        <div style={{ background:'#f3f4f6', borderRadius:8, padding:'0.8rem 1.1rem', textAlign:'right', minWidth:185 }}>
          <p style={{ fontSize:'0.68rem', color: '#6b7280', textTransform:'uppercase', letterSpacing:'0.07em', margin:'0 0 1px' }}>{avoir_de ? 'N° d’avoir' : 'N° de facture'}</p>
          <p style={{ fontWeight:800, fontSize:'0.92rem', color:'#111', margin:'0 0 10px' }}>{facture.numero}</p>
          <p style={{ fontSize:'0.68rem', color: '#6b7280', textTransform:'uppercase', letterSpacing:'0.07em', margin:'0 0 1px' }}>Date d'émission</p>
          <p style={{ fontWeight:600, fontSize:'0.85rem', color:'#374151', margin:0 }}>{dateEmission}</p>
          {dateEcheance && <>
            <p style={{ fontSize:'0.68rem', color: '#6b7280', textTransform:'uppercase', letterSpacing:'0.07em', margin:'8px 0 1px' }}>Échéance</p>
            <p style={{ fontWeight:700, fontSize:'0.85rem', color:'#dc2626', margin:0 }}>{dateEcheance}</p>
          </>}
        </div>
      </div>

      <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start', marginBottom:'2rem' }}>
        <div>
          <p style={{ fontWeight:900, fontSize:'2rem', letterSpacing:'-1px', color:'#111', margin:'0 0 0.875rem' }}>{avoir_de ? 'AVOIR' : 'FACTURE'}</p>
          {avoir_de && <p style={{ fontSize:'0.82rem', color:'#374151', fontWeight:700, margin:'-0.5rem 0 0.75rem' }}>Annule la facture n° {avoir_de}</p>}
          {!avoir_de && facture.statut === 'payee' && <p style={{ fontSize:'0.82rem', color:'#15803d', fontWeight:800, margin:'-0.5rem 0 0.75rem' }}>Facture acquittée</p>}
          <div style={{ display:'flex', flexDirection:'column', gap:3 }}>
            {adresse    && <p style={{ fontSize:'0.78rem', color:'#4b5563', margin:0 }}>{adresse}</p>}
            {siret      && <p style={{ fontSize:'0.78rem', color:'#4b5563', margin:0 }}>SIRET : {siret}</p>}
            {emailCoach && <p style={{ fontSize:'0.78rem', color:'#4b5563', margin:0 }}>{emailCoach}</p>}
          </div>
        </div>

        <div style={{ border:'1px solid #e5e7eb', borderRadius:6, padding:'0.875rem 1.1rem', minWidth:200, maxWidth:240 }}>
          <p style={{ fontSize:'0.62rem', fontWeight:800, color: '#6b7280', textTransform:'uppercase', letterSpacing:'0.1em', margin:'0 0 0.5rem' }}>Facturé à</p>
          {facture.destinataire?.nom
            ? <>
                <p style={{ fontWeight:700, fontSize:'0.88rem', color:'#111', margin:'0 0 2px' }}>{facture.destinataire.nom}</p>
                {facture.destinataire.adresse && <p style={{ fontSize:'0.82rem', color:'#4b5563', margin:'2px 0 0', lineHeight:1.5 }}>{facture.destinataire.adresse}</p>}
                {facture.destinataire.email && <p style={{ fontSize:'0.82rem', color:'#4b5563', margin:'2px 0 0' }}>{facture.destinataire.email}</p>}
                {facture.destinataire.siret   && <p style={{ fontSize:'0.82rem', color:'#4b5563', margin:'2px 0 0' }}>SIRET : {facture.destinataire.siret}</p>}
              </>
            : facture.clients
              ? <>
                  <p style={{ fontWeight:700, fontSize:'0.88rem', color:'#111', margin:'0 0 2px' }}>{facture.clients.prenom} {facture.clients.nom}</p>
                  {facture.clients.email && <p style={{ fontSize:'0.82rem', color:'#4b5563', margin:'2px 0 0' }}>{facture.clients.email}</p>}
                </>
              : <p style={{ fontSize:'0.82rem', color: '#6b7280', fontStyle:'italic', margin:0 }}>Non renseigné</p>
          }
        </div>
      </div>

      {periode && <p style={{ fontSize:'0.85rem', color:'#374151', margin:'0 0 0.875rem' }}>Période de la prestation : <strong>{periode}</strong></p>}
      <div style={{ height:1, background:'#e5e7eb', marginBottom:'1.25rem' }} />

      <table style={INV.table}>
        <thead>
          <tr style={{ background: '#111' }}>
            <th style={{ ...INV.th, textAlign: 'left', width: '55%' }}>Description</th>
            <th style={{ ...INV.th, textAlign: 'center', width: '12%' }}>Qté</th>
            <th style={{ ...INV.th, textAlign: 'right', width: '16%' }}>Prix unit.</th>
            <th style={{ ...INV.th, textAlign: 'right', width: '17%' }}>Montant</th>
          </tr>
        </thead>
        <tbody>
          {(facture.lignes || []).filter(l => l.description).map((l, i) => (
            <tr key={i} style={{ background: i % 2 === 0 ? '#fff' : '#f9fafb' }}>
              <td style={INV.td}>{l.description}</td>
              <td style={{ ...INV.td, textAlign: 'center' }}>{l.quantite}</td>
              <td style={{ ...INV.td, textAlign: 'right' }}>{deux(l.prix)}</td>
              <td style={{ ...INV.td, textAlign: 'right', fontWeight: 700 }}>
                {deux(l.prix * l.quantite)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div style={{ display: 'flex', justifyContent: 'flex-end', margin: '0.75rem 0 1.5rem' }}>
        <div style={INV.totalBox}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '3rem', borderBottom: '1px solid #e5e7eb', paddingBottom: '0.5rem', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.8rem', color: '#6b7280' }}>Sous-total HT</span>
            <span style={{ fontSize: '0.8rem', fontWeight: 600 }}>{deux(total)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '3rem', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.8rem', color: '#6b7280' }}>TVA</span>
            <span style={{ fontSize: '0.8rem', color: '#6b7280' }}>Non applicable</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: '3rem', borderTop: '2px solid #111', paddingTop: '0.5rem' }}>
            <span style={{ fontWeight: 900, fontSize: '1rem' }}>TOTAL TTC</span>
            <span style={{ fontWeight: 900, fontSize: '1.1rem' }}>{deux(total)}</span>
          </div>
          <p style={{ fontSize: '0.62rem', color: '#6b7280', marginTop: '0.3rem', textAlign: 'right' }}>
            TVA non applicable — Article 293 B du CGI
          </p>
        </div>
      </div>

      {iban && !avoir_de && (
        <div style={INV.infoSection}>
          <p style={INV.infoTitle}>Règlement par virement bancaire</p>
          <p style={INV.sm}>IBAN : <strong>{iban}</strong></p>
          <p style={INV.sm}>Référence obligatoire : <strong>Facture {facture.numero}{nomDe(facture) ? ` — ${nomDe(facture)}` : ''}</strong></p>
        </div>
      )}

      {facture.notes && (
        <div style={INV.infoSection}>
          <p style={INV.infoTitle}>Notes</p>
          <p style={INV.sm}>{facture.notes}</p>
        </div>
      )}

      <div style={{ flex: 1 }} />

      <div style={INV.footer}>
        <p style={INV.footerTxt}>{nomCoach}{activite ? ` · ${activite}` : ''}</p>
        {siret && <p style={INV.footerTxt}>SIRET {siret}</p>}
        {adresse && <p style={INV.footerTxt}>{adresse}</p>}
        {emailCoach && <p style={INV.footerTxt}>{emailCoach}</p>}
      </div>

      <div style={INV.legal}>
        <p style={INV.legalTxt}>TVA non applicable — Article 293 B du CGI.</p>
        {!avoir_de && <p style={INV.legalTxt}>En cas de retard de paiement, des pénalités de retard au taux de 3 fois le taux d'intérêt légal en vigueur seront appliquées, ainsi qu'une indemnité forfaitaire de recouvrement de 40 € (art. L.441-10 du Code de commerce). Pas d'escompte pour paiement anticipé.</p>}
      </div>
    </div>
  )
}

/* ── Styles page ── (repris de Factures.js) */
const S = {
  card:        { background: 'white', borderRadius: 16, boxShadow: '0 1px 4px rgba(0,0,0,0.06)', marginBottom: '1rem' },
  grille:      { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' },
  label:       { display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#374151', marginBottom: '0.3rem' },
  input:       { width: '100%', padding: '0.6rem 0.75rem', border: '1.5px solid #e5e7eb', borderRadius: 10, fontSize: '0.88rem', color: '#333', outline: 'none', boxSizing: 'border-box', background: 'white', fontFamily: 'inherit' },
  aide:        { margin: '0 0 0.75rem', fontSize: '0.78rem', color: '#92400e' },
  btnPrimary:  { display: 'inline-flex', alignItems: 'center', gap: '0.4rem', background: '#333', color: '#e4f816', border: 'none', borderRadius: 10, padding: '0.6rem 1rem', fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' },
  btnSecondary:{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', background: 'white', color: '#374151', border: '1.5px solid #e5e7eb', borderRadius: 10, padding: '0.55rem 0.85rem', fontSize: '0.82rem', fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' },
  btnClose:    { background: 'none', border: 'none', color: '#6b7280', cursor: 'pointer', width: 36, height: 36, display: 'grid', placeItems: 'center', flexShrink: 0 },
  lien:        { background: 'none', border: 'none', color: '#374151', textDecoration: 'underline', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 'inherit' },
  th:          { padding: '0.65rem 1rem', fontSize: '0.75rem', fontWeight: 800, color: '#6b7280', borderBottom: '1px solid #e5e7eb' },
  tr:          { borderBottom: '1px solid #f3f4f6', cursor: 'pointer' },
  td:          { padding: '0.75rem 1rem', fontSize: '0.85rem', color: '#374151', verticalAlign: 'middle' },
  pill:        { display: 'inline-block', padding: '0.26rem 0.65rem', borderRadius: 999, fontSize: '0.75rem', fontWeight: 800, whiteSpace: 'nowrap' },
  overlay:     { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', zIndex: 1000, padding: '2rem 1rem', overflowY: 'auto' },
  modal:       { background: 'white', borderRadius: 16, padding: '1.5rem', width: '100%', boxSizing: 'border-box', boxShadow: '0 20px 60px rgba(0,0,0,0.15)' },
  modalTitle:  { fontWeight: 800, fontSize: '1.05rem', color: '#111', margin: 0 },
}

/* ── Styles facture imprimable ── */
const INV = {
  wrap:       { padding: '2.25rem 2.25rem 2rem', background: 'white', maxWidth: 740, margin: '0 auto', fontSize: '0.88rem', color: '#111', border: '1px solid #e5e7eb', borderRadius: 12, display: 'flex', flexDirection: 'column', minHeight: '265mm' },
  sm:         { fontSize: '0.82rem', color: '#4b5563', margin: '0.12rem 0 0', lineHeight: 1.5 },
  table:      { width: '100%', borderCollapse: 'collapse', marginBottom: 0 },
  th:         { padding: '0.55rem 0.75rem', fontSize: '0.68rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'white' },
  td:         { padding: '0.6rem 0.75rem', fontSize: '0.86rem', color: '#374151', borderBottom: '1px solid #f3f4f6' },
  totalBox:   { background: '#f9fafb', border: '1.5px solid #e5e7eb', borderRadius: 10, padding: '0.875rem 1.25rem', minWidth: 240 },
  infoSection:{ borderTop: '1px solid #e5e7eb', paddingTop: '0.875rem', marginBottom: '0.875rem' },
  infoTitle:  { fontSize: '0.68rem', fontWeight: 800, color: '#374151', textTransform: 'uppercase', letterSpacing: '0.08em', margin: '0 0 0.3rem' },
  footer:     { borderTop: '1px solid #e5e7eb', paddingTop: '0.75rem', marginTop: '0', display: 'flex', gap: '1.5rem', flexWrap: 'wrap', justifyContent: 'center' },
  footerTxt:  { fontSize: '0.68rem', color: '#6b7280', margin: 0, textAlign: 'center' },
  legal:      { borderTop: '1px solid #f3f4f6', paddingTop: '0.6rem', marginTop: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.25rem' },
  legalTxt:   { fontSize: '0.62rem', color: '#6b7280', margin: 0, lineHeight: 1.5 },
}
