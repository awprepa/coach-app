import { useEffect } from 'react'
import { LiquidGlass } from 'simple-liquid-glass'

// Fond de la barre du bas en verre liquide (simple-liquid-glass) : déforme
// sur les bords ce qui défile derrière (réfraction WebGL sur iPhone).
// Chargé à part pour ne pas alourdir l'ouverture de l'appli.
// La source est #root : la barre est rendue à côté (portail dans <body>), jamais dedans.
export default function VerreBarre({ onPret }) {
  useEffect(() => {
    // Le verre reste transparent jusqu'à 400 ms le temps de se préparer :
    // on garde l'ancien fond flouté jusque-là
    const t = setTimeout(onPret, 450)
    return () => clearTimeout(t)
  }, [onPret])
  return (
    <LiquidGlass backdropSelector="#root" radius={32} maxScale={2}
      glassColor="rgba(255,255,255,0.62)" saturation={180} blur={3}
      aria-hidden="true"
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', zIndex: 0, pointerEvents: 'none' }} />
  )
}
