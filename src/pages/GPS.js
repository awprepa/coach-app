import { useEffect, useState } from 'react'
import * as XLSX from 'xlsx'
import { supabase } from '../supabase'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  LineChart, Line, ResponsiveContainer
} from 'recharts'
import { isoLocal, jourLocal } from '../utils/dates'
import Icon from '../components/Icon'
import { confirmer, informer, prevenir } from '../components/Dialogue'
import { ecrire, pasEnregistre } from '../utils/ecrire'
import { sansAccent } from '../utils/texte'

// ── MÉTRIQUES DISPONIBLES ──────────────────────────────────────────────────
const METRICS = [
  { key: 'distance',     label: 'Distance',        unit: 'm',     group: 'Volume',   def: true  },
  { key: 'duree',        label: 'Durée',            unit: '',      group: 'Volume',   def: true  },
  { key: 'm_min',        label: 'm/min',            unit: '',      group: 'Volume',   def: true  },
  { key: 'dist_marche',  label: 'Dist. marchée',    unit: 'm',     group: 'Volume',   def: false },
  { key: 'vmax',         label: 'Vmax',             unit: 'km/h',  group: 'Vitesse',  def: true  },
  { key: 'dpzv_158',     label: 'DPZV 15.8',        unit: 'm',     group: 'Vitesse',  def: true  },
  { key: 'dpzv_20',      label: 'DPZV 20',          unit: 'm',     group: 'Vitesse',  def: true  },
  { key: 'dist_v20',     label: 'Dist >20 km/h',    unit: 'm',     group: 'Vitesse',  def: false },
  { key: 'dist_v21',     label: 'Dist >21 km/h',    unit: 'm',     group: 'Vitesse',  def: false },
  { key: 'dist_v29',     label: 'Dist >29 km/h',    unit: 'm',     group: 'Vitesse',  def: false },
  { key: 'player_load',  label: 'Player Load',      unit: '',      group: 'Charge',   def: true  },
  { key: 'pl_min',       label: 'PL/min',           unit: '',      group: 'Charge',   def: false },
  { key: 'nb_acc_25',    label: 'Nb Acc >2,5',      unit: '',      group: 'Acc/Déc',  def: true  },
  { key: 'nb_dec_25',    label: 'Nb Déc >2,5',      unit: '',      group: 'Acc/Déc',  def: true  },
  { key: 'nb_acc_35',    label: 'Nb Acc >3,5',      unit: '',      group: 'Acc/Déc',  def: false },
  { key: 'dist_acc_25',  label: 'Dist Acc >2,5',    unit: 'm',     group: 'Acc/Déc',  def: false },
  { key: 'fc_max',       label: 'FC Max',           unit: 'bpm',   group: 'Cardio',   def: true  },
  { key: 'fc_moy',       label: 'FC Moy',           unit: 'bpm',   group: 'Cardio',   def: true  },
]

const GROUPS = ['Volume', 'Vitesse', 'Charge', 'Acc/Déc', 'Cardio']

// Colonnes Catapult → clés métriques
const COL_MAP = {
  'Player Name':                               '_joueur',
  'Period Name':                               '_periode_nom',
  'Period Number':                             '_periode_num',
  'Distance':                                  'distance',
  'D seance':                                  'duree',
  'm/min':                                     'm_min',
  'Distance marchée':                          'dist_marche',
  'VMax':                                      'vmax',
  'Total Player Load':                         'player_load',
  'Player Load Per Minute':                    'pl_min',
  'FC Max':                                    'fc_max',
  'FC Moy':                                    'fc_moy',
  'Nb Acc > 2,5':                              'nb_acc_25',
  'Nb Decel > 2,5':                            'nb_dec_25',
  'Nb Acc > 3,5':                              'nb_acc_35',
  'Distance Acc > 2,5':                        'dist_acc_25',
  'Distance accéleration > 2,5 m/s² (m)':     'dist_acc_25',
  'DPZV 15,8 | 40,0':                            'dpzv_158',
  'DPZV 20,0 | 29,0':                            'dpzv_20',
  'Distance > 20 km/h':                         'dist_v20',
  'Dist > 21 km/h + (m)':                       'dist_v21',
  'Distance > 29 km/h':                         'dist_v29',
}

// ── HELPERS ────────────────────────────────────────────────────────────────
function formatDuration(val) {
  if (!val && val !== 0) return '—'
  if (typeof val === 'string' && val.includes(':')) return val
  if (typeof val === 'number') {
    const t = Math.round(val * 86400)
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60
    return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`
  }
  return String(val)
}

// « 01:12:30 » → 72,5 minutes ; les autres mesures sont déjà des nombres
function valeurNum(ligne, cle) {
  const v = ligne?.[cle]
  if (cle !== 'duree') return typeof v === 'number' ? v : null
  const p = String(v || '').split(':').map(Number)
  if (p.length < 2 || p.some(Number.isNaN)) return null
  return round2(p[0] * 60 + p[1] + (p[2] || 0) / 60)
}
const uniteGraphe = m => m.key === 'duree' ? 'min' : m.unit
const dateFr = d => d ? jourLocal(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : ''

// Ligne « session entière » d'un joueur ; `doublon` : ligne écartée par le coach
const estTotal = l => l.periode_num === 0 && !l.doublon

function round2(v) { return typeof v === 'number' ? Math.round(v * 10) / 10 : v }

function parseSheet(ws) {
  const data = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true })
  if (!data || data.length < 2) return []
  const headers = data[0]
  const colIdx = {}
  headers.forEach((h, i) => { if (h && COL_MAP[h]) colIdx[COL_MAP[h]] = i })
  const rows = []
  for (let i = 1; i < data.length; i++) {
    const row = data[i]
    const joueur = colIdx['_joueur'] !== undefined ? row[colIdx['_joueur']] : null
    if (!joueur) continue
    const obj = { joueur }
    obj.periode_nom = colIdx['_periode_nom'] !== undefined ? String(row[colIdx['_periode_nom']] || '') : ''
    obj.periode_num = colIdx['_periode_num'] !== undefined ? Number(row[colIdx['_periode_num']] ?? 0) : 0
    METRICS.forEach(({ key }) => {
      if (colIdx[key] !== undefined) {
        let v = row[colIdx[key]]
        if (key === 'duree') v = formatDuration(v)
        else v = round2(v)
        obj[key] = (v === null || v === undefined) ? null : v
      }
    })
    rows.push(obj)
  }
  return rows
}

/**
 * Parsing de la convention de nommage GPS :
 * Format : s{semaine}-{sport}-{type}-{catégorie}-{DDMMYYYY}
 * Exemple : "s15-rugby-volume-u16-08042025"
 */
function parseGpsNom(nom) {
  if (!nom) return {}
  const m = nom.toLowerCase().match(/^s(\d+)-([a-z]+)-([a-z]+)-([a-z0-9]+)-(\d{2})(\d{2})(\d{4})$/)
  if (m) {
    const [, sem, sport, type, categorie, dd, mm, yyyy] = m
    return {
      semaine:   parseInt(sem, 10),
      sport:     sport.charAt(0).toUpperCase() + sport.slice(1),
      type:      type === 'vitesse' ? 'Vitesse' : type === 'volume' ? 'Volume' : type.charAt(0).toUpperCase() + type.slice(1),
      categorie: categorie.toUpperCase(),
      date:      `${yyyy}-${mm}-${dd}`,
    }
  }
  // Fallback : date en fin de nom
  const d = nom.match(/(\d{2})(\d{2})(\d{4})$/)
  if (d) {
    const type = nom.toLowerCase().includes('vitesse') ? 'Vitesse' : nom.toLowerCase().includes('volume') ? 'Volume' : ''
    return { date: `${d[3]}-${d[2]}-${d[1]}`, type }
  }
  return {}
}

function deriveSessionInfo(sheetName, fileName) {
  const nomFichier = (fileName || '').replace(/\.[^.]+$/, '')
  // Nom de l'onglet, sinon nom du fichier : l'un des deux contient souvent la date
  const nom = parseGpsNom(sheetName).date ? sheetName : nomFichier
  const parsed = parseGpsNom(nom)
  if (parsed.date) {
    return {
      nom,
      date:      parsed.date,
      type:      parsed.type || '',
      semaine:   parsed.semaine || null,
      sport:     parsed.sport  || null,
      categorie: parsed.categorie || null,
    }
  }
  return {
    date: isoLocal(), dateDevinee: true,
    type: '', nom: nomFichier,
    semaine: null, sport: null, categorie: null,
  }
}

async function parseFile(file) {
  const buf = await file.arrayBuffer()
  // Durées lues en nombres : converties en dates, elles perdaient 9 min 21 s
  // (heure de Paris de 1900)
  const wb = XLSX.read(buf, { type: 'array', cellDates: false })
  const sessions = []
  for (const sName of wb.SheetNames) {
    if (['TDB', 'BDD'].includes(sName)) continue
    const ws = wb.Sheets[sName]
    const lignes = parseSheet(ws)
    if (!lignes.length) continue
    const info = deriveSessionInfo(sName, file.name)
    sessions.push({ ...info, lignes })
  }
  // Single sheet or CSV
  if (!sessions.length) {
    const ws = wb.Sheets[wb.SheetNames[0]]
    const lignes = parseSheet(ws)
    if (lignes.length) {
      sessions.push({ ...deriveSessionInfo('', file.name), lignes })
    }
  }
  return sessions
}

const BAR_COLORS = ['#333333', '#0891b2', '#db2777', '#059669', '#ea580c', '#b45309', '#dc2626', '#6b7280']

// ── COMPOSANT PRINCIPAL ────────────────────────────────────────────────────
export default function GPS() {
  const [rapports, setRapports]         = useState([])
  const [selected, setSelected]         = useState(null)
  const [mode, setMode]                 = useState('tableau')      // tableau | graphiques | comparer
  const [showPeriodes, setShowPeriodes] = useState(false)
  const [visibleMetrics, setVisible]    = useState(() => METRICS.filter(m => m.def).map(m => m.key))
  const [showMetaCfg, setShowMetaCfg]   = useState(false)
  const [sortCol, setSortCol]           = useState(null)
  const [sortDir, setSortDir]           = useState('asc')
  const [chartMetric, setChartMetric]   = useState('distance')
  const [cmpSessions, setCmpSessions]   = useState([])
  const [cmpJoueurs, setCmpJoueurs]     = useState([])
  const [cmpMetric, setCmpMetric]       = useState('distance')
  const [cmpType, setCmpType]           = useState('bar')          // bar | line
  const [importing, setImporting]       = useState(false)
  const [preview, setPreview]           = useState(null)
  const [liens, setLiens]               = useState({})     // joueur non reconnu → client choisi
  const [clients, setClients]           = useState([])
  const [loading, setLoading]           = useState(true)
  // Filtres sidebar
  const [filterSemaine, setFilterSem]   = useState(null)
  const [filterSport, setFilterSport]   = useState(null)
  const [filterType, setFilterType]     = useState(null)
  const [filterCat, setFilterCat]       = useState(null)
  const [selectedJoueurs, setSelectedJ] = useState(new Set())
  const [dupeModal, setDupeModal]       = useState(null)   // { joueur, rows[] } en cours de résolution
  const [dupeQueue, setDupeQueue]       = useState([])     // liste des joueurs en doublon restants

  useEffect(() => {
    fetchAll()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  async function fetchAll() {
    setLoading(true)
    const [{ data: rpts, error }, { data: cls, error: e2 }] = await Promise.all([
      supabase.from('gps_rapports').select('id,nom,date,type,created_at,lignes').order('date', { ascending: false }),
      supabase.from('clients').select('id,prenom,nom').order('prenom'),
    ])
    if (error || e2) pasEnregistre(error || e2, "Les rapports n'ont pas pu être chargés.")
    setRapports(rpts || [])
    setClients(cls || [])
    setLoading(false)
  }

  // « DUPONT Jean », « Jean Dupont », noms et prénoms composés, accents
  function matchClient(joueur) {
    const j = sansAccent((joueur || '').trim().replace(/[\s-]+/g, ' '))
    if (!j) return null
    const net = t => sansAccent((t || '').trim().replace(/[\s-]+/g, ' '))
    return clients.find(c => [`${net(c.nom)} ${net(c.prenom)}`, `${net(c.prenom)} ${net(c.nom)}`].includes(j)) || null
  }

  async function handleFile(e) {
    const file = e.target.files[0]
    if (!file) return
    setImporting(true)
    try {
      const sessions = await parseFile(file)
      if (sessions.length) { setPreview(sessions); setLiens({}) }
      else prevenir('Fichier non reconnu.\n\nIl faut un export Catapult avec une colonne « Player Name ».')
    } catch (err) {
      prevenir(`Le fichier n'a pas pu être lu.\n\n${err.message}`)
    }
    setImporting(false)
    e.target.value = ''
  }

  const dejaImporte = s => rapports.some(r => r.nom === s.nom.trim() && r.date === s.date)

  async function sauvegarderPreview() {
    if (!preview?.length || importing) return
    if (preview.some(s => !s.nom.trim() || !s.date)) { prevenir('Il manque un nom ou une date.'); return }
    const doubles = preview.filter(dejaImporte)
    if (doubles.length && !await confirmer(`Importer une deuxième fois ?\n\n${doubles.map(s => `« ${s.nom} » du ${dateFr(s.date)}`).join(', ')} existe déjà dans tes rapports.`, { action: 'Importer quand même' })) return
    setImporting(true)
    const restantes = []
    let erreur = null
    for (const s of preview) {
      const lignes = s.lignes.map(l => ({ ...l, client_id: liens[l.joueur] || matchClient(l.joueur)?.id || null }))
      const { data, error } = await supabase.from('gps_rapports').insert({ nom: s.nom.trim(), date: s.date, type: s.type, lignes }).select().single()
      if (error || !data) { restantes.push(s); erreur = error }
      else setRapports(prev => [data, ...prev].sort((a, b) => (b.date || '').localeCompare(a.date || '')))
    }
    setImporting(false)
    // Ce qui n'est pas passé reste dans l'aperçu, prêt à être relancé
    setPreview(restantes.length ? restantes : null)
    if (restantes.length) pasEnregistre(erreur, `${restantes.length} session${restantes.length > 1 ? 's' : ''} non enregistrée${restantes.length > 1 ? 's' : ''}. Clique de nouveau sur Sauvegarder.`)
    else informer('Rapport GPS enregistré')
  }

  async function supprimerRapport(r) {
    if (!await confirmer(`Supprimer le rapport « ${r.nom} » ?\n\nLes joueurs concernés ne le verront plus dans leur suivi.`, { action: 'Supprimer', danger: true })) return
    if (!await ecrire(supabase.from('gps_rapports').delete().eq('id', r.id), "Le rapport n'a pas été supprimé.")) return
    setRapports(prev => prev.filter(x => x.id !== r.id))
    if (selected?.id === r.id) setSelected(null)
  }

  // Détection doublons quand session change
  useEffect(() => {
    if (!selected) return
    setSelectedJ(new Set())
    setDupeModal(null); setDupeQueue([])
    const totals = (selected.lignes || []).filter(estTotal)
    const grouped = {}
    totals.forEach(l => { grouped[l.joueur] = [...(grouped[l.joueur] || []), l] })
    const dupes = Object.entries(grouped).filter(([, rows]) => rows.length > 1).map(([joueur, rows]) => ({ joueur, rows }))
    if (dupes.length) {
      setDupeQueue(dupes.slice(1))
      setDupeModal(dupes[0])
    }
  }, [selected?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const doublonSuivant = () => { setDupeModal(dupeQueue[0] || null); setDupeQueue(q => q.slice(1)) }

  // Le choix est gardé dans le rapport : la question n'est posée qu'une fois
  async function resolveDupe(joueur, garde) {
    const nouvelles = selected.lignes.map(l => l.joueur === joueur && l.periode_num === 0 && l !== garde ? { ...l, doublon: true } : l)
    if (!await ecrire(supabase.from('gps_rapports').update({ lignes: nouvelles }).eq('id', selected.id), "Ton choix n'a pas été enregistré.")) return
    setSelected(s => ({ ...s, lignes: nouvelles }))
    setRapports(prev => prev.map(r => r.id === selected.id ? { ...r, lignes: nouvelles } : r))
    doublonSuivant()
  }

  // Lignes filtrées selon toggle total/périodes + résolution doublons
  const lignes = selected?.lignes || []
  const lignesFiltrees = lignes.filter(l => showPeriodes ? l.periode_num > 0 : estTotal(l))

  // Tri
  const lignesTri = [...lignesFiltrees].sort((a, b) => {
    if (!sortCol) return 0
    const va = valeurNum(a, sortCol) ?? -Infinity, vb = valeurNum(b, sortCol) ?? -Infinity
    return sortDir === 'asc' ? (va > vb ? 1 : -1) : (va < vb ? 1 : -1)
  })

  function toggleSort(col) {
    if (sortCol === col) setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    else { setSortCol(col); setSortDir('desc') }
  }

  // Joueurs uniques dans la session sélectionnée
  // Données graphiques session
  const chartData = lignesFiltrees
    .filter(l => valeurNum(l, chartMetric) != null && (!selectedJoueurs.size || selectedJoueurs.has(l.joueur)))
    .map(l => ({ name: l.joueur.split(' ')[0] + '\n' + l.joueur.split(' ').slice(1).join(' '), val: valeurNum(l, chartMetric), periode: l.periode_nom }))

  // ── Données comparaison ────────────────────────────────────────────────
  const cmpRapportsList = rapports.filter(r => r.id !== selected?.id)
  const allCmpJoueurs   = [...new Set(
    [selected, ...rapports.filter(r => cmpSessions.includes(r.id))]
      .filter(Boolean)
      .flatMap(r => (r.lignes || []).filter(estTotal).map(l => l.joueur))
  )]

  const cmpData = (() => {
    const sessions = [selected, ...rapports.filter(r => cmpSessions.includes(r.id))].filter(Boolean)
    const joueursToShow = cmpJoueurs.length ? cmpJoueurs : allCmpJoueurs.slice(0, 8)
    if (cmpType === 'bar') {
      return joueursToShow.map(j => {
        const obj = { name: j }
        sessions.forEach(s => {
          const l = (s.lignes || []).find(x => x.joueur === j && estTotal(x))
          obj[s.id] = valeurNum(l, cmpMetric)
        })
        return obj
      })
    } else {
      // Line: X = sessions, series = joueurs
      return sessions.map(s => {
        const obj = { name: s.nom.slice(0, 20) }
        joueursToShow.forEach(j => {
          const l = (s.lignes || []).find(x => x.joueur === j && estTotal(x))
          obj[j] = valeurNum(l, cmpMetric)
        })
        return obj
      })
    }
  })()

  const cmpSessionsList = [selected, ...rapports.filter(r => cmpSessions.includes(r.id))].filter(Boolean)

  const metricInfo = k => METRICS.find(m => m.key === k) || { label: k, unit: '' }

  // ── RENDU ──────────────────────────────────────────────────────────────
  return (
    <div style={S.page} className="gps-page">
      {/* Adaptations mobile — aucune règle au-dessus de 820px */}
      <style>{`
        @media (max-width: 820px){
          .gps-page{flex-direction:column !important;min-height:auto !important;padding:0 !important;}
          .gps-sidebar{width:100% !important;min-width:0 !important;border-right:none !important;}
          .gps-main{overflow:visible !important;}
        }
      `}</style>

      {/* ── SIDEBAR ── */}
      <div style={S.sidebar} className="gps-sidebar">
        <div style={S.sideHeader}>
          <span style={S.sideTitle}>Rapports GPS</span>
          <label style={S.uploadBtn}>
            {importing ? '…' : '+ Importer'}
            <input type="file" accept=".csv,.xlsx,.xlsm,.xls" onChange={handleFile} style={{ display: 'none' }} />
          </label>
        </div>

        {/* PREVIEW avant sauvegarde */}
        {preview && (
          <div style={S.previewBox}>
            <div style={S.previewTitle}>Aperçu : {preview.length} session{preview.length > 1 ? 's' : ''}</div>
            {preview.map((s, i) => {
              const maj = champs => setPreview(prev => prev.map((x, k) => k === i ? { ...x, ...champs } : x))
              return (
                <div key={i} style={S.previewRow}>
                  <input value={s.nom} onChange={e => maj({ nom: e.target.value })} aria-label="Nom de la session" style={S.previewInput} />
                  <input type="date" value={s.date} onChange={e => maj({ date: e.target.value })} aria-label="Date de la session" style={{ ...S.previewInput, marginTop: 4 }} />
                  <div style={{ color: '#d1d5db', fontSize: '0.75rem', marginTop: 4 }}>
                    {s.lignes.length} lignes{s.dateDevinee ? ' · vérifie la date, elle n’est pas dans le fichier' : ''}{dejaImporte(s) ? ' · déjà importée' : ''}
                  </div>
                </div>
              )
            })}
            {(() => {
              const inconnus = [...new Set(preview.flatMap(s => s.lignes.map(l => l.joueur)))].filter(j => !matchClient(j))
              if (!inconnus.length) return null
              return (
                <div style={{ maxHeight: 220, overflowY: 'auto' }}>
                  <div style={{ color: '#d1d5db', fontSize: '0.75rem', margin: '4px 0' }}>Joueurs non reconnus : choisis leur fiche pour qu’ils voient leurs données.</div>
                  {inconnus.map(j => (
                    <div key={j} style={{ marginBottom: 6 }}>
                      <div style={{ color: 'white', fontSize: '0.78rem', fontWeight: 600 }}>{j}</div>
                      <select value={liens[j] || ''} onChange={e => setLiens(v => ({ ...v, [j]: e.target.value }))} aria-label={`Fiche de ${j}`} style={S.previewInput}>
                        <option value="">Aucune fiche</option>
                        {clients.map(c => <option key={c.id} value={c.id}>{c.prenom} {c.nom}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
              )
            })()}
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
              <button onClick={sauvegarderPreview} disabled={importing} style={S.btnSave}>{importing ? 'Envoi…' : 'Sauvegarder'}</button>
              <button onClick={() => setPreview(null)} style={S.btnCancel}>Annuler</button>
            </div>
          </div>
        )}

        {loading ? <p style={{ ...S.dimText, color: '#d1d5db' }}>Chargement…</p> : null}

        {/* ── Filtres rapports ── */}
        {rapports.length > 0 && (() => {
          const allInfos  = rapports.map(r => parseGpsNom(r.nom))
          const semaines  = [...new Set(allInfos.map(i => i.semaine).filter(Boolean))].sort((a,b) => a-b)
          const sports    = [...new Set(allInfos.map(i => i.sport).filter(Boolean))].sort()
          const types     = [...new Set(allInfos.map(i => i.type).filter(Boolean))].sort()
          const cats      = [...new Set(allInfos.map(i => i.categorie).filter(Boolean))].sort()
          if (!semaines.length && !sports.length && !types.length && !cats.length) return null

          const Chip = ({ label, active, onClick }) => (
            <button onClick={onClick} style={{
              padding: '4px 10px', borderRadius: 20, border: 'none', cursor: 'pointer',
              fontSize: '0.75rem', fontWeight: 700, whiteSpace: 'nowrap',
              background: active ? '#e4f816' : 'rgba(255,255,255,0.1)',
              color: active ? '#1a1a1a' : '#d1d5db',
              transition: 'background 0.15s',
            }}>{label}</button>
          )

          const FilterRow = ({ label, children }) => (
            <div style={{ marginBottom: 8 }}>
              <p style={{ fontSize: '0.75rem', fontWeight: 700, color: '#d1d5db', textTransform: 'uppercase', letterSpacing: '0.06em', margin: '0 0 4px' }}>{label}</p>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>{children}</div>
            </div>
          )

          return (
            <div style={{ marginBottom: 12, padding: '10px 12px 8px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
              {semaines.length > 0 && (
                <FilterRow label="Semaine">
                  <Chip label="Toutes" active={!filterSemaine} onClick={() => setFilterSem(null)} />
                  {semaines.map(s => <Chip key={s} label={`S${s}`} active={filterSemaine === s} onClick={() => setFilterSem(filterSemaine === s ? null : s)} />)}
                </FilterRow>
              )}
              {sports.length > 0 && (
                <FilterRow label="Sport">
                  <Chip label="Tous" active={!filterSport} onClick={() => setFilterSport(null)} />
                  {sports.map(s => <Chip key={s} label={s} active={filterSport === s} onClick={() => setFilterSport(filterSport === s ? null : s)} />)}
                </FilterRow>
              )}
              {types.length > 0 && (
                <FilterRow label="Type">
                  <Chip label="Tous" active={!filterType} onClick={() => setFilterType(null)} />
                  {types.map(t => <Chip key={t} label={t} active={filterType === t} onClick={() => setFilterType(filterType === t ? null : t)} />)}
                </FilterRow>
              )}
              {cats.length > 0 && (
                <FilterRow label="Catégorie">
                  <Chip label="Toutes" active={!filterCat} onClick={() => setFilterCat(null)} />
                  {cats.map(c => <Chip key={c} label={c} active={filterCat === c} onClick={() => setFilterCat(filterCat === c ? null : c)} />)}
                </FilterRow>
              )}
            </div>
          )
        })()}

        <div style={S.sideList}>
          {rapports
            .filter(r => {
              const i = parseGpsNom(r.nom)
              if (filterSemaine && i.semaine !== filterSemaine) return false
              if (filterSport   && i.sport   !== filterSport)   return false
              if (filterType    && i.type    !== filterType)    return false
              if (filterCat     && i.categorie !== filterCat)   return false
              return true
            })
            .map(r => {
              const gpsInfo = parseGpsNom(r.nom)
              const nbJoueurs = r.lignes?.filter(estTotal).length || 0
              const dateStr = r.date ? new Date(r.date + 'T00:00:00').toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : ''
              return (
                <div role="button" tabIndex={0} key={r.id} onClick={() => { setSelected(r); setMode('tableau') }}
                  style={{ ...S.sideItem, ...(selected?.id === r.id ? S.sideItemActive : {}) }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 3 }}>
                    {gpsInfo.semaine && <span style={S.sideBadge}>S{gpsInfo.semaine}</span>}
                    {gpsInfo.sport   && <span style={{ ...S.sideBadge, background: '#e0f2fe', color: '#0369a1' }}>{gpsInfo.sport}</span>}
                    {gpsInfo.type    && <span style={{ ...S.sideBadge, background: '#f0fdf4', color: '#15803d' }}>{gpsInfo.type}</span>}
                    {gpsInfo.categorie && <span style={{ ...S.sideBadge, background: '#faf5ff', color: '#7c3aed' }}>{gpsInfo.categorie}</span>}
                  </div>
                  {!gpsInfo.semaine && <div style={S.sideItemName}>{r.nom}</div>}
                  <div style={S.sideItemMeta}>
                    {dateStr} · {nbJoueurs} joueur{nbJoueurs > 1 ? 's' : ''}
                  </div>
                  <button onClick={e => { e.stopPropagation(); supprimerRapport(r) }} style={S.deleteBtn} title="Supprimer le rapport" aria-label="Supprimer le rapport"><Icon name="trash" size={14} /></button>
                </div>
              )
            })
          }
          {!loading && !rapports.length && <p style={{ ...S.dimText, color: '#d1d5db' }}>Aucun rapport. Importe un fichier Catapult.</p>}
        </div>
      </div>

      {/* ── MAIN ── */}
      <div style={S.main} className="gps-main">
        {!selected ? (
          <div style={S.empty}>
            <div style={{ fontSize: '1.2rem', fontWeight: '700', color: '#374151' }}>Données GPS</div>
            <div style={{ color: '#6b7280', marginTop: '0.5rem' }}>Importe un rapport Catapult ou choisis une session</div>
          </div>
        ) : (
          <>
            {/* Header */}
            <div style={S.mainHeader}>
              <div>
                <div style={S.mainTitle}>{selected.nom}</div>
                <div style={S.mainMeta}>{dateFr(selected.date)}{selected.type ? ` · ${selected.type}` : ''}</div>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
                {/* Toggle total / périodes */}
                <div style={S.toggle}>
                  <button onClick={() => setShowPeriodes(false)} style={{ ...S.toggleBtn, ...(showPeriodes ? {} : S.toggleActive) }}>Session</button>
                  <button onClick={() => setShowPeriodes(true)}  style={{ ...S.toggleBtn, ...(showPeriodes ? S.toggleActive : {}) }}>Périodes</button>
                </div>
                <button onClick={() => setShowMetaCfg(v => !v)} style={S.cfgBtn}>Métriques</button>
              </div>
            </div>

            {/* Config métriques */}
            {showMetaCfg && (
              <div style={S.metaCfg}>
                {GROUPS.map(g => (
                  <div key={g} style={{ marginBottom: '0.75rem' }}>
                    <div style={S.metaGroup}>{g}</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', marginTop: '0.3rem' }}>
                      {METRICS.filter(m => m.group === g).map(m => (
                        <label key={m.key} style={{ ...S.metaChip, ...(visibleMetrics.includes(m.key) ? S.metaChipOn : {}) }}>
                          <input type="checkbox" checked={visibleMetrics.includes(m.key)}
                            onChange={e => setVisible(v => e.target.checked ? [...v, m.key] : v.filter(k => k !== m.key))}
                            style={{ display: 'none' }} />
                          {m.label}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Tabs */}
            <div style={S.tabs}>
              {['tableau', 'graphiques', 'comparer'].map(t => (
                <button key={t} onClick={() => setMode(t)}
                  style={{ ...S.tab, ...(mode === t ? S.tabActive : {}) }}>
                  {t.charAt(0).toUpperCase() + t.slice(1)}
                </button>
              ))}
            </div>

            {/* ── MODAL DOUBLON ── */}
            {dupeModal && (
              <div style={S.modalOverlay}>
                <div style={S.modalBox}>
                  <div style={S.modalTitle}>{dupeModal.joueur} apparaît deux fois</div>
                  <p style={{ color: '#6b7280', fontSize: '0.85rem', margin: '0 0 1rem' }}>
                    {dupeModal.rows.length} lignes pour ce joueur dans la session. Laquelle garder ?
                  </p>
                  {dupeModal.rows.map((row, idx) => (
                    <button key={idx} onClick={() => resolveDupe(dupeModal.joueur, row)} style={S.dupeRow}>
                      <span style={S.dupeBadge}>{row.periode_nom || `Ligne ${idx + 1}`}</span>
                      <span style={{ color: '#374151', fontSize: '0.82rem' }}>
                        {row.distance != null && `${row.distance}m`}
                        {row.m_min != null && ` · ${row.m_min}m/min`}
                        {row.vmax != null && ` · Vmax ${row.vmax}km/h`}
                        {row.duree && ` · ${row.duree}`}
                      </span>
                    </button>
                  ))}
                  <button onClick={doublonSuivant} style={{ ...S.selBtnSecondary, minHeight: 40 }}>Décider plus tard</button>
                </div>
              </div>
            )}

            {/* ── TABLEAU ── */}
            {mode === 'tableau' && (
              <div style={S.tableWrap}>
                {/* Barre de sélection */}
                {selectedJoueurs.size > 0 && (
                  <div style={S.selBar}>
                    <span style={{ fontWeight: '700', color: '#333333' }}>{selectedJoueurs.size} joueur{selectedJoueurs.size > 1 ? 's' : ''} sélectionné{selectedJoueurs.size > 1 ? 's' : ''}</span>
                    <button onClick={() => { setCmpJoueurs([...selectedJoueurs]); setMode('comparer') }} style={S.selBtn}>Comparer</button>
                    <button onClick={() => { setMode('graphiques') }} style={S.selBtnSecondary}>Graphique</button>
                    <button onClick={() => setSelectedJ(new Set())} style={{ ...S.selBtnSecondary, marginLeft: 'auto' }}>Désélectionner</button>
                  </div>
                )}
                <table style={S.table}>
                  <thead>
                    <tr>
                      <th style={{ ...S.th, width: '36px', textAlign: 'center', paddingRight: 0 }}>
                        <input type="checkbox"
                          checked={lignesTri.length > 0 && lignesTri.every(l => selectedJoueurs.has(l.joueur))}
                          onChange={e => {
                            if (e.target.checked) setSelectedJ(new Set(lignesTri.map(l => l.joueur)))
                            else setSelectedJ(new Set())
                          }} />
                      </th>
                      <th style={{ ...S.th, ...S.thSticky }}>Joueur</th>
                      {showPeriodes && <th style={S.th}>Période</th>}
                      {visibleMetrics.map(k => {
                        const m = metricInfo(k)
                        return (
                          <th key={k} style={{ ...S.th, cursor: 'pointer' }} onClick={() => toggleSort(k)}>
                            {m.label}{m.unit ? ` (${m.unit})` : ''}
                            {sortCol === k ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {lignesTri.map((l, i) => {
                      const client = l.client_id || matchClient(l.joueur)
                      const isSelected = selectedJoueurs.has(l.joueur)
                      const rowBg = isSelected ? '#fffef0' : (i % 2 === 0 ? 'white' : '#f9fafb')
                      return (
                        <tr key={i} style={{ background: rowBg }}>
                          <td style={{ ...S.td, textAlign: 'center', paddingRight: 0 }}>
                            <input type="checkbox" checked={isSelected}
                              onChange={e => {
                                const next = new Set(selectedJoueurs)
                                if (e.target.checked) next.add(l.joueur); else next.delete(l.joueur)
                                setSelectedJ(next)
                              }} />
                          </td>
                          <td style={{ ...S.td, ...S.tdSticky, fontWeight: '600', background: rowBg }}>
                            {l.joueur}
                            {client && <span style={S.clientBadge} title="Relié à une fiche client"><Icon name="check" size={12} /></span>}
                          </td>
                          {showPeriodes && <td style={S.td}>{l.periode_nom}</td>}
                          {visibleMetrics.map(k => (
                            <td key={k} style={{ ...S.td, textAlign: 'right' }}>
                              {l[k] != null ? (typeof l[k] === 'number' ? l[k].toLocaleString('fr-FR') : l[k]) : <span style={{ color: '#6b7280' }}>—</span>}
                            </td>
                          ))}
                        </tr>
                      )
                    })}
                    {/* Ligne moyenne */}
                    {!showPeriodes && (
                      <tr style={{ background: '#333333', fontWeight: '700' }}>
                        <td style={{ ...S.td, background: '#333333' }} />
                        <td style={{ ...S.td, ...S.tdSticky, color: '#e4f816', background: '#333333', borderRight: '2px solid #374151' }}>MOYENNE</td>
                        {visibleMetrics.map(k => {
                          const vals = lignesFiltrees.map(l => valeurNum(l, k)).filter(v => v != null)
                          const avg = vals.length ? round2(vals.reduce((a, b) => a + b, 0) / vals.length) : null
                          return <td key={k} style={{ ...S.td, textAlign: 'right', color: '#e4f816' }}>{avg == null ? '—' : k === 'duree' ? formatDuration(avg / 1440) : avg.toLocaleString('fr-FR')}</td>
                        })}
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {/* ── GRAPHIQUES ── */}
            {mode === 'graphiques' && (
              <div style={S.chartSection}>
                <div style={S.chartToolbar}>
                  <span style={S.dimText}>Métrique :</span>
                  <select value={chartMetric} onChange={e => setChartMetric(e.target.value)} style={S.select}>
                    {METRICS.map(m => <option key={m.key} value={m.key}>{m.label}{uniteGraphe(m) ? ` (${uniteGraphe(m)})` : ''}</option>)}
                  </select>
                  {selectedJoueurs.size > 0 && <button onClick={() => setSelectedJ(new Set())} style={S.selBtnSecondary}>{selectedJoueurs.size} joueur{selectedJoueurs.size > 1 ? 's' : ''} · voir toute l’équipe</button>}
                </div>
                <ResponsiveContainer width="100%" height={340}>
                  <BarChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 60 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                    <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#374151' }} angle={-35} textAnchor="end" interval={0} />
                    <YAxis tick={{ fontSize: 12, fill: '#6b7280' }} />
                    <Tooltip formatter={(v) => [v, metricInfo(chartMetric).label]} />
                    <Bar dataKey="val" fill="#333333" radius={[4, 4, 0, 0]} name={metricInfo(chartMetric).label} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            {/* ── COMPARER ── */}
            {mode === 'comparer' && (
              <div style={S.cmpSection}>
                <div style={S.cmpConfig}>
                  {/* Sessions à comparer */}
                  <div style={S.cmpBlock}>
                    <div style={S.cmpBlockTitle}>Sessions à comparer</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                      <span style={S.cmpFixed}>{selected.nom} (actuelle)</span>
                      {cmpRapportsList.map(r => (
                        <label key={r.id} style={{ ...S.metaChip, ...(cmpSessions.includes(r.id) ? S.metaChipOn : {}) }}>
                          <input type="checkbox" checked={cmpSessions.includes(r.id)}
                            onChange={e => setCmpSessions(v => e.target.checked ? [...v, r.id] : v.filter(x => x !== r.id))}
                            style={{ display: 'none' }} />
                          {r.nom}
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Joueurs */}
                  <div style={S.cmpBlock}>
                    <div style={S.cmpBlockTitle}>Joueurs <span style={S.dimText}>(vide = tous)</span></div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                      {allCmpJoueurs.map(j => (
                        <label key={j} style={{ ...S.metaChip, ...(cmpJoueurs.includes(j) ? S.metaChipOn : {}) }}>
                          <input type="checkbox" checked={cmpJoueurs.includes(j)}
                            onChange={e => setCmpJoueurs(v => e.target.checked ? [...v, j] : v.filter(x => x !== j))}
                            style={{ display: 'none' }} />
                          {j}
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Métrique + type */}
                  <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
                    <div style={S.cmpBlock}>
                      <div style={S.cmpBlockTitle}>Métrique</div>
                      <select value={cmpMetric} onChange={e => setCmpMetric(e.target.value)} style={S.select}>
                        {METRICS.map(m => <option key={m.key} value={m.key}>{m.label}{uniteGraphe(m) ? ` (${uniteGraphe(m)})` : ''}</option>)}
                      </select>
                    </div>
                    <div style={S.cmpBlock}>
                      <div style={S.cmpBlockTitle}>Type</div>
                      <div style={S.toggle}>
                        <button onClick={() => setCmpType('bar')}  style={{ ...S.toggleBtn, ...(cmpType === 'bar'  ? S.toggleActive : {}) }}>Barres</button>
                        <button onClick={() => setCmpType('line')} style={{ ...S.toggleBtn, ...(cmpType === 'line' ? S.toggleActive : {}) }}>Courbes</button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Graphique comparaison */}
                <ResponsiveContainer width="100%" height={360}>
                  {cmpType === 'bar' ? (
                    <BarChart data={cmpData} margin={{ top: 10, right: 20, left: 0, bottom: 40 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                      <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#374151' }} angle={-20} textAnchor="end" interval={0} />
                      <YAxis tick={{ fontSize: 12, fill: '#6b7280' }} />
                      <Tooltip />
                      <Legend />
                      {cmpSessionsList.map((s, i) => (
                        <Bar key={s.id} dataKey={s.id} name={s.nom} fill={BAR_COLORS[i % BAR_COLORS.length]} radius={[3, 3, 0, 0]} />
                      ))}
                    </BarChart>
                  ) : (
                    <LineChart data={cmpData} margin={{ top: 10, right: 20, left: 0, bottom: 40 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" />
                      <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#374151' }} angle={-20} textAnchor="end" interval={0} />
                      <YAxis tick={{ fontSize: 12, fill: '#6b7280' }} />
                      <Tooltip />
                      <Legend />
                      {(cmpJoueurs.length ? cmpJoueurs : allCmpJoueurs.slice(0, 8)).map((j, i) => (
                        <Line key={j} type="monotone" dataKey={j}
                          stroke={BAR_COLORS[i % BAR_COLORS.length]} strokeWidth={2}
                          dot={{ r: 4 }} connectNulls />
                      ))}
                    </LineChart>
                  )}
                </ResponsiveContainer>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

// ── STYLES ─────────────────────────────────────────────────────────────────
const S = {
  page:          { display: 'flex', minHeight: '100vh', background: '#efefef', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' },
  sidebar:       { width: '280px', minWidth: '280px', background: '#333333', display: 'flex', flexDirection: 'column', borderRight: '1px solid #1f2937' },
  sideHeader:    { padding: '1.25rem 1rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #1f2937' },
  sideTitle:     { color: 'white', fontWeight: '800', fontSize: '0.95rem' },
  uploadBtn:     { background: '#e4f816', color: '#333333', border: 'none', borderRadius: '8px', padding: '0.4rem 0.8rem', fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer' },
  sideList:      { flex: 1, overflowY: 'auto', padding: '0.5rem' },
  sideItem:      { padding: '0.75rem 0.85rem', borderRadius: '10px', marginBottom: '0.25rem', cursor: 'pointer', position: 'relative', transition: 'background 0.15s' },
  sideItemActive:{ background: 'rgba(228,248,22,0.1)', border: '1px solid rgba(228,248,22,0.3)' },
  sideItemName:  { color: 'white', fontWeight: '700', fontSize: '0.82rem', marginBottom: '0.2rem', paddingRight: '1.5rem' },
  sideItemMeta:  { color: '#d1d5db', fontSize: '0.75rem' },
  sideBadge:     { fontSize: '0.75rem', fontWeight: '700', padding: '2px 7px', borderRadius: 20, background: '#374151', color: '#e4f816' },
  deleteBtn:     { position: 'absolute', top: '0.5rem', right: '0.5rem', background: 'transparent', border: 'none', color: '#d1d5db', fontSize: '0.75rem', cursor: 'pointer', padding: 8, borderRadius: '4px' },
  previewBox:    { margin: '0.75rem', background: '#1f2937', borderRadius: '10px', padding: '0.9rem' },
  previewTitle:  { color: '#e4f816', fontWeight: '700', fontSize: '0.8rem', marginBottom: '0.5rem' },
  previewInput:  { width: '100%', boxSizing: 'border-box', padding: '0.35rem 0.5rem', borderRadius: 6, border: '1px solid #4b5563', background: 'white', color: '#333333', fontSize: '0.8rem' },
  previewRow:    { marginBottom: '0.4rem', paddingBottom: '0.4rem', borderBottom: '1px solid #374151' },
  btnSave:       { flex: 1, background: '#e4f816', color: '#333333', border: 'none', borderRadius: '7px', padding: '0.4rem', fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer' },
  btnCancel:     { flex: 1, background: '#374151', color: 'white', border: 'none', borderRadius: '7px', padding: '0.4rem', fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer' },
  dimText:       { color: '#6b7280', fontSize: '0.8rem', padding: '1rem', textAlign: 'center' },
  main:          { flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  empty:         { flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#6b7280' },
  mainHeader:    { background: 'linear-gradient(135deg,#333333,#1f2937)', padding: '1.25rem 1.5rem', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' },
  mainTitle:     { color: 'white', fontWeight: '800', fontSize: '1.1rem', marginBottom: '0.2rem' },
  mainMeta:      { color: '#d1d5db', fontSize: '0.8rem' },
  toggle:        { display: 'flex', background: 'rgba(255,255,255,0.07)', borderRadius: '8px', padding: '3px' },
  toggleBtn:     { background: 'transparent', border: 'none', color: 'rgba(255,255,255,0.8)', padding: '0.3rem 0.8rem', borderRadius: '6px', fontWeight: '600', fontSize: '0.8rem', cursor: 'pointer' },
  toggleActive:  { background: '#e4f816', color: '#333333' },
  cfgBtn:        { background: 'rgba(255,255,255,0.1)', border: 'none', color: 'white', borderRadius: '8px', padding: '0.4rem 0.9rem', fontWeight: '600', fontSize: '0.8rem', cursor: 'pointer' },
  metaCfg:       { background: 'white', borderBottom: '1px solid #e5e7eb', padding: '1rem 1.5rem' },
  metaGroup:     { fontSize: '0.75rem', fontWeight: '700', color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.08em' },
  metaChip:      { display: 'inline-block', padding: '0.25rem 0.65rem', borderRadius: '999px', border: '1.5px solid #e5e7eb', fontSize: '0.78rem', fontWeight: '600', color: '#374151', cursor: 'pointer', userSelect: 'none' },
  metaChipOn:    { background: '#333333', color: '#e4f816', borderColor: '#333333' },
  tabs:          { display: 'flex', background: 'white', borderBottom: '1px solid #e5e7eb', padding: '0 1.5rem' },
  tab:           { background: 'transparent', border: 'none', borderBottom: '2.5px solid transparent', color: '#6b7280', fontWeight: '600', fontSize: '0.875rem', padding: '0.85rem 1rem', cursor: 'pointer' },
  tabActive:     { color: '#333333', borderBottomColor: '#e4f816' },
  tableWrap:     { flex: 1, overflow: 'auto', padding: '1rem 1.5rem' },
  table:         { width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.85rem' },
  th:            { background: '#f9fafb', padding: '0.6rem 0.75rem', textAlign: 'left', fontWeight: '700', fontSize: '0.75rem', color: '#374151', borderBottom: '2px solid #e5e7eb', borderRight: '1px solid #e5e7eb', whiteSpace: 'nowrap' },
  thSticky:      { position: 'sticky', left: 0, zIndex: 2, background: '#f9fafb', minWidth: '160px', borderRight: '2px solid #e5e7eb' },
  td:            { padding: '0.55rem 0.75rem', borderBottom: '1px solid #f3f4f6', borderRight: '1px solid #f3f4f6', color: '#333333', whiteSpace: 'nowrap' },
  tdSticky:      { position: 'sticky', left: 0, zIndex: 1, minWidth: '160px', borderRight: '2px solid #e5e7eb' },
  clientBadge:   { marginLeft: '0.4rem', fontSize: '0.75rem', color: '#10b981', fontWeight: '700' },
  chartSection:  { flex: 1, padding: '1.5rem', overflow: 'auto' },
  chartToolbar:  { display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.5rem' },
  select:        { border: '1.5px solid #e5e7eb', borderRadius: '8px', padding: '0.4rem 0.7rem', fontSize: '0.85rem', background: 'white', color: '#333333', fontWeight: '600' },
  cmpSection:    { flex: 1, padding: '1.5rem', overflow: 'auto' },
  cmpConfig:     { background: 'white', borderRadius: '12px', padding: '1.25rem', marginBottom: '1.5rem', boxShadow: '0 1px 4px rgba(0,0,0,0.06)', display: 'flex', flexDirection: 'column', gap: '1rem' },
  cmpBlock:      { display: 'flex', flexDirection: 'column', gap: '0.4rem' },
  cmpBlockTitle: { fontSize: '0.75rem', fontWeight: '700', color: '#374151', textTransform: 'uppercase', letterSpacing: '0.06em' },
  cmpFixed:      { display: 'inline-block', padding: '0.25rem 0.65rem', borderRadius: '999px', background: '#333333', color: '#e4f816', fontSize: '0.78rem', fontWeight: '700' },
  modalOverlay:  { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center' },
  modalBox:      { background: 'white', borderRadius: '16px', padding: '1.75rem', width: '440px', maxWidth: '90vw', boxShadow: '0 20px 60px rgba(0,0,0,0.2)' },
  modalTitle:    { fontWeight: '800', fontSize: '1rem', color: '#333333', marginBottom: '0.5rem' },
  dupeRow:       { display: 'flex', flexDirection: 'column', gap: '0.25rem', width: '100%', textAlign: 'left', background: '#f9fafb', border: '2px solid #e5e7eb', borderRadius: '10px', padding: '0.75rem 1rem', marginBottom: '0.5rem', cursor: 'pointer' },
  dupeBadge:     { fontWeight: '700', fontSize: '0.8rem', color: '#333333' },
  selBar:        { display: 'flex', alignItems: 'center', gap: '0.75rem', background: '#fffef0', border: '1.5px solid #e4f816', borderRadius: '10px', padding: '0.6rem 1rem', marginBottom: '0.75rem', flexWrap: 'wrap' },
  selBtn:        { background: '#333333', color: '#e4f816', border: 'none', borderRadius: '7px', padding: '0.35rem 0.9rem', fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer' },
  selBtnSecondary: { background: 'white', color: '#374151', border: '1.5px solid #e5e7eb', borderRadius: '7px', padding: '0.35rem 0.9rem', fontWeight: '600', fontSize: '0.8rem', cursor: 'pointer' },
}
