import Icon from '../components/Icon'
import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { inviterClient } from '../utils/inviterClient'
import { isoLocal, moisApres } from '../utils/dates'
import { prevenir } from '../components/Dialogue'

const AVEC_ENGAGEMENT = ['preparation_physique', 'coaching']

export default function NouveauClient() {
  const navigate = useNavigate()
  const [form, setForm] = useState({
    prenom: '', nom: '', email: '', telephone: '',
    objectif: '', offre: 'coaching', engagement_mois: '3',
    date_debut: '', date_fin: '', notes: '', categorie_id: ''
  })
  const [categories, setCategories] = useState([])
  const [succes, setSucces] = useState(null) // identifiant de la fiche créée
  const [envoi, setEnvoi] = useState(false)
  const [erreur, setErreur] = useState('')
  const [inviteSent, setInviteSent] = useState(false)
  const [inviteSending, setInviteSending] = useState(false)

  useEffect(() => {
    supabase.from('categories').select('*').order('created_at').then(({ data }) => setCategories(data || []))
  }, [])

  function handleChange(e) {
    const { name, value } = e.target
    setForm(f => {
      const g = { ...f, [name]: value }
      // La fin suit le début : durée de l'engagement, 1 mois pour un essai
      const mois = g.offre === 'essai' ? 1 : AVEC_ENGAGEMENT.includes(g.offre) ? parseInt(g.engagement_mois) || 0 : 0
      if (['offre', 'engagement_mois', 'date_debut'].includes(name) && mois) g.date_fin = moisApres(g.date_debut || isoLocal(), mois)
      return g
    })
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (envoi) return
    if (form.date_debut && form.date_fin && form.date_fin < form.date_debut) { setErreur('La fin ne peut pas être avant le début.'); return }
    setEnvoi(true)
    setErreur('')
    const { data, error } = await supabase.from('clients').insert([{
      ...form,
      prenom: form.prenom.trim(), nom: form.nom.trim(), email: form.email.trim() || null,
      categorie_id: form.categorie_id || null,
      engagement_mois: AVEC_ENGAGEMENT.includes(form.offre) && form.engagement_mois ? parseInt(form.engagement_mois) : null,
      date_debut: form.date_debut || null, date_fin: form.date_fin || null,
    }]).select('id').single()
    setEnvoi(false)
    if (error) setErreur(error.code === '23505' ? 'Un client a déjà cette adresse email.' : 'Le client n\u2019a pas été créé : ' + error.message)
    else setSucces(data.id)
  }

  async function sendInvite() {
    if (!form.email) return
    setInviteSending(true)
    const error = await inviterClient(form)
    setInviteSending(false)
    if (error) prevenir(`L'invitation n'est pas partie.\n\n${error.message}`)
    else setInviteSent(true)
  }

  if (succes) return (
    <div style={styles.page}>
      <div style={styles.successCard}>
        <div style={styles.successIcon}><Icon name="check" size={28} /></div>
        <h2 style={styles.successTitle}>Client ajouté !</h2>
        <p style={styles.successSub}>Le profil a bien été créé.</p>
        {form.email && (
          inviteSent ? (
            <p style={{ color: '#16a34a', fontSize: '0.85rem', marginBottom: '1rem', fontWeight: '600' }}>
              Invitation envoyée à {form.email}
            </p>
          ) : (
            <button onClick={sendInvite} disabled={inviteSending}
              style={{ ...styles.btnSecondary, width: '100%', marginBottom: '0.75rem', opacity: inviteSending ? 0.6 : 1 }}>
              {inviteSending ? 'Envoi...' : `Envoyer une invitation à ${form.email}`}
            </button>
          )
        )}
        <button onClick={() => navigate(`/client/${succes}`)} style={{ ...styles.btnPrimary, width: '100%', marginBottom: '0.75rem' }}>Ouvrir sa fiche</button>
        <button onClick={() => navigate('/clients')} style={{ ...styles.btnSecondary, width: '100%' }}>Retour aux clients</button>
      </div>
    </div>
  )

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.title}>Nouveau client</h1>
        <p style={styles.subtitle}>Renseigne les informations du client</p>
      </div>

      <form onSubmit={handleSubmit} style={styles.form}>
        <div style={styles.section}>
          <p style={styles.sectionTitle}>Informations personnelles</p>
          <div style={styles.row2}>
            <Field label="Prénom *" name="prenom" value={form.prenom} onChange={handleChange} required />
            <Field label="Nom *" name="nom" value={form.nom} onChange={handleChange} required />
          </div>
          <div style={styles.row2}>
            <Field label="Email" name="email" type="email" value={form.email} onChange={handleChange} />
            <Field label="Téléphone" name="telephone" value={form.telephone} onChange={handleChange} />
          </div>
        </div>

        <div style={styles.section}>
          <p style={styles.sectionTitle}>Suivi</p>
          <div style={{ marginBottom: '1rem' }}>
            <label style={styles.label}>Offre</label>
            <select name="offre" value={form.offre} onChange={handleChange} style={styles.select}>
              <option value="preparation_physique">Préparation physique</option>
              <option value="coaching">Coaching</option>
              <option value="essai">Essai (1 mois)</option>
              <option value="club">Club</option>
              <option value="gratuit">Gratuit</option>
            </select>
          </div>
          {(form.offre === 'preparation_physique' || form.offre === 'coaching') && (
            <div style={{ marginBottom: '1rem' }}>
              <label style={styles.label}>Engagement</label>
              <select name="engagement_mois" value={form.engagement_mois} onChange={handleChange} style={styles.select}>
                <option value="">Sans engagement</option>
                <option value="1">1 mois</option>
                <option value="3">3 mois</option>
                <option value="6">6 mois</option>
              </select>
            </div>
          )}
          {categories.length > 0 && (
            <div style={{ marginBottom: '1rem' }}>
              <label style={styles.label}>Catégorie</label>
              <select name="categorie_id" value={form.categorie_id} onChange={handleChange} style={styles.select}>
                <option value="">— Aucune —</option>
                {categories.map(cat => <option key={cat.id} value={cat.id}>{cat.nom}</option>)}
              </select>
            </div>
          )}
          <div style={styles.row2}>
            <Field label="Date de début" name="date_debut" type="date" value={form.date_debut} onChange={handleChange} />
            <Field label="Date de fin" name="date_fin" type="date" value={form.date_fin} onChange={handleChange} />
          </div>
          <div style={{ marginBottom: '1rem' }}>
            <label style={styles.label}>Objectif</label>
            <textarea name="objectif" value={form.objectif} onChange={handleChange} rows={3} style={styles.textarea} placeholder="Ex: Prise de masse, performance rugby..." aria-label="Ex: Prise de masse, performance rugby..." />
          </div>
          <div style={{ marginBottom: '1rem' }}>
            <label style={styles.label}>Notes</label>
            <textarea name="notes" value={form.notes} onChange={handleChange} rows={3} style={styles.textarea} placeholder="Informations complémentaires..." aria-label="Informations complémentaires..." />
          </div>
        </div>

        {erreur && <p role="alert" style={{ margin: 0, color: '#dc2626', fontSize: '0.85rem', fontWeight: 600 }}>{erreur}</p>}
        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <button type="button" onClick={() => navigate('/clients')} style={styles.btnSecondary}>Annuler</button>
          <button type="submit" disabled={envoi} style={{ ...styles.btnPrimary, opacity: envoi ? 0.6 : 1 }}>{envoi ? 'Création…' : 'Ajouter le client'}</button>
        </div>
      </form>
    </div>
  )
}

function Field({ label, name, type = 'text', value, onChange, required, placeholder }) {
  return (
    <div style={{ marginBottom: '1rem', flex: 1 }}>
      <label style={styles.label}>{label}</label>
      <input
        type={type} name={name} value={value} onChange={onChange}
        required={required} placeholder={placeholder}
        style={styles.input}
      />
    </div>
  )
}

const styles = {
  page: {
    padding: '2rem',
    maxWidth: '700px',
    margin: '0 auto',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  header: { marginBottom: '1.5rem' },
  title: { fontSize: '1.5rem', fontWeight: '800', color: '#333333', margin: 0 },
  subtitle: { color: '#6b7280', fontSize: '0.875rem', marginTop: '0.25rem' },
  form: {},
  section: {
    background: 'white',
    borderRadius: '16px',
    padding: '1.5rem',
    marginBottom: '1rem',
    boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
  },
  sectionTitle: {
    fontSize: '0.75rem', fontWeight: '700', color: '#374151',
    textTransform: 'uppercase', letterSpacing: '0.08em',
    margin: '0 0 1rem',
  },
  row2: { display: 'flex', gap: '1rem' },
  label: {
    display: 'block', fontSize: '0.75rem', fontWeight: '700',
    color: '#374151', textTransform: 'uppercase',
    letterSpacing: '0.05em', marginBottom: '0.4rem',
  },
  input: {
    width: '100%', padding: '0.7rem 0.875rem',
    border: '1.5px solid #e5e7eb', borderRadius: '10px',
    fontSize: '0.9rem', color: '#333333', outline: 'none',
    boxSizing: 'border-box',
  },
  select: {
    width: '100%', padding: '0.7rem 0.875rem',
    border: '1.5px solid #e5e7eb', borderRadius: '10px',
    fontSize: '0.9rem', color: '#333333', outline: 'none',
    background: 'white', boxSizing: 'border-box',
  },
  textarea: {
    width: '100%', padding: '0.7rem 0.875rem',
    border: '1.5px solid #e5e7eb', borderRadius: '10px',
    fontSize: '0.9rem', color: '#333333', outline: 'none',
    resize: 'vertical', boxSizing: 'border-box', fontFamily: 'inherit',
  },
  btnPrimary: {
    background: '#333333', color: '#e4f816', border: 'none',
    borderRadius: '12px', padding: '0.75rem 1.5rem',
    fontSize: '0.9rem', fontWeight: '700', cursor: 'pointer', flex: 1,
  },
  btnSecondary: {
    background: 'white', color: '#374151',
    border: '1.5px solid #e5e7eb', borderRadius: '12px',
    padding: '0.75rem 1.5rem', fontSize: '0.9rem',
    fontWeight: '600', cursor: 'pointer',
  },
  successCard: {
    background: 'white', borderRadius: '20px', padding: '3rem 2rem',
    textAlign: 'center', boxShadow: '0 4px 24px rgba(0,0,0,0.08)',
    maxWidth: '400px', margin: '4rem auto',
  },
  successIcon: {
    width: '56px', height: '56px', borderRadius: '50%',
    background: '#e4f816', color: '#333333',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: '1.5rem', fontWeight: '900', margin: '0 auto 1rem',
  },
  successTitle: { fontSize: '1.25rem', fontWeight: '800', color: '#333333', margin: '0 0 0.5rem' },
  successSub: { color: '#6b7280', marginBottom: '1.5rem' },
}
