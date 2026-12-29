// Consignes d'un schéma type : les lignes du bloc, sinon la description (une par ligne)
export function consignesDe({ donnees, description }) {
  const lignes = (donnees?.contenu || []).filter(l => l?.texte?.trim())
  const texte = (description || '').split('\n').map(t => t.trim()).filter(Boolean)
  return [...lignes, ...texte.filter(t => !lignes.some(l => l.texte.trim() === t)).map(t => ({ texte: t, repos: '' }))]
}
