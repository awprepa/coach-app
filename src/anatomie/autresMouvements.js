// Rôle de chaque muscle sur les autres mouvements animés (même format que developpeCouche.js).
import { DEVELOPPE_COUCHE as COUCHE } from './developpeCouche'

const PEC_S = 'Sternocostal head of pectoralis major muscle', PEC_C = 'Clavicular head of pectoralis major muscle', PEC_A = '(Abdominal part of pectoralis major muscle)'
const DEL_A = 'Clavicular part of deltoid muscle', DEL_M = 'Acromial part of deltoid muscle', DEL_P = 'Scapular spinal part of deltoid muscle'
const TRI_L = 'Long head of triceps brachii', TRI_E = 'Lateral head of triceps brachii', TRI_M = 'Medial head of triceps brachii', ANC = 'Anconeus muscle'
const BIC_L = 'Long head of biceps brachii', BIC_C = 'Short head of biceps brachii', BRA = 'Brachialis muscle', BRR = 'Brachioradialis muscle', COR = 'Coracobrachialis muscle'
const DORSAL = 'Latissimus dorsi muscle', G_ROND = 'Teres major muscle', P_ROND = 'Teres minor muscle', INFRA = 'Infraspinatus muscle', SUPRA = 'Supraspinatus muscle', SUBSC = 'Subscapularis muscle'
const TRAP_S = 'Descending part of trapezius muscle', TRAP_M = 'Transverse part of trapezius muscle', TRAP_I = 'Ascending part of trapezius muscle'
const RHO_G = 'Rhomboid major muscle', RHO_P = 'Rhomboid minor muscle', DENT = 'Serratus anterior muscle', PETIT_PEC = 'Pectoralis minor muscle'
const moteur = (agit, txt) => ({ role: 1, agit, txt }), aide = (agit, txt) => ({ role: 2, agit, txt }), peu = txt => ({ role: 3, agit: [], txt })
const GAINAGE = 'Tient le buste immobile, sans changer de longueur.'

export const DEVELOPPE_INCLINE = {
  ...COUCHE,
  [PEC_C]: moteur(['E'], 'Le faisceau le mieux placé quand le banc est incliné : il lève le bras vers l\'avant et vers le haut.'),
  [PEC_S]: moteur(['E'], 'Reste un moteur important, mais sa part baisse quand l\'inclinaison du banc augmente.'),
  [PEC_A]: aide(['E'], 'Moins utile ici : ses fibres tirent le bras vers le bas, à l\'opposé de la poussée.'),
  [DEL_A]: moteur(['E'], 'Plus sollicité que sur banc plat. Sa part augmente avec l\'inclinaison.'),
}
export const DEVELOPPE_SERRE = {
  ...COUCHE,
  [TRI_E]: moteur(['C'], 'Tend le coude. La prise serrée demande plus d\'extension du coude que la prise large.'),
  [TRI_M]: moteur(['C'], 'Tend le coude, quelle que soit la position de l\'épaule.'),
  [PEC_C]: moteur(['E'], 'Lève le bras vers l\'avant avec le deltoïde antérieur, coudes près du corps.'),
  [PEC_S]: moteur(['E'], 'Toujours moteur, mais moins étiré en bas qu\'avec une prise large.'),
}
export const POMPES = {
  ...COUCHE,
  [DENT]: moteur(['S'], 'Écarte les omoplates en haut de la pompe. C\'est la grande différence avec le développé couché, où elles sont bloquées par le banc.'),
  [TRAP_M]: aide(['S'], 'Freine l\'écartement des omoplates et les contrôle à la descente.'),
  [TRAP_S]: peu('Doit rester relâché : épaules loin des oreilles.'),
  [TRAP_I]: aide(['S'], 'Stabilise l\'omoplate avec le dentelé antérieur.'),
  [RHO_G]: aide(['S'], 'Contrôle les omoplates à la descente.'),
  [RHO_P]: aide(['S'], 'Contrôle les omoplates à la descente.'),
  'Rectus abdominis muscle': aide([], 'Gaine le buste et empêche le bas du dos de se creuser.'),
  'External abdominal oblique muscle': aide([], GAINAGE),
}
export const BARRE_FRONT = {
  [TRI_L]: moteur(['C'], 'Passe l\'épaule et le coude. Bras levés vers l\'avant, il part déjà étiré, et il s\'allonge encore quand le coude plie.'),
  [TRI_E]: moteur(['C'], 'Tend le coude. Il ne passe que cette articulation.'),
  [TRI_M]: moteur(['C'], 'Tend le coude. Il ne passe que cette articulation.'),
  [ANC]: aide(['C'], 'Petit muscle qui assiste le triceps et stabilise le coude.'),
  [DORSAL]: aide(['E'], 'Empêche les bras de partir vers l\'arrière.'),
  [PEC_S]: aide(['E'], 'Aide à garder les bras immobiles.'),
  [DEL_P]: aide(['E'], 'Aide à garder les bras immobiles.'),
  [DEL_A]: aide(['E'], 'Stabilise l\'épaule.'),
  [SUBSC]: aide(['E'], 'Muscle de la coiffe : il garde la tête de l\'humérus centrée.'),
  [INFRA]: aide(['E'], 'Muscle de la coiffe : il garde la tête de l\'humérus centrée.'),
  [BIC_L]: peu('Antagoniste du triceps au coude.'),
  [BIC_C]: peu('Antagoniste du triceps au coude.'),
  [BRA]: peu('Antagoniste du triceps au coude.'),
}
export const CURL_BARRE = {
  [BIC_L]: moteur(['C'], 'Plie le coude et tourne la paume vers le haut. Il passe aussi l\'épaule : garder les coudes près du corps le maintient bien placé.'),
  [BIC_C]: moteur(['C'], 'Plie le coude et tourne la paume vers le haut, avec la longue portion.'),
  [BRA]: moteur(['C'], 'Sous le biceps. Il plie le coude quelle que soit la position de la main.'),
  [BRR]: aide(['C'], 'Plie le coude. Il est plus à l\'aise en prise marteau qu\'avec la paume vers le haut.'),
  'Superficial head of pronator teres': aide(['C'], 'Aide un peu à plier le coude.'),
  'Flexor carpi radialis': aide(['P'], 'Garde le poignet droit sous la charge.'),
  'Humeral head of flexor carpi ulnaris': aide(['P'], 'Garde le poignet droit sous la charge.'),
  [DEL_A]: aide(['E'], 'Stabilise l\'épaule. S\'il travaille beaucoup, c\'est que les coudes avancent trop.'),
  [COR]: aide(['E'], 'Aide à garder le bras contre le buste.'),
  [TRAP_M]: aide(['S'], 'Tient les omoplates en place.'),
  [TRAP_S]: aide(['S'], 'Porte le poids des bras et de la barre.'),
  [TRI_L]: peu('Antagoniste : il s\'allonge quand le coude plie.'),
  [TRI_E]: peu('Antagoniste : il s\'allonge quand le coude plie.'),
  [TRI_M]: peu('Antagoniste : il s\'allonge quand le coude plie.'),
}
export const CURL_EZ = {
  ...CURL_BARRE,
  [BIC_L]: moteur(['C'], 'Plie le coude. Les mains un peu tournées vers l\'intérieur, il est légèrement moins à son avantage qu\'à la barre droite, mais les poignets sont plus à l\'aise.'),
  [BRR]: aide(['C'], 'Plie le coude. La prise semi-tournée de la barre EZ le place un peu mieux que la barre droite.'),
}
export const ROWING_BARRE = {
  [DORSAL]: moteur(['E'], 'Tire le bras vers l\'arrière. Il est très étiré bras tendus.'),
  [G_ROND]: moteur(['E'], 'Même action que le grand dorsal sur le bras.'),
  [TRAP_M]: moteur(['S'], 'Serre les omoplates en fin de tirage.'),
  [RHO_G]: moteur(['S'], 'Serre les omoplates en fin de tirage.'),
  [RHO_P]: moteur(['S'], 'Serre les omoplates en fin de tirage.'),
  [DEL_P]: moteur(['E'], 'Tire le bras vers l\'arrière, surtout quand les coudes s\'écartent du buste.'),
  [TRAP_I]: aide(['S'], 'Ramène l\'omoplate vers l\'arrière et vers le bas.'),
  [TRAP_S]: aide(['S'], 'Soutient les épaules. Il ne doit pas prendre le dessus.'),
  [BIC_L]: aide(['C'], 'Plie le coude pendant le tirage.'),
  [BIC_C]: aide(['C'], 'Plie le coude pendant le tirage.'),
  [BRA]: aide(['C'], 'Plie le coude, très utile en prise pronation où le biceps est moins fort.'),
  [BRR]: aide(['C'], 'Plie le coude, bien placé en prise pronation.'),
  [INFRA]: aide(['E'], 'Muscle de la coiffe : il stabilise l\'épaule et aide à tirer le bras vers l\'arrière.'),
  [P_ROND]: aide(['E'], 'Muscle de la coiffe, même rôle que l\'infra-épineux.'),
  [TRI_L]: aide(['E'], 'Passe l\'épaule : il aide à ramener le bras vers l\'arrière.'),
  'Longissimus thoracis muscle': aide([], 'Garde le dos droit, sans changer de longueur.'),
  'Iliocostalis lumborum muscle': aide([], 'Garde le dos droit, sans changer de longueur.'),
  'Gluteus maximus muscle': aide([], 'Tient la hanche fléchie pendant toute la série.'),
  'Long head of biceps femoris': aide([], 'Tient la hanche fléchie pendant toute la série.'),
  'Semitendinosus muscle': aide([], 'Tient la hanche fléchie pendant toute la série.'),
  'Semimembranosus muscle': aide([], 'Tient la hanche fléchie pendant toute la série.'),
  [PEC_S]: peu('Antagoniste : il s\'allonge pendant le tirage.'),
  [PETIT_PEC]: peu('S\'allonge quand les omoplates se serrent.'),
  [DEL_A]: peu('Antagoniste : il s\'allonge pendant le tirage.'),
  [DENT]: peu('Antagoniste : il écarte les omoplates, à l\'opposé du tirage.'),
  [SUPRA]: peu('Muscle de la coiffe : il stabilise l\'épaule.'),
}
