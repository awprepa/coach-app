import { useRef, useState } from 'react'
import { LiquidGlass } from 'simple-liquid-glass'
import T from '../../theme/tokens'
import { IconHome, IconProgramme, IconNutrition, IconChat, IconTrophy } from '../../components/ClientBottomNav'

// Page d'essai (cachée) : barre du bas actuelle vs barre en verre liquide
// (simple-liquid-glass, réfraction WebGL sur iPhone). Rien n'est enregistré.
const ONGLETS = [
  { label: 'Accueil', Icon: IconHome },
  { label: 'Programme', Icon: IconProgramme },
  { label: 'Nutrition', Icon: IconNutrition },
  { label: 'Messages', Icon: IconChat },
  { label: 'Compét.', Icon: IconTrophy },
]
const MARGE = 20

function Icones() {
  return (
    <div style={{ display: 'flex', padding: 4, height: '100%', boxSizing: 'border-box' }}>
      {ONGLETS.map(({ label, Icon }, i) => (
        <div key={label} style={{
          flex: i === 0 ? 1.3 : 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2,
          borderRadius: T.radius.pill, color: i === 0 ? T.color.ink : T.color.muted,
          background: i === 0 ? 'linear-gradient(180deg, rgba(0,0,0,0.07) 0%, rgba(0,0,0,0.13) 100%)' : 'none',
        }}>
          <Icon active={i === 0} />
          <span style={{ fontSize: T.size.xs, fontWeight: 500, whiteSpace: 'nowrap' }}>{label}</span>
        </div>
      ))}
    </div>
  )
}

export default function EssaiVerre() {
  const fond = useRef(null)
  const [verre, setVerre] = useState(true)
  const position = { position: 'fixed', left: MARGE, right: MARGE, bottom: MARGE, height: 64, maxWidth: 520, margin: '0 auto', zIndex: 90 }

  return (
    <>
      <div ref={fond} style={{ background: '#f5f5f5', minHeight: '100dvh', paddingBottom: 120, fontFamily: T.font.body }}>
        <div style={{ background: '#333333', color: '#ffffff', padding: '48px 20px 20px' }}>
          <img src="/logo-blanc.png" alt="" style={{ height: 28 }} />
          <h1 style={{ margin: '16px 0 4px', fontSize: 22 }}>Essai : verre liquide</h1>
          <p style={{ margin: 0, fontSize: 13, color: 'rgba(255,255,255,0.75)' }}>Fais défiler : regarde les bords de la barre au passage des couleurs et du texte.</p>
        </div>
        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <button type="button" onClick={() => setVerre(v => !v)} style={{
            minHeight: 48, borderRadius: 12, border: 'none', cursor: 'pointer', fontFamily: 'inherit',
            background: '#e4f816', color: '#1a1a1a', fontSize: 15, fontWeight: 800,
          }}>
            {verre ? 'Afficher la barre actuelle' : 'Afficher le verre liquide'}
          </button>
          <p style={{ margin: 0, fontSize: 13, color: '#6b7280', textAlign: 'center' }}>
            En ce moment : <b style={{ color: '#1a1a1a' }}>{verre ? 'verre liquide' : 'barre actuelle'}</b>
          </p>
          {[0, 1, 2, 3].map(i => (
            <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ background: '#1a1a1a', color: '#ffffff', borderRadius: 16, padding: 16, border: '2px solid #e4f816' }}>
                <div style={{ fontSize: 12, letterSpacing: '0.08em', color: 'rgba(255,255,255,0.7)' }}>PROCHAIN ÉVÉNEMENT</div>
                <div style={{ fontSize: 20, fontWeight: 800, color: '#e4f816', marginTop: 4 }}>Haut du corps {i + 1}</div>
              </div>
              <img src="/coach-avatar.jpg" alt="" style={{ width: '100%', borderRadius: 16, display: 'block' }} />
              <div style={{ background: '#ffffff', borderRadius: 16, padding: 16 }}>
                <div style={{ fontWeight: 800, fontSize: 16, color: '#1a1a1a' }}>Ton bilan de novembre</div>
                <div style={{ display: 'flex', gap: 24, marginTop: 8 }}>
                  <span style={{ fontSize: 22, fontWeight: 900, color: '#16a34a' }}>9/12</span>
                  <span style={{ fontSize: 22, fontWeight: 900, color: '#dc2626' }}>-47 %</span>
                  <span style={{ fontSize: 22, fontWeight: 900, color: '#1a1a1a' }}>2</span>
                </div>
              </div>
              <div style={{ height: 80, borderRadius: 16, background: 'repeating-linear-gradient(90deg, #1a1a1a 0 12px, #e4f816 12px 24px)' }} />
            </div>
          ))}
        </div>
      </div>

      {verre ? (
        // Le cadre fixe place la barre ; le verre remplit le cadre
        <div style={position}>
          <LiquidGlass backdropRef={fond} radius={32} maxScale={2}
            glassColor="rgba(255,255,255,0.62)" saturation={180} blur={3}
            style={{ width: '100%', height: '100%' }}>
            <Icones />
          </LiquidGlass>
        </div>
      ) : (
        <nav style={{
          ...position,
          background: 'linear-gradient(180deg, rgba(255,255,255,0.62) 0%, rgba(240,240,240,0.42) 100%)',
          backdropFilter: 'blur(14px) saturate(1.8) brightness(0.96)', WebkitBackdropFilter: 'blur(14px) saturate(1.8) brightness(0.96)',
          border: '1px solid rgba(255,255,255,0.75)', borderRadius: T.radius.pill,
          boxShadow: '0 0 0 0.5px rgba(0,0,0,0.12), inset 0 1px 1px rgba(255,255,255,0.95), inset 0 -2px 6px rgba(0,0,0,0.06), 0 10px 30px rgba(0,0,0,0.16)',
        }}>
          <Icones />
        </nav>
      )}
    </>
  )
}
