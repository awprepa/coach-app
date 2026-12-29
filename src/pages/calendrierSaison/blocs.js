import { supabase } from '../../supabase'

// ── Accès aux déroulés (blocs / exercices / séquences) d'évènements de groupe ──

function assemblerBlocs(rows) {
  return (rows || []).map(b => ({
    ...b,
    exos: (b.groupe_seance_exercices || []).sort((a, z) => a.ordre - z.ordre),
    sequences: (b.groupe_seance_sequences || []).sort((a, z) => a.ordre - z.ordre),
  }))
}

// Une seule requête pour plusieurs évènements → { [evenement_id]: blocs[] }
export async function loadBlocsPour(evtIds) {
  const ids = [...new Set(evtIds)]
  const map = {}
  ids.forEach(id => { map[id] = [] })
  if (!ids.length) return map
  const { data, error } = await supabase.from('groupe_seance_blocs')
    .select('*, groupe_seance_exercices(*), groupe_seance_sequences(*)')
    .in('evenement_id', ids).order('ordre')
  if (error) { console.error('[loadBlocsPour]', error.message); return map }
  assemblerBlocs(data).forEach(b => { (map[b.evenement_id] ||= []).push(b) })
  return map
}

export async function loadBlocs(evtId) {
  const map = await loadBlocsPour([evtId])
  return map[evtId] || []
}

// Copie complète d'un déroulé vers un autre évènement : tous les champs des
// blocs (opposition : effectif, conditions, récup…), leurs exercices (avec
// libellé de groupe) et leurs séquences de jeu. Insertions groupées.
// Renvoie false si une partie n'a pas pu être copiée.
export async function dupliquerBlocs(newEvtId, blocs) {
  if (!blocs?.length) return true
  const ids = blocs.map(() => crypto.randomUUID())
  const lignes = blocs.map((b, i) => ({
    id: ids[i], evenement_id: newEvtId, nom: b.nom, duree: b.duree || '', ordre: b.ordre,
    bloc_type: b.bloc_type || 'standard', conditions_jeu: b.conditions_jeu || null,
    recup_inter_seq: b.recup_inter_seq || null, effectif_desc: b.effectif_desc || null,
    contact_intensite: b.contact_intensite ?? null, course_volume: b.course_volume || null,
    course_intensite: b.course_intensite || null, recup_apres: b.recup_apres ?? null,
    intervenant: b.intervenant || null,
  }))
  const { error } = await supabase.from('groupe_seance_blocs').insert(lignes)
  if (error) { console.error('[dupliquerBlocs]', error.message); return false }
  const exos = [], seqs = []
  blocs.forEach((b, i) => {
    const nid = ids[i]
    ;(b.exos || []).forEach(x => exos.push({ bloc_id: nid, nom: x.nom, prescription: x.prescription || '', detail: x.detail || '', ordre: x.ordre, groupe_label: x.groupe_label || null }))
    ;(b.sequences || []).forEach(s => seqs.push({ bloc_id: nid, type: s.type, theme: s.theme || null, duree_sec: s.duree_sec ?? null, ordre: s.ordre }))
  })
  // réglages d'intensité et schémas par groupe de niveau
  const { data: niveaux, error: errNiv } = await supabase.from('exercice_groupe_schemas')
    .select('bloc_id, niveau_id, schema_id, parametres_calcul, resultat').in('bloc_id', blocs.map(b => b.id))
  const reglages = (niveaux || []).map(n => ({ ...n, bloc_id: ids[blocs.findIndex(b => b.id === n.bloc_id)] }))
  const res = await Promise.all([
    exos.length && supabase.from('groupe_seance_exercices').insert(exos),
    seqs.length && supabase.from('groupe_seance_sequences').insert(seqs),
    reglages.length && supabase.from('exercice_groupe_schemas').insert(reglages),
  ])
  const erreurs = [errNiv, ...res.map(r => r && r.error)].filter(Boolean)
  erreurs.forEach(e => console.error('[dupliquerBlocs]', e.message))
  return !erreurs.length
}

// Copie des documents joints (images) : les fichiers sont dupliqués dans le
// stockage pour que la suppression de l'original ne casse pas la copie.
export async function dupliquerDocuments(fromEvtId, toEvtId) {
  let complet = true
  const { data: docs, error: errDocs } = await supabase.from('groupe_evenement_documents').select('*').eq('evenement_id', fromEvtId).order('ordre')
  if (errDocs) return false
  for (const d of docs || []) {
    const chemin = `${toEvtId}/${crypto.randomUUID()}.jpg`
    const { error } = await supabase.storage.from('groupe-documents').copy(d.storage_path, chemin)
    if (error) { console.error('[dupliquerDocuments]', error.message); complet = false; continue }
    const { data: { publicUrl } } = supabase.storage.from('groupe-documents').getPublicUrl(chemin)
    const { error: errLigne } = await supabase.from('groupe_evenement_documents').insert({ evenement_id: toEvtId, image_url: publicUrl, storage_path: chemin, ordre: d.ordre })
    if (errLigne) complet = false
  }
  return complet
}
