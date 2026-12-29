import { supabase } from '../supabase'
import { MASTER_PROMPT } from '../pages/NutritionPlanEditor'
import { confirmer } from '../components/Dialogue'
import { isoLocal, jourLocal, joursEntre } from './dates'

// Outils communs pour réutiliser un plan nutritionnel : le charger en entier,
// le copier vers un client, ou préparer un prompt pour en créer un similaire.

export async function chargerPlanComplet(planId) {
  const [{ data: plan, error: e1 }, { data: jours, error: e2 }] = await Promise.all([
    supabase.from('nutrition_plans').select('*').eq('id', planId).single(),
    supabase.from('nutrition_plan_days').select('*, nutrition_plan_meals(*, nutrition_plan_foods(*))').eq('plan_id', planId).order('jour_numero'),
  ])
  if (e1 || e2) throw new Error((e1 || e2).message)
  return { plan, jours: jours || [] }
}

// Nombre tapé ou importé : virgule acceptée, vide = null
export const nombre = (v, decimales = 1) => {
  if (v == null || String(v).trim() === '') return null
  const n = Number(String(v).replace(',', '.'))
  return Number.isFinite(n) ? Number(n.toFixed(decimales)) : null
}

// Plan que le client suit à cette date : actif, commencé, pas terminé ; si
// plusieurs se chevauchent, celui qui a commencé le plus récemment.
const couvre = (p, iso) => p.date_debut && p.date_debut <= iso && (!p.date_fin || p.date_fin >= iso)
const plusRecent = (a, b) => (!a || b.date_debut > a.date_debut ? b : a)
export const planDuJour = (plans, iso = isoLocal()) => plans.filter(p => p.statut === 'actif' && couvre(p, iso)).reduce(plusRecent, null)

// « Actif » en base ne veut pas dire « en cours » : à venir, ou déjà terminé
export function etatPlan(p) {
  if (p.statut !== 'actif') return p.statut === 'archive' ? 'Archivé' : 'Brouillon'
  if (!p.date_debut) return 'Sans date'
  const auj = isoLocal()
  return p.date_debut > auj ? 'À venir' : p.date_fin && p.date_fin < auj ? 'Terminé' : 'Actif'
}

// Repas prévus et cochés d'un client, jour par jour. `plans` : avec
// nutrition_plan_days(jour_numero, nutrition_plan_meals(id)), actifs et archivés.
// Aujourd'hui, un repas pas encore coché n'est pas compté comme manqué.
export function adherenceParJour(plans, logs, depuis, jusqua = isoLocal()) {
  const statuts = new Map(logs.map(l => [`${l.date}|${l.meal_id}`, l.statut]))
  const jours = []
  for (let d = jourLocal(depuis); isoLocal(d) <= jusqua; d.setDate(d.getDate() + 1)) {
    const iso = isoLocal(d)
    const plan = plans.filter(p => p.statut !== 'brouillon' && couvre(p, iso)).reduce(plusRecent, null)
    if (!plan) continue
    const repas = plan.nutrition_plan_days?.find(j => j.jour_numero === joursEntre(plan.date_debut, iso) % 7 + 1)?.nutrition_plan_meals || []
    const lus = repas.map(m => statuts.get(`${iso}|${m.id}`))
    jours.push({
      iso, plan,
      prevus: iso === isoLocal() ? lus.filter(Boolean).length : repas.length,
      faits: lus.filter(x => x === 'fait' || x === 'hors_plan').length,
      sautes: lus.filter(x => x === 'saute').length,
    })
  }
  return jours
}

const parOrdre = (a, b) => (a.ordre ?? 0) - (b.ordre ?? 0)

// Plan au format d'import JSON (celui du prompt maître)
export function planVersJson(plan, jours) {
  const n = v => (v == null || v === '' ? undefined : Number(v))
  return {
    nom: plan.nom,
    description: plan.description || undefined,
    objectif_kcal_base: n(plan.objectif_kcal), objectif_prot: n(plan.objectif_prot),
    objectif_carbs: n(plan.objectif_carbs), objectif_fat: n(plan.objectif_fat),
    jours: jours.map(j => ({
      jour_numero: j.jour_numero, label: j.label, type_jour: j.type_jour || 'standard', objectif_kcal: n(j.objectif_kcal),
      repas: (j.nutrition_plan_meals || []).slice().sort(parOrdre).map(m => ({
        type: m.meal_type, nom: m.nom, kcal: n(m.kcal), prot_g: n(m.prot_g), carbs_g: n(m.carbs_g), fat_g: n(m.fat_g),
        recette: m.recette || undefined, notes: m.notes || undefined,
        aliments: (m.nutrition_plan_foods || []).slice().sort(parOrdre).map(f => ({
          nom: f.nom, quantite_g: n(f.quantite_g), kcal: n(f.kcal), prot_g: n(f.prot_g), carbs_g: n(f.carbs_g), fat_g: n(f.fat_g), fibre_g: n(f.fibre_g),
        })),
      })),
    })),
  }
}

const champsJour = d => ({ jour_numero: d.jour_numero, label: d.label, type_jour: d.type_jour || 'standard', objectif_kcal: nombre(d.objectif_kcal, 0), objectif_prot: nombre(d.objectif_prot, 0), objectif_carbs: nombre(d.objectif_carbs, 0), objectif_fat: nombre(d.objectif_fat, 0) })
const macros = x => ({ kcal: nombre(x.kcal, 0), prot_g: nombre(x.prot_g), carbs_g: nombre(x.carbs_g), fat_g: nombre(x.fat_g) })

// Total d'un repas : la somme de ses aliments (null si aucun n'a de valeur)
export function totalRepas(foods) {
  const somme = (k, dec) => foods.some(f => f[k] != null) ? nombre(foods.reduce((t, f) => t + (Number(f[k]) || 0), 0), dec) : null
  return { kcal: somme('kcal', 0), prot_g: somme('prot_g', 1), carbs_g: somme('carbs_g', 1), fat_g: somme('fat_g', 1) }
}

// Écrit un plan entier, ou rien : en cas d'échec le plan commencé est supprimé
// et une erreur est levée. `jours` : au format de la base (nutrition_plan_meals…).
export async function creerPlan(champs, jours) {
  const { data: plan, error } = await supabase.from('nutrition_plans').insert({ statut: 'brouillon', ...champs }).select().single()
  if (error || !plan) throw new Error(error?.message || 'Création impossible')
  const lj = [], lr = [], la = []
  for (const d of jours) {
    const jour = crypto.randomUUID()
    lj.push({ id: jour, plan_id: plan.id, ...champsJour(d) })
    ;(d.nutrition_plan_meals || []).slice().sort(parOrdre).forEach((m, i) => {
      const repas = crypto.randomUUID()
      lr.push({ id: repas, day_id: jour, meal_type: m.meal_type, nom: m.nom, ordre: i, recette: m.recette || null, notes: m.notes || null, ...macros(m) })
      ;(m.nutrition_plan_foods || []).slice().sort(parOrdre).forEach((f, k) => la.push({ meal_id: repas, nom: f.nom, ordre: k, quantite_g: nombre(f.quantite_g), fibre_g: nombre(f.fibre_g), ...macros(f) }))
    })
  }
  for (const [table, lignes] of [['nutrition_plan_days', lj], ['nutrition_plan_meals', lr], ['nutrition_plan_foods', la]]) {
    if (!lignes.length) continue
    const { error: e } = await supabase.from(table).insert(lignes)
    if (e) {
      await supabase.from('nutrition_plans').delete().eq('id', plan.id)
      throw new Error(e.message)
    }
  }
  return plan
}

// Remplace le contenu d'un plan. Le nouveau est d'abord écrit en entier dans un
// brouillon à part : l'ancien n'est effacé qu'une fois le nouveau en sécurité.
export async function remplacerJours(plan, champs, jours) {
  const lire = ({ error }) => { if (error) throw new Error(error.message) }
  const tampon = await creerPlan({ client_id: plan.client_id, nom: `${champs.nom} (import en cours)` }, jours)
  try {
    lire(await supabase.from('nutrition_plan_days').delete().eq('plan_id', plan.id))
    lire(await supabase.from('nutrition_plan_days').update({ plan_id: plan.id }).eq('plan_id', tampon.id))
    lire(await supabase.from('nutrition_plans').update(champs).eq('id', plan.id))
  } catch (e) {
    throw new Error(`${e.message}. Le nouveau contenu est gardé dans le brouillon « ${tampon.nom} ».`)
  }
  await supabase.from('nutrition_plans').delete().eq('id', tampon.id)
}

// Plan collé en JSON → champs du plan et jours au format de la base
export function jsonVersPlan(json) {
  return {
    champs: {
      nom: json.nom, description: json.description || null,
      objectif_kcal: nombre(json.objectif_kcal_base, 0), objectif_prot: nombre(json.objectif_prot, 0),
      objectif_carbs: nombre(json.objectif_carbs, 0), objectif_fat: nombre(json.objectif_fat, 0),
    },
    jours: json.jours.map(j => ({
      ...j,
      nutrition_plan_meals: j.repas.map((m, i) => ({ ...m, meal_type: m.type, ordre: i, nutrition_plan_foods: m.aliments.map((a, k) => ({ ...a, ordre: k })) })),
    })),
  }
}

// Copie exacte d'un plan (jours, repas, aliments) vers un client, en brouillon
// et sans dates. Renvoie l'id du nouveau plan, ou lève une erreur.
export async function dupliquerPlan(sourcePlan, jours, clientId) {
  const plan = await creerPlan({
    client_id: clientId,
    nom: `${sourcePlan.nom} (copie)`,
    description: sourcePlan.description,
    objectif_kcal: sourcePlan.objectif_kcal, objectif_prot: sourcePlan.objectif_prot,
    objectif_carbs: sourcePlan.objectif_carbs, objectif_fat: sourcePlan.objectif_fat,
  }, jours)
  return plan.id
}

// Prompt « plan similaire » : le plan de référence + les consignes du coach,
// avec la structure et les règles du prompt maître (même format d'import).
export function promptPlanSimilaire(json, consignes) {
  const structure = MASTER_PROMPT.slice(MASTER_PROMPT.indexOf('STRUCTURE JSON EXACTE'), MASTER_PROMPT.indexOf('RÈGLES ABSOLUES')).trim()
  const regles = MASTER_PROMPT.slice(MASTER_PROMPT.indexOf('RÈGLES ABSOLUES'), MASTER_PROMPT.indexOf('PROFIL DU CLIENT')).trim()
  return `Tu es un diététicien expert en nutrition sportive. Voici un plan nutritionnel que j'ai déjà utilisé avec un client (plan de référence, au format JSON). Crée un NOUVEAU plan similaire : même logique, même style de repas et d'organisation (batch cooking, aliments simples, recettes du même niveau), en appliquant les modifications demandées ci-dessous. Tout ce qui n'est pas concerné par ces modifications doit rester proche du plan de référence.

MODIFICATIONS DEMANDÉES :
${consignes.trim() || '[Écris ici ce qui change : calories, objectif, profil du client, aliments à exclure ou à ajouter…]'}

PLAN DE RÉFÉRENCE :
${JSON.stringify(json, null, 1)}

${structure}

${regles}
- Recalcule toutes les quantités, calories et macros pour qu'elles soient cohérentes avec les modifications demandées.

Réponds UNIQUEMENT avec le JSON brut du nouveau plan. Pas de markdown, pas d'explication, pas de texte avant ou après. Commence directement par { et termine par }.`
}

// Active un plan. Sans date de début, ou déjà terminé, il n'apparaîtrait pas chez
// le client : on propose lundi prochain (même durée). Le plan suivi jusque-là
// s'arrête la veille. Renvoie les champs modifiés, ou null si abandonné ; lève
// une erreur si l'enregistrement échoue.
const enClair = iso => jourLocal(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
const decale = (iso, n) => { const d = jourLocal(iso); d.setDate(d.getDate() + n); return isoLocal(d) }
export async function activerPlan(plan, prenom) {
  const today = isoLocal(), qui = prenom || 'le client'
  let { date_debut, date_fin } = plan
  if (!date_debut || (date_fin && date_fin < today)) {
    const lundi = decale(today, (8 - new Date().getDay()) % 7)
    const raison = date_debut ? 'Les dates de ce plan sont passées' : 'Ce plan n’a pas de date de début'
    if (!await confirmer(`Démarrer le ${enClair(lundi)} ?\n\n${raison} : sans cela, ${qui} ne le verrait pas.`, { action: 'Démarrer ce jour-là' })) return null
    date_fin = date_debut && date_fin ? decale(lundi, joursEntre(date_debut, date_fin)) : null
    date_debut = lundi
  }
  const { data: autres, error } = await supabase.from('nutrition_plans').select('id, nom, date_debut, date_fin')
    .eq('client_id', plan.client_id).eq('statut', 'actif').neq('id', plan.id)
  if (error) throw new Error(error.message)
  const veille = decale(date_debut, -1)
  const genants = (autres || []).filter(a => !a.date_debut || (a.date_debut <= date_debut && (!a.date_fin || a.date_fin > veille)))
  if (genants.length && !await confirmer(`Remplacer « ${genants.map(a => a.nom).join(' », « ')} » ?\n\n${date_debut > today ? `${qui[0].toUpperCase() + qui.slice(1)} le suivra jusqu’au ${enClair(veille)}, puis passera à celui-ci.` : `${qui[0].toUpperCase() + qui.slice(1)} passera à ce plan. L’ancien sera archivé, avec son historique.`}`, { action: 'Activer' })) return null
  const champs = { statut: 'actif', date_debut, date_fin: date_fin || null }
  const { error: e2 } = await supabase.from('nutrition_plans').update(champs).eq('id', plan.id)
  if (e2) throw new Error(e2.message)
  for (const a of genants) {
    const fin = a.date_debut && a.date_debut <= veille ? { date_fin: veille } : {}
    const { error: e3 } = await supabase.from('nutrition_plans').update({ ...fin, ...(veille < today || !fin.date_fin ? { statut: 'archive' } : {}) }).eq('id', a.id)
    if (e3) throw new Error(`Ce plan est actif, mais « ${a.nom} » n’a pas été arrêté : ${e3.message}`)
  }
  return champs
}
