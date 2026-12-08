import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";
// Notification du 1er du mois : « Ton bilan de <mois> est prêt ».
// Envoyée aux joueurs dont un programme couvrait le mois précédent.
const cleDe = (v: string) => { try { return JSON.parse(Deno.env.get(v) ?? "{}").default; } catch { return undefined; } };
const SB_SECRET = cleDe("SUPABASE_SECRET_KEYS") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const SB_PUBLIC = cleDe("SUPABASE_PUBLISHABLE_KEYS") ?? Deno.env.get("SUPABASE_ANON_KEY");

webpush.setVapidDetails("mailto:wehrey.arthur@gmail.com", Deno.env.get("VAPID_PUBLIC_KEY")!, Deno.env.get("VAPID_PRIVATE_KEY")!);

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const iso = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;

Deno.serve(async (req) => {
  try {
    // Autorisé : la tâche planifiée (secret) ou le coach
    const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const cronOk = !!Deno.env.get("CRON_SECRET") && req.headers.get("x-cron-secret") === Deno.env.get("CRON_SECRET");
    if (!cronOk && bearer !== SB_SECRET) {
      const sbUser = createClient(Deno.env.get("SUPABASE_URL")!, SB_PUBLIC!, {
        global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
      });
      const { data: estCoach } = await sbUser.rpc("is_coach");
      if (estCoach !== true) return new Response("forbidden", { status: 403 });
    }
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, SB_SECRET!);

    // Mois précédent (dates en UTC, suffisant à la journée près)
    const now = new Date();
    const debut = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const fin = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    const nomMois = MOIS[debut.getUTCMonth()];

    const { data: setting } = await supabase.from("app_settings").select("value").eq("key", "coach_user_id").maybeSingle();
    let q = supabase.from("push_subscriptions").select("user_id, subscription");
    if (setting?.value) q = q.neq("user_id", setting.value);
    const { data: subs } = await q;
    if (!subs?.length) return new Response(JSON.stringify({ envoyes: 0 }), { status: 200 });

    const { data: clients } = await supabase.from("clients").select("id, user_id").in("user_id", [...new Set(subs.map((s: any) => s.user_id))]);
    const clientDe: Record<string, string> = {};
    (clients || []).forEach((c: any) => { clientDe[c.user_id] = c.id; });
    const ids = Object.values(clientDe);
    const { data: progs } = ids.length
      ? await supabase.from("programmes").select("client_id, date_debut, semaines").in("client_id", ids).not("date_debut", "is", null)
      : { data: [] };
    const concernes = new Set(
      (progs || []).filter((p: any) => {
        const d = new Date(p.date_debut + "T00:00:00Z");
        const f = new Date(d.getTime() + (p.semaines || 0) * 7 * 86400000);
        return iso(d) <= iso(fin) && iso(f) > iso(debut);
      }).map((p: any) => p.client_id),
    );

    const payload = JSON.stringify({
      titre: `Ton bilan de ${nomMois} est prêt`,
      corps: "Séances, records, forme : regarde ton mois en un coup d'œil.",
      lien: "/client/bilan",
    });
    const cibles = subs.filter((s: any) => concernes.has(clientDe[s.user_id]));
    const res = await Promise.allSettled(cibles.map((s: any) => webpush.sendNotification(s.subscription, payload)));
    const envoyes = res.filter((r) => r.status === "fulfilled").length;
    console.error(`[bilan-mensuel] ${nomMois} : ${envoyes}/${cibles.length} envoyés`);
    return new Response(JSON.stringify({ envoyes, cibles: cibles.length }), { status: 200 });
  } catch (e) {
    console.error("[bilan-mensuel] erreur", e);
    return new Response("error", { status: 500 });
  }
});
