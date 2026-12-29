// « 69,90 € » : les centimes ne s'affichent que s'il y en a
export function euros(v) {
  const n = Number(v) || 0
  return `${n.toLocaleString('fr-FR', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} €`
}

// Montant tapé au clavier, virgule ou point ; null si ce n'est pas un nombre positif
export function lireMontant(v) {
  const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'))
  return String(v ?? '').trim() && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null
}

// Numéro = plus grand numéro de l'année d'émission + 1 (26001, 26002…), sans
// jamais compter les factures : une suppression ne fait plus de doublon.
// `depart` : dernier numéro utilisé avant l'appli, pour la première année seulement.
export function numeroSuivant(numeros, dateEmission, depart) {
  const an = dateEmission.slice(2, 4)
  const lus = numeros.map(n => /^(\d{2})(\d{3,})$/.exec(n || '')).filter(Boolean)
  const premiereAnnee = !lus.some(m => m[1] < an)
  const max = Math.max(premiereAnnee ? parseInt(depart, 10) || 0 : 0, ...lus.filter(m => m[1] === an).map(m => Number(m[2])))
  return an + String(max + 1).padStart(3, '0')
}
