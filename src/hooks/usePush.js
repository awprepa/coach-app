import { useEffect, useState } from 'react'
import { supabase } from '../supabase'

const VAPID_PUBLIC_KEY = process.env.REACT_APP_VAPID_PUBLIC_KEY

// Plusieurs appareils par compte, mais un seul compte par appareil : la base
// retire l'appareil au compte précédent. Tant qu'elle n'a pas reçu cette règle,
// on garde l'ancienne (un seul appareil par compte).
async function enregistrerAppareil(userId, sub) {
  let { error } = await supabase.rpc('enregistrer_appareil', { p_subscription: sub.toJSON() })
  if (['PGRST202', '42883'].includes(error?.code)) ({ error } = await supabase.from('push_subscriptions').upsert([{ user_id: userId, subscription: sub.toJSON() }], { onConflict: 'user_id' }))
  if (error) console.error('[usePush] Erreur sauvegarde subscription :', error.message, error)
  return !error
}

export function usePush() {
  // Notification n'est pas défini sur iOS Safari < 16.4 → guard obligatoire
  const [permission, setPermission] = useState(
    typeof Notification !== 'undefined' ? Notification.permission : 'default'
  )
  const [subscribed, setSubscribed] = useState(false)

  useEffect(() => {
    if (!('serviceWorker' in navigator) || !VAPID_PUBLIC_KEY) return
    navigator.serviceWorker.ready.then(reg => {
      reg.pushManager.getSubscription().then(async sub => {
        if (sub) {
          setSubscribed(true)
          // Vérifier que la subscription est bien enregistrée en base (peut être perdue après update SW)
          const { data: { user } } = await supabase.auth.getUser()
          if (user) {
            const { data: existing, error } = await supabase
              .from('push_subscriptions').select('subscription').eq('user_id', user.id)
            // Inscription présente dans le navigateur mais absente en base : on la remet
            if (!error && !existing?.some(x => x.subscription?.endpoint === sub.endpoint)) await enregistrerAppareil(user.id, sub)
          }
        } else {
          setSubscribed(false)
        }
      })
    })
  }, [])

  async function subscribe() {
    if (!('serviceWorker' in navigator) || !VAPID_PUBLIC_KEY) return false
    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY)
      })
      const { data: { user } } = await supabase.auth.getUser()
      if (!user || !await enregistrerAppareil(user.id, sub)) return false
      setPermission('granted')
      setSubscribed(true)
      return true
    } catch (e) {
      console.error('[usePush] Erreur subscribe :', e?.message, e)
      setPermission('denied')
      return false
    }
  }

  async function requestAndSubscribe() {
    // Si déjà accordé, subscribe directement sans re-demander
    if (typeof Notification === 'undefined') return false
    if (Notification.permission === 'granted') return subscribe()
    const perm = await Notification.requestPermission()
    setPermission(perm)
    if (perm === 'granted') return subscribe()
    return false
  }

  return { permission, subscribed, requestAndSubscribe }
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  return new Uint8Array([...rawData].map(c => c.charCodeAt(0)))
}
