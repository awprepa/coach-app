import { prevenir } from '../components/Dialogue'

// À afficher dès qu'une écriture échoue : le coach ne doit jamais croire
// enregistré ce qui ne l'est pas.
export function pasEnregistre(error, quoi = 'Pas enregistré, réessaie.') {
  console.error(error)
  return prevenir(`${quoi}\n\n${/fetch|network/i.test(error?.message || '') ? 'Pas de connexion internet.' : error?.message || ''}`.trim())
}

// const ok = await ecrire(supabase.from(…).update(…).eq(…))
export async function ecrire(requete, quoi) {
  const { error } = await requete
  if (error) pasEnregistre(error, quoi)
  return !error
}
