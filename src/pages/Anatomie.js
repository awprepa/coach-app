import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { MUSCLES } from '../data/muscleData'
import Icon from '../components/Icon'
import { Cadre, TitrePanneau, Recherche, GroupeTri, ItemTri, LienTri, Segment, BIB } from '../components/BiblioCadre'
import { chargerJson, chargerModele } from '../anatomie/donnees'
import { creerMoteur, valeur, COULEUR_ORIGINE, COULEUR_TERMINAISON } from '../anatomie/moteur'
import { mouvementDe, EXERCICES_ANIMES, groupesDe, rolesDe, sansAccent } from '../anatomie/mouvements'

// Groupes du modèle : ceux de la bibliothèque (muscleData) + ceux qu'elle n'a pas
const GROUPES = [
  { titre: 'Haut du corps', cles: ['pectoraux', 'dorsaux', 'epaules', 'coiffe', 'trapezes', 'ceinture', 'biceps', 'triceps', 'avant_bras', 'main'] },
  { titre: 'Tronc et cou', cles: ['abdominaux', 'obliques', 'lombaires', 'respiration', 'cervicaux', 'visage'] },
  { titre: 'Bas du corps', cles: ['fessiers', 'abducteurs', 'rotateurs', 'flechisseurs', 'quadriceps', 'ischio_jambiers', 'adducteurs', 'mollets', 'fibulaires', 'tibial_anterieur', 'pied'] },
]
const LIBELLES = {
  coiffe: 'Coiffe des rotateurs', ceinture: 'Omoplate', main: 'Main', respiration: 'Respiration', visage: 'Visage et mâchoire',
  rotateurs: 'Rotateurs de hanche', flechisseurs: 'Fléchisseurs de hanche', fibulaires: 'Fibulaires', pied: 'Pied',
}
const libelle = k => LIBELLES[k] || MUSCLES[k]?.label || k
const ARTICULATIONS = { E: 'épaule', C: 'coude', A: 'avant-bras (rotation)', P: 'poignet', M: 'doigts', S: 'omoplate', N: 'cou', R: 'colonne', T: 'côtes', H: 'hanche', G: 'genou', V: 'cheville', O: 'orteils', J: 'mâchoire' }
const noms = l => { const t = l.map(a => ARTICULATIONS[a]); return t.length > 1 ? `${t.slice(0, -1).join(', ')} et ${t[t.length - 1]}` : t[0] }
const TYPES = { muscle: 'Muscle', os: 'Os', ligament: 'Ligament', tendon: 'Tendon ou aponévrose' }
const ROLES = [null,
  { titre: 'Moteurs principaux', un: 'Moteur principal', couleur: '#b3261d', fond: '#fef2f2', texte: '#b91c1c' },
  { titre: 'Aident ou stabilisent', un: 'Aide ou stabilise', couleur: '#cc6a2b', fond: '#fff7ed', texte: '#c2410c' },
  { titre: 'Peu ou pas moteurs', un: 'Peu ou pas moteur', couleur: '#b9a79a', fond: '#f3f4f6', texte: '#4b5563' },
]
const VUES = {
  atlas: [['face', 'Face'], ['dos', 'Dos'], ['cote', 'Côté']],
  mouvement: [['trois', 'Vue générale'], ['epaule', 'Pectoral'], ['dessus', 'Dessus'], ['cote', 'Côté'], ['dos', 'Dos']],
}
const PROFONDEURS = ['Surface', 'Sous la 1re couche', 'Muscles profonds', 'Très profonds', 'Au contact des os']
const pct = x => { const v = Math.round((x - 1) * 100); return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v)} %` }
const COUCHES = { muscle: true, os: true, ligament: true }

export default function Anatomie({ exercice, onExercice }) {
  const [atlas, setAtlas] = useState(null)
  const [exercices, setExercices] = useState([])
  const [mode, setMode] = useState(exercice ? 'exercice' : 'corps')
  const [recherche, setRecherche] = useState('')
  const [groupe, setGroupe] = useState(null)
  const [selection, setSelection] = useState(null)
  const [isole, setIsole] = useState(false)
  const [attaches, setAttaches] = useState(false)
  const [couches, setCouches] = useState(COUCHES)
  const [profondeur, setProfondeur] = useState(0)
  const [caches, setCaches] = useState(() => new Set())
  const [couleur, setCouleur] = useState('travail')
  const [etatModele, setEtatModele] = useState('charge') // charge | pret | erreur
  const [mesures, setMesures] = useState({})
  const [phase, setPhase] = useState({ x: 0, texte: '' })
  const [jeu, setJeu] = useState(true)
  const [vitesse, setVitesse] = useState(1)
  const canvas = useRef(null)
  const moteur = useRef(null)
  const ficheRef = useRef(null)
  const bulleSurvol = useRef(null)
  const bulleSelection = useRef(null)
  const nomsRef = useRef({})

  const ex = mode === 'exercice' ? exercice : null
  const mvt = ex ? mouvementDe(ex.nom) : null
  const modele = mvt ? mvt.modele : 'atlas'

  useEffect(() => {
    chargerJson('atlas').then(setAtlas).catch(() => setEtatModele('erreur'))
    supabase.from('bibliotheque_exercices').select('*').order('nom').then(({ data }) => setExercices((data || []).filter(e => !e.is_echauffement)))
  }, [])
  useEffect(() => { if (exercice) setMode('exercice') }, [exercice])

  const parNom = useMemo(() => Object.fromEntries((atlas?.pieces || []).map(p => [p.b, p])), [atlas])
  nomsRef.current = parNom
  const roles = useMemo(() => (ex && atlas ? rolesDe(ex, atlas.fiches) : null), [ex, atlas])
  const seuls = useMemo(() => {
    if (selection && (isole || attaches)) return new Set([selection])
    if (groupe && atlas) return new Set(Object.keys(atlas.fiches).filter(b => atlas.fiches[b].g === groupe))
    return null
  }, [selection, isole, attaches, groupe, atlas])

  // Un modèle à la fois : l'atlas ou le mouvement de l'exercice
  useEffect(() => {
    let vivant = true
    setEtatModele('charge')
    chargerModele(modele).then(donnees => {
      if (!vivant) return
      moteur.current = creerMoteur(canvas.current, donnees, {
        surClic: b => { setSelection(b); if (!b) { setIsole(false); setAttaches(false) } },
        surPhase: (x, texte) => setPhase({ x, texte }),
        nom: b => nomsRef.current[b]?.n || b,
        bulles: { survol: bulleSurvol.current, selection: bulleSelection.current },
      })
      setMesures(donnees.D.mesures || {})
      setJeu(true); setVitesse(1)
      setEtatModele('pret')
    }).catch(e => { console.error(e); if (vivant) setEtatModele('erreur') })
    return () => { vivant = false; moteur.current?.detruire(); moteur.current = null }
  }, [modele])

  useEffect(() => {
    if (etatModele !== 'pret') return
    moteur.current?.appliquer({ couches, profondeur: mvt ? 0 : profondeur, caches, seuls, selection, attaches, roles, couleur: ex ? (mvt ? couleur : 'travail') : 'naturel' })
  }, [etatModele, couches, profondeur, caches, seuls, selection, attaches, roles, couleur, ex, mvt])

  // La caméra s'approche de ce qu'on isole
  useEffect(() => { if (etatModele === 'pret' && seuls) moteur.current?.cadrer(seuls) }, [etatModele, seuls])
  useEffect(() => { if (ficheRef.current) ficheRef.current.scrollTop = 0 }, [selection])

  function choisir(b) { setSelection(b); if (!b) { setIsole(false); setAttaches(false) } }
  function toutRemettre() {
    choisir(null); setGroupe(null); setCaches(new Set()); setCouches(COUCHES); setProfondeur(0)
    moteur.current?.vue(mvt ? 'trois' : 'face')
  }
  function changerMode(m) { setMode(m); setRecherche(''); choisir(null); setGroupe(null) }
  function choisirExercice(e) { onExercice(e); setMode('exercice'); choisir(null); setGroupe(null) }

  const cherche = sansAccent(recherche.trim())
  const trouves = useMemo(() => {
    if (!cherche || !atlas) return []
    const vus = new Set()
    return atlas.pieces.filter(p => sansAccent(p.n).includes(cherche) && !vus.has(p.b) && vus.add(p.b))
      .sort((a, b) => (a.ty !== 'muscle') - (b.ty !== 'muscle') || a.n.localeCompare(b.n)).slice(0, 60)
  }, [cherche, atlas])
  const exosTrouves = useMemo(() => exercices.filter(e => sansAccent(e.nom).includes(cherche))
    .sort((a, b) => !!mouvementDe(b.nom) - !!mouvementDe(a.nom) || a.nom.localeCompare(b.nom)), [exercices, cherche])
  const animesTrouves = EXERCICES_ANIMES.filter(e => sansAccent(e.nom).includes(cherche))
  const musclesDuGroupe = k => Object.keys(atlas.fiches).filter(b => atlas.fiches[b].g === k).sort((a, b) => parNom[a].n.localeCompare(parNom[b].n))
  const modifie = groupe || selection || caches.size > 0 || profondeur > 0 || Object.values(couches).some(v => !v)

  const panneau = (
    <>
      <TitrePanneau titre="Anatomie" sous={mode === 'corps' ? 'Clique sur le corps, ou cherche un muscle, un os, un ligament.' : 'Choisis un exercice pour voir les muscles qu\'il fait travailler.'} />
      <Segment options={[{ val: 'corps', label: 'Corps entier' }, { val: 'exercice', label: 'Par exercice' }]} value={mode} onChange={changerMode} />
      <Recherche value={recherche} onChange={setRecherche} placeholder={mode === 'corps' ? 'Chercher un muscle, un os…' : 'Chercher un exercice'} />

      <div className="ana-listes">
      {mode === 'corps' && atlas && (cherche ? (
        <GroupeTri titre={`${trouves.length} résultat${trouves.length > 1 ? 's' : ''}`}>
          {trouves.map(p => <ItemTri key={p.b} actif={selection === p.b} onClick={() => { setSelection(p.b); setIsole(true); setAttaches(false) }}>{p.n}</ItemTri>)}
        </GroupeTri>
      ) : (
        <>
          <GroupeTri titre="Afficher" action={modifie ? <LienTri onClick={toutRemettre}>Tout remettre</LienTri> : null}>
            {[['muscle', 'Muscles'], ['os', 'Os'], ['ligament', 'Ligaments et tendons']].map(([k, l]) => (
              <ItemTri key={k} coche={couches[k]} onClick={() => setCouches(c => ({ ...c, [k]: !c[k] }))}>{l}</ItemTri>
            ))}
          </GroupeTri>
          <label style={S.profondeur}>
            <span style={{ ...BIB.etiquette, margin: 0 }}>Profondeur</span>
            <input type="range" min="0" max="4" step="1" value={profondeur} onChange={e => { setProfondeur(+e.target.value); setGroupe(null); choisir(null) }} style={S.curseur} />
            <span style={S.aide}>{PROFONDEURS[profondeur]}</span>
          </label>
          {GROUPES.map(z => (
            <GroupeTri key={z.titre} titre={z.titre}>
              {z.cles.map(k => (
                <div key={k}>
                  <ItemTri actif={groupe === k} onClick={() => { setGroupe(groupe === k ? null : k); choisir(null) }}>{libelle(k)}</ItemTri>
                  {groupe === k && musclesDuGroupe(k).map(b => (
                    <button key={b} className="bib-item bib-case" onClick={() => setSelection(b)} aria-pressed={selection === b} style={{ ...S.sousItem, ...(selection === b ? { fontWeight: 800, color: '#1a1a1a' } : {}) }}>{parNom[b].n}</button>
                  ))}
                </div>
              ))}
            </GroupeTri>
          ))}
        </>
      ))}

      {mode === 'exercice' && animesTrouves.length > 0 && (
        <GroupeTri titre="Mouvements animés">
          {animesTrouves.map(e => (
            <ItemTri key={e.id} actif={exercice?.id === e.id} icone="play" onClick={() => choisirExercice(e)}>{e.nom}</ItemTri>
          ))}
        </GroupeTri>
      )}
      {mode === 'exercice' && (
        <GroupeTri titre={`Ta bibliothèque (${exosTrouves.length})`}>
          {exosTrouves.map(e => (
            <ItemTri key={e.id} actif={exercice?.id === e.id} icone={mouvementDe(e.nom) ? 'play' : undefined} onClick={() => choisirExercice(e)}>{e.nom}</ItemTri>
          ))}
        </GroupeTri>
      )}
      </div>
      <p style={S.credit}>Modèle 3D : Z-Anatomy, d'après BodyParts3D (<a href="https://creativecommons.org/licenses/by-sa/4.0/deed.fr" target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>CC BY-SA 4.0</a>), modifié.</p>
    </>
  )

  const piece = selection && atlas ? (parNom[selection] || { b: selection, n: selection, ty: 'muscle' }) : null
  const montrerListe = !piece && ex && roles
  return (
    <Cadre panneau={panneau}>
      <style>{`
        .ana-listes{display:contents;}
        .ana{display:flex;gap:16px;height:calc(100vh - 176px);min-height:440px;}
        .ana-fiche{width:320px;flex-shrink:0;overflow-y:auto;}
        @media (max-width: 1100px){.ana-fiche{width:280px;}}
        @media (max-width: 820px){
          .bib-panneau{min-width:0;}
          .ana-listes{display:flex;flex-direction:column;gap:14px;max-height:210px;overflow-y:auto;}
          .ana-listes > *{flex-shrink:0;}
          .ana-listes .bib-item{max-width:100%;}
          .ana{flex-direction:column;height:auto;min-height:0;}
          .ana-vue{height:62vh;flex:none !important;}
          .ana-fiche{width:100%;overflow:visible;}
          .ana button{min-height:44px;}
        }
      `}</style>
      <div className="ana">
        <div className="ana-vue" style={S.vue}>
          {/* Un canvas neuf par modèle : un contexte 3D fermé ne se réutilise pas */}
          <canvas key={modele} ref={canvas} style={S.canvas} aria-label="Corps humain en 3D, à faire tourner" />
          <div ref={bulleSelection} style={S.bulle} />
          <div ref={bulleSurvol} style={S.bulle} />
          {etatModele !== 'pret' && (
            <div style={S.attente}>{etatModele === 'charge' ? 'Chargement du modèle 3D…' : 'Le modèle 3D n\'a pas pu se charger. Vérifie ta connexion, puis rouvre cet onglet.'}</div>
          )}
          <div style={S.haut}>
            {(mvt?.vues || VUES[mvt ? 'mouvement' : 'atlas']).map(([v, l]) => <button key={v} style={S.btnVue} onClick={() => moteur.current?.vue(v)}>{l}</button>)}
            {(modifie || mvt) && <button style={S.btnVue} onClick={toutRemettre}>Tout remettre</button>}
          </div>
          {mvt && etatModele === 'pret' && (
            <div style={S.lecture}>
              <button style={{ ...BIB.btnP, minWidth: 84, justifyContent: 'center' }} onClick={() => { moteur.current.jouer(!jeu); setJeu(!jeu) }}>{jeu ? 'Pause' : 'Lecture'}</button>
              <label style={{ flex: 1, minWidth: 0, fontSize: '0.78rem', color: '#6b7280' }}>
                {phase.texte}
                <input type="range" min="0" max="1000" value={Math.round(phase.x * 1000)} aria-label="Position dans le mouvement" style={S.curseur}
                  onChange={e => { setJeu(false); moteur.current.aller(e.target.value / 1000) }} />
              </label>
              <button style={BIB.btn} aria-label="Vitesse" onClick={() => { const v = vitesse === 1 ? 0.5 : vitesse === 0.5 ? 0.25 : 1; setVitesse(v); moteur.current.vitesse(v) }}>×{String(vitesse).replace('.', ',')}</button>
            </div>
          )}
        </div>

        {(piece || montrerListe) && (
          <aside ref={ficheRef} className="ana-fiche" style={S.fiche}>
            {piece
              ? <Fiche piece={piece} fiche={atlas.fiches[piece.b]} zones={!mvt && atlas.zones[piece.b]} role={roles?.[piece.b]} mvt={mvt} mesure={mesures[`${piece.b}.r`]} phase={phase.x}
                  isole={isole} attaches={attaches} exercices={exercices} exerciceId={ex?.id} onExercice={choisirExercice}
                  onRetour={() => choisir(null)} onIsoler={() => { setIsole(!isole || attaches); setAttaches(false) }} onAttaches={() => { setAttaches(!attaches); setIsole(false) }}
                  onMasquer={() => { setCaches(c => new Set(c).add(piece.b)); setGroupe(null); choisir(null) }} />
              : <MusclesDeLExercice ex={ex} mvt={mvt} roles={roles} parNom={parNom} fiches={atlas.fiches} mesures={mesures} couleur={couleur} onCouleur={setCouleur} onChoisir={setSelection} />}
          </aside>
        )}
      </div>
    </Cadre>
  )
}

function MusclesDeLExercice({ ex, mvt, roles, parNom, fiches, mesures, couleur, onCouleur, onChoisir }) {
  const { p, s, deduit } = groupesDe(ex)
  const vide = !mvt && !p.length && !s.length
  return (
    <>
      <h2 style={S.titre}>{ex.nom}</h2>
      {mvt && <Segment options={[{ val: 'travail', label: 'Travail' }, { val: 'etirement', label: 'Étirement' }]} value={couleur} onChange={onCouleur} />}
      {mvt && couleur === 'etirement' && (
        <div style={{ marginTop: 10 }}>
          <div style={S.degrade} />
          <p style={{ ...S.note, display: 'flex', justifyContent: 'space-between', margin: '4px 0 0' }}><span>raccourci</span><span>bras le long du corps</span><span>étiré</span></p>
        </div>
      )}
      {vide && <p style={S.texte}>Cet exercice n'a pas de muscles renseignés. Ajoute-les dans l'onglet Exercices et ils apparaîtront ici.</p>}
      {[1, 2, 3].map(r => {
        const L = Object.keys(roles).filter(b => roles[b] === r && parNom[b])
        if (!L.length) return null
        return (
          <div key={r}>
            <h3 style={S.sousTitre}>{mvt ? ROLES[r].titre : r === 1 ? 'Muscles principaux' : 'Muscles secondaires'}</h3>
            {L.sort((a, b) => fiches[a].g.localeCompare(fiches[b].g)).map(b => {
              const l = mesures[`${b}.r`]?.l
              return (
                <button key={b} className="bib-item" style={S.ligne} onClick={() => onChoisir(b)}>
                  <i style={{ ...S.point, background: ROLES[r].couleur }} />
                  <span style={{ flex: 1 }}>{parNom[b].n}</span>
                  {l && <span style={S.valeur}>{pct(Math.max(...l))}</span>}
                </button>
              )
            })}
          </div>
        )
      })}
      {mvt && <p style={S.note}>À droite : étirement maximal pendant le mouvement, estimé sur ce modèle.</p>}
      {!mvt && !vide && <p style={S.note}>{deduit ? 'Muscles déduits du nom de l\'exercice.' : 'D\'après les muscles de ta bibliothèque.'} Le mouvement animé et les étirements n'existent pas encore pour cet exercice.</p>}
    </>
  )
}

function Fiche({ piece, fiche, zones, role, mvt, mesure, phase, isole, attaches, exercices, exerciceId, onExercice, onRetour, onIsoler, onAttaches, onMasquer }) {
  const R = role && ROLES[role], detail = mvt?.muscles[piece.b]
  const lies = fiche && MUSCLES[fiche.g] ? exercices.filter(e => e.id !== exerciceId && groupesDe(e).p.includes(fiche.g)) : []
  return (
    <>
      <button style={S.retour} onClick={onRetour}><span style={{ display: 'inline-flex', transform: 'rotate(180deg)' }}><Icon name="chevron-right" size={14} /></span>Retour</button>
      <h2 style={S.titre}>{piece.n}</h2>
      {R ? <p style={{ ...S.pilule, background: R.fond, color: R.texte }}>{R.un}</p>
        : <p style={{ ...S.pilule, background: '#f3f4f6', color: '#4b5563' }}>{fiche ? libelle(fiche.g) : TYPES[piece.ty]}</p>}
      {detail && <p style={S.texte}>{detail.txt}</p>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '10px 0 4px' }}>
        <button style={isole ? BIB.btnPetitP : BIB.btnPetit} aria-pressed={isole} onClick={onIsoler}>Isoler</button>
        {zones && <button style={attaches ? BIB.btnPetitP : BIB.btnPetit} aria-pressed={attaches} onClick={onAttaches}>Voir les attaches</button>}
        <button style={BIB.btnPetit} onClick={onMasquer}>Masquer</button>
      </div>
      {mesure && <Etirement mesure={mesure} phase={phase} mvt={mvt} moteur={detail?.agit.length > 0} />}
      {fiche && (
        <>
          {fiche.art.length > 0 && (
            <>
              <h3 style={S.sousTitre}>Articulations</h3>
              <p style={S.texte}><strong>{fiche.art.length > 1 ? 'Polyarticulaire' : 'Monoarticulaire'}</strong> : {noms(fiche.art)}.
                {detail && <><br />{detail.agit.length ? `Sur ce mouvement, il agit sur ${detail.agit.length} articulation${detail.agit.length > 1 ? 's' : ''} : ${noms(detail.agit)}.` : 'Sur ce mouvement, il n\'est moteur d\'aucune articulation.'}</>}
              </p>
            </>
          )}
          <h3 style={S.sousTitre}>{attaches && zones?.o && <i style={{ ...S.point, background: COULEUR_ORIGINE }} />}Origine</h3><p style={S.texte}>{fiche.o}</p>
          <h3 style={S.sousTitre}>{attaches && zones?.e && <i style={{ ...S.point, background: COULEUR_TERMINAISON }} />}Terminaison</h3><p style={S.texte}>{fiche.t}</p>
          <h3 style={S.sousTitre}>Fonctions</h3><p style={S.texte}>{fiche.f}</p>
        </>
      )}
      {lies.length > 0 && (
        <>
          <h3 style={S.sousTitre}>Tes exercices ({libelle(fiche.g).toLowerCase()})</h3>
          {lies.slice(0, 8).map(e => <button key={e.id} className="bib-item" style={S.ligne} onClick={() => onExercice(e)}><span style={{ flex: 1 }}>{e.nom}</span><Icon name="chevron-right" size={14} /></button>)}
          {lies.length > 8 && <p style={S.note}>Et {lies.length - 8} autres dans l'onglet Exercices.</p>}
        </>
      )}
    </>
  )
}

function Etirement({ mesure, phase, mvt, moteur }) {
  const l = mesure.l, W = 280, H = 84
  const mi = Math.min(...l, 1) - 0.03, ma = Math.max(...l, 1) + 0.03
  const X = i => i / (l.length - 1) * W, Y = v => H - (v - mi) / (ma - mi) * H
  const ou = i => (i > 9 ? mvt.fin : i < 3 ? mvt.debut : 'À mi-course').toLowerCase()
  const v = valeur(l, phase), a = mesure.al, moyenne = a ? a.reduce((x, y) => x + y) / a.length : 0
  return (
    <>
      <h3 style={S.sousTitre}>Étirement pendant le mouvement</h3>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, fontSize: '0.78rem', color: '#6b7280' }}>
        <strong style={{ fontSize: '1.5rem', fontWeight: 800, color: '#1a1a1a', fontVariantNumeric: 'tabular-nums', minWidth: 78 }}>{pct(v)}</strong>par rapport au bras le long du corps
      </div>
      <svg viewBox={`-6 -6 ${W + 12} ${H + 12}`} style={{ width: '100%', display: 'block', marginTop: 4 }} aria-hidden="true">
        <line x1="0" x2={W} y1={Y(1)} y2={Y(1)} stroke="#d1d5db" strokeDasharray="4 4" />
        <polyline points={l.map((y, i) => `${X(i)},${Y(y)}`).join(' ')} fill="none" stroke="#333333" strokeWidth="2.5" strokeLinejoin="round" />
        <line x1={phase * W} x2={phase * W} y1="0" y2={H} stroke="#9ca3af" />
        <circle cx={phase * W} cy={Y(v)} r="4.5" fill="#e4f816" stroke="#333333" strokeWidth="2" />
      </svg>
      <p style={{ ...S.note, display: 'flex', justifyContent: 'space-between', margin: '2px 0 0' }}><span>{mvt.debut}</span><span>{mvt.fin}</span></p>
      <p style={S.note}>Le plus long : {ou(l.indexOf(Math.max(...l)))} ({pct(Math.max(...l))}). Le plus court : {pct(Math.min(...l))}. Estimation sur ce modèle.</p>
      {moteur && moyenne > 0.15 && (
        <>
          <h3 style={S.sousTitre}>Sens de traction</h3>
          <p style={S.texte}>{moyenne > 0.55 ? 'Bien aligné' : 'En partie aligné'} avec {mvt.effort || 'la montée'}. Le muscle est le mieux placé {ou(a.indexOf(Math.max(...a)))}.</p>
        </>
      )}
    </>
  )
}

const S = {
  vue:       { flex: 1, minWidth: 0, position: 'relative', borderRadius: 14, overflow: 'hidden', background: '#e9eaec', boxShadow: '0 1px 3px rgba(0,0,0,0.06)' },
  canvas:    { width: '100%', height: '100%', display: 'block', touchAction: 'none', cursor: 'grab' },
  bulle:     { display: 'none', position: 'absolute', top: 0, left: 0, maxWidth: 240, background: 'white', color: '#333333', borderRadius: 8, padding: '5px 10px', fontSize: '0.8rem', fontWeight: 700, lineHeight: 1.3, boxShadow: '0 1px 3px rgba(0,0,0,0.2)', pointerEvents: 'none' },
  attente:   { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center', padding: 24, color: '#6b7280', fontSize: '0.85rem', fontWeight: 600 },
  haut:      { position: 'absolute', top: 12, left: 12, right: 12, display: 'flex', gap: 6, flexWrap: 'wrap', pointerEvents: 'none' },
  btnVue:    { ...BIB.btnPetit, border: 'none', boxShadow: '0 1px 3px rgba(0,0,0,0.1)', pointerEvents: 'auto' },
  lecture:   { position: 'absolute', left: 12, right: 12, bottom: 12, background: 'white', borderRadius: 14, padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 12, boxShadow: '0 1px 3px rgba(0,0,0,0.1)' },
  curseur:   { width: '100%', accentColor: '#333333', margin: '4px 0 0', display: 'block', padding: 0 },
  profondeur: { display: 'block' },
  aide:      { fontSize: '0.78rem', color: '#6b7280', fontWeight: 600 },
  sousItem:  { display: 'block', width: '100%', textAlign: 'left', padding: '6px 10px 6px 22px', borderRadius: 8, border: 'none', background: 'none', fontSize: '0.8rem', fontWeight: 600, color: '#6b7280', cursor: 'pointer', fontFamily: 'inherit' },
  credit:    { fontSize: '0.75rem', color: '#6b7280', lineHeight: 1.45, margin: 0 },
  fiche:     { background: 'white', borderRadius: 14, boxShadow: '0 1px 3px rgba(0,0,0,0.06)', padding: 16, boxSizing: 'border-box' },
  retour:    { display: 'inline-flex', alignItems: 'center', gap: 4, background: 'none', border: 'none', padding: '0 0 8px', fontSize: '0.8rem', fontWeight: 700, color: '#6b7280', cursor: 'pointer', fontFamily: 'inherit' },
  titre:     { fontSize: '1.1rem', fontWeight: 800, color: '#333333', margin: '0 0 8px', lineHeight: 1.25 },
  sousTitre: { display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', fontWeight: 700, color: '#374151', margin: '16px 0 4px' },
  texte:     { fontSize: '0.85rem', lineHeight: 1.5, color: '#333333', margin: 0 },
  note:      { fontSize: '0.75rem', color: '#6b7280', lineHeight: 1.45, margin: '8px 0 0' },
  pilule:    { display: 'inline-block', borderRadius: 999, padding: '3px 10px', fontSize: '0.75rem', fontWeight: 700, margin: '0 0 8px' },
  ligne:     { display: 'flex', alignItems: 'center', gap: 9, width: '100%', padding: '8px 6px', borderRadius: 8, border: 'none', background: 'none', textAlign: 'left', fontSize: '0.83rem', fontWeight: 600, color: '#333333', cursor: 'pointer', fontFamily: 'inherit' },
  point:     { width: 9, height: 9, borderRadius: '50%', flexShrink: 0, display: 'inline-block' },
  valeur:    { fontSize: '0.75rem', color: '#6b7280', fontVariantNumeric: 'tabular-nums' },
  degrade:   { height: 8, borderRadius: 999, background: 'linear-gradient(90deg,#2f6fb5,#d9d2c8,#c81e1e)' },
}
