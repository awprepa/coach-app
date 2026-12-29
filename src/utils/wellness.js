// Règles de lecture du wellness, les mêmes sur tous les écrans.
// Notes de 1 à 4, 4 = le meilleur (4 = en forme, aucune douleur).
export const INDICATEURS = [['sommeil', 'Sommeil'], ['fatigue', 'Fatigue'], ['douleurs', 'Douleurs'], ['stress', 'Stress']]

// Un joueur qui n'enregistre que son poids crée une ligne sans notes : ce
// n'est pas un wellness rempli.
export const bilanRempli = w => !!w && INDICATEURS.every(([k]) => w[k] >= 1)

// Moyenne sur 4, ou null si le bilan n'est pas rempli
export const moyenneWellness = w => bilanRempli(w) ? INDICATEURS.reduce((s, [k]) => s + w[k], 0) / 4 : null

export const sur4 = v => v.toFixed(1).replace('.', ',') + '/4'

// À surveiller : moyenne de 2 ou moins, ou une note au plus bas (épuisé,
// douleurs intenses…). Renvoie la raison à afficher, ou null.
export function motifWellness(w) {
  const moy = moyenneWellness(w)
  if (moy == null) return null
  if (moy <= 2) return `Wellness bas · ${sur4(moy)}`
  const bas = INDICATEURS.filter(([k]) => w[k] === 1).map(([, l]) => l)
  return bas.length ? `${bas.join(' et ')} au plus bas · 1/4` : null
}

// Requêtes : ne garder que les bilans remplis (les notes sont écrites ensemble)
export const seulementRemplis = q => q.not('sommeil', 'is', null).gte('sommeil', 1)
