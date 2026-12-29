import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { useNotifications } from '../hooks/useNotifications'
import { useAutoRefresh } from '../hooks/useAutoRefresh'
import FilNotifications, { LogoGroupe } from '../components/FilNotifications'
import AgendaSemaine, { LogoMini } from '../components/AgendaSemaine'
import SuiviClients, { ResumeEquipes } from '../components/SuiviClients'
import Icon from '../components/Icon'
import { confirmer, informer, prevenir } from '../components/Dialogue'
import { sendNotif } from '../notifs'
import { isoLocal, joursEntre } from '../utils/dates'
import { idsAvecProgrammePerso } from '../utils/programmePerso'
import { toutesLesLignes } from '../utils/toutesLesLignes'
import { bilanRempli, motifWellness, moyenneWellness, seulementRemplis } from '../utils/wellness'

// Tableau de bord coach, sur une seule page :
// - en haut, le résumé de la semaine (un clic sur un jour l'affiche à droite) ;
// - les notifications (regroupées), le jour choisi et « À traiter » ;
// - le suivi de la semaine des clients individuels et le résumé des équipes.

function getWeekBounds() {
  const today = new Date()
  const day = today.getDay()
  const monday = new Date(today)
  monday.setDate(today.getDate() - (day === 0 ? 6 : day - 1))
  monday.setHours(0, 0, 0, 0)
  const sunday = new Date(monday)
  sunday.setDate(monday.getDate() + 6)
  return { start: isoLocal(monday), end: isoLocal(sunday) }
}

export default function Dashboard() {
  const navigate = useNavigate()
  const { notifs, markRead, markAllRead, chargerPlus, toutCharge } = useNotifications()
  // Reste surligné tant que le coach n'a pas quitté cette page, même après
  // avoir cliqué dessus (marquer comme lu ne doit pas faire disparaître le
  // surlignage tout de suite — sinon on perd de vue ce qu'on vient de lire).
  const stillHighlighted = useRef(new Set()).current
  notifs.forEach(n => { if (!n.lu) stillHighlighted.add(n.id) })
  const [loading, setLoading]         = useState(true)
  const [clients, setClients]         = useState([])
  const [weekEvents, setWeekEvents]   = useState([])
  const [programmes, setProgrammes]   = useState([])
  const [groupes, setGroupes]         = useState([])
  const [membresGroupes, setMembresGroupes] = useState([]) // lignes groupe_membres (client_id, groupe_id)
  const [jour, setJour]               = useState(isoLocal()) // jour choisi dans le résumé de la semaine
  const [evtsSemaine, setEvtsSemaine] = useState([])
  const [etatSemaine, setEtatSemaine] = useState('chargement') // 'chargement' | 'ok' | 'erreur'
  const [relance, setRelance]         = useState(false)

  // Phase 3 : rafraîchit le tableau de bord si le SW détecte des données à jour
  useAutoRefresh(() => fetchAll())

  useEffect(() => {
    fetchAll()
    // Enregistrer l'ID du coach dans app_settings
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (user) {
        supabase.from('app_settings').upsert([{ key: 'coach_user_id', value: user.id }], { onConflict: 'key' })
      }
    })
    // Realtime : nouvelles entrées wellness
    const channel = supabase.channel('wellness-realtime')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'wellness' },
        payload => {
          const w = payload.new
          if (!bilanRempli(w)) return
          setClients(prev => prev.map(c => c.id !== w.client_id ? c : {
            ...c,
            derniere_activite: w.date > (c.derniere_activite || '') ? w.date : c.derniere_activite,
            wellness_today: w.date === isoLocal() ? w : c.wellness_today,
            wellness_week: [...(c.wellness_week || []).filter(x => x.date !== w.date), w],
          }))
        })
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function fetchAll() {
    const today = isoLocal()
    const { start, end } = getWeekBounds()

    const [
      { data: clientsData },
      { data: wData },
      { data: wLastData },
      { data: evts },
      { data: progsData },
      { data: groupesData },
      { data: membresData },
    ] = await Promise.all([
      supabase.from('clients').select('*').order('prenom'),
      supabase.from('wellness').select('*').gte('date', start).lte('date', end),
      // Dernier wellness rempli tous historiques confondus (pas juste cette semaine)
      toutesLesLignes(() => seulementRemplis(supabase.from('wellness').select('id, client_id, date')).order('date', { ascending: false }).order('id')),
      supabase.from('evenements').select('*, clients(prenom, nom)')
        .gte('date', start).lte('date', end).order('date', { ascending: true }),
      supabase.from('programmes').select('id, client_id, groupe_id, nom, semaines, date_debut'),
      supabase.from('groupes').select('*').order('created_at'),
      supabase.from('groupe_membres').select('client_id, groupe_id'),
    ])

    const lastWellnessMap = {}
    for (const w of (wLastData || [])) { if (!lastWellnessMap[w.client_id]) lastWellnessMap[w.client_id] = w.date }

    const withWellness = (clientsData || []).map(c => {
      const wWeek = (wData || []).filter(w => w.client_id === c.id && bilanRempli(w))
      const wToday = wWeek.find(w => w.date === today) || null
      return { ...c, wellness_today: wToday, wellness_week: wWeek, derniere_activite: lastWellnessMap[c.id] || null }
    })

    setClients(withWellness)
    setWeekEvents(evts || [])
    setProgrammes(progsData || [])
    setGroupes(groupesData || [])
    setMembresGroupes(membresData || [])
    setLoading(false)
  }

  async function marquerVu(clientId) {
    const { error } = await supabase.from('clients').update({ coach_notifie: true }).eq('id', clientId)
    if (error) { prevenir('Pas enregistré. Réessaie.'); return }
    setClients(prev => prev.map(c => c.id === clientId ? { ...c, coach_notifie: true } : c))
  }

  if (loading) return <div style={S.centered}><p style={{ color: '#6b7280' }}>Chargement...</p></div>

  // Exclure les clients inactifs de tous les calculs du dashboard
  const clientsActifs = clients.filter(c => c.actif !== false)

  // Alertes
  const wellnessAlertes = clientsActifs
    .map(c => ({ ...c, motif: motifWellness(c.wellness_today) }))
    .filter(c => c.motif)

  const todayDate = new Date(); todayDate.setHours(0,0,0,0)
  const expirations = clientsActifs.filter(c => {
    if (!c.date_fin) return false
    const fin = new Date(c.date_fin + 'T00:00:00')
    const days = joursEntre(todayDate, fin)
    return days >= 0 && days <= 7
  }).map(c => {
    const fin = new Date(c.date_fin + 'T00:00:00')
    return { ...c, daysLeft: joursEntre(todayDate, fin) }
  })

  // Programmes se terminant dans les 7 prochains jours (client actif uniquement)
  const progFinBientot = programmes.filter(p => {
    if (!p.date_debut) return false
    if (!clientsActifs.find(c => c.id === p.client_id)) return false
    const fin = new Date(p.date_debut + 'T00:00:00')
    fin.setDate(fin.getDate() + p.semaines * 7)
    const days = joursEntre(todayDate, fin)
    return days >= 0 && days <= 7
  }).map(p => {
    const fin = new Date(p.date_debut + 'T00:00:00')
    fin.setDate(fin.getDate() + p.semaines * 7)
    const daysLeft = joursEntre(todayDate, fin)
    const client = clientsActifs.find(c => c.id === p.client_id)
    return { ...p, daysLeft, clientNom: `${client.prenom} ${client.nom}`, clientId: p.client_id }
  })

  // Clients sans wellness depuis 3+ jours (actifs uniquement)
  const trois = new Date(todayDate); trois.setDate(trois.getDate() - 3)
  const troisStr = isoLocal(trois)
  const sansWellness = clientsActifs.filter(c => !c.derniere_activite || c.derniere_activite <= troisStr)

  // Le cycle d'une équipe se termine pour tous ses joueurs : une seule ligne
  const finsCycle = Object.values(progFinBientot.reduce((acc, p) => {
    const cle = p.groupe_id ? `${p.groupe_id}|${p.nom}|${p.daysLeft}` : p.id
    ;(acc[cle] ||= { ...p, joueurs: 0 }).joueurs++
    return acc
  }, {}))

  // Rappel envoyé aux clients qui ne remplissent plus leur bilan du matin
  async function relancerWellness() {
    const joignables = sansWellness.filter(c => c.user_id)
    const sansCompte = sansWellness.length - joignables.length
    if (!joignables.length) { prevenir('Aucun de ces clients n\u2019a encore de compte.'); return }
    if (!await confirmer(`Envoyer un rappel à ${joignables.length} personne${joignables.length > 1 ? 's' : ''} ?\n\n« Ton bilan du matin : pense à remplir ton wellness, ça prend 20 secondes. »\n\n${joignables.map(c => `${c.prenom} ${c.nom || ''}`.trim()).join(', ')}${sansCompte ? `\n\n${sansCompte} sans compte : pas de rappel possible.` : ''}`, { action: 'Envoyer' })) return
    setRelance(true)
    let ok = 0
    for (const c of joignables) {
      const r = await sendNotif(c.user_id, { titre: 'Ton bilan du matin', corps: 'Pense à remplir ton wellness, ça prend 20 secondes.', type: 'info', lien: '/client/accueil' })
      if (r.ok) ok++
    }
    setRelance(false)
    if (ok < joignables.length) prevenir(`${ok} rappel${ok > 1 ? 's' : ''} envoyé${ok > 1 ? 's' : ''} sur ${joignables.length}`)
    else informer(`${ok} rappel${ok > 1 ? 's' : ''} envoyé${ok > 1 ? 's' : ''}`)
  }

  const nouveaux = clientsActifs.filter(c => c.coach_notifie === false)
  const totalAlertes = wellnessAlertes.length + expirations.length + nouveaux.length + finsCycle.length

  // Équipe de chaque joueur de groupe : l'équipe plutôt que le sous-groupe
  // (Avants, 3/4…) ou le club, pour l'afficher à côté de son nom
  const parIdGroupe = Object.fromEntries(groupes.map(g => [g.id, g]))
  const equipeDe = {}
  const rang = g => g.type === 'equipe' ? 3 : g.type === 'sous_groupe' ? 2 : 1
  for (const m of membresGroupes) {
    let g = parIdGroupe[m.groupe_id]
    if (!g) continue
    if (g.type === 'sous_groupe' && parIdGroupe[g.parent_id]) g = parIdGroupe[g.parent_id]
    const actuel = equipeDe[m.client_id]
    if (!actuel || rang(g) > rang(actuel)) equipeDe[m.client_id] = g
  }
  const avecLogo = g => { while (g && !g.logo_url && g.parent_id && parIdGroupe[g.parent_id]) g = parIdGroupe[g.parent_id]; return g }
  // Logo du club (ou de l'équipe) devant le nom d'un joueur de groupe
  function logoMembre(clientId, size = 14) {
    const g = avecLogo(equipeDe[clientId])
    return g ? <LogoGroupe groupe={g} size={size} /> : null
  }

  // Clients individuels (pas membres d'un groupe, ou joueurs de groupe en favori / avec programme perso en cours, actifs)
  const progPerso = idsAvecProgrammePerso(programmes)
  const clientsIndividuels = clientsActifs.filter(c => !equipeDe[c.id] || c.favori || progPerso.has(c.id))

  // Résumé par équipe : effectif, wellness du jour, moyenne, wellness bas
  const parEquipe = {}
  clientsActifs.forEach(c => {
    const g = equipeDe[c.id]
    if (!g) return
    const e = parEquipe[g.id] ||= { id: g.id, nom: g.nom, couleur: g.couleur, logo: avecLogo(g)?.logo_url, effectif: 0, vals: [], bas: 0 }
    e.effectif++
    if (c.wellness_today) { const w = c.wellness_today; e.vals.push(moyenneWellness(w)); if (motifWellness(w)) e.bas++ }
  })
  const equipes = Object.values(parEquipe)
    .map(e => ({ ...e, wellness: e.vals.length, moyenne: e.vals.length ? e.vals.reduce((a, b) => a + b, 0) / e.vals.length : null }))
    .sort((a, b) => a.nom.localeCompare(b.nom))

  // Jour choisi dans le résumé de la semaine
  const evtsJour = evtsSemaine.filter(e => e.date === jour)
  const titreJour = new Date(jour + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })

  return (
    <div style={S.page}>
      {/* Adaptations mobile — aucune règle au-dessus de 820px */}
      <style>{`
        @media (max-width: 1100px){
          .dash-grille, .dash-haut{grid-template-columns:1fr !important;}
          .dash-actions{flex-direction:row !important;align-items:center !important;justify-content:flex-start !important;}
        }
      `}</style>

      <div style={S.haut} className="dash-haut">
        <AgendaSemaine jour={jour} setJour={setJour} setEvenements={setEvtsSemaine} setEtat={setEtatSemaine} />
        {/* Jour choisi dans le résumé de la semaine */}
        <div style={{ ...S.card, ...S.carteJour }}>
          <div style={S.cardHead}>
            <span style={S.sectionTitle}>{titreJour}</span>
            {evtsJour.length > 0 && <span style={{ ...S.pill, background: '#f3f4f6', color: '#374151' }}>{evtsJour.length}</span>}
          </div>
          <div style={S.zoneJour}><div style={S.listeJour}>
          {evtsJour.length === 0 ? (
            <p style={S.empty}>{etatSemaine === 'chargement' ? 'Chargement…' : etatSemaine === 'erreur' ? 'Impossible de charger la semaine.' : 'Rien de prévu ce jour-là.'}</p>
          ) : evtsJour.map(ev => (
            <div role="button" tabIndex={0} key={ev.id} onClick={() => navigate(ev.lien)} onKeyDown={e => e.key === 'Enter' && navigate(ev.lien)} style={S.miniRow}>
              <div style={S.miniIco}>
                {ev.groupe ? <LogoMini src={ev.logo} couleur={ev.couleur} size={18} /> : <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#374151' }}>{(ev.prenom || '?').charAt(0)}</span>}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={S.miniName}>{ev.titre}</p>
                <p style={S.miniSub}>{ev.qui}{ev.heure ? ` · ${ev.heure}` : ''}</p>
              </div>
              {ev.terminee && <span style={{ ...S.pill, background: '#f0fdf4', color: '#15803d' }}>Fait</span>}
              <span style={S.chevron}>›</span>
            </div>
          ))}
          </div></div>
        </div>
        <div style={S.actions} className="dash-actions">
          {totalAlertes > 0 && <span style={S.alertBadge}>{totalAlertes} à traiter</span>}
          <button style={S.btnPrimary} onClick={() => navigate('/nouveau-client')}>+ Nouveau client</button>
        </div>
      </div>

      <div style={S.grille} className="dash-grille">
        <FilNotifications
          notifs={notifs}
          estNonLue={n => stillHighlighted.has(n.id)}
          markRead={markRead}
          markAllRead={() => { stillHighlighted.clear(); markAllRead() }}
          onOuvrir={lien => navigate(lien)}
          clients={clients}
          groupes={groupes}
          equipeDe={equipeDe}
          chargerPlus={chargerPlus}
          peutChargerPlus={!toutCharge}
        />

        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', minWidth: 0 }}>
          <SuiviClients clients={clientsIndividuels} programmes={programmes} evenements={weekEvents} onClientChange={fetchAll} />

          <div style={S.grille3}>
          {/* Alertes — à traiter en priorité */}
          <div style={S.card}>
            <div style={S.cardHead}>
              <span style={S.sectionTitle}>À traiter</span>
              {totalAlertes > 0 && <span style={{ ...S.pill, background: '#fef2f2', color: '#b91c1c' }}>{totalAlertes}</span>}
            </div>
            {totalAlertes === 0 && <p style={S.empty}>Rien à traiter aujourd'hui.</p>}
            {wellnessAlertes.map(c => (
              <div key={'w' + c.id} style={{ ...S.miniRow, cursor: 'default' }}>
                <div style={{ ...S.miniAva, background: '#fef2f2', color: '#b91c1c' }}>{c.prenom?.[0]}{c.nom?.[0]}</div>
                <div style={{ flex: 1, minWidth: 0 }}><p style={S.miniName}>{logoMembre(c.id)}{c.prenom} {c.nom}</p><p style={S.miniSub}>{c.motif}</p></div>
                {c.user_id && <button style={S.miniBtnDark} onClick={() => navigate(`/messages?c=${c.user_id}`)}>Message</button>}
                <button style={S.miniBtn} onClick={() => navigate(`/client/${c.id}`)}>Voir</button>
              </div>
            ))}
            {expirations.map(c => (
              <div key={'e' + c.id} style={{ ...S.miniRow, cursor: 'default' }}>
                <div style={{ ...S.miniAva, background: '#fffbeb', color: '#92400e' }}>{c.prenom?.[0]}{c.nom?.[0]}</div>
                <div style={{ flex: 1, minWidth: 0 }}><p style={S.miniName}>{logoMembre(c.id)}{c.prenom} {c.nom}</p><p style={S.miniSub}>Abonnement expire {c.daysLeft === 0 ? "aujourd'hui" : `dans ${c.daysLeft} j`}</p></div>
                <button style={S.miniBtn} onClick={() => navigate(`/client/${c.id}`)}>Voir</button>
              </div>
            ))}
            {nouveaux.map(c => (
              <div key={'n' + c.id} style={{ ...S.miniRow, cursor: 'default' }}>
                <div style={{ ...S.miniAva, background: '#ede9fe', color: '#6d28d9' }}>{c.prenom?.[0]}{c.nom?.[0]}</div>
                <div style={{ flex: 1, minWidth: 0 }}><p style={S.miniName}>{logoMembre(c.id)}{c.prenom} {c.nom}</p><p style={S.miniSub}>Nouveau client</p></div>
                <button style={S.miniBtnDark} onClick={() => navigate(`/client/${c.id}`)}>Voir</button>
                <button style={S.miniBtn} onClick={() => marquerVu(c.id)}>Vu</button>
              </div>
            ))}
            {finsCycle.map(p => (
              <div role="button" tabIndex={0} key={'p' + p.id} onClick={() => navigate(p.joueurs > 1 ? `/groupe/${p.groupe_id}` : `/client/${p.clientId}`)} style={S.miniRow}>
                <div style={{ ...S.miniAva, background: '#e0f2fe', color: '#0284c7' }}><Icon name="clipboard" size={14} /></div>
                <div style={{ flex: 1, minWidth: 0 }}><p style={S.miniName}>{logoMembre(p.clientId)}{p.joueurs > 1 ? `${parIdGroupe[p.groupe_id]?.nom || 'Équipe'} · ${p.joueurs} joueurs` : p.clientNom}</p><p style={S.miniSub}>Cycle « {p.nom} » · {p.daysLeft === 0 ? "terminé aujourd'hui" : `fin dans ${p.daysLeft} j`}</p></div>
                <span style={S.chevron}>›</span>
              </div>
            ))}
            {sansWellness.length > 0 && (
              <div style={{ ...S.miniRow, cursor: 'default' }}>
                <div style={S.miniIco}><Icon name="bell" size={14} /></div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={S.miniName}>{sansWellness.length} sans wellness depuis 3 j ou plus</p>
                  <p style={S.miniSub}>{sansWellness.slice(0, 3).map(c => c.prenom).join(', ')}{sansWellness.length > 3 ? ` +${sansWellness.length - 3}` : ''}</p>
                </div>
                <button style={S.miniBtn} onClick={relancerWellness} disabled={relance}>{relance ? 'Envoi…' : 'Relancer'}</button>
              </div>
            )}
          </div>

          <ResumeEquipes equipes={equipes} />
          </div>
        </div>
      </div>
    </div>
  )
}

const S = {
  page:        { padding: '2rem', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  centered:    { minHeight: '60vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  haut:        { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(300px, 360px) auto', gap: '1rem', alignItems: 'start', marginBottom: '1rem' },
  // Taille fixe : hauteur de l'agenda de la semaine, seul le contenu défile
  carteJour:   { minWidth: 0, alignSelf: 'stretch', minHeight: 176, display: 'flex', flexDirection: 'column' },
  zoneJour:    { flex: 1, position: 'relative' },
  listeJour:   { position: 'absolute', inset: 0, overflowY: 'auto' },
  actions:     { display: 'flex', flexDirection: 'column', justifyContent: 'space-between', alignItems: 'flex-end', gap: '0.6rem', padding: '0.2rem 0' },
  grille:      { display: 'grid', gridTemplateColumns: 'minmax(340px, 1fr) minmax(0, 1.9fr)', gap: '1rem', alignItems: 'start' },
  grille3:     { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '1rem', alignItems: 'start' },
  card:        { background: '#fff', borderRadius: 16, boxShadow: '0 1px 4px rgba(0,0,0,0.06)', overflow: 'hidden', paddingBottom: '0.35rem' },
  cardHead:    { padding: '0.8rem 1rem 0.4rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' },
  empty:       { color: '#6b7280', fontSize: '0.82rem', padding: '0.5rem 1rem 0.9rem', margin: 0 },
  miniRow:     { display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.55rem 1rem', cursor: 'pointer', borderTop: '1px solid #f6f7f8' },
  miniIco:     { width: 28, height: 28, borderRadius: 7, background: '#f3f4f6', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.85rem', flexShrink: 0 },
  miniAva:     { width: 28, height: 28, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.75rem', fontWeight: '800', flexShrink: 0 },
  miniName:    { margin: 0, fontSize: '0.82rem', fontWeight: '700', color: '#333333', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  miniSub:     { margin: 0, fontSize: '0.75rem', color: '#6b7280', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  miniBtn:     { background: '#f3f4f6', color: '#374151', border: 'none', borderRadius: 7, padding: '0.3rem 0.6rem', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', flexShrink: 0 },
  miniBtnDark: { background: '#333333', color: '#e4f816', border: 'none', borderRadius: 7, padding: '0.3rem 0.6rem', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', flexShrink: 0 },
  pill:        { borderRadius: 999, fontSize: '0.75rem', fontWeight: '800', padding: '0.15rem 0.5rem', whiteSpace: 'nowrap', flexShrink: 0 },
  alertBadge:  { background: '#fef2f2', color: '#b91c1c', padding: '0.3rem 0.75rem', borderRadius: 999, fontSize: '0.78rem', fontWeight: '800', whiteSpace: 'nowrap' },
  btnPrimary:  { background: '#333333', color: '#e4f816', border: 'none', borderRadius: '10px', padding: '0.6rem 1rem', fontSize: '0.85rem', fontWeight: '700', cursor: 'pointer', whiteSpace: 'nowrap' },
  sectionTitle:{ fontSize: '0.75rem', fontWeight: '700', color: '#374151', textTransform: 'uppercase', letterSpacing: '0.08em', margin: 0 },
  chevron:     { color: '#6b7280', fontSize: '1.25rem' },
}
