import { supabase } from '../supabase'
import { isoLocal, joursEntre } from './dates'
import { enLots, toutesLesLignes } from './toutesLesLignes'

// Charge d'entraînement d'un client, semaine par semaine, rangée par DATE réelle.
// Charge = somme des RPE de séance (la durée n'est pas enregistrée).
// - ACWR — Gabbett (2016) : 7 derniers jours / moyenne des 4 dernières semaines
// - Monotonie et strain — Foster (1998)

const nombre = v => parseFloat(String(v ?? '').replace(',', '.')) || 0
const plusJours = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return isoLocal(d) }
const lundiDe = v => { const d = new Date(v); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return isoLocal(d) }
const virgule = v => String(v).replace('.', ',')

// Calcul pur (testable sans réseau)
export function calculerCharge({ progs, seances, rpes, exercices, series, wellness }) {
  const progDe = Object.fromEntries(progs.map(p => [p.id, p]))
  const progDeSeance = Object.fromEntries(seances.map(s => [s.id, s.programme_id]))
  const seanceDeExo = Object.fromEntries(exercices.map(e => [e.id, e.seance_id]))

  const tonnages = {}
  series.forEach(t => {
    const kg = nombre(t.poids) * nombre(t.reps_reelles)
    if (kg > 0) { const k = `${progDeSeance[seanceDeExo[t.exercice_id]]}_S${t.semaine}`; tonnages[k] = (tonnages[k] || 0) + kg }
  })

  const semaines = {}
  rpes.forEach(r => {
    const prog = progDe[progDeSeance[r.seance_id]]
    if (!prog || !(nombre(r.rpe_reel) > 0)) return
    const key = `${prog.id}_S${r.semaine}`
    const s = semaines[key] ||= { key, prog_nom: prog.nom, semaine: r.semaine, notes: [], saisie: null,
      debut: prog.date_debut ? plusJours(prog.date_debut.slice(0, 10), (r.semaine - 1) * 7) : null }
    s.notes.push(nombre(r.rpe_reel))
    if (r.created_at && (!s.saisie || r.created_at < s.saisie)) s.saisie = r.created_at
  })

  const lignes = Object.values(semaines).map(({ notes, saisie, ...s }) => {
    // Cycle sans date de début : la semaine où les notes ont été saisies
    const debut = s.debut || (saisie ? lundiDe(saisie) : null)
    const charge = notes.reduce((a, b) => a + b, 0)
    // Foster : 7 jours, les jours sans séance comptent pour 0
    const jours = [...notes, ...Array(Math.max(0, 7 - notes.length)).fill(0)]
    const moy = charge / jours.length
    const ecart = Math.sqrt(jours.reduce((a, v) => a + (v - moy) ** 2, 0) / jours.length)
    const monotonie = ecart > 0 ? moy / ecart : null
    const bilans = debut ? wellness.filter(w => w.date >= debut && w.date < plusJours(debut, 7)) : []
    const recup = bilans.map(w => [w.fatigue, w.douleurs].filter(Boolean)).filter(n => n.length).map(n => n.reduce((a, b) => a + b, 0) / n.length)
    return { ...s, debut, charge, nb_seances: notes.length, rpe_moy: charge / notes.length, monotonie,
      strain: monotonie == null ? null : charge * monotonie, tonnage: tonnages[s.key] || 0,
      wellnessScore: recup.length ? recup.reduce((a, b) => a + b, 0) / recup.length : null,
      enCours: !!debut && plusJours(debut, 6) >= isoLocal() }
  }).sort((a, b) => (a.debut || '').localeCompare(b.debut || '') || a.prog_nom.localeCompare(b.prog_nom) || a.semaine - b.semaine)

  const premiere = lignes.find(l => l.debut)?.debut
  // Total des n jours qui finissent avec la semaine `l` (les semaines vides comptent 0)
  const cumul = (l, champ, n) => lignes.reduce((t, x) => {
    if (!x.debut) return t
    const ecart = joursEntre(x.debut, l.debut)
    return ecart >= 0 && ecart < n ? t + x[champ] : t
  }, 0)
  // Le rapport n'a de sens qu'avec 4 semaines de recul
  const rapport = (l, champ) => {
    if (!l.debut || joursEntre(premiere, l.debut) < 21) return null
    const quatre = cumul(l, champ, 28) / 4
    const sept = cumul(l, champ, 7)
    return quatre > 0 && sept > 0 ? sept / quatre : null
  }
  lignes.forEach((l, i) => {
    l.acwr = rapport(l, 'charge')
    l.acwrTonnage = rapport(l, 'tonnage')
    // Strain : sans durée de séance, seule la comparaison à ses semaines d'avant a un sens
    const avant = lignes.slice(Math.max(0, i - 4), i).map(x => x.strain).filter(v => v != null)
    l.strainRelatif = l.strain != null && avant.length >= 2 ? l.strain / (avant.reduce((a, b) => a + b, 0) / avant.length) : null
    Object.assign(l, risque(l))
  })
  return lignes
}

function risque(l) {
  const signaux = []
  let points = 0
  const noter = (rouge, orange, texte) => { if (rouge || orange) { points += rouge ? 2 : 1; signaux.push(texte) } }
  noter(l.acwr > 1.5, l.acwr > 1.3, `hausse de charge (ACWR ${virgule(l.acwr?.toFixed(2))})`)
  noter(l.acwrTonnage > 1.5, l.acwrTonnage > 1.3, `hausse de tonnage (ACWR ${virgule(l.acwrTonnage?.toFixed(2))})`)
  noter(l.monotonie >= 2, l.monotonie >= 1.5, `semaine monotone (${virgule(l.monotonie?.toFixed(2))})`)
  const w = l.wellnessScore
  noter(w != null && w < 1.5, w != null && w < 2, `récupération basse (${virgule(w?.toFixed(1))}/4)`)
  return { signaux, risque: points >= 3 ? 'red' : points >= 1 ? 'orange' : 'green' }
}

export async function chargerCharge(clientId) {
  const { data: progs, error } = await supabase.from('programmes').select('id, nom, semaines, date_debut').eq('client_id', clientId)
  if (error) throw new Error(error.message)
  if (!progs?.length) return []
  const seances = await enLots('seances', 'id, programme_id', 'programme_id', progs.map(p => p.id))
  const idsSeances = seances.map(s => s.id)
  const [rpes, exercices, { data: wellness, error: e2 }] = await Promise.all([
    enLots('rpe_seances', 'id, seance_id, semaine, rpe_reel, created_at', 'seance_id', idsSeances, q => q.not('rpe_reel', 'is', null)),
    enLots('exercices', 'id, seance_id', 'seance_id', idsSeances),
    toutesLesLignes(() => supabase.from('wellness').select('id, date, fatigue, douleurs').eq('client_id', clientId).not('fatigue', 'is', null).order('id')),
  ])
  if (e2) throw new Error(e2.message)
  // Séries 1000 et plus : échauffement, hors tonnage
  const series = await enLots('serie_tracking', 'id, exercice_id, semaine, poids, reps_reelles', 'exercice_id', exercices.map(e => e.id), q => q.eq('is_done', true).lt('serie', 1000))
  return calculerCharge({ progs, seances, rpes, exercices, series, wellness })
}

// Rang de date d'une semaine de cycle, pour une courbe sur plusieurs cycles
export const debutSemaine = (prog, semaine) => prog?.date_debut ? plusJours(prog.date_debut.slice(0, 10), (semaine - 1) * 7) : null
