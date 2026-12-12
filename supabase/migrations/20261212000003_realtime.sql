-- Mise à jour en direct des écrans : les changements de services et de statut des semaines
-- sont diffusés (Supabase Realtime applique les mêmes règles d'accès que la base).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.shifts, public.weeks;
  end if;
end $$;
