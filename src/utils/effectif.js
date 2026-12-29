import { supabase } from '../supabase'
import { enLots } from './toutesLesLignes'

// Fiche d'effectif (groupe_joueurs) et appartenance au groupe (groupe_membres)
// sont deux choses : un joueur retiré garde sa fiche, avec ses postes, ses
// blessures et ses tests, mais n'apparaît plus parmi les joueurs du groupe.

// Une équipe et ses sous-groupes (Avants, 3/4…) forment une seule famille : un
// joueur peut avoir sa fiche dans l'une ou dans les autres. Tous les écrans
// lisent la famille entière, sinon une blessure se voit ici et pas là.
export function familleDe(groupeId, groupes) {
  const parId = Object.fromEntries(groupes.map(g => [g.id, g]))
  const g = parId[groupeId], parent = parId[g?.parent_id]
  const equipe = g?.type !== 'club' && parent && parent.type !== 'club' ? parent.id : groupeId
  const ids = [equipe]
  for (let i = 0; i < ids.length; i++) groupes.forEach(x => { if (x.parent_id === ids[i] && !ids.includes(x.id)) ids.push(x.id) })
  return { equipe, ids }
}

const COLONNES = 'id, groupe_id, client_id, prenom, nom, joueur_postes(poste, is_primary), '

// Joueurs d'un groupe, une ligne par joueur, avec ses postes, blessures ou tests
// réunis de toute la famille. `fiches` : toutes ses fiches dans la famille. `sansFiche` : membre qui n'a pas encore de fiche.
export async function chargerJoueurs(groupeId, relations) {
  const { data: groupes, error } = await supabase.from('groupes').select('id, type, parent_id')
  if (error) throw new Error(error.message)
  const { equipe, ids } = familleDe(groupeId, groupes)
  const [fiches, { data: membres, error: e2 }] = await Promise.all([
    enLots('groupe_joueurs', relations.startsWith('*') ? relations : COLONNES + relations, 'groupe_id', ids),
    supabase.from('groupe_membres').select('client_id, clients(prenom, nom)').eq('groupe_id', groupeId),
  ])
  if (e2) throw new Error(e2.message)
  const priorite = f => f.groupe_id === equipe ? 0 : f.groupe_id === groupeId ? 1 : 2
  const joueurs = (membres || []).map(m => {
    const siennes = fiches.filter(f => f.client_id === m.client_id).sort((a, b) => priorite(a) - priorite(b))
    const base = siennes[0] || { id: `nouveau:${m.client_id}`, client_id: m.client_id, sansFiche: true, joueur_postes: [], joueur_blessures: [], joueur_tests_physiques: [] }
    const j = { ...base, fiches: siennes.map(f => f.id), prenom: m.clients?.prenom || base.prenom || '', nom: m.clients?.nom || base.nom || '' }
    siennes.slice(1).forEach(f => Object.keys(f).forEach(k => { if (Array.isArray(f[k])) j[k] = [...(j[k] || []), ...f[k]] }))
    return j
  })
  // Joueurs saisis à la main, sans compte
  const aLaMain = fiches.filter(f => !f.client_id && (f.groupe_id === groupeId || groupeId === equipe) && ((f.prenom || '').trim() || (f.nom || '').trim())).map(f => ({ ...f, fiches: [f.id] }))
  const dedans = new Set((membres || []).map(m => m.client_id))
  return {
    joueurs: [...joueurs, ...aLaMain].sort((a, b) => (a.nom || '').localeCompare(b.nom || '', 'fr')),
    partis: fiches.filter(f => f.groupe_id === groupeId && f.client_id && !dedans.has(f.client_id)),
    equipe,
  }
}

// Membres du groupe (identifiants clients), ou null si la lecture échoue :
// dans le doute, on ne masque personne.
export async function membresDuGroupe(groupeId) {
  const { data, error } = await supabase.from('groupe_membres').select('client_id').eq('groupe_id', groupeId)
  return error || !data ? null : new Set(data.map(m => m.client_id))
}

// Un joueur saisi à la main, sans compte, n'est jamais « parti »
export function estParti(joueur, membres) {
  return !!joueur.client_id && !!membres && !membres.has(joueur.client_id)
}

// Identifiant de la fiche d'un joueur, créée dans son équipe si elle n'existe pas
export async function assurerFiche(joueur, equipeId) {
  if (!joueur.sansFiche) return joueur.id
  const { data, error } = await supabase.from('groupe_joueurs')
    .insert({ groupe_id: equipeId, client_id: joueur.client_id, prenom: joueur.prenom, nom: joueur.nom }).select('id').single()
  if (error) throw new Error(error.message)
  return data.id
}

// Blessure en cours et confirmée par le coach (un signalement de joueur est compté à part)
export function blessureConfirmee(j) {
  return (j.joueur_blessures || []).filter(b => b.statut !== 'ok' && !b.a_confirmer)
    .sort((a, b) => (b.date_debut || '').localeCompare(a.date_debut || ''))[0] || null
}

// Blessés de chaque groupe : { groupe_id: [fiche, …] }, un joueur compté une fois
export function blessesParGroupe(groupes, membres, fiches) {
  const res = {}
  groupes.forEach(g => {
    const { equipe, ids } = familleDe(g.id, groupes)
    const concernes = g.type === 'club' ? ids : [g.id]
    const dedans = new Set(membres.filter(m => concernes.includes(m.groupe_id)).map(m => m.client_id))
    const vus = {}
    fiches.forEach(f => {
      if (!ids.includes(f.groupe_id) || !blessureConfirmee(f)) return
      if (f.client_id ? dedans.has(f.client_id) : (f.groupe_id === g.id || g.id === equipe)) vus[f.client_id || f.id || `${f.prenom} ${f.nom}`] = f
    })
    res[g.id] = Object.values(vus)
  })
  return res
}

// Retire un joueur du groupe sans rien effacer d'autre que son appartenance
// (au groupe et à ses groupes de niveau).
export async function retirerDuGroupe(groupeId, clientId) {
  const { error } = await supabase.from('groupe_membres').delete().eq('groupe_id', groupeId).eq('client_id', clientId)
  if (error) throw new Error(error.message)
  const { data: fiches } = await supabase.from('groupe_joueurs').select('id').eq('groupe_id', groupeId).eq('client_id', clientId)
  if (fiches?.length) await supabase.from('groupes_niveau_membres').delete().in('joueur_id', fiches.map(f => f.id))
}

export const MESSAGE_RETRAIT = 'Retirer ce joueur du groupe ?\n\nSon compte, ses postes, ses blessures et ses tests sont conservés : tu les retrouveras si tu le rajoutes.'
