import { useEffect, useState, useCallback } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { supabase } from '../supabase'
import { activerPlan, creerPlan, etatPlan, jsonVersPlan, nombre, remplacerJours, totalRepas } from '../utils/plansNutrition'
import { confirmer, informer, prevenir, quitterSaisie } from '../components/Dialogue'

// ─── Prompt maître IA ─────────────────────────────────────────────────────────
export const MASTER_PROMPT = `Tu es un diététicien expert en nutrition sportive. Génère un plan nutritionnel complet au format JSON strict.

STRUCTURE JSON EXACTE (respecte chaque champ) :
{
  "nom": "Nom du plan",
  "description": "Description courte du plan",
  "objectif_kcal_base": 2400,
  "objectif_prot": 180,
  "objectif_carbs": 270,
  "objectif_fat": 75,
  "jours": [
    {
      "jour_numero": 1,
      "label": "Lundi — Jour d'entraînement",
      "type_jour": "entrainement",
      "objectif_kcal": 2600,
      "repas": [
        {
          "type": "petit_dej",
          "nom": "Nom du repas",
          "kcal": 520,
          "prot_g": 35,
          "carbs_g": 60,
          "fat_g": 12,
          "recette": "Instructions de préparation en 2-4 phrases claires.",
          "aliments": [
            { "nom": "Flocons d'avoine", "quantite_g": 80, "kcal": 296, "prot_g": 10, "carbs_g": 54, "fat_g": 5, "fibre_g": 8 },
            { "nom": "Banane", "quantite_g": 100, "kcal": 89, "prot_g": 1, "carbs_g": 23, "fat_g": 0, "fibre_g": 2.6 }
          ]
        }
      ]
    }
  ]
}

RÈGLES ABSOLUES :
- "type" doit être exactement : petit_dej | dejeuner | collation | diner | collation_2
- "type_jour" doit être exactement : standard | entrainement | repos | competition | custom
- Génère exactement 7 jours (jour_numero de 1 à 7)
- Les macros des aliments doivent être cohérentes avec le total du repas (±5%)
- Les macros des repas doivent être cohérentes avec l'objectif_kcal du jour (±50 kcal)
- Jours d'entraînement : +10 à +15% de calories vs jours de repos
- Inclus une recette réaliste pour chaque repas (pas "mélanger les ingrédients")
- Respecte strictement les allergies/exclusions du profil
- Varie les aliments sur les 7 jours (pas le même repas tous les jours)

PROFIL DU CLIENT :
- Objectif : [OBJECTIF : ex. prise de masse / perte de gras / maintien / préparation combat]
- Poids : [POIDS] kg | Taille : [TAILLE] cm | Âge : [AGE] ans | Sexe : [HOMME/FEMME]
- Activité physique : [NIVEAU : ex. 5 séances/semaine musculation + 2 cardio]
- Allergies / intolérances : [ex. lactose, gluten, noix — ou "aucune"]
- Aliments exclus : [ex. viande rouge, alcool — ou "aucun"]
- Goûts et préférences : [ex. cuisine méditerranéenne, pas de poisson, aime le riz]
- Notes spéciales : [ex. boxeur en camp de préparation, 3 semaines avant combat, descente en catégorie]

Réponds UNIQUEMENT avec le JSON brut. Pas de markdown, pas d'explication, pas de texte avant ou après. Commence directement par { et termine par }.`

// ─── Validation JSON ──────────────────────────────────────────────────────────
const VALID_TYPES     = ['petit_dej', 'dejeuner', 'collation', 'diner', 'collation_2']
const VALID_JOUR_TYPE = ['standard', 'entrainement', 'repos', 'competition', 'custom']

function validateJSON(obj) {
  if (!obj || typeof obj !== 'object') return 'Le JSON doit être un objet'
  if (!obj.nom || typeof obj.nom !== 'string') return "Champ 'nom' manquant ou invalide"
  if (!Array.isArray(obj.jours) || obj.jours.length === 0) return "Champ 'jours' manquant ou vide"
  const vus = new Set()
  for (const [i, jour] of obj.jours.entries()) {
    if (!Number.isInteger(jour.jour_numero) || jour.jour_numero < 1 || jour.jour_numero > 7) return `Jour ${i + 1} : 'jour_numero' doit aller de 1 à 7`
    if (vus.has(jour.jour_numero)) return `Le jour ${jour.jour_numero} est en double`
    vus.add(jour.jour_numero)
    if (!jour.label) return `Jour ${i + 1} : champ 'label' manquant`
    if (!VALID_JOUR_TYPE.includes(jour.type_jour)) return `Jour ${i + 1} : 'type_jour' invalide (${jour.type_jour})`
    if (!Array.isArray(jour.repas)) return `Jour ${i + 1} : champ 'repas' manquant`
    for (const [j, repas] of jour.repas.entries()) {
      if (!VALID_TYPES.includes(repas.type)) return `Jour ${i + 1} repas ${j + 1} : 'type' invalide (${repas.type})`
      if (!repas.nom) return `Jour ${i + 1} repas ${j + 1} : champ 'nom' manquant`
      if (!Array.isArray(repas.aliments)) return `Jour ${i + 1} repas ${j + 1} : 'aliments' manquant`
      if (repas.aliments.some(a => !a?.nom)) return `Jour ${i + 1} repas ${j + 1} : un aliment n'a pas de nom`
    }
  }
  return null
}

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

function formatDate(iso) {
  if (!iso) return ''
  return new Date(iso + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })
}

// ─── Page principale ──────────────────────────────────────────────────────────
export default function NutritionPlanEditor() {
  const { planId } = useParams()
  const [searchParams] = useSearchParams()
  const clientId = searchParams.get('clientId')
  const navigate = useNavigate()
  const isNew = planId === 'new'

  const [tab, setTab] = useState(isNew ? 'import' : 'edit')
  const [plan, setPlan] = useState(null)
  const [client, setClient] = useState(null)
  const [loading, setLoading] = useState(!isNew)
  const [saving, setSaving] = useState(false)

  // Formulaire de base
  const [form, setForm] = useState({ nom: '', description: '', date_debut: '', date_fin: '', objectif_kcal: '', objectif_prot: '', objectif_carbs: '', objectif_fat: '' })

  // Import JSON
  const [jsonText, setJsonText] = useState('')
  const [jsonError, setJsonError] = useState(null)
  const [jsonPreview, setJsonPreview] = useState(null)
  const [importing, setImporting] = useState(false)

  // Edition
  const [days, setDays] = useState([])
  const [loadingDays, setLoadingDays] = useState(false)
  const [expandedDay, setExpandedDay] = useState(null)
  const [editingFood, setEditingFood] = useState(null) // { mealId, food }
  const [editingMeal, setEditingMeal] = useState(null) // { day, meal } ; meal null = nouveau repas
  const [editingDay, setEditingDay] = useState(null)   // jour ; sans id = nouveau jour

  // Copie du prompt
  const [promptCopied, setPromptCopied] = useState(false)

  // ── Chargement initial ────────────────────────────────────────────────────
  useEffect(() => {
    if (isNew) {
      if (clientId) loadClient(clientId)
      return
    }
    async function loadPlan() {
      const p = await chargerPlan(planId)
      if (!p) return
      loadClient(p.client_id)
      setLoading(false)
    }
    loadPlan()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planId, isNew, clientId])

  // Lit le plan et remet le formulaire à jour avec lui
  async function chargerPlan(id) {
    const { data: p, error } = await supabase.from('nutrition_plans').select('*').eq('id', id).maybeSingle()
    if (!p) { await prevenir(error ? 'Le plan n’a pas pu être chargé.\n\n' + error.message : 'Ce plan n’existe plus.'); navigate(-1); return null }
    setPlan(p)
    setForm(Object.fromEntries(['nom', 'description', 'date_debut', 'date_fin', 'objectif_kcal', 'objectif_prot', 'objectif_carbs', 'objectif_fat'].map(k => [k, p[k] ?? ''])))
    return p
  }

  async function loadClient(id) {
    const { data: c } = await supabase.from('clients').select('id, prenom, nom').eq('id', id).single()
    setClient(c)
  }

  // ── Chargement des jours (tab Édition) ───────────────────────────────────
  const loadDays = useCallback(async (pid) => {
    const { data: daysData, error } = await supabase
      .from('nutrition_plan_days')
      .select(`*, nutrition_plan_meals(*, nutrition_plan_foods(*))`)
      .eq('plan_id', pid)
      .order('jour_numero')
    if (error) prevenir('Les jours du plan n’ont pas pu être chargés.\n\n' + error.message)
    else setDays(daysData || [])
    setLoadingDays(false)
  }, [])

  useEffect(() => {
    if (tab === 'edit' && plan?.id) { setLoadingDays(true); loadDays(plan.id) }
  }, [tab, plan?.id, loadDays])

  // ── Validation JSON ───────────────────────────────────────────────────────
  function handleValidateJSON() {
    setJsonError(null)
    setJsonPreview(null)
    let parsed
    try { parsed = JSON.parse(jsonText.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')) } catch (e) { setJsonError('JSON invalide : ' + e.message); return }
    const err = validateJSON(parsed)
    if (err) { setJsonError(err); return }
    setJsonPreview(parsed)
  }

  // ── Import JSON → Supabase ────────────────────────────────────────────────
  async function handleImport() {
    if (!jsonPreview || importing) return
    const { champs, jours } = jsonVersPlan(jsonPreview)
    if (!isNew && !await confirmer(`Remplacer tout le contenu de « ${plan.nom} » ?\n\nSes jours et ses repas actuels seront effacés, et les repas déjà cochés par ${client?.prenom || 'le client'} ne compteront plus dans son suivi. Pour garder l’historique, crée plutôt un nouveau plan.`, { action: 'Remplacer', danger: true })) return
    setImporting(true)
    try {
      if (isNew) {
        const cree = await creerPlan({ ...champs, client_id: clientId }, jours)
        informer('Plan importé')
        navigate(`/nutrition/plan/${cree.id}`, { replace: true })
        setTab('edit')
      } else {
        await remplacerJours(plan, champs, jours)
        await chargerPlan(plan.id)
        setTab('edit')
        informer('Plan importé')
      }
      setJsonPreview(null)
      setJsonText('')
    } catch (e) {
      prevenir('Le plan n’a pas été importé.\n\n' + e.message)
    }
    setImporting(false)
  }

  // Sans IA : sept jours vides, à remplir à la main
  async function planVide() {
    if (importing) return
    setImporting(true)
    try {
      const cree = await creerPlan({ client_id: clientId, nom: 'Nouveau plan' }, Array.from({ length: 7 }, (_, i) => ({ jour_numero: i + 1, label: `Jour ${i + 1}` })))
      navigate(`/nutrition/plan/${cree.id}`, { replace: true })
      setTab('edit')
    } catch (e) { prevenir('Le plan n’a pas été créé.\n\n' + e.message) }
    setImporting(false)
  }

  // ── Sauvegarder les infos du plan ─────────────────────────────────────────
  async function savePlanInfo() {
    if (!plan || saving) return
    if (!form.nom.trim()) { prevenir('Donne un nom au plan.'); return }
    if (form.date_debut && form.date_fin && form.date_fin < form.date_debut) { prevenir('La fin ne peut pas être avant le début.'); return }
    setSaving(true)
    const { error } = await supabase.from('nutrition_plans').update({
      nom: form.nom.trim(),
      description: form.description || null,
      date_debut: form.date_debut || null,
      date_fin: form.date_fin || null,
      objectif_kcal: nombre(form.objectif_kcal, 0), objectif_prot: nombre(form.objectif_prot, 0),
      objectif_carbs: nombre(form.objectif_carbs, 0), objectif_fat: nombre(form.objectif_fat, 0),
    }).eq('id', plan.id)
    setSaving(false)
    if (error) { prevenir('Les infos n’ont pas été enregistrées.\n\n' + error.message); return }
    informer('Enregistré')
    chargerPlan(plan.id)
  }

  // ── Changer le statut ─────────────────────────────────────────────────────
  async function changeStatut(statut) {
    if (!plan || statut === plan.statut) return
    try {
      let champs = { statut }
      if (statut === 'actif') {
        // Dates prises dans le formulaire (même pas encore enregistrées)
        champs = await activerPlan({ ...plan, date_debut: form.date_debut || null, date_fin: form.date_fin || null }, client?.prenom)
        if (!champs) return
      } else {
        if (plan.statut === 'actif' && !await confirmer(`${statut === 'archive' ? 'Archiver' : 'Remettre en brouillon'} ce plan ?\n\n${client?.prenom || 'Le client'} ne le verra plus.`, { action: statut === 'archive' ? 'Archiver' : 'Remettre en brouillon' })) return
        const { error } = await supabase.from('nutrition_plans').update(champs).eq('id', plan.id)
        if (error) throw new Error(error.message)
      }
      setPlan(p => ({ ...p, ...champs }))
      if (statut === 'actif') setForm(f => ({ ...f, date_debut: champs.date_debut, date_fin: champs.date_fin || '' }))
    } catch (e) { prevenir('Le statut n’a pas été changé comme prévu.\n\n' + e.message) }
  }

  // ── Copier le prompt ──────────────────────────────────────────────────────
  function copyPrompt() {
    navigator.clipboard.writeText(MASTER_PROMPT).then(() => {
      setPromptCopied(true)
      setTimeout(() => setPromptCopied(false), 2500)
    })
  }

  // ── Edition du contenu ────────────────────────────────────────────────────
  // Chaque écriture renvoie true si elle a réussi ; la fenêtre ne se ferme
  // qu'à cette condition, pour ne rien perdre de ce qui a été tapé.
  async function ecrire(requete, echec) {
    const { error } = await requete
    if (error) prevenir(`${echec}\n\n${error.message}`)
    return !error
  }

  // Les totaux d'un repas suivent ses aliments
  async function recalculer(mealId) {
    const { data, error } = await supabase.from('nutrition_plan_foods').select('kcal, prot_g, carbs_g, fat_g').eq('meal_id', mealId)
    if (!error && data.length) await ecrire(supabase.from('nutrition_plan_meals').update(totalRepas(data)).eq('id', mealId), 'Le total du repas n’a pas été mis à jour.')
    loadDays(plan.id)
  }

  async function saveFood(mealId, food) {
    const champs = { nom: food.nom.trim(), quantite_g: nombre(food.quantite_g), kcal: nombre(food.kcal, 0), prot_g: nombre(food.prot_g), carbs_g: nombre(food.carbs_g), fat_g: nombre(food.fat_g) }
    const repas = days.flatMap(d => d.nutrition_plan_meals || []).find(m => m.id === mealId)
    const ordre = Math.max(-1, ...(repas?.nutrition_plan_foods || []).map(f => f.ordre ?? 0)) + 1
    const ok = await ecrire(food.id
      ? supabase.from('nutrition_plan_foods').update(champs).eq('id', food.id)
      : supabase.from('nutrition_plan_foods').insert({ meal_id: mealId, ordre, ...champs }), 'L’aliment n’a pas été enregistré.')
    if (!ok) return
    setEditingFood(null)
    recalculer(mealId)
  }

  async function deleteFood(food, mealId) {
    if (!await confirmer(`Supprimer « ${food.nom} » ?`, { action: 'Supprimer', danger: true })) return
    if (!await ecrire(supabase.from('nutrition_plan_foods').delete().eq('id', food.id), 'L’aliment n’a pas été supprimé.')) return
    setEditingFood(null)
    recalculer(mealId)
  }

  async function saveMeal(day, meal, f) {
    const champs = { nom: f.nom.trim(), meal_type: f.meal_type, recette: f.recette.trim() || null, notes: f.notes.trim() || null }
    // Un repas sans aliments garde les valeurs tapées ici
    if (!meal?.nutrition_plan_foods?.length) Object.assign(champs, { kcal: nombre(f.kcal, 0), prot_g: nombre(f.prot_g), carbs_g: nombre(f.carbs_g), fat_g: nombre(f.fat_g) })
    if (meal) {
      if (!await ecrire(supabase.from('nutrition_plan_meals').update(champs).eq('id', meal.id), 'Le repas n’a pas été enregistré.')) return
    } else {
      // Placé après les repas du même moment de la journée, ou d'avant
      const rang = t => VALID_TYPES.indexOf(t)
      const repas = (day.nutrition_plan_meals || []).slice().sort((a, b) => a.ordre - b.ordre)
      const place = repas.reduce((p, m, i) => rang(m.meal_type) <= rang(f.meal_type) ? i + 1 : p, 0)
      if (!await ecrire(supabase.from('nutrition_plan_meals').insert({ day_id: day.id, ordre: place, ...champs }), 'Le repas n’a pas été ajouté.')) return
      for (const [i, m] of repas.entries()) {
        const ordre = i < place ? i : i + 1
        if (m.ordre !== ordre && !await ecrire(supabase.from('nutrition_plan_meals').update({ ordre }).eq('id', m.id), 'L’ordre des repas n’a pas été mis à jour.')) break
      }
    }
    setEditingMeal(null)
    loadDays(plan.id)
  }

  async function deleteMeal(meal) {
    if (!await confirmer(`Supprimer le repas « ${meal.nom} » ?\n\nSes aliments et sa recette seront effacés, et il disparaîtra du suivi de ${client?.prenom || 'ce client'}.`, { action: 'Supprimer', danger: true })) return
    if (!await ecrire(supabase.from('nutrition_plan_meals').delete().eq('id', meal.id), 'Le repas n’a pas été supprimé.')) return
    setEditingMeal(null)
    loadDays(plan.id)
  }

  async function saveDay(day, f) {
    const champs = { label: f.label.trim(), type_jour: f.type_jour, objectif_kcal: nombre(f.objectif_kcal, 0) }
    const ok = await ecrire(day.id
      ? supabase.from('nutrition_plan_days').update(champs).eq('id', day.id)
      : supabase.from('nutrition_plan_days').insert({ plan_id: plan.id, jour_numero: day.jour_numero, ...champs }), 'Le jour n’a pas été enregistré.')
    if (!ok) return
    setEditingDay(null)
    loadDays(plan.id)
  }

  async function deleteDay(day) {
    if (!await confirmer(`Supprimer le jour ${day.jour_numero} ?\n\nSes ${(day.nutrition_plan_meals || []).length} repas seront effacés. ${client?.prenom || 'Le client'} n’aura aucun repas prévu ce jour-là.`, { action: 'Supprimer', danger: true })) return
    if (!await ecrire(supabase.from('nutrition_plan_days').delete().eq('id', day.id), 'Le jour n’a pas été supprimé.')) return
    setEditingDay(null)
    loadDays(plan.id)
  }
  const jourManquant = [1, 2, 3, 4, 5, 6, 7].find(n => !days.some(d => d.jour_numero === n))

  // ─────────────────────────────────────────────────────────────────────────
  if (loading) return <div style={{ textAlign: 'center', padding: '3rem', color: '#6b7280', fontFamily: 'system-ui' }}>Chargement…</div>

  const cid = isNew ? clientId : plan?.client_id
  const planStatut = plan?.statut || 'brouillon'

  return (
    <div style={S.page}>
      <div style={S.inner}>

        {/* ── Header ─────────────────────────────────────────────────── */}
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: '1.5rem' }}>
          <button onClick={() => navigate(cid ? `/nutrition/${cid}` : '/nutrition')} style={S.backBtn}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="15 18 9 12 15 6"/>
            </svg>
          </button>
          <div style={{ flex: 1, minWidth: 0 }}>
            {isNew ? (
              <h1 style={S.title}>Nouveau plan nutritionnel</h1>
            ) : (
              <>
                <h1 style={{ ...S.title, marginBottom: 4 }}>{plan?.nom || 'Plan sans nom'}</h1>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {client && <span style={{ fontSize: '0.8rem', color: '#6b7280', fontWeight: 500 }}>{client.prenom} {client.nom}</span>}
                  {plan?.date_debut && <span style={{ fontSize: '0.75rem', color: '#6b7280' }}>• {formatDate(plan.date_debut)}{plan.date_fin ? ` → ${formatDate(plan.date_fin)}` : ''}</span>}
                </div>
              </>
            )}
          </div>

          {/* Statut + actions */}
          {!isNew && plan && (
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {['brouillon', 'actif', 'archive'].map(s => (
                <button key={s} onClick={() => changeStatut(s)} style={{
                  ...S.statutBtn,
                  background: planStatut === s ? '#1a1a1a' : '#f3f4f6',
                  color: planStatut === s ? '#e4f816' : '#4b5563',
                }}>
                  {s === 'brouillon' ? 'Brouillon' : s === 'archive' ? 'Archivé' : planStatut === 'actif' ? etatPlan(plan) : 'Actif'}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* ── Infos plan (si existant) ────────────────────────────────── */}
        {!isNew && plan && (
          <div style={S.infoCard}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '0.75rem' }}>
              <div>
                <label style={S.label}>Nom du plan</label>
                <input value={form.nom} onChange={e => setForm(f => ({ ...f, nom: e.target.value }))} style={S.input} />
              </div>
              <div>
                <label style={S.label}>Description</label>
                <input value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} style={S.input} placeholder="Optionnel" />
              </div>
              <div>
                <label style={S.label}>Date début</label>
                <input type="date" value={form.date_debut} onChange={e => setForm(f => ({ ...f, date_debut: e.target.value }))} style={S.input} />
              </div>
              <div>
                <label style={S.label}>Date fin</label>
                <input type="date" value={form.date_fin} onChange={e => setForm(f => ({ ...f, date_fin: e.target.value }))} style={S.input} />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.75rem', marginBottom: '0.75rem' }}>
              {[
                { key: 'objectif_kcal', label: 'Kcal/j' },
                { key: 'objectif_prot', label: 'Prot (g)' },
                { key: 'objectif_carbs', label: 'Gluc (g)' },
                { key: 'objectif_fat', label: 'Lip (g)' },
              ].map(f => (
                <div key={f.key}>
                  <label style={S.label}>{f.label}</label>
                  <input type="number" value={form[f.key]} onChange={e => setForm(p => ({ ...p, [f.key]: e.target.value }))} style={S.input} placeholder="—" />
                </div>
              ))}
            </div>
            <button onClick={savePlanInfo} disabled={saving} style={S.saveBtn}>
              {saving ? 'Enregistrement…' : 'Enregistrer les infos'}
            </button>
          </div>
        )}

        {/* ── Onglets ─────────────────────────────────────────────────── */}
        <div style={S.tabs}>
          {[
            ...(!isNew ? [{ key: 'edit', label: 'Édition' }] : []),
            { key: 'import', label: 'Import IA' },
            { key: 'prompt', label: 'Prompt IA' },
          ].map(t => (
            <button key={t.key} onClick={() => setTab(t.key)} style={{
              ...S.tab,
              background: tab === t.key ? '#1a1a1a' : 'white',
              color: tab === t.key ? '#e4f816' : '#4b5563',
              borderColor: tab === t.key ? '#1a1a1a' : '#e5e7eb',
            }}>
              {t.label}
            </button>
          ))}
        </div>

        {/* ══════════════════════════════════════════════════════════════ */}
        {/* TAB : IMPORT IA                                               */}
        {/* ══════════════════════════════════════════════════════════════ */}
        {tab === 'import' && (
          <div>
            {isNew && (
              <p style={{ fontSize: '0.83rem', color: '#6b7280', margin: '0 0 1rem' }}>
                Tu préfères tout écrire toi-même ? <button onClick={planVide} disabled={importing} style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', fontWeight: 700, color: '#374151', textDecoration: 'underline', cursor: 'pointer' }}>Partir d’un plan vide</button>
              </p>
            )}
            <p style={{ fontSize: '0.83rem', color: '#6b7280', marginBottom: '0.75rem', lineHeight: 1.5 }}>
              Génère un plan dans ChatGPT ou Claude avec le prompt de l'onglet "Prompt IA", puis colle le JSON ici.
            </p>

            <textarea
              value={jsonText}
              onChange={e => { setJsonText(e.target.value); setJsonError(null); setJsonPreview(null) }}
              placeholder='Colle le JSON ici…  {"nom": "Plan nutrition", "jours": [...]}'
              style={S.textarea}
              spellCheck={false}
            />

            {jsonError && (
              <div style={{ background: '#fee2e2', border: '1.5px solid #fca5a5', borderRadius: 10, padding: '0.65rem 1rem', marginBottom: '0.75rem', fontSize: '0.8rem', color: '#dc2626', fontWeight: 600 }}>
                {jsonError}
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginBottom: '1rem' }}>
              <button onClick={handleValidateJSON} disabled={!jsonText.trim()} style={{ ...S.saveBtn, flex: 1 }}>
                Valider le JSON
              </button>
              {jsonText && <button onClick={() => { setJsonText(''); setJsonError(null); setJsonPreview(null) }} style={S.cancelBtn}>Effacer</button>}
            </div>

            {/* Prévisualisation */}
            {jsonPreview && (
              <div style={S.previewCard}>
                <div style={S.previewHeader}>
                  <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#166534', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    JSON valide, aperçu
                  </span>
                </div>
                <div style={{ padding: '1rem' }}>
                  <div style={{ fontWeight: 800, fontSize: '1rem', color: '#1a1a1a', marginBottom: 4 }}>{jsonPreview.nom}</div>
                  {jsonPreview.description && <div style={{ fontSize: '0.78rem', color: '#6b7280', marginBottom: 8 }}>{jsonPreview.description}</div>}
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
                    {[
                      jsonPreview.objectif_kcal_base && `${jsonPreview.objectif_kcal_base} kcal`,
                      jsonPreview.objectif_prot && `P ${jsonPreview.objectif_prot}g`,
                      jsonPreview.objectif_carbs && `G ${jsonPreview.objectif_carbs}g`,
                      jsonPreview.objectif_fat && `L ${jsonPreview.objectif_fat}g`,
                    ].filter(Boolean).map((v, i) => (
                      <span key={i} style={{ fontSize: '0.75rem', fontWeight: 700, background: '#f3f4f6', padding: '3px 10px', borderRadius: 20, color: '#374151' }}>{v}</span>
                    ))}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {jsonPreview.jours.map(jour => (
                      <div key={jour.jour_numero} style={{ background: '#f9fafb', borderRadius: 10, padding: '8px 12px' }}>
                        <div style={{ fontWeight: 700, fontSize: '0.83rem', color: '#1a1a1a', marginBottom: 3 }}>
                          <span style={{ color: TYPE_JOUR_CONFIG[jour.type_jour]?.color || '#374151', marginRight: 6 }}>●</span>
                          J{jour.jour_numero} — {jour.label}
                          {jour.objectif_kcal && <span style={{ color: '#6b7280', fontWeight: 500, marginLeft: 6 }}>{jour.objectif_kcal} kcal</span>}
                        </div>
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                          {jour.repas.map((r, i) => (
                            <span key={i} style={{ fontSize: '0.75rem', background: 'white', border: '1px solid #e5e7eb', padding: '2px 8px', borderRadius: 10, color: '#6b7280', fontWeight: 600 }}>
                              {MEAL_LABELS[r.type] || r.type} · {r.aliments?.length || 0} aliments
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <div style={{ padding: '0 1rem 1rem' }}>
                  <button onClick={handleImport} disabled={importing} style={{ ...S.saveBtn, width: '100%' }}>
                    {importing ? 'Importation en cours…' : `Importer ce plan (${jsonPreview.jours.length} jours)`}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════ */}
        {/* TAB : ÉDITION                                                 */}
        {/* ══════════════════════════════════════════════════════════════ */}
        {tab === 'edit' && !isNew && (
          <div>
            {loadingDays ? (
              <div style={{ textAlign: 'center', color: '#6b7280', padding: '2rem 0' }}>Chargement…</div>
            ) : days.length === 0 ? (
              <div style={{ textAlign: 'center', color: '#6b7280', padding: '2rem 0' }}>
                Aucun jour pour l’instant. Ajoute-les ici, ou importe un plan dans l’onglet « Import IA ».
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {days.map(day => (
                  <DayAccordion
                    key={day.id}
                    day={day}
                    expanded={expandedDay === day.id}
                    onToggle={() => setExpandedDay(expandedDay === day.id ? null : day.id)}
                    onEditFood={(mealId, food) => setEditingFood({ mealId, food })}
                    onEditMeal={(meal) => setEditingMeal({ day, meal })}
                    onEditDay={() => setEditingDay(day)}
                  />
                ))}
              </div>
            )}
            {!loadingDays && jourManquant && (
              <button onClick={() => setEditingDay({ jour_numero: jourManquant })} style={{ ...S.cancelBtn, marginTop: 10 }}>+ Ajouter le jour {jourManquant}</button>
            )}
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════ */}
        {/* TAB : PROMPT IA                                               */}
        {/* ══════════════════════════════════════════════════════════════ */}
        {tab === 'prompt' && (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
              <div>
                <p style={{ fontWeight: 800, fontSize: '0.97rem', color: '#1a1a1a', margin: '0 0 3px' }}>
                  Prompt maître — Génération de plan nutrition
                </p>
                <p style={{ fontSize: '0.75rem', color: '#6b7280', margin: 0 }}>
                  Copie ce prompt dans ChatGPT ou Claude, remplis le profil du client, et colle le JSON résultant dans l'onglet "Import IA".
                </p>
              </div>
              <button onClick={copyPrompt} style={{ ...S.saveBtn, flexShrink: 0, marginLeft: 12 }}>
                {promptCopied ? 'Copié' : 'Copier'}
              </button>
            </div>
            <div style={S.promptBox}>
              <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: '0.75rem', lineHeight: 1.6, color: '#374151', fontFamily: 'Menlo, Monaco, "Courier New", monospace' }}>
                {MASTER_PROMPT}
              </pre>
            </div>
            <button onClick={copyPrompt} style={{ ...S.saveBtn, width: '100%', marginTop: '0.75rem' }}>
              {promptCopied ? 'Prompt copié' : 'Copier le prompt complet'}
            </button>
          </div>
        )}
      </div>

      {/* ── Modal édition aliment ──────────────────────────────────── */}
      {editingFood && (
        <FoodEditModal
          mealId={editingFood.mealId}
          food={editingFood.food}
          onSave={saveFood}
          onDelete={deleteFood}
          onClose={() => setEditingFood(null)}
        />
      )}

      {/* ── Modal édition repas ────────────────────────────────────── */}
      {editingMeal && (
        <MealEditModal
          meal={editingMeal.meal}
          onSave={f => saveMeal(editingMeal.day, editingMeal.meal, f)}
          onDelete={() => deleteMeal(editingMeal.meal)}
          onClose={() => setEditingMeal(null)}
        />
      )}
      {editingDay && (
        <DayEditModal day={editingDay} onSave={f => saveDay(editingDay, f)} onDelete={() => deleteDay(editingDay)} onClose={() => setEditingDay(null)} />
      )}
    </div>
  )
}

// ─── Accordion jour ───────────────────────────────────────────────────────────
function DayAccordion({ day, expanded, onToggle, onEditFood, onEditMeal, onEditDay }) {
  const tc = TYPE_JOUR_CONFIG[day.type_jour] || TYPE_JOUR_CONFIG.standard
  const totalKcal = (day.nutrition_plan_meals || []).reduce((s, m) => s + (m.kcal || 0), 0)

  return (
    <div style={S.dayCard}>
      <button onClick={onToggle} style={S.dayHeader}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
          <div style={{ width: 8, height: 8, borderRadius: '50%', background: tc.color, flexShrink: 0 }} />
          <div>
            <span style={{ fontWeight: 800, fontSize: '0.9rem', color: '#1a1a1a' }}>J{day.jour_numero} — {day.label}</span>
            <div style={{ fontSize: '0.75rem', color: '#6b7280', marginTop: 1 }}>
              {tc.label} · {(day.nutrition_plan_meals || []).length} repas
              {totalKcal > 0 && ` · ${totalKcal} kcal`}
            </div>
          </div>
        </div>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9ca3af" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
          style={{ transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s', flexShrink: 0 }}>
          <polyline points="6 9 12 15 18 9"/>
        </svg>
      </button>

      {expanded && (
        <div style={{ padding: '0.75rem 1rem 1rem', borderTop: '1px solid #f3f4f6' }}>
          {(day.nutrition_plan_meals || []).length === 0 ? (
            <p style={{ color: '#6b7280', fontSize: '0.78rem', margin: 0, fontStyle: 'italic' }}>Aucun repas</p>
          ) : (
            (day.nutrition_plan_meals || [])
              .sort((a, b) => a.ordre - b.ordre)
              .map(meal => (
                <MealBlock key={meal.id} meal={meal} onEditFood={onEditFood} onEditMeal={onEditMeal} />
              ))
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            <button onClick={() => onEditMeal(null)} style={S.cancelBtn}>+ Ajouter un repas</button>
            <button onClick={onEditDay} style={S.cancelBtn}>Modifier ce jour</button>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Bloc repas ───────────────────────────────────────────────────────────────
function MealBlock({ meal, onEditFood, onEditMeal }) {
  const [showRecette, setShowRecette] = useState(false)
  return (
    <div style={{ marginBottom: '0.875rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
        <div>
          <span style={{ fontWeight: 700, fontSize: '0.83rem', color: '#1a1a1a' }}>{MEAL_LABELS[meal.meal_type]} — {meal.nom}</span>
          <div style={{ fontSize: '0.75rem', color: '#6b7280', marginTop: 1 }}>
            {[meal.kcal && `${meal.kcal} kcal`, meal.prot_g && `P ${virgule(meal.prot_g)} g`, meal.carbs_g && `G ${virgule(meal.carbs_g)} g`, meal.fat_g && `L ${virgule(meal.fat_g)} g`].filter(Boolean).join(' · ')}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 5 }}>
          {meal.recette && (
            <button onClick={() => setShowRecette(v => !v)} style={S.smallBtn} title="Recette">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>
              </svg>
            </button>
          )}
          <button onClick={() => onEditMeal(meal)} style={S.smallBtn} title="Modifier le repas" aria-label="Modifier le repas">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
            </svg>
          </button>
          <button onClick={() => onEditFood(meal.id, null)} style={{ ...S.smallBtn, background: '#f0fdf4', color: '#16a34a' }} title="Ajouter un aliment" aria-label="Ajouter un aliment">+</button>
        </div>
      </div>

      {showRecette && meal.recette && (
        <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '0.5rem 0.75rem', marginBottom: 6, fontSize: '0.75rem', color: '#92400e', lineHeight: 1.5 }}>
          {meal.recette}
        </div>
      )}

      {(meal.nutrition_plan_foods || []).sort((a, b) => a.ordre - b.ordre).map(food => (
        <div role="button" tabIndex={0} key={food.id} style={S.foodRow} onClick={() => onEditFood(meal.id, food)}>
          <span style={{ fontWeight: 600, fontSize: '0.78rem', color: '#374151', flex: 1 }}>{food.nom}</span>
          <span style={{ fontSize: '0.75rem', color: '#6b7280' }}>
            {food.quantite_g ? `${virgule(food.quantite_g)} g` : ''}{food.kcal ? ` · ${food.kcal} kcal` : ''}
          </span>
        </div>
      ))}
    </div>
  )
}

// ─── Fenêtres de saisie ───────────────────────────────────────────────────────
// `champs` : [clé, libellé, options]. La fenêtre garde ce qui est tapé si
// l'enregistrement échoue, et demande avant de se fermer si quelque chose a changé.
function Fenetre({ titre, depart, champs, nouveau, onSave, onDelete, onClose, note }) {
  const [f, setF] = useState(depart)
  const [envoi, setEnvoi] = useState(false)
  const fermer = () => quitterSaisie(JSON.stringify(f) !== JSON.stringify(depart), onClose)
  const obligatoire = champs[0][0]
  async function valider() {
    if (envoi) return
    if (!f[obligatoire].trim()) { prevenir('Indique un nom.'); return }
    const faux = champs.find(([k, , o]) => o?.nombre && String(f[k]).trim() && nombre(f[k]) == null)
    if (faux) { prevenir(`« ${f[faux[0]]} » n’est pas un nombre (${faux[1]}).`); return }
    setEnvoi(true)
    await onSave(f)
    setEnvoi(false)
  }
  return (
    <div style={S.overlay} onClick={fermer}>
      <div role="dialog" aria-modal="true" aria-label={titre} style={S.sheet} onClick={e => e.stopPropagation()}>
        <p style={{ fontWeight: 800, fontSize: '1rem', margin: '0 0 1rem', color: '#1a1a1a' }}>{titre}</p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem', marginBottom: '1rem' }}>
          {champs.map(([k, label, o = {}], i) => (
            <label key={k} style={{ gridColumn: o.nombre ? undefined : '1 / -1' }}>
              <span style={S.label}>{label}</span>
              {o.choix
                ? <select value={f[k]} onChange={e => setF(p => ({ ...p, [k]: e.target.value }))} style={S.input}>{o.choix.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                : o.long
                  ? <textarea value={f[k]} onChange={e => setF(p => ({ ...p, [k]: e.target.value }))} style={{ ...S.input, minHeight: 80, resize: 'vertical' }} />
                  : <input value={f[k]} onChange={e => setF(p => ({ ...p, [k]: e.target.value }))} inputMode={o.nombre ? 'decimal' : undefined} autoFocus={i === 0} style={S.input} />}
            </label>
          ))}
        </div>
        {note && <p style={{ fontSize: '0.78rem', color: '#6b7280', margin: '0 0 1rem' }}>{note}</p>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          {!nouveau && <button onClick={onDelete} style={{ ...S.cancelBtn, background: '#fee2e2', color: '#b91c1c', marginRight: 'auto' }}>Supprimer</button>}
          <button onClick={fermer} style={S.cancelBtn}>Annuler</button>
          <button onClick={valider} disabled={envoi} style={{ ...S.saveBtn, opacity: envoi ? 0.6 : 1 }}>{envoi ? 'Enregistrement…' : nouveau ? 'Ajouter' : 'Enregistrer'}</button>
        </div>
      </div>
    </div>
  )
}

const virgule = v => v == null ? '' : String(v).replace('.', ',')
const MACROS = [['kcal', 'Calories (kcal)', { nombre: true }], ['prot_g', 'Protéines (g)', { nombre: true }], ['carbs_g', 'Glucides (g)', { nombre: true }], ['fat_g', 'Lipides (g)', { nombre: true }]]
const lireMacros = x => Object.fromEntries(MACROS.map(([k]) => [k, virgule(x?.[k])]))

function FoodEditModal({ mealId, food, onSave, onDelete, onClose }) {
  const [depart] = useState({ nom: food?.nom || '', quantite_g: virgule(food?.quantite_g), ...lireMacros(food) })
  return <Fenetre titre={food ? 'Modifier l’aliment' : 'Ajouter un aliment'} nouveau={!food} depart={depart} onClose={onClose}
    champs={[['nom', 'Nom'], ['quantite_g', 'Quantité (g)', { nombre: true }], ...MACROS]}
    note="Le total du repas est recalculé à partir de ses aliments."
    onSave={f => onSave(mealId, { ...f, id: food?.id })} onDelete={() => onDelete(food, mealId)} />
}

function MealEditModal({ meal, onSave, onDelete, onClose }) {
  const [depart] = useState({ nom: meal?.nom || '', meal_type: meal?.meal_type || 'petit_dej', recette: meal?.recette || '', notes: meal?.notes || '', ...lireMacros(meal) })
  const calcule = meal?.nutrition_plan_foods?.length > 0
  return <Fenetre titre={meal ? 'Modifier le repas' : 'Ajouter un repas'} nouveau={!meal} depart={depart} onClose={onClose}
    champs={[['nom', 'Nom du repas'], ['meal_type', 'Moment', { choix: Object.entries(MEAL_LABELS) }], ['recette', 'Recette', { long: true }], ['notes', 'Notes'], ...(calcule ? [] : MACROS)]}
    note={calcule ? null : 'Tu pourras ensuite ajouter ses aliments : les totaux se calculeront tout seuls.'}
    onSave={onSave} onDelete={onDelete} />
}

function DayEditModal({ day, onSave, onDelete, onClose }) {
  const [depart] = useState({ label: day.label || `Jour ${day.jour_numero}`, type_jour: day.type_jour || 'standard', objectif_kcal: virgule(day.objectif_kcal) })
  return <Fenetre titre={`Jour ${day.jour_numero}`} nouveau={!day.id} depart={depart} onClose={onClose}
    champs={[['label', 'Nom du jour'], ['type_jour', 'Type de jour', { choix: Object.entries(TYPE_JOUR_CONFIG).map(([k, t]) => [k, t.label]) }], ['objectif_kcal', 'Objectif (kcal)', { nombre: true }]]}
    onSave={onSave} onDelete={onDelete} />
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const S = {
  page: { background: '#fafafa', minHeight: '100vh', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  inner: { maxWidth: 800, margin: '0 auto', padding: '2rem 1.25rem' },
  backBtn: {
    width: 36, height: 36, borderRadius: 10, border: '1.5px solid #e5e7eb',
    background: 'white', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
    color: '#374151', flexShrink: 0,
  },
  title: { fontSize: '1.4rem', fontWeight: 800, color: '#1a1a1a', margin: 0, letterSpacing: '-0.02em' },
  statutBtn: { fontSize: '0.75rem', fontWeight: 700, padding: '5px 10px', borderRadius: 8, border: 'none', cursor: 'pointer' },
  infoCard: { background: 'white', borderRadius: 16, padding: '1rem 1.25rem', border: '1.5px solid #f0f0f0', marginBottom: '1.25rem' },
  label: { display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.3rem' },
  input: {
    width: '100%', boxSizing: 'border-box', padding: '0.55rem 0.75rem',
    border: '1.5px solid #e5e7eb', borderRadius: 10, fontSize: '0.88rem', outline: 'none',
    color: '#1a1a1a', background: 'white', fontFamily: 'inherit',
  },
  tabs: { display: 'flex', gap: 6, marginBottom: '1.25rem', flexWrap: 'wrap' },
  tab: { padding: '0.5rem 0.875rem', borderRadius: 8, border: '1.5px solid', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' },
  textarea: {
    width: '100%', boxSizing: 'border-box', minHeight: 180, padding: '0.75rem',
    border: '1.5px solid #e5e7eb', borderRadius: 12, fontSize: '0.8rem', fontFamily: 'Menlo, Monaco, "Courier New", monospace',
    resize: 'vertical', outline: 'none', color: '#374151', marginBottom: '0.75rem',
  },
  saveBtn: {
    padding: '0.7rem 1.25rem', background: '#1a1a1a', color: '#e4f816',
    border: 'none', borderRadius: 10, fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer',
  },
  cancelBtn: {
    padding: '0.7rem 1rem', background: '#f3f4f6', color: '#374151',
    border: 'none', borderRadius: 10, fontWeight: 700, fontSize: '0.85rem', cursor: 'pointer',
  },
  previewCard: { background: 'white', border: '1.5px solid #86efac', borderRadius: 14 },
  previewHeader: { background: '#f0fdf4', borderRadius: '14px 14px 0 0', padding: '0.6rem 1rem', borderBottom: '1px solid #86efac' },
  promptBox: {
    background: '#1a1a1a', borderRadius: 14, padding: '1.25rem',
    maxHeight: 480, overflowY: 'auto',
    border: '1.5px solid #374151',
  },
  dayCard: { background: 'white', borderRadius: 14, border: '1.5px solid #f0f0f0', overflow: 'hidden' },
  dayHeader: {
    width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '12px 14px', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left',
  },
  foodRow: {
    display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px',
    background: '#f9fafb', borderRadius: 8, marginBottom: 3, cursor: 'pointer',
  },
  smallBtn: {
    width: 34, height: 34, borderRadius: 8, border: '1px solid #e5e7eb', background: '#f9fafb',
    cursor: 'pointer', fontSize: '0.75rem', display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  overlay: {
    position: 'fixed', inset: 0, zIndex: 200,
    background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '2rem 1rem', overflowY: 'auto',
  },
  sheet: {
    background: 'white', borderRadius: 16,
    padding: '1.4rem', width: '100%', maxWidth: 520, boxSizing: 'border-box',
  },
}
