import Icon from '../components/Icon'
import useOngletUrl from '../hooks/useOngletUrl'
import { useEffect, useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import Calendrier from '../components/Calendrier'
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import { ChargePanel } from './ChargeEntrainement'
import BilanClient from '../components/BilanClient'
import EvolutionPhotosCoach from '../components/EvolutionPhotosCoach'
import AdherenceSemaines from '../components/AdherenceSemaines'
import { MUSCLES } from '../data/muscleData'
import EnvoyerContratModal from '../components/EnvoyerContratModal'
import ModifierClientModal from '../components/ModifierClientModal'
import NotesSeancesClient from '../components/NotesSeancesClient'
import TestsClientPanel from '../components/TestsClientPanel'
import ClientListSidebar from '../components/ClientListSidebar'
import BlessureClient from '../components/BlessureClient'
import { supprimerClientDefinitivement } from '../components/MenuClient'
import { confirmer, demander, informer, prevenir } from '../components/Dialogue'
import { sendNotif } from '../notifs'
import { isoLocal, jourLocal, joursEntre, semaineDepuis } from '../utils/dates'
import { inviterClient } from '../utils/inviterClient'
import { lireSeancesProgramme, remplirNouveauProgramme } from '../utils/cyclesModeles'
import { enLots, toutesLesLignes } from '../utils/toutesLesLignes'
import { debutSemaine } from '../utils/charge'
import { bilanRempli, moyenneWellness } from '../utils/wellness'


const OFFRES = {
  gratuit:             { label: 'Gratuit',         bg: '#f0fdf4', color: '#15803d' },
  essai:               { label: 'Essai',  bg: '#fff7ed', color: '#c2410c' },
  preparation_physique:{ label: 'Prépa physique',  bg: '#eff6ff', color: '#1d4ed8' },
  coaching:            { label: 'Coaching',        bg: '#f5f3ff', color: '#6d28d9' },
  club:                { label: 'Club',            bg: '#f0fdf4', color: '#15803d' },
}
function offreLabel(offre) { return OFFRES[offre]?.label || offre }
function offreBadge(offre) { const o = OFFRES[offre]; return o ? { background: o.bg, color: o.color } : {} }

function getAvatar(prenom, nom) {
  const initiales = `${prenom?.[0] || ''}${nom?.[0] || ''}`.toUpperCase()
  const palettes = [
    { bg: '#dbeafe', text: '#1d4ed8' }, { bg: '#dcfce7', text: '#15803d' },
    { bg: '#fef9c3', text: '#a16207' }, { bg: '#fce7f3', text: '#9d174d' },
    { bg: '#ede9fe', text: '#6d28d9' }, { bg: '#ffedd5', text: '#c2410c' },
  ]
  const idx = ((prenom?.charCodeAt(0) || 0) + (nom?.charCodeAt(0) || 0)) % palettes.length
  return { initiales, ...palettes[idx] }
}

function isCycleTermine(prog) {
  if (!prog.date_debut) return false
  const fin = new Date(prog.date_debut + 'T00:00:00')
  fin.setDate(fin.getDate() + prog.semaines * 7)
  return fin < new Date()
}

// Dernier jour d'un cycle, exclu (AAAA-MM-JJ)
function finCycle(prog) {
  const fin = new Date(prog.date_debut + 'T00:00:00')
  fin.setDate(fin.getDate() + prog.semaines * 7)
  return isoLocal(fin)
}
// Cycles en cours d'abord, puis à venir (le plus proche d'abord), sans date, terminés
function rangerCycles(programmes) {
  const auj = isoLocal()
  const dates = programmes.filter(p => p.date_debut)
  const parDebut = (a, b) => a.date_debut.localeCompare(b.date_debut)
  return {
    enCours: dates.filter(p => p.date_debut <= auj && !isCycleTermine(p)).sort((a, b) => parDebut(b, a)),
    aVenir: dates.filter(p => p.date_debut > auj).sort(parDebut),
    sansDate: programmes.filter(p => !p.date_debut),
    termines: dates.filter(isCycleTermine).sort((a, b) => parDebut(b, a)),
  }
}
const jourMois = iso => new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })
const virgule = v => String(v ?? '').replace('.', ',')
const NOMS_EVENEMENT = { match: 'Match', muscu: 'Musculation', entrainement: 'Entraînement', collectif: 'Collectif', vitesse: 'Vitesse', recup: 'Récupération', test: 'Tests', competition: 'Compétition' }
const RANG_VIDE = { exercice_nom: '', bronze: '', argent: '', or: '', platine: '', diamant: '', champion: '' }

const INDICATORS = [
  { key: 'sommeil',  label: 'Sommeil' },
  { key: 'fatigue',  label: 'Fatigue' },
  { key: 'douleurs', label: 'Douleurs' },
  { key: 'stress',   label: 'Stress' },
]

const MEAL_LABELS = {
  petit_dej: 'Petit-déj', dejeuner: 'Déjeuner', collation: 'Collation',
  diner: 'Dîner', collation_2: 'Collation 2',
}
const TYPE_JOUR_CONFIG = {
  standard:     { label: 'Standard',     color: '#374151' },
  entrainement: { label: 'Entraînement', color: '#1d4ed8' },
  repos:        { label: 'Repos',        color: '#16a34a' },
  competition:  { label: 'Compétition',  color: '#dc2626' },
  custom:       { label: 'Personnalisé', color: '#7c3aed' },
}
function jourMacros(jour) {
  const meals = jour.nutrition_plan_meals || []
  return meals.reduce((acc, m) => ({
    kcal: acc.kcal + (m.kcal || 0),
    prot: acc.prot + (Number(m.prot_g) || 0),
    carbs: acc.carbs + (Number(m.carbs_g) || 0),
    fat: acc.fat + (Number(m.fat_g) || 0),
  }), { kcal: 0, prot: 0, carbs: 0, fat: 0 })
}

function scoreColor(v) {
  if (!v) return '#e5e7eb'
  if (v <= 1) return '#ef4444'
  if (v <= 2) return '#f97316'
  if (v <= 3) return '#eab308'
  return '#22c55e'
}

function scoreLabel(key, v) {
  const labels = {
    sommeil:  ['', 'Très mauvais', 'Mauvais', 'Bien', 'Excellent'],
    fatigue:  ['', 'Épuisé', 'Fatigué', 'En forme', 'Top'],
    douleurs: ['', 'Intense', 'Présentes', 'Légères', 'Aucune'],
    stress:   ['', 'Très stressé', 'Stressé', 'Calme', 'Très calme'],
  }
  return labels[key]?.[v] || v
}

export default function FicheClient() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [client, setClient] = useState(null)
  const [dansGroupe, setDansGroupe] = useState(false) // joueur de groupe → peut être mis en favori
  const [programmes, setCycles] = useState([])
  const [loading, setLoading] = useState(true)
  const [editMode, setEditMode] = useState(false)
  const [listCollapsed, setListCollapsed] = useState(false)
  const [listPeek, setListPeek] = useState(false) // liste repliée, ouverte par-dessus au survol du bord gauche
  const [categories, setCategories] = useState([])
  const [seances, setSeances] = useState([])
  const [wellness, setWellness] = useState([])
  const [showAllWellness, setShowAllWellness] = useState(false)
  const [activeTab, setActiveTab] = useOngletUrl('onglet', 'suivi') // 'suivi' | 'perf' | 'nutrition' (gardé dans l'adresse)
  const clientPrecedent = useRef(id)
  const [conditionsData, setConditionsData] = useState(null)
  const [contrats, setContrats] = useState([])
  const [showContratModal, setShowContratModal] = useState(null) // null|'envoyer'|contrat sélectionné
  const [progression, setProgression] = useState([]) // charges max par exercice/semaine
  const [selectedExo, setSelectedExo] = useState(null)
  const [customRanks, setCustomRanks] = useState([])
  const [showRankForm, setShowRankForm] = useState(false)
  const [rankForm, setRankForm] = useState(RANG_VIDE)
  const [savingRank, setSavingRank] = useState(false)
  const [erreurRang, setErreurRang] = useState('')
  const [dupliquerLoading, setDupliquerLoading] = useState(null)
  const [nutritionPlan, setNutritionPlan]     = useState(null)  // null=pas chargé, false=aucun plan actif
  const [nutritionAdher, setNutritionAdher]   = useState([])   // 7 derniers jours
  const [nutritionProfile, setNutritionProfile] = useState(null)
  const [historiqueNutri, setHistoriqueNutri] = useState(false) // fenêtre d'adhérence par semaine
  const [seancesClient, setSeancesClient] = useState([])
  const [showAllSeancesClient, setShowAllSeancesClient] = useState(false)
  const [notesCoach, setNotesCoach] = useState('')
  const [notesOuvertes, setNotesOuvertes] = useState(false) // fermées par défaut : rien d'affiché si l'écran est filmé
  const [notesEtat, setNotesEtat] = useState('') // '' | 'modifie' | 'ok' | 'erreur'
  const minuteurNotes = useRef(null)
  const [listeVersion, setListeVersion] = useState(0) // recharge la liste de gauche après un changement dans la fiche
  const [courbeWellness, setCourbeWellness] = useState('') // '' = tableau | 'moyenne' | 'poids'
  const [notesSavedAt, setNotesSavedAt] = useState(null)
  const [nextEvent, setNextEvent] = useState(null)
  const [weekEventsCount, setWeekEventsCount] = useState(0)
  // Une réponse lente ne doit jamais s'afficher chez le client ouvert ensuite
  const idCourant = useRef(id)
  idCourant.current = id
  const perime = () => idCourant.current !== id

  useEffect(() => {
    if (!id) { setLoading(false); return }
    setLoading(true)
    // Remet à zéro tout ce qui est spécifique à l'onglet Entraînement/Nutrition
    // du client précédent — sinon en changeant de client depuis la liste on
    // pouvait un instant voir les données (progression, plan nutrition...) de
    // l'ancien client avant qu'elles se rechargent.
    // Onglet : seulement quand on passe d'un client à un autre (pas au rechargement de la page)
    if (clientPrecedent.current !== id) { setActiveTab('suivi'); clientPrecedent.current = id }
    setProgression([]); setSelectedExo(null)
    setNutritionPlan(null); setNutritionAdher([]); setNutritionProfile(null)
    setShowAllWellness(false); setShowAllSeancesClient(false)
    setNextEvent(null); setWeekEventsCount(0)
    setCycles([]); setSeances([]); setWellness([]); setSeancesClient([]); setContrats([]); setConditionsData(null)
    setCustomRanks([]); setShowRankForm(false); setRankForm(RANG_VIDE)
    setNotesEtat(''); setNotesSavedAt(null); setCourbeWellness('')
    setEditMode(false)
    fetchClient(); fetchCycles(); fetchCategories(); fetchWellness(); fetchSeancesClient(); fetchContrat(); fetchProchaineSeance()
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Données propres à un onglet : chargées dès qu'il est affiché (clic,
  // rechargement de la page ou retour arrière)
  useEffect(() => {
    if (!id) return
    if (activeTab === 'perf') { fetchProgression(); fetchCustomRanks() }
    if (activeTab === 'nutrition') fetchNutrition()
  }, [id, activeTab]) // eslint-disable-line react-hooks/exhaustive-deps

  async function fetchContrat() {
    const [{ data: conditions }, { data: contratsData }] = await Promise.all([
      supabase.from('contrat_conditions_acceptees')
        .select('version, date_acceptation')
        .eq('client_id', id).order('date_acceptation', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('contrats')
        .select('*').eq('client_id', id).order('date_envoi', { ascending: false }),
    ])
    if (perime()) return
    setConditionsData(conditions || null)
    setContrats(contratsData || [])
  }

  async function telechargerContratPdf(pdfPath) {
    const { data, error } = await supabase.storage.from('contrats-pdf').createSignedUrl(pdfPath, 60)
    if (error || !data?.signedUrl) { prevenir('Impossible d\u2019ouvrir ce PDF. Réessaie.'); return }
    window.open(data.signedUrl, '_blank')
  }

  async function fetchCategories() {
    const { data } = await supabase.from('categories').select('*').order('created_at')
    setCategories(data || [])
  }

  async function fetchWellness() {
    const { data } = await toutesLesLignes(() => supabase.from('wellness')
      .select('*').eq('client_id', id).order('date', { ascending: false }).order('id'))
    if (!perime()) setWellness(data || [])
  }

  // Enregistrées une seconde après la dernière frappe, et en quittant le champ
  function ecrireNotes(val) {
    setNotesCoach(val)
    setNotesEtat('modifie')
    clearTimeout(minuteurNotes.current)
    minuteurNotes.current = setTimeout(() => sauvegarderNotesCoach(val), 1000)
  }
  async function sauvegarderNotesCoach(val) {
    clearTimeout(minuteurNotes.current)
    minuteurNotes.current = null
    const { error } = await supabase.from('clients').update({ notes_coach: val || null }).eq('id', id)
    if (perime() || minuteurNotes.current) return // on a continué d'écrire entre-temps
    setNotesEtat(error ? 'erreur' : 'ok')
    if (!error) setNotesSavedAt(new Date())
  }

  // Contrat pas encore signé : l'annuler, ou renvoyer la notification
  async function annulerContrat(c) {
    if (!await confirmer(`Annuler le contrat « ${c.formule_label} » ?\n\nIl disparaît de l\u2019appli de ${client.prenom}, qui ne pourra plus le signer.`, { action: 'Annuler le contrat', annuler: 'Garder', danger: true })) return
    const { data, error } = await supabase.from('contrats').delete().eq('id', c.id).eq('statut', 'envoye').select('id')
    if (error) prevenir('Le contrat n\u2019a pas été annulé. Réessaie.')
    else if (!data?.length) prevenir('Ce contrat vient d\u2019être signé : il ne peut plus être annulé.')
    fetchContrat()
  }
  async function relancerContrat(c) {
    const r = await sendNotif(client.user_id, { titre: 'Contrat à signer', corps: `${c.formule_label} : ton contrat attend ta signature.`, type: 'contrat', lien: '/client/accueil' })
    if (r.ok) informer('Relance envoyée')
    else prevenir(client.user_id ? 'La relance n\u2019est pas partie. Réessaie.' : `${client.prenom} n'a pas encore de compte : invite d'abord cette personne.`)
  }

  async function fetchProchaineSeance() {
    const today = isoLocal()
    const weekEnd = new Date(); weekEnd.setDate(weekEnd.getDate() + (7 - weekEnd.getDay()) % 7)
    const weekEndISO = isoLocal(weekEnd)
    const { data: gm } = await supabase.from('groupe_membres').select('groupe_id').eq('client_id', id)
    const [{ data: perso }, { data: equipe }] = await Promise.all([
      supabase.from('evenements').select('id, date, titre, type, terminee, seances(nom)')
        .eq('client_id', id).gte('date', today).order('date', { ascending: true }).limit(40),
      gm?.length ? supabase.from('groupe_evenements').select('id, date, heure, titre, type, style')
        .in('groupe_id', gm.map(m => m.groupe_id)).gte('date', today).order('date', { ascending: true }).limit(40) : { data: [] },
    ])
    if (perime()) return
    // À faire seulement : ni les repos ou vacances, ni la séance du jour déjà terminée
    const aVenir = [...(perso || []).map(e => ({ ...e, titre: e.seances?.nom || e.titre })), ...(equipe || [])]
      .filter(e => !['repos', 'vacances'].includes(e.type) && !e.terminee)
      .sort((a, b) => a.date.localeCompare(b.date) || (a.heure || '99').localeCompare(b.heure || '99'))
    setNextEvent(aVenir[0] || null)
    setWeekEventsCount(aVenir.filter(e => e.date <= weekEndISO).length)
  }

  async function fetchSeancesClient() {
    const { data } = await toutesLesLignes(() => supabase.from('evenements')
      .select('*, seances_libres_exercices(id, nom, ordre, seances_libres_series(num_serie, poids, reps))')
      .eq('client_id', id).eq('source', 'client')
      .order('date', { ascending: false }).order('id'))
    if (!perime()) setSeancesClient(data || [])
  }

  async function fetchClient() {
    const [{ data, error }, { count }] = await Promise.all([
      supabase.from('clients').select('*, categories(id, nom, couleur)').eq('id', id).single(),
      supabase.from('groupe_membres').select('client_id', { count: 'exact', head: true }).eq('client_id', id),
    ])
    if (perime()) return
    if (error) { console.error(error); setClient(null) }
    else { setClient(data); setNotesCoach(data.notes_coach || '') }
    setDansGroupe((count || 0) > 0)
    setLoading(false)
  }

  // Favori : le joueur de groupe apparaît aussi dans la liste des clients
  async function basculerFavori() {
    const favori = !client.favori
    setClient(c => ({ ...c, favori }))
    const { error } = await supabase.from('clients').update({ favori }).eq('id', id)
    if (error) { setClient(c => ({ ...c, favori: !favori })); prevenir('Le favori n\u2019a pas été enregistré. Réessaie.') }
    else setListeVersion(v => v + 1)
  }

  async function fetchCycles() {
    const { data, error } = await supabase.from('programmes').select('*').eq('client_id', id).order('created_at', { ascending: false })
    if (perime()) return
    if (error) { console.error(error); return }
    setCycles(data)
    const active = data.filter(p => !isCycleTermine(p))
    if (active.length > 0) {
      const { data: seancesData } = await supabase
        .from('seances').select('id, nom, ordre, programme_id')
        .in('programme_id', active.map(p => p.id))
        .order('ordre', { ascending: true })
      if (!perime()) setSeances(seancesData || [])
    }
  }

  // Clic droit dans la liste : si c'est le client affiché, la fiche suit
  function clientModifie({ id: cid, supprime }) {
    if (cid !== id) return
    if (supprime) navigate('/clients')
    else fetchClient()
  }

  async function supprimerClient() {
    if (await supprimerClientDefinitivement(client)) navigate('/clients')
  }

  async function inviter() {
    if (!client.email) { prevenir('Ce client n\'a pas d\'email.\n\nAjoute-le avec « Modifier », puis renvoie l\'invitation.'); return }
    const error = await inviterClient(client)
    if (error) prevenir(`L'invitation n'est pas partie.\n\n${error.message}`)
    else informer(`Email envoyé à ${client.email}`)
  }

  async function dupliquerProgramme(prog) {
    // Proposé : le lundi qui suit la fin du dernier cycle daté, sinon lundi prochain
    const fins = programmes.filter(p => p.date_debut).map(p => finCycle(p)).filter(f => f > isoLocal()).sort()
    const lundi = new Date((fins.pop() || isoLocal(new Date(Date.now() + 86400000))) + 'T00:00:00')
    lundi.setDate(lundi.getDate() + (8 - (lundi.getDay() || 7)) % 7)
    const debut = await demander(`Dupliquer « ${prog.nom} »\n\nDate de début de la copie. Efface-la pour la choisir plus tard : le cycle ne sera pas encore visible dans le calendrier.`, isoLocal(lundi), { type: 'date', action: 'Dupliquer' })
    if (debut === null) return
    setDupliquerLoading(prog.id)
    try {
      // 1. Lire tout le cycle d'origine avant de créer quoi que ce soit
      const seancesOrig = await lireSeancesProgramme(prog.id)
      const idsExos = seancesOrig.flatMap(s => s.exercices.map(ex => ex.id))
      const { data: charges, error: e0 } = await toutesLesLignes(() => supabase.from('charges')
        .select('id, exercice_id, semaine, charge').in('exercice_id', idsExos).not('charge', 'is', null).order('id'))
      if (e0) throw e0

      // 2. Créer la copie, avec tout son contenu
      const { data: newProg, error: e1 } = await supabase.from('programmes')
        .insert([{ client_id: id, nom: prog.nom + ' (copie)', semaines: prog.semaines, date_debut: debut || null }])
        .select().single()
      if (e1) throw e1
      const nouveaux = await remplirNouveauProgramme(newProg.id, seancesOrig)

      // 3. Charges prévues — jamais les RPE ressentis de l'ancien cycle
      if (charges.length) {
        const { error: e2 } = await supabase.from('charges')
          .insert(charges.map(c => ({ exercice_id: nouveaux[c.exercice_id], semaine: c.semaine, charge: c.charge })))
        if (e2) {
          await supabase.from('programmes').delete().eq('id', newProg.id)
          throw e2
        }
      }
      await fetchCycles()
      informer(`« ${newProg.nom} » créé`)
    } catch (e) {
      prevenir('Le cycle n\u2019a pas été dupliqué.\n\n' + e.message)
    }
    setDupliquerLoading(null)
  }

  async function fetchProgression() {
    // Charge maximale de chaque exercice, semaine après semaine (date réelle)
    let progs, seancesAll, exosAll, tracking, biblio
    try {
      progs = await enLots('programmes', 'id, date_debut', 'client_id', [id])
      seancesAll = await enLots('seances', 'id, programme_id', 'programme_id', progs.map(p => p.id))
      exosAll = await enLots('exercices', 'id, nom, seance_id, repetitions, bibliotheque_id', 'seance_id', seancesAll.map(s => s.id))
      tracking = await enLots('serie_tracking', 'id, exercice_id, semaine, poids, reps_reelles, created_at', 'exercice_id', exosAll.map(e => e.id), q => q.eq('valide', true).lt('serie', 1000))
      // Groupe musculaire : catégorie de l'exercice dans la bibliothèque
      biblio = await enLots('bibliotheque_exercices', 'id, categorie', 'id', [...new Set(exosAll.map(e => e.bibliotheque_id).filter(Boolean))])
    } catch (e) { console.error('[FicheClient] progression', e); return }
    if (perime()) return
    const categorieDe = Object.fromEntries(biblio.map(b => [b.id, b.categorie || '']))
    const exoDe = Object.fromEntries(exosAll.map(e => [e.id, e]))
    const progDeSeance = Object.fromEntries(seancesAll.map(s => [s.id, progs.find(p => p.id === s.programme_id)]))

    // Nombre de reps prescrit (borne basse si plage type "8-10")
    const repsCible = (repsStr) => {
      if (repsStr == null) return null
      const m = String(repsStr).match(/\d+/)
      return m ? parseInt(m[0]) : null
    }
    // Poids texte ("102,5") → nombre
    const poidsNum = (p) => parseFloat(String(p).replace(',', '.'))

    // Grouper par nom d'exercice → max poids par semaine + groupe musculaire.
    // On ne retient une charge que si le client a réellement fait le nombre de
    // reps prescrit (sinon un test 1RM raté, ou une série validée sans reps
    // renseignées, gonflerait la valeur affichée).
    const byExo = {}
    const byExoGroupe = {}
    tracking.forEach(t => {
      const exo = exoDe[t.exercice_id]
      if (!exo || !t.poids) return
      const poids = poidsNum(t.poids)
      if (!poids || isNaN(poids)) return
      const cible = repsCible(exo.repetitions)
      // Si un nombre de reps est prescrit, il faut l'avoir réellement atteint
      if (cible != null && (t.reps_reelles == null || t.reps_reelles < cible)) return
      const key = exo.nom
      if (!byExo[key]) {
        byExo[key] = {}
        byExoGroupe[key] = categorieDe[exo.bibliotheque_id] || ''
      }
      const jour = debutSemaine(progDeSeance[exo.seance_id], t.semaine) || (t.created_at ? isoLocal(new Date(t.created_at)) : null)
      if (!jour) return
      const lundi = jourLocal(jour); lundi.setDate(lundi.getDate() - (lundi.getDay() + 6) % 7)
      const sem = isoLocal(lundi)
      if (byExo[key][sem] == null || poids > byExo[key][sem]) byExo[key][sem] = poids
    })

    // Convertir en tableau pour Recharts, trier par groupe puis par nom
    const result = Object.entries(byExo).map(([nom, semaines]) => ({
      nom,
      groupe: byExoGroupe[nom] || '',
      data: Object.entries(semaines).sort((a, b) => a[0].localeCompare(b[0])).map(([semaine, poids]) => ({ semaine, poids }))
    }))
      .filter(e => e.data.length >= 1)
      .sort((a, b) => {
        const gA = MUSCLES[a.groupe]?.label || 'ZZZ'
        const gB = MUSCLES[b.groupe]?.label || 'ZZZ'
        if (gA !== gB) return gA.localeCompare(gB, 'fr')
        return a.nom.localeCompare(b.nom, 'fr')
      })

    setProgression(result)
  }

  async function fetchCustomRanks() {
    const { data } = await supabase.from('custom_rank_exercises').select('*').eq('client_id', id).order('exercice_nom')
    if (!perime()) setCustomRanks(data || [])
  }

  function ouvrirRang(r) {
    const n = v => String(v ?? '').replace('.', ',')
    setRankForm(r ? { id: r.id, exercice_nom: r.exercice_nom, bronze: n(r.seuil_bronze_kg), argent: n(r.seuil_argent_kg), or: n(r.seuil_or_kg), platine: n(r.seuil_platine_kg), diamant: n(r.seuil_diamant_kg), champion: n(r.seuil_champion_kg) } : RANG_VIDE)
    setErreurRang('')
    setShowRankForm(true)
  }

  async function enregistrerRang() {
    const { bronze, argent, or: orVal, platine, diamant, champion } = rankForm
    const nom = rankForm.exercice_nom.trim()
    const vals = [bronze, argent, orVal, platine, diamant, champion].map(v => parseFloat(String(v).replace(',', '.')))
    const probleme = !nom || vals.some(v => !(v > 0)) ? 'Indique un exercice et les 6 seuils, en kg.'
      : vals.some((v, i) => i && v <= vals[i - 1]) ? 'Chaque seuil doit être plus haut que le précédent, de Bronze à Champion.'
      : customRanks.some(r => r.id !== rankForm.id && r.exercice_nom.trim().toLowerCase() === nom.toLowerCase()) ? 'Cet exercice a déjà un rang : modifie-le dans la liste.' : ''
    setErreurRang(probleme)
    if (probleme || savingRank) return
    setSavingRank(true)
    const ligne = {
      client_id: id, exercice_nom: nom,
      seuil_bronze_kg: vals[0], seuil_argent_kg: vals[1], seuil_or_kg: vals[2],
      seuil_platine_kg: vals[3], seuil_diamant_kg: vals[4], seuil_champion_kg: vals[5],
    }
    const table = supabase.from('custom_rank_exercises')
    const { error } = rankForm.id ? await table.update(ligne).eq('id', rankForm.id) : await table.insert([ligne])
    setSavingRank(false)
    if (error) { setErreurRang('Le rang n\u2019a pas été enregistré. Réessaie.'); return }
    setShowRankForm(false)
    setRankForm(RANG_VIDE)
    fetchCustomRanks()
  }

  async function supprimerRangPersonnalise(r) {
    if (!await confirmer(`Supprimer le rang « ${r.exercice_nom} » ?`, { action: 'Supprimer', danger: true })) return
    const { error } = await supabase.from('custom_rank_exercises').delete().eq('id', r.id)
    if (error) prevenir('Le rang n\u2019a pas été supprimé. Réessaie.')
    fetchCustomRanks()
  }

  async function fetchNutrition() {
    setNutritionPlan(null)
    setNutritionAdher([])
    const today = isoLocal()
    const from7  = isoLocal(new Date(Date.now() - 6 * 86400000))

    const [planRes, profileRes] = await Promise.all([
      supabase.from('nutrition_plans')
        .select('id, nom, statut, date_debut, date_fin, nutrition_plan_days(id, jour_numero, type_jour, nutrition_plan_meals(id, nom, meal_type, ordre, kcal, prot_g, carbs_g, fat_g, recette, nutrition_plan_foods(id, nom, quantite_g, ordre)))')
        .eq('client_id', id).eq('statut', 'actif')
        .lte('date_debut', today)
        .or(`date_fin.is.null,date_fin.gte.${today}`)
        .order('date_debut', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('nutrition_profile').select('*').eq('client_id', id).maybeSingle(),
    ])

    if (perime()) return
    setNutritionProfile(profileRes.data)

    if (planRes.error) console.error('fetchNutrition: erreur nutrition_plans', planRes.error)
    const plan = planRes.data
    if (!plan) { setNutritionPlan(false); setNutritionAdher([]); return }
    setNutritionPlan(plan)

    const { data: logs } = await supabase
      .from('nutrition_plan_logs')
      .select('date, statut, meal_id, hors_plan_kcal')
      .eq('client_id', id)
      .gte('date', from7).lte('date', today)
    if (perime()) return

    function getDayNum(dateISO) {
      if (!plan.date_debut) return 1
      const diff = joursEntre(plan.date_debut, dateISO)
      if (diff < 0) return null
      return (diff % 7) + 1
    }

    const adher = []
    for (let i = 6; i >= 0; i--) {
      const d = isoLocal(new Date(Date.now() - i * 86400000))
      const dayNum  = getDayNum(d)
      const planDay = dayNum ? (plan.nutrition_plan_days || []).find(pd => pd.jour_numero === dayNum) : null
      const planMeals = planDay?.nutrition_plan_meals || []
      const dayLogs   = (logs || []).filter(l => l.date === d)
      const planLogs  = dayLogs.filter(l => l.meal_id !== null)
      const extraLogs = dayLogs.filter(l => l.meal_id === null)
      const fait     = planLogs.filter(l => l.statut === 'fait').length
      const horsplan = planLogs.filter(l => l.statut === 'hors_plan').length
      const saute    = planLogs.filter(l => l.statut === 'saute').length
      const total    = planMeals.length
      const kcalPrevu = planMeals.reduce((s, m) => s + (m.kcal || 0), 0)
      // fait → kcal du plan meal ; hors_plan → hors_plan_kcal (ou plan meal) ; extra → hors_plan_kcal
      const kcalMange =
        planLogs.filter(l => l.statut === 'fait')
          .reduce((s, l) => s + (planMeals.find(m => m.id === l.meal_id)?.kcal || 0), 0)
        + planLogs.filter(l => l.statut === 'hors_plan')
          .reduce((s, l) => s + (l.hors_plan_kcal ?? planMeals.find(m => m.id === l.meal_id)?.kcal ?? 0), 0)
        + extraLogs.reduce((s, l) => s + (l.hors_plan_kcal || 0), 0)
      const adherPct = total > 0 ? Math.round((fait + horsplan) / total * 100) : null
      adher.push({ date: d, fait, horsplan, saute, total, kcalPrevu, kcalMange, adherPct })
    }
    setNutritionAdher(adher)
  }

  // Premier chargement seulement : ensuite, en changeant de client, la page
  // reste en place (liste de gauche comprise) et la fiche se fond.
  if (!id || !client) return (
    <div style={styles.shell}>
      <ClientListSidebar activeId={id} version={listeVersion} onSelect={cid => navigate(`/client/${cid}`)} onClientChange={clientModifie} />
      <div style={{ ...styles.loading, flex: 1 }}>
        <p style={{ color: '#6b7280' }}>
          {!id ? 'Choisis un client dans la liste.' : loading ? 'Chargement...' : 'Client introuvable.'}
        </p>
      </div>
    </div>
  )

  const av = getAvatar(client.prenom, client.nom)

  return (
    <div style={styles.shell}>
      {/* Adaptations responsive : sous 1100px on masque la liste de gauche,
          sous 860px la colonne infos passe au-dessus du contenu principal. */}
      <style>{`
        .fc-listcol{ width:240px; flex-shrink:0; position:sticky; top:62px; align-self:flex-start; height:calc(100vh - 62px); z-index:45; transition:width 0.32s cubic-bezier(0.32, 0.72, 0, 1); }
        .fc-listcol.collapsed{ width:0; }
        .fc-listpanel{ position:absolute; top:0; left:0; width:240px; height:100%; transition:transform 0.32s cubic-bezier(0.32, 0.72, 0, 1), box-shadow 0.32s ease; }
        .fc-listcol.collapsed .fc-listpanel{ transform:translateX(-100%); }
        .fc-listcol.collapsed.peek .fc-listpanel{ transform:none; box-shadow:8px 0 28px rgba(0,0,0,0.10); }
        @keyframes fcEntree{ from{ opacity:0; } to{ opacity:1; } }
        .fc-entree{ animation: fcEntree 0.25s ease-out backwards; }
        @media (prefers-reduced-motion: reduce){ .fc-entree{ animation:none; } .fc-listcol, .fc-listpanel{ transition:none; } }
        .fc-edgezone{ position:fixed; top:0; left:0; width:14px; height:100vh; z-index:50; }
        .fc-onglets{ overflow-x:auto; scrollbar-width:none; max-width:100%; } .fc-onglets::-webkit-scrollbar{ display:none; }
        @media (max-width: 1100px){ .fc-listcol, .fc-edgezone, .fc-listbtn{ display:none !important; } }
        @media (max-width: 860px){
          .fc-shell{ flex-direction:column !important; }
          .fc-sidecol{ width:100% !important; border-right:none !important; border-bottom:1px solid #eee; position:static !important; height:auto !important; }
          .fc-maincol{ padding:1.25rem !important; }
        }
        @media (max-width: 820px){
          .fc-hscroll{overflow-x:auto !important;-webkit-overflow-scrolling:touch;}
          .fc-hscroll > div{min-width:520px;}
        }
      `}</style>

      {listCollapsed && !listPeek && <div className="fc-edgezone" onMouseEnter={() => setListPeek(true)} />}

      {/* Liste dépliée : elle prend sa place. Repliée : elle glisse par-dessus la page au survol du bord, sans la tasser. */}
      <div className={`fc-listcol${listCollapsed ? ' collapsed' : ''}${listPeek ? ' peek' : ''}`}>
        <div className="fc-listpanel" onMouseLeave={() => setListPeek(false)}>
          <ClientListSidebar activeId={id} version={listeVersion} onSelect={cid => { navigate(`/client/${cid}`); setListPeek(false) }} onClientChange={clientModifie} />
        </div>
      </div>

      <button className="fc-listbtn" onClick={() => { setListCollapsed(v => !v); setListPeek(false) }} title={listCollapsed ? 'Afficher la liste' : 'Masquer la liste'} style={styles.listToggleBtn}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ transform: listCollapsed ? 'rotate(180deg)' : 'none' }}>
          <polyline points="15 18 9 12 15 6" />
        </svg>
      </button>

      <div key={client.id} className="fc-shell fc-entree" aria-busy={loading}
        style={{ display: 'flex', flex: 1, minWidth: 0, opacity: loading ? 0.35 : 1, pointerEvents: loading ? 'none' : 'auto', transition: 'opacity 0.15s ease' }}>
      <div className="fc-sidecol" style={styles.sideCol}>
      <button onClick={() => window.history.state?.idx > 0 ? navigate(-1) : navigate('/clients')} style={styles.backBtn}>← Retour</button>

      {(
        <>
          {/* Profil */}
          <div style={styles.profileCard}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem', marginBottom: '0.85rem' }}>
              {client.avatar_url
                ? <img loading="lazy" src={client.avatar_url} alt={client.prenom} style={{ ...styles.avatarCentered, objectFit: 'cover', marginBottom: 0 }} />
                : <div style={{ ...styles.avatarCentered, marginBottom: 0 }}>{av.initiales}</div>
              }
              <div style={{ minWidth: 0 }}>
                <h1 style={styles.clientNameLeft}>{client.prenom} {client.nom}</h1>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap', marginTop: '0.3rem' }}>
                  {dansGroupe && (
                    <button onClick={basculerFavori} aria-pressed={!!client.favori}
                      title={client.favori ? 'Retirer de la liste des clients' : 'Ajouter à la liste des clients'}
                      style={{ ...styles.badge, display: 'flex', alignItems: 'center', gap: '0.3rem', cursor: 'pointer', fontFamily: 'inherit', border: 'none', background: client.favori ? '#fef9c3' : '#f3f4f6', color: client.favori ? '#a16207' : '#6b7280' }}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill={client.favori ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinejoin="round"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg>
                      {client.favori ? 'Favori' : 'Mettre en favori'}
                    </button>
                  )}
                  {client.offre && (
                    <span style={{ ...styles.badge, ...offreBadge(client.offre) }}>
                      {offreLabel(client.offre)}
                    </span>
                  )}
                  {client.categories && (
                    <span style={{ ...styles.badge, background: client.categories.couleur + '22', color: client.categories.couleur, display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                      <span style={{ width: 7, height: 7, borderRadius: '50%', background: client.categories.couleur }} />
                      {client.categories.nom}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <BlessureClient key={id} client={client} />

            {(client.email || client.telephone) && (
              <div style={styles.sideSection}>
                <p style={styles.sideLabel}>Contact</p>
                {client.email && (
                  <div style={styles.sideRow}>
                    <IconMail /> <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{client.email}</span>
                  </div>
                )}
                {client.telephone && (
                  <div style={styles.sideRow}><IconPhone /> {client.telephone}</div>
                )}
              </div>
            )}

            <div style={styles.sideSection}>
              <p style={styles.sideLabel}>Engagement</p>
              {client.date_debut && (
                <div style={styles.statRow}><span style={styles.statLabel}>Début</span><span style={styles.statVal}>{new Date(client.date_debut + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}</span></div>
              )}
              {client.date_fin && (
                <div style={styles.statRow}><span style={styles.statLabel}>Fin</span><span style={styles.statVal}>{new Date(client.date_fin + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}</span></div>
              )}
              <div style={styles.statRow}>
                <span style={styles.statLabel}>Conditions générales</span>
                <span style={{ ...styles.statVal, color: conditionsData ? '#16a34a' : '#ef4444' }}>
                  {conditionsData ? `Signées le ${new Date(conditionsData.date_acceptation).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}` : 'Non signées'}
                </span>
              </div>
            </div>

            {client.notes && (
              <div style={styles.sideSection}>
                <p style={styles.sideLabel}>Notes</p>
                <p style={{ fontSize: '0.85rem', color: '#374151', margin: 0, lineHeight: 1.5 }}>{client.notes}</p>
              </div>
            )}

            {/* ── Contrat commercial ── */}
            {['coaching', 'preparation_physique', 'essai'].includes(client.offre) && (
              <div style={styles.sideSection}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                  <p style={styles.sideLabel}>Contrat</p>
                  <button onClick={() => setShowContratModal('envoyer')} style={{ background: 'none', border: 'none', color: '#374151', textDecoration: 'underline', textUnderlineOffset: 3, fontWeight: 700, fontSize: '0.75rem', cursor: 'pointer', padding: 0 }}>+ Envoyer</button>
                </div>
                {contrats.length === 0 ? (
                  <p style={{ fontSize: '0.76rem', color: '#6b7280', margin: 0 }}>Aucun contrat envoyé.</p>
                ) : contrats.map(c => (
                  <div key={c.id} style={{ background: '#f9fafb', borderRadius: 9, padding: '0.5rem 0.65rem', marginBottom: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                      <div style={{ minWidth: 0 }}>
                        <p style={{ margin: 0, fontSize: '0.78rem', fontWeight: 700, color: '#333333' }}>{c.formule_label} · {virgule(c.prix_mensuel)} €/mois</p>
                        <p style={{ margin: '1px 0 0', fontSize: '0.75rem', color: c.statut === 'signe' ? '#15803d' : '#92400e', fontWeight: 700 }}>
                          {c.statut === 'signe' ? `Signé le ${new Date(c.date_signature).toLocaleDateString('fr-FR')}` : `Envoyé le ${new Date(c.date_envoi).toLocaleDateString('fr-FR')}, pas signé`}
                        </p>
                      </div>
                      {c.pdf_url && <button onClick={() => telechargerContratPdf(c.pdf_url)} style={{ ...styles.btnSecondary, padding: '0.35rem 0.6rem', fontSize: '0.75rem', flexShrink: 0 }}>PDF</button>}
                    </div>
                    {c.statut === 'envoye' && (
                      <div style={{ display: 'flex', gap: 14, marginTop: 2 }}>
                        <button onClick={() => relancerContrat(c)} style={styles.lien}>Relancer</button>
                        <button onClick={() => annulerContrat(c)} style={{ ...styles.lien, color: '#b91c1c' }}>Annuler</button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              {client.user_id && <button onClick={() => navigate(`/messages?c=${client.user_id}`)} style={{ ...styles.btnSecondary, padding: '0.45rem 0.7rem', fontSize: '0.76rem' }}>Message</button>}
              <button onClick={() => setEditMode(true)} style={{ ...styles.btnSecondary, padding: '0.45rem 0.7rem', fontSize: '0.76rem' }}>Modifier</button>
              <button onClick={inviter} style={{ ...styles.btnSecondary, padding: '0.45rem 0.7rem', fontSize: '0.76rem' }}>Inviter</button>
              <button onClick={supprimerClient} style={{ ...styles.btnDanger, padding: '0.45rem 0.7rem', fontSize: '0.76rem' }}>Supprimer</button>
            </div>
          </div>

          {/* ── Notes coach ── */}
          <div style={{ ...styles.card, marginTop: '0.75rem', padding: '0.85rem', border: '1.5px solid #fef08a', background: '#fefce8' }}>
            <button
              onClick={() => setNotesOuvertes(o => !o)}
              aria-expanded={notesOuvertes}
              aria-label={notesOuvertes ? 'Fermer les notes' : 'Ouvrir les notes'}
              style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', width: '100%', background: 'none', border: 'none', padding: 0, cursor: 'pointer', marginBottom: notesOuvertes ? '0.4rem' : 0 }}
            >
              <p style={{ ...styles.sectionTitle, margin: 0, fontSize: '0.75rem' }}>Notes entretiens</p>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#a16207" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ marginLeft: 'auto', transition: 'transform .15s', transform: notesOuvertes ? 'rotate(180deg)' : 'none' }}>
                <path d="M6 9l6 6 6-6"/>
              </svg>
            </button>
            {notesOuvertes && <>
            <textarea
              value={notesCoach}
              onChange={e => ecrireNotes(e.target.value)}
              onBlur={e => { if (notesEtat === 'modifie' || notesEtat === 'erreur') sauvegarderNotesCoach(e.target.value) }}
              placeholder={`Notes sur ${client.prenom}…`}
              rows={3}
              style={{ width: '100%', boxSizing: 'border-box', padding: '0.75rem', border: '1.5px solid #fde68a', borderRadius: 10, fontSize: '0.88rem', lineHeight: 1.6, outline: 'none', resize: 'vertical', background: 'white', fontFamily: 'inherit', color: '#333' }}
            />
            <p role="status" style={{ margin: '0.3rem 0 0', fontSize: '0.75rem', color: notesEtat === 'erreur' ? '#b91c1c' : '#854d0e', fontWeight: notesEtat === 'erreur' ? 700 : 400 }}>
              {notesEtat === 'erreur' ? <>Pas enregistré. Ton texte est toujours là. <button onClick={() => sauvegarderNotesCoach(notesCoach)} style={{ ...styles.lien, color: '#b91c1c' }}>Réessayer</button></>
                : notesEtat === 'modifie' ? 'Enregistrement…'
                : notesSavedAt ? `Enregistré à ${notesSavedAt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}` : 'Enregistrement automatique'}
            </p>
            </>}
          </div>
        </>
      )}
      </div>

      <div className="fc-maincol" style={styles.mainCol}>
      {/* Onglets navigation */}
      <div className="fc-onglets" style={{ display: 'flex', background: '#eceef0', borderRadius: 12, padding: 4, gap: 4, width: 'fit-content' }}>
        {[
          { k: 'suivi', l: 'Suivi', icon: (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>
            </svg>
          )},
          { k: 'perf', l: 'Entraînement', icon: (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <path d="M6.5 6.5h11M6.5 17.5h11M3 10h3v4H3zM18 10h3v4h-3zM6.5 12h11"/>
            </svg>
          )},
          { k: 'nutrition', l: 'Nutrition', icon: (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <path d="M4 11h16"/><path d="M5 11c0 5 2 8 7 8s7-3 7-8"/>
              <path d="M9 7 Q10 5 9 3"/><path d="M12 7 Q13 5 12 3"/><path d="M15 7 Q16 5 15 3"/>
            </svg>
          )},
          { k: 'tests', l: 'Tests', icon: (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <circle cx="12" cy="13" r="8"/><path d="M12 13l3-3M12 2v3M9 2h6"/>
            </svg>
          )},
          { k: 'bilan', l: 'Bilan', icon: (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>
            </svg>
          )},
          { k: 'photos', l: 'Photos', icon: (
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
              <rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/>
            </svg>
          )},
        ].map(t => (
          <button key={t.k} onClick={() => setActiveTab(t.k)} style={{
            padding: '8px 18px', border: 'none', borderRadius: 9, fontSize: '0.83rem', fontWeight: '700', cursor: 'pointer',
            background: activeTab === t.k ? 'white' : 'transparent',
            color: activeTab === t.k ? '#1a1a1a' : '#6b7280',
            boxShadow: activeTab === t.k ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
            whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, flexShrink: 0,
          }}>{t.icon}{t.l}</button>
        ))}
      </div>

      <div key={activeTab} className="fc-entree">
      {/* Onglet Entraînement — Charge + Progression */}
      {activeTab === 'perf' && client && (
        <div style={{ marginTop: '1rem' }}>
          <NotesSeancesClient key={id} clientId={id} />
          <ChargePanel clientId={id} clientPrenom={client.prenom} clientNom={client.nom} />
          {progression.length > 0 && (
            <div style={{ marginTop: '1.5rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                <p style={{ ...styles.sectionTitle, margin: 0 }}>Progression des charges</p>
                <select
                  value={selectedExo || progression[0]?.nom}
                  onChange={e => setSelectedExo(e.target.value)}
                  style={{ fontSize: '0.8rem', fontWeight: 600, border: '1.5px solid #e5e7eb', borderRadius: 8, padding: '4px 8px', background: 'white', color: '#333', cursor: 'pointer', maxWidth: 220 }}
                >
                  {(() => {
                    const groups = {}
                    progression.forEach(({ nom, groupe }) => {
                      const g = groupe || ''
                      if (!groups[g]) groups[g] = []
                      groups[g].push(nom)
                    })
                    return Object.entries(groups).map(([g, noms]) => {
                      const label = MUSCLES[g]?.label || 'Autre'
                      return (
                        <optgroup key={g} label={label}>
                          {noms.map(n => <option key={n} value={n}>{n}</option>)}
                        </optgroup>
                      )
                    })
                  })()}
                </select>
              </div>
              {(() => {
                const exo = progression.find(p => p.nom === (selectedExo || progression[0]?.nom))
                if (!exo) return null
                const { nom, data } = exo
                return (
                  <div style={{ background: 'white', borderRadius: 14, padding: '1rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
                    <ResponsiveContainer width="100%" height={180}>
                      <LineChart data={data} margin={{ top: 5, right: 10, left: -20, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                        <XAxis dataKey="semaine" tickFormatter={d => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} tick={{ fontSize: 12, fill: '#6b7280' }} minTickGap={24} />
                        <YAxis tick={{ fontSize: 12, fill: '#6b7280' }} domain={['auto', 'auto']} tickFormatter={virgule} />
                        <Tooltip formatter={(v) => [`${virgule(v)} kg`, nom]} labelFormatter={d => `Semaine du ${jourMois(d)}`} />
                        <Line type="monotone" dataKey="poids" stroke="#333333" strokeWidth={2.5}
                          dot={{ fill: '#e4f816', r: 4, strokeWidth: 0 }} activeDot={{ r: 6 }} />
                      </LineChart>
                    </ResponsiveContainer>
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
                      {(() => {
                        const debut = data[0].poids, actuel = data[data.length - 1].poids, ecart = Math.round((actuel - debut) * 10) / 10
                        const gris = { fontSize: '0.78rem', color: '#6b7280' }
                        return <>
                          <span style={gris}>Début : <strong style={{ color: '#333' }}>{virgule(debut)} kg</strong></span>
                          <span style={gris}>→</span>
                          <span style={gris}>Dernière : <strong style={{ color: '#333' }}>{virgule(actuel)} kg</strong></span>
                          {data.length > 1 && <span style={{ ...gris, fontWeight: 700, color: ecart > 0 ? '#15803d' : ecart < 0 ? '#b91c1c' : '#6b7280' }}>{ecart > 0 ? '+' : ecart < 0 ? '−' : ''}{ecart ? `${virgule(Math.abs(ecart))} kg` : 'stable'}</span>}
                        </>
                      })()}
                    </div>
                  </div>
                )
              })()}
            </div>
          )}

          {/* ── Rangs personnalisés ─────────────────────────────────────────── */}
          <div style={{ marginTop: '1.5rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
              <p style={{ ...styles.sectionTitle, margin: 0 }}>Rangs personnalisés</p>
              <button onClick={() => showRankForm ? setShowRankForm(false) : ouvrirRang(null)} style={{ ...styles.btnPrimary, padding: '0.35rem 0.6rem', fontSize: '0.75rem' }}>
                {showRankForm ? 'Annuler' : '+ Créer un rang'}
              </button>
            </div>

            {showRankForm && (
              <div style={{ background: 'white', borderRadius: 14, padding: '1rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)', marginBottom: '0.75rem', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                <div>
                  <label style={styles.label}>Exercice</label>
                  <input list="fc-progression-noms" value={rankForm.exercice_nom}
                    onChange={e => setRankForm(f => ({ ...f, exercice_nom: e.target.value }))}
                    placeholder="Nom de l'exercice…" style={styles.input} />
                  <datalist id="fc-progression-noms">
                    {progression.map(p => <option key={p.nom} value={p.nom} />)}
                  </datalist>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.5rem' }}>
                  {[['bronze', 'Bronze'], ['argent', 'Argent'], ['or', 'Or'], ['platine', 'Platine'], ['diamant', 'Diamant'], ['champion', 'Champion']].map(([key, label]) => (
                    <div key={key}>
                      <label style={styles.label}>{label} (kg)</label>
                      <input inputMode="decimal" value={rankForm[key]}
                        onChange={e => setRankForm(f => ({ ...f, [key]: e.target.value }))}
                        style={styles.input} />
                    </div>
                  ))}
                </div>
                {erreurRang && <p role="alert" style={{ margin: 0, fontSize: '0.82rem', fontWeight: 600, color: '#dc2626' }}>{erreurRang}</p>}
                <button onClick={enregistrerRang} disabled={savingRank} style={{ ...styles.btnPrimary, alignSelf: 'flex-start' }}>
                  {savingRank ? 'Enregistrement…' : 'Enregistrer'}
                </button>
              </div>
            )}

            {customRanks.length === 0 ? (
              <div style={styles.emptyCard}>Aucun rang personnalisé pour ce client.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {customRanks.map(r => (
                  <div key={r.id} style={{ background: 'white', borderRadius: 12, padding: '0.75rem 1rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' }}>
                    <div>
                      <p style={{ margin: 0, fontWeight: 700, fontSize: '0.85rem', color: '#1a1a1a' }}>{r.exercice_nom}</p>
                      <p style={{ margin: '2px 0 0', fontSize: '0.75rem', color: '#6b7280' }}>
                        Bronze {virgule(r.seuil_bronze_kg)} · Argent {virgule(r.seuil_argent_kg)} · Or {virgule(r.seuil_or_kg)} · Platine {virgule(r.seuil_platine_kg)} · Diamant {virgule(r.seuil_diamant_kg)} · Champion {virgule(r.seuil_champion_kg)} kg
                      </p>
                    </div>
                    <div style={{ display: 'flex', gap: 14, flexShrink: 0 }}>
                      <button onClick={() => ouvrirRang(r)} style={styles.lien}>Modifier</button>
                      <button onClick={() => supprimerRangPersonnalise(r)} style={{ ...styles.lien, color: '#b91c1c' }}>Supprimer</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Onglet Bilan : notes de semaine + journal des modifications (coach uniquement) */}
      {activeTab === 'tests' && client && <TestsClientPanel key={id} clientId={id} prenom={client.prenom} />}
      {activeTab === 'bilan' && client && <BilanClient key={id} clientId={id} />}

      {/* Onglet Photos d'évolution (privé — coach uniquement) */}
      {activeTab === 'photos' && client && (
        <div style={{ marginTop: '1rem' }}>
          <EvolutionPhotosCoach clientId={id} />
        </div>
      )}

      {/* Onglet Suivi */}
      {activeTab === 'suivi' && <div>

      {/* ── Bandeau de stats ── */}
      {(() => {
        const { enCours, aVenir } = rangerCycles(programmes)
        const cycleActif = enCours[0]
        const semaineActuelle = cycleActif ? Math.min(cycleActif.semaines, semaineDepuis(cycleActif.date_debut)) : null
        const todayISO = isoLocal()
        const latestW = wellness[0]
        const wellnessToday = latestW?.date === todayISO && bilanRempli(latestW) ? latestW : null
        const wAvg = moyenneWellness(wellnessToday)

        return (
          <div style={styles.statsRow}>
            <div style={styles.statCard}>
              <p style={styles.statCardLabel}>Cycle actif</p>
              {cycleActif ? (
                <>
                  <p style={styles.statCycleName}>{cycleActif.nom}</p>
                  <p style={styles.statCycleSub}>Semaine {semaineActuelle} / {cycleActif.semaines}</p>
                  <div style={styles.barTrack}><div style={{ ...styles.barFill, width: `${Math.min(100, (semaineActuelle / cycleActif.semaines) * 100)}%` }} /></div>
                </>
              ) : <p style={{ fontSize: '0.8rem', color: '#6b7280', margin: 0 }}>Aucun cycle en cours{aVenir[0] ? `. « ${aVenir[0].nom} » commence le ${jourMois(aVenir[0].date_debut)}.` : ''}</p>}
            </div>

            <div style={styles.statCard}>
              <p style={styles.statCardLabel}>Wellness aujourd'hui</p>
              {wellnessToday ? (
                <div>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 5, marginBottom: 8 }}>
                    <span style={{ fontSize: '1.5rem', fontWeight: 700, color: '#222', lineHeight: 1, fontVariantNumeric: 'tabular-nums' }}>{wAvg.toFixed(1).replace('.', ',')}</span>
                    <span style={{ fontSize: '0.75rem', color: '#6b7280' }}>/ 4</span>
                    {wellnessToday.poids && <span style={{ marginLeft: 'auto', fontSize: '0.75rem', color: '#6b6b6b', fontWeight: 600 }}>{virgule(wellnessToday.poids)} kg</span>}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
                    {INDICATORS.map(({ key, label }) => (
                      <div key={key}>
                        <div style={{ fontSize: '0.75rem', color: '#6b7280', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label.slice(0, 3)}.</div>
                        <div style={{ fontSize: '0.95rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: wellnessToday[key] <= 2 ? '#b42318' : '#222' }}>{wellnessToday[key]}/4</div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : <p style={{ fontSize: '0.8rem', color: '#6b7280', margin: 0 }}>Pas encore renseigné{latestW?.date === todayISO && latestW.poids ? ` (poids du jour : ${String(latestW.poids).replace('.', ',')} kg)` : ''}</p>}
            </div>

            <div style={styles.statCard}>
              <p style={styles.statCardLabel}>{nextEvent && !['seance', 'muscu', 'entrainement', 'collectif', 'vitesse'].includes(nextEvent.type) ? 'Prochain évènement' : 'Prochaine séance'}</p>
              {nextEvent ? (
                <>
                  <p style={styles.statCycleName}>{nextEvent.titre || NOMS_EVENEMENT[nextEvent.type] || 'Séance'}</p>
                  <p style={styles.statCycleSub}>{new Date(nextEvent.date + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}{nextEvent.heure ? ` à ${nextEvent.heure.slice(0, 5).replace(':', ' h ')}` : ''}</p>
                </>
              ) : <p style={{ fontSize: '0.8rem', color: '#6b7280', margin: 0 }}>Rien de prévu</p>}
              {weekEventsCount > 0 && <span style={styles.weekPill}>{weekEventsCount} à venir cette semaine</span>}
            </div>
          </div>
        )
      })()}

      <div style={styles.suiviGrid}>

      {/* Cycles */}
      <div style={{ ...styles.gridCard, gridColumn: '1 / -1' }}>
        <div style={styles.sectionHeader}>
          <p style={styles.sectionTitle}>Cycles</p>
          <div style={{ display: 'flex', gap: '0.4rem' }}>
            <button onClick={() => navigate(`/client/${id}/import-excel`)} style={{ ...styles.btnSecondary, padding: '0.35rem 0.6rem', fontSize: '0.75rem' }} title="Importer depuis Excel">Excel</button>
            <button onClick={() => navigate(`/client/${id}/nouveau-programme`)} style={{ ...styles.btnPrimary, padding: '0.35rem 0.6rem', fontSize: '0.75rem' }}>+ Nouveau</button>
          </div>
        </div>
        {(() => {
          const { enCours, aVenir, sansDate, termines } = rangerCycles(programmes)
          const visibles = [...enCours, ...aVenir, ...sansDate, ...termines]
          return (
            <>
              {visibles.length === 0 ? (
                <div style={styles.emptyCard}>Aucun cycle pour l'instant.</div>
              ) : (
                <div style={styles.cyclesStrip}>
                  {visibles.map((prog, i) => {
                    const termine = isCycleTermine(prog)
                    const loading = dupliquerLoading === prog.id
                    const actif = i === 0 && enCours.length > 0
                    return (
                      <div key={prog.id} style={{ ...styles.cycleChip, ...(actif ? styles.cycleChipActive : {}), opacity: termine ? 0.6 : 1 }}>
                        <div role="button" tabIndex={0} onClick={() => navigate(`/programme/${prog.id}`)} style={{ cursor: 'pointer' }}>
                          <p style={{ ...styles.progNom, ...(actif ? { color: 'var(--accent-fg-dark)' } : {}), fontSize: '0.8rem', margin: '0 0 2px' }}>{prog.nom}</p>
                          <p style={{ ...styles.progMeta, ...(actif ? { color: 'rgba(228,248,22,0.6)' } : {}), fontSize: '0.75rem', margin: 0 }}>
                            {prog.semaines} semaine{prog.semaines > 1 ? 's' : ''}{termine ? ' · Terminé' : !prog.date_debut ? ' · Sans date de début' : prog.date_debut > isoLocal() ? ` · Commence le ${jourMois(prog.date_debut)}` : ''}
                          </p>
                        </div>
                        <button
                          onClick={() => dupliquerProgramme(prog)}
                          disabled={loading}
                          title="Dupliquer ce cycle"
                          style={{ position: 'absolute', top: 6, right: 6, background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.75rem', color: actif ? 'rgba(228,248,22,0.6)' : '#9ca3af', padding: 2 }}
                        >{loading ? '…' : <Icon name="copy" size={14} />}</button>
                      </div>
                    )
                  })}
                </div>
              )}
            </>
          )
        })()}
      </div>

      {/* Planification */}
      <div style={{ ...styles.gridCard, gridColumn: '1 / -1' }}>
        <div style={styles.sectionHeader}>
          <p style={styles.sectionTitle}>Planification</p>
        </div>
        <div style={styles.calendarCard}>
          <Calendrier
            clientId={id}
            readOnly={false}
            cycles={programmes.map(p => ({ nom: p.nom, date_debut: p.date_debut, semaines: p.semaines, seances: seances.filter(s => s.programme_id === p.id) }))}
            onViewSeance={sid => navigate(`/seance/${sid}`)}
          />
        </div>
      </div>

      {/* ── Séances ajoutées par le client ──────────────────────────────── */}
      <div style={styles.gridCard}>
        <div style={styles.sectionHeader}>
          <p style={styles.sectionTitle}>Séances ajoutées par {client.prenom}</p>
          <span style={{ fontSize: '0.75rem', color: '#6b7280', fontWeight: '600' }}>
            {seancesClient.length} séance{seancesClient.length > 1 ? 's' : ''}
          </span>
        </div>

        {seancesClient.length === 0 ? (
          <div style={styles.emptyCard}>Aucune séance ajoutée par {client.prenom} pour l'instant.</div>
        ) : (() => {
          const EVENT_TYPES_MAP = {
            seance:       { label: 'Séance',        bg: '#333333', text: '#e4f816' },
            entrainement: { label: 'Entraînement',  bg: '#f97316', text: 'white' },
            match:        { label: 'Match',         bg: '#e4f816', text: '#333333' },
            combat:       { label: 'Combat',        bg: '#dc2626', text: 'white' },
            competition:  { label: 'Compétition',   bg: '#7c3aed', text: 'white' },
            repos:        { label: 'Repos',         bg: '#e5e7eb', text: '#6b7280' },
            autre:        { label: 'Autre',         bg: '#f0fdfa', text: '#0f766e' },
          }
          const visible = showAllSeancesClient ? seancesClient : seancesClient.slice(0, 5)
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {visible.map(ev => {
                const ts = EVENT_TYPES_MAP[ev.type] || EVENT_TYPES_MAP.seance
                const dateLabel = new Date(ev.date + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
                const exs = (ev.seances_libres_exercices || []).sort((a, b) => a.ordre - b.ordre)
                return (
                  <div key={ev.id} style={{ background: 'white', borderRadius: 12, border: '1.5px solid #f3f4f6', padding: '0.75rem 1rem' }}>
                    {/* En-tête */}
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
                      <span style={{ background: ts.bg, color: ts.text, fontSize: '0.75rem', fontWeight: '800', padding: '3px 8px', borderRadius: 6, flexShrink: 0, marginTop: 2 }}>
                        {ts.label}
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <p style={{ margin: 0, fontWeight: '700', fontSize: '0.88rem', color: '#1a1a1a' }}>{ev.titre}</p>
                        <p style={{ margin: '0.15rem 0 0', fontSize: '0.75rem', color: '#6b7280' }}>{dateLabel}</p>
                        {ev.description && (
                          <p style={{ margin: '0.3rem 0 0', fontSize: '0.78rem', color: '#6b7280', lineHeight: 1.4 }}>{ev.description}</p>
                        )}
                      </div>
                    </div>
                    {/* Exercices */}
                    {exs.length > 0 && (
                      <div style={{ marginTop: '0.75rem', borderTop: '1px solid #f3f4f6', paddingTop: '0.6rem', display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                        {exs.map(ex => {
                          const series = (ex.seances_libres_series || []).sort((a, b) => a.num_serie - b.num_serie)
                          return (
                            <div key={ex.id}>
                              <p style={{ margin: '0 0 0.2rem', fontWeight: '700', fontSize: '0.8rem', color: '#374151' }}>{ex.nom}</p>
                              {series.length > 0 && (
                                <div style={{ display: 'flex', gap: '0.3rem', flexWrap: 'wrap' }}>
                                  {series.map(s => (
                                    <span key={s.num_serie} style={{ background: '#f3f4f6', borderRadius: 6, padding: '2px 7px', fontSize: '0.75rem', color: '#6b7280', fontWeight: 600 }}>
                                      {s.poids != null ? `${String(s.poids).replace('.', ',')} kg` : '—'} × {s.reps != null ? s.reps : '—'}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
              {seancesClient.length > 5 && (
                <button
                  onClick={() => setShowAllSeancesClient(v => !v)}
                  style={{ background: 'none', border: 'none', color: '#6b7280', fontSize: '0.82rem', cursor: 'pointer', padding: '0.25rem 0', fontWeight: '600' }}
                >
                  {showAllSeancesClient ? 'Réduire' : `Voir toutes (${seancesClient.length})`}
                </button>
              )}
            </div>
          )
        })()}
      </div>

      {/* Wellness */}
      <div style={styles.gridCard}>
        <div style={styles.sectionHeader}>
          <p style={styles.sectionTitle}>Historique wellness</p>
          {wellness.length > 1 && (
            <div style={{ display: 'flex', gap: 2, background: '#f3f4f6', borderRadius: 8, padding: 2 }}>
              {[['', 'Tableau'], ['moyenne', 'Courbe'], ['poids', 'Poids']].map(([k, l]) => (
                <button key={k} onClick={() => setCourbeWellness(k)} aria-pressed={courbeWellness === k}
                  style={{ minHeight: 32, padding: '0 10px', border: 'none', borderRadius: 7, background: courbeWellness === k ? 'white' : 'transparent', color: courbeWellness === k ? '#1a1a1a' : '#6b7280', fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>{l}</button>
              ))}
            </div>
          )}
        </div>

        {wellness.length === 0 ? (
          <div style={styles.emptyCard}>Aucune donnée wellness pour ce client.</div>
        ) : (() => {
          const today = isoLocal()
          const yesterday = isoLocal(new Date(Date.now() - 86400000))
          const visible = showAllWellness ? wellness : wellness.slice(0, 5)

          if (courbeWellness) {
            const poids = courbeWellness === 'poids'
            const points = wellness.map(w => ({ date: w.date, v: poids ? parseFloat(w.poids) || null : moyenneWellness(w) })).filter(p => p.v != null).reverse()
            return points.length < 2 ? <div style={styles.emptyCard}>Il faut au moins 2 mesures pour tracer la courbe.</div> : (
              <ResponsiveContainer width="100%" height={200}>
                <LineChart data={points} margin={{ top: 8, right: 12, left: -14, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                  <XAxis dataKey="date" minTickGap={28} tick={{ fontSize: 12, fill: '#6b7280' }} tickFormatter={d => new Date(d + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} />
                  <YAxis domain={poids ? ['dataMin - 1', 'dataMax + 1'] : [1, 4]} ticks={poids ? undefined : [1, 2, 3, 4]} tick={{ fontSize: 12, fill: '#6b7280' }} tickFormatter={v => virgule(Math.round(v * 10) / 10)} />
                  <Tooltip labelFormatter={jourMois} formatter={v => [poids ? `${virgule(v)} kg` : `${virgule(v.toFixed(1))} / 4`, poids ? 'Poids' : 'Moyenne']} />
                  <Line type="monotone" dataKey="v" stroke="#333333" strokeWidth={2} dot={points.length < 40 ? { r: 3, fill: '#333333', strokeWidth: 0 } : false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            )
          }

          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem', fontVariantNumeric: 'tabular-nums' }}>
                <thead>
                  <tr>
                    {['Date', 'Poids', 'Som.', 'Fat.', 'Dou.', 'Str.', 'Moy.'].map((h, i) => (
                      <th key={h} style={{ textAlign: i === 0 ? 'left' : 'right', fontSize: '0.75rem', fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', paddingBottom: 8 }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map(w => {
                    const a = moyenneWellness(w)
                    const label = w.date === today ? "Aujourd'hui" : w.date === yesterday ? 'Hier'
                      : new Date(w.date + 'T12:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
                    const td = { padding: '0.55rem 0', borderTop: '1px solid #efefef', textAlign: 'right', color: '#555' }
                    return (
                      <tr key={w.id}>
                        <td style={{ ...td, textAlign: 'left', fontWeight: 600, color: '#222' }}>{label}</td>
                        <td style={td}>{w.poids ? virgule(w.poids) : '—'}</td>
                        {INDICATORS.map(({ key }) => (
                          <td key={key} style={{ ...td, color: w[key] && w[key] <= 2 ? '#b42318' : '#555', fontWeight: w[key] && w[key] <= 2 ? 700 : 400 }}>{w[key] || '—'}</td>
                        ))}
                        <td style={{ ...td, fontWeight: 700, color: '#222' }}>{a == null ? '—' : a.toFixed(1).replace('.', ',')}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {wellness.length > 5 && (
                <button onClick={() => setShowAllWellness(v => !v)}
                  style={{ width: '100%', background: 'none', border: 'none', padding: '0.4rem 0 0', fontSize: '0.76rem', color: '#6b7280', cursor: 'pointer', fontWeight: '600' }}>
                  {showAllWellness ? 'Voir moins' : `Voir tout (${wellness.length} entrées)`}
                </button>
              )}
            </div>
          )
        })()}
      </div>

      </div>
      </div> /* fin onglet profil */}

      {/* ─── Onglet Nutrition ─────────────────────────────────────────── */}
      {historiqueNutri && client && <AdherenceSemaines client={client} onClose={() => setHistoriqueNutri(false)} />}
      {activeTab === 'nutrition' && (
        <div style={{ marginTop: '1rem' }}>

          {/* ── Plan actif ── */}
          {nutritionPlan === null ? (
            <div style={{ ...styles.emptyCard, marginBottom: '0.75rem' }}>Chargement…</div>
          ) : nutritionPlan === false ? (
            <div style={{ ...styles.emptyCard, marginBottom: '0.75rem' }}>
              Aucun plan nutritionnel actif.{' '}
              <button onClick={() => navigate(`/nutrition/${id}`)} style={{ background: 'none', border: 'none', color: '#374151', textDecoration: 'underline', textUnderlineOffset: 3, fontWeight: 700, cursor: 'pointer', padding: 0, fontSize: '0.85rem' }}>
                Créer un plan →
              </button>
            </div>
          ) : (
            <div style={{ background: 'white', borderRadius: 14, padding: '1.25rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)', marginBottom: '0.75rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.75rem' }}>
                <p style={{ ...styles.sectionTitle, margin: 0 }}>Plan actif</p>
                <button onClick={() => navigate(`/nutrition/${id}`)} style={{ background: 'none', border: 'none', color: '#374151', textDecoration: 'underline', textUnderlineOffset: 3, fontWeight: 700, cursor: 'pointer', padding: 0, fontSize: '0.78rem' }}>
                  Modifier →
                </button>
              </div>
              <div style={{ background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 10, padding: '0.75rem 1rem' }}>
                <p style={{ fontWeight: 800, fontSize: '0.95rem', color: '#1a1a1a', margin: '0 0 3px' }}>{nutritionPlan.nom}</p>
                <p style={{ fontSize: '0.75rem', color: '#6b7280', margin: 0 }}>
                  {nutritionPlan.date_debut ? `Depuis le ${new Date(nutritionPlan.date_debut + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : 'Plan en cours'}
                  {nutritionPlan.date_fin ? ` jusqu'au ${new Date(nutritionPlan.date_fin + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}` : ''}
                  {' · '}{(nutritionPlan.nutrition_plan_days || []).length} jours définis
                </p>
              </div>

              {(nutritionPlan.nutrition_plan_days || []).length > 0 && (() => {
                const jours = [...nutritionPlan.nutrition_plan_days].sort((a, b) => a.jour_numero - b.jour_numero)
                const totJ = jours.length
                const moy = jours.reduce((acc, j) => {
                  const m = jourMacros(j)
                  return { kcal: acc.kcal + m.kcal, prot: acc.prot + m.prot, carbs: acc.carbs + m.carbs, fat: acc.fat + m.fat }
                }, { kcal: 0, prot: 0, carbs: 0, fat: 0 })
                return (
                  <details style={{ marginTop: '0.75rem' }}>
                    <summary style={{ cursor: 'pointer', fontSize: '0.78rem', fontWeight: 700, color: '#374151', listStyle: 'none' }}>
                      Voir le détail des {totJ} jours
                    </summary>
                    <div style={{ display: 'flex', gap: '0.9rem', flexWrap: 'wrap', margin: '0.75rem 0', fontSize: '0.75rem', color: '#6b7280', fontWeight: 700 }}>
                      <span>Moy. {Math.round(moy.kcal / totJ)} kcal/j</span>
                      <span>{Math.round(moy.prot / totJ)}g prot</span>
                      <span>{Math.round(moy.carbs / totJ)}g gluc</span>
                      <span>{Math.round(moy.fat / totJ)}g lip</span>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                      {jours.map(j => {
                        const tj = TYPE_JOUR_CONFIG[j.type_jour] || { label: j.type_jour || 'Jour', color: '#6b7280' }
                        const m = jourMacros(j)
                        const meals = [...(j.nutrition_plan_meals || [])].sort((a, b) => (a.ordre ?? 0) - (b.ordre ?? 0))
                        return (
                          <div key={j.id} style={{ border: '1px solid #f3f4f6', borderRadius: 10, padding: '0.6rem 0.75rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.35rem', flexWrap: 'wrap', gap: '0.3rem' }}>
                              <span style={{ fontSize: '0.8rem', fontWeight: 800 }}>
                                Jour {j.jour_numero}
                                <span style={{ marginLeft: 6, fontSize: '0.75rem', fontWeight: 700, color: tj.color, background: tj.color + '18', borderRadius: 999, padding: '0.1rem 0.5rem' }}>{tj.label}</span>
                              </span>
                              <span style={{ fontSize: '0.75rem', color: '#6b7280', fontWeight: 700 }}>
                                {m.kcal} kcal · {Math.round(m.prot)}P / {Math.round(m.carbs)}G / {Math.round(m.fat)}L
                              </span>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                              {meals.map(meal => {
                                const foods = [...(meal.nutrition_plan_foods || [])].sort((a, b) => (a.ordre ?? 0) - (b.ordre ?? 0))
                                return (
                                  <div key={meal.id}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.6rem', fontSize: '0.75rem' }}>
                                      <span style={{ color: '#6b7280', fontWeight: 700, flexShrink: 0, width: 78 }}>{MEAL_LABELS[meal.meal_type] || meal.meal_type}</span>
                                      <span style={{ flex: 1, color: '#374151', fontWeight: 600 }}>{meal.nom}</span>
                                      <span style={{ color: '#6b7280', fontWeight: 600, flexShrink: 0 }}>{meal.kcal} kcal</span>
                                    </div>
                                    {foods.length > 0 && (
                                      <div style={{ paddingLeft: 86, marginTop: 2, display: 'flex', flexDirection: 'column', gap: 1 }}>
                                        {foods.map(f => (
                                          <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.6rem', fontSize: '0.75rem', color: '#6b7280' }}>
                                            <span>{f.nom}</span>
                                            <span style={{ flexShrink: 0, fontWeight: 700 }}>{f.quantite_g ? `${Math.round(f.quantite_g)} g` : '—'}</span>
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                )
                              })}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </details>
                )
              })()}
            </div>
          )}

          {/* ── Adhérence 7 jours ── */}
          {nutritionAdher.length > 0 && (
            <div style={{ background: 'white', borderRadius: 14, padding: '1.25rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)', marginBottom: '0.75rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                <p style={{ ...styles.sectionTitle, margin: 0, flex: 1 }}>Adhérence sur 7 jours</p>
                <button onClick={() => setHistoriqueNutri(true)}
                  style={{ background: 'none', border: '1.5px solid #e5e7eb', borderRadius: 8, padding: '5px 10px', marginRight: 10, fontSize: '0.78rem', fontWeight: 700, color: '#374151', cursor: 'pointer', fontFamily: 'inherit' }}>
                  Historique par semaine
                </button>
                {(() => {
                  // Un jour sans aucune saisie n'est pas un jour raté : il ne compte pas
                  const withData = nutritionAdher.filter(d => d.total > 0 && d.fait + d.horsplan + d.saute > 0)
                  if (!withData.length) return null
                  const avg = Math.round(withData.reduce((s, d) => s + (d.adherPct || 0), 0) / withData.length)
                  return (
                    <span style={{ fontSize: '0.85rem', fontWeight: 800, color: avg >= 80 ? '#16a34a' : avg >= 50 ? '#d97706' : '#ef4444' }}>
                      {avg}% moy.
                    </span>
                  )
                })()}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                {nutritionAdher.map(({ date, fait, horsplan, saute, total, kcalPrevu, kcalMange, adherPct }) => {
                  const dayLabel = new Date(date + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })
                  const isToday  = date === isoLocal()
                  const noData   = total === 0 || (fait + horsplan + saute) === 0
                  const dotColor = noData ? '#d1d5db' : adherPct >= 80 ? '#16a34a' : adherPct >= 50 ? '#d97706' : '#ef4444'
                  return (
                    <div key={date} style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                      <span style={{ fontSize: '0.75rem', color: isToday ? '#1a1a1a' : '#6b7280', fontWeight: isToday ? 700 : 400, width: 74, flexShrink: 0 }}>{dayLabel}</span>
                      <div style={{ flex: 1, height: 6, background: '#f3f4f6', borderRadius: 999, overflow: 'hidden', display: 'flex' }}>
                        {total > 0 && (
                          <>
                            <div style={{ height: '100%', width: `${fait / total * 100}%`, background: '#16a34a' }} />
                            <div style={{ height: '100%', width: `${horsplan / total * 100}%`, background: '#d97706' }} />
                            <div style={{ height: '100%', width: `${saute / total * 100}%`, background: '#ef4444' }} />
                          </>
                        )}
                      </div>
                      <span style={{ fontSize: '0.75rem', fontWeight: 700, color: dotColor, width: 34, textAlign: 'right', flexShrink: 0 }}>
                        {noData ? '—' : `${adherPct}%`}
                      </span>
                      {kcalPrevu > 0 && (
                        <span style={{ fontSize: '0.75rem', color: '#6b7280', width: 70, textAlign: 'right', flexShrink: 0 }}>
                          {kcalMange > 0 ? `${Math.round(kcalMange)} kcal` : '—'}
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.6rem', flexWrap: 'wrap' }}>
                {[{ color: '#16a34a', label: 'Fait' }, { color: '#d97706', label: 'Hors plan' }, { color: '#ef4444', label: 'Sauté' }].map(({ color, label }) => (
                  <span key={label} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: '0.75rem', color: '#6b7280' }}>
                    <span style={{ width: 8, height: 8, borderRadius: 2, background: color, display: 'inline-block' }} />{label}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* ── Profil nutritionnel ── */}
          {nutritionProfile ? (
            <div style={{ background: 'white', borderRadius: 14, padding: '1.25rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
              <p style={{ ...styles.sectionTitle, marginBottom: '0.75rem' }}>Profil nutritionnel</p>
              <div style={{ marginBottom: '1rem' }}>
                <p style={{ fontSize: '0.75rem', fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', margin: '0 0 0.6rem' }}>
                  Données physiques
                </p>
                {(nutritionProfile.poids_kg || nutritionProfile.taille_cm || nutritionProfile.age_ans) ? (
                  <>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.5rem', marginBottom: '0.75rem' }}>
                      {[
                        ['Poids', nutritionProfile.poids_kg && `${nutritionProfile.poids_kg} kg`],
                        ['Taille', nutritionProfile.taille_cm && `${nutritionProfile.taille_cm} cm`],
                        ['Âge', nutritionProfile.age_ans && `${nutritionProfile.age_ans} ans`],
                      ].filter(([, v]) => v).map(([l, v]) => (
                        <div key={l} style={{ background: '#f9fafb', borderRadius: 10, padding: '0.6rem', textAlign: 'center' }}>
                          <div style={{ fontSize: '1rem', fontWeight: 900, color: '#1a1a1a' }}>{v}</div>
                          <div style={{ fontSize: '0.75rem', color: '#6b7280', fontWeight: 700, textTransform: 'uppercase', marginTop: 2 }}>{l}</div>
                        </div>
                      ))}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
                      {nutritionProfile.sexe && <InfoItem label="Sexe" value={nutritionProfile.sexe === 'homme' ? 'Homme' : 'Femme'} />}
                      {nutritionProfile.niveau_activite && <InfoItem label="Activité" value={{ sedentaire: 'Sédentaire', leger: 'Légèrement actif', modere: 'Modérément actif', actif: 'Actif', tres_actif: 'Très actif' }[nutritionProfile.niveau_activite] || nutritionProfile.niveau_activite} />}
                      {nutritionProfile.objectif_physique && <InfoItem label="Objectif" value={{ masse: 'Prise de masse', perte: 'Perte de poids', maintien: 'Maintien', recomposition: 'Recomposition' }[nutritionProfile.objectif_physique] || nutritionProfile.objectif_physique} full />}
                    </div>
                  </>
                ) : (
                  <p style={{ fontSize: '0.82rem', color: '#6b7280', margin: 0 }}>Questionnaire physique non renseigné.</p>
                )}
              </div>
              {(nutritionProfile.regime || nutritionProfile.allergenes?.length > 0 || nutritionProfile.exclusions?.length > 0 || nutritionProfile.notes) && (
                <div style={{ borderTop: '1px solid #f3f4f6', paddingTop: '0.75rem' }}>
                  <p style={{ fontSize: '0.75rem', fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', margin: '0 0 0.6rem' }}>
                    Préférences alimentaires
                  </p>
                  <div style={styles.infoGrid}>
                    {nutritionProfile.regime && <InfoItem label="Régime" value={nutritionProfile.regime} />}
                    {nutritionProfile.allergenes?.length > 0 && <InfoItem label="Allergènes" value={nutritionProfile.allergenes.join(', ')} full />}
                    {nutritionProfile.exclusions?.length > 0 && <InfoItem label="Exclusions" value={nutritionProfile.exclusions.join(', ')} full />}
                    {nutritionProfile.notes && <InfoItem label="Notes" value={nutritionProfile.notes} full />}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div style={styles.emptyCard}>Le client n'a pas encore renseigné son profil nutritionnel.</div>
          )}
        </div>
      )}

      {editMode && (
        <ModifierClientModal
          client={client}
          categories={categories}
          onCategories={setCategories}
          onClose={() => setEditMode(false)}
          onSaved={async () => { await fetchClient(); setEditMode(false); setListeVersion(v => v + 1) }}
        />
      )}

      </div>

      {/* ── Modal envoyer un contrat ── */}
      {showContratModal === 'envoyer' && (
        <EnvoyerContratModal
          client={client}
          estPremierContrat={contrats.length === 0}
          onClose={() => setShowContratModal(null)}
          onEnvoye={() => { setShowContratModal(null); fetchContrat() }}
        />
      )}
      </div>
      </div>
    </div>
  )
}

function IconMail() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ flexShrink: 0, color: '#6b7280' }}>
      <rect x="2" y="4" width="20" height="16" rx="2" /><path d="m2 7 10 6 10-6" />
    </svg>
  )
}
function IconPhone() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ flexShrink: 0, color: '#6b7280' }}>
      <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3-8.7A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .3 2 .7 3a2 2 0 0 1-.4 2.1L8 10.3a16 16 0 0 0 6 6l1.5-1.5a2 2 0 0 1 2-.4c1 .3 2 .5 3 .7a2 2 0 0 1 1.6 2z" />
    </svg>
  )
}

function InfoItem({ label, value, full, valueStyle }) {
  return (
    <div style={{ gridColumn: full ? '1 / -1' : 'auto' }}>
      <p style={{ fontSize: '0.75rem', fontWeight: '700', color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', margin: '0 0 0.2rem' }}>{label}</p>
      <p style={{ fontSize: '0.9rem', color: '#333333', margin: 0, ...valueStyle }}>{value}</p>
    </div>
  )
}

const styles = {
  loading: { minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  shell: { display: 'flex', minHeight: '100vh', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', background: '#f5f5f5' },
  sideCol: { width: 290, flexShrink: 0, borderRight: '1px solid #eee', background: '#f5f5f5', padding: '1.1rem 1rem', overflowY: 'auto', height: 'calc(100vh - 62px)', boxSizing: 'border-box', position: 'sticky', top: 62 },
  mainCol: { flex: 1, minWidth: 0, padding: '1.5rem 2rem 3rem' },
  listToggleBtn: { position: 'sticky', top: '50%', marginTop: -14, marginBottom: -28, zIndex: 40, width: 22, height: 28, borderRadius: '0 8px 8px 0', background: 'white', border: '1px solid #eee', borderLeft: 'none', color: '#6b7280', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '1px 0 4px rgba(0,0,0,0.05)', flexShrink: 0 },
  lien: { minHeight: 32, background: 'none', border: 'none', padding: 0, color: '#374151', fontSize: '0.76rem', fontWeight: 700, textDecoration: 'underline', textUnderlineOffset: 3, cursor: 'pointer', fontFamily: 'inherit' },
  backBtn: { background: 'none', border: 'none', color: '#6b7280', fontSize: '0.85rem', cursor: 'pointer', padding: 0, marginBottom: '0.85rem' },
  card: { background: 'white', borderRadius: '16px', padding: '1.5rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)', marginBottom: '1rem' },
  profileCard: { background: 'white', borderRadius: '16px', padding: '1.1rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' },
  avatar: { width: '56px', height: '56px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: '700', fontSize: '1.1rem', flexShrink: 0 },
  avatarCentered: { width: 52, height: 52, borderRadius: 15, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: '1.05rem', flexShrink: 0, background: 'linear-gradient(135deg,#333,#1f2937)', color: '#e4f816', marginBottom: '0.4rem' },
  clientName: { fontSize: '1.4rem', fontWeight: '800', color: '#333333', margin: '0 0 0.4rem' },
  clientNameCentered: { fontSize: '1rem', fontWeight: '800', color: '#1a1a1a', margin: 0, textAlign: 'center' },
  clientNameLeft: { fontSize: '0.92rem', fontWeight: '800', color: '#1a1a1a', margin: 0, lineHeight: 1.25, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  badge: { padding: '0.2rem 0.65rem', borderRadius: '999px', fontSize: '0.75rem', fontWeight: '600' },
  infoGrid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '1.25rem', padding: '1rem 0', borderTop: '1px solid #f3f4f6', borderBottom: '1px solid #f3f4f6' },
  sideSection: { borderTop: '1px solid #f3f4f6', paddingTop: '0.65rem', marginBottom: '0.65rem' },
  suiviGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(380px, 100%), 1fr))', gap: '1rem', alignItems: 'start', marginTop: '1rem' },
  gridCard: { background: 'white', borderRadius: 16, padding: '1.25rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' },
  statsRow: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', marginTop: '1rem' },
  statCard: { background: 'white', borderRadius: 14, padding: '0.9rem 1rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' },
  statCardLabel: { fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#6b7280', margin: '0 0 0.4rem' },
  statCycleName: { fontSize: '0.85rem', fontWeight: 800, margin: '0 0 2px', color: '#1a1a1a' },
  statCycleSub: { fontSize: '0.75rem', color: '#6b7280', margin: '0 0 6px' },
  barTrack: { height: 5, background: '#f3f4f6', borderRadius: 99, overflow: 'hidden' },
  barFill: { height: '100%', background: '#1a1a1a', borderRadius: 99 },
  weekPill: { display: 'inline-flex', alignItems: 'center', fontSize: '0.75rem', fontWeight: 700, padding: '2px 9px', borderRadius: 99, background: '#dcfce7', color: '#15803d', marginTop: 6 },
  cyclesStrip: { display: 'flex', gap: 8, overflowX: 'auto', WebkitOverflowScrolling: 'touch', paddingBottom: 2 },
  cycleChip: { position: 'relative', flexShrink: 0, background: '#f9fafb', border: '1px solid #eee', borderRadius: 11, padding: '8px 28px 8px 12px', minWidth: 140, cursor: 'default' },
  cycleChipActive: { background: '#1a1a1a', borderColor: '#1a1a1a' },
  sideLabel: { fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#6b7280', margin: '0 0 0.35rem' },
  sideRow: { display: 'flex', alignItems: 'center', gap: 7, fontSize: '0.78rem', marginBottom: '0.3rem', color: '#374151' },
  statRow: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.3rem', gap: 8 },
  statLabel: { fontSize: '0.75rem', color: '#6b7280', flexShrink: 0 },
  statVal: { fontSize: '0.76rem', fontWeight: 700, color: '#1a1a1a', textAlign: 'right' },
  sectionHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' },
  sectionTitle: { fontSize: '0.75rem', fontWeight: '700', color: '#374151', textTransform: 'uppercase', letterSpacing: '0.08em', margin: 0 },
  emptyCard: { background: 'white', borderRadius: '14px', padding: '2rem', textAlign: 'center', color: '#6b7280', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' },
  progCard: { background: 'white', borderRadius: '14px', padding: '1rem 1.25rem', cursor: 'pointer', boxShadow: '0 1px 3px rgba(0,0,0,0.06)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' },
  progNom: { fontWeight: '700', fontSize: '0.95rem', color: '#333333', margin: '0 0 0.2rem' },
  progMeta: { color: '#6b7280', fontSize: '0.8rem', margin: 0 },
  chevron: { color: '#6b7280', fontSize: '1.25rem' },
  calendarCard: { background: 'white', borderRadius: '16px', padding: '1.5rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' },
  row2: { display: 'flex', gap: '1rem' },
  label: { display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#374151', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.4rem' },
  input: { width: '100%', padding: '0.7rem 0.875rem', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '0.9rem', color: '#333333', outline: 'none', boxSizing: 'border-box' },
  select: { width: '100%', padding: '0.7rem 0.875rem', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '0.9rem', color: '#333333', outline: 'none', background: 'white', boxSizing: 'border-box' },
  textarea: { width: '100%', padding: '0.7rem 0.875rem', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '0.9rem', color: '#333333', outline: 'none', resize: 'vertical', boxSizing: 'border-box', fontFamily: 'inherit' },
  btnPrimary: { background: '#333333', color: '#e4f816', border: 'none', borderRadius: '10px', padding: '0.6rem 1.1rem', fontSize: '0.85rem', fontWeight: '700', cursor: 'pointer' },
  btnSecondary: { background: 'white', color: '#374151', border: '1.5px solid #e5e7eb', borderRadius: '10px', padding: '0.6rem 1.1rem', fontSize: '0.85rem', fontWeight: '600', cursor: 'pointer' },
  btnDanger: { background: '#fef2f2', color: '#dc2626', border: '1.5px solid #fecaca', borderRadius: '10px', padding: '0.6rem 1.1rem', fontSize: '0.85rem', fontWeight: '600', cursor: 'pointer' },
  colLabel:  { fontSize: '0.75rem', fontWeight: '700', color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em' },
  listItem: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid #f3f4f6' },
  liTitle: { fontSize: '0.8rem', fontWeight: '700', margin: 0, color: '#1a1a1a' },
  liSub: { fontSize: '0.75rem', color: '#6b7280', margin: '1px 0 0' },
  liVal: { fontSize: '0.75rem', fontWeight: '700', color: '#6b7280', flexShrink: 0 },
}
