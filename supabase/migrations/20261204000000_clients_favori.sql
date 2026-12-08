-- Joueur de groupe mis en « favori » par le coach : apparaît aussi dans la liste des clients
alter table public.clients add column if not exists favori boolean not null default false;
