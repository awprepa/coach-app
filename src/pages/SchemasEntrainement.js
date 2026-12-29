import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import SchemaSVG from '../components/SchemaSVG'
import SchemaTerrainView from '../components/SchemaTerrainView'
import AjouterIntermittentModal from '../components/AjouterIntermittentModal'
import Icon from '../components/Icon'
import { confirmer, demander, informer } from '../components/Dialogue'
import { ecrire, pasEnregistre } from '../utils/ecrire'
import { sansAccent } from '../utils/texte'

export default function SchemasEntrainement() {
  const navigate = useNavigate()
  const [schemas, setSchemas] = useState([])
  const [dossiers, setDossiers] = useState([])
  const [loading, setLoading] = useState(true)
  const [intermittentOuvert, setIntermittentOuvert] = useState(false)
  const [search, setSearch] = useState('')
  const [dossierActif, setDossierActif] = useState('tous') // 'tous' | 'sans' | <id>
  const [dupliquant, setDupliquant] = useState(null)
  const [nouveauDossier, setNouveauDossier] = useState(null) // null=fermé, ''=formulaire ouvert

  useEffect(() => { fetchAll() }, [])

  async function fetchAll() {
    setLoading(true)
    const [{ data: s, error }, { data: d, error: e2 }] = await Promise.all([
      supabase.from('schemas_entrainement').select('*').order('created_at', { ascending: false }),
      supabase.from('dossiers_schemas').select('*').order('nom'),
    ])
    if (error || e2) pasEnregistre(error || e2, "Les schémas n'ont pas pu être chargés.")
    if (!error) setSchemas(s || [])
    if (!e2) setDossiers(d || [])
    setLoading(false)
  }

  async function creerDossier() {
    const nom = (nouveauDossier || '').trim()
    if (!nom) { setNouveauDossier(null); return }
    setNouveauDossier(null)
    if (await ecrire(supabase.from('dossiers_schemas').insert({ nom }), "Le dossier n'a pas été créé.")) fetchAll()
  }

  async function renommerDossier(d) {
    const nom = (await demander('Nom du dossier', d.nom, { action: 'Renommer' }))?.trim()
    if (!nom || nom === d.nom) return
    if (await ecrire(supabase.from('dossiers_schemas').update({ nom }).eq('id', d.id), "Le dossier n'a pas été renommé.")) setDossiers(prev => prev.map(x => x.id === d.id ? { ...x, nom } : x))
  }

  async function supprimerDossier(id) {
    if (!await confirmer("Supprimer ce dossier ? Les schémas qu'il contient sont gardés, dans « Sans dossier ».", { action: 'Supprimer', danger: true })) return
    if (!await ecrire(supabase.from('dossiers_schemas').delete().eq('id', id), "Le dossier n'a pas été supprimé.")) return
    if (dossierActif === id) setDossierActif('tous')
    fetchAll()
  }

  async function deplacerVersDossier(schemaId, dossierId) {
    if (!await ecrire(supabase.from('schemas_entrainement').update({ dossier_id: dossierId || null }).eq('id', schemaId), "Le déplacement n'a pas été enregistré.")) return
    setSchemas(prev => prev.map(s => s.id === schemaId ? { ...s, dossier_id: dossierId || null } : s))
  }

  async function dupliquer(schema) {
    setDupliquant(schema.id)
    const { error } = await supabase.from('schemas_entrainement').insert({
      nom: `${schema.nom} (copie)`,
      type_exercice: schema.type_exercice,
      description: schema.description,
      donnees: schema.donnees,
      dossier_id: schema.dossier_id,
    })
    setDupliquant(null)
    if (error) { pasEnregistre(error, "Le schéma n'a pas été dupliqué."); return }
    informer('Schéma dupliqué')
    fetchAll()
  }

  async function supprimer({ id, nom }) {
    // Les séances de joueurs gardent leur copie ; celles de groupe pointent vers le schéma
    const { count, error } = await supabase.from('exercice_groupe_schemas').select('id', { count: 'exact', head: true }).eq('schema_id', id)
    if (error) { pasEnregistre(error, "Le schéma n'a pas été supprimé."); return }
    const detail = count
      ? `Il est utilisé ${count} fois dans tes séances de groupe : le dessin en disparaîtra aussi.`
      : "Il n'est utilisé dans aucune séance de groupe. Les séances de tes clients gardent leur copie."
    if (!await confirmer(`Supprimer le schéma « ${nom} » ?\n\n${detail}`, { action: 'Supprimer', danger: true })) return
    if (!await ecrire(supabase.from('schemas_entrainement').delete().eq('id', id), "Le schéma n'a pas été supprimé.")) return
    setSchemas(prev => prev.filter(s => s.id !== id))
  }

  const filtres = schemas.filter(s => {
    if (dossierActif === 'sans' && s.dossier_id) return false
    if (dossierActif !== 'tous' && dossierActif !== 'sans' && s.dossier_id !== dossierActif) return false
    if (search.trim() && !sansAccent(`${s.nom} ${s.description || ''}`).includes(sansAccent(search.trim()))) return false
    return true
  })

  // Intermittent prédéfini enregistré comme schéma type (proportions et réglages,
  // sans la VMI d'un joueur, comme un schéma type enregistré à la main), puis ouvert
  async function creerIntermittent({ nom, contenu, schema }) {
    const { data, error } = await supabase.from('schemas_entrainement').insert({
      nom, type_exercice: 'terrain', dossier_id: ['tous', 'sans'].includes(dossierActif) ? null : dossierActif,
      donnees: { bloc_nom: nom, contenu, schema: { ...schema, course: { ...schema.course, vmi: null } } },
    }).select('id').single()
    if (error) { pasEnregistre(error, "Le schéma n'a pas été créé."); return }
    navigate(`/bibliotheque/schemas/${data.id}`)
  }

  return (
    <div style={S.page}>
      {intermittentOuvert && (
        <AjouterIntermittentModal libelleValider="Créer le schéma type" onValider={creerIntermittent} onClose={() => setIntermittentOuvert(false)} />
      )}
      <div style={S.topRow}>
        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Rechercher un schéma…" style={S.search} />
        <button onClick={() => setIntermittentOuvert(true)} style={S.newBtn}>+ Intermittent</button>
        <button onClick={() => navigate('/bibliotheque/schemas/nouveau')} style={S.newBtn}>+ Nouveau schéma</button>
      </div>

      <div style={S.filterRow}>
        <button onClick={() => setDossierActif('tous')} style={{ ...S.filterBtn, ...(dossierActif === 'tous' ? S.filterBtnActive : {}) }}>Tous</button>
        <button onClick={() => setDossierActif('sans')} style={{ ...S.filterBtn, ...(dossierActif === 'sans' ? S.filterBtnActive : {}) }}>Sans dossier</button>
        {dossiers.map(d => (
          <button key={d.id} onClick={() => setDossierActif(d.id)} style={{ ...S.filterBtn, ...(dossierActif === d.id ? S.filterBtnActive : {}) }}>
            {d.nom}
          </button>
        ))}
        {nouveauDossier === null ? (
          <button onClick={() => setNouveauDossier('')} style={S.filterBtnAdd}>+ Dossier</button>
        ) : (
          <span style={S.newDossierRow}>
            <input autoFocus value={nouveauDossier} onChange={e => setNouveauDossier(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') creerDossier(); if (e.key === 'Escape') setNouveauDossier(null) }}
              placeholder="Nom du dossier" style={S.newDossierInput} />
            <button onClick={creerDossier} style={S.newDossierValider}>OK</button>
          </span>
        )}
        {dossierActif !== 'tous' && dossierActif !== 'sans' && (
          <>
            <button onClick={() => renommerDossier(dossiers.find(d => d.id === dossierActif))} style={S.filterBtn}>Renommer ce dossier</button>
            <button onClick={() => supprimerDossier(dossierActif)} style={S.filterBtnDelete}>Supprimer ce dossier</button>
          </>
        )}
      </div>

      {loading ? (
        <p style={S.empty}>Chargement…</p>
      ) : filtres.length === 0 ? (
        <p style={S.empty}>{schemas.length ? 'Aucun schéma ne correspond.' : 'Aucun schéma. Crée-en un pour commencer.'}</p>
      ) : (
        <div style={S.grid}>
          {filtres.map(s => (
            <div key={s.id} style={S.card}>
              <div role="button" tabIndex={0} style={S.thumb} onClick={() => navigate(`/bibliotheque/schemas/${s.id}`)}>
                {s.type_exercice === 'terrain'
                  ? <SchemaTerrainView value={s.donnees?.schema} consigne={false} style={{ height: 140, borderRadius: 0 }} />
                  : <SchemaSVG donnees={s.donnees} />}
              </div>
              <div style={S.cardBody}>
                <p style={S.cardNom}>{s.nom}</p>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <select value={s.dossier_id || ''} onChange={e => deplacerVersDossier(s.id, e.target.value)} style={S.dossierSelect}>
                    <option value="">Sans dossier</option>
                    {dossiers.map(d => <option key={d.id} value={d.id}>{d.nom}</option>)}
                  </select>
                  <span style={S.cardDate}>{new Date(s.created_at).toLocaleDateString('fr-FR')}</span>
                </div>
                {s.description && <p style={S.cardDesc}>{s.description}</p>}
                <div style={S.cardActions}>
                  <button onClick={() => navigate(`/bibliotheque/schemas/${s.id}`)} style={S.actionBtn}><Icon name="edit" size={14} /> Modifier</button>
                  <button onClick={() => dupliquer(s)} disabled={dupliquant === s.id} style={S.actionBtn}>
                    <Icon name="copy" size={14} /> {dupliquant === s.id ? 'Copie…' : 'Dupliquer'}
                  </button>
                  <button onClick={() => supprimer(s)} style={{ ...S.actionBtn, color: '#dc2626', marginLeft: 'auto' }} title="Supprimer" aria-label="Supprimer"><Icon name="trash" size={14} /></button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

const S = {
  page: { padding: '1.25rem', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  topRow: { display: 'flex', gap: 10, marginBottom: 12, flexWrap: 'wrap' },
  search: { flex: 1, minWidth: 200, padding: '0.55rem 0.9rem', border: '1.5px solid #e5e7eb', borderRadius: 10, fontSize: '0.85rem', outline: 'none' },
  newBtn: { background: '#333333', color: '#e4f816', border: 'none', borderRadius: 10, padding: '0.55rem 1.1rem', fontSize: '0.85rem', fontWeight: 800, cursor: 'pointer' },
  filterRow: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 16, alignItems: 'center' },
  filterBtn: { padding: '5px 12px', borderRadius: 999, border: '1.5px solid #e5e7eb', background: '#fff', color: '#6b7280', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' },
  filterBtnActive: { background: '#333333', color: '#e4f816', borderColor: '#333333' },
  filterBtnAdd: { padding: '5px 12px', borderRadius: 999, border: '1.5px dashed #d1d5db', background: '#fff', color: '#374151', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' },
  filterBtnDelete: { padding: '5px 12px', borderRadius: 999, border: '1.5px solid #fecaca', background: '#fff', color: '#dc2626', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' },
  newDossierRow: { display: 'flex', gap: 4, alignItems: 'center' },
  newDossierInput: { padding: '5px 10px', borderRadius: 999, border: '1.5px solid #e5e7eb', fontSize: '0.75rem', outline: 'none', width: 130 },
  newDossierValider: { padding: '5px 10px', borderRadius: 999, border: 'none', background: '#333333', color: '#e4f816', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' },
  empty: { color: '#6b7280', fontSize: '0.85rem', padding: '2rem 0', textAlign: 'center' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 },
  card: { background: '#fff', borderRadius: 14, overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,0.08)', border: '1px solid #f0f0f0' },
  thumb: { cursor: 'pointer', borderBottom: '1px solid #f0f0f0', height: 140, overflow: 'hidden' },
  cardBody: { padding: '0.7rem 0.85rem' },
  cardNom: { fontWeight: 800, fontSize: '0.88rem', color: '#1f2937', margin: '0 0 4px' },
  dossierSelect: { fontSize: '0.75rem', fontWeight: 700, color: '#374151', background: '#f3f4f6', border: 'none', borderRadius: 6, padding: '2px 4px', maxWidth: 130 },
  cardDate: { fontSize: '0.75rem', color: '#6b7280', whiteSpace: 'nowrap' },
  cardDesc: { fontSize: '0.75rem', color: '#6b7280', margin: '6px 0 0', lineHeight: 1.4 },
  cardActions: { display: 'flex', gap: 10, marginTop: 8, borderTop: '1px solid #f3f4f6', paddingTop: 7 },
  actionBtn: { background: 'none', border: 'none', color: '#374151', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer', padding: '6px 0', display: 'inline-flex', alignItems: 'center', gap: 5 },
}
