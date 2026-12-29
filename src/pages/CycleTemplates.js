import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import SeanceAIModal from '../components/SeanceAIModal'
import ClientPicker from '../components/ClientPicker'
import Icon from '../components/Icon'
import { Cadre, TitrePanneau, Recherche, GroupeTri, ItemTri, LienTri, BIB } from '../components/BiblioCadre'
import { confirmer, demander, informer, prevenir } from '../components/Dialogue'
import { ecrire, pasEnregistre } from '../utils/ecrire'
import { sansAccent } from '../utils/texte'
import useListeLocale from '../hooks/useListeLocale'
import useEscape from '../hooks/useEscape'
import { copierSeanceModele, copiesDuModele, enregistrementsTermines, mettreAJourCopies, seancesManquantes } from '../utils/cyclesModeles'

const TOUS = '__tous'
const SANS = '__sans'

export default function CycleTemplates() {
  const navigate = useNavigate()
  const [templates, setTemplates] = useState([])
  const [loading, setLoading] = useState(true)
  const [erreurChargement, setErreurChargement] = useState(false)
  const [deleteConfirm, setDeleteConfirm] = useState(null)
  const [showAI, setShowAI] = useState(false)
  const [ouvrantId, setOuvrantId] = useState(null) // template en cours de matérialisation en brouillon

  // ── Envoyer à un client ──────────────────────────────────────────────────────
  const [sendModal, setSendModal] = useState(null) // template à envoyer
  const [selectedClient, setSelectedClient] = useState(null) // client choisi via ClientPicker
  const [sendForm, setSendForm] = useState({ client_id: '', date_debut: '', nom: '' })
  const [sending, setSending] = useState(false)
  const [sendSuccess, setSendSuccess] = useState(null) // nom du client
  const [sendMode, setSendMode] = useState('nouveau') // 'nouveau' | 'ecraser'
  const [clientProgrammes, setClientProgrammes] = useState([])
  const [programmeToOverwrite, setProgrammeToOverwrite] = useState(null)
  const [loadingProgrammes, setLoadingProgrammes] = useState(false)
  // ── Mettre à jour les cycles déjà envoyés (ajout des nouvelles séances) ──
  const [majModal, setMajModal] = useState(null) // { template, copies, enCours, rapport, exclus }

  // ── Dossiers ─────────────────────────────────────────────────────────────────
  const [openFolders, setOpenFolders]     = useListeLocale('dossiers_modeles_cycle')
  const [showNewFolder, setShowNewFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')
  const [renamingFolder, setRenamingFolder] = useState(null)
  const [renameVal, setRenameVal]         = useState('')
  const [movingId, setMovingId]           = useState(null)
  const [recherche, setRecherche]         = useState('')
  const [dossierActif, setDossierActif]   = useState(TOUS)

  // ── Aperçu : séances dépliées sur les cartes ─────────────────────────────────
  const [openPreviewSeances, setOpenPreviewSeances] = useState(new Set())

  const load = useCallback(async () => {
    setLoading(true)
    await enregistrementsTermines()
    const { data, error } = await supabase
      .from('programme_templates')
      .select('*, programme_template_seances(*)')
      .order('created_at', { ascending: false })
    setErreurChargement(!!error)
    if (!error) setTemplates(data || [])
    setLoading(false)
  }, [])

  function blocLetter(code) {
    if (!code) return null
    const m = code.match(/^[A-Za-z]+/)
    return m ? m[0].toUpperCase() : null
  }

  function togglePreviewSeance(key) {
    setOpenPreviewSeances(prev => { const n = new Set(prev); n.has(key) ? n.delete(key) : n.add(key); return n })
  }

  function creerDossier() {
    if (!newFolderName.trim()) return
    setOpenFolders(prev => new Set([...prev, newFolderName.trim()]))
    setDossierActif(newFolderName.trim())
    setShowNewFolder(false)
    setNewFolderName('')
  }

  async function renommerDossier(oldName, newName) {
    if (!newName.trim() || newName.trim() === oldName) { setRenamingFolder(null); return }
    setRenamingFolder(null)
    if (templates.some(t => t.dossier === newName.trim()) && !await confirmer(`Le dossier « ${newName.trim()} » existe déjà. Réunir les deux dossiers ?`, { action: 'Réunir' })) return
    if (!await ecrire(supabase.from('programme_templates').update({ dossier: newName.trim() }).eq('dossier', oldName), "Le dossier n'a pas été renommé.")) return
    setTemplates(prev => prev.map(t => t.dossier === oldName ? { ...t, dossier: newName.trim() } : t))
    setOpenFolders(prev => { const n = new Set(prev); n.delete(oldName); n.add(newName.trim()); return n })
    if (dossierActif === oldName) setDossierActif(newName.trim())
  }

  async function supprimerDossier(name) {
    if (!await confirmer(`Supprimer le dossier « ${name} » ? Les cycles qu'il contient sont gardés, dans « Sans dossier ».`, { action: 'Supprimer', danger: true })) return
    if (!await ecrire(supabase.from('programme_templates').update({ dossier: null }).eq('dossier', name), "Le dossier n'a pas été supprimé.")) return
    setTemplates(prev => prev.map(t => t.dossier === name ? { ...t, dossier: null } : t))
    setOpenFolders(prev => { const n = new Set(prev); n.delete(name); return n })
    if (dossierActif === name) setDossierActif(TOUS)
  }

  async function deplacerDansFolder(templateId, dossier) {
    setMovingId(null)
    if (!await ecrire(supabase.from('programme_templates').update({ dossier: dossier || null }).eq('id', templateId), "Le déplacement n'a pas été enregistré.")) return
    setTemplates(prev => prev.map(t => t.id === templateId ? { ...t, dossier: dossier || null } : t))
  }

  useEffect(() => { load() }, [load])

  // Insère les séances (+ exercices + RPE cibles) d'un template dans un programme
  // réel déjà créé — logique partagée entre l'envoi à un client et l'ouverture
  // du brouillon bibliothèque, pour que les deux matérialisent les données de la
  // même façon (cardio compris).
  // Tout ou rien : si une séance échoue, celles déjà créées sont retirées.
  async function materialiserSeances(templateSeancesRaw, programmeId) {
    const seances = [...(templateSeancesRaw || [])].sort((a, b) => a.jour - b.jour || a.ordre - b.ordre)
    const creees = []
    try {
      for (const [idx, ts] of seances.entries()) creees.push((await copierSeanceModele(programmeId, ts, ts.ordre || idx + 1)).id)
    } catch (err) {
      if (creees.length) await supabase.from('seances').delete().in('id', creees)
      throw err
    }
  }

  async function ouvrirMaj(t) {
    setMajModal({ template: t, copies: null, enCours: false, rapport: null, exclus: [] })
    let copies
    try { copies = await copiesDuModele(t.id) } catch (e) { setMajModal(null); pasEnregistre(e, "Les cycles envoyés n'ont pas pu être lus."); return }
    setMajModal(m => m && m.template.id === t.id ? { ...m, copies } : m)
  }
  async function appliquerMaj() {
    setMajModal(m => ({ ...m, enCours: true }))
    try {
      const rapport = await mettreAJourCopies(majModal.template.id, majModal.exclus)
      setMajModal(m => ({ ...m, enCours: false, rapport }))
    } catch (err) {
      pasEnregistre(err, "La mise à jour s'est arrêtée. Relance-la : les séances déjà ajoutées ne le seront pas deux fois.")
      setMajModal(m => ({ ...m, enCours: false }))
    }
  }

  // Crée un nouveau modèle vide + son brouillon d'édition, et ouvre directement
  // ce brouillon dans le vrai éditeur de cycle (Programme.js / Seance.js).
  async function creerTemplate() {
    const nom = (await demander('Nom du nouveau cycle', '', { action: 'Créer', exemple: 'Force 8 semaines' }))?.trim()
    if (!nom || ouvrantId) return
    setOuvrantId('nouveau')
    const { data: tpl, error } = await supabase
      .from('programme_templates')
      .insert({ nom, semaines: 8, description: '', ...dossierCourant() })
      .select().single()
    if (error) { pasEnregistre(error, "Le cycle n'a pas été créé."); setOuvrantId(null); return }
    await ouvrirDraft(tpl)
  }
  const dossierCourant = () => [TOUS, SANS].includes(dossierActif) ? {} : { dossier: dossierActif }

  async function dupliquer(t) {
    if (ouvrantId) return
    setOuvrantId(t.id)
    try {
      const { data: copie, error } = await supabase.from('programme_templates')
        .insert({ nom: `${t.nom} (copie)`, semaines: t.semaines, description: t.description, dossier: t.dossier || null }).select('id').single()
      if (error) throw error
      const seances = (t.programme_template_seances || []).map(({ id, template_id, created_at, ...s }) => ({ ...s, template_id: copie.id }))
      const { error: e2 } = seances.length ? await supabase.from('programme_template_seances').insert(seances) : {}
      if (e2) { await supabase.from('programme_templates').delete().eq('id', copie.id); throw e2 }
      await load()
      informer('Cycle dupliqué')
    } catch (e) { pasEnregistre(e, "Le cycle n'a pas été dupliqué.") }
    setOuvrantId(null)
  }

  // "Modifier" un template existant : rouvre son brouillon s'il existe déjà,
  // sinon le matérialise à partir des données du template (première ouverture,
  // ou template créé par l'IA / migré depuis un ancien template sans brouillon).
  async function ouvrirDraft(t) {
    setOuvrantId(t.id)
    try {
      const { data: existing } = await supabase
        .from('programmes').select('id').eq('bibliotheque_template_id', t.id).maybeSingle()
      if (existing) { navigate(`/programme/${existing.id}`); return }

      const { data: draft, error } = await supabase
        .from('programmes')
        .insert({ nom: t.nom, semaines: t.semaines, bibliotheque_template_id: t.id })
        .select().single()
      if (error) { pasEnregistre(error, "Le cycle n'a pas pu être ouvert."); return }
      try {
        await materialiserSeances(t.programme_template_seances, draft.id)
      } catch (err) {
        await supabase.from('programmes').delete().eq('id', draft.id)
        pasEnregistre(err, "Le cycle n'a pas pu être ouvert.")
        return
      }
      navigate(`/programme/${draft.id}`)
    } finally {
      setOuvrantId(null)
    }
  }

  // Sauvegarde un cycle généré par l'IA comme template
  async function handleAICycleSave(cycle) {
    // Créer le template
    const { data: tmpl, error: tmplErr } = await supabase
      .from('programme_templates')
      .insert({ nom: cycle.nom, semaines: cycle.semaines, description: cycle.note_ia || null, ...dossierCourant() })
      .select().single()
    if (tmplErr) throw tmplErr

    // Créer les séances du template
    const { error } = await supabase.from('programme_template_seances').insert(
      cycle.seances.map(s => ({ template_id: tmpl.id, nom: s.nom, jour: s.ordre, ordre: s.ordre, exercices: s.exercices })))
    if (error) {
      await supabase.from('programme_templates').delete().eq('id', tmpl.id)
      throw error
    }
    await load()
  }

  async function deleteTemplate(id) {
    setDeleteConfirm(null)
    if (!await ecrire(supabase.from('programme_templates').delete().eq('id', id), "Le cycle n'a pas été supprimé.")) return
    load()
  }

  function openSendModal(t) {
    setSendModal(t)
    setSendForm({ client_id: '', date_debut: '', nom: t.nom })
    setSelectedClient(null)
    setSendSuccess(null)
    setSendMode('nouveau')
    setClientProgrammes([])
    setProgrammeToOverwrite(null)
  }

  async function fetchClientProgrammes(clientId) {
    setLoadingProgrammes(true)
    setProgrammeToOverwrite(null)
    const { data, error } = await supabase
      .from('programmes')
      .select('id, nom, semaines, date_debut')
      .eq('client_id', clientId)
      .order('created_at', { ascending: false })
    if (error) pasEnregistre(error, "Les cycles de ce client n'ont pas pu être chargés.")
    setClientProgrammes(data || [])
    setLoadingProgrammes(false)
  }

  async function sendToClient() {
    if (!sendForm.client_id || !sendModal) return
    if (sendMode === 'ecraser') {
      if (!programmeToOverwrite) return
      if (!await confirmer(`Remplacer « ${programmeToOverwrite.nom} » de ${selectedClient?.prenom || 'ce client'} par « ${sendForm.nom || sendModal.nom} » ?\n\nLes séances actuelles seront supprimées avec les charges, les séries, les RPE et les notes déjà saisis. Impossible de revenir en arrière.`, { action: 'Remplacer', danger: true })) return
    }
    setSending(true)

    let progId
    let anciennes = []

    if (sendMode === 'nouveau') {
      const { data: prog, error } = await supabase
        .from('programmes')
        .insert({ nom: sendForm.nom || sendModal.nom, semaines: sendModal.semaines, client_id: sendForm.client_id, date_debut: sendForm.date_debut || null, modele_id: sendModal.id })
        .select().single()
      if (error) { pasEnregistre(error, "Le cycle n'a pas été envoyé."); setSending(false); return }
      progId = prog.id
    } else {
      // Écraser le cycle existant
      progId = programmeToOverwrite.id
      const { data: oldSeances, error } = await supabase.from('seances').select('id').eq('programme_id', progId)
      if (error) { pasEnregistre(error, "Le cycle n'a pas été envoyé."); setSending(false); return }
      anciennes = (oldSeances || []).map(s => s.id)
    }

    // Insérer les séances du template
    try {
      await materialiserSeances(sendModal.programme_template_seances, progId)
    } catch (err) {
      if (sendMode === 'nouveau') await supabase.from('programmes').delete().eq('id', progId)
      pasEnregistre(err, "Le cycle n'a pas été envoyé.")
      setSending(false)
      return
    }

    // Les anciennes séances ne partent qu'une fois les nouvelles en place
    if (sendMode === 'ecraser') {
      const { error: e1 } = anciennes.length
        ? await supabase.from('seances').delete().in('id', anciennes)
        : { error: null }
      const { error: e2 } = await supabase.from('programmes')
        .update({ nom: sendForm.nom || sendModal.nom, semaines: sendModal.semaines, date_debut: sendForm.date_debut || programmeToOverwrite.date_debut, modele_id: sendModal.id })
        .eq('id', progId)
      if (e1 || e2) { pasEnregistre(e1 || e2, "Le cycle n'a été remplacé qu'en partie."); setSending(false); return }
    }

    setSendSuccess(`${selectedClient?.prenom} ${selectedClient?.nom}`)
    setSending(false)
    setTimeout(() => { setSendModal(null); navigate(`/programme/${progId}`) }, 1500)
  }

  useEscape(() => { if (!sending && !majModal?.enCours) { setSendModal(null); setMajModal(null) } })

  // ─── LISTE ───────────────────────────────────────────────────────────────────
  {
    const allFolders = [...new Set([...openFolders, ...templates.map(t => t.dossier).filter(Boolean)])].sort()
    const q = sansAccent(recherche.trim())
    const visibles = templates
      .filter(t => dossierActif === TOUS || (dossierActif === SANS ? !t.dossier : t.dossier === dossierActif))
      .filter(t => !q || sansAccent(`${t.nom} ${t.description || ''} ${(t.programme_template_seances || []).map(s => s.nom).join(' ')}`).includes(q))
    const titreSelection = dossierActif === TOUS ? 'Tous les cycles' : dossierActif === SANS ? 'Sans dossier' : dossierActif
    const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`

    function renderCard(t) {
      const seances = [...(t.programme_template_seances || [])].sort((a, b) => (a.jour - b.jour) || (a.ordre - b.ordre))
      return (
        <div key={t.id} style={BIB.carte}>
          <div style={BIB.carteTete}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={BIB.carteNom}>{t.nom}</p>
              <p style={BIB.carteMeta}>
                {[t.description, pluriel(t.semaines, 'semaine'), pluriel(seances.length, 'séance')].filter(Boolean).join(' · ')}
              </p>
            </div>
            <div style={{ display: 'flex', flexShrink: 0 }}>
              <div style={{ position: 'relative' }}>
                <button
                  onClick={e => { e.stopPropagation(); setMovingId(movingId === t.id ? null : t.id) }}
                  style={{ ...BIB.icone, color: movingId === t.id ? '#333333' : '#6b7280' }}
                  title="Déplacer dans un dossier" aria-label="Déplacer dans un dossier"
                >
                  <Icon name="folder" size={14} />
                </button>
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
                        style={{ ...S.input, padding: '0.4rem 0.6rem', fontSize: '0.8rem' }}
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
              <button style={BIB.icone} onClick={() => dupliquer(t)} disabled={ouvrantId === t.id} title="Dupliquer le cycle" aria-label="Dupliquer le cycle"><Icon name="copy" size={14} /></button>
              <button style={BIB.icone} onClick={() => setDeleteConfirm(t.id)} title="Supprimer le cycle" aria-label="Supprimer le cycle"><Icon name="trash" size={14} /></button>
            </div>
          </div>

          {/* Séances du cycle : un clic déplie les exercices */}
          <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {seances.length === 0 ? (
              <p style={{ color: '#6b7280', fontSize: '0.82rem', margin: 0 }}>Aucune séance dans ce cycle.</p>
            ) : seances.map((s, idx) => {
              const key = s.id || `${t.id}-${idx}`
              const seanceOpen = openPreviewSeances.has(key)
              const exs = s.exercices || []
              return (
                <div key={key} style={S.jour}>
                  <div role="button" tabIndex={0} onClick={() => togglePreviewSeance(key)} style={S.jourTete}>
                    <span style={S.jourTag}>J{s.jour}</span>
                    <span style={{ flex: 1, minWidth: 0, fontWeight: 700, fontSize: '0.82rem', color: '#333333' }}>{s.nom || `Séance ${idx + 1}`}</span>
                    <span style={{ color: '#6b7280', fontSize: '0.75rem', fontWeight: 600, flexShrink: 0 }}>{pluriel(exs.length, 'exercice')}</span>
                    <span style={{ ...S.chevron, transform: seanceOpen ? 'rotate(90deg)' : 'none' }}><Icon name="chevron-right" size={14} /></span>
                  </div>
                  {seanceOpen && (
                    <div style={{ padding: '0 10px 8px', display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {exs.length === 0 ? (
                        <p style={{ color: '#6b7280', fontSize: '0.75rem', margin: 0, padding: '4px 0' }}>Séance vide</p>
                      ) : (() => {
                        const items = []
                        let prevBloc = null
                        exs.forEach((ex, ei) => {
                          const bloc = blocLetter(ex.code)
                          if (bloc && bloc !== prevBloc) {
                            items.push(
                              <div key={`hdr-${ei}`} style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: ei > 0 ? 8 : 0, marginBottom: 2 }}>
                                <span style={BIB.blocPuce}>Bloc {bloc}</span>
                                <div style={{ flex: 1, height: 1, background: '#e5e7eb' }} />
                              </div>
                            )
                            prevBloc = bloc
                          }
                          items.push(
                            <div key={ei} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 0' }}>
                              {ex.code && <span style={{ ...BIB.codeTag, background: 'white', border: '1px solid #e5e7eb' }}>{ex.code}</span>}
                              <span style={{ flex: 1, minWidth: 0, fontSize: '0.8rem', fontWeight: 600, color: '#333333' }}>{ex.nom || 'Sans nom'}</span>
                              <span style={{ fontSize: '0.75rem', fontWeight: 600, color: '#6b7280', flexShrink: 0, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                                {[[ex.series, ex.repetitions].filter(Boolean).join(' × '), ex.tempo && `tempo ${ex.tempo}`].filter(Boolean).join(' · ')}
                              </span>
                            </div>
                          )
                        })
                        return items
                      })()}
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {deleteConfirm === t.id ? (
            <div style={BIB.cartePied}>
              <span style={{ fontSize: '0.8rem', fontWeight: 600, color: '#374151', marginRight: 'auto' }}>Supprimer ce cycle ?</span>
              <button style={BIB.btnPetit} onClick={() => setDeleteConfirm(null)}>Annuler</button>
              <button style={{ ...BIB.btnPetit, background: '#dc2626', borderColor: '#dc2626', color: 'white' }} onClick={() => deleteTemplate(t.id)}>Supprimer</button>
            </div>
          ) : (
            <div style={BIB.cartePied}>
              <button style={BIB.btnPetitP} onClick={() => openSendModal(t)}>Envoyer</button>
              <button style={BIB.btnPetit} onClick={() => ouvrirDraft(t)} disabled={ouvrantId === t.id}>
                {ouvrantId === t.id ? 'Ouverture…' : 'Modifier'}
              </button>
              <button style={BIB.btnPetit} onClick={() => ouvrirMaj(t)} title="Ajouter les nouvelles séances du modèle aux cycles déjà envoyés">Mettre à jour les envoyés</button>
            </div>
          )}
        </div>
      )
    }

    return (
      <div onClick={() => setMovingId(null)}>
        {showAI && (
          <SeanceAIModal
            defaultMode="cycle"
            onClose={() => setShowAI(false)}
            onCycleGenerated={handleAICycleSave}
            onCycleDone={() => setShowAI(false)}
          />
        )}

        <Cadre panneau={
          <>
            <TitrePanneau titre="Modèles de cycles" sous={pluriel(templates.length, 'cycle')} />
            <Recherche value={recherche} onChange={setRecherche} placeholder="Rechercher un cycle" />
            <GroupeTri titre="Dossiers" action={<LienTri onClick={() => setShowNewFolder(true)}>+ Nouveau</LienTri>}>
              {showNewFolder && (
                <div style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
                  <input autoFocus value={newFolderName} onChange={e => setNewFolderName(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') creerDossier(); if (e.key === 'Escape') { setShowNewFolder(false); setNewFolderName('') } }}
                    placeholder="Nom du dossier" aria-label="Nom du dossier" style={{ ...S.input, padding: '0.4rem 0.6rem', fontSize: '0.85rem', flex: 1, minWidth: 0 }} />
                  <button onClick={creerDossier} style={BIB.btnPetitP}>Créer</button>
                </div>
              )}
              <ItemTri actif={dossierActif === TOUS} n={templates.length} onClick={() => setDossierActif(TOUS)}>Tous les cycles</ItemTri>
              {allFolders.map(f => (
                <ItemTri key={f} icone={dossierActif === f ? 'folder-open' : 'folder'} actif={dossierActif === f}
                  n={templates.filter(t => t.dossier === f).length} onClick={() => setDossierActif(f)}>{f}</ItemTri>
              ))}
              <ItemTri actif={dossierActif === SANS} n={templates.filter(t => !t.dossier).length} onClick={() => setDossierActif(SANS)}>Sans dossier</ItemTri>
            </GroupeTri>
          </>
        }>
          <div style={BIB.barre}>
            {renamingFolder && renamingFolder === dossierActif ? (
              <input autoFocus value={renameVal} aria-label="Nouveau nom du dossier"
                onChange={e => setRenameVal(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') renommerDossier(dossierActif, renameVal); if (e.key === 'Escape') setRenamingFolder(null) }}
                onBlur={() => renommerDossier(dossierActif, renameVal)}
                style={{ ...S.input, width: 220, padding: '0.45rem 0.6rem', fontWeight: 700 }} />
            ) : (
              <span style={BIB.compte}>{titreSelection} · {pluriel(visibles.length, 'cycle')}</span>
            )}
            {dossierActif !== TOUS && dossierActif !== SANS && (
              <>
                <button onClick={() => { setRenamingFolder(dossierActif); setRenameVal(dossierActif) }} style={BIB.icone} title="Renommer le dossier" aria-label="Renommer le dossier"><Icon name="edit" size={14} /></button>
                <button onClick={() => supprimerDossier(dossierActif)} style={BIB.icone} title="Supprimer le dossier" aria-label="Supprimer le dossier"><Icon name="trash" size={14} /></button>
              </>
            )}
            <div style={BIB.droite}>
              <button style={BIB.btn} onClick={() => setShowAI(true)}><Icon name="sparkle" size={14} />Générer avec l'IA</button>
              <button style={BIB.btnP} onClick={creerTemplate}>+ Nouveau cycle</button>
            </div>
          </div>

          {loading ? (
            <div style={S.empty}>Chargement…</div>
          ) : visibles.length === 0 ? (
            <div style={BIB.vide}>
              <p style={{ fontWeight: 700, color: '#374151', margin: '0 0 0.35rem' }}>
                {erreurChargement ? 'Chargement impossible' : templates.length === 0 ? 'Aucun cycle' : q ? 'Aucun cycle ne correspond' : 'Dossier vide'}
              </p>
              <p style={{ margin: 0 }}>
                {erreurChargement ? <button onClick={load} style={BIB.btnPetit}>Réessayer</button> : templates.length === 0 ? 'Crée un cycle pour l’appliquer rapidement à tes clients.'
                  : q ? 'Change ta recherche.' : 'Range un cycle ici avec l’icône dossier de sa carte.'}
              </p>
            </div>
          ) : (
            <div style={BIB.grille}>{visibles.map(t => renderCard(t))}</div>
          )}
        </Cadre>

      {/* ── Modale : mettre à jour les cycles déjà envoyés ───────────────────── */}
      {majModal && (() => {
        const modele = [...(majModal.template.programme_template_seances || [])].sort((a, b) => a.ordre - b.ordre)
        const copies = majModal.copies
        const aFaire = (copies || []).map(p => ({ p, manquantes: seancesManquantes(modele, p.seances || []) }))
        const total = aFaire.reduce((n, x) => n + (majModal.exclus.includes(x.p.id) ? 0 : x.manquantes.length), 0)
        return (
          <div style={S.overlay} onClick={() => !majModal.enCours && setMajModal(null)}>
            <div style={{ ...S.modal, maxWidth: 520 }} onClick={e => e.stopPropagation()}>
              <div style={{ fontWeight: 800, fontSize: '1.05rem', color: '#333333', marginBottom: '0.3rem' }}>Mettre à jour « {majModal.template.nom} »</div>
              <p style={{ fontSize: '0.85rem', color: '#4b5563', lineHeight: 1.5, margin: '0 0 1rem' }}>
                Ajoute aux cycles déjà envoyés les séances du modèle qu'ils n'ont pas encore. Les séances existantes, et tout ce que les clients ont rempli, ne sont pas modifiés.
              </p>
              {majModal.rapport ? (
                <>
                  {majModal.rapport.map((x, i) => (
                    <div key={i} style={{ padding: '0.6rem 0', borderTop: i ? '1px solid #f3f4f6' : 'none', fontSize: '0.88rem' }}>
                      <b>{x.client}</b>
                      <div style={{ color: '#4b5563', marginTop: 2 }}>{x.ajoutees.length ? `Ajoutée${x.ajoutees.length > 1 ? 's' : ''} : ${x.ajoutees.join(', ')}` : 'Déjà à jour'}</div>
                    </div>
                  ))}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
                    <button style={S.btnPrimary} onClick={() => setMajModal(null)}>Fermer</button>
                  </div>
                </>
              ) : copies === null ? (
                <p style={{ color: '#6b7280', fontSize: '0.85rem' }}>Chargement…</p>
              ) : copies.length === 0 ? (
                <p style={{ color: '#6b7280', fontSize: '0.85rem' }}>Ce cycle n'a encore été envoyé à personne depuis la bibliothèque.</p>
              ) : (
                <>
                  {aFaire.map(({ p, manquantes }) => (
                    <label key={p.id} style={{ display: 'flex', gap: 10, padding: '0.6rem 0', borderTop: '1px solid #f3f4f6', fontSize: '0.88rem', cursor: manquantes.length ? 'pointer' : 'default' }}>
                      <input type="checkbox" disabled={!manquantes.length} checked={manquantes.length > 0 && !majModal.exclus.includes(p.id)} style={{ accentColor: '#333333', width: 18, height: 18, flexShrink: 0 }}
                        onChange={() => setMajModal(m => ({ ...m, exclus: m.exclus.includes(p.id) ? m.exclus.filter(x => x !== p.id) : [...m.exclus, p.id] }))} />
                      <span>
                      <b>{p.clients ? `${p.clients.prenom} ${p.clients.nom}` : 'Client'}</b>
                      <span style={{ color: '#6b7280' }}> · {(p.seances || []).length} séance{(p.seances || []).length > 1 ? 's' : ''} aujourd'hui</span>
                      <div style={{ color: manquantes.length ? '#1a1a1a' : '#6b7280', marginTop: 2 }}>
                        {manquantes.length ? `À ajouter : ${manquantes.map(t => t.nom.trim()).join(', ')}` : 'Déjà à jour'}
                      </div>
                      </span>
                    </label>
                  ))}
                  <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
                    <button style={S.btnSecondary} onClick={() => setMajModal(null)} disabled={majModal.enCours}>Annuler</button>
                    <button style={{ ...S.btnPrimary, opacity: total && !majModal.enCours ? 1 : 0.5 }} onClick={appliquerMaj} disabled={!total || majModal.enCours}>
                      {majModal.enCours ? 'Mise à jour…' : total ? `Ajouter ${total} séance${total > 1 ? 's' : ''}` : aFaire.some(x => x.manquantes.length) ? 'Choisis un client' : 'Tout est à jour'}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        )
      })()}

      {/* ── Modale : Envoyer à un client ──────────────────────────────────── */}
      {sendModal && (
        <div style={S.overlay} onClick={() => !sending && setSendModal(null)}>
          <div style={S.modal} onClick={e => e.stopPropagation()}>

            {sendSuccess ? (
              // Succès
              <div style={{ textAlign: 'center', padding: '1rem 0' }}>
                <div style={{ fontWeight: '800', fontSize: '1.05rem', color: '#333333', marginBottom: '0.4rem' }}>
                  {sendMode === 'ecraser' ? 'Cycle mis à jour' : 'Cycle envoyé'}
                </div>
                <div style={{ color: '#6b7280', fontSize: '0.875rem' }}>
                  « {sendModal.nom} » {sendMode === 'ecraser' ? 'a été appliqué à' : 'a été créé pour'} <strong>{sendSuccess}</strong>
                </div>
                <div style={{ fontSize: '0.75rem', color: '#6b7280', marginTop: '0.5rem' }}>
                  Redirection vers le programme…
                </div>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.25rem' }}>
                  <div>
                    <div style={{ fontWeight: '800', fontSize: '1.05rem', color: '#333333' }}>Envoyer un cycle</div>
                    <div style={{ fontSize: '0.8rem', color: '#6b7280', marginTop: '2px' }}>
                      Modèle : <strong>{sendModal.nom}</strong> · {sendModal.semaines} sem.
                    </div>
                  </div>
                  <button onClick={() => setSendModal(null)} style={S.btnIcon} aria-label="Fermer"><Icon name="x" size={18} /></button>
                </div>

                {/* Nom du programme */}
                <div style={S.formGroup}>
                  <label style={S.label}>Nom du programme</label>
                  <input
                    style={S.input}
                    value={sendForm.nom}
                    onChange={e => setSendForm(f => ({ ...f, nom: e.target.value }))}
                    placeholder={sendModal.nom}
                  />
                </div>

                {/* Date de début */}
                <div style={S.formGroup}>
                  <label style={S.label}>Date de début <span style={{ color: '#6b7280', fontWeight: 400 }}>(optionnel)</span></label>
                  <input
                    style={S.input}
                    type="date"
                    value={sendForm.date_debut}
                    onChange={e => setSendForm(f => ({ ...f, date_debut: e.target.value }))}
                  />
                </div>

                {/* Sélection du client */}
                <div style={S.formGroup}>
                  <label style={S.label}>Client *</label>
                  <ClientPicker
                    value={sendForm.client_id}
                    clientFields="id, prenom, nom, offre"
                    onChange={(clientId, c) => { setSendForm(f => ({ ...f, client_id: clientId })); setSelectedClient(c); fetchClientProgrammes(clientId) }}
                    placeholder="Choisir un client…"
                  />
                </div>

                {/* Mode : nouveau cycle ou écraser l'existant */}
                {sendForm.client_id && (
                  <div style={S.formGroup}>
                    <label style={S.label}>Mode d'application</label>
                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                      {[
                        { key: 'nouveau',  label: 'Nouveau cycle' },
                        { key: 'ecraser', label: 'Écraser le cycle actuel' },
                      ].map(m => (
                        <button
                          key={m.key}
                          onClick={() => setSendMode(m.key)}
                          style={{
                            flex: 1, padding: '0.55rem 0.5rem', borderRadius: '10px', border: '1.5px solid',
                            fontSize: '0.78rem', fontWeight: '700', cursor: 'pointer',
                            borderColor: sendMode === m.key ? '#1a1a1a' : '#e5e7eb',
                            background: sendMode === m.key ? '#1a1a1a' : 'white',
                            color: sendMode === m.key ? '#e4f816' : '#374151',
                          }}
                        >{m.label}</button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Picker du cycle à écraser */}
                {sendMode === 'ecraser' && sendForm.client_id && (
                  <div style={S.formGroup}>
                    <label style={S.label}>Cycle à remplacer *</label>
                    {loadingProgrammes ? (
                      <div style={{ color: '#6b7280', fontSize: '0.85rem', padding: '0.4rem 0' }}>Chargement…</div>
                    ) : clientProgrammes.length === 0 ? (
                      <div style={{ color: '#dc2626', fontSize: '0.82rem', padding: '0.4rem 0' }}>Ce client n'a pas encore de cycle.</div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', maxHeight: '160px', overflowY: 'auto', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '0.25rem' }}>
                        {clientProgrammes.map(p => (
                          <button
                            key={p.id}
                            onClick={() => setProgrammeToOverwrite(p)}
                            style={{
                              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                              padding: '0.6rem 0.75rem', borderRadius: '6px', border: 'none', cursor: 'pointer', textAlign: 'left',
                              background: programmeToOverwrite?.id === p.id ? '#1a1a1a' : 'transparent',
                            }}
                          >
                            <span style={{ fontWeight: '600', fontSize: '0.875rem', color: programmeToOverwrite?.id === p.id ? '#e4f816' : '#333333' }}>
                              {p.nom}
                            </span>
                            <span style={{ fontSize: '0.75rem', color: programmeToOverwrite?.id === p.id ? 'rgba(228,248,22,0.7)' : '#6b7280' }}>
                              {p.semaines} sem.
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    {programmeToOverwrite && (
                      <div style={{ fontSize: '0.78rem', color: '#92400e', marginTop: '0.4rem', padding: '0.4rem 0.75rem', background: '#fef3c7', borderRadius: '8px' }}>
                        Les séances et exercices de « {programmeToOverwrite.nom} » seront effacés et remplacés par le modèle, avec les charges et les notes déjà saisies par le client.
                      </div>
                    )}
                  </div>
                )}

                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.25rem' }}>
                  <button onClick={() => setSendModal(null)} style={{ ...S.btnSecondary, flex: 1 }}>Annuler</button>
                  <button
                    onClick={sendToClient}
                    disabled={!sendForm.client_id || sending || (sendMode === 'ecraser' && !programmeToOverwrite)}
                    style={{
                      ...S.btnPrimary, flex: 2,
                      opacity: (!sendForm.client_id || sending || (sendMode === 'ecraser' && !programmeToOverwrite)) ? 0.5 : 1,
                      cursor: (!sendForm.client_id || sending || (sendMode === 'ecraser' && !programmeToOverwrite)) ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {sending
                      ? (sendMode === 'ecraser' ? 'Mise à jour…' : 'Création en cours…')
                      : sendMode === 'ecraser' ? 'Écraser le cycle' : 'Envoyer le cycle'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
  }
}

const S = {
  empty: { color: '#6b7280', padding: '2rem', textAlign: 'center' },
  jour: { background: '#fafafa', border: '1px solid #e5e7eb', borderRadius: 10 },
  jourTete: { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 10px', cursor: 'pointer' },
  jourTag: { background: '#333333', color: '#e4f816', fontSize: '0.72rem', fontWeight: 800, borderRadius: 6, padding: '2px 6px', flexShrink: 0 },
  chevron: { display: 'inline-flex', color: '#6b7280', transition: 'transform 0.2s', flexShrink: 0 },
  formGroup: { marginBottom: '1rem' },
  label: { display: 'block', fontSize: '0.72rem', fontWeight: '700', color: '#374151', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.4rem' },
  input: { width: '100%', boxSizing: 'border-box', padding: '0.7rem 0.875rem', border: '1.5px solid #e5e7eb', borderRadius: 10, fontSize: '0.9rem', color: '#333333', outline: 'none' },
  btnPrimary: { background: '#333333', color: '#e4f816', border: 'none', borderRadius: 10, padding: '0.55rem 1rem', fontSize: '0.85rem', fontWeight: '700', cursor: 'pointer', whiteSpace: 'nowrap' },
  btnSecondary: { background: 'white', color: '#374151', border: '1.5px solid #e5e7eb', borderRadius: 10, padding: '0.55rem 0.9rem', fontSize: '0.85rem', fontWeight: '600', cursor: 'pointer', whiteSpace: 'nowrap' },
  btnIcon: { width: 32, height: 32, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'none', border: 'none', borderRadius: 8, cursor: 'pointer', padding: 0, color: '#6b7280', flexShrink: 0 },
  overlay: {
    position: 'fixed', inset: 0, zIndex: 1000,
    background: 'rgba(0,0,0,0.5)', display: 'flex',
    alignItems: 'center', justifyContent: 'center', padding: '1rem',
  },
  modal: {
    background: 'white', borderRadius: '16px', padding: '1.5rem',
    width: '100%', maxWidth: '460px', boxShadow: '0 20px 60px rgba(0,0,0,0.25)',
    maxHeight: '90vh', overflowY: 'auto',
  },
}
