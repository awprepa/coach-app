import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import SchemaTerrainEditor from '../components/SchemaTerrainEditor'
import { consignesDe } from '../utils/consignesSchema'
import AjouterIntermittentModal from '../components/AjouterIntermittentModal'
import Icon from '../components/Icon'
import { confirmer, demander, informer, quitterSaisie } from '../components/Dialogue'
import { ecrire, pasEnregistre } from '../utils/ecrire'
import { champsExercice } from '../utils/cyclesModeles'

// Éditeur coach d'une séance terrain : une liste de blocs (A, B, C — même
// convention de lettrage que les séances muscu, réutilise `exercices.code`),
// chacun avec un contenu texte structuré (lignes critère + repos) et un schéma
// de terrain. Pas de séries/répétitions/poids — voir Seance.js qui bascule ici
// quand `seance.type === 'terrain'`.

function nextCode(blocs) {
  const lettres = blocs.map(b => (b.code || '').charAt(0)).filter(Boolean)
  const max = lettres.length ? Math.max(...lettres.map(l => l.charCodeAt(0) - 64)) : 0
  return String.fromCharCode(65 + max)
}

function parseDescription(texte) {
  const lignes = texte.split('\n').map(l => l.trim()).filter(Boolean)
  return lignes.map(ligne => {
    const m = ligne.match(/^(.*?)(?:\(([^)]+)\))?\s*r\s*=\s*([^\s].*)$/i)
    if (m) {
      const base = m[1].trim().replace(/[-–]\s*$/, '').trim()
      const critere = m[2] ? ` (${m[2].trim()})` : ''
      return { texte: base + critere, repos: 'r = ' + m[3].trim() }
    }
    return { texte: ligne, repos: null }
  })
}

export default function SeanceTerrainCoach({ id, seance }) {
  const navigate = useNavigate()
  const [nom, setNom] = useState(seance.nom || '')
  const [blocs, setBlocs] = useState([])
  const [loading, setLoading] = useState(true)
  const [openSchemaId, setOpenSchemaId] = useState(null)
  const [genModal, setGenModal] = useState(null) // blocId en cours de description
  const [genText, setGenText] = useState('')
  const [genPreview, setGenPreview] = useState(null)
  const [vmiJoueur, setVmiJoueur] = useState(null)
  const [typesOuvert, setTypesOuvert] = useState(false)
  const [schemasTypes, setSchemasTypes] = useState([])
  const [intermittentOuvert, setIntermittentOuvert] = useState(false)

  useEffect(() => {
    supabase.from('exercices').select('*').eq('seance_id', id).order('ordre').then(({ data, error }) => {
      if (error) pasEnregistre(error, "Les blocs n'ont pas pu être chargés. Recharge la page.")
      setBlocs(data || [])
      setLoading(false)
    })
  }, [id])

  // VMI du joueur : son dernier test 30-15 (s'il est dans un groupe testé)
  const clientId = seance.programmes?.client_id
  useEffect(() => {
    if (!clientId) return
    ;(async () => {
      const { data: fiches } = await supabase.from('groupe_joueurs').select('id').eq('client_id', clientId)
      const ids = (fiches || []).map(f => f.id)
      if (!ids.length) return
      const { data: tests } = await supabase.from('joueur_tests_physiques').select('valeur, date')
        .in('joueur_id', ids).eq('type', '30-15').order('date', { ascending: false }).limit(1)
      const v = Number(tests?.[0]?.valeur)
      if (v > 0) setVmiJoueur(v)
    })()
  }, [clientId])

  // ── Schémas types (bibliothèque d'exercices terrain réutilisables) ──
  async function ouvrirTypes() {
    const { data, error } = await supabase.from('schemas_entrainement').select('id, nom, description, donnees, created_at')
      .eq('type_exercice', 'terrain').order('nom')
    if (error) { pasEnregistre(error, "Les schémas types n'ont pas pu être chargés."); return }
    setSchemasTypes(data || [])
    setTypesOuvert(true)
  }
  async function enregistrerType(bloc) {
    const nomType = await demander('Nom du schéma type', bloc.nom || '')
    if (!nomType?.trim()) return
    // Le schéma type garde les proportions et les réglages, pas la VMI d'un joueur
    const schema = bloc.schema ? { ...bloc.schema, course: bloc.schema.course ? { ...bloc.schema.course, vmi: null } : undefined } : null
    const { error } = await supabase.from('schemas_entrainement').insert({
      nom: nomType.trim(), type_exercice: 'terrain',
      donnees: { bloc_nom: bloc.nom, contenu: bloc.contenu || [], schema },
    })
    if (error) { pasEnregistre(error); return }
    informer('Schéma type enregistré')
  }
  // Ajoute un bloc à la fin (ou une copie). Un seul à la fois : pas de doublon au double clic.
  const ajoutEnCours = useRef(false)
  async function insererBloc(bloc) {
    if (ajoutEnCours.current) return null
    ajoutEnCours.current = true
    const { data, error } = await supabase.from('exercices').insert([{
      ...bloc, seance_id: id, code: nextCode(blocs), ordre: Math.max(0, ...blocs.map(b => b.ordre || 0)) + 1,
    }]).select().single()
    ajoutEnCours.current = false
    if (error) { pasEnregistre(error, "Le bloc n'a pas été ajouté."); return null }
    setBlocs(prev => [...prev, data])
    return data
  }
  async function insererType(t) {
    const d = t.donnees || {}
    const bloc = {
      nom: d.bloc_nom || t.nom, contenu: consignesDe(t), schema: d.schema || null,
    }
    const data = await insererBloc(bloc)
    if (!data) return
    setTypesOuvert(false)
    setOpenSchemaId(data.id)
  }
  async function supprimerType(t) {
    if (!await confirmer(`Supprimer le schéma type « ${t.nom} » ?`, { action: 'Supprimer', danger: true })) return
    if (!await ecrire(supabase.from('schemas_entrainement').delete().eq('id', t.id), "Le schéma type n'a pas été supprimé.")) return
    setSchemasTypes(prev => prev.filter(x => x.id !== t.id))
  }

  const nomEnregistre = useRef(seance.nom || '')
  async function sauvegarderNomSeance() {
    if (!nom.trim()) { setNom(nomEnregistre.current); return }
    if (nom.trim() === nomEnregistre.current) return
    if (await ecrire(supabase.from('seances').update({ nom: nom.trim() }).eq('id', id))) nomEnregistre.current = nom.trim()
  }

  // Intermittent prédéfini (30-30, 15-15…) : bloc + schéma générés, schéma ouvert pour retouche
  async function ajouterIntermittent({ nom, contenu, schema }) {
    const bloc = { nom, contenu, schema }
    const data = await insererBloc(bloc)
    if (!data) return
    setIntermittentOuvert(false)
    setOpenSchemaId(data.id)
  }

  async function ajouterBloc() {
    await insererBloc({ nom: 'Nouveau bloc', contenu: [], schema: null })
  }

  // Les deux blocs voisins échangent leur place et leur lettre
  async function deplacerBloc(i, sens) {
    const a = blocs[i], b = blocs[i + sens]
    if (!a || !b) return
    const liste = [...blocs]
    liste[i] = { ...b, code: a.code, ordre: i + 1 }
    liste[i + sens] = { ...a, code: b.code, ordre: i + sens + 1 }
    setBlocs(liste)
    const reponses = await Promise.all([liste[i], liste[i + sens]].map(x => supabase.from('exercices').update({ code: x.code, ordre: x.ordre }).eq('id', x.id)))
    const rate = reponses.find(x => x.error)
    if (rate) { pasEnregistre(rate.error, "L'ordre des blocs n'a pas été enregistré."); setBlocs(blocs) }
  }

  async function supprimerBloc(bloc) {
    const blocId = bloc.id
    if (!await confirmer(`Supprimer « ${bloc.nom || 'ce bloc'} » et son schéma ?`, { action: 'Supprimer', danger: true })) return
    delete schemasEnAttente.current[blocId]
    if (!await ecrire(supabase.from('exercices').delete().eq('id', blocId), "Le bloc n'a pas été supprimé.")) return
    setBlocs(prev => prev.filter(b => b.id !== blocId))
    if (openSchemaId === blocId) setOpenSchemaId(null)
  }

  function updateBlocLocal(blocId, patch) {
    setBlocs(prev => prev.map(b => b.id === blocId ? { ...b, ...patch } : b))
  }
  async function saveBloc(blocId, patch) {
    await ecrire(supabase.from('exercices').update(patch).eq('id', blocId), "Le bloc n'a pas été enregistré.")
  }
  // Le schéma change à chaque pixel de déplacement : on n'enregistre que la
  // dernière version, une fois le geste terminé, et en quittant la page.
  const schemasEnAttente = useRef({})
  const minuterieSchema = useRef(null)
  function envoyerSchemas() {
    clearTimeout(minuterieSchema.current)
    const attente = schemasEnAttente.current
    schemasEnAttente.current = {}
    Object.entries(attente).forEach(([blocId, schema]) => saveBloc(blocId, { schema }))
  }
  function saveSchema(blocId, schema) {
    schemasEnAttente.current[blocId] = schema
    clearTimeout(minuterieSchema.current)
    minuterieSchema.current = setTimeout(envoyerSchemas, 500)
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => envoyerSchemas, [])

  function ajouterLigne(bloc) {
    const contenu = [...(bloc.contenu || []), { texte: '', repos: null }]
    updateBlocLocal(bloc.id, { contenu })
    saveBloc(bloc.id, { contenu })
  }
  function modifierLigne(bloc, idx, patch) {
    const contenu = (bloc.contenu || []).map((l, i) => i === idx ? { ...l, ...patch } : l)
    updateBlocLocal(bloc.id, { contenu })
  }
  function supprimerLigne(bloc, idx) {
    const contenu = (bloc.contenu || []).filter((_, i) => i !== idx)
    updateBlocLocal(bloc.id, { contenu })
    saveBloc(bloc.id, { contenu })
  }

  function deplacerLigne(bloc, i, sens) {
    const contenu = [...(bloc.contenu || [])]
    if (!contenu[i + sens]) return
    ;[contenu[i], contenu[i + sens]] = [contenu[i + sens], contenu[i]]
    updateBlocLocal(bloc.id, { contenu })
    saveBloc(bloc.id, { contenu })
  }
  const fermerDescription = () => quitterSaisie(genText.trim(), () => setGenModal(null))

  function genererBloc() {
    if (!genText.trim()) return
    setGenPreview(parseDescription(genText))
  }
  function insererGeneration() {
    const bloc = blocs.find(b => b.id === genModal)
    if (!bloc || !genPreview) return
    // À la suite des lignes déjà écrites
    const contenu = [...(bloc.contenu || []).filter(l => l.texte?.trim() || l.repos), ...genPreview]
    updateBlocLocal(bloc.id, { contenu })
    saveBloc(bloc.id, { contenu })
    setGenModal(null); setGenText(''); setGenPreview(null)
  }

  if (loading) return <div style={S.page}><p style={{ color: '#6b7280' }}>Chargement…</p></div>

  return (
    <div style={S.page}>
      <div style={S.head}>
        <button onClick={() => navigate(-1)} style={S.btnBack}>← Retour</button>
        <input value={nom} onChange={e => setNom(e.target.value)} onBlur={sauvegarderNomSeance} style={S.nomInput} aria-label="Nom de la séance" />
        <span style={S.badgeTerrain}>Séance terrain</span>
      </div>

      <div style={S.blocsList}>
        {blocs.map((bloc, k) => (
          <div key={bloc.id} style={S.blocCard}>
            <div style={S.blocHead}>
              <input value={bloc.code || ''} onChange={e => updateBlocLocal(bloc.id, { code: e.target.value })}
                onBlur={() => saveBloc(bloc.id, { code: bloc.code })} style={S.codeInput} maxLength={2} aria-label="Lettre du bloc" />
              <input value={bloc.nom || ''} onChange={e => updateBlocLocal(bloc.id, { nom: e.target.value })}
                onBlur={() => saveBloc(bloc.id, { nom: bloc.nom })} style={S.blocNomInput} placeholder="Nom du bloc" />
              <BoutonIcone nom="chevron-up" label="Monter le bloc" inactif={k === 0} onClick={() => deplacerBloc(k, -1)} />
              <BoutonIcone nom="chevron-up" bas label="Descendre le bloc" inactif={k === blocs.length - 1} onClick={() => deplacerBloc(k, 1)} />
              <BoutonIcone nom="copy" label="Dupliquer le bloc" onClick={() => insererBloc(champsExercice(bloc))} />
              <BoutonIcone nom="trash" label="Supprimer le bloc" onClick={() => supprimerBloc(bloc)} />
            </div>

            <button onClick={() => { setGenModal(bloc.id); setGenText(''); setGenPreview(null) }} style={S.btnGenerate}>
              Décrire ce bloc
            </button>

            <div style={S.lignesList}>
              {(bloc.contenu || []).map((ligne, i) => (
                <div key={i} style={S.ligneRow}>
                  <input value={ligne.texte} onChange={e => modifierLigne(bloc, i, { texte: e.target.value })}
                    onBlur={() => saveBloc(bloc.id, { contenu: bloc.contenu })} style={S.ligneTexteInput} placeholder="Critère / description" />
                  <input value={ligne.repos || ''} onChange={e => modifierLigne(bloc, i, { repos: e.target.value || null })}
                    onBlur={() => saveBloc(bloc.id, { contenu: bloc.contenu })} style={S.ligneReposInput} placeholder="r = ..." />
                  <BoutonIcone nom="chevron-up" label="Monter la ligne" inactif={i === 0} onClick={() => deplacerLigne(bloc, i, -1)} />
                  <BoutonIcone nom="chevron-up" bas label="Descendre la ligne" inactif={i === bloc.contenu.length - 1} onClick={() => deplacerLigne(bloc, i, 1)} />
                  <BoutonIcone nom="x" label="Supprimer la ligne" onClick={() => supprimerLigne(bloc, i)} />
                </div>
              ))}
              <button onClick={() => ajouterLigne(bloc)} style={S.btnAddLigne}>+ Ligne</button>
            </div>

            <button onClick={() => setOpenSchemaId(openSchemaId === bloc.id ? null : bloc.id)} style={S.btnSchemaToggle}>
              {openSchemaId === bloc.id ? 'Masquer le schéma' : bloc.schema ? 'Voir le schéma du terrain' : 'Dessiner un schéma du terrain'}
            </button>
            {openSchemaId === bloc.id && (
              <>
                <SchemaTerrainEditor
                  value={bloc.schema}
                  vmiJoueur={vmiJoueur}
                  onChange={next => { updateBlocLocal(bloc.id, { schema: next }); saveSchema(bloc.id, next) }}
                />
                <button onClick={() => enregistrerType(bloc)} style={{ ...S.btnGenerate, marginTop: '0.6rem', marginBottom: 0 }}>
                  Enregistrer comme schéma type
                </button>
              </>
            )}
          </div>
        ))}

        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button onClick={ajouterBloc} style={{ ...S.btnAddBloc, flex: 1 }}>+ Ajouter un bloc</button>
          <button onClick={ouvrirTypes} style={{ ...S.btnAddBloc, flex: 1 }}>+ Depuis un schéma type</button>
          <button onClick={() => setIntermittentOuvert(true)} style={{ ...S.btnAddBloc, flex: 1 }}>+ Ajouter un intermittent</button>
        </div>
      </div>

      {intermittentOuvert && (
        <AjouterIntermittentModal vmiJoueur={vmiJoueur} onValider={ajouterIntermittent} onClose={() => setIntermittentOuvert(false)} />
      )}

      {typesOuvert && (
        <div style={S.modalOverlay} onClick={() => setTypesOuvert(false)}>
          <div style={S.modal} onClick={e => e.stopPropagation()}>
            <p style={S.modalTitle}>Schémas types</p>
            <p style={S.modalSub}>
              Le schéma est ajouté comme nouveau bloc.{vmiJoueur ? ` VMI du joueur : ${String(vmiJoueur).replace('.', ',')} km/h, il reste à cliquer sur « Adapter les distances ».` : ' Renseigne la VMI du joueur dans le bloc, puis « Adapter les distances ».'}
            </p>
            {schemasTypes.length === 0 ? (
              <p style={{ fontSize: '0.85rem', color: '#6b7280', margin: '0.5rem 0' }}>Aucun schéma type. Ouvre le schéma d'un bloc puis « Enregistrer comme schéma type ».</p>
            ) : schemasTypes.map(t => (
              <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.6rem 0', borderBottom: '1px solid #f3f4f6' }}>
                <button onClick={() => insererType(t)} style={{ flex: 1, textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
                  <span style={{ display: 'block', fontSize: '0.9rem', fontWeight: 700, color: '#1a1a1a' }}>{t.nom}</span>
                  <span style={{ fontSize: '0.75rem', color: '#6b7280' }}>
                    {t.donnees?.schema?.course?.effort ? `${t.donnees.schema.course.effort} s · ${t.donnees.schema.course.intensite || 100} % VMI` : 'Sans réglage de course'}
                  </span>
                </button>
                <BoutonIcone nom="trash" label="Supprimer le schéma type" onClick={() => supprimerType(t)} />
              </div>
            ))}
            <div style={S.modalActions}>
              <button onClick={() => setTypesOuvert(false)} style={S.btnGhost}>Fermer</button>
            </div>
          </div>
        </div>
      )}

      {genModal && (
        <div style={S.modalOverlay} onClick={fermerDescription}>
          <div style={S.modal} onClick={e => e.stopPropagation()}>
            <p style={S.modalTitle}>Décrire ce bloc</p>
            <p style={S.modalSub}>Colle ou écris le bloc comme tu le fais d'habitude (critères, séries, repos) — il sera automatiquement découpé en lignes.</p>
            <textarea value={genText} onChange={e => setGenText(e.target.value)} style={S.genTextarea}
              placeholder={`1 navette avec passage au sol à chaque changement de direction (- de 1'15'') r = 30''\n2 navettes avec passage au sol à chaque départ (- de 3') r = 45''`} />
            <div style={S.modalActions}>
              <button onClick={fermerDescription} style={S.btnGhost}>Annuler</button>
              <button onClick={genererBloc} style={S.btnPrimarySm}>Générer les lignes</button>
            </div>
            {genPreview && (
              <div style={S.previewBlock}>
                <span style={S.previewTitle}>Aperçu ({genPreview.length} ligne{genPreview.length > 1 ? 's' : ''})</span>
                {genPreview.map((l, i) => (
                  <div key={i} style={S.previewLine}>
                    <span style={{ flex: 1 }}>{l.texte}</span>
                    {l.repos && <span style={S.previewRepos}>{l.repos}</span>}
                  </div>
                ))}
                <button onClick={insererGeneration} style={{ ...S.btnPrimarySm, marginTop: 8 }}>Insérer dans le bloc</button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function BoutonIcone({ nom, label, bas, inactif, onClick }) {
  return (
    <button onClick={onClick} disabled={inactif} title={label} aria-label={label}
      style={{ ...S.btnIcon, opacity: inactif ? 0.3 : 1, cursor: inactif ? 'default' : 'pointer', transform: bas ? 'rotate(180deg)' : 'none' }}>
      <Icon name={nom} size={16} />
    </button>
  )
}

const S = {
  page: { padding: '1.25rem 1.5rem 3rem', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', maxWidth: 760, margin: '0 auto' },
  head: { display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem', flexWrap: 'wrap' },
  btnBack: { border: 'none', background: 'none', color: '#6b7280', fontSize: '0.85rem', fontWeight: 600, cursor: 'pointer', padding: 0 },
  nomInput: { flex: 1, minWidth: 160, border: '1.5px solid #e5e7eb', borderRadius: 9, padding: '0.5rem 0.75rem', fontSize: '1rem', fontWeight: 800, color: '#1a1a1a' },
  badgeTerrain: { background: '#ecfccb', color: '#3f6212', fontSize: '0.75rem', fontWeight: 800, padding: '0.3rem 0.7rem', borderRadius: 999 },

  blocsList: { display: 'flex', flexDirection: 'column', gap: '1rem' },
  blocCard: { background: 'white', border: '1px solid #e5e7eb', borderRadius: 14, padding: '1rem' },
  blocHead: { display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.75rem' },
  codeInput: { width: 42, textAlign: 'center', border: '1.5px solid #e5e7eb', borderRadius: 8, padding: '0.45rem 0', fontSize: '0.85rem', fontWeight: 800, color: '#1a1a1a' },
  blocNomInput: { flex: 1, border: '1.5px solid #e5e7eb', borderRadius: 8, padding: '0.45rem 0.65rem', fontSize: '0.9rem', fontWeight: 700, color: '#1a1a1a' },
  btnIcon: { border: 'none', background: 'none', color: '#6b7280', width: 32, height: 36, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', padding: 0, flexShrink: 0 },

  btnGenerate: { border: '1px solid #e5e7eb', background: '#f9fafb', color: '#374151', fontSize: '0.78rem', fontWeight: 700, padding: '0.5rem 0.8rem', borderRadius: 9, cursor: 'pointer', marginBottom: '0.75rem' },

  lignesList: { display: 'flex', flexDirection: 'column', gap: '0.4rem', marginBottom: '0.75rem' },
  ligneRow: { display: 'flex', gap: '0.4rem', alignItems: 'center' },
  ligneTexteInput: { flex: 1, border: '1.5px solid #e5e7eb', borderRadius: 8, padding: '0.4rem 0.6rem', fontSize: '0.82rem', color: '#1a1a1a' },
  ligneReposInput: { width: 90, border: '1.5px solid #e5e7eb', borderRadius: 8, padding: '0.4rem 0.6rem', fontSize: '0.82rem', color: '#1a1a1a' },
  btnAddLigne: { alignSelf: 'flex-start', border: 'none', background: 'none', color: '#6b7280', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer', padding: '0.2rem 0' },

  btnSchemaToggle: { border: 'none', background: 'none', color: '#6b7280', fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer', padding: '0.3rem 0', marginBottom: '0.5rem' },

  btnAddBloc: { border: '1.5px dashed #d1d5db', background: 'none', color: '#6b7280', fontSize: '0.85rem', fontWeight: 700, padding: '0.75rem', borderRadius: 12, cursor: 'pointer' },

  modalOverlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200, padding: '1rem' },
  modal: { width: 480, maxWidth: '100%', maxHeight: '85vh', overflowY: 'auto', background: 'white', borderRadius: 16, padding: '1.25rem' },
  modalTitle: { fontWeight: 800, fontSize: '1rem', margin: '0 0 0.3rem', color: '#1a1a1a' },
  modalSub: { fontSize: '0.78rem', color: '#6b7280', margin: '0 0 0.75rem', lineHeight: 1.5 },
  genTextarea: { width: '100%', minHeight: 130, border: '1.5px solid #e5e7eb', borderRadius: 10, padding: '0.6rem 0.75rem', fontSize: '0.82rem', fontFamily: 'inherit', boxSizing: 'border-box' },
  modalActions: { display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '0.75rem' },
  btnGhost: { border: '1px solid #e5e7eb', background: 'none', color: '#6b7280', fontSize: '0.82rem', fontWeight: 700, padding: '0.5rem 0.9rem', borderRadius: 9, cursor: 'pointer' },
  btnPrimarySm: { border: 'none', background: '#333333', color: '#e4f816', fontSize: '0.82rem', fontWeight: 800, padding: '0.5rem 1rem', borderRadius: 9, cursor: 'pointer' },
  previewBlock: { marginTop: '1rem', background: '#f9fafb', border: '1px solid #e5e7eb', borderRadius: 10, padding: '0.75rem' },
  previewTitle: { fontSize: '0.75rem', fontWeight: 800, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.06em', display: 'block', marginBottom: '0.5rem' },
  previewLine: { display: 'flex', gap: '0.5rem', fontSize: '0.8rem', padding: '0.4rem 0', borderBottom: '1px solid #e5e7eb', color: '#1a1a1a' },
  previewRepos: { color: '#4d7c0f', fontWeight: 700, whiteSpace: 'nowrap' },
}
