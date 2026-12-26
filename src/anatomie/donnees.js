// Lecture des modèles 3D compactés (écarts entre valeurs voisines, octets rangés
// par plan, puis gzip). Fabriqués par video-montages/anatomie-3d/atlas.
const VERSION = 2 // à augmenter quand les fichiers de public/anatomie changent
const enCours = {}

export function chargerJson(nom) {
  const cle = `${nom}.json`
  if (!enCours[cle]) {
    enCours[cle] = fetch(`/anatomie/${cle}?v=${VERSION}`)
      .then(r => { if (!r.ok) throw new Error(`Modèle ${nom} introuvable`); return r.json() })
      .catch(e => { delete enCours[cle]; throw e })
  }
  return enCours[cle]
}

export async function chargerModele(nom) {
  const [D, rep] = await Promise.all([chargerJson(nom), fetch(`/anatomie/${nom}.bin?v=${VERSION}`)])
  if (!rep.ok) throw new Error(`Modèle ${nom} introuvable`)
  const buf = await new Response(rep.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  return { D, lire: desc => decoder(buf, desc) }
}

function decoder(buf, [debut, n, octets, pas, cles]) {
  const src = new Uint8Array(buf, debut, n * octets)
  const x = octets === 1 ? new Uint8Array(n) : octets === 2 ? new Uint16Array(n) : new Uint32Array(n)
  for (let b = 0; b < octets; b++) for (let i = 0, o = b * n, d = 8 * b; i < n; i++) x[i] |= src[o + i] << d
  const m = n / cles
  for (let k = 0; k < cles; k++) {
    const o = k * m
    for (let i = pas; i < m; i++) x[o + i] += x[o + i - pas]
    if (k) for (let i = 0; i < m; i++) x[o + i] += x[o - m + i]
  }
  return x
}
export const signe = x => new Int16Array(x.buffer)
