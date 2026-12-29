import { useEffect, useState, useRef, Fragment } from 'react'
import SeanceAIModal from '../components/SeanceAIModal'
import SeanceTerrainCoach from './SeanceTerrainCoach'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { autoLinkBiblio } from '../utils/exerciceMatch'
import ChoixBibliotheque from '../components/ChoixBibliotheque'
import { searchFreeExDB } from '../utils/freeExerciseDB'
import Icon from '../components/Icon'
import { champsExercice, enregistrerModeleEnSortant, exerciceImporte, insererExercices } from '../utils/cyclesModeles'
import { confirmer, demander, prevenir } from '../components/Dialogue'
import { ecrire, pasEnregistre } from '../utils/ecrire'
import { sansAccent } from '../utils/texte'
import { imageRefusee, youtubeId } from '../utils/media'
import { lireEchauffementColle } from '../utils/echauffementColle'
import { noterOrigine, origineDe } from '../utils/modeleEnEdition'

const ICONE_FLAMME = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3c2 3 5 5 5 9a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5.5 1.5 1.5 2.5 3 2.5-1-2-1-4.5 0-7z"/></svg>

function newId() { return Math.random().toString(36).slice(2) }
/* ── WorkoutX GIF helpers (échauffement) ─────────────────────────────────── */
function AuthGif({ url, apiKey, style, alt }) {
  const [src, setSrc] = useState(null)
  const objRef = useRef(null)
  useEffect(() => {
    if (!url || !apiKey) return
    let mounted = true
    fetch(url, { headers: { 'X-WorkoutX-Key': apiKey } })
      .then(r => r.blob())
      .then(blob => {
        if (!mounted) return
        if (objRef.current) URL.revokeObjectURL(objRef.current)
        const u = URL.createObjectURL(blob)
        objRef.current = u
        setSrc(u)
      })
      .catch(() => {})
    return () => {
      mounted = false
      if (objRef.current) { URL.revokeObjectURL(objRef.current); objRef.current = null }
    }
  }, [url, apiKey])
  if (!src) return <div style={{ ...style, background: '#1a1a1a', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ opacity: 0.4 }}>…</span></div>
  return <img loading="lazy" src={src} alt={alt} style={{ ...style, objectFit: 'cover', display: 'block' }} />
}

function frToEnEchauff(nom) {
  const rules = [
    [/soulevé de terre roumain/gi,'romanian deadlift'],[/soulevé de terre/gi,'deadlift'],
    [/développé couché prise serrée/gi,'close grip bench press'],[/développé couché/gi,'bench press'],
    [/développé incliné/gi,'incline bench press'],[/développé décliné/gi,'decline bench press'],
    [/développé militaire/gi,'overhead press'],[/développé/gi,'press'],
    [/tirage horizontal/gi,'seated row'],[/tirage nuque/gi,'lat pulldown behind neck'],
    [/tirage poitrine/gi,'lat pulldown'],[/tirage vertical/gi,'lat pulldown'],[/tirage/gi,'row'],
    [/tractions? prise serrée/gi,'close grip pull up'],[/tractions? pronation/gi,'pull up'],
    [/tractions? supination/gi,'chin up'],[/tractions?/gi,'pull up'],
    [/élévations? latérales?/gi,'lateral raise'],[/élévations? frontales?/gi,'front raise'],
    [/élévations? postérieures?/gi,'rear delt raise'],[/écarté couché/gi,'chest fly'],
    [/écarté incliné/gi,'incline fly'],[/écarté/gi,'fly'],
    [/curl marteau/gi,'hammer curl'],[/curl incliné/gi,'incline curl'],
    [/curl concentré/gi,'concentration curl'],[/curl/gi,'curl'],
    [/extension nuque/gi,'skull crusher'],[/extension tricep/gi,'tricep extension'],
    [/extension/gi,'extension'],[/leg press/gi,'leg press'],[/leg curl/gi,'leg curl'],
    [/mollets? debout/gi,'standing calf raise'],[/mollets? assis/gi,'seated calf raise'],
    [/mollets?/gi,'calf raise'],[/fentes? marchées?/gi,'walking lunge'],
    [/fentes? bulgares?/gi,'bulgarian split squat'],[/fentes?/gi,'lunge'],
    [/squat goblet/gi,'goblet squat'],[/squat bulgare/gi,'bulgarian split squat'],
    [/squat sumo/gi,'sumo squat'],[/squat/gi,'squat'],
    [/hip thrust/gi,'hip thrust'],[/rowing/gi,'row'],[/gainage/gi,'plank'],
    [/pompes?/gi,'push up'],[/dips?/gi,'dip'],[/presse cuisse/gi,'leg press'],
    [/presse/gi,'press'],[/haltères?/gi,'dumbbell'],[/barre/gi,'barbell'],
    [/câble|poulie/gi,'cable'],[/smith/gi,'smith machine'],
    [/incliné/gi,'incline'],[/décliné/gi,'decline'],[/couché/gi,'lying'],
    [/debout/gi,'standing'],[/assis/gi,'seated'],
    [/unilatéral|uni\b/gi,'single arm'],[/bilatéral/gi,''],
    [/prise large/gi,'wide grip'],[/prise serrée/gi,'close grip'],
    [/prise neutre/gi,'neutral grip'],[/prise inversée/gi,'reverse grip'],
  ]
  let s = nom
  for (const [p, r] of rules) s = s.replace(p, r)
  return s.normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/\s+/g,' ').trim()
}

const CHAMPS_EXO = '*, charges(*), bibliotheque_exercices(image_url)'

// Trie les exercices par code (A1 < A2 < B1 < B2 < …)
function sortCodeKey(code) {
  if (!code) return ['~', 9999]
  const letter = (code.match(/^[A-Za-z]+/)?.[0] || '~').toUpperCase()
  const num    = parseInt(code.match(/\d+/)?.[0] || '9999')
  return [letter, num]
}
const trierParCode = liste => [...liste].sort((a, b) => {
  const [al, an] = sortCodeKey(a.code)
  const [bl, bn] = sortCodeKey(b.code)
  if (al !== bl) return al < bl ? -1 : 1
  return an - bn
})
const lettreBloc = code => code?.match(/^([A-Za-z]+)/)?.[1]?.toUpperCase() || null
// Séries : un nombre entier, ou rien. « 3-4 » était enregistré « 3 » sans le dire.
const seriesInvalides = v => String(v ?? '').trim() !== '' && !/^\d+$/.test(String(v).trim())
const alerteSeries = nom => prevenir(`Séries${nom ? ` de « ${nom} »` : ''} : écris un nombre entier, par exemple 4. Pour une fourchette (3 à 4), précise-la dans les reps ou dans la progression.`)

export default function Seance() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [seance, setSeance] = useState(null)
  const [exercices, setExercices] = useState([])
  // exercicesRef supprimé — la progression utilise maintenant progDraft (state contrôlé)
  const [charges, setCharges] = useState({})
  const [trackingMap, setTrackingMap] = useState({})
  const [serieTrackingMap, setSerieTrackingMap] = useState({}) // { [exId]: { [semaine]: [{ serie, poids, reps_reelles, valide }] } }
  const [rpeSeances, setRpeSeances] = useState({})
  const [notesClient, setNotesClient] = useState([]) // notes laissées par le client en fin de séance (seance_commentaires)
  const [semaines, setSemaines] = useState(4)
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState({ code: '', nom: '', series: '', repetitions: '', tempo: '', recuperation: '', type_intensite: '', valeur_intensite: '', bibliotheque_id: null, media_url: '' })
  const [enEdition, setEnEdition] = useState(null)
  const [formEdition, setFormEdition] = useState({})
  const [showProgressionFor, setShowProgressionFor] = useState(null) // exercice id
  const [menuEx, setMenuEx] = useState(null) // exercice dont le menu d'actions est ouvert
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0 })
  const menuRef = useRef(null)
  useEffect(() => {
    if (!menuEx) return
    const fermer = e => { if (menuRef.current && !menuRef.current.contains(e.target) && !e.target.closest('[aria-label="Plus d\'actions"]')) setMenuEx(null) }
    const auDefilement = () => setMenuEx(null)
    document.addEventListener('mousedown', fermer)
    window.addEventListener('scroll', auDefilement, true)
    return () => { document.removeEventListener('mousedown', fermer); window.removeEventListener('scroll', auDefilement, true) }
  }, [menuEx])
  const [showWarmupFor, setShowWarmupFor]           = useState(null) // exercice id
  const [showSeriesFor, setShowSeriesFor]           = useState(null) // exercice id
  const [biblioEchauffOpen, setBiblioEchauffOpen]  = useState(null) // exercice id
  const [biblioEchauffList, setBiblioEchauffList]  = useState([])
  const [biblioEchauffSearch, setBiblioEchauffSearch] = useState('')
  const [biblioEchauffLoading, setBiblioEchauffLoading] = useState(false)
  const [showLibraryFor, setShowLibraryFor]         = useState(null) // exercice id
  const [librarySuggestions, setLibrarySuggestions] = useState([])
  const [librarySearching, setLibrarySearching]     = useState(false)
  const [notif, setNotif] = useState(null) // message de confirmation éphémère
  const notifTimer = useRef(null)
  const [editAllMode, setEditAllMode] = useState(false)
  const [mesure, setMesure] = useState('kg') // tableau : charges ou RPE, une valeur par case
  const [formEditions, setFormEditions] = useState({}) // { [exId]: { code, nom, ... } }
  const [biblioSearch, setBiblioSearch] = useState('')
  const [biblioResults, setBiblioResults] = useState([])
  const [showFullLibrary, setShowFullLibrary] = useState(false)
  const [saveToLibrary, setSaveToLibrary] = useState(false)
  const [libraryImageFile, setLibraryImageFile] = useState(null)
  const [libraryImagePreview, setLibraryImagePreview] = useState(null)
  const libraryFileRef = useRef(null)
  const [nomSuggestions, setNomSuggestions] = useState([])
  const [apercu, setApercu] = useState(null) // GIF / image de l'exercice choisi dans la zone d'ajout
  const [editNomSuggestions, setEditNomSuggestions] = useState([])
  const [templateSaved, setTemplateSaved] = useState(false)
  const [savingTemplate, setSavingTemplate] = useState(false)
  const [savingAll, setSavingAll] = useState(false)
  const [progSaved, setProgSaved] = useState({})   // { [exId]: true } flash feedback
  const [progDraft, setProgDraft] = useState(null)  // blocs en cours d'édition (inputs contrôlés)
  const [biblioFull, setBiblioFull] = useState([])  // toute la bibliothèque pour auto-matching
  const [pendingAutoLink, setPendingAutoLink] = useState(null) // { exerciceNom, biblioNom }
  const autoLinkResolverRef = useRef(null)

  function waitForAutoLinkConfirm(exerciceNom, biblioNom) {
    return new Promise(resolve => {
      autoLinkResolverRef.current = resolve
      setPendingAutoLink({ exerciceNom, biblioNom })
    })
  }
  function handleAutoLinkDecision(accept) {
    setPendingAutoLink(null)
    autoLinkResolverRef.current?.(accept)
    autoLinkResolverRef.current = null
  }
  const [showAIModal, setShowAIModal] = useState(false)
  const [ouvert, setOuvert] = useState(null) // tuile du haut ouverte : 'echauff' | 'cardio' | 'notes'
  // Cardio — objet { [semaine]: { type, duree_min, intensite, note, media_url } | null }
  const [cardioDebut, setCardioDebut]       = useState({})
  const [cardioFin, setCardioFin]           = useState({})
  const [cardioDebutSem, setCardioDebutSem] = useState(1)
  const [cardioFinSem,   setCardioFinSem]   = useState(1)
  const [uploadingCardio, setUploadingCardio] = useState(false)
  const cardioImgDebutRef = useRef(null)
  const cardioImgFinRef   = useRef(null)
  // Blocs cardio (texte libre) — [{ titre, texte }]
  const [cardioBlocs, setCardioBlocs]             = useState([])
  // Échauffement
  const [echauffement, setEchauffement]           = useState([])
  const [echauffForm, setEchauffForm]             = useState({ nom: '', reps: '', groupe: '', tours: '' })
  const [showImportEchauff, setShowImportEchauff] = useState(false)
  const [echauffTemplates, setEchauffTemplates]   = useState([])
  const [loadingTemplates, setLoadingTemplates]   = useState(false)
  const [editingEchauffId, setEditingEchauffId]   = useState(null)
  const [editEchauffForm, setEditEchauffForm]     = useState({ nom: '', reps: '', groupe: '', tours: '', image_url: '' })
  const [echauffBiblioFlash, setEchauffBiblioFlash] = useState({}) // { [lid]: 'saved'|'exists'|'saving' }
  const [uploadingEchauff, setUploadingEchauff]   = useState(false)
  const echauffImgRef = useRef(null)
  const [showEchauffPaste, setShowEchauffPaste]   = useState(false)
  const [echauffPasteText, setEchauffPasteText]   = useState('')
  const [echauffParsed, setEchauffParsed]         = useState(null)
  // WorkoutX GIF pour échauffement
  const [wxKey, setWxKey]                         = useState(() => localStorage.getItem('workoutx_key') || '')
  const [showWxKeyInput, setShowWxKeyInput]        = useState(false)
  const [gifEchauffOpen, setGifEchauffOpen]        = useState(false)
  const [gifResults, setGifResults]               = useState([])
  const [gifSearching, setGifSearching]           = useState(false)
  const [gifQuery, setGifQuery]                   = useState('')
  const [gifTranslated, setGifTranslated]         = useState('')


  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fetchSeance(); fetchBiblioFull() }, [])

  // Séance d'un cycle modèle : le modèle suit, même en partant par le menu
  const programmeRef = useRef(null)
  programmeRef.current = seance?.programmes
  useEffect(() => () => enregistrerModeleEnSortant(programmeRef.current), [])

  async function fetchBiblioFull() {
    const { data } = await supabase.from('bibliotheque_exercices').select('id, nom, categorie, image_url').order('nom')
    if (data) setBiblioFull(data)
  }

  async function fetchSeance() {
    const { data, error } = await supabase.from('seances').select('*, programmes(id, nom, client_id, semaines, bibliotheque_template_id)').eq('id', id).single()
    if (error) console.error(error)
    else { setSeance(data); setSemaines(data.programmes?.semaines || 4); setEchauffement(data.echauffement || []); setCardioDebut(data.cardio_debut || {}); setCardioFin(data.cardio_fin || {}); setCardioBlocs(Array.isArray(data.cardio_blocs) ? data.cardio_blocs : []); await fetchExercices(); await fetchRpeSeances(); fetchNotesClient() }
    setLoading(false)
  }

  async function fetchExercices() {
    const { data, error } = await supabase.from('exercices').select(CHAMPS_EXO).eq('seance_id', id).order('ordre', { ascending: true })
    if (error) console.error(error)
    else {
      // Garantir que chaque bloc de progression a un id unique
      // (les anciens enregistrements en DB peuvent ne pas en avoir)
      const normalized = (data || []).map(ex => ({
        ...ex,
        progressions: (ex.progressions || []).map(p => ({
          ...p,
          id: p.id || Math.random().toString(36).slice(2),
        })),
      }))
      // Toujours trier par code au chargement (A1 < A2 < B1 < B2…)
      const byCode = trierParCode(normalized)
      // Répercuter l'ordre corrigé en DB si nécessaire
      byCode.forEach(async (ex, i) => {
        if (ex.ordre !== i + 1) await supabase.from('exercices').update({ ordre: i + 1 }).eq('id', ex.id)
      })
      setExercices(byCode)
      const chargesMap = {}
      data.forEach(ex => {
        chargesMap[ex.id] = {}
        ex.charges.forEach(c => { chargesMap[ex.id][c.semaine] = { id: c.id, charge: c.charge, rpe_reel: c.rpe_reel } })
      })
      setCharges(chargesMap)

      // Séries réellement effectuées par le client (serie_tracking, travail uniquement : serie < 1000)
      const exIds = data.map(ex => ex.id)
      if (exIds.length > 0) {
        const { data: series } = await supabase
          .from('serie_tracking')
          .select('exercice_id, semaine, serie, poids, reps_reelles, valide')
          .in('exercice_id', exIds)
          .lt('serie', 1000)
          .order('serie', { ascending: true })
        const tMap = {}  // poids max par exercice/semaine (fallback charge cible)
        const stMap = {} // détail par serie : { [exId]: { [semaine]: [{ serie, poids, reps_reelles, valide }] } }
        ;(series || []).forEach(s => {
          if (s.semaine == null) return
          const poids = parseFloat(s.poids)
          // tMap : poids max (existant)
          if (poids) {
            if (!tMap[s.exercice_id]) tMap[s.exercice_id] = {}
            if (!tMap[s.exercice_id][s.semaine] || poids > tMap[s.exercice_id][s.semaine]) {
              tMap[s.exercice_id][s.semaine] = poids
            }
          }
          // stMap : détail complet
          if (!stMap[s.exercice_id]) stMap[s.exercice_id] = {}
          if (!stMap[s.exercice_id][s.semaine]) stMap[s.exercice_id][s.semaine] = []
          stMap[s.exercice_id][s.semaine].push({ serie: s.serie, poids: s.poids, reps_reelles: s.reps_reelles, valide: s.valide })
        })
        setTrackingMap(tMap)
        setSerieTrackingMap(stMap)
      }
    }
  }

  async function fetchNotesClient() {
    const { data } = await supabase.from('seance_commentaires').select('semaine, texte, non_effectuee, created_at')
      .eq('seance_id', id).order('semaine', { ascending: false })
    setNotesClient((data || []).filter(n => (n.texte || '').trim() || n.non_effectuee))
  }

  async function fetchRpeSeances() {
    const { data, error } = await supabase.from('rpe_seances').select('*').eq('seance_id', id)
    if (error) console.error(error)
    else {
      const rpeMap = {}
      data.forEach(r => { rpeMap[r.semaine] = { id: r.id, rpe_cible: r.rpe_cible, rpe_reel: r.rpe_reel } })
      setRpeSeances(rpeMap)
    }
  }

  // Recherche dans la bibliothèque déjà chargée (sans accents ni majuscules).
  function chercherBiblio(query, n) {
    const q = sansAccent(query)
    if (!q) return []
    const mots = q.split(/\s+/)
    return biblioFull.filter(ex => { const nom = sansAccent(ex.nom); return mots.every(m => nom.includes(m)) })
      .sort((a, b) => sansAccent(a.nom).indexOf(mots[0]) - sansAccent(b.nom).indexOf(mots[0]) || a.nom.length - b.nom.length)
      .slice(0, n)
  }
  function searchBiblio(query) { setBiblioResults(chercherBiblio(query, 8)) }
  function searchNom(query) { setNomSuggestions(chercherBiblio(query, 6)) }
  function searchEditNom(query) { setEditNomSuggestions(chercherBiblio(query, 6)) }

  function selectFromBiblio(ex) {
    setForm(f => ({ ...f, nom: ex.nom, bibliotheque_id: ex.id }))
    setApercu(ex.image_url || null)
    setNomSuggestions([])
    setBiblioSearch('')
    setBiblioResults([])
    setShowFullLibrary(false)
  }

  const ajoutEnCours = useRef(false)
  async function ajouterExercice(e) {
    e.preventDefault()
    if (!form.code.trim() || !form.nom.trim() || ajoutEnCours.current) return
    if (seriesInvalides(form.series)) { alerteSeries(); return }
    ajoutEnCours.current = true
    try { await ajouterLeFormulaire() } finally { ajoutEnCours.current = false }
  }

  async function ajouterLeFormulaire() {
    let bibliotheque_id = form.bibliotheque_id || null

    if (saveToLibrary && !form.bibliotheque_id) {
      let image_url = null
      if (libraryImageFile) {
        const ext = libraryImageFile.name.split('.').pop()
        const path = `${Date.now()}.${ext}`
        const { error: upErr } = await supabase.storage.from('exercices').upload(path, libraryImageFile)
        if (upErr) pasEnregistre(upErr, "L'image n'a pas été envoyée : la fiche est créée sans image.")
        else {
          const { data: { publicUrl } } = supabase.storage.from('exercices').getPublicUrl(path)
          image_url = publicUrl
        }
      }
      const { data: libData, error: libErr } = await supabase.from('bibliotheque_exercices')
        .insert([{ nom: form.nom, image_url }]).select().single()
      if (libErr) pasEnregistre(libErr, "L'exercice n'a pas été ajouté à la bibliothèque.")
      if (libData) {
        bibliotheque_id = libData.id
        setBiblioFull(prev => [...prev, { id: libData.id, nom: libData.nom, image_url }].sort((a, b) => a.nom.localeCompare(b.nom)))
      }
    }

    // ── Auto-matching bibliothèque si pas encore lié ──
    if (!bibliotheque_id && biblioFull.length > 0) {
      const autoFound = autoLinkBiblio(form.nom, biblioFull)
      if (autoFound) {
        const foundNom = biblioFull.find(b => b.id === autoFound)?.nom
        const accepted = await waitForAutoLinkConfirm(form.nom, foundNom)
        if (accepted) bibliotheque_id = autoFound
      }
    }

    const { data, error } = await supabase.from('exercices').insert([{
      seance_id: id, code: form.code, nom: form.nom,
      series: form.series ? parseInt(form.series) : null,
      repetitions: form.repetitions, tempo: form.tempo,
      recuperation: form.recuperation, type_intensite: form.type_intensite,
      valeur_intensite: form.valeur_intensite, ordre: exercices.length + 1,
      bibliotheque_id, media_url: form.media_url || null,
    }]).select(CHAMPS_EXO).single()
    if (error) pasEnregistre(error, "L'exercice n'a pas été ajouté.")
    else {
      await ranger([...exercices, { ...data, charges: [] }])
      setCharges({ ...charges, [data.id]: {} })
      setForm({ code: '', nom: '', series: '', repetitions: '', tempo: '', recuperation: '', type_intensite: '', valeur_intensite: '', bibliotheque_id: null, media_url: '' })
      setBiblioSearch('')
      setSaveToLibrary(false)
      setLibraryImageFile(null)
      setLibraryImagePreview(null)
      setApercu(null)
      setNomSuggestions([])
    }
  }

  // Trie par code, enregistre les nouveaux rangs et met l'écran à jour
  async function ranger(liste) {
    const tries = trierParCode(liste)
    setExercices(tries.map((ex, i) => ({ ...ex, ordre: i + 1 })))
    const reponses = await Promise.all(tries.map((ex, i) => ex.ordre === i + 1 ? {} : supabase.from('exercices').update({ ordre: i + 1 }).eq('id', ex.id)))
    const rate = reponses.find(x => x.error)
    if (rate) pasEnregistre(rate.error, "L'ordre des exercices n'a pas été enregistré.")
  }

  async function insertAIExercices({ exercices: aiExs }) {
    try {
      await insererExercices(aiExs.map((ex, i) => ({ seance_id: id, ...exerciceImporte(ex, exercices.length + i) })))
    } catch (e) { pasEnregistre(e, "Les exercices proposés n'ont pas été ajoutés."); return }
    fetchExercices()
  }

  // Copie placée à la fin du même bloc (A1 → A3 si A2 existe), sans les charges
  async function dupliquerExercice(ex) {
    const lettre = lettreBloc(ex.code) || 'A'
    const code = lettre + (Math.max(0, ...exercices.filter(e => lettreBloc(e.code) === lettre).map(e => parseInt(e.code.match(/\d+/)?.[0]) || 0)) + 1)
    const { data, error } = await supabase.from('exercices')
      .insert([{ seance_id: id, ...champsExercice(ex), code, ordre: exercices.length + 1 }]).select(CHAMPS_EXO).single()
    if (error) { pasEnregistre(error, "L'exercice n'a pas été dupliqué."); return }
    setCharges(c => ({ ...c, [data.id]: {} }))
    await ranger([...exercices, data])
    afficherNotif(`« ${ex.nom} » dupliqué en ${code}`)
  }

  // Monter ou descendre : les deux voisins échangent leur code (A1 ↔ A2)
  async function deplacerExercice(idx, sens) {
    const a = exercices[idx], b = exercices[idx + sens]
    if (!a || !b) return
    const reponses = await Promise.all([[a, b], [b, a]].map(([x, y]) => supabase.from('exercices').update({ code: y.code, ordre: y.ordre }).eq('id', x.id)))
    const rate = reponses.find(x => x.error)
    if (rate) { pasEnregistre(rate.error); fetchExercices(); return }
    const liste = [...exercices]
    liste[idx] = { ...b, code: a.code, ordre: a.ordre }
    liste[idx + sens] = { ...a, code: b.code, ordre: b.ordre }
    setExercices(liste)
  }

  function startEditAll() {
    const forms = {}
    exercices.forEach(ex => {
      forms[ex.id] = {
        code: ex.code || '', nom: ex.nom || '',
        series: ex.series || '', repetitions: ex.repetitions || '',
        tempo: ex.tempo || '', recuperation: ex.recuperation || '',
        type_intensite: ex.type_intensite || '', valeur_intensite: ex.valeur_intensite || '',
        media_url: ex.media_url || '',
      }
    })
    setFormEditions(forms)
    setEditAllMode(true)
    setEnEdition(null)
  }

  function updateFormEdition(exId, field, val) {
    setFormEditions(prev => ({ ...prev, [exId]: { ...prev[exId], [field]: val } }))
  }

  // Fiche de bibliothèque après un changement de nom : jamais celle de l'ancien exercice
  async function lienPourNom(nom, ex) {
    const memeNom = sansAccent(nom) === sansAccent(ex.nom)
    if (memeNom && (ex.bibliotheque_id || editAllMode)) return ex.bibliotheque_id || null
    const trouve = nom && autoLinkBiblio(nom, biblioFull)
    if (!trouve) return null
    if (trouve === ex.bibliotheque_id) return trouve
    return await waitForAutoLinkConfirm(nom, biblioFull.find(b => b.id === trouve)?.nom) ? trouve : null
  }
  // Même chose pour la vidéo collée à la main
  async function mediaPourNom(f, ex) {
    if (!f.media_url || f.media_url !== ex.media_url || sansAccent(f.nom) === sansAccent(ex.nom)) return f.media_url || null
    return await confirmer(`« ${ex.nom} » devient « ${f.nom} ». La vidéo ou l'image actuelle correspond-elle toujours ?`, { action: 'Oui, la garder', annuler: 'Non, la retirer' }) ? f.media_url : null
  }

  // Enregistre un exercice modifié. Renvoie sa nouvelle version, ou null si échec.
  async function enregistrerExercice(ex, f) {
    const bibliotheque_id = f.bibliotheque_id || await lienPourNom(f.nom, ex)
    const patch = {
      code: f.code, nom: f.nom,
      series: f.series ? parseInt(f.series) : null,
      repetitions: f.repetitions, tempo: f.tempo,
      recuperation: f.recuperation, type_intensite: f.type_intensite,
      valeur_intensite: f.valeur_intensite,
      media_url: await mediaPourNom(f, ex),
      bibliotheque_id,
    }
    const { error } = await supabase.from('exercices').update(patch).eq('id', ex.id)
    if (error) return null
    const fiche = biblioFull.find(b => b.id === bibliotheque_id)
    return { ...ex, ...patch, bibliotheque_exercices: fiche ? { image_url: fiche.image_url } : bibliotheque_id ? ex.bibliotheque_exercices : null }
  }

  async function saveAllEditions() {
    const fautif = Object.values(formEditions).find(f => seriesInvalides(f.series))
    if (fautif) { alerteSeries(fautif.nom); return }
    setSavingAll(true)
    const suivants = []
    const rates = []
    for (const ex of exercices) {
      const f = formEditions[ex.id]
      const maj = f ? await enregistrerExercice(ex, f) : ex
      if (!maj) rates.push(f.nom || ex.nom)
      suivants.push(maj || ex)
    }
    await ranger(suivants)
    setSavingAll(false)
    if (rates.length) { prevenir(`Pas enregistré : ${rates.join(', ')}.\n\nVérifie ta connexion puis clique à nouveau sur « Enregistrer tout ».`); return }
    setEditAllMode(false)
  }

  async function sauvegarderEdition(exId) {
    if (seriesInvalides(formEdition.series)) { alerteSeries(); return }
    const maj = await enregistrerExercice(exercices.find(e => e.id === exId), formEdition)
    if (!maj) { prevenir('Pas enregistré. Vérifie ta connexion puis réessaie.'); return }
    await ranger(exercices.map(ex => ex.id === exId ? maj : ex))
    setEnEdition(null)
  }

  async function supprimerExercice(exId) {
    const ex = exercices.find(e => e.id === exId)
    if (!await confirmer(`Supprimer « ${ex?.nom || 'cet exercice'} » ?\n\nLes charges et les séries notées par l'athlète seront supprimées aussi.`, { action: 'Supprimer', danger: true })) return
    if (!await ecrire(supabase.from('exercices').delete().eq('id', exId), "L'exercice n'a pas été supprimé.")) return
    setExercices(prev => prev.filter(e => e.id !== exId))
    setCharges(prev => { const suite = { ...prev }; delete suite[exId]; return suite })
  }

  // Une case kg / RPE. Rien n'est écrit si la valeur n'a pas changé, et les
  // écritures d'une même case passent l'une après l'autre (pas de doublon).
  const chargesRef = useRef(charges)
  chargesRef.current = charges
  const rpeRef = useRef(rpeSeances)
  rpeRef.current = rpeSeances
  const fileCases = useRef({})
  function aLaSuite(cle, action) {
    fileCases.current[cle] = (fileCases.current[cle] || Promise.resolve()).then(action).catch(e => pasEnregistre(e))
  }
  function updateCharge(exId, semaine, field, input) {
    if (input.value === input.defaultValue) return
    const valeur = field === 'rpe_reel' ? (input.value || null) : input.value
    aLaSuite(`${exId}-${semaine}`, async () => {
      const existing = chargesRef.current[exId]?.[semaine]
      const { data, error } = existing
        ? await supabase.from('charges').update({ [field]: valeur }).eq('id', existing.id)
        : await supabase.from('charges').insert([{ exercice_id: exId, semaine, [field]: valeur }]).select().single()
      if (error) return pasEnregistre(error)
      chargesRef.current = { ...chargesRef.current, [exId]: { ...chargesRef.current[exId], [semaine]: { ...(existing || { id: data.id, charge: '', rpe_reel: null }), [field]: valeur } } }
      setCharges(chargesRef.current)
    })
  }

  // ── Progressions par semaines ──────────────────────────────────────────
  // Le brouillon s'enregistre tout seul quand on ferme le panneau, qu'on ouvre
  // un autre exercice ou qu'on quitte la page.
  const exercicesRef = useRef(exercices)
  exercicesRef.current = exercices
  const progDraftRef = useRef(progDraft)
  progDraftRef.current = progDraft
  const progressionModifiee = exId => progDraftRef.current &&
    JSON.stringify(progDraftRef.current) !== JSON.stringify(exercicesRef.current.find(e => e.id === exId)?.progressions || [])
  useEffect(() => {
    const exId = showProgressionFor
    if (!exId) { setProgDraft(null); return }
    const ex = exercicesRef.current.find(e => e.id === exId)
    // Deep copy pour que le draft soit indépendant du state exercices
    setProgDraft(JSON.parse(JSON.stringify(ex?.progressions || [])))
    return () => { if (progressionModifiee(exId)) saveProgression(exId) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showProgressionFor])

  // Met à jour un champ d'un bloc dans le draft (inputs contrôlés — aucun Supabase)
  function updateDraftField(blocId, field, val) {
    setProgDraft(prev => (prev || []).map(p =>
      p.id === blocId ? { ...p, [field]: val } : p
    ))
  }

  // Ajoute un nouveau bloc dans le draft
  function addProgBloc(exId) {
    const ex = exercices.find(e => e.id === exId)
    const progs = progDraft || ex?.progressions || []
    const dernier = progs[progs.length - 1] // le nouveau bloc repart du précédent
    const lastFin = parseInt(dernier?.semaine_fin) || 0
    const debut = lastFin + 1
    const fin = debut + 1
    const newBloc = {
      id: Math.random().toString(36).slice(2),
      label: `S${debut}-${fin}`,
      semaine_debut: debut,
      semaine_fin: fin,
      series: dernier?.series ?? ex?.series ?? '',
      repetitions: dernier?.repetitions ?? ex?.repetitions ?? '',
      valeur_intensite: dernier?.valeur_intensite ?? ex?.valeur_intensite ?? '',
      detail: '',
      nom_variante: '',
    }
    setProgDraft(prev => [...(prev || []), newBloc])
  }

  // Supprime un bloc du draft
  function removeProgBloc(blocId) {
    setProgDraft(prev => (prev || []).filter(p => p.id !== blocId))
  }

  // Sauvegarde le draft dans Supabase + met à jour exercices state
  async function saveProgression(exId) {
    const progs = progDraftRef.current || []
    if (!await ecrire(supabase.from('exercices').update({ progressions: progs }).eq('id', exId), "La progression n'a pas été enregistrée.")) return
    setExercices(prev => prev.map(e => e.id === exId ? { ...e, progressions: progs } : e))
    setProgSaved(prev => ({ ...prev, [exId]: true }))
    setTimeout(() => setProgSaved(prev => ({ ...prev, [exId]: false })), 2000)
  }

  // ── Séries d'échauffement (définies par le coach) ──────────────────────
  async function saveSeriesEchauffement(exId, series) {
    setExercices(prev => prev.map(ex => ex.id === exId ? { ...ex, series_echauffement: series } : ex))
    await ecrire(supabase.from('exercices').update({ series_echauffement: series }).eq('id', exId))
  }
  function addWarmupCoach(exId) {
    const ex = exercices.find(e => e.id === exId)
    const current = ex?.series_echauffement || []
    saveSeriesEchauffement(exId, [...current, { reps: '', pourcentage: '', nom: '', image_url: null }])
  }
  function updateWarmupCoach(exId, idx, field, val) {
    // À l'écran seulement ; enregistré en sortant du champ
    setExercices(prev => prev.map(ex => ex.id !== exId ? ex
      : { ...ex, series_echauffement: (ex.series_echauffement || []).map((s, i) => i === idx ? { ...s, [field]: val } : s) }))
  }
  function removeWarmupCoach(exId, idx) {
    const ex = exercices.find(e => e.id === exId)
    saveSeriesEchauffement(exId, (ex?.series_echauffement || []).filter((_, i) => i !== idx))
  }

  // ── Bibliothèque d'échauffements ─────────────────────────────────────────
  async function openBiblioEchauff(exId) {
    if (biblioEchauffOpen === exId) { setBiblioEchauffOpen(null); return }
    setBiblioEchauffOpen(exId)
    setBiblioEchauffSearch('')
    setBiblioEchauffLoading(true)
    const { data } = await supabase.from('bibliotheque_exercices')
      .select('id, nom, image_url')
      .eq('is_echauffement', true)
      .order('nom')
    setBiblioEchauffList(data || [])
    setBiblioEchauffLoading(false)
  }

  async function searchBiblioEchauff(q) {
    setBiblioEchauffSearch(q)
    if (!q.trim()) {
      setBiblioEchauffLoading(true)
      const { data } = await supabase.from('bibliotheque_exercices')
        .select('id, nom, image_url').eq('is_echauffement', true).order('nom')
      setBiblioEchauffList(data || [])
      setBiblioEchauffLoading(false)
      return
    }
    const { data } = await supabase.from('bibliotheque_exercices')
      .select('id, nom, image_url').eq('is_echauffement', true)
      .ilike('nom', `%${q}%`).order('nom').limit(20)
    setBiblioEchauffList(data || [])
  }

  function choisirDepuisBiblioEchauff(exId, item) {
    const current = exercices.find(e => e.id === exId)?.series_echauffement || []
    const newSerie = { poids_pct: null, reps: '', image_url: item.image_url || null, nom: item.nom }
    saveSeriesEchauffement(exId, [...current, newSerie])
    setBiblioEchauffOpen(null)
  }

  // ── Bibliothèque d'exercices ──────────────────────────────────────────────
  async function openLibraryPanel(exId) {
    if (showLibraryFor === exId) { setShowLibraryFor(null); return }
    setShowLibraryFor(exId)
    setLibrarySuggestions([])
    const ex = exercices.find(e => e.id === exId)
    if (!ex?.nom) return
    setLibrarySearching(true)
    // Chercher par les premiers mots significatifs du nom
    const baseWords = ex.nom.trim().split(/\s+/).slice(0, 3).join(' ')
    const { data } = await supabase.from('bibliotheque_exercices')
      .select('id, nom, image_url')
      .ilike('nom', `%${baseWords.split(' ')[0]}%`)
      .order('nom').limit(12)
    setLibrarySuggestions(data || [])
    setLibrarySearching(false)
  }

  async function searchLibrarySuggestions(exId, query) {
    if (!query.trim()) { setLibrarySuggestions([]); return }
    const { data } = await supabase.from('bibliotheque_exercices')
      .select('id, nom, image_url').ilike('nom', `%${query}%`).order('nom').limit(12)
    setLibrarySuggestions(data || [])
  }

  async function lierABibliotheque(exId, biblioId) {
    if (!await ecrire(supabase.from('exercices').update({ bibliotheque_id: biblioId }).eq('id', exId))) return false
    const fiche = biblioFull.find(b => b.id === biblioId)
    setExercices(prev => prev.map(e => e.id === exId ? { ...e, bibliotheque_id: biblioId, bibliotheque_exercices: biblioId ? { image_url: fiche?.image_url || null } : null } : e))
    setShowLibraryFor(null)
    return true
  }

  // Un clic : lie à l'exercice correspondant de la bibliothèque, ou le crée s'il n'existe pas
  async function lierDirectement(exId) {
    const ex = exercices.find(e => e.id === exId)
    if (!ex?.nom) return
    const trouve = autoLinkBiblio(ex.nom, biblioFull)
    if (trouve) {
      if (await lierABibliotheque(exId, trouve)) afficherNotif(`Lié à « ${biblioFull.find(b => b.id === trouve)?.nom || ex.nom} » dans la bibliothèque`)
      return
    }
    const id = await creerEtLierBibliotheque(exId)
    if (id) afficherNotif(`« ${ex.nom} » ajouté à la bibliothèque et lié`)
  }

  function afficherNotif(msg) {
    clearTimeout(notifTimer.current)
    setNotif(msg)
    notifTimer.current = setTimeout(() => setNotif(null), 3000)
  }

  async function creerEtLierBibliotheque(exId) {
    const ex = exercices.find(e => e.id === exId)
    if (!ex) return
    const { data, error } = await supabase.from('bibliotheque_exercices')
      .insert([{ nom: ex.nom, image_url: ex.bibliotheque_exercices?.image_url || null }])
      .select().single()
    if (error) { pasEnregistre(error); return }
    setBiblioFull(prev => [...prev, { id: data.id, nom: data.nom }].sort((a, b) => a.nom.localeCompare(b.nom)))
    return await lierABibliotheque(exId, data.id) && data.id
  }

  async function renommerSeance() {
    const nom = (await demander('Nom de la séance', seance.nom, { action: 'Renommer' }))?.trim()
    if (!nom || nom === seance.nom) return
    if (await ecrire(supabase.from('seances').update({ nom }).eq('id', id))) setSeance(s => ({ ...s, nom }))
  }

  async function sauvegarderTemplate() {
    const cardio = c => Object.values(c).some(v => v?.type) ? c : null
    const debut = cardio(cardioDebut), fin = cardio(cardioFin)
    if (!exercices.length && !cardioBlocs.length && !echauffement.length && !debut && !fin) { prevenir('Ajoute des exercices ou du cardio avant d\'enregistrer le modèle.'); return }
    if (savingTemplate) return
    setSavingTemplate(true)
    try { await enregistrerCommeModele(debut, fin) } finally { setSavingTemplate(false) }
  }

  async function enregistrerCommeModele(cardio_debut, cardio_fin) {
    // RPE cibles uniquement (pas les réels)
    const rpeCibles = {}
    Object.entries(rpeSeances).forEach(([sem, r]) => { if (r?.rpe_cible) rpeCibles[sem] = r.rpe_cible })
    const modele = { nom: seance.nom, exercices: exercices.map(champsExercice), echauffement, cardio_blocs: cardioBlocs, rpe_cibles: rpeCibles }
    const avecCardio = cardio_debut || cardio_fin
    // Modèle ouvert avec « Modifier » : on met à jour ce modèle, sinon on en crée un
    const origine = seance.programme_id ? {} : origineDe(id)
    const envoyer = contenu => origine.modele
      ? supabase.from('seance_templates').update(contenu).eq('id', origine.modele)
      : supabase.from('seance_templates').insert([{ ...contenu, ...(origine.dossier ? { dossier: origine.dossier } : {}) }])
    let { error } = await envoyer(avecCardio || origine.modele ? { ...modele, cardio_debut, cardio_fin } : modele)
    // Base pas à jour et pas de cardio à garder : rien n'est perdu
    if (!avecCardio && error?.code === 'PGRST204') ({ error } = await envoyer(modele))
    // Base pas encore à jour : les modèles n'ont pas de place pour ce cardio
    if (avecCardio && error?.code === 'PGRST204') {
      if (!await confirmer("Le cardio avant et après séance ne peut pas encore être gardé dans un modèle (mise à jour de la base à lancer).\n\nEnregistrer le modèle sans ce cardio ?", { action: 'Enregistrer sans' })) return
      ;({ error } = await envoyer(modele))
    }
    if (error) { pasEnregistre(error, "Le modèle n'a pas été enregistré."); return }
    setTemplateSaved(true)
    if (!seance.programme_id) {
      // Mode bibliothèque : nettoyer la séance temporaire et retourner
      await supabase.from('seances').delete().eq('id', id)
      noterOrigine(id, null)
      navigate('/bibliotheque?tab=modeles')
    } else setTimeout(() => setTemplateSaved(false), 2500)
  }

  function updateRpeSeance(semaine, field, input) {
    if (input.value === input.defaultValue) return
    const valeur = input.value || null
    aLaSuite(`seance-${semaine}`, async () => {
      const existing = rpeRef.current[semaine]
      const { data, error } = existing
        ? await supabase.from('rpe_seances').update({ [field]: valeur }).eq('id', existing.id)
        : await supabase.from('rpe_seances').insert([{ seance_id: id, semaine, [field]: valeur }]).select().single()
      if (error) return pasEnregistre(error)
      rpeRef.current = { ...rpeRef.current, [semaine]: { ...(existing || { id: data.id, rpe_cible: null, rpe_reel: null }), [field]: valeur } }
      setRpeSeances(rpeRef.current)
    })
  }

  // ── Fonctions échauffement ──────────────────────────────────────
  async function persistEchauff(lines) {
    setEchauffement(lines)
    await ecrire(supabase.from('seances').update({ echauffement: lines }).eq('id', id), "L'échauffement n'a pas été enregistré.")
  }

  function addEchauffLine() {
    if (!echauffForm.nom.trim()) return
    const g = echauffForm.groupe.trim().toUpperCase() || null
    const existingTours = g ? (echauffement.find(l => l.groupe === g)?.tours || null) : null
    const formTours = g && echauffForm.tours ? parseInt(echauffForm.tours) || null : null
    const tours = existingTours ?? formTours
    const line = { id: newId(), nom: echauffForm.nom.trim(), reps: echauffForm.reps.trim(), groupe: g, tours }
    let next = [...echauffement, line]
    if (g && formTours && !existingTours) next = next.map(l => l.groupe === g ? { ...l, tours: formTours } : l)
    persistEchauff(next)
    setEchauffForm(f => ({ nom: '', reps: '', groupe: f.groupe, tours: f.tours }))
  }

  function parseEchauffPaste(text) {
    const lignes = lireEchauffementColle(text || echauffPasteText)
    if (lignes.length) setEchauffParsed(lignes)
  }

  function confirmEchauffPaste() {
    if (!echauffParsed) return
    persistEchauff([...echauffement, ...echauffParsed])
    setEchauffPasteText(''); setEchauffParsed(null); setShowEchauffPaste(false)
  }

  function startEditEchauffLine(l) {
    setEditingEchauffId(l.id)
    setEditEchauffForm({ nom: l.nom || '', reps: l.reps || '', groupe: l.groupe || '', tours: l.tours ? String(l.tours) : '', image_url: l.image_url || '' })
  }

  function saveEditEchauffLine() {
    if (!editEchauffForm.nom.trim()) return
    const g = editEchauffForm.groupe.trim().toUpperCase() || null
    const tours = g && editEchauffForm.tours ? parseInt(editEchauffForm.tours) || null : null
    const updated = echauffement.map(l => {
      if (l.id === editingEchauffId) return { ...l, nom: editEchauffForm.nom.trim(), reps: editEchauffForm.reps.trim(), groupe: g, tours: g ? tours : null, image_url: editEchauffForm.image_url || null }
      if (g && l.groupe === g) return { ...l, tours }
      return l
    })
    persistEchauff(updated)
    setEditingEchauffId(null)
  }

  async function uploadEchauffImage(file) {
    if (!file) return
    const refus = imageRefusee(file)
    if (refus) { prevenir(refus); return }
    const ext  = file.name.split('.').pop().toLowerCase()
    const path = `echauff/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`
    setUploadingEchauff(true)
    const { error } = await supabase.storage.from('exercices').upload(path, file, { upsert: true })
    setUploadingEchauff(false)
    if (error) { pasEnregistre(error, "L'image n'a pas été envoyée."); return }
    const { data: { publicUrl } } = supabase.storage.from('exercices').getPublicUrl(path)
    setEditEchauffForm(f => ({ ...f, image_url: publicUrl }))
    if (echauffImgRef.current) echauffImgRef.current.value = ''
  }

  async function doGifEchauffSearch(query) {
    if (!query.trim()) return
    setGifSearching(true); setGifResults([])
    const translated = frToEnEchauff(query)
    setGifTranslated(translated)
    const words = translated.split(/\s+/).filter(w => w.length > 2)
    const terms = [...new Set([translated, words.slice(0,2).join(' '), words[0], words.length > 2 ? words.slice(1).join(' ') : null].filter(Boolean))]
    let keyError = false
    async function fetchTerm(term) {
      try {
        const res = await fetch(`https://api.workoutxapp.com/v1/exercises/name/${encodeURIComponent(term)}`, { headers: { 'X-WorkoutX-Key': wxKey } })
        if (res.status === 401 || res.status === 403) { keyError = true; return [] }
        if (!res.ok) return []
        const json = await res.json()
        if (Array.isArray(json)) return json
        return json.data || json.exercises || json.results || []
      } catch { return [] }
    }
    try {
      const allArrays = await Promise.all(terms.map(fetchTerm))
      if (keyError) {
        // Fallback automatique sur la base libre
        setGifTranslated(translated + ' · DB Libre')
        const freeResults = await searchFreeExDB(translated)
        setGifResults(freeResults)
        setGifSearching(false)
        return
      }
      const seen = new Set(); const merged = []
      for (const arr of allArrays) for (const ex of arr) if (!seen.has(ex.id)) { seen.add(ex.id); merged.push(ex) }
      const qWords = new Set(translated.toLowerCase().split(/\s+/).filter(w => w.length > 1))
      const scored = merged.map(ex => {
        const nWords = new Set((ex.name||'').toLowerCase().split(/\s+/).filter(w => w.length > 1))
        const inter = [...qWords].filter(w => nWords.has(w)).length
        const union = new Set([...qWords,...nWords]).size
        return { ...ex, _score: union ? inter/union : 0 }
      })
      scored.sort((a,b) => b._score - a._score)
      setGifResults(scored.slice(0,9))
    } catch(e) { prevenir("La recherche n'a pas abouti. Vérifie ta connexion puis réessaie.") }
    setGifSearching(false)
  }

  function ouvrirGifEchauff(nom) {
    setGifQuery(nom || ''); setGifTranslated(''); setGifResults([])
    setGifEchauffOpen(true)
    if (nom) doGifEchauffSearch(nom)
  }

  async function choisirGifEchauff(r) {
    setGifSearching(true)
    try {
      const url = r.gifUrl || r.imageUrl
      const headers = r._source === 'freedb' ? {} : { 'X-WorkoutX-Key': wxKey }
      const res = await fetch(url, { headers })
      if (!res.ok) throw new Error(`Erreur ${res.status}`)
      const blob = await res.blob()
      const ext = r._source === 'freedb' ? 'jpg' : 'gif'
      const file = new File([blob], `ex_${r.id}.${ext}`, { type: blob.type || 'image/jpeg' })
      const path = `echauff/ex_${Date.now()}_${r.id}.${ext}`
      const { error } = await supabase.storage.from('exercices').upload(path, file, { upsert: true })
      if (error) throw new Error(error.message)
      const { data: { publicUrl } } = supabase.storage.from('exercices').getPublicUrl(path)
      setEditEchauffForm(f => ({ ...f, image_url: publicUrl }))
      setGifEchauffOpen(false)
    } catch(e) { pasEnregistre(e, "L'image n'a pas été ajoutée.") }
    setGifSearching(false)
  }

  function removeEchauffLine(lid) { persistEchauff(echauffement.filter(l => l.id !== lid)) }

  async function sauvegarderEchauffEnBiblio(l) {
    if (!l.nom?.trim()) return
    setEchauffBiblioFlash(f => ({ ...f, [l.id]: 'saving' }))
    // Vérifie si le nom existe déjà (is_echauffement = true)
    const { data: existing } = await supabase
      .from('bibliotheque_exercices')
      .select('id, image_url')
      .eq('nom', l.nom.trim())
      .eq('is_echauffement', true)
      .maybeSingle()
    if (existing) {
      // Si une image est dispo et que la biblio n'en a pas, on met à jour
      if (l.image_url && !existing.image_url) {
        await supabase.from('bibliotheque_exercices').update({ image_url: l.image_url }).eq('id', existing.id)
      }
      setEchauffBiblioFlash(f => ({ ...f, [l.id]: 'exists' }))
    } else {
      await supabase.from('bibliotheque_exercices').insert({ nom: l.nom.trim(), image_url: l.image_url || null, is_echauffement: true })
      setEchauffBiblioFlash(f => ({ ...f, [l.id]: 'saved' }))
    }
    setTimeout(() => setEchauffBiblioFlash(f => { const n = { ...f }; delete n[l.id]; return n }), 2500)
  }

  function moveEchauffLine(idx, dir) {
    const arr = [...echauffement]
    const ni = idx + dir
    if (ni < 0 || ni >= arr.length) return
    ;[arr[idx], arr[ni]] = [arr[ni], arr[idx]]
    persistEchauff(arr)
  }

  async function openImportTemplates() {
    setShowImportEchauff(v => !v)
    if (echauffTemplates.length === 0 && !loadingTemplates) {
      setLoadingTemplates(true)
      const { data } = await supabase.from('echauffements_templates').select('*').order('created_at', { ascending: false })
      setEchauffTemplates(data || [])
      setLoadingTemplates(false)
    }
  }

  function importEchauffTemplate(t) {
    // À la suite de ce qui est déjà saisi, avec de nouveaux identifiants
    persistEchauff([...echauffement, ...(t.lignes || []).map(l => ({ ...l, id: newId() }))])
    setShowImportEchauff(false)
  }

  async function saveEchauffAsTemplate() {
    if (echauffement.length === 0) return
    const nom = await demander("Nom du modèle d'échauffement", `${seance.nom} (échauffement)`)
    if (!nom?.trim()) return
    const { error } = await supabase.from('echauffements_templates').insert([{ nom: nom.trim(), lignes: echauffement }])
    if (error) { pasEnregistre(error); return }
    setEchauffTemplates([]) // relu à la prochaine ouverture de la liste
    afficherNotif("Modèle d'échauffement enregistré")
  }

  async function uploadCardioImage(position, sem, file) {
    if (!file) return
    const refus = imageRefusee(file)
    if (refus) { prevenir(refus); return }
    const ext  = file.name.split('.').pop().toLowerCase()
    const path = `cardio/${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`
    setUploadingCardio(true)
    const { error } = await supabase.storage.from('exercices').upload(path, file, { upsert: true })
    setUploadingCardio(false)
    if (error) { pasEnregistre(error, "L'image n'a pas été envoyée."); return }
    const { data: { publicUrl } } = supabase.storage.from('exercices').getPublicUrl(path)
    const actuel = position === 'debut' ? cardioDebut : cardioFin
    saveCardio(position, { ...actuel, [sem]: { ...(actuel[sem] || {}), media_url: publicUrl } })
    const ref = position === 'debut' ? cardioImgDebutRef : cardioImgFinRef
    if (ref.current) ref.current.value = ''
  }

  async function saveCardio(position, newObj) {
    const col = position === 'debut' ? 'cardio_debut' : 'cardio_fin'
    if (position === 'debut') setCardioDebut(newObj)
    else setCardioFin(newObj)
    await ecrire(supabase.from('seances').update({ [col]: newObj }).eq('id', id), "Le cardio n'a pas été enregistré.")
  }

  function updateCardioSem(position, sem, patch) {
    const setFn = position === 'debut' ? setCardioDebut : setCardioFin
    setFn(prev => ({ ...prev, [sem]: { ...(prev[sem] || {}), ...patch } }))
  }

  // ── Blocs cardio (texte libre) ──────────────────────────────────────────────
  async function persistCardioBlocs(blocs) {
    setCardioBlocs(blocs)
    await ecrire(supabase.from('seances').update({ cardio_blocs: blocs }).eq('id', id), "Le bloc cardio n'a pas été enregistré.")
  }
  function addCardioBloc() {
    persistCardioBlocs([...cardioBlocs, { titre: '', texte: '' }])
  }
  function updateCardioBloc(idx, field, val) {
    const next = cardioBlocs.map((b, i) => i === idx ? { ...b, [field]: val } : b)
    setCardioBlocs(next)  // maj immédiate à l'écran ; persistance au blur
  }
  function saveCardioBlocs() {
    persistCardioBlocs(cardioBlocs)
  }
  function removeCardioBloc(idx) {
    persistCardioBlocs(cardioBlocs.filter((_, i) => i !== idx))
  }

  if (loading) return <div style={styles.loading}><p style={{ color: '#6b7280' }}>Chargement...</p></div>
  if (!seance) return <div style={styles.loading}><p style={{ color: '#6b7280' }}>Séance introuvable.</p></div>
  if (seance.type === 'terrain') return <SeanceTerrainCoach id={id} seance={seance} />

  const colSemaines = Array.from({ length: semaines }, (_, i) => i + 1)
  // Image ou GIF de l'exercice (bibliothèque, sinon média s'il s'agit d'une image)
  const vignette = ex => {
    const url = ex.bibliotheque_exercices?.image_url || (ex.media_url && !/youtube|youtu\.be/i.test(ex.media_url) ? ex.media_url : null)
    return url
      ? <img loading="lazy" src={url} alt="" style={styles.vignette} />
      : <div aria-hidden="true" style={{ ...styles.vignette, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6b7280' }}><Icon name="image" size={18} /></div>
  }
  // Consigne sur une ligne : « 4 × 6 · RPE 8 · tempo 3-1-1 · récup 2 min »
  const consigne = ex => [
    ex.series && ex.repetitions ? `${ex.series} × ${ex.repetitions}` : (ex.series ? `${ex.series} séries` : ex.repetitions ? `${ex.repetitions} reps` : null),
    ex.type_intensite ? `${ex.type_intensite}${ex.valeur_intensite ? ' ' + ex.valeur_intensite : ''}` : (ex.valeur_intensite || null),
    ex.tempo ? `tempo ${ex.tempo}` : null,
    ex.recuperation ? `récup ${ex.recuperation}` : null,
  ].filter(Boolean).join(' · ')

  // Blocs dans le thème : fond alterné blanc / gris très clair selon la lettre
  // (A, C, E… blancs ; B, D… gris), la lettre s'affiche dans une case foncée.
  function blocStyle(code) {
    const letter = lettreBloc(code)
    if (!letter) return {}
    return { background: (letter.charCodeAt(0) - 65) % 2 ? '#f7f7f7' : 'white' }
  }

  return (
    <div style={styles.page}>

      {notif && (
        <div role="status" style={styles.notif}>
          <Icon name="check" size={16} /> {notif}
        </div>
      )}

      {/* ── Confirmation liaison bibliothèque ── */}
      {pendingAutoLink && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1.25rem' }}>
          <div style={{ background: '#fff', borderRadius: 18, padding: '1.5rem 1.75rem', width: '100%', maxWidth: 400, boxShadow: '0 24px 64px rgba(0,0,0,0.22)' }}>
            <p style={{ fontWeight: 900, fontSize: '1rem', color: '#1a1a1a', margin: '0 0 0.5rem' }}>Lier à la bibliothèque ?</p>
            <p style={{ fontSize: '0.82rem', color: '#6b7280', margin: '0 0 1.25rem', lineHeight: 1.5 }}>
              <strong style={{ color: '#374151' }}>{pendingAutoLink.exerciceNom}</strong> ressemble à{' '}
              <strong style={{ color: '#1a1a1a' }}>{pendingAutoLink.biblioNom}</strong> dans ta bibliothèque.
              Veux-tu les lier ?
            </p>
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
              <button onClick={() => handleAutoLinkDecision(false)} style={{ background: 'none', border: '1.5px solid #e5e7eb', borderRadius: 9, padding: '0.5rem 1.1rem', fontSize: '0.85rem', fontWeight: 700, color: '#6b7280', cursor: 'pointer', fontFamily: 'inherit' }}>
                Non
              </button>
              <button onClick={() => handleAutoLinkDecision(true)} style={{ background: '#1a1a1a', border: 'none', borderRadius: 9, padding: '0.5rem 1.25rem', fontSize: '0.85rem', fontWeight: 800, color: '#e4f816', cursor: 'pointer', fontFamily: 'inherit' }}>
                Oui, lier
              </button>
            </div>
          </div>
        </div>
      )}

      <button onClick={() => seance.programme_id ? navigate(`/programme/${seance.programmes.id}`) : navigate('/bibliotheque?tab=modeles')} style={styles.backBtn}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M15 18l-6-6 6-6" /></svg>
        {seance.programmes?.nom || 'Retour'}
      </button>

      {/* En-tête */}
      <div style={{ marginBottom: '1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: '1rem', flexWrap: 'wrap' }}>
        <div>
          <p style={styles.progLabel}>{seance.programmes ? `Jour ${seance.ordre} · ${seance.type === 'terrain' ? 'Terrain' : 'Musculation'}` : 'Bibliothèque'}</p>
          <h1 style={{ ...styles.title, display: 'flex', alignItems: 'center', gap: 6 }}>
            {seance.nom}
            <button onClick={renommerSeance} style={styles.actionBtn} title="Renommer la séance" aria-label="Renommer la séance"><Icon name="edit" size={16} /></button>
          </h1>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          <button onClick={sauvegarderTemplate} style={{ background: templateSaved ? '#f0fdf4' : 'white', color: templateSaved ? '#16a34a' : '#374151', border: `1.5px solid ${templateSaved ? '#86efac' : '#e5e7eb'}`, borderRadius: 10, padding: '0.5rem 0.875rem', fontSize: '0.8rem', fontWeight: '700', cursor: 'pointer', whiteSpace: 'nowrap', transition: 'all 0.3s' }}>
            {templateSaved ? 'Modèle enregistré' : savingTemplate ? 'Enregistrement…' : !seance.programme_id && origineDe(id).modele ? 'Enregistrer le modèle' : 'Enregistrer comme modèle'}
          </button>
          <button onClick={() => navigate(`/seance/${id}/projection`)} style={{ ...styles.btnPrimary, padding: '0.5rem 0.875rem', fontSize: '0.8rem' }}>
            Projection
          </button>
        </div>
      </div>

      {/* Haut compact : 3 tuiles résumé ; un clic ouvre le détail en pleine largeur juste en dessous */}
      {(() => {
        const cardioTxt = (label, all) => {
          const c = colSemaines.map(s => all[s]).find(c => c?.type)
          return c ? `${label} : ${c.type.toLowerCase()}${c.duree_min ? ` ${c.duree_min} min` : ''}` : `${label} : rien`
        }
        const nbCardio = colSemaines.filter(s => cardioDebut[s]?.type || cardioFin[s]?.type).length
        const tuiles = [
          { cle: 'echauff', titre: 'Échauffement',
            compte: echauffement.length ? `${echauffement.length} exercice${echauffement.length > 1 ? 's' : ''}` : '',
            puces: echauffement.length
              ? [...echauffement.slice(0, 3).map(l => `${l.groupe ? l.groupe + ' · ' : ''}${l.nom}${l.reps ? ' ' + l.reps : ''}`), ...(echauffement.length > 3 ? [`+ ${echauffement.length - 3}`] : [])]
              : ['Aucun échauffement'] },
          { cle: 'cardio', titre: 'Cardio',
            compte: cardioBlocs.length ? `${cardioBlocs.length} bloc${cardioBlocs.length > 1 ? 's' : ''}` : nbCardio ? `${nbCardio} sem.` : '',
            puces: [cardioTxt('Avant', cardioDebut), cardioTxt('Après', cardioFin), ...(cardioBlocs.length ? [`${cardioBlocs.length} bloc${cardioBlocs.length > 1 ? 's' : ''} en texte libre`] : [])] },
          { cle: 'notes', titre: 'Notes du joueur',
            compte: notesClient.length ? `${notesClient.length} note${notesClient.length > 1 ? 's' : ''}` : '',
            puces: notesClient.length
              ? notesClient.slice(0, 2).map(n => `S${n.semaine} : ${n.non_effectuee && !(n.texte || '').trim() ? 'non effectuée' : (n.texte || '').trim().slice(0, 40) + ((n.texte || '').trim().length > 40 ? '…' : '')}`)
              : ['Aucune note'] },
        ]
        return (
          <div style={styles.tuiles}>
            {tuiles.map(t => (
              <button key={t.cle} type="button" onClick={() => setOuvert(o => o === t.cle ? null : t.cle)} aria-expanded={ouvert === t.cle}
                style={{ ...styles.tuile, borderColor: ouvert === t.cle ? '#333333' : 'transparent' }}>
                <span style={styles.tuileTete}>
                  <span style={{ ...styles.sectionTitle, margin: 0, flex: 1 }}>{t.titre}</span>
                  {t.compte && <span style={styles.tuileCompte}>{t.compte}</span>}
                  <span style={styles.tuileChevron}><Chevron haut={ouvert === t.cle} /></span>
                </span>
                <span style={styles.tuilePuces}>
                  {t.puces.map((p, i) => <span key={i} style={styles.puce}>{p}</span>)}
                </span>
              </button>
            ))}
          </div>
        )
      })()}

      {(ouvert === 'echauff' || ouvert === 'notes') && (
      <div style={styles.hautSeance}>
      {/* ── Échauffement ── */}
      {ouvert === 'echauff' && (
      <div style={{ ...styles.card, minWidth: 0, flex: '1 1 100%' }}>
        <div style={styles.carteTete}>
          <p style={{ ...styles.sectionTitle, margin: 0, flex: 1 }}>Échauffement</p>
          <button onClick={() => { setShowEchauffPaste(v => !v); setEchauffParsed(null); setEchauffPasteText('') }} style={styles.btnPetit} aria-expanded={showEchauffPaste}>
            Coller depuis Excel <Chevron haut={showEchauffPaste} />
          </button>
          <button onClick={openImportTemplates} style={styles.btnPetit} aria-expanded={showImportEchauff}>
            Importer un modèle <Chevron haut={showImportEchauff} />
          </button>
          {echauffement.length > 0 && (
            <button onClick={saveEchauffAsTemplate} style={styles.btnPetit}>Enregistrer comme modèle</button>
          )}
        </div>

        {/* ── Zone collage Excel ── */}
        {showEchauffPaste && (
        <div style={{ marginBottom: '1rem' }}>
            <div style={{ background: '#f9fafb', border: '1.5px solid #e5e7eb', borderRadius: 12, padding: '0.875rem' }}>
              <p style={{ margin: '0 0 0.5rem', fontSize: '0.75rem', color: '#6b7280', lineHeight: 1.5 }}>
                Colle directement depuis Excel (une ligne par exercice).<br />
                Les lignes <span style={{ fontFamily: 'monospace', background: '#e5e7eb', padding: '1px 4px', borderRadius: 3 }}>2 tours</span> en fin de groupe seront détectées automatiquement.
              </p>
              <textarea
                value={echauffPasteText}
                onChange={e => { setEchauffPasteText(e.target.value); setEchauffParsed(null) }}
                onPaste={e => { const zone = e.target; setTimeout(() => parseEchauffPaste(zone.value), 0) }}
                placeholder={"90° hanches x8/c\nFacepull unilat x8/b\nSquat x6\n2 tours"}
                rows={5}
                style={{ width: '100%', boxSizing: 'border-box', padding: '0.6rem 0.75rem', border: '1.5px solid #e5e7eb', borderRadius: 8, fontSize: '0.82rem', fontFamily: 'monospace', resize: 'vertical', outline: 'none', background: 'white' }}
              />
              <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem', alignItems: 'center' }}>
                <button onClick={() => parseEchauffPaste()} disabled={!echauffPasteText.trim()}
                  style={{ ...styles.btnSecondary, opacity: !echauffPasteText.trim() ? 0.5 : 1, fontSize: '0.82rem', padding: '0.4rem 0.75rem' }}>
                  Analyser
                </button>
                {echauffParsed && <span style={{ fontSize: '0.78rem', color: '#6b7280' }}>{echauffParsed.length} exercice{echauffParsed.length > 1 ? 's' : ''} détecté{echauffParsed.length > 1 ? 's' : ''}</span>}
              </div>
              {echauffParsed && echauffParsed.length > 0 && (
                <div style={{ marginTop: '0.75rem' }}>
                  <p style={{ margin: '0 0 0.4rem', fontSize: '0.75rem', fontWeight: '700', color: '#374151', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Aperçu</p>
                  <div style={{ background: 'white', border: '1.5px solid #e5e7eb', borderRadius: 10, padding: '0.625rem 0.875rem' }}>
                    {(() => {
                      const groups = []
                      echauffParsed.forEach(l => {
                        const last = groups[groups.length - 1]
                        if (l.groupe && last?.groupe === l.groupe) last.items.push(l)
                        else groups.push({ groupe: l.groupe, items: [l] })
                      })
                      return (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                          {groups.map((g, gi) => !g.groupe
                            ? g.items.map((l, i) => (
                                <div key={l.id || `${gi}-${i}`} style={{ display: 'flex', gap: '0.75rem', padding: '0.25rem 0.5rem', background: '#f9fafb', borderRadius: 8 }}>
                                  <span style={{ flex: 1, fontSize: '0.88rem', fontWeight: '600', color: '#333' }}>{l.nom}</span>
                                  <span style={{ fontSize: '0.82rem', color: '#333333', fontWeight: '700' }}>{l.reps}</span>
                                </div>
                              ))
                            : (() => {
                                const tours = g.items[0]?.tours
                                return (
                                  <div key={gi} style={{ display: 'flex', alignItems: 'stretch', background: '#f7f7f7', borderLeft: '3px solid #333333', borderRadius: '0 8px 8px 0', padding: '0.4rem 0.75rem' }}>
                                    <div style={{ flex: 1 }}>
                                      {g.items.map((l, i) => (
                                        <div key={l.id || i} style={{ display: 'flex', gap: '0.75rem', marginTop: i > 0 ? '0.25rem' : 0 }}>
                                          <span style={{ flex: 1, fontSize: '0.88rem', fontWeight: '600', color: '#333' }}>{l.nom}</span>
                                          <span style={{ fontSize: '0.82rem', color: '#333333', fontWeight: '700' }}>{l.reps}</span>
                                        </div>
                                      ))}
                                    </div>
                                    {tours && (
                                      <div style={{ display: 'flex', alignItems: 'center', marginLeft: '0.75rem', flexShrink: 0 }}>
                                        <div style={{ borderTop: '2px solid #9ca3af', borderRight: '2px solid #9ca3af', borderBottom: '2px solid #9ca3af', borderRadius: '0 4px 4px 0', width: 6, alignSelf: 'stretch' }} />
                                        <span style={{ fontSize: '0.75rem', fontWeight: '800', color: '#374151', paddingLeft: '0.35rem', whiteSpace: 'nowrap' }}>{tours} tours</span>
                                      </div>
                                    )}
                                  </div>
                                )
                              })()
                          )}
                        </div>
                      )
                    })()}
                  </div>
                  <button onClick={confirmEchauffPaste}
                    style={{ ...styles.btnPrimary, marginTop: '0.625rem', fontSize: '0.82rem', padding: '0.5rem 1rem' }}>
                    Ajouter ces {echauffParsed.length} exercices
                  </button>
                </div>
              )}
            </div>
        </div>
        )}

        {/* Dropdown import templates */}
        {showImportEchauff && (
          <div style={{ background: '#f9fafb', borderRadius: 10, padding: '0.75rem 1rem', marginBottom: '0.875rem', border: '1.5px solid #e5e7eb' }}>
            {loadingTemplates ? (
              <p style={{ color: '#6b7280', fontSize: '0.82rem', margin: 0 }}>Chargement...</p>
            ) : echauffTemplates.length === 0 ? (
              <p style={{ color: '#6b7280', fontSize: '0.82rem', margin: 0 }}>Aucun modèle d'échauffement. Enregistre celui d'une séance pour le retrouver ici.</p>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                {echauffTemplates.map(t => (
                  <button key={t.id} onClick={() => importEchauffTemplate(t)}
                    style={{ background: 'white', border: '1.5px solid #e5e7eb', borderRadius: 8, padding: '0.35rem 0.875rem', fontSize: '0.82rem', fontWeight: '600', cursor: 'pointer', color: '#333333' }}>
                    {t.nom} <span style={{ color: '#6b7280' }}>· {(t.lignes || []).length} ex.</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Table des lignes */}
        {echauffement.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', marginBottom: '1rem', border: '1px solid #f3f4f6', borderRadius: 12, overflow: 'hidden' }}>
            {echauffement.map((l, i) => {
              const prevGroupe = i > 0 ? echauffement[i - 1].groupe : undefined
              const groupeChange = l.groupe !== prevGroupe
              return (
              <div key={l.id} style={{ background: l.groupe ? '#f7f7f7' : 'white', borderLeft: `3px solid ${l.groupe ? '#333333' : 'transparent'}`, borderTop: i > 0 ? '1px solid #f3f4f6' : 'none', marginTop: l.groupe && groupeChange && i > 0 ? '0.25rem' : 0 }}>
                {editingEchauffId === l.id ? (
                  /* ── Mode édition ── */
                  <div style={{ padding: '0.5rem 0.875rem' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center', marginBottom: '0.4rem' }}>
                      <input value={editEchauffForm.nom} onChange={e => setEditEchauffForm(f => ({ ...f, nom: e.target.value }))}
                        placeholder="Exercice" style={{ ...styles.formInput, flex: 1, minWidth: 120, padding: '0.35rem 0.6rem', fontSize: '0.82rem' }} autoFocus />
                      <input value={editEchauffForm.reps} onChange={e => setEditEchauffForm(f => ({ ...f, reps: e.target.value }))}
                        placeholder="Reps / durée" style={{ ...styles.formInput, width: 100, padding: '0.35rem 0.6rem', fontSize: '0.82rem' }} />
                      <input value={editEchauffForm.groupe} onChange={e => setEditEchauffForm(f => ({ ...f, groupe: e.target.value }))}
                        placeholder="Bloc" style={{ ...styles.formInput, width: 60, padding: '0.35rem 0.6rem', fontSize: '0.82rem' }} maxLength={2} />
                      {editEchauffForm.groupe.trim() && (
                        <input value={editEchauffForm.tours} onChange={e => setEditEchauffForm(f => ({ ...f, tours: e.target.value }))}
                          placeholder="Tours" style={{ ...styles.formInput, width: 68, padding: '0.35rem 0.6rem', fontSize: '0.82rem' }} type="number" min="1" />
                      )}
                      <button onClick={saveEditEchauffLine} style={styles.actionBtn} title="Enregistrer" aria-label="Enregistrer"><Icon name="check" size={16} /></button>
                      <button onClick={() => setEditingEchauffId(null)} style={styles.actionBtn} title="Annuler" aria-label="Annuler"><Icon name="x" size={16} /></button>
                    </div>
                    {/* Image / GIF */}
                    <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
                      {editEchauffForm.image_url && (
                        <img loading="lazy" src={editEchauffForm.image_url} alt="" style={{ width: 48, height: 48, objectFit: 'cover', borderRadius: 8, border: '1.5px solid #e5e7eb', flexShrink: 0 }} />
                      )}
                      <input
                        value={editEchauffForm.image_url}
                        onChange={e => setEditEchauffForm(f => ({ ...f, image_url: e.target.value }))}
                        placeholder="URL image / YouTube (optionnel)"
                        style={{ ...styles.formInput, flex: 1, minWidth: 180, padding: '0.35rem 0.6rem', fontSize: '0.78rem' }}
                      />
                      <button
                        type="button"
                        onClick={() => echauffImgRef.current?.click()}
                        disabled={uploadingEchauff}
                        style={{ ...styles.iconBtnSm, fontSize: '0.75rem', whiteSpace: 'nowrap', padding: '0.35rem 0.6rem' }}
                      >
                        {uploadingEchauff ? 'Envoi…' : 'Importer une image'}
                      </button>
                      <button
                        type="button"
                        onClick={() => ouvrirGifEchauff(editEchauffForm.nom)}
                        style={{ ...styles.iconBtnSm, fontSize: '0.75rem', whiteSpace: 'nowrap', padding: '0.35rem 0.6rem', background: wxKey ? '#f9fafb' : '#fffbeb', borderColor: wxKey ? '#e5e7eb' : '#fde68a', color: wxKey ? '#374151' : '#92400e' }}
                      >GIF</button>
                      {editEchauffForm.image_url && (
                        <button type="button" onClick={() => setEditEchauffForm(f => ({ ...f, image_url: '' }))} style={{ ...styles.actionBtn, color: '#dc2626' }} title="Retirer l'image" aria-label="Retirer l'image"><Icon name="x" size={16} /></button>
                      )}
                      <input ref={echauffImgRef} type="file" accept="image/*,video/gif" style={{ display: 'none' }} onChange={e => uploadEchauffImage(e.target.files[0])} />
                    </div>
                  </div>
                ) : (
                  /* ── Mode affichage ── */
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem 0.875rem' }}>
                    {l.groupe ? (
                      <span style={{ background: '#333333', color: '#e4f816', padding: '0.15rem 0.5rem', borderRadius: 6, fontSize: '0.75rem', fontWeight: '800', flexShrink: 0 }}>
                        {l.groupe}{l.tours && echauffement.findIndex(x => x.groupe === l.groupe) === i ? ` · ${l.tours}t` : ''}
                      </span>
                    ) : <span style={{ width: 0 }} />}
                    {l.image_url && (
                      <img loading="lazy" src={l.image_url} alt="" style={{ width: 36, height: 36, objectFit: 'cover', borderRadius: 6, border: '1.5px solid #e5e7eb', flexShrink: 0 }} />
                    )}
                    <span style={{ flex: 1, fontSize: '0.9rem', fontWeight: '600', color: '#333333' }}>{l.nom}</span>
                    <span style={{ fontSize: '0.85rem', fontWeight: '700', color: '#333333', minWidth: 60, fontVariantNumeric: 'tabular-nums' }}>{l.reps}</span>
                    <button onClick={() => startEditEchauffLine(l)} style={styles.actionBtn} title="Modifier" aria-label="Modifier"><Icon name="edit" size={16} /></button>
                    {l.nom?.trim() && (
                      <button
                        onClick={() => sauvegarderEchauffEnBiblio(l)}
                        title="Sauvegarder dans la bibliothèque d'échauffements"
                        aria-label="Sauvegarder dans la bibliothèque d'échauffements"
                        style={{ ...styles.actionBtn, color: echauffBiblioFlash[l.id] === 'saved' ? '#16a34a' : '#6b7280' }}
                      >
                        {echauffBiblioFlash[l.id] === 'saved' || echauffBiblioFlash[l.id] === 'exists' ? <Icon name="check" size={16} /> : <Icon name="save" size={16} />}
                      </button>
                    )}
                    <button onClick={() => moveEchauffLine(i, -1)} disabled={i === 0} style={{ ...styles.actionBtn, opacity: i === 0 ? 0.3 : 1 }} title="Monter" aria-label="Monter"><Chevron haut taille={16} /></button>
                    <button onClick={() => moveEchauffLine(i, 1)} disabled={i === echauffement.length - 1} style={{ ...styles.actionBtn, opacity: i === echauffement.length - 1 ? 0.3 : 1 }} title="Descendre" aria-label="Descendre"><Chevron taille={16} /></button>
                    <button onClick={() => removeEchauffLine(l.id)} style={{ ...styles.actionBtn, color: '#dc2626' }} title="Supprimer" aria-label="Supprimer"><Icon name="x" size={16} /></button>
                  </div>
                )}
              </div>
            )})}
          </div>
        )}

        {/* Formulaire ajout ligne */}
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <input value={echauffForm.nom} onChange={e => setEchauffForm(f => ({ ...f, nom: e.target.value }))}
            onKeyDown={e => e.key === 'Enter' && addEchauffLine()}
            placeholder="Exercice" style={{ ...styles.formInput, flex: 1, minWidth: 140 }} />
          <input value={echauffForm.reps} onChange={e => setEchauffForm(f => ({ ...f, reps: e.target.value }))}
            onKeyDown={e => e.key === 'Enter' && addEchauffLine()}
            placeholder="Reps / durée" style={{ ...styles.formInput, width: 110 }} />
          <input value={echauffForm.groupe} onChange={e => setEchauffForm(f => ({ ...f, groupe: e.target.value }))}
            onKeyDown={e => e.key === 'Enter' && addEchauffLine()}
            placeholder="Bloc A, B…" style={{ ...styles.formInput, width: 80 }} maxLength={2} />
          {echauffForm.groupe.trim() && !echauffement.find(l => l.groupe === echauffForm.groupe.trim().toUpperCase()) && (
            <input value={echauffForm.tours} onChange={e => setEchauffForm(f => ({ ...f, tours: e.target.value }))}
              onKeyDown={e => e.key === 'Enter' && addEchauffLine()}
              placeholder="Tours" style={{ ...styles.formInput, width: 72 }} type="number" min="1" />
          )}
          <button onClick={addEchauffLine} disabled={!echauffForm.nom.trim()}
            style={{ ...styles.btnPrimary, opacity: !echauffForm.nom.trim() ? 0.5 : 1 }}>
            Ajouter
          </button>
        </div>
      </div>

      )}

      {/* ── Notes du joueur ── */}
      {ouvert === 'notes' && (
      <div style={{ ...styles.card, minWidth: 0, flex: '1 1 100%' }}>
        <p style={styles.sectionTitle}>Notes du joueur</p>
        {notesClient.length === 0 ? (
          <p style={{ margin: 0, fontSize: '0.85rem', color: '#6b7280' }}>Pas encore de note du joueur sur cette séance.</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {notesClient.map(n => (
              <div key={n.semaine} style={{ display: 'flex', gap: '0.9rem', padding: '0.6rem 0', borderTop: '1px solid #f3f4f6' }}>
                <span style={{ flexShrink: 0, minWidth: 34, fontSize: '0.8rem', fontWeight: 800, color: '#333333' }}>S{n.semaine}</span>
                <div style={{ minWidth: 0 }}>
                  {n.non_effectuee && <p style={{ margin: '0 0 0.2rem', fontSize: '0.8rem', fontWeight: 700, color: '#dc2626' }}>Séance non effectuée</p>}
                  {(n.texte || '').trim() && <p style={{ margin: 0, fontSize: '0.88rem', color: '#1a1a1a', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{n.texte.trim()}</p>}
                  <p style={{ margin: '0.2rem 0 0', fontSize: '0.75rem', color: '#6b7280' }}>{new Date(n.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      )}
      </div>
      )}

      {/* Les deux cartes cardio côte à côte, quand la tuile Cardio est ouverte */}
      {ouvert === 'cardio' && (
      <div style={styles.hautSeance}>
      {/* ── Blocs cardio (texte libre) ── */}
      <div style={{ ...styles.card, minWidth: 0, flex: '1 1 400px' }}>
        <p style={{ ...styles.sectionTitle, marginBottom: '0.25rem' }}>Blocs cardio</p>
        <p style={{ fontSize: '0.8rem', color: '#6b7280', margin: '0 0 1rem' }}>
          Pour une séance 100 % cardio : ajoute un ou plusieurs blocs en texte libre.
        </p>
        {cardioBlocs.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', marginBottom: '0.75rem' }}>
            {cardioBlocs.map((b, i) => (
              <div key={i} style={{ background: '#f7f7f7', borderRadius: 12, padding: '0.75rem' }}>
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.4rem' }}>
                  <input
                    value={b.titre || ''}
                    onChange={e => updateCardioBloc(i, 'titre', e.target.value)}
                    onBlur={saveCardioBlocs}
                    placeholder={`Titre du bloc ${i + 1} (optionnel)`}
                    style={{ ...styles.formInput, flex: 1, fontWeight: '700' }}
                  />
                  <button onClick={() => removeCardioBloc(i)} title="Supprimer ce bloc" aria-label="Supprimer ce bloc"
                    style={{ ...styles.actionBtn, color: '#dc2626' }}>
                    <Icon name="x" size={16} />
                  </button>
                </div>
                <textarea
                  value={b.texte || ''}
                  onChange={e => updateCardioBloc(i, 'texte', e.target.value)}
                  onBlur={saveCardioBlocs}
                  placeholder="Ex : 3 × 8 min à 70 % FCM, récup 2 min entre les blocs"
                  rows={3}
                  style={{ width: '100%', boxSizing: 'border-box', padding: '0.55rem 0.7rem', border: '1.5px solid #e5e7eb', borderRadius: 8, fontSize: '0.85rem', fontFamily: 'inherit', lineHeight: 1.45, resize: 'vertical', outline: 'none', background: 'white', color: '#1a1a1a' }}
                />
              </div>
            ))}
          </div>
        )}
        <button onClick={addCardioBloc} style={{ ...styles.btnSecondary, width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
          <Icon name="plus" size={16} /> Ajouter un bloc cardio
        </button>
      </div>

      {/* ── Cardio ── */}
      <div style={{ ...styles.card, minWidth: 0, flex: '1 1 400px' }}>
        <p style={styles.sectionTitle}>Cardio avant et après la séance</p>
        {[
          { position: 'debut', label: 'Avant séance', cardioAll: cardioDebut, sem: cardioDebutSem, setSem: setCardioDebutSem },
          { position: 'fin',   label: 'Après séance', cardioAll: cardioFin,   sem: cardioFinSem,   setSem: setCardioFinSem   },
        ].map(({ position, label, cardioAll, sem, setSem }) => {
          const cardio = cardioAll[sem] || null
          return (
            <div key={position} style={{ marginBottom: '0.75rem', paddingBottom: '0.75rem', borderBottom: position === 'debut' ? '1px solid #f3f4f6' : 'none' }}>
              {/* Header : label + chips semaines */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                <span style={{ fontSize: '0.8rem', fontWeight: '700', color: '#374151', minWidth: 96 }}>{label}</span>
                <div style={{ display: 'flex', gap: 4 }}>
                  {colSemaines.map(s => {
                    const hasDef = !!cardioAll[s]?.type
                    return (
                      <button key={s} onClick={() => setSem(s)} aria-pressed={sem === s}
                        title={hasDef ? `S${s} : cardio prévu` : `S${s} : rien de prévu`} style={{
                        minWidth: 36, padding: '4px 8px', borderRadius: 999,
                        border: `1.5px solid ${sem === s ? '#333333' : hasDef ? '#9ca3af' : '#e5e7eb'}`,
                        fontSize: '0.75rem', fontWeight: '800', cursor: 'pointer', fontFamily: 'inherit',
                        background: sem === s ? '#333333' : hasDef ? '#f3f4f6' : 'white',
                        color: sem === s ? '#e4f816' : hasDef ? '#333333' : '#6b7280',
                      }}>S{s}</button>
                    )
                  })}
                </div>
                {cardio && (
                  <>
                    <button onClick={() => {
                      const newObj = { ...cardioAll }
                      colSemaines.forEach(s => { newObj[s] = cardio })
                      saveCardio(position, newObj)
                    }} style={styles.btnPetit}>
                      Copier sur toutes les semaines
                    </button>
                    <button onClick={() => {
                      const newObj = { ...cardioAll, [sem]: null }
                      saveCardio(position, newObj)
                    }} style={{ background: 'none', border: 'none', color: '#dc2626', fontSize: '0.8rem', cursor: 'pointer', fontWeight: '700', fontFamily: 'inherit', padding: '0.4rem' }}>
                      Supprimer S{sem}
                    </button>
                  </>
                )}
                {!cardio && (
                  <button onClick={() => updateCardioSem(position, sem, { type: '', duree_min: '', intensite: '', note: '' })}
                    style={styles.btnPetit}>
                    <Icon name="plus" size={14} /> Ajouter S{sem}
                  </button>
                )}
              </div>
              {/* Formulaire semaine sélectionnée */}
              {cardio && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'flex-end', background: '#f7f7f7', borderRadius: 12, padding: '0.75rem' }}>
                  <div style={styles.editField}>
                    <label style={styles.editLabel}>Type</label>
                    <select value={cardio.type || ''} onChange={e => saveCardio(position, { ...cardioAll, [sem]: { ...cardio, type: e.target.value } })} style={styles.editInput}>
                      <option value="">—</option>
                      {[['Escalier', 'Escalier'], ['Vélo', 'Vélo'], ['Tapis', 'Tapis (marche ou course)']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      {cardio.type && !['Escalier', 'Vélo', 'Tapis'].includes(cardio.type) && <option value={cardio.type}>{cardio.type}</option>}
                    </select>
                  </div>
                  <div style={styles.editField}>
                    <label style={styles.editLabel}>Durée (min)</label>
                    <input type="number" placeholder="—" aria-label="Durée du cardio en minutes" value={cardio.duree_min || ''}
                      onChange={e => updateCardioSem(position, sem, { duree_min: e.target.value })}
                      onBlur={() => saveCardio(position, cardioAll)}
                      style={styles.editInput} min="1" max="120" />
                  </div>
                  <div style={styles.editField}>
                    <label style={styles.editLabel}>Intensité</label>
                    <select value={cardio.intensite || ''} onChange={e => saveCardio(position, { ...cardioAll, [sem]: { ...cardio, intensite: e.target.value } })} style={styles.editInput}>
                      <option value="">—</option>
                      {['Légère', 'Modérée', 'Intense'].map(t => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                  <div style={{ ...styles.editField, flex: 2, minWidth: 160 }}>
                    <label style={styles.editLabel}>Note</label>
                    <input placeholder="ex : 3×500m récup 1min" aria-label="ex : 3×500m récup 1min" value={cardio.note || ''}
                      onChange={e => updateCardioSem(position, sem, { note: e.target.value })}
                      onBlur={() => saveCardio(position, cardioAll)}
                      style={styles.editInput} />
                  </div>
                  {/* Media */}
                  <div style={{ width: '100%', display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginTop: '0.25rem' }}>
                    {cardio.media_url && (() => {
                      const ytId = youtubeId(cardio.media_url)
                      return ytId
                        ? <img loading="lazy" src={`https://img.youtube.com/vi/${ytId}/mqdefault.jpg`} alt="" style={{ width: 64, height: 48, objectFit: 'cover', borderRadius: 8, border: '1.5px solid #e5e7eb', flexShrink: 0 }} />
                        : <img loading="lazy" src={cardio.media_url} alt="" style={{ width: 64, height: 48, objectFit: 'cover', borderRadius: 8, border: '1.5px solid #e5e7eb', flexShrink: 0 }} />
                    })()}
                    <input value={cardio.media_url || ''}
                      onChange={e => updateCardioSem(position, sem, { media_url: e.target.value })}
                      onBlur={() => saveCardio(position, cardioAll)}
                      placeholder="URL image / GIF / YouTube (optionnel)"
                      style={{ ...styles.editInput, flex: 1, minWidth: 180, fontSize: '0.78rem' }} />
                    <button type="button" onClick={() => { const ref = position === 'debut' ? cardioImgDebutRef : cardioImgFinRef; ref.current?.click() }}
                      disabled={uploadingCardio}
                      style={{ ...styles.iconBtnSm, fontSize: '0.75rem', whiteSpace: 'nowrap', padding: '0.35rem 0.6rem' }}>
                      {uploadingCardio ? 'Envoi…' : 'Importer une image'}
                    </button>
                    {cardio.media_url && (
                      <button type="button" onClick={() => saveCardio(position, { ...cardioAll, [sem]: { ...cardio, media_url: '' } })}
                        style={{ ...styles.actionBtn, color: '#dc2626' }} title="Retirer l'image" aria-label="Retirer l'image"><Icon name="x" size={16} /></button>
                    )}
                    <input ref={position === 'debut' ? cardioImgDebutRef : cardioImgFinRef}
                      type="file" accept="image/*,video/gif" style={{ display: 'none' }}
                      onChange={e => uploadCardioImage(position, sem, e.target.files[0])} />
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      </div>
      )}

      {/* RPE : la courbe est dessinée dans les mêmes colonnes que les cases S1, S2… */}
      {(() => {
        const n = colSemaines.length
        const y = v => 52 - ((Math.min(10, Math.max(4, v)) - 4) / 6) * 48 // échelle RPE 4 à 10
        const points = champ => colSemaines
          .map((s, i) => { const v = parseFloat(String(rpeSeances[s]?.[champ] ?? '').replace(',', '.')); return Number.isFinite(v) ? `${i * 100 + 50},${y(v)}` : null })
          .filter(Boolean).join(' ')
        const grille = { display: 'grid', gridTemplateColumns: `128px repeat(${n}, minmax(44px, 1fr))`, alignItems: 'center', rowGap: 6, minWidth: 128 + n * 44 }
        return (
          <div style={{ ...styles.card, padding: '12px 14px', marginBottom: '1rem', overflowX: 'auto' }}>
            <div style={grille}>
              <span style={{ ...styles.sectionTitle, margin: 0 }}>Intensité (RPE)</span>
              {colSemaines.map(s => <span key={s} style={styles.rpeSem}>S{s}</span>)}

              <span style={{ fontSize: '0.75rem', color: '#6b7280', lineHeight: 1.35, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><svg width="18" height="4" aria-hidden="true"><line x1="0" y1="2" x2="18" y2="2" stroke="#9ca3af" strokeWidth="2" strokeDasharray="4 3" /></svg>Cible</span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><svg width="18" height="4" aria-hidden="true"><line x1="0" y1="2" x2="18" y2="2" stroke="#333333" strokeWidth="2.5" /></svg>Réel</span>
              </span>
              <svg viewBox={`0 0 ${n * 100} 56`} preserveAspectRatio="none" aria-hidden="true" style={{ gridColumn: `2 / span ${n}`, width: '100%', height: 56, display: 'block' }}>
                <line x1="0" y1={y(7)} x2={n * 100} y2={y(7)} stroke="#f3f4f6" strokeWidth="1" vectorEffect="non-scaling-stroke" />
                <polyline points={points('rpe_cible')} fill="none" stroke="#9ca3af" strokeWidth="2" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
                <polyline points={points('rpe_reel')} fill="none" stroke="#333333" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
              </svg>

              {[['rpe_cible', 'Cible'], ['rpe_reel', 'Réel']].map(([champ, label]) => (
                <Fragment key={champ}>
                  <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#374151' }}>{label}</span>
                  {colSemaines.map(s => (
                    <span key={s} style={{ display: 'flex', justifyContent: 'center', padding: '0 4px' }}>
                      <input type="number" min="1" max="10" step="0.5"
                        defaultValue={rpeSeances[s]?.[champ] || ''}
                        onBlur={e => updateRpeSeance(s, champ, e.target)}
                        style={styles.rpeInput} placeholder="—" aria-label={`RPE ${label.toLowerCase()} S${s}`} />
                    </span>
                  ))}
                </Fragment>
              ))}
            </div>
          </div>
        )
      })()}

      {/* Table exercices */}
      <div style={{ ...styles.card, marginTop: '1rem', overflowX: 'hidden', padding: editAllMode ? '1.25rem 1rem' : '1.25rem 1.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
          <p style={{ ...styles.sectionTitle, margin: 0 }}>Exercices</p>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            {editAllMode ? (
              <>
                <button onClick={saveAllEditions} disabled={savingAll} style={{ ...styles.btnPrimary, padding: '0.45rem 1rem', fontSize: '0.82rem', opacity: savingAll ? 0.6 : 1 }}>{savingAll ? 'Enregistrement…' : 'Enregistrer tout'}</button>
                <button onClick={() => setEditAllMode(false)} style={{ ...styles.btnSecondary, padding: '0.45rem 0.875rem', fontSize: '0.82rem' }}>Annuler</button>
              </>
            ) : (
              <>
                {exercices.length > 0 && (
                  <button onClick={startEditAll} style={{ ...styles.btnSecondary, padding: '0.45rem 0.875rem', fontSize: '0.82rem', fontWeight: '700' }}>Modifier les exercices</button>
                )}
                <button onClick={() => setShowAIModal(true)} style={styles.btnAI}>Générer avec l'IA</button>
              </>
            )}
          </div>
        </div>
        {/* ── Mode édition globale : cartes ── */}
        {editAllMode && exercices.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {exercices.map((ex, idx) => {
              const f = formEditions[ex.id] || {}
              return (
                <div key={ex.id} style={{ background: '#f9fafb', border: '1.5px solid #e5e7eb', borderRadius: 14, padding: '1rem 1.25rem', ...blocStyle(ex.code) }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem' }}>
                    <span style={{ fontSize: '0.75rem', fontWeight: '700', color: '#6b7280' }}>#{idx + 1}</span>
                    <span style={styles.codeTag}>{f.code || ex.code}</span>
                    <span style={{ fontWeight: '700', color: '#333', fontSize: '0.9rem' }}>{f.nom || ex.nom}</span>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                    <div style={styles.editField}>
                      <label style={styles.editLabel}>Code</label>
                      <input value={f.code} onChange={e => updateFormEdition(ex.id, 'code', e.target.value)} style={styles.editInput} placeholder="A1" />
                    </div>
                    <div style={{ ...styles.editField, flex: 2, minWidth: 160 }}>
                      <label style={styles.editLabel}>Exercice</label>
                      <input value={f.nom} onChange={e => updateFormEdition(ex.id, 'nom', e.target.value)} style={styles.editInput} placeholder="Nom" />
                    </div>
                    <div style={styles.editField}>
                      <label style={styles.editLabel}>Séries</label>
                      <input value={f.series} onChange={e => updateFormEdition(ex.id, 'series', e.target.value)} style={styles.editInput} placeholder="4" type="number" />
                    </div>
                    <div style={styles.editField}>
                      <label style={styles.editLabel}>Reps</label>
                      <input value={f.repetitions} onChange={e => updateFormEdition(ex.id, 'repetitions', e.target.value)} style={styles.editInput} placeholder="8" />
                    </div>
                    <div style={styles.editField}>
                      <label style={styles.editLabel}>Tempo</label>
                      <input value={f.tempo} onChange={e => updateFormEdition(ex.id, 'tempo', e.target.value)} style={styles.editInput} placeholder="3-1-1-0" />
                    </div>
                    <div style={styles.editField}>
                      <label style={styles.editLabel}>Récup</label>
                      <input value={f.recuperation} onChange={e => updateFormEdition(ex.id, 'recuperation', e.target.value)} style={styles.editInput} placeholder="2min" />
                    </div>
                    <div style={styles.editField}>
                      <label style={styles.editLabel}>Intensité</label>
                      <select value={f.type_intensite} onChange={e => updateFormEdition(ex.id, 'type_intensite', e.target.value)} style={styles.editInput}>
                        <option value="">—</option>
                        <option value="RPE">RPE</option>
                        <option value="RIR">RIR</option>
                        <option value="% 1RM">% 1RM</option>
                        <option value="Vitesse">Vitesse</option>
                        <option value="Libre">Libre</option>
                      </select>
                    </div>
                    <div style={styles.editField}>
                      <label style={styles.editLabel}>Valeur</label>
                      <input value={f.valeur_intensite} onChange={e => updateFormEdition(ex.id, 'valeur_intensite', e.target.value)} style={styles.editInput} placeholder="7" />
                    </div>
                    <div style={{ ...styles.editField, flex: 3, minWidth: 180 }}>
                      <label style={styles.editLabel}>Lien média (YouTube / image)</label>
                      <input value={f.media_url} onChange={e => updateFormEdition(ex.id, 'media_url', e.target.value)} style={styles.editInput} placeholder="https://youtube.com/..." />
                    </div>
                    <div style={{ display: 'flex', alignItems: 'flex-end', paddingBottom: '0.1rem' }}>
                      <button onClick={() => supprimerExercice(ex.id)} style={{ ...styles.iconBtnSm, color: '#dc2626', borderColor: '#fecaca' }}><Icon name="trash" size={14} /></button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {!editAllMode && exercices.length === 0 ? (
          <p style={{ color: '#6b7280', textAlign: 'center', padding: '1.5rem 0' }}>Aucun exercice. Ajoutez-en un ci-dessous.</p>
        ) : !editAllMode && (
          <>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '0.75rem' }}>
            <div role="group" aria-label="Mesure affichée" style={{ display: 'flex', background: '#e9eaec', borderRadius: 10, padding: 3, gap: 2 }}>
              {[['kg', 'Charges (kg)'], ['rpe', 'RPE']].map(([k, l]) => (
                <button key={k} onClick={() => setMesure(k)} aria-pressed={mesure === k}
                  style={{ border: 'none', borderRadius: 8, padding: '8px 16px', minHeight: 36, fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', background: mesure === k ? '#ffffff' : 'transparent', color: mesure === k ? '#1a1a1a' : '#6b7280', boxShadow: mesure === k ? '0 1px 3px rgba(0,0,0,0.08)' : 'none' }}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          <div style={{ overflowX: 'auto', margin: '0 -1.5rem', padding: '0 1.5rem' }}>
          <table style={styles.table}>
            <thead>
              <tr style={styles.thead}>
                <th style={{ ...styles.th, width: 48 }}>Bloc</th>
                <th style={{ ...styles.th, width: 56 }}></th>
                <th style={styles.th}>Exercice et consigne</th>
                <th style={styles.th}></th>
                {colSemaines.map(s => (
                  <th key={s} style={{ ...styles.th, textAlign: 'center', minWidth: 72 }}>S{s}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {exercices.map((ex, idx) => {
                const lettre = lettreBloc(ex.code)
                const debutBloc = idx === 0 || lettre !== lettreBloc(exercices[idx - 1].code)
                const finBloc = idx === exercices.length - 1 || lettre !== lettreBloc(exercices[idx + 1].code)
                // Nombre de lignes du bloc, pour placer la lettre au milieu de la barre
                let tailleBloc = 1
                while (debutBloc && idx + tailleBloc < exercices.length && lettreBloc(exercices[idx + tailleBloc].code) === lettre) tailleBloc++
                // Barre foncée continue sur toutes les lignes du bloc, lettre au centre
                // Un panneau ouvert sous un exercice du bloc casse l'alignement : on centre alors la lettre sur la 1re ligne
                const panneauDansBloc = debutBloc && exercices.slice(idx, idx + tailleBloc).some(e =>
                  [showProgressionFor, showWarmupFor, showSeriesFor, showLibraryFor].includes(e.id))
                const caseBloc = (
                  <td style={{ ...styles.td, position: 'relative', width: 52, padding: 0 }}>
                    {lettre && (
                      <span style={{
                        ...styles.blocBarre,
                        top: debutBloc ? 8 : 0, bottom: finBloc ? 8 : -1,
                        borderTopLeftRadius: debutBloc ? 8 : 0, borderTopRightRadius: debutBloc ? 8 : 0,
                        borderBottomLeftRadius: finBloc ? 8 : 0, borderBottomRightRadius: finBloc ? 8 : 0,
                      }}>
                      </span>
                    )}
                    {lettre && debutBloc && (
                      <span style={{ ...styles.blocLettre, top: panneauDansBloc ? '50%' : `${tailleBloc * 50}%` }}>{lettre}</span>
                    )}
                  </td>
                )
                return (
                <Fragment key={ex.id}>
                <tr style={{ ...styles.tr, ...blocStyle(ex.code), ...(debutBloc && idx > 0 ? { borderTop: '1px solid #e5e7eb' } : {}) }}>
                  {enEdition === ex.id ? (
                    <>
                      {caseBloc}
                      <td style={styles.td}>{vignette(ex)}</td>
                      <td style={styles.td}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center' }}>
                          <input value={formEdition.code} onChange={e => setFormEdition({ ...formEdition, code: e.target.value })} aria-label="Code" placeholder="Code" style={{ ...styles.cellInput, width: '50px' }} />
                        <div style={{ position: 'relative' }}>
                          <input
                            value={formEdition.nom}
                            onChange={e => { setFormEdition({ ...formEdition, nom: e.target.value, bibliotheque_id: null }); searchEditNom(e.target.value) }}
                            onBlur={() => setTimeout(() => setEditNomSuggestions([]), 150)}
                            style={{ ...styles.cellInput, width: '130px' }}
                          />
                          {editNomSuggestions.length > 0 && (
                            <div style={styles.suggDropdown}>
                              {editNomSuggestions.map(ex => (
                                <div role="button" tabIndex={0} key={ex.id}
                                  onClick={() => { setFormEdition(f => ({ ...f, nom: ex.nom, bibliotheque_id: ex.id })); setEditNomSuggestions([]) }}
                                  style={styles.suggItem}
                                  onMouseEnter={e => e.currentTarget.style.background = '#f9fafb'}
                                  onMouseLeave={e => e.currentTarget.style.background = 'white'}
                                >
                                  {ex.image_url && <img loading="lazy" src={ex.image_url} alt="" style={styles.suggImg} />}
                                  <span>{ex.nom}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                          <input value={formEdition.series} onChange={e => setFormEdition({ ...formEdition, series: e.target.value })} aria-label="Séries" placeholder="Séries" style={{ ...styles.cellInput, width: '55px' }} />
                          <input value={formEdition.repetitions} onChange={e => setFormEdition({ ...formEdition, repetitions: e.target.value })} aria-label="Répétitions" placeholder="Reps" style={{ ...styles.cellInput, width: '55px' }} />
                          <input value={formEdition.tempo} onChange={e => setFormEdition({ ...formEdition, tempo: e.target.value })} aria-label="Tempo" placeholder="Tempo" style={{ ...styles.cellInput, width: '60px' }} />
                          <input value={formEdition.recuperation} onChange={e => setFormEdition({ ...formEdition, recuperation: e.target.value })} aria-label="Récupération" placeholder="Récup" style={{ ...styles.cellInput, width: '60px' }} />
                        <select value={formEdition.type_intensite} onChange={e => setFormEdition({ ...formEdition, type_intensite: e.target.value })} style={{ ...styles.cellInput, width: '90px' }}>
                          <option value="">Intensité</option>
                          <option value="RPE">RPE</option>
                          <option value="RIR">RIR</option>
                          <option value="% 1RM">% 1RM</option>
                          <option value="Vitesse">Vitesse</option>
                          <option value="Libre">Libre</option>
                        </select>
                          <input value={formEdition.valeur_intensite} onChange={e => setFormEdition({ ...formEdition, valeur_intensite: e.target.value })} aria-label="Valeur d'intensité" placeholder="Valeur" style={{ ...styles.cellInput, width: '60px' }} />
                          <input value={formEdition.media_url} onChange={e => setFormEdition({ ...formEdition, media_url: e.target.value })} aria-label="Média" placeholder="URL YouTube / image" style={{ ...styles.cellInput, width: '160px' }} />
                        </div>
                      </td>
                      <td style={styles.td}>
                        <div style={{ display: 'flex', gap: '0.25rem' }}>
                          <button onClick={() => sauvegarderEdition(ex.id)} style={styles.actionBtn} title="Enregistrer" aria-label="Enregistrer"><Icon name="check" size={16} /></button>
                          <button onClick={() => setEnEdition(null)} style={styles.actionBtn} title="Annuler" aria-label="Annuler"><Icon name="x" size={16} /></button>
                        </div>
                      </td>
                      {colSemaines.map(s => <td key={s} style={styles.tdCenter}>—</td>)}
                    </>
                  ) : (
                    <>
                      {caseBloc}
                      <td style={styles.td}>{vignette(ex)}</td>
                      <td style={{ ...styles.td, minWidth: 220 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={styles.codeTag}>{ex.code}</span>
                          <span style={{ fontWeight: 700, color: '#1a1a1a', fontSize: '0.92rem' }}>{ex.nom}</span>
                        </div>
                        {consigne(ex) && <div style={{ fontSize: '0.8rem', color: '#6b7280', marginTop: 4 }}>{consigne(ex)}</div>}
                      </td>
                      <td style={{ ...styles.td, whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'flex', gap: '0.25rem', position: 'relative' }}>
                          {[
                            { l: 'Progression par semaines', n: ex.progressions?.length || 0, ouvert: showProgressionFor === ex.id, icone: <Icon name="trend" size={16} />, f: () => setShowProgressionFor(showProgressionFor === ex.id ? null : ex.id) },
                            { l: "Séries d'échauffement", n: ex.series_echauffement?.length || 0, ouvert: showWarmupFor === ex.id, icone: ICONE_FLAMME, f: () => setShowWarmupFor(showWarmupFor === ex.id ? null : ex.id) },
                          ].map(o => (
                            <button key={o.l} onClick={o.f} aria-expanded={o.ouvert}
                              title={o.n ? `${o.l} (${o.n})` : o.l} aria-label={o.n ? `${o.l} (${o.n})` : o.l}
                              style={{ ...styles.actionBtn, width: 'auto', minWidth: 32, padding: '0 6px', gap: 3, ...(o.n ? { color: '#333333' } : {}), background: o.ouvert ? '#f3f4f6' : 'none' }}>
                              {o.icone}
                              {o.n > 0 && <span style={{ fontSize: '0.75rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{o.n}</span>}
                            </button>
                          ))}
                          <button
                            title="Modifier" aria-label="Modifier"
                            onClick={() => { setEnEdition(ex.id); setFormEdition({ code: ex.code, nom: ex.nom, series: ex.series || '', repetitions: ex.repetitions || '', tempo: ex.tempo || '', recuperation: ex.recuperation || '', type_intensite: ex.type_intensite || '', valeur_intensite: ex.valeur_intensite || '', media_url: ex.media_url || '' }) }}
                            style={styles.actionBtn}>
                            <Icon name="edit" size={16} />
                          </button>
                          <button title="Plus d'actions" aria-label="Plus d'actions" aria-expanded={menuEx === ex.id}
                            onClick={e => {
                              // Menu en position fixe : le tableau défile horizontalement et le couperait
                              const r = e.currentTarget.getBoundingClientRect()
                              setMenuPos({ top: r.bottom + 4, left: Math.max(8, r.right - 260) })
                              setMenuEx(menuEx === ex.id ? null : ex.id)
                            }}
                            style={{ ...styles.actionBtn, background: menuEx === ex.id ? '#f3f4f6' : 'none' }}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
                          </button>
                          {menuEx === ex.id && (
                            <div ref={menuRef} style={{ ...styles.menu, top: menuPos.top, left: menuPos.left }} role="menu">
                              {[
                                { l: "Séries réalisées par l'athlète", etat: serieTrackingMap[ex.id] && 'réalisées', f: () => setShowSeriesFor(showSeriesFor === ex.id ? null : ex.id) },
                                ex.bibliotheque_id
                                  ? { l: 'Lié à la bibliothèque', etat: 'changer', f: () => openLibraryPanel(ex.id) }
                                  : { l: 'Lier à la bibliothèque', f: () => lierDirectement(ex.id) },
                                { l: 'Dupliquer', f: () => dupliquerExercice(ex) },
                                idx > 0 && { l: 'Monter', f: () => deplacerExercice(idx, -1) },
                                idx < exercices.length - 1 && { l: 'Descendre', f: () => deplacerExercice(idx, 1) },
                              ].filter(Boolean).map(it => (
                                <button key={it.l} role="menuitem" onClick={() => { setMenuEx(null); it.f() }} style={styles.menuItem}>
                                  <span style={{ flex: 1 }}>{it.l}</span>
                                  {it.etat && <span style={styles.menuEtat}>{it.etat}</span>}
                                </button>
                              ))}
                              <button role="menuitem" onClick={() => { setMenuEx(null); supprimerExercice(ex.id) }} style={{ ...styles.menuItem, color: '#dc2626', borderTop: '1px solid #f3f4f6' }}>
                                Supprimer l'exercice
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                      {colSemaines.map(s => (
                        <td key={s} style={{ ...styles.tdCenter, padding: '0.5rem 0.25rem' }}>
                          {mesure === 'kg' ? (
                            <input key={`kg-${ex.id}-${s}`} type="text" inputMode="decimal" aria-label={`Charge semaine ${s}`}
                              defaultValue={charges[ex.id]?.[s]?.charge || trackingMap[ex.id]?.[s] || ''}
                              onBlur={e => updateCharge(ex.id, s, 'charge', e.target)}
                              style={{ ...styles.caseInput, ...((!charges[ex.id]?.[s]?.charge && trackingMap[ex.id]?.[s]) ? { color: '#6b7280', fontStyle: 'italic' } : {}) }}
                              placeholder="—" />
                          ) : (
                            <input key={`rpe-${ex.id}-${s}`} type="number" inputMode="decimal" min="1" max="10" step="0.5" aria-label={`RPE semaine ${s}`}
                              defaultValue={charges[ex.id]?.[s]?.rpe_reel || ''}
                              onBlur={e => updateCharge(ex.id, s, 'rpe_reel', e.target)}
                              style={{ ...styles.caseInput, color: '#16a34a' }} placeholder="—" />
                          )}
                        </td>
                      ))}
                    </>
                  )}
                </tr>
                {/* ── Sous-ligne progression ── */}
                {showProgressionFor === ex.id && (
                  <tr>
                    <td colSpan={99} style={styles.panCase}>
                      <div style={styles.panneau}>
                        <div style={styles.panTete}>
                          <span style={styles.panTitre}>Progression par semaines</span>
                          <span style={styles.panSous}>{ex.nom}</span>
                          <div style={styles.panActions}>
                            <button onClick={() => addProgBloc(ex.id)} style={styles.btnPetit}>
                              <Icon name="plus" size={14} /> Bloc de semaines
                            </button>
                            {(progDraft?.length > 0 || progressionModifiee(ex.id)) && (
                              <button onClick={() => saveProgression(ex.id)}
                                style={{ ...styles.btnPrimary, padding: '0.45rem 0.85rem', display: 'inline-flex', alignItems: 'center', gap: 6, ...(progSaved[ex.id] ? { background: '#16a34a', color: 'white' } : {}) }}>
                                {progSaved[ex.id] ? <><Icon name="check" size={14} /> Enregistré</> : 'Enregistrer'}
                              </button>
                            )}
                          </div>
                        </div>
                        {(progDraft?.length > 0) && (
                          <p style={styles.panAide}>Pour chaque bloc, ces valeurs remplacent celles de l'exercice côté athlète.</p>
                        )}

                        {(!(progDraft?.length)) ? (
                          <p style={styles.panVide}>
                            Ajoute un bloc de semaines pour faire évoluer l'exercice. Ex : S1-2 → 3 séries à RPE 7, puis S3-4 → 4 séries à RPE 8.
                          </p>
                        ) : (
                          <div style={{ overflowX: 'auto' }}>
                            <table style={{ borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                              <thead>
                                <tr>
                                  <td style={{ ...styles.panLibelle, width: 96 }} />
                                  {progDraft.map(p => (
                                    <td key={p.id} style={{ padding: '0 6px 8px', textAlign: 'center', minWidth: 120 }}>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, justifyContent: 'center' }}>
                                        <input
                                          value={p.label ?? ''}
                                          onChange={e => updateDraftField(p.id, 'label', e.target.value)}
                                          aria-label="Nom du bloc"
                                          style={{ ...styles.editInput, width: 64, textAlign: 'center', fontWeight: 700, padding: '0.3rem 0.4rem' }}
                                        />
                                        <button onClick={() => removeProgBloc(p.id)} title="Retirer le bloc" aria-label="Retirer le bloc" style={{ ...styles.actionBtn, width: 28, height: 28 }}>
                                          <Icon name="x" size={14} />
                                        </button>
                                      </div>
                                      <div style={{ display: 'flex', gap: 4, justifyContent: 'center', alignItems: 'center', marginTop: 6, fontSize: '0.75rem', color: '#6b7280' }}>
                                        <span>S</span>
                                        <input type="number" value={p.semaine_debut ?? ''} min={1} aria-label="Semaine de début"
                                          onChange={e => updateDraftField(p.id, 'semaine_debut', parseInt(e.target.value) || '')}
                                          style={{ ...styles.editInput, width: 44, textAlign: 'center', padding: '0.2rem 0.3rem', fontSize: '0.75rem' }} />
                                        <span>à</span>
                                        <input type="number" value={p.semaine_fin ?? ''} min={1} aria-label="Semaine de fin"
                                          onChange={e => updateDraftField(p.id, 'semaine_fin', parseInt(e.target.value) || '')}
                                          style={{ ...styles.editInput, width: 44, textAlign: 'center', padding: '0.2rem 0.3rem', fontSize: '0.75rem' }} />
                                      </div>
                                    </td>
                                  ))}
                                </tr>
                              </thead>
                              <tbody>
                                {[
                                  { key: 'nom_variante',    label: 'Exercice' },
                                  { key: 'series',          label: 'Séries' },
                                  { key: 'repetitions',     label: 'Reps / RER' },
                                  { key: 'valeur_intensite',label: 'Intensité' },
                                  { key: 'detail',          label: 'Détail libre' },
                                ].map(row => (
                                  <tr key={row.key} style={{ borderTop: '1px solid #e5e7eb' }}>
                                    <td style={styles.panLibelle}>{row.label}</td>
                                    {progDraft.map(p => (
                                      <td key={p.id} style={{ padding: '4px 6px', textAlign: 'center' }}>
                                        <input
                                          value={p[row.key] ?? ''}
                                          onChange={e => updateDraftField(p.id, row.key, e.target.value)}
                                          placeholder="—" aria-label={row.label}
                                          style={{ ...styles.editInput, minWidth: 90, textAlign: 'center', padding: '0.35rem 0.5rem', fontSize: '0.8rem', fontWeight: 600 }}
                                        />
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
                {/* ── Sous-ligne séries d'échauffement ── */}
                {showWarmupFor === ex.id && (
                  <tr>
                    <td colSpan={99} style={styles.panCase}>
                      <div style={styles.panneau}>
                        <div style={styles.panTete}>
                          <span style={styles.panTitre}>Séries d'échauffement</span>
                          <span style={styles.panSous}>{ex.nom}</span>
                          <div style={styles.panActions}>
                            <button onClick={() => addWarmupCoach(ex.id)} style={styles.btnPetit}>
                              <Icon name="plus" size={14} /> Série vierge
                            </button>
                            <button onClick={() => openBiblioEchauff(ex.id)} aria-pressed={biblioEchauffOpen === ex.id}
                              style={{ ...styles.btnPetit, ...(biblioEchauffOpen === ex.id ? { borderColor: '#333333' } : {}) }}>
                              <Icon name="search" size={14} /> Depuis la bibliothèque
                            </button>
                          </div>
                        </div>
                        <p style={styles.panAide}>Visibles côté athlète, pré-remplies avec le % de la charge.</p>

                        {/* Picker bibliothèque échauffements */}
                        {biblioEchauffOpen === ex.id && (
                          <div style={styles.panBoite}>
                            <input
                              value={biblioEchauffSearch}
                              onChange={e => searchBiblioEchauff(e.target.value)}
                              placeholder="Chercher un échauffement…" aria-label="Chercher un échauffement"
                              style={{ ...styles.editInput, marginBottom: 8 }}
                            />
                            {biblioEchauffLoading && <p style={styles.panVide}>Chargement…</p>}
                            {!biblioEchauffLoading && biblioEchauffList.length === 0 && (
                              <p style={styles.panVide}>
                                Aucun exercice d'échauffement dans la bibliothèque. Ajoute-en depuis "Bibliothèque d'exercices → Échauffements".
                              </p>
                            )}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 200, overflowY: 'auto' }}>
                              {biblioEchauffList.map(item => (
                                <div role="button" tabIndex={0} key={item.id}
                                  onClick={() => choisirDepuisBiblioEchauff(ex.id, item)}
                                  style={{ ...styles.panLigne, cursor: 'pointer' }}
                                  onMouseEnter={e => e.currentTarget.style.background = '#f9fafb'}
                                  onMouseLeave={e => e.currentTarget.style.background = 'white'}
                                >
                                  {item.image_url && (
                                    <img loading="lazy" src={item.image_url} alt="" style={styles.panVignette} />
                                  )}
                                  <span style={{ fontSize: '0.85rem', fontWeight: 600, color: '#333333', flex: 1 }}>{item.nom}</span>
                                  <span style={{ fontSize: '0.75rem', color: '#6b7280', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Icon name="plus" size={12} /> Ajouter</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {(!ex.series_echauffement?.length) ? (
                          <p style={styles.panVide}>
                            Ajoute une série vierge ou choisis depuis la bibliothèque. Ex : 10 reps à 40 %, puis 8 reps à 70 %.
                          </p>
                        ) : (
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
                            {(ex.series_echauffement || []).map((s, si) => (
                              <div key={si} style={styles.panLigne}>
                                <span style={styles.panNum}>É{si + 1}</span>
                                {s.image_url && <img loading="lazy" src={s.image_url} alt="" style={styles.panVignette} />}
                                {s.nom && <span style={{ fontSize: '0.85rem', fontWeight: 600, color: '#333333' }}>{s.nom}</span>}
                                <input
                                  type="text"
                                  value={s.reps}
                                  onChange={e => updateWarmupCoach(ex.id, si, 'reps', e.target.value)}
                                  onBlur={() => saveSeriesEchauffement(ex.id, ex.series_echauffement)}
                                  placeholder="Reps" aria-label="Répétitions"
                                  style={{ ...styles.editInput, width: 56, textAlign: 'center', fontWeight: 700, padding: '0.3rem 0.4rem' }}
                                />
                                <span style={{ fontSize: '0.8rem', color: '#6b7280' }}>reps à</span>
                                <input
                                  type="number"
                                  value={s.pourcentage ?? ''}
                                  onChange={e => updateWarmupCoach(ex.id, si, 'pourcentage', e.target.value)}
                                  onBlur={() => saveSeriesEchauffement(ex.id, ex.series_echauffement)}
                                  placeholder="%" aria-label="Pourcentage de la charge"
                                  min="1" max="100"
                                  style={{ ...styles.editInput, width: 56, textAlign: 'center', fontWeight: 700, padding: '0.3rem 0.4rem' }}
                                />
                                <span style={{ fontSize: '0.8rem', color: '#6b7280' }}>% de la charge</span>
                                <button onClick={() => removeWarmupCoach(ex.id, si)} title="Retirer la série" aria-label="Retirer la série"
                                  style={{ ...styles.actionBtn, width: 28, height: 28, marginLeft: 8 }}>
                                  <Icon name="x" size={14} />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
                {/* ── Sous-ligne séries réalisées ── */}
                {showSeriesFor === ex.id && (() => {
                  const exData = serieTrackingMap[ex.id] || {}
                  const trackSemaines = Object.keys(exData).map(Number).sort((a, b) => a - b)
                  const maxSeries = trackSemaines.length
                    ? Math.max(...trackSemaines.map(s => exData[s].length))
                    : 0
                  return (
                    <tr>
                      <td colSpan={99} style={styles.panCase}>
                        <div style={styles.panneau}>
                          <div style={styles.panTete}>
                            <span style={styles.panTitre}>Séries réalisées par l'athlète</span>
                            <span style={styles.panSous}>{ex.nom}</span>
                          </div>
                          {!trackSemaines.length ? (
                            <p style={styles.panVide}>
                              Aucune série enregistrée par l'athlète pour cet exercice.
                            </p>
                          ) : (
                            <div style={{ overflowX: 'auto' }}>
                              <table style={{ borderCollapse: 'collapse', fontSize: '0.8rem', background: 'white', border: '1px solid #e5e7eb', borderRadius: 10 }}>
                                <thead>
                                  <tr>
                                    <th style={{ ...styles.panLibelle, textAlign: 'left', fontWeight: 700 }}>Série</th>
                                    {trackSemaines.map(s => (
                                      <th key={s} style={{ padding: '6px 14px', fontWeight: 700, color: '#6b7280', textAlign: 'center', minWidth: 90 }}>S{s}</th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {Array.from({ length: maxSeries }, (_, i) => (
                                    <tr key={i} style={{ borderTop: '1px solid #f3f4f6' }}>
                                      <td style={{ ...styles.panLibelle, color: '#333333' }}>{i + 1}</td>
                                      {trackSemaines.map(s => {
                                        const row = exData[s]?.[i]
                                        if (!row) return <td key={s} style={{ padding: '6px 14px', textAlign: 'center', color: '#6b7280' }}>—</td>
                                        const kg = row.poids ? `${String(row.poids).replace('.', ',')} kg` : null
                                        const reps = row.reps_reelles != null ? `× ${row.reps_reelles}` : null
                                        const ok = row.valide
                                        return (
                                          <td key={s} style={{ padding: '6px 14px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: ok ? 700 : 500, color: ok ? '#15803d' : '#374151' }}>
                                              {kg || '—'}{reps ? <span style={{ color: ok ? '#16a34a' : '#6b7280' }}>{reps}</span> : null}
                                              {ok && <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-label="Validée"><polyline points="20 6 9 17 4 12"/></svg>}
                                            </span>
                                          </td>
                                        )
                                      })}
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })()}
                {/* ── Panneau bibliothèque (changer l'exercice lié) ── */}
                {showLibraryFor === ex.id && (
                  <tr>
                    <td colSpan={99} style={styles.panCase}>
                      <div style={styles.panneau}>
                        <div style={styles.panTete}>
                          <span style={styles.panTitre}>Exercice lié dans la bibliothèque</span>
                          <span style={styles.panSous}>{ex.nom}</span>
                          <button onClick={() => setShowLibraryFor(null)} title="Fermer" aria-label="Fermer" style={styles.actionBtn}>
                            <Icon name="x" size={16} />
                          </button>
                        </div>

                        <input
                          defaultValue={ex.nom}
                          onChange={e => searchLibrarySuggestions(ex.id, e.target.value)}
                          placeholder="Chercher dans la bibliothèque…" aria-label="Chercher dans la bibliothèque"
                          style={{ ...styles.editInput, maxWidth: 560, marginBottom: 8 }}
                        />

                        {librarySearching && <p style={styles.panVide}>Recherche…</p>}

                        {librarySuggestions.length > 0 && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 560, maxHeight: 220, overflowY: 'auto', marginBottom: 8 }}>
                            {librarySuggestions.map(b => (
                              <div key={b.id} style={{ ...styles.panLigne, ...(b.id === ex.bibliotheque_id ? { borderColor: '#333333' } : {}) }}>
                                {b.image_url && <img loading="lazy" src={b.image_url} alt="" style={styles.panVignette} />}
                                <span style={{ flex: 1, fontSize: '0.85rem', fontWeight: 600, color: '#333333' }}>{b.nom}</span>
                                {b.id === ex.bibliotheque_id
                                  ? <span style={{ fontSize: '0.75rem', color: '#15803d', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}><Icon name="check" size={12} /> Lié</span>
                                  : <button onClick={() => lierABibliotheque(ex.id, b.id)} style={{ ...styles.btnPrimary, padding: '0.35rem 0.75rem', fontSize: '0.8rem' }}>
                                      Lier
                                    </button>
                                }
                              </div>
                            ))}
                          </div>
                        )}

                        {librarySuggestions.length === 0 && !librarySearching && (
                          <p style={{ ...styles.panVide, marginBottom: 8 }}>
                            Aucun résultat proche. Tu peux créer une nouvelle entrée.
                          </p>
                        )}

                        <button onClick={() => creerEtLierBibliotheque(ex.id)} style={styles.btnPetit}>
                          <Icon name="plus" size={14} /> Créer "{ex.nom}" dans la bibliothèque
                        </button>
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
          </>
        )}
      </div>

      {/* Ajout d'exercice : recherche avec les GIF à gauche, fiche de l'exercice choisi à droite */}
      <div style={{ ...styles.card, marginTop: '1rem', padding: 14 }}>
        {showFullLibrary && (
          <ChoixBibliotheque onChoisir={selectFromBiblio} onFermer={() => setShowFullLibrary(false)} />
        )}
        <form onSubmit={ajouterExercice} style={styles.ajout}>
          {/* Recherche */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0, flex: '1 1 320px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <p style={{ ...styles.sectionTitle, margin: 0, flex: 1 }}>Ajouter un exercice</p>
              <button type="button" onClick={() => setShowFullLibrary(true)} style={styles.btnPetit}>
                <Icon name="search" size={14} /> Toute la bibliothèque
              </button>
            </div>
            <div style={styles.recherche}>
              <Icon name="search" size={16} style={{ color: '#6b7280', flexShrink: 0 }} />
              <input id="aj-nom" name="nom" value={form.nom} autoComplete="off"
                onChange={e => { setForm({ ...form, nom: e.target.value, bibliotheque_id: null }); setApercu(null); searchNom(e.target.value) }}
                placeholder="Chercher un exercice (ex. squat)" aria-label="Nom de l'exercice"
                style={styles.rechercheInput} />
            </div>
            {nomSuggestions.length > 0 && (
              <div style={styles.resultats}>
                {nomSuggestions.map(ex => {
                  const choisi = form.bibliotheque_id === ex.id
                  return (
                    <button type="button" key={ex.id} onClick={() => selectFromBiblio(ex)} aria-pressed={choisi}
                      style={{ ...styles.resultat, border: choisi ? '2px solid #333333' : '1px solid #e5e7eb' }}>
                      {ex.image_url
                        ? <img loading="lazy" src={ex.image_url} alt="" style={styles.resultatImg} />
                        : <span aria-hidden="true" style={{ ...styles.resultatImg, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6b7280' }}><Icon name="image" size={20} /></span>}
                      <span style={styles.resultatNom}>{ex.nom}</span>
                    </button>
                  )
                })}
              </div>
            )}
            <p style={{ margin: 0, fontSize: '0.75rem', color: '#6b7280', lineHeight: 1.45 }}>
              Pas dans la liste ? Garde le nom tapé et ajoute-le quand même : il pourra être enregistré dans la bibliothèque.
            </p>
          </div>

          {/* Fiche de l'exercice */}
          <style>{`@media (max-width: 820px){
            .seance-fiche{grid-template-columns:minmax(0,1fr) !important;flex-basis:100% !important;}
            .seance-fiche .ligne-reglages{grid-template-columns:1fr 1fr !important;}
          }`}</style>
          <div className="seance-fiche" style={styles.fiche}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
              {(() => {
                const url = apercu || (form.media_url && !/youtube|youtu\.be/i.test(form.media_url) ? form.media_url : null)
                return url
                  ? <img src={url} alt="" style={styles.ficheGif} />
                  : <div aria-hidden="true" style={{ ...styles.ficheGif, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#6b7280' }}><Icon name="image" size={28} /></div>
              })()}
              {form.bibliotheque_id && (
                <span style={styles.lie}>
                  <Icon name="check" size={14} style={{ color: '#16a34a' }} />
                  Lié à la bibliothèque
                  <button type="button" onClick={() => { setForm(f => ({ ...f, bibliotheque_id: null })); setApercu(null) }} style={{ ...styles.actionBtn, width: 28, height: 28 }} title="Délier" aria-label="Délier de la bibliothèque">
                    <Icon name="x" size={12} />
                  </button>
                </span>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
              <p style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: form.nom.trim() ? '#1a1a1a' : '#6b7280' }}>
                {form.nom.trim() || 'Choisis ou tape un exercice'}
              </p>
              <div className="ligne-reglages" style={{ ...styles.ficheLigne, gridTemplateColumns: '72px repeat(4, minmax(0, 1fr))' }}>
                <div style={styles.champ}>
                  <label style={styles.champLabel} htmlFor="aj-code">Code</label>
                  <input id="aj-code" name="code" value={form.code} onChange={e => setForm({ ...form, code: e.target.value })} placeholder="A1" style={styles.champInput} />
                </div>
                {['series', 'repetitions', 'tempo', 'recuperation'].map(name => (
                  <div key={name} style={styles.champ}>
                    <label style={styles.champLabel} htmlFor={`aj-${name}`}>{{ series: 'Séries', repetitions: 'Reps', tempo: 'Tempo', recuperation: 'Récup' }[name]}</label>
                    <input id={`aj-${name}`} name={name} value={form[name]} onChange={e => setForm({ ...form, [e.target.name]: e.target.value })} style={styles.champInput} />
                  </div>
                ))}
              </div>
              <div className="ligne-reglages" style={{ ...styles.ficheLigne, gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) minmax(0, 2fr)' }}>
                <div style={styles.champ}>
                  <label style={styles.champLabel} htmlFor="aj-intensite">Intensité</label>
                  <select id="aj-intensite" name="type_intensite" value={form.type_intensite} onChange={e => setForm({ ...form, type_intensite: e.target.value })} style={styles.champInput}>
                    <option value="">—</option>
                    <option value="RPE">RPE</option>
                    <option value="RIR">RIR</option>
                    <option value="% 1RM">% 1RM</option>
                    <option value="Vitesse">Vitesse</option>
                    <option value="Libre">Libre</option>
                  </select>
                </div>
                <div style={styles.champ}>
                  <label style={styles.champLabel} htmlFor="aj-valeur">Valeur</label>
                  <input id="aj-valeur" name="valeur_intensite" value={form.valeur_intensite} onChange={e => setForm({ ...form, valeur_intensite: e.target.value })} style={styles.champInput} />
                </div>
                <div style={styles.champ}>
                  <label style={styles.champLabel} htmlFor="aj-media">Lien vidéo ou image (facultatif)</label>
                  <input id="aj-media" name="media_url" value={form.media_url} onChange={e => setForm({ ...form, media_url: e.target.value })} style={styles.champInput} />
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.875rem', flexWrap: 'wrap' }}>
                {!form.bibliotheque_id && (
                  <>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', minHeight: 40 }}>
                      <input type="checkbox" checked={saveToLibrary} onChange={e => setSaveToLibrary(e.target.checked)}
                        style={{ width: 16, height: 16, accentColor: '#333333', cursor: 'pointer' }} />
                      <span style={{ fontSize: '0.85rem', fontWeight: '600', color: '#374151' }}>Enregistrer dans la bibliothèque</span>
                    </label>
                    {saveToLibrary && (
                      <>
                        {libraryImagePreview && <img loading="lazy" src={libraryImagePreview} alt="" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 8, border: '1.5px solid #e5e7eb' }} />}
                        <button type="button" onClick={() => libraryFileRef.current.click()} style={styles.btnPetit}>
                          {libraryImagePreview ? 'Changer la photo' : 'Ajouter une photo (optionnel)'}
                        </button>
                        <input ref={libraryFileRef} type="file" accept="image/*"
                          onChange={e => { const f = e.target.files[0]; if (f) { setLibraryImageFile(f); setLibraryImagePreview(URL.createObjectURL(f)); setApercu(URL.createObjectURL(f)) } }}
                          style={{ display: 'none' }} />
                      </>
                    )}
                  </>
                )}
                <button type="submit" disabled={!form.code.trim() || !form.nom.trim()} title={!form.code.trim() ? 'Indique un code (ex. A1)' : undefined}
                  style={{ ...styles.btnPrimary, marginLeft: 'auto', opacity: !form.code.trim() || !form.nom.trim() ? 0.5 : 1 }}>Ajouter l'exercice</button>
              </div>
            </div>
          </div>
        </form>
      </div>

      {showAIModal && (
        <SeanceAIModal
          defaultMode="seance"
          onClose={() => setShowAIModal(false)}
          onInsert={insertAIExercices}
        />
      )}

      {/* ── Modal GIF WorkoutX — Échauffement ── */}
      {gifEchauffOpen && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.6)', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', padding:'1rem' }}
          onClick={e => { if (e.target === e.currentTarget) setGifEchauffOpen(false) }}>
          <div style={{ background:'white', borderRadius:20, width:'100%', maxWidth:560, maxHeight:'85vh', display:'flex', flexDirection:'column', overflow:'hidden' }}>
            <div style={{ padding:'1rem 1.25rem 0.75rem', borderBottom:'1px solid #f3f4f6', display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <p style={{ fontWeight:800, fontSize:'0.9rem', margin:0 }}>GIF échauffement — WorkoutX</p>
              <button onClick={() => setGifEchauffOpen(false)} style={{ background:'none', border:'none', fontSize:'1rem', cursor:'pointer', color: '#6b7280' }}><Icon name="x" size={14} /></button>
            </div>
            <div style={{ padding:'0.75rem 1.25rem', borderBottom:'1px solid #f3f4f6' }}>
              <div style={{ display:'flex', gap:'0.5rem' }}>
                <input
                  value={gifQuery}
                  onChange={e => setGifQuery(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && doGifEchauffSearch(gifQuery)}
                  placeholder="Nom de l'exercice (FR ou EN)"
                  style={{ flex:1, padding:'0.55rem 0.75rem', border:'1.5px solid #e5e7eb', borderRadius:10, fontSize:'0.85rem', outline:'none' }}
                />
                <button onClick={() => doGifEchauffSearch(gifQuery)} disabled={gifSearching}
                  style={{ ...styles.btnPrimary, padding:'0.55rem 1rem', fontSize:'0.82rem', flexShrink:0 }}>
                  {gifSearching ? '…' : 'Chercher'}
                </button>
              </div>
              {gifTranslated && gifTranslated !== gifQuery && (
                <p style={{ fontSize:'0.75rem', color:'#6b7280', margin:'0.4rem 0 0' }}>
                  Recherche en anglais : <strong style={{ color:'#1a1a1a' }}>{gifTranslated}</strong>
                </p>
              )}
            </div>
            <div style={{ flex:1, overflowY:'auto', padding:'0.75rem 1.25rem' }}>
              {gifSearching && gifResults.length === 0 && <p style={{ textAlign:'center', color: '#6b7280', fontSize:'0.85rem' }}>Recherche en cours…</p>}
              {!gifSearching && gifResults.length === 0 && <p style={{ textAlign:'center', color: '#6b7280', fontSize:'0.85rem' }}>Aucun résultat. Essaie un autre terme (en anglais : "squat", "plank"…)</p>}
              {gifResults.length > 0 && (
                <div style={{ display:'grid', gridTemplateColumns:'repeat(3,1fr)', gap:'0.5rem' }}>
                  {gifResults.map(r => (
                    <button key={r.id} onClick={() => choisirGifEchauff(r)} disabled={gifSearching}
                      style={{ background:'#111', border:'2px solid #333', borderRadius:12, overflow:'hidden', cursor: gifSearching ? 'wait' : 'pointer', padding:0, display:'flex', flexDirection:'column' }}
                      onMouseEnter={e => { if (!gifSearching) e.currentTarget.style.borderColor='#e4f816' }}
                      onMouseLeave={e => { e.currentTarget.style.borderColor='#333' }}>
                      {r._source === 'freedb'
                        ? <img loading="lazy" src={r.imageUrl} alt={r.name} style={{ width:'100%', aspectRatio:'1', objectFit:'cover', display:'block' }} />
                        : <AuthGif url={r.gifUrl} apiKey={wxKey} alt={r.name} style={{ width:'100%', aspectRatio:'1' }} />
                      }
                      <span style={{ color:'white', fontSize:'0.75rem', padding:'0.3rem 0.4rem', textAlign:'center', lineHeight:1.2 }}>{r.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div style={{ padding:'0.6rem 1.25rem 1rem', borderTop:'1px solid #f3f4f6', display:'flex', alignItems:'center', gap:'0.5rem' }}>
              <span style={{ fontSize:'0.75rem', color: '#6b7280', flex:1 }}>GIF par <a href="https://workoutxapp.com" target="_blank" rel="noreferrer" style={{ color:'#b45309' }}>WorkoutX</a></span>
              {!showWxKeyInput ? (
                <button onClick={() => setShowWxKeyInput(true)}
                  style={{ fontSize:'0.75rem', color: wxKey ? '#16a34a' : '#92400e', background: wxKey ? '#f0fdf4' : '#fffbeb', border:`1.5px solid ${wxKey ? '#bbf7d0':'#fde68a'}`, borderRadius:8, padding:'0.3rem 0.6rem', cursor:'pointer' }}>
                  {wxKey ? 'Clé OK' : 'Configurer clé'}
                </button>
              ) : (
                <div style={{ display:'flex', gap:'0.4rem', flex:1 }}>
                  <input value={wxKey} onChange={e => setWxKey(e.target.value)}
                    placeholder="Clé API WorkoutX"
                    style={{ flex:1, padding:'0.35rem 0.6rem', border:'1.5px solid #e5e7eb', borderRadius:8, fontSize:'0.78rem', outline:'none' }} />
                  <button onClick={() => { localStorage.setItem('workoutx_key', wxKey); setShowWxKeyInput(false) }}
                    style={{ ...styles.btnPrimary, fontSize:'0.78rem', padding:'0.35rem 0.75rem' }}>OK</button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Saisie clé si pas encore configurée */}
      {showWxKeyInput && !gifEchauffOpen && (
        <div style={{ position:'fixed', inset:0, background:'rgba(0,0,0,0.5)', zIndex:1000, display:'flex', alignItems:'center', justifyContent:'center', padding:'1rem' }}
          onClick={e => { if (e.target === e.currentTarget) setShowWxKeyInput(false) }}>
          <div style={{ background:'white', borderRadius:16, padding:'1.5rem', width:'100%', maxWidth:360 }}>
            <p style={{ fontWeight:800, marginBottom:'0.75rem' }}>Clé API WorkoutX</p>
            <input value={wxKey} onChange={e => setWxKey(e.target.value)} placeholder="Colle ta clé ici"
              style={{ width:'100%', padding:'0.6rem 0.75rem', border:'1.5px solid #e5e7eb', borderRadius:10, fontSize:'0.88rem', outline:'none', boxSizing:'border-box', marginBottom:'0.75rem' }} />
            <div style={{ display:'flex', gap:'0.5rem' }}>
              <button onClick={() => setShowWxKeyInput(false)} style={styles.btnSecondary}>Annuler</button>
              <button onClick={() => { localStorage.setItem('workoutx_key', wxKey); setShowWxKeyInput(false) }} style={styles.btnPrimary}>Enregistrer</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
// Petite flèche des boutons qui ouvrent/ferment un panneau
function Chevron({ haut, taille = 14 }) {
  return (
    <svg width={taille} height={taille} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={haut ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} />
    </svg>
  )
}

const styles = {
  loading: { minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  page: { padding: '2rem', maxWidth: '100%', overflowX: 'hidden', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  backBtn: { display: 'inline-flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', color: '#6b7280', fontSize: '0.9rem', fontWeight: 600, cursor: 'pointer', padding: '0.5rem 0.5rem 0.5rem 0', marginBottom: '1rem', fontFamily: 'inherit' },
  progLabel: { fontSize: '0.75rem', fontWeight: '700', color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.06em', margin: '0 0 0.25rem' },
  title: { fontSize: '1.5rem', fontWeight: '800', color: '#333333', margin: 0 },
  rpeGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1rem' },
  card: { background: 'white', borderRadius: '16px', padding: '1.25rem 1.5rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' },
  sectionTitle: { fontSize: '0.75rem', fontWeight: '700', color: '#374151', textTransform: 'uppercase', letterSpacing: '0.08em', margin: '0 0 1rem' },
  rpeTable: { borderCollapse: 'collapse', width: '100%' },
  rpeThLabel: { padding: '0.4rem 0.5rem', textAlign: 'left', fontSize: '0.75rem', color: '#6b7280' },
  rpeTh: { padding: '0.4rem 0.5rem', textAlign: 'center', fontSize: '0.8rem', fontWeight: '700', color: '#374151' },
  rpeTdLabel: { padding: '0.4rem 0.75rem 0.4rem 0', fontWeight: '700', fontSize: '0.85rem', color: '#374151', whiteSpace: 'nowrap' },
  rpeTd: { padding: '0.25rem 0.4rem', textAlign: 'center' },
  rpeSem: { textAlign: 'center', fontSize: '0.75rem', fontWeight: 800, color: '#333333' },
  rpeInput: { width: '100%', maxWidth: 56, boxSizing: 'border-box', textAlign: 'center', border: '1.5px solid #e5e7eb', borderRadius: '8px', padding: '0.3rem', fontSize: '0.85rem', outline: 'none' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: '0.85rem' },
  thead: { background: '#f9fafb' },
  th: { padding: '0.6rem 0.75rem', textAlign: 'left', fontSize: '0.75rem', fontWeight: '700', color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', whiteSpace: 'nowrap' },
  tr: { borderBottom: '1px solid #f3f4f6' },
  td: { padding: '0.6rem 0.75rem', color: '#374151' },
  tdCenter: { padding: '0.6rem 0.5rem', textAlign: 'center', color: '#374151' },
  // Cartes de même hauteur sur une ligne ; passent à la ligne sur petit écran
  carteTete: { display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' },
  btnPetit: { display: 'inline-flex', alignItems: 'center', gap: 6, background: 'white', color: '#374151', border: '1.5px solid #e5e7eb', borderRadius: 10, padding: '0.45rem 0.75rem', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' },
  lie: { display: 'inline-flex', alignItems: 'center', gap: 6, background: '#f3f4f6', borderRadius: 10, padding: '0 4px 0 10px', minHeight: 36, fontSize: '0.75rem', fontWeight: 700, color: '#333333', whiteSpace: 'nowrap' },
  ajout: { display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' },
  recherche: { display: 'flex', alignItems: 'center', gap: 8, height: 42, boxSizing: 'border-box', padding: '0 12px', border: '1.5px solid #e5e7eb', borderRadius: 10, background: 'white' },
  rechercheInput: { flex: 1, minWidth: 0, border: 'none', outline: 'none', fontSize: '0.9rem', color: '#1a1a1a', background: 'transparent', fontFamily: 'inherit', height: '100%' },
  resultats: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 },
  resultat: { background: 'white', borderRadius: 10, overflow: 'hidden', padding: 0, display: 'flex', flexDirection: 'column', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' },
  resultatImg: { width: '100%', aspectRatio: '1', objectFit: 'cover', background: '#eef0f2', display: 'block' },
  resultatNom: { padding: '6px 8px', fontSize: '0.75rem', fontWeight: 700, color: '#333333', lineHeight: 1.25, minHeight: 32 },
  fiche: { flex: '1.7 1 560px', minWidth: 0, background: '#fafafa', border: '1px solid #e5e7eb', borderRadius: 12, padding: 14, display: 'grid', gridTemplateColumns: '180px minmax(0, 1fr)', gap: 16, alignItems: 'start' },
  ficheGif: { width: 180, height: 180, borderRadius: 12, objectFit: 'cover', background: '#eef0f2', display: 'block' },
  ficheLigne: { display: 'grid', gap: 10, alignItems: 'end' },
  champ: { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: '1 1 90px' },
  champLabel: { fontSize: '0.75rem', fontWeight: 700, color: '#6b7280' },
  champInput: { width: '100%', boxSizing: 'border-box', padding: '0.6rem 0.75rem', border: '1.5px solid #e5e7eb', borderRadius: 10, fontSize: '0.85rem', color: '#333333', outline: 'none', background: 'white', fontFamily: 'inherit' },
  hautSeance: { display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'stretch', marginBottom: '1rem' },
  tuiles: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12, marginBottom: '1rem' },
  tuile: { background: 'white', borderRadius: 14, boxShadow: '0 1px 3px rgba(0,0,0,0.06)', border: '1.5px solid transparent', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10, textAlign: 'left', cursor: 'pointer', fontFamily: 'inherit', minWidth: 0 },
  tuileTete: { display: 'flex', alignItems: 'center', gap: 8, width: '100%' },
  tuileCompte: { fontSize: '0.75rem', fontWeight: 700, color: '#6b7280', whiteSpace: 'nowrap' },
  tuileChevron: { width: 28, height: 28, borderRadius: 8, border: '1.5px solid #e5e7eb', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#374151', flexShrink: 0 },
  tuilePuces: { display: 'flex', flexWrap: 'wrap', gap: 6 },
  puce: { background: '#f5f6f8', borderRadius: 8, padding: '6px 10px', fontSize: '0.8rem', fontWeight: 600, color: '#333333', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  blocLettre: { position: 'absolute', left: 12, width: 28, transform: 'translateY(-50%)', textAlign: 'center', color: '#e4f816', fontWeight: 800, fontSize: '0.85rem', lineHeight: 1, zIndex: 1, pointerEvents: 'none' },
  blocBarre: { position: 'absolute', left: 12, width: 28, background: '#333333', color: '#e4f816', display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box', fontWeight: 800, fontSize: '0.85rem', lineHeight: 1 },
  actionBtn: { width: 32, height: 32, background: 'none', border: 'none', borderRadius: 8, cursor: 'pointer', color: '#6b7280', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 },
  menu: { position: 'fixed', zIndex: 500, background: 'white', borderRadius: 12, boxShadow: '0 8px 24px rgba(0,0,0,0.14)', border: '1px solid #e5e7eb', minWidth: 260, padding: 4, display: 'flex', flexDirection: 'column' },
  menuItem: { display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', background: 'none', border: 'none', borderRadius: 8, padding: '0.6rem 0.75rem', fontSize: '0.85rem', fontWeight: 600, color: '#374151', cursor: 'pointer', fontFamily: 'inherit' },
  notif: { position: 'fixed', bottom: '1.5rem', left: '50%', transform: 'translateX(-50%)', zIndex: 999, display: 'inline-flex', alignItems: 'center', gap: 8, background: '#333333', color: '#e4f816', padding: '0.65rem 1.25rem', borderRadius: 12, fontSize: '0.85rem', fontWeight: 700, boxShadow: '0 4px 20px rgba(0,0,0,0.25)', whiteSpace: 'nowrap' },
  panCase: { padding: 0, background: '#fafafa' },
  panneau: { padding: '12px 16px 16px', borderTop: '1px solid #e5e7eb', borderBottom: '1px solid #e5e7eb' },
  panTete: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 },
  panTitre: { fontSize: '0.9rem', fontWeight: 700, color: '#333333' },
  panSous: { fontSize: '0.8rem', color: '#6b7280' },
  panActions: { display: 'flex', gap: 8, marginLeft: 8, flexWrap: 'wrap' },
  panAide: { fontSize: '0.75rem', color: '#6b7280', margin: '0 0 8px' },
  panVide: { fontSize: '0.8rem', color: '#6b7280', margin: 0 },
  panBoite: { maxWidth: 560, background: 'white', border: '1px solid #e5e7eb', borderRadius: 10, padding: 8, marginBottom: 8 },
  panLigne: { display: 'flex', alignItems: 'center', gap: 8, background: 'white', border: '1px solid #e5e7eb', borderRadius: 10, padding: '6px 8px 6px 12px' },
  panNum: { fontSize: '0.8rem', fontWeight: 800, color: '#333333', minWidth: 22 },
  panVignette: { width: 32, height: 32, objectFit: 'cover', borderRadius: 6, flexShrink: 0 },
  panLibelle: { padding: '6px 10px', fontSize: '0.75rem', fontWeight: 600, color: '#6b7280', whiteSpace: 'nowrap' },
  menuEtat: { fontSize: '0.75rem', fontWeight: 700, color: '#6b7280', background: '#f3f4f6', borderRadius: 999, padding: '1px 8px' },
  codeTag: { background: '#333333', color: '#e4f816', padding: '0.15rem 0.5rem', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '800' },
  intensiteTag: { background: '#f3f4f6', color: '#374151', padding: '0.15rem 0.5rem', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '600' },
  vignette: { width: 52, height: 52, borderRadius: 10, objectFit: 'cover', background: '#eef0f2', flexShrink: 0, display: 'block' },
  caseInput: { width: 64, height: 42, boxSizing: 'border-box', textAlign: 'center', border: '1px solid #e5e7eb', borderRadius: 8, background: '#ffffff', fontSize: '0.9rem', fontWeight: 700, color: '#1a1a1a', outline: 'none', fontFamily: 'inherit', fontVariantNumeric: 'tabular-nums' },
  chargeInput: { width: '52px', textAlign: 'center', border: '1.5px solid #e5e7eb', borderRadius: '6px', padding: '0.25rem', fontSize: '0.8rem', outline: 'none' },
  cellInput: { padding: '0.25rem 0.4rem', border: '1.5px solid #e5e7eb', borderRadius: '6px', fontSize: '0.8rem', outline: 'none' },
  iconBtnSm: { background: 'white', border: '1.5px solid #e5e7eb', borderRadius: '6px', padding: '0.25rem 0.4rem', cursor: 'pointer', fontSize: '0.8rem' },
  formGrid: { display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' },
  formInput: { padding: '0.6rem 0.75rem', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '0.85rem', color: '#333333', outline: 'none' },
  btnPrimary: { background: '#333333', color: '#e4f816', border: 'none', borderRadius: '10px', padding: '0.65rem 1rem', fontSize: '0.85rem', fontWeight: '700', cursor: 'pointer', whiteSpace: 'nowrap' },
  btnSecondary: { background: 'white', color: '#374151', border: '1.5px solid #e5e7eb', borderRadius: '10px', padding: '0.65rem 1rem', fontSize: '0.85rem', fontWeight: '600', cursor: 'pointer' },
  btnAI: { background: 'white', color: '#374151', border: '1.5px solid #e5e7eb', borderRadius: '10px', padding: '0.45rem 0.875rem', fontSize: '0.82rem', fontWeight: '700', cursor: 'pointer', whiteSpace: 'nowrap' },
  suggDropdown: { position: 'absolute', top: '100%', left: 0, background: 'white', border: '1.5px solid #e5e7eb', borderRadius: '10px', boxShadow: '0 4px 16px rgba(0,0,0,0.1)', zIndex: 100, marginTop: '3px', overflow: 'hidden', minWidth: '200px' },
  suggItem: { padding: '0.45rem 0.75rem', cursor: 'pointer', borderBottom: '1px solid #f3f4f6', fontSize: '0.85rem', color: '#333333', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '0.6rem', background: 'white' },
  suggImg: { width: 32, height: 32, objectFit: 'cover', borderRadius: 6, flexShrink: 0 },
  editField: { display: 'flex', flexDirection: 'column', gap: '0.2rem', minWidth: 80, flex: 1 },
  editLabel: { fontSize: '0.75rem', fontWeight: '700', color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.06em' },
  editInput: { padding: '0.45rem 0.6rem', border: '1.5px solid #e5e7eb', borderRadius: 8, fontSize: '0.85rem', color: '#333', outline: 'none', background: 'white', width: '100%', boxSizing: 'border-box' },
}
