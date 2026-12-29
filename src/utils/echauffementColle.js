const newId = () => Math.random().toString(36).slice(2)

// Lit un échauffement collé depuis Excel ou un texte :
// - colonnes « Exercice, Reps, Bloc, Tours » séparées par des tabulations ;
// - lignes simples « Gainage 30 s », suivies ou non de « 3 tours » ;
// - « Gainage 30 s ] 3 tours ».
export function lireEchauffementColle(texte) {
  function splitNomReps(str) {
    const m = str.match(/^(.*?)\s+(\d*[xX]\d+(?:[/.]\w)?|\d+\s*(?:s|min|sec|reps?))\s*$/i)
    return m ? { nom: m[1].trim(), reps: m[2].trim() } : { nom: str.trim(), reps: '' }
  }

  const result = []
  let pending = []   // lignes accumulées en attente d'un « X tours »
  let groupIdx = 0
  const flushPending = tours => {
    if (!pending.length) return
    if (tours) {
      const letter = String.fromCharCode(65 + groupIdx)
      pending.forEach(l => { l.groupe = letter; l.tours = tours })
      groupIdx++
    }
    result.push(...pending)
    pending = []
  }

  for (const brute of (texte || '').split('\n')) {
    const row = brute.trim()
    if (!row || /^[-–—]+$/.test(row) || /^(échauffement|echauffement|début)/i.test(row)) continue

    // Ligne « X tours » seule : s'applique aux lignes en attente
    const toursOnly = row.match(/^(\d+)\s*tours?\s*$/i)
    if (toursOnly) { flushPending(parseInt(toursOnly[1])); continue }

    // Colonnes : une case vide reste une case vide, sinon tout se décale
    const cols = brute.replace(/\s+$/, '').split('\t').map(c => c.trim())
    if (cols.length >= 2 && cols[0]) {
      if (/^(exercices?|noms?|mouvements?)$/i.test(cols[0])) continue // ligne de titres
      flushPending(null)
      const groupe = /^[A-Za-z]{1,2}$/.test(cols[2] || '') ? cols[2].toUpperCase() : null
      result.push({ id: newId(), nom: cols[0], reps: cols[1], groupe, tours: groupe ? parseInt(cols[3]) || null : null })
      continue
    }

    const bracketMatch = row.match(/^(.+?)\s*\]\s*(\d+)\s*tours?\s*$/i)
    if (bracketMatch) {
      flushPending(null)
      result.push({ id: newId(), ...splitNomReps(bracketMatch[1]), groupe: String.fromCharCode(65 + groupIdx), tours: parseInt(bracketMatch[2]) })
      groupIdx++
      continue
    }

    pending.push({ id: newId(), ...splitNomReps(row), groupe: null, tours: null })
  }
  flushPending(null)

  // Le nombre de tours d'un bloc vaut pour toutes ses lignes
  const toursByGroup = {}
  result.forEach(l => { if (l.groupe && l.tours) toursByGroup[l.groupe] = l.tours })
  return result.map(l => l.groupe ? { ...l, tours: toursByGroup[l.groupe] || null } : l)
}
