import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import Icon from './Icon'

// Photo ou PDF joint à un message. Le stockage est privé : on demande un lien
// temporaire à l'affichage.
// `apercu` : image locale, seulement pendant l'envoi (jamais lue dans le message).
export default function PieceJointe({ piece, apercu, clair }) {
  const [lien, setLien] = useState(null)
  const [erreur, setErreur] = useState(false)
  const image = piece.type?.startsWith('image/')

  useEffect(() => {
    if (!piece.chemin) return
    let actif = true
    supabase.storage.from('messages').createSignedUrl(piece.chemin, 12 * 3600).then(({ data, error }) => {
      if (!actif) return
      if (error) setErreur(true)
      else setLien(data.signedUrl)
    })
    return () => { actif = false }
  }, [piece.chemin])

  const couleur = clair ? 'white' : '#1a1a1a'
  if (erreur) return <p style={{ margin: 0, fontSize: 13, color: couleur }}>Pièce jointe indisponible</p>
  if (image) return (
    <a href={lien || undefined} target="_blank" rel="noreferrer" aria-label={`Ouvrir ${piece.nom}`} style={{ display: 'block', minHeight: 120, minWidth: 160 }}>
      {(lien || apercu) && <img src={lien || apercu} alt={piece.nom} style={{ display: 'block', maxWidth: '100%', maxHeight: 280, borderRadius: 10 }} />}
    </a>
  )
  return (
    <a href={lien || undefined} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 8, minHeight: 44, color: couleur, fontSize: 14, fontWeight: 600, wordBreak: 'break-word' }}>
      <Icon name="clipboard" size={18} />{piece.nom}
    </a>
  )
}
