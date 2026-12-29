import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react'
import { useMessages, LONGUEUR_MAX } from '../hooks/useMessages'
import { prevenir } from './Dialogue'
import PieceJointe from './PieceJointe'
import Icon from './Icon'
import T from '../theme/tokens'
import { useOngletActif } from '../context/OngletContext'

// Fil de discussion partagé coach ↔ client : s'ouvre directement sur le dernier
// message, charge l'historique à la demande, séparateurs de date, statut « Lu ».

function libelleJour(iso) {
  const d = new Date(iso)
  const auj = new Date(); auj.setHours(0, 0, 0, 0)
  const jour = new Date(d); jour.setHours(0, 0, 0, 0)
  const diff = Math.round((auj - jour) / 86400000)
  if (diff === 0) return "Aujourd'hui"
  if (diff === 1) return 'Hier'
  return d.toLocaleDateString('fr-FR', {
    weekday: diff < 7 ? 'long' : undefined,
    day: 'numeric', month: 'long',
    year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  })
}

export default function Conversation({ myId, otherId, onAfterSend, onFocusChange, flottant = false, emptyText = 'Aucun message pour l’instant. Écris le premier.' }) {
  const { messages, loading, erreur, recharger, hasMore, loadingOlder, loadOlder, sendMessage, markRead } = useMessages(myId, otherId)
  const [texte, setTexte] = useState('')
  const [fichier, setFichier] = useState(null)
  const fichierRef = useRef(null)
  const [nouveaux, setNouveaux] = useState(false)
  const scrollRef = useRef(null)
  const actif = useOngletActif()
  const inputRef  = useRef(null)
  const premierAffichage = useRef(true)
  const dernierId = useRef(null)
  const hauteurAvantHistorique = useRef(null)

  const auBas = () => {
    const el = scrollRef.current
    return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }
  const allerEnBas = useCallback((behavior = 'auto') => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight, behavior })
    setNouveaux(false)
  }, [])

  // Quand la zone de la conversation change de hauteur (clavier qui s'ouvre ou
  // se ferme), on reste calé sur le dernier message si on y était
  const colleEnBas = useRef(true)
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const obs = new ResizeObserver(() => { if (colleEnBas.current) el.scrollTop = el.scrollHeight })
    obs.observe(el)
    return () => obs.disconnect()
  }, [])

  // Positionnement : ouverture directe en bas, sans défilement visible ;
  // ensuite on ne descend tout seul que si on est déjà en bas (ou si c'est mon message).
  useLayoutEffect(() => {
    if (loading) return
    const el = scrollRef.current
    if (!el) return
    if (hauteurAvantHistorique.current != null) {
      el.scrollTop += el.scrollHeight - hauteurAvantHistorique.current
      hauteurAvantHistorique.current = null
      return
    }
    const dernier = messages[messages.length - 1]
    if (premierAffichage.current) {
      el.scrollTop = el.scrollHeight
      premierAffichage.current = false
    } else if (dernier && dernier.id !== dernierId.current) {
      if (dernier.from_id === myId || auBas()) allerEnBas('smooth')
      else setNouveaux(true)
    }
    dernierId.current = dernier?.id || null
  }, [messages, loading, myId, allerEnBas])

  // Marquer comme lus les messages reçus (seulement quand la conversation est affichée)
  useEffect(() => {
    if (!actif || !myId || !otherId || !messages.some(m => m.to_id === myId && !m.lu)) return
    const lire = () => { if (document.visibilityState === 'visible') markRead() }
    lire()
    document.addEventListener('visibilitychange', lire)
    return () => document.removeEventListener('visibilitychange', lire)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length, actif])

  // Retour sur l'onglet Messages : on se replace sur le dernier message
  useLayoutEffect(() => {
    if (actif && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [actif])

  async function voirPrecedents() {
    hauteurAvantHistorique.current = scrollRef.current?.scrollHeight ?? null
    const n = await loadOlder()
    if (!n) hauteurAvantHistorique.current = null
  }

  function autosize(el) {
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(el.scrollHeight, 120) + 'px'
  }

  async function envoyer() {
    const corps = texte.trim(), joint = fichier
    if ((!corps && !joint) || corps.length > LONGUEUR_MAX) return
    setTexte(''); setFichier(null)
    if (inputRef.current) { inputRef.current.style.height = 'auto'; inputRef.current.focus() }
    const probleme = await sendMessage(corps, { fichier: joint })
    if (!probleme) onAfterSend?.(corps || (joint.type.startsWith('image/') ? 'Photo' : 'Document'))
    else if (joint) prevenir(`La pièce jointe n'est pas partie.\n\n${probleme}`)
  }

  async function reessayer(m) {
    const probleme = await sendMessage(m.corps, { retry: m })
    if (!probleme) onAfterSend?.(m.corps)
    else prevenir(`Le message n'est pas parti.\n\n${probleme}`)
  }

  // Statut affiché seulement sous mon dernier message
  const monDernier = [...messages].reverse().find(m => m.from_id === myId)

  const pret = (texte.trim() || fichier) && texte.trim().length <= LONGUEUR_MAX

  let jourPrecedent = null
  return (
    <div style={S.wrap}>
      <div ref={scrollRef} style={S.scroll} onScroll={() => { colleEnBas.current = auBas(); if (nouveaux && colleEnBas.current) setNouveaux(false) }}>
        {loading ? (
          <p style={S.info}>Chargement…</p>
        ) : erreur && messages.length === 0 ? (
          <div style={S.empty}>
            <p style={{ margin: '0 0 0.75rem', fontSize: T.size.md, color: T.color.muted, lineHeight: 1.5 }}>Les messages n’ont pas pu être chargés. {erreur.code === 'HORS_LIGNE' ? 'Pas de connexion internet.' : ''}</p>
            <button onClick={recharger} style={S.olderBtn}>Réessayer</button>
          </div>
        ) : messages.length === 0 ? (
          <div style={S.empty}>
            <Icon name="message" size={36} style={{ color: T.color.muted }} />
            <p style={{ margin: '0.6rem 0 0', fontSize: T.size.md, color: T.color.muted, lineHeight: 1.5 }}>{emptyText}</p>
          </div>
        ) : (
          <>
            {hasMore && (
              <button onClick={voirPrecedents} disabled={loadingOlder} style={S.olderBtn}>
                {loadingOlder ? 'Chargement…' : 'Voir les messages précédents'}
              </button>
            )}
            {messages.map(m => {
              const isMe = m.from_id === myId
              const jour = new Date(m.created_at).toDateString()
              const separateur = jour !== jourPrecedent
              jourPrecedent = jour
              return (
                <div key={m.id}>
                  {separateur && <div style={S.sep}><span style={S.sepLabel}>{libelleJour(m.created_at)}</span></div>}
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: isMe ? 'flex-end' : 'flex-start' }}>
                    <div style={{ ...S.bubble, ...(isMe ? S.bubbleMe : S.bubbleOther), opacity: m._temp && !m._failed ? 0.7 : 1 }}>
                      {m.piece && <PieceJointe piece={m.piece} apercu={m._temp ? m.piece.apercu : null} clair={isMe} />}
                      {m.corps !== m.piece?.nom && <p style={S.corps}>{m.corps}</p>}
                      <p style={{ ...S.heure, color: isMe ? 'rgb(255 255 255 / .7)' : T.color.muted, textAlign: 'right' }}>
                        {new Date(m.created_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                      </p>
                    </div>
                    {m._failed ? (
                      <button onClick={() => reessayer(m)} style={S.failed}>
                        <Icon name="alert" size={14} />Non envoyé · Réessayer
                      </button>
                    ) : isMe && m.id === monDernier?.id && (
                      <span style={S.statut}>{m._temp ? 'Envoi…' : m.lu ? 'Lu' : 'Envoyé'}</span>
                    )}
                  </div>
                </div>
              )
            })}
          </>
        )}
      </div>

      {nouveaux && (
        <button onClick={() => allerEnBas('smooth')} style={S.newPill}>
          <Icon name="arrow-down" size={14} />Nouveau message
        </button>
      )}

      {/* flottant (app client) : pilule détachée des bords, comme la barre d'onglets */}
      <div style={flottant ? S.inputBarFlottant : S.inputBar}>
        {(fichier || texte.length > LONGUEUR_MAX - 100) && (
          <div style={S.sousSaisie}>
            {fichier && (
              <span style={S.joint}>
                <Icon name={fichier.type.startsWith('image/') ? 'image' : 'clipboard'} size={14} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{fichier.name}</span>
                <button onClick={() => setFichier(null)} aria-label="Retirer la pièce jointe" style={S.retirer}><Icon name="x" size={14} /></button>
              </span>
            )}
            {texte.length > LONGUEUR_MAX - 100 && (
              <span style={{ marginLeft: 'auto', color: texte.trim().length > LONGUEUR_MAX ? T.color.danger : T.color.muted }}>
                {texte.trim().length} / {LONGUEUR_MAX}{texte.trim().length > LONGUEUR_MAX ? ' : trop long, coupe ton message en deux' : ''}
              </span>
            )}
          </div>
        )}
        <div style={flottant ? S.pilule : S.ligneSaisie}>
        <input ref={fichierRef} type="file" accept="image/*,application/pdf" style={{ display: 'none' }}
          onChange={e => { setFichier(e.target.files[0] || null); e.target.value = '' }} />
        <button onPointerDown={e => e.preventDefault()} onMouseDown={e => e.preventDefault()} onClick={() => fichierRef.current?.click()}
          aria-label="Joindre une photo ou un PDF" title="Joindre une photo ou un PDF"
          style={{ ...S.send, background: 'transparent', color: T.color.muted, cursor: 'pointer' }}>
          <Icon name="image" size={20} />
        </button>
        <textarea
          ref={inputRef}
          value={texte}
          onChange={e => { setTexte(e.target.value); autosize(e.target) }}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); envoyer() } }}
          onFocus={() => { colleEnBas.current = true; allerEnBas(); onFocusChange?.(true) }}
          onBlur={() => onFocusChange?.(false)}
          placeholder="Écris un message…"
          aria-label="Message"
          rows={1}
          autoComplete="off"
          style={flottant ? S.inputFlottant : S.input}
        />
        <button
          onPointerDown={e => e.preventDefault()}
          onMouseDown={e => e.preventDefault()}
          onClick={envoyer}
          disabled={!pret}
          aria-label="Envoyer"
          style={{ ...S.send, background: pret ? T.color.ink : T.color.soft, color: pret ? T.color.signal : T.color.muted, cursor: pret ? 'pointer' : 'default' }}
        >
          <Icon name="send" size={18} />
        </button>
        </div>
      </div>
    </div>
  )
}

const S = {
  wrap:     { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative', fontFamily: T.font.body, background: T.color.page },
  scroll:   { flex: 1, minHeight: 0, overflowY: 'auto', padding: '0.75rem 0.85rem 0.5rem', display: 'flex', flexDirection: 'column', gap: 6, WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain' },
  info:     { textAlign: 'center', color: T.color.muted, fontSize: T.size.md, padding: '2rem', margin: 0 },
  empty:    { margin: 'auto', textAlign: 'center', padding: '2rem', maxWidth: 260 },
  olderBtn: { alignSelf: 'center', minHeight: 36, padding: '0 14px', margin: '0 0 6px', borderRadius: T.radius.pill, border: `1px solid ${T.color.line}`, background: T.color.card, color: T.color.ink, fontFamily: T.font.body, fontSize: T.size.sm, fontWeight: 600, cursor: 'pointer' },
  sep:      { display: 'flex', justifyContent: 'center', margin: '10px 0 6px' },
  sepLabel: { fontSize: T.size.xs, fontWeight: 600, color: T.color.muted, background: T.color.soft, padding: '3px 10px', borderRadius: T.radius.pill },
  bubble:   { maxWidth: '80%', padding: '0.5rem 0.8rem 0.4rem', borderRadius: 16 },
  bubbleMe: { background: T.color.ink, color: T.color.card, borderBottomRightRadius: 4 },
  bubbleOther: { background: T.color.card, color: T.color.ink, borderBottomLeftRadius: 4, boxShadow: T.shadow.card },
  corps:    { margin: 0, fontSize: T.size.base, lineHeight: 1.45, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
  heure:    { margin: '2px 0 0', fontSize: 12 },
  sousSaisie: { display: 'flex', alignItems: 'center', gap: 8, padding: '0 4px 6px', fontSize: T.size.sm, color: T.color.muted, width: '100%', boxSizing: 'border-box' },
  joint:    { display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, background: T.color.soft, color: T.color.ink, borderRadius: T.radius.pill, padding: '0 4px 0 12px', fontWeight: 600 },
  retirer:  { width: 36, height: 36, border: 'none', background: 'none', display: 'grid', placeItems: 'center', cursor: 'pointer', color: T.color.ink, flexShrink: 0 },
  statut:   { fontSize: T.size.xs, color: T.color.muted, margin: '3px 4px 0' },
  failed:   { display: 'inline-flex', alignItems: 'center', gap: 4, margin: '4px 0 0', minHeight: 32, padding: '0 6px', background: 'none', border: 'none', color: T.color.danger, fontFamily: T.font.body, fontSize: T.size.sm, fontWeight: 600, cursor: 'pointer' },
  newPill:  { position: 'absolute', left: '50%', transform: 'translateX(-50%)', bottom: 74, display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 36, padding: '0 14px', borderRadius: T.radius.pill, border: 'none', background: T.color.ink, color: T.color.signal, fontFamily: T.font.body, fontSize: T.size.sm, fontWeight: 700, boxShadow: T.shadow.float, cursor: 'pointer', zIndex: 2 },
  inputBar: { flexShrink: 0, padding: '8px 12px', background: T.color.card, borderTop: `1px solid ${T.color.line}` },
  input:    { flex: 1, minHeight: T.touch, maxHeight: 120, padding: '11px 14px', border: `1.5px solid ${T.color.line}`, borderRadius: 22, background: T.color.page, color: T.color.ink, fontFamily: T.font.body, fontSize: T.size.lg, lineHeight: 1.35, resize: 'none', boxSizing: 'border-box', WebkitAppearance: 'none' },
  ligneSaisie: { display: 'flex', alignItems: 'flex-end', gap: 8 },
  inputBarFlottant: { flexShrink: 0, padding: '8px 20px 6px' },
  pilule:   { display: 'flex', alignItems: 'flex-end', gap: 4, padding: 4, background: T.color.card, border: `1px solid ${T.color.line}`, borderRadius: T.radius.pill, boxShadow: '0 4px 16px rgba(0,0,0,0.08)' },
  inputFlottant: { flex: 1, minHeight: T.touch, maxHeight: 120, padding: '11px 6px 11px 14px', border: 'none', background: 'transparent', color: T.color.ink, fontFamily: T.font.body, fontSize: T.size.lg, lineHeight: 1.35, resize: 'none', boxSizing: 'border-box', WebkitAppearance: 'none', outline: 'none' },
  send:     { width: T.touch, height: T.touch, borderRadius: '50%', border: 'none', display: 'grid', placeItems: 'center', flexShrink: 0, transition: 'background .15s' },
}
