import { localDB } from '../db'

// À la déconnexion : supprime les réponses d'API mises en cache par le service
// worker (stale-while-revalidate), pour qu'un téléphone partagé ne montre pas
// les données du compte précédent au suivant.
export async function purgerCachePrive() {
  try {
    const noms = 'caches' in window ? await caches.keys() : []
    await Promise.all(noms.filter(n => n.startsWith('aw-api-')).map(n => caches.delete(n)))
  } catch (e) { console.error('[purgerCachePrive]', e) }
  try {
    // Copie locale des données, sauf les actions pas encore envoyées : elles
    // partiront quand leur auteur se reconnectera.
    await Promise.all(localDB.tables.filter(t => t.name !== '_sync_queue').map(t => t.clear()))
  } catch (e) { console.error('[purgerCachePrive]', e) }
}
