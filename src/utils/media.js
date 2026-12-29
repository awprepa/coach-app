// Identifiant d'une vidéo YouTube, quel que soit le format du lien (watch, courte, intégrée)
export function youtubeId(url) {
  if (!url) return null
  const m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:embed\/|shorts\/|live\/|watch\?(?:[^#]*&)?v=))([A-Za-z0-9_-]{11})/)
  return m ? m[1] : null
}

const MAX_MO = 15
// Message d'erreur si l'image ne peut pas être utilisée, sinon null
export function imageRefusee(file) {
  if (/\.(heic|heif)$/i.test(file.name) || /hei[cf]/i.test(file.type)) return 'Les photos HEIC de l’iPhone ne s’affichent pas partout. Exporte la photo en JPG, ou fais une capture d’écran, puis réessaie.'
  if (!file.type.startsWith('image/')) return 'Choisis une image ou un GIF. Pour une vidéo, colle un lien YouTube.'
  if (file.size > MAX_MO * 1024 * 1024) return `Ce fichier est trop lourd (${Math.round(file.size / 1048576)} Mo, maximum ${MAX_MO} Mo) : il ralentirait la séance de tes clients.`
  return null
}
