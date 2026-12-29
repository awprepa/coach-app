// Un modèle de séance se modifie dans l'éditeur normal, à travers une séance
// provisoire. On retient ici d'où elle vient : { modele: id } ou { dossier: nom }.
const CLE = 'modeles_en_edition'
const lire = () => { try { return JSON.parse(localStorage.getItem(CLE)) || {} } catch { return {} } }

export const origineDe = seanceId => lire()[seanceId] || {}
export const seanceDuModele = modeleId => Object.entries(lire()).find(([, o]) => o.modele === modeleId)?.[0]
export function noterOrigine(seanceId, origine) {
  const tout = lire()
  if (origine) tout[seanceId] = origine
  else delete tout[seanceId]
  localStorage.setItem(CLE, JSON.stringify(tout))
}
