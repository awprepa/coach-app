// Moteur 3D de l'anatomie : affiche l'atlas (corps debout) ou un mouvement animé.
// Ne connaît rien de React : la page lui envoie un état, il rappelle au clic.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { signe } from './donnees'

export const base = n => n.replace(/\.r$/, '')
const FOND = '#e9eaec'
const ROUGE = ['#a01f18', '#4a0c09'], ORANGE = ['#bf6428', '#5e2a0e'], NEUTRE = ['#b9a79a', '#77675d'], NATUREL = ['#a63a30', '#571713']
export const COULEUR_ORIGINE = '#d92d20', COULEUR_TERMINAISON = '#2563eb'

const doux = x => x * x * (3 - 2 * x)
export const valeur = (l, s) => { const t = s * (l.length - 1), k = Math.min(Math.floor(t), l.length - 2); return l[k] + (l[k + 1] - l[k]) * (t - k) }

// ── Matières : fibres dessinées le long de chaque muscle ─────────────────────
function matMuscle() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.46, side: THREE.DoubleSide })
  m.userData = { teinte: { value: new THREE.Color(NATUREL[0]) }, sombre: { value: new THREE.Color(NATUREL[1]) }, actif: { value: 0 } }
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, { uT: m.userData.teinte, uS: m.userData.sombre, uA: m.userData.actif })
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 uvf; attribute vec2 cav; varying vec2 vU; varying vec2 vC;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvU=uvf; vC=cav;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec2 vU; varying vec2 vC; uniform vec3 uT,uS; uniform float uA;
float h1(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
float fibre(vec2 u){ float w=(vn(u*vec2(14.,60.))-.5)*.0016; float v=u.y+w; float a=vn(vec2(u.x*9.,v*420.)), b=vn(vec2(u.x*16.+7.,v*1100.)); float k=fwidth(u.y)*1100.; return mix(mix(a*.6+b*.4,a,smoothstep(.35,1.,k)),.5,smoothstep(.5,1.3,fwidth(u.y)*420.)); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float fb=fibre(vU); float tn=smoothstep(.25,.8,vC.y);
vec3 mu=mix(uS,uT,clamp(vC.x*.75+.25+(fb-.5)*.9,0.,1.)); vec3 te=mix(vec3(.50,.42,.33),vec3(.86,.80,.70),clamp(vC.x*.7+.2+(fb-.5)*.5,0.,1.));
diffuseColor.rgb=mix(mix(mu,te,tn),vec3(1.,.66,.55),uA*.36);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{ vec3 px=dFdx(-vViewPosition),py=dFdy(-vViewPosition); float hx=dFdx(fb),hy=dFdy(fb); vec3 r1=cross(py,normal),r2=cross(normal,px); float dt=dot(px,r1); vec3 g=sign(dt)*(hx*r1+hy*r2); normal=normalize(abs(dt)*normal-g*.00045); }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance+=diffuseColor.rgb*uA*.5;')
  }
  return m
}
function matOs() {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.62, side: THREE.DoubleSide })
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 cav; varying vec2 vC; varying vec3 vP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvC=cav; vP=position;')
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec2 vC; varying vec3 vP; float h3(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}
float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float g=n3(vP*110.)*.6+n3(vP*330.)*.4; vec3 os=mix(vec3(.50,.40,.27),vec3(.80,.72,.58),clamp(vC.x*.8+.12+g*.25,0.,1.)); diffuseColor.rgb=mix(os,vec3(.52,.56,.55)*(.7+.4*vC.x),vC.y);`)
  }
  return m
}

// Normales recalculées à chaque image du mouvement (version rapide, sans objets)
function normales(g) {
  const p = g.attributes.position.array, N = g.attributes.normal, o = N.array, x = g.index.array
  o.fill(0)
  for (let i = 0; i < x.length; i += 3) {
    const a = x[i] * 3, b = x[i + 1] * 3, c = x[i + 2] * 3, bx = p[b], by = p[b + 1], bz = p[b + 2]
    const ux = p[c] - bx, uy = p[c + 1] - by, uz = p[c + 2] - bz, vx = p[a] - bx, vy = p[a + 1] - by, vz = p[a + 2] - bz
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    o[a] += nx; o[a + 1] += ny; o[a + 2] += nz; o[b] += nx; o[b + 1] += ny; o[b + 2] += nz; o[c] += nx; o[c + 1] += ny; o[c + 2] += nz
  }
  for (let i = 0; i < o.length; i += 3) {
    const k = 1 / (Math.sqrt(o[i] * o[i] + o[i + 1] * o[i + 1] + o[i + 2] * o[i + 2]) || 1)
    o[i] *= k; o[i + 1] *= k; o[i + 2] *= k
  }
  N.needsUpdate = true
}

const VUES = {
  atlas:     { face: [[0, 1.0, 4], [0, 0.86, 0]], dos: [[0, 1.0, -4], [0, 0.86, 0]], cote: [[-4, 1.0, 0], [0, 0.86, 0]] },
  mouvement: { trois: [[1.55, 0.95, -0.15], [0, 0.08, 1.2]], epaule: [[0.62, 0.62, 0.62], [0.14, 0.08, 1.3]], dessus: [[0, 2.5, 1.15], [0, 0.05, 1.24]], cote: [[2.5, 0.35, 1.2], [0, 0.12, 1.2]], dos: [[1.1, -0.35, 2.5], [0, 0.05, 1.25]] },
}

// rappels : surClic(nom du modèle ou null), surPhase(phase 0..1, texte), nom(nom du modèle) → nom affiché,
// bulles { survol, selection } : éléments HTML où écrire le nom du muscle
export function creerMoteur(canvas, { D, lire }, rappels) {
  const mouvement = !!D.phases, scene = D.scene // scene : décor propre au mouvement (sans : développé couché)
  const boite = canvas.parentElement
  const R = new THREE.WebGLRenderer({ canvas, antialias: true })
  let dpr = Math.min(window.devicePixelRatio, 2)
  R.setPixelRatio(dpr)
  R.shadowMap.enabled = true; R.shadowMap.autoUpdate = false; R.shadowMap.type = THREE.PCFShadowMap
  R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 1.02

  const sc = new THREE.Scene()
  sc.background = new THREE.Color(FOND); sc.fog = new THREE.Fog(FOND, 5.5, 11)
  const pm = new THREE.PMREMGenerator(R)
  sc.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; sc.environmentIntensity = 0.42
  pm.dispose()
  const cam = new THREE.PerspectiveCamera(30, 1, 0.05, 30)
  const ctl = new OrbitControls(cam, canvas)
  ctl.enableDamping = true; ctl.zoomToCursor = true; ctl.minDistance = 0.15; ctl.maxDistance = 6.5
  if (mouvement) ctl.maxPolarAngle = 1.62
  const sun = new THREE.DirectionalLight('#fff3e4', 2.6)
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -1.3, right: 1.3, top: 1.3, bottom: -1.3, near: 0.5, far: 7 })
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.004; sun.shadow.radius = 5
  const contre = new THREE.DirectionalLight('#dfe8f8', 0.9)
  sc.add(sun, sun.target, contre)

  // Repère du modèle : x- = côté droit, y- = avant, z+ = haut
  const corps = new THREE.Group(); corps.matrixAutoUpdate = false
  if (mouvement) { corps.matrix.set(-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1); sun.position.set(1.4, 2.6, 2.6); sun.target.position.set(0, 0, 1.1); contre.position.set(-2, 1.2, -1.5) }
  else corps.matrix.set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1)
  if (scene) {
    const [x, y, z] = scene.centre
    sun.target.position.set(x, y - 0.2, z); sun.position.set(x - 1.4, y + 2.4, z + (scene.debout ? 2 : 1.4)); contre.position.set(x + 2, y + 1, z - 2)
  }
  const droit = new THREE.Group(), gauche = new THREE.Group()
  gauche.matrixAutoUpdate = false; gauche.matrix.makeScale(-1, 1, 1)
  corps.add(droit, gauche); sc.add(corps)

  const mOs = matOs(), mLig = new THREE.MeshStandardMaterial({ color: '#cfc4ac', roughness: 0.55, side: THREE.DoubleSide })
  const mLigSel = new THREE.MeshStandardMaterial({ color: '#e0c26a', roughness: 0.5, side: THREE.DoubleSide })
  const mOsSel = new THREE.MeshStandardMaterial({ color: '#e0c26a', roughness: 0.6, side: THREE.DoubleSide })
  const groupes = {}, pieces = [], cibles = []

  function geometrie(e, dynamique) {
    const g = new THREE.BufferGeometry(), q = signe(lire(e.p)), p = new Float32Array(e.nv * 3)
    for (let i = 0; i < p.length; i++) p[i] = q[i] * D.q
    g.setAttribute('position', new THREE.BufferAttribute(p, 3).setUsage(dynamique ? THREE.DynamicDrawUsage : THREE.StaticDrawUsage))
    if (e.c) g.setAttribute('cav', new THREE.BufferAttribute(lire(e.c), 2, true))
    if (e.uv) g.setAttribute('uvf', new THREE.BufferAttribute(Float32Array.from(signe(lire(e.uv)), v => v * e.uq), 2))
    g.setIndex(new THREE.BufferAttribute(lire(e.f), 1))
    g.computeVertexNormals()
    return { g, q, p }
  }
  function poser(g, mat, miroir, donnees) {
    return [[droit, true], [gauche, miroir]].filter(x => x[1]).map(([parent]) => {
      const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; m.userData = donnees
      parent.add(m); cibles.push(m); return m
    })
  }
  for (const o of D.os || []) {
    const { g } = geometrie(o)
    for (const m of poser(g, mOs, o.mir, { os: o })) if (o.g !== 'tronc') { m.matrixAutoUpdate = false; (groupes[o.g] ??= []).push(m) }
  }
  for (const e of D.pieces) {
    const { g, q, p } = geometrie(e, e.anim)
    const P = { e, b: e.b || base(e.nom), ty: e.ty, g, q: e.anim ? q : null, p, mes: D.mesures?.[e.nom] }
    P.mat = e.ty === 'muscle' ? matMuscle() : e.ty === 'os' ? mOs : mLig
    g.computeBoundingSphere()
    if (e.anim) g.boundingSphere.radius *= 1.6
    P.meshes = poser(g, P.mat, e.mir, { P })
    pieces.push(P)
  }
  const sol = new THREE.Mesh(new THREE.CircleGeometry(9, 64), new THREE.MeshStandardMaterial({ color: '#dfe1e4', roughness: 0.95 }))
  sol.rotation.x = -Math.PI / 2; sol.receiveShadow = true; sc.add(sol)

  // ── Banc et barre du mouvement ─────────────────────────────────────────────
  const barre = new THREE.Group(), halteres = [], cable = {}
  if (mouvement) {
    const bas = scene ? scene.sol : -D.sol, haut = -D.dos - 0.004
    sol.position.y = bas
    const noir = new THREE.MeshStandardMaterial({ color: '#26272a', roughness: 0.6 }), acier = new THREE.MeshStandardMaterial({ color: '#3b3d41', roughness: 0.35, metalness: 0.7 })
    const bloc = (a, h, c, r, mat, x, y, z, rx = 0) => { const m = new THREE.Mesh(new RoundedBoxGeometry(a, h, c, 4, r), mat); m.position.set(x, y, z); m.rotation.x = rx * Math.PI / 180; m.castShadow = m.receiveShadow = true; sc.add(m) }
    if (scene) for (const [a, h, c, r, mat, ...lieu] of scene.blocs) bloc(a, h, c, r, mat === 'noir' ? noir : acier, ...lieu)
    else {
      bloc(0.27, 0.075, 1.22, 0.022, noir, 0, haut - 0.0375, 1.21)
      const H = haut - 0.075 - bas
      for (const z of [0.78, 1.66]) { bloc(0.06, H, 0.06, 0.008, acier, 0, bas + H / 2, z); bloc(0.46, 0.05, 0.06, 0.008, acier, 0, bas + 0.025, z) }
      bloc(0.05, 0.05, 0.9, 0.008, acier, 0, haut - 0.1, 1.22)
    }
    const chrome = new THREE.MeshStandardMaterial({ color: '#b9bcc2', roughness: 0.28, metalness: 1 }), disque = new THREE.MeshStandardMaterial({ color: '#2a2b2e', roughness: 0.55 }), jaune = new THREE.MeshStandardMaterial({ color: '#c9da14', roughness: 0.6 })
    const cyl = (r, l, x, mat, n = 40) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, n), mat); c.rotation.z = Math.PI / 2; c.position.x = x; c.castShadow = c.receiveShadow = true; barre.add(c) }
    if (scene?.ez) { // barre EZ : profil coudé, symétrique
      const pts = [...scene.ez.slice(1).map(([x, y]) => [-x, y]).reverse(), ...scene.ez], trajet = new THREE.CurvePath()
      const v = pts.map(([x, y]) => new THREE.Vector3(x, y, 0)), coude = 0.014
      let avant = v[0]
      for (let i = 1; i < v.length; i++) {
        const fin = i === v.length - 1, recule = v[i].clone().sub(v[i - 1]).setLength(coude), a = fin ? v[i] : v[i].clone().sub(recule)
        trajet.add(new THREE.LineCurve3(avant, a))
        if (!fin) { avant = v[i].clone().add(v[i + 1].clone().sub(v[i]).setLength(coude)); trajet.add(new THREE.QuadraticBezierCurve3(a, v[i], avant)) }
      }
      const tube = new THREE.Mesh(new THREE.TubeGeometry(trajet, 240, 0.014, 20), chrome); tube.castShadow = tube.receiveShadow = true; barre.add(tube)
    } else cyl(0.014, 1.31, 0, chrome)
    const d = scene ? scene.disque / 0.225 : 1 // taille des disques
    const e = scene?.ez ? 0.24 : 0 // barre EZ plus courte
    for (const s of [-1, 1]) { cyl(0.025, e ? 0.215 : 0.415, s * (e ? 0.522 : 0.862), chrome); cyl(0.036, 0.03, s * (0.668 - e), chrome); cyl(0.225 * d, 0.05, s * (0.71 - e), disque, 72); cyl(0.15 * d, 0.054, s * (0.71 - e), jaune, 64); cyl(0.142 * d, 0.056, s * (0.71 - e), disque, 64); cyl(0.19 * d, 0.036, s * (0.757 - e), disque, 64); cyl(0.034, 0.045, s * (0.80 - e), chrome) }
    if (!scene || scene.disque) sc.add(barre)
    const tour = (r, l, x, mat, parent, n = 40) => { const c = new THREE.Mesh(new THREE.CylinderGeometry(r, r, l, n), mat); c.rotation.z = Math.PI / 2; c.position.x = x; c.castShadow = c.receiveShadow = true; parent.add(c) }
    if (scene?.halteres) for (const cote of [droit, gauche]) { // un haltère dans chaque main
      const h = new THREE.Group(); h.matrixAutoUpdate = false
      tour(0.014, 0.2, 0, chrome, h)
      for (const s of [-1, 1]) { tour(0.062, 0.062, s * 0.1, disque, h, 48); tour(0.05, 0.07, s * 0.1, jaune, h, 48); tour(0.045, 0.072, s * 0.1, disque, h, 48) }
      cote.add(h); halteres.push(h)
    }
    if (scene?.rouleau) { // boudin de la machine, solidaire du tibia
      const [y, z, r] = scene.rouleau
      for (const cote of [droit, gauche]) {
        const g = new THREE.CylinderGeometry(r, r, 0.2, 40); g.rotateZ(Math.PI / 2); g.translate(-0.1, y, z)
        const m = new THREE.Mesh(g, noir); m.matrixAutoUpdate = false; m.castShadow = m.receiveShadow = true; cote.add(m); (groupes.tib ??= []).push(m)
      }
    }
    if (scene?.cable) { // poulie haute : câble tendu jusqu'à une barre courte
      const b = new THREE.Group(); tour(0.014, 0.5, 0, chrome, b); sc.add(b); cable.barre = b
      cable.fil = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 1, 12), noir); cable.haut = new THREE.Vector3(...scene.cable); sc.add(cable.fil)
      const poulie = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 40), acier); poulie.rotation.z = Math.PI / 2; poulie.position.copy(cable.haut); sc.add(poulie)
    }
  } else {
    // Le soleil suit la caméra (voir boucle) : le dos est éclairé comme la face
    sun.target.position.set(0, 0.86, 0)
  }

  // ── Mouvement : interpolation cubique entre les positions calculées ────────
  const [aller, tenue, retour, fin] = scene ? scene.durees : [2, 0.3, 1.3, 0.5]
  const textes = scene ? scene.textes : ['Descente (excentrique)', 'Barre sur la poitrine', 'Montée (concentrique)', 'Bras tendus']
  let phase = 0, faite = -1, jeu = mouvement, vitesse = 1, T = 0
  const M4 = new THREE.Matrix4(), K = D.cles
  function poserPhase(s) {
    const a = s * (D.phases.length - 1), i = Math.min(Math.floor(a), D.phases.length - 2), f = a - i, A = D.phases[i], Z = D.phases[i + 1]
    for (const g in groupes) {
      const x = A.m[g], y = Z.m[g]
      M4.set(...x.map((v, k) => v + (y[k] - v) * f), 0, 0, 0, 1)
      for (const m of groupes[g]) { m.matrix.copy(M4); m.matrixWorldNeedsUpdate = true }
    }
    const b = A.bar.map((v, k) => v + (Z.bar[k] - v) * f)
    if (A.monde) { corps.matrix.set(...A.monde.map((v, k) => v + (Z.monde[k] - v) * f), 0, 0, 0, 1); corps.matrixWorldNeedsUpdate = true }
    barre.position.set(0, b[1], b[2]).applyMatrix4(corps.matrix)
    if (halteres.length) {
      const x = new THREE.Vector3(...A.hx.map((v, k) => v + (Z.hx[k] - v) * f)).normalize(), y = new THREE.Vector3(0.3, 0.5, 0.8).cross(x).normalize()
      for (const h of halteres) { h.matrix.makeBasis(x, y, x.clone().cross(y)).setPosition(...b); h.matrixWorldNeedsUpdate = true }
    }
    if (cable.fil) {
      const p = barre.position; cable.barre.position.copy(p); const d = cable.haut.clone().sub(p)
      cable.fil.position.copy(p).addScaledVector(d, 0.5); cable.fil.scale.y = d.length(); cable.fil.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())
    }
    if (A.axe) { // la barre EZ tourne avec les mains
      const [, y, z] = A.axe.map((v, k) => v + (Z.axe[k] - v) * f), v = new THREE.Vector3(0, y, z).normalize()
      barre.matrix.makeBasis(new THREE.Vector3(1, 0, 0), v, new THREE.Vector3(1, 0, 0).cross(v)).premultiply(corps.matrix)
      barre.quaternion.setFromRotationMatrix(barre.matrix)
    }
    const t = s * (K - 1), k = Math.min(Math.floor(t), K - 2), u = t - k, u2 = u * u, u3 = u2 * u
    const w = [(-u3 + 2 * u2 - u) / 2, (3 * u3 - 5 * u2 + 2) / 2, (-3 * u3 + 4 * u2 + u) / 2, (u3 - u2) / 2], id = [k - 1, k, k + 1, k + 2]
    if (k === 0) { w[1] += 2 * w[0]; w[2] -= w[0]; w[0] = 0; id[0] = 0 }
    if (k === K - 2) { w[2] += 2 * w[3]; w[1] -= w[3]; w[3] = 0; id[3] = K - 1 }
    for (const P of pieces) {
      if (!P.q || !P.meshes[0].visible) continue
      const n = P.e.nv * 3, q = P.q, p = P.p, [a0, a1, a2, a3] = id.map(x => x * n), [w0, w1, w2, w3] = w.map(x => x * D.q)
      for (let j = 0; j < n; j++) p[j] = q[a0 + j] * w0 + q[a1 + j] * w1 + q[a2 + j] * w2 + q[a3 + j] * w3
      P.g.attributes.position.needsUpdate = true; normales(P.g)
    }
    faite = s
  }

  // ── État envoyé par la page ────────────────────────────────────────────────
  // couches {muscle, os, ligament}, profondeur (couches retirées), caches (Set),
  // seuls (Set ou null), selection, attaches (bool), roles ({nom: 1|2|3} ou null),
  // couleur ('travail' | 'etirement' | 'naturel')
  let etat = { couches: { muscle: true, os: true, ligament: true }, profondeur: 0, caches: new Set(), seuls: null, selection: null, attaches: false, roles: null, couleur: 'naturel' }
  let survol = null, ancre = null // survol : pièce sous la souris ; ancre : point du modèle où accrocher le nom du muscle sélectionné
  let rendu = true, zones = [], pulse = null // pulse : muscle sélectionné, qui s'éclaircit et revient en boucle
  const calme = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const col = new THREE.Color(), cB = new THREE.Color('#2f6fb5'), cN = new THREE.Color('#d9d2c8'), cR = new THREE.Color('#c81e1e')

  function peindre() {
    pulse = null
    for (const P of pieces) {
      const sel = etat.selection === P.b
      if (P.ty !== 'muscle') { for (const m of P.meshes) m.material = sel ? (P.ty === 'os' ? mOsSel : mLigSel) : P.mat; continue }
      const u = P.mat.userData, role = etat.roles?.[P.b] || 0
      if (etat.couleur === 'etirement') {
        if (P.mes && role) { const x = THREE.MathUtils.clamp((valeur(P.mes.l, phase) - 1) / 0.3, -1, 1); col.copy(cN).lerp(x > 0 ? cR : cB, Math.abs(x)); u.teinte.value.copy(col); u.sombre.value.copy(col).multiplyScalar(0.42) }
        else { u.teinte.value.set('#c9c2b8'); u.sombre.value.set('#8b847b') }
      } else {
        const t = etat.couleur === 'naturel' ? NATUREL : role === 1 ? ROUGE : role === 2 ? ORANGE : NEUTRE
        u.teinte.value.set(t[0]); u.sombre.value.set(t[1])
      }
      // Seul à l'écran ou montré avec ses attaches : inutile de le signaler
      u.actif.value = survol?.b === P.b ? 0.5 : 0
      if (sel && !etat.attaches && etat.seuls?.size !== 1) pulse = u.actif
      const clair = sel && etat.attaches
      if (P.mat.transparent !== clair) { P.mat.transparent = clair; P.mat.opacity = clair ? 0.3 : 1; P.mat.depthWrite = !clair; P.mat.needsUpdate = true }
    }
    rendu = true
  }
  function visibles() {
    const { couches, seuls, caches, profondeur } = etat
    const osSeul = seuls && pieces.some(P => P.ty === 'os' && seuls.has(P.b))
    const muscleVisible = !seuls && couches.muscle && !profondeur
    for (const P of pieces) {
      const couche = P.ty === 'tendon' ? 'ligament' : P.ty
      const v = seuls ? seuls.has(P.b) || (P.ty === 'os' && couches.os && !osSeul) : couches[couche] && !caches.has(P.b) && !(P.e.co && P.e.co <= profondeur)
      for (const m of P.meshes) { m.visible = v; m.castShadow = P.ty !== 'os' || !muscleVisible }
    }
    for (const m of cibles) if (m.userData.os) { m.visible = couches.os; m.castShadow = !muscleVisible }
    faite = -1; rendu = true
  }
  function montrerZones() {
    for (const m of zones) { m.parent.remove(m); m.geometry.dispose(); m.material.dispose() }
    zones = []
    const z = etat.attaches && etat.selection && D.zones?.[etat.selection]
    if (z) for (const [cle, couleur] of [['o', COULEUR_ORIGINE], ['e', COULEUR_TERMINAISON]]) {
      if (!z[cle]) continue
      const { g } = geometrie({ ...z[cle], nv: z[cle].p[1] / 3 })
      const mat = new THREE.MeshStandardMaterial({ color: couleur, roughness: 0.6, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, emissive: couleur, emissiveIntensity: 0.25 })
      for (const parent of [droit, gauche]) { const m = new THREE.Mesh(g, mat); m.renderOrder = 1; parent.add(m); zones.push(m) }
    }
    rendu = true
  }

  // ── Caméra ─────────────────────────────────────────────────────────────────
  // refaire : dernier cadrage demandé, rejoué si la zone change de taille (fiche qui s'ouvre)
  let vol = null, refaire = null
  // La caméra tourne autour du corps (angles + distance) au lieu de le traverser
  function voler(pos, cible, direct) {
    const a = new THREE.Spherical().setFromVector3(cam.position.clone().sub(ctl.target)), b = new THREE.Spherical().setFromVector3(pos.clone().sub(cible))
    if (a.radius < 0.01) a.copy(b)
    b.theta = a.theta + Math.atan2(Math.sin(b.theta - a.theta), Math.cos(b.theta - a.theta))
    vol = { a, b, c: ctl.target.clone(), d: cible, debut: direct ? -Infinity : performance.now() }
  }
  function vue(nom, direct) {
    refaire = d => vue(nom, d)
    const [p, t] = (scene ? scene.vues : VUES[mouvement ? 'mouvement' : 'atlas'])[nom], c = new THREE.Vector3(...t)
    // L'atlas doit tenir en hauteur comme en largeur ; le mouvement est surtout large
    const k = mouvement ? (cam.aspect < 1 ? 1.75 : 1) : Math.max(1, 0.62 / cam.aspect)
    voler(c.clone().add(new THREE.Vector3(...p).sub(c).multiplyScalar(k)), c, direct)
  }
  // Approche la caméra d'un ensemble de pièces, sous l'angle où elles se voient le mieux
  function cadrer(noms, direct) {
    const L = pieces.filter(P => noms.has(P.b)); if (!L.length || mouvement) return
    refaire = d => cadrer(noms, d)
    corps.updateWorldMatrix(true, true)
    const boule = new THREE.Box3(), dir = new THREE.Vector3(), v = new THREE.Vector3()
    for (const P of L) {
      const b = new THREE.Box3().setFromBufferAttribute(P.g.attributes.position).applyMatrix4(P.meshes[0].matrixWorld)
      boule.union(b)
      dir.addScaledVector(v.set(P.e.v[0], P.e.v[2], -P.e.v[1]), P.e.nv)
    }
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1)
    dir.normalize(); if (Math.abs(dir.y) > 0.9) dir.set(dir.x, 0.8, dir.z + 0.3).normalize()
    const s = boule.getBoundingSphere(new THREE.Sphere()), r = Math.max(s.radius, 0.06)
    const dist = Math.max(r / Math.sin(THREE.MathUtils.degToRad(15)) * 1.12 / Math.min(1, cam.aspect), 0.35)
    voler(s.center.clone().addScaledVector(dir, dist), s.center.clone(), direct)
  }

  // ── Souris : clic, nom au survol, zoom à deux doigts ───────────────────────
  const ray = new THREE.Raycaster(), { bulles } = rappels; let bas = null, attente = 0, repos = null
  function viser(x, y) {
    const r = canvas.getBoundingClientRect()
    ray.setFromCamera(new THREE.Vector2((x - r.left) / r.width * 2 - 1, 1 - (y - r.top) / r.height * 2), cam)
    const h = ray.intersectObjects(cibles.filter(m => m.visible), false)[0]
    if (!h) return null
    const lieu = { mesh: h.object, i: h.face.a }
    if (h.object.userData.P) return { b: h.object.userData.P.b, ...lieu }
    const n = h.object.userData.os.noms; let k = 0
    while (k + 1 < n.length && n[k + 1][0] <= h.faceIndex) k++
    return { b: base(n[k][1]), ...lieu }
  }
  // Écrit un nom au-dessus d'un point de la zone 3D, sans déborder sur les côtés
  function ecrire(bulle, b, x, y) {
    bulle.style.display = b ? 'block' : 'none'
    if (!b) return
    const texte = rappels.nom(b)
    if (bulle.textContent !== texte) bulle.textContent = texte
    const l = bulle.offsetWidth, h = bulle.offsetHeight
    bulle.style.transform = `translate(${Math.round(Math.max(8, Math.min(boite.clientWidth - l - 8, x - l / 2)))}px,${Math.round(Math.max(8, y - h - 14))}px)`
  }
  function survoler(v, x, y) {
    if (v?.b !== survol?.b) { survol = v; peindre() }
    ecrire(bulles.survol, v && v.b !== etat.selection ? v.b : null, x, y)
  }
  const finSurvol = () => { clearTimeout(attente); repos = null; if (survol) survoler(null) }
  const surBouge = e => {
    if (e.pointerType !== 'mouse' || e.buttons) return finSurvol()
    const { clientX: x, clientY: y } = e
    if (repos && Math.hypot(x - repos[0], y - repos[1]) > 12) finSurvol()
    clearTimeout(attente)
    attente = setTimeout(() => { const r = canvas.getBoundingClientRect(); repos = [x, y]; survoler(viser(x, y), x - r.left, y - r.top) }, 250)
  }
  const point = new THREE.Vector3()
  function suivreSelection() {
    if (!ancre) return
    point.fromBufferAttribute(ancre.mesh.geometry.attributes.position, ancre.i).applyMatrix4(ancre.mesh.matrixWorld).project(cam)
    const dedans = ancre.mesh.visible && Math.abs(point.x) < 1 && Math.abs(point.y) < 1 && point.z < 1
    ecrire(bulles.selection, dedans ? ancre.b : null, (point.x + 1) / 2 * boite.clientWidth, (1 - point.y) / 2 * boite.clientHeight)
  }
  // Muscle choisi dans une liste : le nom s'accroche au point le plus proche de son centre
  function ancrer(b) {
    if (ancre?.b === b) return
    const P = b && pieces.find(p => p.b === b)
    ancre = null; ecrire(bulles.selection, null)
    if (!P) return
    const pos = P.g.attributes.position, c = P.g.boundingSphere.center; let i = 0, mieux = Infinity
    for (let k = 0; k < pos.count; k++) { const d = point.fromBufferAttribute(pos, k).distanceToSquared(c); if (d < mieux) { mieux = d; i = k } }
    ancre = { b, mesh: P.meshes[0], i }
  }
  const libre = () => { refaire = null; vol = null; finSurvol() }
  ctl.addEventListener('start', libre)
  ctl.addEventListener('change', () => { rendu = true }) // la molette bouge la caméra hors de la boucle d'affichage
  const surBas = e => { bas = [e.clientX, e.clientY] }
  const surHaut = e => {
    if (!bas || Math.hypot(e.clientX - bas[0], e.clientY - bas[1]) > 5) return
    ancre = viser(e.clientX, e.clientY)
    if (!ancre) ecrire(bulles.selection, null)
    rendu = true
    rappels.surClic(ancre ? ancre.b : null)
  }
  canvas.addEventListener('pointerdown', surBas); canvas.addEventListener('pointerup', surHaut)
  canvas.addEventListener('pointermove', surBouge); canvas.addEventListener('pointerleave', finSurvol)

  // Pincement du pavé tactile : Chrome envoie une molette avec ctrlKey, Safari ses propres gestes.
  // Les deux deviennent un zoom du modèle, jamais de la page.
  const zoomer = (rapport, e) => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 * Math.log(rapport) / Math.log(0.95), clientX: e.clientX, clientY: e.clientY, cancelable: true }))
  let echelle = 1
  const surPince = e => {
    if (!e.ctrlKey) return
    e.preventDefault(); e.stopPropagation()
    zoomer(Math.exp(THREE.MathUtils.clamp(e.deltaY, -25, 25) * 0.01), e)
  }
  const surGeste = e => {
    e.preventDefault()
    if (navigator.maxTouchPoints) return // écran tactile : déjà géré par OrbitControls
    if (e.type === 'gesturechange') zoomer(echelle / e.scale, e)
    echelle = e.type === 'gesturechange' ? e.scale : 1
  }
  boite.addEventListener('wheel', surPince, { capture: true, passive: false })
  boite.addEventListener('gesturestart', surGeste); boite.addEventListener('gesturechange', surGeste)

  function taille() {
    const w = boite.clientWidth, h = boite.clientHeight
    if (!w || !h) return
    R.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); rendu = true
    refaire?.()
  }
  const obs = new ResizeObserver(taille); obs.observe(boite); taille()

  // ── Boucle d'affichage : ne dessine que s'il se passe quelque chose ────────
  let debutPulse = 0, av = performance.now(), n = 0, lent = 0, arret = 0
  function boucle() {
    arret = requestAnimationFrame(boucle)
    const t = performance.now(), dt = Math.min(0.05, (t - av) / 1000); av = t
    let sens = ''
    if (jeu) { // aller, pause, retour, pause
      T = (T + dt * vitesse) % (aller + tenue + retour + fin)
      const k = T < aller ? 0 : T < aller + tenue ? 1 : T < aller + tenue + retour ? 2 : 3
      phase = [doux(Math.min(1, T / aller)), 1, 1 - doux(Math.min(1, Math.max(0, (T - aller - tenue) / retour))), 0][k]
      sens = textes[k]
    }
    if (vol) {
      const x = Math.min(1, (t - vol.debut) / 700), e = doux(x), { lerp } = THREE.MathUtils
      ctl.target.lerpVectors(vol.c, vol.d, e)
      cam.position.setFromSpherical(new THREE.Spherical(lerp(vol.a.radius, vol.b.radius, e), lerp(vol.a.phi, vol.b.phi, e), lerp(vol.a.theta, vol.b.theta, e))).add(ctl.target)
      if (x >= 1) vol = null
      rendu = true
    }
    if (mouvement && (faite !== phase || rendu)) {
      const change = faite !== phase
      poserPhase(phase)
      if (etat.couleur === 'etirement') peindre()
      if (change) rappels.surPhase?.(phase, `${sens ? sens + ' · ' : ''}${scene?.angle || 'coude'} ${Math.round(D.phases[Math.round(phase * (D.phases.length - 1))].coude)}°`)
    }
    if (pulse) pulse.value = calme ? 0.6 : 0.5 - 0.5 * Math.cos((t - debutPulse) / 1400 * 2 * Math.PI)
    const bouge = ctl.update()
    if (bouge || rendu || jeu || pulse) {
      if (!mouvement) {
        const a = Math.atan2(cam.position.x - ctl.target.x, cam.position.z - ctl.target.z) + 0.5
        sun.position.set(Math.sin(a) * 3, 2.9, Math.cos(a) * 3); contre.position.set(-Math.sin(a) * 2, 1.2, -Math.cos(a) * 2)
      }
      if (rendu || bouge || (jeu && n % 3 === 0)) R.shadowMap.needsUpdate = true
      R.render(sc, cam)
      suivreSelection()
      // Si l'appareil peine pendant l'animation ou la pulsation, baisse la netteté par paliers
      if ((jeu || pulse) && !document.hidden) { lent = lent * 0.95 + dt * 0.05; if (n % 60 === 59 && lent > 0.029 && lent < 0.048 && dpr > 1) { dpr = Math.max(1, dpr - 0.25); R.setPixelRatio(dpr); taille() } }
    }
    rendu = false; n++
  }

  vue(mouvement ? 'trois' : 'face', true); peindre(); visibles(); boucle()
  return {
    mouvement, pieces,
    appliquer(suite) {
      if (suite.selection !== etat.selection) debutPulse = performance.now()
      etat = { ...etat, ...suite }; ancrer(etat.selection); if (survol?.b === etat.selection) ecrire(bulles.survol, null); peindre(); visibles(); montrerZones()
    },
    vue, cadrer,
    jouer(x) { jeu = x; rendu = true },
    aller(x) { jeu = false; phase = x; rendu = true },
    vitesse(x) { vitesse = x },
    detruire() {
      cancelAnimationFrame(arret); obs.disconnect(); ctl.dispose()
      canvas.removeEventListener('pointerdown', surBas); canvas.removeEventListener('pointerup', surHaut)
      canvas.removeEventListener('pointermove', surBouge); canvas.removeEventListener('pointerleave', finSurvol)
      boite.removeEventListener('wheel', surPince, { capture: true })
      boite.removeEventListener('gesturestart', surGeste); boite.removeEventListener('gesturechange', surGeste)
      clearTimeout(attente); ecrire(bulles.survol, null); ecrire(bulles.selection, null)
      sc.traverse(o => { o.geometry?.dispose(); if (o.material) [].concat(o.material).forEach(m => m.dispose()) })
      sc.environment.dispose(); sun.shadow.map?.dispose(); R.dispose()
    },
  }
}
