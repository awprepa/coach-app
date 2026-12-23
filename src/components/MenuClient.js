import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase } from '../supabase'
import ModifierClientModal from './ModifierClientModal'
import { S } from '../pages/calendrierSaison/styles'

// Menu du clic droit sur un client (côté coach) : modifier, actif / inactif, supprimer.
// menu = { client, x, y } ou null. onChange({ id, supprime }) est appelé après chaque
// modification enregistrée, pour que la page recharge ses données.
// Rendu dans <body> : la liste des clients peut glisser hors de l'écran.
export default function MenuClient({ menu, onClose, onChange }) {
  const [edition, setEdition] = useState(null) // { client, categories }

  // Fermer sur clic ailleurs, défilement ou touche échap (comme le calendrier)
  useEffect(() => {
    if (!menu) return
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('click', onClose)
    window.addEventListener('contextmenu', onClose, true)
    window.addEventListener('scroll', onClose, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', onClose)
      window.removeEventListener('contextmenu', onClose, true)
      window.removeEventListener('scroll', onClose, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu, onClose])

  async function modifier(c) {
    // Relit le client : la fenêtre réenregistre tous les champs, ils doivent être à jour
    const [{ data: client, error }, { data: categories }] = await Promise.all([
      supabase.from('clients').select('*').eq('id', c.id).single(),
      supabase.from('categories').select('*').order('created_at'),
    ])
    if (error) { alert(error.message); return }
    setEdition({ client, categories: categories || [] })
  }

  async function basculerActif(c) {
    const { error } = await supabase.from('clients').update({ actif: c.actif === false }).eq('id', c.id)
    if (error) alert(error.message)
    else onChange({ id: c.id })
  }

  async function supprimer(c) {
    if (!window.confirm(`Supprimer ${c.prenom} ${c.nom || ''} et toutes ses données ? Cette action est définitive.`)) return
    const { error } = await supabase.from('clients').delete().eq('id', c.id)
    if (error) alert(error.message)
    else onChange({ id: c.id, supprime: true })
  }

  const c = menu?.client
  return createPortal(
    <>
      {menu && (
        <div role="menu" aria-label={`Actions pour ${c.prenom} ${c.nom || ''}`}
          onContextMenu={e => e.preventDefault()}
          style={{ ...S.ctxMenu, left: Math.min(menu.x, window.innerWidth - 185), top: Math.min(menu.y, window.innerHeight - 135) }}>
          <button role="menuitem" style={S.ctxItem} onClick={() => modifier(c)}>Modifier</button>
          <button role="menuitem" style={S.ctxItem} onClick={() => basculerActif(c)}>{c.actif === false ? 'Remettre en actif' : 'Mettre en inactif'}</button>
          <div style={S.ctxSep} />
          <button role="menuitem" style={{ ...S.ctxItem, color: '#e11d48' }} onClick={() => supprimer(c)}>Supprimer</button>
        </div>
      )}
      {edition && (
        <ModifierClientModal
          client={edition.client}
          categories={edition.categories}
          onClose={() => setEdition(null)}
          onSaved={() => { setEdition(null); onChange({ id: edition.client.id }) }}
        />
      )}
    </>,
    document.body
  )
}
