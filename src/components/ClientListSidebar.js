import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { idsAvecProgrammePerso } from '../utils/programmePerso'
import MenuClient from './MenuClient'
import { prevenir } from './Dialogue'

const OFFRE_LABEL = {
  gratuit: 'Gratuit', essai: 'Essai',
  preparation_physique: 'Prépa physique', coaching: 'Coaching', club: 'Club',
}

function getAvatar(prenom, nom) {
  const initiales = `${prenom?.[0] || ''}${nom?.[0] || ''}`.toUpperCase()
  const palettes = [
    { bg: '#dbeafe', text: '#1d4ed8' }, { bg: '#dcfce7', text: '#15803d' },
    { bg: '#fef9c3', text: '#a16207' }, { bg: '#fce7f3', text: '#9d174d' },
    { bg: '#ede9fe', text: '#6d28d9' }, { bg: '#ffedd5', text: '#c2410c' },
  ]
  const idx = ((prenom?.charCodeAt(0) || 0) + (nom?.charCodeAt(0) || 0)) % palettes.length
  return { initiales, ...palettes[idx] }
}

// Colonne "liste des clients" pour la fiche client desktop — cliquer un
// client change juste l'URL (même route, param différent), la fiche se
// recharge sans quitter la page ni perdre la recherche en cours.
// Les joueurs appartenant à un groupe n'apparaissent pas dans la liste
// individuelle : les groupes sont listés à part, en dessous.
// Exception : un joueur de groupe mis en favori, ou avec un programme perso en cours, apparaît aussi dans la liste.
export default function ClientListSidebar({ activeId, version = 0, onSelect, onClientChange }) {
  const navigate = useNavigate()
  const [clients, setClients] = useState([])
  const [groupMemberIds, setGroupMemberIds] = useState(new Set())
  const [progPerso, setProgPerso] = useState(new Set()) // joueurs de groupe avec un programme perso en cours
  const [groupes, setGroupes] = useState([])
  const [loading, setLoading] = useState(true)
  const [erreur, setErreur] = useState(false)
  const [essai, setEssai] = useState(0)
  const [search, setSearch]   = useState('')
  const [categories, setCategories] = useState([])
  const [filtre, setFiltre]   = useState('') // '' | 'offre:<offre>' | 'cat:<id>'
  const [voirInactifs, setVoirInactifs] = useState(false)
  const [tri, setTri] = useState('ordre') // 'ordre' (personnalisé, glisser-déposer) | 'nom' | 'prenom' | 'offre' | 'recent'
  // Glisser-déposer : { id, from, to, dy, shift } pendant le geste ; posee = coupe les transitions le temps du dépôt
  const [drag, setDrag] = useState(null)
  const [posee, setPosee] = useState(false)
  const [menu, setMenu] = useState(null) // clic droit : { client, x, y }
  const fermerMenu = useCallback(() => setMenu(null), [])
  const rowRefs = useRef({})
  const scrollRef = useRef(null)

  useEffect(() => {
    Promise.all([
      supabase.from('clients').select('*').order('nom', { ascending: true }),
      supabase.from('groupe_membres').select('client_id'),
      supabase.from('groupes').select('id, nom, couleur, logo_url, parent_id').order('nom', { ascending: true }),
      supabase.from('categories').select('id, nom').order('nom'),
      supabase.from('programmes').select('client_id, groupe_id, date_debut, semaines').not('client_id', 'is', null).is('groupe_id', null),
    ]).then(([{ data: cData, error }, { data: mData }, { data: gData }, { data: catData }, { data: pData }]) => {
      setErreur(!!error)
      setProgPerso(idsAvecProgrammePerso(pData))
      setCategories(catData || [])
      setClients(cData || [])
      setGroupMemberIds(new Set((mData || []).map(m => m.client_id)))
      setGroupes(gData || [])
      setLoading(false)
    })
  }, [version, essai])

  // Après une action du menu clic droit : recharge la liste et prévient la page
  async function clientModifie(info) {
    const { data } = await supabase.from('clients').select('*').order('nom', { ascending: true })
    if (data) setClients(data)
    onClientChange?.(info)
  }

  const individuels = clients.filter(c => !groupMemberIds.has(c.id) || c.favori || progPerso.has(c.id))
  const [typeFiltre, valFiltre] = filtre.split(':')
  const filtreOk = c =>
    !filtre ||
    (typeFiltre === 'offre' ? (c.offre || 'gratuit') === valFiltre
      : typeFiltre === 'cat' ? c.categorie_id === valFiltre
      : valFiltre === 'favori' ? !!c.favori
      : valFiltre === 'perso' ? progPerso.has(c.id)
      : valFiltre === 'seul' ? !groupMemberIds.has(c.id)
      : true)
  const correspond = c =>
    `${c.prenom} ${c.nom}`.toLowerCase().includes(search.trim().toLowerCase()) && filtreOk(c)
  const cmp = (a, b) => (a || '').localeCompare(b || '', 'fr', { sensitivity: 'base' })
  const trier = liste => [...liste].sort(
    tri === 'ordre' ? (a, b) => (a.ordre ?? 1e9) - (b.ordre ?? 1e9) || cmp(a.nom, b.nom) || cmp(a.prenom, b.prenom)
    : tri === 'prenom' ? (a, b) => cmp(a.prenom, b.prenom) || cmp(a.nom, b.nom)
    : tri === 'offre' ? (a, b) => cmp(OFFRE_LABEL[a.offre || 'gratuit'], OFFRE_LABEL[b.offre || 'gratuit']) || cmp(a.nom, b.nom)
    : tri === 'recent' ? (a, b) => cmp(b.created_at, a.created_at)
    : (a, b) => cmp(a.nom, b.nom) || cmp(a.prenom, b.prenom))
  // Les clients inactifs passent en bas, dans une section repliée
  const filtered = trier(individuels.filter(c => c.actif !== false && correspond(c)))
  const inactifs = trier(individuels.filter(c => c.actif === false && correspond(c)))
  // Enregistre un nouvel ordre : la liste visible (peut-être filtrée) est
  // replacée dans l'ordre complet, puis chaque client reçoit sa position.
  async function enregistrerOrdre(visibleOrdonne) {
    const complet = individuels.filter(c => c.actif !== false)
      .sort((a, b) => (a.ordre ?? 1e9) - (b.ordre ?? 1e9) || cmp(a.nom, b.nom) || cmp(a.prenom, b.prenom))
    const visibles = new Set(visibleOrdonne.map(c => c.id))
    let k = 0
    const final = complet.map(c => visibles.has(c.id) ? visibleOrdonne[k++] : c)
    const changes = final.map((c, i) => ({ id: c.id, ordre: i })).filter(x => clients.find(c => c.id === x.id)?.ordre !== x.ordre)
    if (!changes.length) return
    const ordreDe = Object.fromEntries(changes.map(x => [x.id, x.ordre]))
    setClients(prev => prev.map(c => c.id in ordreDe ? { ...c, ordre: ordreDe[c.id] } : c))
    const res = await Promise.all(changes.map(x => supabase.from('clients').update({ ordre: x.ordre }).eq('id', x.id)))
    const err = res.find(r => r.error)
    if (err) prevenir('Le nouvel ordre n’a pas été enregistré. Réessaie.')
  }

  function deposer(liste, from, to) {
    const ordonne = [...liste]
    const [m] = ordonne.splice(from, 1)
    ordonne.splice(to, 0, m)
    if (tri !== 'ordre') setTri('ordre')
    setPosee(true) // la liste se réordonne et les décalages retombent à 0 dans le même rendu : pas de saut
    setDrag(null)
    requestAnimationFrame(() => requestAnimationFrame(() => setPosee(false)))
    if (from !== to) enregistrerOrdre(ordonne)
  }

  function debutGlisser(e, liste, index) {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    const el = rowRefs.current[liste[index].id]
    const sc = scrollRef.current
    if (!el || !sc) return
    const pas = el.offsetHeight + 2 // hauteur d'une ligne + sa marge
    const centres = liste.map(c => { const r = rowRefs.current[c.id]; return r ? r.offsetTop + r.offsetHeight / 2 : 0 })
    const depart = { y: e.clientY, scroll: sc.scrollTop }
    const calc = (clientY) => {
      const dy = clientY - depart.y + (sc.scrollTop - depart.scroll)
      const centre = centres[index] + dy
      let to = 0
      centres.forEach((c, i) => { if (i !== index && c < centre) to++ })
      return { id: liste[index].id, from: index, to, dy, pas }
    }
    setDrag(calc(e.clientY))
    let dernier = e.clientY
    const bouge = ev => {
      dernier = ev.clientY
      const r = sc.getBoundingClientRect()
      if (ev.clientY < r.top + 36) sc.scrollTop -= 8
      else if (ev.clientY > r.bottom - 36) sc.scrollTop += 8
      setDrag(calc(ev.clientY))
    }
    const fin = () => {
      window.removeEventListener('pointermove', bouge)
      window.removeEventListener('pointerup', fin)
      window.removeEventListener('pointercancel', fin)
      deposer(liste, index, calc(dernier).to)
    }
    window.addEventListener('pointermove', bouge)
    window.addEventListener('pointerup', fin)
    window.addEventListener('pointercancel', fin)
  }

  // Clavier : flèches haut/bas sur la poignée
  function clavierPoignee(e, liste, index) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    const to = Math.max(0, Math.min(liste.length - 1, index + (e.key === 'ArrowUp' ? -1 : 1)))
    if (to !== index) deposer(liste, index, to)
  }

  // Décalage visuel d'une ligne pendant le geste
  const decalage = i => {
    if (!drag) return 0
    if (i === drag.from) return drag.dy
    if (drag.from < drag.to && i > drag.from && i <= drag.to) return -drag.pas
    if (drag.from > drag.to && i >= drag.to && i < drag.from) return drag.pas
    return 0
  }

  // Sous le nom : l'offre, ou pourquoi un joueur de groupe est dans la liste
  const sousTitre = c => groupMemberIds.has(c.id)
    ? (c.favori ? 'Favori' : 'Programme perso')
    : (c.offre ? OFFRE_LABEL[c.offre] || c.offre : null)

  return (
    <div style={S.col}>
      <div style={S.head}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.7rem' }}>
          <p style={S.title}>Clients <span style={S.count}>· {individuels.filter(c => c.actif !== false).length}</span></p>
        </div>
        <style>{`.cls-poignee{opacity:0;transition:opacity .15s ease}.cls-row:hover .cls-poignee,.cls-poignee:focus-visible{opacity:1}@media (hover: none){.cls-poignee{opacity:1}}@media (prefers-reduced-motion: reduce){.cls-row{transition:none !important}}`}</style>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Rechercher…" style={S.search} />
        <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
        <select value={filtre} onChange={e => setFiltre(e.target.value)} style={{ ...S.search, ...S.select, flex: 1, minWidth: 0, color: filtre ? '#1a1a1a' : '#6b7280' }} aria-label="Filtrer les clients">
          <option value="">Tous</option>
          <optgroup label="Type">
            <option value="type:seul">Clients hors groupe</option>
            <option value="type:favori">Favoris</option>
            <option value="type:perso">Programme perso</option>
          </optgroup>
          <optgroup label="Offre">
            {Object.entries(OFFRE_LABEL).map(([k, l]) => <option key={k} value={`offre:${k}`}>{l}</option>)}
          </optgroup>
          {categories.length > 0 && (
            <optgroup label="Catégorie">
              {categories.map(c => <option key={c.id} value={`cat:${c.id}`}>{c.nom}</option>)}
            </optgroup>
          )}
        </select>
        <select value={tri} onChange={e => setTri(e.target.value)} style={{ ...S.search, ...S.select, flex: 1, minWidth: 0, color: '#1a1a1a' }} aria-label="Trier les clients">
          <option value="ordre">Mon ordre</option>
          <option value="nom">Tri : nom</option>
          <option value="prenom">Tri : prénom</option>
          <option value="offre">Tri : offre</option>
          <option value="recent">Plus récents</option>
        </select>
        </div>
      </div>
      <div ref={scrollRef} style={{ ...S.scroll, position: 'relative' }}>
        {loading ? (
          <div aria-busy="true" aria-label="Chargement des clients">
            <style>{`@keyframes clsPulse{0%,100%{opacity:1}50%{opacity:.45}} .cls-skel{animation:clsPulse 1.2s ease-in-out infinite} @media (prefers-reduced-motion: reduce){.cls-skel{animation:none}}`}</style>
            {[0, 1, 2, 3, 4, 5, 6].map(i => (
              <div key={i} className="cls-skel" style={{ ...S.row, cursor: 'default' }}>
                <div style={{ ...S.avatar, background: '#f0f0f1' }} />
                <div style={{ flex: 1 }}>
                  <div style={{ height: 10, width: `${55 + (i * 13) % 35}%`, borderRadius: 5, background: '#f0f0f1' }} />
                  <div style={{ height: 8, width: '35%', borderRadius: 4, background: '#f5f5f6', marginTop: 6 }} />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 && inactifs.length === 0 ? (
          erreur
            ? <p role="alert" style={S.empty}>Impossible de charger les clients.<br /><button onClick={() => setEssai(n => n + 1)} style={{ background: 'none', border: 'none', color: '#374151', textDecoration: 'underline', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', fontSize: 'inherit', minHeight: 44 }}>Réessayer</button></p>
            : <p style={S.empty}>Aucun client trouvé.</p>
        ) : [...filtered, ...(voirInactifs ? inactifs : [])].map((c, i) => {
          const av = getAvatar(c.prenom, c.nom)
          const on = c.id === activeId
          return (
            <div key={c.id}>
            {i === filtered.length && <p style={S.groupsHead}>Inactifs</p>}
            <div role="button" tabIndex={0} onClick={() => onSelect(c.id)}
              onContextMenu={e => { e.preventDefault(); setMenu({ client: c, x: e.clientX, y: e.clientY }) }}
              ref={el => { if (i < filtered.length) rowRefs.current[c.id] = el }}
              className="cls-row"
              style={{
                ...S.row, background: on ? '#eef2f2' : (drag?.id === c.id ? '#ffffff' : 'transparent'), opacity: c.actif === false ? 0.6 : 1,
                position: 'relative',
                transform: i < filtered.length && drag ? `translateY(${decalage(i)}px)${drag.id === c.id ? ' scale(1.02)' : ''}` : 'none',
                transition: posee || drag?.id === c.id ? 'background-color 0.15s ease' : 'transform 0.22s cubic-bezier(0.2, 0, 0, 1), background-color 0.15s ease',
                zIndex: drag?.id === c.id ? 2 : 'auto',
                boxShadow: drag?.id === c.id ? '0 6px 18px rgba(0,0,0,0.12)' : 'none',
              }}
              onMouseEnter={e => { if (!on && !drag) e.currentTarget.style.background = '#f7f7f8' }}
              onMouseLeave={e => { if (!on && !drag) e.currentTarget.style.background = 'transparent' }}
            >
              {c.avatar_url
                ? <img loading="lazy" src={c.avatar_url} alt="" style={{ ...S.avatar, objectFit: 'cover' }} />
                : <div style={{ ...S.avatar, background: av.bg, color: av.text }}>{av.initiales}</div>}
              <div style={{ minWidth: 0 }}>
                <p style={S.name}>{c.prenom} {c.nom}</p>
                {sousTitre(c) && <p style={S.offre}>{sousTitre(c)}</p>}
              </div>
              {i < filtered.length && (
                <button className="cls-poignee" aria-label={`Déplacer ${c.prenom} ${c.nom}`} title="Glisser pour déplacer"
                  onPointerDown={e => debutGlisser(e, filtered, i)}
                  onKeyDown={e => clavierPoignee(e, filtered, i)}
                  onClick={e => e.stopPropagation()}
                  style={{ ...S.poignee, cursor: drag?.id === c.id ? 'grabbing' : 'grab', opacity: drag?.id === c.id ? 1 : undefined }}>
                  <svg width="12" height="16" viewBox="0 0 12 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="3" r="1.4"/><circle cx="9" cy="3" r="1.4"/><circle cx="3" cy="8" r="1.4"/><circle cx="9" cy="8" r="1.4"/><circle cx="3" cy="13" r="1.4"/><circle cx="9" cy="13" r="1.4"/></svg>
                </button>
              )}
            </div>
            </div>
          )
        })}
        {!loading && inactifs.length > 0 && (
          <button onClick={() => setVoirInactifs(v => !v)} style={S.inactifsBtn}>
            {voirInactifs ? 'Masquer les inactifs' : `Voir les inactifs (${inactifs.length})`}
          </button>
        )}

        {groupes.length > 0 && (() => {
          const topGroupes = groupes.filter(g => !g.parent_id)
          const sousGroupesByParent = {}
          groupes.filter(g => g.parent_id).forEach(g => {
            ;(sousGroupesByParent[g.parent_id] ||= []).push(g)
          })
          const GroupRow = ({ g, indent }) => (
            <div role="button" tabIndex={0} key={g.id} onClick={() => navigate(`/groupe/${g.id}`)} style={{ ...S.groupRow, ...(indent ? { paddingLeft: 9 + indent } : {}) }}
              onMouseEnter={e => e.currentTarget.style.background = '#f7f7f8'}
              onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
            >
              {g.logo_url
                ? <img loading="lazy" src={g.logo_url} alt="" style={{ width: indent ? 22 : 28, height: indent ? 22 : 28, borderRadius: 7, objectFit: 'contain', flexShrink: 0 }} />
                : <div style={{ width: indent ? 22 : 28, height: indent ? 22 : 28, borderRadius: 7, background: (g.couleur || '#6b7280') + '22', flexShrink: 0 }} />}
              <p style={S.groupName}>{g.nom}</p>
            </div>
          )
          return (
            <>
              <p style={S.groupsHead}>Groupes</p>
              {topGroupes.map(g => (
                <div key={g.id}>
                  <GroupRow g={g} />
                  {(sousGroupesByParent[g.id] || []).map(sg => <GroupRow key={sg.id} g={sg} indent={20} />)}
                </div>
              ))}
            </>
          )
        })()}
      </div>
      <MenuClient menu={menu} onClose={fermerMenu} onChange={clientModifie} />
    </div>
  )
}

const S = {
  col: { width: 240, flexShrink: 0, background: 'white', borderRight: '1px solid #eee', display: 'flex', flexDirection: 'column', height: '100vh', position: 'sticky', top: 0 },
  head: { padding: '1.1rem 1rem 0.85rem', borderBottom: '1px solid #f0f0f0' },
  title: { fontSize: '0.92rem', fontWeight: 800, margin: 0, color: '#1a1a1a' },
  count: { color: '#6b7280', fontWeight: 600 },
  gearBtn: { background: 'none', border: 'none', color: '#6b7280', cursor: 'pointer', padding: 4, display: 'flex' },
  search: { width: '100%', boxSizing: 'border-box', border: '1.5px solid #e5e7eb', borderRadius: 10, padding: '7px 10px', fontSize: '0.8rem', outline: 'none', fontFamily: 'inherit' },
  scroll: { flex: 1, overflowY: 'auto', padding: '0.5rem' },
  empty: { fontSize: '0.8rem', color: '#6b7280', textAlign: 'center', padding: '1.5rem 0.5rem' },
  row: { display: 'flex', alignItems: 'center', gap: 9, padding: '8px 9px', borderRadius: 10, cursor: 'pointer', marginBottom: 2, transition: 'background-color 0.15s ease' },
  avatar: { width: 32, height: 32, borderRadius: 9, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: 900, flexShrink: 0 },
  name: { fontSize: '0.8rem', fontWeight: 700, margin: 0, lineHeight: 1.25, color: '#1a1a1a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  offre: { fontSize: '0.75rem', color: '#6b7280', margin: '1px 0 0' },
  select: { appearance: 'none', WebkitAppearance: 'none', background: "#fff url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%236b7280' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\") no-repeat right 10px center", paddingRight: 26, cursor: 'pointer', textOverflow: 'ellipsis' },
  poignee: { marginLeft: 'auto', flexShrink: 0, width: 28, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', borderRadius: 6, color: '#6b7280', touchAction: 'none', padding: 0 },
  inactifsBtn: { display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 'none', padding: '8px 9px', fontSize: '0.75rem', fontWeight: 700, color: '#374151', cursor: 'pointer', fontFamily: 'inherit', textDecoration: 'underline', textUnderlineOffset: 3 },
  groupsHead: { fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#6b7280', margin: '0.9rem 0 0.4rem', padding: '0 9px' },
  groupRow: { display: 'flex', alignItems: 'center', gap: 9, padding: '7px 9px', borderRadius: 10, cursor: 'pointer', marginBottom: 2, transition: 'background-color 0.15s ease' },
  groupName: { fontSize: '0.8rem', fontWeight: 700, margin: 0, color: '#1a1a1a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
}
