import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import ImportExcel from './ImportExcel'
import useClientsEtGroupes from '../hooks/useClientsEtGroupes'
import Icon from '../components/Icon'
import { Cadre, TitrePanneau, Recherche, GroupeTri, ItemTri, LienTri, BIB } from '../components/BiblioCadre'
import { copierSeanceModele, champsExercice, champsSeance, insererExercices } from '../utils/cyclesModeles'
import { confirmer, demander, informer, prevenir } from '../components/Dialogue'
import { ecrire, pasEnregistre } from '../utils/ecrire'
import { sansAccent } from '../utils/texte'
import { toutesLesLignes } from '../utils/toutesLesLignes'
import { noterOrigine, origineDe, seanceDuModele } from '../utils/modeleEnEdition'
import useListeLocale from '../hooks/useListeLocale'
import useEscape from '../hooks/useEscape'
import { sendNotif } from '../notifs'

const TOUS = '__tous'
const SANS = '__sans'

export default function SeanceTemplates() {
  const navigate = useNavigate()
  const [templates, setTemplates]         = useState([])
  const [loading, setLoading]             = useState(true)
  const [erreurChargement, setErreurChargement] = useState(false)
  const [openFolders, setOpenFolders]     = useListeLocale('dossiers_modeles_seance')
  const [showImport, setShowImport]       = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [showNewFolder, setShowNewFolder] = useState(false)
  const [renamingFolder, setRenamingFolder] = useState(null)
  const [renameVal, setRenameVal]         = useState('')
  const [movingId, setMovingId]           = useState(null)
  const [drafts, setDrafts]               = useState([])
  const [recherche, setRecherche]         = useState('')
  const [dossierActif, setDossierActif]   = useState(TOUS)
  const [ouverts, setOuverts]             = useState(new Set()) // cartes dépliées (fermées par défaut)

  const [ouvrantId, setOuvrantId]         = useState(null) // modèle en cours d'ouverture ou de copie

  // Assignation à un client — individuels en liste normale, groupes à part
  // (au clic, la liste de ses membres s'affiche pour cocher dedans).
  const [sendingTemplate, setSendingTemplate] = useState(null)
  const { individuels, groupes, loading: chargeClients } = useClientsEtGroupes('id, prenom, nom, user_id')
  const [clientProgrammes, setClientProgrammes] = useState({})
  const [chargeProgs, setChargeProgs]     = useState(false)
  const [rechercheClient, setRechercheClient] = useState('')
  const [prevenirClients, setPrevenirClients] = useState(false)
  const [openGroupIds, setOpenGroupIds]   = useState(new Set())
  const [selectedAssign, setSelectedAssign] = useState({})  // clientId → programmeId
  const [assigning, setAssigning]         = useState(false)
  const [assignDone, setAssignDone]       = useState(false)

  useEffect(() => { fetchTemplates(); fetchDrafts() }, [])

  async function fetchDrafts() {
    const { data } = await supabase
      .from('seances')
      .select('id, nom, created_at')
      .is('programme_id', null)
      .order('created_at', { ascending: false })
    setDrafts(data || [])
  }

  async function supprimerBrouillon(id) {
    if (!await confirmer(origineDe(id).modele ? 'Abandonner cette modification ? Le modèle garde sa version enregistrée.' : 'Supprimer ce brouillon et ses exercices ?', { action: 'Supprimer', danger: true })) return
    if (!await ecrire(supabase.from('seances').delete().eq('id', id), "Le brouillon n'a pas été supprimé.")) return
    noterOrigine(id, null)
    setDrafts(prev => prev.filter(d => d.id !== id))
  }

  // Séance provisoire, ouverte dans l'éditeur normal ; `origine` dit où ranger le résultat
  async function ouvrirEditeur(champs, exercices, origine) {
    const { data, error } = await supabase.from('seances').insert([{ ...champs, programme_id: null }]).select('id').single()
    if (error) { pasEnregistre(error, "La séance n'a pas pu être ouverte."); return }
    try { await insererExercices(exercices.map(ex => ({ ...champsExercice(ex), seance_id: data.id }))) }
    catch (e) {
      await supabase.from('seances').delete().eq('id', data.id)
      pasEnregistre(e, "La séance n'a pas pu être ouverte.")
      return
    }
    noterOrigine(data.id, origine)
    return data.id
  }

  async function nouvelleSeance() {
    const nom = (await demander('Nom de la nouvelle séance', '', { action: 'Créer', exemple: 'Bas du corps force' }))?.trim()
    if (!nom || ouvrantId) return
    setOuvrantId('nouvelle')
    const seanceId = await ouvrirEditeur({ nom }, [], [TOUS, SANS].includes(dossierActif) ? {} : { dossier: dossierActif })
    setOuvrantId(null)
    if (seanceId) navigate(`/seance/${seanceId}`)
  }

  // « Modifier » : le modèle s'ouvre dans l'éditeur complet (échauffement, cardio,
  // progressions...). Il n'est remplacé qu'en cliquant « Enregistrer le modèle ».
  async function modifier(t) {
    if (ouvrantId) return
    setOuvrantId(t.id)
    const deja = seanceDuModele(t.id)
    const existe = deja && drafts.some(d => d.id === deja)
    const seanceId = existe ? deja : await ouvrirEditeur(champsSeance({ ...t, ordre: 1 }), t.exercices || [], { modele: t.id })
    if (seanceId && !existe && Object.keys(t.rpe_cibles || {}).length) {
      await ecrire(supabase.from('rpe_seances').insert(Object.entries(t.rpe_cibles).map(([sem, v]) => ({ seance_id: seanceId, semaine: parseInt(sem), rpe_cible: v }))), "Les RPE cibles n'ont pas été repris.")
    }
    setOuvrantId(null)
    if (seanceId) navigate(`/seance/${seanceId}`)
  }

  async function dupliquer(t) {
    if (ouvrantId) return
    setOuvrantId(t.id)
    const { id, created_at, ...contenu } = t
    const { data, error } = await supabase.from('seance_templates').insert([{ ...contenu, nom: `${t.nom} (copie)` }]).select().single()
    setOuvrantId(null)
    if (error) { pasEnregistre(error, "Le modèle n'a pas été dupliqué."); return }
    setTemplates(prev => [data, ...prev])
    informer('Modèle dupliqué')
  }

  async function fetchTemplates() {
    const { data, error } = await supabase.from('seance_templates').select('*').order('created_at', { ascending: false })
    setErreurChargement(!!error)
    if (!error) setTemplates(data || [])
    setLoading(false)
  }

  async function supprimer({ id, nom }) {
    if (!await confirmer(`Supprimer le modèle « ${nom} » ?\n\nLes séances déjà envoyées à tes clients ne changent pas.`, { action: 'Supprimer', danger: true })) return
    if (!await ecrire(supabase.from('seance_templates').delete().eq('id', id), "Le modèle n'a pas été supprimé.")) return
    setTemplates(prev => prev.filter(t => t.id !== id))
  }

  // ── Dossiers ──────────────────────────────────────────────────────────────

  async function creerDossier() {
    if (!newFolderName.trim()) return
    setShowNewFolder(false)
    setNewFolderName('')
    setOpenFolders(prev => new Set([...prev, newFolderName.trim()]))
    setDossierActif(newFolderName.trim())
  }

  async function renommerDossier(oldName, newName) {
    if (!newName.trim() || newName.trim() === oldName) { setRenamingFolder(null); return }
    setRenamingFolder(null)
    if (templates.some(t => t.dossier === newName.trim()) && !await confirmer(`Le dossier « ${newName.trim()} » existe déjà. Réunir les deux dossiers ?`, { action: 'Réunir' })) return
    if (!await ecrire(supabase.from('seance_templates').update({ dossier: newName.trim() }).eq('dossier', oldName), "Le dossier n'a pas été renommé.")) return
    setTemplates(prev => prev.map(t => t.dossier === oldName ? { ...t, dossier: newName.trim() } : t))
    setOpenFolders(prev => { const n = new Set(prev); n.delete(oldName); n.add(newName.trim()); return n })
    if (dossierActif === oldName) setDossierActif(newName.trim())
  }

  async function supprimerDossier(name) {
    if (!await confirmer(`Supprimer le dossier « ${name} » ? Les modèles qu'il contient sont gardés, dans « Sans dossier ».`, { action: 'Supprimer', danger: true })) return
    if (!await ecrire(supabase.from('seance_templates').update({ dossier: null }).eq('dossier', name), "Le dossier n'a pas été supprimé.")) return
    setTemplates(prev => prev.map(t => t.dossier === name ? { ...t, dossier: null } : t))
    setOpenFolders(prev => { const n = new Set(prev); n.delete(name); return n })
    if (dossierActif === name) setDossierActif(TOUS)
  }

  async function deplacerDansFolder(templateId, dossier) {
    setMovingId(null)
    if (!await ecrire(supabase.from('seance_templates').update({ dossier: dossier || null }).eq('id', templateId), "Le déplacement n'a pas été enregistré.")) return
    setTemplates(prev => prev.map(t => t.id === templateId ? { ...t, dossier: dossier || null } : t))
  }

  // ── Assignation ───────────────────────────────────────────────────────────

  async function openAssign(template, e) {
    e.stopPropagation()
    setSendingTemplate(template)
    setSelectedAssign({})
    setOpenGroupIds(new Set())
    setAssignDone(false)
    setRechercheClient('')
    setPrevenirClients(false)
    setChargeProgs(true)
    // Relu à chaque ouverture : un cycle a pu être créé depuis
    const { data, error } = await toutesLesLignes(() => supabase.from('programmes')
      .select('id, nom, client_id').not('client_id', 'is', null).order('created_at', { ascending: false }).order('id'))
    const progsByClient = {}
    for (const p of (data || [])) (progsByClient[p.client_id] ||= []).push(p)
    setClientProgrammes(progsByClient)
    setChargeProgs(false)
    if (error) pasEnregistre(error, "Les cycles de tes clients n'ont pas pu être chargés.")
  }

  function toggleClient(clientId) {
    setSelectedAssign(prev => {
      const next = { ...prev }
      if (next[clientId] !== undefined) {
        delete next[clientId]
      } else {
        const progs = clientProgrammes[clientId]
        next[clientId] = progs?.[0]?.id || null
      }
      return next
    })
  }

  function renderAssignRow(c) {
    const progs = clientProgrammes[c.id] || []
    const isChecked = selectedAssign[c.id] !== undefined
    return (
      <div key={c.id} style={{ ...S.clientRow, background: isChecked ? '#f3f4f6' : 'white', borderColor: isChecked ? '#d1d5db' : '#e5e7eb' }}>
        <div role="button" tabIndex={0} style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', cursor: progs.length > 0 ? 'pointer' : 'default' }}
          onClick={() => progs.length > 0 && toggleClient(c.id)}>
          <div style={{
            width: 20, height: 20, borderRadius: 6, border: `2px solid ${isChecked ? '#333333' : '#d1d5db'}`,
            background: isChecked ? '#333333' : 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          }}>
            {isChecked && <span style={{ color: '#e4f816', display: 'flex' }}><Icon name="check" size={14} /></span>}
          </div>
          <div>
            <p style={{ margin: 0, fontWeight: '700', fontSize: '0.9rem', color: '#333' }}>{c.prenom} {c.nom}</p>
            {progs.length === 0 && <p style={{ margin: 0, fontSize: '0.75rem', color: '#dc2626' }}>Aucun cycle : envoi impossible</p>}
          </div>
        </div>
        {isChecked && progs.length > 1 && (
          <select
            value={selectedAssign[c.id] || ''}
            onChange={e => setSelectedAssign(prev => ({ ...prev, [c.id]: e.target.value }))}
            onClick={e => e.stopPropagation()}
            style={{ marginLeft: 'auto', fontSize: '0.8rem', border: '1.5px solid #d1d5db', borderRadius: 8, padding: '0.3rem 0.5rem', background: 'white', color: '#374151', outline: 'none' }}>
            {progs.map(p => <option key={p.id} value={p.id}>{p.nom}</option>)}
          </select>
        )}
        {isChecked && progs.length === 1 && (
          <span style={{ marginLeft: 'auto', fontSize: '0.75rem', color: '#6b7280', background: '#f3f4f6', padding: '0.2rem 0.5rem', borderRadius: 6 }}>{progs[0].nom}</span>
        )}
      </div>
    )
  }

  const assignCount = Object.keys(selectedAssign).length
  const tousClients = [...individuels, ...groupes.flatMap(g => g.membres)]
  const cherche = sansAccent(rechercheClient.trim())
  const trouves = cherche ? tousClients.filter((c, i) => sansAccent(`${c.prenom} ${c.nom}`).includes(cherche) && tousClients.findIndex(x => x.id === c.id) === i) : null
  // Coche ou décoche tous les membres d'un groupe qui ont un cycle
  function toggleGroupe(g) {
    const possibles = g.membres.filter(m => clientProgrammes[m.id]?.length)
    const tous = possibles.length > 0 && possibles.every(m => selectedAssign[m.id] !== undefined)
    setSelectedAssign(prev => {
      const next = { ...prev }
      possibles.forEach(m => { if (tous) delete next[m.id]; else next[m.id] ??= clientProgrammes[m.id][0].id })
      return next
    })
  }

  async function assignerTemplate() {
    const entries = Object.entries(selectedAssign).filter(([, progId]) => progId)
    if (entries.length === 0) return
    setAssigning(true)
    const echecs = []
    for (const [clientId, progId] of entries) {
      try {
        const { data, error } = await supabase.from('seances')
          .select('ordre').eq('programme_id', progId)
        if (error) throw error
        await copierSeanceModele(progId, sendingTemplate, Math.max(0, ...(data || []).map(s => s.ordre || 0)) + 1)
        const userId = prevenirClients && tousClients.find(c => c.id === clientId)?.user_id
        if (userId) await sendNotif(userId, { titre: 'Nouvelle séance', corps: `« ${sendingTemplate.nom} » a été ajoutée à ton programme`, type: 'seance', lien: '/client/mon-programme' }).catch(() => {})
      } catch (e) {
        echecs.push(clientId)
        console.error('[SeanceTemplates] envoi échoué :', e.message)
      }
    }
    setAssigning(false)
    if (echecs.length) {
      // Les envois réussis sont décochés : on peut réessayer sans créer de doublon
      setSelectedAssign(Object.fromEntries(entries.filter(([c]) => echecs.includes(c))))
      prevenir(`Séance non envoyée à ${echecs.length} client${echecs.length > 1 ? 's' : ''} sur ${entries.length}. Vérifie ta connexion et réessaie : seuls les envois en échec restent cochés.`)
      return
    }
    setAssignDone(true)
    setTimeout(() => {
      setSendingTemplate(null)
      setSelectedAssign({})
      setAssignDone(false)
    }, 1500)
  }

  // ── Rendu ─────────────────────────────────────────────────────────────────

  useEscape(() => { if (!assigning) setSendingTemplate(null) })

  if (loading) return <div style={S.centered}><p style={{ color: '#6b7280' }}>Chargement...</p></div>

  function blocLetter(code) {
    if (!code) return null
    const m = code.match(/^[A-Za-z]+/)
    return m ? m[0].toUpperCase() : null
  }
  function renderExercicesBlocs(exs) {
    const items = []
    let prevBloc = null
    exs.forEach((ex, i) => {
      const bloc = blocLetter(ex.code)
      if (bloc && bloc !== prevBloc) {
        items.push(
          <div key={`hdr-${i}`} style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: i > 0 ? 12 : 0, marginBottom: 4 }}>
            <span style={BIB.blocPuce}>Bloc {bloc}</span>
            <div style={{ flex: 1, height: 1, background: '#e5e7eb' }} />
          </div>
        )
        prevBloc = bloc
      }
      // « 4 × 6 » ; les répétitions non numériques (« 30 s ») restent telles quelles
      const dosage = [ex.series, ex.repetitions].filter(Boolean).join(' × ')
      items.push(
        <div key={i} style={S.exRow}>
          {ex.code && <span style={BIB.codeTag}>{ex.code}</span>}
          <span style={S.exNom}>{ex.nom}</span>
          <span style={S.exDosage}>
            {dosage}{ex.recuperation ? `${dosage ? ' · ' : ''}récup ${ex.recuperation}` : ''}
          </span>
        </div>
      )
    })
    return items
  }

  const allFolders = [...new Set([...openFolders, ...templates.map(t => t.dossier).filter(Boolean)])].sort()
  const q = sansAccent(recherche.trim())
  const visibles = templates
    .filter(t => dossierActif === TOUS || (dossierActif === SANS ? !t.dossier : t.dossier === dossierActif))
    .filter(t => !q || sansAccent(t.nom).includes(q) || (t.exercices || []).some(ex => sansAccent(ex.nom).includes(q)))
  const titreSelection = dossierActif === TOUS ? 'Tous les modèles' : dossierActif === SANS ? 'Sans dossier' : dossierActif
  const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`

  function renderTemplate(t) {
    const exs = t.exercices || []
    const nbBlocs = new Set(exs.map(ex => blocLetter(ex.code)).filter(Boolean)).size
    const ouvert = ouverts.has(t.id)
    const basculer = () => setOuverts(prev => { const n = new Set(prev); n.has(t.id) ? n.delete(t.id) : n.add(t.id); return n })

    return (
      <div key={t.id} style={BIB.carte}>
        {/* En-tête de la carte */}
        <div style={{ ...BIB.carteTete, ...(ouvert ? {} : { paddingBottom: 12 }) }}>
          <button onClick={basculer} aria-expanded={ouvert} aria-label={ouvert ? 'Fermer la séance' : 'Ouvrir la séance'} style={{ ...BIB.icone, width: 24, height: 24, marginTop: -2 }}>
            <span style={{ display: 'inline-flex', transform: ouvert ? 'rotate(90deg)' : 'none', transition: 'transform 0.2s' }}><Icon name="chevron-right" size={16} /></span>
          </button>
          <div role="button" tabIndex={0} onClick={basculer} style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}>
            <p style={BIB.carteNom}>{t.nom}</p>
            <p style={BIB.carteMeta}>{[
              pluriel(exs.length, 'exercice'), nbBlocs > 0 && pluriel(nbBlocs, 'bloc'),
              t.echauffement?.length > 0 && 'échauffement', (t.cardio_blocs?.length > 0 || t.cardio_debut || t.cardio_fin) && 'cardio',
            ].filter(Boolean).join(' · ')}</p>
          </div>
          <div style={{ display: 'flex', flexShrink: 0 }}>
            <div style={{ position: 'relative' }}>
              <button onClick={e => { e.stopPropagation(); setMovingId(movingId === t.id ? null : t.id) }}
                style={BIB.icone} title="Déplacer dans un dossier" aria-label="Déplacer dans un dossier"><Icon name="folder" size={14} /></button>
              {movingId === t.id && (
                <div style={BIB.menu} onClick={e => e.stopPropagation()}>
                  <button style={BIB.menuItem} onClick={() => deplacerDansFolder(t.id, null)}>
                    <span style={{ color: '#6b7280' }}>Sans dossier</span>
                  </button>
                  {allFolders.map(f => (
                    <button key={f} style={{ ...BIB.menuItem, fontWeight: t.dossier === f ? 700 : 600 }} onClick={() => deplacerDansFolder(t.id, f)}>
                      {t.dossier === f && <Icon name="check" size={14} />}{f}
                    </button>
                  ))}
                  <div style={{ padding: '0.5rem 0.65rem' }}>
                    <input autoFocus placeholder="Nouveau dossier…" aria-label="Nouveau dossier"
                      style={{ ...S.editInput, width: '100%', fontSize: '0.8rem' }}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && e.target.value.trim()) {
                          const name = e.target.value.trim()
                          setOpenFolders(prev => new Set([...prev, name]))
                          deplacerDansFolder(t.id, name)
                        }
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
            <button onClick={() => dupliquer(t)} disabled={ouvrantId === t.id} style={BIB.icone} title="Dupliquer le modèle" aria-label="Dupliquer le modèle"><Icon name="copy" size={14} /></button>
            <button onClick={e => { e.stopPropagation(); supprimer(t) }} style={BIB.icone} title="Supprimer le modèle" aria-label="Supprimer le modèle"><Icon name="trash" size={14} /></button>
          </div>
        </div>

        {/* Contenu : exercices par bloc, ou éditeur */}
        {ouvert && <div style={{ padding: '12px 14px' }}>
          {exs.length === 0 ? (
            <p style={{ color: '#6b7280', fontSize: '0.82rem', margin: 0 }}>Séance vide.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {renderExercicesBlocs(exs)}
            </div>
          )}
        </div>}

        {/* Pied : actions */}
        <div style={BIB.cartePied}>
          <button onClick={e => openAssign(t, e)} style={BIB.btnPetitP}>Envoyer</button>
          <button onClick={() => modifier(t)} disabled={ouvrantId === t.id} style={BIB.btnPetit}>{ouvrantId === t.id ? 'Ouverture…' : 'Modifier'}</button>
        </div>
      </div>
    )
  }

  return (
    <div onClick={() => setMovingId(null)}>

      {/* Modal assignation */}
      {sendingTemplate && (
        <div style={S.overlay} onClick={() => !assigning && setSendingTemplate(null)}>
          <div style={S.modal} onClick={e => e.stopPropagation()}>
            <div style={S.modalHeader}>
              <div>
                <p style={S.modalLabel}>Envoyer le modèle</p>
                <p style={S.modalTitle}>{sendingTemplate.nom}</p>
              </div>
              <button onClick={() => setSendingTemplate(null)} style={S.closeBtn} aria-label="Fermer"><Icon name="x" size={18} /></button>
            </div>

            {assignDone ? (
              <div style={{ textAlign: 'center', padding: '2.5rem 1rem' }}>
                <p style={{ fontWeight: '700', color: '#333' }}>Séance ajoutée</p>
              </div>
            ) : (
              <>
                <div style={{ padding: '0.75rem 1.25rem 0' }}>
                  <input value={rechercheClient} onChange={e => setRechercheClient(e.target.value)} placeholder="Rechercher un client" aria-label="Rechercher un client"
                    style={{ ...S.editInput, width: '100%' }} />
                </div>
                <div style={S.clientList}>
                  {chargeProgs || chargeClients ? (
                    <p style={{ color: '#6b7280', textAlign: 'center', padding: '2rem', fontSize: '0.85rem' }}>Chargement…</p>
                  ) : trouves ? (
                    trouves.length ? trouves.map(c => renderAssignRow(c))
                      : <p style={{ color: '#6b7280', textAlign: 'center', padding: '2rem', fontSize: '0.85rem' }}>Aucun client à ce nom.</p>
                  ) : individuels.length === 0 && groupes.length === 0 ? (
                    <p style={{ color: '#6b7280', textAlign: 'center', padding: '2rem', fontSize: '0.85rem' }}>Aucun client.</p>
                  ) : (
                    <>
                      {individuels.map(c => renderAssignRow(c))}
                      {groupes.map(g => {
                        const isOpen = openGroupIds.has(g.id)
                        const nbCoches = g.membres.filter(m => selectedAssign[m.id] !== undefined).length
                        return (
                          <div key={g.id}>
                            <div role="button" tabIndex={0}
                              onClick={() => setOpenGroupIds(prev => { const n = new Set(prev); n.has(g.id) ? n.delete(g.id) : n.add(g.id); return n })}
                              style={{ ...S.clientRow, cursor: 'pointer', background: '#f9fafb' }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                                <span style={{ width: 8, height: 8, borderRadius: '50%', background: g.couleur || '#6b7280', flexShrink: 0 }} />
                                <p style={{ margin: 0, fontWeight: '700', fontSize: '0.9rem', color: '#333' }}>{g.nom}</p>
                                {nbCoches > 0 && <span style={{ fontSize: '0.75rem', color: '#333333', fontWeight: 700 }}>{nbCoches} coché{nbCoches > 1 ? 's' : ''}</span>}
                              </div>
                              <span style={{ marginLeft: 'auto', color: '#6b7280', fontSize: '0.75rem' }}>{g.membres.length} membre{g.membres.length > 1 ? 's' : ''}</span>
                              <span style={{ color: '#6b7280', display: 'inline-flex', transform: isOpen ? 'rotate(90deg)' : 'none' }}><Icon name="chevron-right" size={16} /></span>
                            </div>
                            {isOpen && (
                              <div style={{ paddingLeft: '1.1rem', display: 'flex', flexDirection: 'column', gap: '0.4rem', marginTop: '0.4rem', marginBottom: '0.4rem' }}>
                                <button onClick={() => toggleGroupe(g)} style={{ ...BIB.btnPetit, alignSelf: 'flex-start' }}>Tout cocher ou décocher</button>
                                {g.membres.map(c => renderAssignRow(c))}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </>
                  )}
                </div>

                <label style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0.75rem 1.25rem 0', fontSize: '0.85rem', color: '#374151', cursor: 'pointer' }}>
                  <input type="checkbox" checked={prevenirClients} onChange={e => setPrevenirClients(e.target.checked)} style={{ accentColor: '#333333', width: 18, height: 18 }} />
                  Leur envoyer une notification
                </label>
                <div style={S.modalFooter}>
                  <button onClick={() => setSendingTemplate(null)} style={BIB.btn}>Annuler</button>
                  <button onClick={assignerTemplate} disabled={assignCount === 0 || assigning}
                    style={{ ...BIB.btnP, opacity: assignCount === 0 ? 0.4 : 1 }}>
                    {assigning ? 'Envoi…' : `Envoyer à ${assignCount} client${assignCount > 1 ? 's' : ''}`}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {showImport && (
        <ImportExcel mode="template" onClose={() => setShowImport(false)}
          onImported={() => { setShowImport(false); fetchTemplates() }} />
      )}

      <Cadre panneau={
        <>
          <TitrePanneau titre="Modèles de séances" sous={pluriel(templates.length, 'modèle')} />
          <Recherche value={recherche} onChange={setRecherche} placeholder="Rechercher un modèle ou un exercice" />
          <GroupeTri titre="Dossiers" action={<LienTri onClick={() => setShowNewFolder(true)}>+ Nouveau</LienTri>}>
            {showNewFolder && (
              <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                <input autoFocus value={newFolderName} onChange={e => setNewFolderName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') creerDossier(); if (e.key === 'Escape') { setShowNewFolder(false); setNewFolderName('') } }}
                  placeholder="Nom du dossier" aria-label="Nom du dossier" style={{ ...S.editInput, flex: 1, minWidth: 0 }} />
                <button onClick={creerDossier} style={BIB.btnPetitP}>Créer</button>
              </div>
            )}
            <ItemTri actif={dossierActif === TOUS} n={templates.length} onClick={() => setDossierActif(TOUS)}>Tous les modèles</ItemTri>
            {allFolders.map(f => (
              <ItemTri key={f} icone={dossierActif === f ? 'folder-open' : 'folder'} actif={dossierActif === f}
                n={templates.filter(t => t.dossier === f).length} onClick={() => setDossierActif(f)}>{f}</ItemTri>
            ))}
            <ItemTri actif={dossierActif === SANS} n={templates.filter(t => !t.dossier).length} onClick={() => setDossierActif(SANS)}>Sans dossier</ItemTri>
          </GroupeTri>
        </>
      }>
        {/* Brouillons */}
        {drafts.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <p style={BIB.etiquette}>Brouillons en cours</p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {drafts.map(d => (
                <div key={d.id} style={S.brouillon}>
                  <div style={{ minWidth: 0 }}>
                    <p style={BIB.carteNom}>{d.nom}{origineDe(d.id).modele ? ' (modification)' : ''}</p>
                    <p style={BIB.carteMeta}>Créé le {new Date(d.created_at).toLocaleDateString('fr-FR')}</p>
                  </div>
                  <button onClick={() => navigate(`/seance/${d.id}`)} style={BIB.btnPetit}>Continuer</button>
                  <button onClick={() => supprimerBrouillon(d.id)} style={BIB.icone} title="Supprimer le brouillon" aria-label="Supprimer le brouillon">
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Barre : sélection courante, actions du dossier, création */}
        <div style={BIB.barre}>
          {renamingFolder && renamingFolder === dossierActif ? (
            <input autoFocus value={renameVal} aria-label="Nouveau nom du dossier"
              onChange={e => setRenameVal(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') renommerDossier(dossierActif, renameVal); if (e.key === 'Escape') setRenamingFolder(null) }}
              onBlur={() => renommerDossier(dossierActif, renameVal)}
              style={{ ...S.editInput, width: 220, fontWeight: 700 }} />
          ) : (
            <span style={BIB.compte}>{titreSelection} · {pluriel(visibles.length, 'modèle')}</span>
          )}
          {dossierActif !== TOUS && dossierActif !== SANS && (
            <>
              <button onClick={() => { setRenamingFolder(dossierActif); setRenameVal(dossierActif) }} style={BIB.icone} title="Renommer le dossier" aria-label="Renommer le dossier"><Icon name="edit" size={14} /></button>
              <button onClick={() => supprimerDossier(dossierActif)} style={BIB.icone} title="Supprimer le dossier" aria-label="Supprimer le dossier"><Icon name="trash" size={14} /></button>
            </>
          )}
          <div style={BIB.droite}>
            <button onClick={() => setShowImport(true)} style={BIB.btn}>Importer depuis Excel</button>
            <button onClick={nouvelleSeance} style={BIB.btnP}>+ Nouvelle séance</button>
          </div>
        </div>

        {visibles.length === 0 ? (
          <div style={BIB.vide}>
            <p style={{ fontWeight: 700, color: '#374151', margin: '0 0 0.35rem' }}>
              {erreurChargement ? 'Chargement impossible' : templates.length === 0 ? 'Aucun modèle' : q ? 'Aucun modèle ne correspond' : 'Dossier vide'}
            </p>
            <p style={{ margin: 0 }}>
              {erreurChargement ? <button onClick={fetchTemplates} style={BIB.btnPetit}>Réessayer</button> : templates.length === 0 ? 'Crée ta première séance ou importe-la depuis Excel.'
                : q ? 'Change ta recherche.' : 'Range un modèle ici avec l’icône dossier de sa carte.'}
            </p>
          </div>
        ) : (
          <div style={BIB.grille}>
            {visibles.map(t => renderTemplate(t))}
          </div>
        )}
      </Cadre>
    </div>
  )
}

const S = {
  centered:       { minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  brouillon:      { background: 'white', border: '1.5px dashed #c4c8cf', borderRadius: 12, padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10 },
  exRow:          { display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0' },
  exNom:          { flex: 1, minWidth: 0, fontSize: '0.82rem', fontWeight: '600', color: '#333333' },
  exDosage:       { fontSize: '0.78rem', fontWeight: '600', color: '#6b7280', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
  editInput:      { padding: '0.45rem 0.6rem', border: '1.5px solid #e5e7eb', borderRadius: 8, fontSize: '0.85rem', color: '#333', outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit' },
  // Modal assignation
  overlay:        { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' },
  modal:          { background: 'white', borderRadius: 18, width: '100%', maxWidth: 480, maxHeight: '80vh', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.2)' },
  modalHeader:    { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '1.25rem 1.25rem 1rem', borderBottom: '1px solid #f3f4f6' },
  modalLabel:     { fontSize: '0.75rem', fontWeight: '700', color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.07em', margin: '0 0 0.2rem' },
  modalTitle:     { fontSize: '1rem', fontWeight: '800', color: '#333333', margin: 0 },
  closeBtn:       { background: 'none', border: 'none', color: '#6b7280', cursor: 'pointer', fontSize: '1.1rem', padding: '0.1rem', lineHeight: 1 },
  clientList:     { flex: 1, overflowY: 'auto', padding: '0.75rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' },
  clientRow:      { display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.65rem 0.75rem', borderRadius: 10, border: '1.5px solid #f3f4f6', transition: 'all 0.15s' },
  modalFooter:    { padding: '1rem 1.25rem', borderTop: '1px solid #f3f4f6', display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' },
}
