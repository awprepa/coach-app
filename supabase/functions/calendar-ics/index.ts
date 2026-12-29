import { createClient } from "npm:@supabase/supabase-js@2";
// Clés Supabase : nouvelles clés (sb_secret_ / sb_publishable_), anciennes en secours
const cleDe = (v: string) => { try { return JSON.parse(Deno.env.get(v) ?? "{}").default; } catch { return undefined; } };
const SB_SECRET = cleDe("SUPABASE_SECRET_KEYS") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const SB_PUBLIC = cleDe("SUPABASE_PUBLISHABLE_KEYS") ?? Deno.env.get("SUPABASE_ANON_KEY");


// ── Calendrier ICS dynamique ──────────────────────────────────────────────────
// GET /calendar-ics?jeton=<secret>      → séances personnelles + équipe
// GET /calendar-ics?client_id=<uuid>   → ancien lien, sans secret : aucune donnée,
//                                        seulement un rappel de refaire l'abonnement
// Retourne un fichier .ics avec tous les événements du client.
// Utilisé comme lien d'abonnement webcal — Apple/Google Calendar poll cette URL
// et synchronise automatiquement (ajouts ET suppressions).
// Sécurité : l'identifiant d'un client circule dans l'appli, ce n'est pas un secret.
// Toute donnée demande donc le jeton du client
// (table calendrier_jetons, illisible depuis l'appli ; supprimer la ligne = lien coupé).

const SUPABASE_URL  = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY   = SB_SECRET!;

function pad(n: number) { return String(n).padStart(2, "0"); }

function formatICSDate(dateStr: string): string {
  // dateStr = "YYYY-MM-DD" → "YYYYMMDD"
  return dateStr.replace(/-/g, "");
}

function nextDay(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + 1);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
}

function escapeICS(str: string): string {
  return (str || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

// RFC 7986 COLOR property — noms CSS3 reconnus par Apple Calendar
const EVENT_COLORS: Record<string, string> = {
  seance:       "black",      // Noir AWprepa
  entrainement: "orange",     // Orange
  match:        "yellow",     // Jaune
  combat:       "red",        // Rouge
  competition:  "purple",     // Violet
  repos:        "darkgray",   // Gris
  autre:        "teal",       // Teal
};

function eventColor(type: string): string {
  return EVENT_COLORS[type] ?? "black";
}

const LIBELLES: Record<string, string> = {
  seance: "Séance", entrainement: "Entraînement", collectif: "Collectif", muscu: "Musculation",
  match: "Match", combat: "Combat", competition: "Compétition", course: "Course", vitesse: "Vitesse",
  prevention: "Prévention", recup: "Récupération", test: "Tests", repos: "Repos",
};

// Heure de fin, sans dépasser minuit
function heureFin(heure: string, dureeMin: number): string {
  const [h, m] = heure.split(":").map(Number);
  const t = Math.min(h * 60 + m + dureeMin, 23 * 60 + 59);
  return `${pad(Math.floor(t / 60))}${pad(t % 60)}00`;
}

// Règles de changement d'heure, pour que l'agenda affiche l'heure de Paris
const FUSEAU = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Paris",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "TZNAME:CEST", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "TZNAME:CET", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
  "END:VTIMEZONE",
];

function titreMatch(adversaire: string | null, domicile: boolean | null): string {
  return `Match${adversaire ? ` contre ${adversaire}` : ""}${domicile === false ? " (extérieur)" : domicile ? " (domicile)" : ""}`;
}

function generateICS(events: any[], clientPrenom: string): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//AWprepa//AWprepa//FR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:AWprepa — ${escapeICS(clientPrenom)}`,
    "X-WR-CALDESC:Calendrier d'entraînement AWprepa",
    "X-PUBLISHED-TTL:PT6H",   // Apple Calendar re-poll toutes les 6h
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H",
    "X-APPLE-CALENDAR-COLOR:#333333",  // Couleur du calendrier AWprepa (niveau global)
  ];

  lines.push(...FUSEAU);
  const tampon = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");

  for (const ev of events) {
    const heure = ev.heure ? String(ev.heure).slice(0, 5) : null;
    const evLines = [
      "BEGIN:VEVENT",
      `UID:awprepa-${ev.id}@awprepa.com`,
      `DTSTAMP:${tampon}`,
      ...(heure ? [
        `DTSTART;TZID=Europe/Paris:${formatICSDate(ev.date)}T${heure.replace(":", "")}00`,
        `DTEND;TZID=Europe/Paris:${formatICSDate(ev.date)}T${heureFin(heure, ev.duree_min || 90)}`,
      ] : [
        `DTSTART;VALUE=DATE:${formatICSDate(ev.date)}`,
        `DTEND;VALUE=DATE:${nextDay(ev.date)}`,
      ]),
      `SUMMARY:${escapeICS(ev.titre || LIBELLES[ev.type] || "Évènement")}`,
      `COLOR:${eventColor(ev.type)}`,
      `CATEGORIES:${escapeICS(ev.type || "seance")}`,
    ];
    if (ev.lieu) evLines.push(`LOCATION:${escapeICS(ev.lieu)}`);
    if (ev.description) evLines.push(`DESCRIPTION:${escapeICS(ev.description)}`);
    evLines.push("END:VEVENT");
    lines.push(...evLines);
  }

  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

// Séances et matchs de ses groupes, équipe et club au-dessus compris (null = erreur)
async function agendaEquipe(supabase: any, clientId: string): Promise<any[] | null> {
  const [{ data: membres }, { data: groupes }] = await Promise.all([
    supabase.from("groupe_membres").select("groupe_id").eq("client_id", clientId),
    supabase.from("groupes").select("id, parent_id"),
  ]);
  const parent: Record<string, string | null> = {};
  (groupes || []).forEach((g: any) => { parent[g.id] = g.parent_id; });
  const ids = new Set<string>();
  for (const m of (membres || [])) {
    for (let g: string | null = m.groupe_id; g && !ids.has(g); g = parent[g] ?? null) ids.add(g);
  }

  const depuis = new Date(Date.now() - 180 * 86400000).toISOString().slice(0, 10);
  const deGroupe: any[] = [];
  if (ids.size) {
    const { data, error } = await supabase.from("groupe_evenements")
      .select("id, date, heure, type, titre, adversaire, domicile, lieu, duree_min")
      .in("groupe_id", [...ids]).gte("date", depuis).order("date").limit(1000);
    if (error) return null;
    for (const e of (data || [])) deGroupe.push({ ...e, titre: e.type === "match" ? titreMatch(e.adversaire, e.domicile) : e.titre });
  }
  // Compétition suivie à titre individuel (les matchs d'équipe sont déjà là)
  const { data: siens } = await supabase.from("matchs_ffr")
    .select("date_match, heure, equipe_dom, equipe_ext, est_domicile").eq("client_id", clientId).gte("date_match", depuis);
  const joursMatch = new Set(deGroupe.filter(e => e.type === "match").map(e => e.date));
  for (const m of (siens || [])) {
    if (joursMatch.has(m.date_match)) continue;
    deGroupe.push({
      id: `ffr-${m.equipe_dom}-${m.equipe_ext}`.toLowerCase().replace(/[^a-z0-9]+/g, "-"), date: m.date_match, type: "match", duree_min: 100,
      heure: /^\d{2}:\d{2}/.test(m.heure || "") ? m.heure : null,
      titre: titreMatch(m.est_domicile === false ? m.equipe_dom : m.equipe_ext, m.est_domicile),
    });
  }
  return deGroupe;
}

function reponseICS(ics: string): Response {
  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="awprepa-calendrier.ics"',
      "Cache-Control": "no-cache",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

Deno.serve(async (req: Request) => {
  // CORS preflight
  if (req.method === "OPTIONS") {
    return new Response(null, {
      headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "apikey" },
    });
  }

  const url = new URL(req.url);
  const jeton = url.searchParams.get("jeton");

  // Utilise la service role key pour accéder aux données sans auth utilisateur
  const supabase = createClient(SUPABASE_URL, SERVICE_KEY);

  if (!jeton) {
    if (!url.searchParams.has("client_id")) return new Response("Lien de calendrier inconnu", { status: 404 });
    return reponseICS(generateICS([{
      id: "renouveler", date: new Date().toISOString().slice(0, 10), type: "autre",
      titre: "AWprepa : agenda à reconnecter",
      description: "Ce lien n'est plus valable. Ouvre l'appli, onglet Calendrier, puis refais la synchronisation.",
    }], ""));
  }

  const { data: lien } = await supabase.from("calendrier_jetons").select("client_id").eq("jeton", jeton).maybeSingle();
  const clientId = lien?.client_id;
  if (!clientId) {
    return new Response("Lien de calendrier inconnu", { status: 404 });
  }

  // Vérifier que le client existe et récupérer son prénom
  const { data: client, error: clientError } = await supabase
    .from("clients")
    .select("id, prenom, nom")
    .eq("id", clientId)
    .maybeSingle();

  if (clientError || !client) {
    return new Response("Client introuvable", { status: 404 });
  }

  // Récupérer tous ses événements
  const { data: events, error: evError } = await supabase
    .from("evenements")
    .select("id, titre, date, type, description")
    .eq("client_id", clientId)
    .order("date", { ascending: true });

  if (evError) {
    return new Response("Erreur serveur", { status: 500 });
  }

  const deGroupe = await agendaEquipe(supabase, clientId);
  if (!deGroupe) return new Response("Erreur serveur", { status: 500 });

  return reponseICS(generateICS([...(events || []), ...deGroupe], client.prenom || ""));
});
