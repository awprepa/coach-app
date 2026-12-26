// Lien entre les exercices de la bibliothèque et l'anatomie 3D.
// - Exercice reconnu ici : mouvement animé avec étirement et rôle de chaque muscle.
// - Sinon : les muscles renseignés dans la bibliothèque sont colorés sur le corps.
import { findMuscles } from '../data/muscleData'
import { DEVELOPPE_COUCHE } from './developpeCouche'
import { DEVELOPPE_INCLINE, DEVELOPPE_SERRE, POMPES, BARRE_FRONT, CURL_BARRE, CURL_EZ, ROWING_BARRE } from './autresMouvements'

export const sansAccent = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')

const VUES_BANC = [['trois', 'Vue générale'], ['epaule', 'De près'], ['dessus', 'Dessus'], ['cote', 'Côté'], ['dos', 'Dos']]
const VUES_DEBOUT = [['trois', 'Vue générale'], ['epaule', 'De près'], ['face', 'Face'], ['cote', 'Côté'], ['dos', 'Dos']]
// vues : angles proposés ; effort : phase où les muscles moteurs poussent ou tirent (par défaut : la montée)
const MOUVEMENTS = [
  {
    modele: 'developpe-couche', titre: 'Développé couché à la barre', muscles: DEVELOPPE_COUCHE,
    debut: 'Bras tendus', fin: 'Barre en bas',
    oui: /(developpe|dev\.?) couche|bench press|^bench$/,
    // Autre trajectoire, autre prise ou autre matériel : pas la même animation
    non: /inclin|declin|incline|decline|halter|\(h\)|\bh\b|\bdb\b|dumbbell|kettlebell|\bkb\b|machine|converg|smith|guide|serre|close|invers|reverse|poulie|cable|elastique|unilat|\buni\b|\bsol\b|floor|\b1 bras/,
  },
  {
    modele: 'developpe-incline', titre: 'Développé incliné à la barre', muscles: DEVELOPPE_INCLINE, vues: VUES_BANC,
    debut: 'Bras tendus', fin: 'Barre en bas',
    oui: /(developpe|dev\.?) (couche )?incline|incline (barbell )?(bench|press)/,
    non: /halter|\(h\)|\bh\b|\bdb\b|dumbbell|kettlebell|\bkb\b|machine|converg|smith|guide|serre|close|invers|reverse|poulie|cable|elastique|unilat|\buni\b|\b1 bras/,
  },
  {
    modele: 'developpe-serre', titre: 'Développé couché prise serrée', muscles: DEVELOPPE_SERRE, vues: VUES_BANC,
    debut: 'Bras tendus', fin: 'Barre en bas',
    oui: /(developpe|dev\.?) (couche )?.*serre|close.?grip (bench|press)/,
    non: /inclin|declin|halter|\bdb\b|dumbbell|kettlebell|machine|smith|guide|invers|reverse|poulie|cable|elastique|\bsol\b|floor/,
  },
  {
    modele: 'pompes', titre: 'Pompes', muscles: POMPES, vues: [['trois', 'Vue générale'], ['epaule', 'De près'], ['dessus', 'Dessus'], ['cote', 'Côté'], ['dos', 'Dos']],
    debut: 'Bras tendus', fin: 'Poitrine en bas',
    oui: /\bpompes?\b|\bpush.?ups?\b/,
    non: /inclin|declin|sureleve|diamant|serre|large|pike|piqu|stand|mur|anneau|ring|trx|sangle|genou|bras|archer|claqu|saut|jump|explos|plyo|pliom|hspu|swiss|ballon|medecine|elastique|indien|hindu|rotation|spider/,
  },
  {
    modele: 'barre-front', titre: 'Barre au front', muscles: BARRE_FRONT, vues: VUES_BANC,
    debut: 'Bras tendus', fin: 'Coudes pliés',
    oui: /barre (au )?front|skull.?crusher/,
    non: /\bez\b|halter|\bdb\b|dumbbell|kettlebell|poulie|cable|inclin|declin|elastique|unilat/,
  },
  {
    modele: 'curl-barre', titre: 'Curl à la barre', muscles: CURL_BARRE, vues: VUES_DEBOUT,
    debut: 'Bras tendus', fin: 'Bras fléchis',
    oui: /\bcurl.*\bbarre\b|barbell curl/,
    non: /\bez\b|marteau|hammer|invers|reverse|pronation|pupitre|larry|scott|concentr|inclin|poulie|cable|poignet|wrist|avant.?bras|leg|jambe|ischio|cuisse|nordi|halter|araignee|spider|unilat/,
  },
  {
    modele: 'curl-ez', titre: 'Curl à la barre EZ', muscles: CURL_EZ, vues: VUES_DEBOUT,
    debut: 'Bras tendus', fin: 'Bras fléchis',
    oui: /\bcurl.*\bez\b|\bez\b.*\bcurl/,
    non: /marteau|hammer|invers|reverse|pronation|pupitre|larry|scott|concentr|inclin|poulie|cable|poignet|wrist|avant.?bras|araignee|spider|unilat/,
  },
  {
    modele: 'rowing-barre', titre: 'Rowing à la barre', muscles: ROWING_BARRE, vues: VUES_DEBOUT, effort: 'le tirage',
    debut: 'Bras tendus', fin: 'Barre au ventre',
    oui: /\browing.*\bbarre\b|barbell row|bent.?over row/,
    non: /t.?bar|barre t\b|\ben t\b|halter|\bdb\b|dumbbell|machine|poulie|menton|upright|pendlay|yates|supination|invers|reverse|austral|landmine|seal|appuy|smith|guide|unilat|elastique/,
  },
]

// Mouvements animés, toujours proposés même s'ils ne sont pas dans la bibliothèque
export const EXERCICES_ANIMES = MOUVEMENTS.map(m => ({ id: 'anime-' + m.modele, nom: m.titre }))

export function mouvementDe(nom) {
  const n = sansAccent(nom)
  return MOUVEMENTS.find(m => m.oui.test(n) && !m.non.test(n)) || null
}

// Groupes musculaires d'un exercice : ceux de la bibliothèque, sinon déduits du nom
export function groupesDe(ex) {
  let p = ex.muscles_primaires || [], s = ex.muscles_secondaires || []
  if (!p.length && !s.length && ex.description) {
    try { const j = JSON.parse(ex.description); p = j?.p || []; s = j?.s || [] } catch (_) {}
  }
  if (!p.length && !s.length) { const m = findMuscles(ex.nom || ''); if (m) return { p: m.primary, s: m.secondary, deduit: true } }
  return { p, s, deduit: false }
}

// Rôle de chaque muscle du modèle : 1 principal, 2 secondaire, 3 peu ou pas moteur
export function rolesDe(ex, fiches) {
  const mvt = mouvementDe(ex.nom)
  if (mvt) return Object.fromEntries(Object.entries(mvt.muscles).map(([b, m]) => [b, m.role]))
  const { p, s } = groupesDe(ex), r = {}
  for (const b in fiches) { const g = fiches[b].g; if (p.includes(g)) r[b] = 1; else if (s.includes(g)) r[b] = 2 }
  return r
}
