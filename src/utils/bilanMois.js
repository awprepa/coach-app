import { supabase } from '../supabase'
import { isoLocal } from './dates'
import { toutesLesLignes } from './toutesLesLignes'

// Bilan du mois d'un joueur, calculé à partir des données déjà dans l'appli.
// Une semaine de programme appartient au mois qui contient son jeudi
// (une semaine à cheval sur deux mois compte pour un seul mois).

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
export const nomMois = m => MOIS[m]

const ajouterJours = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return isoLocal(d) }
const moisDe = iso => iso.slice(0, 7)
const cleMois = (a, m) => `${a}-${String(m + 1).padStart(2, '0')}`
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0 }
const moyenne = arr => arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : null

// Mois précédent d'un couple (année, mois 0-11)
export function moisPrecedent(a, m) { return m === 0 ? [a - 1, 11] : [a, m - 1] }

// Bilan affiché par défaut : celui du mois précédent
export function moisParDefaut() {
  const d = new Date()
  return moisPrecedent(d.getFullYear(), d.getMonth())
}
// Mémorise sur le téléphone que le bilan a été ouvert (retire le badge « Nouveau »)
export const cleBilanVu = (a, m) => `bilan_vu_${a}-${String(m + 1).padStart(2, '0')}`

// Semaines de programme (toutes les séances prévues) rangées par mois
function semainesDuMois(progs, nbSeances, cle, aujourdhui) {
  const out = []
  progs.forEach(p => {
    if (!p.date_debut) return
    for (let w = 1; w <= (p.semaines || 0); w++) {
      const debut = ajouterJours(p.date_debut, (w - 1) * 7)
      if (moisDe(ajouterJours(debut, 3)) !== cle || debut > aujourdhui) continue
      out.push({ progId: p.id, semaine: w, debut, prevu: nbSeances[p.id] || 0 })
    }
  })
  return out.filter(s => s.prevu > 0).sort((a, b) => a.debut.localeCompare(b.debut))
}

export async function chargerBilan(clientId, annee, mois) {
  const aujourdhui = isoLocal()
  const cle = cleMois(annee, mois)
  const [ap, mp] = moisPrecedent(annee, mois)
  const clePrec = cleMois(ap, mp)
  const debutMois = `${cle}-01`
  const debutPrec = `${clePrec}-01`
  const finMois = isoLocal(new Date(annee, mois + 1, 0))

  const { data: progs } = await supabase.from('programmes').select('id, semaines, date_debut').eq('client_id', clientId)
  const progIds = (progs || []).map(p => p.id)
  const { data: seances } = progIds.length
    ? await supabase.from('seances').select('id, programme_id').in('programme_id', progIds)
    : { data: [] }
  const seanceIds = (seances || []).map(s => s.id)
  const progDeSeance = Object.fromEntries((seances || []).map(s => [s.id, s.programme_id]))
  const nbSeances = {}
  ;(seances || []).forEach(s => { nbSeances[s.programme_id] = (nbSeances[s.programme_id] || 0) + 1 })

  const semMois = semainesDuMois(progs || [], nbSeances, cle, aujourdhui)
  const semPrec = semainesDuMois(progs || [], nbSeances, clePrec, aujourdhui)
  const debutSem = {} // `${progId}|${semaine}` -> date de début
  ;(progs || []).forEach(p => {
    if (!p.date_debut) return
    for (let w = 1; w <= (p.semaines || 0); w++) debutSem[`${p.id}|${w}`] = ajouterJours(p.date_debut, (w - 1) * 7)
  })

  const [exosRes, rpeRes, wellRes, repasRes, objRes] = await Promise.all([
    seanceIds.length ? supabase.from('exercices').select('id, nom, seance_id, bibliotheque_id, bibliotheque_exercices(image_url)').in('seance_id', seanceIds) : { data: [] },
    seanceIds.length ? supabase.from('rpe_seances').select('seance_id, semaine, rpe_cible, rpe_reel').in('seance_id', seanceIds) : { data: [] },
    supabase.from('wellness').select('date, sommeil, fatigue, douleurs, stress, poids').eq('client_id', clientId).lte('date', finMois).order('date'),
    supabase.from('nutrition_meals').select('date, prot_g').eq('client_id', clientId).gte('date', debutMois).lte('date', finMois),
    supabase.from('nutrition_goals').select('prot_g, active_from, active_to').eq('client_id', clientId).order('active_from', { ascending: false }),
  ])
  const exos = exosRes.data || []
  const exoParId = Object.fromEntries(exos.map(e => [e.id, e]))
  const exoIds = exos.map(e => e.id)

  // Séries faites (hors échauffement : serie < 1000), par paquets pour garder des URL courtes,
  // et lues jusqu'au bout (la base coupe à 1000 lignes par requête)
  let series = []
  for (let i = 0; i < exoIds.length; i += 150) {
    const paquet = exoIds.slice(i, i + 150)
    const { data } = await toutesLesLignes(() => supabase.from('serie_tracking')
      .select('id, exercice_id, semaine, poids, reps_reelles, valide, is_done')
      .in('exercice_id', paquet).lt('serie', 1000).order('id'))
    series = series.concat((data || []).filter(s => s.is_done || s.valide))
  }

  // ── Régularité : séances faites / séances prévues par le programme ──
  const faites = {} // `${progId}|${semaine}` -> Set(seanceId)
  const marquer = (seanceId, semaine) => {
    const k = `${progDeSeance[seanceId]}|${semaine}`
    ;(faites[k] = faites[k] || new Set()).add(seanceId)
  }
  series.forEach(s => { const e = exoParId[s.exercice_id]; if (e && s.semaine != null) marquer(e.seance_id, s.semaine) })
  ;(rpeRes.data || []).forEach(r => { if (r.rpe_reel != null) marquer(r.seance_id, r.semaine) })
  const regul = sem => sem.map(s => ({ ...s, label: `S${s.semaine}`, fait: Math.min(s.prevu, faites[`${s.progId}|${s.semaine}`]?.size || 0) }))
  const semaines = regul(semMois)
  const semainesPrec = regul(semPrec)
  const total = l => l.reduce((a, s) => ({ fait: a.fait + s.fait, prevu: a.prevu + s.prevu }), { fait: 0, prevu: 0 })
  const seancesMois = total(semaines)
  const seancesPrec = total(semainesPrec)

  // ── Charge : tonnage par semaine (poids × reps des séries faites) ──
  const tonnageSem = {}
  series.forEach(s => {
    const e = exoParId[s.exercice_id]; if (!e) return
    const k = `${progDeSeance[e.seance_id]}|${s.semaine}`
    tonnageSem[k] = (tonnageSem[k] || 0) + num(s.poids) * (s.reps_reelles || 0)
  })
  const tonnage = semaines.map(s => ({ label: s.label, kg: tonnageSem[`${s.progId}|${s.semaine}`] || 0 }))
  const tonnageMois = tonnage.reduce((a, t) => a + t.kg, 0)
  const tonnagePrec = semainesPrec.reduce((a, s) => a + (tonnageSem[`${s.progId}|${s.semaine}`] || 0), 0)
  const evolTonnage = tonnagePrec > 0 && tonnageMois > 0 ? Math.round((tonnageMois - tonnagePrec) / tonnagePrec * 100) : null

  const clesMois = new Set(semaines.map(s => `${s.progId}|${s.semaine}`))
  const rpeMois = (rpeRes.data || []).filter(r => clesMois.has(`${progDeSeance[r.seance_id]}|${r.semaine}`))
  const rpeReel = moyenne(rpeMois.filter(r => r.rpe_reel != null).map(r => num(r.rpe_reel)))
  const rpeCible = moyenne(rpeMois.filter(r => r.rpe_cible != null).map(r => num(r.rpe_cible)))

  // ── Records : meilleure série du mois (poids, puis répétitions) au-dessus de tout ce qui a été fait avant.
  // Record = plus lourd qu'avant, ou même poids avec plus de répétitions.
  // Un même exercice est reconnu d'un cycle à l'autre par la bibliothèque, sinon par son nom.
  const mieux = (a, b) => !b || a.poids > b.poids || (a.poids === b.poids && a.reps > b.reps)
  const parExo = {}
  series.forEach(s => {
    const e = exoParId[s.exercice_id]; const poids = num(s.poids); const reps = s.reps_reelles || 0
    if (!e || poids <= 0 || reps <= 0 || s.semaine == null) return
    const k = `${progDeSeance[e.seance_id]}|${s.semaine}`
    const debut = debutSem[k]; if (!debut) return
    const nom = (e.nom || '').trim()
    const cle = e.bibliotheque_id || nom.toLowerCase()
    const r = parExo[cle] = parExo[cle] || { nom, image: null, mois: null, avant: null }
    if (!r.image && e.bibliotheque_exercices?.image_url) r.image = e.bibliotheque_exercices.image_url
    const serie = { poids, reps, debut }
    if (clesMois.has(k)) { if (mieux(serie, r.mois)) r.mois = serie }
    else if (debut < (semaines[0]?.debut || debutMois)) {
      // Avant : meilleure charge, et meilleur nombre de reps fait à cette charge
      if (!r.avant || poids > r.avant.poids) r.avant = { ...serie }
      else if (poids === r.avant.poids && reps > r.avant.reps) r.avant = { ...serie }
    }
  })
  const records = Object.values(parExo)
    .filter(r => r.mois && r.avant && mieux(r.mois, r.avant) && !(r.mois.poids < r.avant.poids))
    .map(r => ({
      nom: r.nom, image: r.image, mois: r.mois, avant: r.avant,
      gainKg: r.mois.poids - r.avant.poids,
      gainReps: r.mois.poids === r.avant.poids ? r.mois.reps - r.avant.reps : 0,
      avantMois: nomMois(new Date(r.avant.debut + 'T00:00:00').getMonth()),
    }))
    .sort((a, b) => b.gainKg / b.avant.poids - a.gainKg / a.avant.poids || b.gainReps - a.gainReps)

  // ── Forme : questionnaire du matin (notes de 1 à 4, 4 = mieux) ──
  const well = wellRes.data || []
  const wellMois = well.filter(w => moisDe(w.date) === cle && (w.sommeil || w.fatigue || w.douleurs || w.stress))
  const wellPrec = well.filter(w => moisDe(w.date) === clePrec && (w.sommeil || w.fatigue || w.douleurs || w.stress))
  const forme = [['sommeil', 'Sommeil'], ['fatigue', 'Fatigue'], ['douleurs', 'Douleurs'], ['stress', 'Stress']].map(([k, nom]) => {
    const v = moyenne(wellMois.map(w => w[k]).filter(Boolean))
    const p = moyenne(wellPrec.map(w => w[k]).filter(Boolean))
    return { cle: k, nom, val: v, diff: v != null && p != null ? v - p : null }
  }).filter(f => f.val != null)

  // ── Poids : dernier poids du mois, comparé au dernier d'avant (sinon au premier du mois) ──
  const pesees = well.filter(w => w.poids != null)
  const peseesMois = pesees.filter(w => moisDe(w.date) === cle)
  let poids = null
  if (peseesMois.length) {
    const dernier = peseesMois[peseesMois.length - 1].poids
    const avant = pesees.filter(w => w.date < debutMois).pop()?.poids ?? (peseesMois.length > 1 ? peseesMois[0].poids : null)
    poids = { kg: dernier, diff: avant != null ? dernier - avant : null }
  }

  // ── Nutrition : jours avec repas saisis, jours où l'objectif protéines est atteint ──
  const protJour = {}
  ;(repasRes.data || []).forEach(r => { protJour[r.date] = (protJour[r.date] || 0) + num(r.prot_g) })
  const joursRepas = Object.keys(protJour).length
  const objectif = (objRes.data || []).find(g => (!g.active_from || g.active_from <= finMois) && (!g.active_to || g.active_to >= debutMois))
  const protCible = num(objectif?.prot_g)
  const joursProt = protCible > 0 ? Object.values(protJour).filter(p => p >= protCible).length : null

  return {
    annee, mois, nomMois: nomMois(mois), nomMoisPrec: nomMois(mp),
    semaines, seancesMois, seancesPrec,
    tonnage, tonnageMois, evolTonnage, rpeReel, rpeCible,
    records,
    forme, nbQuestionnaires: wellMois.length, formeCompare: wellPrec.length > 0,
    poids, joursRepas, joursProt,
    debutMois, finMois,
  }
}

// Matchs du mois de l'équipe du joueur (club ou lien perso) et sa place au classement
export async function chargerTerrain(clientId, debutMois, finMois) {
  const { data: membres } = await supabase.from('groupe_membres').select('groupe_id').eq('client_id', clientId)
  const gIds = (membres || []).map(m => m.groupe_id)
  const { data: gs } = gIds.length
    ? await supabase.from('groupes').select('id, monclubhouse_competition').in('id', gIds).not('monclubhouse_url', 'is', null)
    : { data: [] }
  const [colonne, id, compPrincipale] = gs?.length ? ['groupe_id', gs[0].id, gs[0].monclubhouse_competition] : ['client_id', clientId, null]
  const [{ data: m }, { data: c }] = await Promise.all([
    supabase.from('matchs_ffr').select('date_match, equipe_dom, equipe_ext, score_dom, score_ext, est_domicile').eq(colonne, id).order('date_match'),
    supabase.from('classements_ffr').select('position, equipe, competition, competition_label').eq(colonne, id),
  ])
  const tous = m || []
  const matchs = tous
    .filter(x => x.date_match >= debutMois && x.date_match <= finMois && x.score_dom != null && x.est_domicile != null)
    .map(x => {
      const nous = x.est_domicile ? x.score_dom : x.score_ext
      const eux = x.est_domicile ? x.score_ext : x.score_dom
      return {
        res: nous > eux ? 'V' : nous < eux ? 'D' : 'N',
        date: x.date_match, nous, eux, domicile: x.est_domicile,
        adversaire: x.est_domicile ? x.equipe_ext : x.equipe_dom,
      }
    })
  if (!matchs.length) return null
  // Notre nom d'équipe : celui qui revient le plus dans nos matchs
  const noms = tous.map(x => x.est_domicile === true ? x.equipe_dom : x.est_domicile === false ? x.equipe_ext : null).filter(Boolean)
  const notre = noms.sort((a, b) => noms.filter(v => v === b).length - noms.filter(v => v === a).length)[0]
  const lignes = (c || []).filter(r => notre && r.equipe.toLowerCase() === notre.toLowerCase())
  const ligne = lignes.find(r => (r.competition || null) === (compPrincipale || null)) || lignes[0]
  return {
    matchs,
    victoires: matchs.filter(x => x.res === 'V').length,
    classement: ligne ? { label: ligne.competition_label || 'Classement', position: Number(ligne.position) } : null,
  }
}
