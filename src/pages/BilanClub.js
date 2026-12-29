import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { chargerBilan, isoLocal, libelleJour, formatDuree } from '../utils/bilanClub'

// ── Bilan de période pour le staff d'un club ─────────────────────────────────
// Page de configuration (groupe + période) puis rendu "papier" : une page de
// synthèse, puis une page par semaine. Export PDF = impression du navigateur
// (vectoriel, gratuit) — la mise en page est donc pensée pour l'impression.

const fmt = v => v == null ? '—' : String(v).replace('.', ',')
const min = sec => sec ? `${Math.round(sec / 60)}'` : '—'

function periodeParDefaut() {
  const f = new Date()
  const d = new Date(f.getFullYear(), f.getMonth() - 1, 1)
  const fin = new Date(f.getFullYear(), f.getMonth(), 0)
  return { debut: isoLocal(d), fin: isoLocal(fin) }
}

export default function BilanClub() {
  const navigate = useNavigate()
  const [groupes, setGroupes] = useState([])
  const [groupeId, setGroupeId] = useState('')
  const [periode, setPeriode] = useState(periodeParDefaut)
  const [bilan, setBilan] = useState(null)
  const [pdfEnCours, setPdfEnCours] = useState(false)

  // Téléchargement direct du PDF (sans passer par la fenêtre d'impression du
  // navigateur, peu fiable pour enregistrer). Bibliothèque chargée à la demande.
  async function telechargerPdf() {
    const el = document.querySelector('.bilan-rapport')
    if (!el || pdfEnCours) return
    setPdfEnCours(true)
    el.classList.add('export-pdf')
    // Les graphiques SVG ont besoin d'une taille fixe pour être bien capturés
    const svgs = [...el.querySelectorAll('.chart svg')]
    svgs.forEach(sv => { const r = sv.getBoundingClientRect(); sv.setAttribute('width', r.width); sv.setAttribute('height', r.height) })
    try {
      const { default: html2pdf } = await import('html2pdf.js')
      await html2pdf().set({
        margin: [8, 0, 10, 0],
        filename: `Bilan ${bilan.identite.nom} ${bilan.debut} au ${bilan.fin}.pdf`,
        image: { type: 'jpeg', quality: 0.95 },
        html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
        jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
        pagebreak: { mode: ['css'], before: '.page ~ .page', avoid: ['.day', '.chart', 'tr', '.blkt', '.semaine-titre'] },
      }).from(el).save()
    } catch (e) {
      setErreur("Le PDF n'a pas pu être créé. Réessaie.")
    } finally {
      el.classList.remove('export-pdf')
      svgs.forEach(sv => { sv.removeAttribute('width'); sv.removeAttribute('height') })
      setPdfEnCours(false)
    }
  }
  const [chargement, setChargement] = useState(false)
  const [erreur, setErreur] = useState('')

  useEffect(() => {
    supabase.from('groupes').select('id, nom, type, parent_id').in('type', ['equipe', 'sous_groupe']).order('nom')
      .then(({ data }) => {
        setGroupes((data || []).filter(g => (g.type || 'equipe') === 'equipe'))
      })
  }, [])

  async function generer() {
    if (!groupeId) return
    if (!periode.debut || !periode.fin) { setErreur('Indique la date de début et la date de fin.'); return }
    if (periode.debut > periode.fin) { setErreur('La date de début doit précéder la date de fin.'); return }
    setErreur(''); setChargement(true); setBilan(null)
    try { setBilan(await chargerBilan({ groupeId, debut: periode.debut, fin: periode.fin })) }
    catch (e) { console.error('[BilanClub]', e); setErreur('Impossible de générer le bilan : ' + (e.message || e)) }
    setChargement(false)
  }

  return (
    <div className="bilan-racine" style={{ padding: '24px 16px' }}>
      <style>{CSS}</style>
      <div className="bilan-hors-page">
        <button onClick={() => navigate('/groupes')} style={S.retour}>Retour aux groupes</button>
        <h1 style={S.titre}>Bilan de période</h1>
        <p style={S.aide}>Génère un document pour le staff du club : une page de synthèse puis une page par semaine.</p>
        <div style={S.form}>
          <label style={S.champ}>
            <span style={S.lib}>Équipe</span>
            <select value={groupeId} onChange={e => setGroupeId(e.target.value)} style={S.input}>
              <option value="">Choisir…</option>
              {groupes.map(g => <option key={g.id} value={g.id}>{g.nom}</option>)}
            </select>
          </label>
          <label style={S.champ}>
            <span style={S.lib}>Du</span>
            <input type="date" value={periode.debut} onChange={e => setPeriode(p => ({ ...p, debut: e.target.value }))} style={S.input} />
          </label>
          <label style={S.champ}>
            <span style={S.lib}>Au</span>
            <input type="date" value={periode.fin} onChange={e => setPeriode(p => ({ ...p, fin: e.target.value }))} style={S.input} />
          </label>
          <button onClick={generer} disabled={!groupeId || chargement} style={{ ...S.btn, opacity: !groupeId || chargement ? .5 : 1 }}>
            {chargement ? 'Génération…' : 'Générer'}
          </button>
          {bilan && <button onClick={telechargerPdf} disabled={pdfEnCours} style={{ ...S.btnClair, opacity: pdfEnCours ? .5 : 1 }}>{pdfEnCours ? 'Création du PDF…' : 'Télécharger le PDF'}</button>}
        </div>
        {erreur && <p style={{ color: '#b42318', fontSize: 13 }}>{erreur}</p>}
      </div>
      {bilan && <Rapport b={bilan} />}
    </div>
  )
}

function Rapport({ b }) {
  const { identite: id, synthese: s, semaines } = b
  const periodeTxt = `${dateChiffres(b.debut)} – ${dateChiffres(b.fin)}`
  const style = { '--club': id.couleur, '--club2': id.couleur2 }
  const matchs = semaines.flatMap(w => w.matchs)

  return (
    <div className="bilan-rapport" style={style}>
      {/* Cadre d'impression : l'en-tête et le pied vides se répètent sur chaque
          page et servent de marges, car les marges de page sont à zéro pour
          que le navigateur n'imprime ni titre, ni date, ni adresse du site. */}
      <table className="cadre"><thead><tr><td className="cadre-td"><div className="esp-haut" /></td></tr></thead>
      <tfoot><tr><td className="cadre-td"><div className="esp-bas" /></td></tr></tfoot>
      <tbody><tr><td className="cadre-td">
      <section className="page synth">
        <Entete id={id} periodeTxt={periodeTxt} />
        <h2>Évolution sur la période</h2>
        <div className="two">
          <div className="chart">
            <h3>Joueurs présents en musculation</h3>
            <div style={{ height: 8 }} />
            <Barres semaines={semaines} couleur={id.couleur} />
          </div>
          <div className="chart">
            <h3>Intensité ressentie à l'entraînement et en match</h3>
            <div className="sub" style={{ fontSize: 11, margin: '1px 0 6px' }}>RPE moyen donné par les joueurs, sur 10</div>
            <Courbe points={s.courbeRpe} couleur={id.couleur} couleurMatch={id.couleur2} />
            <div className="legende"><span><i style={{ background: id.couleur }} />Entraînement</span><span><i style={{ background: id.couleur2 }} />Match</span></div>
          </div>
        </div>

        <h2>Résumé par semaine</h2>
        <div className="blk"><div className="blkt">Musculation</div>
          <table className="fx">
            <colgroup><col style={{ width: '34%' }} /><col style={{ width: '22%' }} /><col style={{ width: '44%' }} /></colgroup>
            <thead><tr><th>Semaine</th><th className="c">Séances</th><th className="c">Groupe</th></tr></thead>
            <tbody>{semaines.map(w => (
              <tr key={w.cle}><td>{w.libelle}</td><td className="c">{w.muscu.seances || '—'}</td><td className="c">{w.muscu.groupe || ''}</td></tr>
            ))}</tbody>
          </table>
        </div>
        <div className="blk t"><div className="blkt">Entraînements terrain</div>
          <table className="fx">
            <colgroup><col style={{ width: '34%' }} /><col style={{ width: '20%' }} /><col style={{ width: '20%' }} /><col style={{ width: '26%' }} /></colgroup>
            <thead><tr><th>Semaine</th><th className="c">Entraînements</th><th className="c">Temps de jeu</th><th className="c">RPE moyen</th></tr></thead>
            <tbody>{semaines.map(w => (
              <tr key={w.cle}><td>{w.libelle}</td><td className="c">{w.entrainements.nombre || '—'}</td>
                <td className="c">{min(w.entrainements.jeuSec)}</td>
                <td className="c">{fmt(w.entrainements.rpe)}{w.entrainements.rpe != null && w.entrainements.votes ? <span className="votes"> · {votes(w.entrainements.votes)}</span> : ''}</td></tr>
            ))}</tbody>
          </table>
        </div>
        {matchs.length > 0 && (
          <div className="blk m"><div className="blkt">Matchs</div>
            <table className="fx">
              <colgroup><col style={{ width: '24%' }} /><col style={{ width: '36%' }} /><col style={{ width: '20%' }} /><col style={{ width: '20%' }} /></colgroup>
              <thead><tr><th>Date</th><th>Adversaire</th><th className="c">Résultat</th><th className="c">RPE moyen</th></tr></thead>
              <tbody>{matchs.map(m => (
                <tr key={m.id}><td>{libelleJour(m.date)}</td><td>{nomMatch(m)}</td>
                  <td className="c">{m.score ? `${m.score.issue} ${m.score.pour}-${m.score.contre}` : '—'}</td>
                  <td className="c">{fmt(m.rpe)}{m.rpe != null && m.votes ? <span className="votes"> · {votes(m.votes)}</span> : ''}</td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>

      <section className="page suite">
        {semaines.filter(w => w.jours.length > 0).map(w => (
          <div className="semaine" key={w.cle}>
            <h2 className="semaine-titre">{w.libelle}</h2>
            {w.jours.flatMap(j => j.items.map((it, k) => <Jour key={j.date + k} it={it} b={b} />))}
          </div>
        ))}
        {semaines.every(w => w.jours.length === 0) && <p className="muted">Aucune activité enregistrée sur la période.</p>}
      </section>
      </td></tr></tbody></table>
      <div className="pied-fixe">Bilan {id.nom} · {periodeTxt}</div>
    </div>
  )
}

function nomMatch(m) {
  const lieu = m.domicile === true ? 'domicile' : m.domicile === false ? 'extérieur' : ''
  return [m.adversaire || m.titre || 'Match', lieu].filter(Boolean).join(' · ')
}

function dateChiffres(iso) { const [a, m, j] = iso.split('-'); return `${j}/${m}/${a}` }
const votes = n => `${n} vote${n > 1 ? 's' : ''}`

function Entete({ id, periodeTxt }) {
  return (
    <div className="head">
      <div className="who">
        {id.logo && <img loading="lazy" className="logo" src={id.logo} alt={`Logo ${id.nom}`} />}
        <div>
          <h1>Bilan {id.nom}</h1>
          <div className="sub">{periodeTxt}</div>
        </div>
      </div>
    </div>
  )
}

function Jour({ it, b }) {
  if (it.kind === 'muscu') {
    return (
      <div className="day mu">
        <div className="dayhead"><b>{libelleJour(it.date)}</b><span>Musculation{it.groupe ? ` · ${it.groupe}` : ''} · {it.nom}</span></div>
        <div className="sec"><div className="k">Séance</div><div>
          {it.exercices.length === 0 ? <span className="muted">Aucun exercice enregistré.</span> : (
            <table>
              <thead><tr><th>Exercice</th><th className="r">Séries × reps</th><th className="r">Tempo</th><th className="r">Récup.</th><th className="r">Intensité</th></tr></thead>
              <tbody>{it.exercices.map((x, i) => (
                <tr key={i}><td>{x.nom}</td><td className="r">{x.seriesReps}</td><td className="r">{x.tempo}</td><td className="r">{x.recup}</td><td className="r">{x.intensite}</td></tr>
              ))}</tbody>
            </table>
          )}
        </div></div>
        <div className="sec"><div className="k">Présence</div><div>
          {it.presents == null ? <span className="muted">Non renseignée</span> : <b>{it.presents} joueur{it.presents > 1 ? 's' : ''}</b>}
          {it.absents.length > 0 && <div className="muted">Absents : {it.absents.join(', ')}</div>}
        </div></div>
      </div>
    )
  }
  if (it.kind === 'match') {
    return (
      <div className="day ma">
        <div className="dayhead"><b>{libelleJour(it.date)}</b><span>Match · {nomMatch(it)}{it.score ? ` · ${it.score.issue} ${it.score.pour}-${it.score.contre}` : ''}</span></div>
        <div className="sec"><div className="k">Ressenti</div><div>
          {it.rpe == null ? <span className="muted">Aucun RPE renseigné.</span> : <>
            RPE moyen <b>{fmt(it.rpe)}</b> · {votes(it.votes)}{it.score ? ` · ${it.score.issue} ${it.score.pour}-${it.score.contre}` : ''}
            <div className="muted">Cardio {fmt(it.cardio)} · Jambes {fmt(it.jambes)} · Contact {fmt(it.contact)}</div>
          </>}
        </div></div>
      </div>
    )
  }
  const t = it.trame
  return (
    <div className="day en">
      <div className="dayhead"><b>{libelleJour(it.date)}</b><span>Entraînement{it.duree ? ` · ${it.duree} min` : ''}</span></div>
      <div className="sec"><div className="k">Déroulé</div><div>
        {it.documents.length > 0
          ? it.documents.map((u, i) => <img loading="lazy" key={i} className="docimg" src={u} alt="Déroulé de l'entraînement fourni par l'entraîneur" />)
          : t ? (
            <table>
              <thead><tr><th>Séquence</th><th className="r">Durée</th><th>Contenu</th></tr></thead>
              <tbody>{t.lignes.map((l, i) => (
                <tr key={i}><td>{l.nom}</td><td className="r">{l.duree ? formatDuree(l.duree).replace(/^(\d+)'00$/, "$1'") : '—'}</td><td>{l.contenu || ''}</td></tr>
              ))}</tbody>
            </table>
          ) : <span className="muted">Rien de renseigné</span>}
      </div></div>
      {!it.documents.length && t && t.oppositions.length > 0 && (
        <div className="sec"><div className="k">Opposition</div><div>
          <table className="opp fx">
            <colgroup><col style={{ width: '30%' }} /><col style={{ width: '18%' }} /><col style={{ width: '14%' }} /><col style={{ width: '19%' }} /><col style={{ width: '19%' }} /></colgroup>
            <thead><tr><th>Bloc</th><th>Séquences de jeu</th><th>Récup. entre séquences</th><th className="r">Temps de jeu</th><th className="r">Durée du bloc</th></tr></thead>
            <tbody>
              {t.oppositions.map(o => (
                <tr key={o.numero}>
                  <td><b>Bloc {o.numero}</b>{o.effectif ? ` · ${o.effectif}` : ''}{o.detail && <><br /><span className="muted">{o.detail}</span></>}</td>
                  <td>{o.sequences}</td><td>{o.recup}</td><td className="r">{formatDuree(o.jeuSec)}</td><td className="r">{formatDuree(o.totSec)}</td>
                </tr>
              ))}
              <tr className="tot"><td colSpan={3}>Total opposition</td><td className="r">{formatDuree(t.oppositions.reduce((a, o) => a + o.jeuSec, 0))}</td><td className="r">{formatDuree(t.totalOpposition)}</td></tr>
            </tbody>
          </table>
          <p className="foot-note">Temps de jeu = durée des séquences jouées, sans les récupérations.</p>
        </div></div>
      )}
      <div className="sec"><div className="k">Ressenti</div><div>
        {it.rpe == null ? <span className="muted">Aucun RPE renseigné.</span> : <>
          RPE moyen <b>{fmt(it.rpe)}</b> · {votes(it.votes)}
          <div className="muted">Cardio {fmt(it.cardio)} · Jambes {fmt(it.jambes)} · Contact {fmt(it.contact)}</div>
        </>}
      </div></div>
    </div>
  )
}

function Barres({ semaines, couleur }) {
  const donnees = semaines.map(w => ({ n: w.libelle.split(' · ')[0], v: w.muscu.presents }))
  // Échelle calée sur les valeurs (arrondie à 5 au-dessus), pour que les barres soient lisibles
  const max = Math.max(5, Math.ceil(Math.max(0, ...donnees.map(d => d.v || 0)) / 5) * 5)
  const Y = v => 104 - (v / max) * 90
  const ticks = [0, max / 2, max].map(Math.round)
  const pas = 266 / Math.max(1, donnees.length)
  const larg = Math.min(34, pas * .55)
  return (
    <svg viewBox="0 0 300 130" role="img" aria-label="Joueurs présents en musculation par semaine">
      <g strokeWidth="1">{ticks.map(t => <line key={t} x1="30" y1={Y(t)} x2="296" y2={Y(t)} stroke={t === 0 ? '#9a9a9a' : '#e3e3e1'} />)}</g>
      <g fontSize="9" fill="#6b6b6b" textAnchor="end">{ticks.map(t => <text key={t} x="24" y={Y(t) + 3}>{t}</text>)}</g>
      {donnees.map((d, i) => {
        const cx = 30 + pas * i + pas / 2
        return (
          <g key={i}>
            {d.v != null && <>
              <rect x={cx - larg / 2} y={Y(d.v)} width={larg} height={104 - Y(d.v)} fill={couleur} />
              <text x={cx} y={Y(d.v) - 4} fontSize="11" fill={couleur} textAnchor="middle" fontWeight="700">{Math.round(d.v)}</text>
            </>}
            <text x={cx} y="120" fontSize="9.5" fill="#555" textAnchor="middle">{d.n}</text>
          </g>
        )
      })}
    </svg>
  )
}

// Tous les entraînements et matchs de la période sur l'axe (date marquée) ;
// un point seulement quand il y a un RPE. Matchs dans une autre couleur.
function Courbe({ points, couleur, couleurMatch }) {
  if (points.length === 0) return <div className="muted" style={{ padding: '30px 0', textAlign: 'center' }}>Aucun entraînement ni match sur la période.</div>
  const H = 140
  const Y = v => 104 - (v - 1) * 10
  const pas = points.length > 1 ? 250 / (points.length - 1) : 0
  const X = i => points.length > 1 ? 40 + pas * i : 165
  const notes = points.map((p, i) => ({ ...p, x: X(i) })).filter(p => p.rpe != null)
  const poly = notes.map(p => `${p.x},${Y(p.rpe)}`).join(' ')
  const penche = points.length > 10
  const teinte = p => p.type === 'match' ? couleurMatch : couleur
  return (
    <svg viewBox={`0 0 300 ${H}`} role="img" aria-label="RPE moyen par entraînement et par match">
      <g strokeWidth="1">{[10, 7, 4, 1].map(v => <line key={v} x1="30" y1={Y(v)} x2="296" y2={Y(v)} stroke={v === 1 ? '#9a9a9a' : '#e3e3e1'} />)}</g>
      <g fontSize="9" fill="#6b6b6b" textAnchor="end">{[10, 7, 4, 1].map(v => <text key={v} x="24" y={Y(v) + 3}>{v}</text>)}</g>
      <g>{points.map((p, i) => <line key={i} x1={X(i)} y1={Y(10)} x2={X(i)} y2={Y(1) + 3} stroke={p.type === 'match' ? '#c9c9c6' : '#ececea'} strokeDasharray={p.type === 'match' ? '' : '2 2'} />)}</g>
      {notes.length > 1 && <polyline fill="none" stroke="#9a9a9a" strokeWidth="1.5" points={poly} />}
      {notes.map((p, i) => <circle key={i} cx={p.x} cy={Y(p.rpe)} r="3.4" fill={teinte(p)} />)}
      {points.length <= 16 && notes.map((p, i) => <text key={i} x={p.x} y={Y(p.rpe) - 6} fontSize="8" fill={teinte(p)} textAnchor="middle" fontWeight="700">{fmt(p.rpe)}</text>)}
      <g fontSize="8" textAnchor={penche ? 'end' : 'middle'}>{points.map((p, i) => {
        const [, m, j] = p.date.split('-')
        const y = Y(1) + 13
        return <text key={i} x={X(i)} y={y} fill={p.type === 'match' ? couleurMatch : '#555'} fontWeight={p.type === 'match' ? 700 : 400} transform={penche ? `rotate(-45 ${X(i)} ${y})` : undefined}>{`${j}/${m}`}</text>
      })}</g>
    </svg>
  )
}

const S = {
  retour: { background: 'none', border: 'none', color: '#6b7280', cursor: 'pointer', fontSize: 13, padding: 0, marginBottom: 10 },
  titre: { fontSize: 22, margin: '0 0 4px', color: '#1a1a1a' },
  aide: { fontSize: 13, color: '#6b7280', margin: '0 0 12px' },
  form: { display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', marginBottom: 12 },
  champ: { display: 'flex', flexDirection: 'column', gap: 4 },
  lib: { fontSize: 11, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '.05em' },
  input: { padding: '8px 10px', border: '1.5px solid #e5e7eb', borderRadius: 10, fontSize: 14, background: '#fff', minWidth: 150 },
  btn: { background: '#1a1a1a', color: '#e4f816', border: 'none', borderRadius: 10, padding: '10px 18px', fontSize: 14, fontWeight: 800, cursor: 'pointer' },
  btnClair: { background: '#fff', color: '#1a1a1a', border: '1.5px solid #1a1a1a', borderRadius: 10, padding: '10px 18px', fontSize: 14, fontWeight: 800, cursor: 'pointer' },
}

// Rendu papier : mêmes styles que la maquette validée. Tout est préfixé par
// .bilan-rapport pour ne pas déborder sur le reste de l'app.
const CSS = `
.bilan-rapport{--paper:#fff;--ink:#1b1b1b;--ink-2:#555;--ink-3:#6b6b6b;--line:#e3e3e1;--soft:#f6f6f4;color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;font-size:12.5px;line-height:1.5}
.bilan-rapport *{box-sizing:border-box}
.bilan-rapport .page{width:100%;max-width:794px;margin:0 auto 18px;background:var(--paper);padding:32px 40px 28px;box-shadow:0 1px 3px rgba(0,0,0,.12);position:relative}
.bilan-rapport .pied-fixe{display:none}
.bilan-rapport.export-pdf{width:794px;margin:0 auto}
.bilan-rapport.export-pdf .page{box-shadow:none;margin:0}
.bilan-rapport.export-pdf *{letter-spacing:0!important}
.bilan-rapport table.cadre,.bilan-rapport table.cadre>thead,.bilan-rapport table.cadre>tbody,.bilan-rapport table.cadre>tfoot,.bilan-rapport table.cadre>*>tr,.bilan-rapport td.cadre-td{display:block;padding:0;border:0;width:auto}
.bilan-rapport table.cadre>thead,.bilan-rapport table.cadre>tfoot{display:none}
.bilan-rapport .semaine-titre{margin:16px 0 8px;break-after:avoid;page-break-after:avoid}
.bilan-rapport .semaine:first-child .semaine-titre{margin-top:0}
.bilan-rapport h1{font-size:26px;line-height:1.1;margin:6px 0 3px;font-weight:700;letter-spacing:-.01em;color:var(--ink)}
.bilan-rapport h2{font-size:14px;margin:18px 0 8px;font-weight:700;color:var(--ink)}
.bilan-rapport h3{font-size:12px;margin:0;font-weight:700;color:var(--ink)}
.bilan-rapport .sub{color:var(--ink-2);font-size:13px}
.bilan-rapport .head{display:flex;align-items:center;margin-bottom:16px}
.bilan-rapport .who{display:flex;gap:16px;align-items:center}
.bilan-rapport .logo{width:54px;height:54px;flex-shrink:0;object-fit:contain}
.bilan-rapport .two{display:grid;grid-template-columns:1fr 1fr;gap:22px}
.bilan-rapport .chart{border:1px solid var(--line);border-radius:6px;padding:10px 12px}
.bilan-rapport .chart svg{display:block;width:100%;height:auto}
.bilan-rapport table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
.bilan-rapport th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-3);font-weight:600;text-align:left;padding:0 8px 7px 0}
.bilan-rapport th.r,.bilan-rapport td.r{text-align:right}
.bilan-rapport th.c,.bilan-rapport td.c{text-align:center;padding-right:0}
.bilan-rapport .votes{color:var(--ink-3);font-size:11px}
.bilan-rapport .legende{display:flex;gap:14px;margin-top:4px;font-size:11px;color:var(--ink-2)}
.bilan-rapport .legende i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:5px;vertical-align:0}
.bilan-rapport td{padding:5px 8px 5px 0;border-top:1px solid var(--line);vertical-align:top}
.bilan-rapport .blk{margin-bottom:16px}
.bilan-rapport .blk .blkt{font-size:13px;font-weight:700;margin-bottom:6px}
.bilan-rapport table.fx{table-layout:fixed}
.bilan-rapport table.opp td{vertical-align:middle}
.bilan-rapport tr.tot td{font-weight:700;border-top:1px solid var(--ink-3)}
.bilan-rapport .foot-note{font-size:11px;color:var(--ink-3);margin:6px 0 0}
.bilan-rapport .day{border:1px solid var(--line);border-radius:6px;margin-bottom:8px;overflow:hidden;break-inside:avoid;page-break-inside:avoid}
.bilan-rapport .dayhead{display:flex;justify-content:space-between;align-items:baseline;padding:6px 12px;background:var(--soft);border-bottom:1px solid var(--line)}
.bilan-rapport .dayhead b{font-size:12.5px}
.bilan-rapport .dayhead span{font-size:11px;color:var(--ink-2)}
.bilan-rapport .sec{display:grid;grid-template-columns:84px 1fr;gap:10px;padding:6px 12px;border-top:1px solid var(--line)}
.bilan-rapport .dayhead + .sec{border-top:none}
.bilan-rapport .sec .k{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-3);font-weight:600;padding-top:2px}
.bilan-rapport .muted{color:var(--ink-3)}
.bilan-rapport .docimg{display:block;width:100%;max-width:420px;border:1px solid var(--line);border-radius:4px;margin-bottom:6px}
@media print{
  @page{size:A4;margin:0}
  body *{visibility:hidden}
  .bilan-rapport,.bilan-rapport *{visibility:visible}
  .bilan-hors-page{display:none!important}
  .bilan-rapport{position:absolute;left:0;top:0;width:100%;padding:0 12mm;box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .bilan-rapport table.cadre{display:table;width:100%}
  .bilan-rapport table.cadre>thead{display:table-header-group}
  .bilan-rapport table.cadre>tfoot{display:table-footer-group}
  .bilan-rapport table.cadre>tbody{display:table-row-group}
  .bilan-rapport table.cadre>*>tr{display:table-row}
  .bilan-rapport td.cadre-td{display:table-cell}
  .bilan-rapport .esp-haut{height:12mm}
  .bilan-rapport .esp-bas{height:14mm}
  .bilan-rapport .page{box-shadow:none;margin:0;max-width:none;padding:0}
  .bilan-rapport .pied-fixe{display:block;position:fixed;left:0;right:0;bottom:5mm;right:12mm;left:12mm;font-size:10px;color:var(--ink-3);text-align:right}
}
`
