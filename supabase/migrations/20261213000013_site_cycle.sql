-- Cycle de semaines S1 à S4 affiché sur le planning, réglable par point de vente.
-- Référence : la semaine du lundi 7 décembre 2026 est S3 (choix de Régis).
alter table public.sites add column show_cycle boolean not null default false;
grant update (show_cycle) on public.sites to authenticated;
-- Activé au départ pour Houdain et Camblain.
update public.sites set show_cycle = true
 where lower(name) like '%houdain%' or lower(name) like '%camblain%';
