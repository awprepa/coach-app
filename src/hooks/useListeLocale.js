import { useEffect, useState } from 'react'

// Ensemble de noms gardé sur cet ordinateur (ex. dossiers encore vides, qui
// n'existent en base qu'une fois un modèle rangé dedans).
export default function useListeLocale(cle) {
  const [noms, setNoms] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem(cle)) || []) } catch { return new Set() }
  })
  useEffect(() => { localStorage.setItem(cle, JSON.stringify([...noms])) }, [cle, noms])
  return [noms, setNoms]
}
