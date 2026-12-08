/**
 * sync-ffr — synchronise matchs et classements depuis monclubhouse.ffr.fr
 *
 * La structure réelle du site (Next.js App Router / RSC) :
 *   Calendrier : clé "calendarResultsData" → objet par journée { "1": { listTitle, listData:[...] } }
 *   Classement : clé "rankingData"         → tableau [{ position, classementId, competitionEquipeId }]
 *
 * POST body (optionnel) : { groupe_id: "uuid" }  → sync un seul groupe
 * Sans body              → sync tous les groupes avec monclubhouse_url
 * POST body : { client_id: "uuid" } → sync le lien d'un client sans groupe
 *   (clients.monclubhouse_url) ; lignes rangées sous client_id
 */
import { createClient } from "npm:@supabase/supabase-js@2";
// Clés Supabase : nouvelles clés (sb_secret_ / sb_publishable_), anciennes en secours
const cleDe = (v: string) => { try { return JSON.parse(Deno.env.get(v) ?? "{}").default; } catch { return undefined; } };
const SB_SECRET = cleDe("SUPABASE_SECRET_KEYS") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const SB_PUBLIC = cleDe("SUPABASE_PUBLISHABLE_KEYS") ?? Deno.env.get("SUPABASE_ANON_KEY");


const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  SB_SECRET!
);

// ── Extraction depuis le HTML RSC ───────────────────────────────────────────────

/**
 * Extrait un objet JSON commençant par { ou [ depuis une position dans le HTML.
 * Gère les caractères échappés JavaScript (backslash + char suivant).
 */
function extractBracketed(html: string, startIdx: number): string | null {
  const opener = html[startIdx];
  const closer = opener === "{" ? "}" : opener === "[" ? "]" : null;
  if (!closer) return null;

  let depth = 0;
  let i = startIdx;
  while (i < html.length) {
    if (html[i] === "\\") { i += 2; continue; } // skip escaped char
    if (html[i] === opener) depth++;
    else if (html[i] === closer) {
      depth--;
      if (depth === 0) return html.slice(startIdx, i + 1);
    }
    i++;
  }
  return null;
}

/**
 * Trouve une clé dans le HTML RSC et extrait la valeur JSON qui suit.
 * Le HTML contient des guillemets échappés (\") autour des clés.
 */
function extractKeyValue(html: string, key: string): any | null {
  const marker = `${key}\\":`;
  const idx = html.indexOf(marker);
  if (idx < 0) return null;

  const valueStart = idx + marker.length;
  // Skip whitespace
  let vi = valueStart;
  while (vi < html.length && html[vi] === " ") vi++;

  const raw = extractBracketed(html, vi);
  if (!raw) return null;

  // Unescape: \" → "  et \/ → /
  const unescaped = raw
    .replace(/\\"/g, '"')
    .replace(/\\\//g, "/")
    .replace(/\\n/g, " ")
    .replace(/\\r/g, "")
    .replace(/\\t/g, " ");

  try {
    return JSON.parse(unescaped);
  } catch {
    return null;
  }
}

// ── Parsers spécifiques ─────────────────────────────────────────────────────────

interface MatchRow {
  groupe_id: string | null;
  client_id?: string;
  journee: string;
  date_match: string | null;
  heure: string | null;
  equipe_dom: string;
  equipe_ext: string;
  score_dom: number | null;
  score_ext: number | null;
  est_domicile: boolean | null;
  logo_dom: string | null;
  logo_ext: string | null;
  synced_at: string;
}

interface StandingRow {
  groupe_id: string | null;
  client_id?: string;
  position: number;
  equipe: string;
  pts: number;
  joues: number;
  diff: number;
  gagnes: number;
  nuls: number;
  perdus: number;
  bonus_off: number;
  bonus_def: number;
  logo: string | null;
  competition: string | null;
  competition_label: string | null;
  synced_at: string;
}

/** Détermine si notre club est l'équipe locale (domicile) en comparant le slug */
function isOurTeamLocal(localNom: string, clubSlug: string): boolean {
  const parts = clubSlug.toLowerCase().split("-").filter(p => p.length > 3);
  const nom = localNom.toLowerCase();
  return parts.length > 0 && parts.every(p => nom.includes(p));
}

/** Page "classements" : elle ne vit PAS sous l'URL du club (".../clubs/mon-club/classements"
 *  répond en 404) mais sous l'URL de la POULE précise à laquelle appartient le
 *  club — un chemin qu'on ne connaît pas à l'avance et qu'on ne doit surtout
 *  pas raccourcir : une compétition (ex: "qualification-50115") regroupe
 *  plusieurs poules géographiques différentes, et son classement "de base"
 *  sans l'identifiant de poule (le dernier segment numérique, ex: "/72980")
 *  affiche une AUTRE poule (vérifié : sans lui on tombe sur des clubs
 *  d'Île-de-France au lieu du Sud-Ouest). On récupère donc le chemin complet
 *  `pouleId.url_monclubhouse` tel quel depuis les données du calendrier. */
/** Normalise pour comparer sans se soucier des espaces/accents/majuscules —
 *  le champ "Compétition à suivre" est rempli à la main par le coach, qui
 *  peut y coller le nom affiché sur le site ("National U18") plutôt que
 *  l'identifiant technique ("national-u18"). */
function slugify(s: string): string {
  return s
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function matchesCompetition(match: any, competitionFilter: string | null): boolean {
  if (!competitionFilter) return true;
  const filter = slugify(competitionFilter);
  const identifiant: string = slugify(match?.competitionId?.identifiant || "");
  const nom: string = slugify(match?.competitionId?.nom || "");
  return filter === identifiant || filter === nom;
}

function extractPouleUrl(data: Record<string, any>, competitionFilter: string | null): string | null {
  for (const journee of Object.values(data)) {
    for (const match of ((journee as any)?.listData || [])) {
      if (!matchesCompetition(match, competitionFilter)) continue;
      const url: string | undefined = match?.pouleId?.url_monclubhouse;
      if (url) return url;
    }
  }
  return null;
}

/** Secours quand les matchs ne donnent pas la poule (lien d'une page compétition
 *  du club) : la liste des compétitions du club ("clubCompetitionData") donne
 *  la phase en cours et la poule du club → "/nationales/.../qualification-X/<poule>". */
function pouleDepuisClub(html: string, competitionFilter: string | null): string | null {
  const comps = extractKeyValue(html, "clubCompetitionData");
  if (!Array.isArray(comps) || !competitionFilter) return null;
  const f = slugify(competitionFilter);
  const c = comps.find((x: any) => slugify(x?.identifiant || "") === f || slugify(x?.nom || "") === f);
  const phases: any[] = c?.Phases || [];
  const phase = phases.find(p => p?.url_monclubhouse === c?.currentPhaseId?.url_monclubhouse) || phases[phases.length - 1];
  const poule = phase?.Poules?.[0]?.id;
  return phase?.url_monclubhouse && poule ? `${phase.url_monclubhouse}/${poule}` : null;
}

/** Nom lisible d'une compétition (ex: "Fédérale 2"), retrouvé depuis le premier
 *  match du calendrier qui lui correspond — sert de libellé d'onglet. */
function extractCompetitionLabel(data: Record<string, any>, competitionFilter: string | null): string | null {
  for (const journee of Object.values(data)) {
    for (const match of ((journee as any)?.listData || [])) {
      if (!matchesCompetition(match, competitionFilter)) continue;
      const nom: string | undefined = match?.competitionId?.nom;
      if (nom) return nom;
    }
  }
  return null;
}

function parseCalendar(data: Record<string, any>, groupeId: string, clubSlug: string, competitionFilter: string | null): MatchRow[] {
  const rows: MatchRow[] = [];
  const now = new Date().toISOString();

  for (const [, journee] of Object.entries(data)) {
    const j = journee as any;
    const titre = String(j.listTitle || "").replace(/^(journée|j)\s*/i, ""); // "J 1" (club) ou "Journée 1" (poule)

    for (const match of (j.listData || [])) {
      // Un même club peut avoir plusieurs équipes (seniors, espoirs...) mélangées
      // dans les mêmes pages du site — on ne garde que la compétition demandée
      // quand elle est précisée sur le groupe (monclubhouse_competition).
      if (!matchesCompetition(match, competitionFilter)) continue;
      const local = match.competitionEquipeLocaleId || {};
      const visiteur = match.competitionEquipeVisiteuseId || {};
      const scoreLocal = match.rencontreResultatLocaleId?.pointsDeMarque ?? null;
      const scoreVisit = match.rencontreResultatVisiteuseId?.pointsDeMarque ?? null;

      const localNom: string = local.nomEdito || local.nom || "";
      const visiteurNom: string = visiteur.nomEdito || visiteur.nom || "";
      const logoDom: string | null = local.structureId?.embleme || null;
      const logoExt: string | null = visiteur.structureId?.embleme || null;

      const est_domicile = isOurTeamLocal(localNom, clubSlug) ? true
        : isOurTeamLocal(visiteurNom, clubSlug) ? false
        : null;

      // dateEffective: "2025-09-14T15:30:00.000Z"
      const dateEffective: string = match.dateEffective || "";
      const date_match = dateEffective ? dateEffective.slice(0, 10) : null;
      const heure = dateEffective ? dateEffective.slice(11, 16) : null;

      rows.push({
        groupe_id: groupeId,
        journee: titre,
        date_match,
        heure,
        equipe_dom: localNom,
        equipe_ext: visiteurNom,
        score_dom: scoreLocal !== undefined ? scoreLocal : null,
        score_ext: scoreVisit !== undefined ? scoreVisit : null,
        est_domicile,
        logo_dom: logoDom,
        logo_ext: logoExt,
        synced_at: now,
      });
    }
  }

  // Équipe en rassemblement (ex. « Ras Bscr / Saf XV ») : son nom ne reprend pas
  // le slug du club, donc rien n'est reconnu. Notre équipe est alors celle qui
  // joue tous les matchs de la compétition : le nom le plus fréquent.
  if (rows.some(r => r.est_domicile === null)) {
    const compte: Record<string, number> = {};
    rows.forEach(r => [r.equipe_dom, r.equipe_ext].forEach(n => { if (n) compte[n] = (compte[n] || 0) + 1; }));
    const [notre, n] = Object.entries(compte).sort((a, b) => b[1] - a[1])[0] || [];
    if (notre && n > 1) rows.forEach(r => {
      if (r.est_domicile === null) r.est_domicile = r.equipe_dom === notre ? true : r.equipe_ext === notre ? false : null;
    });
  }

  return rows;
}

function parseStandings(data: any[], groupeId: string, competition: string | null, competitionLabel: string | null): StandingRow[] {
  const now = new Date().toISOString();
  return data
    .map((entry: any) => {
      const cls = entry.classementId || {};
      const equipeObj = entry.competitionEquipeId || {};
      const equipe: string = equipeObj.nomEdito || equipeObj.nom || "";
      if (!equipe) return null;
      const logo: string | null = equipeObj.structureId?.embleme || null;
      return {
        groupe_id: groupeId,
        position: Number(entry.position) || 0,
        equipe,
        pts: Number(cls.pointTerrain) || 0,
        joues: Number(cls.joues) || 0,
        diff: Number(cls.goalAverage) || 0,
        gagnes: Number(cls.gagnes) || 0,
        nuls: Number(cls.nuls) || 0,
        perdus: Number(cls.perdus) || 0,
        bonus_off: Number(cls.bonusOffensif) || 0,
        bonus_def: Number(cls.bonusDefensif) || 0,
        logo,
        competition,
        competition_label: competitionLabel,
        synced_at: now,
      } as StandingRow;
    })
    .filter((r): r is StandingRow => r !== null);
}

// ── Sync d'un groupe ─────────────────────────────────────────────────────────────

async function syncGroupe(groupeId: string, url: string, competitionFilter: string | null, competitionEspoirs: string | null, colonne: "groupe_id" | "client_id" = "groupe_id") {
  // Lignes d'un client : rangées sous client_id (groupeId contient alors l'id du client)
  const proprio = <T extends { groupe_id: string | null }>(r: T): T => colonne === "groupe_id" ? r : { ...r, groupe_id: null, client_id: groupeId };
  // L'URL enregistrée peut être soit la page de base d'une compétition
  // (".../competitions/federale-2/qualification-44288"), soit déjà une page
  // "calendrier-resultats" ou "classements" copiée directement depuis le site
  // (".../clubs/mon-club/calendrier-resultats") — on retire ce suffixe s'il est
  // déjà présent pour ne jamais construire une URL en double (.../calendrier-resultats/calendrier-resultats → 404).
  const baseUrl = url.replace(/\/$/, "").replace(/\/(calendrier-resultats|classements)$/, "");
  const clubSlugMatch = url.match(/\/clubs\/([^/]+)\//);
  const clubSlug = clubSlugMatch?.[1] || "";

  const logs: string[] = [`club: ${clubSlug}`, `competition: ${competitionFilter || "(toutes)"}`];
  const errors: string[] = [];
  let matchCount = 0, standingsCount = 0;
  let calData: Record<string, any> | null = null;
  let calHtml = "";

  const headers = { "User-Agent": "Mozilla/5.0 (compatible; AWprepa/1.0)" };

  // ── Calendrier ────────────────────────────────────────────────────────────────
  // Une seule page calendrier contient déjà les matchs de TOUTES les équipes du
  // club (seniors, espoirs...) — on la récupère une fois et on filtre ensuite
  // par compétition, aussi bien pour les matchs que pour retrouver la bonne
  // poule (classement) de chaque équipe.
  try {
    const html = await (await fetch(`${baseUrl}/calendrier-resultats`, { headers })).text();
    calHtml = html;
    calData = extractKeyValue(html, "calendarResultsData");

    if (!calData) {
      errors.push("calendarResultsData introuvable dans le HTML");
    } else {
      const rawRows = parseCalendar(calData, groupeId, clubSlug, competitionFilter);
      // Le site peut lister deux fois la même rencontre (plusieurs équipes du
      // même club, pages qui se chevauchent...) — on déduplique sur la même
      // clé que la contrainte unique en base, sinon l'insert entier échoue et
      // ne laisse plus aucun match (le delete juste avant, lui, a déjà eu lieu).
      const seen = new Set<string>();
      const rows = rawRows.filter(r => {
        const key = `${r.date_match}|${r.equipe_dom}|${r.equipe_ext}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      logs.push(`${rawRows.length} matchs parsés (${rows.length} après dédoublonnage)`);

      if (rows.length > 0) {
        // Supprimer les anciens et réinsérer
        await supabase.from("matchs_ffr").delete().eq(colonne, groupeId);
        const { error } = await supabase.from("matchs_ffr").insert(rows.map(proprio));
        if (error) errors.push(`Insert matchs: ${error.message}`);
        else matchCount = rows.length;
      }
    }
  } catch (e) {
    errors.push(`Erreur calendrier: ${String(e)}`);
  }

  // ── Classement(s) ─────────────────────────────────────────────────────────────
  // La page classements vit sous l'URL de la poule (extraite du calendrier),
  // pas sous celle du club (baseUrl) — repli sur baseUrl si on n'a pas pu la
  // déterminer (ex: calendrier vide ou format inattendu). On synchronise la
  // compétition principale, et en plus la compétition "espoirs" si le groupe
  // en a une de configurée (deux équipes du même club sur les mêmes pages).
  const allStandingRows: StandingRow[] = [];
  const allPouleRows: any[] = [];
  const competitionsToSync: Array<{ filter: string | null; tag: string | null }> = [
    { filter: competitionFilter, tag: competitionFilter },
  ];
  if (competitionEspoirs) competitionsToSync.push({ filter: competitionEspoirs, tag: competitionEspoirs });

  for (const { filter, tag } of competitionsToSync) {
    try {
      const pouleUrl = (calData ? extractPouleUrl(calData, filter) : null) || pouleDepuisClub(calHtml, filter);
      const label = calData ? extractCompetitionLabel(calData, filter) : null;
      const classementUrl = pouleUrl ? `https://monclubhouse.ffr.fr${pouleUrl}/classements` : `${baseUrl}/classements`;
      logs.push(`classement (${tag || "principale"}): ${classementUrl}`);
      const html = await (await fetch(classementUrl, { headers })).text();
      const rankData = extractKeyValue(html, "rankingData");

      if (!rankData || !Array.isArray(rankData)) {
        errors.push(`rankingData introuvable ou non-array (${tag || "principale"})`);
        continue;
      }
      const rows = parseStandings(rankData, groupeId, tag, label);
      logs.push(`${rows.length} équipes parsées (${tag || "principale"})`);
      allStandingRows.push(...rows);

      // Tous les matchs de la poule : permet d'ouvrir n'importe quel club du
      // classement et de voir ses résultats et ses prochains matchs.
      if (pouleUrl) {
        try {
          const ph = await (await fetch(`https://monclubhouse.ffr.fr${pouleUrl}/calendrier-resultats`, { headers })).text();
          const pData = extractKeyValue(ph, "calendarResultsData");
          if (pData) {
            const vus = new Set<string>();
            for (const r of parseCalendar(pData, groupeId, "", null)) {
              const cle = `${r.date_match}|${r.equipe_dom}|${r.equipe_ext}`;
              if (vus.has(cle)) continue;
              vus.add(cle);
              const { est_domicile: _e, ...reste } = r;
              allPouleRows.push({ ...reste, competition: tag });
            }
          }
        } catch (e) {
          errors.push(`Erreur matchs de poule (${tag || "principale"}): ${String(e)}`);
        }
      }
    } catch (e) {
      errors.push(`Erreur classement (${tag || "principale"}): ${String(e)}`);
    }
  }

  if (allStandingRows.length > 0) {
    await supabase.from("classements_ffr").delete().eq(colonne, groupeId);
    const { error } = await supabase.from("classements_ffr").insert(allStandingRows.map(proprio));
    if (error) errors.push(`Insert classement: ${error.message}`);
    else standingsCount = allStandingRows.length;
  }

  if (allPouleRows.length > 0) {
    await supabase.from("matchs_poule_ffr").delete().eq(colonne, groupeId);
    const { error } = await supabase.from("matchs_poule_ffr").insert(allPouleRows.map(proprio));
    if (error) errors.push(`Insert matchs de poule: ${error.message}`);
    else logs.push(`${allPouleRows.length} matchs de poule`);
  }

  return { groupeId, matchCount, standingsCount, errors, logs };
}

// ── Handler ───────────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });

  try {
    const body = await req.json().catch(() => ({}));
    const targetId: string | null = body?.groupe_id || null;

    // Liste des équipes seniors d'un club (hors équipes jeunes) depuis son lien
    if (body?.equipes_url) {
      const base = String(body.equipes_url).replace(/\/$/, "").replace(/\/(calendrier-resultats|classements)$/, "");
      if (!/^https:\/\/monclubhouse\.ffr\.fr\/clubs\//.test(base)) {
        return new Response(JSON.stringify({ ok: false, error: "Lien invalide" }), { headers: { ...cors, "Content-Type": "application/json" } });
      }
      const html = await (await fetch(`${base}/calendrier-resultats`, { headers: { "User-Agent": "Mozilla/5.0 (compatible; AWprepa/1.0)" } })).text();
      const data = extractKeyValue(html, "calendarResultsData") || {};
      const jeunes = /(u\s?\d+|moins de|junior|cadet|crabos|alamercery|gaudermen|belascain|teuli|reichel|ecole|minime|benjamin)/i;
      const equipes = new Map<string, string>();
      for (const j of Object.values(data)) for (const m of ((j as any)?.listData || [])) {
        const id = m?.competitionId?.identifiant, nom = m?.competitionId?.nom;
        if (id && nom && !jeunes.test(nom) && !jeunes.test(id)) equipes.set(id, nom);
      }
      return new Response(JSON.stringify({ ok: true, equipes: [...equipes].map(([id, nom]) => ({ id, nom })) }), {
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    // Client sans groupe : son propre lien. La compétition suivie est celle de
    // l'adresse collée (".../competitions/federale-2/..."), sinon toutes.
    if (body?.client_id) {
      const { data: c, error: ce } = await supabase
        .from("clients").select("id, monclubhouse_url, monclubhouse_competition").eq("id", body.client_id).maybeSingle();
      if (ce) throw ce;
      if (!c?.monclubhouse_url) {
        return new Response(JSON.stringify({ ok: false, error: "Aucun lien enregistré" }), {
          headers: { ...cors, "Content-Type": "application/json" },
        });
      }
      const filtre = c.monclubhouse_competition || c.monclubhouse_url.match(/\/competitions\/([^/]+)/)?.[1] || null;
      const result = await syncGroupe(c.id, c.monclubhouse_url, filtre, null, "client_id");
      return new Response(JSON.stringify({ ok: true, synced: 1, results: [result] }), {
        headers: { ...cors, "Content-Type": "application/json" },
      });
    }

    let q = supabase
      .from("groupes")
      .select("id, monclubhouse_url, monclubhouse_competition, monclubhouse_competition_espoirs")
      .not("monclubhouse_url", "is", null)
      .neq("monclubhouse_url", "");
    if (targetId) q = q.eq("id", targetId);

    const { data: groupes, error } = await q;
    if (error) throw error;

    const results = [];
    for (const g of groupes || []) {
      results.push(await syncGroupe(g.id, g.monclubhouse_url, g.monclubhouse_competition || null, g.monclubhouse_competition_espoirs || null));
    }

    return new Response(JSON.stringify({ ok: true, synced: results.length, results }), {
      headers: { ...cors, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err) }), {
      status: 500,
      headers: { ...cors, "Content-Type": "application/json" },
    });
  }
});
