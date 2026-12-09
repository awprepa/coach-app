import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { supabase } from '../../supabase'
import ClientBottomNav from '../../components/ClientBottomNav'
import EnTeteClient from '../../components/EnTeteClient'
import { chargerBilan, chargerTerrain, moisParDefaut, cleBilanVu } from '../../utils/bilanMois'

// Bilan du mois du joueur : régularité (séances prévues par le programme),
// records, charge, forme, nutrition et poids, terrain. Un bloc sans données
// n'apparaît pas. Par défaut : le mois précédent. ?mois=AAAA-MM pour un autre.

const fr = (v, d = 1) => Number(v).toFixed(d).replace('.', ',').replace(/,0+$/, '')
const kg = v => `${fr(v, 1)} kg`
const tonnes = v => `${fr(v / 1000, v >= 10000 ? 0 : 1)} t`
const signe = (v, d = 1) => `${v > 0 ? '+' : v < 0 ? '-' : ''}${fr(Math.abs(v), d)}`

export default function BilanMois() {
  const [params] = useSearchParams()
  const [bilan, setBilan] = useState(null)
  const [terrain, setTerrain] = useState(null)
  const [loading, setLoading] = useState(true)

  const parametre = params.get('mois')
  const [annee, mois] = /^\d{4}-\d{2}$/.test(parametre || '')
    ? [Number(parametre.slice(0, 4)), Number(parametre.slice(5, 7)) - 1]
    : moisParDefaut()

  useEffect(() => {
    let actif = true
    ;(async () => {
      try {
        const { data: sess } = await supabase.auth.getSession()
        const userId = sess?.session?.user?.id
        if (!userId) return
        const { data: client } = await supabase.from('clients').select('id').eq('user_id', userId).maybeSingle()
        if (!client) return
        const b = await chargerBilan(client.id, annee, mois)
        if (!actif) return
        setBilan(b)
        try { localStorage.setItem(cleBilanVu(annee, mois), '1') } catch { /* stockage indisponible */ }
        const t = await chargerTerrain(client.id, b.debutMois, b.finMois).catch(() => null)
        if (actif) setTerrain(t)
      } catch (e) {
        console.error('BilanMois:', e)
      } finally {
        if (actif) setLoading(false)
      }
    })()
    return () => { actif = false }
  }, [annee, mois])

  const titreMois = `${bilan?.nomMois || ''} ${annee}`.trim()
  const moisMaj = titreMois.charAt(0).toUpperCase() + titreMois.slice(1)

  return (
    <div style={S.page}>
      <EnTeteClient retour titre="Ton bilan" sousTitre={bilan ? moisMaj : undefined} />

      {loading && <p style={S.attente}>Préparation de ton bilan…</p>}

      {!loading && (!bilan || bilan.semaines.length === 0) && (
        <div style={{ padding: 16 }}>
          <div style={{ ...S.carte, padding: 16 }}>
            <p style={{ margin: 0, fontSize: 14, color: '#1a1a1a', fontWeight: 700 }}>Pas de bilan pour ce mois</p>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: '#6b7280', lineHeight: 1.45 }}>Aucune séance n'était prévue dans ton programme sur cette période.</p>
          </div>
        </div>
      )}

      {!loading && bilan && bilan.semaines.length > 0 && <Contenu b={bilan} terrain={terrain} />}

      <ClientBottomNav />
    </div>
  )
}

function Contenu({ b, terrain }) {
  const { seancesMois: sm, seancesPrec: sp } = b
  const manquees = b.semaines.filter(s => s.fait < s.prevu)
  const prevus = [...new Set(b.semaines.map(s => s.prevu))].sort((x, y) => x - y)
  const prevuTxt = prevus.length === 1 ? `${prevus[0]} séance${prevus[0] > 1 ? 's' : ''}` : `de ${prevus[0]} à ${prevus[prevus.length - 1]} séances`
  const nbManquees = manquees.reduce((a, s) => a + s.prevu - s.fait, 0)
  const phrase = sp.prevu > 0
    ? `${sm.fait} séance${sm.fait > 1 ? 's' : ''} sur ${sm.prevu} prévues, contre ${sp.fait} sur ${sp.prevu} en ${b.nomMoisPrec}.`
    : `${sm.fait} séance${sm.fait > 1 ? 's' : ''} faite${sm.fait > 1 ? 's' : ''} sur ${sm.prevu} prévues par ton programme.`

  const maxTonnage = Math.max(...b.tonnage.map(t => t.kg), 1)
  const aTonnage = b.tonnageMois > 0
  const aNutrition = b.joursRepas > 0 || b.poids

  return (
    <>
      {/* Résumé, dans la couleur de la barre du haut */}
      <div style={S.resume}>
        <div style={S.tuiles}>
          <div style={S.tuile}>
            <b style={{ ...S.tuileVal, color: '#e4f816' }}>{sm.fait}<span style={S.tuileSur}>/{sm.prevu}</span></b>
            <small style={S.tuileLabel}>séances faites</small>
          </div>
          <div style={S.tuile}>
            <b style={S.tuileVal}>{b.records.length}</b>
            <small style={S.tuileLabel}>record{b.records.length > 1 ? 's' : ''} battu{b.records.length > 1 ? 's' : ''}</small>
          </div>
          <div style={S.tuile}>
            <b style={S.tuileVal}>{aTonnage ? tonnes(b.tonnageMois) : '—'}</b>
            <small style={S.tuileLabel}>soulevées</small>
          </div>
        </div>
        <p style={S.phrase}>{phrase}</p>
      </div>

      <div style={S.corps}>
        <Section titre="Régularité">
          <div style={{ ...S.carte, padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${b.semaines.length}, minmax(0, 1fr))`, gap: 8 }}>
              {b.semaines.map(s => (
                <div key={`${s.progId}-${s.semaine}`} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', justifyContent: 'center' }} aria-hidden="true">
                    {Array.from({ length: s.prevu }, (_, i) => (
                      <span key={i} style={{ width: 12, height: 12, borderRadius: 4, boxSizing: 'border-box', background: i < s.fait ? '#333333' : '#ffffff', border: `1.5px solid ${i < s.fait ? '#333333' : '#d1d5db'}` }} />
                    ))}
                  </div>
                  <small style={{ fontSize: 12, fontWeight: 700, color: '#6b7280' }}>{s.label}</small>
                  <small style={{ fontSize: 12, fontWeight: 800, color: '#1a1a1a' }}>{s.fait}/{s.prevu}</small>
                </div>
              ))}
            </div>
            <p style={S.note}>
              Ton programme prévoit {prevuTxt} par semaine : {nbManquees === 0 ? 'aucune manquée.' : `${nbManquees} manquée${nbManquees > 1 ? 's' : ''} (${manquees.map(s => s.label).join(', ')}).`} Plein = faite, vide = non faite.
            </p>
          </div>
        </Section>

        {b.records.length > 0 && (
          <Section titre="Tes records du mois">
            <div style={{ ...S.carte, overflow: 'hidden' }}>
              {b.records.slice(0, 5).map((r, i) => (
                <div key={r.nom} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderTop: i ? '1px solid #f3f4f6' : 'none' }}>
                  {r.image
                    ? <img loading="lazy" src={r.image} alt="" style={S.vignette} />
                    : <div aria-hidden="true" style={{ ...S.vignette, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9ca3af' }}>
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><line x1="3" y1="12" x2="21" y2="12" /><rect x="5" y="8" width="3" height="8" rx="1" /><rect x="16" y="8" width="3" height="8" rx="1" /></svg>
                      </div>}
                  <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ fontSize: 14, fontWeight: 700, color: '#1a1a1a' }}>{r.nom}</span>
                    <small style={{ fontSize: 12, fontWeight: 600, color: '#6b7280' }}>Avant : {kg(r.avant.poids)} × {r.avant.reps} ({r.avantMois})</small>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                    <span style={{ border: '1.5px solid #16a34a', borderRadius: 8, padding: '4px 8px', fontSize: 15, fontWeight: 900, color: '#1a1a1a', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{kg(r.mois.poids)} × {r.mois.reps}</span>
                    <small style={{ fontSize: 12, fontWeight: 800, color: '#15803d' }}>{r.gainKg > 0 ? `+${kg(r.gainKg)}` : `+${r.gainReps} rep${r.gainReps > 1 ? 's' : ''}`}</small>
                  </div>
                </div>
              ))}
            </div>
          </Section>
        )}

        {(aTonnage || b.rpeReel != null) && (
          <Section titre="Charge d'entraînement">
            <div style={{ ...S.carte, padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
              {aTonnage && (
                <>
                  <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, height: 80 }}>
                    {b.tonnage.map((t, i) => (
                      <div key={i} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', gap: 4, height: '100%' }}>
                        <small style={{ fontSize: 12, fontWeight: 800, color: '#1a1a1a', whiteSpace: 'nowrap' }}>{t.kg > 0 ? tonnes(t.kg) : '—'}</small>
                        <div style={{ width: '100%', height: Math.max(2, Math.round(t.kg / maxTonnage * 52)), background: t.kg === maxTonnage ? '#e4f816' : '#333333', borderRadius: 6 }} />
                      </div>
                    ))}
                  </div>
                  <div style={{ display: 'flex', gap: 12, marginTop: -6 }}>
                    {b.tonnage.map((t, i) => <small key={i} style={{ flex: 1, textAlign: 'center', fontSize: 12, fontWeight: 700, color: '#6b7280' }}>{t.label}</small>)}
                  </div>
                </>
              )}
              {(b.evolTonnage != null || b.rpeReel != null) && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8, ...(aTonnage ? { borderTop: '1px solid #f3f4f6', paddingTop: 12 } : {}) }}>
                  {b.evolTonnage != null && (
                    <div style={S.chiffre}><b style={S.chiffreVal}>{b.evolTonnage > 0 ? '+' : ''}{b.evolTonnage} %</b><small style={S.chiffreLabel}>de tonnage vs {b.nomMoisPrec}</small></div>
                  )}
                  {b.rpeReel != null && (
                    <div style={S.chiffre}>
                      <b style={S.chiffreVal}>{fr(b.rpeReel)}{b.rpeCible != null && <span style={{ fontSize: 13, color: '#6b7280' }}> / {fr(b.rpeCible)} prévu</span>}</b>
                      <small style={S.chiffreLabel}>RPE moyen ressenti</small>
                    </div>
                  )}
                </div>
              )}
            </div>
          </Section>
        )}

        {b.forme.length > 0 && (
          <Section titre="Ta forme">
            <div style={{ ...S.carte, padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
              {b.forme.map(f => {
                const evo = f.diff == null ? null : Math.abs(f.diff) < 0.1 ? { txt: 'stable', coul: '#6b7280' } : { txt: signe(f.diff), coul: f.diff > 0 ? '#15803d' : '#b45309' }
                return (
                  <div key={f.cle} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span style={{ width: 72, fontSize: 13, fontWeight: 700, color: '#1a1a1a' }}>{f.nom}</span>
                    <div style={{ flex: 1, height: 8, background: '#f3f4f6', borderRadius: 999, overflow: 'hidden' }}>
                      <div style={{ width: `${f.val / 4 * 100}%`, height: '100%', background: '#333333', borderRadius: 999 }} />
                    </div>
                    <span style={{ width: 40, textAlign: 'right', fontSize: 13, fontWeight: 800, color: '#1a1a1a', fontVariantNumeric: 'tabular-nums' }}>{fr(f.val)}</span>
                    {b.formeCompare && <span style={{ width: 52, fontSize: 12, fontWeight: 700, color: evo?.coul || '#6b7280' }}>{evo?.txt || ''}</span>}
                  </div>
                )
              })}
            </div>
          </Section>
        )}

        {aNutrition && (
          <Section titre={b.joursRepas > 0 && b.poids ? 'Nutrition et poids' : b.poids ? 'Poids' : 'Nutrition'}>
            <div style={{ ...S.carte, display: 'flex' }}>
              {[
                b.joursRepas > 0 && { val: `${b.joursRepas} j`, label: 'avec repas saisis' },
                b.joursRepas > 0 && b.joursProt != null && { val: `${b.joursProt} / ${b.joursRepas}`, label: 'jours assez de protéines' },
                b.poids && { val: kg(b.poids.kg), label: b.poids.diff != null ? `${signe(b.poids.diff)} kg sur le mois` : 'dernier poids du mois', fort: b.poids.diff != null },
              ].filter(Boolean).map((t, i) => (
                <div key={i} style={{ flex: 1, padding: '12px 8px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 2, borderLeft: i ? '1px solid #f3f4f6' : 'none' }}>
                  <b style={{ fontSize: 18, fontWeight: 900, color: '#1a1a1a', whiteSpace: 'nowrap' }}>{t.val}</b>
                  <small style={{ fontSize: 12, fontWeight: t.fort ? 800 : 600, color: t.fort ? '#1a1a1a' : '#6b7280' }}>{t.label}</small>
                </div>
              ))}
            </div>
          </Section>
        )}

        {terrain && <Terrain terrain={terrain} />}
      </div>
    </>
  )
}

// Bilan terrain : V / D / N, et la liste des matchs en dépliant
function Terrain({ terrain }) {
  const [ouvert, setOuvert] = useState(false)
  const couleur = r => r === 'V' ? '#16a34a' : r === 'D' ? '#dc2626' : '#6b7280'
  return (
    <Section titre="Sur le terrain">
      <div style={{ ...S.carte, overflow: 'hidden' }}>
        <button type="button" onClick={() => setOuvert(o => !o)} aria-expanded={ouvert} style={S.terrainTete}>
          <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap', maxWidth: 160 }} aria-hidden="true">
            {terrain.matchs.map((m, i) => (
              <span key={i} style={{ width: 28, height: 28, borderRadius: 7, color: '#ffffff', fontSize: 13, fontWeight: 900, display: 'flex', alignItems: 'center', justifyContent: 'center', background: couleur(m.res) }}>{m.res}</span>
            ))}
          </span>
          <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2, textAlign: 'left' }}>
            <span style={{ fontSize: 14, fontWeight: 700, color: '#1a1a1a' }}>
              {terrain.matchs.length} match{terrain.matchs.length > 1 ? 's' : ''} · {terrain.victoires} victoire{terrain.victoires > 1 ? 's' : ''}
            </span>
            {terrain.classement && (
              <span style={{ fontSize: 12, fontWeight: 600, color: '#6b7280' }}>
                {terrain.classement.label} : {terrain.classement.position === 1 ? '1er' : `${terrain.classement.position}e`} aujourd'hui
              </span>
            )}
          </span>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, transform: ouvert ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }}><path d="M6 9l6 6 6-6" /></svg>
        </button>
        {ouvert && terrain.matchs.map((m, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderTop: '1px solid #f3f4f6' }}>
            <span style={{ width: 44, fontSize: 12, fontWeight: 700, color: '#6b7280' }}>
              {new Date(m.date + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}
            </span>
            <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: '#1a1a1a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.adversaire}</span>
              <span style={{ fontSize: 12, color: '#6b7280' }}>{m.domicile ? 'Domicile' : 'Extérieur'}</span>
            </span>
            <span style={{ fontSize: 14, fontWeight: 900, color: couleur(m.res), fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{m.nous} – {m.eux}</span>
          </div>
        ))}
      </div>
    </Section>
  )
}

function Section({ titre, children }) {
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <h2 style={S.titreSection}>{titre}</h2>
      {children}
    </section>
  )
}

const S = {
  page: { minHeight: '100vh', background: '#f5f6f8', paddingBottom: 96, fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', color: '#1a1a1a' },
  attente: { padding: 24, textAlign: 'center', fontSize: 14, color: '#6b7280' },
  resume: { background: 'var(--header-bg)', color: '#ffffff', padding: '4px 16px 18px', display: 'flex', flexDirection: 'column', gap: 12 },
  tuiles: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 },
  tuile: { background: 'rgba(255,255,255,0.08)', borderRadius: 12, padding: 10, display: 'flex', flexDirection: 'column', gap: 4 },
  tuileVal: { fontSize: 22, fontWeight: 900, color: '#ffffff', lineHeight: 1, whiteSpace: 'nowrap' },
  tuileSur: { fontSize: 13, color: 'rgba(255,255,255,0.6)' },
  tuileLabel: { fontSize: 12, fontWeight: 600, color: 'rgba(255,255,255,0.75)' },
  phrase: { margin: 0, fontSize: 13, lineHeight: 1.4, color: 'rgba(255,255,255,0.85)' },
  corps: { padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 14 },
  titreSection: { margin: '0 4px', fontSize: 12, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.08em' },
  carte: { background: '#ffffff', borderRadius: 14, boxShadow: '0 1px 3px rgba(0,0,0,0.06)' },
  note: { margin: 0, paddingTop: 10, borderTop: '1px solid #f3f4f6', fontSize: 12, color: '#6b7280', lineHeight: 1.45 },
  vignette: { width: 40, height: 40, borderRadius: 8, objectFit: 'cover', background: '#eef0f2', flexShrink: 0 },
  chiffre: { display: 'flex', flexDirection: 'column', gap: 2 },
  terrainTete: { width: '100%', display: 'flex', alignItems: 'center', gap: 16, padding: 12, background: 'none', border: 'none', cursor: 'pointer', fontFamily: 'inherit', minHeight: 52 },
  chiffreVal: { fontSize: 18, fontWeight: 900, color: '#1a1a1a' },
  chiffreLabel: { fontSize: 12, fontWeight: 600, color: '#6b7280' },
}
