import { createElement } from 'react'
import SchemaTerrainView from '../components/SchemaTerrainView'

// Fiche d'un schéma type en image (PNG), même mise en page que la fiche du
// calculateur de course (CalculateurCourse.js, creerFiche) : bandeau anthracite,
// chiffres clés (si le schéma a un réglage de course), consignes, schéma, séance.
// Dessinée en SVG puis convertie en image dans le navigateur, puis téléchargée.

const esc = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const POLICE = '-apple-system, BlinkMacSystemFont, Segoe UI, Roboto, Helvetica, Arial, sans-serif'
const duree = sec => (sec < 60 ? `${sec} s` : `${Math.floor(sec / 60)} min${sec % 60 ? ` ${String(sec % 60).padStart(2, '0')}` : ''}`)

export async function exporterFicheSchema({ nom, contenu = [], schema }) {
  const W = 1179, H = 2556, M = 80, HAUT = 230, PIED = 230
  const mesure = document.createElement('canvas').getContext('2d')
  const largeur = (t, taille, gras = 600) => { mesure.font = `${gras} ${taille}px ${POLICE}`; return mesure.measureText(t).width }
  // Taille de police réduite si le texte dépasse la largeur disponible
  const ajuste = (t, taille, gras, min) => Math.max(min, Math.min(taille, Math.floor(taille * (W - 2 * M) / largeur(t, taille, gras))))
  const txt = (x, y, t, { taille = 30, gras = 600, couleur = '#1a1a1a', ancre = 'start', espace = 0 } = {}) =>
    `<text x="${x}" y="${y}" font-size="${taille}" font-weight="${gras}" fill="${couleur}" text-anchor="${ancre}"${espace ? ` letter-spacing="${espace}"` : ''}>${esc(t)}</text>`
  const rubrique = (y, t) => txt(M, y, t.toUpperCase(), { taille: 26, gras: 800, couleur: '#6b7280', espace: 3 })
  const filet = y => `<rect x="${M}" y="${y}" width="${W - 2 * M}" height="2" fill="#e5e7eb"/>`
  const parts = []

  // Bandeau : logo (dessiné ensuite), titre ; liseré jaune
  const BAS_BANDEAU = HAUT + 320
  parts.push(`<rect width="${W}" height="${BAS_BANDEAU}" fill="#333333"/>`)
  parts.push(txt(M + 128, HAUT + 64, 'AWPREPA · SÉANCE DE COURSE', { taille: 28, gras: 800, couleur: '#e4f816', espace: 3 }))
  parts.push(txt(M, HAUT + 230, nom, { taille: ajuste(nom, 96, 800, 56), gras: 800, couleur: '#ffffff' }))
  parts.push(`<rect y="${BAS_BANDEAU}" width="${W}" height="14" fill="#e4f816"/>`)
  let y = BAS_BANDEAU + 14

  // Chiffres clés : seulement si le schéma est réglé (effort, récup, répétitions)
  const c = schema?.course || {}
  const reps = Number(c.reps) || 0, effort = Number(c.effort) || 0, recup = Number(c.recup) || 0
  if (effort) {
    y += 100
    const col = (W - 2 * M) / 3
    const cles = [
      ['Effort', `${effort} s`, c.intensite ? `à ${c.intensite} % VMI` : 'de course'],
      ['Récup', `${recup} s`, 'entre deux efforts'],
      ['Répétitions', reps ? `${reps}` : '-', reps ? `${duree(reps * (effort + recup))} au total` : ''],
    ]
    cles.forEach(([l, v, sous], i) => {
      const x = M + i * col + (i ? 36 : 0)
      if (i) parts.push(`<rect x="${M + i * col}" y="${y - 44}" width="2" height="206" fill="#e5e7eb"/>`)
      parts.push(txt(x, y, l.toUpperCase(), { taille: 24, gras: 800, couleur: '#6b7280', espace: 2 }))
      parts.push(txt(x, y + 84, v, { taille: 62, gras: 800 }))
      parts.push(txt(x, y + 134, sous, { taille: 26, couleur: '#6b7280' }))
    })
    y += 206
    parts.push(filet(y))
  }

  // Au programme : les consignes du schéma, la première en gros
  const lignes = contenu.filter(l => l?.texte?.trim())
  if (lignes.length) {
    y += 76
    parts.push(rubrique(y, 'Au programme'))
    lignes.forEach((l, i) => {
      const t = l.texte.trim()
      if (i === 0) {
        y += 74
        parts.push(txt(M, y, t, { taille: ajuste(t, 56, 800, 32), gras: 800 }))
        y += 8
      } else {
        y += 48
        parts.push(txt(M, y, t, { taille: ajuste(t, 32, 600, 22), gras: 600, couleur: '#333333' }))
      }
    })
    const repos = lignes.map(l => l.repos).filter(Boolean).pop()
    if (repos) {
      y += 70
      const t = `Récupération ensuite : ${String(repos).replace(/^r\s*=\s*/, '').replace(/'$/, ' min')}`
      const w = largeur(t, 30, 700) + 36
      parts.push(`<rect x="${M}" y="${y - 42}" width="${w}" height="60" rx="12" fill="#e4f816"/>`)
      parts.push(txt(M + 18, y - 2, t, { taille: 30, gras: 700 }))
    }
  }
  y += 40

  // Le schéma prend toute la place qui reste
  const place = H - PIED - 70 - y
  const TS = Math.min(W - 2 * M, place)
  if (schema && TS > 200) {
    const { renderToStaticMarkup } = await import('react-dom/server')
    const html = renderToStaticMarkup(createElement(SchemaTerrainView, { value: schema, consigne: false, zoom: true, coteMin: 84, etiquettesLibres: true }))
    const dessin = new DOMParser().parseFromString(html, 'text/html').querySelector('svg')
    const sx = (W - TS) / 2
    dessin.removeAttribute('style')
    dessin.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    dessin.setAttribute('x', sx); dessin.setAttribute('y', y); dessin.setAttribute('width', TS); dessin.setAttribute('height', TS)
    parts.push(`<clipPath id="cs"><rect x="${sx}" y="${y}" width="${TS}" height="${TS}" rx="28"/></clipPath><g clip-path="url(#cs)">${new XMLSerializer().serializeToString(dessin)}</g>`)
  }

  // Pied jusqu'au bas de l'écran
  parts.push(`<rect y="${H - PIED}" width="${W}" height="${PIED}" fill="#f5f5f5"/>`)
  parts.push(txt(W - M, H - PIED + 96, 'AWprepa - préparation physique', { taille: 26, gras: 700, couleur: '#333333', ancre: 'end' }))

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${POLICE}"><rect width="${W}" height="${H}" fill="#ffffff"/>${parts.join('')}</svg>`
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = W; canvas.height = H
  const ctx = canvas.getContext('2d')
  ctx.drawImage(image, 0, 0)
  // Logo de l'appli, coins arrondis
  try {
    const logo = new Image(); logo.src = '/apple-touch-icon.png'; await logo.decode()
    ctx.save(); ctx.beginPath(); ctx.roundRect(M, HAUT, 104, 104, 24); ctx.clip(); ctx.drawImage(logo, M, HAUT, 104, 104); ctx.restore()
  } catch (_) {}
  const blob = await new Promise(res => canvas.toBlob(res, 'image/png'))
  const lien = document.createElement('a')
  lien.href = URL.createObjectURL(blob)
  lien.download = `${nom.replace(/[\\/:*?"<>|]/g, '-').trim() || 'seance'}.png`
  document.body.appendChild(lien); lien.click(); lien.remove()
  setTimeout(() => URL.revokeObjectURL(lien.href), 10000)
}
