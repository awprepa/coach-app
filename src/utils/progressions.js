// Consignes d'un exercice pour une semaine : le bloc de progression actif
// prime sur les valeurs de base.
export function progressionActive(ex, semaine) {
  return (ex?.progressions || []).find(p => semaine >= (p.semaine_debut || 1) && semaine <= (p.semaine_fin || 999)) || null
}

export function consignesSemaine(ex, semaine) {
  const prog = progressionActive(ex, semaine)
  return {
    prog,
    nom: prog?.nom_variante || ex?.nom,
    series: prog?.series || ex?.series,
    repetitions: prog?.repetitions || ex?.repetitions,
    valeurIntensite: prog?.valeur_intensite || ex?.valeur_intensite,
  }
}

// Nombre de séries à remplir pour un bloc (superset : le plus grand du groupe)
export const nbSeriesSemaine = (group, semaine) =>
  Math.max(...group.map(e => parseInt(consignesSemaine(e, semaine).series) || 0), 1)

// « RIR 2 », « 75 % 1RM », « RPE 8 » en une ligne
export function intensiteTexte(type, valeur) {
  const i = intensiteLisible(type, valeur)
  if (!i) return ''
  if (type === '% 1RM' && valeur) return `${i.val} 1RM`
  return i.label === 'Intensité' ? i.val : `${i.label} ${i.val}`
}

// La même chose en deux morceaux → { label, val } | null
export function intensiteLisible(type, valeur) {
  if (!valeur) return type && type !== 'Libre' ? { label: 'Intensité', val: type } : null
  if (type === '% 1RM') return { label: '1RM', val: `${String(valeur).replace(/\s*%$/, '')} %` }
  return { label: type && type !== 'Libre' ? type : 'Intensité', val: valeur }
}
