// Joueurs de groupe qui ont, en plus du programme du groupe, un programme
// personnalisé en cours (programme rattaché au joueur, sans groupe) :
// ils apparaissent aussi dans la liste des clients du coach.
export function idsAvecProgrammePerso(programmes) {
  const maintenant = new Date()
  const ids = new Set()
  ;(programmes || []).forEach(p => {
    if (!p.client_id || p.groupe_id) return
    if (p.date_debut) {
      const fin = new Date(p.date_debut + 'T00:00:00')
      fin.setDate(fin.getDate() + (p.semaines || 0) * 7)
      if (fin < maintenant) return // programme terminé
    }
    ids.add(p.client_id)
  })
  return ids
}
