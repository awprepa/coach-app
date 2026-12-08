-- Supprimer un client échouait : la cascade sur ses programmes journalisait « Retiré »
-- dans client_modifications pour un client déjà supprimé (violation de clé étrangère).
CREATE OR REPLACE FUNCTION public.log_client_modif(p_client uuid, p_cat text, p_cible uuid, p_libelle text, p_champ text, p_avant text, p_apres text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r record;
begin
  if p_client is null or not public.is_coach() then return; end if;
  -- Client en cours de suppression (cascade sur ses programmes/séances) : rien à journaliser
  if not exists (select 1 from public.clients where id = p_client) then return; end if;
  if p_cible is not null and p_champ not in ('Ajouté','Retiré') then
    select id, avant into r from public.client_modifications
      where client_id = p_client and cible_id = p_cible and champ = p_champ
        and created_at > now() - interval '6 hours'
      order by created_at desc limit 1;
    if found then
      if r.avant is not distinct from p_apres then
        delete from public.client_modifications where id = r.id;
      else
        update public.client_modifications set apres = p_apres, libelle = p_libelle where id = r.id;
      end if;
      return;
    end if;
  end if;
  insert into public.client_modifications (client_id, categorie, cible_id, libelle, champ, avant, apres)
    values (p_client, p_cat, p_cible, p_libelle, p_champ, p_avant, p_apres);
end $function$;
