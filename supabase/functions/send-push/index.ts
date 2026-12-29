import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";
// Clés Supabase : nouvelles clés (sb_secret_ / sb_publishable_), anciennes en secours
const cleDe = (v: string) => { try { return JSON.parse(Deno.env.get(v) ?? "{}").default; } catch { return undefined; } };
const SB_SECRET = cleDe("SUPABASE_SECRET_KEYS") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const SB_PUBLIC = cleDe("SUPABASE_PUBLISHABLE_KEYS") ?? Deno.env.get("SUPABASE_ANON_KEY");


const VAPID_PUBLIC  = Deno.env.get("VAPID_PUBLIC_KEY")!;
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY")!;
webpush.setVapidDetails("mailto:wehrey.arthur@gmail.com", VAPID_PUBLIC, VAPID_PRIVATE);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  // Répondre au preflight CORS sans lire le body
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  // Appel autorisé : joueur ou coach connecté (jeton de session), ou une autre fonction (clé secrète)
  const jeton = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "")
  let autorise = !!SB_SECRET && (jeton === SB_SECRET || req.headers.get("apikey") === SB_SECRET)
  let appelant: string | null = null // joueur ou coach connecté ; null = autre fonction
  if (!autorise && jeton.startsWith("eyJ")) {
    const { data } = await createClient(Deno.env.get("SUPABASE_URL")!, SB_PUBLIC!).auth.getUser(jeton)
    appelant = data?.user?.id ?? null
    autorise = !!appelant
  }
  if (!autorise) return new Response("Forbidden", { status: 403, headers: corsHeaders })

  console.error("[send-push] ► invoquée, method:", req.method);
  try {
    const body = await req.json();

    const record = body?.record;
    if (!record) {
      console.error("[send-push] ⚠ record manquant dans le body");
      return new Response("no record", { status: 200, headers: corsHeaders });
    }

    console.error("[send-push] destinataire_id:", record.destinataire_id);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      SB_SECRET!
    );

    // Un joueur ne peut écrire qu'au coach (ou à lui-même) ; le coach, à tout le monde
    if (appelant && appelant !== record.destinataire_id) {
      const { data: reglage } = await supabase.from("app_settings").select("value").eq("key", "coach_user_id").maybeSingle();
      const coach = String(reglage?.value ?? "").replace(/"/g, "").trim();
      if (!coach || (appelant !== coach && record.destinataire_id !== coach)) {
        return new Response("Forbidden", { status: 403, headers: corsHeaders });
      }
    }

    const { data: subs, error: subErr } = await supabase
      .from("push_subscriptions")
      .select("id, subscription")
      .eq("user_id", record.destinataire_id);

    if (subErr) {
      console.error("[send-push] Erreur lecture push_subscriptions:", subErr);
      return new Response("db error", { status: 500, headers: corsHeaders });
    }

    console.error("[send-push] subscriptions trouvées:", subs?.length ?? 0);
    if (!subs?.length) return new Response("no subscription", { status: 200, headers: corsHeaders });

    const payload = JSON.stringify({
      titre: record.titre,
      corps: record.corps || "",
      lien: record.lien || "/",
    });

    const results = await Promise.allSettled(
      subs.map(({ subscription }) => webpush.sendNotification(subscription, payload))
    );

    results.forEach((r, i) => {
      if (r.status === "rejected") console.error(`[send-push] push #${i} échoué:`, r.reason);
      else console.error(`[send-push] push #${i} envoyé ✓`);
    });

    // Appareils qui n'existent plus (appli supprimée, autorisation retirée) : on les oublie
    const morts = subs.filter((_, i) => {
      const r = results[i];
      return r.status === "rejected" && [404, 410].includes((r.reason as { statusCode?: number })?.statusCode ?? 0);
    }).map((s) => s.id);
    if (morts.length) await supabase.from("push_subscriptions").delete().in("id", morts);

    const envoyes = results.filter((r) => r.status === "fulfilled").length;
    return new Response(envoyes ? "sent" : "not delivered", { status: 200, headers: corsHeaders });
  } catch (e) {
    console.error("[send-push] ✗ exception:", String(e));
    return new Response(String(e), { status: 500, headers: corsHeaders });
  }
});
