import { useEffect, useState, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../supabase'
import ClientBottomNav from '../../components/ClientBottomNav'
import { PageLoading } from '../../components/Skeleton'
import usePageFade from '../../hooks/usePageFade'
import { BENCHMARK_EXERCISES, matchBenchmarkExercise, computeRank, getBareme, estimatePercentile, getWorldRecord, computeCustomRank, getCustomBareme } from '../../data/strengthStandards'
import { computeExerciseXp, levelFromXp } from '../../data/xpSystem'
import {
  LineChart, Line, XAxis, YAxis, Tooltip,
  ResponsiveContainer, CartesianGrid, ReferenceLine,
} from 'recharts'
import { isoLocal } from '../../utils/dates'
import EnTeteClient from '../../components/EnTeteClient'
import { toutesLesLignes } from '../../utils/toutesLesLignes'

// Palette façon rangs de jeu vidéo (fer → bronze → argent → or → platine → diamant → champion)
const RANK_COLORS = {
  'Fer':      { bg: 'linear-gradient(135deg, #9ca3af, #6b7280)', fg: '#ffffff', text: '#4b5563' },
  'Bronze':   { bg: 'linear-gradient(135deg, #d99a5b, #a5622a)', fg: '#ffffff', text: '#a5622a' },
  'Argent':   { bg: 'linear-gradient(135deg, #e5e9ef, #9aa4b2)', fg: '#374151', text: '#6b7787' },
  'Or':       { bg: 'linear-gradient(135deg, #ffd873, #e8a417)', fg: '#5a3d00', text: '#b8790c' },
  'Platine':  { bg: 'linear-gradient(135deg, #7dd8cf, #0d9488)', fg: '#ffffff', text: '#0d9488' },
  'Diamant':  { bg: 'linear-gradient(135deg, #7cb8ff, #2563eb)', fg: '#ffffff', text: '#2563eb' },
  'Champion': { bg: 'linear-gradient(135deg, #ff8fd6, #a21caf, #6d28d9)', fg: '#ffffff', text: '#a21caf' },
}

// ─── Formules 1RM ────────────────────────────────────────────────────────────

/** Détecte si un exercice est unilatéral (un seul membre à la fois).
 *  Pour ces exercices, le 1RM bilatéral n'est pas comparable → pas d'estimation. */
function isUnilateral(nom) {
  const n = (nom || '').toLowerCase()
  return (
    n.includes('unilatéral') || n.includes('unilateral') || n.includes('uni ') ||
    n.includes('1 jambe') || n.includes('une jambe') || n.includes('un bras') ||
    n.includes('1 bras') || n.includes('single') || n.includes('alternée') ||
    n.includes('alterné') || n.includes('bulgare') || n.includes('bulgarian') ||
    n.includes('split squat') || n.includes('pistol') || n.includes('single leg') ||
    n.includes('sl ') || // "SL RDL", "SL hip thrust"…
    // Fentes/lunges = unilatéral par nature
    n.includes('fente') || n.includes('lunge')
  )
}

/** Détermine la formule 1RM selon le nom de l'exercice.
 *  Retourne null si pas d'estimation pertinente :
 *  - exercice isolation / monoarticulaire
 *  - exercice unilatéral (charge non comparable au bilan bilatéral) */
function getFormulaConfig(nom) {
  // Unilatéral → jamais d'estimation 1RM (charge non comparable)
  if (isUnilateral(nom)) return null

  const n = (nom || '').toLowerCase()

  // Soulevé de terre / Deadlift — correction +6% (biais mécanique documenté)
  if (
    n.includes('soulevé') || n.includes('souleve') ||
    n.includes('deadlift') || n.includes('sdt') ||
    n.includes('roumain') || n.includes('sumo') || n.includes('jefferson') ||
    n.includes('rdl') || n.includes('good morning')
  )
    return { formula: 'weight_dependent', correction: 0.06, label: 'SportRxiv 2024 +6%' }

  // Développé couché / Bench → Lombardi 1989 (meilleur pour bench)
  if (
    n.includes('couché') || n.includes('couche') ||
    n.includes('bench') || n.includes('décliné') || n.includes('decline')
  )
    return { formula: 'lombardi', correction: 0, label: 'Lombardi 1989' }

  // Squat et variantes bilatérales
  if (n.includes('squat') || n.includes('hack squat') || n.includes('goblet'))
    return { formula: 'weight_dependent', correction: 0, label: 'SportRxiv 2024' }

  // Développé militaire / OHP bilatéral
  if (
    n.includes('militaire') || n.includes('overhead') || n.includes('ohp') ||
    n.includes('push press') || n.includes('push jerk')
  )
    return { formula: 'weight_dependent', correction: 0, label: 'SportRxiv 2024' }

  // Haltérophilie
  if (
    n.includes('arraché') || n.includes('snatch') ||
    n.includes('épaulé') || n.includes('epaule') ||
    n.includes('clean') || n.includes('jerk')
  )
    return { formula: 'weight_dependent', correction: 0, label: 'SportRxiv 2024' }

  // Hip thrust / Pont fessier bilatéral
  if (
    n.includes('hip thrust') || n.includes('pont fessier') || n.includes('hip extension')
  )
    return { formula: 'weight_dependent', correction: 0, label: 'SportRxiv 2024' }

  // Leg press / Presse jambes (bilatérale)
  if (n.includes('leg press') || (n.includes('presse') && n.includes('jambe')))
    return { formula: 'weight_dependent', correction: 0, label: 'SportRxiv 2024' }

  // Dips (lestés — le poids saisi est le poids total du système, comme un squat)
  if (n.includes('dip'))
    return { formula: 'weight_dependent', correction: 0, label: 'SportRxiv 2024' }

  // Tractions — tout poids saisi > 0 correspond forcément à une variante lestée
  // (le bodyweight pur ne loggue pas de charge), pas besoin du mot "lesté" dans le nom.
  // Exclut les scapulaires (drill d'activation, pas un mouvement de force).
  if (
    (n.includes('traction') || n.includes('pull-up') || n.includes('pull up') || n.includes('chin')) &&
    !n.includes('scapulaire')
  )
    return { formula: 'weight_dependent', correction: 0, label: 'SportRxiv 2024' }

  // Tirage vertical / horizontal bilatéral — formule valide
  if (
    (n.includes('tirage') || n.includes('rowing') || n.includes('row')) &&
    !n.includes('unilatéral') && !n.includes('unilateral')
  )
    return { formula: 'weight_dependent', correction: 0, label: 'SportRxiv 2024' }

  // Isolation, câbles, machines monoarticulaires → pas d'estimation
  return null
}

/** Calcule le 1RM estimé à partir du poids et des reps.
 *  Retourne null si les valeurs sont invalides ou hors plage. */
function calculate1RM(w, r, formula, correction = 0) {
  if (!w || !r || w <= 0 || r <= 0) return null
  // Lombardi (bench) : fiable jusqu'à 5 reps seulement. Au-delà, on ne renvoie
  // rien plutôt qu'une estimation Epley qui gonfle largement le 1RM sur bench
  // (déjà testé : produit un "Record" supérieur au vrai 1RM réel du client).
  if (formula === 'lombardi' && r > 5) return null
  // Autres formules : on exclut au-delà de 10 reps (trop incertaines sans RPE)
  if (formula !== 'lombardi' && r > 10) return null
  if (r === 1) return w * (1 + (correction || 0))

  let rm
  if (formula === 'weight_dependent') {
    // SportRxiv 2024 — calibré sur 303 494 séries near-failure, 388 exercices
    const denominator = -2.55 + 4.58 * Math.log(w)
    if (denominator <= 0 || w < 20) {
      // Fallback Epley si poids trop léger pour la formule log
      rm = w * (1 + r / 30)
    } else {
      rm = w * (1 + Math.pow(r - 1, 0.85) / denominator)
    }
  } else if (formula === 'lombardi') {
    // Lombardi 1989 — meilleur pour bench press
    rm = w * Math.pow(r, 0.10)
  } else {
    // Epley fallback universel
    rm = w * (1 + r / 30)
  }

  if (correction) rm = rm * (1 + correction)
  return Math.round(rm * 2) / 2  // arrondi au 0.5 kg
}

/** Correction RPE selon Helms/Zourdos 2016-2023.
 *  Chaque RIR supplémentaire → +3% sur l'estimation 1RM.
 *  Ex : RPE 7 (3 RIR) → ×1.09 ; RPE 6 (4 RIR) → ×1.12. */
function applyRpeCorrection(rm, rpe) {
  if (!rpe || rpe >= 10) return rm
  const rir = 10 - rpe
  if (rir <= 0) return rm
  // Effort sub-maximal → le vrai 1RM est PLUS élevé qu'estimé à partir des reps
  const corr = 1 + rir * 0.03
  return Math.round(rm * corr * 2) / 2
}

// ─── Groupe musculaire (pour le tri des chips) ────────────────────────────────

const GROUPE_ORDER = ['pectoraux', 'dos', 'jambes', 'epaules', 'bras', 'autres']

function getGroupeMusculaire(nom) {
  const n = (nom || '').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // enlève les accents pour les comparaisons

  // Jambes / Postérieur de cuisse / Fessiers
  if (
    n.includes('squat') || n.includes('leg press') || n.includes('presse') ||
    n.includes('leg curl') || n.includes('leg extension') || n.includes('fente') ||
    n.includes('hip thrust') || n.includes('pont fessier') || n.includes('hip extension') ||
    n.includes('souleve') || n.includes('deadlift') || n.includes('sdt') ||
    n.includes('roumain') || n.includes('sumo') || n.includes('jefferson') ||
    n.includes('rdl') || n.includes('good morning') || n.includes('mollet') ||
    n.includes('calf') || n.includes('ischio')
  ) return 'jambes'

  // Dos
  if (
    n.includes('traction') || n.includes('pull-up') || n.includes('pull up') ||
    n.includes('chin') || n.includes('tirage') || n.includes('rowing') ||
    n.includes('row') || n.includes('back extension') || n.includes('hyperextension') ||
    n.includes('grande dorsale') || n.includes('lat ') || n.includes('lats') ||
    n.includes('low row') || n.includes('seated row')
  ) return 'dos'

  // Pectoraux
  if (
    n.includes('bench') || n.includes('couche') || n.includes('developpe') ||
    n.includes('pec') || n.includes('dips') || n.includes('ecarte') ||
    n.includes('fly') || n.includes('chest') || n.includes('incline') ||
    n.includes('decline')
  ) return 'pectoraux'

  // Épaules
  if (
    n.includes('militaire') || n.includes('overhead') || n.includes('ohp') ||
    n.includes('push press') || n.includes('push jerk') || n.includes('elevation') ||
    n.includes('lateral') || n.includes('epaule') || n.includes('shoulder') ||
    n.includes('upright') || n.includes('oiseau') || n.includes('face pull') ||
    n.includes('arriere') || n.includes('rear delt')
  ) return 'epaules'

  // Bras
  if (
    n.includes('curl') || n.includes('tricep') || n.includes('bicep') ||
    n.includes('extension bras') || n.includes('marteau') || n.includes('preacher') ||
    n.includes('dip') || n.includes('skull') || n.includes('barre front') ||
    n.includes('kickback') || n.includes('close grip')
  ) return 'bras'

  return 'autres'
}

/** Tri principal des exercices :
 *  1. Exercices "classés" (avec un rang/médaille) tout en haut
 *  2. Groupe musculaire (Pectoraux → Dos → Jambes → Épaules → Bras → Autres)
 *  3. Dans chaque groupe : polyarticulaires avec formule 1RM en premier
 *  4. Alphabétique à égalité */
function sortExercices(exNames, exercicesData) {
  return [...exNames].sort((a, b) => {
    // Exercices classés (bench, squat, etc.) en priorité absolue
    const ca = matchBenchmarkExercise(a) ? 0 : 1
    const cb = matchBenchmarkExercise(b) ? 0 : 1
    if (ca !== cb) return ca - cb

    const ga = GROUPE_ORDER.indexOf(getGroupeMusculaire(a))
    const gb = GROUPE_ORDER.indexOf(getGroupeMusculaire(b))
    if (ga !== gb) return ga - gb

    // Dans le même groupe : polyarticulaire (formule 1RM) en premier
    const fa = exercicesData[a]?.config ? 0 : 1
    const fb = exercicesData[b]?.config ? 0 : 1
    if (fa !== fb) return fa - fb

    // Alphabétique
    return a.localeCompare(b, 'fr')
  })
}

// ─── Formatage dates ──────────────────────────────────────────────────────────

function formatDateShort(dateStr) {
  const d = new Date(dateStr + 'T00:00:00')
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
}

function formatDateFull(dateStr) {
  const d = new Date(dateStr + 'T00:00:00')
  return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })
}

// Format compact FR pour les grands nombres (54 800 000 → "54,8 M")
function formatCompact(n) {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Md`
  if (n >= 1_000_000) return `${(n / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M`
  if (n >= 1_000) return `${(n / 1_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} K`
  return n.toLocaleString('fr-FR')
}

// ─── Tooltip Recharts personnalisé ───────────────────────────────────────────

function CustomTooltip({ active, payload, label, hasFormula }) {
  if (!active || !payload || !payload.length) return null
  return (
    <div style={{
      background: '#1a1a1a', borderRadius: 10, padding: '10px 14px',
      boxShadow: '0 4px 16px rgba(0,0,0,0.25)', fontSize: '0.82rem',
    }}>
      <div style={{ color: 'rgba(255,255,255,0.5)', marginBottom: 6 }}>{formatDateFull(label)}</div>
      {payload.map((p, i) => (
        <div key={i} style={{ color: p.color, fontWeight: 700, marginBottom: 2 }}>
          {p.name} : <span style={{ color: 'white' }}>{p.value} kg</span>
        </div>
      ))}
    </div>
  )
}

// ─── Skeleton pour la page ───────────────────────────────────────────────────

function ProgressionSkeleton() {
  return (
    <div style={{ animation: 'aw-spin 0s linear' }}>
      {/* Header */}
      <div style={{ background: 'linear-gradient(135deg,#333 0%,#1f2937 100%)', padding: '52px 20px 20px', borderLeft: '4px solid rgba(228,248,22,0.5)', marginBottom: 0 }}>
        <div style={{ background: 'rgba(255,255,255,0.12)', borderRadius: 6, height: 20, width: 120, marginBottom: 8 }} />
        <div style={{ background: 'rgba(255,255,255,0.07)', borderRadius: 4, height: 12, width: 200 }} />
      </div>
      {/* Chips */}
      <div style={{ display: 'flex', gap: 8, padding: '14px 16px', overflowX: 'auto' }}>
        {[100, 120, 90, 110, 80].map((w, i) => (
          <div key={i} style={{ background: '#e5e7eb', borderRadius: 20, height: 32, width: w, flexShrink: 0 }} className="aw-skeleton" />
        ))}
      </div>
      {/* Cards */}
      <div style={{ padding: '0 16px', display: 'flex', gap: 10, marginBottom: 16 }}>
        {[1, 2, 3].map(i => (
          <div key={i} style={{ flex: 1, background: 'white', borderRadius: 14, padding: '14px 10px', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
            <div style={{ background: '#f0f0f0', borderRadius: 4, height: 10, width: '60%', marginBottom: 8 }} className="aw-skeleton" />
            <div style={{ background: '#e0e0e0', borderRadius: 6, height: 22, width: '80%' }} className="aw-skeleton" />
          </div>
        ))}
      </div>
      {/* Graphe */}
      <div style={{ margin: '0 16px', background: 'white', borderRadius: 16, height: 240, boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }} className="aw-skeleton" />
      <style>{`@keyframes aw-shimmer { 0% { background-position: -400px 0 } 100% { background-position: 400px 0 } } .aw-skeleton { background: linear-gradient(90deg,#f0f0f0 25%,#e0e0e0 50%,#f0f0f0 75%); background-size: 800px 100%; animation: aw-shimmer 1.4s infinite linear; }`}</style>
    </div>
  )
}

// ─── Composant principal ──────────────────────────────────────────────────────

export default function ProgressionClient() {
  const fadeStyle = usePageFade()

  const navigate = useNavigate()

  const [loading, setLoading]       = useState(true)
  const [error, setError]           = useState(null)
  const [exercicesData, setExercicesData] = useState({})
  const [selected, setSelected]     = useState(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [selectedReps, setSelectedReps] = useState(null)
  const [profileInfo, setProfileInfo] = useState({ sexe: null, poids: null })
  const [customRanks, setCustomRanks] = useState([])
  const [selectedMedalKey, setSelectedMedalKey] = useState(null)

  // ── Chargement des données ────────────────────────────────────────────────

  useEffect(() => {
    async function load() {
      try {
        setLoading(true)

        // 1. Résolution client (pattern standard AccueilClient)
        const { data: sessionData } = await supabase.auth.getSession()
        const user = sessionData?.session?.user
        if (!user) { setError('Non connecté'); setLoading(false); return }

        let client = null
        const { data: byUserId } = await supabase
          .from('clients').select('id,prenom,nom')
          .eq('user_id', user.id).maybeSingle()
        if (byUserId?.id) {
          client = byUserId
        } else {
          const { data: byEmail } = await supabase
            .from('clients').select('id,prenom,nom')
            .eq('email', user.email).maybeSingle()
          client = byEmail
        }
        if (!client?.id) { setError('Client introuvable'); setLoading(false); return }

        // 1bis. Sexe + poids de corps (pour le calcul des rangs) — poids : dernière
        // entrée wellness en priorité (historique réel), sinon le profil nutrition.
        const [{ data: profile }, { data: lastWellness }, { data: customRanksData }] = await Promise.all([
          supabase.from('nutrition_profile').select('sexe, poids_kg').eq('client_id', client.id).maybeSingle(),
          supabase.from('wellness').select('poids').eq('client_id', client.id).not('poids', 'is', null).order('date', { ascending: false }).limit(1).maybeSingle(),
          supabase.from('custom_rank_exercises').select('*').eq('client_id', client.id),
        ])
        setProfileInfo({
          sexe: profile?.sexe || null,
          poids: lastWellness?.poids || (profile?.poids_kg ? parseFloat(profile.poids_kg) : null) || null,
        })
        setCustomRanks(customRanksData || [])

        // 2. Programmes du client
        const { data: progs } = await supabase
          .from('programmes')
          .select('id, date_debut, created_at, semaines')
          .eq('client_id', client.id)
        if (!progs?.length) { setLoading(false); return }

        const progIds = progs.map(p => p.id)
        // Map programme_id → { date_debut, created_at }
        const progMap = Object.fromEntries(progs.map(p => [p.id, p]))

        // 3. Séances
        const { data: seances } = await supabase
          .from('seances')
          .select('id, programme_id')
          .in('programme_id', progIds)
        if (!seances?.length) { setLoading(false); return }

        const seanceIds = seances.map(s => s.id)
        // Map seance_id → programme_id
        const seanceProg = Object.fromEntries(seances.map(s => [s.id, s.programme_id]))

        // 4. Exercices
        const { data: exercices, error: exercicesError } = await supabase
          .from('exercices')
          .select('id, nom, seance_id')
          .in('seance_id', seanceIds)
        if (exercicesError) console.error('[Progression] exercices error:', exercicesError)
        if (!exercices?.length) { setLoading(false); return }

        const exIds = exercices.map(e => e.id)
        // Map exercice_id → { nom, seance_id }
        const exMap = Object.fromEntries(exercices.map(e => [e.id, e]))

        // 5. Serie_tracking : toutes les séries avec poids ET reps renseignés
        // On n'utilise ni is_done ni valide car ces colonnes peuvent être null ou false
        // sur les anciennes séances. On se base uniquement sur la présence des données.
        // Note : poids est une colonne TEXT — on ne filtre pas avec .gt() car PostgreSQL
        // tenterait de caster en numeric et planterait sur "102,5" (virgule fr).
        // Le filtrage numérique se fait en JS après parsing.
        const { data: series, error: seriesError } = await toutesLesLignes(() => supabase
          .from('serie_tracking')
          .select('exercice_id, semaine, serie, poids, reps_reelles, valide, is_done, created_at')
          .in('exercice_id', exIds)
          .not('poids', 'is', null)
          .not('reps_reelles', 'is', null)
          .lt('serie', 1000)  // exclure les séries d'échauffement (serie >= 1000)
          .order('id'))

        if (seriesError) console.error('[Progression] series error:', seriesError)

        // 6. Charges / RPE par exercice et semaine
        const { data: charges } = await toutesLesLignes(() => supabase
          .from('charges')
          .select('exercice_id, semaine, rpe_reel')
          .in('exercice_id', exIds)
          .order('id'))

        // Map RPE : exercice_id + semaine → rpe_reel
        const rpeMap = {}
        ;(charges || []).forEach(c => {
          rpeMap[`${c.exercice_id}_${c.semaine}`] = c.rpe_reel
        })

        // ── Transformation des données ──────────────────────────────────────

        // Regrouper par nom d'exercice
        // Pour chaque date, on garde le meilleur 1RM et le poids max brut
        const byName = {}  // { nomEx: { config, pointsByDate: {date: {rm, poids}}, rawSets: [...] } }

        ;(series || []).forEach(s => {
          const ex = exMap[s.exercice_id]
          if (!ex) return

          // Convertir et valider poids + reps
          // poids est TEXT et peut contenir une virgule fr (ex: "102,5") → remplacer par "."
          const poids = parseFloat(String(s.poids).replace(',', '.'))
          const reps  = parseInt(s.reps_reelles)
          if (isNaN(poids) || isNaN(reps) || poids <= 0 || reps <= 0 || reps > 20) return
          // Remplacer s.poids et s.reps_reelles par les valeurs numériques propres
          s = { ...s, poids, reps_reelles: reps }

          // Date réelle de la séance : on utilise created_at (date exacte où la série a été saisie).
          // Si created_at est absent, on calcule depuis date_debut + semaine (fallback).
          let dateStr
          if (s.created_at) {
            // Convertir le timestamp UTC en date locale (ex: "2025-05-15T20:30:00+00:00" → "2025-05-15" en UTC+2)
            const d = new Date(s.created_at)
            dateStr = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
          } else {
            const progId = seanceProg[ex.seance_id]
            const prog = progMap[progId]
            if (!prog || !s.semaine || s.semaine <= 0) return
            const dateDebutStr = prog.date_debut ? prog.date_debut : (prog.created_at || '').slice(0, 10)
            if (!dateDebutStr) return
            const [yy, mm, dd] = dateDebutStr.split('-').map(Number)
            const weekDate = new Date(Date.UTC(yy, mm - 1, dd + (s.semaine - 1) * 7, 12))
            dateStr = isoLocal(weekDate)
          }

          const nom = ex.nom || 'Exercice'
          if (!byName[nom]) {
            byName[nom] = {
              config: getFormulaConfig(nom),
              pointsByDate: {},
              rawSets: [],
              allSets: [],           // toutes les séries valides (pour les records par tranche de reps)
              direct1RepByDate: {},  // meilleur poids × 1 rep par date (1RM réel)
            }
          }
          byName[nom].allSets.push({ date: dateStr, poids: s.poids, reps: s.reps_reelles })

          // 1RM estimé avec correction RPE éventuelle
          const cfg = byName[nom].config
          let rm = null
          if (cfg) {
            const rmBase = calculate1RM(s.poids, s.reps_reelles, cfg.formula, cfg.correction)
            const rpe = rpeMap[`${s.exercice_id}_${s.semaine}`]
            rm = rmBase !== null ? applyRpeCorrection(rmBase, rpe) : null
          }

          // Mettre à jour le meilleur point de la date
          const prev = byName[nom].pointsByDate[dateStr]
          const betterRm  = rm  !== null && (prev?.rm  === undefined || rm  > (prev.rm  || 0))
          const betterPds = s.poids > (prev?.poids || 0)
          byName[nom].pointsByDate[dateStr] = {
            date:  dateStr,
            rm:    betterRm  ? rm  : (prev?.rm  ?? null),
            poids: betterPds ? s.poids : (prev?.poids || 0),
          }

          // Conserver le set avec le poids max par date pour "Dernières séances"
          const prevRaw = byName[nom].rawSets.find(r => r.date === dateStr)
          if (!prevRaw) {
            byName[nom].rawSets.push({ date: dateStr, poids: s.poids, reps: s.reps_reelles, rm })
          } else if (s.poids > prevRaw.poids) {
            prevRaw.poids = s.poids
            prevRaw.reps  = s.reps_reelles
            prevRaw.rm    = rm
          }

          // Tracker séparément le meilleur 1RM direct (reps == 1)
          if (reps === 1) {
            const prev1 = byName[nom].direct1RepByDate[dateStr]
            if (!prev1 || poids > prev1) byName[nom].direct1RepByDate[dateStr] = poids
          }
        })

        // Construire la structure finale : seulement exercices avec ≥ 2 points de données
        const result = {}
        Object.entries(byName).forEach(([nom, d]) => {
          const points = Object.values(d.pointsByDate)
            .sort((a, b) => a.date.localeCompare(b.date))
          if (points.length < 1) return  // Aucune donnée
          // Construire la liste chronologique des 1RM directs (r=1, triée par date)
          const direct1RepPoints = Object.entries(d.direct1RepByDate)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, poids]) => ({ date, poids }))
          result[nom] = {
            config: d.config,
            points,
            rawSets: d.rawSets.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30),
            direct1RepPoints,
            allSets: d.allSets,
          }
        })

        setExercicesData(result)

        // Sélectionner par défaut le premier exercice du même ordre que la liste
        // déroulante : classés (bench/squat/etc.) d'abord, puis pecs → dos → jambes.
        const bestKey = sortExercices(Object.keys(result), result)[0]
        if (bestKey) setSelected(bestKey)

      } catch (e) {
        console.error('[ProgressionClient]', e)
        setError('Erreur lors du chargement')
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  // ── Données de l'exercice sélectionné ────────────────────────────────────

  const currentData = useMemo(() => {
    if (!selected || !exercicesData[selected]) return null
    return exercicesData[selected]
  }, [selected, exercicesData])

  // Métriques calculées
  const metrics = useMemo(() => {
    if (!currentData) return null
    const { config, points, rawSets, direct1RepPoints = [] } = currentData

    const lastPoint  = points[points.length - 1]
    const firstPoint = points[0]

    if (config) {
      // Mode 1RM
      const rmPoints = points.filter(p => p.rm !== null)
      const currentRm = rmPoints.length ? rmPoints[rmPoints.length - 1].rm : null
      const maxRm     = rmPoints.reduce((max, p) => p.rm > max ? p.rm : max, 0)

      // 1RM réel = meilleur poids soulevé pour 1 rep (test direct)
      const best1RepRM = direct1RepPoints.length
        ? Math.max(...direct1RepPoints.map(p => p.poids))
        : null

      // Progression : comparer premier et dernier 1RM direct si ≥2 points
      let progression = null
      let progressionSource = 'estimée'
      if (direct1RepPoints.length >= 2) {
        progression = Math.round(
          (direct1RepPoints[direct1RepPoints.length - 1].poids - direct1RepPoints[0].poids) * 2
        ) / 2
        progressionSource = 'tests directs'
      } else if (rmPoints.length >= 2) {
        const ref = rmPoints.length >= 3 ? rmPoints[1] : rmPoints[0]
        progression = Math.round((currentRm - ref.rm) * 2) / 2
        progressionSource = 'estimée'
      }

      // Warning si majorité > 5 reps (Lombardi non fiable au-delà)
      const repsGt5 = rawSets.filter(s => s.reps > 5).length
      const showWarning = repsGt5 > rawSets.length * 0.5

      return {
        mode: '1rm',
        currentRm,
        best1RepRM,
        progression,
        progressionSource,
        nbSeances: rawSets.length,
        maxRm,
        showWarning,
      }
    } else {
      // Mode poids max
      const poidsMax = points.reduce((max, p) => p.poids > max ? p.poids : max, 0)
      const volumeTotal = rawSets.reduce((acc, s) => acc + s.poids * s.reps, 0)
      return {
        mode: 'poids',
        poidsMax,
        volumeTotal: Math.round(volumeTotal),
        nbSeances: points.length,
      }
    }
  }, [currentData])

  // ── Médailles / rangs (Développé couché, Squat, Soulevé de terre) ─────────

  const medals = useMemo(() => {
    const standard = BENCHMARK_EXERCISES.map(bench => {
      // Parmi tous les noms d'exercices du client, on prend celui qui matche ce
      // benchmark et qui a le plus de tests réels à 1 rep (au cas où plusieurs
      // variantes du même mouvement existent dans son historique), sinon celui
      // qui a le plus de séries. Le rang se base sur un vrai poids soulevé, jamais
      // sur une estimation : le record testé à 1 rep, ou à défaut la charge la
      // plus lourde mise sur une série (quel que soit le nombre de reps).
      const candidates = Object.entries(exercicesData)
        .filter(([nom]) => matchBenchmarkExercise(nom) === bench.key)
        .filter(([, d]) => d.allSets?.length > 0)
        .sort((a, b) => (b[1].direct1RepPoints.length - a[1].direct1RepPoints.length) || (b[1].allSets.length - a[1].allSets.length))
      const data = candidates[0]?.[1]
      if (!data) return { ...bench, hasData: false }

      const teste = data.direct1RepPoints.length > 0
      const bestRm = teste
        ? Math.max(...data.direct1RepPoints.map(p => p.poids))
        : Math.max(...data.allSets.map(p => p.poids))
      if (!bestRm) return { ...bench, hasData: false }

      const rank = computeRank(bench.key, bestRm, profileInfo.poids, profileInfo.sexe)
      if (!rank) return { ...bench, hasData: false } // poids ou sexe non renseigné
      const bareme = getBareme(bench.key, profileInfo.poids, profileInfo.sexe)
      const percentile = estimatePercentile(bench.key, bestRm, profileInfo.poids, profileInfo.sexe)
      const wr = getWorldRecord(bench.key, profileInfo.sexe)
      const level = levelFromXp(computeExerciseXp(data.allSets, profileInfo.poids))
      return { ...bench, hasData: true, bestRm, teste, rank, bareme, percentile, wr, level }
    })

    // Rangs personnalisés créés par le coach pour un exercice de son choix —
    // basés sur le poids le plus lourd réellement soulevé (donnée brute, pas
    // une estimation), comparé aux seuils en kg fixés par le coach.
    const custom = customRanks.map(cr => {
      const data = exercicesData[cr.exercice_nom]
      const allSets = data?.allSets || []
      if (!allSets.length) return { key: `custom-${cr.id}`, label: cr.exercice_nom, hasData: false, isCustom: true }

      const bestRm = Math.max(...allSets.map(s => s.poids))
      const thresholds = [cr.seuil_bronze_kg, cr.seuil_argent_kg, cr.seuil_or_kg, cr.seuil_platine_kg, cr.seuil_diamant_kg, cr.seuil_champion_kg]
      const rank = computeCustomRank(bestRm, thresholds)
      if (!rank) return { key: `custom-${cr.id}`, label: cr.exercice_nom, hasData: false, isCustom: true }
      const bareme = getCustomBareme(thresholds)
      const level = levelFromXp(computeExerciseXp(allSets, profileInfo.poids))
      return { key: `custom-${cr.id}`, label: cr.exercice_nom, hasData: true, isCustom: true, bestRm, rank, bareme, percentile: null, wr: null, level }
    })

    return [...standard, ...custom]
  }, [exercicesData, profileInfo, customRanks])

  const selectedMedal = medals.find(m => m.key === selectedMedalKey && m.hasData) || medals.find(m => m.hasData) || null

  const missingProfile = !profileInfo.sexe || !profileInfo.poids

  // ── Niveau / XP ──────────────────────────────────────────────────────────
  // Niveau de compte : XP cumulé sur tous les exercices jamais faits.
  // Niveau par exercice : XP cumulé uniquement sur l'exercice sélectionné.

  const globalLevel = useMemo(() => {
    const totalXp = Object.values(exercicesData).reduce(
      (sum, d) => sum + computeExerciseXp(d.allSets, profileInfo.poids), 0
    )
    return levelFromXp(totalXp)
  }, [exercicesData, profileInfo.poids])

  const exerciseLevel = useMemo(() => {
    if (!currentData?.allSets?.length) return null
    const xp = computeExerciseXp(currentData.allSets, profileInfo.poids)
    return levelFromXp(xp)
  }, [currentData, profileInfo.poids])

  // ── Totaux cumulés sur l'exercice sélectionné ───────────────────────────────
  const totals = useMemo(() => {
    const allSets = currentData?.allSets || []
    if (!allSets.length) return null
    const totalReps = allSets.reduce((sum, s) => sum + s.reps, 0)
    const totalTonnage = allSets.reduce((sum, s) => sum + s.poids * s.reps, 0)
    return { totalReps, totalTonnage: Math.round(totalTonnage) }
  }, [currentData])

  // ── Records par nombre de répétitions ──────────────────────────────────────
  // Pour l'exercice sélectionné : le poids le plus lourd jamais soulevé, tout
  // court, + le record pour chaque nombre exact de reps choisi (1 à 15).

  const repRecords = useMemo(() => {
    const allSets = currentData?.allSets || []
    if (!allSets.length) return null

    const byReps = {}
    for (let r = 1; r <= 15; r++) {
      const inRange = allSets.filter(s => s.reps === r)
      if (!inRange.length) continue
      const best = inRange.reduce((max, s) =>
        (s.poids > max.poids || (s.poids === max.poids && s.date > max.date)) ? s : max
      )
      byReps[r] = { poids: best.poids, reps: r, date: best.date }
    }

    const absolute = allSets.reduce((max, s) =>
      (s.poids > max.poids || (s.poids === max.poids && s.date > max.date)) ? s : max
    )

    return { byReps, absolute }
  }, [currentData])

  // ── Rendu ─────────────────────────────────────────────────────────────────

  if (loading) return <ProgressionSkeleton />

  if (error) return (
    <div style={{ ...S.page, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 12 }}>
      <p style={{ color: '#6b7280', fontSize: '0.9rem' }}>{error}</p>
      <ClientBottomNav />
    </div>
  )

  const exNames = sortExercices(Object.keys(exercicesData), exercicesData)

  if (!exNames.length) return (
    <div style={{ ...S.page, ...fadeStyle }}>
      {/* Header */}
      <EnTeteClient titre="Progression" />
      <div style={S.medalsSection}>
        <h2 style={S.sectionTitle}>Tes rangs</h2>
        <div style={S.medalsRow}>
          {BENCHMARK_EXERCISES.map(bench => (
            <div key={bench.key} style={S.medalCard}>
              <p style={S.medalLabel}>{bench.label}</p>
              <p style={S.medalNoData}>Pas encore de données</p>
            </div>
          ))}
        </div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 16, minHeight: 'calc(100vh - 160px)', padding: '2rem' }}>
        <p style={{ fontWeight: 800, fontSize: '1.05rem', color: '#1a1a1a', margin: 0 }}>Aucune donnée encore</p>
        <p style={{ fontSize: '0.85rem', color: '#6b7280', textAlign: 'center', lineHeight: 1.6, margin: 0 }}>
          Commence ta première séance pour voir ta progression ici
        </p>
      </div>
      <ClientBottomNav />
    </div>
  )

  const cfg    = currentData?.config
  const points = currentData?.points || []

  // Données graphe : pour Recharts
  const chartData = points.map(p => ({
    date:  p.date,
    rm:    p.rm,
    poids: p.poids,
  }))

  // Max 1RM pour ReferenceLine
  const maxRm = metrics?.maxRm || null

  // 5 derniers sets
  const derniersSets = (currentData?.rawSets || []).slice(0, 5)

  return (
    <div style={{ ...S.page, ...fadeStyle }}>

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <EnTeteClient titre="Progression" />

      {/* ── Niveau de compte ─────────────────────────────────────────────────── */}
      <div style={S.statusCard}>
        <div style={S.statusTop}>
          <div style={S.statusLevelNum}>Niveau {globalLevel.level}<span style={S.statusLevelSuffix}> de compte</span></div>
        </div>
        <div style={S.statusTrack}>
          <div style={{ ...S.statusFill, width: `${(globalLevel.xp / globalLevel.xpForNextLevel) * 100}%` }} />
        </div>
        <p style={S.statusSub}>{globalLevel.xp} / {globalLevel.xpForNextLevel} XP jusqu'au niveau {globalLevel.level + 1}</p>
      </div>

      {/* ── Médailles / rangs ──────────────────────────────────────────────── */}
      <div style={S.medalsSection}>
        <h2 style={S.sectionTitle}>Tes rangs</h2>
        {missingProfile && customRanks.length === 0 ? (
          <button onClick={() => navigate('/client/profil')} style={S.medalsMissing}>
            Renseigne ton poids et ton sexe dans ton profil pour débloquer tes rangs →
          </button>
        ) : (
          <>
            {missingProfile && (
              <button onClick={() => navigate('/client/profil')} style={S.medalsMissing}>
                Renseigne ton poids et ton sexe pour débloquer les rangs Développé couché/Squat/etc. →
              </button>
            )}
            <div style={S.medalsStrip}>
              {(missingProfile ? medals.filter(m => m.isCustom) : medals)
                .slice()
                .sort((a, b) => (b.level?.level || 0) - (a.level?.level || 0))
                .map(m => {
                const colors = m.hasData ? RANK_COLORS[m.rank.rank] : RANK_COLORS['Fer']
                const isSel = selectedMedal?.key === m.key
                return (
                  <button key={m.key} disabled={!m.hasData}
                    onClick={() => setSelectedMedalKey(m.key)}
                    style={{
                      ...S.medalChip,
                      ...(isSel ? { border: `2px solid ${colors.text}` } : {}),
                      ...(!m.hasData ? S.medalChipDisabled : {}),
                    }}>
                    {m.hasData && <p style={S.medalChipLevel}>Nv. {m.level.level}</p>}
                    <p style={S.medalChipLabel}>{m.label}</p>
                    {m.hasData ? (
                      <div style={{ ...S.medalBadge, background: colors.bg, color: colors.fg }}>{m.rank.rank}</div>
                    ) : (
                      <p style={S.medalNoData}>—</p>
                    )}
                  </button>
                )
              })}
            </div>

            {selectedMedal && (
              <div style={S.medalDetail}>
                <div style={S.exStatusCard}>
                  <div style={S.exStatusRow}>
                    <div>
                      <p style={S.medalDetailLabel}>{selectedMedal.label}</p>
                      <p style={S.exStatusValue}>{selectedMedal.bestRm} kg</p>
                      {selectedMedal.teste === false && <p style={S.medalsHint}>Charge la plus lourde sur une série (pas encore de test à 1 rép.)</p>}
                    </div>
                    <div style={{ ...S.medalBadge, background: RANK_COLORS[selectedMedal.rank.rank].bg, color: RANK_COLORS[selectedMedal.rank.rank].fg, fontSize: '0.78rem', padding: '5px 12px' }}>
                      {selectedMedal.rank.rank}
                    </div>
                  </div>

                  {selectedMedal.rank.isMax
                    ? <p style={S.exStatusNextTxt}>Rang maximal atteint</p>
                    : <p style={S.exStatusNextTxt}>{selectedMedal.rank.kgToNextRank} kg pour atteindre {selectedMedal.rank.nextRank}</p>
                  }

                  {selectedMedal.level && (
                    <>
                      <div style={S.exStatusDivider} />
                      <div style={S.exStatusLevelRow}>
                        <div style={S.exStatusLevelBadge}>{selectedMedal.level.level}</div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <p style={S.exStatusLevelTitle}>Niveau {selectedMedal.level.level} sur cet exercice</p>
                          <div style={S.exStatusLevelTrack}>
                            <div style={{ ...S.exStatusLevelFill, width: `${(selectedMedal.level.xp / selectedMedal.level.xpForNextLevel) * 100}%` }} />
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {selectedMedal.percentile && (
                  <div style={S.percentileBox}>
                    <p style={S.percentileMain}>Environ top {Math.max(0.1, 100 - selectedMedal.percentile.high).toFixed(1)}–{(100 - selectedMedal.percentile.low).toFixed(1)}% des pratiquants</p>
                    <div style={S.percentileRankRow}>
                      <div style={S.percentileRankCell}>
                        <span style={S.percentileRankNum}>Top {formatCompact(selectedMedal.percentile.topEurope)}</span>
                        <span style={S.percentileRankLabel}>sur 745 M en Europe</span>
                      </div>
                      <div style={S.percentileRankCell}>
                        <span style={S.percentileRankNum}>Top {formatCompact(selectedMedal.percentile.topMonde)}</span>
                        <span style={S.percentileRankLabel}>sur 8,2 Md dans le monde</span>
                      </div>
                    </div>
                  </div>
                )}

                {selectedMedal.wr && (
                  <div style={S.wrGlobalBox}>
                    <p style={S.wrGlobalSub}>Classement mondial, hors catégorie de poids</p>
                    <span style={S.wrBadge}>WR {selectedMedal.wr} kg</span>
                  </div>
                )}

                {selectedMedal.bareme && (
                  <div style={S.baremeTable}>
                    <p style={S.baremeTitle}>Barème ({profileInfo.poids} kg)</p>
                    {selectedMedal.bareme.map(b => (
                      <div key={b.rank} style={{ ...S.baremeRow, ...(b.rank === selectedMedal.rank.rank ? S.baremeRowActive : {}) }}>
                        <span style={{ ...S.baremeRank, color: RANK_COLORS[b.rank].text }}>{b.rank}</span>
                        <span style={S.baremeKg}>{b.kg} kg</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* ── Sélecteur d'exercice ───────────────────────────────────────────── */}
      <ExercicePicker
        exNames={exNames}
        exercicesData={exercicesData}
        selected={selected}
        open={pickerOpen}
        onOpen={() => setPickerOpen(true)}
        onClose={() => setPickerOpen(false)}
        onSelect={nom => { setSelected(nom); setPickerOpen(false); setSelectedReps(null) }}
      />

      {/* ── Métriques ──────────────────────────────────────────────────────── */}
      {metrics && (
        <div style={S.metricsRow}>
          {metrics.mode === '1rm' ? (
            <>
              {/* 1RM réel : uniquement un vrai test à 1 rep, jamais une estimation */}
              <MetricCard
                label="1RM réel"
                value={metrics.best1RepRM !== null ? `${metrics.best1RepRM} kg` : '—'}
                accent
              />
              {/* 1RM estimé : la meilleure estimation formule, jamais plafonnée par le réel —
                  c'est un calcul, pas un record, donc il peut différer du 1RM réel dans les deux sens */}
              <MetricCard
                label="1RM estimé"
                value={metrics.maxRm ? `${metrics.maxRm} kg` : '—'}
              />
              {/* Progression : toujours la tendance dans le temps, jamais confondue avec un record */}
              <MetricCard
                label={metrics.progressionSource === 'tests directs' ? 'Progression' : 'Tendance'}
                value={
                  metrics.progression !== null
                    ? `${metrics.progression > 0 ? '+' : ''}${metrics.progression} kg`
                    : '—'
                }
                positive={metrics.progression > 0}
                negative={metrics.progression < 0}
              />
            </>
          ) : (
            <>
              <MetricCard
                label="Poids max"
                value={metrics.poidsMax ? `${metrics.poidsMax} kg` : '—'}
                accent
              />
              <MetricCard
                label="Volume total"
                value={metrics.volumeTotal ? `${(metrics.volumeTotal / 1000).toFixed(1)}t` : '—'}
              />
              <MetricCard label="Séances" value={metrics.nbSeances} />
            </>
          )}
        </div>
      )}

      {/* ── Totaux cumulés ────────────────────────────────────────────────────── */}
      {totals && (
        <div style={S.totalsRow}>
          <div style={S.totalCard}>
            <p style={S.totalLabel}>Répétitions totales</p>
            <p style={S.totalValue}>{totals.totalReps}</p>
          </div>
          <div style={S.totalCard}>
            <p style={S.totalLabel}>Tonnage total</p>
            <p style={S.totalValue}>{totals.totalTonnage >= 1000 ? `${(totals.totalTonnage / 1000).toFixed(1)} t` : `${totals.totalTonnage} kg`}</p>
          </div>
        </div>
      )}

      {/* ── Niveau sur cet exercice ──────────────────────────────────────────── */}
      {exerciseLevel && (
        <div style={S.exLevelRow}>
          <div style={S.exLevelBadge}>{exerciseLevel.level}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={S.exLevelTitle}>Niveau {exerciseLevel.level} sur {selected}</p>
            <div style={S.levelBarTrack}>
              <div style={{ ...S.levelBarFill, width: `${(exerciseLevel.xp / exerciseLevel.xpForNextLevel) * 100}%` }} />
            </div>
            <p style={S.levelSub}>{exerciseLevel.xp} / {exerciseLevel.xpForNextLevel} XP</p>
          </div>
        </div>
      )}

      {/* ── Warning reps > 8 ────────────────────────────────────────────────── */}
      {metrics?.showWarning && (
        <div style={S.warningBanner}>
          La plupart de tes séries dépassent 5 reps — l'estimation 1RM suppose un effort maximal (RPE 10). Si les séries n'étaient pas à l'échec, le 1RM réel peut être inférieur.
        </div>
      )}

      {/* ── Graphe Recharts ─────────────────────────────────────────────────── */}
      {chartData.length >= 2 && (
        <div style={S.chartCard}>
          <ResponsiveContainer width="100%" height={220}>
            <LineChart data={chartData} margin={{ top: 10, right: 16, left: -10, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.05)" />
              <XAxis
                dataKey="date"
                tickFormatter={formatDateShort}
                tick={{ fontSize: 11, fill: '#6b7280' }}
                tickLine={false}
                axisLine={false}
                interval="preserveStartEnd"
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#6b7280' }}
                tickLine={false}
                axisLine={false}
                unit=" kg"
                width={58}
              />
              <Tooltip content={<CustomTooltip hasFormula={!!cfg} />} />

              {/* Ligne 1RM estimé (jaune accent, si formule) */}
              {cfg && (
                <Line
                  type="monotone"
                  dataKey="rm"
                  name="1RM estimé"
                  stroke="var(--chip-text, #e4f816)"
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: 'var(--chip-text, #e4f816)', strokeWidth: 0 }}
                  activeDot={{ r: 5 }}
                  connectNulls
                />
              )}

              {/* Ligne poids brut (grise, pointillée) */}
              <Line
                type="monotone"
                dataKey="poids"
                name="Poids max"
                stroke="#9ca3af"
                strokeWidth={1.5}
                strokeDasharray="4 4"
                dot={false}
                activeDot={{ r: 4 }}
                connectNulls
              />

              {/* ReferenceLine sur le 1RM max atteint */}
              {cfg && maxRm && (
                <ReferenceLine
                  y={maxRm}
                  stroke="var(--chip-text, #e4f816)"
                  strokeDasharray="6 3"
                  strokeOpacity={0.4}
                  strokeWidth={1}
                />
              )}
            </LineChart>
          </ResponsiveContainer>

          {/* Note scientifique */}
          <p style={S.sciNote}>
            {cfg
              ? `Formule ${cfg.label} · ${cfg.formula === 'lombardi' ? 'Fiable 1–5 reps à effort maximal (pas d’estimation au-delà)' : 'Fiable 1–8 reps à effort maximal'}`
              : 'Progression du poids utilisé (1RM non estimé pour cet exercice)'
            }
          </p>
        </div>
      )}

      {/* ── Records par nombre de répétitions ───────────────────────────────── */}
      {repRecords && (
        <div style={S.section}>
          <h2 style={S.sectionTitle}>Records par répétitions</h2>

          {/* Sélecteur 1 à 15 reps */}
          <select
            value={selectedReps || ''}
            onChange={e => setSelectedReps(e.target.value ? Number(e.target.value) : null)}
            style={S.repsSelect}
          >
            <option value="">Record absolu (toutes reps)</option>
            {Array.from({ length: 15 }, (_, i) => i + 1).map(r => (
              <option key={r} value={r} disabled={!repRecords.byReps[r]}>
                {r} rep{r > 1 ? 's' : ''}{!repRecords.byReps[r] ? ' — pas de données' : ''}
              </option>
            ))}
          </select>

          {selectedReps && repRecords.byReps[selectedReps] ? (
            <div style={S.absRecord}>
              <span style={S.absRecordValue}>{repRecords.byReps[selectedReps].poids} kg × {selectedReps}</span>
              <span style={S.absRecordLabel}>Record à {selectedReps} rep{selectedReps > 1 ? 's' : ''} · {formatDateFull(repRecords.byReps[selectedReps].date)}</span>
            </div>
          ) : (
            <div style={S.absRecord}>
              <span style={S.absRecordValue}>{repRecords.absolute.poids} kg × {repRecords.absolute.reps}</span>
              <span style={S.absRecordLabel}>Charge la plus lourde jamais soulevée · {formatDateFull(repRecords.absolute.date)}</span>
            </div>
          )}
        </div>
      )}

      {/* ── Dernières séances ───────────────────────────────────────────────── */}
      {derniersSets.length > 0 && (
        <div style={S.section}>
          <h2 style={S.sectionTitle}>Dernières séances</h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {derniersSets.map((s, i) => (
              <div key={i} style={S.setRow}>
                <span style={S.setDate}>{formatDateFull(s.date)}</span>
                <div style={S.setRight}>
                  <span style={S.setPoids}>{s.poids} kg × {s.reps}</span>
                  {s.rm !== null && (
                    <span style={S.setRm}>≈ {String(s.rm).replace('.', ',')} kg 1RM</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Padding bottom pour la bottom nav */}
      <div style={{ height: 100 }} />
      <ClientBottomNav />
    </div>
  )
}

// ─── Composant ExercicePicker ────────────────────────────────────────────────

const GROUPE_LABELS = {
  jambes:    'Jambes',
  dos:       'Dos',
  pectoraux: 'Pectoraux',
  epaules:   'Épaules',
  bras:      'Bras',
  autres:    'Autres',
}

function ExercicePicker({ exNames, exercicesData, selected, open, onOpen, onClose, onSelect }) {
  const groupe = selected ? getGroupeMusculaire(selected) : null
  const groupeLabel = groupe ? GROUPE_LABELS[groupe] : null
  const hasFormula = selected && exercicesData[selected]?.config

  // Regrouper les exercices
  const groups = {}
  exNames.forEach(nom => {
    const g = getGroupeMusculaire(nom)
    if (!groups[g]) groups[g] = []
    groups[g].push(nom)
  })

  return (
    <>
      {/* Bouton déclencheur */}
      <button onClick={onOpen} style={{
        margin: '10px 16px 4px',
        width: 'calc(100% - 32px)',
        background: 'white',
        border: '1.5px solid #e5e7eb',
        borderRadius: 14,
        padding: '12px 14px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        cursor: 'pointer',
        boxShadow: '0 1px 4px rgba(0,0,0,0.05)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
          {groupeLabel && (
            <span style={{
              fontSize: '0.7rem', fontWeight: 800, color: 'var(--chip-text)',
              background: 'var(--chip-bg)', borderRadius: 6,
              padding: '2px 7px', flexShrink: 0, textTransform: 'uppercase',
              letterSpacing: '0.05em',
            }}>{groupeLabel}</span>
          )}
          <span style={{
            fontSize: '0.88rem', fontWeight: 700, color: '#1a1a1a',
            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          }}>
            {selected || 'Choisir un exercice'}
          </span>
          {hasFormula && (
            <span style={{
              fontSize: '0.7rem', fontWeight: 700, color: '#6b7280',
              flexShrink: 0,
            }}>1RM</span>
          )}
        </div>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9ca3af" strokeWidth="2.5" strokeLinecap="round">
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>

      {/* Bottom sheet */}
      {open && createPortal(
        <>
          <div onClick={onClose} style={{
            position: 'fixed', inset: 0, zIndex: 200,
            background: 'rgba(0,0,0,0.35)',
          }} />
          <div style={{
            position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 201,
            background: 'white',
            borderRadius: '20px 20px 0 0',
            maxHeight: '72vh',
            display: 'flex', flexDirection: 'column',
            boxShadow: '0 -8px 40px rgba(0,0,0,0.15)',
            fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
          }}>
            {/* Handle + titre */}
            <div style={{ padding: '12px 20px 8px', borderBottom: '1px solid #f3f4f6', flexShrink: 0 }}>
              <div style={{ width: 36, height: 4, background: '#e5e7eb', borderRadius: 2, margin: '0 auto 10px' }} />
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontWeight: 800, fontSize: '0.95rem', color: '#1a1a1a' }}>
                  Choisir un exercice
                </span>
                <button onClick={onClose} style={{ background: 'none', border: 'none', color: '#6b7280', fontSize: '1.1rem', cursor: 'pointer', padding: 4 }}>✕</button>
              </div>
            </div>

            {/* Liste groupée scrollable */}
            <div style={{ overflowY: 'auto', overflowX: 'hidden', overscrollBehavior: 'contain', touchAction: 'pan-y', padding: '8px 0 32px', WebkitOverflowScrolling: 'touch' }}>
              {GROUPE_ORDER.filter(g => groups[g]?.length).map(g => (
                <div key={g}>
                  {/* Label groupe */}
                  <div style={{
                    padding: '10px 20px 4px',
                    fontSize: '0.7rem', fontWeight: 800,
                    color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.08em',
                  }}>
                    {GROUPE_LABELS[g]}
                  </div>
                  {/* Exercices du groupe */}
                  {groups[g].map(nom => {
                    const isSelected = nom === selected
                    const hasF = exercicesData[nom]?.config
                    return (
                      <button key={nom} onClick={() => onSelect(nom)} style={{
                        width: '100%', boxSizing: 'border-box', display: 'flex', alignItems: 'center',
                        justifyContent: 'space-between', gap: 10,
                        padding: '11px 20px',
                        background: isSelected ? 'rgba(228,248,22,0.1)' : 'none',
                        border: 'none', cursor: 'pointer', textAlign: 'left',
                        borderLeft: isSelected ? '3px solid var(--accent-stripe)' : '3px solid transparent',
                      }}>
                        <span style={{
                          fontSize: '0.875rem', fontWeight: isSelected ? 700 : 500,
                          color: isSelected ? '#1a1a1a' : '#374151',
                        }}>{nom}</span>
                        {hasF
                          ? <span style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--accent-fg)', background: '#f0fdf4', borderRadius: 5, padding: '1px 6px' }}>1RM</span>
                          : <span style={{ fontSize: '0.7rem', color: '#6b7280' }}>poids</span>
                        }
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        </>,
        document.body
      )}
    </>
  )
}

// ─── Composant MetricCard ─────────────────────────────────────────────────────

function MetricCard({ label, value, accent, positive, negative }) {
  let valueColor = '#1a1a1a'
  if (positive) valueColor = '#16a34a'
  if (negative) valueColor = '#dc2626'
  if (accent)   valueColor = 'var(--accent-fg, #1a1a1a)'

  return (
    <div style={S.metricCard}>
      <span style={S.metricLabel}>{label}</span>
      <span style={{ ...S.metricValue, color: valueColor }}>{value}</span>
    </div>
  )
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const S = {
  page: {
    background: '#f5f5f5',
    minHeight: '100vh',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },

  // Header
  header: {
    background: 'var(--header-bg)',
    padding: '52px 20px 20px',
    borderLeft: '4px solid var(--accent-stripe)',
  },
  headerTitle: {
    color: 'var(--accent-fg-dark)',
    fontWeight: 900,
    fontSize: '1.15rem',
    margin: '0 0 2px',
  },
  headerSub: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: '0.78rem',
    margin: 0,
  },

  // Niveau / XP — carte de statut (dégradé bleu)
  statusCard: {
    margin: '14px 16px 0',
    position: 'relative',
    borderRadius: 18,
    padding: '17px 18px 18px',
    background: 'linear-gradient(120deg, #1b2a52 0%, #24407a 55%, #2f5aa8 100%)',
    boxShadow: '0 10px 26px rgba(31,55,105,0.32)',
    overflow: 'hidden',
  },
  statusTop: {
    marginBottom: 11,
  },
  statusLevelNum: {
    fontSize: '1.3rem',
    fontWeight: 900,
    color: 'white',
    lineHeight: 1,
  },
  statusLevelSuffix: {
    fontSize: '0.82rem',
    fontWeight: 700,
    color: 'rgba(255,255,255,0.55)',
  },
  statusTrack: {
    height: 8,
    background: 'rgba(255,255,255,0.16)',
    borderRadius: 99,
    overflow: 'hidden',
  },
  statusFill: {
    height: '100%',
    borderRadius: 99,
    background: 'linear-gradient(90deg, #7cb8ff, #a7d1ff)',
  },
  statusSub: {
    fontSize: '0.7rem',
    color: 'rgba(255,255,255,0.62)',
    fontWeight: 700,
    margin: '7px 0 0',
  },
  levelBarTrack: {
    height: 6,
    background: '#f3f4f6',
    borderRadius: 99,
    overflow: 'hidden',
  },
  levelBarFill: {
    height: '100%',
    background: 'var(--chip-bg, #1a1a1a)',
    borderRadius: 99,
  },
  levelSub: {
    fontSize: '0.7rem',
    color: '#6b7280',
    fontWeight: 600,
    margin: '3px 0 0',
  },
  totalsRow: {
    display: 'flex',
    gap: 10,
    padding: '0 16px 14px',
  },
  totalCard: {
    flex: 1,
    background: 'white',
    borderRadius: 14,
    padding: '12px 10px',
    boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  totalLabel: {
    fontSize: '0.7rem',
    fontWeight: 600,
    color: '#6b7280',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    margin: 0,
  },
  totalValue: {
    fontSize: '1.1rem',
    fontWeight: 800,
    color: '#1a1a1a',
    lineHeight: 1.1,
    margin: 0,
  },
  exLevelRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    margin: '0 16px 14px',
    background: 'white',
    borderRadius: 12,
    padding: '10px 12px',
    boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
  },
  exLevelBadge: {
    width: 32,
    height: 32,
    borderRadius: 8,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '0.85rem',
    fontWeight: 900,
    color: '#374151',
    background: '#f3f4f6',
  },
  exLevelTitle: {
    fontSize: '0.72rem',
    fontWeight: 700,
    color: '#374151',
    margin: '0 0 4px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },

  // Médailles / rangs
  medalsSection: {
    margin: '14px 16px 4px',
  },
  medalsHint: {
    fontSize: '0.7rem',
    color: '#6b7280',
    margin: '2px 0 10px',
    lineHeight: 1.4,
  },
  medalsRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(3, 1fr)',
    gap: 8,
  },
  medalCard: {
    background: 'white',
    borderRadius: 14,
    padding: '12px 10px',
    boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 4,
    textAlign: 'center',
  },
  medalLabel: {
    fontSize: '0.7rem',
    fontWeight: 700,
    color: '#6b7280',
    margin: 0,
  },
  medalBadge: {
    fontSize: '0.7rem',
    fontWeight: 800,
    borderRadius: 999,
    padding: '3px 10px',
    margin: '2px 0',
  },
  medalValue: {
    fontSize: '1rem',
    fontWeight: 800,
    color: '#1a1a1a',
    margin: 0,
  },
  exStatusCard: {
    position: 'relative',
    borderRadius: 14,
    padding: '13px 14px 14px',
    background: 'linear-gradient(120deg, #1b2a52 0%, #24407a 55%, #2f5aa8 100%)',
    overflow: 'hidden',
  },
  exStatusRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  exStatusValue: {
    fontSize: '1.2rem',
    fontWeight: 900,
    color: 'white',
    margin: '2px 0 0',
  },
  exStatusNextTxt: {
    fontSize: '0.7rem',
    color: 'rgba(255,255,255,0.62)',
    fontWeight: 700,
    margin: '8px 0 0',
  },
  exStatusDivider: {
    height: 1,
    background: 'rgba(255,255,255,0.16)',
    margin: '11px 0 10px',
  },
  exStatusLevelRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  exStatusLevelBadge: {
    width: 22,
    height: 22,
    borderRadius: 6,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '0.7rem',
    fontWeight: 900,
    color: 'white',
    background: 'rgba(255,255,255,0.16)',
  },
  exStatusLevelTitle: {
    fontSize: '0.7rem',
    fontWeight: 800,
    color: 'white',
    margin: '0 0 4px',
  },
  exStatusLevelTrack: {
    height: 5,
    background: 'rgba(255,255,255,0.18)',
    borderRadius: 99,
    overflow: 'hidden',
  },
  exStatusLevelFill: {
    height: '100%',
    borderRadius: 99,
    background: '#e4f816',
  },
  medalNoData: {
    fontSize: '0.7rem',
    color: '#6b7280',
    margin: '10px 0',
  },
  medalsMissing: {
    width: '100%',
    background: 'white',
    border: '1.5px dashed #e5e7eb',
    borderRadius: 14,
    padding: '14px',
    fontSize: '0.8rem',
    fontWeight: 600,
    color: '#6b7280',
    textAlign: 'left',
    cursor: 'pointer',
  },
  medalsStrip: {
    display: 'flex',
    gap: 8,
    overflowX: 'auto',
    overflowY: 'hidden',          // défilement horizontal uniquement
    overscrollBehaviorX: 'contain',
    WebkitOverflowScrolling: 'touch',
    paddingBottom: 2,
    marginBottom: 10,
  },
  medalChip: {
    flexShrink: 0,
    minWidth: 92,
    background: 'white',
    border: '2px solid transparent',
    borderRadius: 14,
    padding: '10px 12px',
    boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 6,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  medalChipDisabled: {
    opacity: 0.5,
    cursor: 'default',
  },
  medalChipLevel: {
    fontSize: '0.7rem',
    fontWeight: 800,
    color: '#6b7280',
    margin: '0 0 3px',
    textAlign: 'center',
  },
  medalChipLabel: {
    fontSize: '0.7rem',
    fontWeight: 700,
    color: '#6b7280',
    margin: 0,
    textAlign: 'center',
    lineHeight: 1.2,
  },
  medalDetail: {
    background: 'white',
    borderRadius: 16,
    padding: '14px 16px',
    boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
  },
  medalDetailHead: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 6,
  },
  medalDetailLabel: {
    fontSize: '0.72rem',
    fontWeight: 700,
    color: 'rgba(255,255,255,0.6)',
    margin: 0,
  },
  percentileBox: {
    background: '#f9fafb',
    borderRadius: 10,
    padding: '10px 12px',
    margin: '10px 0',
  },
  percentileMain: {
    fontSize: '0.85rem',
    fontWeight: 800,
    color: '#1a1a1a',
    margin: 0,
  },
  percentileSub: {
    fontSize: '0.7rem',
    color: '#6b7280',
    margin: '3px 0 0',
    lineHeight: 1.4,
  },
  percentileRankRow: {
    display: 'flex',
    gap: 8,
    marginTop: 10,
  },
  percentileRankCell: {
    flex: 1,
    background: 'white',
    borderRadius: 8,
    padding: '7px 10px',
    display: 'flex',
    flexDirection: 'column',
    gap: 1,
  },
  percentileRankNum: {
    fontSize: '0.9rem',
    fontWeight: 900,
    color: '#1a1a1a',
  },
  percentileRankLabel: {
    fontSize: '0.7rem',
    fontWeight: 600,
    color: '#6b7280',
  },
  baremeTable: {
    marginTop: 10,
    borderTop: '1px solid #f3f4f6',
    paddingTop: 10,
  },
  baremeTitle: {
    fontSize: '0.7rem',
    fontWeight: 800,
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    color: '#6b7280',
    margin: '0 0 6px',
  },
  baremeRow: {
    display: 'flex',
    justifyContent: 'space-between',
    padding: '5px 8px',
    borderRadius: 8,
  },
  baremeRowActive: {
    background: '#f9fafb',
  },
  baremeRank: {
    fontSize: '0.78rem',
    fontWeight: 700,
  },
  baremeKg: {
    fontSize: '0.78rem',
    fontWeight: 800,
    color: '#1a1a1a',
  },
  wrBadge: {
    fontSize: '0.7rem',
    fontWeight: 900,
    color: '#1e3a8a',
    background: '#fbbf24',
    borderRadius: 5,
    padding: '2px 6px',
    letterSpacing: '0.03em',
    flexShrink: 0,
  },
  wrGlobalBox: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    background: 'linear-gradient(90deg, #1d3a8a, #1e40af)',
    borderRadius: 10,
    padding: '10px 12px',
    margin: '10px 0',
  },
  wrGlobalSub: {
    flex: 1,
    fontSize: '0.7rem',
    fontWeight: 700,
    color: '#c7d7fb',
    margin: 0,
    lineHeight: 1.3,
  },

  // Chips
  chipsWrapper: {
    display: 'flex',
    gap: 6,
    padding: '14px 16px',
    overflowX: 'auto',
    scrollbarWidth: 'none',
    WebkitOverflowScrolling: 'touch',
    alignItems: 'center',
  },
  groupLabel: {
    fontSize: '0.7rem',
    fontWeight: 800,
    color: '#6b7280',
    textTransform: 'uppercase',
    letterSpacing: '0.07em',
    whiteSpace: 'nowrap',
    paddingLeft: 4,
  },
  chip: {
    flexShrink: 0,
    border: 'none',
    borderRadius: 20,
    padding: '6px 14px',
    fontSize: '0.8rem',
    fontWeight: 600,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    transition: 'all 0.15s',
  },
  chipActive: {
    background: 'var(--chip-bg)',
    color: 'var(--chip-text)',
    boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
  },
  chipInactive: {
    background: 'white',
    color: '#6b7280',
    boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
  },

  // Métriques
  metricsRow: {
    display: 'flex',
    gap: 10,
    padding: '0 16px 14px',
  },
  metricCard: {
    flex: 1,
    background: 'white',
    borderRadius: 14,
    padding: '12px 10px',
    boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  metricLabel: {
    fontSize: '0.7rem',
    fontWeight: 600,
    color: '#6b7280',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  metricValue: {
    fontSize: '1.1rem',
    fontWeight: 800,
    lineHeight: 1.1,
  },

  // Warning
  warningBanner: {
    margin: '0 16px 14px',
    background: '#fef9c3',
    border: '1px solid #fbbf24',
    borderRadius: 10,
    padding: '8px 12px',
    fontSize: '0.78rem',
    color: '#92400e',
    lineHeight: 1.5,
  },

  // Graphe
  chartCard: {
    margin: '0 16px 16px',
    background: 'white',
    borderRadius: 16,
    padding: '16px 4px 12px',
    boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
  },
  sciNote: {
    margin: '8px 12px 0',
    fontSize: '0.7rem',
    color: '#6b7280',
    fontStyle: 'italic',
  },

  // Section dernières séances
  section: {
    margin: '0 16px 16px',
    background: 'white',
    borderRadius: 16,
    padding: '16px',
    boxShadow: '0 1px 4px rgba(0,0,0,0.06)',
  },
  sectionTitle: {
    fontSize: '0.82rem',
    fontWeight: 700,
    color: '#374151',
    margin: '0 0 12px',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
  },
  setRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '10px 12px',
    background: '#f9fafb',
    borderRadius: 10,
  },
  setDate: {
    fontSize: '0.78rem',
    color: '#6b7280',
    flex: 1,
  },
  setRight: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-end',
    gap: 2,
  },
  setPoids: {
    fontSize: '0.88rem',
    fontWeight: 700,
    color: '#1a1a1a',
  },
  setRm: {
    fontSize: '0.72rem',
    color: 'var(--accent-fg, #6b7280)',
    fontWeight: 600,
  },

  absRecord: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    background: 'var(--header-bg)',
    borderRadius: 12,
    padding: '12px 14px',
    marginBottom: 12,
  },
  absRecordValue: {
    fontSize: '1.15rem',
    fontWeight: 900,
    color: 'var(--accent-fg-dark)',
  },
  absRecordLabel: {
    fontSize: '0.7rem',
    color: 'rgba(255,255,255,0.6)',
  },

  repsSelect: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '0.65rem 0.8rem',
    border: '1.5px solid #e5e7eb',
    borderRadius: 10,
    fontSize: '0.85rem',
    fontWeight: 600,
    color: '#1a1a1a',
    background: 'white',
    outline: 'none',
    fontFamily: 'inherit',
    marginBottom: 12,
  },
}
