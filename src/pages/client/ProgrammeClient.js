import { useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { supabase } from '../../supabase'
import ClientBottomNav from '../../components/ClientBottomNav'
import { PageLoading } from '../../components/Skeleton'
import Icon from '../../components/Icon'
import T from '../../theme/tokens'
import EnTeteClient from '../../components/EnTeteClient'
import useEtatMemorise from '../../hooks/useEtatMemorise'
import { useAuRetourOnglet } from '../../context/OngletContext'
import { semaineDepuis } from '../../utils/dates'

function getSemaineActuelle(dateDebut, totalSemaines) {
  return Math.min(semaineDepuis(dateDebut), totalSemaines)
}

export default function ProgrammeClient(props) {
  const { id: idRoute } = useParams()
  const id = props.id || idRoute
  const navigate = useNavigate()
  const [programme, setProgramme] = useEtatMemorise(`programme.${id}.programme`, null)
  const [seances, setSeances] = useEtatMemorise(`programme.${id}.seances`, [])
  const [semaineActuelle, setSemaineActuelle] = useEtatMemorise(`programme.${id}.semaineActuelle`, null)
  const [seancesRenseignees, setSeancesRenseignees] = useEtatMemorise(`programme.${id}.seancesRenseignees`, {})
  const [loading, setLoading] = useEtatMemorise(`programme.${id}.loading`, true)

  // Séances ponctuelles
  const [seancesLibres, setSeancesLibres] = useEtatMemorise(`programme.${id}.seancesLibres`, [])
  const [canCreate, setCanCreate] = useEtatMemorise(`programme.${id}.canCreate`, false)

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fetchData() }, [])
  useAuRetourOnglet(fetchData)

  async function fetchData() {
    const { data: prog, error } = await supabase
      .from('programmes')
      .select('*')
      .eq('id', id)
      .single()
    if (error) { console.error(error); setLoading(false); return }

    setProgramme(prog)

    const dateDebut = prog.date_debut || prog.created_at
    const semaine = dateDebut ? getSemaineActuelle(dateDebut, prog.semaines) : 1
    setSemaineActuelle(semaine)

    const { data: seancesData, error: errSeances } = await supabase
      .from('seances')
      .select('id, nom, ordre, type, exercices(id), rpe_seances(semaine, rpe_reel)')
      .eq('programme_id', id)
      .order('ordre', { ascending: true })
    if (errSeances) { console.error(errSeances); setLoading(false); return }

    setSeances(seancesData)

    // Faite = séries ou blocs validés par le joueur (les charges prévues par le coach ne comptent pas)
    const exIds = seancesData.flatMap(s => s.exercices.map(ex => ex.id))
    const [{ data: series }, { data: blocs }] = exIds.length ? await Promise.all([
      supabase.from('serie_tracking').select('exercice_id').in('exercice_id', exIds).eq('semaine', semaine).eq('is_done', true).lt('serie', 1000),
      supabase.from('bloc_terrain_validations').select('exercice_id').in('exercice_id', exIds).eq('semaine', semaine).eq('valide', true),
    ]) : [{ data: [] }, { data: [] }]
    const faits = new Set([...(series || []), ...(blocs || [])].map(r => r.exercice_id))
    const renseignees = {}
    seancesData.forEach(s => {
      const aCharge = s.exercices.some(ex => faits.has(ex.id))
      const aRpe = s.rpe_seances.some(r => r.semaine === semaine && r.rpe_reel != null)
      renseignees[s.id] = aCharge || aRpe
    })
    setSeancesRenseignees(renseignees)

    // Séances ponctuelles = événements 'client' qui ont des exercices liés
    // (le join !inner ne renvoie que ceux ayant au moins un exercice).
    const { data: libres } = await supabase
      .from('evenements')
      .select('*, seances_libres_exercices!inner(id)')
      .eq('client_id', prog.client_id)
      .eq('source', 'client')
      .order('date', { ascending: false })
      .limit(30)
    // Dédoublonnage (le join peut renvoyer une ligne par exercice)
    const uniqLibres = []
    const seen = new Set()
    for (const ev of (libres || [])) {
      if (seen.has(ev.id)) continue
      seen.add(ev.id)
      uniqLibres.push(ev)
    }
    setSeancesLibres(uniqLibres)

    // Vérif accès : membre d'un groupe ou case cochée par le coach.
    // On laisse la RLS restreindre groupe_membres au client courant
    // (policy: client_id = current_client_id()) → pas de dépendance à un ID.
    const [{ data: gm }, { data: cl }] = await Promise.all([
      supabase.from('groupe_membres').select('groupe_id').limit(1),
      supabase.from('clients').select('peut_creer_seances').eq('id', prog.client_id).maybeSingle(),
    ])
    setCanCreate((gm || []).length > 0 || (cl?.peut_creer_seances === true))

    setLoading(false)
  }

  async function supprimerSeanceLibre(evId) {
    await supabase.from('evenements').delete().eq('id', evId)
    setSeancesLibres(prev => prev.filter(e => e.id !== evId))
  }

  if (loading) return <PageLoading entete />

  if (!programme) return (
    <div style={styles.centered}>
      <p style={{ color: T.color.muted }}>Cycle introuvable.</p>
    </div>
  )

  const progression = seances.length > 0
    ? Math.round((Object.values(seancesRenseignees).filter(Boolean).length / seances.length) * 100)
    : 0

  return (
    <div style={styles.page}>
      {/* Header */}
      <EnTeteClient retour="/client/accueil" />

      <div style={styles.content}>
        {/* Titre programme */}
        <div>
          <h1 style={styles.title}>{programme.nom}</h1>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginTop: '0.5rem' }}>
            <span style={styles.meta}>{programme.semaines} semaines</span>
            {semaineActuelle && <span style={styles.badge}>Semaine {semaineActuelle} en cours</span>}
          </div>
        </div>

        {/* Barre de progression */}
        {seances.length > 0 && semaineActuelle && (
          <section style={T.card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: T.space.sm }}>
              <span style={T.label}>Progression semaine {semaineActuelle}</span>
              <span style={{ ...T.num, fontSize: T.size.xl, fontWeight: 700 }}>{progression} %</span>
            </div>
            <div style={styles.progressBar}>
              <div style={{ ...styles.progressFill, width: `${progression}%` }} />
            </div>
          </section>
        )}

        {/* Séances : musculation puis terrain, en deux parties quand il y a les deux.
            Le numéro du jour reste celui de l'ordre dans le cycle. */}
        {(() => {
          const numerotees = seances.map((seance, i) => ({ seance, jour: i + 1 }))
          const terrain = numerotees.filter(({ seance }) => seance.type === 'terrain')
          const groupes = terrain.length > 0 && terrain.length < seances.length
            ? [
                { titre: 'Musculation', icone: 'dumbbell', liste: numerotees.filter(({ seance }) => seance.type !== 'terrain') },
                { titre: 'Terrain', icone: 'terrain', liste: terrain },
              ]
            : [{ titre: 'Séances', liste: numerotees }]
          return groupes.map(g => (
            <section key={g.titre}>
              <div style={styles.sectionHeader}>
                <span style={{ display: 'flex', alignItems: 'center', gap: T.space.sm }}>
                  {g.icone && (
                    <span style={styles.groupeIcone}>
                      {g.icone === 'dumbbell' ? (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6.5 6.5v11M17.5 6.5v11M3 9.5v5M21 9.5v5M6.5 12h11" /></svg>
                      ) : (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="1.5" /><path d="M12 5v14" /><circle cx="12" cy="12" r="2.5" /></svg>
                      )}
                    </span>
                  )}
                  <h2 style={T.label}>{g.titre}</h2>
                </span>
                <span style={styles.sectionCount}>{g.liste.length} séance{g.liste.length > 1 ? 's' : ''}</span>
              </div>

              {g.liste.length === 0 ? (
                <div style={styles.emptyCard}>Aucune séance pour l'instant.</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: T.space.sm }}>
                  {g.liste.map(({ seance, jour }) => {
                    const renseignee = seancesRenseignees[seance.id]
                    return (
                      <button key={seance.id} onClick={() => navigate(`/client/seance/${seance.id}`)} style={styles.card}>
                        <span style={styles.jourBadge}>
                          <span style={styles.jourLabel}>Jour</span>
                          <span style={styles.jourNum}>{jour}</span>
                        </span>
                        <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                          <span style={styles.cardTitle}>{seance.nom}</span>
                          {semaineActuelle && (
                            <span style={{ ...styles.cardSub, color: renseignee ? T.color.success : T.color.warning }}>
                              <Icon name={renseignee ? 'check' : 'clock'} size={14} />
                              {renseignee ? 'Renseignée' : 'À compléter'}
                            </span>
                          )}
                        </span>
                        <Icon name="chevron-right" size={18} style={{ color: T.color.muted }} />
                      </button>
                    )
                  })}
                </div>
              )}
            </section>
          ))
        })()}

        {/* ── Séances ponctuelles ───────────────────────────────────────────── */}
        {(seancesLibres.length > 0 || canCreate) && (
          <section>
            {seancesLibres.length > 0 && (
              <>
                <div style={styles.sectionHeader}>
                  <h2 style={T.label}>Séances libres</h2>
                  <span style={styles.sectionCount}>{seancesLibres.length} séance{seancesLibres.length > 1 ? 's' : ''}</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: T.space.sm, marginBottom: T.space.sm }}>
                  {seancesLibres.map(ev => {
                    const d = new Date(ev.date + 'T12:00:00')
                    const monthLabel = d.toLocaleString('fr-FR', { month: 'short' }).replace('.', '')
                    const dayNum = d.getDate()
                    return (
                      <div key={ev.id} style={{ ...styles.card, cursor: 'default', padding: 0 }}>
                        <button onClick={() => navigate(`/client/seance-ponctuelle/${ev.id}`)} style={styles.libreMain}>
                          <span style={styles.jourBadge}>
                            <span style={styles.jourLabel}>{monthLabel}</span>
                            <span style={styles.jourNum}>{dayNum}</span>
                          </span>
                          <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                            <span style={styles.cardTitle}>{ev.titre}</span>
                            <span style={{ ...styles.cardSub, color: T.color.muted }}>Séance libre</span>
                          </span>
                          <Icon name="chevron-right" size={18} style={{ color: T.color.muted }} />
                        </button>
                        <button
                          onClick={() => supprimerSeanceLibre(ev.id)}
                          aria-label={`Supprimer la séance libre ${ev.titre}`}
                          style={styles.deleteBtn}
                        ><Icon name="trash" size={18} /></button>
                      </div>
                    )
                  })}
                </div>
              </>
            )}

            {canCreate && (
              <button
                onClick={() => navigate('/client/seance-ponctuelle/nouveau', { state: { clientId: programme.client_id } })}
                style={T.btnSecondary}
              >
                <Icon name="plus" size={18} /> Créer une séance
              </button>
            )}
          </section>
        )}

        {/* Bouton progression */}
        <button
          onClick={() => navigate('/client/progression')}
          style={{ ...T.btnPrimary, background: 'var(--chip-bg)', color: 'var(--chip-text)', marginTop: T.space.sm }}>
          <Icon name="trend" size={18} /> Voir ma progression
        </button>

      </div>
      <ClientBottomNav />
    </div>
  )
}

const styles = {
  page:        { minHeight: '100vh', background: T.color.page, fontFamily: T.font.body, color: T.color.ink, paddingBottom: 110 },
  centered:    { minHeight: '100vh', background: T.color.page, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: T.font.body },
  header:      { background: T.color.headerBg, padding: '0.6rem 1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'sticky', top: 0, zIndex: 40 },
  meta:        { color: T.color.muted, fontSize: T.size.md },
  backBtn:     { width: T.touch, height: T.touch, borderRadius: T.radius.control, background: 'rgb(255 255 255 / .09)', border: 'none', color: T.color.onDark, cursor: 'pointer', display: 'grid', placeItems: 'center', flexShrink: 0 },
  content:     { padding: T.space.lg, maxWidth: 480, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: T.space.lg },
  title:       { fontSize: '1.5rem', fontWeight: 800, color: T.color.ink, margin: 0 },
  badge:       { background: 'var(--chip-bg)', color: 'var(--chip-text)', padding: '3px 10px', borderRadius: T.radius.pill, fontSize: T.size.xs, fontWeight: 700 },
  progressBar: { height: 8, background: T.color.soft, borderRadius: T.radius.pill, overflow: 'hidden' },
  progressFill:{ height: '100%', background: 'var(--chip-bg)', borderRadius: T.radius.pill, transition: 'width 0.4s ease' },
  sectionHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: T.space.sm, padding: '0 4px' },
  groupeIcone: { width: 28, height: 28, borderRadius: 8, background: '#333333', color: '#e4f816', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  sectionCount:  { color: T.color.muted, fontSize: T.size.sm },
  emptyCard:   { ...T.card, textAlign: 'center', color: T.color.muted, fontSize: T.size.md },
  card:        { ...T.card, width: '100%', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: T.space.md, fontFamily: T.font.body, minHeight: 72 },
  libreMain:   { flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: T.space.md, padding: T.space.lg, background: 'none', border: 'none', cursor: 'pointer', fontFamily: T.font.body, color: T.color.ink },
  deleteBtn:   { width: T.touch, height: T.touch, marginRight: T.space.sm, display: 'grid', placeItems: 'center', background: 'none', border: 'none', color: T.color.muted, cursor: 'pointer', borderRadius: T.radius.control, flexShrink: 0 },
  jourBadge:   { background: T.color.soft, borderRadius: T.radius.control, width: 48, height: 48, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  jourLabel:   { fontSize: T.size.xs, fontWeight: 600, color: T.color.muted, lineHeight: 1.1 },
  jourNum:     { ...T.num, fontSize: T.size.xl, fontWeight: 700, color: T.color.ink, lineHeight: 1.1 },
  cardTitle:   { display: 'block', fontWeight: 600, fontSize: T.size.lg, color: T.color.ink, margin: '0 0 2px' },
  cardSub:     { display: 'flex', alignItems: 'center', gap: 4, fontSize: T.size.sm, fontWeight: 600, margin: 0 },
}
