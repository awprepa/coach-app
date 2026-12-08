-- Ordre personnalisé des clients dans la liste du coach (glisser-déposer)
alter table public.clients add column if not exists ordre integer;
