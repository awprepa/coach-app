import { localDB } from '../db'
import { supabase } from '../supabase'

// Cet appareil ne doit plus recevoir les notifications du compte qu'on quitte.
// Sans réseau, on coupe l'inscription elle-même.
async function oublierAppareil() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration()
    const sub = await reg?.pushManager?.getSubscription()
    if (!sub) return
    const { data: { session } } = await supabase.auth.getSession()
    const { data, error, _offline } = session
      ? await supabase.from('push_subscriptions').delete().eq('user_id', session.user.id).eq('subscription->>endpoint', sub.endpoint).select('id')
      : { error: true }
    if (error || _offline || !data?.length) await sub.unsubscribe()
  } catch (e) { console.error('[oublierAppareil]', e) }
}

// À la déconnexion : supprime les réponses d'API mises en cache par le service
// worker (stale-while-revalidate), pour qu'un téléphone partagé ne montre pas
// les données du compte précédent au suivant.
export async function purgerCachePrive() {
  await oublierAppareil()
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
