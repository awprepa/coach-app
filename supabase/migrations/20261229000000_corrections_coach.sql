-- Corrections du côté coach (audit du 28/12/2026). À coller une seule fois dans
-- l'éditeur SQL de Supabase. Peut être relancé sans risque.

-- 1) Une fiche joueur peut rester sans groupe (déjà prévu par l'appli)
alter table public.groupe_joueurs alter column groupe_id drop not null;

-- 2) Équipes créées avant les types : ce sont des équipes
update public.groupes set type = 'equipe' where type is null and parent_id is null;

-- 3) Tests personnalisés : « le plus bas est le meilleur » (temps, sprint…)
alter table public.tests_types add column if not exists plus_bas_mieux boolean not null default false;

-- 4) Matchs FFR : l'évènement du calendrier suit son match (date, heure,
--    adversaire). Avant, un match reporté laissait l'ancien en double, et les
--    joueurs recevaient une demande de note pour un match non joué.
--    Les matchs sont effacés puis réimportés à chaque mise à jour : on les
--    reconnaît donc à « équipe à domicile | équipe à l'extérieur ».
alter table public.groupe_evenements add column if not exists ffr_cle text;
create index if not exists groupe_evenements_ffr_cle_idx on public.groupe_evenements (groupe_id, ffr_cle) where ffr_cle is not null;

-- Matchs supprimés à la main : ils ne doivent pas revenir à la mise à jour suivante
create table if not exists public.ffr_matchs_ignores (
  groupe_id uuid not null,
  cle       text not null,
  date      date not null,
  primary key (groupe_id, cle, date)
);
alter table public.ffr_matchs_ignores enable row level security;
drop policy if exists coach_ffr_matchs_ignores on public.ffr_matchs_ignores;
create policy coach_ffr_matchs_ignores on public.ffr_matchs_ignores for all using (public.is_coach()) with check (public.is_coach());

create or replace function public.ffr_match_vers_evenement(m public.matchs_ffr)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  k   text := lower(coalesce(m.equipe_dom, '') || '|' || coalesce(m.equipe_ext, ''));
  eid uuid;
  adv text := case
    when m.est_domicile is true  then m.equipe_ext
    when m.est_domicile is false then m.equipe_dom
    else coalesce(m.equipe_ext, m.equipe_dom) end;
  h time := case
    when m.heure ~ '^\d{1,2}[:hH]\d{2}' then replace(replace(substring(m.heure from '^\d{1,2}[:hH]\d{2}'), 'h', ':'), 'H', ':')::time
    else null end;
begin
  if m.groupe_id is null or m.date_match is null then return; end if;

  -- L'évènement déjà relié à ce match (même saison), même s'il a changé de date
  select id into eid from groupe_evenements
   where groupe_id = m.groupe_id and type = 'match' and ffr_cle = k
     and abs(date - m.date_match) < 200
   order by abs(date - m.date_match) limit 1;

  -- Sinon, un match déjà saisi ce jour-là et pas encore relié
  if eid is null then
    select id into eid from groupe_evenements
     where groupe_id = m.groupe_id and type = 'match' and ffr_cle is null and date = m.date_match
     limit 1;
    if eid is not null then
      update groupe_evenements
         set ffr_cle     = k,
             adversaire  = coalesce(adversaire, adv),
             heure       = coalesce(heure, h),
             domicile    = coalesce(domicile, m.est_domicile),
             journee     = coalesce(journee, m.journee)
       where id = eid;
      return;
    end if;
  end if;

  if eid is not null then
    update groupe_evenements
       set date       = m.date_match,
           adversaire = coalesce(adv, adversaire),
           heure      = coalesce(h, heure),
           domicile   = coalesce(m.est_domicile, domicile),
           journee    = coalesce(m.journee, journee)
     where id = eid;
  elsif not exists (select 1 from ffr_matchs_ignores i where i.groupe_id = m.groupe_id and i.cle = k and abs(i.date - m.date_match) < 200) then
    insert into groupe_evenements (groupe_id, date, heure, type, adversaire, domicile, journee, duree_min, ffr_cle)
    values (m.groupe_id, m.date_match, h, 'match', adv, m.est_domicile, m.journee, 80, k);
  end if;
end;
$$;
revoke all on function public.ffr_match_vers_evenement(public.matchs_ffr) from public, anon, authenticated;

create or replace function public.trg_ffr_match_ignore()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into ffr_matchs_ignores (groupe_id, cle, date) values (old.groupe_id, old.ffr_cle, old.date) on conflict do nothing;
  return old;
end;
$$;
drop trigger if exists ffr_match_ignore on public.groupe_evenements;
create trigger ffr_match_ignore
  after delete on public.groupe_evenements
  for each row when (old.ffr_cle is not null)
  execute function public.trg_ffr_match_ignore();

-- Relie les matchs déjà importés
select public.ffr_match_vers_evenement(m) from public.matchs_ffr m;
