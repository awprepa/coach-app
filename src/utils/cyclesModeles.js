import { supabase } from '../supabase'

// Cycles de la bibliothèque (programme_templates) envoyés à des clients.
// - copierSeanceModele : crée dans un programme une séance complète (exercices,
//   échauffement, cardio, RPE cibles). Seule fonction de copie de l'appli.
// - mettreAJourCopies : ajoute aux programmes déjà envoyés les séances ajoutées
//   au modèle depuis, sans toucher aux séances existantes ni à ce que les
//   clients ont rempli.

// - lireSeancesProgramme : lit les séances d'un programme au même format, pour
//   les recopier ailleurs (groupe → joueurs, duplication, enregistrement modèle).
// - enregistrerModele : recopie un programme dans son modèle de bibliothèque.
//
// Toutes ces fonctions s'arrêtent avec une erreur plutôt que de laisser une
// copie incomplète : à l'écran appelant de l'afficher.

function verifierConnexion() {
  if (!navigator.onLine) throw new Error('Pas de connexion internet.')
}

// Contenu d'un exercice tel que prescrit (jamais ce que le joueur a rempli)
export function champsExercice(ex) {
  return {
    code: ex.code, nom: ex.nom, series: ex.series,
    repetitions: ex.repetitions, tempo: ex.tempo,
    recuperation: ex.recuperation, type_intensite: ex.type_intensite,
    valeur_intensite: ex.valeur_intensite, ordre: ex.ordre,
    bibliotheque_id: ex.bibliotheque_id || null,
    progressions: ex.progressions?.length > 0 ? ex.progressions : null,
    series_echauffement: ex.series_echauffement?.length > 0 ? ex.series_echauffement : null,
    media_url: ex.media_url || null,
    contenu: ex.contenu || null,
    schema: ex.schema || null,
  }
}

// Exercice venu d'un import ou de l'IA : ce qui manque reste vide, et une
// intensité « aucune » n'est pas affichée à l'athlète.
export function exerciceImporte(ex, i) {
  const texte = v => (v === null || v === undefined || v === '' ? null : String(v))
  const type = texte(ex.type_intensite)
  return champsExercice({
    code: texte(ex.code) || '', nom: texte(ex.nom) || '', ordre: i + 1,
    series: parseInt(ex.series) || null, repetitions: texte(ex.repetitions),
    tempo: texte(ex.tempo), recuperation: texte(ex.recuperation),
    type_intensite: /^aucune?$/i.test(type || '') ? null : type, valeur_intensite: texte(ex.valeur_intensite),
    bibliotheque_id: ex.bibliotheque_id, progressions: Array.isArray(ex.progressions) ? ex.progressions : null,
    media_url: ex.media_url,
  })
}

export function champsSeance(s) {
  return {
    nom: s.nom, ordre: s.ordre, type: s.type || 'musculation',
    echauffement: s.echauffement || [],
    cardio_debut: s.cardio_debut || null, cardio_fin: s.cardio_fin || null, cardio_blocs: s.cardio_blocs || [],
  }
}

// Ajoute des exercices. Si l'un d'eux pointe vers une fiche supprimée de la
// bibliothèque, la base refuse tout le lot : on retire alors les liens morts.
export async function insererExercices(lignes) {
  if (!lignes.length) return
  const { error } = await supabase.from('exercices').insert(lignes)
  if (!error) return
  if (error.code !== '23503') throw new Error(error.message)
  const ids = [...new Set(lignes.map(l => l.bibliotheque_id).filter(Boolean))]
  const { data: fiches, error: e2 } = await supabase.from('bibliotheque_exercices').select('id').in('id', ids)
  if (e2) throw new Error(e2.message)
  const presentes = new Set((fiches || []).map(f => f.id))
  const { error: e3 } = await supabase.from('exercices').insert(
    lignes.map(l => ({ ...l, bibliotheque_id: presentes.has(l.bibliotheque_id) ? l.bibliotheque_id : null }))
  )
  if (e3) throw new Error(e3.message)
}

// Séances d'un programme, avec exercices et RPE cibles ({ semaine: rpe }).
export async function lireSeancesProgramme(programmeId) {
  verifierConnexion()
  const { data: seances, error, _offline } = await supabase.from('seances')
    .select('*, exercices(*)').eq('programme_id', programmeId).order('ordre', { ascending: true })
  if (error || _offline || !seances) throw new Error(error?.message || 'Lecture du programme impossible.')
  if (!seances.length) return []
  const { data: rpes, error: e2, _offline: hors } = await supabase.from('rpe_seances')
    .select('seance_id, semaine, rpe_cible').in('seance_id', seances.map(s => s.id)).not('rpe_cible', 'is', null)
  if (e2 || hors) throw new Error(e2?.message || 'Lecture des RPE cibles impossible.')
  const cibles = {}
  for (const r of rpes || []) (cibles[r.seance_id] ||= {})[r.semaine] = r.rpe_cible
  return seances.map(s => ({
    ...s,
    exercices: [...(s.exercices || [])].sort((a, b) => (a.ordre ?? 0) - (b.ordre ?? 0)),
    rpe_cibles: cibles[s.id] || {},
  }))
}

// Crée la séance dans le programme. Si une étape échoue, la séance commencée est
// retirée. `idsExercices` : ancien identifiant d'exercice → nouveau.
export async function copierSeanceModele(programmeId, ts, ordre) {
  verifierConnexion()
  const { data: seance, error } = await supabase.from('seances')
    .insert({ programme_id: programmeId, ...champsSeance(ts), ordre: ordre ?? ts.ordre })
    .select().single()
  if (error || !seance) throw new Error(error?.message || 'Séance non créée')
  const idsExercices = {}
  try {
    await insererExercices((ts.exercices || []).map(ex => {
      const id = crypto.randomUUID()
      if (ex.id) idsExercices[ex.id] = id
      return { id, seance_id: seance.id, ...champsExercice(ex) }
    }))
    const rpe = Object.entries(ts.rpe_cibles || {})
    if (rpe.length) {
      const { error: e2 } = await supabase.from('rpe_seances').insert(
        rpe.map(([sem, val]) => ({ seance_id: seance.id, semaine: parseInt(sem), rpe_cible: val }))
      )
      if (e2) throw new Error(e2.message)
    }
  } catch (e) {
    await supabase.from('seances').delete().eq('id', seance.id)
    throw e
  }
  return { ...seance, idsExercices }
}

// Copie toutes les séances dans un programme qui vient d'être créé. En cas
// d'échec, ce programme est supprimé : pas de cycle à moitié rempli.
export async function remplirNouveauProgramme(programmeId, seances) {
  const idsExercices = {}
  try {
    for (const s of seances) Object.assign(idsExercices, (await copierSeanceModele(programmeId, s, s.ordre)).idsExercices)
  } catch (e) {
    await supabase.from('programmes').delete().eq('id', programmeId)
    throw e
  }
  return idsExercices
}

// Met à jour SUR PLACE la copie d'un joueur : on garde les séances et les
// exercices existants (mêmes identifiants) au lieu de les supprimer puis
// recréer. Sinon les charges saisies par les joueurs (rattachées aux exercices)
// étaient effacées et les séances passées du calendrier perdaient leur lien.
// Rien n'est supprimé tant qu'une écriture a échoué.
export async function mettreAJourCopieGroupe(copieId, seances) {
  verifierConnexion()
  const ok = ({ error }) => { if (error) throw new Error(error.message) }
  const { data: anciennes, error, _offline } = await supabase.from('seances')
    .select('id, nom, ordre, exercices(id, code, ordre), rpe_seances(id, semaine, rpe_cible)').eq('programme_id', copieId)
  if (error || _offline || !anciennes) throw new Error(error?.message || 'Lecture de la copie impossible.')
  const restantes = [...anciennes]
  const exosRetires = []
  const prendre = (liste, test) => { const k = liste.findIndex(test); return k < 0 ? null : liste.splice(k, 1)[0] }

  for (const s of seances) {
    // Même séance : même nom d'abord, sinon même position
    const old = prendre(restantes, o => norm(o.nom) === norm(s.nom)) || prendre(restantes, o => o.ordre === s.ordre)
    if (!old) { await copierSeanceModele(copieId, s, s.ordre); continue }
    ok(await supabase.from('seances').update(champsSeance(s)).eq('id', old.id))

    // Même exercice : même code (A1, B2…), sinon même position
    const exosRestants = [...(old.exercices || [])]
    const aInserer = []
    for (const ex of s.exercices) {
      const vieux = prendre(exosRestants, o => norm(o.code) && norm(o.code) === norm(ex.code)) || prendre(exosRestants, o => o.ordre === ex.ordre)
      if (vieux) ok(await supabase.from('exercices').update(champsExercice(ex)).eq('id', vieux.id))
      else aInserer.push({ seance_id: old.id, ...champsExercice(ex) })
    }
    await insererExercices(aInserer)
    exosRetires.push(...exosRestants.map(e => e.id))

    // RPE cibles, sans toucher au RPE ressenti du joueur (même ligne)
    const cibles = { ...s.rpe_cibles }
    for (const r of old.rpe_seances || []) {
      const cible = cibles[r.semaine] ?? null
      delete cibles[r.semaine]
      if (cible !== r.rpe_cible) ok(await supabase.from('rpe_seances').update({ rpe_cible: cible }).eq('id', r.id))
    }
    const nouvelles = Object.entries(cibles).map(([sem, val]) => ({ seance_id: old.id, semaine: parseInt(sem), rpe_cible: val }))
    if (nouvelles.length) ok(await supabase.from('rpe_seances').insert(nouvelles))
  }

  // Exercices et séances retirés du programme du groupe
  if (exosRetires.length) ok(await supabase.from('exercices').delete().in('id', exosRetires))
  if (restantes.length) ok(await supabase.from('seances').delete().in('id', restantes.map(o => o.id)))
}

// Recopie les séances d'un programme dans un modèle de la bibliothèque. La
// nouvelle version est écrite AVANT d'effacer l'ancienne : une coupure ne peut
// plus vider le modèle. `auto` : enregistrement de fond, en quittant une page ;
// il ne remplace jamais un modèle rempli par un programme vide.
// Un seul enregistrement à la fois par modèle, sinon les séances doubleraient.
const enregistrements = {}
export function enregistrerModele(programmeId, templateId, { auto = false, delai = 0 } = {}) {
  const suite = (enregistrements[templateId] || Promise.resolve()).catch(() => {}).then(async () => {
    if (delai) await new Promise(r => setTimeout(r, delai))
    const seances = await lireSeancesProgramme(programmeId)
    if (auto && !seances.length) return
    const { data: anciennes, error } = await supabase.from('programme_template_seances')
      .select('id').eq('template_id', templateId)
    if (error) throw new Error(error.message)
    if (seances.length) {
      const { error: e2 } = await supabase.from('programme_template_seances').insert(seances.map((s, idx) => ({
        template_id: templateId, ...champsSeance(s),
        jour: idx + 1, ordre: s.ordre || idx + 1,
        exercices: s.exercices.map(champsExercice), rpe_cibles: s.rpe_cibles,
      })))
      if (e2) throw new Error(e2.message)
    }
    if (anciennes?.length) {
      const { error: e3 } = await supabase.from('programme_template_seances').delete().in('id', anciennes.map(a => a.id))
      if (e3) throw new Error(e3.message)
    }
  })
  enregistrements[templateId] = suite
  return suite
}

// À attendre avant de lire les séances des modèles : pendant un enregistrement,
// l'ancienne et la nouvelle version existent en même temps.
export function enregistrementsTermines() {
  return Promise.allSettled(Object.values(enregistrements))
}

// À appeler en quittant la page d'une séance d'un cycle modèle. Le court délai
// laisse finir l'enregistrement du dernier champ modifié.
export function enregistrerModeleEnSortant(programme) {
  if (!programme?.bibliotheque_template_id) return
  enregistrerModele(programme.id, programme.bibliotheque_template_id, { auto: true, delai: 800 })
    .catch(e => console.warn('[bibliotheque] synchronisation auto échouée :', e))
}

// Une séance du modèle est déjà chez le client s'il a une séance de même nom,
// ou, à la même place, une séance que le modèle ne connaît pas (renommée depuis).
// Les séances du modèle sont recréées à chaque enregistrement : on ne peut pas
// se fier à leur identifiant.
const norm = s => (s || '').trim().toLowerCase()
export function seancesManquantes(seancesModele, seancesClient) {
  const noms = new Set(seancesClient.map(s => norm(s.nom)))
  const nomsModele = new Set(seancesModele.map(s => norm(s.nom)))
  const renommees = new Set(seancesClient.filter(s => !nomsModele.has(norm(s.nom))).map(s => s.ordre))
  return seancesModele.filter(ts => !noms.has(norm(ts.nom)) && !renommees.has(ts.ordre))
}

// Programmes envoyés depuis ce modèle, avec leurs séances
export async function copiesDuModele(templateId) {
  const { data, error } = await supabase.from('programmes')
    .select('id, nom, client_id, clients(prenom, nom), seances(id, nom, ordre)')
    .eq('modele_id', templateId).not('client_id', 'is', null)
  if (error) throw new Error(error.message)
  return data || []
}

// Ajoute à chaque programme envoyé les séances du modèle qui lui manquent.
// `exclus` : programmes à laisser tels quels. Renvoie, par client, les séances ajoutées.
export async function mettreAJourCopies(templateId, exclus = []) {
  await enregistrementsTermines()
  const [{ data: modele, error }, copies] = await Promise.all([
    supabase.from('programme_template_seances').select('*').eq('template_id', templateId).order('ordre'),
    copiesDuModele(templateId),
  ])
  if (error) throw new Error(error.message)
  const rapport = []
  for (const p of copies.filter(x => !exclus.includes(x.id))) {
    const manquantes = seancesManquantes(modele || [], p.seances || [])
    // À sa place dans le cycle, ou à la fin si le client a déjà une séance à ce rang
    const pris = new Set((p.seances || []).map(s => s.ordre))
    for (const ts of manquantes) {
      const ordre = pris.has(ts.ordre) ? Math.max(0, ...pris) + 1 : ts.ordre
      await copierSeanceModele(p.id, ts, ordre)
      pris.add(ordre)
    }
    rapport.push({ client: p.clients ? `${p.clients.prenom} ${p.clients.nom}` : 'Client', ajoutees: manquantes.map(t => t.nom.trim()) })
  }
  return rapport
}
