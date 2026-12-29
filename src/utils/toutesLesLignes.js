import { supabase } from '../supabase'

// La base renvoie au plus 1000 lignes par requête : au-delà, les lignes en trop
// sont ignorées sans erreur (ex. un joueur avec 1500 séries perdait ses plus
// anciennes, et donc ses records). On lit par paquets jusqu'au bout.
// `requete` : fonction qui construit la requête (avec un .order stable).
export async function toutesLesLignes(requete, taille = 1000) {
  const lignes = []
  for (let page = 0; page < 50; page++) {
    const { data, error } = await requete().range(page * taille, (page + 1) * taille - 1)
    if (error) return { data: lignes, error }
    // Hors ligne, le cache local ignore range() et renvoie tout d'un coup
    if (page === 0 && (data?.length || 0) > taille) return { data, error: null }
    lignes.push(...(data || []))
    if (!data || data.length < taille) break
  }
  return { data: lignes, error: null }
}

// Lecture complète d'une table pour une liste d'identifiants. Un filtre .in()
// trop long dépasse la limite d'en-têtes et renvoie du vide sans erreur : on
// découpe la liste, et chaque morceau est lu jusqu'au bout.
// Lance une erreur si un morceau ne se lit pas (jamais de résultat partiel).
export async function enLots(table, cols, colonne, ids, filtre = q => q, taille = 150) {
  const lots = []
  for (let i = 0; i < ids.length; i += taille) lots.push(ids.slice(i, i + taille))
  const res = await Promise.all(lots.map(async lot => {
    const { data, error } = await toutesLesLignes(() => filtre(supabase.from(table).select(cols).in(colonne, lot)).order('id'))
    if (error) throw new Error(error.message)
    return data
  }))
  return res.flat()
}
