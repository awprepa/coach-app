-- Accès des clients : signature des contrats et rattachement des fiches.
-- Peut être relancée sans risque.
begin;

-- 1. Signature : la signature crée les échéances dans `paiements`, table
-- réservée au coach. Avec les droits du client, la base refusait et annulait la
-- signature. Le déclencheur agit désormais avec les droits du propriétaire.
-- (generer_echeances_contrat garde les droits de l'appelant : elle est
-- appelable directement, un client ne doit pas pouvoir créer d'échéances.)
alter function public.trg_contrat_signe_fn() security definer set search_path = public;

-- En contrepartie, un client ne peut que signer : prix, durée et dates restent
-- ceux du coach, et un contrat signé ne bouge plus.
create or replace function public.trg_contrats_champs_proteges() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_coach() then return NEW; end if;
  if OLD.statut <> 'envoye' then
    raise exception 'Ce contrat n''est plus modifiable';
  end if;
  if NEW.statut <> 'signe'
     or lower(trim(coalesce(NEW.mention, ''))) <> 'lu et approuvé'
     or coalesce(NEW.pdf_url, '') !~ ('^' || OLD.client_id::text || '/' || OLD.id::text || '(-[0-9]+)?[.]pdf$')
     or not exists (select 1 from storage.objects where bucket_id = 'contrats-pdf' and name = NEW.pdf_url) then
    raise exception 'Signature incomplète';
  end if;
  NEW.date_signature := now(); -- l'heure du serveur, pas celle du téléphone
  NEW.id := OLD.id;
  NEW.client_id := OLD.client_id;
  NEW.formule := OLD.formule;
  NEW.formule_label := OLD.formule_label;
  NEW.engagement_mois := OLD.engagement_mois;
  NEW.prix_mensuel := OLD.prix_mensuel;
  NEW.prix_total := OLD.prix_total;
  NEW.date_debut := OLD.date_debut;
  NEW.date_fin := OLD.date_fin;
  NEW.texte_cgv := OLD.texte_cgv;
  NEW.date_envoi := OLD.date_envoi;
  NEW.created_at := OLD.created_at;
  return NEW;
end $$;
drop trigger if exists trg_contrats_champs_proteges on public.contrats;
create trigger trg_contrats_champs_proteges before update on public.contrats
  for each row execute function public.trg_contrats_champs_proteges();

-- 2. Création de compte : si le coach a déjà rempli une fiche à cette adresse,
-- le compte s'y rattache au lieu de créer une deuxième fiche vide. Seulement une
-- fois l'adresse confirmée : sinon, n'importe qui pourrait s'inscrire avec le
-- mail d'un client et prendre sa fiche. D'ici là, on ne crée rien.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare
  fiche uuid;
begin
  if exists (select 1 from public.clients where user_id = new.id) then return new; end if;

  select id into fiche from public.clients
  where user_id is null and lower(trim(email)) = lower(trim(new.email))
  order by created_at limit 1;

  if fiche is not null then
    if new.email_confirmed_at is not null then
      update public.clients set user_id = new.id where id = fiche;
    end if;
    return new;
  end if;

  insert into public.clients (user_id, email, prenom, nom, coach_notifie)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'prenom', ''),
    coalesce(new.raw_user_meta_data->>'nom', ''),
    false
  )
  on conflict (user_id) do nothing;
  return new;
end $$;

-- Même fonction quand l'adresse vient d'être confirmée
drop trigger if exists on_auth_user_email_confirme on auth.users;
create trigger on_auth_user_email_confirme
  after update of email_confirmed_at on auth.users
  for each row when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function public.handle_new_user();

commit;
