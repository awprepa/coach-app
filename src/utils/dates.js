// Date du jour (ou d'une date donnée) au format AAAA-MM-JJ, en heure LOCALE.
// Ne jamais utiliser toISOString().slice(0, 10) pour ça : c'est l'heure UTC,
// qui en France donne encore la veille entre minuit et 2 h (et décale d'un
// jour toute date construite à minuit local).
export function isoLocal(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Minuit local d'une date (« AAAA-MM-JJ », horodatage ou Date)
export function jourLocal(v) {
  const d = typeof v === 'string' && v.length === 10 ? new Date(v + 'T00:00:00') : new Date(v)
  d.setHours(0, 0, 0, 0)
  return d
}

// Jours de calendrier entre deux dates. Arrondi : au passage à l'heure d'été,
// un jour ne dure que 23 h et un calcul en millisecondes en perdrait un.
export const joursEntre = (a, b = new Date()) => Math.round((jourLocal(b) - jourLocal(a)) / 86400000)

// Semaine (1, 2, 3…) d'un cycle ou d'un plan commencé à `debut`
export const semaineDepuis = (debut, date = new Date()) => debut ? Math.max(1, Math.floor(joursEntre(debut, date) / 7) + 1) : 1

// Même jour n mois plus tard, sans déborder (31 janvier + 1 mois = 28 ou 29 février)
export function moisApres(iso, n) {
  const d = jourLocal(iso), jour = d.getDate()
  d.setDate(1); d.setMonth(d.getMonth() + n)
  d.setDate(Math.min(jour, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()))
  return isoLocal(d)
}
