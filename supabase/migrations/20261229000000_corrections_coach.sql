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


-- ── Lien d'abonnement au calendrier ────────────────────────────────────────
-- Un secret par client, distinct de son identifiant. Table sans aucune règle
-- d'accès : elle ne se lit que par la fonction ci-dessous et le serveur.
create table if not exists public.calendrier_jetons (
  client_id uuid primary key references public.clients(id) on delete cascade,
  jeton     text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
);
alter table public.calendrier_jetons enable row level security;
revoke all on public.calendrier_jetons from anon, authenticated;
grant all on public.calendrier_jetons to service_role;

create or replace function public.calendrier_jeton(p_client uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare j text;
begin
  if not coalesce(public.is_coach(), false) and not exists (select 1 from clients where id = p_client and user_id = auth.uid()) then
    raise exception 'Accès refusé';
  end if;
  insert into calendrier_jetons (client_id) values (p_client) on conflict do nothing;
  select jeton into j from calendrier_jetons where client_id = p_client;
  return j;
end;
$$;
revoke all on function public.calendrier_jeton(uuid) from public, anon;
grant execute on function public.calendrier_jeton(uuid) to authenticated;

-- Un joueur peut modifier son poste, pas se placer lui-même dans une autre équipe
create or replace function public.trg_membre_garde_groupe()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not coalesce(public.is_coach(), false)
     and (new.groupe_id is distinct from old.groupe_id or new.client_id is distinct from old.client_id) then
    raise exception 'Seul le coach peut changer un joueur d''équipe';
  end if;
  return new;
end;
$$;
drop trigger if exists membre_garde_groupe on public.groupe_membres;
create trigger membre_garde_groupe before update on public.groupe_membres
  for each row execute function public.trg_membre_garde_groupe();

-- ── Factures ───────────────────────────────────────────────────────────────
-- destinataire : client, adresse, période et coordonnées du coach figées
alter table public.factures add column if not exists destinataire jsonb;
-- Un numéro ne sert qu'une fois. S'il y a déjà des doublons, la règle n'est pas
-- posée et un message le dit : aucune facture existante n'est modifiée.
do $$
begin
  if exists (select 1 from public.factures group by numero having count(*) > 1) then
    raise warning 'Des factures portent le même numéro : la règle d''unicité n''a pas été ajoutée.';
  else
    create unique index if not exists factures_numero_unique on public.factures (numero);
  end if;
end $$;

-- ── Modèles de séance : garder le cardio avant et après ────────────────────
alter table public.seance_templates add column if not exists cardio_debut jsonb;
alter table public.seance_templates add column if not exists cardio_fin   jsonb;

-- ── Notifications : une inscription par appareil ───────────────────────────
-- Avant, activer les notifications sur le Mac les coupait sur le téléphone.
do $$
declare r record;
begin
  -- Retire la règle « une seule inscription par compte », quel que soit son nom
  for r in
    select c.conname from pg_constraint c
     where c.conrelid = 'public.push_subscriptions'::regclass and c.contype = 'u'
       and (select array_agg(a.attname::text) from pg_attribute a where a.attrelid = c.conrelid and a.attnum = any(c.conkey)) = array['user_id']
  loop
    execute format('alter table public.push_subscriptions drop constraint %I', r.conname);
  end loop;
  for r in
    select i.indexrelid::regclass as nom from pg_index i
     where i.indrelid = 'public.push_subscriptions'::regclass and i.indisunique and not i.indisprimary and i.indnatts = 1
       and (select attname from pg_attribute where attrelid = i.indrelid and attnum = i.indkey[0]) = 'user_id'
  loop
    execute format('drop index %s', r.nom);
  end loop;
end $$;
alter table public.push_subscriptions add column if not exists endpoint text generated always as (subscription ->> 'endpoint') stored;
-- Un appareil n'appartient qu'à un compte : celui qui s'en sert. S'il y en a
-- plusieurs aujourd'hui, le compte garde sa place en rouvrant l'appli.
delete from public.push_subscriptions a using public.push_subscriptions b
 where a.endpoint = b.endpoint and a.ctid < b.ctid;
drop index if exists public.push_subscriptions_appareil;
create unique index push_subscriptions_appareil on public.push_subscriptions (endpoint);

-- Seulement les services de notification des navigateurs : notre serveur leur
-- écrit, il ne doit pas pouvoir être envoyé vers une autre adresse.
alter table public.push_subscriptions drop constraint if exists push_subscriptions_service_connu;
alter table public.push_subscriptions add constraint push_subscriptions_service_connu check (coalesce(
  subscription ->> 'endpoint' ~ '^https://(fcm[.]googleapis[.]com|jmt17[.]google[.]com|updates[.]push[.]services[.]mozilla[.]com|[a-z0-9-]+[.]push[.]apple[.]com|([a-z0-9-]+[.])+notify[.]windows[.]com)/',
  false)) not valid;

create or replace function public.enregistrer_appareil(p_subscription jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Inscription refusée'; end if;
  delete from push_subscriptions where endpoint = p_subscription ->> 'endpoint';
  if (select count(*) from push_subscriptions where user_id = auth.uid()) >= 20 then
    raise exception 'Trop d''appareils enregistrés';
  end if;
  insert into push_subscriptions (user_id, subscription) values (auth.uid(), p_subscription);
end;
$$;
revoke all on function public.enregistrer_appareil(jsonb) from public, anon;
grant execute on function public.enregistrer_appareil(jsonb) to authenticated;

-- ── Messages : photos et PDF ───────────────────────────────────────────────
alter table public.messages add column if not exists piece jsonb;
-- Rien d'autre qu'un fichier rangé dans le dossier de cette conversation
alter table public.messages drop constraint if exists messages_piece_valide;
alter table public.messages add constraint messages_piece_valide check (
  piece is null or coalesce(
    jsonb_typeof(piece) = 'object'
    and piece - '{chemin,nom,type}'::text[] = '{}'::jsonb
    and jsonb_typeof(piece -> 'chemin') = 'string'
    and jsonb_typeof(piece -> 'nom') = 'string' and length(piece ->> 'nom') <= 255
    and jsonb_typeof(piece -> 'type') = 'string'
    and piece ->> 'type' in ('image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif', 'application/pdf')
    and piece ->> 'chemin' ~ ('^' || from_id::text || '/' || to_id::text || '/[0-9a-f-]{36}[.][a-z0-9]{2,5}$'),
  false));
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('messages', 'messages', false, 10485760, array['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'])
  on conflict (id) do nothing;

-- Rangement : expéditeur / destinataire / fichier. Seuls ces deux-là le lisent ;
-- un joueur ne peut envoyer qu'au coach.
drop policy if exists "messages_pieces_lecture" on storage.objects;
create policy "messages_pieces_lecture" on storage.objects for select to authenticated
  using (bucket_id = 'messages' and auth.uid()::text in ((storage.foldername(name))[1], (storage.foldername(name))[2]));
drop policy if exists "messages_pieces_envoi" on storage.objects;
create policy "messages_pieces_envoi" on storage.objects for insert to authenticated
  with check (bucket_id = 'messages' and (storage.foldername(name))[1] = auth.uid()::text
    and (public.is_coach() or (storage.foldername(name))[2] = (select trim(both '"' from value::text) from public.app_settings where key = 'coach_user_id')));
drop policy if exists "messages_pieces_retrait" on storage.objects;
create policy "messages_pieces_retrait" on storage.objects for delete to authenticated
  using (bucket_id = 'messages' and (storage.foldername(name))[1] = auth.uid()::text);
