import { useState, useEffect, useRef } from 'react'
import { supabase } from '../supabase'
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts'
import ClientPicker from '../components/ClientPicker'
import Icon from '../components/Icon'
import { confirmer, prevenir } from '../components/Dialogue'
import { ecrire, pasEnregistre } from '../utils/ecrire'
import { isoLocal, jourLocal } from '../utils/dates'

const LINE_COLORS = ['#333333', '#0891b2', '#ec4899', '#f59e0b', '#10b981', '#3b82f6']

const labelStyle = { display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#374151', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.35rem' }
const inputStyle = { width: '100%', padding: '0.6rem 0.75rem', border: '1.5px solid #e5e7eb', borderRadius: 9, fontSize: '0.875rem', color: '#333333', outline: 'none', boxSizing: 'border-box' }

const resultatVide = () => ({ client_id: '', valeur: '', date: isoLocal(), notes: '' })
const nombre = v => Number(v).toLocaleString('fr-FR', { maximumFractionDigits: 2 })
const dateCourte = d => jourLocal(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: '2-digit' })
const MAX_COURBES = LINE_COLORS.length

export default function Tests() {
  const [types, setTypes]           = useState([])
  const [resultats, setResultats]   = useState([])
  const [selectedType, setSelectedType] = useState(null)
  const [typeForm, setTypeForm]         = useState(null) // { id?, nom, unite, plus_bas_mieux }
  const [filtreClient, setFiltreClient] = useState(null)
  const [saving, setSaving]             = useState(false)
  const [showAddResult, setShowAddResult] = useState(false)
  const [newResult, setNewResult] = useState(resultatVide)
  const [loading, setLoading] = useState(true)

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { init() }, [])

  async function init() {
    const { data: t, error } = await supabase.from('tests_types').select('*').order('created_at')
    if (error) pasEnregistre(error, "Les tests n'ont pas pu être chargés.")
    setTypes(t || [])
    setLoading(false)
    if (t && t.length > 0) choisirType(t[0])
  }

  // Dernier test demandé : une réponse en retard n'écrase pas l'onglet ouvert depuis
  const demande = useRef(null)
  async function choisirType(type) {
    demande.current = type.id
    setSelectedType(type); setResultats([]); setNewResult(resultatVide()); setShowAddResult(false)
    await fetchResultats(type.id)
  }

  async function fetchResultats(typeId) {
    const { data, error } = await supabase
      .from('tests_resultats')
      .select('*, clients(prenom, nom)')
      .eq('test_type_id', typeId)
      .order('date', { ascending: true })
    if (demande.current !== typeId) return
    if (error) { pasEnregistre(error, "Les résultats n'ont pas pu être chargés."); return }
    setResultats(data || [])
  }

  async function enregistrerType() {
    if (saving) return
    const nom = typeForm.nom.trim()
    if (!nom) { prevenir('Donne un nom à ce test.'); return }
    const champs = { nom, unite: typeForm.unite.trim() || null }
    const envoyer = c => typeForm.id
      ? supabase.from('tests_types').update(c).eq('id', typeForm.id).select().single()
      : supabase.from('tests_types').insert(c).select().single()
    setSaving(true)
    let { data, error } = await envoyer({ ...champs, plus_bas_mieux: typeForm.plus_bas_mieux })
    // Base pas encore à jour : le test s'enregistre, sans ce réglage
    if (error?.code === 'PGRST204' && !typeForm.plus_bas_mieux) ({ data, error } = await envoyer(champs))
    setSaving(false)
    if (error) { pasEnregistre(error, "Le test n'a pas été enregistré."); return }
    setTypes(prev => typeForm.id ? prev.map(t => t.id === data.id ? data : t) : [...prev, data])
    if (typeForm.id) setSelectedType(data)
    else choisirType(data)
    setTypeForm(null)
  }

  async function deleteType(type) {
    const { count, error } = await supabase.from('tests_resultats').select('id', { count: 'exact', head: true }).eq('test_type_id', type.id)
    if (error) { pasEnregistre(error, "Le test n'a pas été supprimé."); return }
    const detail = count ? `Ses ${count} résultat${count > 1 ? 's' : ''}, pour tous les clients, seront effacés. Impossible de revenir en arrière.` : "Il n'a aucun résultat."
    if (!await confirmer(`Supprimer le test « ${type.nom} » ?\n\n${detail}`, { action: 'Supprimer', danger: true })) return
    if (!await ecrire(supabase.from('tests_types').delete().eq('id', type.id), "Le test n'a pas été supprimé.")) return
    const updated = types.filter(t => t.id !== type.id)
    setTypes(updated); setTypeForm(null)
    if (updated.length) choisirType(updated[0])
    else { setSelectedType(null); setResultats([]) }
  }

  async function saveResult() {
    if (saving) return
    const valeur = Number(String(newResult.valeur).trim().replace(',', '.'))
    if (!newResult.client_id) { prevenir('Choisis un client.'); return }
    if (!String(newResult.valeur).trim() || !Number.isFinite(valeur)) { prevenir('Écris le résultat en chiffres, par exemple 92,5.'); return }
    if (!newResult.date) { prevenir('Choisis la date du test.'); return }
    const champs = { test_type_id: selectedType.id, client_id: newResult.client_id, valeur, date: newResult.date, notes: newResult.notes || null }
    setSaving(true)
    const ok = await ecrire(newResult.id
      ? supabase.from('tests_resultats').update(champs).eq('id', newResult.id)
      : supabase.from('tests_resultats').insert(champs), "Le résultat n'a pas été enregistré.")
    if (ok) {
      await fetchResultats(selectedType.id)
      setNewResult(resultatVide()); setShowAddResult(false)
    }
    setSaving(false)
  }

  function modifierResult(r) {
    setNewResult({ id: r.id, client_id: r.client_id, valeur: String(r.valeur).replace('.', ','), date: r.date, notes: r.notes || '' })
    setShowAddResult(true)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function deleteResult(r) {
    if (!await confirmer(`Supprimer le résultat de ${r.clients?.prenom || 'ce client'} du ${jourLocal(r.date).toLocaleDateString('fr-FR')} ?`, { action: 'Supprimer', danger: true })) return
    if (await ecrire(supabase.from('tests_resultats').delete().eq('id', r.id), "Le résultat n'a pas été supprimé.")) setResultats(prev => prev.filter(x => x.id !== r.id))
  }

  // Données graphique : une ligne par client, X = date
  const visibles = filtreClient ? resultats.filter(r => r.client_id === filtreClient) : resultats
  const clientNames = [...new Set(visibles.map(r => r.clients ? `${r.clients.prenom} ${r.clients.nom}` : ''))]
  const allDates = [...new Set(visibles.map(r => r.date))].sort()
  const graphData = allDates.map(date => {
    const point = { date }
    visibles.filter(r => r.date === date).forEach(r => {
      if (r.clients) point[`${r.clients.prenom} ${r.clients.nom}`] = Number(r.valeur)
    })
    return point
  })

  if (loading) return <div style={{ padding: '2rem', textAlign: 'center', color: '#6b7280', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}>Chargement...</div>

  return (
    <div style={S.page}>
      <div style={S.pageHeader}>
        <div>
          <h1 style={S.pageTitle}>Tests physiques</h1>
          <p style={S.pageSubtitle}>{types.length} type{types.length > 1 ? 's' : ''} de test</p>
        </div>
      </div>

      {/* Onglets types de tests */}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1.5rem', alignItems: 'center' }}>
        {types.map(t => (
          <button key={t.id} onClick={() => choisirType(t)}
            style={{ ...S.typeTab, background: selectedType?.id === t.id ? '#333333' : '#f3f4f6', color: selectedType?.id === t.id ? '#e4f816' : '#6b7280' }}>
            {t.nom}{t.unite ? ` (${t.unite})` : ''}
          </button>
        ))}
        {!typeForm && <button onClick={() => setTypeForm({ nom: '', unite: '', plus_bas_mieux: false })} style={S.addTypeBtn}>+ Nouveau test</button>}
        {!typeForm && selectedType && (
          <button onClick={() => setTypeForm({ id: selectedType.id, nom: selectedType.nom, unite: selectedType.unite || '', plus_bas_mieux: !!selectedType.plus_bas_mieux })} style={S.lien}>
            <Icon name="edit" size={14} /> Modifier ce test
          </button>
        )}
      </div>

      {typeForm && (
        <form style={S.card} onSubmit={e => { e.preventDefault(); enregistrerType() }}>
          <p style={{ ...S.cardLabel, marginBottom: '1rem' }}>{typeForm.id ? 'Modifier le test' : 'Nouveau test'}</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem' }}>
            <div>
              <label style={labelStyle} htmlFor="test-nom">Nom</label>
              <input id="test-nom" autoFocus value={typeForm.nom} onChange={e => setTypeForm(f => ({ ...f, nom: e.target.value }))} placeholder="Sprint 20 m" style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle} htmlFor="test-unite">Unité</label>
              <input id="test-unite" value={typeForm.unite} onChange={e => setTypeForm(f => ({ ...f, unite: e.target.value }))} placeholder="kg, s, m…" style={inputStyle} />
            </div>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 44, fontSize: '0.875rem', color: '#374151', cursor: 'pointer' }}>
            <input type="checkbox" checked={typeForm.plus_bas_mieux} onChange={e => setTypeForm(f => ({ ...f, plus_bas_mieux: e.target.checked }))} style={{ width: 18, height: 18, accentColor: '#333333' }} />
            Le plus petit résultat est le meilleur (temps, sprint)
          </label>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="submit" disabled={saving} style={{ ...S.btnSm, minHeight: 40 }}>{saving ? 'Enregistrement…' : typeForm.id ? 'Enregistrer' : 'Créer le test'}</button>
            <button type="button" onClick={() => setTypeForm(null)} style={{ ...S.lien, minHeight: 40 }}>Annuler</button>
            {typeForm.id && <button type="button" onClick={() => deleteType(selectedType)} style={{ ...S.lien, minHeight: 40, color: '#dc2626', marginLeft: 'auto' }}><Icon name="trash" size={14} /> Supprimer ce test</button>}
          </div>
        </form>
      )}

      {!selectedType ? (
        <div style={S.emptyCard}>Crée un type de test pour commencer.</div>
      ) : (
        <>
          {/* Formulaire ajout résultat */}
          <div style={S.card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: showAddResult ? '1rem' : 0 }}>
              <p style={S.cardLabel}>{newResult.id ? 'Modifier le résultat' : 'Ajouter un résultat'}</p>
              <button onClick={() => { setNewResult(resultatVide()); setShowAddResult(v => !v) }} style={S.btnSm}>
                {showAddResult ? 'Annuler' : '+ Ajouter'}
              </button>
            </div>
            {showAddResult && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
                <div>
                  <label style={labelStyle}>Client</label>
                  <ClientPicker value={newResult.client_id} onChange={id => setNewResult(v => ({ ...v, client_id: id }))} placeholder="Sélectionner…" />
                </div>
                <div>
                  <label style={labelStyle}>Valeur {selectedType.unite ? `(${selectedType.unite})` : ''}</label>
                  <input inputMode="decimal" value={newResult.valeur} onChange={e => setNewResult(v => ({ ...v, valeur: e.target.value }))} placeholder="0" style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>Date</label>
                  <input type="date" value={newResult.date} onChange={e => setNewResult(v => ({ ...v, date: e.target.value }))} style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>Notes</label>
                  <input value={newResult.notes} onChange={e => setNewResult(v => ({ ...v, notes: e.target.value }))} placeholder="Optionnel" style={inputStyle} />
                </div>
                <div style={{ gridColumn: '1/-1' }}>
                  <button onClick={saveResult} disabled={saving} style={S.btnPrimary}>{saving ? 'Enregistrement…' : 'Enregistrer'}</button>
                </div>
              </div>
            )}
          </div>

          {resultats.length > 0 && (
            <div style={{ maxWidth: 320, marginBottom: '1.25rem' }}>
              <ClientPicker value={filtreClient} onChange={setFiltreClient} allowClear />
            </div>
          )}

          {/* Graphique évolution */}
          {graphData.length >= 2 && clientNames.length > MAX_COURBES && (
            <div style={{ ...S.card, color: '#6b7280', fontSize: '0.875rem' }}>Choisis un client ci-dessus pour voir son évolution.</div>
          )}
          {graphData.length >= 2 && clientNames.length <= MAX_COURBES && (
            <div style={S.card}>
              <p style={S.cardLabel}>Évolution</p>
              <ResponsiveContainer width="100%" height={220}>
                <LineChart data={graphData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                  <XAxis dataKey="date" tickFormatter={dateCourte} tick={{ fontSize: 12, fill: '#6b7280' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={nombre} domain={['auto', 'auto']} reversed={!!selectedType.plus_bas_mieux} width={70} tick={{ fontSize: 12, fill: '#6b7280' }} axisLine={false} tickLine={false} unit={selectedType.unite ? ` ${selectedType.unite}` : ''} />
                  <Tooltip labelFormatter={dateCourte} formatter={v => `${nombre(v)}${selectedType.unite ? ` ${selectedType.unite}` : ''}`} contentStyle={{ borderRadius: 10, border: 'none', boxShadow: '0 4px 12px rgba(0,0,0,0.1)', fontSize: '0.8rem' }} />
                  <Legend wrapperStyle={{ fontSize: '0.75rem' }} />
                  {clientNames.map((name, i) => (
                    <Line key={name} type="monotone" dataKey={name} stroke={LINE_COLORS[i % LINE_COLORS.length]} strokeWidth={2} dot={{ r: 4 }} connectNulls />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Liste des résultats */}
          <div style={S.listCard}>
            <p style={S.listHeader}>RÉSULTATS · {visibles.length}</p>
            {visibles.length === 0 ? (
              <p style={{ color: '#6b7280', padding: '1.5rem', textAlign: 'center' }}>{filtreClient ? 'Aucun résultat pour ce client.' : 'Aucun résultat pour ce test.'}</p>
            ) : (
              [...visibles].reverse().map((r, i) => (
                <div key={r.id} style={{ ...S.listRow, borderTop: i > 0 ? '1px solid #f3f4f6' : 'none' }}>
                  <div>
                    <p style={S.clientName}>{r.clients?.prenom} {r.clients?.nom}</p>
                    <p style={S.clientSub}>
                      {new Date(r.date + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
                      {r.notes && <span style={{ color: '#6b7280' }}> · {r.notes}</span>}
                    </p>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <span style={S.valeur}>
                      {nombre(r.valeur)}
                      {selectedType.unite && <span style={{ fontSize: '0.75rem', color: '#6b7280', marginLeft: 4 }}>{selectedType.unite}</span>}
                    </span>
                    <button onClick={() => modifierResult(r)} style={S.deleteBtn} title="Modifier" aria-label="Modifier"><Icon name="edit" size={16} /></button>
                    <button onClick={() => deleteResult(r)} style={{ ...S.deleteBtn, color: '#dc2626', marginLeft: -8 }} title="Supprimer" aria-label="Supprimer"><Icon name="trash" size={16} /></button>
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  )
}

const S = {
  page:        { padding: '2rem', maxWidth: '900px', margin: '0 auto', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  pageHeader:  { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.5rem' },
  pageTitle:   { fontSize: '1.75rem', fontWeight: '800', color: '#333333', margin: 0 },
  pageSubtitle:{ color: '#6b7280', fontSize: '0.875rem', marginTop: '0.25rem' },
  typeTab:     { padding: '0.45rem 1rem', borderRadius: '999px', border: 'none', fontWeight: '700', fontSize: '0.82rem', cursor: 'pointer' },
  addTypeBtn:  { padding: '0.45rem 1rem', borderRadius: '999px', border: '1.5px dashed #d1d5db', background: 'white', color: '#6b7280', fontWeight: '600', fontSize: '0.82rem', cursor: 'pointer' },
  card:        { background: 'white', borderRadius: 16, padding: '1.25rem', marginBottom: '1.25rem', boxShadow: '0 1px 3px rgba(0,0,0,0.06)' },
  cardLabel:   { fontSize: '0.75rem', fontWeight: '700', color: '#374151', textTransform: 'uppercase', letterSpacing: '0.08em', margin: 0 },
  listCard:    { background: 'white', borderRadius: 16, boxShadow: '0 1px 4px rgba(0,0,0,0.06)', overflow: 'hidden' },
  listHeader:  { fontSize: '0.75rem', fontWeight: '700', color: '#6b7280', letterSpacing: '0.1em', padding: '1rem 1.5rem 0.5rem', margin: 0 },
  listRow:     { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.875rem 1.5rem' },
  clientName:  { fontWeight: '700', fontSize: '0.9rem', color: '#333333', margin: '0 0 0.1rem' },
  clientSub:   { fontSize: '0.78rem', color: '#6b7280', margin: 0 },
  valeur:      { fontSize: '1.2rem', fontWeight: '800', color: '#333333' },
  emptyCard:   { background: 'white', borderRadius: 16, padding: '2rem', textAlign: 'center', color: '#6b7280', boxShadow: '0 1px 3px rgba(0,0,0,0.06)' },
  btnPrimary:  { background: '#333333', color: '#e4f816', border: 'none', borderRadius: 10, padding: '0.7rem', width: '100%', fontWeight: '700', fontSize: '0.9rem', cursor: 'pointer' },
  btnSm:       { background: '#333333', color: '#e4f816', border: 'none', borderRadius: 8, padding: '0.35rem 0.85rem', fontWeight: '700', fontSize: '0.78rem', cursor: 'pointer' },
  deleteBtn:   { background: 'none', border: 'none', color: '#6b7280', cursor: 'pointer', width: 36, height: 36, padding: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' },
  lien:        { background: 'none', border: 'none', color: '#374151', fontWeight: 600, fontSize: '0.82rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.45rem 0.5rem' },
}
