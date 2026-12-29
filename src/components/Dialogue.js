import { useEffect, useRef, useState } from 'react'

// Fenêtres communes à toute l'appli, à la place de celles du navigateur
// (alert, confirm, prompt). Elles s'appellent de n'importe où :
//   if (!await confirmer('Supprimer ce cycle ?', { action: 'Supprimer', danger: true })) return
//   prevenir('L\'enregistrement a échoué.')
//   const nom = await demander('Nom du modèle', 'Mon cycle')
//   informer('Enregistré')            → petit message qui disparaît seul
let ouvrir = null
let afficher = null
let repli = 0 // identifiant des messages courts

export const confirmer = (texte, options = {}) => ouvrir ? ouvrir({ genre: 'confirmer', texte, ...options }) : Promise.resolve(window.confirm(texte))
export const prevenir = (texte, options = {}) => ouvrir ? ouvrir({ genre: 'prevenir', texte, ...options }) : Promise.resolve(window.alert(texte))
export const demander = (texte, valeur = '', options = {}) => ouvrir ? ouvrir({ genre: 'demander', texte, valeur, ...options }) : Promise.resolve(window.prompt(texte, valeur))
export const informer = texte => afficher?.(texte)

// Fermer une fenêtre de saisie : sans question si rien n'a été touché
export const quitterSaisie = async (modifie, fermer) => {
  if (!modifie || await confirmer('Fermer sans enregistrer ?\n\nCe que tu as saisi sera perdu.', { action: 'Fermer sans enregistrer', annuler: 'Continuer la saisie', danger: true })) fermer()
}

export default function Dialogues() {
  const [file, setFile] = useState([])
  const [valeur, setValeur] = useState('')
  const [message, setMessage] = useState(null)
  const boite = file[0]
  const refAction = useRef(null)

  useEffect(() => {
    ouvrir = d => new Promise(resolve => setFile(f => [...f, { ...d, resolve }]))
    afficher = texte => {
      const id = ++repli
      setMessage({ id, texte })
      setTimeout(() => setMessage(m => m?.id === id ? null : m), 3500)
    }
    return () => { ouvrir = null; afficher = null }
  }, [])

  useEffect(() => {
    if (!boite) return
    setValeur(boite.valeur || '')
    const avant = document.activeElement
    const t = setTimeout(() => { refAction.current?.focus(); refAction.current?.select?.() }, 0)
    return () => { clearTimeout(t); avant?.focus?.() }
  }, [boite])

  function repondre(oui) {
    const { genre, resolve } = boite
    resolve(genre === 'demander' ? (oui ? valeur : null) : genre === 'confirmer' ? oui : undefined)
    setFile(f => f.slice(1))
  }

  // La première ligne sert de titre, la suite de détail
  const [titre, ...suite] = (boite?.texte || '').split(/\n\s*\n/)

  return (
    <>
      {message && <div role="status" style={S.message}>{message.texte}</div>}
      {boite && (
        <div style={S.fond} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); repondre(false) } }}
          onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget && boite.genre !== 'demander') repondre(false) }}>
          <form style={S.boite} role="alertdialog" aria-modal="true" aria-label={titre} onSubmit={e => { e.preventDefault(); e.stopPropagation(); repondre(true) }}>
            <p style={S.titre}>{titre}</p>
            {suite.length > 0 && <p style={S.detail}>{suite.join('\n\n')}</p>}
            {boite.genre === 'demander' && (
              <input ref={refAction} value={valeur} onChange={e => setValeur(e.target.value)} aria-label={titre}
                type={boite.type || 'text'} inputMode={boite.type === 'number' ? 'decimal' : undefined} step="any" placeholder={boite.exemple} style={S.champ} />
            )}
            <div style={S.actions}>
              {boite.genre !== 'prevenir' && <button type="button" onClick={() => repondre(false)} style={S.annuler}>{boite.annuler || 'Annuler'}</button>}
              <button type="submit" ref={boite.genre === 'demander' ? undefined : refAction}
                style={{ ...S.valider, ...(boite.danger ? S.danger : {}) }}>
                {boite.action || (boite.genre === 'prevenir' ? 'Compris' : boite.genre === 'demander' ? 'Valider' : 'Confirmer')}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  )
}

const S = {
  fond:    { position: 'fixed', inset: 0, zIndex: 100000, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  boite:   { background: 'white', borderRadius: 16, padding: '1.4rem', width: '100%', maxWidth: 420, maxHeight: '85vh', overflowY: 'auto', boxSizing: 'border-box', boxShadow: '0 20px 60px rgba(0,0,0,0.2)' },
  titre:   { margin: 0, fontSize: '1rem', fontWeight: 700, color: '#1a1a1a', lineHeight: 1.45, whiteSpace: 'pre-line', overflowWrap: 'anywhere' },
  detail:  { margin: '0.6rem 0 0', fontSize: '0.88rem', color: '#6b7280', lineHeight: 1.55, whiteSpace: 'pre-line', overflowWrap: 'anywhere' },
  champ:   { width: '100%', boxSizing: 'border-box', marginTop: '0.9rem', padding: '0.7rem 0.85rem', border: '1.5px solid #e5e7eb', borderRadius: 10, fontSize: '1rem', fontFamily: 'inherit', color: '#1a1a1a' },
  actions: { display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: '1.25rem' },
  annuler: { minHeight: 44, padding: '0 1.1rem', borderRadius: 10, border: '1.5px solid #e5e7eb', background: 'white', color: '#374151', fontSize: '0.88rem', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' },
  valider: { minHeight: 44, padding: '0 1.25rem', borderRadius: 10, border: 'none', background: '#333333', color: '#e4f816', fontSize: '0.88rem', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' },
  danger:  { background: '#dc2626', color: 'white' },
  message: { position: 'fixed', left: '50%', bottom: 'calc(90px + env(safe-area-inset-bottom))', transform: 'translateX(-50%)', zIndex: 100001, background: '#1a1a1a', color: 'white', padding: '0.7rem 1.1rem', borderRadius: 12, fontSize: '0.88rem', fontWeight: 600, maxWidth: '90vw', boxSizing: 'border-box', boxShadow: '0 8px 30px rgba(0,0,0,0.25)', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
}
