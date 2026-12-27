// Rôle de chaque muscle : jambes, haltères et poulie (même format que developpeCouche.js).
import { DEVELOPPE_COUCHE } from './developpeCouche'
import { CURL_BARRE } from './autresMouvements'

const moteur = (agit, txt) => ({ role: 1, agit, txt }), aide = (agit, txt) => ({ role: 2, agit, txt }), peu = txt => ({ role: 3, agit: [], txt })
const tous = (noms, r) => Object.fromEntries(noms.map(n => [n, r]))
const DROIT = 'Rectus femoris muscle', VASTES = ['Vastus lateralis muscle', 'Vastus medialis muscle', 'Vastus intermedius muscle']
const FESSIER = 'Gluteus maximus muscle', MOYEN = 'Gluteus medius muscle', PETIT = 'Gluteus minimus muscle'
const BIC_L = 'Long head of biceps femoris', BIC_C = 'Short head of biceps femoris', SEMI = ['Semitendinosus muscle', 'Semimembranosus muscle']
const GRAND_ADD = 'Adductor magnus', JUMEAUX = ['Medial head of gastrocnemius', 'Lateral head of gastrocnemius'], SOL = 'Soleus muscle'
const DOS = ['Iliocostalis lumborum muscle', 'Longissimus thoracis muscle', 'Spinalis thoracis muscle', 'Multifidus lumborum muscle'], ABDOS = ['Rectus abdominis muscle', 'External abdominal oblique muscle', 'Internal abdominal oblique muscle']
const TRAPEZE = ['Descending part of trapezius muscle', 'Transverse part of trapezius muscle'], DORSAL = 'Latissimus dorsi muscle'
const GAINE = tous(ABDOS, aide(['R'], 'Gaine le buste avec les muscles du dos, sans changer de longueur.'))
const STABLE = { [MOYEN]: aide(['H'], 'Garde le bassin stable et les genoux dans l\'axe des pieds.'), [PETIT]: aide(['H'], 'Stabilise la hanche avec le moyen fessier.') }

export const SQUAT = {
  ...tous(VASTES, moteur(['G'], 'Tend le genou. Il travaille fort pour sortir du bas du squat.')),
  [FESSIER]: moteur(['H'], 'Tend la hanche. Plus on descend, plus il est étiré et sollicité à la remontée.'),
  [GRAND_ADD]: moteur(['H'], 'Souvent oublié : en bas du squat, il participe beaucoup à l\'extension de la hanche.'),
  [DROIT]: aide(['G'], 'Tend le genou, mais il fléchit aussi la hanche : il travaille moins que les vastes au squat.'),
  [BIC_L]: aide(['H'], 'Aide à tendre la hanche. Sa longueur change peu, car hanche et genou plient en même temps.'),
  ...tous(SEMI, aide(['H'], 'Aide à tendre la hanche. Sa longueur change peu, car hanche et genou plient en même temps.')),
  [BIC_C]: peu('Il ne passe que le genou : il n\'aide pas à remonter.'),
  [SOL]: aide(['V'], 'Contrôle l\'avancée du tibia au-dessus du pied.'),
  ...tous(JUMEAUX, peu('Stabilise la cheville et le genou.')),
  ...tous(DOS, aide(['R'], 'Garde le dos droit sous la barre, sans changer de longueur.')), ...GAINE, ...STABLE,
}
export const BOX_SQUAT = {
  ...SQUAT,
  [FESSIER]: moteur(['H'], 'Tend la hanche. S\'asseoir en arrière sur la box augmente sa part par rapport au squat classique.'),
}
export const SOULEVE_DE_TERRE = {
  [FESSIER]: moteur(['H'], 'Moteur principal : il tend la hanche jusqu\'à la position debout.'),
  [BIC_L]: moteur(['H'], 'Tend la hanche avec le grand fessier.'), ...tous(SEMI, moteur(['H'], 'Tend la hanche avec le grand fessier.')),
  [GRAND_ADD]: moteur(['H'], 'Participe à l\'extension de la hanche, surtout au départ du sol.'),
  ...tous(DOS, moteur(['R'], 'Garde le dos droit contre la charge. Il travaille très fort, sans changer de longueur.')),
  ...tous(VASTES, aide(['G'], 'Tend le genou pour décoller la barre du sol.')), [DROIT]: aide(['G'], 'Aide à tendre le genou au départ.'),
  [BIC_C]: peu('Il ne passe que le genou : il ne tend pas la hanche.'),
  [DORSAL]: aide(['E'], 'Garde la barre collée aux jambes.'), ...tous(TRAPEZE, aide(['S'], 'Tient les omoplates sous la charge.')),
  ...GAINE, ...STABLE, [SOL]: peu('Stabilise la cheville.'),
}
export const JAMBES_TENDUES = {
  ...SOULEVE_DE_TERRE,
  [BIC_L]: moteur(['H'], 'Très étiré en bas : la hanche plie alors que le genou reste presque tendu. C\'est l\'intérêt de l\'exercice.'),
  ...tous(SEMI, moteur(['H'], 'Très étiré en bas : la hanche plie alors que le genou reste presque tendu. C\'est l\'intérêt de l\'exercice.')),
  ...tous(VASTES, peu('Garde le genou presque tendu, sans pousser.')), [DROIT]: peu('Garde le genou presque tendu, sans pousser.'),
}
export const HIP_THRUST = {
  [FESSIER]: moteur(['H'], 'Moteur principal. La charge est maximale hanches hautes, quand il est le plus raccourci.'),
  [GRAND_ADD]: aide(['H'], 'Aide à tendre la hanche, surtout en bas.'),
  [BIC_L]: aide(['H'], 'Aide à tendre la hanche. Genoux pliés, il est raccourci et perd en force.'), ...tous(SEMI, aide(['H'], 'Aide à tendre la hanche. Genoux pliés, il est raccourci et perd en force.')),
  ...tous(VASTES, aide(['G'], 'Stabilise le genou et pousse dans le sol.')), [DROIT]: peu('Il s\'oppose à l\'extension de la hanche.'),
  ...tous(DOS, aide(['R'], 'Garde le dos aligné en haut.')), ...GAINE, ...STABLE,
}
export const LEG_EXTENSION = {
  ...tous(VASTES, moteur(['G'], 'Tend le genou. Il ne passe que cette articulation.')),
  [DROIT]: moteur(['G'], 'Tend le genou. La hanche est fléchie en position assise, donc il est déjà raccourci en haut : reculer le dossier l\'allonge.'),
  ...tous(['Long head of biceps femoris', ...SEMI, BIC_C], peu('Antagoniste du quadriceps au genou.')),
}
export const LEG_CURL = {
  [BIC_L]: moteur(['G'], 'Plie le genou. Allongé, la hanche est presque droite : il travaille plus raccourci qu\'à la machine assise.'),
  ...tous(SEMI, moteur(['G'], 'Plie le genou. Allongé, la hanche est presque droite : il travaille plus raccourci qu\'à la machine assise.')),
  [BIC_C]: moteur(['G'], 'Plie le genou. Il ne passe que cette articulation.'),
  ...tous(JUMEAUX, aide(['G'], 'Passe aussi derrière le genou et aide à le plier.')),
  'Gracilis muscle': aide(['G'], 'Aide à plier le genou.'), 'Sartorius muscle': aide(['G'], 'Aide à plier le genou.'), 'Popliteus muscle': aide(['G'], 'Aide à déverrouiller le genou au départ.'),
  [FESSIER]: aide(['H'], 'Garde les hanches plaquées sur le banc.'),
  ...tous([...VASTES, DROIT], peu('Antagoniste des ischio-jambiers au genou.')),
}
export const CURL_MARTEAU = {
  ...CURL_BARRE,
  'Brachioradialis muscle': moteur(['C'], 'Plie le coude. La prise marteau est celle où il est le mieux placé.'),
  'Brachialis muscle': moteur(['C'], 'Sous le biceps. Il plie le coude quelle que soit la position de la main.'),
  'Long head of biceps brachii': moteur(['C'], 'Plie le coude, un peu moins à l\'aise que paume vers le haut.'),
  'Short head of biceps brachii': moteur(['C'], 'Plie le coude, un peu moins à l\'aise que paume vers le haut.'),
}
export const CURL_SUPINATION = {
  ...CURL_BARRE,
  'Long head of biceps brachii': moteur(['C', 'A'], 'Plie le coude et tourne la paume vers le haut : ce mouvement utilise ses deux fonctions.'),
  'Short head of biceps brachii': moteur(['C', 'A'], 'Plie le coude et tourne la paume vers le haut : ce mouvement utilise ses deux fonctions.'),
  'Supinator': aide(['A'], 'Tourne la paume vers le haut avec le biceps.'),
}
export const TRICEPS_POULIE = {
  'Lateral head of triceps brachii': moteur(['C'], 'Tend le coude. Il ne passe que cette articulation.'),
  'Medial head of triceps brachii': moteur(['C'], 'Tend le coude. Il ne passe que cette articulation.'),
  'Long head of triceps brachii': moteur(['C'], 'Passe aussi l\'épaule. Bras le long du corps, il est moins étiré qu\'avec les bras au-dessus de la tête.'),
  'Anconeus muscle': aide(['C'], 'Petit muscle qui assiste le triceps et stabilise le coude.'),
  [DORSAL]: aide(['E'], 'Garde les coudes contre le corps.'), 'Teres major muscle': aide(['E'], 'Garde les coudes contre le corps.'),
  ...GAINE,
  ...tous(['Long head of biceps brachii', 'Short head of biceps brachii', 'Brachialis muscle'], peu('Antagoniste du triceps au coude.')),
}
export const COUCHE_HALTERES = {
  ...DEVELOPPE_COUCHE,
  'Sternocostal head of pectoralis major muscle': moteur(['E'], 'Moteur principal. Les haltères se rapprochent en haut : il ramène le bras plus loin vers l\'intérieur qu\'avec une barre.'),
}
