import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabase'
import { getCoachId, sendNotif } from '../notifs'
import BlessureButton from './BlessureButton'
import { isoLocal } from '../utils/dates'
import T from '../theme/tokens'

// ── Session-RPE différencié (échelle CR-10, 0-10) — 3 dimensions rugby ────────
const DIMS = [
  { key: 'rpe_cardio',  label: 'Cardio / souffle' },
  { key: 'rpe_jambes',  label: 'Jambes (musculaire)' },
  { key: 'rpe_contact', label: 'Contact / haut du corps' },
]

// Descripteurs CR-10 (ancrages)
const DESC = ['Repos', 'Très facile', 'Facile', 'Assez facile', 'Modéré',
  'Un peu dur', 'Dur', 'Très dur', 'Très très dur', 'Presque max', 'Maximal']

// Couleur du vert (facile) au rouge (maximal) selon la note 0-10
function noteColor(n) {
  if (n <= 2) return '#22c55e'
  if (n <= 4) return '#84cc16'
  if (n <= 6) return '#eab308'
  if (n <= 8) return '#f97316'
  return '#ef4444'
}

// Jauge glissante 0-10 — bien plus confortable au doigt que 11 boutons collés.
// Tant que le joueur n'y a pas touché, la valeur reste nulle (rien n'est
// pré-rempli à sa place) : le curseur est gris et la note affiche « – ».
export const RANGE_CSS = `
.rpe-range{
  -webkit-appearance:none; appearance:none;
  width:100%; height:12px; border-radius:999px; outline:none;
  margin:0; padding:0; cursor:pointer;
}
.rpe-range::-webkit-slider-thumb{
  -webkit-appearance:none; appearance:none;
  width:28px; height:28px; border-radius:50%;
  background:#fff; border:3.5px solid var(--rpe-c);
  box-shadow:0 1px 5px rgba(0,0,0,0.28); cursor:grab;
}
.rpe-range:active::-webkit-slider-thumb{ cursor:grabbing; }
.rpe-range::-moz-range-thumb{
  width:28px; height:28px; border-radius:50%;
  background:#fff; border:3.5px solid var(--rpe-c);
  box-shadow:0 1px 5px rgba(0,0,0,0.28); cursor:grab;
}
.rpe-range::-moz-range-track{ background:transparent; height:12px; }
.rpe-range:focus-visible{ outline:2px solid #141414; outline-offset:4px; }
`

export function Jauge({ value, onChange }) {
  const touched = value != null
  const pos = touched ? value : 5                    // position neutre au repos
  const col = touched ? noteColor(value) : '#cbd5e1'
  const pct = (pos / 10) * 100

  // Toute interaction valide une note — y compris un appui pile sur la position
  // actuelle du curseur, qui ne déclencherait aucun onChange.
  function commitOnTouch() { if (!touched) onChange(pos) }

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 9, marginBottom: 7 }}>
        <span style={{ fontFamily: T.font.display, fontVariantNumeric: 'tabular-nums', fontSize: 36, fontWeight: 700, color: touched ? T.color.ink : T.color.muted, lineHeight: 1, minWidth: 40 }}>
          {touched ? value : '–'}
        </span>
        <span style={{ fontSize: T.size.md, fontWeight: 600, color: touched ? T.color.ink : T.color.muted }}>
          {touched ? DESC[value] : 'Fais glisser pour noter'}
        </span>
      </div>

      <input
        type="range" min="0" max="10" step="1" value={pos}
        onChange={e => onChange(parseInt(e.target.value, 10))}
        onPointerDown={commitOnTouch}
        onKeyDown={commitOnTouch}
        className="rpe-range"
        aria-label="Note de 0 à 10"
        style={{
          '--rpe-c': col,
          background: `linear-gradient(90deg, ${col} 0%, ${col} ${pct}%, #e9ecef ${pct}%, #e9ecef 100%)`,
        }}
      />

      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 3 }}>
        {[0, 5, 10].map(n => (
          <span key={n} style={{ fontSize: T.size.xs, fontWeight: 600, color: T.color.muted }}>{n}</span>
        ))}
      </div>
    </div>
  )
}

// L'adversaire enregistré sur un match importé peut être notre propre équipe
// (équipe en rassemblement mal reconnue à l'import). On le recalcule depuis les
// matchs FFR du groupe : notre équipe est celle qui joue tous les matchs.
async function vraiAdversaire(ev) {
  const { data: ffr } = await supabase.from('matchs_ffr')
    .select('date_match, equipe_dom, equipe_ext, est_domicile').eq('groupe_id', ev.groupe_id)
  const m = (ffr || []).find(x => x.date_match === ev.date)
  if (!m) return ev.adversaire
  if (m.est_domicile === true) return m.equipe_ext
  if (m.est_domicile === false) return m.equipe_dom
  const compte = {}
  ffr.forEach(x => [x.equipe_dom, x.equipe_ext].forEach(n => { if (n) compte[n] = (compte[n] || 0) + 1 }))
  const notre = Object.keys(compte).sort((a, b) => compte[b] - compte[a])[0]
  return m.equipe_dom === notre ? m.equipe_ext : m.equipe_ext === notre ? m.equipe_dom : ev.adversaire
}

function RpeOverlay({ clientId, nomJoueur, evenement, onDone }) {
  const [vals, setVals]     = useState({ rpe_cardio: null, rpe_jambes: null, rpe_contact: null })
  const [commentaire, setCommentaire] = useState('')
  const [saving, setSaving] = useState(false)
  const [erreur, setErreur] = useState(null)
  const allFilled = DIMS.every(d => vals[d.key] != null)

  // Enregistre la note. En cas d'échec (connexion expirée, réseau faible), on
  // rafraîchit la session et on réessaie une fois. Renvoie true si c'est enregistré.
  async function enregistrer(ligne) {
    const envoyer = () => supabase.from('groupe_seance_rpe').upsert(ligne, { onConflict: 'evenement_id,client_id' })
    let { error } = await envoyer()
    if (error) {
      console.warn('[RpeGate] échec, nouvel essai :', error.message)
      await supabase.auth.refreshSession().catch(() => {})
      ;({ error } = await envoyer())
    }
    if (error) {
      console.error('[RpeGate] note non enregistrée :', error.message)
      setErreur('Ta note n\u2019a pas été enregistrée. Vérifie ta connexion et réessaie.')
      return false
    }
    return true
  }

  async function submit() {
    if (!allFilled || saving) return
    setSaving(true); setErreur(null)
    const ok = await enregistrer({
      evenement_id: evenement.id,
      client_id:    clientId,
      ...vals,
      absent:       false,
      commentaire:  commentaire.trim() || null,
    })
    setSaving(false)
    if (!ok) return
    notifierCoachRpe(false)
    onDone()
  }

  // Le joueur n'était pas là : on l'enregistre comme absent (RPE nuls) pour que
  // le coach le sache, plutôt que de laisser la séance « non répondue ».
  async function marquerAbsent() {
    if (saving) return
    setSaving(true); setErreur(null)
    const ok = await enregistrer({
      evenement_id: evenement.id,
      client_id:    clientId,
      rpe_cardio: null, rpe_jambes: null, rpe_contact: null,
      absent:       true,
      commentaire:  commentaire.trim() || null,
    })
    setSaving(false)
    if (!ok) return
    notifierCoachRpe(true)
    onDone()
  }

  async function notifierCoachRpe(absent) {
    try {
      // Nom chargé avec le joueur à l'ouverture du questionnaire : une seconde
      // requête ici renvoyait parfois une réponse vide (« undefined undefined »).
      const coachId = await getCoachId()
      const nomClient = nomJoueur || 'Un joueur'
      await sendNotif(coachId, {
        titre: absent ? `${nomClient} était absent` : `${nomClient} a noté ${isMatch ? 'un match' : 'un entraînement'}`,
        corps: absent
          ? `${nomEvenement} — signalé absent`
          : `${nomEvenement} — RPE renseigné`,
        type: absent ? 'rpe_absence' : 'rpe',
        lien: evenement.groupe_id ? `/groupe/${evenement.groupe_id}` : '/',
      })
    } catch (e) {
      console.warn('[notifierCoachRpe] échec :', e?.message)
    }
  }

  const isMatch = evenement.type === 'match'
  const nomEvenement = evenement.titre || (isMatch ? (evenement.adversaire ? `Match contre ${evenement.adversaire}` : 'Match') : 'Entraînement')
  const dateLabel = new Date(evenement.date + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <div style={W.overlay}>
      <style>{RANGE_CSS}</style>
      <div style={W.card}>
        <div style={{ textAlign: 'center', marginBottom: '1.25rem' }}>
          <p style={W.subtitle}>{isMatch ? "Intensité du match" : "Intensité de l'entraînement"}</p>
          <h2 style={W.title}>{nomEvenement}</h2>
          <p style={{ fontSize: T.size.md, color: T.color.muted, margin: '0.25rem 0 0', textTransform: 'capitalize' }}>{dateLabel}</p>
        </div>

        <p style={{ fontSize: T.size.md, color: T.color.muted, lineHeight: 1.5, margin: '0 0 1.25rem', textAlign: 'center' }}>
          Note ton effort ressenti de 0 (repos) à 10 (maximal) pour chaque dimension.
        </p>

        {DIMS.map(d => (
          <div key={d.key} style={{ marginBottom: '1.5rem' }}>
            <p style={W.qLabel}>{d.label}</p>
            <Jauge value={vals[d.key]} onChange={n => setVals(v => ({ ...v, [d.key]: n }))} />
          </div>
        ))}

        <div style={{ marginBottom: '1rem' }}>
          <p style={W.qLabel}>Commentaire <span style={{ fontWeight: 400, color: T.color.muted, fontSize: T.size.sm }}>(optionnel)</span></p>
          <textarea
            value={commentaire}
            onChange={e => setCommentaire(e.target.value)}
            placeholder="Une remarque sur la séance ? (facultatif)"
            rows={2}
            maxLength={400}
            style={{ width: '100%', boxSizing: 'border-box', padding: '0.6rem 0.75rem', border: `1.5px solid ${T.color.line}`, borderRadius: T.radius.control, fontSize: T.size.lg, fontFamily: 'inherit', lineHeight: 1.4, resize: 'vertical' }}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '1rem' }}>
          <BlessureButton clientId={clientId} compact visible />
        </div>

        {erreur && (
          <p role="alert" style={{ margin: '0 0 0.75rem', padding: '0.6rem 0.75rem', borderRadius: T.radius.control, background: '#fef2f2', color: T.color.danger, fontSize: T.size.md, fontWeight: 600, lineHeight: 1.4, textAlign: 'center' }}>
            {erreur}
          </p>
        )}
        <button onClick={submit} disabled={!allFilled || saving}
          style={{ ...W.submitBtn, background: allFilled ? T.color.ink : T.color.soft, color: allFilled ? T.color.signal : T.color.muted, cursor: allFilled ? 'pointer' : 'default' }}>
          {saving ? 'Envoi...' : 'Valider ma note'}
        </button>
        <button onClick={marquerAbsent} disabled={saving}
          style={{ ...T.btnSecondary, marginTop: '0.6rem', color: T.color.ink, fontSize: T.size.md }}>
          {isMatch ? "Je n'ai pas joué ce match" : "Je n'étais pas à cet entraînement"}
        </button>
      </div>
    </div>
  )
}

const W = {
  overlay:   { position: 'fixed', inset: 0, background: 'rgb(20 20 20 / .88)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', fontFamily: T.font.body },
  card:      { background: T.color.card, borderRadius: T.radius.card, padding: '1.5rem 1.25rem', width: '100%', maxWidth: 400, maxHeight: 'calc(100dvh - 2rem)', overflowY: 'auto', boxSizing: 'border-box', color: T.color.ink },
  subtitle:  { fontSize: T.size.sm, fontWeight: 600, color: T.color.muted, margin: '0 0 0.3rem' },
  title:     { fontFamily: T.font.display, fontSize: T.size.xxl, fontWeight: 700, lineHeight: 1.15, color: T.color.ink, margin: 0 },
  qLabel:    { fontSize: T.size.base, fontWeight: 600, color: T.color.ink, margin: '0 0 0.5rem' },
  submitBtn: { ...T.btnPrimary, marginTop: '0.5rem' },
}

export default function RpeGate({ children }) {
  const [show, setShow]       = useState(false)
  const [clientId, setClientId] = useState(null)
  const [nomJoueur, setNomJoueur] = useState('')
  const [evenement, setEvenement] = useState(null)
  const [lsKey, setLsKey]     = useState(null)

  useEffect(() => {
    async function check() {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session?.user) return
        const userId = session.user.id

        // Throttle : le gate est monté à chaque navigation — on ne refait la
        // vérification (4-5 requêtes) qu'au plus toutes les 5 min par session
        // d'app. Une ouverture fraîche de l'app vérifie toujours (sessionStorage).
        const throttleKey = `rpe_check_${userId}`
        const last = parseInt(sessionStorage.getItem(throttleKey) || '0')
        if (Date.now() - last < 5 * 60 * 1000) return
        sessionStorage.setItem(throttleKey, String(Date.now()))

        // Lookup client (le coach n'est pas dans clients → pas de gate)
        let { data: client } = await supabase.from('clients').select('id, prenom, nom, created_at').eq('user_id', userId).maybeSingle()
        if (!client && session.user.email) {
          const res = await supabase.from('clients').select('id, prenom, nom, created_at').eq('email', session.user.email).maybeSingle()
          client = res.data
        }
        if (!client) return

        // Groupes du joueur
        const { data: membres } = await supabase.from('groupe_membres').select('groupe_id').eq('client_id', client.id)
        const groupeIds = (membres || []).map(m => m.groupe_id)
        if (!groupeIds.length) return

        // Séances terrain récentes (3 derniers jours), passées ou du jour
        const today = isoLocal()
        const from3 = isoLocal(new Date(Date.now() - 3 * 86400000))
        const { data: evsBruts } = await supabase
          .from('groupe_evenements')
          .select('id, titre, date, type, heure, duree_min, groupe_id, adversaire')
          .in('groupe_id', groupeIds)
          .in('type', ['entrainement', 'match'])
          .gte('date', from3).lte('date', today)
          .order('date', { ascending: false })
        if (!evsBruts?.length) return

        // On ne demande sa note qu'à partir de 20h le jour même de l'entraînement
        // (peu importe l'heure réelle de la séance) : sinon le joueur pouvait
        // noter le matin un entraînement prévu le soir.
        const arrivee = client.created_at ? isoLocal(new Date(client.created_at)) : ''
        const evs = evsBruts.filter(ev => {
          if (ev.date < arrivee) return false        // séance d'avant son inscription
          if (ev.date < today) return true          // jour passé : déjà ouverte
          const seuil = new Date(); seuil.setHours(20, 0, 0, 0)
          return Date.now() >= seuil.getTime()       // jour même : ouverte à partir de 20h
        })
        if (!evs.length) return

        // Déjà notées par ce joueur ?
        const { data: notes } = await supabase
          .from('groupe_seance_rpe').select('evenement_id').eq('client_id', client.id)
          .in('evenement_id', evs.map(e => e.id))
        const notedIds = new Set((notes || []).map(n => n.evenement_id))

        // Première séance non notée et non reportée aujourd'hui
        for (const ev of evs) {
          if (notedIds.has(ev.id)) continue
          const key = `rpe_shown_${userId}_${ev.id}_${today}`
          if (localStorage.getItem(key)) continue
          setLsKey(key)
          setClientId(client.id)
          setNomJoueur([client.prenom, client.nom].filter(Boolean).join(' '))
          setEvenement(ev.type === 'match' ? { ...ev, adversaire: await vraiAdversaire(ev) } : ev)
          setShow(true)
          return
        }
      } catch (e) {
        console.error('[RpeGate]', e)
      }
    }
    check()
  }, [])

  function handleDone() {
    if (lsKey) localStorage.setItem(lsKey, '1')
    setShow(false)
  }

  return (
    <>
      {children}
      {show && clientId && evenement && createPortal(
        <RpeOverlay clientId={clientId} nomJoueur={nomJoueur} evenement={evenement} onDone={handleDone} />,
        document.body
      )}
    </>
  )
}
