import { supabase } from '../supabase'

// Invite un client à choisir son mot de passe. Renvoie l'erreur, ou null.
// - Déjà un compte : mail « mot de passe oublié ».
// - Pas encore de compte : ce mail-là ne partirait pas (et sans erreur), on crée
//   donc le compte. Le repère `mot_de_passe_a_choisir` amène la personne sur la
//   page de choix du mot de passe (voir AuthGate), au lieu de l'accueil.
export async function inviterClient({ email, prenom, nom, user_id }) {
  const retour = window.location.origin + '/login' // seule adresse autorisée dans Supabase
  const { error } = user_id
    ? await supabase.auth.resetPasswordForEmail(email, { redirectTo: retour })
    : await supabase.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true, emailRedirectTo: retour, data: { prenom, nom, mot_de_passe_a_choisir: true } },
      })
  return error || null
}
