import { lazy, Suspense, Component, useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react'
import { BarreClient } from './components/ClientBottomNav'
import { createPortal } from 'react-dom'
import { BrowserRouter, Routes, Route, useLocation, Navigate } from 'react-router-dom'
import AuthGate from './AuthGate'
import CoachNav from './CoachNav'
import APP_VERSION from './version'
import { supabase, syncDown, _flushQueue, pendingCount } from './supabase'
import { NotifProvider } from './context/NotifContext'
import { TimerProvider } from './context/TimerContext'
import { ClientThemeProvider } from './context/ClientThemeContext'
import GlobalTimerBubble from './components/GlobalTimerBubble'
import InstallGuide, { shouldShowInstall, markInstalled } from './components/InstallGuide'
import Dialogues from './components/Dialogue'
import WellnessGate from './components/WellnessGate'
import RpeGate from './components/RpeGate'
import ProfilJoueurGate from './components/ProfilJoueurGate'
import { initAccountSwitch, COACH_EMAIL } from './accountSwitch'
import { OngletCtx } from './context/OngletContext'
import AccueilClient from './pages/AccueilClient'

// ── Pages chargées immédiatement (Auth critique) ──────────────────────────────
import Login from './pages/Login'
import Home  from './pages/Home'

// ── Pages client — lazy (jamais vues par le coach) ───────────────────────────
const ProgrammeClient      = lazy(() => import('./pages/client/ProgrammeClient'))
const SeanceClient         = lazy(() => import('./pages/client/SeanceClient'))
const TestsClient          = lazy(() => import('./pages/client/TestsClient'))
const WellnessClient       = lazy(() => import('./pages/client/WellnessClient'))
const BilanMois            = lazy(() => import('./pages/client/BilanMois'))
const GPSClient            = lazy(() => import('./pages/client/GPSClient'))
const MonProgrammeClient        = lazy(() => import('./pages/client/MonProgrammeClient'))
const SeancePonctuelleClient    = lazy(() => import('./pages/client/SeancePonctuelleClient'))
const NotificationsClient  = lazy(() => import('./pages/client/NotificationsClient'))
const MessagesClient       = lazy(() => import('./pages/client/MessagesClient'))
const NutritionClient      = lazy(() => import('./pages/client/NutritionClient'))
const NutritionPlanClient  = lazy(() => import('./pages/client/NutritionPlanClient'))
const AjouterAliment      = lazy(() => import('./pages/client/AjouterAliment'))
const AjouterRepas         = lazy(() => import('./pages/client/AjouterRepas'))
const ProfilNutrition      = lazy(() => import('./pages/client/ProfilNutrition'))
const ScannerArticle       = lazy(() => import('./pages/client/ScannerArticle'))
const HistoriqueScans      = lazy(() => import('./pages/client/HistoriqueScans'))
const PhotosClient         = lazy(() => import('./pages/client/PhotosClient'))
const SciencesClient       = lazy(() => import('./pages/client/SciencesClient'))
const CalculateurCourse    = lazy(() => import('./pages/CalculateurCourse'))
const ProgressionClient    = lazy(() => import('./pages/client/ProgressionClient'))
const MentionsLegales      = lazy(() => import('./pages/client/MentionsLegales'))
const ProfilClient         = lazy(() => import('./pages/client/ProfilClient'))
const CompetitionClient    = lazy(() => import('./pages/client/CompetitionClient'))
const CGV                  = lazy(() => import('./pages/CGV'))
const Conditions            = lazy(() => import('./pages/Conditions'))

// ── Pages coach — lazy (jamais vues par le client) ───────────────────────────
// Sur ordinateur, elles sont toutes préchargées en arrière-plan (voir App)
const pagesCoach = []
const lazyCoach = f => { pagesCoach.push(f); return lazy(f) }
const NouveauClient        = lazyCoach(() => import('./pages/NouveauClient'))
const FicheClient          = lazyCoach(() => import('./pages/FicheClient'))
const NouveauProgramme     = lazyCoach(() => import('./pages/NouveauProgramme'))
const Programme            = lazyCoach(() => import('./pages/Programme'))
const Seance               = lazyCoach(() => import('./pages/Seance'))
const Bibliotheque              = lazyCoach(() => import('./pages/Bibliotheque'))
const SchemaTypePage            = lazyCoach(() => import('./pages/SchemaTypePage'))
const GPS                  = lazyCoach(() => import('./pages/GPS'))
const Tests                = lazyCoach(() => import('./pages/Tests'))
const AgendaGlobal         = lazyCoach(() => import('./pages/AgendaGlobal'))
const Groupes              = lazyCoach(() => import('./pages/Groupes'))
const ChargesGroupes       = lazyCoach(() => import('./pages/ChargesGroupes'))
const BilanClub            = lazyCoach(() => import('./pages/BilanClub'))
const ResetPassword        = lazyCoach(() => import('./pages/ResetPassword'))
const SeanceProjection     = lazyCoach(() => import('./pages/SeanceProjection'))
const ImportClientExcel    = lazyCoach(() => import('./pages/ImportClientExcel'))
const CoachMessages        = lazyCoach(() => import('./pages/CoachMessages'))
const ChargeEntrainement   = lazyCoach(() => import('./pages/ChargeEntrainement'))
const FicheGroupe          = lazyCoach(() => import('./pages/FicheGroupe'))
const Factures             = lazyCoach(() => import('./pages/Factures'))
const NutritionCoach       = lazyCoach(() => import('./pages/NutritionCoach'))
const NutritionPlansCoach  = lazyCoach(() => import('./pages/NutritionPlansCoach'))
const NutritionPlanEditor  = lazyCoach(() => import('./pages/NutritionPlanEditor'))
const NutritionPlanVue     = lazyCoach(() => import('./pages/NutritionPlanVue'))
const NutritionHistoriquePlans = lazyCoach(() => import('./pages/NutritionHistoriquePlans'))
// ── Navigateur intégré Instagram / TikTok — bottom sheet ─────────────────────
function InAppBrowserSheet({ onDismiss }) {
  const ua         = navigator.userAgent
  const isIOS      = /iPhone|iPad|iPod/i.test(ua)
  const isInstagram = /Instagram/i.test(ua)
  const isTikTok    = /TikTok|BytedanceWebview|musical_ly/i.test(ua)

  const appName = isInstagram ? 'Instagram' : isTikTok ? 'TikTok' : 'cette app'
  const browserName = isIOS ? 'Safari' : 'Chrome'

  // Étapes selon plateforme
  const steps = isIOS ? [
    { icon: '···', text: <span>Appuie sur <strong style={{ color: '#fff' }}>···</strong> en haut à droite</span> },
    { icon: '↗', text: <span>Puis <strong style={{ color: '#fff' }}>"Ouvrir dans un navigateur externe"</strong></span> },
  ] : [
    { icon: '···', text: <span>Appuie sur <strong style={{ color: '#fff' }}>⋮</strong> en haut à droite</span> },
    { icon: '↗', text: <span>Puis <strong style={{ color: '#fff' }}>"Ouvrir dans Chrome"</strong></span> },
  ]

  return createPortal(
    <>
      {/* Overlay */}
      <div style={{
        position: 'fixed', inset: 0, zIndex: 9998,
        background: 'rgba(0,0,0,0.6)',
        backdropFilter: 'blur(3px)', WebkitBackdropFilter: 'blur(3px)',
      }} />

      {/* Bottom sheet */}
      <div style={{
        position: 'fixed', bottom: 0, left: 0, right: 0, zIndex: 9999,
        background: '#1e1e1e',
        borderRadius: '24px 24px 0 0',
        padding: '12px 24px calc(env(safe-area-inset-bottom) + 32px)',
        display: 'flex', flexDirection: 'column', alignItems: 'center',
        boxShadow: '0 -8px 40px rgba(0,0,0,0.5)',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}>
        {/* Poignée */}
        <div style={{ width: 36, height: 4, borderRadius: 2, background: 'rgba(255,255,255,0.18)', marginBottom: 24 }} />

        {/* Icône app — logo blanc sur fond noir */}
        <div style={{
          width: 72, height: 72, borderRadius: 18, background: '#1a1a1a',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          boxShadow: '0 4px 20px rgba(0,0,0,0.4), inset 0 0 0 1px rgba(255,255,255,0.08)', overflow: 'hidden', marginBottom: 16,
        }}>
          <img src="/logo-blanc.png" alt="AWprepa" style={{ height: 52, width: 'auto', display: 'block' }} />
        </div>

        <p style={{ fontSize: '1.1rem', fontWeight: 700, color: '#fff', marginBottom: 6, textAlign: 'center' }}>
          Ouvre dans {browserName}
        </p>
        <p style={{ fontSize: '0.82rem', color: 'rgba(255,255,255,0.45)', textAlign: 'center', lineHeight: 1.5, marginBottom: 22, maxWidth: 270 }}>
          Le navigateur d'{appName} ne supporte pas toutes les fonctionnalités de l'app.
        </p>

        {/* Étapes */}
        <div style={{
          width: '100%', background: 'rgba(255,255,255,0.06)',
          borderRadius: 12, padding: '12px 14px', marginBottom: 20,
          display: 'flex', flexDirection: 'column', gap: 10,
        }}>
          <p style={{ fontSize: '0.68rem', fontWeight: 600, color: 'rgba(255,255,255,0.35)', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 2 }}>
            Comment faire
          </p>
          {steps.map((s, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{
                width: 30, height: 30, borderRadius: 8,
                background: 'rgba(255,255,255,0.08)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                flexShrink: 0, fontSize: '0.85rem', fontWeight: 700, color: 'rgba(255,255,255,0.7)',
              }}>{s.icon}</div>
              <p style={{ fontSize: '0.8rem', color: 'rgba(255,255,255,0.7)', lineHeight: 1.35, margin: 0 }}>{s.text}</p>
            </div>
          ))}
        </div>

        <button onClick={onDismiss} style={{
          background: 'none', border: 'none',
          color: 'rgba(255,255,255,0.35)', fontSize: '0.82rem',
          fontWeight: 500, cursor: 'pointer', padding: '8px',
        }}>
          Continuer quand même
        </button>
      </div>
    </>,
    document.body
  )
}

// ── BanniereNavigateur — rendu conditionnel selon contexte ────────────────────
// Pages utilisables telles quelles, sans installer l'appli ni changer de
// navigateur : le calculateur (ressource gratuite) et le choix du mot de passe
// (un lien reçu par mail s'ouvre toujours dans le navigateur, jamais dans l'appli)
const estPagePublique = pathname => pathname === '/calculateur' || pathname.startsWith('/calculateur/') || pathname === '/reset-password'

function BanniereNavigateur() {
  const { pathname }   = useLocation()
  const ua             = navigator.userAgent
  const isInAppBrowser = /Instagram|FBAN|FBAV|TikTok|BytedanceWebview/i.test(ua)
  const [inAppFerme, setInAppFerme] = useState(false)

  if (isInAppBrowser && !inAppFerme && !estPagePublique(pathname)) {
    return <InAppBrowserSheet onDismiss={() => setInAppFerme(true)} />
  }

  return null
}

// ── Mur d'installation iOS Safari — bloque totalement l'app si non installée ──
function IOSInstallWall() {
  const { pathname } = useLocation()
  const ua         = navigator.userAgent || ''
  const isIOS      = /iPhone|iPad|iPod/i.test(ua)
  const isInApp    = /Instagram|FBAN|FBAV|TikTok|BytedanceWebview/i.test(ua)
  const isStandalone = window.navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches
  // Chrome/Firefox/Edge/Opera sur iOS tournent sur le moteur WebKit imposé par
  // Apple mais n'exposent pas (ou mal) "Sur l'écran d'accueil" — seul Safari
  // le permet de façon fiable. On les détecte via leur UA dédié.
  const isNonSafariBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\//i.test(ua)

  // Afficher seulement sur iOS, non installé, hors in-app browser
  if (!isIOS || isStandalone || isInApp || estPagePublique(pathname)) return null

  return createPortal(
    <div style={{
      position: 'fixed', inset: 0, zIndex: 99990,
      background: '#1a1a1a',
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
      padding: '32px 28px calc(env(safe-area-inset-bottom) + 32px)',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    }}>
      {/* Logo */}
      <img src="/logo-blanc.png" alt="AWprepa" style={{ height: 64, width: 'auto', marginBottom: 32 }} />

      <p style={{ fontSize: '1.3rem', fontWeight: 800, color: '#fff', textAlign: 'center', marginBottom: 10, lineHeight: 1.25 }}>
        Installe l'app pour<br />accéder à ton coaching
      </p>
      <p style={{ fontSize: '0.85rem', color: 'rgba(255,255,255,0.45)', textAlign: 'center', lineHeight: 1.5, marginBottom: 36, maxWidth: 280 }}>
        AWprepa fonctionne uniquement en tant qu'application installée.
      </p>

      {isNonSafariBrowser ? (
        /* Chrome / Firefox / Edge sur iPhone : l'ajout à l'écran d'accueil n'y
           est pas fiable — on redirige vers Safari plutôt que de montrer des
           étapes qui ne fonctionneront pas dans ce navigateur. */
        <div style={{
          width: '100%', maxWidth: 340,
          background: 'rgba(255,255,255,0.06)', borderRadius: 16,
          padding: '18px', marginBottom: 8,
          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10,
        }}>
          <p style={{ fontSize: '0.9rem', fontWeight: 700, color: '#fff', textAlign: 'center', margin: 0 }}>
            Ouvre ce lien dans <span style={{ color: '#e4f816' }}>Safari</span>
          </p>
          <p style={{ fontSize: '0.78rem', color: 'rgba(255,255,255,0.45)', textAlign: 'center', margin: 0, lineHeight: 1.5 }}>
            Sur iPhone, l'installation ne fonctionne que depuis Safari. Copie l'adresse ci-dessous et colle-la dans Safari pour installer l'application.
          </p>
          <div style={{
            width: '100%', background: 'rgba(255,255,255,0.08)', borderRadius: 10,
            padding: '10px 12px', fontSize: '0.78rem', color: '#e4f816', wordBreak: 'break-all',
            textAlign: 'center', fontFamily: 'monospace',
          }}>
            {window.location.href}
          </div>
        </div>
      ) : (
        <>
          {/* Étapes */}
          <div style={{
            width: '100%', maxWidth: 340,
            background: 'rgba(255,255,255,0.06)', borderRadius: 16,
            padding: '16px 18px', marginBottom: 32,
            display: 'flex', flexDirection: 'column', gap: 14,
          }}>
            <p style={{ fontSize: '0.68rem', fontWeight: 700, color: 'rgba(255,255,255,0.3)', letterSpacing: '0.1em', textTransform: 'uppercase', margin: 0 }}>
              2 étapes pour installer
            </p>
            {/* Étape 1 — icône partager (carré + flèche vers le haut) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <div style={SW.num}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e4f816" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/>
                  <polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/>
                </svg>
              </div>
              <div>
                <p style={SW.stepTitle}>Appuie sur <strong style={{ color: '#e4f816' }}>"Partager"</strong></p>
              </div>
            </div>
            {/* Étape 2 — icône "+" dans un carré arrondi (Sur l'écran d'accueil) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <div style={SW.num}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#e4f816" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="6"/>
                  <line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/>
                </svg>
              </div>
              <div>
                <p style={SW.stepTitle}>Choisis <strong style={{ color: '#e4f816' }}>"Sur l'écran d'accueil"</strong></p>
                <p style={SW.stepSub}>Puis appuie sur "Ajouter" en haut à droite</p>
              </div>
            </div>
          </div>

          {/* Flèche animée → pointe vers le bouton natif Safari en bas */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
            <p style={{ fontSize: '0.78rem', color: 'rgba(255,255,255,0.35)', margin: 0 }}>
              Le bouton Partager est en bas ↓
            </p>
            <div style={{ animation: 'nudgeDown 1.2s ease-in-out infinite' }}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#e4f816" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/>
              </svg>
            </div>
          </div>
        </>
      )}
      <style>{`@keyframes nudgeDown { 0%,100%{transform:translateY(0)} 50%{transform:translateY(8px)} }`}</style>
    </div>,
    document.body
  )
}

const SW = {
  num: {
    width: 32, height: 32, borderRadius: '50%',
    background: 'rgba(228,248,22,0.12)', border: '1.5px solid rgba(228,248,22,0.3)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
    fontSize: '0.85rem', fontWeight: 800, color: '#e4f816',
  },
  stepTitle: { fontSize: '0.85rem', fontWeight: 600, color: '#fff', margin: '0 0 2px' },
  stepSub:   { fontSize: '0.72rem', color: 'rgba(255,255,255,0.4)', margin: 0, lineHeight: 1.35 },
}

// ── Guide installation PWA — Android uniquement (iOS est géré par IOSInstallWall) ─
function GlobalInstallGuide() {
  const { pathname } = useLocation()
  const ua         = navigator.userAgent || ''
  const isIOS      = /iPhone|iPad|iPod/i.test(ua)
  const [show, setShow]               = useState(false)
  const [deferredPrompt, setDeferred] = useState(null)

  useEffect(() => {
    if (isIOS) return  // iOS → géré par IOSInstallWall
    const handler = (e) => { e.preventDefault(); setDeferred(e) }
    window.addEventListener('beforeinstallprompt', handler)
    const timer = setTimeout(() => {
      if (shouldShowInstall()) setShow(true)
    }, 2000)
    return () => {
      window.removeEventListener('beforeinstallprompt', handler)
      clearTimeout(timer)
    }
  }, [isIOS])

  if (!show || estPagePublique(pathname)) return null
  return (
    <InstallGuide
      deferredPrompt={deferredPrompt}
      onDone={() => { markInstalled(); setShow(false) }}
      onLater={() => { markInstalled(); setShow(false) }}
    />
  )
}

// ── Scroll en haut à chaque changement de route ───────────────────────────────
// Désactive le scroll restoration natif du navigateur (qui mémorise la position
// d'une page scrollée et la restaure à la navigation suivante)
if ('scrollRestoration' in window.history) {
  window.history.scrollRestoration = 'manual'
}

function ScrollToTop() {
  const { pathname } = useLocation()
  useEffect(() => {
    if (ongletDe(pathname)) return // onglet client : OngletsClient remet son propre défilement
    // Reset sur tous les conteneurs possibles (window + html + body)
    window.scrollTo(0, 0)
    document.documentElement.scrollTop = 0
    document.body.scrollTop = 0
  }, [pathname])
  return null
}

// ── Wrappers ──────────────────────────────────────────────────────────────────
function WithNav({ children }) {
  return (
    <>
      <CoachNav />
      <OfflineBanner />
      {/* Adaptations mobile du côté coach — aucune règle ne s'applique au-dessus de 820px */}
      <style>{`
        @media (max-width: 820px){
          .coach-shell{overflow-x:hidden;}
          .coach-shell > div{padding:1rem !important;}
          .coach-shell table{display:block;overflow-x:auto;-webkit-overflow-scrolling:touch;}
          .coach-shell input, .coach-shell select, .coach-shell textarea{font-size:16px !important;}
        }
      `}</style>
      <div className="coach-shell">
        {children}
      </div>
      <div style={{ textAlign: 'center', padding: '18px 0 10px', color: '#c0c4cc', fontSize: '0.68rem', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', letterSpacing: '.03em' }}>
        AWprepa v{APP_VERSION}
      </div>
    </>
  )
}

// Une séance (ou une semaine) = une page neuve : sans clé, passer d'une séance à
// l'autre gardait l'ancienne à l'écran, et la saisie partait dans la mauvaise
function ParSeance({ Page }) {
  const { pathname, search } = useLocation()
  return <Page key={pathname + search} />
}

function WithNotifs({ children }) {
  // NotifProvider : un seul pour toute l'app (dans App), partagé avec les onglets
  return <WellnessGate><ProfilJoueurGate><RpeGate>{children}</RpeGate></ProfilJoueurGate></WellnessGate>
}

// ── Onglets client gardés ouverts ─────────────────────────────────────────────
// Comme une app native : les 5 onglets de la barre du bas se chargent tous à
// l'ouverture de l'app et restent ouverts en arrière-plan. Changer d'onglet ne
// fait qu'afficher l'un et cacher les autres : rien ne se recharge, pas de flash.
const ONGLETS = [
  { cle: 'accueil',     chemins: ['/', '/client/accueil'], Page: AccueilClient },
  { cle: 'programme',   chemins: ['/client/mon-programme'], Page: MonProgrammeClient },
  { cle: 'nutrition',   chemins: ['/client/nutrition'],     Page: NutritionClient },
  { cle: 'messages',    chemins: ['/client/messages'],      Page: MessagesClient },
  { cle: 'competition', chemins: ['/client/competition'],   Page: CompetitionClient },
]
const ongletDe = p => ONGLETS.find(o => o.chemins.includes(p))?.cle || null

function OngletsClient() {
  const { pathname } = useLocation()
  const actif = ongletDe(pathname)
  // Compte client connecté (rien pour le coach)
  const [uid, setUid] = useState(null)
  useEffect(() => {
    const appliquer = s => setUid(s?.user && s.user.email !== COACH_EMAIL ? s.user.id : null)
    supabase.auth.getSession().then(({ data }) => appliquer(data?.session))
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => appliquer(s))
    return () => subscription.unsubscribe()
  }, [])

  // Chaque onglet retrouve l'endroit où on l'avait laissé
  const defilement = useRef({})
  const actifRef = useRef(actif)
  useLayoutEffect(() => {
    actifRef.current = actif
    if (actif) window.scrollTo(0, defilement.current[actif] || 0)
  }, [actif])
  useEffect(() => {
    const f = () => { if (actifRef.current) defilement.current[actifRef.current] = window.scrollY }
    window.addEventListener('scroll', f, { passive: true })
    return () => window.removeEventListener('scroll', f)
  }, [])

  // Pas pendant le choix du mot de passe : un onglet en arrière-plan peut changer de page
  if (!uid || pathname === '/reset-password') return null
  return (
    <div key={uid}>
      {ONGLETS.map(({ cle, Page }) => (
        <div key={cle} style={{ display: cle === actif ? 'block' : 'none' }}>
          <OngletCtx.Provider value={cle === actif}>
            <Suspense fallback={cle === actif ? <PageLoader /> : null}><Page /></Suspense>
          </OngletCtx.Provider>
        </div>
      ))}
    </div>
  )
}

// Fallback minimaliste — évite un flash blanc prolongé
function PageLoader() {
  return (
    <div style={{
      minHeight: '100vh', background: '#efefef',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <div style={{
        width: 32, height: 32, borderRadius: '50%',
        border: '3px solid #e5e7eb', borderTopColor: '#1a1a1a',
        animation: 'spin 0.7s linear infinite',
      }} />
      <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
    </div>
  )
}

// Gestion des erreurs de chargement de chunk (après nouveau déploiement)
class ChunkErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { hasError: false, err: null } }
  static getDerivedStateFromError(err) {
    return { hasError: true, err }
  }
  componentDidCatch(err) {
    // Chunk introuvable (hash périmé après déploiement) → reload forcé une seule fois
    if (err?.name === 'ChunkLoadError' || err?.message?.includes('Loading chunk')) {
      if (!sessionStorage.getItem('chunk_reload')) {
        sessionStorage.setItem('chunk_reload', '1')
        window.location.reload(true)
      }
    }
  }
  render() {
    if (this.state.hasError) return (
      <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: 'system-ui', gap: 12, padding: '2rem', textAlign: 'center' }}>
        <p style={{ fontWeight: 700, color: '#1a1a1a', margin: 0 }}>Une erreur est survenue</p>
        {this.state.err && (
          <p style={{ fontFamily: 'monospace', fontSize: '0.75rem', color: '#dc2626', maxWidth: 500, whiteSpace: 'pre-wrap', margin: 0 }}>
            {this.state.err.message}
          </p>
        )}
        <button onClick={() => window.location.reload(true)} style={{ background: '#1a1a1a', color: '#e4f816', border: 'none', borderRadius: 10, padding: '10px 20px', fontWeight: 800, cursor: 'pointer' }}>
          Recharger la page
        </button>
      </div>
    )
    return this.props.children
  }
}

function OfflineBanner() {
  const [msg, setMsg] = useState(null)   // null = caché
  const timerRef = useRef(null)

  useEffect(() => {
    const show = (text, hideAfterMs) => {
      clearTimeout(timerRef.current)
      setMsg(text)
      if (hideAfterMs != null) timerRef.current = setTimeout(() => setMsg(null), hideAfterMs)
    }

    // Démarrage : flush si des actions en attente, silencieux sinon
    if (navigator.onLine) {
      pendingCount().then(async n => {
        if (n > 0) {
          show('Synchronisation en cours…')
          await _flushQueue()
          await syncDown()
          show(null)
        }
      })
    }

    const onOffline = async () => {
      const n = await pendingCount()
      show(`Hors ligne${n > 0 ? ` : ${n} action${n > 1 ? 's' : ''} en attente` : ''}`)
    }
    const onOnline  = () => {
      // supabase.js lance le flush+sync et dispatche aw:synced quand c'est fini
      setMsg(prev => prev !== null ? 'Synchronisation en cours…' : null)
    }
    const onSynced  = () => show(null)
    const onQueue   = async () => {
      const n = await pendingCount()
      const suite = n > 0 ? ` : ${n} action${n > 1 ? 's' : ''} en attente` : ''
      if (!navigator.onLine) setMsg(`Hors ligne${suite}`)
      else setMsg(prev => prev?.startsWith('Synchronisation') ? prev : n > 0 ? `Connexion instable${suite}` : null)
    }

    window.addEventListener('offline',          onOffline)
    window.addEventListener('online',           onOnline)
    window.addEventListener('aw:synced',        onSynced)
    window.addEventListener('aw:queue-updated', onQueue)
    return () => {
      window.removeEventListener('offline',          onOffline)
      window.removeEventListener('online',           onOnline)
      window.removeEventListener('aw:synced',        onSynced)
      window.removeEventListener('aw:queue-updated', onQueue)
      clearTimeout(timerRef.current)
    }
  }, [])

  if (!msg) return null

  // Synchronisation : petite roue discrète en bas à droite, pas de bandeau
  if (msg.startsWith('Synchronisation')) return (
    <div role="status" aria-label={msg} title={msg} style={{
      position: 'fixed', right: 16, bottom: 16, zIndex: 900,
      width: 36, height: 36, borderRadius: '50%', background: '#fff',
      boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>
      <div style={{
        width: 18, height: 18, borderRadius: '50%',
        border: '2px solid #e5e7eb', borderTopColor: '#1a1a1a',
        animation: 'spin 0.7s linear infinite',
      }} />
      <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
    </div>
  )

  return (
    <div style={{
      background: '#b45309',
      color: '#fff', fontSize: '0.78rem', fontWeight: 600,
      textAlign: 'center', padding: '0.35rem 1rem',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    }}>
      {msg}
    </div>
  )
}

function PageIntrouvable() {
  return (
    <div style={{ minHeight: '100vh', background: '#f5f5f5', display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}>
      <p style={{ margin: 0, fontSize: '1.125rem', fontWeight: 700, color: '#1a1a1a' }}>Cette page n’existe pas ou plus.</p>
      <a href="/" style={{ background: '#333333', color: '#fff', borderRadius: 10, padding: '0.8rem 1.3rem', fontWeight: 700, fontSize: '0.875rem', textDecoration: 'none' }}>Retour à l’accueil</a>
    </div>
  )
}

function App() {
  // Phase 3 hors-ligne : le SW signale qu'une donnée a changé en fond →
  // on le rediffuse en événement window que les pages écoutent (useAutoRefresh).
  useEffect(() => {
    // Bascule coach ↔ client (comptes d'Arthur uniquement) : maintient les
    // jetons des 2 comptes à jour sur l'appareil.
    initAccountSwitch()
    if (!('serviceWorker' in navigator)) return
    const onMsg = e => {
      if (e.data?.type === 'AW_DATA_REFRESHED') {
        window.dispatchEvent(new CustomEvent('aw:data-refreshed', { detail: e.data.url }))
      }
    }
    navigator.serviceWorker.addEventListener('message', onMsg)
    return () => navigator.serviceWorker.removeEventListener('message', onMsg)
  }, [])

  // Ordinateur : précharge toutes les pages coach une fois l'app ouverte,
  // pour que chaque page s'affiche ensuite sans attente
  useEffect(() => {
    if (!window.matchMedia('(min-width: 821px)').matches) return
    const t = setTimeout(() => pagesCoach.forEach(f => f().catch(() => {})), 2000)
    return () => clearTimeout(t)
  }, [])

  return (
    <BrowserRouter>
      <ScrollToTop />
      <Dialogues />
      <BanniereNavigateur />
      <IOSInstallWall />
      <GlobalInstallGuide />
      <ChunkErrorBoundary>
      <ClientThemeProvider>
      <AuthGate>
        <TimerProvider>
          <NotifProvider>
          <GlobalTimerBubble />
          <Suspense fallback={<PageLoader />}>
            <Routes>
              {/* ── Client ── */}
              {/* ancienne adresse, encore présente dans des notifications déjà envoyées */}
              <Route path="/client/programme"            element={<Navigate to="/client/mon-programme" replace />} />
              <Route path="/client/programme/:id"        element={<WithNotifs><ProgrammeClient /></WithNotifs>} />
              <Route path="/client/seance/:id"           element={<WithNotifs><ParSeance Page={SeanceClient} /></WithNotifs>} />
              <Route path="/client/tests"                element={<WithNotifs><TestsClient /></WithNotifs>} />
              <Route path="/client/wellness"             element={<WithNotifs><WellnessClient /></WithNotifs>} />
              <Route path="/client/bilan"                element={<WithNotifs><BilanMois /></WithNotifs>} />
              <Route path="/client/gps"                  element={<WithNotifs><GPSClient /></WithNotifs>} />
              <Route path="/client/mon-programme"           element={<WithNotifs>{null}</WithNotifs>} />
              <Route path="/client/seance-ponctuelle/:id" element={<WithNotifs><SeancePonctuelleClient /></WithNotifs>} />
              <Route path="/client/accueil"              element={<WithNotifs><Home /></WithNotifs>} />
              <Route path="/client/notifications"        element={<WithNotifs><NotificationsClient /></WithNotifs>} />
              <Route path="/client/messages"             element={<WithNotifs>{null}</WithNotifs>} />
              <Route path="/client/nutrition"            element={<WithNotifs>{null}</WithNotifs>} />
              <Route path="/client/nutrition/plan"       element={<WithNotifs><NutritionPlanClient /></WithNotifs>} />
              <Route path="/client/nutrition/aliment"    element={<WithNotifs><AjouterAliment /></WithNotifs>} />
              <Route path="/client/nutrition/ajouter"    element={<WithNotifs><AjouterRepas /></WithNotifs>} />
              <Route path="/client/nutrition/profil"     element={<WithNotifs><ProfilNutrition /></WithNotifs>} />
              <Route path="/client/nutrition/scanner"    element={<WithNotifs><ScannerArticle /></WithNotifs>} />
              <Route path="/client/nutrition/scans"      element={<WithNotifs><HistoriqueScans /></WithNotifs>} />
              <Route path="/client/photos"               element={<WithNotifs><PhotosClient /></WithNotifs>} />
              <Route path="/client/sciences"             element={<WithNotifs><SciencesClient /></WithNotifs>} />
              <Route path="/client/progression"          element={<WithNotifs><ProgressionClient /></WithNotifs>} />
              <Route path="/client/competition"          element={<WithNotifs>{null}</WithNotifs>} />
              <Route path="/client/profil"              element={<WithNotifs><ProfilClient /></WithNotifs>} />
              <Route path="/client/calculateur"         element={<WithNotifs><CalculateurCourse /></WithNotifs>} />
              <Route path="/client/mentions-legales"    element={<MentionsLegales />} />

              {/* ── Auth ── */}
              <Route path="/login"          element={<Login />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/cgv"            element={<CGV />} />
              <Route path="/calculateur"    element={<CalculateurCourse publique />} />
              <Route path="/conditions"     element={<Conditions />} />

              {/* ── Home (coach → Dashboard, client → AccueilClient) ── */}
              <Route path="/" element={<WithNotifs><Home /></WithNotifs>} />

              {/* ── Coach ── */}
              <Route path="/agenda"                      element={<WithNav><AgendaGlobal /></WithNav>} />
              <Route path="/groupes"                     element={<WithNav><Groupes /></WithNav>} />
              <Route path="/groupes/charges"              element={<WithNav><ChargesGroupes /></WithNav>} />
              <Route path="/groupes/bilan"                element={<WithNav><BilanClub /></WithNav>} />
              {/* Ancienne page de gestion des clients, supprimée : ses fonctions sont sur la page Clients, Groupes et dans « Modifier le profil » */}
              <Route path="/clients/gestion"             element={<Navigate to="/clients" replace />} />
              <Route path="/nouveau-client"              element={<WithNav><NouveauClient /></WithNav>} />
              <Route path="/client/:id"                  element={<WithNav><FicheClient /></WithNav>} />
              <Route path="/clients"                     element={<WithNav><FicheClient /></WithNav>} />
              <Route path="/client/:id/nouveau-programme" element={<WithNav><NouveauProgramme /></WithNav>} />
              <Route path="/client/:id/import-excel"     element={<WithNav><ImportClientExcel /></WithNav>} />
              <Route path="/programme/:id"               element={<WithNav><Programme /></WithNav>} />
              <Route path="/seance/:id"                  element={<WithNav><ParSeance Page={Seance} /></WithNav>} />
              <Route path="/seance/:id/projection"       element={<SeanceProjection />} />
              <Route path="/bibliotheque"                element={<WithNav><Bibliotheque /></WithNav>} />
              <Route path="/bibliotheque/schemas/nouveau" element={<WithNav><SchemaTypePage /></WithNav>} />
              <Route path="/bibliotheque/schemas/:id"    element={<WithNav><SchemaTypePage /></WithNav>} />
              <Route path="/gps"                         element={<WithNav><GPS /></WithNav>} />
              <Route path="/tests"                       element={<WithNav><Tests /></WithNav>} />
              <Route path="/messages"                    element={<WithNav><CoachMessages /></WithNav>} />
              <Route path="/charge"                      element={<WithNav><ChargeEntrainement /></WithNav>} />
              <Route path="/groupe/:id"                  element={<WithNav><FicheGroupe /></WithNav>} />
              <Route path="/groupe/:groupeId/nouveau-programme" element={<WithNav><NouveauProgramme /></WithNav>} />
              <Route path="/factures"                        element={<WithNav><Factures /></WithNav>} />
              <Route path="/nutrition"                       element={<WithNav><NutritionCoach /></WithNav>} />
              <Route path="/nutrition/historique"            element={<WithNav><NutritionHistoriquePlans /></WithNav>} />
              <Route path="/nutrition/:clientId"             element={<WithNav><NutritionPlansCoach /></WithNav>} />
              <Route path="/nutrition/plan/:planId"          element={<WithNav><NutritionPlanEditor /></WithNav>} />
              <Route path="/nutrition/vue/:planId"           element={<WithNav><NutritionPlanVue /></WithNav>} />
              <Route path="*" element={<PageIntrouvable />} />
            </Routes>
            <OngletsClient />
          </Suspense>
          <BarreClient />
          </NotifProvider>
        </TimerProvider>
      </AuthGate>
      </ClientThemeProvider>
      </ChunkErrorBoundary>
    </BrowserRouter>
  )
}

export default App
