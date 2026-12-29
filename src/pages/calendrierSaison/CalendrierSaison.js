import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { supabase } from '../../supabase'
import { CompetitionTab } from './CompetitionTab'
import { EffectifView } from './EffectifView'
import { GroupesNiveauView } from './GroupesNiveauView'
import { InheritedEventPreview } from './InheritedEventPreview'
import { Leg, Stat } from './Petits'
import { SeanceModal } from './SeanceModal'
import { DayCell } from './DayCell'
import { useAutoRefresh } from '../../hooks/useAutoRefresh'
import { dupliquerBlocs, dupliquerDocuments, loadBlocs, loadBlocsPour } from './blocs'
import { WeekZoomModal } from './WeekZoomModal'
import { COURSE_INTENSITES, COURSE_VOLUMES, CREATE_TYPES, HAS_BLOCS, MATCH_CATEGORIES, STYLE_COLORS, TYPES, addDaysISO, buildMonths, iso, isoWeek, localISO, matchCatColor, seasonStartYear, ymd } from './constants'
import { isLight } from './couleurs'
import { clipLabel, formatPopDate } from './seqHelpers'
import { S } from './styles'
import { toutesLesLignes } from '../../utils/toutesLesLignes'
import { confirmer, informer, prevenir, quitterSaisie } from '../../components/Dialogue'
import { FenetrePeriode } from './Periodes'

const EMPTY_LIST = []
// Mots de l'IA → valeurs de l'appli
const VOLUMES_IA = { 'Peu de course': 'Faible', 'Volume moyen': 'Modéré', 'Gros volume': 'Élevé' }
// Séances d'un même jour : par heure, celles sans heure à la fin
const parHeure = (a, b) => (a.heure || '99').localeCompare(b.heure || '99')
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`

export default function CalendrierSaison({ groupeId = null, embedded = false, openEventId = null, openJour = null }) {
  const [groupes, setGroupes]   = useState([])
  const [groupe, setGroupe]     = useState(null)
  const [startYear, setStartYear] = useState(() => openJour ? seasonStartYear(new Date(openJour + 'T00:00:00')) : seasonStartYear())
  const [evenements, setEvenements] = useState([])
  const [phases, setPhases]     = useState([])
  const [loading, setLoading]   = useState(true)
  const [erreurChargement, setErreurChargement] = useState(false)
  const [montrerSousGroupes, setMontrerSousGroupes] = useState(true)

  // Panneau : { mode:'edit'|'create', evt, form, blocs }
  const [panel, setPanel] = useState(null)
  const [saving, setSaving] = useState(false)

  // Zoom semaine : { startISO, wkNum, days, blocsMap }
  const [weekZoom, setWeekZoom] = useState(null)

  // Aperçu en lecture seule d'un évènement hérité d'un groupe parent : { evt, blocs }
  const [dayPreview, setDayPreview] = useState(null)

  // Menu contextuel sur une séance (clic droit) : { x, y, dateISO, evt }
  const [ctx, setCtx] = useState(null)
  // Bulle de création sur un jour : { x, y, form }
  const [pop, setPop] = useState(null)
  // Presse-papier : { source, blocs }  (source = évènement copié)
  const [clip, setClip] = useState(null)
  // Séances du jour, quand la case n'en montre qu'une : { x, y, dISO, evs, ffr }
  const [listeJour, setListeJour] = useState(null)
  // Collage ou répétition en cours : { fait, total }
  const [collage, setCollage] = useState(null)
  const collageRef = useRef(false)
  const [periode, setPeriode] = useState(null) // phase ou vacances en cours de saisie
  const [calTab, setCalTab] = useState('calendrier') // 'calendrier' | 'effectif' | 'competition'
  const [matchsFFR, setMatchsFFR]         = useState([])
  const [classementFFR, setClassementFFR] = useState([])
  const [syncingFFR, setSyncingFFR]       = useState(false)
  const [lastSyncFFR, setLastSyncFFR]     = useState(null)

  // Glisser-déposer : évènement en cours de déplacement + jour survolé
  const [dragEvt, setDragEvt] = useState(null)
  const [dragOver, setDragOver] = useState(null) // dateISO survolé

  // Sélection multi-jours (glisser)
  const [sel, setSel]           = useState(openJour ? { start: openJour, end: openJour } : null)   // { start: ISO, end: ISO }
  const [selDrag, setSelDrag]   = useState(false)
  const [selMenu, setSelMenu]   = useState(null)   // { x, y }
  const [periodClip, setPeriodClip] = useState(null) // { start, end, events, blocsMap }

  // Panneau IA planification
  const [aiOpen, setAiOpen]       = useState(false)
  const [aiMessages, setAiMessages] = useState([])
  const [aiProposed, setAiProposed] = useState([])
  const [aiLoading, setAiLoading] = useState(false)
  const [aiInput, setAiInput]     = useState('')
  const selRef     = useRef(null)
  selRef.current   = sel
  const lastDateRef = useRef(null) // dernier jour survolé/cliqué (pour coller via clavier)
  const lastEvtRef  = useRef(null) // dernier évènement focusé (pour delete/copier via clavier)
  // ref stable pour le handler clavier (évite re-register à chaque render)
  const kbRef = useRef(null)

  const groupColor = groupe?.couleur || '#333333'
  const months = useMemo(() => buildMonths(startYear), [startYear])
  const seasonStart = iso(startYear, 6, 1)
  const seasonEnd   = iso(startYear + 1, 5, 30)

  // ── Chargement des groupes ──────────────────────────────────────────────────
  useEffect(() => {
    if (groupeId) {
      // mode intégré : un seul groupe
      supabase.from('groupes').select('*').eq('id', groupeId).maybeSingle().then(({ data, error }) => {
        if (data) { setGroupes([data]); setGroupe(data) }
        else { setErreurChargement(!!error); setLoading(false) }
      })
    } else {
      supabase.from('groupes').select('*').order('nom').then(({ data, error }) => {
        setGroupes(data || [])
        if (data?.length) setGroupe(data[0])
        else { setErreurChargement(!!error); setLoading(false) }
      })
    }
  }, [groupeId])

  // ── Chargement saison (évènements + phases) ─────────────────────────────────
  // silent=true : pas de spinner, préserve la position de scroll (utilisé après create/edit/delete)
  // Remonte la chaîne de groupes parents (sous-sous-groupe → sous-groupe → groupe
  // principal…) pour hériter de leurs évènements dans le calendrier.
  // Descend aussi vers les sous-groupes : leurs séances sont montrées à l'équipe.
  async function getFamille(id) {
    // une seule requête (la table des groupes est petite) au lieu d'un aller-retour par niveau
    const { data, error } = await supabase.from('groupes').select('id, parent_id, nom')
    if (error) throw error
    const tous = data || []
    const parents = []
    let pid = tous.find(g => g.id === id)?.parent_id
    while (pid && parents.length < 10) { const p = pid; parents.push(p); pid = tous.find(g => g.id === p)?.parent_id }
    const enfants = {}
    const descendre = pere => tous.filter(g => g.parent_id === pere && !enfants[g.id]).forEach(g => { enfants[g.id] = g.nom; descendre(g.id) })
    descendre(id)
    return { parents, enfants }
  }

  // Évènements d'une période, avec leur origine : du groupe, d'un groupe parent
  // (entraînement commun) ou d'un sous-groupe. Seuls ceux du groupe se modifient ici.
  async function lireEvenements(debut, fin) {
    const { parents, enfants } = await getFamille(groupe.id)
    const { data, error } = await toutesLesLignes(() => supabase.from('groupe_evenements').select('*')
      .in('groupe_id', [groupe.id, ...parents, ...Object.keys(enfants)]).gte('date', debut).lte('date', fin).order('date').order('id'))
    if (error) throw error
    return (data || []).map(e => ({ ...e, _inherited: e.groupe_id !== groupe.id, _sousGroupe: enfants[e.groupe_id] || null }))
  }

  const loadSeq = useRef(0)
  const loadSeason = useCallback(async (silent = false) => {
    if (!groupe) return
    const mine = ++loadSeq.current            // numéro de cette demande
    const scrollY = window.scrollY
    if (!silent) setLoading(true)
    try {
      const [evs, { data: phs }] = await Promise.all([
        lireEvenements(seasonStart, seasonEnd),
        supabase.from('groupe_phases').select('*')
          .eq('groupe_id', groupe.id).order('ordre'),
      ])
      if (mine !== loadSeq.current) return    // le groupe ou la saison a changé entre-temps
      setErreurChargement(false)
      setEvenements(evs)
      setPhases(phs || [])
      if (groupe.monclubhouse_url) {
        const [{ data: ffr }, { data: cls }] = await Promise.all([
          supabase.from('matchs_ffr').select('*').eq('groupe_id', groupe.id).order('date_match'),
          supabase.from('classements_ffr').select('*').eq('groupe_id', groupe.id).order('position'),
        ])
        if (mine !== loadSeq.current) return
        setMatchsFFR(ffr || [])
        setClassementFFR(cls || [])
        if (ffr?.length) setLastSyncFFR(ffr[0].synced_at)
      } else {
        setMatchsFFR([]); setClassementFFR([])
      }
    } catch (e) {
      console.error('[CalendrierSaison] chargement', e)
      if (mine === loadSeq.current && !silent) { setEvenements([]); setErreurChargement(true) }
    } finally {
      if (mine === loadSeq.current) {
        if (!silent) setLoading(false)
        else requestAnimationFrame(() => window.scrollTo(0, scrollY))
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupe, seasonStart, seasonEnd])

  useEffect(() => { loadSeason() }, [loadSeason])
  // Si le cache hors-ligne a servi une version périmée, le service worker prévient
  // dès que la version fraîche arrive : on se met à jour sans actualiser la page.
  useAutoRefresh(() => loadSeason(true))

  // Accès direct à un évènement précis (ex: clic sur "Prochain entraînement"
  // depuis le tableau de bord du groupe) — ouvre son panneau d'édition dès
  // que la saison est chargée. Le ref évite de rouvrir si l'utilisateur
  // referme le panneau ensuite.
  const autoOpenedRef = useRef(null)
  useEffect(() => {
    if (!openEventId || autoOpenedRef.current === openEventId || !evenements.length) return
    const found = evenements.find(e => e.id === openEventId)
    if (found) {
      autoOpenedRef.current = openEventId
      if (found._inherited) loadBlocs(found.id).then(blocs => setDayPreview({ evt: found, blocs }))
      else openEdit(found)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openEventId, evenements])

  // fermer le menu contextuel sur clic ailleurs / touche échap
  useEffect(() => {
    if (!ctx) return
    const close = () => setCtx(null)
    const onKey = e => { if (e.key === 'Escape') setCtx(null) }
    window.addEventListener('click', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [ctx])

  // fermer la bulle de création sur touche échap
  useEffect(() => {
    if (!pop) return
    const onKey = e => { if (e.key === 'Escape') setPop(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pop])

  // fermer la liste du jour sur touche échap
  useEffect(() => {
    if (!listeJour) return
    const onKey = e => { if (e.key === 'Escape') setListeJour(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [listeJour])

  // finaliser la sélection multi-jours au mouseup
  useEffect(() => {
    if (!selDrag) return
    const onUp = e => {
      setSelDrag(false)
      const s = selRef.current
      if (!s) return
      const [start, end] = [s.start, s.end].sort()
      // si 1 seul jour : on garde sel actif (case bleue) mais pas de selMenu flottant
      if (start === end) return
      const x = Math.min(e.clientX, window.innerWidth - 250)
      const y = Math.min(e.clientY + 10, window.innerHeight - 310)
      setSelMenu({ x, y })
    }
    window.addEventListener('mouseup', onUp)
    return () => window.removeEventListener('mouseup', onUp)
  }, [selDrag])

  // fermer le menu de sélection sur Echap
  useEffect(() => {
    if (!selMenu) return
    const onKey = e => { if (e.key === 'Escape') { setSelMenu(null); setSel(null) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [selMenu])

  // ── Raccourcis clavier globaux ───────────────────────────────────────────────
  // Le handler est dans kbRef pour toujours lire les valeurs à jour sans re-register
  // Delete/Backspace : supprimer l'évènement actif
  // Cmd/Ctrl+C       : copier l'évènement actif OU la période sélectionnée
  // Cmd/Ctrl+V       : coller au dernier jour survolé
  useEffect(() => {
    const onKey = e => kbRef.current?.(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])                // inscrit une seule fois, kbRef.current est toujours à jour

  // ── Index par jour (recalculés seulement quand les données changent) ───────
  const evByDay = useMemo(() => {
    // Un jour de match FFR, la carte FFR recouvre la case : son événement « match »
    // (créé automatiquement pour le RPE) n'y est pas ajouté, sinon son texte
    // élargit la colonne du mois et la saison ne tient plus à l'écran.
    const joursFFR = new Set(matchsFFR.map(m => m.date_match).filter(Boolean))
    const out = {}
    for (const e of [...evenements].sort(parHeure)) {
      if (e.type === 'match' && joursFFR.has(e.date)) continue
      if (e._sousGroupe && !montrerSousGroupes) continue
      const [Y, M, D] = e.date.split('-').map(Number)
      ;(out[ymd(Y, M - 1, D)] ||= []).push(e)
    }
    return out
  }, [evenements, matchsFFR, montrerSousGroupes])
  const horsSousGroupes = useMemo(() => evenements.filter(e => !e._sousGroupe), [evenements])
  const matchsList = useMemo(() => horsSousGroupes.filter(e => e.type === 'match'), [horsSousGroupes])
  const nbEntrainements = useMemo(() => horsSousGroupes.filter(e => e.type === 'entrainement').length, [horsSousGroupes])
  // Début de chaque phase ou vacances, affiché dans la colonne du mois
  const bandesParJour = useMemo(() => {
    const out = {}
    phases.forEach(p => { (out[p.date_debut < seasonStart ? seasonStart : p.date_debut] ||= []).push(p) })
    return out
  }, [phases, seasonStart])
  // Matchs du groupe + matchs FFR synchronisés (un seul par date si les deux existent)
  const nbMatchs = useMemo(() => new Set([
    ...matchsList.map(m => m.date),
    ...matchsFFR.filter(m => m.date_match).map(m => m.date_match),
  ]).size, [matchsList, matchsFFR])
  const today = new Date(); const todayKey = ymd(today.getFullYear(), today.getMonth(), today.getDate())
  const ffrByDay = useMemo(() => {
    const out = {}
    for (const m of matchsFFR) {
      if (!m.date_match) continue
      const [Y, M, D] = m.date_match.split('-').map(Number)
      ;(out[ymd(Y, M - 1, D)] ||= []).push(m)
    }
    return out
  }, [matchsFFR])

  // Sync FFR depuis l'Edge Function
  async function syncFFR() {
    if (!groupe?.monclubhouse_url) return
    setSyncingFFR(true)
    try {
      const { data: result, error: fnErr } = await supabase.functions.invoke('sync-ffr', {
        body: { groupe_id: groupe.id },
      })
      if (fnErr) throw fnErr

      // Matchs, classement et évènements du calendrier
      await loadSeason(true)
      const erreurs = result?.results?.[0]?.errors || []
      if (erreurs.length) prevenir('La synchronisation est incomplète.\n\n' + erreurs.join('\n'))
      else informer('Matchs et classement à jour')
    } catch (e) {
      prevenir('La synchronisation avec la FFR a échoué.\n\n' + (e?.message || String(e)))
    }
    setSyncingFFR(false)
  }

  // phase couvrant un mois (pour le ruban + le liseré de colonne)
  const seasonPhases = phases.filter(p => p.type === 'phase')
  const vacances = phases.filter(p => p.type === 'vacances')
  function phaseOfMonth(y, m) {
    // la phase qui occupe le plus de jours du mois
    const jours = {}
    for (let d = 1; d <= new Date(y, m + 1, 0).getDate(); d++) {
      const p = seasonPhases.find(x => x.date_debut <= iso(y, m, d) && iso(y, m, d) <= x.date_fin)
      if (p) jours[p.id] = (jours[p.id] || 0) + 1
    }
    const id = Object.keys(jours).sort((a, b) => jours[b] - jours[a])[0]
    return seasonPhases.find(p => p.id === id) || null
  }
  const enVacances = date => vacances.some(v => v.date_debut <= date && date <= v.date_fin)
  // segments du ruban : regroupe les mois consécutifs de même phase
  const ribbon = []
  months.forEach(M => {
    const p = phaseOfMonth(M.y, M.m)
    const last = ribbon[ribbon.length - 1]
    if (last && last.id === (p?.id || null)) last.span++
    else ribbon.push({ id: p?.id || null, phase: p, label: p?.label || '', couleur: p?.couleur || '#d8dce1', span: 1 })
  })

  // ── Actions panneau ───────────────────────────────────────────────────────────
  function emptyForm(dateISO) {
    return {
      type: 'entrainement', date: dateISO || seasonStart, heure: '', titre: '',
      style: '', adversaire: '', categorie: 'Championnat', domicile: true, journee: '',
      lieu: '', duree_min: '', note: '', themes_seance: '',
    }
  }
  function openCreate(dateISO) {
    // Priorité : date explicite > jour sélectionné dans le calendrier >
    // aujourd'hui (si dans la saison) > début de saison
    const d = dateISO
      || sel?.start
      || (todayISO >= seasonStart && todayISO <= seasonEnd ? todayISO : null)
    const form = emptyForm(d)
    setPanel({ mode: 'create', evt: null, form, initial: form, blocs: [] })
  }
  // ── Zoom semaine ─────────────────────────────────────────────────────────────
  const zoomSeq = useRef(0)
  async function openWeekZoom(dateISO) {
    const mine = ++zoomSeq.current
    const [y, m, d] = dateISO.split('-').map(Number)
    const date = new Date(Date.UTC(y, m - 1, d))
    const dow = (date.getUTCDay() + 6) % 7          // 0 = lundi
    const monday = new Date(date)
    monday.setUTCDate(date.getUTCDate() - dow)

    // Matchs FFR : numéro de journée (quand la FFR met une date à la place, on
    // prend le rang du match dans la saison) et nom de notre équipe (le plus
    // fréquent), pour les cartes de match.
    const ffrTries = [...matchsFFR].filter(m => m.date_match).sort((a, b) => a.date_match.localeCompare(b.date_match))
    const compte = {}
    ffrTries.forEach(m => [m.equipe_dom, m.equipe_ext].forEach(n => { if (n) compte[n] = (compte[n] || 0) + 1 }))
    const notreNom = Object.keys(compte).sort((a, b) => compte[b] - compte[a])[0] || null
    const competition = classementFFR.find(c => c.competition === groupe?.monclubhouse_competition)?.competition_label
      || classementFFR[0]?.competition_label || null

    const lundi = monday.toISOString().slice(0, 10), dimanche = addDaysISO(lundi, 6)
    // Semaine à cheval sur deux saisons, ou hors de la saison affichée : lue en base
    let source = evenements
    if (lundi < seasonStart || dimanche > seasonEnd) {
      try { source = await lireEvenements(lundi, dimanche) }
      catch (e) { console.error('[CalendrierSaison] semaine', e); prevenir('Cette semaine n’a pas pu être chargée.\n\nVérifie ta connexion puis réessaie.'); return }
    }

    const days = []
    for (let i = 0; i < 7; i++) {
      const cur = new Date(monday)
      cur.setUTCDate(monday.getUTCDate() + i)
      const dISO = cur.toISOString().slice(0, 10)
      // Inclure les matchs FFR comme événements (lecture seule)
      const ffrEvs = matchsFFR
        .filter(m => m.date_match === dISO)
        .map(m => ({
          ...m, type: 'ffr_match', date: m.date_match,
          _journee: /^\d+$/.test(String(m.journee || '').trim()) ? String(m.journee).trim() : String(ffrTries.indexOf(m) + 1),
        }))
      // Un match FFR a aussi son événement « match » dans le calendrier (créé
      // automatiquement, pour le RPE) : on n'affiche que la carte FFR ce jour-là.
      const evs = source.filter(e => e.date === dISO && !(ffrEvs.length && e.type === 'match') && (montrerSousGroupes || !e._sousGroupe)).sort(parHeure)
      days.push({ date: dISO, dow: i, events: [...ffrEvs, ...evs] })
    }

    // Charger les blocs de toutes les séances de la semaine
    const blocsMap = await loadBlocsPour(
      days.flatMap(day => day.events.filter(ev => HAS_BLOCS.includes(ev.type)).map(ev => ev.id))
    )

    if (mine !== zoomSeq.current) return   // une autre semaine a été demandée entre-temps
    const numero = jour => { const [a, b, c] = jour.split('-').map(Number); return isoWeek(a, b - 1, c) }
    setWeekZoom({
      startISO: lundi, wkNum: numero(lundi), wkAvant: numero(addDaysISO(lundi, -7)), wkApres: numero(addDaysISO(lundi, 7)),
      days, blocsMap, notreNom, competition,
    })
  }
  function fermerWeekZoom() { zoomSeq.current++; setWeekZoom(null) }
  // Une séance modifiée depuis le détail de semaine : la semaine se remet à jour
  useEffect(() => {
    if (weekZoom && !panel) openWeekZoom(weekZoom.startISO)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [evenements, matchsFFR, panel])

  async function navigateWeekZoom(delta) {
    if (!weekZoom) return
    await openWeekZoom(addDaysISO(weekZoom.startISO, delta * 7))
  }
  async function openEdit(e) {
    let blocs = []
    if (HAS_BLOCS.includes(e.type)) blocs = await loadBlocs(e.id)
    const form = {
        type: e.type, date: e.date, heure: e.heure || '', titre: e.titre || '',
        style: e.style || '', adversaire: e.adversaire || '', categorie: e.categorie || 'Championnat',
        domicile: e.domicile ?? true, journee: e.journee || '',
        lieu: e.lieu || '', duree_min: e.duree_min || '', note: e.note || '',
        themes_seance: e.themes_seance || '',
    }
    setPanel({ mode: 'edit', evt: e, form, initial: form, blocs })
  }
  function closePanel() { setPanel(null) }
  const formModifie = () => JSON.stringify(panel?.form) !== JSON.stringify(panel?.initial)
  function quitterPanel() { document.activeElement?.blur?.(); quitterSaisie(formModifie(), closePanel) }

  // ── IA Planification ─────────────────────────────────────────────────────────
  async function sendToAI() {
    if (!aiInput.trim() || aiLoading || !groupe) return
    const userMsg = { role: 'user', content: aiInput.trim() }
    const newMessages = [...aiMessages, userMsg]
    setAiMessages(newMessages)
    setAiInput('')
    setAiLoading(true)
    const today = new Date()
    const cutoff = new Date(today); cutoff.setDate(today.getDate() - 28)
    const cutoffISO = localISO(cutoff)
    const context = {
      groupe: { nom: groupe.nom },
      phases: seasonPhases.map(p => ({ label: p.label, debut: p.date_debut, fin: p.date_fin })),
      recentEvents: evenements
        .filter(e => !e._sousGroupe && e.date >= cutoffISO && e.date <= localISO(today))
        .map(e => ({ date: e.date, type: e.type, titre: [e.style, e.titre].filter(Boolean).join(' '), charge: e.charge })),
      currentDate: localISO(today),
    }
    try {
      const { data: { session } } = await supabase.auth.getSession()
      const res = await fetch(
        `${process.env.REACT_APP_SUPABASE_URL}/functions/v1/calendar-ai`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
          body: JSON.stringify({ messages: newMessages, context }),
        }
      )
      const data = await res.json()
      if (data.ok) {
        setAiMessages(prev => [...prev, { role: 'assistant', content: data.texte }])
        if (data.evenements?.length > 0) setAiProposed(data.evenements)
      } else {
        setAiMessages(prev => [...prev, { role: 'assistant', content: `Erreur : ${data.error}` }])
      }
    } catch {
      setAiMessages(prev => [...prev, { role: 'assistant', content: 'Erreur de connexion.' }])
    }
    setAiLoading(false)
  }

  async function confirmAI() {
    if (!aiProposed.length || !groupe) return
    setAiLoading(true)
    const echecs = []
    for (const ev of aiProposed) {
      const isMatch = ev.type === 'match'
      const payload = {
        groupe_id: groupe.id, date: ev.date, type: ev.type || 'entrainement',
        heure: ev.heure || null, titre: ev.titre || null, lieu: ev.lieu || null,
        duree_min: ev.duree_min ? Number(ev.duree_min) : null,
        charge: null, note: [ev.charge && `Charge ${ev.charge.toLowerCase()}`, ev.note].filter(Boolean).join('. ') || null,
        style: null, themes_seance: ev.themes_seance || null,
        adversaire: isMatch ? (ev.adversaire || null) : null,
        categorie: isMatch ? (ev.categorie || 'Championnat') : null,
        domicile: isMatch ? (ev.domicile ?? true) : null,
        journee: isMatch ? (ev.journee || null) : null,
      }
      const { data: newEvt, error } = await supabase.from('groupe_evenements').insert([payload]).select('id').single()
      if (error) { echecs.push(ev); continue }
      if (ev.contact_intensite != null || ev.course_volume || ev.course_intensite) {
        const { error: errBloc } = await supabase.from('groupe_seance_blocs').insert([{
          evenement_id: newEvt.id, nom: 'Séance', duree: ev.duree_min ? String(ev.duree_min) : '', ordre: 1,
          contact_intensite: ev.contact_intensite ?? null,
          course_volume: VOLUMES_IA[ev.course_volume] || (COURSE_VOLUMES.includes(ev.course_volume) ? ev.course_volume : null),
          course_intensite: COURSE_INTENSITES.includes(ev.course_intensite) ? ev.course_intensite : null,
        }])
        if (errBloc) prevenir(`La séance du ${formatPopDate(ev.date)} est créée, mais sans son intensité.`)
      }
    }
    await loadSeason(true)
    // celles qui ont échoué restent proposées, pour réessayer
    const nb = aiProposed.length - echecs.length
    setAiProposed(echecs)
    setAiMessages(prev => [...prev, { role: 'assistant', content: `${pluriel(nb, 'séance')} ${nb > 1 ? 'créées' : 'créée'} sur le calendrier.${echecs.length ? ` ${pluriel(echecs.length, 'séance')} en échec : réessaie avec le bouton ci-dessous.` : ''}` }])
    setAiLoading(false)
  }
  const setForm = patch => setPanel(p => ({ ...p, form: { ...p.form, ...patch } }))

  function buildPayload(f) {
    const isMatch = f.type === 'match'
    return {
      groupe_id: groupe.id, date: f.date, heure: f.heure || null, type: f.type,
      titre: f.titre || null, lieu: f.lieu || null,
      duree_min: f.duree_min ? Number(f.duree_min) : null, charge: null, note: f.note || null,
      style:          f.type === 'entrainement' ? (f.style || null) : null,
      themes_seance:  f.type === 'entrainement' ? (f.themes_seance || null) : null,
      adversaire: isMatch ? (f.adversaire || null) : null,
      categorie:  isMatch ? (f.categorie || null) : null,
      domicile:   isMatch ? !!f.domicile : null,
      journee:    isMatch ? (f.journee || null) : null,
    }
  }

  // Séance déjà notée que l'on change de jour : les notes suivent, on prévient.
  async function confirmerDeplacement(evt, date) {
    const { count } = await supabase.from('groupe_seance_rpe').select('id', { count: 'exact', head: true }).eq('evenement_id', evt.id)
    return !count || confirmer(`Cette séance a déjà été notée par les joueurs. La déplacer au ${formatPopDate(date)} ?\n\n${count > 1 ? `Les ${count} notes RPE seront déplacées` : 'La note RPE sera déplacée'} avec elle.`, { action: 'Déplacer' })
  }

  async function saveEvent() {
    if (!panel || !groupe || saving) return
    if (!panel.form.date) { prevenir('Choisis une date pour cet évènement.'); return }
    if (panel.form.repeter && panel.form.repeter <= panel.form.date) { prevenir('La date de fin de répétition doit être après la séance.'); return }
    if (panel.mode === 'edit' && panel.form.date !== panel.evt.date && !await confirmerDeplacement(panel.evt, panel.form.date)) return
    setSaving(true)
    const payload = buildPayload(panel.form)
    const creation = panel.mode === 'create'
    const { data, error } = creation
      ? await supabase.from('groupe_evenements').insert([payload]).select('*').single()
      : await supabase.from('groupe_evenements').update(payload).eq('id', panel.evt.id).select('*').single()
    setSaving(false)
    if (error) { prevenir('Rien n’a été enregistré.\n\n' + error.message); return }
    // Affichage immédiat, puis relecture en fond
    setEvenements(prev => creation ? [...prev, data] : prev.map(e => e.id === data.id ? { ...e, ...data } : e))
    const { repeter: jusqu, ...form } = panel.form
    if (creation && HAS_BLOCS.includes(data.type)) {
      // La fenêtre reste ouverte pour ajouter le déroulé
      setPanel({ mode: 'edit', evt: data, form, initial: form, blocs: [] })
      if (!jusqu) informer('Séance créée : ajoute ses blocs')
    } else closePanel()
    if (creation && jusqu) await repeter(data, [], jusqu)
    else loadSeason(true)
  }
  // ── Répéter chaque semaine, à la même heure, hors vacances ──────────────────
  async function repeter(evt, blocs, jusqu) {
    const dates = []
    for (let d = addDaysISO(evt.date, 7); d <= jusqu && dates.length < 60; d = addDaysISO(d, 7)) if (!enVacances(d)) dates.push(d)
    if (!dates.length) { prevenir('Aucune date à créer jusque-là.'); return }
    await coller(dates.map(date => ({ source: evt, blocs, date })), 'créée')
  }
  // Les notes RPE des joueurs disparaissent avec la séance : on l'annonce.
  async function avertissementNotes(ids) {
    const { data, error } = await toutesLesLignes(() => supabase.from('groupe_seance_rpe').select('id, evenement_id').in('evenement_id', ids).order('id'))
    if (error || !navigator.onLine) return "\n\nAttention : impossible de vérifier si des joueurs ont déjà noté. Leurs notes seraient effacées aussi."
    if (!data.length) return ''
    const n = new Set(data.map(r => r.evenement_id)).size
    return `\n\nAttention : ${ids.length === 1 ? 'cette séance a déjà été notée' : `${n} ${n > 1 ? 'séances ont déjà été notées' : 'séance a déjà été notée'}`} par les joueurs. ${data.length} note${data.length > 1 ? 's' : ''} RPE ${data.length > 1 ? 'seront effacées' : 'sera effacée'} définitivement.`
  }
  async function supprimer(evt) {
    const sync = evt.type === 'match' && matchsFFR.some(m => m.date_match === evt.date)
      ? '\n\nCe match vient de la FFR : il reviendra à la prochaine synchronisation.' : ''
    if (!await confirmer(`Supprimer « ${clipLabel(evt)} » du ${formatPopDate(evt.date)} ?${sync}${await avertissementNotes([evt.id])}`, { action: 'Supprimer', danger: true })) return false
    const { error } = await supabase.from('groupe_evenements').delete().eq('id', evt.id)
    if (error) { prevenir('La suppression a échoué.\n\n' + error.message); return false }
    setEvenements(prev => prev.filter(e => e.id !== evt.id))
    loadSeason(true)
    return true
  }
  async function deleteEvent() {
    if (panel?.evt && await supprimer(panel.evt)) closePanel()
  }

  // ── Copier / coller ─────────────────────────────────────────────────────────
  // La dernière copie remplace la précédente, séance ou période.
  async function copyEvent(e) {
    setCtx(null)
    const blocs = HAS_BLOCS.includes(e.type) ? await loadBlocs(e.id) : []
    setPeriodClip(null)
    setClip({ source: e, blocs })
    informer(`« ${clipLabel(e)} » copié`)
  }
  // Crée les séances une par une (déroulé, réglages de niveau et documents
  // compris) ; un seul collage à la fois.
  async function coller(lignes, verbe = 'collée') {
    if (collageRef.current) { informer('Un collage est déjà en cours'); return }
    collageRef.current = true
    const echecs = [], incompletes = []
    try {
      for (let i = 0; i < lignes.length; i++) {
        setCollage({ fait: i, total: lignes.length })
        const { source: s, blocs, date } = lignes[i]
        const { data, error } = await supabase.from('groupe_evenements').insert([{
          groupe_id: groupe.id, date, heure: s.heure || null, type: s.type,
          titre: s.titre || null, lieu: s.lieu || null, duree_min: s.duree_min || null,
          charge: s.charge || null, note: s.note || null, style: s.style || null,
          themes_seance: s.themes_seance || null,
          adversaire: s.adversaire || null, categorie: s.categorie || null,
          domicile: s.domicile, journee: s.journee || null,
        }]).select('id').single()
        const libelle = `${clipLabel(s)} du ${formatPopDate(date)}`
        if (error || !data) { echecs.push(libelle); continue }
        const deroule = await dupliquerBlocs(data.id, blocs)
        const documents = await dupliquerDocuments(s.id, data.id)
        if (!deroule || !documents) incompletes.push(libelle)
      }
    } catch (e) { console.error('[coller]', e); echecs.push(e.message || 'connexion perdue') }
    collageRef.current = false
    setCollage(null)
    await loadSeason(true)
    const nb = lignes.length - echecs.length
    if (echecs.length || incompletes.length) prevenir([
      `${pluriel(nb, 'séance')} sur ${lignes.length} ${nb > 1 ? verbe + 's' : verbe}.`,
      echecs.length && 'Pas créées :\n' + echecs.join('\n'),
      incompletes.length && 'Créées sans tout leur contenu, à vérifier :\n' + incompletes.join('\n'),
    ].filter(Boolean).join('\n\n'))
    else informer(`${pluriel(nb, 'séance')} ${nb > 1 ? verbe + 's' : verbe}`)
  }
  async function pasteEvent(dateISO) {
    setCtx(null)
    if (clip && groupe) await coller([{ ...clip, date: dateISO }])
  }

  // ── Blocs / exercices (édition d'une séance existante) ──────────────────────
  // Le déroulé s'enregistre au fil de la saisie. Si une écriture échoue, un
  // bandeau le dit dans la fenêtre et propose de relire ce qui est vraiment en base.
  async function ecrire(requete) {
    const { data, error } = await requete
    if (error) {
      console.error('[déroulé]', error.message)
      setPanel(p => p ? { ...p, erreur: true } : p)
    }
    return error ? null : (data ?? true)
  }
  async function relireBlocs() {
    if (!panel?.evt) return
    const blocs = await loadBlocs(panel.evt.id)
    setPanel(p => p ? { ...p, blocs, erreur: false } : p)
  }
  const etatBlocs = f => setPanel(p => p ? { ...p, blocs: f(p.blocs) } : p)
  async function addBloc(champs = {}) {
    if (!panel?.evt) { prevenir('Crée d’abord la séance pour lui ajouter un déroulé.'); return }
    const bloc = {
      id: crypto.randomUUID(), evenement_id: panel.evt.id, nom: 'Nouveau bloc', duree: '',
      ordre: Math.max(0, ...(panel.blocs.map(b => b.ordre || 0))) + 1, ...champs,
    }
    etatBlocs(bs => [...bs, { ...bloc, exos: [], sequences: [] }])
    await ecrire(supabase.from('groupe_seance_blocs').insert([bloc]))
  }
  // local : change seulement l'écran, pendant la frappe
  async function updateBloc(id, patch, { local = false } = {}) {
    etatBlocs(bs => bs.map(b => b.id === id ? { ...b, ...patch } : b))
    if (!local) await ecrire(supabase.from('groupe_seance_blocs').update(patch).eq('id', id))
  }
  async function deleteBloc(id) {
    const b = panel.blocs.find(x => x.id === id)
    const contenu = [b?.exos?.length && pluriel(b.exos.length, 'exercice'), b?.sequences?.length && pluriel(b.sequences.length, 'séquence')].filter(Boolean).join(' et ')
    if ((contenu || (b?.nom && b.nom !== 'Nouveau bloc')) && !await confirmer(`Supprimer le bloc « ${b.nom || 'sans nom'} » ?${contenu ? `\n\nAvec ${contenu}.` : ''}`, { action: 'Supprimer', danger: true })) return
    etatBlocs(bs => bs.filter(x => x.id !== id))
    await ecrire(supabase.from('groupe_seance_blocs').delete().eq('id', id))
  }
  // ── State helpers séquences ────────────────────────────────────────────────
  function setBlocSeqs(blocId, seqsOrUpdater) {
    setPanel(p => p ? {
      ...p,
      blocs: p.blocs.map(b => b.id === blocId ? {
        ...b,
        sequences: typeof seqsOrUpdater === 'function' ? seqsOrUpdater(b.sequences || []) : seqsOrUpdater
      } : b)
    } : p)
  }
  function removeSeqFromState(blocId, seqId) {
    setPanel(p => p ? {
      ...p,
      blocs: p.blocs.map(b => b.id === blocId
        ? { ...b, sequences: (b.sequences || []).filter(s => s.id !== seqId) }
        : b)
    } : p)
  }
  function addSeqToState(blocId, seq) {
    setPanel(p => p ? {
      ...p,
      blocs: p.blocs.map(b => b.id === blocId
        ? { ...b, sequences: [...(b.sequences || []), seq].sort((a, z) => a.ordre - z.ordre) }
        : b)
    } : p)
  }
  function patchSeqInState(seqId, patch) {
    setPanel(p => p ? {
      ...p,
      blocs: p.blocs.map(b => ({
        ...b,
        sequences: (b.sequences || []).map(s => s.id === seqId ? { ...s, ...patch } : s)
      }))
    } : p)
  }
  // Ajoute une séquence juste avant un inter_bloc (insertion au milieu)
  async function addSeqBeforeInterBloc(blocId, type, interBlocId) {
    const bloc = (panel.blocs || []).find(b => b.id === blocId)
    const seqs = (bloc?.sequences || []).slice().sort((a, b) => a.ordre - b.ordre)
    const interSeq = seqs.find(s => s.id === interBlocId)
    if (!interSeq) return
    const toShift = seqs.filter(s => s.ordre >= interSeq.ordre)
    // Décaler en local immédiatement
    const shifted = seqs.map(s => toShift.find(t => t.id === s.id) ? { ...s, ordre: s.ordre + 1 } : s)
    const newSeq = { id: crypto.randomUUID(), bloc_id: blocId, type, theme: type === 'jeu' ? '' : 'Récup.', duree_sec: type === 'jeu' ? 90 : 35, ordre: interSeq.ordre }
    setBlocSeqs(blocId, [...shifted, newSeq].sort((a, z) => a.ordre - z.ordre))
    await Promise.all(toShift.map(s => ecrire(supabase.from('groupe_seance_sequences').update({ ordre: s.ordre + 1 }).eq('id', s.id))))
    await ecrire(supabase.from('groupe_seance_sequences').insert(newSeq))
  }
  async function addExo(blocId) {
    const bloc = panel.blocs.find(b => b.id === blocId)
    const exo = { id: crypto.randomUUID(), bloc_id: blocId, nom: '', prescription: '', detail: '', ordre: Math.max(0, ...bloc.exos.map(x => x.ordre || 0)) + 1 }
    etatBlocs(bs => bs.map(b => b.id === blocId ? { ...b, exos: [...b.exos, exo] } : b))
    await ecrire(supabase.from('groupe_seance_exercices').insert([exo]))
  }
  async function updateExo(blocId, id, patch) {
    etatBlocs(bs => bs.map(b => b.id === blocId ? { ...b, exos: b.exos.map(x => x.id === id ? { ...x, ...patch } : x) } : b))
    await ecrire(supabase.from('groupe_seance_exercices').update(patch).eq('id', id))
  }
  async function deleteExo(blocId, id) {
    const exo = panel.blocs.find(b => b.id === blocId)?.exos.find(x => x.id === id)
    if (exo?.nom && !await confirmer(`Supprimer « ${exo.nom} » ?`, { action: 'Supprimer', danger: true })) return
    etatBlocs(bs => bs.map(b => b.id === blocId ? { ...b, exos: b.exos.filter(x => x.id !== id) } : b))
    await ecrire(supabase.from('groupe_seance_exercices').delete().eq('id', id))
  }

  // ── Sélection multi-jours ────────────────────────────────────────────────────
  const selMin = sel ? [sel.start, sel.end].sort()[0] : null
  const selMax = sel ? [sel.start, sel.end].sort()[1] : null
  function inSel(dISO) { return !!selMin && dISO >= selMin && dISO <= selMax }

  function onDayMouseDown(e, dISO) {
    if (e.button !== 0 || dragEvt) return
    e.preventDefault()
    lastDateRef.current = dISO
    lastEvtRef.current = null   // on clique sur la grille → on désélectionne tout évènement ciblé
    setSel({ start: dISO, end: dISO })
    setSelDrag(true)
    setSelMenu(null); setPop(null); setCtx(null)
  }
  function onDayMouseEnter(dISO) {
    lastDateRef.current = dISO
    if (!selDrag) return
    setSel(prev => prev ? { ...prev, end: dISO } : null)
  }

  // Évènements de la période que l'on peut copier ou supprimer : jamais ceux d'un
  // autre groupe (une sélection depuis un sous-groupe supprimerait l'entraînement
  // de tout le monde), ni les matchs cachés sous une carte FFR.
  function evenementsDe(debut, fin) {
    return evenements.filter(ev => ev.date >= debut && ev.date <= fin && !ev._inherited
      && !(ev.type === 'match' && matchsFFR.some(m => m.date_match === ev.date))).sort((a, b) => a.date.localeCompare(b.date) || parHeure(a, b))
  }

  async function deleteEventsInSel() {
    const s = selRef.current
    if (!s || !groupe) return
    setSelMenu(null)
    const [start, end] = [s.start, s.end].sort()
    const toDelete = evenementsDe(start, end)
    if (!toDelete.length) { informer('Aucun évènement à supprimer sur ces jours'); return }
    if (!await confirmer(`Supprimer ${pluriel(toDelete.length, 'évènement')} (du ${formatPopDate(start)} au ${formatPopDate(end)}) ?${await avertissementNotes(toDelete.map(ev => ev.id))}`, { action: 'Supprimer', danger: true })) return
    const { error } = await supabase.from('groupe_evenements').delete().in('id', toDelete.map(ev => ev.id))
    if (error) { prevenir('La suppression a échoué.\n\n' + error.message); return }
    setSel(null)
    await loadSeason(true)
  }

  async function copyPeriod() {
    if (!sel || !groupe) return
    const [s, e] = [sel.start, sel.end].sort()
    setSelMenu(null)
    const events = evenementsDe(s, e)
    if (!events.length) { informer('Aucun évènement à copier sur ces jours'); return }
    const blocsMap = await loadBlocsPour(events.filter(ev => HAS_BLOCS.includes(ev.type)).map(ev => ev.id))
    setClip(null)
    setPeriodClip({ start: s, end: e, events, blocsMap })
    setSel(null)
    informer(`${pluriel(events.length, 'évènement')} ${events.length > 1 ? 'copiés' : 'copié'}`)
  }

  async function pastePeriod(newStartISO) {
    if (!periodClip || !groupe || collageRef.current) return
    setPop(null); setCtx(null)
    const decalage = Math.round((new Date(newStartISO + 'T00:00:00') - new Date(periodClip.start + 'T00:00:00')) / 86400000)
    const lignes = periodClip.events.map(source => ({ source, blocs: periodClip.blocsMap[source.id], date: addDaysISO(source.date, decalage) }))
    const deja = evenementsDe(newStartISO, addDaysISO(periodClip.end, decalage)).length
    if (deja && !await confirmer(`Il y a déjà ${pluriel(deja, 'évènement')} sur ces jours. Coller quand même ?\n\nRien ne sera remplacé : ${pluriel(lignes.length, 'évènement')} en plus.`, { action: 'Coller' })) return
    await coller(lignes)
  }

  // ── Glisser-déposer : déplacer un évènement vers un autre jour ───────────────
  async function moveEvent(evt, newDateISO) {
    if (!evt || evt.date === newDateISO || !await confirmerDeplacement(evt, newDateISO)) return
    // maj optimiste
    setEvenements(prev => prev.map(e => e.id === evt.id ? { ...e, date: newDateISO } : e))
    const { error } = await supabase.from('groupe_evenements').update({ date: newDateISO }).eq('id', evt.id)
    if (error) { prevenir('La séance n’a pas été déplacée.\n\n' + error.message); loadSeason(true) }
  }

  // ── Menu contextuel sur une séance (clic droit) ─────────────────────────────
  function openCtx(e, dateISO, evt) {
    e.preventDefault()
    e.stopPropagation()
    lastDateRef.current = dateISO
    if (evt) lastEvtRef.current = evt
    setPop(null)
    setCtx({ x: e.clientX, y: e.clientY, dateISO, evt: evt || null })
  }

  // ── Bulle de création sur un jour (double-clic ou clic droit) ────────────────
  function openPop(e, dateISO) {
    e.preventDefault()
    e.stopPropagation()
    setCtx(null)
    const PW = 272, PH = 330
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - PW - 12))
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - PH - 12))
    setPop({ x, y, form: emptyForm(dateISO) })
  }
  const setPopForm = patch => setPop(p => ({ ...p, form: { ...p.form, ...patch } }))

  async function quickSave(openDetails) {
    if (!pop || !groupe) return
    setSaving(true)
    const { data, error } = await supabase.from('groupe_evenements').insert([buildPayload(pop.form)]).select('*').single()
    setSaving(false)
    if (error) { prevenir('La séance n’a pas été créée.\n\n' + error.message); return }
    setPop(null)
    // Affichage immédiat (optimiste), puis resync en fond sans bloquer l'écran
    if (data) setEvenements(prev => [...prev, data])
    loadSeason(true)
    if (openDetails && data) openEdit(data)
  }

  // ── Actions de la grille, regroupées dans un objet stable ───────────────────
  // (les cases sont mémoïsées : elles ne doivent pas changer à chaque rendu)
  const act = useRef({})
  act.current = {
    weekZoom: dISO => openWeekZoom(dISO),
    dayMouseDown: onDayMouseDown,
    dayMouseEnter: onDayMouseEnter,
    dayDoubleClick: (e, dISO) => { setSel(null); if (!selMenu) openPop(e, dISO) },
    dayContext: (e, dISO) => {
      e.preventDefault(); e.stopPropagation()
      if (selDrag) return
      setSel(null)  // efface la sélection avant d'ouvrir la bulle
      lastDateRef.current = dISO
      openPop(e, dISO)
    },
    evtContext: (ev, e) => openCtx(ev, e.date, e),
    evtClick: async e => {
      if (e._inherited) { const blocs = await loadBlocs(e.id); setDayPreview({ evt: e, blocs }) }
      else { lastEvtRef.current = e; openEdit(e) }
    },
    listeJour: (ev, dISO, evs, ffr) => {
      const x = Math.min(ev.clientX, window.innerWidth - 270), y = Math.min(ev.clientY, window.innerHeight - 60 - 46 * (evs.length + ffr.length))
      setListeJour({ x, y, dISO, evs, ffr })
    },
    periode: p => setPeriode(p),
    evtMouseDown: (ev, e) => { ev.stopPropagation(); lastEvtRef.current = e; lastDateRef.current = e.date },
    dragStart: e => setDragEvt(e),
    dragEnd: () => { setDragEvt(null); setDragOver(null) },
    dragOver: dISO => setDragOver(prev => prev === dISO ? prev : dISO),
    drop: dISO => { if (dragEvtRef.current) moveEvent(dragEvtRef.current, dISO); setDragEvt(null); setDragOver(null) },
  }
  const dragEvtRef = useRef(null)
  dragEvtRef.current = dragEvt
  const h = useMemo(() => {
    const out = {}
    for (const k of ['weekZoom', 'dayMouseDown', 'dayMouseEnter', 'dayDoubleClick', 'dayContext', 'evtContext', 'evtClick', 'listeJour', 'periode', 'evtMouseDown', 'dragStart', 'dragEnd', 'dragOver', 'drop']) {
      out[k] = (...args) => act.current[k](...args)
    }
    return out
  }, [])

  // Aller au mois en cours (à l'ouverture et via le bouton « Aujourd'hui »)
  const gridRef = useRef(null)
  function scrollToToday(smooth = false) {
    const wrap = gridRef.current
    if (!wrap) return
    const cible = !smooth && openJour ? new Date(openJour + 'T00:00:00') : today
    const col = wrap.querySelector(`[data-mcol="${cible.getFullYear()}-${cible.getMonth()}"]`)
    if (col) wrap.scrollTo({ left: Math.max(0, col.offsetLeft), behavior: smooth ? 'smooth' : 'auto' })
  }
  useEffect(() => { if (!loading && calTab === 'calendrier') scrollToToday() }, [loading, groupe?.id, startYear, calTab]) // eslint-disable-line react-hooks/exhaustive-deps

  const seasonOpts = [seasonStartYear() - 1, seasonStartYear(), seasonStartYear() + 1]
  const pageStyle = embedded ? S.pageEmbed : S.page
  const todayISO = localISO(today)

  // Handler clavier mis à jour à chaque render (lu via kbRef)
  kbRef.current = (e) => {
    const isMac = /Mac|iPhone|iPod|iPad/.test(navigator.platform)
    const isCmd = isMac ? e.metaKey : e.ctrlKey
    const tag = (e.target?.tagName || '').toLowerCase()
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return
    // une fenêtre est ouverte, ou un autre onglet : pas de raccourcis du calendrier
    if (panel || weekZoom || aiOpen || dayPreview || pop || listeJour || periode || calTab !== 'calendrier') return
    if (isCmd && window.getSelection()?.toString()) return // copie normale d'un texte sélectionné

    // Delete / Backspace → supprimer l'évènement ciblé OU les évènements de la sélection
    if (e.key === 'Delete' || e.key === 'Backspace') {
      const evt = lastEvtRef.current
      if (evt) { supprimer(evt); lastEvtRef.current = null }
      else if (selRef.current) { deleteEventsInSel() }
      return
    }
    // Cmd+C → copier
    if (isCmd && e.key === 'c') {
      const evt = lastEvtRef.current
      if (evt) { copyEvent(evt); e.preventDefault() }
      else if (selRef.current) { copyPeriod(); e.preventDefault() }
    }
    // Cmd+V → coller
    if (isCmd && e.key === 'v') {
      const date = lastDateRef.current
      if (!date) return
      if (clip) { pasteEvent(date); e.preventDefault() }
      else if (periodClip) { pastePeriod(date); e.preventDefault() }
    }
  }

  const btnColor = isLight(groupColor) ? '#1a1a1a' : '#ffffff'

  return (
    <div style={pageStyle}>
      {/* ── Bande identité club ── */}
      {groupe && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 10,
          background: groupColor,
          borderRadius: 10,
          padding: '8px 14px',
          marginBottom: 12,
        }}>
          {groupe.couleur_secondaire && (
            <span style={{ width: 12, height: 12, borderRadius: 3, background: groupe.couleur_secondaire, flexShrink: 0, border: '1.5px solid rgba(255,255,255,0.3)' }} />
          )}
          <span style={{ fontWeight: 900, fontSize: '0.85rem', color: btnColor, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
            {groupe.nom}
          </span>
          <span style={{ fontSize: '0.75rem', color: btnColor, opacity: 0.6, marginLeft: 2 }}>
            · Saison {startYear} / {startYear + 1}
          </span>
        </div>
      )}

      {/* ── Onglets Calendrier / Compétition — Effectif et Groupes de niveau
           vivent maintenant sur le tableau de bord du groupe (embedded),
           mais restent ici sur la page calendrier autonome. ── */}
      <div style={{ display:'flex', gap:8, marginBottom:16 }}>
        {[
          ['calendrier','Calendrier'],
          ...(embedded ? [] : [['effectif','Effectif'], ['niveau','Groupes de niveau']]),
          ...(groupe?.monclubhouse_url ? [['competition','Compétition']] : []),
        ].map(([v,l]) => (
          <button key={v} onClick={() => setCalTab(v)}
            style={{ padding:'7px 18px', borderRadius:20, border:'none', fontWeight:700, fontSize:'0.8rem',
              background: calTab===v ? groupColor : '#e5e7eb',
              color: calTab===v ? (isLight(groupColor)?'#1a1a1a':'#fff') : '#6b7280',
              cursor:'pointer' }}>
            {l}
          </button>
        ))}
      </div>

      {/* ── Barre d'actions ── */}
      <div style={S.toolbar}>
        {!embedded && <h1 style={{ ...S.h1, border: `1.5px solid ${groupColor}`, paddingLeft: 10 }}>Calendrier saison</h1>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginLeft: embedded ? 0 : 'auto' }}>
          {!groupeId && (
            <div style={{ ...S.groupSel, borderColor: `color-mix(in srgb, ${groupColor} 40%, #e6e8ec)` }}>
              <span style={{ width: 11, height: 11, borderRadius: 3, background: groupColor, flexShrink: 0 }} />
              <select value={groupe?.id || ''} onChange={e => setGroupe(groupes.find(g => g.id === e.target.value))} style={S.select}>
                {groupes.length === 0 && <option>Aucun groupe</option>}
                {groupes.map(g => <option key={g.id} value={g.id}>{g.nom}</option>)}
              </select>
            </div>
          )}
          <select value={startYear} onChange={e => setStartYear(Number(e.target.value))} style={S.select}>
            {seasonOpts.map(y => <option key={y} value={y}>Saison {y} / {y + 1}</option>)}
          </select>
          <button style={S.btn} onClick={() => { if (startYear !== seasonStartYear()) setStartYear(seasonStartYear()); else scrollToToday(true) }}>
            Aujourd'hui
          </button>
          <button style={S.btn} onClick={() => setPeriode({ type: 'phase', label: '', couleur: '#333333', date_debut: sel ? selMin : todayISO, date_fin: sel ? selMax : addDaysISO(todayISO, 27) })}>+ Période</button>
          <button style={{ ...S.btnDark, background: groupColor, borderColor: groupColor, color: btnColor }}
            onClick={() => openCreate()}>
            <span style={{ fontWeight: 900 }}>+</span> Ajouter
          </button>
          <button style={S.btn} onClick={() => setAiOpen(true)}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ marginRight: 5, verticalAlign: 'middle' }}>
              <path d="M12 2a7 7 0 0 1 7 7c0 3-1.5 5.5-4 6.7V18H9v-2.3C6.5 14.5 5 12 5 9a7 7 0 0 1 7-7z"/>
              <line x1="9" y1="21" x2="15" y2="21"/><line x1="9" y1="18" x2="15" y2="18"/>
            </svg>
            IA Planif.
          </button>
        </div>
      </div>

      {calTab === 'effectif' && <EffectifView groupeId={groupe?.id} groupColor={groupColor} />}

      {calTab === 'niveau' && <GroupesNiveauView groupeId={groupe?.id} groupColor={groupColor} />}

      {calTab === 'competition' && (
        <CompetitionTab
          matchs={matchsFFR}
          classement={classementFFR}
          groupColor={groupColor}
          groupeNom={groupe?.nom || ''}
          syncing={syncingFFR}
          lastSync={lastSyncFFR}
          onSync={syncFFR}
        />
      )}

      {calTab === 'calendrier' && (<>
      {/* ── Résumé + légende ── */}
      <div style={{ ...S.summary, borderBottom: `2px solid color-mix(in srgb, ${groupColor} 30%, #e6e8ec)`, paddingBottom: 12 }}>
        <Stat v={nbMatchs} l={nbMatchs > 1 ? 'Matchs' : 'Match'} color={groupColor} />
        <span style={S.sep} />
        <Stat v={nbEntrainements} l={nbEntrainements > 1 ? 'Entraînements' : 'Entraînement'} color={groupColor} />
        <span style={S.sep} />
        <Stat v={horsSousGroupes.length} l={horsSousGroupes.length > 1 ? 'Évènements' : 'Évènement'} color={groupColor} />
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 13, flexWrap: 'wrap' }}>
          {MATCH_CATEGORIES.map(cat => (
            <Leg key={cat} c={matchCatColor(cat, groupColor)} t={cat} />
          ))}
          <span style={S.sep} />
          <Leg c={groupColor} t="Entraînement" />
          <Leg c={TYPES.muscu.color} t="Musculation" />
          {evenements.some(e => e._sousGroupe) && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.75rem', fontWeight: 600, color: '#333333', cursor: 'pointer' }}>
              <input type="checkbox" checked={montrerSousGroupes} onChange={e => setMontrerSousGroupes(e.target.checked)} /> Sous-groupes
            </label>
          )}
        </div>
      </div>

      {loading ? (
        <p style={{ color: '#6b7280', fontSize: '0.85rem', padding: '2rem' }}>Chargement…</p>
      ) : erreurChargement ? (
        <div role="alert" style={{ background: '#fff', border: '1px solid #fecaca', borderRadius: 12, padding: '1.25rem', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.9rem', fontWeight: 600, color: '#b91c1c' }}>Impossible de charger le calendrier. Tes séances ne sont pas perdues.</span>
          <button style={S.btn} onClick={() => groupe ? loadSeason() : window.location.reload()}>Réessayer</button>
        </div>
      ) : !groupe ? (
        <p style={{ color: '#6b7280', fontSize: '0.85rem', padding: '2rem' }}>Crée d'abord un groupe pour planifier sa saison.</p>
      ) : (
        <>
          {/* ── Grille saison (le ruban défile avec elle) ── */}
          <div style={S.gridwrap} ref={gridRef}>
            {seasonPhases.length > 0 && (
              <div style={S.phrow}>
                {ribbon.map((r, i) => (
                  <div key={i} {...(r.phase ? { role: 'button', tabIndex: 0, title: 'Modifier cette phase', onClick: () => setPeriode(r.phase) } : {})}
                    style={{ ...S.phseg, background: r.couleur, color: isLight(r.couleur) ? '#1a1a1a' : '#fff', cursor: r.phase ? 'pointer' : 'default', flex: `${r.span} 0 0`, minWidth: r.span * 108 }}>{r.label}</div>
                ))}
              </div>
            )}
            <div style={S.grid}>
              {months.map(M => {
                const ph = phaseOfMonth(M.y, M.m)
                return (
                  <div key={`${M.y}-${M.m}`} data-mcol={`${M.y}-${M.m}`} style={S.mcol}>
                    <div style={{ ...S.mch, borderTop: `3px solid ${ph?.couleur || groupColor}`, background: `color-mix(in srgb, ${groupColor} 4%, #fbfcfd)` }}>
                      <div style={{ ...S.mm, color: `color-mix(in srgb, ${groupColor} 60%, #15181d)` }}>{M.label}</div>
                      <div style={S.my}>{M.y}</div>
                    </div>
                    {Array.from({ length: 31 }, (_, i) => i + 1).map(d => {
                      if (d > M.days) return <div key={d} style={S.blank}><div style={S.dnum} /><div style={S.ddow} /><div style={{ flex: 1 }} /></div>
                      const dow = new Date(M.y, M.m, d).getDay()
                      const dISO = iso(M.y, M.m, d)
                      const weekStart = dow === 1 || d === 1   // lundi, ou 1er jour visible du mois
                      const evs = evByDay[ymd(M.y, M.m, d)] || EMPTY_LIST
                      return (
                        <DayCell key={d}
                          y={M.y} m={M.m} d={d} dISO={dISO} dow={dow}
                          evs={evs} ffr={ffrByDay[ymd(M.y, M.m, d)] || EMPTY_LIST}
                          groupColor={groupColor} h={h}
                          vacIn={enVacances(dISO)} bandes={bandesParJour[dISO] || EMPTY_LIST}
                          isToday={ymd(M.y, M.m, d) === todayKey} isPastDay={dISO < todayISO}
                          weekStart={weekStart} wkNum={weekStart ? isoWeek(M.y, M.m, d) : null}
                          selected={inSel(dISO)} dropOver={dragOver === dISO}
                          dragActive={!!dragEvt} draggingId={dragEvt && evs.some(e => e.id === dragEvt.id) ? dragEvt.id : null}
                        />
                      )
                    })}
                  </div>
                )
              })}
            </div>
          </div>
          <p style={{ fontSize: '0.75rem', color: '#6b7280', marginTop: 8 }}>
            Glisser sur plusieurs jours pour les copier, les supprimer ou créer une période · double-clic pour ajouter · glisser une séance pour la déplacer · Suppr = effacer · ⌘C/⌘V = copier/coller
            {clip && <span style={{ color: groupColor, fontWeight: 700 }}> · « {clipLabel(clip.source)} » copié</span>}
            {periodClip && <span style={{ color: '#059669', fontWeight: 700 }}> · Période copiée ({periodClip.events.length} évèn.) — clic droit sur un jour pour coller</span>}
          </p>
        </>
      )}
      </>)}

      {/* ── Menu contextuel (clic droit sur séance) ── */}
      {ctx && ctx.evt && (
        <div style={{ ...S.ctxMenu, left: ctx.x, top: ctx.y }} onClick={e => e.stopPropagation()}>
          <button style={S.ctxItem} onClick={() => { openEdit(ctx.evt); setCtx(null) }}>Modifier</button>
          <button style={S.ctxItem} onClick={() => { openCreate(ctx.dateISO); setCtx(null) }}>Ajouter une séance ce jour</button>
          <button style={S.ctxItem} onClick={() => copyEvent(ctx.evt)}>Copier</button>
          {clip && <button style={S.ctxItem} onClick={() => pasteEvent(ctx.dateISO)}>Coller ici</button>}
          {periodClip && <button style={S.ctxItem} onClick={() => pastePeriod(ctx.dateISO)}>Coller la période ici</button>}
          <div style={S.ctxSep} />
          <button style={{ ...S.ctxItem, color: '#e11d48' }} onClick={() => { supprimer(ctx.evt); setCtx(null) }}>Supprimer</button>
        </div>
      )}

      {/* ── Jours sélectionnés : que faire ? ── */}
      {selMenu && sel && (
        <>
          <div style={S.popScrim} onClick={() => setSelMenu(null)} onContextMenu={e => { e.preventDefault(); setSelMenu(null) }} />
          <div style={{ ...S.ctxMenu, left: Math.max(8, selMenu.x), top: Math.max(8, selMenu.y), minWidth: 240 }}>
            <p style={{ margin: 0, padding: '6px 11px', fontSize: '0.75rem', fontWeight: 700, color: '#6b7280' }}>Du {formatPopDate(selMin)} au {formatPopDate(selMax)}</p>
            <button style={S.ctxItem} onClick={copyPeriod}>Copier les séances</button>
            {periodClip && <button style={S.ctxItem} onClick={() => { setSelMenu(null); setSel(null); pastePeriod(selMin) }}>Coller la période ici</button>}
            <button style={S.ctxItem} onClick={() => { setSelMenu(null); setPeriode({ type: 'phase', label: '', couleur: '#333333', date_debut: selMin, date_fin: selMax }) }}>Créer une phase</button>
            <button style={S.ctxItem} onClick={() => { setSelMenu(null); setPeriode({ type: 'vacances', label: '', couleur: '#333333', date_debut: selMin, date_fin: selMax }) }}>Créer des vacances</button>
            <div style={S.ctxSep} />
            <button style={{ ...S.ctxItem, color: '#b91c1c' }} onClick={deleteEventsInSel}>Supprimer les séances</button>
          </div>
        </>
      )}

      {/* ── Toutes les séances d'un jour ── */}
      {listeJour && (
        <>
          <div style={S.popScrim} onClick={() => setListeJour(null)} onContextMenu={e => { e.preventDefault(); setListeJour(null) }} />
          <div style={{ ...S.ctxMenu, left: Math.max(8, listeJour.x), top: Math.max(8, listeJour.y), width: 250 }}>
            <p style={{ margin: 0, padding: '6px 11px', fontSize: '0.75rem', fontWeight: 700, color: '#6b7280' }}>{formatPopDate(listeJour.dISO)}</p>
            {listeJour.ffr.map(m => (
              <button key={m.id} style={S.ctxItem} onClick={() => { setListeJour(null); openWeekZoom(listeJour.dISO) }}>{m.heure ? `${String(m.heure).slice(0, 5)} · ` : ''}Match FFR contre {(m.est_domicile === false ? m.equipe_dom : m.equipe_ext) || '?'}</button>
            ))}
            {listeJour.evs.map(e => (
              <button key={e.id} style={S.ctxItem} onClick={() => { setListeJour(null); act.current.evtClick(e) }}
                onContextMenu={ev => { if (!e._inherited) { setListeJour(null); openCtx(ev, e.date, e) } }}>
                {e.heure ? `${String(e.heure).slice(0, 5)} · ` : ''}{TYPES[e.type]?.label}{clipLabel(e) !== TYPES[e.type]?.label ? ` · ${clipLabel(e)}` : ''}{e._sousGroupe ? ` (${e._sousGroupe})` : e._inherited ? ' (groupe principal)' : ''}
              </button>
            ))}
          </div>
        </>
      )}

      {periode && (
        <FenetrePeriode periode={periode} groupeId={groupe.id} ordre={phases.length + 1}
          onClose={() => setPeriode(null)} onSaved={() => { setPeriode(null); setSel(null); loadSeason(true) }} />
      )}

      {collage && <div role="status" style={S.collage}>En cours : {collage.fait + 1} sur {collage.total}</div>}

      {/* ── Bulle de création sur un jour ── */}
      {pop && (
        <>
          <div style={S.popScrim} onClick={() => setPop(null)} onContextMenu={e => { e.preventDefault(); setPop(null) }} />
          <div style={{ ...S.popover, left: pop.x, top: pop.y }} onClick={e => e.stopPropagation()}>
            <div style={S.popHead}>
              <span style={S.popDate}>{formatPopDate(pop.form.date)}</span>
              <span role="button" tabIndex={0} style={{ color: '#6b7280', fontSize: '1.1rem', cursor: 'pointer', lineHeight: 1 }} onClick={() => setPop(null)}>×</span>
            </div>

            {/* choix du type */}
            <div style={S.popTypes}>
              {CREATE_TYPES.map(k => {
                const t = TYPES[k]
                const on = pop.form.type === k
                return (
                  <button key={k} onClick={() => setPopForm({ type: k })}
                    style={{ ...S.popType, ...(on ? { borderColor: '#333333', background: '#333333', color: '#fff' } : null) }}>
                    <span style={{ width: 8, height: 8, borderRadius: 2, background: k === 'match' ? groupColor : (t.color || '#cbd1d9') }} />
                    {t.label}
                  </button>
                )
              })}
            </div>

            {/* champs compacts selon le type */}
            {pop.form.type === 'match' && (
              <>
                <input value={pop.form.adversaire} onChange={e => setPopForm({ adversaire: e.target.value })} placeholder="Adversaire" style={S.popInput} />
                <div style={S.popCats}>
                  {MATCH_CATEGORIES.map(c => (
                    <button key={c} onClick={() => setPopForm({ categorie: c })}
                      style={{ ...S.popCat, ...(pop.form.categorie === c ? { borderColor: '#333333', background: '#f2f3f5', fontWeight: 700 } : null) }}>{c}</button>
                  ))}
                </div>
              </>
            )}
            {pop.form.type === 'entrainement' && (
              <input value={pop.form.style} onChange={e => setPopForm({ style: e.target.value })} placeholder="Style (ex. Vitesse, Collectif…)" style={S.popInput} />
            )}
            {pop.form.type === 'muscu' && (
              <input value={pop.form.titre} onChange={e => setPopForm({ titre: e.target.value })} placeholder="Titre (ex. Force max)" style={S.popInput} />
            )}

            <div style={{ display: 'flex', gap: 7 }}>
              <input type="time" value={pop.form.heure} onChange={e => setPopForm({ heure: e.target.value })} style={{ ...S.popInput, flex: 1, marginBottom: 0 }} />
              <input type="number" value={pop.form.duree_min} onChange={e => setPopForm({ duree_min: e.target.value })} placeholder="min" style={{ ...S.popInput, width: 64, marginBottom: 0 }} />
            </div>

            {clip && (
              <button style={S.popPaste} onClick={() => { pasteEvent(pop.form.date); setPop(null) }}>
                Coller « {clipLabel(clip.source)} »
              </button>
            )}
            {periodClip && (
              <button style={{ ...S.popPaste, color: '#059669', borderColor: '#a7f3d0' }} onClick={() => { pastePeriod(pop.form.date); setPop(null) }}>
                Coller la période ({periodClip.events.length} évèn.)
              </button>
            )}

            <div style={S.popActions}>
              <button style={S.popGhost} onClick={() => quickSave(true)} disabled={saving}>Détails…</button>
              <button style={S.popCreate} onClick={() => quickSave(false)} disabled={saving}>
                <span style={{ color: '#e4f816' }}>{saving ? '…' : 'Créer'}</span>
              </button>
            </div>
          </div>
        </>
      )}

      {/* ── Panneau ── */}
      {/* ── Zoom semaine ── */}
      {weekZoom && (
        <WeekZoomModal
          weekZoom={weekZoom}
          groupe={groupe}
          onClose={fermerWeekZoom}
          onModifier={openEdit}
          bloque={!!panel}
          onNavigate={navigateWeekZoom}
        />
      )}

      {/* ── Panneau IA Planification ── */}
      {aiOpen && (
        <>
          <div style={S.scrim} onClick={() => setAiOpen(false)} />
          <div style={{
            position: 'fixed', inset: 0, zIndex: 61, display: 'flex', alignItems: 'center', justifyContent: 'center',
            pointerEvents: 'none',
          }}>
          <div style={{
            pointerEvents: 'all',
            width: 'min(680px, 94vw)', height: 'min(600px, 90vh)',
            background: '#f5f6f8', borderRadius: 16,
            boxShadow: '0 24px 60px rgba(0,0,0,0.28)',
            display: 'flex', flexDirection: 'column', overflow: 'hidden',
          }}>
            <div style={S.phead}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 800, fontSize: '0.9rem', color: '#15181d' }}>Planification IA</span>
                <button onClick={() => setAiOpen(false)} style={{ background: 'none', border: 'none', fontSize: '1.3rem', cursor: 'pointer', color: '#6b7280', lineHeight: 1 }}>×</button>
              </div>
              <p style={{ fontSize: '0.75rem', color: '#6b7280', margin: '4px 0 0' }}>
                Décris les séances à créer — dates, charge, thèmes, intensité
              </p>
            </div>

            {/* Historique du chat */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {aiMessages.length === 0 && (
                <p style={{ color: '#6b7280', fontSize: '0.76rem', fontStyle: 'italic', lineHeight: 1.5 }}>
                  Ex : "Mardi 24 juin entraînement charge haute, contact intense et gros volume de course. Vendredi séance récup légère."
                </p>
              )}
              {aiMessages.map((m, i) => (
                <div key={i} style={{
                  alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                  maxWidth: '85%',
                  background: m.role === 'user' ? '#1a1a1a' : '#f0f2f5',
                  color: m.role === 'user' ? '#e4f816' : '#15181d',
                  borderRadius: m.role === 'user' ? '12px 12px 4px 12px' : '12px 12px 12px 4px',
                  padding: '8px 12px', fontSize: '0.78rem', lineHeight: 1.5,
                }}>
                  {m.content}
                </div>
              ))}
              {aiLoading && (
                <div style={{ alignSelf: 'flex-start', background: '#f0f2f5', borderRadius: '12px 12px 12px 4px', padding: '8px 14px', fontSize: '0.78rem', color: '#6b7280', letterSpacing: '0.1em' }}>
                  · · ·
                </div>
              )}
            </div>

            {/* Aperçu des séances proposées */}
            {aiProposed.length > 0 && (
              <div style={{ padding: '10px 16px', borderTop: '1px solid #f0f2f5', background: '#fafbfc' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: '0.75rem', fontWeight: 900, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '.08em' }}>{aiProposed.length} séance{aiProposed.length > 1 ? 's' : ''} proposée{aiProposed.length > 1 ? 's' : ''}</span>
                  <button onClick={() => setAiProposed([])} style={{ background: 'none', border: 'none', fontSize: '0.75rem', color: '#6b7280', cursor: 'pointer' }}>Annuler</button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 150, overflowY: 'auto', marginBottom: 8 }}>
                  {aiProposed.map((ev, i) => (
                    <div key={i} style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 8, padding: '6px 10px', fontSize: '0.75rem', display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 800, color: '#15181d' }}>{ev.date}</span>
                      <span style={{ width: 4, height: 4, borderRadius: '50%', background: TYPES[ev.type]?.color || '#9aa1ac', flexShrink: 0 }} />
                      <span style={{ fontWeight: 700, color: TYPES[ev.type]?.color || '#6b7280' }}>{TYPES[ev.type]?.label || ev.type}</span>
                      {ev.titre && <span style={{ color: '#6b7280' }}>{ev.titre}</span>}
                      {ev.charge && <span style={{ color: '#6b7280', fontSize: '0.75rem' }}>{ev.charge}</span>}
                    </div>
                  ))}
                </div>
                <button onClick={confirmAI} disabled={aiLoading} style={{ width: '100%', background: '#1a1a1a', color: '#e4f816', border: 'none', borderRadius: 8, padding: '9px', fontSize: '0.8rem', fontWeight: 800, cursor: 'pointer' }}>
                  Créer {aiProposed.length} séance{aiProposed.length > 1 ? 's' : ''} sur le calendrier
                </button>
              </div>
            )}

            {/* Saisie */}
            <div style={{ padding: '10px 16px', borderTop: '1px solid #e6e8ec', background: '#fff', display: 'flex', gap: 8 }}>
              <input
                value={aiInput} onChange={e => setAiInput(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && !e.shiftKey && sendToAI()}
                placeholder="Décris tes séances…"
                disabled={aiLoading}
                style={{ flex: 1, border: '1.5px solid #e0e3e8', borderRadius: 8, padding: '8px 10px', fontSize: '0.8rem', fontFamily: 'inherit', outline: 'none' }}
              />
              <button onClick={sendToAI} disabled={aiLoading || !aiInput.trim()}
                style={{ background: '#1a1a1a', color: '#e4f816', border: 'none', borderRadius: 8, padding: '8px 14px', fontSize: '0.8rem', fontWeight: 800, cursor: 'pointer', opacity: aiLoading || !aiInput.trim() ? 0.5 : 1 }}>
                Envoyer
              </button>
            </div>
          </div>
          </div>
        </>
      )}

      {dayPreview && (
        <InheritedEventPreview evt={dayPreview.evt} blocs={dayPreview.blocs} onClose={() => setDayPreview(null)} />
      )}

      {panel && (
        <SeanceModal
          panel={panel}
          groupColor={groupColor}
          groupeId={groupe?.id}
          couleurSecondaire={groupe?.couleur_secondaire}
          closePanel={quitterPanel}
          ecrire={ecrire}
          onRepeter={jusqu => repeter(panel.evt, panel.blocs, jusqu)}
          collage={collage}
          setForm={setForm}
          addBloc={addBloc}
          updateBloc={updateBloc}
          deleteBloc={deleteBloc}
          addExo={addExo}
          updateExo={updateExo}
          deleteExo={deleteExo}
          saveEvent={saveEvent}
          deleteEvent={deleteEvent}
          saving={saving}
          removeSeq={removeSeqFromState}
          addSeqToState={addSeqToState}
          patchSeqInState={patchSeqInState}
          setBlocSeqs={setBlocSeqs}
          addSeqBeforeInterBloc={addSeqBeforeInterBloc}
          reloadBlocs={relireBlocs}
        />
      )}
    </div>
  )
}
