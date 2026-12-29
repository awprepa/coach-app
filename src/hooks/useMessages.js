import { useEffect, useState, useRef, useCallback } from 'react'
import { supabase } from '../supabase'
import { compressImage } from '../lib/compressImage'

const PAGE = 50
export const LONGUEUR_MAX = 500
const POIDS_MAX = 10 * 1024 * 1024
// Mêmes formats que l'espace de stockage « messages »
export const TYPES_JOINTS = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']

// Conversation entre deux utilisateurs (coach ↔ client).
// Charge les PAGE derniers messages, puis les plus anciens à la demande.
export function useMessages(myId, otherId) {
  const [messages, setMessages] = useState([])
  const [loading, setLoading]   = useState(true)
  const [erreur, setErreur]     = useState(null)
  const [hasMore, setHasMore]   = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const channelRef = useRef(null)

  const pairFilter = `and(from_id.eq.${myId},to_id.eq.${otherId}),and(from_id.eq.${otherId},to_id.eq.${myId})`
  const isPair = useCallback(m =>
    (m.from_id === myId && m.to_id === otherId) || (m.from_id === otherId && m.to_id === myId),
  [myId, otherId])

  useEffect(() => {
    if (!myId || !otherId) return
    fetchLatest()

    const channel = supabase.channel(`messages-${[myId, otherId].sort().join('-')}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, payload => {
        const m = payload.new
        if (!isPair(m)) return
        setMessages(prev => {
          // Remplacer le message optimiste temporaire s'il existe
          const hasTemp = prev.some(p => p._temp && !p._failed && p.corps === m.corps && p.from_id === m.from_id)
          if (hasTemp) return prev.map(p => (p._temp && !p._failed && p.corps === m.corps && p.from_id === m.from_id) ? m : p)
          if (prev.some(p => p.id === m.id)) return prev
          return [...prev, m]
        })
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, payload => {
        const m = payload.new
        if (!isPair(m)) return
        setMessages(prev => prev.map(p => p.id === m.id ? { ...p, ...m } : p))
      })
      .subscribe()

    // Retour sur la page ou du réseau : ce qui est arrivé pendant la veille n'a
    // pas été annoncé, on relit.
    const relire = () => { if (document.visibilityState === 'visible') fetchLatest(true) }
    document.addEventListener('visibilitychange', relire)
    window.addEventListener('online', relire)

    channelRef.current = channel
    return () => {
      supabase.removeChannel(channel)
      document.removeEventListener('visibilitychange', relire)
      window.removeEventListener('online', relire)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myId, otherId])

  // `discret` : relecture en fond, qui complète ce qui est déjà affiché
  async function fetchLatest(discret = false) {
    if (!discret) setLoading(true)
    const { data, error } = await supabase
      .from('messages')
      .select('*')
      .or(pairFilter)
      .order('created_at', { ascending: false })
      .limit(PAGE)
    if (!error) {
      const recents = (data || []).slice().reverse()
      const ids = new Set(recents.map(m => m.id))
      setMessages(prev => [
        ...prev.filter(m => !m._temp && !ids.has(m.id) && recents.length && m.created_at < recents[0].created_at),
        ...recents,
        ...prev.filter(m => m._temp),
      ])
      if (!discret) setHasMore((data || []).length === PAGE)
    }
    if (!discret) setErreur(error || null)
    setLoading(false)
  }

  async function loadOlder() {
    const oldest = messages.find(m => !m._temp)
    if (!oldest || loadingOlder) return 0
    setLoadingOlder(true)
    const { data, error } = await supabase
      .from('messages')
      .select('*')
      .or(pairFilter)
      .lt('created_at', oldest.created_at)
      .order('created_at', { ascending: false })
      .limit(PAGE)
    setLoadingOlder(false)
    if (error) return 0
    const older = (data || []).slice().reverse()
    setMessages(prev => [...older, ...prev])
    setHasMore((data || []).length === PAGE)
    return older.length
  }

  // `fichier` : photo ou PDF. `retry` : message en échec à renvoyer.
  // Renvoie null si c'est parti, sinon la raison de l'échec.
  async function sendMessage(corps, { fichier = null, retry = null } = {}) {
    const f = retry?._fichier || fichier
    const texte = (corps || '').trim().slice(0, LONGUEUR_MAX) || f?.name || ''
    if (!texte || !myId || !otherId) return 'Message vide.'
    if (f && !TYPES_JOINTS.includes(f.type)) return 'Seuls les photos et les PDF peuvent être envoyés.'
    if (f && !f.type.startsWith('image/') && f.size > POIDS_MAX) return 'Ce PDF est trop lourd (10 Mo maximum).'

    // Mise à jour optimiste immédiate (ou remise en attente d'un message en échec)
    const tempId = retry?.id || `temp-${Date.now()}`
    const tempMsg = {
      id: tempId, _temp: true, _fichier: f,
      from_id: myId, to_id: otherId,
      corps: texte, lu: false,
      piece: f ? { nom: f.name, type: f.type, apercu: f.type.startsWith('image/') ? (retry?.piece?.apercu || URL.createObjectURL(f)) : null } : null,
      created_at: new Date().toISOString(),
    }
    setMessages(prev => retry
      ? prev.map(m => m.id === tempId ? tempMsg : m)
      : [...prev, tempMsg])

    const echec = error => {
      // Le message reste affiché, marqué en échec, avec un bouton « Réessayer »
      setMessages(prev => prev.map(m => m.id === tempId ? { ...m, _failed: true } : m))
      console.error('[useMessages] sendMessage error:', error)
      return error?.message || 'Pas de connexion internet.'
    }

    let piece = null
    if (f) {
      try {
        const contenu = f.type.startsWith('image/') ? await compressImage(f) : f
        const type = contenu.type || f.type
        const chemin = `${myId}/${otherId}/${crypto.randomUUID()}.${type === 'application/pdf' ? 'pdf' : type.split('/')[1]}`
        const { error } = await supabase.storage.from('messages').upload(chemin, contenu, { contentType: type })
        if (error) return echec(error)
        piece = { chemin, nom: f.name.slice(0, 255), type }
      } catch (e) { return echec(e) }
    }

    const { data, error, _offline } = await supabase.from('messages')
      .insert([{ from_id: myId, to_id: otherId, corps: texte, ...(piece ? { piece } : {}) }]).select().single()
    if (error) {
      if (piece) supabase.storage.from('messages').remove([piece.chemin]).then(() => {}, () => {})
      return echec(error)
    }
    // Hors ligne : gardé sur l'appareil, le temps réel confirmera l'envoi
    if (_offline) return null
    setMessages(prev => prev.some(m => m.id === data.id)
      ? prev.filter(m => m.id !== tempId)
      : prev.map(m => m.id === tempId ? data : m))
    return null
  }

  async function markRead() {
    if (!myId || !otherId) return
    const { error } = await supabase.from('messages')
      .update({ lu: true })
      .eq('to_id', myId)
      .eq('from_id', otherId)
      .eq('lu', false)
    if (error) return
    setMessages(prev => prev.map(m => m.from_id === otherId && m.to_id === myId ? { ...m, lu: true } : m))
  }

  const unread = messages.filter(m => m.to_id === myId && !m.lu).length

  return { messages, loading, erreur, recharger: () => fetchLatest(), hasMore, loadingOlder, loadOlder, sendMessage, markRead, unread }
}
