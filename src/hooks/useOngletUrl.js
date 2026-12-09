import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

// Onglet gardé dans l'adresse de la page (?onglet=perf) : un rechargement
// (Cmd+R) ou un retour arrière rouvre le même onglet au lieu du premier.
export default function useOngletUrl(param, defaut) {
  const [params, setParams] = useSearchParams()
  const valeur = params.get(param) || defaut
  const changer = useCallback(v => {
    setParams(prec => {
      const p = new URLSearchParams(prec)
      if (v === defaut || v == null) p.delete(param); else p.set(param, v)
      return p
    }, { replace: true })
  }, [param, defaut, setParams])
  return [valeur, changer]
}
