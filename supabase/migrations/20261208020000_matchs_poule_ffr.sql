-- Tous les matchs de la poule (pour voir les résultats et les matchs à venir
-- de n'importe quel club du classement), et l'équipe choisie par un joueur
-- qui a collé le lien de son club (seniors, réserve...).
create table if not exists public.matchs_poule_ffr (
  id uuid primary key default gen_random_uuid(),
  groupe_id uuid references public.groupes(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  competition text,
  journee text,
  date_match date,
  heure text,
  equipe_dom text,
  equipe_ext text,
  score_dom integer,
  score_ext integer,
  logo_dom text,
  logo_ext text,
  synced_at timestamptz default now()
);
create index if not exists matchs_poule_ffr_groupe on public.matchs_poule_ffr(groupe_id);
create index if not exists matchs_poule_ffr_client on public.matchs_poule_ffr(client_id);

alter table public.matchs_poule_ffr enable row level security;

create policy coach_matchs_poule_ffr on public.matchs_poule_ffr
  for all using (is_coach());
create policy client_read_own_matchs_poule_ffr on public.matchs_poule_ffr
  for select to authenticated using (client_id = current_client_id());
create policy client_read_matchs_poule_ffr on public.matchs_poule_ffr
  for select using (groupe_id in (select groupe_id from groupe_membres where client_id = current_client_id()));

alter table public.clients add column if not exists monclubhouse_competition text;
