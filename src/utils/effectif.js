import { supabase } from '../supabase'

// Fiche d'effectif (groupe_joueurs) et appartenance au groupe (groupe_membres)
// sont deux choses : un joueur retiré garde sa fiche, avec ses postes, ses
// blessures et ses tests, mais n'apparaît plus parmi les joueurs du groupe.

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

// Retire un joueur du groupe sans rien effacer d'autre que son appartenance
// (au groupe et à ses groupes de niveau).
export async function retirerDuGroupe(groupeId, clientId) {
  const { error } = await supabase.from('groupe_membres').delete().eq('groupe_id', groupeId).eq('client_id', clientId)
  if (error) throw new Error(error.message)
  const { data: fiches } = await supabase.from('groupe_joueurs').select('id').eq('groupe_id', groupeId).eq('client_id', clientId)
  if (fiches?.length) await supabase.from('groupes_niveau_membres').delete().in('joueur_id', fiches.map(f => f.id))
}

export const MESSAGE_RETRAIT = 'Retirer ce joueur du groupe ?\n\nSon compte, ses postes, ses blessures et ses tests sont conservés : tu les retrouveras si tu le rajoutes.'
