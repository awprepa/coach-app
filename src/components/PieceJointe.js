import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import Icon from './Icon'

// expéditeur / destinataire / fichier, et rien d'autre
const CHEMIN = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.[a-z0-9]{2,5}$/

// Photo ou PDF joint à un message. Le stockage est privé : on demande un lien
// temporaire à l'affichage.
// `apercu` : image locale, seulement pendant l'envoi (jamais lue dans le message).
export default function PieceJointe({ piece, apercu, clair }) {
  const [lien, setLien] = useState(null)
  const [erreur, setErreur] = useState(false)
  const image = String(piece.type).startsWith('image/')
  const nom = String(piece.nom || 'Pièce jointe')
  const chemin = CHEMIN.test(piece.chemin) ? piece.chemin : null

  useEffect(() => {
    if (!chemin) return
    let actif = true
    supabase.storage.from('messages').createSignedUrl(chemin, 12 * 3600).then(({ data, error }) => {
      if (!actif) return
      if (error) setErreur(true)
      else setLien(data.signedUrl)
    })
    return () => { actif = false }
  }, [chemin])

  const couleur = clair ? 'white' : '#1a1a1a'
  if (erreur) return <p style={{ margin: 0, fontSize: 13, color: couleur }}>Pièce jointe indisponible</p>
  if (image) return (
    <a href={lien || undefined} target="_blank" rel="noreferrer" aria-label={`Ouvrir ${nom}`} style={{ display: 'block', minHeight: 120, minWidth: 160 }}>
      {(lien || apercu) && <img src={lien || apercu} alt={nom} style={{ display: 'block', maxWidth: '100%', maxHeight: 280, borderRadius: 10 }} />}
    </a>
  )
  return (
    <a href={lien || undefined} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 44, color: couleur, fontSize: 14, fontWeight: 600, wordBreak: 'break-word' }}>
      <Icon name="clipboard" size={18} />{nom}
    </a>
  )
}
